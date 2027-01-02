"""Bulk & incremental market-data downloader/cache for MyTradingGears (stdlib-only Python 3).

Downloads and incrementally syncs Daily (1D -> derives 1D..1Y) and Hourly (1H -> derives 1H..12H)
candle datasets across all available ticker symbols (~24,500+) into a crash-safe SQLite WAL cache
(`market_data_cache.sqlite`), shared seamlessly with `serve_market_charts.py` via `/api/candles`.
"""

from __future__ import annotations

import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
import contextlib
import csv
import datetime
import json
import math
from pathlib import Path
import queue
import re
import signal
import sqlite3
import sys
import threading
import time
from urllib.parse import quote
try:
  from zoneinfo import ZoneInfo as _ZoneInfo
  _US_ET_TZ = _ZoneInfo("America/New_York")
except Exception:
  _US_ET_TZ = datetime.timezone(datetime.timedelta(hours=-5))

from py import alt_bars_feeds
from py import crypto_feeds
from py import crypto_index_feeds
from py import indicators as ind_calc
from py.http_utils import fetch_json, fetch_text

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = BASE_DIR / "market_data_cache.sqlite"
SYMBOLS_JS_PATH = BASE_DIR / "src" / "js" / "01-catalog" / "symbols-data.js"
US_STOCKS_CSV = BASE_DIR / "us_stocks_list.csv"
HKCN_STOCKS_CSV = BASE_DIR / "hk_cn_stocks_list.csv"
USER_STATE_JSON = BASE_DIR / "user_state.json"

DAILY_HIST_VERSION = 2
HOURLY_HIST_VERSION = 2
MAX_HOURLY_ROWS = 60000
DAY_SEC = 86400
HOUR_SEC = 3600
CNBC_DAILY_EARLIEST = "18900101000000"
CNBC_HOURLY_CHUNK_SEC = 75 * DAY_SEC
CNBC_BARS_API = "https://ts-api.cnbc.com/harmony/app/bars"
CNBC_QUOTE_API = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol"
CB_API = "https://api.exchange.coinbase.com"
QQ_DAILY_API = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
QQ_HOURLY_API = "https://ifzq.gtimg.cn/appstock/app/kline/mkline"
QQ_QUOTE_API = "https://qt.gtimg.cn/q="
CNBC_BATCH_SIZE = 50
QQ_BATCH_SIZE = 60
FNG_CRYPTO_API = "https://api.alternative.me/fng/?limit=0&format=json"
DEFILLAMA_TVL_API = "https://api.llama.fi/v2/historicalChainTvl"
DEFILLAMA_DEX_API = "https://api.llama.fi/overview/dexs?excludeTotalDataChart=false&excludeTotalDataChartBreakdown=true"
BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

CANDLE_ID_RE = re.compile(r"^[A-Za-z0-9._:!\-@/=]{1,48}$")
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _utc_today_iso() -> str:
  return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def _add_days_iso(iso_date: str, days: int) -> str:
  dt = datetime.date.fromisoformat(iso_date[:10]) + datetime.timedelta(days=days)
  return dt.isoformat()


def _fmt_cnbc_ts(ts_sec: int) -> str:
  return datetime.datetime.fromtimestamp(ts_sec, tz=datetime.timezone.utc).strftime("%Y%m%d%H%M%S")


def _parse_num(val: object) -> float:
  if val is None or val == "":
    return math.nan
  try:
    return float(str(val).replace(",", ""))
  except (TypeError, ValueError):
    return math.nan


def _pad_hk_code(raw: str) -> str:
  digits = re.sub(r"\D", "", str(raw or ""))
  if not digits:
    return ""
  n = int(digits)
  if n <= 0:
    return ""
  return f"{n:04d}" if n <= 9999 else str(n)


def _infer_cn_market(code: str) -> str:
  if code.startswith(("6", "9", "5")):
    return "SH"
  if code.startswith(("8", "4", "92")):
    return "BJ"
  return "SZ"


_CRYPTO7D_IDS: frozenset[str] = frozenset({
    ".CD20", ".CD5", ".CMBI10", ".CMBI10EX", ".MVDA", ".MVDA10", ".MVDA25", ".MVDALC", ".MVDAMC", ".MVDASC",
    "TOTAL", "TOTAL2", "TOTAL3", "TOTALES", "TOTAL2ES", "TOTAL3ES", "OTHERS", "STABLES",
    "CMC100", "CMC20", "ALTSEASON", "CRYPTO_FNG", "DEFI.TVL", "ETH.TVL", "SOL.TVL", "DEX.VOL",
})
_NON_US_FUT_IDS: frozenset[str] = frozenset({
    "FUT:LAL1!", "FUT:LZN1!", "FUT:LSN1!", "FUT:LLH1!",
    "FUT:YAP1!", "FUT:FCE1!", "FUT:N2251!", "FUT:RC1!", "FUT:SR31!",
})
_DOW_CACHE: dict[str, int] = {}
_US_HOL_CACHE: dict[str, bool] = {}
_US_DST_BOUNDS_PY: dict[int, tuple[int, int]] = {}


def is_crypto7d_sym_id(sym_id: str) -> bool:
  sid = str(sym_id or "").strip().upper()
  if not sid:
    return False
  return sid.endswith("-USD") or sid.endswith(".D") or sid.startswith("XYZ:") or sid in _CRYPTO7D_IDS


def _sym_kind_market(sym_id: str) -> tuple[str, str]:
  sid = str(sym_id or "").strip().upper()
  if sid.startswith("FX:"):
    return ("fx", "")
  if sid.startswith("FUT:"):
    return ("fut", "non_us" if sid in _NON_US_FUT_IDS else "us_ct")
  if sid.startswith("US:"):
    return ("stock", "us")
  if sid.startswith("HK:"):
    return ("stock", "hk")
  if sid.startswith(("SH:", "SZ:", "BJ:")):
    return ("stock_idx" if sid.endswith(".IDX") else "stock", "cn")
  if sid.startswith("."):
    return ("stock_idx", "")
  if sid == "US_FNG":
    return ("fng", "us")
  return ("other", "")


def _easter_md(y: int) -> tuple[int, int]:
  a = y % 19
  b = y // 100
  c = y % 100
  d = b // 4
  e = b % 4
  f = (b + 8) // 25
  g = (b - f + 1) // 3
  h = (19 * a + b - d - g + 15) % 30
  i = c // 4
  k = c % 4
  l = (32 + 2 * e + 2 * i - h - k) % 7
  m = (a + 11 * h + 22 * l) // 451
  return (h + l - 7 * m + 114) // 31, ((h + l - 7 * m + 114) % 31) + 1


def _cached_iso_weekday(d: str) -> int:
  """Return Python weekday (0=Mon..5=Sat, 6=Sun) with process-wide memoization."""
  v = _DOW_CACHE.get(d)
  if v is not None:
    return v
  try:
    v = datetime.date(int(d[:4]), int(d[5:7]), int(d[8:10])).weekday()
  except ValueError:
    return -1
  _DOW_CACHE[d] = v
  return v


def _is_us_nyse_holiday_iso(d: str) -> bool:
  v = _US_HOL_CACHE.get(d)
  if v is not None:
    return v
  wd = _cached_iso_weekday(d)
  if wd < 0:
    return False
  y, m, day = int(d[:4]), int(d[5:7]), int(d[8:10])
  res = False
  if wd >= 5:
    res = True
  elif m == 1 and (day == 1 or (day == 2 and wd == 0)):
    res = True
  elif m == 1 and wd == 0 and 15 <= day <= 21:
    res = True
  elif m == 2 and wd == 0 and 15 <= day <= 21:
    res = True
  elif m in (3, 4):
    em, ed = _easter_md(y)
    gf = datetime.date(y, em, ed) - datetime.timedelta(days=2)
    if gf.month == m and gf.day == day:
      res = True
  elif m == 5 and wd == 0 and day >= 25:
    res = True
  elif y >= 2022 and m == 6 and (day == 19 or (day == 18 and wd == 4) or (day == 20 and wd == 0)):
    res = True
  elif m == 7 and (day == 4 or (day == 3 and wd == 4) or (day == 5 and wd == 0)):
    res = True
  elif m == 9 and wd == 0 and day <= 7:
    res = True
  elif m == 11 and wd == 3 and 22 <= day <= 28:
    res = True
  elif m == 12 and (day == 25 or (day == 24 and wd == 4) or (day == 26 and wd == 0)):
    res = True
  _US_HOL_CACHE[d] = res
  return res


def _us_et_dow_hour(ts_sec: int) -> tuple[int, int]:
  """Fast US Eastern (wd: 0=Sun..6=Sat, hour: 0..23) using cached post-2007 DST bounds."""
  approx_y = 1970 + int(ts_sec // 31556952)
  y = approx_y
  if ts_sec < int(datetime.datetime(y, 1, 1, tzinfo=datetime.timezone.utc).timestamp()):
    y -= 1
  elif ts_sec >= int(datetime.datetime(y + 1, 1, 1, tzinfo=datetime.timezone.utc).timestamp()):
    y += 1
  bounds = _US_DST_BOUNDS_PY.get(y)
  if bounds is None:
    mar1_py = datetime.date(y, 3, 1).weekday()  # 0=Mon..6=Sun
    mar2_sun = 1 + ((6 - mar1_py) % 7) + 7
    nov1_py = datetime.date(y, 11, 1).weekday()
    nov1_sun = 1 + ((6 - nov1_py) % 7)
    s_ts = int(datetime.datetime(y, 3, mar2_sun, 7, 0, tzinfo=datetime.timezone.utc).timestamp())
    e_ts = int(datetime.datetime(y, 11, nov1_sun, 6, 0, tzinfo=datetime.timezone.utc).timestamp())
    bounds = (s_ts, e_ts)
    _US_DST_BOUNDS_PY[y] = bounds
  off = -4 * 3600 if (bounds[0] <= ts_sec < bounds[1]) else -5 * 3600
  local_hr = (ts_sec + off) // 3600
  hr = local_hr % 24
  wd = ((local_hr // 24) + 4) % 7  # 0=Sun..6=Sat
  return wd, hr


def is_daily_ghost_row(sym_id: str, row: list) -> bool:
  if is_crypto7d_sym_id(sym_id) or not isinstance(row, list) or len(row) < 5:
    return False
  d = str(row[0] or "")
  if len(d) != 10 or d[4] != "-" or d[7] != "-":
    return False
  wd = _cached_iso_weekday(d)
  if wd < 0:
    return False
  is_wknd = wd >= 5  # Sat=5, Sun=6
  try:
    o, h, lo, c = float(row[1]), float(row[2]), float(row[3]), float(row[4])
    v = float(row[5]) if (len(row) > 5 and row[5] is not None) else 0.0
  except (TypeError, ValueError):
    return False
  tol = 1e-12 * max(1.0, abs(c))
  is_flat = abs(h - lo) <= tol and abs(o - c) <= tol
  is_maj_hol = d.endswith(("-12-25", "-01-01"))
  kind, mkt = _sym_kind_market(sym_id)

  if is_wknd and is_flat and v == 0.0:
    return True
  if kind == "fx":
    return is_wknd or (is_maj_hol and is_flat and v == 0.0)
  if kind == "stock_idx":
    if mkt == "cn":
      return is_wknd and (d >= "1995-01-01" or v == 0.0)
    return is_wknd or (is_maj_hol and is_flat and v == 0.0)
  if kind == "stock" and mkt == "us":
    return v == 0.0 and (is_wknd or _is_us_nyse_holiday_iso(d))
  if kind == "stock" and mkt == "hk":
    return is_wknd
  if kind == "stock" and mkt == "cn":
    return is_wknd and (d >= "1995-01-01" or v == 0.0)
  if kind == "fut":
    if mkt == "us_ct":
      return is_wknd or is_maj_hol
    return is_maj_hol and is_flat and v == 0.0
  return False


def sanitize_daily_rows(sym_id: str, rows: list[list]) -> list[list]:
  if is_crypto7d_sym_id(sym_id) or not rows:
    return rows
  first_bad = -1
  for i, r in enumerate(rows):
    if is_daily_ghost_row(sym_id, r):
      first_bad = i
      break
  if first_bad < 0:
    return rows
  out = rows[:first_bad]
  for i in range(first_bad + 1, len(rows)):
    if not is_daily_ghost_row(sym_id, rows[i]):
      out.append(rows[i])
  return out if out else rows


def is_hourly_ghost_row(sym_id: str, row: list) -> bool:
  if is_crypto7d_sym_id(sym_id) or not isinstance(row, list) or len(row) < 5:
    return False
  try:
    ts_sec = int(row[0])
    o, h, lo, c = float(row[1]), float(row[2]), float(row[3]), float(row[4])
    v = float(row[5]) if (len(row) > 5 and row[5] is not None) else 0.0
  except (TypeError, ValueError):
    return False
  if ts_sec <= 0:
    return False
  tol = 1e-12 * max(1.0, abs(c))
  if not (abs(h - lo) <= tol and abs(o - c) <= tol):
    return False
  kind, mkt = _sym_kind_market(sym_id)
  if kind == "stock" and mkt in ("hk", "cn"):
    cst_wd = (((ts_sec + 8 * 3600) // 86400) + 4) % 7  # 0=Sun..6=Sat
    return cst_wd == 0 or cst_wd == 6
  et_wd, et_hr = _us_et_dow_hour(ts_sec)
  if kind == "stock" and mkt == "us":
    return et_wd == 6 or (et_wd == 0 and et_hr < 20)
  if kind == "fx":
    return et_wd == 6 or (et_wd == 0 and et_hr < 17) or (et_wd == 5 and et_hr >= 17 and v == 0.0)
  if kind == "fut":
    if v <= 10.0 and (et_wd == 6 or (et_wd == 0 and et_hr < 17) or (et_wd == 5 and et_hr >= 17)):
      return True
    if mkt == "us_ct" and et_hr == 17 and v <= 10.0:
      return True
    return False
  if kind == "stock_idx":
    return v == 0.0 and (et_wd == 6 or (et_wd == 0 and et_hr < 18))
  return False


def sanitize_hourly_rows(sym_id: str, rows: list[list]) -> list[list]:
  if is_crypto7d_sym_id(sym_id) or not rows:
    return rows
  first_bad = -1
  for i, r in enumerate(rows):
    if is_hourly_ghost_row(sym_id, r):
      first_bad = i
      break
  if first_bad < 0:
    return rows
  out = rows[:first_bad]
  for i in range(first_bad + 1, len(rows)):
    if not is_hourly_ghost_row(sym_id, rows[i]):
      out.append(rows[i])
  return out if out else rows


class CandleCacheStore:
  """Thread-safe SQLite WAL cache for daily & hourly candles shared by CLI and local server."""

  def __init__(self, path: Path = DEFAULT_DB_PATH) -> None:
    self.path = path.resolve()
    self._lock = threading.Lock()
    self._closed = False
    self._read_pool: queue.LifoQueue[sqlite3.Connection] = queue.LifoQueue(maxsize=16)
    self.path.parent.mkdir(parents=True, exist_ok=True)
    self._conn = sqlite3.connect(str(self.path), check_same_thread=False, timeout=30.0)
    self._conn.execute("PRAGMA journal_mode=WAL;")
    self._conn.execute("PRAGMA synchronous=NORMAL;")
    self._conn.execute("PRAGMA busy_timeout=5000;")
    self._conn.execute(
        """
        CREATE TABLE IF NOT EXISTS candles (
          sym_id TEXT NOT NULL,
          gran TEXT NOT NULL CHECK(gran IN ('daily','hourly')),
          rows_json TEXT NOT NULL,
          alt_fixes_json TEXT NOT NULL DEFAULT '',
          bar_count INTEGER NOT NULL DEFAULT 0,
          earliest TEXT NOT NULL DEFAULT '',
          latest TEXT NOT NULL DEFAULT '',
          fully_loaded INTEGER NOT NULL DEFAULT 0,
          exhausted INTEGER NOT NULL DEFAULT 0,
          hist_ver INTEGER NOT NULL DEFAULT 2,
          saved_ms INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (sym_id, gran)
        )
        """
    )
    cols = {r[1] for r in self._conn.execute("PRAGMA table_info(candles)")}
    if "alt_fixes_json" not in cols:
      self._conn.execute("ALTER TABLE candles ADD COLUMN alt_fixes_json TEXT NOT NULL DEFAULT ''")
    self._conn.execute(
        """
        CREATE TABLE IF NOT EXISTS indicators (
          sym_id TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          daily_sig TEXT NOT NULL DEFAULT '',
          hourly_sig TEXT NOT NULL DEFAULT '',
          tf_count INTEGER NOT NULL DEFAULT 0,
          saved_ms INTEGER NOT NULL DEFAULT 0
        )
        """
    )
    self._conn.commit()

  @contextlib.contextmanager
  def _read_conn(self):
    """Borrow a pooled WAL read-only SQLite connection so UI reads never block on sync writes."""
    conn: sqlite3.Connection | None = None
    try:
      conn = self._read_pool.get_nowait()
    except queue.Empty:
      conn = sqlite3.connect(str(self.path), check_same_thread=False, timeout=10.0)
      conn.execute("PRAGMA query_only=ON;")
      conn.execute("PRAGMA busy_timeout=5000;")
    healthy = True
    try:
      yield conn
    except sqlite3.Error:
      healthy = False
      raise
    finally:
      if conn is not None:
        if healthy and not self._closed:
          try:
            self._read_pool.put_nowait(conn)
            conn = None
          except queue.Full:
            pass
        if conn is not None:
          try:
            conn.close()
          except Exception:
            pass

  def close(self) -> None:
    self._closed = True
    while True:
      try:
        rc = self._read_pool.get_nowait()
        try:
          rc.close()
        except Exception:
          pass
      except queue.Empty:
        break
    with self._lock:
      try:
        self._conn.close()
      except Exception:
        pass

  def get(self, sym_id: str, gran: str) -> dict[str, object] | None:
    if gran not in ("daily", "hourly") or not CANDLE_ID_RE.match(sym_id):
      return None
    with self._read_conn() as conn:
      cur = conn.execute(
          "SELECT rows_json, earliest, latest, fully_loaded, exhausted, hist_ver, saved_ms, alt_fixes_json "
          "FROM candles WHERE sym_id=? AND gran=?",
          (sym_id, gran),
      )
      row = cur.fetchone()
    if not row:
      return None
    try:
      rows = json.loads(row[0])
    except Exception:
      return None
    if not isinstance(rows, list) or not rows:
      return None
    rows = sanitize_daily_rows(sym_id, rows) if gran == "daily" else sanitize_hourly_rows(sym_id, rows)
    rec: dict[str, object] = {
        "id": sym_id,
        "rows": rows,
        "fullyLoaded": bool(row[3]),
        "exhausted": bool(row[4]),
        "histVer": int(row[5]),
        "savedMs": int(row[6]),
    }
    if row[7]:
      try:
        af = json.loads(row[7])
        if isinstance(af, list) and af:
          rec["altFixes"] = af
      except Exception:
        pass
    if gran == "hourly":
      try:
        rec["earliestTs"] = int(row[1]) if row[1] else int(rows[0][0])
        rec["latestTs"] = int(row[2]) if row[2] else int(rows[-1][0])
      except (TypeError, ValueError, IndexError):
        pass
    return rec

  def get_meta(self, sym_id: str, gran: str) -> dict[str, object] | None:
    if gran not in ("daily", "hourly"):
      return None
    with self._read_conn() as conn:
      cur = conn.execute(
          "SELECT bar_count, earliest, latest, fully_loaded, exhausted, hist_ver, saved_ms "
          "FROM candles WHERE sym_id=? AND gran=?",
          (sym_id, gran),
      )
      row = cur.fetchone()
    if not row:
      return None
    return {
        "barCount": int(row[0]),
        "earliest": row[1],
        "latest": row[2],
        "fullyLoaded": bool(row[3]),
        "exhausted": bool(row[4]),
        "histVer": int(row[5]),
        "savedMs": int(row[6]),
    }

  def get_all_meta(self, gran: str) -> dict[str, dict[str, object]]:
    """Return lightweight metadata keyed by sym_id for all cached series of `gran`."""
    if gran not in ("daily", "hourly"):
      return {}
    out: dict[str, dict[str, object]] = {}
    with self._read_conn() as conn:
      cur = conn.execute(
          "SELECT sym_id, bar_count, earliest, latest, fully_loaded, exhausted, hist_ver, saved_ms "
          "FROM candles WHERE gran=?",
          (gran,),
      )
      for row in cur.fetchall():
        out[str(row[0])] = {
            "barCount": int(row[1]),
            "earliest": str(row[2] or ""),
            "latest": str(row[3] or ""),
            "fullyLoaded": bool(row[4]),
            "exhausted": bool(row[5]),
            "histVer": int(row[6]),
            "savedMs": int(row[7]),
        }
    return out

  def get_many(self, sym_ids: list[str], gran: str) -> dict[str, dict[str, object]]:
    """Read multiple cached series in batched SQL queries."""
    if gran not in ("daily", "hourly") or not sym_ids:
      return {}
    clean_ids = [sid for sid in sym_ids if CANDLE_ID_RE.match(sid)]
    if not clean_ids:
      return {}
    out: dict[str, dict[str, object]] = {}
    with self._read_conn() as conn:
      for i in range(0, len(clean_ids), 400):
        chunk = clean_ids[i : i + 400]
        placeholders = ",".join("?" for _ in chunk)
        cur = conn.execute(
            f"SELECT sym_id, rows_json, earliest, latest, fully_loaded, exhausted, hist_ver, saved_ms, alt_fixes_json "
            f"FROM candles WHERE gran=? AND sym_id IN ({placeholders})",
            [gran, *chunk],
        )
        for row in cur.fetchall():
          try:
            rows = json.loads(row[1])
          except Exception:
            continue
          if not isinstance(rows, list) or not rows:
            continue
          sid_str = str(row[0])
          rows = sanitize_daily_rows(sid_str, rows) if gran == "daily" else sanitize_hourly_rows(sid_str, rows)
          rec: dict[str, object] = {
              "id": sid_str,
              "rows": rows,
              "fullyLoaded": bool(row[4]),
              "exhausted": bool(row[5]),
              "histVer": int(row[6]),
              "savedMs": int(row[7]),
          }
          if row[8]:
            try:
              af = json.loads(row[8])
              if isinstance(af, list) and af:
                rec["altFixes"] = af
            except Exception:
              pass
          out[str(row[0])] = rec
    return out

  def put_many_daily(self, items: list[tuple[str, list[list] | None, int]]) -> int:
    """Batch-update daily series in a single SQLite transaction, preserving existing altFixes.

    Pass `rows=None` to bump `saved_ms` in-place without re-serializing unchanged rows.
    """
    if not items:
      return 0
    written = 0
    with self._lock:
      for sym_id, rows, saved_ms in items:
        if not CANDLE_ID_RE.match(sym_id):
          continue
        if rows is None:
          self._conn.execute(
              "UPDATE candles SET saved_ms=? WHERE sym_id=? AND gran='daily'",
              (int(saved_ms), sym_id),
          )
          written += 1
          continue
        if not rows:
          continue
        rows = sanitize_daily_rows(sym_id, rows)
        earliest = str(rows[0][0])
        latest = str(rows[-1][0])
        encoded = json.dumps(rows, separators=(",", ":"))
        self._conn.execute(
            """
            INSERT INTO candles (sym_id, gran, rows_json, alt_fixes_json, bar_count, earliest, latest, fully_loaded, exhausted, hist_ver, saved_ms)
            VALUES (?, 'daily', ?, '', ?, ?, ?, 1, 0, ?, ?)
            ON CONFLICT(sym_id, gran) DO UPDATE SET
              rows_json=excluded.rows_json,
              bar_count=excluded.bar_count,
              earliest=excluded.earliest,
              latest=excluded.latest,
              fully_loaded=1,
              hist_ver=excluded.hist_ver,
              saved_ms=excluded.saved_ms
            """,
            (sym_id, encoded, len(rows), earliest, latest, DAILY_HIST_VERSION, int(saved_ms)),
        )
        written += 1
      self._conn.commit()
    return written

  def _put_unlocked(
      self,
      sym_id: str,
      gran: str,
      rows: list[list],
      *,
      alt_fixes: list[list] | None = None,
      fully_loaded: bool = True,
      exhausted: bool = False,
      hist_ver: int | None = None,
      saved_ms: int | None = None,
      overwrite: bool = False,
  ) -> int:
    if gran not in ("daily", "hourly") or not CANDLE_ID_RE.match(sym_id) or not rows:
      return 0
    ver = hist_ver if hist_ver is not None else (DAILY_HIST_VERSION if gran == "daily" else HOURLY_HIST_VERSION)
    now_ms = int(saved_ms if saved_ms is not None else time.time() * 1000)
    final_rows = sanitize_daily_rows(sym_id, rows) if gran == "daily" else sanitize_hourly_rows(sym_id, rows)
    final_full = bool(fully_loaded)
    final_exh = bool(exhausted)
    af_map: dict[object, list] = {}
    if not overwrite:
      cur = self._conn.execute(
          "SELECT rows_json, fully_loaded, exhausted, hist_ver, alt_fixes_json FROM candles WHERE sym_id=? AND gran=?",
          (sym_id, gran),
      )
      prev = cur.fetchone()
      if prev:
        if int(prev[3]) == ver:
          if prev[4]:
            try:
              for pair in json.loads(prev[4]):
                if isinstance(pair, list) and len(pair) == 2 and isinstance(pair[1], list):
                  af_map[pair[0]] = pair[1]
            except Exception:
              pass
          try:
            old_rows = json.loads(prev[0])
          except Exception:
            old_rows = []
          if isinstance(old_rows, list) and old_rows:
            old_rows = sanitize_daily_rows(sym_id, old_rows) if gran == "daily" else sanitize_hourly_rows(sym_id, old_rows)
          if isinstance(old_rows, list) and len(old_rows) > len(final_rows) and not fully_loaded and not exhausted:
            merged = {r[0]: r for r in old_rows if isinstance(r, list) and len(r) >= 5}
            for r in final_rows:
              if isinstance(r, list) and len(r) >= 5:
                merged[r[0]] = r
            final_rows = [merged[k] for k in sorted(merged.keys())]
            final_full = bool(prev[1]) or final_full
            final_exh = bool(prev[2]) or final_exh
    if isinstance(alt_fixes, list):
      for pair in alt_fixes:
        if isinstance(pair, list) and len(pair) == 2 and isinstance(pair[1], list):
          af_map[pair[0]] = pair[1]
    if gran == "hourly" and len(final_rows) > MAX_HOURLY_ROWS:
      final_rows = final_rows[-MAX_HOURLY_ROWS:]
    earliest = str(final_rows[0][0])
    latest = str(final_rows[-1][0])
    encoded = json.dumps(final_rows, separators=(",", ":"))
    encoded_af = json.dumps([[k, af_map[k]] for k in sorted(af_map.keys())], separators=(",", ":")) if af_map else ""
    self._conn.execute(
        """
        INSERT INTO candles (sym_id, gran, rows_json, alt_fixes_json, bar_count, earliest, latest, fully_loaded, exhausted, hist_ver, saved_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sym_id, gran) DO UPDATE SET
          rows_json=excluded.rows_json,
          alt_fixes_json=excluded.alt_fixes_json,
          bar_count=excluded.bar_count,
          earliest=excluded.earliest,
          latest=excluded.latest,
          fully_loaded=excluded.fully_loaded,
          exhausted=excluded.exhausted,
          hist_ver=excluded.hist_ver,
          saved_ms=excluded.saved_ms
        """,
        (sym_id, gran, encoded, encoded_af, len(final_rows), earliest, latest, int(final_full), int(final_exh), ver, now_ms),
    )
    return len(final_rows)

  def put(
      self,
      sym_id: str,
      gran: str,
      rows: list[list],
      *,
      alt_fixes: list[list] | None = None,
      fully_loaded: bool = True,
      exhausted: bool = False,
      hist_ver: int | None = None,
      saved_ms: int | None = None,
      overwrite: bool = False,
  ) -> int:
    if gran not in ("daily", "hourly") or not CANDLE_ID_RE.match(sym_id) or not rows:
      return 0
    with self._lock:
      cnt = self._put_unlocked(
          sym_id,
          gran,
          rows,
          alt_fixes=alt_fixes,
          fully_loaded=fully_loaded,
          exhausted=exhausted,
          hist_ver=hist_ver,
          saved_ms=saved_ms,
          overwrite=overwrite,
      )
      if cnt:
        self._conn.commit()
    return cnt

  def put_many(self, items: list[dict[str, object]]) -> int:
    """Batch-upsert multiple daily/hourly candle records in a single SQLite transaction."""
    if not items:
      return 0
    wrote = 0
    default_ms = int(time.time() * 1000)
    with self._lock:
      for item in items:
        if not isinstance(item, dict):
          continue
        sym_id = str(item.get("id") or "").strip()
        gran = str(item.get("gran") or "daily").strip().lower()
        rows = item.get("rows")
        if gran not in ("daily", "hourly") or not CANDLE_ID_RE.match(sym_id) or not isinstance(rows, list) or not rows:
          continue
        raw_af = item.get("altFixes")
        alt_fixes = raw_af if isinstance(raw_af, list) else None
        cnt = self._put_unlocked(
            sym_id,
            gran,
            rows,
            alt_fixes=alt_fixes,
            fully_loaded=bool(item.get("fullyLoaded", True)),
            exhausted=bool(item.get("exhausted", False)),
            hist_ver=int(item.get("histVer") or (DAILY_HIST_VERSION if gran == "daily" else HOURLY_HIST_VERSION)),
            saved_ms=int(item.get("savedMs") or default_ms),
            overwrite=bool(item.get("overwrite", False)),
        )
        if cnt:
          wrote += 1
      if wrote:
        self._conn.commit()
    return wrote

  def get_indicator(self, sym_id: str) -> dict[str, object] | None:
    if not CANDLE_ID_RE.match(sym_id):
      return None
    with self._read_conn() as conn:
      row = conn.execute(
          "SELECT payload_json FROM indicators WHERE sym_id=?",
          (sym_id,),
      ).fetchone()
    if not row:
      return None
    try:
      rec = json.loads(row[0])
      return rec if isinstance(rec, dict) and isinstance(rec.get("tfs"), dict) else None
    except Exception:
      return None

  def get_indicators_many(self, sym_ids: list[str]) -> dict[str, dict[str, object]]:
    if not sym_ids:
      return {}
    clean_ids = [sid for sid in sym_ids if CANDLE_ID_RE.match(sid)]
    if not clean_ids:
      return {}
    out: dict[str, dict[str, object]] = {}
    with self._read_conn() as conn:
      for i in range(0, len(clean_ids), 400):
        chunk = clean_ids[i : i + 400]
        placeholders = ",".join("?" for _ in chunk)
        cur = conn.execute(
            f"SELECT sym_id, payload_json FROM indicators WHERE sym_id IN ({placeholders})",
            chunk,
        )
        for sid, raw in cur.fetchall():
          try:
            rec = json.loads(raw)
            if isinstance(rec, dict) and isinstance(rec.get("tfs"), dict):
              out[str(sid)] = rec
          except Exception:
            continue
    return out

  def get_all_indicator_sigs(self) -> dict[str, tuple[str, str, int]]:
    out: dict[str, tuple[str, str, int]] = {}
    with self._read_conn() as conn:
      for sid, d_sig, h_sig, saved_ms in conn.execute(
          "SELECT sym_id, daily_sig, hourly_sig, saved_ms FROM indicators"
      ).fetchall():
        out[str(sid)] = (str(d_sig or ""), str(h_sig or ""), int(saved_ms or 0))
    return out

  def _merge_indicator_unlocked(self, partial: dict[str, object]) -> bool:
    sid = str(partial.get("id") or "").strip()
    tfs = partial.get("tfs")
    if not sid or not CANDLE_ID_RE.match(sid) or not isinstance(tfs, dict) or not tfs:
      return False
    row = self._conn.execute(
        "SELECT payload_json FROM indicators WHERE sym_id=?",
        (sid,),
    ).fetchone()
    existing: dict[str, object] = {}
    if row:
      try:
        parsed = json.loads(row[0])
        if isinstance(parsed, dict):
          existing = parsed
      except Exception:
        existing = {}
    merged_tfs: dict[str, object] = {}
    if isinstance(existing.get("tfs"), dict):
      merged_tfs.update(existing["tfs"])
    merged_tfs.update(tfs)
    saved_ms = int(partial.get("savedMs") or int(time.time() * 1000))
    daily_sig = str(partial["dailySig"]) if partial.get("dailySig") is not None else str(existing.get("dailySig") or "")
    hourly_sig = str(partial["hourlySig"]) if partial.get("hourlySig") is not None else str(existing.get("hourlySig") or "")
    d_meta = partial["dMeta"] if partial.get("dMeta") is not None else existing.get("dMeta")
    h_meta = partial["hMeta"] if partial.get("hMeta") is not None else existing.get("hMeta")
    mtv = partial["mtv"] if partial.get("mtv") is not None else existing.get("mtv")
    final_rec: dict[str, object] = {
        "id": sid,
        "v": int(partial.get("v") or ind_calc.IND_CACHE_VERSION),
        "savedMs": saved_ms,
        "dailySig": daily_sig,
        "hourlySig": hourly_sig,
        "dMeta": d_meta,
        "hMeta": h_meta,
        "tfs": merged_tfs,
    }
    if mtv is not None:
      final_rec["mtv"] = mtv
    encoded = json.dumps(final_rec, separators=(",", ":"))
    self._conn.execute(
        """
        INSERT INTO indicators (sym_id, payload_json, daily_sig, hourly_sig, tf_count, saved_ms)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(sym_id) DO UPDATE SET
          payload_json=excluded.payload_json,
          daily_sig=excluded.daily_sig,
          hourly_sig=excluded.hourly_sig,
          tf_count=excluded.tf_count,
          saved_ms=excluded.saved_ms
        """,
        (sid, encoded, daily_sig, hourly_sig, len(merged_tfs), saved_ms),
    )
    return True

  def put_indicator(self, partial: dict[str, object]) -> bool:
    with self._lock:
      ok = self._merge_indicator_unlocked(partial)
      if ok:
        self._conn.commit()
    return ok

  def put_indicators_many(self, partials: list[dict[str, object]]) -> int:
    if not partials:
      return 0
    wrote = 0
    with self._lock:
      for p in partials:
        if isinstance(p, dict) and self._merge_indicator_unlocked(p):
          wrote += 1
      if wrote:
        self._conn.commit()
    return wrote

  def stats(self, include_ids: bool = True) -> dict[str, object]:
    with self._read_conn() as conn:
      if include_ids:
        daily_ids = [r[0] for r in conn.execute("SELECT sym_id FROM candles WHERE gran='daily'")]
        hourly_ids = [r[0] for r in conn.execute("SELECT sym_id FROM candles WHERE gran='hourly'")]
        ind_ids = [r[0] for r in conn.execute("SELECT sym_id FROM indicators")]
        cnt_daily = len(daily_ids)
        cnt_hourly = len(hourly_ids)
        cnt_ind = len(ind_ids)
      else:
        daily_ids = hourly_ids = ind_ids = None
        cnt_daily = int(conn.execute("SELECT COUNT(*) FROM candles WHERE gran='daily'").fetchone()[0])
        cnt_hourly = int(conn.execute("SELECT COUNT(*) FROM candles WHERE gran='hourly'").fetchone()[0])
        cnt_ind = int(conn.execute("SELECT COUNT(*) FROM indicators").fetchone()[0])
      row = conn.execute("SELECT MAX(saved_ms) FROM candles").fetchone()
    db_size = 0
    for suffix in ("", "-wal", "-shm"):
      p = Path(str(self.path) + suffix)
      if p.is_file():
        db_size += p.stat().st_size
    out: dict[str, object] = {
        "countDaily": cnt_daily,
        "countHourly": cnt_hourly,
        "countIndicators": cnt_ind,
        "dbSizeBytes": db_size,
        "updatedMs": int(row[0] or 0) if row else 0,
    }
    if include_ids:
      out["dailyIds"] = daily_ids
      out["hourlyIds"] = hourly_ids
      out["indicatorIds"] = ind_ids
    return out

  def clear(self, gran: str | None = None) -> None:
    with self._lock:
      if gran in ("daily", "hourly"):
        self._conn.execute("DELETE FROM candles WHERE gran=?", (gran,))
      elif gran == "indicators":
        self._conn.execute("DELETE FROM indicators")
      else:
        self._conn.execute("DELETE FROM candles")
        self._conn.execute("DELETE FROM indicators")
      self._conn.commit()
      try:
        self._conn.execute("VACUUM")
      except Exception:
        pass


def _extract_js_catalog_symbols(js_path: Path = SYMBOLS_JS_PATH) -> list[dict[str, object]]:
  """Parse curated built-in symbol definitions directly from symbols-data.js so CLI never drifts."""
  if not js_path.is_file():
    return []
  text = js_path.read_text(encoding="utf-8")
  syms: list[dict[str, object]] = []
  seen: set[str] = set()

  def add(item: dict[str, object]) -> None:
    sid = str(item.get("id") or "")
    if not sid or sid in seen:
      return
    seen.add(sid)
    syms.append(item)

  # 1. makeSpot("BTC", ...)
  for m in re.finditer(r'makeSpot\(\s*"([A-Z0-9]+)"', text):
    base = m.group(1)
    add({"id": f"{base}-USD", "label": f"{base}/USD", "provider": "coinbase", "group": "crypto", "curated": True})

  # 2. makeFx("EUR/USD", "EUR=", ...)
  for m in re.finditer(r'makeFx\(\s*"([^"]+)"\s*,\s*"([^"]+)"', text):
    lbl, cnbc = m.group(1), m.group(2)
    pair = re.sub(r"[^A-Z0-9]", "", lbl.upper())
    add({"id": f"FX:{pair}", "label": lbl, "provider": "cnbc", "cnbc_sym": cnbc, "group": "fx", "curated": True})

  # 3. FX_EXTRA_RAW lines: "AUD/CAD|AUDCAD=|..."
  for m in re.finditer(r'"([A-Z]{3}/[A-Z]{3})\|([A-Z0-9]+=)\|', text):
    lbl, cnbc = m.group(1), m.group(2)
    pair = lbl.replace("/", "")
    add({"id": f"FX:{pair}", "label": lbl, "provider": "cnbc", "cnbc_sym": cnbc, "group": "fx", "curated": True})

  # 4. makeFut("ES1!", "@SP.1", ...)
  for m in re.finditer(r'makeFut\(\s*"([^"]+)"\s*,\s*"([^"]+)"', text):
    lbl, cnbc = m.group(1).strip(), m.group(2).strip()
    sid = f"FUT:{lbl}"
    entry: dict[str, object] = {"id": sid, "label": lbl, "provider": "cnbc", "cnbc_sym": cnbc, "group": "comm_fut", "curated": True}
    if alt_bars_feeds.get_alt_bars_spec(sid):
      entry["alt_bars_id"] = sid
      entry["hist_ver"] = alt_bars_feeds.get_alt_bars_hist_ver(sid, DAILY_HIST_VERSION)
    add(entry)

  # 5. Object literals with provider: "cnbc" | "qq" | "fng" | "index"
  for m in re.finditer(r"\{[^{}]*?\bid:\s*\"([^\"]+)\"[^{}]*?\bprovider:\s*\"(cnbc|qq|fng|index)\"[^{}]*?\}", text):
    block = m.group(0)
    sid = m.group(1)
    prov = m.group(2)
    lbl_m = re.search(r'\blabel:\s*"([^"]+)"', block)
    cnbc_m = re.search(r'\bcnbcSym:\s*"([^"]+)"', block)
    qq_m = re.search(r'\bqqSym:\s*"([^"]+)"', block)
    fng_m = re.search(r'\bfngSrc:\s*"([^"]+)"', block)
    tv_m = re.search(r'\btvSym:\s*"([^"]+)"', block)
    bench_m = re.search(r"\bbenchCol:\s*(\d+)\b", block)
    tag_m = re.search(r'\btag:\s*"([^"]+)"', block)
    kind_m = re.search(r'\bkind:\s*"([^"]+)"', block)
    mkt_m = re.search(r'\bmarket:\s*"([^"]+)"', block)
    no_hr = bool(re.search(r"\bnoHourly:\s*true\b", block))
    close_only = bool(re.search(r"\bcloseOnly:\s*true\b", block))
    cnbc_daily_only = bool(re.search(r"\bcnbcDailyOnly:\s*true\b", block))
    crypto_7d = bool(re.search(r"\bcrypto7d:\s*true\b", block))
    tag = tag_m.group(1) if tag_m else ""
    grp = "indices"
    if tag == "CMDTY IDX":
      grp = "comm_fut"
    elif prov == "index" or tag in ("CRYPTO IDX", "DEFI", "SENTIMENT"):
      grp = "crypto"
    is_bench = bool(bench_m)
    add({
        "id": sid,
        "label": lbl_m.group(1) if lbl_m else sid,
        "provider": prov,
        "cnbc_sym": cnbc_m.group(1) if cnbc_m else sid,
        "qq_sym": qq_m.group(1) if qq_m else "",
        "fng_src": fng_m.group(1) if fng_m else "",
        "tv_sym": tv_m.group(1) if tv_m else "",
        "bench_col": int(bench_m.group(1)) if bench_m else 0,
        "kind": kind_m.group(1) if kind_m else "",
        "market": mkt_m.group(1) if mkt_m else "",
        "no_hourly": no_hr or prov == "fng" or (prov == "index" and (is_bench or not tv_m)),
        "close_only": close_only,
        "cnbc_daily_only": cnbc_daily_only,
        "crypto7d": crypto_7d or prov == "index",
        "vol_mult": 100,
        "group": grp,
        "curated": True,
    })

  # 6. Popular stocks / HK / CN
  for m in re.finditer(r'makeStock\(\s*"([^"]+)"', text):
    t = m.group(1).upper()
    add({"id": f"US:{t}", "label": t, "provider": "cnbc", "cnbc_sym": t, "group": "us", "curated": True})
  for m in re.finditer(r'makeHkStock\(\s*"([^"]+)"', text):
    code = _pad_hk_code(m.group(1))
    if code:
      add({"id": f"HK:{code}", "label": f"{code}.HK", "provider": "cnbc", "cnbc_sym": f"{int(code)}-HK", "group": "hk_cn", "curated": True})
  for m in re.finditer(r'makeCnStock\(\s*"([^"]+)"', text):
    raw = m.group(1).upper()
    code = re.sub(r"\D", "", raw)[:6]
    if len(code) == 6:
      mkt = "SH" if ".SS" in raw else ("SZ" if ".SZ" in raw else ("BJ" if ".BJ" in raw else _infer_cn_market(code)))
      add({"id": f"{mkt}:{code}", "label": raw, "provider": "qq", "qq_sym": f"{mkt.lower()}{code}", "vol_mult": 100, "group": "hk_cn", "curated": True})

  return syms


def load_all_symbols(
    base_dir: Path = BASE_DIR,
    *,
    scope: str = "all",
    include_live_coinbase: bool = False,
) -> list[dict[str, object]]:
  """Build deduplicated symbol universe matching market_charts.html."""
  by_id: dict[str, dict[str, object]] = {}

  def add(item: dict[str, object]) -> None:
    sid = str(item.get("id") or "")
    if sid and sid not in by_id:
      by_id[sid] = item

  for item in _extract_js_catalog_symbols(base_dir / "src" / "js" / "01-catalog" / "symbols-data.js"):
    add(item)

  if include_live_coinbase and scope in ("all", "crypto"):
    try:
      prods = fetch_json(f"{CB_API}/products", timeout=10)
      if isinstance(prods, list):
        for p in prods:
          if not isinstance(p, dict):
            continue
          if p.get("quote_currency") != "USD" or p.get("status") != "online" or p.get("trading_disabled"):
            continue
          pid = str(p.get("id") or "").upper()
          base = str(p.get("base_currency") or "").upper()
          if pid and base:
            add({"id": pid, "label": f"{base}/USD", "provider": "coinbase", "group": "crypto", "curated": False})
    except Exception:
      pass

  us_csv = base_dir / "us_stocks_list.csv"
  if us_csv.is_file():
    with us_csv.open("r", encoding="utf-8", newline="") as f:
      for row in csv.DictReader(f):
        t = (row.get("symbol") or "").strip().upper()
        if t:
          add({"id": f"US:{t}", "label": t, "provider": "cnbc", "cnbc_sym": t, "group": "us", "curated": False})

  hkcn_csv = base_dir / "hk_cn_stocks_list.csv"
  if hkcn_csv.is_file():
    with hkcn_csv.open("r", encoding="utf-8", newline="") as f:
      for row in csv.DictReader(f):
        sym = (row.get("symbol") or "").strip().upper()
        ex = (row.get("exchange") or "").strip().upper()
        if not sym:
          continue
        if ex == "HK" or sym.endswith(".HK"):
          code = _pad_hk_code(sym)
          if code:
            add({"id": f"HK:{code}", "label": f"{code}.HK", "provider": "cnbc", "cnbc_sym": f"{int(code)}-HK", "group": "hk_cn", "curated": False})
        else:
          code = re.sub(r"\D", "", sym)[:6]
          if len(code) == 6:
            mkt = "SH" if sym.endswith(".SS") or ex in ("SH", "STAR") else ("SZ" if sym.endswith(".SZ") or ex == "SZ" else ("BJ" if sym.endswith(".BJ") or ex == "BJ" else _infer_cn_market(code)))
            add({"id": f"{mkt}:{code}", "label": sym, "provider": "qq", "qq_sym": f"{mkt.lower()}{code}", "vol_mult": 100, "group": "hk_cn", "curated": False})

  wl_ids: list[str] = []
  state_path = base_dir / "user_state.json"
  if state_path.is_file():
    try:
      st = json.loads(state_path.read_text(encoding="utf-8"))
      st_map = st.get("state") if isinstance(st, dict) and isinstance(st.get("state"), dict) else st
      wls = st_map.get("tv.watchlists") if isinstance(st_map, dict) else None
      if isinstance(wls, dict) and isinstance(wls.get("lists"), list):
        for wl in wls["lists"]:
          if isinstance(wl, dict) and isinstance(wl.get("items"), list):
            for it in wl["items"]:
              if isinstance(it, str) and it:
                wl_ids.append(it)
    except Exception:
      pass

  if scope == "watchlist":
    return [by_id[i] for i in dict.fromkeys(wl_ids) if i in by_id]
  if scope == "curated":
    return [v for v in by_id.values() if v.get("curated")]
  if scope in ("us", "hk_cn", "crypto", "indices", "comm_fut", "fx"):
    return [v for v in by_id.values() if v.get("group") == scope]
  return list(by_id.values())


def _sym_hist_ver(sym: dict[str, object], gran: str) -> int:
  hv = sym.get("hist_ver")
  if isinstance(hv, int) and hv > 0:
    return hv
  return DAILY_HIST_VERSION if gran == "daily" else HOURLY_HIST_VERSION


def _fetch_alt_bars_daily(sym: dict[str, object], existing_rows: list[list], force: bool) -> list[list]:
  sid = str(sym.get("alt_bars_id") or sym["id"]).strip().upper()
  try:
    res = alt_bars_feeds.fetch_alt_bars(sid, "daily")
    rows = res.get("rows") if isinstance(res, dict) else []
    if isinstance(rows, list) and rows:
      return rows
  except Exception:
    pass
  return _fetch_cnbc_daily(sym, existing_rows, force)


def _fetch_alt_bars_hourly(sym: dict[str, object], existing_rows: list[list], force: bool, exhausted: bool = False) -> tuple[list[list], bool]:
  sid = str(sym.get("alt_bars_id") or sym["id"]).strip().upper()
  try:
    res = alt_bars_feeds.fetch_alt_bars(sid, "hourly")
    rows = res.get("rows") if isinstance(res, dict) else []
    if isinstance(rows, list) and rows:
      return rows, bool(res.get("exhausted", True))
  except Exception:
    pass
  return _fetch_cnbc_hourly(sym, existing_rows, force, exhausted=exhausted)


def _rollup_cnbc_futures_hourly_by_trade_date(h_bars: list[dict[str, object]]) -> dict[str, dict[str, float]]:
  by_day: dict[str, dict[str, float]] = {}
  if not isinstance(h_bars, list):
    return by_day
  for b in h_bars:
    if not isinstance(b, dict):
      continue
    tt = str(b.get("tradeTime") or "")
    ms = _parse_num(b.get("tradeTimeinMills"))
    if len(tt) < 8 and not (math.isfinite(ms) and ms > 0):
      continue
    c = _parse_num(b.get("close"))
    if not math.isfinite(c) or c <= 0:
      continue
    o_raw = _parse_num(b.get("open"))
    h_raw = _parse_num(b.get("high"))
    l_raw = _parse_num(b.get("low"))
    v_raw = _parse_num(b.get("volume"))
    o = o_raw if (math.isfinite(o_raw) and o_raw > 0) else c
    hi = max(h_raw, o, c) if (math.isfinite(h_raw) and h_raw > 0) else max(o, c)
    lo = min(l_raw, o, c) if (math.isfinite(l_raw) and l_raw > 0) else min(o, c)
    v = v_raw if (math.isfinite(v_raw) and v_raw > 0) else 0.0
    if hi == lo and v <= 5:
      continue
    dk = f"{tt[:4]}-{tt[4:6]}-{tt[6:8]}" if len(tt) >= 8 else ""
    if math.isfinite(ms) and ms > 0:
      dt_et = datetime.datetime.fromtimestamp(ms / 1000.0, tz=_US_ET_TZ)
      # Sun(6), Mon(0), Tue(1), Wed(2), Thu(3) >= 18:00 ET rolls into next Globex trade date
      if dt_et.weekday() in (6, 0, 1, 2, 3) and dt_et.hour >= 18:
        dk = (dt_et.date() + datetime.timedelta(days=1)).isoformat()
      else:
        dk = dt_et.date().isoformat()
    if len(dk) != 10:
      continue
    try:
      wd = datetime.date.fromisoformat(dk).weekday()
    except ValueError:
      continue
    if wd >= 5 or dk.endswith("-12-25") or dk.endswith("-01-01"):
      continue
    cur = by_day.get(dk)
    if cur is None:
      by_day[dk] = {"o": o, "h": hi, "l": lo, "c": c, "v": v, "count": 1.0}
    else:
      if hi > cur["h"]:
        cur["h"] = hi
      if lo < cur["l"]:
        cur["l"] = lo
      cur["c"] = c
      cur["v"] += v
      cur["count"] += 1.0
  return by_day


def _is_fut_sym(sym: dict[str, object]) -> bool:
  if not isinstance(sym, dict):
    return False
  return str(sym.get("kind") or "").lower() == "fut" or str(sym.get("id") or "").upper().startswith("FUT:")


def repair_cnbc_futures_daily_rows(
    sym: dict[str, object],
    raw_bars: list[dict[str, object]],
    parsed_rows: list[list],
    hourly_by_day: dict[str, dict[str, float]],
) -> list[list]:
  if not _is_fut_sym(sym) or sym.get("close_only") or not parsed_rows or not hourly_by_day:
    return parsed_rows
  raw_by_date: dict[str, tuple[float, float, float, float, float]] = {}
  if isinstance(raw_bars, list):
    for b in raw_bars[-6:]:
      if not isinstance(b, dict):
        continue
      tt = str(b.get("tradeTime") or "")
      if len(tt) < 8:
        continue
      dk = f"{tt[:4]}-{tt[4:6]}-{tt[6:8]}"
      raw_by_date[dk] = (
          _parse_num(b.get("open")),
          _parse_num(b.get("high")),
          _parse_num(b.get("low")),
          _parse_num(b.get("close")),
          _parse_num(b.get("volume")),
      )
  h_keys = sorted(hourly_by_day.keys())
  out = [list(r) for r in parsed_rows]
  start_idx = max(0, len(out) - 3)
  for i in range(start_idx, len(out)):
    r = out[i]
    if len(r) < 6:
      continue
    dk = str(r[0] or "")
    h_day = hourly_by_day.get(dk)
    if not h_day or h_day["count"] < 4 or not (h_day["h"] > h_day["l"]):
      continue
    o_d, h_d, l_d, c_d = float(r[1]), float(r[2]), float(r[3]), float(r[4])
    v_d = float(r[5] or 0)
    if c_d <= 0:
      continue
    close_diff = abs(h_day["c"] - c_d) / max(c_d, 1e-9)
    if close_diff > 0.025:
      continue
    raw = raw_by_date.get(dk)
    o_raw = raw[0] if raw else o_d
    h_raw = raw[1] if raw else h_d
    l_raw = raw[2] if raw else l_d
    h_next = None
    for k in h_keys:
      if k > dk:
        h_next = hourly_by_day[k]
        break
    zero_ohl = (not math.isfinite(o_raw) or o_raw <= 0) or (not math.isfinite(h_raw) or h_raw <= 0) or (not math.isfinite(l_raw) or l_raw <= 0)
    close_outside_raw_hl = math.isfinite(l_raw) and math.isfinite(h_raw) and l_raw > 0 and h_raw > 0 and (c_d < l_raw * (1.0 - 1e-5) or c_d > h_raw * (1.0 + 1e-5))
    open_matches_next_day = bool(
        h_next and h_next["o"] > 0 and math.isfinite(o_raw) and o_raw > 0
        and abs(o_raw - h_next["o"]) / h_next["o"] <= 1e-4
        and abs(o_raw - h_day["o"]) / h_day["o"] > 1e-4
    )
    open_mismatch_low_vol = bool(
        math.isfinite(o_raw) and o_raw > 0
        and abs(o_raw - h_day["o"]) / h_day["o"] > 5e-4
        and (v_d <= 0 or (h_day["v"] > 0 and v_d < h_day["v"] * 0.35))
        and close_diff <= 0.015
        and c_d >= h_day["l"] * 0.998 and c_d <= h_day["h"] * 1.002
        and (h_day["h"] > h_d * 1.0005 or h_day["l"] < l_d * 0.9995)
    )
    if zero_ohl or close_outside_raw_hl or open_matches_next_day or open_mismatch_low_vol:
      out[i] = [
          dk,
          h_day["o"],
          max(h_day["h"], c_d),
          min(h_day["l"], c_d),
          c_d,
          max(v_d, round(h_day["v"])),
      ]
  return out


def _maybe_repair_cnbc_futures_daily(sym: dict[str, object], raw_bars: list[dict[str, object]], parsed_rows: list[list]) -> list[list]:
  if not _is_fut_sym(sym) or sym.get("close_only") or sym.get("alt_bars_id") or not parsed_rows:
    return parsed_rows
  last_dk = str(parsed_rows[-1][0] or "")
  if not last_dk or last_dk < _add_days_iso(_utc_today_iso(), -7):
    return parsed_rows
  try:
    cnbc_sym = quote(str(sym.get("cnbc_sym") or sym["id"]), safe="")
    end_ts = (int(time.time()) // HOUR_SEC) * HOUR_SEC + HOUR_SEC
    start_ts = end_ts - 6 * DAY_SEC
    url = f"{CNBC_BARS_API}/{cnbc_sym}/1H/{_fmt_cnbc_ts(start_ts)}/{_fmt_cnbc_ts(end_ts)}/adjusted/UTC.json"
    payload = fetch_json(url, timeout=15, retries=2, user_agent=BROWSER_UA)
    h_bars = ((payload or {}).get("barData") or {}).get("priceBars") or []
    if not h_bars:
      return parsed_rows
    return repair_cnbc_futures_daily_rows(sym, raw_bars, parsed_rows, _rollup_cnbc_futures_hourly_by_trade_date(h_bars))
  except Exception:
    return parsed_rows


def _fetch_cnbc_daily(sym: dict[str, object], existing_rows: list[list], force: bool) -> list[list]:
  sid = str(sym.get("id") or "")
  today = _utc_today_iso()
  is_delta = (not force) and bool(existing_rows)
  start_str = (_add_days_iso(str(existing_rows[-1][0]), -7).replace("-", "") + "000000") if is_delta else CNBC_DAILY_EARLIEST
  end_str = _add_days_iso(today, 2).replace("-", "") + "000000"
  cnbc_sym = quote(str(sym.get("cnbc_sym") or sym["id"]), safe="")
  url = f"{CNBC_BARS_API}/{cnbc_sym}/1D/{start_str}/{end_str}/adjusted/EST5EDT.json"
  payload = fetch_json(url, timeout=15, retries=3, user_agent=BROWSER_UA)
  bars = ((payload or {}).get("barData") or {}).get("priceBars") or []
  flat_only = bool(sym.get("close_only"))
  parsed: list[list] = []
  pc = float(existing_rows[-1][4]) if is_delta else None
  for b in bars:
    if not isinstance(b, dict):
      continue
    tt = str(b.get("tradeTime") or "")
    if len(tt) < 8:
      continue
    c = _parse_num(b.get("close"))
    if not math.isfinite(c) or c <= 0:
      continue
    o_raw = _parse_num(b.get("open"))
    h_raw = _parse_num(b.get("high"))
    l_raw = _parse_num(b.get("low"))
    v_raw = _parse_num(b.get("volume"))
    o = o_raw if (not flat_only and math.isfinite(o_raw) and o_raw > 0) else (pc if pc is not None else c)
    h = max(h_raw, o, c) if (not flat_only and math.isfinite(h_raw) and h_raw > 0) else max(o, c)
    lo = min(l_raw, o, c) if (not flat_only and math.isfinite(l_raw) and l_raw > 0) else min(o, c)
    v = v_raw if (math.isfinite(v_raw) and v_raw > 0) else 0
    parsed.append([f"{tt[:4]}-{tt[4:6]}-{tt[6:8]}", o, h, lo, c, v])
    pc = c
  parsed = sanitize_daily_rows(sid, parsed)
  if _is_fut_sym(sym) and parsed:
    parsed = _maybe_repair_cnbc_futures_daily(sym, bars, parsed)
  if is_delta:
    by_d = {r[0]: r for r in sanitize_daily_rows(sid, existing_rows)}
    for r in parsed:
      by_d[r[0]] = r
    return sanitize_daily_rows(sid, [by_d[k] for k in sorted(by_d.keys())])
  return parsed


def _fetch_cnbc_hourly(sym: dict[str, object], existing_rows: list[list], force: bool, exhausted: bool = False) -> tuple[list[list], bool]:
  now_hr = (int(time.time()) // HOUR_SEC) * HOUR_SEC
  earliest_lim = 1262304000  # 2010-01-01T00:00:00Z
  by_ts: dict[int, list] = {} if force else {int(r[0]): r for r in existing_rows if isinstance(r, list) and len(r) >= 5}
  reached_exh = (not force) and exhausted
  is_delta_only = (not force) and (len(by_ts) >= 2100 or reached_exh) and bool(by_ts)
  cnbc_sym = quote(str(sym.get("cnbc_sym") or sym["id"]), safe="")

  def _pull_chunk(s_ts: int, e_ts: int) -> tuple[int, int]:
    url = f"{CNBC_BARS_API}/{cnbc_sym}/1H/{_fmt_cnbc_ts(s_ts)}/{_fmt_cnbc_ts(e_ts)}/adjusted/UTC.json"
    payload = fetch_json(url, timeout=15, retries=3, user_agent=BROWSER_UA)
    bars = ((payload or {}).get("barData") or {}).get("priceBars") or []
    cnt = 0
    min_ts = e_ts
    for b in bars:
      if not isinstance(b, dict):
        continue
      ms = _parse_num(b.get("tradeTimeinMills"))
      if not math.isfinite(ms):
        continue
      ts = int(ms // (HOUR_SEC * 1000)) * HOUR_SEC
      if ts > now_hr + HOUR_SEC:
        continue
      o = _parse_num(b.get("open"))
      h = _parse_num(b.get("high"))
      lo = _parse_num(b.get("low"))
      c = _parse_num(b.get("close"))
      v_raw = _parse_num(b.get("volume"))
      if not all(math.isfinite(x) and x > 0 for x in (o, h, lo, c)):
        continue
      hi = max(o, h, lo, c)
      lw = min(o, h, lo, c)
      v = v_raw if (math.isfinite(v_raw) and v_raw > 0) else 0
      prev = by_ts.get(ts)
      if prev is not None:
        prev[2] = max(prev[2], hi)
        prev[3] = min(prev[3], lw)
        prev[4] = c
        prev[5] += v
      else:
        by_ts[ts] = [ts, o, hi, lw, c, v]
      cnt += 1
      if ts < min_ts:
        min_ts = ts
    return cnt, min_ts

  if is_delta_only:
    latest = max(by_ts.keys())
    try:
      _pull_chunk(max(earliest_lim, latest - 2 * HOUR_SEC), now_hr + HOUR_SEC)
    except Exception:
      pass
  else:
    if by_ts:
      latest = max(by_ts.keys())
      if now_hr - latest >= HOUR_SEC:
        try:
          _pull_chunk(max(earliest_lim, latest - 2 * HOUR_SEC), now_hr + HOUR_SEC)
        except Exception:
          pass
    c_end = (min(by_ts.keys()) - HOUR_SEC) if by_ts else (now_hr + HOUR_SEC)
    empty_streak = 0
    for _ in range(10):
      if len(by_ts) >= 2400 or c_end < earliest_lim:
        break
      c_start = max(earliest_lim, c_end - CNBC_HOURLY_CHUNK_SEC)
      try:
        cnt, min_ts = _pull_chunk(c_start, c_end)
      except Exception:
        break
      if cnt == 0:
        empty_streak += 1
        if empty_streak >= 2:
          reached_exh = True
          break
      else:
        empty_streak = 0
      next_floor = min_ts if (cnt >= 1000 and min_ts > c_start) else c_start
      if next_floor >= c_end:
        break
      c_end = next_floor - HOUR_SEC
  sid = str(sym.get("id") or "")
  return sanitize_hourly_rows(sid, [by_ts[k] for k in sorted(by_ts.keys())]), reached_exh


def _fetch_qq_daily_chunk(qq_sym: str, end_date: str, vol_mult: int) -> list[list]:
  start_part = "1990-01-01" if end_date else ""
  url = f"{QQ_DAILY_API}?param={quote(qq_sym, safe='')},day,{start_part},{end_date},640,qfq"
  j = fetch_json(url, timeout=15)
  sd = (j.get("data") or {}).get(qq_sym) if isinstance(j, dict) else None
  arr = (sd.get("qfqday") or sd.get("day") or []) if isinstance(sd, dict) else []
  out: list[list] = []
  for b in arr:
    if not isinstance(b, list) or len(b) < 5:
      continue
    dk = str(b[0] or "")[:10]
    if len(dk) != 10:
      continue
    o, c, h, lo = _parse_num(b[1]), _parse_num(b[2]), _parse_num(b[3]), _parse_num(b[4])
    v = _parse_num(b[5]) if len(b) > 5 else 0.0
    if not math.isfinite(c) or c <= 0:
      continue
    op = o if (math.isfinite(o) and o > 0) else c
    hi = max(h, op, c) if (math.isfinite(h) and h > 0) else max(op, c)
    lw = min(lo, op, c) if (math.isfinite(lo) and lo > 0) else min(op, c)
    vol = v * vol_mult if (math.isfinite(v) and v >= 0) else 0
    out.append([dk, op, hi, lw, c, vol])
  return out


def _fetch_qq_daily(sym: dict[str, object], existing_rows: list[list], force: bool) -> list[list]:
  qq_sym = str(sym.get("qq_sym") or "")
  vm = int(sym.get("vol_mult") or 100)
  first = _fetch_qq_daily_chunk(qq_sym, "", vm)
  use_delta = (not force) and bool(existing_rows) and bool(first)
  if use_delta and len(first) >= 2 and len(existing_rows) >= 2:
    cached_by_d = {r[0]: float(r[4]) for r in existing_rows[-700:]}
    for r in reversed(first[:-1]):
      prev_c = cached_by_d.get(r[0])
      if prev_c and prev_c > 0:
        if abs(float(r[4]) - prev_c) / prev_c > 0.001:
          use_delta = False
        break
  by_d: dict[str, list] = {r[0]: r for r in existing_rows} if use_delta else {}
  for r in first:
    by_d[r[0]] = r
  if not use_delta and len(first) >= 600:
    end_date = _add_days_iso(str(first[0][0]), -1)
    for _ in range(15):
      chunk = _fetch_qq_daily_chunk(qq_sym, end_date, vm)
      if not chunk:
        break
      added = 0
      for r in chunk:
        if r[0] not in by_d:
          by_d[r[0]] = r
          added += 1
      if added == 0 or len(chunk) < 600:
        break
      end_date = _add_days_iso(str(chunk[0][0]), -1)
  return [by_d[k] for k in sorted(by_d.keys())]


def _fetch_qq_hourly(sym: dict[str, object], existing_rows: list[list], force: bool) -> list[list]:
  qq_sym = str(sym.get("qq_sym") or "")
  vm = int(sym.get("vol_mult") or 100)
  by_ts: dict[int, list] = {} if force else {int(r[0]): r for r in existing_rows if isinstance(r, list) and len(r) >= 5}
  url = f"{QQ_HOURLY_API}?param={quote(qq_sym, safe='')},m60,,1000"
  j = fetch_json(url, timeout=15)
  sd = (j.get("data") or {}).get(qq_sym) if isinstance(j, dict) else None
  arr = sd.get("m60") if isinstance(sd, dict) and isinstance(sd.get("m60"), list) else []
  for b in arr:
    if not isinstance(b, list) or len(b) < 5:
      continue
    s = re.sub(r"\D", "", str(b[0] or ""))
    if len(s) < 12:
      continue
    dt = datetime.datetime(int(s[:4]), int(s[4:6]), int(s[6:8]), int(s[8:10]), int(s[10:12]), tzinfo=datetime.timezone.utc)
    ts = int(round((dt.timestamp() - 9 * 3600) / HOUR_SEC)) * HOUR_SEC
    o, c, h, lo = _parse_num(b[1]), _parse_num(b[2]), _parse_num(b[3]), _parse_num(b[4])
    v = _parse_num(b[5]) if len(b) > 5 else 0.0
    if not math.isfinite(c) or c <= 0:
      continue
    op = o if (math.isfinite(o) and o > 0) else c
    hi = max(h, op, c) if (math.isfinite(h) and h > 0) else max(op, c)
    lw = min(lo, op, c) if (math.isfinite(lo) and lo > 0) else min(op, c)
    vol = v * vm if (math.isfinite(v) and v >= 0) else 0
    by_ts[ts] = [ts, op, hi, lw, c, vol]
  return [by_ts[k] for k in sorted(by_ts.keys())]


def collect_coinbase_stale_alt_fixes(
    pair: str,
    rows: list[list],
    existing_alt_fixes: list[list] | None = None,
    *,
    force: bool = False,
    alt_fetcher=None,
) -> tuple[list[list], int]:
  """Detect frozen zero-volume Coinbase flat runs and fetch authentic alt-exchange repairs non-destructively.

  Returns (alt_fixes_entries, stale_run_count) where each entry is [date_iso, [o, h, l, c, v, src_label]].
  Raw `rows` are never overwritten so the chart's raw/fixed anomaly toggle works identically to browser sync.
  """
  af_map: dict[str, list] = {}
  if not force and isinstance(existing_alt_fixes, list):
    for item in existing_alt_fixes:
      if isinstance(item, list) and len(item) == 2 and isinstance(item[1], list):
        af_map[str(item[0])] = item[1]
  if len(rows) < 5:
    return [[k, af_map[k]] for k in sorted(af_map)], 0

  rows_by_d = {
      str(r[0]): {
          "date": str(r[0]),
          "open": str(r[1]),
          "high": str(r[2]),
          "low": str(r[3]),
          "close": str(r[4]),
          "volume": str(r[5]),
      }
      for r in rows
      if isinstance(r, list) and len(r) >= 6
  }
  runs = crypto_feeds.find_stale_flat_runs(rows_by_d, min_len=3)
  if not runs:
    return [[k, af_map[k]] for k in sorted(af_map)], 0

  fetcher = alt_fetcher or crypto_feeds.fetch_alt_daily_candles
  all_dates = sorted(rows_by_d.keys())
  for run_start, run_end, prev_d, next_d in runs:
    needed = force or any(d not in af_map for d in all_dates if prev_d <= d <= next_d)
    if not needed:
      continue
    res = fetcher(pair, datetime.date.fromisoformat(prev_d), datetime.date.fromisoformat(next_d))
    if not res:
      continue
    alt_rows, alt_src = res
    for ar in alt_rows:
      d_iso = str(ar.get("date") or "")[:10]
      if len(d_iso) != 10:
        continue
      o = _parse_num(ar.get("open"))
      h = _parse_num(ar.get("high"))
      lo = _parse_num(ar.get("low"))
      c = _parse_num(ar.get("close"))
      v = _parse_num(ar.get("volume"))
      if all(math.isfinite(x) and x > 0 for x in (o, h, lo, c)):
        hi = max(o, h, lo, c)
        lw = min(o, h, lo, c)
        vol = v if (math.isfinite(v) and v >= 0) else 0.0
        af_map[d_iso] = [o, hi, lw, c, vol, str(alt_src or "alt source")]
  return [[k, af_map[k]] for k in sorted(af_map)], len(runs)


BITSTAMP_BACKFILL_EARLIEST = {
    "BTC-USD": datetime.date(2011, 8, 18),
    "XRP-USD": datetime.date(2017, 1, 1),
}


def _fetch_coinbase_daily(
    sym: dict[str, object],
    existing_rows: list[list],
    existing_alt_fixes: list[list] | None,
    force: bool,
) -> tuple[list[list], list[list], int]:
  today_dt = datetime.datetime.now(datetime.timezone.utc).date()
  pair = str(sym["id"])
  by_d: dict[str, list] = {} if force else {str(r[0]): r for r in existing_rows}
  is_delta = (not force) and len(by_d) >= 300
  if is_delta:
    latest_iso = max(by_d.keys())
    start_dt = max(crypto_feeds.EARLIEST_DATE, datetime.date.fromisoformat(latest_iso) - datetime.timedelta(days=5))
  else:
    start_dt = crypto_feeds.EARLIEST_DATE

  # Uses Coinbase primary with automatic Binance Vision / OKX / Kraken / Bitstamp failover;
  # heal_stale=False preserves raw Coinbase rows so stale-run repairs are recorded non-destructively in altFixes.
  fetched_map, _, _ = crypto_feeds.fetch_spot_daily_candles(
      pair, start_dt, today_dt, delay=0.08, heal_stale=False
  )
  for d_iso, item in fetched_map.items():
    o = _parse_num(item.get("open"))
    h = _parse_num(item.get("high"))
    lo = _parse_num(item.get("low"))
    c = _parse_num(item.get("close"))
    v = _parse_num(item.get("volume"))
    if all(math.isfinite(x) and x > 0 for x in (o, h, lo, c)):
      by_d[d_iso] = [d_iso, o, max(o, h, lo, c), min(o, h, lo, c), c, v if (math.isfinite(v) and v >= 0) else 0.0]

  # Pre-Coinbase backfill (e.g. BTC-USD back to 2011-08-18, XRP-USD back to 2017-01-01)
  bf_earliest = BITSTAMP_BACKFILL_EARLIEST.get(pair)
  if bf_earliest and by_d:
    cur_min = datetime.date.fromisoformat(min(by_d.keys()))
    if cur_min > bf_earliest:
      res = crypto_feeds.fetch_alt_daily_candles(pair, bf_earliest, cur_min - datetime.timedelta(days=1))
      if res:
        for item in res[0]:
          d_iso = str(item.get("date") or "")[:10]
          if len(d_iso) != 10 or d_iso in by_d:
            continue
          o = _parse_num(item.get("open"))
          h = _parse_num(item.get("high"))
          lo = _parse_num(item.get("low"))
          c = _parse_num(item.get("close"))
          v = _parse_num(item.get("volume"))
          if all(math.isfinite(x) and x > 0 for x in (o, h, lo, c)):
            by_d[d_iso] = [d_iso, o, max(o, h, lo, c), min(o, h, lo, c), c, v if (math.isfinite(v) and v >= 0) else 0.0]

  # Fill internal multi-day exchange-suspension gaps (e.g. XRP-USD 2021-01-20..2023-07-12)
  if len(by_d) >= 2:
    sorted_ds = sorted(by_d.keys())
    for i in range(1, len(sorted_ds)):
      d0 = datetime.date.fromisoformat(sorted_ds[i - 1])
      d1 = datetime.date.fromisoformat(sorted_ds[i])
      if (d1 - d0).days > 3:
        res = crypto_feeds.fetch_alt_daily_candles(pair, d0 + datetime.timedelta(days=1), d1 - datetime.timedelta(days=1))
        if res:
          for item in res[0]:
            d_iso = str(item.get("date") or "")[:10]
            if len(d_iso) != 10 or d_iso in by_d:
              continue
            o = _parse_num(item.get("open"))
            h = _parse_num(item.get("high"))
            lo = _parse_num(item.get("low"))
            c = _parse_num(item.get("close"))
            v = _parse_num(item.get("volume"))
            if all(math.isfinite(x) and x > 0 for x in (o, h, lo, c)):
              by_d[d_iso] = [d_iso, o, max(o, h, lo, c), min(o, h, lo, c), c, v if (math.isfinite(v) and v >= 0) else 0.0]

  rows = [by_d[k] for k in sorted(by_d.keys())]
  alt_fixes, stale_runs = collect_coinbase_stale_alt_fixes(pair, rows, existing_alt_fixes, force=force)
  return rows, alt_fixes, stale_runs


def _fetch_coinbase_hourly(sym: dict[str, object], existing_rows: list[list], force: bool, exhausted: bool = False) -> tuple[list[list], bool]:
  now_hr = (int(time.time()) // HOUR_SEC) * HOUR_SEC
  earliest_lim = 1437350400  # 2015-07-20T00:00:00Z
  by_ts: dict[int, list] = {} if force else {int(r[0]): r for r in existing_rows if isinstance(r, list) and len(r) >= 5}
  reached_exh = (not force) and exhausted
  is_delta_only = (not force) and (len(by_ts) >= 2400 or reached_exh) and bool(by_ts)

  def _pull_cb(s_ts: int, e_ts: int) -> int:
    s_iso = datetime.datetime.fromtimestamp(s_ts, tz=datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    e_iso = datetime.datetime.fromtimestamp(e_ts, tz=datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    url = f"{CB_API}/products/{quote(str(sym['id']), safe='')}/candles?granularity=3600&start={s_iso}&end={e_iso}"
    arr = fetch_json(url, timeout=15)
    if not isinstance(arr, list) or not arr:
      return 0
    cnt = 0
    for item in arr:
      if not isinstance(item, list) or len(item) < 6:
        continue
      ts = int(item[0])
      lo, hi, op, cl, vol = float(item[1]), float(item[2]), float(item[3]), float(item[4]), float(item[5])
      if cl > 0:
        by_ts[ts] = [ts, op, hi, lo, cl, max(0.0, vol)]
        cnt += 1
    return cnt

  if by_ts:
    latest = max(by_ts.keys())
    if latest < now_hr - HOUR_SEC:
      tip_end = now_hr
      for i in range(3 if is_delta_only else 2):
        if tip_end <= latest:
          break
        tip_start = max(latest - HOUR_SEC, tip_end - 299 * HOUR_SEC)
        try:
          _pull_cb(tip_start, tip_end)
        except Exception:
          break
        tip_end = tip_start - HOUR_SEC
        if tip_end > latest:
          time.sleep(0.06)

  if (not is_delta_only) and len(by_ts) < 2600:
    c_end = (min(by_ts.keys()) - HOUR_SEC) if by_ts else now_hr
    empty_streak = 0
    for i in range(10):
      if len(by_ts) >= 2600 or c_end < earliest_lim:
        break
      c_start = max(earliest_lim, c_end - 299 * HOUR_SEC)
      try:
        cnt = _pull_cb(c_start, c_end)
      except Exception:
        break
      if cnt == 0:
        empty_streak += 1
        if empty_streak >= 2:
          reached_exh = True
          break
      else:
        empty_streak = 0
      c_end = c_start - HOUR_SEC
      if i < 9 and len(by_ts) < 2600:
        time.sleep(0.06)
  return [by_ts[k] for k in sorted(by_ts.keys())], reached_exh


def _fetch_fng_daily(sym: dict[str, object]) -> list[list]:
  src = str(sym.get("fng_src") or "")
  rows: list[list] = []
  by_d: dict[str, float] = {}
  if src == "crypto":
    j = fetch_json(FNG_CRYPTO_API, timeout=15, retries=3, user_agent=BROWSER_UA)
    for it in (j.get("data") or []) if isinstance(j, dict) else []:
      ts = _parse_num(it.get("timestamp"))
      v = _parse_num(it.get("value"))
      if math.isfinite(ts) and math.isfinite(v):
        d = datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
        by_d[d] = v
  elif src in ("defi_tvl", "eth_tvl", "sol_tvl"):
    url = DEFILLAMA_TVL_API if src == "defi_tvl" else f"{DEFILLAMA_TVL_API}/{'Ethereum' if src == 'eth_tvl' else 'Solana'}"
    arr = fetch_json(url, timeout=15, retries=3, user_agent=BROWSER_UA)
    if isinstance(arr, list):
      for it in arr:
        ts = _parse_num(it.get("date"))
        v = _parse_num(it.get("tvl"))
        if math.isfinite(ts) and math.isfinite(v) and v > 0:
          d = datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
          by_d[d] = v
  elif src == "dex_vol":
    j = fetch_json(DEFILLAMA_DEX_API, timeout=15, retries=3, user_agent=BROWSER_UA)
    for it in (j.get("totalDataChart") or []) if isinstance(j, dict) else []:
      if isinstance(it, list) and len(it) >= 2:
        ts, v = _parse_num(it[0]), _parse_num(it[1])
        if math.isfinite(ts) and math.isfinite(v) and v > 0:
          d = datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
          by_d[d] = v
  prev: float | None = None
  for d in sorted(by_d.keys()):
    c = by_d[d]
    o = prev if prev is not None else c
    rows.append([d, o, max(o, c), min(o, c), c, 0])
    prev = c
  return rows


_INDEX_CSV_LOCK = threading.Lock()
_INDEX_CSV_CACHE: tuple[float, list[dict[str, str]]] = (0.0, [])
_BENCH_CSV_CACHE: tuple[float, list[dict[str, str]]] = (0.0, [])


def _load_embedded_index_baseline(sym_id: str, base_dir: Path = BASE_DIR) -> list[list]:
  """Build baseline daily OHLCV rows from local crypto_indices_daily.csv / crypto_benchmarks_daily.csv."""
  sid = sym_id.strip().upper()
  if sid in crypto_index_feeds.BENCH_IDS:
    path = base_dir / "crypto_benchmarks_daily.csv"
    if not path.is_file():
      return []
    mtime = path.stat().st_mtime
    with _INDEX_CSV_LOCK:
      if _BENCH_CSV_CACHE[0] != mtime:
        with path.open("r", encoding="utf-8", newline="") as f:
          globals()["_BENCH_CSV_CACHE"] = (mtime, list(csv.DictReader(f)))
      raw_rows = _BENCH_CSV_CACHE[1]
    col = {"ALTSEASON": "altseason", "CMC100": "cmc100", "CMC20": "cmc20"}[sid]
    allow_zero = sid == "ALTSEASON"
    out: list[list] = []
    prev_c: float | None = None
    for r in raw_rows:
      d = str(r.get("date") or "")[:10]
      c = _parse_num(r.get(col))
      if not ISO_DATE_RE.match(d) or not math.isfinite(c) or (allow_zero and c < 0) or (not allow_zero and c <= 0):
        continue
      o = prev_c if prev_c is not None else c
      out.append([d, o, max(o, c), min(o, c), c, 0.0])
      prev_c = c
    return out

  path = base_dir / "crypto_indices_daily.csv"
  if not path.is_file():
    return []
  mtime = path.stat().st_mtime
  with _INDEX_CSV_LOCK:
    if _INDEX_CSV_CACHE[0] != mtime:
      with path.open("r", encoding="utf-8", newline="") as f:
        globals()["_INDEX_CSV_CACHE"] = (mtime, list(csv.DictReader(f)))
    raw_rows = _INDEX_CSV_CACHE[1]

  alt_dom_col = {
      "SOL.D": "sol_dom", "BNB.D": "bnb_dom", "XRP.D": "xrp_dom", "DOGE.D": "doge_dom",
      "TRX.D": "trx_dom", "ADA.D": "ada_dom", "LINK.D": "link_dom", "AVAX.D": "avax_dom",
      "LTC.D": "ltc_dom", "BCH.D": "bch_dom", "SUI.D": "sui_dom", "SHIB.D": "shib_dom",
  }
  out = []
  prev_c = None
  prev_st: float | None = None
  for r in raw_rows:
    d = str(r.get("date") or "")[:10]
    if not ISO_DATE_RE.match(d):
      continue
    tot = _parse_num(r.get("total_usd"))
    alt = _parse_num(r.get("alt_usd"))
    btc_d = _parse_num(r.get("btc_dom"))
    eth_d = _parse_num(r.get("eth_dom"))
    tvol = _parse_num(r.get("total_vol_usd"))
    avol = _parse_num(r.get("alt_vol_usd"))
    st = _parse_num(r.get("stable_usd"))
    if not math.isfinite(st) or st < 0:
      st = 0.0
    st_o = prev_st if prev_st is not None else st
    st_mid = 0.5 * (st_o + st)
    prev_st = st
    t3 = _parse_num(r.get("t3_usd"))
    if not math.isfinite(t3) or t3 <= 0:
      t3 = max(0.0, alt - tot * (eth_d / 100.0)) if (math.isfinite(alt) and math.isfinite(tot) and math.isfinite(eth_d)) else 0.0

    def _ohlc_sub(ko: str, kh: str, kl: str, bc: float, sub_o: float, sub_mid: float, sub_c: float, vol_v: float):
      bo, bh, bl = _parse_num(r.get(ko)), _parse_num(r.get(kh)), _parse_num(r.get(kl))
      if not all(math.isfinite(x) and x > 0 for x in (bo, bh, bl)):
        return None
      cv = max(0.0, bc - sub_c)
      ov = max(0.0, bo - sub_o)
      hv = max(ov, cv, max(0.0, bh - sub_mid))
      lv = min(ov, cv, max(0.0, bl - sub_mid))
      vv = vol_v if (math.isfinite(vol_v) and vol_v >= 0) else 0.0
      return [d, ov, hv, lv, cv, vv]

    row = None
    c_val = math.nan
    v_val = 0.0
    if sid == "TOTAL":
      row = _ohlc_sub("total_o", "total_h", "total_l", tot, 0.0, 0.0, 0.0, tvol)
      c_val, v_val = tot, tvol
    elif sid == "TOTALES":
      row = _ohlc_sub("total_o", "total_h", "total_l", tot, st_o, st_mid, st, tvol)
      c_val, v_val = max(0.0, tot - st), tvol
    elif sid == "TOTAL2":
      row = _ohlc_sub("alt_o", "alt_h", "alt_l", alt, 0.0, 0.0, 0.0, avol)
      c_val, v_val = alt, avol
    elif sid == "TOTAL2ES":
      row = _ohlc_sub("alt_o", "alt_h", "alt_l", alt, st_o, st_mid, st, avol)
      c_val, v_val = max(0.0, alt - st), avol
    elif sid == "TOTAL3":
      row = _ohlc_sub("t3_o", "t3_h", "t3_l", t3, 0.0, 0.0, 0.0, avol)
      c_val, v_val = t3, avol
    elif sid == "TOTAL3ES":
      row = _ohlc_sub("t3_o", "t3_h", "t3_l", t3, st_o, st_mid, st, avol)
      c_val, v_val = max(0.0, t3 - st), avol
    elif sid == "OTHERS":
      c_val = _parse_num(r.get("others_usd"))
    elif sid == "OTHERS.D":
      ov = _parse_num(r.get("others_usd"))
      c_val = (ov / tot * 100.0) if (math.isfinite(ov) and ov > 0 and math.isfinite(tot) and tot > 0) else math.nan
    elif sid == "BTC.M":
      c_val = tot * (btc_d / 100.0)
    elif sid == "ETH.M":
      c_val = tot * (eth_d / 100.0)
    elif sid == "STABLES":
      c_val = st
    elif sid == "STABLES.D":
      c_val = (st / tot * 100.0) if (st > 0 and math.isfinite(tot) and tot > 0) else math.nan
    elif sid == "TOTALES.D":
      c_val = (max(0.0, tot - st) / tot * 100.0) if (st > 0 and math.isfinite(tot) and tot > 0) else math.nan
    elif sid == "USDT.M":
      c_val = _parse_num(r.get("usdt_usd"))
    elif sid == "USDC.M":
      c_val = _parse_num(r.get("usdc_usd"))
    elif sid == "USDT.D":
      uv = _parse_num(r.get("usdt_usd"))
      c_val = (uv / tot * 100.0) if (math.isfinite(uv) and uv > 0 and math.isfinite(tot) and tot > 0) else math.nan
    elif sid == "USDC.D":
      uv = _parse_num(r.get("usdc_usd"))
      c_val = (uv / tot * 100.0) if (math.isfinite(uv) and uv > 0 and math.isfinite(tot) and tot > 0) else math.nan
    elif sid == "BTC.D":
      bo, bh, bl = _parse_num(r.get("btc_dom_o")), _parse_num(r.get("btc_dom_h")), _parse_num(r.get("btc_dom_l"))
      c_val = btc_d
      if all(math.isfinite(x) and x > 0 for x in (bo, bh, bl, btc_d)):
        row = [d, bo, max(bo, btc_d, bh), min(bo, btc_d, bl), btc_d, 0.0]
    elif sid == "ETH.D":
      bo, bh, bl = _parse_num(r.get("eth_dom_o")), _parse_num(r.get("eth_dom_h")), _parse_num(r.get("eth_dom_l"))
      c_val = eth_d
      if all(math.isfinite(x) and x > 0 for x in (bo, bh, bl, eth_d)):
        row = [d, bo, max(bo, eth_d, bh), min(bo, eth_d, bl), eth_d, 0.0]
    elif sid in alt_dom_col:
      c_val = _parse_num(r.get(alt_dom_col[sid]))

    if row is not None and row[4] > 0:
      out.append(row)
      prev_c = row[4]
    elif math.isfinite(c_val) and c_val > 0:
      o = prev_c if prev_c is not None else c_val
      vv = v_val if (math.isfinite(v_val) and v_val >= 0) else 0.0
      out.append([d, o, max(o, c_val), min(o, c_val), c_val, vv])
      prev_c = c_val
  return out


def _fetch_index_daily(sym: dict[str, object], existing_rows: list[list], force: bool) -> list[list]:
  sid = str(sym["id"]).strip().upper()
  baseline = _load_embedded_index_baseline(sid)
  embedded_last = str(baseline[-1][0]) if baseline else ""
  by_d: dict[str, list] = {}
  for r in baseline:
    by_d[str(r[0])] = r
  if not force and existing_rows:
    for r in existing_rows:
      if isinstance(r, list) and len(r) >= 5 and ISO_DATE_RE.match(str(r[0])):
        d = str(r[0])
        if d not in by_d or (embedded_last and d > embedded_last):
          by_d[d] = r
  try:
    res = crypto_index_feeds.fetch_crypto_index_candles(sid, "daily", bars=5000)
    fetched = res.get("rows") if isinstance(res, dict) else []
    if isinstance(fetched, list):
      for r in fetched:
        if isinstance(r, list) and len(r) >= 5 and ISO_DATE_RE.match(str(r[0])):
          d = str(r[0])
          if d not in by_d or (embedded_last and d > embedded_last) or not baseline:
            by_d[d] = r
  except Exception:
    if not by_d:
      raise
  return [by_d[k] for k in sorted(by_d.keys())]


def _fetch_index_hourly(sym: dict[str, object], existing_rows: list[list], force: bool) -> tuple[list[list], bool]:
  sid = str(sym["id"]).strip().upper()
  by_ts: dict[int, list] = {} if force else {
      int(r[0]): r for r in existing_rows if isinstance(r, list) and len(r) >= 5
  }
  want_bars = 5000 if (force or len(by_ts) < 2400) else 500
  res = crypto_index_feeds.fetch_crypto_index_candles(sid, "hourly", bars=want_bars)
  fetched = res.get("rows") if isinstance(res, dict) else []
  is_exh = bool(res.get("exhausted")) if isinstance(res, dict) else False
  if isinstance(fetched, list):
    for r in fetched:
      if isinstance(r, list) and len(r) >= 5:
        by_ts[int(r[0])] = r
  return [by_ts[k] for k in sorted(by_ts.keys())], is_exh


def sync_symbol_to_store(
    store: CandleCacheStore,
    sym: dict[str, object],
    *,
    tf_mode: str = "all",
    force: bool = False,
    daily_ttl_sec: int = 12 * 3600,
    hourly_ttl_sec: int = 3600,
) -> tuple[str, str]:
  """Sync daily and/or hourly series for one symbol into SQLite store."""
  sid = str(sym["id"])
  prov = str(sym.get("provider") or "cnbc")
  want_daily = tf_mode in ("all", "daily")
  want_hourly = tf_mode in ("all", "hourly") and not bool(sym.get("no_hourly")) and prov != "fng"
  now_ms = int(time.time() * 1000)

  d_fresh = False
  h_fresh = False
  d_cnt = 0
  h_cnt = 0
  stale_runs = 0
  err = ""

  if want_daily:
    d_ver = _sym_hist_ver(sym, "daily")
    meta = store.get_meta(sid, "daily")
    ver_match = bool(meta and int(meta.get("histVer") or 0) == d_ver)
    if (not force) and meta and meta["fullyLoaded"] and ver_match and (now_ms - int(meta["savedMs"])) <= daily_ttl_sec * 1000:
      d_fresh = True
      d_cnt = int(meta["barCount"])
      rec = store.get(sid, "daily") or {}
      existing_rows = rec.get("rows") or []
      existing_af = rec.get("altFixes") or []
      if prov == "coinbase":
        new_af, stale_runs = collect_coinbase_stale_alt_fixes(sid, existing_rows, existing_af, force=False)
        if len(new_af) > len(existing_af):
          store.put(sid, "daily", existing_rows, alt_fixes=new_af, fully_loaded=True, hist_ver=d_ver, overwrite=False)
          existing_af = new_af
          d_fresh = False
      if existing_rows:
        ind_cur = store.get_indicator(sid)
        want_sig = f"{len(existing_rows)}|{existing_rows[0][0]}|{existing_rows[-1][0]}|{existing_rows[-1][4]}|{len(existing_af)}"
        if not ind_cur or ind_cur.get("dailySig") != want_sig:
          part = ind_calc.compute_daily_indicator_partial(sym, existing_rows, existing_af, saved_ms=int(meta["savedMs"]))
          if part:
            store.put_indicator(part)
    else:
      rec = (store.get(sid, "daily") or {}) if ver_match else {}
      existing = rec.get("rows") or []
      existing_af = rec.get("altFixes") or []
      alt_fixes: list[list] | None = None
      replace_all = force or (not ver_match)
      try:
        if sym.get("alt_bars_id"):
          rows = _fetch_alt_bars_daily(sym, existing, replace_all)
          replace_all = True
        elif prov == "cnbc":
          rows = _fetch_cnbc_daily(sym, existing, replace_all)
        elif prov == "qq":
          rows = _fetch_qq_daily(sym, existing, replace_all)
        elif prov == "coinbase":
          rows, alt_fixes, stale_runs = _fetch_coinbase_daily(sym, existing, existing_af, replace_all)
        elif prov == "fng":
          rows = _fetch_fng_daily(sym)
        elif prov == "index":
          rows = _fetch_index_daily(sym, existing, replace_all)
        else:
          rows = []
        if rows:
          d_cnt = store.put(sid, "daily", rows, alt_fixes=alt_fixes, fully_loaded=True, hist_ver=d_ver, overwrite=replace_all)
          saved_rec = store.get(sid, "daily") or {}
          part = ind_calc.compute_daily_indicator_partial(
              sym,
              saved_rec.get("rows") or rows,
              saved_rec.get("altFixes") or alt_fixes,
              saved_ms=int(saved_rec.get("savedMs") or now_ms),
          )
          if part:
            store.put_indicator(part)
      except Exception as exc:
        err = str(exc)

  if want_hourly:
    h_ver = _sym_hist_ver(sym, "hourly")
    meta = store.get_meta(sid, "hourly")
    h_ver_match = bool(meta and int(meta.get("histVer") or 0) == h_ver)
    min_hr_bars = 1 if (meta and meta.get("exhausted")) else (120 if prov == "qq" else 2100)
    if (not force) and meta and h_ver_match and int(meta["barCount"]) >= min_hr_bars and (now_ms - int(meta["savedMs"])) <= hourly_ttl_sec * 1000:
      h_fresh = True
      h_cnt = int(meta["barCount"])
      h_rec = store.get(sid, "hourly") or {}
      h_rows = h_rec.get("rows") or []
      if h_rows:
        ind_cur = store.get_indicator(sid)
        want_hsig = f"{len(h_rows)}|{h_rows[0][0]}|{h_rows[-1][0]}|{h_rows[-1][4]}"
        if not ind_cur or ind_cur.get("hourlySig") != want_hsig:
          part = ind_calc.compute_hourly_indicator_partial(sym, h_rows, saved_ms=int(meta["savedMs"]))
          if part:
            store.put_indicator(part)
    else:
      h_rec = (store.get(sid, "hourly") or {}) if h_ver_match else {}
      existing = h_rec.get("rows") or []
      was_exh = bool(h_rec.get("exhausted"))
      is_exh = prov == "qq"
      replace_h = force or (not h_ver_match)
      try:
        if sym.get("alt_bars_id"):
          rows, is_exh = _fetch_alt_bars_hourly(sym, existing, replace_h, exhausted=was_exh)
          replace_h = True
        elif prov == "cnbc":
          rows, is_exh = _fetch_cnbc_hourly(sym, existing, replace_h, exhausted=was_exh)
        elif prov == "qq":
          rows = _fetch_qq_hourly(sym, existing, replace_h)
          is_exh = True
        elif prov == "coinbase":
          rows, is_exh = _fetch_coinbase_hourly(sym, existing, replace_h, exhausted=was_exh)
        elif prov == "index":
          rows, is_exh = _fetch_index_hourly(sym, existing, replace_h)
        else:
          rows = []
        if rows:
          h_cnt = store.put(sid, "hourly", rows, fully_loaded=True, exhausted=is_exh, hist_ver=h_ver, overwrite=replace_h)
          saved_rec = store.get(sid, "hourly") or {}
          part = ind_calc.compute_hourly_indicator_partial(
              sym,
              saved_rec.get("rows") or rows,
              saved_ms=int(saved_rec.get("savedMs") or now_ms),
          )
          if part:
            store.put_indicator(part)
      except Exception as exc:
        if not err:
          err = str(exc)

  ok = (d_cnt > 0 if want_daily else False) or (h_cnt > 0 if want_hourly else False)
  all_fresh = ok and (not want_daily or d_fresh) and (not want_hourly or h_fresh)
  detail = f"1D:{d_cnt}" + (f" 1H:{h_cnt}" if want_hourly else "")
  if stale_runs > 0:
    detail += f" stale_healed:{stale_runs}"
  if not ok and err:
    detail += f" ({err[:60]})"
  return ("fresh" if all_fresh else ("ok" if ok else "fail"), detail)


def _is_regular_mkt_status(status: object) -> bool:
  return str(status or "").upper() in ("REG_MKT", "REGULAR", "OPEN", "INTRADAY")


def _is_cn_market_hours() -> bool:
  now_cst = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=8)
  if now_cst.weekday() >= 5:
    return False
  mins = now_cst.hour * 60 + now_cst.minute
  return (9 * 60 + 15 <= mins <= 11 * 60 + 35) or (12 * 60 + 55 <= mins <= 15 * 60 + 5)


_US_ET_ISO_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:-05:?00|-04:?00)$")


def _cnbc_overnight_rollover_cutoff_mins(sym: dict[str, object]) -> int | None:
  sid = str(sym.get("id") or "").strip().upper()
  if not sid or is_crypto7d_sym_id(sid):
    return None
  kind = str(sym.get("kind") or "").strip().lower()
  if not kind:
    kind, _ = _sym_kind_market(sid)
  if kind == "fx":
    return 17 * 60
  if kind == "fut":
    return 18 * 60
  if kind == "stock_idx" and (sid == ".DXY" or sid.startswith((".BCOM", ".SPGS"))):
    return 18 * 60
  return None


def resolve_cnbc_quote_trade_date(
    sym: dict[str, object],
    q: dict[str, object],
    last_row: list | None = None,
    prev_row: list | None = None,
) -> str:
  """Resolve true trading-session date for a CNBC quote (rolls Sun-Thu overnight FX/futures/commodity indices)."""
  raw_last = str(q.get("rawLastTime") or q.get("last_time") or "").strip()
  raw_date = raw_last[:10] if ISO_DATE_RE.match(raw_last[:10]) else str(q.get("rawDate") or "")[:10]
  if not ISO_DATE_RE.match(raw_date):
    return ""
  cutoff = _cnbc_overnight_rollover_cutoff_mins(sym)
  if cutoff is None:
    return raw_date
  m = _US_ET_ISO_RE.match(raw_last)
  if not m:
    return raw_date
  et_date = m.group(1)
  et_mins = int(m.group(2)) * 60 + int(m.group(3))
  py_wd = _cached_iso_weekday(et_date)  # 0=Mon..4=Fri, 5=Sat, 6=Sun
  if py_wd not in (6, 0, 1, 2, 3):  # Only Sun..Thu evenings roll to Mon..Fri
    return et_date

  next_date = _add_days_iso(et_date, 1)
  if next_date.endswith(("-12-25", "-01-01")):
    return et_date
  pc = _parse_num(q.get("pc") if q.get("pc") is not None else q.get("previous_day_closing"))
  q_open = _parse_num(q.get("open"))
  q_vol = _parse_num(q.get("vol") if q.get("vol") is not None else q.get("volume"))
  status = q.get("status") if q.get("status") is not None else q.get("curmktstatus")
  same_last = bool(last_row and len(last_row) >= 5 and str(last_row[0]) == et_date)
  last_c = _parse_num(last_row[4]) if same_last else math.nan
  last_o = _parse_num(last_row[1]) if same_last else math.nan
  last_v = _parse_num(last_row[5]) if (same_last and len(last_row) > 5) else 0.0
  prev_c = _parse_num(prev_row[4]) if (prev_row and len(prev_row) >= 5) else math.nan
  d_last = abs(pc - last_c) / last_c if (math.isfinite(pc) and pc > 0 and math.isfinite(last_c) and last_c > 0) else math.nan
  d_prev = abs(pc - prev_c) / prev_c if (math.isfinite(pc) and pc > 0 and math.isfinite(prev_c) and prev_c > 0) else math.nan

  if et_mins >= cutoff:
    if same_last and math.isfinite(d_prev) and d_prev <= 0.0025:
      if math.isfinite(d_last) and d_last > 0.0025 and d_prev < d_last * 0.5:
        return et_date
      if (
          math.isfinite(d_last)
          and d_last <= 0.0025
          and math.isfinite(q_open)
          and q_open > 0
          and math.isfinite(last_o)
          and last_o > 0
          and abs(q_open - last_o) / last_o <= 1e-5
          and ((not math.isfinite(q_vol)) or last_v <= 0 or q_vol >= last_v * 0.8)
      ):
        return et_date
    return next_date

  if (
      et_mins >= cutoff - 30
      and _is_regular_mkt_status(status)
      and same_last
      and math.isfinite(d_last)
      and d_last <= 0.0015
      and ((not math.isfinite(d_prev)) or d_prev > 0.0025)
      and math.isfinite(q_open)
      and q_open > 0
      and math.isfinite(last_o)
      and last_o > 0
      and abs(q_open - last_o) / last_o > 0.0005
  ):
    return next_date

  return et_date


def _is_unopened_cnbc_quote(
    sym: dict[str, object],
    o: float,
    h: float,
    lo: float,
    c: float,
    v: float,
    pc: float,
    last_row: list | None = None,
) -> bool:
  if bool(sym.get("close_only")):
    return False
  if any(math.isfinite(x) and x > 0 for x in (o, h, lo, v)):
    return False
  ref = pc if (math.isfinite(pc) and pc > 0) else (_parse_num(last_row[4]) if (last_row and len(last_row) >= 5) else math.nan)
  if not math.isfinite(ref) or not math.isfinite(c):
    return False
  return abs(c - ref) <= 1e-9 * max(1.0, abs(c))


def apply_batch_quote_to_daily_rows(
    sym: dict[str, object],
    existing_rows: list[list],
    q: dict[str, object],
) -> tuple[bool, list[list], bool]:
  """Losslessly apply a live/closing batch quote onto cached daily rows.

  Returns (ok, next_rows, changed). Any split/dividend mismatch (>0.2% vs prior close),
  missing OHLC on a new trading day, or >4 calendar day gap returns ok=False so caller
  falls back cleanly to per-symbol /bars delta sync.
  """
  if not sym or not isinstance(existing_rows, list) or len(existing_rows) < 2 or not isinstance(q, dict):
    return False, existing_rows, False
  last_row = existing_rows[-1]
  prev_row = existing_rows[-2]
  raw_date = resolve_cnbc_quote_trade_date(sym, q, last_row, prev_row)
  if not ISO_DATE_RE.match(raw_date):
    return False, existing_rows, False
  c = _parse_num(q.get("px"))
  if not math.isfinite(c) or c <= 0:
    return False, existing_rows, False

  last_date = str(last_row[0] or "")
  if not ISO_DATE_RE.match(last_date) or raw_date < last_date:
    return False, existing_rows, False

  pc = _parse_num(q.get("pc"))
  o = _parse_num(q.get("open"))
  h = _parse_num(q.get("high"))
  lo = _parse_num(q.get("low"))
  v_raw = _parse_num(q.get("vol"))
  v = v_raw if (math.isfinite(v_raw) and v_raw >= 0) else 0.0
  has_ohlc = all(math.isfinite(x) and x > 0 for x in (o, h, lo))
  is_close_only = bool(sym.get("close_only"))
  is_reg = _is_regular_mkt_status(q.get("status"))

  if _is_fut_sym(sym) and not is_close_only:
    prev_o = _parse_num(prev_row[1]) if len(prev_row) >= 5 else math.nan
    last_o = _parse_num(last_row[1]) if len(last_row) >= 5 else math.nan
    if math.isfinite(prev_o) and prev_o > 0 and math.isfinite(last_o) and last_o > 0 and abs(prev_o - last_o) / last_o <= 1e-4:
      return False, existing_rows, False
    if raw_date > last_date and has_ohlc and math.isfinite(last_o) and last_o > 0 and abs(o - last_o) / o <= 1e-4:
      return False, existing_rows, False

  if raw_date == last_date:
    if (not is_close_only) and (not has_ohlc):
      last_c = _parse_num(last_row[4])
      if (not is_reg) and math.isfinite(last_c) and last_c > 0 and abs(c - last_c) / max(last_c, 1e-9) <= 1e-5:
        pc_matches_last = (not math.isfinite(pc)) or pc <= 0 or abs(pc - last_c) / last_c <= 0.002
        prev_c = _parse_num(prev_row[4]) if len(prev_row) >= 5 else math.nan
        pc_matches_prev = math.isfinite(prev_c) and prev_c > 0 and math.isfinite(pc) and abs(pc - prev_c) / prev_c <= 0.002
        if pc_matches_last or pc_matches_prev:
          return True, existing_rows, False
      return False, existing_rows, False
    if math.isfinite(pc) and pc > 0 and len(prev_row) >= 5:
      prev_c = _parse_num(prev_row[4])
      if math.isfinite(prev_c) and prev_c > 0 and abs(pc - prev_c) / prev_c > 0.002:
        return False, existing_rows, False
    if is_close_only:
      no = float(last_row[1])
      nh = max(no, c, float(last_row[2]))
      nl = min(no, c, float(last_row[3]))
      changed = nh != last_row[2] or nl != last_row[3] or c != last_row[4]
      if not changed:
        return True, existing_rows, False
      next_rows = existing_rows[:-1] + [[raw_date, no, nh, nl, c, 0]]
      return True, next_rows, True
    nh = max(h, o, c, float(last_row[2]))
    nl = min(lo, o, c, float(last_row[3]))
    nv = max(v, float(last_row[5]) if len(last_row) > 5 and last_row[5] is not None else 0.0)
    changed = (
        o != last_row[1]
        or nh != last_row[2]
        or nl != last_row[3]
        or c != last_row[4]
        or nv != (last_row[5] if len(last_row) > 5 else 0)
    )
    if not changed:
      return True, existing_rows, False
    next_rows = existing_rows[:-1] + [[raw_date, o, nh, nl, c, nv]]
    return True, next_rows, True

  try:
    day_diff = (datetime.date.fromisoformat(raw_date) - datetime.date.fromisoformat(last_date)).days
  except ValueError:
    return False, existing_rows, False
  if day_diff < 1 or day_diff > 4:
    return False, existing_rows, False

  last_c = _parse_num(last_row[4])
  if (not math.isfinite(pc)) or pc <= 0 or (not math.isfinite(last_c)) or last_c <= 0:
    return False, existing_rows, False
  if abs(pc - last_c) / last_c > 0.002:
    return False, existing_rows, False

  if _is_unopened_cnbc_quote(sym, o, h, lo, c, v, pc, last_row):
    return True, existing_rows, False

  sid = str(sym.get("id") or "")
  if is_close_only:
    no = last_c
    cand_row = [raw_date, no, max(no, c), min(no, c), c, 0]
    if is_daily_ghost_row(sid, cand_row):
      return True, existing_rows, False
    return True, existing_rows + [cand_row], True
  if not has_ohlc:
    return False, existing_rows, False
  cand_row = [raw_date, o, max(o, h, c), min(o, lo, c), c, v]
  if is_daily_ghost_row(sid, cand_row):
    return True, existing_rows, False
  return True, existing_rows + [cand_row], True


def _fetch_cnbc_batch_quotes(syms: list[dict[str, object]]) -> dict[str, dict[str, object]]:
  out: dict[str, dict[str, object]] = {}
  if not syms:
    return out
  by_cnbc = {str(s.get("cnbc_sym") or s["id"]).upper(): s for s in syms}
  qs = "|".join(str(s.get("cnbc_sym") or s["id"]) for s in syms)
  url = f"{CNBC_QUOTE_API}?symbols={quote(qs, safe='')}&output=json&exthrs=0"
  try:
    payload = fetch_json(url, timeout=15, retries=2, user_agent=BROWSER_UA)
  except Exception:
    return out
  fqs = ((payload or {}).get("FormattedQuoteResult") or {}).get("FormattedQuote")
  arr = fqs if isinstance(fqs, list) else ([fqs] if isinstance(fqs, dict) else [])
  for fq in arr:
    if not isinstance(fq, dict):
      continue
    try:
      if int(fq.get("code")) != 0:
        continue
    except (TypeError, ValueError):
      continue
    sym = by_cnbc.get(str(fq.get("symbol") or "").upper())
    if not sym:
      continue
    px = _parse_num(fq.get("last"))
    if not math.isfinite(px) or px <= 0:
      continue
    raw_last = str(fq.get("last_time") or "")
    raw_date = raw_last[:10] if ISO_DATE_RE.match(raw_last[:10]) else ""
    v_raw = _parse_num(fq.get("volume"))
    if (
        sym.get("kind") == "stock_idx"
        and sym.get("market") == "kr"
        and math.isfinite(v_raw)
        and 0 < v_raw < 1e7
    ):
      v_raw *= 1000.0
    out[str(sym["id"])] = {
        "rawDate": raw_date,
        "rawLastTime": raw_last,
        "px": px,
        "pc": _parse_num(fq.get("previous_day_closing")),
        "open": _parse_num(fq.get("open")),
        "high": _parse_num(fq.get("high")),
        "low": _parse_num(fq.get("low")),
        "vol": v_raw,
        "status": str(fq.get("curmktstatus") or "").upper(),
    }
  return out


def _fetch_qq_batch_quotes(syms: list[dict[str, object]]) -> dict[str, dict[str, object]]:
  out: dict[str, dict[str, object]] = {}
  if not syms:
    return out
  by_qq = {str(s.get("qq_sym") or "").lower(): s for s in syms if s.get("qq_sym")}
  if not by_qq:
    return out
  qs = ",".join(quote(k, safe="") for k in by_qq.keys())
  url = f"{QQ_QUOTE_API}{qs}"
  try:
    text = fetch_text(url, timeout=15, retries=2, user_agent=BROWSER_UA)
  except Exception:
    return out
  status = "REG_MKT" if _is_cn_market_hours() else "CLOSED"
  for raw_ln in text.split(";"):
    ln = raw_ln.strip()
    if not ln.startswith("v_") or "=" not in ln:
      continue
    eq = ln.index("=")
    key = ln[2:eq].strip().lower()
    sym = by_qq.get(key)
    if not sym:
      continue
    body = ln[eq + 1 :].strip().strip('"')
    parts = body.split("~")
    if len(parts) < 35:
      continue
    px = _parse_num(parts[3])
    if not math.isfinite(px) or px <= 0:
      continue
    t_raw = re.sub(r"\D", "", str(parts[30] or ""))
    raw_date = f"{t_raw[:4]}-{t_raw[4:6]}-{t_raw[6:8]}" if len(t_raw) >= 8 else ""
    v_raw = _parse_num(parts[6])
    vm = int(sym.get("vol_mult") or 100)
    out[str(sym["id"])] = {
        "rawDate": raw_date,
        "px": px,
        "pc": _parse_num(parts[4]),
        "open": _parse_num(parts[5]),
        "high": _parse_num(parts[33]),
        "low": _parse_num(parts[34]),
        "vol": v_raw * vm if (math.isfinite(v_raw) and v_raw >= 0) else 0.0,
        "status": status,
    }
  return out


def main(argv: list[str] | None = None) -> int:
  ap = argparse.ArgumentParser(description="Download/sync all timeframe data (1D + 1H -> 1H..1Y) for all available symbols into local SQLite cache.")
  ap.add_argument("--scope", choices=("all", "curated", "watchlist", "us", "hk_cn", "crypto", "indices", "comm_fut", "fx"), default="all", help="Symbol universe to sync (default: all)")
  ap.add_argument("--tf", dest="tf_mode", choices=("all", "daily", "hourly"), default="all", help="Timeframe base data to sync: all (1D+1H), daily (1D..1Y), or hourly (1H..12H)")
  ap.add_argument("--workers", type=int, default=8, help="Concurrent worker threads (default: 8)")
  ap.add_argument("--force", action="store_true", help="Force full re-download instead of incremental skip/delta")
  ap.add_argument("--limit", type=int, default=0, help="Optional max symbols to process (0 = unlimited)")
  ap.add_argument("--symbols", default="", help="Optional comma-separated explicit symbol IDs (e.g. BTC-USD,US:AAPL,.SPX)")
  ap.add_argument("--db", type=Path, default=DEFAULT_DB_PATH, help=f"SQLite cache path (default: {DEFAULT_DB_PATH})")
  ap.add_argument("--recompute-indicators", action="store_true", help="Recompute & cache MA/MACD across all 20 timeframes for all cached symbols and exit")
  ap.add_argument("--stats", action="store_true", help="Show cache stats and exit")
  args = ap.parse_args(argv)

  store = CandleCacheStore(args.db)
  if args.stats:
    st = store.stats(include_ids=False)
    print(f"Cache: {store.path}")
    print(f"  Daily (1D-1Y):       {st['countDaily']:,} symbols")
    print(f"  Hourly (1H-12H):     {st['countHourly']:,} symbols")
    print(f"  Indicators (20 TFs): {st['countIndicators']:,} symbols")
    print(f"  Disk size:           {st['dbSizeBytes'] / (1024 * 1024):.2f} MB")
    store.close()
    return 0

  if args.recompute_indicators:
    all_syms = {str(s["id"]): s for s in load_all_symbols(BASE_DIR, scope="all", include_live_coinbase=False)}
    st = store.stats(include_ids=True)
    all_ids = sorted(set(st["dailyIds"]) | set(st["hourlyIds"]))
    t_ind0 = time.monotonic()
    rebuilt = 0
    for i in range(0, len(all_ids), 100):
      chunk = all_ids[i : i + 100]
      d_map = store.get_many(chunk, "daily")
      h_map = store.get_many(chunk, "hourly")
      partials: list[dict[str, object]] = []
      for sid in chunk:
        sym = all_syms.get(sid) or {"id": sid, "provider": "coinbase" if sid.endswith("-USD") else "cnbc"}
        if sid in d_map:
          p = ind_calc.compute_daily_indicator_partial(
              sym,
              d_map[sid]["rows"],
              d_map[sid].get("altFixes"),
              saved_ms=int(d_map[sid].get("savedMs") or 0),
          )
          if p:
            partials.append(p)
        if sid in h_map:
          p = ind_calc.compute_hourly_indicator_partial(
              sym,
              h_map[sid]["rows"],
              saved_ms=int(h_map[sid].get("savedMs") or 0),
          )
          if p:
            partials.append(p)
      if partials:
        store.put_indicators_many(partials)
        rebuilt += len(chunk)
    st2 = store.stats(include_ids=False)
    print(f"Recomputed full-history indicators for {rebuilt:,} symbol(s) in {time.monotonic() - t_ind0:.1f}s -> {st2['countIndicators']:,} cached ({st2['dbSizeBytes'] / (1024 * 1024):.2f} MB)")
    store.close()
    return 0

  syms = load_all_symbols(BASE_DIR, scope=args.scope, include_live_coinbase=(args.scope in ("all", "crypto") and not args.symbols))
  if args.symbols:
    wanted = {s.strip().upper() for s in args.symbols.split(",") if s.strip()}
    by_id = {str(s["id"]).upper(): s for s in syms}
    syms = [by_id[w] for w in wanted if w in by_id]
  if args.limit > 0:
    syms = syms[: args.limit]

  total = len(syms)
  print(f"Syncing {total:,} symbol(s) [scope={args.scope}, tf={args.tf_mode}, workers={args.workers}] -> {store.path}")
  if total == 0:
    store.close()
    return 0

  stop_ev = threading.Event()

  def _on_sigint(_sig, _frame):
    stop_ev.set()
    print("\nStopping after in-flight requests finish (progress already saved to SQLite)…", flush=True)

  signal.signal(signal.SIGINT, _on_sigint)

  done = synced = fresh = failed = batch_ok = 0
  t0 = time.monotonic()
  workers_n = max(1, min(16, args.workers))
  daily_ttl_ms = 12 * 3600 * 1000

  # Phase 1: Batch-quote fast-delta daily update for already-cached CNBC (50/req) & Tencent (60/req) symbols.
  work_queue: list[tuple[dict[str, object], str, tuple[int, bool, bool] | None]] = []
  want_daily = args.tf_mode in ("all", "daily")
  want_hourly_global = args.tf_mode in ("all", "hourly")

  if (not args.force) and want_daily and total >= 2:
    all_meta = store.get_all_meta("daily")
    all_ind_sigs = store.get_all_indicator_sigs()
    now_ms = int(time.time() * 1000)
    cutoff_iso = _add_days_iso(_utc_today_iso(), -5)
    cnbc_cands: list[dict[str, object]] = []
    qq_cands: list[dict[str, object]] = []

    for sym in syms:
      sid = str(sym["id"])
      prov = str(sym.get("provider") or "cnbc")
      has_hr = want_hourly_global and (not bool(sym.get("no_hourly"))) and prov != "fng"
      d_ver = _sym_hist_ver(sym, "daily")
      meta = all_meta.get(sid)
      if meta and meta["fullyLoaded"] and int(meta.get("histVer") or 0) == d_ver and int(meta["barCount"]) >= 2:
        if (now_ms - int(meta["savedMs"])) <= daily_ttl_ms:
          has_daily_ind = bool(all_ind_sigs.get(sid, ("", "", 0))[0])
          if not has_daily_ind:
            work_queue.append((sym, args.tf_mode, None))
          elif has_hr:
            work_queue.append((sym, "hourly", (int(meta["barCount"]), False, False)))
          elif prov == "coinbase":
            work_queue.append((sym, args.tf_mode, None))
          else:
            done += 1
            fresh += 1
          continue
        if str(meta["latest"]) >= cutoff_iso:
          if prov == "cnbc" and not bool(sym.get("cnbc_daily_only")) and not sym.get("alt_bars_id"):
            cnbc_cands.append(sym)
            continue
          if prov == "qq" and sym.get("qq_sym"):
            qq_cands.append(sym)
            continue
      work_queue.append((sym, args.tf_mode, None))

    batches: list[tuple[str, list[dict[str, object]]]] = []
    for i in range(0, len(cnbc_cands), CNBC_BATCH_SIZE):
      batches.append(("cnbc", cnbc_cands[i : i + CNBC_BATCH_SIZE]))
    for i in range(0, len(qq_cands), QQ_BATCH_SIZE):
      batches.append(("qq", qq_cands[i : i + QQ_BATCH_SIZE]))

    if batches:
      print(
          f"  Fast batch-quote daily delta: {len(cnbc_cands):,} CNBC + {len(qq_cands):,} Tencent "
          f"({len(batches):,} batch reqs; {fresh:,} already fresh)...",
          flush=True,
      )

      def _run_batch(kind: str, b_syms: list[dict[str, object]]) -> tuple[list[tuple[str, list[list] | None, int]], list[tuple[dict[str, object], bool, int]], list[dict[str, object]]]:
        if stop_ev.is_set():
          return [], [], []
        q_map = _fetch_cnbc_batch_quotes(b_syms) if kind == "cnbc" else _fetch_qq_batch_quotes(b_syms)
        rec_map = store.get_many([str(s["id"]) for s in b_syms], "daily")
        writes: list[tuple[str, list[list] | None, int]] = []
        ind_writes: list[dict[str, object]] = []
        applied_ok: list[tuple[dict[str, object], bool, int]] = []
        fallbacks: list[dict[str, object]] = []
        ts_now_ms = int(time.time() * 1000)
        for s in b_syms:
          sid = str(s["id"])
          rec = rec_map.get(sid)
          q = q_map.get(sid)
          if not rec or not q:
            fallbacks.append(s)
            continue
          ok, next_rows, changed = apply_batch_quote_to_daily_rows(s, rec["rows"], q)
          if not ok:
            fallbacks.append(s)
            continue
          writes.append((sid, next_rows if changed else None, ts_now_ms))
          part = ind_calc.compute_daily_indicator_partial(s, next_rows, rec.get("altFixes"), saved_ms=ts_now_ms)
          if part:
            ind_writes.append(part)
          applied_ok.append((s, changed, len(next_rows)))
        if writes:
          store.put_many_daily(writes)
        if ind_writes:
          store.put_indicators_many(ind_writes)
        return writes, applied_ok, fallbacks

      with ThreadPoolExecutor(max_workers=min(workers_n, len(batches))) as pool:
        b_futs = [pool.submit(_run_batch, k, b_syms) for k, b_syms in batches]
        for fut in as_completed(b_futs):
          _, applied_ok, fallbacks = fut.result()
          for s in fallbacks:
            work_queue.append((s, args.tf_mode, None))
          for s, changed, d_len in applied_ok:
            batch_ok += 1
            prov = str(s.get("provider") or "cnbc")
            has_hr = want_hourly_global and (not bool(s.get("no_hourly"))) and prov != "fng"
            if has_hr:
              work_queue.append((s, "hourly", (d_len, True, changed)))
            else:
              done += 1
              if changed:
                synced += 1
              else:
                fresh += 1
          if done > 0 and (done % 500 == 0 or done == total or done <= 100):
            dt = max(0.01, time.monotonic() - t0)
            rate = done / dt
            eta = (total - done) / rate if rate > 0.05 else 0
            print(
                f"  [{done:,}/{total:,} {done*100/total:5.1f}%] synced={synced} fresh={fresh} failed={failed} "
                f"batch={batch_ok} ({rate:.1f}/s, ETA {eta:.0f}s)",
                flush=True,
            )
  else:
    work_queue = [(s, args.tf_mode, None) for s in syms]

  # Phase 2: Per-symbol workers (uncached symbols, Coinbase, hourly updates, and batch fallbacks)
  def _work(item: tuple[dict[str, object], str, tuple[int, bool, bool] | None]) -> tuple[str, str, str]:
    sym, item_tf, daily_pre = item
    if stop_ev.is_set():
      return (str(sym["id"]), "skip", "")
    status, det = sync_symbol_to_store(store, sym, tf_mode=item_tf, force=args.force)
    if daily_pre is not None:
      d_len, is_batch, d_changed = daily_pre
      if status == "fail":
        status = "ok" if d_changed else "fresh"
      elif status == "fresh" and d_changed:
        status = "ok"
      d_tag = f"1D:{d_len}(batch)" if is_batch else f"1D:{d_len}"
      det = f"{d_tag} {det}"
    return (str(sym["id"]), status, det)

  if work_queue:
    with ThreadPoolExecutor(max_workers=min(workers_n, len(work_queue))) as pool:
      futs = [pool.submit(_work, it) for it in work_queue]
      for fut in as_completed(futs):
        sid, status, det = fut.result()
        if status == "skip":
          continue
        done += 1
        if status == "ok":
          synced += 1
        elif status == "fresh":
          fresh += 1
        else:
          failed += 1
        if done % 25 == 0 or done == total or done <= 5:
          dt = max(0.01, time.monotonic() - t0)
          rate = done / dt
          eta = (total - done) / rate if rate > 0.05 else 0
          print(f"  [{done:,}/{total:,} {done*100/total:5.1f}%] synced={synced} fresh={fresh} failed={failed} ({rate:.1f}/s, ETA {eta:.0f}s) last={sid} {det}", flush=True)

  st = store.stats(include_ids=False)
  batch_note = f", batch_daily={batch_ok}" if batch_ok else ""
  print(f"Done in {time.monotonic() - t0:.1f}s: synced={synced}, fresh={fresh}, failed={failed}{batch_note} | Cache: {st['countDaily']:,} daily, {st['countHourly']:,} hourly, {st['countIndicators']:,} ind ({st['dbSizeBytes']/(1024*1024):.2f} MB)")
  store.close()
  return 0


def _prepare_symbol_writes(
    store: CandleCacheStore,
    sym: dict[str, object],
    *,
    tf_mode: str = "all",
    force: bool = False,
    daily_ttl_sec: int = 12 * 3600,
    hourly_ttl_sec: int = 3600,
) -> tuple[str, str, list[dict[str, object]], list[dict[str, object]], int]:
  """Lock-free worker step: fetch candles + compute indicators without acquiring SQLite write lock.

  Returns (status, detail, candle_items, ind_items, anom_count) for batched WAL commit.
  """
  sid = str(sym["id"])
  prov = str(sym.get("provider") or "cnbc")
  want_daily = tf_mode in ("all", "daily")
  want_hourly = tf_mode in ("all", "hourly") and not bool(sym.get("no_hourly")) and prov != "fng"
  now_ms = int(time.time() * 1000)

  candle_items: list[dict[str, object]] = []
  ind_items: list[dict[str, object]] = []
  d_fresh = False
  h_fresh = False
  d_cnt = 0
  h_cnt = 0
  stale_runs = 0
  err = ""

  if want_daily:
    d_ver = _sym_hist_ver(sym, "daily")
    meta = store.get_meta(sid, "daily")
    ver_match = bool(meta and int(meta.get("histVer") or 0) == d_ver)
    if (not force) and meta and meta["fullyLoaded"] and ver_match and (now_ms - int(meta["savedMs"])) <= daily_ttl_sec * 1000:
      d_fresh = True
      d_cnt = int(meta["barCount"])
      rec = store.get(sid, "daily") or {}
      existing_rows = rec.get("rows") or []
      existing_af = rec.get("altFixes") or []
      if prov == "coinbase":
        new_af, stale_runs = collect_coinbase_stale_alt_fixes(sid, existing_rows, existing_af, force=False)
        if len(new_af) > len(existing_af):
          candle_items.append({
              "id": sid,
              "gran": "daily",
              "rows": existing_rows,
              "altFixes": new_af,
              "fullyLoaded": True,
              "histVer": d_ver,
              "savedMs": now_ms,
              "overwrite": False,
          })
          existing_af = new_af
          d_fresh = False
      if existing_rows:
        ind_cur = store.get_indicator(sid)
        want_sig = f"{len(existing_rows)}|{existing_rows[0][0]}|{existing_rows[-1][0]}|{existing_rows[-1][4]}|{len(existing_af)}"
        if not ind_cur or ind_cur.get("dailySig") != want_sig:
          part = ind_calc.compute_daily_indicator_partial(sym, existing_rows, existing_af, saved_ms=int(meta["savedMs"]))
          if part:
            ind_items.append(part)
    else:
      rec = (store.get(sid, "daily") or {}) if ver_match else {}
      existing = rec.get("rows") or []
      existing_af = rec.get("altFixes") or []
      alt_fixes: list[list] | None = None
      replace_all = force or (not ver_match)
      try:
        if sym.get("alt_bars_id"):
          rows = _fetch_alt_bars_daily(sym, existing, replace_all)
          replace_all = True
        elif prov == "cnbc":
          rows = _fetch_cnbc_daily(sym, existing, replace_all)
        elif prov == "qq":
          rows = _fetch_qq_daily(sym, existing, replace_all)
        elif prov == "coinbase":
          rows, alt_fixes, stale_runs = _fetch_coinbase_daily(sym, existing, existing_af, replace_all)
        elif prov == "fng":
          rows = _fetch_fng_daily(sym)
        elif prov == "index":
          rows = _fetch_index_daily(sym, existing, replace_all)
        else:
          rows = []
        if rows:
          d_cnt = len(rows)
          merged_af = alt_fixes if alt_fixes is not None else (existing_af if (existing_af and not replace_all) else None)
          candle_items.append({
              "id": sid,
              "gran": "daily",
              "rows": rows,
              "altFixes": merged_af,
              "fullyLoaded": True,
              "histVer": d_ver,
              "savedMs": now_ms,
              "overwrite": replace_all,
          })
          part = ind_calc.compute_daily_indicator_partial(sym, rows, merged_af, saved_ms=now_ms)
          if part:
            ind_items.append(part)
      except Exception as exc:
        err = str(exc)

  if want_hourly:
    h_ver = _sym_hist_ver(sym, "hourly")
    meta = store.get_meta(sid, "hourly")
    h_ver_match = bool(meta and int(meta.get("histVer") or 0) == h_ver)
    min_hr_bars = 1 if (meta and meta.get("exhausted")) else (120 if prov == "qq" else 2100)
    if (not force) and meta and h_ver_match and int(meta["barCount"]) >= min_hr_bars and (now_ms - int(meta["savedMs"])) <= hourly_ttl_sec * 1000:
      h_fresh = True
      h_cnt = int(meta["barCount"])
      h_rec = store.get(sid, "hourly") or {}
      h_rows = h_rec.get("rows") or []
      if h_rows:
        ind_cur = store.get_indicator(sid)
        want_hsig = f"{len(h_rows)}|{h_rows[0][0]}|{h_rows[-1][0]}|{h_rows[-1][4]}"
        if not ind_cur or ind_cur.get("hourlySig") != want_hsig:
          part = ind_calc.compute_hourly_indicator_partial(sym, h_rows, saved_ms=int(meta["savedMs"]))
          if part:
            ind_items.append(part)
    else:
      h_rec = (store.get(sid, "hourly") or {}) if h_ver_match else {}
      existing = h_rec.get("rows") or []
      was_exh = bool(h_rec.get("exhausted"))
      is_exh = prov == "qq"
      replace_h = force or (not h_ver_match)
      try:
        if sym.get("alt_bars_id"):
          rows, is_exh = _fetch_alt_bars_hourly(sym, existing, replace_h, exhausted=was_exh)
          replace_h = True
        elif prov == "cnbc":
          rows, is_exh = _fetch_cnbc_hourly(sym, existing, replace_h, exhausted=was_exh)
        elif prov == "qq":
          rows = _fetch_qq_hourly(sym, existing, replace_h)
          is_exh = True
        elif prov == "coinbase":
          rows, is_exh = _fetch_coinbase_hourly(sym, existing, replace_h, exhausted=was_exh)
        elif prov == "index":
          rows, is_exh = _fetch_index_hourly(sym, existing, replace_h)
        else:
          rows = []
        if rows:
          h_cnt = len(rows)
          candle_items.append({
              "id": sid,
              "gran": "hourly",
              "rows": rows,
              "fullyLoaded": True,
              "exhausted": is_exh,
              "histVer": h_ver,
              "savedMs": now_ms,
              "overwrite": replace_h,
          })
          part = ind_calc.compute_hourly_indicator_partial(sym, rows, saved_ms=now_ms)
          if part:
            ind_items.append(part)
      except Exception as exc:
        if not err:
          err = str(exc)

  ok = (d_cnt > 0 if want_daily else False) or (h_cnt > 0 if want_hourly else False)
  all_fresh = ok and (not want_daily or d_fresh) and (not want_hourly or h_fresh)
  parts = []
  if want_daily:
    parts.append(f"1D:{d_cnt}")
  if want_hourly:
    parts.append(f"1H:{h_cnt}")
  elif tf_mode != "daily":
    parts.append("1H:n/a")
  if stale_runs > 0:
    parts.append(f"{stale_runs} stale healed")
  if not ok and err:
    parts.append(err[:60])
  return ("fresh" if all_fresh else ("ok" if ok else "fail"), " \u00b7 ".join(parts), candle_items, ind_items, stale_runs)


def _infer_dynamic_symbol_entry(sid: str) -> dict[str, object] | None:
  """Construct a sync descriptor for a symbol ID not present in the static catalog."""
  s = str(sid or "").strip()
  if not s or not CANDLE_ID_RE.match(s):
    return None
  if s.startswith("US:"):
    t = s[3:].upper()
    return {"id": s, "label": t, "provider": "cnbc", "cnbc_sym": t, "group": "us", "curated": False}
  if s.startswith("HK:"):
    code = _pad_hk_code(s[3:])
    if code:
      return {"id": f"HK:{code}", "label": f"{code}.HK", "provider": "cnbc", "cnbc_sym": f"{int(code)}-HK", "group": "hk_cn", "curated": False}
  if s.startswith(("SH:", "SZ:", "BJ:")):
    mkt, code = s.split(":", 1)
    if code.isdigit() and len(code) == 6:
      return {"id": s, "label": f"{code}.{'SS' if mkt == 'SH' else mkt}", "provider": "qq", "qq_sym": f"{mkt.lower()}{code}", "vol_mult": 100, "group": "hk_cn", "curated": False}
  if s.endswith("-USD"):
    return {"id": s, "label": s.replace("-", "/"), "provider": "coinbase", "group": "crypto", "curated": False}
  su = s.upper()
  if su in crypto_index_feeds.ALL_SUPPORTED_INDEX_IDS:
    return {
        "id": su,
        "label": su,
        "provider": "index",
        "tv_sym": crypto_index_feeds.INDEX_TV_SYM_MAP.get(su, ""),
        "no_hourly": su in crypto_index_feeds.BENCH_IDS,
        "crypto7d": True,
        "group": "crypto",
        "curated": True,
    }
  return None


class ServerSyncManager:
  """Deadlock-free multi-threaded background downloader owned by MarketChartsServer.

  Lock hierarchy (strictly disjoint leaf locks — zero lock nesting):
    - `_state_lock`: microsecond in-memory status/log updates ONLY (never held across network,
      SQLite I/O, or Event.wait()).
    - `_stop_event` / `_resume_event`: lock-free worker lifecycle coordination.
    - `write_q` (bounded Queue): decouples HTTP/compute worker threads from a single dedicated
      SQLite WAL batch writer thread; workers use timeout-bounded `put()` checking `_stop_event`,
      and the writer drains until sentinel `None` after all workers exit.
  """

  def __init__(self, store: CandleCacheStore, base_dir: Path = BASE_DIR) -> None:
    self.store = store
    self.base_dir = base_dir.resolve()
    self._state_lock = threading.Lock()
    self._stop_event = threading.Event()
    self._resume_event = threading.Event()
    self._resume_event.set()
    self._runner: threading.Thread | None = None
    self._gen = 0
    self._catalog_lock = threading.Lock()
    self._catalog_by_id: dict[str, dict[str, object]] | None = None
    self._running = False
    self._paused = False
    self._cancelled = False
    self._preparing = False
    self._scope = "all_avail"
    self._tf_mode = "all"
    self._mode = "incremental"
    self._concurrency = 6
    self._used_batch_phase = False
    self._done = 0
    self._total = 0
    self._synced = 0
    self._fresh = 0
    self._failed = 0
    self._anomalies = 0
    self._start_ms = 0
    self._end_ms = 0
    self._recent_log: deque[dict[str, str]] = deque(maxlen=120)
    self._failed_ids: list[str] = []

  def _load_catalog(self, include_live_coinbase: bool = False) -> dict[str, dict[str, object]]:
    with self._catalog_lock:
      if self._catalog_by_id is not None and not include_live_coinbase:
        return self._catalog_by_id
    syms = load_all_symbols(self.base_dir, scope="all", include_live_coinbase=include_live_coinbase)
    by_id = {str(s["id"]): s for s in syms}
    with self._catalog_lock:
      if self._catalog_by_id is None:
        self._catalog_by_id = by_id
      else:
        self._catalog_by_id.update(by_id)
      return dict(self._catalog_by_id)

  def _resolve_symbols(self, scope: str, symbol_ids: list[str] | None) -> list[dict[str, object]]:
    inc_cb = (scope in ("all_avail", "crypto_all")) and not symbol_ids
    by_id = self._load_catalog(include_live_coinbase=inc_cb)
    if symbol_ids:
      out: list[dict[str, object]] = []
      seen: set[str] = set()
      for raw_id in symbol_ids:
        sid = str(raw_id or "").strip()
        if not sid or sid in seen:
          continue
        seen.add(sid)
        sym = by_id.get(sid) or _infer_dynamic_symbol_entry(sid)
        if sym:
          out.append(sym)
      return out
    scope_map = {
        "all_avail": "all",
        "all_curated": "curated",
        "all_wl": "watchlist",
        "us_all": "us",
        "hk_cn_all": "hk_cn",
        "crypto_all": "crypto",
        "indices": "indices",
        "comm_fut": "comm_fut",
        "fx_all": "fx",
    }
    if scope in ("us_stocks", "hk_cn", "crypto", "fx"):
      grp = {"us_stocks": "us", "hk_cn": "hk_cn", "crypto": "crypto", "fx": "fx"}[scope]
      return [s for s in by_id.values() if s.get("group") == grp and s.get("curated")]
    py_scope = scope_map.get(scope, "all")
    return load_all_symbols(self.base_dir, scope=py_scope, include_live_coinbase=False)

  def _snapshot_unlocked(self) -> dict[str, object]:
    return {
        "running": self._running,
        "paused": self._paused,
        "cancelled": self._cancelled,
        "preparing": self._preparing,
        "scope": self._scope,
        "tfMode": self._tf_mode,
        "mode": self._mode,
        "concurrency": self._concurrency,
        "usedBatchPhase": self._used_batch_phase,
        "done": self._done,
        "total": self._total,
        "synced": self._synced,
        "fresh": self._fresh,
        "failed": self._failed,
        "anomalies": self._anomalies,
        "startMs": self._start_ms,
        "endMs": self._end_ms,
        "recentLog": list(self._recent_log),
        "failedIds": list(self._failed_ids[-500:]),
    }

  def status(self, *, include_stats: bool = True) -> dict[str, object]:
    with self._state_lock:
      snap = self._snapshot_unlocked()
    if include_stats:
      try:
        snap["stats"] = self.store.stats(include_ids=False)
      except Exception:
        snap["stats"] = None
    return snap

  def start(
      self,
      *,
      scope: str = "all_avail",
      tf_mode: str = "all",
      mode: str = "incremental",
      concurrency: int = 6,
      symbol_ids: list[str] | None = None,
      start_idx: int = 0,
      keep_log: bool = False,
  ) -> tuple[bool, dict[str, object]]:
    tf_norm = tf_mode if tf_mode in ("all", "daily", "hourly") else "all"
    mode_norm = mode if mode in ("incremental", "full") else "incremental"
    conc = max(1, min(12, int(concurrency or 6)))
    now_ms = int(time.time() * 1000)

    with self._state_lock:
      if self._running:
        return False, self._snapshot_unlocked()
      self._gen += 1
      my_gen = self._gen
      job_stop = threading.Event()
      job_resume = threading.Event()
      job_resume.set()
      self._stop_event = job_stop
      self._resume_event = job_resume
      self._running = True
      self._paused = False
      self._cancelled = False
      self._preparing = True
      self._scope = str(scope or "all_avail")
      self._tf_mode = tf_norm
      self._mode = mode_norm
      self._concurrency = conc
      self._used_batch_phase = False
      self._done = max(0, int(start_idx or 0))
      self._total = 0
      self._synced = 0
      self._fresh = 0
      self._failed = 0
      self._anomalies = 0
      self._start_ms = now_ms
      self._end_ms = 0
      if not keep_log:
        self._recent_log.clear()
      self._failed_ids = []
      th = threading.Thread(
          target=self._run_job,
          args=(my_gen, job_stop, job_resume, self._scope, tf_norm, mode_norm == "full", conc, list(symbol_ids) if symbol_ids else None, max(0, int(start_idx or 0))),
          name=f"mtg-sync-coord-{my_gen}",
          daemon=True,
      )
      self._runner = th
      th.start()

    return True, self.status(include_stats=True)

  def toggle_pause(self) -> dict[str, object]:
    with self._state_lock:
      if not self._running:
        return self._snapshot_unlocked()
      self._paused = not self._paused
      paused_now = self._paused
      resume_ev = self._resume_event
      snap = self._snapshot_unlocked()
    if paused_now:
      resume_ev.clear()
    else:
      resume_ev.set()
    return snap

  def stop(self, *, wait_sec: float = 0.0) -> dict[str, object]:
    with self._state_lock:
      was_running = self._running
      stop_ev = self._stop_event
      resume_ev = self._resume_event
      runner = self._runner
      if was_running:
        self._cancelled = True
        self._running = False
        self._paused = False
        self._preparing = False
        self._end_ms = int(time.time() * 1000)
      snap = self._snapshot_unlocked()
    stop_ev.set()
    resume_ev.set()
    if wait_sec > 0 and runner is not None and runner.is_alive() and runner is not threading.current_thread():
      runner.join(timeout=wait_sec)
    return snap

  def _wait_if_paused(self, stop_ev: threading.Event, resume_ev: threading.Event) -> bool:
    """Block cleanly while paused without holding any locks; returns False if stopped."""
    while not resume_ev.is_set():
      if stop_ev.is_set():
        return False
      resume_ev.wait(timeout=0.25)
    return not stop_ev.is_set()

  def _record_result(self, my_gen: int, sym: dict[str, object], status: str, detail: str, anomalies: int = 0) -> None:
    sid = str(sym.get("id") or "")
    lbl = str(sym.get("label") or sid)
    with self._state_lock:
      if self._gen != my_gen or not self._running:
        return
      self._done += 1
      if status == "ok":
        self._synced += 1
      elif status == "fresh":
        self._fresh += 1
      else:
        self._failed += 1
        if sid:
          self._failed_ids.append(sid)
      if anomalies > 0:
        self._anomalies += anomalies
      self._recent_log.appendleft({"id": sid, "label": lbl, "status": status, "detail": detail})

  def _run_job(
      self,
      my_gen: int,
      stop_ev: threading.Event,
      resume_ev: threading.Event,
      scope: str,
      tf_mode: str,
      force: bool,
      concurrency: int,
      symbol_ids: list[str] | None,
      start_idx: int,
  ) -> None:
    try:
      all_syms = self._resolve_symbols(scope, symbol_ids)
      total = len(all_syms)
      offset = max(0, min(total, start_idx))
      slice_syms = all_syms[offset:]
      with self._state_lock:
        if self._gen != my_gen:
          return
        self._total = total
        self._done = offset
        self._preparing = False
        self._start_ms = int(time.time() * 1000)

      if not slice_syms or stop_ev.is_set():
        return

      want_daily = tf_mode in ("all", "daily")
      want_hourly_global = tf_mode in ("all", "hourly")
      daily_ttl_ms = 12 * 3600 * 1000
      work_queue: list[tuple[dict[str, object], str, tuple[int, bool, bool] | None]] = []

      # Phase 1: Fast batch-quote daily delta for already-cached CNBC (50/req) & Tencent (60/req) symbols
      if (not force) and want_daily and len(slice_syms) >= 2:
        all_meta = self.store.get_all_meta("daily")
        all_ind_sigs = self.store.get_all_indicator_sigs()
        now_ms = int(time.time() * 1000)
        cutoff_iso = _add_days_iso(_utc_today_iso(), -5)
        cnbc_cands: list[dict[str, object]] = []
        qq_cands: list[dict[str, object]] = []
        for sym in slice_syms:
          sid = str(sym["id"])
          prov = str(sym.get("provider") or "cnbc")
          has_hr = want_hourly_global and (not bool(sym.get("no_hourly"))) and prov != "fng"
          d_ver = _sym_hist_ver(sym, "daily")
          meta = all_meta.get(sid)
          if meta and meta["fullyLoaded"] and int(meta.get("histVer") or 0) == d_ver and int(meta["barCount"]) >= 2:
            if (now_ms - int(meta["savedMs"])) <= daily_ttl_ms:
              has_daily_ind = bool(all_ind_sigs.get(sid, ("", "", 0))[0])
              if not has_daily_ind:
                work_queue.append((sym, tf_mode, None))
              elif has_hr:
                work_queue.append((sym, "hourly", (int(meta["barCount"]), False, False)))
              elif prov == "coinbase":
                work_queue.append((sym, tf_mode, None))
              else:
                self._record_result(my_gen, sym, "fresh", f"1D:{int(meta['barCount'])}" + (" \u00b7 1H:n/a" if tf_mode != "daily" else ""))
              continue
            if str(meta["latest"]) >= cutoff_iso:
              if prov == "cnbc" and not bool(sym.get("cnbc_daily_only")) and not sym.get("alt_bars_id"):
                cnbc_cands.append(sym)
                continue
              if prov == "qq" and sym.get("qq_sym"):
                qq_cands.append(sym)
                continue
          work_queue.append((sym, tf_mode, None))

        batches: list[tuple[str, list[dict[str, object]]]] = []
        for i in range(0, len(cnbc_cands), CNBC_BATCH_SIZE):
          batches.append(("cnbc", cnbc_cands[i : i + CNBC_BATCH_SIZE]))
        for i in range(0, len(qq_cands), QQ_BATCH_SIZE):
          batches.append(("qq", qq_cands[i : i + QQ_BATCH_SIZE]))

        if batches and not stop_ev.is_set():
          with self._state_lock:
            if self._gen == my_gen:
              self._used_batch_phase = True

          def _run_batch(kind: str, b_syms: list[dict[str, object]]) -> tuple[list[tuple[dict[str, object], bool, int]], list[dict[str, object]]]:
            if not self._wait_if_paused(stop_ev, resume_ev):
              return [], []
            q_map = _fetch_cnbc_batch_quotes(b_syms) if kind == "cnbc" else _fetch_qq_batch_quotes(b_syms)
            rec_map = self.store.get_many([str(s["id"]) for s in b_syms], "daily")
            writes: list[tuple[str, list[list] | None, int]] = []
            ind_writes: list[dict[str, object]] = []
            applied_ok: list[tuple[dict[str, object], bool, int]] = []
            fallbacks: list[dict[str, object]] = []
            ts_now_ms = int(time.time() * 1000)
            for s in b_syms:
              sid = str(s["id"])
              rec = rec_map.get(sid)
              q = q_map.get(sid)
              if not rec or not q:
                fallbacks.append(s)
                continue
              ok, next_rows, changed = apply_batch_quote_to_daily_rows(s, rec["rows"], q)
              if not ok:
                fallbacks.append(s)
                continue
              writes.append((sid, next_rows if changed else None, ts_now_ms))
              part = ind_calc.compute_daily_indicator_partial(s, next_rows, rec.get("altFixes"), saved_ms=ts_now_ms)
              if part:
                ind_writes.append(part)
              applied_ok.append((s, changed, len(next_rows)))
            if writes:
              self.store.put_many_daily(writes)
            if ind_writes:
              self.store.put_indicators_many(ind_writes)
            return applied_ok, fallbacks

          with ThreadPoolExecutor(max_workers=min(concurrency, len(batches))) as bpool:
            bfuts = [bpool.submit(_run_batch, kind, b_syms) for kind, b_syms in batches]
            for fut in as_completed(bfuts):
              applied_ok, fallbacks = fut.result()
              for fb in fallbacks:
                work_queue.append((fb, tf_mode, None))
              for s, changed, d_len in applied_ok:
                has_hr = want_hourly_global and (not bool(s.get("no_hourly"))) and str(s.get("provider") or "") != "fng"
                if has_hr:
                  work_queue.append((s, "hourly", (d_len, True, changed)))
                else:
                  self._record_result(
                      my_gen,
                      s,
                      "ok" if changed else "fresh",
                      f"1D:{d_len} (batch)" + (" \u00b7 1H:n/a" if tf_mode != "daily" else ""),
                  )
      else:
        work_queue = [(s, tf_mode, None) for s in slice_syms]

      if not work_queue or stop_ev.is_set():
        return

      # Phase 2: Multi-threaded fetch+compute workers feeding ONE batched SQLite WAL writer thread
      write_q: queue.Queue[tuple[list[dict[str, object]], list[dict[str, object]]] | None] = queue.Queue(maxsize=40)

      def _writer_loop() -> None:
        c_buf: list[dict[str, object]] = []
        i_buf: list[dict[str, object]] = []
        last_flush = time.monotonic()

        def _flush() -> None:
          nonlocal last_flush
          if c_buf:
            try:
              self.store.put_many(c_buf)
            except Exception:
              pass
            c_buf.clear()
          if i_buf:
            try:
              self.store.put_indicators_many(i_buf)
            except Exception:
              pass
            i_buf.clear()
          last_flush = time.monotonic()

        while True:
          try:
            item = write_q.get(timeout=0.25)
          except queue.Empty:
            if c_buf or i_buf:
              _flush()
            continue
          if item is None:
            _flush()
            return
          c_items, i_items = item
          if c_items:
            c_buf.extend(c_items)
          if i_items:
            i_buf.extend(i_items)
          if len(c_buf) >= 10 or len(i_buf) >= 20 or (time.monotonic() - last_flush) >= 0.35:
            _flush()

      writer_th = threading.Thread(target=_writer_loop, name=f"mtg-sync-writer-{my_gen}", daemon=True)
      writer_th.start()

      q_idx_lock = threading.Lock()
      q_cursor = [0]

      def _worker() -> None:
        while True:
          if not self._wait_if_paused(stop_ev, resume_ev):
            return
          with q_idx_lock:
            idx = q_cursor[0]
            if idx >= len(work_queue):
              return
            q_cursor[0] = idx + 1
          sym, item_tf, daily_pre = work_queue[idx]
          try:
            status, detail, c_items, i_items, anoms = _prepare_symbol_writes(
                self.store,
                sym,
                tf_mode=item_tf,
                force=force,
            )
            if daily_pre is not None:
              d_len, is_batch, d_changed = daily_pre
              if status == "fail":
                status = "ok" if d_changed else "fresh"
              elif status == "fresh" and d_changed:
                status = "ok"
              d_tag = f"1D:{d_len} (batch)" if is_batch else f"1D:{d_len}"
              detail = f"{d_tag} \u00b7 {detail}"
            if c_items or i_items:
              while not stop_ev.is_set():
                try:
                  write_q.put((c_items, i_items), timeout=0.4)
                  break
                except queue.Full:
                  continue
            self._record_result(my_gen, sym, status, detail, anoms)
          except Exception as exc:
            self._record_result(my_gen, sym, "fail", str(exc)[:60], 0)

      n_workers = max(1, min(concurrency, len(work_queue)))
      try:
        with ThreadPoolExecutor(max_workers=n_workers) as pool:
          futs = [pool.submit(_worker) for _ in range(n_workers)]
          for fut in as_completed(futs):
            try:
              fut.result()
            except Exception:
              pass
      finally:
        # Always signal writer AFTER all workers exit so write_q never deadlocks on shutdown
        write_q.put(None)
        writer_th.join(timeout=10.0)
    finally:
      with self._state_lock:
        if self._gen == my_gen:
          self._running = False
          self._paused = False
          self._preparing = False
          self._end_ms = int(time.time() * 1000)
