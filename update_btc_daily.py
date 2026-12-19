#!/usr/bin/env python3
"""Download and incrementally update daily BTC/USD OHLCV data from Coinbase.

Uses the public Coinbase Exchange candles API (no API key required) and writes
UTC daily candles sorted ascending by date to a CSV file:
    date,open,high,low,close,volume

By default, only completed UTC daily candles (through yesterday UTC) are
fetched. Re-running the script updates the existing CSV incrementally,
re-fetching from the day before the last saved date so any previously partial
candle is refreshed.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal
from pathlib import Path

API_URL = "https://api.exchange.coinbase.com/products/BTC-USD/candles"
GRANULARITY_SECONDS = 86400
# Coinbase allows at most 300 candles per request (start/end inclusive).
MAX_CANDLES_PER_REQUEST = 300
EARLIEST_DATE = dt.date(2015, 7, 20)
REQUEST_DELAY_SECONDS = 0.25
MAX_RETRIES = 5
COLUMNS = ["date", "open", "high", "low", "close", "volume"]
DEFAULT_OUTPUT = Path(__file__).resolve().parent / "btc_daily.csv"


def _format_num(value: str | int) -> str:
  return str(value)


def fetch_chunk(start: dt.date, end: dt.date) -> list[list]:
  """Fetch daily candles for [start, end] inclusive (UTC)."""
  params = urllib.parse.urlencode({
      "granularity": GRANULARITY_SECONDS,
      "start": f"{start.isoformat()}T00:00:00Z",
      "end": f"{end.isoformat()}T00:00:00Z",
  })
  url = f"{API_URL}?{params}"
  headers = {
      "Accept": "application/json",
      "User-Agent": "btc-daily-updater/1.0",
  }

  for attempt in range(1, MAX_RETRIES + 1):
    req = urllib.request.Request(url, headers=headers)
    try:
      with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
      data = json.loads(raw, parse_float=str)
      if not isinstance(data, list):
        raise ValueError(f"Unexpected API response: {data!r}")
      return data
    except urllib.error.HTTPError as exc:
      retryable = exc.code in (429, 500, 502, 503, 504)
      if not retryable or attempt == MAX_RETRIES:
        body = exc.read().decode("utf-8", "replace")
        raise RuntimeError(
            f"HTTP {exc.code} for {start}..{end}: {body}"
        ) from exc
      retry_after = exc.headers.get("Retry-After")
      delay = float(retry_after) if retry_after else 2.0 ** (attempt - 1)
    except (urllib.error.URLError, TimeoutError) as exc:
      if attempt == MAX_RETRIES:
        raise RuntimeError(f"Network error for {start}..{end}: {exc}") from exc
      delay = 2.0 ** (attempt - 1)
    time.sleep(delay)

  raise AssertionError("unreachable")


def load_existing(path: Path) -> dict[str, dict[str, str]]:
  """Load existing CSV rows keyed by YYYY-MM-DD date."""
  rows: dict[str, dict[str, str]] = {}
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if reader.fieldnames != COLUMNS:
      raise ValueError(
          f"Expected columns {COLUMNS} in {path}, found {reader.fieldnames}"
      )
    for row in reader:
      rows[row["date"]] = row
  return rows


def write_atomic(path: Path, rows: dict[str, dict[str, str]]) -> None:
  """Write rows sorted ascending by date to path atomically."""
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp_name = tempfile.mkstemp(
      prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
  )
  try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
      writer = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator="\n")
      writer.writeheader()
      for date_str in sorted(rows):
        writer.writerow(rows[date_str])
    os.replace(tmp_name, path)
  except BaseException:
    if os.path.exists(tmp_name):
      os.unlink(tmp_name)
    raise


def find_missing_dates(dates: list[str]) -> list[str]:
  """Return any missing calendar dates strictly between min and max dates."""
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


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  parser = argparse.ArgumentParser(
      description="Download or incrementally update Coinbase BTC/USD daily CSV."
  )
  parser.add_argument(
      "-o",
      "--output",
      type=Path,
      default=DEFAULT_OUTPUT,
      help=f"Output CSV path (default: {DEFAULT_OUTPUT})",
  )
  parser.add_argument(
      "--full",
      action="store_true",
      help="Re-download the entire history instead of updating incrementally.",
  )
  parser.add_argument(
      "--include-today",
      action="store_true",
      help="Include today's in-progress UTC candle (default: completed only).",
  )
  return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  today_utc = dt.datetime.now(dt.timezone.utc).date()
  end_date = today_utc if args.include_today else today_utc - dt.timedelta(days=1)

  rows: dict[str, dict[str, str]] = {}
  if args.output.exists() and not args.full:
    rows = load_existing(args.output)

  prev_count = len(rows)
  if rows:
    last_saved = dt.date.fromisoformat(max(rows))
    if last_saved > end_date:
      print(
          f"Already up to date through {last_saved} "
          f"(requested end: {end_date}). Nothing written."
      )
      return 0
    # Overlap by 1 day to refresh any previously partial final candle.
    start_date = max(EARLIEST_DATE, last_saved - dt.timedelta(days=1))
  else:
    start_date = EARLIEST_DATE

  fetched: dict[str, dict[str, str]] = {}
  anomalies: list[str] = []
  cur = start_date
  step = dt.timedelta(days=MAX_CANDLES_PER_REQUEST - 1)
  one_day = dt.timedelta(days=1)
  requests_made = 0

  while cur <= end_date:
    chunk_end = min(cur + step, end_date)
    if requests_made > 0:
      time.sleep(REQUEST_DELAY_SECONDS)
    candles = fetch_chunk(cur, chunk_end)
    requests_made += 1

    # Coinbase returns: [time, low, high, open, close, volume]
    for ts, low, high, open_, close, volume in candles:
      if not isinstance(ts, int) or ts % GRANULARITY_SECONDS != 0:
        raise ValueError(f"Non-midnight timestamp returned: {ts!r}")
      candle_date = dt.datetime.fromtimestamp(ts, dt.timezone.utc).date()
      if candle_date < start_date or candle_date > end_date:
        continue
      date_str = candle_date.isoformat()
      o_s, h_s, l_s, c_s, v_s = (
          _format_num(open_),
          _format_num(high),
          _format_num(low),
          _format_num(close),
          _format_num(volume),
      )
      o_d, h_d, l_d, c_d = Decimal(o_s), Decimal(h_s), Decimal(l_s), Decimal(c_s)
      if l_d > min(o_d, c_d) or h_d < max(o_d, c_d):
        anomalies.append(f"{date_str} (O={o_s}, H={h_s}, L={l_s}, C={c_s})")
      fetched[date_str] = {
          "date": date_str,
          "open": o_s,
          "high": h_s,
          "low": l_s,
          "close": c_s,
          "volume": v_s,
      }
    cur = chunk_end + one_day

  added = 0
  updated = 0
  for date_str, row in fetched.items():
    if date_str not in rows:
      added += 1
    elif rows[date_str] != row:
      updated += 1
    rows[date_str] = row

  sorted_dates = sorted(rows)
  if not sorted_dates:
    print(f"No rows returned for {start_date}..{end_date}; nothing written.", file=sys.stderr)
    return 1
  write_atomic(args.output, rows)

  missing = find_missing_dates(sorted_dates)
  print(
      f"Saved {len(rows)} rows to {args.output} "
      f"({requests_made} API request(s), range: {sorted_dates[0]}..{sorted_dates[-1]})."
  )
  print(f"Previous: {prev_count} | Added: {added} | Updated: {updated}")
  if missing:
    preview = ", ".join(missing[:10])
    suffix = f", ... (+{len(missing) - 10} more)" if len(missing) > 10 else ""
    print(f"Warning: {len(missing)} missing date(s): {preview}{suffix}", file=sys.stderr)
  if anomalies:
    preview = ", ".join(anomalies[:5])
    suffix = f", ... (+{len(anomalies) - 5} more)" if len(anomalies) > 5 else ""
    print(f"Warning: {len(anomalies)} OHLC anomaly/anomalies: {preview}{suffix}", file=sys.stderr)
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
