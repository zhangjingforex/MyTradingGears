"""Shared technical indicators & zero-look-ahead daily strategy evaluation.

Matches the exact indicator formulas in src/js/02-engine/indicators.js and
src/js/02-engine/signals.js (Monday-anchored completed 1W UTC bars, 1D SMA,
SMA-seeded EMA MACD), including the fix that treats an in-progress live Sunday
candle as forming rather than a completed Mon-Sun week.
"""

from __future__ import annotations

import datetime as dt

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
