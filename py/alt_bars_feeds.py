"""Alternative historical OHLCV feeds for symbols whose primary CNBC feed is broken/incomplete.

Currently serves:
  - FUT:RTY1! (CME E-mini Russell 2000 Futures):
      CNBC's legacy ICE symbol `@TFS.1` has a 3-year gap (2014-09..2017-07), 1,057 corrupt
      OHLC bars (2007-2014), 6 weeks of broken tiny-range/low-volume bars (2026-04..2026-05),
      and only ~4.5 months of 1H history.
      Primary source: Yahoo Finance `RTY=F` (authentic CME daily 2017-07..today + ~13,600
      CME 1H bars spanning 2+ years) seamlessly backfilled pre-CME (1987-09..2017-07-07)
      with Yahoo `^RUT` (Russell 2000 Index, zero-volume proxy so CME contract volume scale
      remains undistorted).
      Fallback: TradingView `CAPITALCOM:RTY` (5,000 clean 1D / 1H bars).
"""

from __future__ import annotations

import datetime as dt
import gzip
import json
import math
import threading
import time
import urllib.error
from urllib.parse import quote
import urllib.request

try:
  from zoneinfo import ZoneInfo
except ImportError:
  ZoneInfo = None

from py import crypto_index_feeds

HOUR_SEC = 3600
DAY_SEC = 86400
YAHOO_HOSTS = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")

ALT_BARS_SPECS: dict[str, dict[str, object]] = {
    "FUT:RTY1!": {
        "yahoo_sym": "RTY=F",
        "backfill_yahoo_sym": "^RUT",
        "tv_fallback_sym": "CAPITALCOM:RTY",
        "hist_ver": 4,
    },
}

_STATIC_BACKFILL_LOCK = threading.Lock()
_STATIC_BACKFILL_CACHE: dict[str, list[list]] = {}

ALL_SUPPORTED_ALT_BARS_IDS: frozenset[str] = frozenset(ALT_BARS_SPECS.keys())


def get_alt_bars_spec(sym_id: str) -> dict[str, object] | None:
  return ALT_BARS_SPECS.get(str(sym_id or "").strip().upper())


def get_alt_bars_hist_ver(sym_id: str, default_ver: int = 2) -> int:
  spec = get_alt_bars_spec(sym_id)
  if spec and isinstance(spec.get("hist_ver"), int):
    return int(spec["hist_ver"])
  return default_ver


def _resolve_tz(tz_name: object, gmtoffset: object) -> dt.tzinfo:
  if ZoneInfo is not None and isinstance(tz_name, str) and tz_name:
    try:
      return ZoneInfo(tz_name)
    except Exception:
      pass
  try:
    return dt.timezone(dt.timedelta(seconds=int(gmtoffset or 0)))
  except Exception:
    return dt.timezone.utc


def _fetch_yahoo_chart_json(yahoo_sym: str, query_str: str, timeout: float = 14.0) -> dict[str, object]:
  enc = quote(yahoo_sym, safe="")
  last_err: Exception | None = None
  for host in YAHOO_HOSTS:
    url = f"https://{host}/v8/finance/chart/{enc}?{query_str}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
        },
    )
    try:
      with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
          raw = gzip.decompress(raw)
        data = json.loads(raw.decode("utf-8"))
        if isinstance(data, dict):
          return data
    except urllib.error.HTTPError as exc:
      last_err = exc
      if exc.code in (400, 404):
        break
    except Exception as exc:
      last_err = exc
  raise last_err or RuntimeError(f"Yahoo Finance chart fetch failed for {yahoo_sym}")


def parse_yahoo_chart_payload(
    data: dict[str, object],
    gran: str,
    *,
    drop_volume: bool = False,
    now_ts: int | None = None,
) -> list[list]:
  """Parse a Yahoo Finance v8 /chart JSON payload into ascending daily or hourly OHLCV rows."""
  if gran not in ("daily", "hourly"):
    raise ValueError(f"Unsupported granularity: {gran}")
  chart = data.get("chart") if isinstance(data, dict) else None
  results = chart.get("result") if isinstance(chart, dict) else None
  if not isinstance(results, list) or not results or not isinstance(results[0], dict):
    return []
  res = results[0]
  meta = res.get("meta") if isinstance(res.get("meta"), dict) else {}
  tz = _resolve_tz(meta.get("exchangeTimezoneName"), meta.get("gmtoffset"))
  timestamps = res.get("timestamp") if isinstance(res.get("timestamp"), list) else []
  quotes = ((res.get("indicators") or {}).get("quote") or [{}])
  q = quotes[0] if (isinstance(quotes, list) and quotes and isinstance(quotes[0], dict)) else {}
  opens = q.get("open") or []
  highs = q.get("high") or []
  lows = q.get("low") or []
  closes = q.get("close") or []
  vols = q.get("volume") or []
  cur_ts = int(now_ts if now_ts is not None else time.time())

  if gran == "daily":
    is_future = (
        str(meta.get("instrumentType") or "").upper() == "FUTURE"
        or str(meta.get("symbol") or "").upper().endswith("=F")
    )
    now_exch_dt = dt.datetime.fromtimestamp(cur_ts, tz=tz)
    max_exch_date = now_exch_dt.date()
    if is_future and now_exch_dt.weekday() in (6, 0, 1, 2, 3) and now_exch_dt.hour >= 18:
      max_exch_date += dt.timedelta(days=1)
    max_exch_iso = max_exch_date.isoformat()
    by_date: dict[str, list] = {}
    n = min(len(timestamps), len(opens), len(highs), len(lows), len(closes))
    for i in range(n):
      t = timestamps[i]
      o_r, h_r, l_r, c_r = opens[i], highs[i], lows[i], closes[i]
      if t is None or o_r is None or h_r is None or l_r is None or c_r is None:
        continue
      try:
        o, h, lo, c = float(o_r), float(h_r), float(l_r), float(c_r)
        v_raw = float(vols[i]) if (i < len(vols) and vols[i] is not None) else 0.0
        d_dt = dt.datetime.fromtimestamp(float(t), tz=tz)
      except (TypeError, ValueError, OverflowError, OSError):
        continue
      if not all(math.isfinite(x) and x > 0 for x in (o, h, lo, c)):
        continue
      # CME/US futures evening Globex bars (Sun-Thu >= 18:00 ET) belong to the next trading weekday
      bar_date = d_dt.date()
      if is_future and d_dt.weekday() in (6, 0, 1, 2, 3) and d_dt.hour >= 18:
        bar_date += dt.timedelta(days=1)
      if bar_date.weekday() >= 5:
        continue
      d_iso = bar_date.isoformat()
      if d_iso > max_exch_iso:
        continue
      hi = max(o, h, lo, c)
      lw = min(o, h, lo, c)
      v = 0.0 if drop_volume else (v_raw if (math.isfinite(v_raw) and v_raw >= 0) else 0.0)
      if is_future and d_iso[5:] in ("01-01", "12-25"):
        continue
      if not drop_volume and v == 0.0 and d_iso[5:] in ("01-01", "07-04", "12-25"):
        continue
      by_date[d_iso] = [d_iso, o, hi, lw, c, v]
    return [by_date[k] for k in sorted(by_date.keys())]

  now_hr = (cur_ts // HOUR_SEC) * HOUR_SEC
  by_hr: dict[int, list] = {}
  n = min(len(timestamps), len(opens), len(highs), len(lows), len(closes))
  for i in range(n):
    t = timestamps[i]
    o_r, h_r, l_r, c_r = opens[i], highs[i], lows[i], closes[i]
    if t is None or o_r is None or h_r is None or l_r is None or c_r is None:
      continue
    try:
      ts_i = int(round(float(t)))
      o, h, lo, c = float(o_r), float(h_r), float(l_r), float(c_r)
      v_raw = float(vols[i]) if (i < len(vols) and vols[i] is not None) else 0.0
    except (TypeError, ValueError):
      continue
    if not all(math.isfinite(x) and x > 0 for x in (o, h, lo, c)):
      continue
    hr_ts = (ts_i // HOUR_SEC) * HOUR_SEC
    if hr_ts <= 0 or hr_ts > now_hr + HOUR_SEC:
      continue
    hi = max(o, h, lo, c)
    lw = min(o, h, lo, c)
    v = 0.0 if drop_volume else (v_raw if (math.isfinite(v_raw) and v_raw >= 0) else 0.0)
    # Skip stray CME maintenance/weekend closed-hour flat or tiny-volume ticks (17:00 ET, Sat, Sun < 18:00 ET, Fri >= 17:00 ET)
    h_dt = dt.datetime.fromtimestamp(hr_ts, tz=tz)
    wd_h = h_dt.weekday()
    hr_h = h_dt.hour
    if (wd_h == 5 or (wd_h == 4 and hr_h >= 17) or (wd_h == 6 and hr_h < 18) or hr_h == 17) and (hi == lw or v <= 10.0):
      continue
    prev = by_hr.get(hr_ts)
    if prev is not None:
      prev[2] = max(prev[2], hi)
      prev[3] = min(prev[3], lw)
      prev[4] = c
      prev[5] += v
    else:
      by_hr[hr_ts] = [hr_ts, o, hi, lw, c, v]
  return [by_hr[k] for k in sorted(by_hr.keys())]


def fetch_yahoo_chart_rows(
    yahoo_sym: str,
    gran: str,
    *,
    drop_volume: bool = False,
    timeout: float = 14.0,
) -> list[list]:
  if gran == "daily":
    end_ts = int(time.time()) + 2 * DAY_SEC
    qs = f"period1=0&period2={end_ts}&interval=1d"
  elif gran == "hourly":
    qs = "range=730d&interval=1h"
  else:
    raise ValueError(f"Unsupported granularity: {gran}")
  data = _fetch_yahoo_chart_json(yahoo_sym, qs, timeout=timeout)
  return parse_yahoo_chart_payload(data, gran, drop_volume=drop_volume)


def merge_backfill_daily_rows(primary_rows: list[list], backfill_rows: list[list]) -> list[list]:
  """Prepend clean pre-launch backfill rows strictly older than primary_rows[0][0]."""
  if not primary_rows:
    return list(backfill_rows)
  if not backfill_rows:
    return list(primary_rows)
  cutoff = str(primary_rows[0][0])
  prefix = [r for r in backfill_rows if isinstance(r, list) and len(r) >= 6 and str(r[0]) < cutoff]
  return prefix + list(primary_rows)


def fetch_alt_bars(sym_id: str, gran: str = "daily", *, timeout: float = 14.0) -> dict[str, object]:
  """Fetch clean daily or hourly OHLCV rows for a supported alt-bars symbol."""
  sid = str(sym_id or "").strip().upper()
  g = str(gran or "daily").strip().lower()
  spec = ALT_BARS_SPECS.get(sid)
  if g not in ("daily", "hourly") or spec is None:
    raise ValueError(f"Unsupported alt-bars request: {sym_id} ({gran})")

  now_ms = int(time.time() * 1000)
  yahoo_sym = str(spec.get("yahoo_sym") or "")
  backfill_sym = str(spec.get("backfill_yahoo_sym") or "")
  tv_sym = str(spec.get("tv_fallback_sym") or "")
  hist_ver = int(spec.get("hist_ver") or 3)
  last_err: Exception | None = None

  if yahoo_sym:
    try:
      rows = fetch_yahoo_chart_rows(yahoo_sym, g, timeout=timeout)
      if rows:
        src = f"Yahoo ({yahoo_sym})"
        if g == "daily" and backfill_sym:
          try:
            cutoff = str(rows[0][0])
            bf_key = f"{backfill_sym}|{cutoff}"
            with _STATIC_BACKFILL_LOCK:
              bf_rows = _STATIC_BACKFILL_CACHE.get(bf_key)
            if bf_rows is None:
              raw_bf = fetch_yahoo_chart_rows(backfill_sym, "daily", drop_volume=True, timeout=timeout)
              bf_rows = [r for r in raw_bf if isinstance(r, list) and len(r) >= 6 and str(r[0]) < cutoff]
              if bf_rows:
                with _STATIC_BACKFILL_LOCK:
                  _STATIC_BACKFILL_CACHE[bf_key] = bf_rows
            if bf_rows:
              rows = merge_backfill_daily_rows(rows, bf_rows)
              src = f"Yahoo ({yahoo_sym} + {backfill_sym})"
          except Exception:
            pass
        return {
            "symbol": sid,
            "gran": g,
            "source": src,
            "rows": rows,
            "exhausted": True,
            "histVer": hist_ver,
            "fetchedMs": now_ms,
        }
    except Exception as exc:
      last_err = exc

  if tv_sym:
    try:
      tv_rows, tv_exh = crypto_index_feeds.fetch_tv_candles(tv_sym, g, bars=5000, keep_volume=True, timeout=timeout)
      if tv_rows:
        return {
            "symbol": sid,
            "gran": g,
            "source": f"TradingView ({tv_sym})",
            "rows": tv_rows,
            "exhausted": bool(tv_exh),
            "histVer": hist_ver,
            "fetchedMs": now_ms,
        }
    except Exception as exc:
      last_err = exc

  if last_err is not None:
    raise last_err
  return {
      "symbol": sid,
      "gran": g,
      "source": "Yahoo",
      "rows": [],
      "exhausted": False,
      "histVer": hist_ver,
      "fetchedMs": now_ms,
  }


class AltBarsFeedCache:
  """Thread-safe in-memory TTL cache with single-flight deduplication for /api/alt-bars."""

  def __init__(self, ttl_sec: float = 90.0, max_entries: int = 128) -> None:
    self._ttl = ttl_sec
    self._max = max_entries
    self._lock = threading.Lock()
    self._cache: dict[str, tuple[float, dict[str, object]]] = {}
    self._inflight: dict[str, list[object]] = {}

  def get(self, sym_id: str, gran: str = "daily") -> dict[str, object]:
    sid = str(sym_id or "").strip().upper()
    g = str(gran or "daily").strip().lower()
    if g not in ("daily", "hourly") or sid not in ALL_SUPPORTED_ALT_BARS_IDS:
      raise ValueError(f"Unsupported alt-bars request: {sym_id} ({gran})")
    key = f"{sid}|{g}"
    now = time.monotonic()

    with self._lock:
      hit = self._cache.get(key)
      if hit is not None and (now - hit[0]) < self._ttl:
        return hit[1]
      holder = self._inflight.get(key)
      is_owner = holder is None
      if is_owner:
        holder = [threading.Event(), None, None]
        self._inflight[key] = holder

    if not is_owner:
      ev = holder[0]
      assert isinstance(ev, threading.Event)
      if not ev.wait(timeout=25.0):
        raise TimeoutError("Timed out waiting for upstream alt-bars fetch")
      if holder[2] is not None:
        raise holder[2]  # type: ignore[misc]
      if isinstance(holder[1], dict):
        return holder[1]
      raise RuntimeError("Upstream alt-bars fetch failed")

    ev = holder[0]
    assert isinstance(ev, threading.Event)
    try:
      payload = fetch_alt_bars(sid, g)
    except Exception as exc:
      with self._lock:
        holder[2] = exc
        self._inflight.pop(key, None)
        ev.set()
      raise

    with self._lock:
      if len(self._cache) >= self._max:
        oldest = sorted(self._cache.items(), key=lambda kv: kv[1][0])[: max(1, self._max // 8)]
        for k, _ in oldest:
          self._cache.pop(k, None)
      self._cache[key] = (time.monotonic(), payload)
      holder[1] = payload
      self._inflight.pop(key, None)
      ev.set()
    return payload
