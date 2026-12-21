"""Multi-source crypto spot daily OHLCV fetcher with stale-flat run healing.

Primary: Coinbase Exchange.
Failover & stale-run repair chain: Binance Vision -> OKX -> Kraken -> Bitstamp.

Fixes two bugs from the legacy updater:
  1. Detects and heals Coinbase frozen/halted flat zero-volume runs (e.g., XRP-USD
     2021-01-20..2023-07-12 SEC suspension flatline & partial relisting boundary)
     using authentic candles from Binance Vision / OKX.
  2. Fixes Kraken fallback for >719-day windows and triggers fallback when
     Coinbase is >= 1 day stale (not >= 2 days).
"""

from __future__ import annotations

import datetime as dt
import math
import time
import urllib.parse

from py.http_utils import fetch_json

EARLIEST_DATE = dt.date(2015, 7, 20)
COINBASE_API = "https://api.exchange.coinbase.com/products"
BINANCE_VISION_API = "https://data-api.binance.vision/api/v3/klines"
OKX_HIST_API = "https://www.okx.com/api/v5/market/history-candles"
OKX_RECENT_API = "https://www.okx.com/api/v5/market/candles"
KRAKEN_OHLC_API = "https://api.kraken.com/0/public/OHLC"
BITSTAMP_OHLC_API = "https://www.bitstamp.net/api/v2/ohlc"

GRANULARITY_SECONDS = 86400
MAX_CANDLES_PER_REQUEST = 300
REQUEST_DELAY_SECONDS = 0.25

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


def _is_stale_flat_row(row: dict[str, str]) -> bool:
  try:
    o = float(row["open"])
    h = float(row["high"])
    l = float(row["low"])
    c = float(row["close"])
    v = float(row["volume"])
  except (KeyError, TypeError, ValueError):
    return False
  if not math.isfinite(c) or c <= 0 or v > 0:
    return False
  tol = 1e-12 * max(1.0, abs(c))
  return abs(h - l) <= tol and abs(o - c) <= tol


def find_stale_flat_runs(
    rows_by_date: dict[str, dict[str, str]], *, min_len: int = 3
) -> list[tuple[str, str, str, str]]:
  """Find maximal contiguous runs of >=min_len frozen zero-volume flat daily bars.

  Returns list of (run_start_iso, run_end_iso, prev_boundary_iso, next_boundary_iso).
  """
  dates = sorted(rows_by_date)
  n = len(dates)
  if n < min_len:
    return []
  pos_vol = sum(1 for d in dates if float(rows_by_date[d].get("volume") or 0) > 0)
  if pos_vol < 10:
    return []
  runs: list[tuple[str, str, str, str]] = []
  i = 0
  while i < n:
    r = rows_by_date[dates[i]]
    if not _is_stale_flat_row(r):
      i += 1
      continue
    px = float(r["close"])
    tol = 1e-9 * max(1.0, abs(px))
    j = i + 1
    while j < n:
      rj = rows_by_date[dates[j]]
      if not _is_stale_flat_row(rj) or abs(float(rj["close"]) - px) > tol:
        break
      j += 1
    if j - i >= min_len:
      prev_d = dates[max(0, i - 1)]
      next_d = dates[min(n - 1, j)]
      runs.append((dates[i], dates[j - 1], prev_d, next_d))
    i = j
  return runs


def _fetch_coinbase_chunk(pair: str, start: dt.date, end: dt.date) -> list[dict[str, str]]:
  params = urllib.parse.urlencode({
      "granularity": GRANULARITY_SECONDS,
      "start": f"{start.isoformat()}T00:00:00Z",
      "end": f"{end.isoformat()}T00:00:00Z",
  })
  url = f"{COINBASE_API}/{urllib.parse.quote(pair)}/candles?{params}"
  data = fetch_json(url, timeout=20, retries=3, parse_float=str)
  if not isinstance(data, list):
    raise RuntimeError(f"Unexpected Coinbase response for {pair}: {str(data)[:160]}")
  out: list[dict[str, str]] = []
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


def _fetch_binance_vision_daily(pair: str, start: dt.date, end: dt.date) -> list[dict[str, str]]:
  base, _, _ = pair.partition("-")
  start_ms = int(dt.datetime(start.year, start.month, start.day, tzinfo=dt.timezone.utc).timestamp()) * 1000
  end_ms = int(dt.datetime(end.year, end.month, end.day, 23, 59, 59, tzinfo=dt.timezone.utc).timestamp()) * 1000
  last_err: Exception | None = None
  for sym in (f"{base}USDT", f"{base}FDUSD", f"{base}USD"):
    try:
      out: list[dict[str, str]] = []
      cur_ms = start_ms
      for _ in range(15):
        if cur_ms > end_ms:
          break
        params = urllib.parse.urlencode({
            "symbol": sym,
            "interval": "1d",
            "startTime": cur_ms,
            "endTime": end_ms,
            "limit": 1000,
        })
        data = fetch_json(f"{BINANCE_VISION_API}?{params}", timeout=20, retries=3, parse_float=str)
        if not isinstance(data, list) or not data:
          break
        last_open_ms = cur_ms
        for item in data:
          if not isinstance(item, list) or len(item) < 6:
            continue
          open_ms = int(item[0])
          if open_ms > last_open_ms:
            last_open_ms = open_ms
          d = dt.datetime.fromtimestamp(open_ms // 1000, dt.timezone.utc).date()
          if d < start or d > end:
            continue
          out.append({
              "date": d.isoformat(),
              "open": str(item[1]),
              "high": str(item[2]),
              "low": str(item[3]),
              "close": str(item[4]),
              "volume": str(item[5]),
          })
        if len(data) < 1000 or last_open_ms + GRANULARITY_SECONDS * 1000 <= cur_ms:
          break
        cur_ms = last_open_ms + GRANULARITY_SECONDS * 1000
      if out:
        return out
    except RuntimeError as exc:
      last_err = exc
      continue
  raise RuntimeError(f"Binance Vision failed for {pair}: {last_err}")


def _fetch_okx_daily(pair: str, start: dt.date, end: dt.date) -> list[dict[str, str]]:
  base, _, _ = pair.partition("-")
  start_ms = int(dt.datetime(start.year, start.month, start.day, tzinfo=dt.timezone.utc).timestamp()) * 1000
  end_ms = int(dt.datetime(end.year, end.month, end.day, tzinfo=dt.timezone.utc).timestamp()) * 1000
  today_utc = dt.datetime.now(dt.timezone.utc).date()
  last_err: Exception | None = None
  for inst in (f"{base}-USDT", f"{base}-USD"):
    try:
      by_date: dict[str, dict[str, str]] = {}
      # Include /candles when recent days are requested (history-candles omits tip)
      if (today_utc - end).days <= 5:
        try:
          recent = fetch_json(
              f"{OKX_RECENT_API}?instId={urllib.parse.quote(inst)}&bar=1Dutc&limit=100",
              timeout=15,
              retries=2,
              parse_float=str,
          )
          for item in (recent.get("data") or []) if isinstance(recent, dict) else []:
            if not isinstance(item, list) or len(item) < 6:
              continue
            d = dt.datetime.fromtimestamp(int(item[0]) // 1000, dt.timezone.utc).date()
            if start <= d <= end:
              by_date[d.isoformat()] = {
                  "date": d.isoformat(),
                  "open": str(item[1]),
                  "high": str(item[2]),
                  "low": str(item[3]),
                  "close": str(item[4]),
                  "volume": str(item[5]),
              }
        except RuntimeError:
          pass

      after_ms = end_ms + GRANULARITY_SECONDS * 1000
      for _ in range(30):
        if after_ms <= start_ms:
          break
        params = urllib.parse.urlencode({
            "instId": inst,
            "bar": "1Dutc",
            "after": after_ms,
            "limit": 100,
        })
        payload = fetch_json(f"{OKX_HIST_API}?{params}", timeout=20, retries=3, parse_float=str)
        if not isinstance(payload, dict) or (payload.get("code") not in (None, "0")):
          break
        items = payload.get("data") or []
        if not items:
          break
        min_ms = after_ms
        for item in items:
          if not isinstance(item, list) or len(item) < 6:
            continue
          ms = int(item[0])
          if ms < min_ms:
            min_ms = ms
          d = dt.datetime.fromtimestamp(ms // 1000, dt.timezone.utc).date()
          if start <= d <= end:
            by_date[d.isoformat()] = {
                "date": d.isoformat(),
                "open": str(item[1]),
                "high": str(item[2]),
                "low": str(item[3]),
                "close": str(item[4]),
                "volume": str(item[5]),
            }
        if len(items) < 100 or min_ms >= after_ms or min_ms <= start_ms:
          break
        after_ms = min_ms
      if by_date:
        return [by_date[d] for d in sorted(by_date)]
    except RuntimeError as exc:
      last_err = exc
      continue
  raise RuntimeError(f"OKX failed for {pair}: {last_err}")


def _fetch_kraken_daily(pair: str, start: dt.date, end: dt.date) -> list[dict[str, str]]:
  base, _, quote = pair.partition("-")
  kbase = KRAKEN_BASE_ALIAS.get(base, base)
  kpair = f"{kbase}{quote or 'USD'}"
  # Kraken OHLC only serves the newest ~720 daily bars; clamp start to avoid dropping all bars
  eff_start = max(start, end - dt.timedelta(days=719))
  since = int(dt.datetime(eff_start.year, eff_start.month, eff_start.day, tzinfo=dt.timezone.utc).timestamp()) - GRANULARITY_SECONDS
  params = urllib.parse.urlencode({"pair": kpair, "interval": 1440, "since": max(0, since)})
  data = fetch_json(f"{KRAKEN_OHLC_API}?{params}", timeout=20, retries=3, parse_float=str)
  if not isinstance(data, dict) or data.get("error"):
    raise RuntimeError(f"Kraken error for {pair}: {data.get('error') if isinstance(data, dict) else data}")
  result = data.get("result") or {}
  series = next((v for k, v in result.items() if k != "last" and isinstance(v, list)), [])
  out: list[dict[str, str]] = []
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
  data = fetch_json(f"{BITSTAMP_OHLC_API}/{urllib.parse.quote(bpair)}/?{params}", timeout=20, retries=3, parse_float=str)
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


def fetch_alt_daily_candles(
    pair: str, start: dt.date, end: dt.date
) -> tuple[list[dict[str, str]], str] | None:
  """Fetch daily candles from the alternative crypto provider chain."""
  for name, fn in (
      ("Binance", _fetch_binance_vision_daily),
      ("OKX", _fetch_okx_daily),
      ("Kraken", _fetch_kraken_daily),
      ("Bitstamp", _fetch_bitstamp_chunk),
  ):
    try:
      if name == "Bitstamp":
        rows: list[dict[str, str]] = []
        cur = start
        step = dt.timedelta(days=999)
        while cur <= end:
          ce = min(cur + step, end)
          rows.extend(fn(pair, cur, ce))
          cur = ce + dt.timedelta(days=1)
        if rows:
          return rows, name
      else:
        rows = fn(pair, start, end)
        if rows:
          return rows, name
    except RuntimeError:
      continue
  return None


def heal_stale_runs_in_place(
    pair: str, rows: dict[str, dict[str, str]], sources_used: list[str]
) -> int:
  """Detect frozen zero-volume flat runs in rows and heal them from alt exchanges."""
  runs = find_stale_flat_runs(rows, min_len=3)
  if not runs:
    return 0
  healed = 0
  for run_start, run_end, prev_d, next_d in runs:
    res = fetch_alt_daily_candles(
        pair, dt.date.fromisoformat(prev_d), dt.date.fromisoformat(next_d)
    )
    if not res:
      continue
    alt_rows, alt_src = res
    alt_by_d = {r["date"]: r for r in alt_rows}
    for d_iso, alt_r in alt_by_d.items():
      if run_start <= d_iso <= run_end:
        rows[d_iso] = alt_r
        healed += 1
      elif d_iso == prev_d and prev_d in rows:
        orig = rows[prev_d]
        ac, oc = float(alt_r["close"]), float(orig["close"])
        al, ol = float(alt_r["low"]), float(orig["low"])
        ah, oh = float(alt_r["high"]), float(orig["high"])
        if abs(ac - oc) / max(ac, 1e-9) > 0.05 or al < ol * 0.92 or ah > oh * 1.08:
          rows[prev_d] = alt_r
          healed += 1
      elif d_iso == next_d and next_d in rows:
        orig = rows[next_d]
        ao, oo = float(alt_r["open"]), float(orig["open"])
        al, ol = float(alt_r["low"]), float(orig["low"])
        ah, oh = float(alt_r["high"]), float(orig["high"])
        if abs(ao - oo) / max(ao, 1e-9) > 0.08 or al < ol * 0.90 or ah > oh * 1.10:
          rows[next_d] = alt_r
          healed += 1
    if healed > 0 and alt_src not in sources_used:
      sources_used.append(alt_src)
  return healed


def fetch_spot_daily_candles(
    pair: str,
    start: dt.date,
    end: dt.date,
    delay: float = REQUEST_DELAY_SECONDS,
    *,
    heal_stale: bool = True,
) -> tuple[dict[str, dict[str, str]], int, str]:
  """Fetch UTC daily OHLCV rows for any crypto spot pair over [start, end] inclusive.

  Uses Coinbase Exchange as primary source, heals any Coinbase frozen/halted
  flat zero-volume runs via Binance Vision / OKX, and fails over automatically
  when Coinbase is unreachable or missing requested recent candles.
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
      if chunk and "Coinbase" not in sources_used:
        sources_used.append("Coinbase")
    except RuntimeError:
      cb_failed = True
      break
    cur = chunk_end + one_day

  latest_saved = dt.date.fromisoformat(max(rows)) if rows else None
  earliest_saved = dt.date.fromisoformat(min(rows)) if rows else None
  needs_tail_fb = cb_failed or latest_saved is None or latest_saved < end
  needs_head_fb = earliest_saved is not None and (earliest_saved - start).days >= 5

  if needs_tail_fb:
    fb_start = max(start, (latest_saved - one_day) if latest_saved else start)
    res = fetch_alt_daily_candles(pair, fb_start, end)
    if res:
      alt_rows, alt_src = res
      requests_made += 1
      for r in alt_rows:
        if r["date"] not in rows or r["date"] >= fb_start.isoformat():
          rows[r["date"]] = r
      if alt_src not in sources_used:
        sources_used.append(alt_src)

  if needs_head_fb and earliest_saved is not None:
    res = fetch_alt_daily_candles(pair, start, earliest_saved - one_day)
    if res:
      alt_rows, alt_src = res
      requests_made += 1
      for r in alt_rows:
        if r["date"] not in rows:
          rows[r["date"]] = r
      if alt_src not in sources_used:
        sources_used.append(alt_src)

  if heal_stale and rows:
    if heal_stale_runs_in_place(pair, rows, sources_used) > 0:
      requests_made += 1

  if not rows:
    raise RuntimeError(
        f"Unable to fetch daily candles for {pair} ({start}..{end}) from Coinbase, Binance, OKX, Kraken, or Bitstamp"
    )
  return rows, requests_made, "+".join(sources_used) or "Coinbase"
