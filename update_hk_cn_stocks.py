#!/usr/bin/env python3
"""Download Hong Kong (HKEX) and China (SSE, STAR, SZSE, ChiNext, BSE, ETFs) ticker directory.

Sources (all public, stdlib-only):
  - HKEX official ListOfSecurities.xlsx (Equities, ETPs, REITs; excludes warrants/CBBCs/debt).
  - SSE official query API (Main A, STAR Market 688xxx, B-shares; English + Chinese names).
  - Sina Finance Market_Center API (SZSE A/ChiNext, SZSE B, BSE, and SH/SZ ETFs).

Writes hk_cn_stocks_list.csv atomically with columns: symbol,name,exchange,currency,etf.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import sys
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_OUTPUT = BASE_DIR / "hk_cn_stocks_list.csv"
USER_AGENT = "Mozilla/5.0 (compatible; local-market-chart/1.0)"

HKEX_XLSX_URL = "https://www.hkex.com.hk/eng/services/trading/securities/securitieslists/ListOfSecurities.xlsx"
SSE_API_URL = "https://query.sse.com.cn/sseQuery/commonQuery.do?sqlId=COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L&isPagination=false&stockType=1"
SINA_COUNT_URL = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeStockCount?node={node}"
SINA_PAGE_URL = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page={page}&num={num}&sort=symbol&asc=1&node={node}"

HKEX_KEEP_CATS = {
    "Equity",
    "Exchange Traded Products",
    "Real Estate Investment Trusts",
}
_XLSX_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_T_TAG = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"
_COL_RE = re.compile(r"^([A-Z]+)")


def fetch_bytes(url: str, headers: dict[str, str] | None = None, timeout: int = 20, retries: int = 3) -> bytes:
  hdrs = {"User-Agent": USER_AGENT}
  if headers:
    hdrs.update(headers)
  last_err: Exception | None = None
  for attempt in range(1, retries + 1):
    try:
      req = urllib.request.Request(url, headers=hdrs)
      with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()
    except Exception as exc:
      last_err = exc
      if attempt < retries:
        time.sleep(0.5 * attempt)
  raise RuntimeError(f"Failed fetching {url}: {last_err}") from last_err


def clean_text(raw: str, max_len: int = 64) -> str:
  s = str(raw or "").replace("|", " ").replace("\r", " ").replace("\n", " ").strip()
  s = re.sub(r"\s+", " ", s)
  if len(s) > max_len:
    s = s[: max_len - 1].rstrip(" ,.-·") + "\u2026"
  return s


def clean_cn_name(raw: str) -> str:
  s = re.sub(r"\s+", "", str(raw or "").replace("|", "").replace("\r", "").replace("\n", ""))
  return s


def _col_index(ref: str) -> int:
  m = _COL_RE.match(ref)
  if not m:
    return -1
  idx = 0
  for ch in m.group(1):
    idx = idx * 26 + (ord(ch) - ord("A") + 1)
  return idx - 1


def fetch_hkex() -> list[tuple[str, str, str, str, str]]:
  data = fetch_bytes(HKEX_XLSX_URL, timeout=30)
  zf = zipfile.ZipFile(io.BytesIO(data))
  sst: list[str] = []
  if "xl/sharedStrings.xml" in zf.namelist():
    root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
    for si in root.findall("m:si", _XLSX_NS):
      sst.append("".join(t.text or "" for t in si.iter(_T_TAG)))
  sheet = ET.fromstring(zf.read("xl/worksheets/sheet1.xml"))
  header_map: dict[str, int] | None = None
  rows: list[tuple[str, str, str, str, str]] = []
  for row in sheet.findall(".//m:sheetData/m:row", _XLSX_NS):
    vals: list[str] = []
    for c in row.findall("m:c", _XLSX_NS):
      ci = _col_index(c.attrib.get("r", ""))
      if ci < 0:
        ci = len(vals)
      while len(vals) <= ci:
        vals.append("")
      v = c.find("m:v", _XLSX_NS)
      if v is None:
        continue
      vals[ci] = sst[int(v.text)] if c.attrib.get("t") == "s" else (v.text or "")
    if header_map is None:
      if vals and vals[0].strip() == "Stock Code":
        header_map = {h.strip(): i for i, h in enumerate(vals) if h}
      continue
    ci_code = header_map.get("Stock Code", 0)
    ci_name = header_map.get("Name of Securities", 1)
    ci_cat = header_map.get("Category", 2)
    ci_cur = header_map.get("Trading Currency", 16)
    if len(vals) <= max(ci_code, ci_name, ci_cat):
      continue
    code_raw = vals[ci_code].strip()
    cat = vals[ci_cat].strip()
    if cat not in HKEX_KEEP_CATS or not code_raw.isdigit():
      continue
    num = int(code_raw)
    if num <= 0:
      continue
    code_fmt = f"{num:04d}" if num <= 9999 else str(num)
    sym = f"{code_fmt}.HK"
    name = clean_text(vals[ci_name], 58)
    cur_raw = vals[ci_cur].strip().upper() if len(vals) > ci_cur else "HKD"
    cur = "CNY" if cur_raw in ("RMB", "CNY", "CNH") else ("USD" if cur_raw == "USD" else "HKD")
    is_etf = "Y" if cat == "Exchange Traded Products" else "N"
    rows.append((sym, name, "HK", cur, is_etf))
  return rows


def fetch_sse() -> dict[str, tuple[str, str, str, str]]:
  raw = fetch_bytes(SSE_API_URL, headers={"Referer": "https://www.sse.com.cn/"}, timeout=25)
  payload = json.loads(raw.decode("utf-8", "replace"))
  out: dict[str, tuple[str, str, str, str]] = {}
  for rec in payload.get("result") or []:
    delist = str(rec.get("DELIST_DATE") or "").strip()
    if delist and delist != "-":
      continue
    st = str(rec.get("STOCK_TYPE") or "").strip()
    cn_abbr = clean_cn_name(rec.get("COMPANY_ABBR") or rec.get("SEC_NAME_CN") or "")
    en_abbr = clean_text(rec.get("COMPANY_ABBR_EN") or rec.get("FULL_NAME_IN_ENGLISH") or "", 40)
    if en_abbr == "-":
      en_abbr = ""
    if cn_abbr == "-":
      cn_abbr = ""
    name = f"{cn_abbr} \u00b7 {en_abbr}" if (cn_abbr and en_abbr) else (cn_abbr or en_abbr)
    name = clean_text(name, 64)
    if st in ("1", "8"):
      code = str(rec.get("A_STOCK_CODE") or rec.get("COMPANY_CODE") or "").strip()
      if re.fullmatch(r"\d{6}", code):
        exch = "STAR" if (st == "8" or code.startswith(("688", "689"))) else "SH"
        out[f"{code}.SS"] = (name or code, exch, "CNY", "N")
    elif st == "2":
      code = str(rec.get("B_STOCK_CODE") or rec.get("COMPANY_CODE") or "").strip()
      if re.fullmatch(r"\d{6}", code):
        out[f"{code}.SS"] = (name or code, "SH", "USD", "N")
  return out


def fetch_sina_node(node: str, page_size: int = 100) -> list[dict]:
  cnt_raw = fetch_bytes(SINA_COUNT_URL.format(node=node), timeout=12).decode("utf-8", "replace").strip().strip('"')
  if not cnt_raw.isdigit():
    return []
  total = int(cnt_raw)
  pages = (total + page_size - 1) // page_size
  if pages <= 0:
    return []
  results: dict[int, list[dict]] = {}

  def get_page(p: int) -> tuple[int, list[dict]]:
    b = fetch_bytes(SINA_PAGE_URL.format(page=p, num=page_size, node=node), timeout=15)
    txt = b.decode("utf-8", "replace").strip()
    if not txt or txt == "null":
      return p, []
    return p, json.loads(txt)

  with ThreadPoolExecutor(max_workers=4) as pool:
    futs = [pool.submit(get_page, p) for p in range(1, pages + 1)]
    for fut in as_completed(futs):
      try:
        p, arr = fut.result()
        if isinstance(arr, list):
          results[p] = arr
      except Exception:
        pass
  items: list[dict] = []
  for p in sorted(results):
    items.extend(results[p])
  return items


def fetch_sina_cn() -> dict[str, tuple[str, str, str, str]]:
  out: dict[str, tuple[str, str, str, str]] = {}
  specs = [
      ("sz_a", "SZ", "CNY", "N"),
      ("sz_b", "SZ", "HKD", "N"),
      ("hs_bjs", "BJ", "CNY", "N"),
      ("etf_hq_fund", "", "CNY", "Y"),
  ]
  for node, def_exch, cur, is_etf in specs:
    items = fetch_sina_node(node)
    for it in items:
      raw_sym = str(it.get("symbol") or "").strip().lower()
      name = clean_cn_name(it.get("name") or "")
      m = re.fullmatch(r"(sh|sz|bj)(\d{6})", raw_sym)
      if not m:
        continue
      mkt, code = m.group(1), m.group(2)
      if mkt == "sh":
        sym = f"{code}.SS"
        exch = def_exch or ("STAR" if code.startswith(("688", "689")) else "SH")
      elif mkt == "sz":
        sym = f"{code}.SZ"
        exch = def_exch or "SZ"
      else:
        sym = f"{code}.BJ"
        exch = def_exch or "BJ"
      if sym not in out:
        out[sym] = (clean_text(name or code, 58), exch, cur, is_etf)
  return out


def write_atomic(path: Path, rows: list[tuple[str, str, str, str, str]]) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
  try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
      w = csv.writer(f)
      w.writerow(["symbol", "name", "exchange", "currency", "etf"])
      w.writerows(rows)
    os.chmod(tmp_name, 0o644)
    os.replace(tmp_name, path)
  except BaseException:
    if os.path.exists(tmp_name):
      os.unlink(tmp_name)
    raise


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  p = argparse.ArgumentParser(description="Download HKEX and China (SSE/SZSE/BSE/ETF) stock ticker list.")
  p.add_argument("-o", "--output", type=Path, default=DEFAULT_OUTPUT, help=f"Output CSV path (default: {DEFAULT_OUTPUT})")
  return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  records: dict[str, tuple[str, str, str, str]] = {}

  hk_rows = fetch_hkex()
  for sym, name, exch, cur, etf in hk_rows:
    records[sym] = (name, exch, cur, etf)

  sse_map = fetch_sse()
  records.update(sse_map)

  sina_map = fetch_sina_cn()
  for sym, rec in sina_map.items():
    if sym not in records:
      records[sym] = rec

  if not records:
    print("No HK/CN tickers fetched.", file=sys.stderr)
    return 1

  rows = [(sym, *rec) for sym, rec in sorted(records.items(), key=lambda kv: kv[0])]
  write_atomic(args.output, rows)
  counts: dict[str, int] = {}
  etfs = 0
  for _s, _n, ex, _c, etf in rows:
    counts[ex] = counts.get(ex, 0) + 1
    if etf == "Y":
      etfs += 1
  print(f"Wrote {args.output} ({len(rows)} HK/CN tickers, {etfs} ETFs; exchanges: {counts})")
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
