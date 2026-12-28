"""Crypto market-cap & dominance index daily + hourly OHLCV feeds (stdlib-only Python 3).

Provides reliable multi-source historical & recent OHLCV for all 31 INDEX_DEFS
symbols (TOTAL, TOTALES, TOTAL2, TOTAL2ES, TOTAL3, TOTAL3ES, OTHERS, BTC.M,
ETH.M, STABLES, USDT.M, USDC.M, BTC.D, ETH.D, ..., SHIB.D) plus CMC benchmarks
(ALTSEASON, CMC100, CMC20):

  1. Primary: TradingView public chart WebSocket (CRYPTOCAP:*) — returns native
     daily (1D, back to 2014) and hourly (60m, 5,000-10,000+ bars) OHLCV for
     all 31 symbols with zero missing recent days.
  2. Secondary fallback: CoinMarketCap global-metrics/quotes/historical (15m +
     1h + 1d) combined with DefiLlama stablecoin circulating supply.
  3. Benchmarks: CoinMarketCap public chart endpoints (ALTSEASON, CMC100, CMC20).
"""

from __future__ import annotations

import base64
import datetime as dt
import json
import math
import os
import socket
import ssl
import struct
import threading
import time
import urllib.parse

from py.http_utils import fetch_json

HOUR_SEC = 3600
DAY_SEC = 86400

TV_WS_HOST = "data.tradingview.com"
TV_WS_PATH = "/socket.io/websocket?from=chart%2F&type=chart"
TV_WS_ORIGIN = "https://www.tradingview.com"
TV_WS_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

CMC_GLOBAL_HIST_URL = "https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical"
CMC_ALTSEASON_URL = "https://api.coinmarketcap.com/data-api/v3/altcoin-season/chart"
CMC_TOP100_URL = "https://api.coinmarketcap.com/data-api/v3/top100/historical/chart"
CMC_TOP20_URL = "https://api.coinmarketcap.com/data-api/v3/top20/historical/chart"
DEFILLAMA_STABLES_URL = "https://stablecoins.llama.fi/stablecoincharts/all"
DEFILLAMA_STABLE_COIN_URL = "https://stablecoins.llama.fi/stablecoin"

INDEX_TV_SYM_MAP: dict[str, str] = {
    "TOTAL": "CRYPTOCAP:TOTAL",
    "TOTALES": "CRYPTOCAP:TOTALES",
    "TOTAL2": "CRYPTOCAP:TOTAL2",
    "TOTAL2ES": "CRYPTOCAP:TOTAL2ES",
    "TOTAL3": "CRYPTOCAP:TOTAL3",
    "TOTAL3ES": "CRYPTOCAP:TOTAL3ES",
    "OTHERS": "CRYPTOCAP:OTHERS",
    "BTC.M": "CRYPTOCAP:BTC",
    "ETH.M": "CRYPTOCAP:ETH",
    "STABLES": "CRYPTOCAP:STABLE.C",
    "USDT.M": "CRYPTOCAP:USDT",
    "USDC.M": "CRYPTOCAP:USDC",
    "BTC.D": "CRYPTOCAP:BTC.D",
    "ETH.D": "CRYPTOCAP:ETH.D",
    "OTHERS.D": "CRYPTOCAP:OTHERS.D",
    "STABLES.D": "CRYPTOCAP:STABLE.C.D",
    "TOTALES.D": "CRYPTOCAP:TOTALES.D",
    "USDT.D": "CRYPTOCAP:USDT.D",
    "USDC.D": "CRYPTOCAP:USDC.D",
    "SOL.D": "CRYPTOCAP:SOL.D",
    "BNB.D": "CRYPTOCAP:BNB.D",
    "XRP.D": "CRYPTOCAP:XRP.D",
    "DOGE.D": "CRYPTOCAP:DOGE.D",
    "TRX.D": "CRYPTOCAP:TRX.D",
    "ADA.D": "CRYPTOCAP:ADA.D",
    "LINK.D": "CRYPTOCAP:LINK.D",
    "AVAX.D": "CRYPTOCAP:AVAX.D",
    "LTC.D": "CRYPTOCAP:LTC.D",
    "BCH.D": "CRYPTOCAP:BCH.D",
    "SUI.D": "CRYPTOCAP:SUI.D",
    "SHIB.D": "CRYPTOCAP:SHIB.D",
}

INDEX_VOL_IDS: frozenset[str] = frozenset({
    "TOTAL", "TOTALES", "TOTAL2", "TOTAL2ES", "TOTAL3", "TOTAL3ES",
})

BENCH_IDS: frozenset[str] = frozenset({"ALTSEASON", "CMC100", "CMC20"})

CMC_DERIVED_IDS: frozenset[str] = frozenset({
    "TOTAL", "TOTALES", "TOTAL2", "TOTAL2ES", "TOTAL3", "TOTAL3ES",
    "BTC.M", "ETH.M", "STABLES", "USDT.M", "USDC.M",
    "BTC.D", "ETH.D", "STABLES.D", "TOTALES.D", "USDT.D", "USDC.D",
})

ALL_SUPPORTED_INDEX_IDS: frozenset[str] = frozenset(INDEX_TV_SYM_MAP.keys()) | BENCH_IDS


def _ws_encode_frame(opcode: int, payload: bytes) -> bytes:
  mask = os.urandom(4)
  header = bytearray([0x80 | (opcode & 0x0F)])
  n = len(payload)
  if n < 126:
    header.append(0x80 | n)
  elif n < 65536:
    header.append(0x80 | 126)
    header.extend(struct.pack("!H", n))
  else:
    header.append(0x80 | 127)
    header.extend(struct.pack("!Q", n))
  header.extend(mask)
  masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
  return bytes(header) + masked


def _tv_packet(method: str, params: list[object]) -> str:
  raw = json.dumps({"m": method, "p": params}, separators=(",", ":"))
  return f"~m~{len(raw)}~m~{raw}"


def _parse_tv_packets(text: str) -> list[str]:
  out: list[str] = []
  i = 0
  n = len(text)
  while i < n:
    if not text.startswith("~m~", i):
      break
    j = text.find("~m~", i + 3)
    if j < 0:
      break
    try:
      seg_len = int(text[i + 3 : j])
    except ValueError:
      break
    start = j + 3
    end = start + seg_len
    if end > n:
      break
    out.append(text[start:end])
    i = end
  return out


def fetch_tv_candles(
    tv_sym: str,
    gran: str,
    bars: int = 5000,
    *,
    keep_volume: bool = True,
    timeout: float = 14.0,
) -> tuple[list[list], bool]:
  """Fetch daily ('daily') or hourly ('hourly') OHLCV from TradingView chart WebSocket.

  Returns (rows, exhausted):
    - daily rows:  [[date_iso, o, h, l, c, v], ...] sorted ascending
    - hourly rows: [[ts_hour_sec, o, h, l, c, v], ...] sorted ascending
  """
  if gran not in ("daily", "hourly"):
    raise ValueError(f"Unsupported granularity: {gran}")
  resolution = "1D" if gran == "daily" else "60"
  want_bars = max(10, min(12000, int(bars)))
  first_batch = min(5000, want_bars)
  extra_rounds = max(0, min(3, math.ceil((want_bars - first_batch) / 5000))) if want_bars > first_batch else 0

  key = base64.b64encode(os.urandom(16)).decode("ascii")
  ctx = ssl.create_default_context()
  raw_sock = socket.create_connection((TV_WS_HOST, 443), timeout=min(10.0, timeout))
  sock = ctx.wrap_socket(raw_sock, server_hostname=TV_WS_HOST)
  sock.settimeout(min(10.0, timeout))

  buf = bytearray()

  def _recv_exact(need: int) -> bytes:
    while len(buf) < need:
      chunk = sock.recv(32768)
      if not chunk:
        raise EOFError("TradingView WebSocket closed")
      buf.extend(chunk)
    out = bytes(buf[:need])
    del buf[:need]
    return out

  def _recv_message() -> tuple[int, bytes]:
    chunks: list[bytes] = []
    msg_op = 1
    while True:
      b0, b1 = _recv_exact(2)
      fin = (b0 & 0x80) != 0
      op = b0 & 0x0F
      masked = (b1 & 0x80) != 0
      ln = b1 & 0x7F
      if ln == 126:
        ln = struct.unpack("!H", _recv_exact(2))[0]
      elif ln == 127:
        ln = struct.unpack("!Q", _recv_exact(8))[0]
      mask = _recv_exact(4) if masked else None
      payload = _recv_exact(ln)
      if mask:
        payload = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
      if op == 8:
        return 8, payload
      if op == 9:
        sock.sendall(_ws_encode_frame(10, payload))
        continue
      if op == 10:
        continue
      if op != 0:
        msg_op = op
      chunks.append(payload)
      if fin:
        return msg_op, b"".join(chunks)

  def _send_text(text: str) -> None:
    sock.sendall(_ws_encode_frame(1, text.encode("utf-8")))

  try:
    handshake = (
        f"GET {TV_WS_PATH} HTTP/1.1\r\n"
        f"Host: {TV_WS_HOST}\r\n"
        f"Upgrade: websocket\r\n"
        f"Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        f"Sec-WebSocket-Version: 13\r\n"
        f"Origin: {TV_WS_ORIGIN}\r\n"
        f"User-Agent: {TV_WS_UA}\r\n\r\n"
    )
    sock.sendall(handshake.encode("ascii"))
    while b"\r\n\r\n" not in buf:
      chunk = sock.recv(4096)
      if not chunk:
        raise EOFError("TradingView handshake EOF")
      buf.extend(chunk)
    sep = buf.index(b"\r\n\r\n")
    hdr = bytes(buf[:sep]).decode("latin-1", errors="replace")
    del buf[: sep + 4]
    status_line = hdr.split("\r\n", 1)[0]
    if "101" not in status_line:
      raise RuntimeError(f"TradingView WS handshake failed: {status_line}")

    cs = f"cs_{base64.b32encode(os.urandom(6)).decode('ascii').lower().rstrip('=')}"
    sym_spec = "=" + json.dumps({"symbol": tv_sym, "adjustment": "splits", "session": "regular"}, separators=(",", ":"))
    _send_text(_tv_packet("set_auth_token", ["unauthorized_user_token"]))
    _send_text(_tv_packet("chart_create_session", [cs, ""]))
    _send_text(_tv_packet("resolve_symbol", [cs, "sym_1", sym_spec]))
    _send_text(_tv_packet("create_series", [cs, "sds_1", "s1", "sym_1", resolution, first_batch, ""]))

    raw_by_ts: dict[int, list[float]] = {}
    rounds_done = 0
    prev_count = 0
    exhausted = False
    deadline = time.monotonic() + timeout

    while time.monotonic() < deadline:
      remaining = max(0.5, deadline - time.monotonic())
      sock.settimeout(remaining)
      try:
        op, payload = _recv_message()
      except (socket.timeout, TimeoutError, EOFError):
        break
      if op == 8:
        break
      if op != 1:
        continue
      txt = payload.decode("utf-8", errors="replace")
      done = False
      for pkt in _parse_tv_packets(txt):
        if pkt.startswith("~h~"):
          _send_text(f"~m~{len(pkt)}~m~{pkt}")
          continue
        if not pkt.startswith("{"):
          continue
        try:
          obj = json.loads(pkt)
        except json.JSONDecodeError:
          continue
        m = obj.get("m")
        p = obj.get("p") or []
        if m in ("timescale_update", "du") and len(p) >= 2 and isinstance(p[1], dict):
          sds = p[1].get("sds_1")
          if isinstance(sds, dict) and isinstance(sds.get("s"), list):
            for bar in sds["s"]:
              v = bar.get("v") if isinstance(bar, dict) else None
              if not isinstance(v, list) or len(v) < 5:
                continue
              try:
                ts_f = float(v[0])
                o = float(v[1])
                h = float(v[2])
                lo = float(v[3])
                c = float(v[4])
                vol = float(v[5]) if len(v) > 5 and v[5] is not None else 0.0
              except (TypeError, ValueError):
                continue
              if not all(math.isfinite(x) for x in (ts_f, o, h, lo, c)) or c <= 0:
                continue
              ts_i = int(round(ts_f))
              op_v = o if o > 0 else c
              hi_v = max(op_v, c, h if h > 0 else c)
              lo_v = min(op_v, c, lo if lo > 0 else c)
              vol_v = vol if (keep_volume and math.isfinite(vol) and vol >= 0) else 0.0
              raw_by_ts[ts_i] = [op_v, hi_v, lo_v, c, vol_v]
        elif m in ("symbol_error", "series_error", "critical_error", "protocol_error"):
          if not raw_by_ts:
            raise RuntimeError(f"TradingView {m}: {p}")
          done = True
          break
        elif m == "series_completed":
          cur_count = len(raw_by_ts)
          added = cur_count - prev_count
          prev_count = cur_count
          if rounds_done == 0 and cur_count < first_batch:
            exhausted = True
            done = True
            break
          if rounds_done > 0 and added <= 0:
            exhausted = True
            done = True
            break
          if rounds_done < extra_rounds and cur_count < want_bars:
            rounds_done += 1
            step = min(5000, want_bars - cur_count + 200)
            _send_text(_tv_packet("request_more_data", [cs, "sds_1", step]))
          else:
            done = True
            break
      if done:
        break
  finally:
    try:
      sock.close()
    except Exception:
      pass

  if not raw_by_ts:
    return [], exhausted

  if gran == "daily":
    today_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    by_d: dict[str, list] = {}
    for ts_i in sorted(raw_by_ts.keys()):
      d_iso = dt.datetime.fromtimestamp(ts_i, tz=dt.timezone.utc).strftime("%Y-%m-%d")
      if d_iso > today_iso:
        continue
      op_v, hi_v, lo_v, c, vol_v = raw_by_ts[ts_i]
      by_d[d_iso] = [d_iso, op_v, hi_v, lo_v, c, vol_v]
    rows = [by_d[k] for k in sorted(by_d.keys())]
    return rows, exhausted

  now_hr = (int(time.time()) // HOUR_SEC) * HOUR_SEC
  by_hr: dict[int, list] = {}
  for ts_i in sorted(raw_by_ts.keys()):
    hr_ts = (ts_i // HOUR_SEC) * HOUR_SEC
    if hr_ts > now_hr + HOUR_SEC:
      continue
    op_v, hi_v, lo_v, c, vol_v = raw_by_ts[ts_i]
    prev = by_hr.get(hr_ts)
    if prev is not None:
      prev[2] = max(prev[2], hi_v)
      prev[3] = min(prev[3], lo_v)
      prev[4] = c
      prev[5] = max(prev[5], vol_v)
    else:
      by_hr[hr_ts] = [hr_ts, op_v, hi_v, lo_v, c, vol_v]
  rows = [by_hr[k] for k in sorted(by_hr.keys())]
  return rows, exhausted


# --- Secondary Fallback: CoinMarketCap Global Metrics + DefiLlama Stablecoins ---

_FALLBACK_LOCK = threading.Lock()
_DL_STABLES_CACHE: tuple[float, dict[str, float]] = (0.0, {})
_DL_COIN_CACHE: dict[int, tuple[float, dict[str, float]]] = {}
_CMC_QUOTES_CACHE: dict[str, tuple[float, list[tuple[int, float, float, float, float, float, float]]]] = {}


def _parse_iso_ts(ts_str: str) -> int | None:
  if not ts_str or len(ts_str) < 19:
    return None
  try:
    return int(dt.datetime.fromisoformat(ts_str.replace("Z", "+00:00")).astimezone(dt.timezone.utc).timestamp())
  except ValueError:
    return None


def _get_defillama_stables_cached() -> dict[str, float]:
  now = time.monotonic()
  with _FALLBACK_LOCK:
    ts, cached = _DL_STABLES_CACHE
    if cached and (now - ts) < 900.0:
      return cached
  payload = fetch_json(DEFILLAMA_STABLES_URL, timeout=18)
  out: dict[str, float] = {}
  if isinstance(payload, list):
    for row in payload:
      raw_ts = row.get("date")
      if raw_ts is None:
        continue
      d_iso = dt.datetime.fromtimestamp(int(raw_ts), tz=dt.timezone.utc).strftime("%Y-%m-%d")
      pegs = row.get("totalCirculatingUSD") or {}
      val = sum(float(v) for v in pegs.values() if isinstance(v, (int, float)) and v > 0)
      if val > 0:
        out[d_iso] = val
  if out:
    with _FALLBACK_LOCK:
      globals()["_DL_STABLES_CACHE"] = (time.monotonic(), out)
  return out


def _get_defillama_coin_cached(coin_id: int) -> dict[str, float]:
  now = time.monotonic()
  with _FALLBACK_LOCK:
    hit = _DL_COIN_CACHE.get(coin_id)
    if hit and hit[1] and (now - hit[0]) < 900.0:
      return hit[1]
  payload = fetch_json(f"{DEFILLAMA_STABLE_COIN_URL}/{coin_id}", timeout=18)
  tokens = payload.get("tokens") if isinstance(payload, dict) else None
  out: dict[str, float] = {}
  if isinstance(tokens, list):
    for row in tokens:
      raw_ts = row.get("date")
      if raw_ts is None:
        continue
      val = float((row.get("circulating") or {}).get("peggedUSD") or 0.0)
      if val > 0:
        d_iso = dt.datetime.fromtimestamp(int(raw_ts), tz=dt.timezone.utc).strftime("%Y-%m-%d")
        out[d_iso] = val
  if out:
    with _FALLBACK_LOCK:
      _DL_COIN_CACHE[coin_id] = (time.monotonic(), out)
  return out


def _fetch_cmc_global_quotes(interval: str, days: int) -> list[tuple[int, float, float, float, float, float, float]]:
  cache_key = f"{interval}:{days}"
  now = time.monotonic()
  with _FALLBACK_LOCK:
    hit = _CMC_QUOTES_CACHE.get(cache_key)
    if hit and hit[1] and (now - hit[0]) < 180.0:
      return hit[1]
  end_ts = int(time.time())
  start_ts = end_ts - days * DAY_SEC
  params = urllib.parse.urlencode({
      "format": "chart_crypto_details",
      "interval": interval,
      "timeStart": start_ts,
      "timeEnd": end_ts,
  })
  payload = fetch_json(f"{CMC_GLOBAL_HIST_URL}?{params}", timeout=20)
  quotes = ((payload or {}).get("data") or {}).get("quotes") or []
  pts: list[tuple[int, float, float, float, float, float, float]] = []
  for item in quotes:
    ts = _parse_iso_ts(str(item.get("timestamp") or ""))
    if ts is None:
      continue
    q_list = item.get("quote") or []
    usd = next((q for q in q_list if q.get("name") == "USD"), q_list[0] if q_list else None)
    if not isinstance(usd, dict):
      continue
    tot = float(usd.get("totalMarketCap") or 0.0)
    if tot <= 0:
      continue
    alt = max(0.0, min(tot, float(usd.get("altcoinMarketCap") or 0.0)))
    btc_d = max(0.0, min(100.0, float(item.get("btcDominance") or 0.0)))
    eth_d = max(0.0, min(100.0, float(item.get("ethDominance") or 0.0)))
    tvol = max(0.0, float(usd.get("totalVolume24H") or usd.get("totalVolume24h") or 0.0))
    avol = max(0.0, float(usd.get("altcoinVolume24H") or usd.get("altcoinVolume24h") or 0.0))
    pts.append((ts, tot, alt, btc_d, eth_d, tvol, avol))
  pts.sort(key=lambda x: x[0])
  if pts:
    with _FALLBACK_LOCK:
      _CMC_QUOTES_CACHE[cache_key] = (time.monotonic(), pts)
  return pts


def _lookup_stable_for_date(st_map: dict[str, float], d_iso: str, sorted_dates: list[str]) -> float:
  if not st_map:
    return 0.0
  val = st_map.get(d_iso)
  if val:
    return val
  # Fall back to nearest prior date (e.g. today before DefiLlama daily rollover)
  for d in reversed(sorted_dates):
    if d <= d_iso:
      return st_map[d]
  return st_map[sorted_dates[0]] if sorted_dates else 0.0


def _derive_index_sample(
    sym_id: str,
    tot: float,
    alt: float,
    btc_d: float,
    eth_d: float,
    tvol: float,
    avol: float,
    stable: float,
    usdt: float,
    usdc: float,
) -> tuple[float, float]:
  t3 = max(0.0, alt - tot * (eth_d / 100.0))
  if sym_id == "TOTAL":
    return tot, tvol
  if sym_id == "TOTALES":
    return max(0.0, tot - stable), tvol
  if sym_id == "TOTAL2":
    return alt, avol
  if sym_id == "TOTAL2ES":
    return max(0.0, alt - stable), avol
  if sym_id == "TOTAL3":
    return t3, avol
  if sym_id == "TOTAL3ES":
    return max(0.0, t3 - stable), avol
  if sym_id == "BTC.M":
    return tot * (btc_d / 100.0), 0.0
  if sym_id == "ETH.M":
    return tot * (eth_d / 100.0), 0.0
  if sym_id == "STABLES":
    return stable, 0.0
  if sym_id == "USDT.M":
    return usdt, 0.0
  if sym_id == "USDC.M":
    return usdc, 0.0
  if sym_id == "BTC.D":
    return btc_d, 0.0
  if sym_id == "ETH.D":
    return eth_d, 0.0
  if sym_id == "STABLES.D":
    return (stable / tot * 100.0) if (tot > 0 and stable > 0) else 0.0, 0.0
  if sym_id == "TOTALES.D":
    return (max(0.0, tot - stable) / tot * 100.0) if (tot > 0 and stable > 0) else 0.0, 0.0
  if sym_id == "USDT.D":
    return (usdt / tot * 100.0) if (tot > 0 and usdt > 0) else 0.0, 0.0
  if sym_id == "USDC.D":
    return (usdc / tot * 100.0) if (tot > 0 and usdc > 0) else 0.0, 0.0
  return 0.0, 0.0


def fetch_cmc_defillama_index_candles(sym_id: str, gran: str) -> list[list]:
  """Fallback OHLCV builder using CoinMarketCap global metrics + DefiLlama stablecoins."""
  if sym_id not in CMC_DERIVED_IDS:
    return []
  need_st = sym_id in ("TOTALES", "TOTAL2ES", "TOTAL3ES", "STABLES", "STABLES.D", "TOTALES.D")
  need_usdt = sym_id in ("USDT.M", "USDT.D")
  need_usdc = sym_id in ("USDC.M", "USDC.D")
  st_map = _get_defillama_stables_cached() if need_st else {}
  usdt_map = _get_defillama_coin_cached(1) if need_usdt else {}
  usdc_map = _get_defillama_coin_cached(2) if need_usdc else {}
  st_dates = sorted(st_map.keys())
  usdt_dates = sorted(usdt_map.keys())
  usdc_dates = sorted(usdc_map.keys())

  if gran == "daily" and sym_id in ("STABLES", "USDT.M", "USDC.M"):
    src_map = st_map if sym_id == "STABLES" else (usdt_map if sym_id == "USDT.M" else usdc_map)
    rows: list[list] = []
    prev_c: float | None = None
    for d_iso in sorted(src_map.keys()):
      c = src_map[d_iso]
      if c <= 0:
        continue
      o = prev_c if prev_c is not None else c
      rows.append([d_iso, o, max(o, c), min(o, c), c, 0.0])
      prev_c = c
    return rows

  pts_by_ts: dict[int, tuple[float, float, float, float, float, float]] = {}
  # Always pull 1h for up to 85d (aggregates cleanly into both daily OHLC and deep hourly)
  for pt in _fetch_cmc_global_quotes("1h", 85):
    pts_by_ts[pt[0]] = pt[1:]
  if gran == "hourly":
    # Overlay 15m samples over the most recent 14 days for true intra-hour OHLC
    try:
      for pt in _fetch_cmc_global_quotes("15m", 14):
        pts_by_ts[pt[0]] = pt[1:]
    except Exception:
      pass
  if not pts_by_ts:
    return []

  if gran == "daily":
    buckets_d: dict[str, list[tuple[int, float, float]]] = {}
    for ts in sorted(pts_by_ts.keys()):
      tot, alt, btc_d, eth_d, tvol, avol = pts_by_ts[ts]
      d_iso = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
      st_v = _lookup_stable_for_date(st_map, d_iso, st_dates) if need_st else 0.0
      usdt_v = _lookup_stable_for_date(usdt_map, d_iso, usdt_dates) if need_usdt else 0.0
      usdc_v = _lookup_stable_for_date(usdc_map, d_iso, usdc_dates) if need_usdc else 0.0
      val, vol = _derive_index_sample(sym_id, tot, alt, btc_d, eth_d, tvol, avol, st_v, usdt_v, usdc_v)
      if val > 0:
        buckets_d.setdefault(d_iso, []).append((ts, val, vol))
    rows = []
    for d_iso in sorted(buckets_d.keys()):
      samps = buckets_d[d_iso]
      o = samps[0][1]
      c = samps[-1][1]
      h = max(x[1] for x in samps)
      lo = min(x[1] for x in samps)
      v = samps[-1][2]
      rows.append([d_iso, o, max(o, c, h), min(o, c, lo), c, v])
    return rows

  buckets_h: dict[int, list[tuple[int, float, float]]] = {}
  for ts in sorted(pts_by_ts.keys()):
    tot, alt, btc_d, eth_d, tvol, avol = pts_by_ts[ts]
    hr_ts = (ts // HOUR_SEC) * HOUR_SEC
    d_iso = dt.datetime.fromtimestamp(hr_ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
    st_v = _lookup_stable_for_date(st_map, d_iso, st_dates) if need_st else 0.0
    usdt_v = _lookup_stable_for_date(usdt_map, d_iso, usdt_dates) if need_usdt else 0.0
    usdc_v = _lookup_stable_for_date(usdc_map, d_iso, usdc_dates) if need_usdc else 0.0
    val, vol = _derive_index_sample(sym_id, tot, alt, btc_d, eth_d, tvol, avol, st_v, usdt_v, usdc_v)
    if val > 0:
      buckets_h.setdefault(hr_ts, []).append((ts, val, vol))

  rows = []
  prev_c = None
  for hr_ts in sorted(buckets_h.keys()):
    samps = buckets_h[hr_ts]
    c = samps[-1][1]
    o = samps[0][1] if len(samps) >= 2 else (prev_c if prev_c is not None else c)
    h = max(o, c, max(x[1] for x in samps))
    lo = min(o, c, min(x[1] for x in samps))
    v = samps[-1][2]
    rows.append([hr_ts, o, h, lo, c, v])
    prev_c = c
  return rows


def fetch_cmc_benchmark_daily(sym_id: str) -> list[list]:
  """Fetch daily history for CMC benchmark indices (ALTSEASON, CMC100, CMC20)."""
  by_d: dict[str, float] = {}
  now_ts = int(time.time()) + DAY_SEC
  allow_zero = sym_id == "ALTSEASON"
  if sym_id == "ALTSEASON":
    start_ts = now_ts - 400 * DAY_SEC
    j = fetch_json(f"{CMC_ALTSEASON_URL}?start={start_ts}&end={now_ts}", timeout=18)
    for pt in ((j.get("data") or {}).get("points") or []) if isinstance(j, dict) else []:
      ts = int(pt.get("timestamp") or 0)
      val = float(pt.get("altcoinIndex") or -1)
      if ts > 0 and 0.0 <= val <= 100.0:
        d_iso = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
        by_d[d_iso] = val
  elif sym_id in ("CMC100", "CMC20"):
    url = CMC_TOP100_URL if sym_id == "CMC100" else CMC_TOP20_URL
    j = fetch_json(f"{url}?range=1Y", timeout=18)
    for pt in ((j.get("data") or {}).get("values") or []) if isinstance(j, dict) else []:
      ts = int(pt.get("timestamp") or 0)
      val = float(pt.get("value") or 0.0)
      if ts > 0 and val > 0:
        d_iso = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
        by_d[d_iso] = val
  rows: list[list] = []
  prev_c: float | None = None
  for d_iso in sorted(by_d.keys()):
    c = by_d[d_iso]
    if allow_zero and c < 0:
      continue
    if not allow_zero and c <= 0:
      continue
    o = prev_c if prev_c is not None else c
    rows.append([d_iso, o, max(o, c), min(o, c), c, 0.0])
    prev_c = c
  return rows


def fetch_crypto_index_candles(
    sym_id: str,
    gran: str = "daily",
    bars: int = 5000,
) -> dict[str, object]:
  """Fetch daily or hourly candles for any supported crypto index symbol with failover."""
  sid = sym_id.strip().upper()
  g = gran.strip().lower()
  if g not in ("daily", "hourly"):
    raise ValueError(f"Unsupported gran: {gran}")
  if sid not in ALL_SUPPORTED_INDEX_IDS:
    raise ValueError(f"Unsupported crypto index symbol: {sym_id}")

  if sid in BENCH_IDS:
    if g == "hourly":
      return {
          "symbol": sid,
          "gran": g,
          "source": "CoinMarketCap",
          "rows": [],
          "exhausted": True,
          "fetchedMs": int(time.time() * 1000),
      }
    rows = fetch_cmc_benchmark_daily(sid)
    return {
        "symbol": sid,
        "gran": g,
        "source": "CoinMarketCap",
        "rows": rows,
        "exhausted": False,
        "fetchedMs": int(time.time() * 1000),
    }

  tv_sym = INDEX_TV_SYM_MAP[sid]
  keep_vol = sid in INDEX_VOL_IDS
  last_err: Exception | None = None
  try:
    rows, exhausted = fetch_tv_candles(tv_sym, g, bars=bars, keep_volume=keep_vol)
    if rows:
      return {
          "symbol": sid,
          "gran": g,
          "source": "TradingView",
          "rows": rows,
          "exhausted": exhausted,
          "fetchedMs": int(time.time() * 1000),
      }
  except Exception as exc:
    last_err = exc

  # Automatic failover to CoinMarketCap + DefiLlama
  if sid in CMC_DERIVED_IDS:
    try:
      fb_rows = fetch_cmc_defillama_index_candles(sid, g)
      if fb_rows:
        return {
            "symbol": sid,
            "gran": g,
            "source": "CoinMarketCap+DefiLlama",
            "rows": fb_rows,
            "exhausted": True,
            "fetchedMs": int(time.time() * 1000),
        }
    except Exception as exc:
      last_err = exc

  if last_err is not None:
    raise last_err
  return {
      "symbol": sid,
      "gran": g,
      "source": "TradingView",
      "rows": [],
      "exhausted": False,
      "fetchedMs": int(time.time() * 1000),
  }


class CryptoIndexFeedCache:
  """Thread-safe in-memory TTL cache with single-flight deduplication for /api/crypto-indices."""

  def __init__(self, ttl_sec: float = 90.0, max_entries: int = 256) -> None:
    self._ttl = ttl_sec
    self._max = max_entries
    self._lock = threading.Lock()
    self._cache: dict[tuple[str, str, int], tuple[float, dict[str, object]]] = {}
    self._inflight: dict[tuple[str, str, int], list[object]] = {}

  def get(self, sym_id: str, gran: str = "daily", bars: int = 5000) -> dict[str, object]:
    sid = sym_id.strip().upper()
    g = gran.strip().lower()
    # Bucket requested bar counts so near-identical requests share cache entries cleanly
    req_bars = 5000 if bars <= 5000 else 10000
    key = (sid, g, req_bars)
    now = time.monotonic()

    with self._lock:
      hit = self._cache.get(key)
      if hit is not None and (now - hit[0]) < self._ttl:
        return hit[1]
      # A cached 10000-bar entry also satisfies a 5000-bar request
      if req_bars == 5000:
        big_hit = self._cache.get((sid, g, 10000))
        if big_hit is not None and (now - big_hit[0]) < self._ttl:
          return big_hit[1]
      holder = self._inflight.get(key)
      is_owner = holder is None
      if is_owner:
        holder = [threading.Event(), None, None]
        self._inflight[key] = holder

    if not is_owner:
      ev = holder[0]
      assert isinstance(ev, threading.Event)
      if not ev.wait(timeout=20.0):
        raise TimeoutError("Timed out waiting for crypto index fetch")
      if holder[2] is not None:
        raise holder[2]  # type: ignore[misc]
      if isinstance(holder[1], dict):
        return holder[1]
      raise RuntimeError("Crypto index fetch failed")

    ev = holder[0]
    assert isinstance(ev, threading.Event)
    try:
      payload = fetch_crypto_index_candles(sid, g, bars=req_bars)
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
