#!/usr/bin/env python3
"""Daily crypto strategy signal & alert CLI (stdlib-only Python 3).

Works for any USD crypto spot pair (e.g. BTC-USD, ETH-USD, SOL-USD, XRP-USD,
DOGE-USD) using the shared multi-source fetcher in update_crypto_data.py
(Coinbase Exchange with automatic Bitstamp/Kraken failover).

Evaluates three daily-close strategies plus an informational Dip Watch alert
using the exact indicator formulas from build_market_charts.py (Monday-anchored
completed 1W UTC bars, 1D SMA, and SMA-seeded EMA MACD), with zero look-ahead:

  hybrid  (default) Regime-Asymmetric SAR (Long/Short, no stops):
            Macro bull = completed 1W MACD(12,26,9) > Signal AND 1D Close > MA(182).
            If macro bull -> LONG (+1).
            Else -> 1D MACD(5,13,5) > Signal ? LONG (+1) : SHORT (-1).

  r2      Contrarian-with-1W-Trend SAR (Long/Short, no stops):
            Completed 1W MACD > Signal AND 1D MACD(12,26,9) crosses BELOW Signal -> LONG (+1).
            Completed 1W MACD < Signal AND 1D MACD(12,26,9) crosses ABOVE Signal -> SHORT (-1).
            Otherwise hold prior position.

  s8c     Core Swing (Long-Only / Cash):
            Completed 1W MACD > Signal AND 1D Close > MA(182) AND 1D MACD(12,26,9) > 0 -> LONG (+1).
            Else -> CASH (0).

  dip     Informational Dip Watch (always shown alongside the chosen strategy):
            Completed 1W MACD > Signal > 0 (Q1) AND 1D MACD(12,26,9) crosses BELOW Signal.
            Also flags extreme volume spikes (Vol > 2.0 * Vol MA(20)).

Intended to run once daily just after 00:00 UTC (e.g. cron at 00:02 UTC).
Research/alerting tool only — does not execute orders and is not financial advice.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from update_crypto_data import (
    EARLIEST_DATE,
    fetch_spot_daily_candles,
    normalize_pair,
    update_spot_pair,
)

STRATEGIES = ("hybrid", "r2", "s8c")
STRATEGY_NAMES = {
    "hybrid": "Hybrid M(5,13,5) SAR",
    "r2": "R2 Contrarian SAR",
    "s8c": "S8c Long-Only",
}


def utc_today() -> dt.date:
  return dt.datetime.now(dt.timezone.utc).date()


def load_csv(path: Path) -> list[tuple[dt.date, float, float, float, float, float]]:
  rows: list[tuple[dt.date, float, float, float, float, float]] = []
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    for r in reader:
      rows.append((
          dt.date.fromisoformat(r["date"]),
          float(r["open"]),
          float(r["high"]),
          float(r["low"]),
          float(r["close"]),
          float(r["volume"]),
      ))
  rows.sort(key=lambda x: x[0])
  return rows


def sync_in_memory(
    pair: str,
    rows: list[tuple[dt.date, float, float, float, float, float]],
    include_today: bool,
    lookback_days: int,
) -> tuple[list[tuple[dt.date, float, float, float, float, float]], int, str]:
  today = utc_today()
  target_end = today if include_today else today - dt.timedelta(days=1)
  by_date = {r[0]: r for r in rows}
  if rows:
    start = rows[-1][0] - dt.timedelta(days=1)
  else:
    start = max(EARLIEST_DATE, target_end - dt.timedelta(days=lookback_days))
  if start > target_end:
    return [r for r in rows if r[0] <= target_end], 0, "local CSV"

  fetched, _, src = fetch_spot_daily_candles(pair, start, target_end, delay=0.15)
  added_or_updated = 0
  for d_iso, item in fetched.items():
    d = dt.date.fromisoformat(d_iso)
    if d > target_end:
      continue
    rec = (
        d,
        float(item["open"]),
        float(item["high"]),
        float(item["low"]),
        float(item["close"]),
        max(0.0, float(item["volume"])),
    )
    if by_date.get(d) != rec:
      added_or_updated += 1
    by_date[d] = rec

  merged = [by_date[d] for d in sorted(by_date) if d <= target_end]
  return merged, added_or_updated, src


def sma(values: list[float], period: int) -> list[float | None]:
  n = len(values)
  out: list[float | None] = [None] * n
  if n < period:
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
  """SMA-seeded EMA MACD matching build_market_charts.py."""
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
    dates: list[dt.date], closes: list[float]
) -> tuple[list[float | None], list[float | None], list[dt.date | None]]:
  """Return (w_line, w_sig, w_end_date) for the latest completed Mon-Sun UTC week <= day i."""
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
    cw = w if d.weekday() == 6 else w - 1
    if cw >= 0:
      out_l[i] = wl_c[cw]
      out_s[i] = ws_c[cw]
      out_d[i] = wk_ends[cw]
  return out_l, out_s, out_d


def compute_all_indicators(
    rows: list[tuple[dt.date, float, float, float, float, float]]
) -> dict:
  dates = [r[0] for r in rows]
  opens = [r[1] for r in rows]
  closes = [r[4] for r in rows]
  vols = [r[5] for r in rows]
  m12_l, m12_s, m12_h = compute_macd(closes, 12, 26, 9)
  m5_l, m5_s, m5_h = compute_macd(closes, 5, 13, 5)
  m12_bull, m12_bear = find_crosses(m12_l, m12_s)
  w_l, w_s, w_end = compute_completed_weekly_macd(dates, closes)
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
        prev_hold_days = i - entry_idx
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


def evaluate_alerts(ind: dict, i: int) -> dict:
  wl, ws = ind["w_l"][i], ind["w_s"][i]
  dip_watch = bool(
      wl is not None
      and ws is not None
      and wl > 0
      and ws > 0
      and wl > ws
      and ind["m12_bear"][i]
  )
  vol20 = ind["vol20"][i]
  vol_spike_up = bool(
      vol20 is not None
      and vol20 > 0
      and ind["vols"][i] > 2.0 * vol20
      and ind["closes"][i] > ind["opens"][i]
  )
  vol_spike_down = bool(
      vol20 is not None
      and vol20 > 0
      and ind["vols"][i] > 2.0 * vol20
      and ind["closes"][i] < ind["opens"][i]
  )
  return {
      "dip_watch": dip_watch,
      "vol_spike_up": vol_spike_up,
      "vol_spike_down": vol_spike_down,
  }


def build_summary(ind: dict, name: str, i: int, history: int) -> dict:
  positions, events = evaluate_strategy(ind, name)
  cur_pos = positions[i]
  prev_pos = positions[i - 1] if i > 0 else 0
  act = action_label(prev_pos, cur_pos)
  changed = cur_pos != prev_pos
  past_events = [e for e in events if e["idx"] <= i]
  last_ev = past_events[-1] if past_events else None
  days_in_pos = (i - last_ev["idx"]) if last_ev is not None else 0
  unrealized_pct: float | None = None
  if cur_pos != 0 and last_ev is not None and last_ev["price"] > 0:
    unrealized_pct = cur_pos * (ind["closes"][i] / last_ev["price"] - 1.0) * 100.0
  return {
      "strategy": name,
      "label": STRATEGY_NAMES[name],
      "position": pos_label(cur_pos),
      "pos_code": cur_pos,
      "prev_position": pos_label(prev_pos),
      "action": act,
      "changed": changed,
      "since_date": last_ev["date"] if last_ev else None,
      "entry_price": last_ev["price"] if (last_ev and cur_pos != 0) else None,
      "days_in_position": days_in_pos,
      "unrealized_pct": unrealized_pct,
      "recent_events": past_events[-history:] if history > 0 else [],
  }


def _price_decimals(ref: float) -> int:
  av = abs(ref)
  if av >= 100:
    return 2
  if av >= 1:
    return 3
  if av >= 0.01:
    return 4
  return 6


def _fmt_price(x: float | None, ref: float | None = None) -> str:
  if x is None:
    return "n/a"
  dec = _price_decimals(ref if ref is not None else x)
  return f"${x:,.{dec}f}"


def _fmt_num(x: float | None, decimals: int = 2, signed: bool = False) -> str:
  if x is None:
    return "n/a"
  fmt = f"{{:{'+' if signed else ''},.{decimals}f}}"
  return fmt.format(x)


def format_report(
    pair: str,
    source: str,
    ind: dict,
    i: int,
    is_forming: bool,
    summaries: list[dict],
    alerts: dict,
) -> str:
  base = pair.split("-")[0]
  label = pair.replace("-", "/")
  d = ind["dates"][i]
  cl = ind["closes"][i]
  prev_cl = ind["closes"][i - 1] if i > 0 else ind["opens"][i]
  day_pct = (cl / prev_cl - 1.0) * 100.0 if prev_cl > 0 else 0.0
  wl, ws, wend = ind["w_l"][i], ind["w_s"][i], ind["w_end"][i]
  ma182 = ind["ma182"][i]
  ma_gap = ((cl / ma182 - 1.0) * 100.0) if (ma182 and ma182 > 0) else None
  vol = ind["vols"][i]
  vol3 = ind["vol3"][i]
  vol20 = ind["vol20"][i]
  macro_bull = bool(wl is not None and ws is not None and ma182 is not None and wl > ws and cl > ma182)
  macd_dec = 0 if cl >= 5000 else (2 if cl >= 10 else 4)

  lines = [
      f"{label} Daily Signal — {d.isoformat()} ({d.strftime('%a')}) UTC "
      f"[{'LIVE FORMING' if is_forming else 'COMPLETED'} · {source}]",
      f"Close: {_fmt_price(cl)} ({day_pct:+.2f}% vs prior day)  |  "
      f"Macro regime: {'BULL' if macro_bull else 'NON-BULL'}",
      f"  1W completed ({wend.isoformat() if wend else 'n/a'}): "
      f"MACD {_fmt_num(wl, macd_dec, True)}  Signal {_fmt_num(ws, macd_dec, True)}  "
      f"({'M>S' if (wl is not None and ws is not None and wl > ws) else 'M<=S'})",
      f"  1D trend:     Close {_fmt_price(cl)} vs MA(182) {_fmt_price(ma182, cl)} "
      f"({_fmt_num(ma_gap, 1, True)}%)",
      f"  1D MACD(12,26,9): {_fmt_num(ind['m12_l'][i], macd_dec, True)}  "
      f"Sig {_fmt_num(ind['m12_s'][i], macd_dec, True)}  "
      f"Hist {_fmt_num(ind['m12_h'][i], macd_dec, True)}"
      + ("  [CROSS UP]" if ind["m12_bull"][i] else "  [CROSS DOWN]" if ind["m12_bear"][i] else ""),
      f"  1D MACD(5,13,5):  {_fmt_num(ind['m5_l'][i], macd_dec, True)}  "
      f"Sig {_fmt_num(ind['m5_s'][i], macd_dec, True)}  "
      f"Hist {_fmt_num(ind['m5_h'][i], macd_dec, True)}",
      f"  1D Volume:    {vol:,.2f} {base}  (MA3 {_fmt_num(vol3)}, MA20 {_fmt_num(vol20)})",
      "",
  ]

  for s in summaries:
    banner = f"  >>> ACTION: {s['action']} <<<" if s["changed"] else "  (HOLD)"
    since = ""
    if s["since_date"]:
      if s["pos_code"] != 0 and s["entry_price"] is not None:
        since = (
            f"since {s['since_date']} @ {_fmt_price(s['entry_price'], cl)} "
            f"({s['days_in_position']}d, {_fmt_num(s['unrealized_pct'], 2, True)}%)"
        )
      else:
        since = f"since {s['since_date']} ({s['days_in_position']}d)"
    lines.append(f"[{s['label']}]  Position: {s['position']:<5}{banner}")
    if since:
      lines.append(f"  {since}")
    if s["recent_events"]:
      lines.append("  Recent signals:")
      for ev in reversed(s["recent_events"]):
        pnl = ""
        if ev["prev_pnl_pct"] is not None:
          pnl = f"  (closed prev: {ev['prev_pnl_pct']:+.2f}%, {ev['prev_hold_days']}d)"
        lines.append(
            f"    {ev['date']}  {ev['action']:<20} @ {_fmt_price(ev['price'], cl)}{pnl}"
        )
    lines.append("")

  alert_msgs = []
  if alerts["dip_watch"]:
    alert_msgs.append(
        "DIP WATCH: 1W completed MACD > Signal > 0 (Q1) AND 1D MACD(12,26,9) crossed BELOW Signal."
    )
  if alerts["vol_spike_up"]:
    alert_msgs.append(
        "VOL CAUTION: Green candle volume > 2.0x Vol MA(20) (historically weak next-day returns)."
    )
  if alerts["vol_spike_down"]:
    alert_msgs.append(
        "VOL SPIKE: Red candle volume > 2.0x Vol MA(20) (high-volume selloff/capitulation)."
    )
  if alert_msgs:
    lines.append("Alerts:")
    for msg in alert_msgs:
      lines.append(f"  * {msg}")
  else:
    lines.append("Alerts: none (no Dip Watch or >2x volume spike).")

  return "\n".join(lines)


def send_desktop_notification(title: str, body: str) -> None:
  binary = shutil.which("notify-send")
  if not binary:
    return
  try:
    subprocess.run([binary, title, body], check=False, timeout=5)
  except OSError:
    pass


def write_state_atomic(path: Path, payload: dict) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
  try:
    with os.fdopen(fd, "w", encoding="utf-8") as f:
      json.dump(payload, f, indent=2, sort_keys=True)
      f.write("\n")
    os.replace(tmp, path)
  except BaseException:
    if os.path.exists(tmp):
      os.unlink(tmp)
    raise


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  p = argparse.ArgumentParser(
      description="Daily crypto spot strategy signal & alert CLI (any USD pair)."
  )
  p.add_argument(
      "-p", "--symbol", dest="symbols", nargs="+", default=["BTC-USD"],
      help="Crypto pair(s) to evaluate (e.g. BTC-USD ETH-USD SOL-USD; default: BTC-USD).",
  )
  p.add_argument(
      "-i", "--input", type=Path, default=None,
      help="Optional local daily CSV path (single symbol only). If omitted, fetches directly from exchange APIs.",
  )
  p.add_argument(
      "-s", "--strategy", choices=STRATEGIES + ("all",), default="hybrid",
      help="Strategy to report (default: hybrid).",
  )
  p.add_argument(
      "--lookback-days", type=int, default=600,
      help="Days of daily history to fetch when no local CSV is given (default: 600, enough to warm up 1W MACD & MA182).",
  )
  p.add_argument(
      "--no-sync", action="store_true",
      help="Use local --input CSV only without fetching new bars from exchange APIs.",
  )
  p.add_argument(
      "--update-csv", action="store_true",
      help="Persist new completed UTC bars to --input via update_crypto_data.py before evaluating.",
  )
  p.add_argument(
      "--include-today", action="store_true",
      help="Include today's in-progress UTC candle (for live preview only).",
  )
  p.add_argument(
      "--date", type=str, default=None,
      help="Evaluate as of a specific historical YYYY-MM-DD date.",
  )
  p.add_argument(
      "--history", type=int, default=5,
      help="Number of recent signal transitions to display (default: 5).",
  )
  p.add_argument(
      "--only-on-change", action="store_true",
      help="Print output only when a strategy position changes or Dip Watch fires.",
  )
  p.add_argument(
      "--exit-code-on-change", action="store_true",
      help="Exit with code 2 when a strategy position changes or Dip Watch fires.",
  )
  p.add_argument(
      "--notify", action="store_true",
      help="Send a desktop notification (via notify-send) when an action/alert fires.",
  )
  p.add_argument(
      "--state-file", type=Path, default=None,
      help="Optional JSON file to deduplicate repeated cron alerts per symbol/bar.",
  )
  p.add_argument(
      "--json", dest="as_json", action="store_true",
      help="Output machine-readable JSON.",
  )
  return p.parse_args(argv)


def evaluate_pair(pair: str, args: argparse.Namespace, state_map: dict) -> tuple[dict | None, str | None, bool]:
  if args.update_csv and args.input is not None:
    update_spot_pair(pair, args.input, include_today=args.include_today)

  rows: list[tuple[dt.date, float, float, float, float, float]] = []
  source = "local CSV"
  if args.input is not None:
    if not args.input.exists():
      raise RuntimeError(f"CSV not found: {args.input}")
    rows = load_csv(args.input)

  if not args.no_sync and (args.date is None or not rows):
    try:
      rows, _, source = sync_in_memory(
          pair,
          rows,
          include_today=args.include_today,
          lookback_days=max(400, args.lookback_days),
      )
    except RuntimeError as exc:
      if not rows:
        raise
      print(f"Warning ({pair}): sync failed ({exc}); falling back to local CSV.", file=sys.stderr)

  if not rows:
    raise RuntimeError(f"No candle rows available for {pair}.")

  if args.date is not None:
    target = dt.date.fromisoformat(args.date)
    rows = [r for r in rows if r[0] <= target]
    if not rows:
      raise RuntimeError(f"No rows for {pair} on or before {target}.")

  ind = compute_all_indicators(rows)
  i = len(rows) - 1
  is_forming = rows[i][0] == utc_today()
  chosen = list(STRATEGIES) if args.strategy == "all" else [args.strategy]
  summaries = [build_summary(ind, name, i, args.history) for name in chosen]
  alerts = evaluate_alerts(ind, i)

  triggered = any(s["changed"] for s in summaries) or alerts["dip_watch"]
  sig_key = {
      "date": rows[i][0].isoformat(),
      "actions": {s["strategy"]: s["action"] for s in summaries},
      "dip_watch": alerts["dip_watch"],
  }
  already_alerted = state_map.get(pair) == sig_key
  if not is_forming:
    state_map[pair] = sig_key

  effective_trigger = triggered and not already_alerted
  if args.only_on_change and not effective_trigger:
    return None, None, False

  payload = {
      "symbol": pair,
      "source": source,
      "date": rows[i][0].isoformat(),
      "is_forming": is_forming,
      "close": ind["closes"][i],
      "volume": ind["vols"][i],
      "indicators": {
          "w1_end_date": ind["w_end"][i].isoformat() if ind["w_end"][i] else None,
          "w1_macd": ind["w_l"][i],
          "w1_signal": ind["w_s"][i],
          "d1_ma182": ind["ma182"][i],
          "d1_macd_12_26_9": ind["m12_l"][i],
          "d1_signal_12_26_9": ind["m12_s"][i],
          "d1_macd_5_13_5": ind["m5_l"][i],
          "d1_signal_5_13_5": ind["m5_s"][i],
          "d1_vol_ma3": ind["vol3"][i],
          "d1_vol_ma20": ind["vol20"][i],
      },
      "strategies": summaries,
      "alerts": alerts,
      "triggered": effective_trigger,
  }
  report = format_report(pair, source, ind, i, is_forming, summaries, alerts)

  if args.notify and effective_trigger:
    parts = [f"{s['strategy'].upper()}: {s['action']}" for s in summaries if s["changed"]]
    if alerts["dip_watch"]:
      parts.append("DIP WATCH")
    send_desktop_notification(
        f"{pair.replace('-', '/')} Signal ({rows[i][0].isoformat()})",
        f"{_fmt_price(ind['closes'][i])} — " + " | ".join(parts),
    )

  return payload, report, effective_trigger


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  pairs: list[str] = []
  for raw in args.symbols:
    for tok in raw.split(","):
      tok = tok.strip()
      if tok:
        p = normalize_pair(tok)
        if p not in pairs:
          pairs.append(p)
  if not pairs:
    pairs = ["BTC-USD"]
  if args.input is not None and len(pairs) > 1:
    print("Error: --input can only be used with a single --symbol.", file=sys.stderr)
    return 1

  state_map: dict = {}
  if args.state_file is not None and args.state_file.exists():
    try:
      loaded = json.loads(args.state_file.read_text(encoding="utf-8"))
      if isinstance(loaded, dict):
        state_map = loaded
    except (OSError, ValueError):
      state_map = {}

  payloads: list[dict] = []
  reports: list[str] = []
  any_trigger = False
  for pair in pairs:
    try:
      payload, report, trig = evaluate_pair(pair, args, state_map)
    except RuntimeError as exc:
      print(f"Error ({pair}): {exc}", file=sys.stderr)
      return 1
    if payload is not None:
      payloads.append(payload)
    if report is not None:
      reports.append(report)
    if trig:
      any_trigger = True

  if args.state_file is not None:
    write_state_atomic(args.state_file, state_map)

  if args.as_json:
    if payloads:
      print(json.dumps(payloads[0] if len(pairs) == 1 else payloads, indent=2))
  elif reports:
    print(("\n" + ("-" * 72) + "\n").join(reports))

  if args.exit_code_on_change and any_trigger:
    return 2
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
