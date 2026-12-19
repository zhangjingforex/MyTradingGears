#!/usr/bin/env python3
"""Download and incrementally update daily OHLCV crypto market-cap & dominance indices.

Combines two public, no-key endpoints (stdlib-only Python 3):
  1. CoinMarketCap global-metrics historical hourly snapshots (interval=1h):
     aggregated into true UTC daily OHLCV candles from D 00:00:00Z (open)
     through (D+1) 00:00:00Z (close & trailing 24h volume), avoiding the
     24-hour date shift and flat candles of single-point 1d snapshots.
  2. DefiLlama stablecoin circulating supply (all pegs summed in USD, since 2017-11-29):
     stable_usd taken at (D+1) 00:00:00Z close to align with CMC's daily close
     (0 before tracking begins).

Writes UTC daily rows sorted ascending to crypto_indices_daily.csv.
From this single CSV, build_market_charts.py derives:
    TOTAL, TOTALES, TOTAL2, TOTAL2ES (TOTAL2E), TOTAL3, TOTAL3ES, STABLES, BTC.D, ETH.D
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
import datetime as dt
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
DEFAULT_OUTPUT = BASE_DIR / "crypto_indices_daily.csv"
EARLIEST_DATE = dt.date(2015, 7, 20)
CMC_URL = "https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical"
DEFILLAMA_STABLES_URL = "https://stablecoins.llama.fi/stablecoincharts/all"
CMC_HOURLY_CHUNK_DAYS = 85  # 85*24 + 1 = 2041 < CMC's ~2200 point cap
CMC_WORKERS = 4

COLUMNS = [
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


def _get_json(url: str, timeout: int = 30) -> dict | list:
  headers = {
      "Accept": "application/json",
      "User-Agent": "Mozilla/5.0 (crypto-indices-updater/2.0)",
  }
  for attempt in range(1, 6):
    req = urllib.request.Request(url, headers=headers)
    try:
      with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
      if exc.code not in (429, 500, 502, 503, 504) or attempt == 5:
        raise RuntimeError(f"HTTP {exc.code} for {url}") from exc
      ra = exc.headers.get("Retry-After")
      time.sleep(float(ra) if ra else 1.5 * (2.0 ** (attempt - 1)))
    except (urllib.error.URLError, TimeoutError) as exc:
      if attempt == 5:
        raise RuntimeError(f"Network error for {url}: {exc}") from exc
      time.sleep(1.5 * (2.0 ** (attempt - 1)))
  raise AssertionError("unreachable")


def _parse_iso_utc(ts_str: str) -> dt.datetime | None:
  if not ts_str or len(ts_str) < 19:
    return None
  try:
    s = ts_str.replace("Z", "+00:00")
    return dt.datetime.fromisoformat(s).astimezone(dt.timezone.utc)
  except ValueError:
    return None


def _fetch_cmc_hourly_chunk(chunk_start: dt.date, chunk_end: dt.date) -> list[tuple[dt.datetime, float, float, float, float, float, float, float]]:
  """Fetch hourly CMC global metrics for [chunk_start 00:00Z .. (chunk_end+1) 00:00Z]."""
  t0 = int(dt.datetime(chunk_start.year, chunk_start.month, chunk_start.day, tzinfo=dt.timezone.utc).timestamp())
  next_day = chunk_end + dt.timedelta(days=1)
  t1 = int(dt.datetime(next_day.year, next_day.month, next_day.day, tzinfo=dt.timezone.utc).timestamp())
  params = urllib.parse.urlencode({"interval": "1h", "timeStart": t0, "timeEnd": t1})
  payload = _get_json(f"{CMC_URL}?{params}")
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
    alt = float(usd.get("altcoinMarketCap") or 0.0)
    alt = max(0.0, min(tot, alt))
    btc_d = max(0.0, min(100.0, float(item.get("btcDominance") or 0.0)))
    eth_d = max(0.0, min(100.0, float(item.get("ethDominance") or 0.0)))
    t3 = max(0.0, alt - tot * (eth_d / 100.0))
    tvol = max(0.0, float(usd.get("totalVolume24H") or usd.get("totalVolume24h") or 0.0))
    avol = max(0.0, float(usd.get("altcoinVolume24H") or usd.get("altcoinVolume24h") or 0.0))
    pts.append((ts, tot, alt, t3, btc_d, eth_d, tvol, avol))
  return pts


def fetch_cmc_daily_ohlcv(start: dt.date, end: dt.date) -> dict[str, dict[str, float]]:
  """Aggregate hourly CMC global metrics into true UTC daily OHLCV for [start, end] inclusive."""
  chunks: list[tuple[dt.date, dt.date]] = []
  cur = start
  while cur <= end:
    c_end = min(end, cur + dt.timedelta(days=CMC_HOURLY_CHUNK_DAYS - 1))
    chunks.append((cur, c_end))
    cur = c_end + dt.timedelta(days=1)

  # Deduplicate samples by exact UTC timestamp across adjacent chunk boundaries.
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
        pts = fut.result()
        for pt in pts:
          by_ts[pt[0]] = pt[1:]
        done += 1
        if len(chunks) >= 10 and (done % 10 == 0 or done == len(chunks)):
          print(f"  fetched {done}/{len(chunks)} hourly chunks ({len(by_ts):,} samples)...", flush=True)

  # Clean isolated or short multi-hour (<=3h) CMC feed glitches on the continuous timeline
  # before bucketing: compare each sample against the median of its +/-6h window (excluding self).
  # A genuine crash/rally shifts the surrounding hours too; a feed glitch snaps right back.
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

  # Group samples into UTC days [D 00:00Z .. (D+1) 00:00Z].
  # A sample at exact 00:00:00Z is the close of (D-1) and the open of D.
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
    # Trailing 24h volume at the close of day D ((D+1) 00:00Z).
    tvol = last[5]
    avol = last[6]
    out[d.isoformat()] = {
        "total_usd": tc, "total_o": to, "total_h": th, "total_l": tl,
        "alt_usd": ac, "alt_o": ao, "alt_h": ah, "alt_l": al,
        "t3_usd": t3c, "t3_o": t3o, "t3_h": t3h, "t3_l": t3l,
        "btc_dom": bc, "btc_dom_o": bo, "btc_dom_h": bh, "btc_dom_l": bl,
        "eth_dom": ec, "eth_dom_o": eo, "eth_dom_h": eh, "eth_dom_l": el,
        "total_vol_usd": tvol, "alt_vol_usd": avol,
    }
  return out


def fetch_defillama_stables() -> dict[str, float]:
  """Fetch daily total stablecoin circulating USD across all pegs from DefiLlama (00:00Z keyed)."""
  payload = _get_json(DEFILLAMA_STABLES_URL)
  if not isinstance(payload, list):
    raise RuntimeError("Unexpected DefiLlama response")
  out: dict[str, float] = {}
  for row in payload:
    raw_ts = row.get("date")
    if raw_ts is None:
      continue
    ts = int(raw_ts)
    d_iso = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
    pegs = row.get("totalCirculatingUSD") or {}
    total = sum(float(v) for v in pegs.values() if isinstance(v, (int, float)) and v > 0)
    out[d_iso] = total
  return out


def load_existing(path: Path) -> dict[str, dict[str, str]] | None:
  rows: dict[str, dict[str, str]] = {}
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if reader.fieldnames != COLUMNS:
      return None
    for r in reader:
      rows[r["date"]] = r
  return rows


def write_atomic(path: Path, rows: dict[str, dict[str, str]]) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
  try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
      writer = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator="\n")
      writer.writeheader()
      for d_iso in sorted(rows):
        writer.writerow(rows[d_iso])
    os.replace(tmp, path)
  except BaseException:
    if os.path.exists(tmp):
      os.unlink(tmp)
    raise


def fmt_usd(v: float) -> str:
  if v >= 1e12:
    return f"${v / 1e12:.3f}T"
  if v >= 1e9:
    return f"${v / 1e9:.2f}B"
  if v >= 1e6:
    return f"${v / 1e6:.2f}M"
  return f"${v:,.0f}"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  p = argparse.ArgumentParser(description="Update daily OHLCV crypto market-cap & dominance indices CSV.")
  p.add_argument("-o", "--output", type=Path, default=DEFAULT_OUTPUT, help=f"Output CSV (default: {DEFAULT_OUTPUT})")
  p.add_argument("--full", action="store_true", help="Re-download full hourly-aggregated history from 2015-07-20.")
  p.add_argument("--include-today", action="store_true", help="Include today's in-progress UTC date if available.")
  return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  today = dt.datetime.now(dt.timezone.utc).date()
  end_date = today if args.include_today else today - dt.timedelta(days=1)

  existing: dict[str, dict[str, str]] = {}
  force_full = args.full
  if not force_full and args.output.exists():
    loaded = load_existing(args.output)
    if loaded is None:
      print("Detected legacy close-only CSV schema; performing full OHLCV rebuild from 2015-07-20...", flush=True)
      force_full = True
    else:
      existing = loaded

  if existing and not force_full:
    last_saved = dt.date.fromisoformat(max(existing))
    start_date = max(EARLIEST_DATE, last_saved - dt.timedelta(days=2))
  else:
    start_date = EARLIEST_DATE

  cmc_new = fetch_cmc_daily_ohlcv(start_date, end_date) if start_date <= end_date else {}
  stables = fetch_defillama_stables()

  # Align DefiLlama's 00:00Z snapshot to the close of day D by reading (D+1) 00:00Z (fallback to D).
  def _stable_close(d_iso: str) -> float:
    d = dt.date.fromisoformat(d_iso)
    nxt = (d + dt.timedelta(days=1)).isoformat()
    if nxt in stables:
      return stables[nxt]
    return stables.get(d_iso, 0.0)

  for d_iso, m in cmc_new.items():
    st_val = _stable_close(d_iso)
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

  end_iso = end_date.isoformat()
  cleaned = {d: r for d, r in existing.items() if d <= end_iso}
  if not cleaned:
    print("No index rows fetched.", file=sys.stderr)
    return 1

  write_atomic(args.output, cleaned)
  dates_sorted = sorted(cleaned)
  last = cleaned[dates_sorted[-1]]
  tot = float(last["total_usd"])
  alt = float(last["alt_usd"])
  tot3 = float(last["t3_usd"])
  eth_d = float(last["eth_dom"])
  btc_d = float(last["btc_dom"])
  st_v = float(last["stable_usd"])
  print(
      f"Wrote {args.output} ({len(cleaned)} rows, {dates_sorted[0]}..{dates_sorted[-1]})\n"
      f"  TOTAL={fmt_usd(tot)} (O={fmt_usd(float(last['total_o']))} H={fmt_usd(float(last['total_h']))} L={fmt_usd(float(last['total_l']))})\n"
      f"  TOTALES={fmt_usd(max(0.0, tot - st_v))}  TOTAL2={fmt_usd(alt)}  TOTAL2ES={fmt_usd(max(0.0, alt - st_v))}  "
      f"TOTAL3={fmt_usd(tot3)}  TOTAL3ES={fmt_usd(max(0.0, tot3 - st_v))}\n"
      f"  STABLES={fmt_usd(st_v)}  BTC.D={btc_d:.2f}%  ETH.D={eth_d:.2f}%"
  )
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
