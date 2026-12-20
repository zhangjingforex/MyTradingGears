#!/usr/bin/env python3
"""Download and incrementally update crypto market datasets (stdlib-only Python 3).

Supports two modes:
  1. Crypto market-cap & dominance indices (default -> crypto_indices_daily.csv):
     Combines CoinMarketCap hourly global-metrics snapshots (aggregated into true
     UTC daily OHLCV candles with feed-glitch filtering) and DefiLlama stablecoin
     circulating supply. From this CSV, build_market_charts.py derives:
       TOTAL, TOTALES, TOTAL2, TOTAL2ES, TOTAL3, TOTAL3ES, STABLES, BTC.D, ETH.D
  2. Spot crypto pair daily OHLCV (--pair BTC-USD, ETH-USD, SOL-USD, ...):
     Fetches UTC daily OHLCV candles via Coinbase Exchange with automatic
     Kraken -> Bitstamp failover when Coinbase is unreachable or serving stale
     data, writing date,open,high,low,close,volume sorted ascending.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
import datetime as dt
from decimal import Decimal
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_INDICES_OUTPUT = BASE_DIR / "crypto_indices_daily.csv"
DEFAULT_BENCHMARKS_OUTPUT = BASE_DIR / "crypto_benchmarks_daily.csv"
EARLIEST_DATE = dt.date(2015, 7, 20)

# Indices endpoints
CMC_URL = "https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical"
CMC_COIN_HIST_URL = "https://api.coinmarketcap.com/data-api/v3/cryptocurrency/historical"
CMC_ALTSEASON_URL = "https://api.coinmarketcap.com/data-api/v3/altcoin-season/chart"
CMC_TOP100_URL = "https://api.coinmarketcap.com/data-api/v3/top100/historical/chart"
CMC_TOP20_URL = "https://api.coinmarketcap.com/data-api/v3/top20/historical/chart"
DEFILLAMA_STABLES_URL = "https://stablecoins.llama.fi/stablecoincharts/all"
DEFILLAMA_STABLE_COIN_URL = "https://stablecoins.llama.fi/stablecoin"
CMC_HOURLY_CHUNK_DAYS = 85  # 85*24 + 1 = 2041 < CMC's ~2200 point cap
CMC_DAILY_CHUNK_DAYS = 700  # CMC cryptocurrency/historical returns up to ~730 daily bars per call
CMC_WORKERS = 4
CMC_COIN_WORKERS = 6

# Spot OHLCV endpoints (Coinbase primary -> Kraken -> Bitstamp fallback)
COINBASE_API = "https://api.exchange.coinbase.com/products"
KRAKEN_OHLC_API = "https://api.kraken.com/0/public/OHLC"
BITSTAMP_OHLC_API = "https://www.bitstamp.net/api/v2/ohlc"
GRANULARITY_SECONDS = 86400
MAX_CANDLES_PER_REQUEST = 300
REQUEST_DELAY_SECONDS = 0.25

SPOT_COLUMNS = ["date", "open", "high", "low", "close", "volume"]
BASE_INDEX_COLUMNS = [
    "date",
    "total_usd",
    "alt_usd",
    "btc_dom",
    "eth_dom",
    "total_vol_usd",
    "alt_vol_usd",
    "stable_usd",
    "total_o",
    "total_h",
    "total_l",
    "alt_o",
    "alt_h",
    "alt_l",
    "t3_o",
    "t3_h",
    "t3_l",
    "t3_usd",
    "btc_dom_o",
    "btc_dom_h",
    "btc_dom_l",
    "eth_dom_o",
    "eth_dom_h",
    "eth_dom_l",
]
EXTRA_INDEX_COLUMNS = [
    "usdt_usd",
    "usdc_usd",
    "others_usd",
    "sol_dom",
    "bnb_dom",
    "xrp_dom",
    "doge_dom",
    "trx_dom",
    "ada_dom",
    "link_dom",
    "avax_dom",
    "ltc_dom",
    "bch_dom",
    "sui_dom",
    "shib_dom",
]
INDEX_COLUMNS = BASE_INDEX_COLUMNS + EXTRA_INDEX_COLUMNS
BENCHMARK_COLUMNS = ["date", "altseason", "cmc100", "cmc20"]

# Major altcoins tracked for individual dominance indices (col_name -> CMC id)
ALT_DOM_COINS: list[tuple[str, int]] = [
    ("sol_dom", 5426),
    ("bnb_dom", 1839),
    ("xrp_dom", 52),
    ("doge_dom", 74),
    ("trx_dom", 1958),
    ("ada_dom", 2010),
    ("link_dom", 1975),
    ("avax_dom", 5805),
    ("ltc_dom", 2),
    ("bch_dom", 1831),
    ("sui_dom", 20947),
    ("shib_dom", 5994),
]

# Additional historical Top-10 non-BTC/ETH coins used so OTHERS (= TOTAL - Top 10) is accurate 2015..present
TOP10_EXTRA_CMC_IDS: list[tuple[str, int]] = [
    ("USDT", 825),
    ("USDC", 3408),
    ("HYPE", 32196),
    ("ZEC", 1437),
    ("LEO", 3957),
    ("XMR", 328),
    ("USDE", 29470),
    ("DAI", 4943),
    ("TON", 11419),
    ("DOT", 6636),
    ("XLM", 512),
    ("UNI", 7083),
    ("EOS", 1765),
    ("BSV", 3602),
    ("DASH", 131),
    ("NEO", 1376),
    ("XEM", 873),
    ("IOTA", 1720),
    ("LUNC", 4172),
    ("USTC", 7129),
    ("BUSD", 4687),
    ("ETC", 1321),
    ("MATIC", 3890),
    ("HBAR", 4642),
]

KRAKEN_BASE_ALIAS = {
    "BTC": "XBT",
    "DOGE": "XDG",
}


def normalize_pair(raw: str) -> str:
  """Normalize inputs like 'btc', 'BTC/USD', 'eth-usd' -> 'BTC-USD'."""
  s = raw.strip().upper().replace("/", "-").replace("_", "-")
  if "-" not in s:
    s = f"{s}-USD"
  return s


def _get_json(url: str, timeout: int = 25, retries: int = 5, parse_float=None) -> dict | list:
  headers = {
      "Accept": "application/json",
      "User-Agent": "MyTradingGears-crypto-updater/2.0",
  }
  for attempt in range(1, retries + 1):
    req = urllib.request.Request(url, headers=headers)
    try:
      with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
      return json.loads(raw, parse_float=parse_float) if parse_float else json.loads(raw)
    except urllib.error.HTTPError as exc:
      if exc.code not in (429, 500, 502, 503, 504) or attempt == retries:
        body = exc.read().decode("utf-8", "replace")
        raise RuntimeError(f"HTTP {exc.code} for {url}: {body[:200]}") from exc
      ra = exc.headers.get("Retry-After")
      time.sleep(float(ra) if ra else 1.5 * (2.0 ** (attempt - 1)))
    except (urllib.error.URLError, TimeoutError) as exc:
      if attempt == retries:
        raise RuntimeError(f"Network error for {url}: {exc}") from exc
      time.sleep(1.5 * (2.0 ** (attempt - 1)))
  raise AssertionError("unreachable")


def _write_csv_atomic(path: Path, columns: list[str], rows: dict[str, dict[str, str]]) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
  try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
      writer = csv.DictWriter(f, fieldnames=columns, lineterminator="\n")
      writer.writeheader()
      for date_str in sorted(rows):
        writer.writerow(rows[date_str])
    os.replace(tmp, path)
  except BaseException:
    if os.path.exists(tmp):
      os.unlink(tmp)
    raise


# ---------------------------------------------------------------------------
# Spot crypto daily OHLCV (Coinbase primary -> Kraken -> Bitstamp failover)
# ---------------------------------------------------------------------------

def _fetch_coinbase_chunk(pair: str, start: dt.date, end: dt.date) -> list[dict[str, str]]:
  params = urllib.parse.urlencode({
      "granularity": GRANULARITY_SECONDS,
      "start": f"{start.isoformat()}T00:00:00Z",
      "end": f"{end.isoformat()}T00:00:00Z",
  })
  url = f"{COINBASE_API}/{urllib.parse.quote(pair)}/candles?{params}"
  data = _get_json(url, timeout=20, retries=3, parse_float=str)
  if not isinstance(data, list):
    raise RuntimeError(f"Unexpected Coinbase response for {pair}: {str(data)[:160]}")
  out: list[dict[str, str]] = []
  # Coinbase format: [time, low, high, open, close, volume]
  for item in data:
    if not isinstance(item, list) or len(item) < 6:
      continue
    ts, low, high, open_, close, volume = item[:6]
    if not isinstance(ts, int) or ts % GRANULARITY_SECONDS != 0:
      continue
    d = dt.datetime.fromtimestamp(ts, dt.timezone.utc).date()
    if d < start or d > end:
      continue
    out.append({
        "date": d.isoformat(),
        "open": str(open_),
        "high": str(high),
        "low": str(low),
        "close": str(close),
        "volume": str(volume),
    })
  return out


def _fetch_kraken_daily(pair: str, start: dt.date, end: dt.date) -> list[dict[str, str]]:
  base, _, quote = pair.partition("-")
  kbase = KRAKEN_BASE_ALIAS.get(base, base)
  kpair = f"{kbase}{quote or 'USD'}"
  since = int(dt.datetime(start.year, start.month, start.day, tzinfo=dt.timezone.utc).timestamp()) - GRANULARITY_SECONDS
  params = urllib.parse.urlencode({"pair": kpair, "interval": 1440, "since": max(0, since)})
  data = _get_json(f"{KRAKEN_OHLC_API}?{params}", timeout=20, retries=3, parse_float=str)
  if not isinstance(data, dict) or data.get("error"):
    raise RuntimeError(f"Kraken error for {pair}: {data.get('error') if isinstance(data, dict) else data}")
  result = data.get("result") or {}
  series = next((v for k, v in result.items() if k != "last" and isinstance(v, list)), [])
  out: list[dict[str, str]] = []
  # Kraken format: [time, open, high, low, close, vwap, volume, count]
  for item in series:
    if not isinstance(item, list) or len(item) < 7:
      continue
    ts = int(item[0])
    d = dt.datetime.fromtimestamp(ts, dt.timezone.utc).date()
    if d < start or d > end:
      continue
    out.append({
        "date": d.isoformat(),
        "open": str(item[1]),
        "high": str(item[2]),
        "low": str(item[3]),
        "close": str(item[4]),
        "volume": str(item[6]),
    })
  return out


def _fetch_bitstamp_chunk(pair: str, start: dt.date, end: dt.date) -> list[dict[str, str]]:
  bpair = pair.replace("-", "").lower()
  t0 = int(dt.datetime(start.year, start.month, start.day, tzinfo=dt.timezone.utc).timestamp())
  t1 = int(dt.datetime(end.year, end.month, end.day, tzinfo=dt.timezone.utc).timestamp())
  days = min(1000, max(1, (end - start).days + 1))
  params = urllib.parse.urlencode({"step": GRANULARITY_SECONDS, "limit": days, "start": t0, "end": t1})
  data = _get_json(f"{BITSTAMP_OHLC_API}/{urllib.parse.quote(bpair)}/?{params}", timeout=20, retries=3, parse_float=str)
  ohlc = (data.get("data") or {}).get("ohlc") if isinstance(data, dict) else None
  if not isinstance(ohlc, list):
    raise RuntimeError(f"Unexpected Bitstamp response for {pair}")
  out: list[dict[str, str]] = []
  for b in ohlc:
    ts = int(b["timestamp"])
    d = dt.datetime.fromtimestamp(ts, dt.timezone.utc).date()
    if d < start or d > end:
      continue
    out.append({
        "date": d.isoformat(),
        "open": str(b["open"]),
        "high": str(b["high"]),
        "low": str(b["low"]),
        "close": str(b["close"]),
        "volume": str(b["volume"]),
    })
  return out


def fetch_spot_daily_candles(
    pair: str,
    start: dt.date,
    end: dt.date,
    delay: float = REQUEST_DELAY_SECONDS,
) -> tuple[dict[str, dict[str, str]], int, str]:
  """Fetch UTC daily OHLCV rows for any crypto spot pair over [start, end] inclusive.

  Uses Coinbase Exchange as primary source and falls back automatically to
  Bitstamp or Kraken if Coinbase fails or omits recent candles.
  Returns (rows_by_date, requests_made, source_label).
  """
  pair = normalize_pair(pair)
  rows: dict[str, dict[str, str]] = {}
  requests_made = 0
  sources_used: list[str] = []
  step = dt.timedelta(days=MAX_CANDLES_PER_REQUEST - 1)
  one_day = dt.timedelta(days=1)

  cur = start
  cb_failed = False
  while cur <= end:
    chunk_end = min(cur + step, end)
    if requests_made > 0 and delay > 0:
      time.sleep(delay)
    try:
      chunk = _fetch_coinbase_chunk(pair, cur, chunk_end)
      requests_made += 1
      for r in chunk:
        rows[r["date"]] = r
      if "Coinbase" not in sources_used:
        sources_used.append("Coinbase")
    except RuntimeError:
      cb_failed = True
      break
    cur = chunk_end + one_day

  # Check if Coinbase failed or is stale (missing the most recent requested days)
  latest_saved = dt.date.fromisoformat(max(rows)) if rows else None
  needs_fallback = cb_failed or latest_saved is None or (end - latest_saved).days >= 2
  if needs_fallback:
    fb_start = max(start, (latest_saved - one_day) if latest_saved else start)
    for fb_name, fn in (("Bitstamp", _fetch_bitstamp_chunk), ("Kraken", _fetch_kraken_daily)):
      try:
        fb_cur = fb_start
        fb_step = dt.timedelta(days=999 if fb_name == "Bitstamp" else 719)
        fb_got = 0
        while fb_cur <= end:
          fb_end = min(fb_cur + fb_step, end)
          chunk = fn(pair, fb_cur, fb_end)
          requests_made += 1
          for r in chunk:
            if r["date"] not in rows or r["date"] >= fb_start.isoformat():
              rows[r["date"]] = r
              fb_got += 1
          if fb_name == "Kraken":
            break  # Kraken OHLC returns up to 720 newest daily bars in one call
          fb_cur = fb_end + one_day
        if fb_got > 0:
          if fb_name not in sources_used:
            sources_used.append(fb_name)
          break
      except RuntimeError:
        continue

  if not rows:
    raise RuntimeError(f"Unable to fetch daily candles for {pair} ({start}..{end}) from Coinbase, Bitstamp, or Kraken")
  return rows, requests_made, "+".join(sources_used) or "Coinbase"


def load_existing_spot(path: Path) -> dict[str, dict[str, str]]:
  rows: dict[str, dict[str, str]] = {}
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if reader.fieldnames != SPOT_COLUMNS:
      raise ValueError(f"Expected columns {SPOT_COLUMNS} in {path}, found {reader.fieldnames}")
    for row in reader:
      rows[row["date"]] = row
  return rows


def find_missing_dates(dates: list[str]) -> list[str]:
  if len(dates) < 2:
    return []
  present = set(dates)
  cur = dt.date.fromisoformat(dates[0])
  end = dt.date.fromisoformat(dates[-1])
  missing: list[str] = []
  one_day = dt.timedelta(days=1)
  while cur <= end:
    s = cur.isoformat()
    if s not in present:
      missing.append(s)
    cur += one_day
  return missing


def update_spot_pair(
    pair: str,
    output: Path,
    full: bool = False,
    include_today: bool = False,
) -> int:
  pair = normalize_pair(pair)
  today_utc = dt.datetime.now(dt.timezone.utc).date()
  end_date = today_utc if include_today else today_utc - dt.timedelta(days=1)

  rows: dict[str, dict[str, str]] = {}
  if output.exists() and not full:
    rows = load_existing_spot(output)

  prev_count = len(rows)
  if rows:
    last_saved = dt.date.fromisoformat(max(rows))
    if last_saved > end_date:
      print(f"{pair}: already up to date through {last_saved} (requested end: {end_date}). Nothing written.")
      return 0
    start_date = max(EARLIEST_DATE, last_saved - dt.timedelta(days=1))
  else:
    start_date = EARLIEST_DATE

  fetched, requests_made, src_label = fetch_spot_daily_candles(pair, start_date, end_date)
  anomalies: list[str] = []
  added = 0
  updated = 0
  for date_str, row in fetched.items():
    o_d, h_d, l_d, c_d = Decimal(row["open"]), Decimal(row["high"]), Decimal(row["low"]), Decimal(row["close"])
    if l_d > min(o_d, c_d) or h_d < max(o_d, c_d):
      anomalies.append(f"{date_str} (O={row['open']}, H={row['high']}, L={row['low']}, C={row['close']})")
    if date_str not in rows:
      added += 1
    elif rows[date_str] != row:
      updated += 1
    rows[date_str] = row

  sorted_dates = sorted(rows)
  if not sorted_dates:
    print(f"No rows returned for {pair} ({start_date}..{end_date}); nothing written.", file=sys.stderr)
    return 1
  _write_csv_atomic(output, SPOT_COLUMNS, rows)

  missing = find_missing_dates(sorted_dates)
  print(
      f"Saved {len(rows)} {pair} rows to {output} "
      f"({requests_made} API request(s) via {src_label}, range: {sorted_dates[0]}..{sorted_dates[-1]})."
  )
  print(f"Previous: {prev_count} | Added: {added} | Updated: {updated}")
  if missing:
    preview = ", ".join(missing[:10])
    suffix = f", ... (+{len(missing) - 10} more)" if len(missing) > 10 else ""
    print(f"Warning: {len(missing)} missing date(s): {preview}{suffix}", file=sys.stderr)
  if anomalies:
    preview = ", ".join(anomalies[:5])
    suffix = f", ... (+{len(anomalies) - 5} more)" if len(anomalies) > 5 else ""
    print(f"Warning: {len(anomalies)} OHLC anomaly(ies): {preview}{suffix}", file=sys.stderr)
  return 0


# ---------------------------------------------------------------------------
# Crypto market-cap & dominance indices (CoinMarketCap + DefiLlama)
# ---------------------------------------------------------------------------

def _parse_iso_utc(ts_str: str) -> dt.datetime | None:
  if not ts_str or len(ts_str) < 19:
    return None
  try:
    return dt.datetime.fromisoformat(ts_str.replace("Z", "+00:00")).astimezone(dt.timezone.utc)
  except ValueError:
    return None


def _fetch_cmc_hourly_chunk(
    chunk_start: dt.date, chunk_end: dt.date
) -> list[tuple[dt.datetime, float, float, float, float, float, float, float]]:
  t0 = int(dt.datetime(chunk_start.year, chunk_start.month, chunk_start.day, tzinfo=dt.timezone.utc).timestamp())
  next_day = chunk_end + dt.timedelta(days=1)
  t1 = int(dt.datetime(next_day.year, next_day.month, next_day.day, tzinfo=dt.timezone.utc).timestamp())
  params = urllib.parse.urlencode({"interval": "1h", "timeStart": t0, "timeEnd": t1})
  payload = _get_json(f"{CMC_URL}?{params}", timeout=30)
  if not isinstance(payload, dict) or "data" not in payload or not isinstance(payload["data"], dict):
    raise RuntimeError(f"Unexpected CMC response for {chunk_start}..{chunk_end}: {str(payload)[:200]}")
  pts = []
  for item in payload["data"].get("quotes") or []:
    ts = _parse_iso_utc(str(item.get("timestamp") or ""))
    if ts is None:
      continue
    quotes = item.get("quote") or []
    usd = next((q for q in quotes if q.get("name") == "USD"), quotes[0] if quotes else None)
    if not usd:
      continue
    tot = float(usd.get("totalMarketCap") or 0.0)
    if tot <= 0:
      continue
    alt = max(0.0, min(tot, float(usd.get("altcoinMarketCap") or 0.0)))
    btc_d = max(0.0, min(100.0, float(item.get("btcDominance") or 0.0)))
    eth_d = max(0.0, min(100.0, float(item.get("ethDominance") or 0.0)))
    t3 = max(0.0, alt - tot * (eth_d / 100.0))
    tvol = max(0.0, float(usd.get("totalVolume24H") or usd.get("totalVolume24h") or 0.0))
    avol = max(0.0, float(usd.get("altcoinVolume24H") or usd.get("altcoinVolume24h") or 0.0))
    pts.append((ts, tot, alt, t3, btc_d, eth_d, tvol, avol))
  return pts


def fetch_cmc_daily_ohlcv(start: dt.date, end: dt.date) -> dict[str, dict[str, float]]:
  chunks: list[tuple[dt.date, dt.date]] = []
  cur = start
  while cur <= end:
    c_end = min(end, cur + dt.timedelta(days=CMC_HOURLY_CHUNK_DAYS - 1))
    chunks.append((cur, c_end))
    cur = c_end + dt.timedelta(days=1)

  by_ts: dict[dt.datetime, tuple[float, float, float, float, float, float, float]] = {}
  workers = min(CMC_WORKERS, max(1, len(chunks)))
  if workers == 1:
    for cs, ce in chunks:
      for pt in _fetch_cmc_hourly_chunk(cs, ce):
        by_ts[pt[0]] = pt[1:]
  else:
    done = 0
    with ThreadPoolExecutor(max_workers=workers) as ex:
      futs = {ex.submit(_fetch_cmc_hourly_chunk, cs, ce): (cs, ce) for cs, ce in chunks}
      for fut in as_completed(futs):
        for pt in fut.result():
          by_ts[pt[0]] = pt[1:]
        done += 1
        if len(chunks) >= 10 and (done % 10 == 0 or done == len(chunks)):
          print(f"  fetched {done}/{len(chunks)} hourly chunks ({len(by_ts):,} samples)...", flush=True)

  ordered_ts = sorted(by_ts)
  raw_vals = [by_ts[ts] for ts in ordered_ts]
  n_pts = len(ordered_ts)
  cleaned_ts: dict[dt.datetime, tuple[float, float, float, float, float, float, float]] = {}
  glitches_fixed = 0

  def _win_median(idx: int, col: int, radius: int = 6, min_pos: float = 0.0) -> tuple[float, float, float]:
    lo = max(0, idx - radius)
    hi = min(n_pts, idx + radius + 1)
    vals = [raw_vals[j][col] for j in range(lo, hi) if j != idx and raw_vals[j][col] > min_pos]
    if len(vals) < 6:
      return 0.0, 0.0, 0.0
    vals.sort()
    m = len(vals)
    return vals[m // 2], vals[m // 4], vals[(3 * m) // 4]

  for i, ts in enumerate(ordered_ts):
    tot, alt, t3, btc_d, eth_d, tvol, avol = raw_vals[i]
    fixed = False
    if btc_d <= 0.0 and alt > 0.0:
      btc_d = max(0.0, min(100.0, (tot - alt) / tot * 100.0))
      fixed = True
    mt, qt1, qt3 = _win_median(i, 0)
    if mt > 0 and qt3 / max(qt1, 1e-9) <= 1.15 and max(tot / mt, mt / tot) > 1.25:
      tot = mt
      fixed = True
    ma, qa1, qa3 = _win_median(i, 1)
    if ma > 0 and qa3 / max(qa1, 1e-9) <= 1.18 and (alt <= 0 or max(alt / ma, ma / alt) > 1.28):
      alt = ma
      fixed = True
    if fixed:
      alt = max(0.0, min(tot, alt))
      btc_d = max(0.0, min(100.0, (tot - alt) / tot * 100.0))
    mb, qb1, qb3 = _win_median(i, 3, min_pos=5.0)
    if mb >= 10.0 and (qb3 - qb1) <= 3.0 and (btc_d <= 0.0 or abs(btc_d - mb) > 6.0):
      btc_d = mb
      fixed = True
    me, qe1, qe3 = _win_median(i, 4, min_pos=0.5)
    if me >= 1.0 and (qe3 - qe1) <= 2.5 and (eth_d <= 0.0 or abs(eth_d - me) > 5.0):
      eth_d = me
      fixed = True
    if fixed:
      alt = max(0.0, min(tot, alt))
      t3 = max(0.0, alt - tot * (eth_d / 100.0))
      glitches_fixed += 1
    cleaned_ts[ts] = (tot, alt, t3, btc_d, eth_d, tvol, avol)
  if glitches_fixed:
    print(f"  filtered {glitches_fixed} short CMC feed glitches (<=3h / zero-dominance)", flush=True)

  buckets: dict[dt.date, list[tuple[dt.datetime, tuple[float, float, float, float, float, float, float]]]] = {}
  for ts in ordered_ts:
    vals = cleaned_ts[ts]
    d = ts.date()
    if start <= d <= end:
      buckets.setdefault(d, []).append((ts, vals))
    if ts.hour == 0 and ts.minute == 0 and ts.second == 0:
      prev_d = d - dt.timedelta(days=1)
      if start <= prev_d <= end:
        buckets.setdefault(prev_d, []).append((ts, vals))

  out: dict[str, dict[str, float]] = {}
  for d in sorted(buckets):
    samples = buckets[d]
    samples.sort(key=lambda x: x[0])
    first = samples[0][1]
    last = samples[-1][1]

    def _ohlc(idx: int) -> tuple[float, float, float, float]:
      o = first[idx]
      c = last[idx]
      h = max(s[1][idx] for s in samples)
      l = min(s[1][idx] for s in samples)
      return o, max(o, c, h), min(o, c, l), c

    to, th, tl, tc = _ohlc(0)
    ao, ah, al, ac = _ohlc(1)
    t3o, t3h, t3l, t3c = _ohlc(2)
    bo, bh, bl, bc = _ohlc(3)
    eo, eh, el, ec = _ohlc(4)
    out[d.isoformat()] = {
        "total_usd": tc, "total_o": to, "total_h": th, "total_l": tl,
        "alt_usd": ac, "alt_o": ao, "alt_h": ah, "alt_l": al,
        "t3_usd": t3c, "t3_o": t3o, "t3_h": t3h, "t3_l": t3l,
        "btc_dom": bc, "btc_dom_o": bo, "btc_dom_h": bh, "btc_dom_l": bl,
        "eth_dom": ec, "eth_dom_o": eo, "eth_dom_h": eh, "eth_dom_l": el,
        "total_vol_usd": last[5], "alt_vol_usd": last[6],
    }
  return out


def fetch_defillama_stables() -> dict[str, float]:
  payload = _get_json(DEFILLAMA_STABLES_URL, timeout=30)
  if not isinstance(payload, list):
    raise RuntimeError("Unexpected DefiLlama response")
  out: dict[str, float] = {}
  for row in payload:
    raw_ts = row.get("date")
    if raw_ts is None:
      continue
    d_iso = dt.datetime.fromtimestamp(int(raw_ts), tz=dt.timezone.utc).strftime("%Y-%m-%d")
    pegs = row.get("totalCirculatingUSD") or {}
    out[d_iso] = sum(float(v) for v in pegs.values() if isinstance(v, (int, float)) and v > 0)
  return out


def fetch_defillama_stablecoin(coin_id: int) -> dict[str, float]:
  payload = _get_json(f"{DEFILLAMA_STABLE_COIN_URL}/{coin_id}", timeout=30)
  tokens = payload.get("tokens") if isinstance(payload, dict) else None
  if not isinstance(tokens, list):
    return {}
  out: dict[str, float] = {}
  for row in tokens:
    raw_ts = row.get("date")
    if raw_ts is None:
      continue
    circ = row.get("circulating") or {}
    val = float(circ.get("peggedUSD") or 0.0)
    if val <= 0:
      continue
    d_iso = dt.datetime.fromtimestamp(int(raw_ts), tz=dt.timezone.utc).strftime("%Y-%m-%d")
    out[d_iso] = val
  return out


def fetch_cmc_coin_mcap_history(cmc_id: int, start: dt.date, end: dt.date) -> dict[str, float]:
  """Fetch daily USD market cap history for a single CMC coin ID over [start, end]."""
  out: dict[str, float] = {}
  cur = start
  step = dt.timedelta(days=CMC_DAILY_CHUNK_DAYS)
  one_day = dt.timedelta(days=1)
  while cur <= end:
    c_end = min(end, cur + step)
    t0 = int(dt.datetime(cur.year, cur.month, cur.day, tzinfo=dt.timezone.utc).timestamp())
    t1 = int(dt.datetime(c_end.year, c_end.month, c_end.day, 23, 59, 59, tzinfo=dt.timezone.utc).timestamp())
    params = urllib.parse.urlencode({
        "id": cmc_id,
        "convertId": 2781,
        "timeStart": t0,
        "timeEnd": t1,
        "interval": "1d",
    })
    try:
      j = _get_json(f"{CMC_COIN_HIST_URL}?{params}", timeout=25, retries=3)
      quotes = ((j.get("data") or {}).get("quotes") or []) if isinstance(j, dict) else []
      for q in quotes:
        to = str(q.get("timeOpen") or "")[:10]
        if len(to) != 10:
          continue
        mc = float((q.get("quote") or {}).get("marketCap") or 0.0)
        if mc > 0:
          out[to] = mc
    except Exception:
      pass
    cur = c_end + one_day
  return out


def fetch_all_coin_mcaps(start: dt.date, end: dt.date) -> dict[int, dict[str, float]]:
  """Concurrently fetch daily market caps for all tracked dominance & historical Top-10 coins."""
  ids: list[tuple[str, int]] = []
  seen: set[int] = set()
  for name, cid in ALT_DOM_COINS + TOP10_EXTRA_CMC_IDS:
    if cid not in seen:
      seen.add(cid)
      ids.append((name, cid))
  results: dict[int, dict[str, float]] = {}
  with ThreadPoolExecutor(max_workers=CMC_COIN_WORKERS) as ex:
    futs = {ex.submit(fetch_cmc_coin_mcap_history, cid, start, end): (name, cid) for name, cid in ids}
    done = 0
    for fut in as_completed(futs):
      name, cid = futs[fut]
      try:
        results[cid] = fut.result()
      except Exception:
        results[cid] = {}
      done += 1
      if done % 10 == 0 or done == len(ids):
        print(f"  fetched coin market-cap histories ({done}/{len(ids)})...", flush=True)
  return results


def fetch_cmc_benchmarks(end_date: dt.date) -> tuple[dict[str, float], dict[str, float], dict[str, float]]:
  """Fetch Altcoin Season Index, CMC 100, and CMC 20 historical series from CoinMarketCap."""
  alt_map: dict[str, float] = {}
  cmc100_map: dict[str, float] = {}
  cmc20_map: dict[str, float] = {}
  end_ts = int(dt.datetime(end_date.year, end_date.month, end_date.day, 23, 59, 59, tzinfo=dt.timezone.utc).timestamp())

  try:
    j = _get_json(f"{CMC_ALTSEASON_URL}?start=1514764800&end={end_ts}", timeout=25)
    for pt in ((j.get("data") or {}).get("points") or []):
      ts = int(pt.get("timestamp") or 0)
      val = float(pt.get("altcoinIndex") or -1)
      if ts > 0 and 0.0 <= val <= 100.0:
        d_iso = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
        alt_map[d_iso] = val
  except Exception as exc:
    print(f"Warning: Altcoin Season fetch failed: {exc}", file=sys.stderr)

  for url, target in ((CMC_TOP100_URL, cmc100_map), (CMC_TOP20_URL, cmc20_map)):
    for rng in ("ALL", "1Y"):
      try:
        j = _get_json(f"{url}?range={rng}", timeout=25)
        for pt in ((j.get("data") or {}).get("values") or []):
          ts = int(pt.get("timestamp") or 0)
          val = float(pt.get("value") or 0.0)
          if ts > 0 and val > 0:
            d_iso = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
            target[d_iso] = val
      except Exception as exc:
        print(f"Warning: {url}?range={rng} failed: {exc}", file=sys.stderr)

  return alt_map, cmc100_map, cmc20_map


def update_benchmarks(output: Path, end_date: dt.date) -> int:
  existing: dict[str, dict[str, str]] = {}
  if output.exists():
    with output.open("r", encoding="utf-8", newline="") as f:
      reader = csv.DictReader(f)
      if reader.fieldnames == BENCHMARK_COLUMNS:
        for r in reader:
          existing[r["date"]] = r

  alt_map, c100_map, c20_map = fetch_cmc_benchmarks(end_date)
  end_iso = end_date.isoformat()
  all_dates = set(existing.keys()) | set(alt_map.keys()) | set(c100_map.keys()) | set(c20_map.keys())
  rows: dict[str, dict[str, str]] = {}
  for d in sorted(all_dates):
    if d > end_iso:
      continue
    prev = existing.get(d, {})
    a_v = f"{alt_map[d]:.1f}" if d in alt_map else prev.get("altseason", "")
    c1_v = f"{c100_map[d]:.2f}" if d in c100_map else prev.get("cmc100", "")
    c2_v = f"{c20_map[d]:.2f}" if d in c20_map else prev.get("cmc20", "")
    if a_v or c1_v or c2_v:
      rows[d] = {"date": d, "altseason": a_v, "cmc100": c1_v, "cmc20": c2_v}

  if not rows:
    return 0
  _write_csv_atomic(output, BENCHMARK_COLUMNS, rows)
  dates_sorted = sorted(rows)
  n_alt = sum(1 for r in rows.values() if r["altseason"])
  n_100 = sum(1 for r in rows.values() if r["cmc100"])
  n_20 = sum(1 for r in rows.values() if r["cmc20"])
  last = rows[dates_sorted[-1]]
  print(
      f"Wrote {output} ({len(rows)} rows, {dates_sorted[0]}..{dates_sorted[-1]}): "
      f"ALTSEASON={n_alt} (last={last['altseason']}), CMC100={n_100} (last={last['cmc100']}), CMC20={n_20} (last={last['cmc20']})"
  )
  return 0


def load_existing_indices(path: Path) -> tuple[dict[str, dict[str, str]] | None, bool]:
  """Load existing crypto_indices_daily.csv. Returns (rows, needs_extra_backfill)."""
  rows: dict[str, dict[str, str]] = {}
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if reader.fieldnames == INDEX_COLUMNS:
      for r in reader:
        rows[r["date"]] = r
      return rows, False
    if reader.fieldnames == BASE_INDEX_COLUMNS:
      for r in reader:
        rows[r["date"]] = r
      return rows, True
    return None, True


def fmt_usd(v: float) -> str:
  if v >= 1e12:
    return f"${v / 1e12:.3f}T"
  if v >= 1e9:
    return f"${v / 1e9:.2f}B"
  if v >= 1e6:
    return f"${v / 1e6:.2f}M"
  return f"${v:,.0f}"


def update_indices(output: Path, full: bool = False, include_today: bool = False) -> int:
  today = dt.datetime.now(dt.timezone.utc).date()
  end_date = today if include_today else today - dt.timedelta(days=1)

  existing: dict[str, dict[str, str]] = {}
  force_full = full
  needs_extra_backfill = full
  if not force_full and output.exists():
    loaded, needs_extra = load_existing_indices(output)
    if loaded is None:
      print("Detected legacy close-only CSV schema; performing full OHLCV rebuild from 2015-07-20...", flush=True)
      force_full = True
      needs_extra_backfill = True
    else:
      existing = loaded
      needs_extra_backfill = needs_extra
      if needs_extra:
        print("Upgrading CSV schema with USDT/USDC/OTHERS & altcoin dominance histories...", flush=True)

  if existing and not force_full:
    last_saved = dt.date.fromisoformat(max(existing))
    start_date = max(EARLIEST_DATE, last_saved - dt.timedelta(days=2))
  else:
    start_date = EARLIEST_DATE

  cmc_new = fetch_cmc_daily_ohlcv(start_date, end_date) if start_date <= end_date else {}
  stables = fetch_defillama_stables()
  dl_usdt = fetch_defillama_stablecoin(1)
  dl_usdc = fetch_defillama_stablecoin(2)

  coin_start = EARLIEST_DATE if (needs_extra_backfill or not existing) else start_date
  coin_mcaps = fetch_all_coin_mcaps(coin_start, end_date) if coin_start <= end_date else {}

  def _dl_close(src: dict[str, float], d_iso: str) -> float:
    nxt = (dt.date.fromisoformat(d_iso) + dt.timedelta(days=1)).isoformat()
    return src.get(nxt, src.get(d_iso, 0.0))

  for d_iso, m in cmc_new.items():
    st_val = _dl_close(stables, d_iso)
    existing[d_iso] = {
        "date": d_iso,
        "total_usd": f"{m['total_usd']:.2f}",
        "alt_usd": f"{m['alt_usd']:.2f}",
        "btc_dom": f"{m['btc_dom']:.4f}",
        "eth_dom": f"{m['eth_dom']:.4f}",
        "total_vol_usd": f"{m['total_vol_usd']:.2f}",
        "alt_vol_usd": f"{m['alt_vol_usd']:.2f}",
        "stable_usd": f"{st_val:.2f}",
        "total_o": f"{m['total_o']:.2f}",
        "total_h": f"{m['total_h']:.2f}",
        "total_l": f"{m['total_l']:.2f}",
        "alt_o": f"{m['alt_o']:.2f}",
        "alt_h": f"{m['alt_h']:.2f}",
        "alt_l": f"{m['alt_l']:.2f}",
        "t3_o": f"{m['t3_o']:.2f}",
        "t3_h": f"{m['t3_h']:.2f}",
        "t3_l": f"{m['t3_l']:.2f}",
        "t3_usd": f"{m['t3_usd']:.2f}",
        "btc_dom_o": f"{m['btc_dom_o']:.4f}",
        "btc_dom_h": f"{m['btc_dom_h']:.4f}",
        "btc_dom_l": f"{m['btc_dom_l']:.4f}",
        "eth_dom_o": f"{m['eth_dom_o']:.4f}",
        "eth_dom_h": f"{m['eth_dom_h']:.4f}",
        "eth_dom_l": f"{m['eth_dom_l']:.4f}",
    }

  # Populate USDT/USDC/OTHERS and 12 altcoin dominances across updated/backfilled dates
  coin_start_iso = coin_start.isoformat()
  all_tracked_ids = sorted(coin_mcaps.keys())
  for d_iso, row in existing.items():
    if not needs_extra_backfill and d_iso < coin_start_iso and row.get("others_usd"):
      continue
    tot = float(row.get("total_usd") or 0.0)
    t3 = float(row.get("t3_usd") or 0.0)
    usdt_v = _dl_close(dl_usdt, d_iso) or coin_mcaps.get(825, {}).get(d_iso, 0.0)
    usdc_v = _dl_close(dl_usdc, d_iso) or coin_mcaps.get(3408, {}).get(d_iso, 0.0)
    row["usdt_usd"] = f"{usdt_v:.2f}"
    row["usdc_usd"] = f"{usdc_v:.2f}"
    # Sum top 8 non-BTC/ETH market caps on date d_iso -> OTHERS = max(0, TOTAL3 - top8)
    day_caps: list[float] = []
    for cid in all_tracked_ids:
      if cid == 825:
        v = usdt_v
      elif cid == 3408:
        v = usdc_v
      else:
        v = coin_mcaps.get(cid, {}).get(d_iso, 0.0)
      if v > 0:
        day_caps.append(v)
    day_caps.sort(reverse=True)
    top8 = sum(day_caps[:8])
    others_v = max(0.0, t3 - top8)
    row["others_usd"] = f"{others_v:.2f}"
    for col, cid in ALT_DOM_COINS:
      mc = coin_mcaps.get(cid, {}).get(d_iso, 0.0)
      dom = (mc / tot * 100.0) if (tot > 0 and mc > 0) else 0.0
      row[col] = f"{dom:.4f}"

  end_iso = end_date.isoformat()
  cleaned = {d: r for d, r in existing.items() if d <= end_iso}
  if not cleaned:
    print("No index rows fetched.", file=sys.stderr)
    return 1

  _write_csv_atomic(output, INDEX_COLUMNS, cleaned)
  dates_sorted = sorted(cleaned)
  last = cleaned[dates_sorted[-1]]
  tot = float(last["total_usd"])
  alt = float(last["alt_usd"])
  tot3 = float(last["t3_usd"])
  eth_d = float(last["eth_dom"])
  btc_d = float(last["btc_dom"])
  st_v = float(last["stable_usd"])
  oth_v = float(last["others_usd"])
  usdt_v = float(last["usdt_usd"])
  usdc_v = float(last["usdc_usd"])
  print(
      f"Wrote {output} ({len(cleaned)} rows, {dates_sorted[0]}..{dates_sorted[-1]})\n"
      f"  TOTAL={fmt_usd(tot)} (O={fmt_usd(float(last['total_o']))} H={fmt_usd(float(last['total_h']))} L={fmt_usd(float(last['total_l']))})\n"
      f"  TOTALES={fmt_usd(max(0.0, tot - st_v))}  TOTAL2={fmt_usd(alt)}  TOTAL2ES={fmt_usd(max(0.0, alt - st_v))}  "
      f"TOTAL3={fmt_usd(tot3)}  TOTAL3ES={fmt_usd(max(0.0, tot3 - st_v))}  OTHERS={fmt_usd(oth_v)} ({oth_v / tot * 100.0:.2f}%)\n"
      f"  STABLES={fmt_usd(st_v)} ({st_v / tot * 100.0:.2f}%)  USDT={fmt_usd(usdt_v)} ({usdt_v / tot * 100.0:.2f}%)  "
      f"USDC={fmt_usd(usdc_v)} ({usdc_v / tot * 100.0:.2f}%)\n"
      f"  BTC.D={btc_d:.2f}%  ETH.D={eth_d:.2f}%  SOL.D={float(last['sol_dom']):.2f}%  BNB.D={float(last['bnb_dom']):.2f}%  XRP.D={float(last['xrp_dom']):.2f}%"
  )
  update_benchmarks(DEFAULT_BENCHMARKS_OUTPUT, end_date)
  return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  p = argparse.ArgumentParser(
      description="Update crypto market-cap/dominance indices (default) or any spot crypto pair's daily OHLCV CSV."
  )
  p.add_argument(
      "-p", "--pair", type=str, default=None,
      help="Optional spot crypto pair to download/update (e.g. BTC-USD, ETH-USD, SOL-USD). Omit to update crypto_indices_daily.csv.",
  )
  p.add_argument(
      "-o", "--output", type=Path, default=None,
      help="Output CSV path (default: crypto_indices_daily.csv for indices, or <pair_lower>_daily.csv for --pair).",
  )
  p.add_argument("--full", action="store_true", help="Re-download full history from 2015-07-20.")
  p.add_argument("--include-today", action="store_true", help="Include today's in-progress UTC candle.")
  return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  if args.pair:
    pair = normalize_pair(args.pair)
    out = args.output or (BASE_DIR / f"{pair.lower().replace('-', '_')}_daily.csv")
    return update_spot_pair(pair, out, full=args.full, include_today=args.include_today)
  out = args.output or DEFAULT_INDICES_OUTPUT
  return update_indices(out, full=args.full, include_today=args.include_today)


if __name__ == "__main__":
  raise SystemExit(main())
