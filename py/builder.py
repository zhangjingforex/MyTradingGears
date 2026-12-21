"""Modular single-file HTML builder for MyTradingGears (stdlib-only Python 3).

Assembles:
  - src/html/*.html (shell + partials via <!--__INCLUDE:name.html__-->)
  - src/css/*.css (ordered stylesheets)
  - src/js/manifest.json -> src/js/**/*.js (ordered JS modules inside one IIFE)
  - Lazy <script type="application/json|text/plain"> embedded data blocks
    (crypto_indices_daily.csv, crypto_benchmarks_daily.csv,
     us_stocks_list.csv, hk_cn_stocks_list.csv)
  - Shared PERSISTED_STATE_KEYS from py/state_schema.py

Output is a single zero-dependency standalone market_charts.html runnable
directly from file:// on any Chromium browser (including Chromebooks).
"""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
import re
import webbrowser

from py.guide_builder import build_user_guide_html
from py.io_utils import write_text_atomic
from py.state_schema import (
    INDEX_BASE_COLUMNS,
    INDEX_EXTRA_COLUMNS,
    INDEX_OHLC_COLUMNS,
    PERSISTED_STATE_KEYS,
    VALID_SIGNALS,
    VALID_TIMEFRAMES,
)

BASE_DIR = Path(__file__).resolve().parent.parent
SRC_DIR = BASE_DIR / "src"
HTML_DIR = SRC_DIR / "html"
CSS_DIR = SRC_DIR / "css"
JS_DIR = SRC_DIR / "js"
JS_MANIFEST = JS_DIR / "manifest.json"

DEFAULT_INDICES = BASE_DIR / "crypto_indices_daily.csv"
DEFAULT_BENCHMARKS = BASE_DIR / "crypto_benchmarks_daily.csv"
DEFAULT_STOCKS = BASE_DIR / "us_stocks_list.csv"
DEFAULT_HKCN_STOCKS = BASE_DIR / "hk_cn_stocks_list.csv"
DEFAULT_OUTPUT = BASE_DIR / "market_charts.html"

_INCLUDE_RE = re.compile(r"<!--__INCLUDE:([A-Za-z0-9_.\-/]+)__-->")
_LEFTOVER_TOKEN_RE = re.compile(r"__[A-Z0-9_]+(?:_JSON|_TEXT|_BUNDLE)__")


def _safe_script_text(text: str) -> str:
  """Escape </script> closing sequences inside inline <script> data blocks."""
  return text.replace("</", "<\\/")


def _safe_json(obj: object) -> str:
  return (
      json.dumps(obj, separators=(",", ":"))
      .replace("</", "<\\/")
      .replace("\u2028", "\\u2028")
      .replace("\u2029", "\\u2029")
  )


def load_indices(path: Path) -> list[list]:
  if not path.is_file():
    return []
  rows: list[list] = []
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if not reader.fieldnames or not all(c in reader.fieldnames for c in INDEX_BASE_COLUMNS):
      raise ValueError(
          f"Expected columns {list(INDEX_BASE_COLUMNS)} in {path}, "
          f"found {reader.fieldnames}"
      )
    has_ohlc = all(c in reader.fieldnames for c in INDEX_OHLC_COLUMNS)
    has_extra = has_ohlc and all(c in reader.fieldnames for c in INDEX_EXTRA_COLUMNS)
    for row in reader:
      entry = [
          row["date"],
          round(float(row["total_usd"]) / 1e9, 4),
          round(float(row["alt_usd"]) / 1e9, 4),
          round(float(row["btc_dom"]), 4),
          round(float(row["eth_dom"]), 4),
          round(float(row["total_vol_usd"]) / 1e9, 4),
          round(float(row["alt_vol_usd"]) / 1e9, 4),
          round(float(row["stable_usd"]) / 1e9, 4),
      ]
      if has_ohlc:
        entry.extend([
            round(float(row["total_o"]) / 1e9, 4),
            round(float(row["total_h"]) / 1e9, 4),
            round(float(row["total_l"]) / 1e9, 4),
            round(float(row["alt_o"]) / 1e9, 4),
            round(float(row["alt_h"]) / 1e9, 4),
            round(float(row["alt_l"]) / 1e9, 4),
            round(float(row["t3_o"]) / 1e9, 4),
            round(float(row["t3_h"]) / 1e9, 4),
            round(float(row["t3_l"]) / 1e9, 4),
            round(float(row["t3_usd"]) / 1e9, 4),
            round(float(row["btc_dom_o"]), 4),
            round(float(row["btc_dom_h"]), 4),
            round(float(row["btc_dom_l"]), 4),
            round(float(row["eth_dom_o"]), 4),
            round(float(row["eth_dom_h"]), 4),
            round(float(row["eth_dom_l"]), 4),
        ])
      if has_extra:
        entry.extend([
            round(float(row["usdt_usd"]) / 1e9, 4),
            round(float(row["usdc_usd"]) / 1e9, 4),
            round(float(row["others_usd"]) / 1e9, 4),
            round(float(row["sol_dom"]), 4),
            round(float(row["bnb_dom"]), 4),
            round(float(row["xrp_dom"]), 4),
            round(float(row["doge_dom"]), 4),
            round(float(row["trx_dom"]), 4),
            round(float(row["ada_dom"]), 4),
            round(float(row["link_dom"]), 4),
            round(float(row["avax_dom"]), 4),
            round(float(row["ltc_dom"]), 4),
            round(float(row["bch_dom"]), 4),
            round(float(row["sui_dom"]), 4),
            round(float(row["shib_dom"]), 4),
        ])
      rows.append(entry)
  rows.sort(key=lambda r: r[0])
  return rows


def load_benchmarks(path: Path) -> list[list]:
  if not path.is_file():
    return []
  rows: list[list] = []
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if not reader.fieldnames or "date" not in reader.fieldnames:
      return []
    for row in reader:
      d = (row.get("date") or "").strip()
      if len(d) != 10:
        continue

      def _opt(key: str, dec: int):
        raw = (row.get(key) or "").strip()
        if not raw:
          return None
        try:
          return round(float(raw), dec)
        except ValueError:
          return None

      a_v = _opt("altseason", 1)
      c1_v = _opt("cmc100", 2)
      c2_v = _opt("cmc20", 2)
      if a_v is not None or c1_v is not None or c2_v is not None:
        rows.append([d, a_v, c1_v, c2_v])
  rows.sort(key=lambda r: r[0])
  return rows


def load_stocks_packed(path: Path) -> tuple[str, int]:
  if not path.is_file():
    return "", 0
  lines: list[str] = []
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if not reader.fieldnames or "symbol" not in reader.fieldnames:
      raise ValueError(f"Expected 'symbol' column in {path}, found {reader.fieldnames}")
    for row in reader:
      sym = (row.get("symbol") or "").strip().upper().replace("|", "")
      name = (row.get("name") or "").strip().replace("|", " ").replace("\n", " ").replace("\r", " ")
      exch = (row.get("exchange") or "US").strip().upper().replace("|", "")
      if sym:
        lines.append(f"{sym}|{name}|{exch}")
  return "\n".join(lines), len(lines)


def load_hkcn_stocks_packed(path: Path) -> tuple[str, int]:
  if not path.is_file():
    return "", 0
  lines: list[str] = []
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if not reader.fieldnames or "symbol" not in reader.fieldnames:
      raise ValueError(f"Expected 'symbol' column in {path}, found {reader.fieldnames}")
    for row in reader:
      sym = (row.get("symbol") or "").strip().upper().replace("|", "")
      name = (row.get("name") or "").strip().replace("|", " ").replace("\n", " ").replace("\r", " ")
      exch = (row.get("exchange") or "HK").strip().upper().replace("|", "")
      cur = (row.get("currency") or "").strip().upper().replace("|", "")
      etf = (row.get("etf") or "").strip().upper()
      if sym:
        lines.append(f"{sym}|{name}|{exch}|{cur}|Y" if etf == "Y" else f"{sym}|{name}|{exch}|{cur}")
  return "\n".join(lines), len(lines)


def assemble_css(css_dir: Path = CSS_DIR) -> str:
  files = sorted(p for p in css_dir.glob("*.css") if p.is_file())
  if not files:
    raise FileNotFoundError(f"No CSS partials found in {css_dir}")
  parts = [f"/* === {p.name} === */\n" + p.read_text(encoding="utf-8").rstrip() for p in files]
  return "\n\n".join(parts) + "\n"


def load_js_manifest(manifest_path: Path = JS_MANIFEST) -> list[str]:
  raw = json.loads(manifest_path.read_text(encoding="utf-8"))
  if not isinstance(raw, list) or not all(isinstance(x, str) for x in raw):
    raise ValueError(f"Invalid JS manifest: {manifest_path}")
  return raw


def assemble_js(js_dir: Path = JS_DIR, manifest_path: Path = JS_MANIFEST) -> str:
  rel_paths = load_js_manifest(manifest_path)
  chunks: list[str] = ["(() => {\n  \"use strict\";\n"]
  for rel in rel_paths:
    p = js_dir / rel
    if not p.is_file():
      raise FileNotFoundError(f"Missing JS module listed in manifest: {p}")
    body = p.read_text(encoding="utf-8").rstrip()
    chunks.append(f"// === {rel} ===\n{body}\n")
  chunks.append("})();\n")
  return "\n".join(chunks)


def assemble_html_shell(html_dir: Path = HTML_DIR) -> str:
  shell_path = html_dir / "shell.html"
  if not shell_path.is_file():
    raise FileNotFoundError(f"Missing HTML shell template: {shell_path}")
  shell = shell_path.read_text(encoding="utf-8")

  def _replace_inc(m: re.Match[str]) -> str:
    inc_path = html_dir / m.group(1)
    if not inc_path.is_file():
      raise FileNotFoundError(f"Missing HTML partial: {inc_path}")
    return inc_path.read_text(encoding="utf-8").rstrip()

  return _INCLUDE_RE.sub(_replace_inc, shell)


def build_html(
    *,
    indices_path: Path = DEFAULT_INDICES,
    benchmarks_path: Path = DEFAULT_BENCHMARKS,
    stocks_path: Path = DEFAULT_STOCKS,
    hkcn_stocks_path: Path = DEFAULT_HKCN_STOCKS,
    default_symbol: str = "BTC-USD",
    default_timeframe: str = "1D",
    default_scale: str = "log",
    default_signal: str = "off",
) -> tuple[str, dict[str, object]]:
  indices = load_indices(indices_path)
  benchmarks = load_benchmarks(benchmarks_path)
  stocks_packed, stocks_count = load_stocks_packed(stocks_path)
  hkcn_packed, hkcn_count = load_hkcn_stocks_packed(hkcn_stocks_path)

  shell = assemble_html_shell()
  css_bundle = assemble_css()
  js_bundle = assemble_js()

  indices_json = _safe_json(indices)
  benchmarks_json = _safe_json(benchmarks)
  persisted_keys_json = _safe_json(list(PERSISTED_STATE_KEYS))

  js_rendered = (
      js_bundle
      .replace("__PERSISTED_KEYS_JSON__", persisted_keys_json)
      .replace("__DEFAULT_SYMBOL_JSON__", _safe_json(default_symbol))
      .replace("__DEFAULT_TIMEFRAME_JSON__", _safe_json(default_timeframe))
      .replace("__DEFAULT_SCALE_JSON__", _safe_json(default_scale))
      .replace("__DEFAULT_SIGNAL_JSON__", _safe_json(default_signal))
  )

  html = (
      shell
      .replace("__CSS_BUNDLE__", css_bundle)
      .replace("__INDICES_JSON__", indices_json)
      .replace("__BENCHMARKS_JSON__", benchmarks_json)
      .replace("__STOCKS_RAW_TEXT__", _safe_script_text(stocks_packed))
      .replace("__HKCN_STOCKS_RAW_TEXT__", _safe_script_text(hkcn_packed))
      .replace("__JS_BUNDLE__", js_rendered)
  )

  leftovers = _LEFTOVER_TOKEN_RE.findall(html)
  if leftovers:
    raise RuntimeError(f"Unreplaced build placeholder(s): {sorted(set(leftovers))}")

  meta = {
      "indices_count": len(indices),
      "indices_first": indices[0][0] if indices else None,
      "indices_last": indices[-1][0] if indices else None,
      "benchmarks_count": len(benchmarks),
      "stocks_count": stocks_count,
      "hkcn_count": hkcn_count,
  }
  return html, meta


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  parser = argparse.ArgumentParser(
      description="Build a multi-asset candlestick chart (crypto, stocks, forex, futures, indices) as a standalone HTML file."
  )
  parser.add_argument("--indices", type=Path, default=DEFAULT_INDICES, help=f"Optional crypto indices daily CSV path (default: {DEFAULT_INDICES})")
  parser.add_argument("--benchmarks", type=Path, default=DEFAULT_BENCHMARKS, help=f"Optional crypto benchmarks daily CSV path (default: {DEFAULT_BENCHMARKS})")
  parser.add_argument("--stocks", type=Path, default=DEFAULT_STOCKS, help=f"Optional US stocks/ETFs CSV path (default: {DEFAULT_STOCKS})")
  parser.add_argument("--hkcn-stocks", type=Path, default=DEFAULT_HKCN_STOCKS, help=f"Optional HK/CN stocks/ETFs CSV path (default: {DEFAULT_HKCN_STOCKS})")
  parser.add_argument("-s", "--symbol", dest="default_symbol", default="BTC-USD", help="Initial symbol or index (default: BTC-USD).")
  parser.add_argument("-o", "--output", type=Path, default=DEFAULT_OUTPUT, help=f"Output HTML path (default: {DEFAULT_OUTPUT})")
  parser.add_argument("-t", "--timeframe", dest="default_timeframe", choices=VALID_TIMEFRAMES, default="1D", help="Initial candle timeframe (default: 1D).")
  parser.add_argument("--scale", dest="default_scale", choices=("linear", "log"), default="log", help="Initial price axis scale (default: log).")
  parser.add_argument("--signal", dest="default_signal", choices=VALID_SIGNALS, default="off", help="Initial 1D strategy signal overlay (default: off).")
  parser.add_argument("--open", action="store_true", help="Open the generated chart in the default web browser.")
  return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  html, meta = build_html(
      indices_path=args.indices,
      benchmarks_path=args.benchmarks,
      stocks_path=args.stocks,
      hkcn_stocks_path=args.hkcn_stocks,
      default_symbol=args.default_symbol,
      default_timeframe=args.default_timeframe,
      default_scale=args.default_scale,
      default_signal=args.default_signal,
  )
  write_text_atomic(args.output, html, mode=0o644)
  guide_out = build_user_guide_html()
  parts = []
  if meta["indices_count"]:
    parts.append(f"{meta['indices_count']} crypto index days ({meta['indices_first']}..{meta['indices_last']})")
  if meta["benchmarks_count"]:
    parts.append(f"{meta['benchmarks_count']} crypto benchmark days")
  if meta["stocks_count"]:
    parts.append(f"{meta['stocks_count']} US stocks/ETFs")
  if meta["hkcn_count"]:
    parts.append(f"{meta['hkcn_count']} HK/CN stocks/ETFs")
  summary = ", ".join(parts) if parts else "no embedded CSVs"
  print(
      f"Wrote {args.output} ({summary}; initial: "
      f"{args.default_symbol} {args.default_timeframe} {args.default_scale})."
  )
  if args.open:
    webbrowser.open(args.output.resolve().as_uri())
  return 0
