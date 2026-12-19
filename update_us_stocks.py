#!/usr/bin/env python3
"""Download the full US-listed stock & ETF ticker directory from NASDAQ Trader.

Combines nasdaqlisted.txt (NASDAQ) and otherlisted.txt (NYSE, NYSE Arca,
Cboe BZX, NYSE American, IEX, etc.), excludes test issues, normalizes preferred
share symbols for CNBC ('$' -> '.', matching BRK.B / BAC.L), cleans noisy
security-name suffixes, and writes us_stocks_list.csv atomically.
"""

from __future__ import annotations

import argparse
import csv
import os
import re
import sys
import tempfile
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_OUTPUT = BASE_DIR / "us_stocks_list.csv"
NASDAQ_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt"
OTHER_URL = "https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt"
USER_AGENT = "Mozilla/5.0 (compatible; local-crypto-stock-chart/1.0)"
EXCHANGE_PRIORITY = {"Q": 0, "N": 1, "P": 2, "Z": 3, "A": 4, "V": 5, "F": 6}

_SUFFIX_RE = re.compile(
    r"\s*(?:"
    r"-\s*Common Stock\b.*"
    r"|-\s*Class [A-Z0-9]+ Common Stock\b"
    r"|-\s*Ordinary Shares?\b.*"
    r"|-\s*American Depositary Shares?\b.*"
    r"|-\s*Depositary Shares?\b.*"
    r"|-\s*ETF\b.*"
    r"|-\s*Common Shares?\b.*"
    r"|-\s*Units?\b.*"
    r"|-\s*Warrants?\b.*"
    r"|Common Stock\b"
    r"|Ordinary Shares?\b"
    r")$",
    re.IGNORECASE,
)


def clean_name(raw: str) -> str:
  name = raw.strip().replace("|", " ").replace("\r", " ").replace("\n", " ")
  name = re.sub(r"\s+", " ", name)
  if " - " in name:
    head, tail = name.split(" - ", 1)
    tl = tail.lower()
    if tl.startswith(("common stock", "ordinary share", "common share", "new common")):
      name = head
    elif tl.startswith("class ") and ("common" in tl or "ordinary" in tl):
      m = re.match(r"class\s+([A-Za-z0-9]+)", tail, re.I)
      name = f"{head} (Class {m.group(1).upper()})" if m else head
    elif tl.startswith("american depositary"):
      name = f"{head} (ADR)"
    elif tl.startswith("etf") or tl == "exchange traded fund":
      name = head
  else:
    name = _SUFFIX_RE.sub("", name).strip()
  name = name.rstrip(" ,.-")
  if len(name) > 58:
    name = name[:57].rstrip(" ,.-") + "\u2026"
  return name or raw.strip()[:58]


def normalize_symbol(raw: str) -> str:
  sym = raw.strip().upper().replace("$", ".")
  sym = re.sub(r"\s+", "", sym)
  return sym


def fetch_text(url: str) -> str:
  req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
  with urllib.request.urlopen(req, timeout=20) as resp:
    return resp.read().decode("utf-8", errors="replace")


def parse_directories(nasdaq_text: str, other_text: str) -> list[tuple[str, str, str, str]]:
  records: dict[str, tuple[str, str, str, int]] = {}

  def put(sym_raw: str, name_raw: str, exch: str, etf: str) -> None:
    sym = normalize_symbol(sym_raw)
    if not sym or not re.match(r"^[A-Z0-9][A-Z0-9.\-+=]{0,11}$", sym):
      return
    prio = EXCHANGE_PRIORITY.get(exch, 9)
    prev = records.get(sym)
    if prev is not None and prev[3] <= prio:
      return
    records[sym] = (clean_name(name_raw), exch, "Y" if etf == "Y" else "N", prio)

  for line in nasdaq_text.splitlines()[1:]:
    if not line or line.startswith("File Creation Time"):
      continue
    parts = line.split("|")
    if len(parts) < 7:
      continue
    sym, name, _cat, test_issue, _fin, _lot, etf = parts[:7]
    if test_issue.strip().upper() == "Y":
      continue
    put(sym, name, "Q", etf.strip().upper())

  for line in other_text.splitlines()[1:]:
    if not line or line.startswith("File Creation Time"):
      continue
    parts = line.split("|")
    if len(parts) < 7:
      continue
    act, name, exch, _cqs, etf, _lot, test_issue = parts[:7]
    if test_issue.strip().upper() == "Y":
      continue
    put(act, name, exch.strip().upper() or "N", etf.strip().upper())

  out = [
      (sym, rec[0], rec[1], rec[2])
      for sym, rec in sorted(records.items(), key=lambda kv: kv[0])
  ]
  return out


def write_atomic(path: Path, rows: list[tuple[str, str, str, str]]) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp_name = tempfile.mkstemp(
      prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
  )
  try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
      w = csv.writer(f)
      w.writerow(["symbol", "name", "exchange", "etf"])
      w.writerows(rows)
    os.chmod(tmp_name, 0o644)
    os.replace(tmp_name, path)
  except BaseException:
    if os.path.exists(tmp_name):
      os.unlink(tmp_name)
    raise


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  p = argparse.ArgumentParser(
      description="Download full US stock/ETF ticker list from NASDAQ Trader."
  )
  p.add_argument(
      "-o", "--output", type=Path, default=DEFAULT_OUTPUT,
      help=f"Output CSV path (default: {DEFAULT_OUTPUT})",
  )
  return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  nasdaq_text = fetch_text(NASDAQ_URL)
  other_text = fetch_text(OTHER_URL)
  rows = parse_directories(nasdaq_text, other_text)
  if not rows:
    print("No tickers parsed from NASDAQ Trader directories.", file=sys.stderr)
    return 1
  write_atomic(args.output, rows)
  counts: dict[str, int] = {}
  etfs = 0
  for _s, _n, ex, etf in rows:
    counts[ex] = counts.get(ex, 0) + 1
    if etf == "Y":
      etfs += 1
  print(
      f"Wrote {args.output} ({len(rows)} US tickers, {etfs} ETFs; "
      f"exchanges: {counts})"
  )
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
