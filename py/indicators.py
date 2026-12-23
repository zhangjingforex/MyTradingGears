"""Shared technical indicators & zero-look-ahead daily strategy evaluation.

Matches the exact indicator formulas in src/js/02-engine/indicators.js and
src/js/02-engine/signals.js (Monday-anchored completed 1W UTC bars, 1D SMA,
SMA-seeded EMA MACD), including the fix that treats an in-progress live Sunday
candle as forming rather than a completed Mon-Sun week.
"""

from __future__ import annotations

import datetime as dt
import math
import time

STRATEGIES: tuple[str, ...] = ("hybrid", "r2", "s8c")
STRATEGY_NAMES: dict[str, str] = {
    "hybrid": "Hybrid M(5,13,5) SAR",
    "r2": "R2 Contrarian SAR",
    "s8c": "S8c Long-Only",
}


def utc_today() -> dt.date:
  return dt.datetime.now(dt.timezone.utc).date()


def sma(values: list[float], period: int) -> list[float | None]:
  n = len(values)
  out: list[float | None] = [None] * n
  if period <= 0 or n < period:
    return out
  prefix = [0.0] * (n + 1)
  acc = 0.0
  for i, x in enumerate(values):
    acc += x
    prefix[i + 1] = acc
  for i in range(period - 1, n):
    out[i] = (prefix[i + 1] - prefix[i + 1 - period]) / period
  return out


def compute_macd(
    closes: list[float], fast: int, slow: int, signal_p: int
) -> tuple[list[float | None], list[float | None], list[float | None]]:
  """SMA-seeded EMA MACD matching src/js/02-engine/indicators.js."""
  n = len(closes)
  ef: list[float | None] = [None] * n
  es: list[float | None] = [None] * n
  line: list[float | None] = [None] * n
  sig: list[float | None] = [None] * n
  hist: list[float | None] = [None] * n
  kf = 2.0 / (fast + 1)
  ks = 2.0 / (slow + 1)
  kg = 2.0 / (signal_p + 1)

  if n >= fast:
    ef[fast - 1] = sum(closes[:fast]) / fast
    for i in range(fast, n):
      ef[i] = closes[i] * kf + ef[i - 1] * (1.0 - kf)  # type: ignore[operator]
  if n >= slow:
    es[slow - 1] = sum(closes[:slow]) / slow
    line[slow - 1] = ef[slow - 1] - es[slow - 1]  # type: ignore[operator]
    for i in range(slow, n):
      es[i] = closes[i] * ks + es[i - 1] * (1.0 - ks)  # type: ignore[operator]
      line[i] = ef[i] - es[i]  # type: ignore[operator]
  sig_start = slow + signal_p - 2
  if n > sig_start:
    sig[sig_start] = sum(line[slow - 1 : sig_start + 1]) / signal_p  # type: ignore[arg-type]
    hist[sig_start] = line[sig_start] - sig[sig_start]  # type: ignore[operator]
    for i in range(sig_start + 1, n):
      sig[i] = line[i] * kg + sig[i - 1] * (1.0 - kg)  # type: ignore[operator]
      hist[i] = line[i] - sig[i]  # type: ignore[operator]
  return line, sig, hist


def find_crosses(
    a: list[float | None], b: list[float | None]
) -> tuple[list[bool], list[bool]]:
  n = len(a)
  bull = [False] * n
  bear = [False] * n
  prev = 0
  for i in range(n):
    fa, fb = a[i], b[i]
    if fa is None or fb is None:
      continue
    diff = fa - fb
    sign = 1 if diff > 0 else (-1 if diff < 0 else 0)
    if sign != 0 and prev != 0 and sign != prev:
      if sign > 0:
        bull[i] = True
      else:
        bear[i] = True
    if sign != 0:
      prev = sign
  return bull, bear


def compute_completed_weekly_macd(
    dates: list[dt.date],
    closes: list[float],
    *,
    today: dt.date | None = None,
) -> tuple[list[float | None], list[float | None], list[dt.date | None]]:
  """Return (w_line, w_sig, w_end_date) for the latest completed Mon-Sun UTC week <= day i.

  A Sunday candle is treated as completed only if it is strictly before `today`
  (preventing live forming Sunday candles from leaking look-ahead / flickering).
  """
  ref_today = today if today is not None else utc_today()
  wk_keys: list[dt.date] = []
  wk_closes: list[float] = []
  wk_ends: list[dt.date] = []
  day_to_wk: list[int] = []
  for d, cl in zip(dates, closes):
    monday = d - dt.timedelta(days=d.weekday())
    if not wk_keys or wk_keys[-1] != monday:
      wk_keys.append(monday)
      wk_closes.append(cl)
      wk_ends.append(d)
    else:
      wk_closes[-1] = cl
      wk_ends[-1] = d
    day_to_wk.append(len(wk_keys) - 1)

  wl_c, ws_c, _ = compute_macd(wk_closes, 12, 26, 9)
  n = len(dates)
  out_l: list[float | None] = [None] * n
  out_s: list[float | None] = [None] * n
  out_d: list[dt.date | None] = [None] * n
  for i, d in enumerate(dates):
    w = day_to_wk[i]
    is_completed_sun = d.weekday() == 6 and not (i == n - 1 and d >= ref_today)
    cw = w if is_completed_sun else w - 1
    if cw >= 0:
      out_l[i] = wl_c[cw]
      out_s[i] = ws_c[cw]
      out_d[i] = wk_ends[cw]
  return out_l, out_s, out_d


def compute_all_indicators(
    rows: list[tuple[dt.date, float, float, float, float, float]],
    *,
    today: dt.date | None = None,
) -> dict:
  dates = [r[0] for r in rows]
  opens = [r[1] for r in rows]
  closes = [r[4] for r in rows]
  vols = [r[5] for r in rows]
  m12_l, m12_s, m12_h = compute_macd(closes, 12, 26, 9)
  m5_l, m5_s, m5_h = compute_macd(closes, 5, 13, 5)
  m12_bull, m12_bear = find_crosses(m12_l, m12_s)
  w_l, w_s, w_end = compute_completed_weekly_macd(dates, closes, today=today)
  ma182 = sma(closes, 182)
  vol3 = sma(vols, 3)
  vol20 = sma(vols, 20)
  return {
      "dates": dates,
      "opens": opens,
      "closes": closes,
      "vols": vols,
      "m12_l": m12_l,
      "m12_s": m12_s,
      "m12_h": m12_h,
      "m12_bull": m12_bull,
      "m12_bear": m12_bear,
      "m5_l": m5_l,
      "m5_s": m5_s,
      "m5_h": m5_h,
      "w_l": w_l,
      "w_s": w_s,
      "w_end": w_end,
      "ma182": ma182,
      "vol3": vol3,
      "vol20": vol20,
  }


def pos_label(pos: int) -> str:
  return "LONG" if pos > 0 else ("SHORT" if pos < 0 else "CASH")


def action_label(prev_pos: int, new_pos: int) -> str:
  if prev_pos == new_pos:
    return "HOLD"
  if prev_pos == 0:
    return f"ENTER {pos_label(new_pos)}"
  if new_pos == 0:
    return "EXIT TO CASH"
  return f"FLIP {pos_label(prev_pos)} -> {pos_label(new_pos)}"


def evaluate_strategy(ind: dict, name: str) -> tuple[list[int], list[dict]]:
  closes = ind["closes"]
  dates = ind["dates"]
  w_l, w_s = ind["w_l"], ind["w_s"]
  ma182 = ind["ma182"]
  m12_l = ind["m12_l"]
  m12_bull, m12_bear = ind["m12_bull"], ind["m12_bear"]
  m5_l, m5_s = ind["m5_l"], ind["m5_s"]
  n = len(closes)

  positions = [0] * n
  events: list[dict] = []
  cur = 0
  entry_idx: int | None = None
  entry_price: float | None = None

  for i in range(n):
    wl, ws = w_l[i], w_s[i]
    nxt = cur
    if name == "hybrid":
      if (
          wl is not None
          and ws is not None
          and ma182[i] is not None
          and m5_l[i] is not None
          and m5_s[i] is not None
      ):
        macro_bull = wl > ws and closes[i] > ma182[i]
        nxt = 1 if (macro_bull or m5_l[i] > m5_s[i]) else -1
    elif name == "r2":
      if wl is not None and ws is not None:
        if wl > ws and m12_bear[i]:
          nxt = 1
        elif wl < ws and m12_bull[i]:
          nxt = -1
    elif name == "s8c":
      if (
          wl is not None
          and ws is not None
          and ma182[i] is not None
          and m12_l[i] is not None
      ):
        nxt = 1 if (wl > ws and closes[i] > ma182[i] and m12_l[i] > 0) else 0
    else:
      raise ValueError(f"Unknown strategy: {name}")

    positions[i] = nxt
    if nxt != cur:
      prev_pnl_pct: float | None = None
      prev_hold_days: int | None = None
      if cur != 0 and entry_price is not None and entry_idx is not None:
        prev_pnl_pct = cur * (closes[i] / entry_price - 1.0) * 100.0
        prev_hold_days = (dates[i] - dates[entry_idx]).days
      events.append({
          "idx": i,
          "date": dates[i].isoformat(),
          "prev_pos": cur,
          "new_pos": nxt,
          "action": action_label(cur, nxt),
          "price": closes[i],
          "prev_pnl_pct": prev_pnl_pct,
          "prev_hold_days": prev_hold_days,
      })
      if nxt != 0:
        entry_idx = i
        entry_price = closes[i]
      else:
        entry_idx = None
        entry_price = None
      cur = nxt

  return positions, events


# --- Persistent Full-History Multi-Timeframe Indicator Cache (matches src/js/02-engine/indicator-cache.js) ---
IND_CACHE_VERSION = 1
IND_TAIL_LEN = 10
MACD_FAST = 12
MACD_SLOW = 26
MACD_SIGNAL = 9
MACD_K_FAST = 2.0 / (MACD_FAST + 1)
MACD_K_SLOW = 2.0 / (MACD_SLOW + 1)
MACD_K_SIG = 2.0 / (MACD_SIGNAL + 1)
HOUR_SEC = 3600
_EPOCH_DATE = dt.date(1970, 1, 1)

DAILY_PLUS_TFS: tuple[str, ...] = (
    "1D", "2D", "3D", "4D",
    "1W", "2W", "3W",
    "1M", "2M", "3M", "4M", "6M", "1Y",
)
HOURLY_TFS: tuple[str, ...] = ("1H", "2H", "3H", "4H", "6H", "8H", "12H")
HOURLY_MA_PERIODS: tuple[int, ...] = (8, 32, 128, 512, 2048)
DAILY_MA_PERIODS: tuple[int, ...] = (7, 30, 91, 182, 365)
DAILY_5D_MA_PERIODS: tuple[int, ...] = (5, 21, 63, 126, 252)
WEEKLY_MA_PERIODS: tuple[int, ...] = (4, 13, 26, 52, 208)
MONTHLY_MA_PERIODS: tuple[int, ...] = (6, 24, 48, 96, 192)
DAILY_MA_TF_SET = frozenset(("1D", "2D", "3D", "4D"))
WEEKLY_MA_TF_SET = frozenset(("1W", "2W", "3W"))

TF_SPEC: dict[str, tuple[str, int]] = {
    "1H": ("hour", 1),
    "2H": ("hour", 2),
    "3H": ("hour", 3),
    "4H": ("hour", 4),
    "6H": ("hour", 6),
    "8H": ("hour", 8),
    "12H": ("hour", 12),
    "1D": ("day", 1),
    "2D": ("day", 2),
    "3D": ("day", 3),
    "4D": ("day", 4),
    "1W": ("week", 1),
    "2W": ("week", 2),
    "3W": ("week", 3),
    "1M": ("month", 1),
    "2M": ("month", 2),
    "3M": ("month", 3),
    "4M": ("month", 4),
    "6M": ("month", 6),
    "1Y": ("year", 1),
}


def is_five_day_symbol(sym: dict[str, object] | None) -> bool:
  """Match JS isFiveDaySymbol(sym) in src/js/00-core/state.js."""
  if not sym or bool(sym.get("crypto7d")):
    return False
  sid = str(sym.get("id") or "")
  if sid == "US_FNG":
    return True
  kind = str(sym.get("kind") or "")
  if kind in ("stock", "stock_idx", "fx", "fut"):
    return True
  grp = str(sym.get("group") or "")
  if grp in ("us", "hk_cn", "fx", "comm_fut", "indices"):
    return True
  if sid.startswith(("US:", "HK:", "SH:", "SZ:", "BJ:", "FX:", "FUT:")):
    return True
  return False


def default_ma_periods(tf: str, sym: dict[str, object] | None) -> list[int]:
  if tf in HOURLY_TFS:
    return list(HOURLY_MA_PERIODS)
  if tf in DAILY_MA_TF_SET:
    return list(DAILY_5D_MA_PERIODS if is_five_day_symbol(sym) else DAILY_MA_PERIODS)
  if tf in WEEKLY_MA_TF_SET:
    return list(WEEKLY_MA_PERIODS)
  return list(MONTHLY_MA_PERIODS)


def bucket_key(date_iso: str, tf: str) -> str:
  """Match JS bucketKey(dateIso, tf) in src/js/01-catalog/format-time.js bit-for-bit."""
  unit, step = TF_SPEC[tf]
  if unit == "day":
    if step == 1:
      return date_iso
    day_num = (dt.date.fromisoformat(date_iso[:10]) - _EPOCH_DATE).days
    return (_EPOCH_DATE + dt.timedelta(days=(day_num // step) * step)).isoformat()
  if unit == "week":
    day_num = (dt.date.fromisoformat(date_iso[:10]) - _EPOCH_DATE).days
    monday_day = ((day_num + 3) // 7) * 7 - 3
    week_num = (monday_day - 4) // 7
    return (_EPOCH_DATE + dt.timedelta(days=4 + (week_num // step) * step * 7)).isoformat()
  if unit == "month":
    m0 = int(date_iso[5:7]) - 1
    b_month = (m0 // step) * step + 1
    return f"{date_iso[:4]}-{b_month:02d}-01"
  return f"{date_iso[:4]}-01-01"


def _median_nums(vals: list[float]) -> float:
  if not vals:
    return math.nan
  s = sorted(vals)
  mid = len(s) >> 1
  return s[mid] if (len(s) & 1) else 0.5 * (s[mid - 1] + s[mid])


def clean_daily_closes_for_indicators(
    raw_rows: list[list],
    sym: dict[str, object] | None,
    alt_fixes: list[list] | None = None,
) -> list[tuple[str, float]]:
  """Return cleaned (date_iso, close) pairs matching JS detectBaseAnomalies() close repairs."""
  n = len(raw_rows)
  if n == 0:
    return []
  if n < 5:
    return [(str(r[0]), float(r[4])) for r in raw_rows]

  skip_price = bool(sym and (sym.get("kind") == "fng" or sym.get("id") == "DEX.VOL"))
  is_cb = bool(sym and sym.get("provider") == "coinbase")
  pos_vol_total = sum(1 for r in raw_rows if len(r) > 5 and isinstance(r[5], (int, float)) and math.isfinite(r[5]) and r[5] > 0)
  check_vol = pos_vol_total >= 10

  af_map: dict[str, list] = {}
  if isinstance(alt_fixes, list):
    for item in alt_fixes:
      if isinstance(item, list) and len(item) == 2 and isinstance(item[1], list) and len(item[1]) >= 4:
        af_map[str(item[0])] = item[1]

  fixed_close: dict[int, float] = {}
  stale_idx: set[int] = set()

  if check_vol and not skip_price and is_cb:
    def _is_stale_flat(row: list) -> bool:
      o, h, lo, c = float(row[1]), float(row[2]), float(row[3]), float(row[4])
      v = float(row[5]) if len(row) > 5 and row[5] is not None else 0.0
      if not math.isfinite(c) or c <= 0 or (math.isfinite(v) and v > 0):
        return False
      tol = 1e-12 * max(1.0, abs(c))
      return abs(h - lo) <= tol and abs(o - c) <= tol

    i = 0
    while i < n:
      if not _is_stale_flat(raw_rows[i]):
        i += 1
        continue
      px = float(raw_rows[i][4])
      tol = 1e-9 * max(1.0, abs(px))
      j = i + 1
      while j < n and _is_stale_flat(raw_rows[j]) and abs(float(raw_rows[j][4]) - px) <= tol:
        j += 1
      if j - i >= 3:
        eff_s, eff_e = i, j - 1
        if af_map:
          if i > 0:
            bp = raw_rows[i - 1]
            ap = af_map.get(str(bp[0]))
            if ap and (
                abs(float(ap[3]) - float(bp[4])) / max(float(ap[3]), 1e-9) > 0.05
                or float(ap[2]) < float(bp[3]) * 0.92
                or float(ap[1]) > float(bp[2]) * 1.08
            ):
              eff_s = i - 1
          if j - 1 < n - 1:
            bn = raw_rows[j]
            an = af_map.get(str(bn[0]))
            if an and (
                abs(float(an[0]) - float(bn[1])) / max(float(an[0]), 1e-9) > 0.08
                or float(an[2]) < float(bn[3]) * 0.90
                or float(an[1]) > float(bn[2]) * 1.10
            ):
              eff_e = j
        left_ref = float(raw_rows[eff_s - 1][4]) if eff_s > 0 and float(raw_rows[eff_s - 1][4]) > 0 else px
        right_ref = float(raw_rows[eff_e + 1][4]) if eff_e < n - 1 and float(raw_rows[eff_e + 1][4]) > 0 else left_ref
        run_cnt = eff_e - eff_s + 1
        for k in range(eff_s, eff_e + 1):
          stale_idx.add(k)
          alt = af_map.get(str(raw_rows[k][0]))
          if alt:
            fixed_close[k] = float(alt[3])
          else:
            t1 = (k - eff_s + 1) / (run_cnt + 1)
            fixed_close[k] = left_ref * ((right_ref / left_ref) ** t1) if (left_ref > 0 and right_ref > 0) else px
      i = j

  if not skip_price:
    def _eff_c(idx: int) -> float:
      if idx < 0 or idx >= n:
        return math.nan
      cv = fixed_close[idx] if idx in fixed_close else float(raw_rows[idx][4])
      return cv if (math.isfinite(cv) and cv > 0) else math.nan

    for i in range(n):
      if i in stale_idx:
        continue
      c = float(raw_rows[i][4])
      prev_c = _eff_c(i - 1)
      next_c = _eff_c(i + 1)
      if not math.isfinite(c) or c <= 0:
        ref = math.sqrt(prev_c * next_c) if (math.isfinite(prev_c) and math.isfinite(next_c)) else (prev_c if math.isfinite(prev_c) else next_c)
        if math.isfinite(ref) and ref > 0:
          fixed_close[i] = ref
      elif math.isfinite(prev_c) and math.isfinite(next_c):
        ref_next = next_c
        adj_spread = max(prev_c, ref_next) / min(prev_c, ref_next)
        if adj_spread > 2.2:
          next2_c = _eff_c(i + 2)
          if math.isfinite(next2_c):
            s2 = max(prev_c, next2_c) / min(prev_c, next2_c)
            if s2 <= 2.2:
              ref_next = next2_c
              adj_spread = s2
        if adj_spread <= 2.2:
          ref_c = math.sqrt(prev_c * ref_next)
          if c > ref_c * 2.5 or c < ref_c * 0.40:
            fixed_close[i] = ref_c
      elif i == n - 1 and math.isfinite(prev_c):
        t_closes = [float(raw_rows[j][4]) for j in range(max(0, n - 11), n - 1) if float(raw_rows[j][4]) > 0]
        t_med = _median_nums(t_closes) if len(t_closes) >= 4 else prev_c
        if t_med > 0 and max(prev_c, t_med) / min(prev_c, t_med) <= 2.2:
          if c > prev_c * 3.5 or c < prev_c * 0.25:
            fixed_close[i] = prev_c

  return [
      (str(raw_rows[i][0]), fixed_close[i] if i in fixed_close else float(raw_rows[i][4]))
      for i in range(n)
  ]


def compute_tf_indicator_snapshot(
    keys: list[object],
    closes: list[float],
    ma_periods: list[int],
    last_day: str = "",
) -> dict[str, object] | None:
  """Exact full-history MA(1..5) + MACD(12,26,9) snapshot matching JS computeTfIndicatorSnapshot()."""
  n = len(closes)
  if n == 0:
    return None
  periods = list(ma_periods[:5]) if len(ma_periods) >= 5 else [7, 30, 91, 182, 365]

  prefix = [0.0] * (n + 1)
  acc = 0.0
  for i, x in enumerate(closes):
    acc += x
    prefix[i + 1] = acc

  ma_arrays: list[list[float | None]] = []
  ma_tail_sums: list[float | None] = []
  for p in periods:
    arr: list[float | None] = [None] * n
    if p > 0 and n >= p:
      for i in range(p - 1, n):
        arr[i] = (prefix[i + 1] - prefix[i + 1 - p]) / p
      ma_tail_sums.append(prefix[n - 1] - prefix[n - p])
    else:
      ma_tail_sums.append(None)
    ma_arrays.append(arr)

  ef: list[float | None] = [None] * n
  es: list[float | None] = [None] * n
  line: list[float | None] = [None] * n
  sig: list[float | None] = [None] * n
  hist: list[float | None] = [None] * n
  if n >= MACD_FAST:
    ef[MACD_FAST - 1] = sum(closes[:MACD_FAST]) / MACD_FAST
    for i in range(MACD_FAST, n):
      ef[i] = closes[i] * MACD_K_FAST + ef[i - 1] * (1.0 - MACD_K_FAST)  # type: ignore[operator]
  if n >= MACD_SLOW:
    es[MACD_SLOW - 1] = sum(closes[:MACD_SLOW]) / MACD_SLOW
    line[MACD_SLOW - 1] = ef[MACD_SLOW - 1] - es[MACD_SLOW - 1]  # type: ignore[operator]
    for i in range(MACD_SLOW, n):
      es[i] = closes[i] * MACD_K_SLOW + es[i - 1] * (1.0 - MACD_K_SLOW)  # type: ignore[operator]
      line[i] = ef[i] - es[i]  # type: ignore[operator]
  sig_start = MACD_SLOW + MACD_SIGNAL - 2
  if n > sig_start:
    sig[sig_start] = sum(line[MACD_SLOW - 1 : sig_start + 1]) / MACD_SIGNAL  # type: ignore[arg-type]
    hist[sig_start] = line[sig_start] - sig[sig_start]  # type: ignore[operator]
    for i in range(sig_start + 1, n):
      sig[i] = line[i] * MACD_K_SIG + sig[i - 1] * (1.0 - MACD_K_SIG)  # type: ignore[operator]
      hist[i] = line[i] - sig[i]  # type: ignore[operator]

  tail_start = max(0, n - IND_TAIL_LEN)

  macd_starts = (sig_start, MACD_SLOW - 1, sig_start)
  macd_pre: list[object] = [0, 0, 0, None, None, None]
  for pair in range(3):
    prev_sign = 0
    prev_diff: float | None = None
    va = sig if pair == 2 else line
    vb = sig if pair == 0 else None
    for i in range(macd_starts[pair], tail_start):
      fa = va[i]
      fb = vb[i] if vb is not None else 0.0
      if fa is None or fb is None:
        continue
      d = fa - fb
      sign = 1 if d > 0 else (-1 if d < 0 else 0)
      if sign != 0:
        prev_sign = sign
        prev_diff = d
    macd_pre[pair] = prev_sign
    macd_pre[3 + pair] = prev_diff

  ma_pre = [0] * 10
  p_idx = 0
  for a in range(5):
    for b in range(a + 1, 5):
      if periods[a] != periods[b]:
        fast_i = a if periods[a] < periods[b] else b
        slow_i = b if fast_i == a else a
        vf, vs = ma_arrays[fast_i], ma_arrays[slow_i]
        prev_sign = 0
        for i in range(periods[slow_i] - 1, tail_start):
          fa, fb = vf[i], vs[i]
          if fa is None or fb is None:
            continue
          d = fa - fb
          sign = 1 if d > 0 else (-1 if d < 0 else 0)
          if sign != 0:
            prev_sign = sign
        ma_pre[p_idx] = prev_sign
      p_idx += 1

  tail = [
      [
          keys[i],
          closes[i],
          [ma_arrays[0][i], ma_arrays[1][i], ma_arrays[2][i], ma_arrays[3][i], ma_arrays[4][i]],
          line[i],
          sig[i],
          hist[i],
      ]
      for i in range(tail_start, n)
  ]

  ema_prev = (
      [ef[n - 2], es[n - 2], sig[n - 2]]
      if (n > MACD_SLOW + MACD_SIGNAL - 1 and ef[n - 2] is not None and es[n - 2] is not None and sig[n - 2] is not None)
      else None
  )

  snap: dict[str, object] = {
      "n": n,
      "lastKey": keys[n - 1],
      "lastClose": closes[n - 1],
      "prevClose": closes[n - 2] if n >= 2 else closes[n - 1],
      "maP": periods,
      "tail": tail,
      "macdPre": macd_pre,
      "maPre": ma_pre,
      "emaPrev": ema_prev,
      "maTailSums": ma_tail_sums,
  }
  if last_day:
    snap["lastDay"] = last_day
  return snap


def compute_monthly_trading_value(
    raw_daily_rows: list[list],
    cleaned: list[tuple[str, float]],
    sym: dict[str, object] | None,
) -> float:
  """Trailing 30-calendar-day trading value (close * volume, or USD volume for mcap/DEX.VOL)."""
  n = min(len(raw_daily_rows), len(cleaned))
  if n == 0:
    return 0.0
  try:
    last_dt = dt.date.fromisoformat(cleaned[n - 1][0][:10])
  except ValueError:
    return 0.0
  cutoff_iso = (last_dt - dt.timedelta(days=30)).isoformat()
  vol_is_usd = bool(sym and sym.get("kind") == "mcap")
  close_is_usd_vol = bool(sym and sym.get("id") == "DEX.VOL")
  total = 0.0
  for i in range(n - 1, -1, -1):
    d_iso, c = cleaned[i]
    if d_iso <= cutoff_iso:
      break
    row = raw_daily_rows[i]
    v = float(row[5]) if len(row) > 5 and row[5] is not None else 0.0
    if close_is_usd_vol:
      if math.isfinite(c) and c > 0:
        total += c
    elif vol_is_usd:
      if math.isfinite(v) and v > 0:
        total += v
    elif math.isfinite(c) and c > 0 and math.isfinite(v) and v > 0:
      total += c * v
  return total


def compute_daily_indicator_partial(
    sym: dict[str, object],
    raw_daily_rows: list[list],
    alt_fixes: list[list] | None = None,
    saved_ms: int | None = None,
) -> dict[str, object] | None:
  """Compute exact full-history MA & MACD across all 13 daily+ timeframes (1D..1Y)."""
  if not sym or not raw_daily_rows:
    return None
  cleaned = clean_daily_closes_for_indicators(raw_daily_rows, sym, alt_fixes)
  if not cleaned:
    return None
  last_day = cleaned[-1][0]
  tfs: dict[str, object] = {}
  for tf in DAILY_PLUS_TFS:
    keys: list[object] = []
    closes: list[float] = []
    for d_iso, c in cleaned:
      k = d_iso if tf == "1D" else bucket_key(d_iso, tf)
      if keys and keys[-1] == k:
        closes[-1] = c
      else:
        keys.append(k)
        closes.append(c)
    snap = compute_tf_indicator_snapshot(keys, closes, default_ma_periods(tf, sym), last_day)
    if snap:
      tfs[tf] = snap
  ts_ms = int(saved_ms if saved_ms is not None else time.time() * 1000)
  af_sz = len(alt_fixes) if isinstance(alt_fixes, list) else 0
  last_r = raw_daily_rows[-1]
  daily_sig = f"{len(raw_daily_rows)}|{raw_daily_rows[0][0]}|{last_r[0]}|{last_r[4]}|{af_sz}"
  ma_sig = "5d" if is_five_day_symbol(sym) else "7d"
  mtv = compute_monthly_trading_value(raw_daily_rows, cleaned, sym)
  return {
      "id": str(sym["id"]),
      "v": IND_CACHE_VERSION,
      "savedMs": ts_ms,
      "dailySig": daily_sig,
      "dMeta": {"anom": True, "ov": "", "div": "0", "ma": ma_sig, "savedMs": ts_ms},
      "mtv": mtv,
      "tfs": tfs,
  }


def compute_hourly_indicator_partial(
    sym: dict[str, object],
    raw_hourly_rows: list[list],
    saved_ms: int | None = None,
) -> dict[str, object] | None:
  """Compute exact full-history MA & MACD across all 7 hourly timeframes (1H..12H)."""
  if not sym or not raw_hourly_rows:
    return None
  tfs: dict[str, object] = {}
  for tf in HOURLY_TFS:
    _, step_h = TF_SPEC[tf]
    tf_sec = step_h * HOUR_SEC
    keys: list[object] = []
    closes: list[float] = []
    for r in raw_hourly_rows:
      ts = int(r[0])
      c = float(r[4])
      b_ts = (ts // tf_sec) * tf_sec
      if keys and keys[-1] == b_ts:
        closes[-1] = c
      else:
        keys.append(b_ts)
        closes.append(c)
    snap = compute_tf_indicator_snapshot(keys, closes, default_ma_periods(tf, sym), "")
    if snap:
      tfs[tf] = snap
  ts_ms = int(saved_ms if saved_ms is not None else time.time() * 1000)
  last_r = raw_hourly_rows[-1]
  hourly_sig = f"{len(raw_hourly_rows)}|{raw_hourly_rows[0][0]}|{last_r[0]}|{last_r[4]}"
  return {
      "id": str(sym["id"]),
      "v": IND_CACHE_VERSION,
      "savedMs": ts_ms,
      "hourlySig": hourly_sig,
      "hMeta": {"div": "0", "ma": "hr", "savedMs": ts_ms},
      "tfs": tfs,
  }
