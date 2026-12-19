#!/usr/bin/env python3
"""Generate a self-contained interactive multi-asset market chart (HTML).

Embeds optional symbol directories (us_stocks_list.csv, hk_cn_stocks_list.csv)
and crypto market-cap/dominance daily indices produced by update_crypto_data.py
(TOTAL, TOTALES, TOTAL2, TOTAL2ES, TOTAL3, TOTAL3ES, STABLES, BTC.D, ETH.D) into
a zero-dependency HTML5 Canvas chart supporting 20 timeframes (1H–12H, 1D–4D,
1W–3W, 1M–6M, 1Y), full-history pan/zoom, crosshair OHLCV readout, volume bars,
customizable moving averages, MACD/RSI/Stoch/ATR, projected Elliott-wave
candles, drawing tools, bar replay, and paper trading.

When opened in a browser (including directly via file://), all crypto spot pairs
(BTC/USD, ETH/USD, SOL/USD, etc.) load daily and hourly history on demand via
Coinbase Exchange with automatic Kraken/Bitstamp/Binance.US failover, Bitstamp
pre-Coinbase backfill, live WebSocket streaming, and IndexedDB caching — with no
BTC-specific seed CSV required.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import tempfile
import webbrowser
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_INDICES = BASE_DIR / "crypto_indices_daily.csv"
DEFAULT_STOCKS = BASE_DIR / "us_stocks_list.csv"
DEFAULT_HKCN_STOCKS = BASE_DIR / "hk_cn_stocks_list.csv"
DEFAULT_OUTPUT = BASE_DIR / "market_charts.html"
INDEX_COLUMNS = (
    "date", "total_usd", "alt_usd", "btc_dom", "eth_dom",
    "total_vol_usd", "alt_vol_usd", "stable_usd",
)
INDEX_OHLC_COLUMNS = (
    "total_o", "total_h", "total_l",
    "alt_o", "alt_h", "alt_l",
    "t3_o", "t3_h", "t3_l", "t3_usd",
    "btc_dom_o", "btc_dom_h", "btc_dom_l",
    "eth_dom_o", "eth_dom_h", "eth_dom_l",
)
HOURLY_TIMEFRAMES = ("1H", "2H", "3H", "4H", "6H", "8H", "12H")
DAILY_TIMEFRAMES = (
    "1D", "2D", "3D", "4D",
    "1W", "2W", "3W",
    "1M", "2M", "3M", "4M", "6M",
    "1Y",
)
VALID_TIMEFRAMES = HOURLY_TIMEFRAMES + DAILY_TIMEFRAMES
VALID_SIGNALS = ("off", "hybrid", "r2", "s8c", "dip")

HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Market Charts</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #ffffff;
    --surface: #f8fafc;
    --border: #e2e8f0;
    --grid: #eef2f6;
    --text: #0f172a;
    --muted: #64748b;
    --up: #089981;
    --up-vol: rgba(8, 153, 129, 0.28);
    --down: #d92d20;
    --down-vol: rgba(217, 45, 32, 0.26);
    --btn-hover: #f1f5f9;
    --btn-active: #e2e8f0;
    --btn-active-border: #94a3b8;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }

  * { box-sizing: border-box; }

  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }

  .app {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
  }

  header {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
    padding: 6px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .header-top,
  .header-bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 5px 10px;
  }

  .header-bottom {
    min-height: 22px;
    justify-content: flex-start;
  }

  .title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .tf-strip {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 3px;
  }

  .tf-strip button {
    font-size: 11px;
    padding: 3.5px 4.8px;
  }

  .sym-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .sym-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin: 0;
    padding: 3px 8px 3px 9px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 14.5px;
    font-weight: 600;
    letter-spacing: 0.01em;
    line-height: 1.25;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.1s ease, border-color 0.1s ease;
  }

  .sym-btn:hover,
  .sym-btn[aria-expanded="true"] {
    background: var(--btn-hover);
    border-color: var(--btn-active-border);
  }

  .sym-btn .chev {
    font-size: 11px;
    color: var(--muted);
    line-height: 1;
  }

  .sym-pop {
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    width: 478px;
    max-width: calc(100vw - 24px);
    background: var(--bg);
    border: 1px solid #cbd5e1;
    border-radius: 7px;
    box-shadow: 0 12px 28px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
    z-index: 20;
    overflow: hidden;
  }

  .sym-pop[hidden] {
    display: none;
  }

  .sym-search-wrap {
    padding: 8px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .sym-search {
    width: 100%;
    padding: 6px 9px;
    border: 1px solid #cbd5e1;
    border-radius: 5px;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 12.5px;
    outline: none;
  }

  .sym-search:focus {
    border-color: #0284c7;
    box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.14);
  }

  .sym-tabs {
    display: flex;
    gap: 4px;
    margin-top: 6px;
  }

  .sym-tab {
    flex: 1 1 0;
    appearance: none;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--muted);
    font-family: var(--sans);
    font-size: 11px;
    font-weight: 500;
    padding: 3px 4px;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.1s ease, color 0.1s ease, border-color 0.1s ease;
  }

  .sym-tab:hover {
    background: var(--btn-hover);
    color: var(--text);
  }

  .sym-tab.active {
    background: var(--btn-active);
    color: var(--text);
    border-color: var(--btn-active-border);
  }

  .sym-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin-left: auto;
  }

  .sym-tag {
    flex-shrink: 0;
    font-family: var(--mono);
    font-size: 10px;
    color: var(--muted);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 3px;
    padding: 1px 4px;
    line-height: 1.25;
  }

  .sym-list {
    max-height: 360px;
    overflow-y: auto;
    padding: 4px 0;
  }

  .sym-sec {
    padding: 6px 11px 3px;
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
    user-select: none;
  }

  .sym-opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    padding: 6px 11px;
    border: 0;
    background: transparent;
    color: var(--text);
    font-family: var(--sans);
    font-size: 12.5px;
    text-align: left;
    cursor: pointer;
  }

  .sym-opt:hover,
  .sym-opt.sel {
    background: var(--btn-hover);
  }

  .sym-opt.active {
    background: var(--btn-active);
  }

  .sym-id {
    font-weight: 600;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--text);
    white-space: nowrap;
  }

  .sym-desc {
    font-size: 11.5px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sym-empty {
    padding: 14px 12px;
    font-size: 12px;
    color: var(--muted);
    text-align: center;
  }

  .title .meta {
    font-size: 12px;
    color: var(--muted);
  }

  .readout {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 12px;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    color: var(--text);
    white-space: nowrap;
  }

  .readout .date {
    color: var(--muted);
    margin-right: 2px;
  }

  .readout .kv {
    display: inline-flex;
    gap: 4px;
  }

  .readout .k {
    color: var(--muted);
  }

  .readout .up { color: var(--up); }
  .readout .down { color: var(--down); }
  .readout .est-muted { color: var(--muted); }

  .controls {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .btn-group {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 5px;
    overflow: hidden;
    background: var(--bg);
  }

  .btn-group button {
    appearance: none;
    border: 0;
    border-right: 1px solid var(--border);
    background: transparent;
    color: var(--muted);
    font-family: var(--sans);
    font-size: 12px;
    font-weight: 500;
    padding: 5px 9px;
    cursor: pointer;
    transition: background 0.1s ease, color 0.1s ease;
  }

  .btn-group button:last-child {
    border-right: 0;
  }

  .btn-group button:hover:not(:disabled) {
    background: var(--btn-hover);
    color: var(--text);
  }

  .btn-group button:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .btn-group button.active {
    background: var(--btn-active);
    color: var(--text);
    box-shadow: inset 0 0 0 1px var(--btn-active-border);
  }

  .sig-select {
    appearance: none;
    -webkit-appearance: none;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%2364748b' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat right 7px center;
    color: var(--muted);
    font-family: var(--sans);
    font-size: 11px;
    font-weight: 500;
    padding: 4px 18px 4px 6px;
    cursor: pointer;
    transition: background-color 0.1s ease, color 0.1s ease, border-color 0.1s ease;
  }

  .sig-select:hover:not(:disabled) {
    background-color: var(--btn-hover);
    color: var(--text);
  }

  .sig-select.active:not(:disabled) {
    background-color: var(--btn-active);
    color: var(--text);
    border-color: var(--btn-active-border);
  }

  .sig-select:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .live-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg);
    color: var(--muted);
    font-family: var(--sans);
    font-size: 12px;
    font-weight: 500;
    padding: 5px 9px;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.1s ease, color 0.1s ease, border-color 0.1s ease;
  }

  .live-btn:hover:not(:disabled) {
    background: var(--btn-hover);
    color: var(--text);
  }

  .live-btn:disabled {
    cursor: default;
    opacity: 0.85;
  }

  .live-btn .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--muted);
    flex-shrink: 0;
  }

  .live-btn.live { color: var(--text); }
  .live-btn.live .dot { background: var(--up); }
  .live-btn.syncing .dot { background: #d97706; }
  .live-btn.offline .dot { background: var(--down); }
  .live-btn.paused .dot { background: #94a3b8; }
  .live-btn.snapshot { color: var(--muted); background: var(--surface); }
  .live-btn.snapshot .dot { background: #0284c7; }

  .stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    background: #ffffff;
    color-scheme: light;
  }

  canvas {
    display: block;
    width: 100%;
    height: 100%;
    cursor: crosshair;
    touch-action: none;
  }

  canvas.dragging {
    cursor: grabbing;
  }

  .hint {
    font-size: 11px;
    color: var(--muted);
    opacity: 0.72;
    user-select: none;
    white-space: nowrap;
  }

  .ma-legend {
    position: absolute;
    left: 10px;
    top: 6px;
    right: 104px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    pointer-events: none;
    z-index: 1;
  }

  .ma-legend[hidden] {
    display: none;
  }

  .ma-item {
    appearance: none;
    border: 0;
    padding: 2px 4px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.82);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 11px;
    color: var(--muted);
    cursor: pointer;
    pointer-events: auto;
    white-space: nowrap;
    transition: opacity 0.1s ease, background 0.1s ease;
  }

  .ma-item[hidden] {
    display: none;
  }

  .ma-item:hover {
    background: rgba(226, 232, 240, 0.9);
  }

  .ma-item.off {
    opacity: 0.35;
    text-decoration: line-through;
  }

  .ma-item.ma-gear {
    padding: 2px 3px;
    opacity: 0.5;
    gap: 0;
  }
  .ma-item.ma-gear:hover {
    opacity: 1;
    color: var(--text);
  }
  .ma-item.ma-gear svg {
    width: 12px;
    height: 12px;
    stroke: currentColor;
    fill: none;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .ma-item.ma-eye { gap: 4px; padding: 2px 4px; }
  .ma-item.ma-eye.off { text-decoration: none; opacity: 0.55; }
  .ma-item.ma-eye.off:hover { opacity: 1; }

  .ma-swatch {
    width: 9px;
    height: 2px;
    border-radius: 1px;
    flex-shrink: 0;
  }

  .stage-overlay {
    position: absolute;
    inset: 0;
    display: none;
    align-items: center;
    justify-content: center;
    gap: 10px;
    font-size: 13px;
    color: var(--muted);
    background: rgba(255, 255, 255, 0.84);
    z-index: 2;
  }

  .stage-overlay.visible {
    display: flex;
  }

  .stage-overlay button {
    appearance: none;
    border: 1px solid var(--btn-active-border);
    border-radius: 5px;
    background: var(--btn-active);
    color: var(--text);
    font-family: var(--sans);
    font-size: 12px;
    padding: 5px 10px;
    cursor: pointer;
  }

  .stage-overlay button:hover {
    background: #cbd5e1;
  }

  /* --- TradingView workspace & controls --- */
  .pop-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .icon-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    height: 26px;
    min-width: 26px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg);
    color: var(--muted);
    font-family: var(--sans);
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.1s ease, color 0.1s ease, border-color 0.1s ease;
  }

  .icon-btn:hover { background: var(--btn-hover); color: var(--text); }
  .icon-btn.active { background: var(--btn-active); color: var(--text); border-color: var(--btn-active-border); }
  .icon-btn svg { width: 14px; height: 14px; stroke: currentColor; fill: none; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; flex-shrink: 0; }

  .btn-group .icon-btn {
    border: 0;
    border-right: 1px solid var(--border);
    border-radius: 0;
    height: 25px;
    padding: 0 6px;
  }
  .btn-group.pop-group { overflow: visible; }
  .btn-group.pop-group > :first-child > .icon-btn,
  .btn-group.pop-group > .icon-btn:first-child { border-top-left-radius: 4px; border-bottom-left-radius: 4px; }
  .btn-group.pop-group > :last-child > .icon-btn,
  .btn-group.pop-group > .icon-btn:last-child { border-top-right-radius: 4px; border-bottom-right-radius: 4px; border-right: 0; }
  .btn-group .icon-btn:last-child { border-right: 0; }
  .btn-group.ma-group #ma-btn { padding-right: 6px; border-right: 0; }
  .btn-group.proj-group #proj-btn { padding: 0 5px 0 6px; min-width: 24px; border-right: 0; }
  .btn-group.ma-group .ma-cfg-btn,
  .btn-group.proj-group .ma-cfg-btn {
    padding: 0 4px; font-size: 9px; line-height: 1;
    display: inline-flex; align-items: center; justify-content: center;
  }
  .btn-group.ma-group .ma-cfg-btn.custom,
  .btn-group.proj-group .ma-cfg-btn.custom { color: #0284c7; }

  .pop-menu {
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    min-width: 185px;
    background: var(--bg);
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 10px 24px rgba(15, 23, 42, 0.13), 0 2px 5px rgba(15, 23, 42, 0.05);
    padding: 4px 0;
    z-index: 25;
  }
  .pop-menu.right { left: auto; right: 0; }
  .pop-menu.up { top: auto; bottom: calc(100% + 5px); }
  .pop-menu[hidden] { display: none; }

  .pop-hdr {
    padding: 5px 10px 3px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
    user-select: none;
  }

  .pop-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    background: transparent;
    color: var(--text);
    font-family: var(--sans);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .pop-item:hover { background: var(--btn-hover); }
  .pop-item.active { background: var(--btn-active); font-weight: 600; }
  .pop-item .pop-k { font-family: var(--mono); font-size: 10.5px; color: var(--muted); }
  .pop-item input[type="checkbox"] { margin: 0 4px 0 0; accent-color: #0284c7; cursor: pointer; }
  .pop-item .pop-left { display: inline-flex; align-items: center; gap: 6px; }
  .pop-sep { height: 1px; background: var(--border); margin: 4px 0; }
  .pop-pad { padding: 7px 10px; }
  .pop-input {
    width: 100%;
    padding: 5px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    font-family: var(--sans);
    font-size: 12px;
    color: var(--text);
    background: var(--bg);
    outline: none;
  }
  .pop-input:focus { border-color: #0284c7; }

  .proj-pop-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px 4px; }
  .proj-switch {
    appearance: none; border: 0; background: transparent; padding: 0; cursor: pointer;
    display: inline-flex; align-items: center; gap: 6px; color: var(--muted);
    font-family: var(--sans); font-size: 11px; font-weight: 600;
  }
  .proj-switch[aria-checked="true"] { color: var(--text); }
  .proj-switch-track {
    position: relative; width: 30px; height: 16px; border-radius: 999px;
    background: #cbd5e1; transition: background 0.14s ease; display: inline-block; flex-shrink: 0;
  }
  .proj-switch[aria-checked="true"] .proj-switch-track { background: #0284c7; }
  .proj-switch-thumb {
    position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
    background: #ffffff; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.25);
    transition: transform 0.14s ease;
  }
  .proj-switch[aria-checked="true"] .proj-switch-thumb { transform: translateX(14px); }
  .proj-switch:focus-visible .proj-switch-track { outline: 2px solid #0284c7; outline-offset: 2px; }
  .proj-switch-txt { min-width: 18px; text-align: left; }
  .proj-body.is-off { opacity: 0.45; }
  .proj-body.is-off .proj-num:disabled { cursor: not-allowed; background: var(--surface); }
  .proj-chip:disabled { cursor: not-allowed; }
  .proj-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .proj-lbl { font-size: 12px; color: var(--text); font-weight: 500; }
  .proj-ctrl { display: inline-flex; align-items: center; gap: 3px; }
  .proj-num {
    width: 52px; padding: 3px 6px; border: 1px solid #cbd5e1; border-radius: 4px;
    font-family: var(--mono); font-size: 12px; text-align: right; color: var(--text);
    background: var(--bg); outline: none;
  }
  .proj-num.wide { width: 64px; }
  .proj-num:focus { border-color: #0284c7; }
  .proj-unit { font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
  .proj-step {
    appearance: none; width: 24px; height: 24px; border: 1px solid var(--border);
    border-radius: 4px; background: var(--surface); color: var(--text); font-size: 13px;
    line-height: 1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  }
  .proj-step:hover:not(:disabled) { background: var(--btn-hover); border-color: var(--btn-active-border); }
  .proj-step:disabled { opacity: 0.35; cursor: not-allowed; }
  .proj-chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .proj-chip {
    flex: 1 1 auto; appearance: none; padding: 3px 4px; border: 1px solid var(--border);
    border-radius: 4px; background: var(--bg); color: var(--muted); font-family: var(--mono);
    font-size: 10.5px; cursor: pointer; text-align: center; white-space: nowrap;
  }
  .proj-chip:hover:not(:disabled) { background: var(--btn-hover); color: var(--text); }
  .proj-chip.active { background: #e0f2fe; border-color: #0284c7; color: #0369a1; font-weight: 600; }
  .proj-chip.active.up { background: rgba(8, 153, 129, 0.12); border-color: var(--up); color: var(--up); }
  .proj-chip.active.down { background: rgba(217, 45, 32, 0.11); border-color: var(--down); color: var(--down); }
  .proj-wave-chips { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
  .proj-wave-chips .proj-chip { flex: initial; font-family: var(--sans); font-size: 10.5px; padding: 3px 3px; }
  .proj-pts-sec { display: flex; flex-direction: column; gap: 5px; }
  .proj-pts-sec[hidden], .proj-pts-cols[hidden], .proj-pts-list[hidden] { display: none; }
  .proj-pts-hdr { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .proj-pts-rst {
    appearance: none; border: 1px solid var(--border); border-radius: 4px;
    background: var(--surface); color: var(--muted); font-family: var(--sans);
    font-size: 10.5px; font-weight: 500; padding: 2px 6px; cursor: pointer;
  }
  .proj-pts-rst:hover:not(:disabled) { background: var(--btn-hover); color: var(--text); border-color: var(--btn-active-border); }
  .proj-pts-rst:disabled { opacity: 0.4; cursor: not-allowed; }
  .proj-pts-hint { font-size: 10.5px; color: var(--muted); line-height: 1.3; }
  .proj-pts-cols {
    display: grid; grid-template-columns: 24px 58px minmax(0, 1fr); gap: 5px;
    font-family: var(--mono); font-size: 9.5px; color: var(--muted); text-transform: uppercase;
    letter-spacing: 0.03em; padding: 0 1px;
  }
  .proj-pts-cols span:nth-child(2), .proj-pts-cols span:nth-child(3) { text-align: right; padding-right: 4px; }
  .proj-pts-list { display: flex; flex-direction: column; gap: 4px; }
  .proj-pt-row { display: grid; grid-template-columns: 24px 58px minmax(0, 1fr); gap: 5px; align-items: center; }
  .proj-pt-badge {
    display: inline-flex; align-items: center; justify-content: center;
    width: 22px; height: 22px; border-radius: 999px;
    background: #e0f2fe; border: 1px solid #7dd3fc; color: #0369a1;
    font-family: var(--mono); font-size: 10.5px; font-weight: 700;
  }
  .proj-pt-bar { width: 100%; padding: 2px 5px; font-size: 11.5px; }
  .proj-pt-px { width: 100%; padding: 2px 5px; font-size: 11.5px; }
  .proj-meta { font-family: var(--mono); font-size: 10.5px; color: var(--muted); text-align: right; }

  .ma-pop-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 10px 4px; }
  .ma-tf-sel {
    border: 1px solid #cbd5e1; border-radius: 4px; padding: 2px 5px;
    font-family: var(--mono); font-size: 11px; color: var(--text);
    background: var(--bg); cursor: pointer; outline: none;
  }
  .ma-tf-sel:focus { border-color: #0284c7; }
  .ma-cfg-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .ma-cfg-lbl { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11.5px; font-weight: 600; color: var(--text); min-width: 48px; }
  .ma-cfg-unit { font-family: var(--mono); font-size: 10.5px; color: var(--muted); min-width: 28px; text-align: left; }
  .ma-pop-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .ma-pop-bar .db-btn { flex: 1 1 0; text-align: center; padding: 3px 6px; font-family: var(--sans); font-size: 11px; white-space: nowrap; }
  .ma-pop-bar .db-btn:disabled { opacity: 0.4; cursor: not-allowed; }

  .hdr-right-info {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
    margin-left: auto;
  }
  .hdr-right-info:empty,
  .hdr-right-info:not(:has(> :not([hidden]):not(:empty))) { display: none; }

  .cmp-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 1px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text);
  }
  .cmp-pill .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
  .cmp-pill button {
    appearance: none; border: 0; background: transparent; color: var(--muted);
    cursor: pointer; font-size: 12px; line-height: 1; padding: 0 1px;
  }
  .cmp-pill button:hover { color: var(--down); }

  .workspace {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    position: relative;
  }

  .draw-rail {
    width: 46px;
    flex-shrink: 0;
    background: var(--surface);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 5px 0;
    gap: 2px;
    overflow-y: auto;
    scrollbar-width: none;
  }
  .draw-rail::-webkit-scrollbar { display: none; }

  .tool-btn {
    appearance: none;
    width: 36px;
    height: 34px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 0.1s ease, color 0.1s ease, border-color 0.1s ease;
  }
  .tool-btn:hover { background: var(--btn-hover); color: var(--text); }
  .tool-btn.active { background: #e0f2fe; color: #0369a1; border-color: #7dd3fc; }
  .tool-btn.active.magnet-strong { background: #0284c7; color: #ffffff; border-color: #0369a1; }
  .tool-btn.active.magnet-strong svg { stroke-width: 1.9; }
  .tool-btn.active.magnet-strong:hover { background: #0369a1; color: #ffffff; }
  .tool-btn:disabled { opacity: 0.3; cursor: not-allowed; }
  .tool-btn svg { width: 20px; height: 20px; stroke: currentColor; fill: none; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .tool-menu-wrap { position: relative; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .tool-menu-caret {
    position: absolute;
    right: -3px;
    bottom: 0;
    width: 14px;
    height: 14px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--muted);
    display: inline-flex;
    align-items: flex-end;
    justify-content: flex-end;
    cursor: pointer;
    border-radius: 2px;
    opacity: 0.85;
  }
  .tool-menu-caret:hover { color: var(--text); opacity: 1; }
  .tool-menu-caret svg { width: 8px; height: 8px; fill: currentColor; stroke: none; }
  .magnet-pop {
    position: fixed;
    min-width: 210px;
    z-index: 40;
    padding: 4px;
  }
  .mag-item {
    width: 100%;
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--text);
    display: flex;
    align-items: flex-start;
    gap: 7px;
    padding: 6px 8px;
    border-radius: 4px;
    cursor: pointer;
    text-align: left;
    font-family: var(--sans);
  }
  .mag-item:hover { background: var(--btn-hover); }
  .mag-item.active { background: var(--btn-active); }
  .mag-chk { width: 12px; flex-shrink: 0; font-size: 11.5px; color: #0284c7; line-height: 1.35; }
  .mag-txt { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .mag-name { font-size: 12px; font-weight: 600; line-height: 1.25; }
  .mag-desc { font-size: 10.5px; color: var(--muted); line-height: 1.25; }
  .tool-sep { width: 26px; height: 1px; background: var(--border); margin: 3px 0; flex-shrink: 0; }

  .stage-wrap {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .draw-bar {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px;
    padding: 1px 5px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 5px;
    max-width: 100%;
    flex-shrink: 0;
  }
  .draw-bar[hidden] { display: none; }
  .draw-bar .swatch-btn { width: 13px; height: 13px; }
  .draw-bar .db-btn { padding: 1px 5px; font-size: 10.5px; line-height: 1.35; white-space: nowrap; }
  .draw-bar .db-sep { height: 13px; margin: 0 2px; }
  .draw-bar .pop-wrap { display: inline-flex; align-items: center; }
  .db-vis-btn { white-space: nowrap; }
  .vis-grp { display: flex; flex-direction: column; gap: 3px; }
  .vis-grp-toggle {
    display: inline-flex; align-items: center; gap: 5px; align-self: flex-start;
    font-size: 11px; font-weight: 600; color: var(--muted); cursor: pointer; user-select: none;
  }
  .vis-grp-toggle:hover { color: var(--text); }
  .vis-grp-toggle input { margin: 0; accent-color: #0284c7; cursor: pointer; }
  .vis-tf-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
  .vis-tf-chip { position: relative; }
  .vis-tf-chip.cur { text-decoration: underline; text-underline-offset: 2px; }
  .swatch-btn {
    width: 16px; height: 16px; border-radius: 3px; border: 1px solid rgba(15,23,42,0.18);
    cursor: pointer; padding: 0;
  }
  .swatch-btn.active { outline: 2px solid #0284c7; outline-offset: 1px; }
  .db-btn {
    appearance: none; border: 1px solid var(--border); border-radius: 4px;
    background: var(--bg); color: var(--text); font-family: var(--mono);
    font-size: 10.5px; padding: 2px 5px; cursor: pointer;
  }
  .db-btn:hover { background: var(--btn-hover); }
  .db-btn.active { background: #e0f2fe; border-color: #7dd3fc; color: #0369a1; }
  .db-btn.danger:hover { background: #fee2e2; border-color: #fca5a5; color: var(--down); }
  .db-btn.db-locked { opacity: 0.72; cursor: default; }
  .db-btn.db-locked:hover { background: var(--bg); }
  .db-sep { width: 1px; height: 16px; background: var(--border); margin: 0 2px; }

  .text-editor {
    position: absolute;
    z-index: 15;
    padding: 3px 6px;
    border: 1px solid #0284c7;
    border-radius: 4px;
    background: #ffffff;
    color: var(--text);
    font-family: var(--sans);
    font-size: 12px;
    min-width: 140px;
    box-shadow: 0 4px 12px rgba(15,23,42,0.12);
    outline: none;
  }
  .text-editor[hidden] { display: none; }

  /* Note marker popover (always light surface on top of the white chart canvas) */
  .note-pop {
    position: absolute;
    z-index: 16;
    display: flex;
    flex-direction: column;
    background: #ffffff;
    color: #0f172a;
    border: 1px solid #cbd5e1;
    border-left: 3px solid #0284c7;
    border-radius: 6px;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
    font-family: var(--sans);
    min-width: 220px;
    max-width: min(560px, calc(100% - 16px));
  }
  .note-pop[hidden] { display: none; }
  .draw-lbl-pop {
    position: absolute;
    z-index: 15;
    pointer-events: none;
    background: rgba(255, 255, 255, 0.97);
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
    padding: 6px 12px;
    line-height: 1.25;
    white-space: pre-wrap;
    word-break: break-word;
    max-width: min(680px, calc(100% - 108px));
  }
  .draw-lbl-pop[hidden] { display: none; }
  .note-pop-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 7px;
    border-bottom: 1px solid #e2e8f0;
    background: #f8fafc;
    border-radius: 4px 5px 0 0;
    font-size: 10.5px;
    color: #64748b;
    user-select: none;
  }
  .note-pop-meta {
    font-family: var(--mono);
    font-size: 10px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .note-pop-acts {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
  }
  .note-fs-grp {
    display: inline-flex;
    align-items: center;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    background: #ffffff;
    overflow: hidden;
  }
  .note-fs-grp button {
    appearance: none;
    border: 0;
    background: transparent;
    color: #0f172a;
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 5px;
    cursor: pointer;
    line-height: 1.3;
  }
  .note-fs-grp button:hover { background: #e2e8f0; }
  .note-fs-grp .note-fs-val {
    font-weight: 500;
    min-width: 34px;
    text-align: center;
    border-left: 1px solid #e2e8f0;
    border-right: 1px solid #e2e8f0;
    color: #334155;
  }
  .note-pop-btn {
    appearance: none;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    background: #ffffff;
    color: #0f172a;
    font-family: var(--sans);
    font-size: 10.5px;
    font-weight: 500;
    padding: 1px 6px;
    cursor: pointer;
    line-height: 1.35;
  }
  .note-pop-btn:hover { background: #f1f5f9; }
  .note-pop-btn.primary { background: #0284c7; border-color: #0284c7; color: #ffffff; }
  .note-pop-btn.primary:hover { background: #0369a1; border-color: #0369a1; }
  .note-pop-btn.close { padding: 1px 5px; font-size: 12px; color: #64748b; }
  .note-pop-btn.close:hover { color: #0f172a; background: #e2e8f0; }
  .note-pop-body {
    padding: 8px 10px;
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.45;
    color: #0f172a;
    overflow-y: auto;
    max-height: min(420px, calc(100vh - 150px));
    max-width: 360px;
  }
  .note-pop-body[hidden] { display: none; }
  .note-pop-edit {
    display: flex;
    flex-direction: column;
    padding: 6px 8px 7px;
    gap: 6px;
  }
  .note-pop-edit[hidden] { display: none; }
  .note-pop-ta {
    width: 340px;
    height: 152px;
    min-width: 210px;
    min-height: 84px;
    max-width: min(540px, calc(100vw - 88px));
    max-height: min(400px, calc(100vh - 180px));
    resize: both;
    padding: 7px 9px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    background: #ffffff;
    color: #0f172a;
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.45;
    outline: none;
  }
  .note-pop-ta:focus { border-color: #0284c7; box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.14); }
  .note-pop-ftr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 10px;
    color: #64748b;
  }
  .note-pop-ftr-acts { display: inline-flex; align-items: center; gap: 4px; }
  .db-line-grp, .db-note-grp { display: inline-flex; align-items: center; gap: 3px; }
  .db-line-grp[hidden], .db-note-grp[hidden] { display: none; }
  .db-fs-grp {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    overflow: hidden;
  }
  .db-fs-grp button {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--text);
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 5px;
    cursor: pointer;
    line-height: 1.35;
  }
  .db-fs-grp button:hover { background: var(--btn-hover); }
  .db-fs-grp .db-fs-val {
    font-weight: 500;
    min-width: 34px;
    text-align: center;
    border-left: 1px solid var(--border);
    border-right: 1px solid var(--border);
  }

  .replay-bar {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: nowrap;
    gap: 6px;
    padding: 4px 10px;
    background: var(--surface);
    border-top: 1px solid var(--border);
    font-size: 11.5px;
    color: var(--text);
    white-space: nowrap;
    overflow-x: auto;
    flex-shrink: 0;
    z-index: 12;
  }
  .replay-bar[hidden] { display: none; }
  .replay-bar .rp-date { font-family: var(--mono); font-size: 11px; color: var(--muted); min-width: 78px; max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
  .replay-bar select { font-size: 11px; border: 1px solid var(--border); border-radius: 4px; padding: 2px 4px; background: var(--bg); color: var(--text); }
  .replay-bar .db-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .replay-bar .db-sep { height: 14px; margin: 0 1px; }

  .ctx-menu {
    position: fixed;
    min-width: 196px;
    background: var(--bg);
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 10px 26px rgba(15, 23, 42, 0.16);
    padding: 4px 0;
    z-index: 40;
  }
  .ctx-menu[hidden] { display: none; }

  .toast-wrap {
    position: absolute;
    top: 10px;
    right: 106px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    z-index: 30;
    pointer-events: none;
  }
  .toast {
    pointer-events: auto;
    padding: 7px 11px;
    background: #0f172a;
    color: #f8fafc;
    border-radius: 6px;
    font-size: 12px;
    box-shadow: 0 6px 18px rgba(15,23,42,0.2);
    max-width: 300px;
    border-left: 3px solid #0284c7;
  }
  .toast.alert { border-left-color: #d97706; }

  .side-panel {
    width: 256px;
    flex-shrink: 0;
    background: var(--surface);
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .side-panel[hidden] { display: none; }
  .side-hdr {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .side-tab {
    flex: 1 1 0;
    appearance: none;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 600;
    padding: 4px 6px;
    cursor: pointer;
  }
  .side-tab:hover { background: var(--btn-hover); color: var(--text); }
  .side-tab.active { background: var(--bg); color: var(--text); border-color: var(--border); }
  .side-tab[hidden] { display: none; }
  #side-tab-al { flex: 0 0 auto; padding: 4px 8px; }
  #side-tab-nl { flex: 0 0 auto; padding: 4px 7px; display: inline-flex; align-items: center; gap: 4px; }
  .nl-tab-cnt {
    font-family: var(--mono); font-size: 9.5px; font-weight: 600;
    padding: 0 4px; border-radius: 9px; line-height: 1.45;
    background: var(--btn-hover); color: var(--muted);
  }
  #side-tab-nl.active .nl-tab-cnt { background: var(--btn-active); color: var(--text); }
  .nl-tab-cnt[hidden] { display: none; }
  .wl-menu-wrap { flex: 1 1 0; min-width: 0; position: relative; display: flex; }
  .wl-sel-btn {
    width: 100%;
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    text-align: left;
    min-width: 0;
  }
  .wl-sel-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .wl-sel-caret { font-size: 9.5px; color: var(--muted); flex-shrink: 0; line-height: 1; }
  .wl-pop { left: 0; right: auto; width: max(100%, 240px); max-width: 280px; }
  .wl-pop-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    font-size: 12px;
    color: var(--text);
    cursor: pointer;
    user-select: none;
  }
  .wl-pop-row:hover { background: var(--btn-hover); }
  .wl-pop-row.active { background: var(--btn-active); }
  .wl-pop-row.editing { cursor: default; background: var(--surface); }
  .wl-pop-chkmark { width: 12px; flex-shrink: 0; font-size: 11px; color: #0284c7; text-align: center; }
  .wl-pop-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wl-pop-row.active .wl-pop-name { font-weight: 600; }
  .wl-pop-cnt { font-family: var(--mono); font-size: 10px; color: var(--muted); flex-shrink: 0; margin-right: 2px; }
  .wl-pop-acts { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; opacity: 0.8; }
  .wl-pop-row:hover .wl-pop-acts, .wl-pop-row.active .wl-pop-acts, .wl-pop-row:focus-within .wl-pop-acts { opacity: 1; }
  .wl-pop-act {
    appearance: none; border: 1px solid transparent; background: transparent; color: var(--muted);
    font-size: 10.5px; font-family: var(--sans); line-height: 1.2; padding: 2px 5px; border-radius: 3px; cursor: pointer;
  }
  .wl-pop-act:hover { background: var(--bg); border-color: var(--border); color: var(--text); }
  .wl-pop-act.danger { font-size: 13px; line-height: 1; padding: 1px 4px; }
  .wl-pop-act.danger:hover { background: #fee2e2; border-color: #fca5a5; color: var(--down); }
  .wl-pop-in {
    flex: 1 1 auto; min-width: 0;
    border: 1px solid #0284c7; border-radius: 3px;
    padding: 2px 5px; font-size: 11.5px; font-family: var(--sans);
    color: var(--text); background: var(--bg); outline: none;
  }
  .wl-pop-confirm { font-size: 11px; color: var(--muted); flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wl-pop-form { display: flex; align-items: center; gap: 4px; padding: 4px 8px; }
  .wl-pop-add { color: #0369a1; font-weight: 600; font-size: 11.5px; }
  .wl-pop-fs {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    font-size: 12px;
    color: var(--text);
    user-select: none;
  }
  .wl-pop-fs .proj-step { width: 22px; height: 22px; font-size: 13px; }
  .wl-fs-val {
    appearance: none;
    border: 1px solid transparent;
    border-radius: 3px;
    background: transparent;
    color: var(--muted);
    font-family: var(--mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    min-width: 38px;
    padding: 2px 3px;
    text-align: center;
    cursor: default;
  }
  .wl-fs-val.custom { color: #0369a1; font-weight: 600; cursor: pointer; }
  .wl-fs-val.custom:hover { background: var(--btn-hover); border-color: var(--border); }
  .wl-pop-io {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px 4px;
  }
  .wl-pop-io .db-btn { flex: 1 1 0; text-align: center; justify-content: center; }
  .wl-pop-sync {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px 10px 6px;
    font-size: 10.5px;
    color: var(--muted);
    line-height: 1.3;
    user-select: none;
  }
  .wl-pop-sync-dot {
    width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; background: #94a3b8;
  }
  .wl-pop-sync.ok .wl-pop-sync-dot { background: var(--up); }
  .wl-pop-sync.warn .wl-pop-sync-dot { background: #d97706; }
  .wl-pop-sync.err .wl-pop-sync-dot { background: var(--down); }
  .state-pop { min-width: 248px; max-width: 292px; padding-bottom: 4px; }
  .state-pop-desc {
    padding: 0 10px 6px;
    font-size: 11px;
    line-height: 1.35;
    color: var(--muted);
  }
  .state-btn-dot {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: none;
    pointer-events: none;
    box-shadow: 0 0 0 1.5px var(--bg);
  }
  .state-btn-dot.ok { display: block; background: var(--up); }
  .state-btn-dot.warn { display: block; background: #d97706; }
  .state-btn-dot.err { display: block; background: var(--down); }
  .wl-empty { padding: 22px 14px; text-align: center; font-size: calc(11.5px * var(--wl-scale, 1)); color: var(--muted); line-height: 1.45; }
  .side-close {
    appearance: none; border: 0; background: transparent; color: var(--muted);
    font-size: 16px; line-height: 1; cursor: pointer; padding: 2px 5px; border-radius: 4px;
  }
  .side-close:hover { background: var(--btn-hover); color: var(--text); }
  .side-body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .side-body[hidden] { display: none; }
  .side-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
    font-size: 11px;
    color: var(--muted);
    flex-shrink: 0;
  }
  .side-bar .db-btn { white-space: nowrap; }
  .side-bar-acts { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
  .wl-cols {
    display: grid;
    grid-template-columns: 1fr var(--wl-col-px, 72px) var(--wl-col-chg, 56px) var(--wl-col-act, 28px);
    gap: 4px;
    padding: calc(4px * var(--wl-scale, 1)) 8px;
    border-bottom: 1px solid var(--border);
    font-size: calc(10px * var(--wl-scale, 1));
    font-weight: 600;
    text-transform: uppercase;
    color: var(--muted);
    user-select: none;
    flex-shrink: 0;
  }
  .wl-cols span { white-space: nowrap; }
  .wl-cols span:nth-child(2), .wl-cols span:nth-child(3) { text-align: right; cursor: pointer; }
  .wl-cols span:nth-child(1) { cursor: pointer; }
  .wl-list, .al-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
  }
  .wl-row {
    display: grid;
    grid-template-columns: 1fr var(--wl-col-px, 72px) var(--wl-col-chg, 56px) var(--wl-col-act, 28px);
    align-items: center;
    gap: 4px;
    padding: calc(5px * var(--wl-scale, 1)) 8px;
    border-bottom: 1px solid var(--grid);
    font-size: calc(11.5px * var(--wl-scale, 1));
    cursor: pointer;
    background: var(--bg);
    user-select: none;
    touch-action: pan-y;
  }
  .wl-row:hover { background: var(--btn-hover); }
  .wl-row.active { background: #e0f2fe; }
  .wl-row.dragging { opacity: 0.42; background: var(--surface); }
  .wl-row.drop-before { box-shadow: inset 0 2px 0 #0284c7; }
  .wl-row.drop-after { box-shadow: inset 0 -2px 0 #0284c7; }
  .wl-lead { display: flex; align-items: center; gap: 3px; min-width: 0; }
  .wl-grip {
    flex-shrink: 0;
    color: var(--muted);
    font-size: calc(10px * var(--wl-scale, 1));
    letter-spacing: calc(-2px * var(--wl-scale, 1));
    padding-right: calc(2px * var(--wl-scale, 1));
    line-height: 1;
    cursor: grab;
    opacity: 0.25;
  }
  .wl-row:hover .wl-grip { opacity: 0.85; }
  .wl-list.is-dragging, .wl-list.is-dragging * { cursor: grabbing !important; }
  .wl-sym-col { display: flex; flex-direction: column; min-width: 0; gap: 1px; }
  .wl-sym { font-family: var(--mono); font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wl-px, .wl-chg {
    display: flex; flex-direction: column; align-items: flex-end; gap: 1px;
    font-family: var(--mono); font-size: calc(11px * var(--wl-scale, 1)); text-align: right;
    font-variant-numeric: tabular-nums; white-space: nowrap; line-height: 1.25;
  }
  .wl-chg .up, .wl-chg.up { color: var(--up); }
  .wl-chg .down, .wl-chg.down { color: var(--down); }
  .wl-ext-tag {
    align-self: flex-start;
    margin-left: calc(11px * var(--wl-scale, 1));
    padding: 0 3px;
    border-radius: 2px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--muted);
    font-family: var(--mono);
    font-size: calc(8.5px * var(--wl-scale, 1));
    font-weight: 600;
    letter-spacing: 0.03em;
    line-height: 1.35;
  }
  .wl-ext-val { font-size: calc(9.5px * var(--wl-scale, 1)); color: var(--muted); opacity: 0.9; line-height: 1.2; }
  .wl-acts { display: inline-flex; justify-content: flex-end; gap: 1px; opacity: 0; }
  .wl-row:hover .wl-acts { opacity: 1; }
  .wl-acts button {
    appearance: none; border: 0; background: transparent; color: var(--muted);
    font-size: calc(11px * var(--wl-scale, 1)); cursor: pointer; padding: 1px 2px; line-height: 1;
  }
  .wl-acts button:hover { color: var(--text); }

  .stats-box {
    border-top: 1px solid var(--border);
    padding: 7px 9px;
    background: var(--surface);
    flex-shrink: 0;
  }
  .stats-box[hidden] { display: none; }
  .stats-hdr { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin-bottom: 5px; }
  .stats-title { font-size: calc(10px * var(--wl-scale, 1)); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stats-hide {
    appearance: none; border: 0; background: transparent; color: var(--muted);
    font-size: calc(13px * var(--wl-scale, 1)); line-height: 1; cursor: pointer; padding: 0 3px; border-radius: 3px; flex-shrink: 0;
  }
  .stats-hide:hover { background: var(--btn-hover); color: var(--text); }
  .stats-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: calc(4px * var(--wl-scale, 1)) 8px;
    font-size: calc(11px * var(--wl-scale, 1));
  }
  .stats-grid > div { min-width: 0; }
  .stats-grid .sk { color: var(--muted); display: block; font-size: calc(10px * var(--wl-scale, 1)); }
  .stats-grid .sv { font-family: var(--mono); color: var(--text); font-variant-numeric: tabular-nums; }

  .al-form {
    padding: 8px;
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: var(--bg);
    flex-shrink: 0;
  }
  .al-row-in { display: flex; gap: 5px; }
  .al-form select, .al-form input {
    border: 1px solid #cbd5e1; border-radius: 4px; padding: 4px 6px;
    font-size: 11.5px; color: var(--text); background: var(--bg); font-family: var(--sans);
  }
  .al-form input[type="number"] { font-family: var(--mono); width: 100%; }
  .al-item {
    display: flex; align-items: flex-start; justify-content: space-between; gap: 6px;
    padding: 6px 8px; border-bottom: 1px solid var(--grid); background: var(--bg);
    font-size: 11.5px; cursor: pointer;
  }
  .al-item:hover { background: var(--btn-hover); }
  .al-item.trig { opacity: 0.6; }
  .al-meta { font-size: 10.5px; color: var(--muted); font-family: var(--mono); }

  .nl-bar {
    padding: 7px 8px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }
  .nl-filters { display: flex; gap: 5px; }
  .nl-sel {
    flex: 1 1 0; min-width: 0;
    border: 1px solid var(--border); border-radius: 4px;
    padding: 3px 5px; font-size: 11px;
    color: var(--text); background: var(--surface);
    font-family: var(--sans); cursor: pointer;
  }
  .nl-sel:focus { outline: none; border-color: #0284c7; }
  .nl-sub {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    font-size: 10.5px; color: var(--muted);
  }
  .nl-sub-acts { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
  .nl-list { flex: 1 1 auto; overflow-y: auto; min-height: 0; }
  .nl-item {
    display: flex; flex-direction: column; gap: 3px;
    padding: 7px 9px;
    border-bottom: 1px solid var(--grid);
    border-left: 3px solid #0284c7;
    background: var(--bg);
    cursor: pointer;
  }
  .nl-item:hover { background: var(--btn-hover); }
  .nl-item.active { background: var(--btn-active); }
  .nl-item-top { display: flex; align-items: center; justify-content: space-between; gap: 5px; min-width: 0; }
  .nl-item-tags { display: inline-flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; }
  .nl-sym {
    font-size: 11.5px; font-weight: 600; color: var(--text);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .nl-badge {
    font-family: var(--mono); font-size: 9.5px; font-weight: 600;
    padding: 0 4px; border-radius: 3px; line-height: 1.45; flex-shrink: 0;
    background: var(--surface); border: 1px solid var(--border); color: var(--text);
  }
  .pt-scroll {
    flex: 1 1 auto; overflow-y: auto; min-height: 0;
    display: flex; flex-direction: column; gap: 8px;
    padding: 8px; background: var(--surface);
  }
  .pt-card {
    background: var(--bg); border: 1px solid var(--border); border-radius: 6px;
    padding: 8px; display: flex; flex-direction: column; gap: 6px; flex-shrink: 0;
  }
  .pt-card[hidden], .pt-field-row[hidden] { display: none; }
  .pt-hdr {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    font-size: 11px; font-weight: 600; color: var(--text);
  }
  .pt-bal-row {
    display: flex; align-items: center; gap: 5px; font-size: 11px; color: var(--muted);
  }
  .pt-bal-in {
    width: 82px; border: 1px solid var(--border); border-radius: 4px; padding: 2px 5px;
    font-family: var(--mono); font-size: 11px; color: var(--text); background: var(--surface);
  }
  .pt-bal-in:focus { outline: none; border-color: #0284c7; }
  .pt-grid {
    display: grid; grid-template-columns: 1fr 1fr; gap: 5px;
  }
  .pt-stat {
    background: var(--surface); border: 1px solid var(--grid); border-radius: 5px;
    padding: 5px 6px; display: flex; flex-direction: column; gap: 1px; min-width: 0;
  }
  .pt-stat-k { font-size: 9.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
  .pt-stat-v {
    font-family: var(--mono); font-size: 11.5px; font-weight: 600; color: var(--text);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .pt-stat-sub { font-family: var(--mono); font-size: 10px; color: var(--muted); }
  .pt-up { color: var(--up) !important; }
  .pt-down { color: var(--down) !important; }
  .pt-seg {
    display: flex; border: 1px solid var(--border); border-radius: 5px; overflow: hidden;
    background: var(--surface);
  }
  .pt-seg button {
    flex: 1 1 0; border: none; background: transparent; color: var(--muted);
    font-size: 11px; font-weight: 600; padding: 4px 4px; cursor: pointer;
    border-right: 1px solid var(--border);
  }
  .pt-seg button:last-child { border-right: none; }
  .pt-seg button:hover { background: var(--btn-hover); color: var(--text); }
  .pt-seg button.active { background: #e0f2fe; color: #0369a1; }
  .pt-chips { display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; }
  .pt-chip {
    border: 1px solid var(--border); border-radius: 4px; background: var(--surface);
    color: var(--text); font-family: var(--mono); font-size: 10.5px; padding: 2px 5px; cursor: pointer;
  }
  .pt-chip:hover { background: var(--btn-hover); }
  .pt-chip.active { background: #e0f2fe; border-color: #7dd3fc; color: #0369a1; font-weight: 600; }
  .pt-pct-in {
    width: 44px; border: 1px solid var(--border); border-radius: 4px; padding: 2px 4px;
    font-family: var(--mono); font-size: 11px; color: var(--text); background: var(--bg); text-align: right;
  }
  .pt-pct-in:focus { outline: none; border-color: #0284c7; }
  .pt-est { font-family: var(--mono); font-size: 10.5px; color: var(--muted); margin-left: auto; white-space: nowrap; }
  .pt-field-row { display: flex; align-items: center; gap: 5px; }
  .pt-field {
    flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 2px;
  }
  .pt-field label { font-size: 10px; color: var(--muted); font-weight: 500; }
  .pt-in-wrap { display: flex; align-items: center; gap: 2px; min-width: 0; }
  .pt-num {
    flex: 1 1 0; min-width: 0; width: 100%; border: 1px solid var(--border); border-radius: 4px;
    padding: 3px 5px; font-family: var(--mono); font-size: 11px; color: var(--text); background: var(--bg);
  }
  .pt-num:focus { outline: none; border-color: #0284c7; }
  .pt-pick-btn {
    flex: 0 0 auto; width: 22px; height: 22px; border: 1px solid var(--border); border-radius: 4px;
    background: var(--surface); color: var(--muted); font-size: 12px; line-height: 1;
    cursor: pointer; display: inline-flex; align-items: center; justify-content: center; padding: 0;
  }
  .pt-pick-btn:hover { background: var(--btn-hover); color: var(--text); }
  .pt-pick-btn.active { background: #0284c7; border-color: #0284c7; color: #ffffff; }
  .pt-acts { display: flex; gap: 6px; }
  .pt-act-btn {
    flex: 1 1 0; border: none; border-radius: 5px; padding: 6px 6px; cursor: pointer;
    font-size: 11.5px; font-weight: 600; color: #ffffff; display: flex; flex-direction: column;
    align-items: center; gap: 1px; line-height: 1.2;
  }
  .pt-act-btn small { font-family: var(--mono); font-size: 10px; font-weight: 500; opacity: 0.92; }
  .pt-act-btn.buy { background: #089981; }
  .pt-act-btn.buy:hover { background: #067a67; }
  .pt-act-btn.sell { background: #d92d20; }
  .pt-act-btn.sell:hover { background: #b42318; }
  .pt-act-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .pt-badge {
    display: inline-flex; align-items: center; padding: 1px 5px; border-radius: 3px;
    font-family: var(--mono); font-size: 10px; font-weight: 700; color: #ffffff;
  }
  .pt-badge.long { background: #089981; }
  .pt-badge.short { background: #d92d20; }
  .pt-pos-meta {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    font-family: var(--mono); font-size: 11px; color: var(--muted);
  }
  .pt-pos-btns { display: flex; gap: 4px; }
  .pt-pos-btns .db-btn { flex: 1 1 0; justify-content: center; text-align: center; }
  .pt-list { display: flex; flex-direction: column; gap: 4px; }
  .pt-ord-row, .pt-trd-row {
    background: var(--surface); border: 1px solid var(--grid); border-radius: 4px;
    padding: 5px 6px; font-size: 11px; display: flex; flex-direction: column; gap: 2px;
  }
  .pt-ord-top, .pt-trd-top {
    display: flex; align-items: center; justify-content: space-between; gap: 4px;
    font-family: var(--mono); font-size: 11px;
  }
  .pt-ord-sub, .pt-trd-sub {
    display: flex; align-items: center; justify-content: space-between; gap: 4px;
    font-family: var(--mono); font-size: 10px; color: var(--muted);
  }
  .pt-x-btn {
    border: none; background: transparent; color: var(--muted); cursor: pointer;
    font-size: 13px; line-height: 1; padding: 0 3px; border-radius: 3px;
  }
  .pt-x-btn:hover { background: var(--btn-hover); color: var(--down); }
  .pt-perf {
    display: flex; flex-wrap: wrap; gap: 4px 10px; font-family: var(--mono);
    font-size: 10.5px; color: var(--muted); padding-bottom: 4px; border-bottom: 1px solid var(--grid);
  }
  .pt-perf strong { color: var(--text); font-weight: 600; }
  .pt-empty { font-size: 11px; color: var(--muted); text-align: center; padding: 8px 4px; }
  .nl-badge.pane { color: var(--muted); font-weight: 500; }
  .nl-rm {
    appearance: none; border: 0; background: transparent; color: var(--muted);
    font-size: 13px; line-height: 1; padding: 0 3px; border-radius: 3px; cursor: pointer;
    opacity: 0; flex-shrink: 0;
  }
  .nl-item:hover .nl-rm, .nl-item.active .nl-rm, .nl-rm:focus-visible { opacity: 0.85; }
  .nl-rm:hover { opacity: 1; color: var(--down); background: var(--btn-hover); }
  .nl-txt {
    font-size: 11.5px; line-height: 1.38; color: var(--text);
    white-space: pre-wrap; word-break: break-word;
    display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
  }
  .nl-time {
    font-family: var(--mono); font-size: 10px; color: var(--muted);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .nl-confirm-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 60;
  }
  .nl-confirm-backdrop[hidden] { display: none; }
  .nl-confirm-card {
    width: min(340px, 100%);
    background: var(--bg);
    color: var(--text);
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 16px 40px rgba(15, 23, 42, 0.24);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .nl-confirm-title { font-size: 13.5px; font-weight: 600; color: var(--text); }
  .nl-confirm-meta { font-size: 11.5px; color: var(--muted); }
  .nl-confirm-preview {
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 3px solid #0284c7;
    border-radius: 4px;
    padding: 6px 8px;
    white-space: pre-wrap;
    word-break: break-word;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .nl-confirm-preview[hidden] { display: none; }
  .nl-confirm-acts {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 4px;
  }
  .nl-confirm-acts .db-btn { padding: 4px 11px; font-size: 12px; }
  .nl-confirm-del {
    background: #dc2626;
    border-color: #dc2626;
    color: #ffffff;
    font-weight: 600;
  }
  .nl-confirm-del:hover {
    background: #b91c1c;
    border-color: #b91c1c;
    color: #ffffff;
  }

  .statusbar {
    height: 25px;
    flex-shrink: 0;
    background: var(--surface);
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 0 10px;
    font-size: 11px;
    color: var(--muted);
  }
  .sb-left, .sb-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .sb-left .hint { overflow: hidden; text-overflow: ellipsis; }
  .sb-btn {
    appearance: none; border: 1px solid transparent; border-radius: 3px;
    background: transparent; color: var(--muted); font-family: var(--sans);
    font-size: 11px; font-weight: 500; padding: 1px 5px; cursor: pointer; white-space: nowrap;
  }
  .sb-btn:hover { background: var(--btn-hover); color: var(--text); }
  .sb-btn.active { background: var(--btn-active); color: var(--text); border-color: var(--btn-active-border); }
  .sb-btn.sb-locked { opacity: 0.75; cursor: default; }
  .sb-btn.sb-muted { opacity: 0.52; }
  .sb-btn[hidden] { display: none; }
  .sb-clock { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 11px; white-space: nowrap; }
  .sb-scales { display: inline-flex; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; background: var(--bg); }
  .sb-scales button {
    appearance: none; border: 0; border-right: 1px solid var(--border); background: transparent;
    color: var(--muted); font-size: 10.5px; font-weight: 500; padding: 1px 6px; cursor: pointer;
  }
  .sb-scales button:last-child { border-right: 0; }
  .sb-scales button:hover { background: var(--btn-hover); color: var(--text); }
  .sb-scales button.active { background: var(--btn-active); color: var(--text); font-weight: 600; }

  #split-grid {
    position: absolute;
    inset: 0;
    display: grid;
    gap: 2px;
    background: #cbd5e1;
    z-index: 18;
  }
  #split-grid[hidden] { display: none; }
  #split-grid.g-1x2 { grid-template-columns: 1fr 1fr; grid-template-rows: 1fr; }
  #split-grid.g-2x1 { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; }
  #split-grid.g-2x2 { grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; }
  #split-grid iframe { width: 100%; height: 100%; border: 0; background: #ffffff; }

  .rp-badge {
    display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px;
    border-radius: 4px; background: #e0f2fe; border: 1px solid #7dd3fc;
    color: #0369a1; font-size: 10.5px; font-weight: 600;
  }
  .rp-badge[hidden] { display: none; }

  body.embed .hide-embed { display: none !important; }
  body.embed .draw-rail { display: none; }
  body.embed header { padding: 4px 6px; gap: 3px; }
  body.embed .header-top { flex-wrap: nowrap; gap: 4px; overflow: hidden; }
  body.embed .title { flex-wrap: nowrap; min-width: 0; overflow: hidden; }
  body.embed .tf-strip { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  body.embed .tf-strip::-webkit-scrollbar { display: none; }
  body.embed .tf-strip button { padding: 2.5px 4px; font-size: 10.5px; }
  body.embed .sym-btn { font-size: 12.5px; padding: 2px 6px; }
  body.embed .sig-select { display: none; }
  body.embed .statusbar { padding: 0 6px; height: 22px; }
  body.embed .statusbar .hint,
  body.embed .statusbar #tz-meta { display: none; }

  body.split-mode .draw-rail,
  body.split-mode .header-bottom,
  body.split-mode .statusbar,
  body.split-mode #live-btn,
  body.split-mode .toast-wrap,
  body.split-mode .replay-bar,
  body.split-mode .hide-split { display: none !important; }
  body.split-mode .split-title { display: inline-flex !important; }
  .split-title { display: none; font-size: 12.5px; font-weight: 600; color: var(--text); align-items: center; gap: 6px; }

  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #14171c;
      --surface: #1b1f26;
      --border: #2e343e;
      --grid: #232830;
      --text: #e6eaf0;
      --muted: #9aa3b0;
      --up: #18b89a;
      --up-vol: rgba(24, 184, 154, 0.28);
      --down: #f87171;
      --down-vol: rgba(248, 113, 113, 0.26);
      --btn-hover: #252b34;
      --btn-active: #2e3642;
      --btn-active-border: #556070;
    }

    /* Keep the candle chart area & overlays strictly light on a white canvas. */
    .stage {
      background: #ffffff;
      color: #0f172a;
      color-scheme: light;
      --bg: #ffffff;
      --surface: #f8fafc;
      --border: #e2e8f0;
      --grid: #eef2f6;
      --text: #0f172a;
      --muted: #64748b;
      --up: #089981;
      --down: #d92d20;
      --btn-hover: #f1f5f9;
      --btn-active: #e2e8f0;
      --btn-active-border: #94a3b8;
    }

    .sig-select {
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%239aa3b0' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    }

    .sym-pop,
    .pop-menu,
    .ctx-menu,
    .nl-confirm-card {
      border-color: #3f4754;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.48), 0 2px 6px rgba(0, 0, 0, 0.32);
    }
    .nl-confirm-backdrop { background: rgba(0, 0, 0, 0.52); }
    .nl-confirm-del { background: #dc2626; border-color: #ef4444; color: #ffffff; }
    .nl-confirm-del:hover { background: #b91c1c; border-color: #ef4444; color: #ffffff; }

    .sym-search,
    .pop-input,
    .proj-num,
    .ma-tf-sel,
    .al-form select,
    .al-form input {
      border-color: #3f4754;
    }

    .sym-search:focus,
    .pop-input:focus,
    .proj-num:focus,
    .ma-tf-sel:focus {
      border-color: #38bdf8;
    }
    .sym-search:focus {
      box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.2);
    }

    .pop-item input[type="checkbox"],
    .vis-grp-toggle input { accent-color: #38bdf8; }
    .btn-group.ma-group .ma-cfg-btn.custom,
    .btn-group.proj-group .ma-cfg-btn.custom,
    .wl-pop-chkmark { color: #38bdf8; }
    .wl-pop-add { color: #7dd3fc; }
    .wl-pop-input { border-color: #38bdf8; }

    .proj-switch-track { background: #3f4754; }
    .proj-switch[aria-checked="true"] .proj-switch-track { background: #0284c7; }
    .proj-switch:focus-visible .proj-switch-track { outline-color: #38bdf8; }
    .proj-chip.active { background: rgba(56, 189, 248, 0.16); border-color: #38bdf8; color: #7dd3fc; }
    .proj-chip.active.up { background: rgba(24, 184, 154, 0.18); border-color: var(--up); color: var(--up); }
    .proj-chip.active.down { background: rgba(248, 113, 113, 0.18); border-color: var(--down); color: var(--down); }
    .proj-pt-badge { background: rgba(56, 189, 248, 0.16); border-color: rgba(56, 189, 248, 0.45); color: #7dd3fc; }
    .pt-seg button.active, .pt-chip.active { background: rgba(56, 189, 248, 0.16); border-color: #38bdf8; color: #7dd3fc; }
    .pt-bal-in, .pt-pct-in, .pt-num { border-color: #3f4754; }
    .pt-bal-in:focus, .pt-pct-in:focus, .pt-num:focus { border-color: #38bdf8; }

    .tool-btn.active,
    .db-btn.active,
    .rp-badge {
      background: rgba(56, 189, 248, 0.16);
      border-color: rgba(56, 189, 248, 0.48);
      color: #7dd3fc;
    }
    .db-btn.danger:hover,
    .wl-pop-act.danger:hover {
      background: rgba(248, 113, 113, 0.16);
      border-color: rgba(248, 113, 113, 0.48);
      color: var(--down);
    }
    .stage .db-btn.active { background: #e0f2fe; border-color: #7dd3fc; color: #0369a1; }
    .tool-btn.active.magnet-strong {
      background: #0284c7;
      border-color: #38bdf8;
      color: #ffffff;
    }
    .tool-btn.active.magnet-strong:hover { background: #0369a1; color: #ffffff; }
    .mag-chk { color: #38bdf8; }
    .stage .db-btn.danger:hover { background: #fee2e2; border-color: #fca5a5; color: var(--down); }

    .swatch-btn { border-color: rgba(255, 255, 255, 0.28); }
    .swatch-btn.active { outline-color: #38bdf8; }
    #ma-pop .ma-swatch { box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.28); }

    .wl-row.active { background: rgba(56, 189, 248, 0.14); }
    .wl-row.drop-before { box-shadow: inset 0 2px 0 #38bdf8; }
    .wl-row.drop-after { box-shadow: inset 0 -2px 0 #38bdf8; }
    .wl-fs-val.custom { color: #7dd3fc; }

    .live-btn.snapshot .dot { background: #38bdf8; }
    .live-btn.syncing .dot { background: #f59e0b; }
    .live-btn.paused .dot { background: #64748b; }

    #split-grid { background: #2e343e; }
  }

  @media (max-width: 1480px) {
    .header-top { gap: 4px 6px; }
    .tf-strip button { padding: 3px 3px; font-size: 10.5px; }
    .sym-btn { font-size: 13px; padding: 2px 6px; }
    .btn-group button { padding: 4px 6px; font-size: 11px; }
    .btn-group.ma-group #ma-btn { padding-right: 4px; }
    .btn-group.ma-group .ma-cfg-btn { padding: 0 3px; }
    .icon-btn { min-width: 23px; padding: 0 4px; }
    .live-btn { padding: 4px 6px; font-size: 11px; }
  }
  @media (max-width: 1380px) {
    .draw-bar, .db-line-grp, .db-note-grp { gap: 2px; }
    .draw-bar { padding: 1px 4px; }
    .draw-bar .db-btn { padding: 1px 4px; font-size: 10px; }
    .draw-bar .db-sep { margin: 0 1px; }
  }
  @media (max-height: 780px) {
    .draw-rail { padding: 4px 0; gap: 1px; }
    .tool-btn { height: 32px; }
    .tool-sep { margin: 2px 0; }
  }
</style>
</head>
<body>
<div class="app">
  <header>
    <div class="header-top">
      <span class="split-title">Multi-Chart View</span>
      <div class="title hide-split">
        <div class="sym-wrap" id="sym-wrap">
          <button type="button" id="sym-btn" class="sym-btn" aria-haspopup="listbox" aria-expanded="false" title="Switch symbol or index (/)">
            <span id="sym-label">BTC/USD</span>
            <span class="chev" aria-hidden="true">&#9662;</span>
          </button>
          <div id="sym-pop" class="sym-pop" hidden>
            <div class="sym-search-wrap">
              <input id="sym-search" class="sym-search" type="text" placeholder="Search crypto, US/HK/CN stocks, FX, futures (BTC, AAPL, 0700.HK, 600519, 茅台…)" autocomplete="off" spellcheck="false" aria-label="Search crypto, US, HK, or China stocks, forex, futures, or indices">
              <div class="sym-tabs" id="sym-tabs" role="tablist" aria-label="Symbol category">
                <button type="button" class="sym-tab active" data-cat="all" role="tab" aria-selected="true">All</button>
                <button type="button" class="sym-tab" data-cat="crypto" role="tab" aria-selected="false">Crypto</button>
                <button type="button" class="sym-tab" data-cat="stock" role="tab" aria-selected="false">US</button>
                <button type="button" class="sym-tab" data-cat="hk" role="tab" aria-selected="false">HK</button>
                <button type="button" class="sym-tab" data-cat="cn" role="tab" aria-selected="false">CN</button>
                <button type="button" class="sym-tab" data-cat="fx" role="tab" aria-selected="false">FX</button>
                <button type="button" class="sym-tab" data-cat="fut" role="tab" aria-selected="false">Futures</button>
                <button type="button" class="sym-tab" data-cat="index" role="tab" aria-selected="false">Indices</button>
              </div>
            </div>
            <div id="sym-list" class="sym-list" role="listbox" aria-label="Symbols and indices"></div>
          </div>
        </div>
        <div class="pop-wrap">
          <button type="button" id="ctype-btn" class="icon-btn" title="Chart style (Hollow Candles)" aria-haspopup="true" aria-expanded="false">
            <svg viewBox="0 0 16 16"><path d="M4 2v3m0 6v3M3 5h2v6H3zM12 3v2m0 5v3M11 5h2v5h-2z"/></svg>
          </button>
          <div id="ctype-pop" class="pop-menu" hidden>
            <div class="pop-hdr">Chart Type</div>
            <button type="button" class="pop-item active" data-ctype="hollow"><span>Hollow Candles</span></button>
            <button type="button" class="pop-item" data-ctype="candles"><span>Candles</span></button>
            <button type="button" class="pop-item" data-ctype="ha"><span>Heikin-Ashi</span></button>
            <button type="button" class="pop-item" data-ctype="bars"><span>Bars (OHLC)</span></button>
            <button type="button" class="pop-item" data-ctype="line"><span>Line</span></button>
            <button type="button" class="pop-item" data-ctype="area"><span>Area</span></button>
            <button type="button" class="pop-item" data-ctype="baseline"><span>Baseline</span></button>
          </div>
        </div>
        <div class="tf-strip" aria-label="Candle timeframes">
          <div class="btn-group tf-group" role="group" aria-label="Hourly timeframes">
            <button type="button" data-tf="1H" title="1-hour candles (local time, fetched on demand)">1H</button>
            <button type="button" data-tf="2H" title="2-hour candles (local time, fetched on demand)">2H</button>
            <button type="button" data-tf="3H" title="3-hour candles (local time, fetched on demand)">3H</button>
            <button type="button" data-tf="4H" title="4-hour candles (local time, fetched on demand)">4H</button>
            <button type="button" data-tf="6H" title="6-hour candles (local time, fetched on demand)">6H</button>
            <button type="button" data-tf="8H" title="8-hour candles (local time, fetched on demand)">8H</button>
            <button type="button" data-tf="12H" title="12-hour candles (local time, fetched on demand)">12H</button>
          </div>
          <div class="btn-group tf-group" role="group" aria-label="Daily timeframes">
            <button type="button" data-tf="1D" title="Daily candles (UTC)">1D</button>
            <button type="button" data-tf="2D" title="2-day candles (UTC, epoch-aligned)">2D</button>
            <button type="button" data-tf="3D" title="3-day candles (UTC, epoch-aligned)">3D</button>
            <button type="button" data-tf="4D" title="4-day candles (UTC, epoch-aligned)">4D</button>
          </div>
          <div class="btn-group tf-group" role="group" aria-label="Weekly timeframes">
            <button type="button" data-tf="1W" title="Weekly candles (Mon–Sun UTC)">1W</button>
            <button type="button" data-tf="2W" title="2-week candles (Monday UTC)">2W</button>
            <button type="button" data-tf="3W" title="3-week candles (Monday UTC)">3W</button>
          </div>
          <div class="btn-group tf-group" role="group" aria-label="Monthly timeframes">
            <button type="button" data-tf="1M" title="Monthly candles (UTC)">1M</button>
            <button type="button" data-tf="2M" title="2-month candles (calendar UTC)">2M</button>
            <button type="button" data-tf="3M" title="3-month candles (calendar UTC)">3M</button>
            <button type="button" data-tf="4M" title="4-month candles (calendar UTC)">4M</button>
            <button type="button" data-tf="6M" title="6-month candles (calendar UTC)">6M</button>
          </div>
          <div class="btn-group tf-group" role="group" aria-label="Yearly timeframe">
            <button type="button" data-tf="1Y" title="Yearly candles (UTC)">1Y</button>
          </div>
        </div>
      </div>
      <div class="controls">
        <div class="pop-wrap hide-split">
          <div class="btn-group ma-group" role="group" aria-label="Indicators">
            <button type="button" id="ma-btn" aria-pressed="true" title="Toggle MA1–MA5">MA</button>
            <button type="button" id="ma-cfg-btn" class="ma-cfg-btn" title="Configure MA periods" aria-label="Configure MA periods" aria-haspopup="true" aria-expanded="false">&#9662;</button>
            <button type="button" id="macd-btn" aria-pressed="true" title="Toggle MACD (12, 26, 9) · M">MACD</button>
          </div>
          <div id="ma-pop" class="pop-menu" style="width:262px;" hidden>
            <div class="ma-pop-top">
              <span class="pop-hdr" style="padding:0;">MA Periods</span>
              <select id="ma-tf-sel" class="ma-tf-sel" aria-label="Timeframe for MA periods"></select>
            </div>
            <div class="pop-pad" style="display:flex;flex-direction:column;gap:6px;" id="ma-rows"></div>
            <div class="pop-pad" style="padding-top:0;">
              <div class="ma-pop-bar">
                <button type="button" class="db-btn" id="ma-apply-grp-btn">Apply to 1D&ndash;4D</button>
                <button type="button" class="db-btn" id="ma-reset-tf-btn">Reset 1D</button>
              </div>
              <div class="proj-meta" id="ma-meta" style="margin-top:5px;">SMA &middot; 1&ndash;10000</div>
            </div>
            <div class="pop-sep" id="ma-reset-all-sep" hidden></div>
            <button type="button" class="pop-item" id="ma-reset-all-btn" hidden><span>Reset all timeframes</span><span class="pop-k" id="ma-custom-cnt"></span></button>
          </div>
        </div>
        <div class="pop-wrap hide-split">
          <button type="button" id="fx-btn" class="icon-btn" title="Indicators &amp; overlays" aria-haspopup="true" aria-expanded="false">
            <svg viewBox="0 0 16 16"><path d="M2 12l3.5-4.5 3 2.5L14 4"/></svg><span>Fx</span>
          </button>
          <div id="fx-pop" class="pop-menu right" hidden>
            <div class="pop-hdr">Overlays</div>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="bb">Bollinger Bands</span><span class="pop-k">20, 2</span></label>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="ema">EMA Ribbon</span><span class="pop-k">9/21/50/200</span></label>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="vwap">VWAP</span><span class="pop-k">Day / YTD</span></label>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="st">Supertrend</span><span class="pop-k">10, 3</span></label>
            <div class="pop-sep"></div>
            <div class="pop-hdr">Oscillators &amp; Panes</div>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="vol" checked>Volume</span><span class="pop-k">MA(3)</span></label>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="rsi">RSI</span><span class="pop-k">14</span></label>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="stoch">Stochastic</span><span class="pop-k">14, 3, 3</span></label>
            <label class="pop-item"><span class="pop-left"><input type="checkbox" data-ind="atr">ATR</span><span class="pop-k">14</span></label>
            <div class="pop-sep"></div>
            <button type="button" class="pop-item" id="reset-panes-btn"><span>Reset pane heights</span></button>
          </div>
        </div>
        <div class="pop-wrap hide-split">
          <div class="btn-group proj-group" role="group" aria-label="Projected candles">
            <button type="button" id="proj-btn" class="icon-btn active" aria-pressed="true" title="Projected candles: On (3 · 0%) · Click to hide">
              <svg viewBox="0 0 16 16"><path d="M3.8 2.8v2.7m0 5v2.7M2.6 5.5h2.4v5H2.6z"/><path d="M8 2.5v11" stroke-dasharray="1.8 2" opacity="0.65"/><rect x="10.8" y="4.2" width="2.6" height="5.8" stroke-dasharray="1.6 1.2"/></svg>
            </button>
            <button type="button" id="proj-cfg-btn" class="ma-cfg-btn" title="Configure projected candles" aria-label="Configure projected candles" aria-haspopup="true" aria-expanded="false">&#9662;</button>
          </div>
          <div id="proj-pop" class="pop-menu right" style="width:272px;max-height:calc(100vh - 64px);overflow-y:auto;" hidden>
            <div class="proj-pop-top">
              <span class="pop-hdr" id="proj-pop-hdr" style="padding:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;">Projected Candles</span>
              <button type="button" id="proj-toggle" class="proj-switch" role="switch" aria-checked="true" aria-label="Show projected candles">
                <span class="proj-switch-track"><span class="proj-switch-thumb"></span></span>
                <span class="proj-switch-txt" id="proj-toggle-txt">On</span>
              </button>
            </div>
            <div class="pop-pad proj-body" id="proj-body" style="display:flex;flex-direction:column;gap:8px;padding-bottom:6px;">
              <div class="proj-row">
                <span class="proj-lbl">Bars</span>
                <div class="proj-ctrl">
                  <button type="button" class="proj-step" id="proj-dec" aria-label="Decrease projected bars">&minus;</button>
                  <input type="number" id="proj-count" class="proj-num" min="0" max="400" step="1" value="3" aria-label="Number of projected bars">
                  <button type="button" class="proj-step" id="proj-inc" aria-label="Increase projected bars">+</button>
                </div>
              </div>
              <div class="proj-chips" id="proj-count-chips">
                <button type="button" class="proj-chip" data-pcount="0">0</button>
                <button type="button" class="proj-chip" data-pcount="3">3</button>
                <button type="button" class="proj-chip" data-pcount="5">5</button>
                <button type="button" class="proj-chip" data-pcount="10">10</button>
                <button type="button" class="proj-chip" data-pcount="20">20</button>
              </div>
              <div class="pop-sep" style="margin:2px -10px;"></div>
              <div class="proj-row">
                <span class="proj-lbl">Target price</span>
                <div class="proj-ctrl">
                  <input type="number" id="proj-target" class="proj-num wide" style="width:110px;" min="0" step="any" placeholder="Current" aria-label="Target price for projected bars">
                  <button type="button" class="proj-step" id="proj-target-clr" title="Clear target price (flat 0%)" aria-label="Clear target price">&times;</button>
                </div>
              </div>
              <div class="pop-sep" style="margin:2px -10px;"></div>
              <div class="proj-row">
                <span class="proj-lbl">Wave form</span>
                <span class="proj-unit" id="proj-wave-hint" style="font-size:10.5px;"></span>
              </div>
              <div class="proj-chips proj-wave-chips" id="proj-wave-chips" role="group" aria-label="Elliott wave form">
                <button type="button" class="proj-chip" data-pwave="line" title="Straight geometric trend (no corrections)">Straight</button>
                <button type="button" class="proj-chip" data-pwave="impulse" title="Motive: 5-wave impulse (1-2-3-4-5, Fibonacci ratios)">Impulse 1&ndash;5</button>
                <button type="button" class="proj-chip" data-pwave="diag" title="Motive: 5-wave contracting diagonal (overlapping)">Diagonal 1&ndash;5</button>
                <button type="button" class="proj-chip" data-pwave="zigzag" title="Correction: 3-wave zigzag (A-B-C, sharp)">Zigzag A&ndash;C</button>
                <button type="button" class="proj-chip" data-pwave="flat" title="Correction: 3-wave flat (A-B-C, sideways)">Flat A&ndash;C</button>
                <button type="button" class="proj-chip" data-pwave="triangle" title="Correction: 5-wave contracting triangle (A-B-C-D-E)">Triangle A&ndash;E</button>
              </div>
              <div id="proj-pts-sec" class="proj-pts-sec" hidden>
                <div class="pop-sep" style="margin:2px -10px;"></div>
                <div class="proj-pts-hdr">
                  <span class="proj-lbl">Turning points</span>
                  <button type="button" class="proj-pts-rst" id="proj-pts-reset" title="Reset turning points to Fibonacci defaults">Reset pts</button>
                </div>
                <div class="proj-pts-hint" id="proj-pts-hint">Drag handles on chart or edit below</div>
                <div class="proj-pts-cols" id="proj-pts-cols">
                  <span></span><span>Bar</span><span>Price</span>
                </div>
                <div class="proj-pts-list" id="proj-pts-list"></div>
              </div>
            </div>
            <div class="proj-meta" id="proj-meta" style="padding:0 10px 6px;">3 bars &middot; flat (0%)</div>
            <div class="pop-sep"></div>
            <button type="button" class="pop-item" id="proj-reset-btn"><span>Reset to default</span><span class="pop-k">3 &middot; flat</span></button>
          </div>
        </div>
        <select id="sig-select" class="sig-select hide-split" aria-label="Strategy signal markers" title="Strategy signal markers (1D)">
          <option value="off">Signals: Off</option>
          <option value="hybrid">Hybrid SAR</option>
          <option value="r2">R2 Contrarian</option>
          <option value="s8c">S8c Long-Only</option>
          <option value="dip">Dip Watch</option>
        </select>
        <div class="btn-group pop-group" role="group" aria-label="Chart tools">
          <div class="pop-wrap hide-split">
            <button type="button" id="cmp-btn" class="icon-btn" title="Compare / overlay symbol (% change)" aria-haspopup="true" aria-expanded="false" style="border:0;border-right:1px solid var(--border);border-radius:0;height:25px;">
              <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><path d="M8 5.2v5.6M5.2 8h5.6"/></svg>
            </button>
            <div id="cmp-pop" class="pop-menu right" style="width:260px;" hidden>
              <div class="pop-pad">
                <input id="cmp-search" class="pop-input" type="text" placeholder="Add symbol to compare (ETH, SPY, GC1!, DXY…)" autocomplete="off" spellcheck="false">
              </div>
              <div id="cmp-list" style="max-height:220px;overflow-y:auto;"></div>
            </div>
          </div>
          <button type="button" id="replay-btn" class="icon-btn hide-split" title="Bar Replay (click a bar or use Random to practice history)">
            <svg viewBox="0 0 16 16"><path d="M3 4v8M13 4L7.5 8 13 12V4z"/></svg>
          </button>
          <div class="pop-wrap hide-embed">
            <button type="button" id="layout-btn" class="icon-btn" title="Multi-chart layout" aria-haspopup="true" aria-expanded="false" style="border:0;border-right:1px solid var(--border);border-radius:0;height:25px;">
              <svg viewBox="0 0 16 16"><rect x="2.2" y="2.5" width="11.6" height="11" rx="1"/><path d="M8 2.5v11"/></svg>
            </button>
            <div id="layout-pop" class="pop-menu right" hidden>
              <div class="pop-hdr">Chart Layout</div>
              <button type="button" class="pop-item active" data-layout="1x1"><span>Single (1 &times; 1)</span></button>
              <button type="button" class="pop-item" data-layout="1x2"><span>Side-by-side (1 &times; 2)</span></button>
              <button type="button" class="pop-item" data-layout="2x1"><span>Stacked (2 &times; 1)</span></button>
              <button type="button" class="pop-item" data-layout="2x2"><span>Grid (2 &times; 2)</span></button>
            </div>
          </div>
          <button type="button" id="snap-btn" class="icon-btn hide-split" title="Save chart snapshot (PNG)">
            <svg viewBox="0 0 16 16"><path d="M2.2 5.2h2.2l1.1-1.7h5l1.1 1.7h2.2v7.6H2.2z"/><circle cx="8" cy="9" r="2.2"/></svg>
          </button>
          <button type="button" id="fs-btn" class="icon-btn hide-embed" title="Toggle fullscreen">
            <svg viewBox="0 0 16 16"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>
          </button>
          <div class="pop-wrap hide-embed">
            <button type="button" id="state-btn" class="icon-btn" title="Data &amp; backup (user_state.json)" aria-haspopup="true" aria-expanded="false" aria-label="Data and backup" style="border:0;border-right:1px solid var(--border);border-radius:0;height:25px;position:relative;">
              <svg viewBox="0 0 16 16"><path d="M3 2.5h7.8l2.2 2.2v8.3a.5.5 0 01-.5.5h-9a.5.5 0 01-.5-.5V3a.5.5 0 01.5-.5z"/><path d="M5.5 2.5v3.2h4.2V2.5M5 13.5V9.2h6v4.3"/></svg>
              <span class="state-btn-dot" id="state-btn-dot" aria-hidden="true"></span>
            </button>
            <div id="state-pop" class="pop-menu right state-pop" hidden>
              <div class="pop-hdr">Data &amp; Backup (user_state.json)</div>
              <div class="state-pop-desc">Includes watchlists, notes, drawings, alerts, and chart settings.</div>
              <div class="wl-pop-sync" id="state-sync-row"><span class="wl-pop-sync-dot" aria-hidden="true"></span><span class="wl-pop-sync-txt">Saved in browser only</span></div>
              <div id="state-fsa-sec" hidden>
                <div class="pop-sep"></div>
                <div class="pop-hdr">Auto-save to local file</div>
                <div class="wl-pop-io" id="state-fsa-row"></div>
              </div>
              <div class="pop-sep"></div>
              <div class="pop-hdr">Manual backup</div>
              <div class="wl-pop-io">
                <button type="button" class="db-btn" id="state-export-btn" title="Download watchlists, notes, drawings, and chart settings as user_state.json">Export&hellip;</button>
                <button type="button" class="db-btn" id="state-import-btn" title="Load watchlists, notes, drawings, and chart settings from a JSON file">Import&hellip;</button>
              </div>
            </div>
          </div>
          <button type="button" id="notes-panel-btn" class="icon-btn hide-embed" title="Note list (Alt+L)">
            <svg viewBox="0 0 16 16"><path d="M3 3h10a1 1 0 011 1v6.2a1 1 0 01-1 1H9.8L8 13.6l-1.8-2.4H3a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M5 6.2h6M5 8.5h4.2"/></svg>
          </button>
          <button type="button" id="panel-btn" class="icon-btn hide-embed" title="Watchlist (Alt+W)">
            <svg viewBox="0 0 16 16"><rect x="2.2" y="2.5" width="11.6" height="11" rx="1"/><path d="M10 2.5v11"/></svg>
          </button>
        </div>
        <button type="button" class="live-btn syncing hide-split" id="live-btn" aria-pressed="true" title="Connecting to Coinbase...">
          <span class="dot" aria-hidden="true"></span>
          <span id="live-label">Syncing</span>
        </button>
      </div>
    </div>
    <div class="header-bottom">
      <div class="readout" id="readout" aria-live="off"></div>
      <div class="draw-bar" id="draw-bar" role="toolbar" aria-label="Selected drawing options" hidden>
        <button type="button" class="swatch-btn" data-dcol="#0284c7" style="background:#0284c7" title="Blue"></button>
        <button type="button" class="swatch-btn" data-dcol="#0f172a" style="background:#0f172a" title="Slate"></button>
        <button type="button" class="swatch-btn" data-dcol="#089981" style="background:#089981" title="Green"></button>
        <button type="button" class="swatch-btn" data-dcol="#d92d20" style="background:#d92d20" title="Red"></button>
        <button type="button" class="swatch-btn" data-dcol="#d97706" style="background:#d97706" title="Amber"></button>
        <button type="button" class="swatch-btn" data-dcol="#db2777" style="background:#db2777" title="Pink"></button>
        <span class="db-sep"></span>
        <span class="db-line-grp" id="db-line-grp">
          <button type="button" class="db-btn" data-dw="1" title="1px">1px</button>
          <button type="button" class="db-btn" data-dw="1.5" title="1.5px">1.5</button>
          <button type="button" class="db-btn" data-dw="2.5" title="2.5px">2.5</button>
          <span class="db-sep"></span>
          <button type="button" class="db-btn" data-ds="solid" title="Solid">&mdash;</button>
          <button type="button" class="db-btn" data-ds="dashed" title="Dashed">---</button>
          <button type="button" class="db-btn" data-ds="dotted" title="Dotted">&middot;&middot;&middot;</button>
        </span>
        <span class="db-note-grp" id="db-note-grp" hidden>
          <span class="db-fs-grp" role="group" aria-label="Note text size">
            <button type="button" id="db-fs-dec" title="Decrease text size">&minus;</button>
            <button type="button" id="db-fs-val" class="db-fs-val" title="Reset text size to 13px">13px</button>
            <button type="button" id="db-fs-inc" title="Increase text size">+</button>
          </span>
          <button type="button" class="db-btn" id="db-note-edit" title="Edit note text">Edit</button>
        </span>
        <span class="db-sep"></span>
        <button type="button" class="db-btn" id="db-ext" title="Extend line right" hidden>Ext</button>
        <button type="button" class="db-btn" id="db-ext-l" title="Extend lines left" hidden>Ext L</button>
        <button type="button" class="db-btn" id="db-ext-r" title="Extend lines right" hidden>Ext R</button>
        <div class="pop-wrap">
          <button type="button" class="db-btn db-vis-btn" id="db-vis" title="Visible on all timeframes" aria-haspopup="true" aria-expanded="false">All TF</button>
          <div id="db-vis-pop" class="pop-menu right" style="width:260px;" hidden>
            <div class="pop-hdr">Visibility on Timeframes</div>
            <div class="pop-pad" style="display:flex;flex-direction:column;gap:8px;">
              <div class="proj-chips" id="db-vis-presets">
                <button type="button" class="proj-chip" data-vp="all">All</button>
                <button type="button" class="proj-chip" data-vp="only" id="db-vp-only">Only 1D</button>
                <button type="button" class="proj-chip" data-vp="below" id="db-vp-below">&le; 1D</button>
                <button type="button" class="proj-chip" data-vp="above" id="db-vp-above">&ge; 1D</button>
              </div>
              <div class="pop-sep" style="margin:2px -10px;"></div>
              <div id="db-vis-groups" style="display:flex;flex-direction:column;gap:6px;"></div>
              <div class="proj-meta" id="db-vis-meta">Visible on all 20 timeframes</div>
            </div>
          </div>
        </div>
        <button type="button" class="db-btn" id="db-clone" title="Clone drawing">Clone</button>
        <button type="button" class="db-btn danger" id="db-del" title="Delete (Del)">Del</button>
      </div>
      <div class="hdr-right-info">
        <span class="rp-badge" id="rp-badge" hidden>REPLAY</span>
        <div class="hdr-right-info" id="compare-pills"></div>
      </div>
    </div>
  </header>
  <div class="workspace">
    <nav class="draw-rail" id="draw-rail" aria-label="Drawing tools">
      <button type="button" class="tool-btn active" data-tool="select" title="Cursor / Crosshair (1 · Esc)"><svg viewBox="0 0 16 16"><path d="M8 2v4m0 4v4M2 8h4m4 0h4"/></svg></button>
      <button type="button" class="tool-btn" data-tool="trend" title="Trendline (Alt+T)"><svg viewBox="0 0 16 16"><circle cx="3.2" cy="12.5" r="1.2"/><circle cx="12.8" cy="3.5" r="1.2"/><path d="M4.1 11.6l7.8-7.2"/></svg></button>
      <button type="button" class="tool-btn" data-tool="ray" title="Ray (Alt+E)"><svg viewBox="0 0 16 16"><circle cx="3.2" cy="12.2" r="1.2"/><path d="M4.2 11.3L13.5 3m0 0h-3m3 0v3"/></svg></button>
      <button type="button" class="tool-btn" data-tool="channel" title="Parallel Channel (Alt+C · 3 clicks)"><svg viewBox="0 0 16 16"><path d="M2 10.5L11.5 2.5M4.5 13.5L14 5.5"/><path d="M3.2 12L12.8 4" stroke-dasharray="1.6 1.8" stroke-width="1"/></svg></button>
      <button type="button" class="tool-btn" data-tool="hline" title="Horizontal Line (Alt+H)"><svg viewBox="0 0 16 16"><path d="M1.8 8h12.4"/><circle cx="8" cy="8" r="1.3"/></svg></button>
      <button type="button" class="tool-btn" data-tool="hray" title="Horizontal Ray (Alt+J)"><svg viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.2"/><path d="M4.8 8h9.4"/></svg></button>
      <button type="button" class="tool-btn" data-tool="vline" title="Vertical Line (Alt+V)"><svg viewBox="0 0 16 16"><path d="M8 1.8v12.4"/><circle cx="8" cy="8" r="1.3"/></svg></button>
      <button type="button" class="tool-btn" data-tool="text" title="Text Label (Alt+N)"><svg viewBox="0 0 16 16"><path d="M3.2 3.5h9.6M8 3.5v9.2M6.2 12.7h3.6"/></svg></button>
      <button type="button" class="tool-btn" data-tool="note" title="Note Marker (Alt+M · any panel)"><svg viewBox="0 0 16 16"><path d="M3 3h10a1 1 0 011 1v6.2a1 1 0 01-1 1H9.8L8 13.6l-1.8-2.4H3a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M5 6.2h6M5 8.5h4.2"/></svg></button>
      <button type="button" class="tool-btn" data-tool="prange" title="Price Range (Alt+P)"><svg viewBox="0 0 16 16"><path d="M2.5 3h11M2.5 13h11M8 4v8M6 6l2-2 2 2M6 10l2 2 2-2"/></svg></button>
      <button type="button" class="tool-btn" data-tool="ptarget" title="Price Target (Alt+R · 4 clicks: top, left, right, break)"><svg viewBox="0 0 16 16"><path d="M1.8 10L11 7.2"/><path d="M6.2 2.4v6.2" stroke-dasharray="1.6 1.4"/><path d="M12.4 7.2v6.2m0 0l-1.9-2m1.9 2l1.9-2"/><circle cx="6.2" cy="2.4" r="1.1"/><circle cx="12.4" cy="7.2" r="1.1"/></svg></button>
      <button type="button" class="tool-btn" data-tool="measure" title="Measure / Ruler (Shift+Drag)"><svg viewBox="0 0 16 16"><path d="M2.5 11.5l9-9 2 2-9 9zM6 8l1.2 1.2M8.5 5.5l1.2 1.2"/></svg></button>
      <div class="tool-sep"></div>
      <div class="tool-menu-wrap pop-wrap" id="magnet-wrap">
        <button type="button" class="tool-btn" id="magnet-btn" title="Magnet mode (snap to OHLC)"><svg viewBox="0 0 16 16"><path d="M4 3v5a4 4 0 008 0V3M4 5.5h2M10 5.5h2"/></svg></button>
        <button type="button" class="tool-menu-caret" id="magnet-menu-btn" title="Magnet strength options" aria-label="Magnet strength options" aria-haspopup="menu" aria-expanded="false"><svg viewBox="0 0 6 6"><path d="M6 0v6H0z"/></svg></button>
      </div>
      <button type="button" class="tool-btn" id="lock-draw-btn" title="Lock all drawings"><svg viewBox="0 0 16 16"><rect x="3.5" y="7.2" width="9" height="6.2" rx="1"/><path d="M5.5 7.2V5.4a2.5 2.5 0 015 0v1.8"/></svg></button>
      <button type="button" class="tool-btn" id="hide-draw-btn" title="Hide / show drawings"><svg viewBox="0 0 16 16"><path d="M1.8 8s2.4-4 6.2-4 6.2 4 6.2 4-2.4 4-6.2 4-6.2-4-6.2-4z"/><circle cx="8" cy="8" r="1.6"/></svg></button>
      <div class="tool-sep"></div>
      <button type="button" class="tool-btn" id="undo-btn" title="Undo drawing (Ctrl/Cmd+Z)" disabled><svg viewBox="0 0 16 16"><path d="M4.5 6.2H2v-2.5M2.3 6A5.5 5.5 0 1113 10.5"/></svg></button>
      <button type="button" class="tool-btn" id="redo-btn" title="Redo drawing (Ctrl/Cmd+Y)" disabled><svg viewBox="0 0 16 16"><path d="M11.5 6.2H14v-2.5M13.7 6A5.5 5.5 0 103 10.5"/></svg></button>
      <button type="button" class="tool-btn" id="clear-draw-btn" title="Remove all drawings for this symbol"><svg viewBox="0 0 16 16"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg></button>
    </nav>
    <div class="stage-wrap">
      <div class="stage" id="stage">
        <canvas id="chart"></canvas>
        <div class="ma-legend" id="ma-legend" aria-label="Moving averages" hidden></div>
        <input type="text" id="text-editor" class="text-editor" placeholder="Enter label…" hidden>
        <div class="draw-lbl-pop" id="draw-lbl-pop" aria-hidden="true" hidden></div>
        <div class="note-pop" id="note-pop" role="dialog" aria-label="Chart note" hidden>
          <div class="note-pop-hdr">
            <span class="note-pop-meta" id="note-pop-meta"></span>
            <div class="note-pop-acts">
              <span class="note-fs-grp" role="group" aria-label="Note text size">
                <button type="button" id="note-fs-dec" title="Decrease text size">&minus;</button>
                <button type="button" id="note-fs-val" class="note-fs-val" title="Reset text size to 13px">13px</button>
                <button type="button" id="note-fs-inc" title="Increase text size">+</button>
              </span>
              <button type="button" class="note-pop-btn" id="note-pop-edit-btn" title="Edit note">Edit</button>
              <button type="button" class="note-pop-btn close" id="note-pop-close" title="Close (Esc)">&times;</button>
            </div>
          </div>
          <div class="note-pop-body" id="note-pop-body"></div>
          <div class="note-pop-edit" id="note-pop-edit" hidden>
            <textarea id="note-pop-ta" class="note-pop-ta" placeholder="Write a note…"></textarea>
            <div class="note-pop-ftr">
              <span id="note-pop-hint">Ctrl+Enter to save &middot; Esc to cancel</span>
              <div class="note-pop-ftr-acts">
                <button type="button" class="note-pop-btn" id="note-pop-cancel">Cancel</button>
                <button type="button" class="note-pop-btn primary" id="note-pop-save">Save</button>
              </div>
            </div>
          </div>
        </div>
        <div class="toast-wrap" id="toast-wrap"></div>
        <div class="stage-overlay" id="stage-overlay" role="status" aria-live="polite">
          <span id="overlay-text"></span>
          <button type="button" id="overlay-retry" hidden>Retry</button>
        </div>
      </div>
      <div class="replay-bar" id="replay-bar" hidden>
        <span class="rp-date" id="rp-date">Click a bar…</span>
        <button type="button" class="db-btn" id="rp-back" title="Step back">&lsaquo;</button>
        <button type="button" class="db-btn" id="rp-play" title="Play / Pause">Play</button>
        <button type="button" class="db-btn" id="rp-step" title="Step forward">&rsaquo;</button>
        <select id="rp-speed" title="Replay speed">
          <option value="800" selected>1&times;</option>
          <option value="350">2&times;</option>
          <option value="120">5&times;</option>
        </select>
        <button type="button" class="db-btn" id="rp-pick" title="Pick another start bar">Jump</button>
        <span class="db-sep"></span>
        <select id="rp-pool" title="Random replay symbol pool">
          <option value="curated" selected>Mix</option>
          <option value="wl">Watchlist</option>
          <option value="all">All (24k)</option>
          <option value="us">US</option>
          <option value="hkcn">HK/CN</option>
          <option value="crypto">Crypto</option>
          <option value="fxfut">FX/Fut</option>
          <option value="index">Indices</option>
        </select>
        <button type="button" class="db-btn" id="rp-rand" title="Pick a random hidden symbol and start near the first 50% of daily bars">Random</button>
        <button type="button" class="db-btn" id="rp-paper-btn" title="Toggle Paper Trading panel" hidden>Paper</button>
        <button type="button" class="db-btn active" id="rp-reveal" title="Reveal hidden symbol, date, and real prices" hidden>Reveal</button>
        <button type="button" class="db-btn danger" id="rp-exit" title="Exit replay (Esc)">Exit</button>
      </div>
      <div id="split-grid" hidden></div>
    </div>
    <aside class="side-panel hide-embed" id="side-panel" hidden aria-label="Watchlist and alerts">
      <div class="side-hdr">
        <div class="pop-wrap wl-menu-wrap">
          <button type="button" class="side-tab wl-sel-btn active" id="wl-sel-btn" data-stab="wl" aria-haspopup="true" aria-expanded="false" title="Switch or manage watchlists">
            <span class="wl-sel-name" id="wl-sel-name">Watchlist</span>
            <span class="wl-sel-caret" aria-hidden="true">&#9662;</span>
          </button>
          <div class="pop-menu wl-pop" id="wl-pop" hidden></div>
        </div>
        <button type="button" class="side-tab" id="side-tab-nl" data-stab="nl" title="All note markers (Alt+L)">Notes<span class="nl-tab-cnt" id="nl-tab-cnt" hidden></span></button>
        <button type="button" class="side-tab" id="side-tab-pt" data-stab="pt" title="Replay Paper Trading" hidden>Paper</button>
        <button type="button" class="side-tab" id="side-tab-al" data-stab="al" hidden>Alerts</button>
        <button type="button" class="side-close" id="side-close" title="Close panel">&times;</button>
      </div>
      <div class="side-body" id="stab-wl">
        <div class="side-bar">
          <button type="button" class="db-btn" id="wl-add-btn">+ Add current</button>
          <span class="side-bar-acts">
            <button type="button" class="db-btn active" id="wl-details-btn" title="Show or hide symbol details" aria-pressed="true">Details</button>
            <button type="button" class="db-btn" id="wl-refresh-btn" title="Refresh quotes">Refresh</button>
          </span>
        </div>
        <div class="wl-cols">
          <span data-wsort="sym">Symbol</span>
          <span data-wsort="px">Last</span>
          <span data-wsort="chg">Chg%</span>
          <span></span>
        </div>
        <div class="wl-list" id="wl-list"></div>
        <div class="stats-box" id="stats-box">
          <div class="stats-hdr">
            <div class="stats-title" id="stats-title">Details</div>
            <button type="button" class="stats-hide" id="stats-hide-btn" title="Hide details" aria-label="Hide details">&times;</button>
          </div>
          <div class="stats-grid" id="stats-grid"></div>
        </div>
      </div>
      <div class="side-body" id="stab-nl" hidden>
        <div class="nl-bar">
          <div class="nl-filters">
            <select id="nl-sym-sel" class="nl-sel" aria-label="Filter notes by symbol"></select>
            <select id="nl-tf-sel" class="nl-sel" aria-label="Filter notes by timeframe"></select>
          </div>
          <div class="nl-sub">
            <span id="nl-count">0 notes</span>
            <span class="nl-sub-acts">
              <button type="button" class="db-btn" id="nl-clear-btn" title="Clear filters" hidden>Clear</button>
              <button type="button" class="db-btn" id="nl-sort-btn" title="Toggle sort order">Newest &darr;</button>
              <button type="button" class="db-btn" id="nl-add-btn" title="Add note marker on chart (Alt+M)">+ Add</button>
            </span>
          </div>
        </div>
        <div class="nl-list" id="nl-list"></div>
      </div>
      <div class="side-body" id="stab-pt" hidden>
        <div class="pt-scroll">
          <div class="pt-card">
            <div class="pt-hdr">
              <span>Paper Account</span>
              <span class="pt-bal-row">
                <label for="pt-start-bal">Start $</label>
                <input type="number" id="pt-start-bal" class="pt-bal-in" min="100" step="1000" value="100000" title="Starting balance for new replay sessions">
                <button type="button" class="db-btn danger" id="pt-reset-btn" title="Reset paper trading session">Reset</button>
              </span>
            </div>
            <div class="pt-grid">
              <div class="pt-stat">
                <span class="pt-stat-k">Equity</span>
                <span class="pt-stat-v" id="pt-eq">$100,000.00</span>
                <span class="pt-stat-sub" id="pt-eq-pct">0.00%</span>
              </div>
              <div class="pt-stat">
                <span class="pt-stat-k">Available</span>
                <span class="pt-stat-v" id="pt-avail">$100,000.00</span>
                <span class="pt-stat-sub" id="pt-used">Used $0</span>
              </div>
              <div class="pt-stat">
                <span class="pt-stat-k">Unrealized</span>
                <span class="pt-stat-v" id="pt-unrl">$0.00</span>
              </div>
              <div class="pt-stat">
                <span class="pt-stat-k">Realized</span>
                <span class="pt-stat-v" id="pt-real">$0.00</span>
              </div>
            </div>
          </div>

          <div class="pt-card">
            <div class="pt-hdr">
              <span>Order Ticket</span>
              <span class="pt-est" id="pt-mark-lbl">Mark &mdash;</span>
            </div>
            <div class="pt-seg" id="pt-ord-type" role="tablist" aria-label="Order type">
              <button type="button" data-ot="market" class="active">Market</button>
              <button type="button" data-ot="limit">Limit</button>
              <button type="button" data-ot="stop">Stop</button>
            </div>
            <div class="pt-chips" id="pt-size-chips">
              <button type="button" class="pt-chip" data-pct="10">10%</button>
              <button type="button" class="pt-chip active" data-pct="25">25%</button>
              <button type="button" class="pt-chip" data-pct="50">50%</button>
              <button type="button" class="pt-chip" data-pct="100">100%</button>
              <input type="number" id="pt-pct" class="pt-pct-in" min="1" max="100" step="1" value="25" aria-label="Order size percent of equity">
              <span class="pt-est" id="pt-est-usd">$25,000</span>
            </div>
            <div class="pt-field-row" id="pt-price-row" hidden>
              <div class="pt-field">
                <label for="pt-price" id="pt-price-lbl">Limit Price</label>
                <div class="pt-in-wrap">
                  <input type="number" id="pt-price" class="pt-num" step="any" placeholder="Click chart or enter">
                  <button type="button" class="pt-pick-btn" data-ptpick="entry" title="Pick entry price from chart">&#8982;</button>
                </div>
              </div>
            </div>
            <div class="pt-field-row">
              <div class="pt-field">
                <label for="pt-sl">Stop Loss (opt)</label>
                <div class="pt-in-wrap">
                  <input type="number" id="pt-sl" class="pt-num" step="any" placeholder="SL price">
                  <button type="button" class="pt-pick-btn" data-ptpick="sl" title="Pick Stop Loss from chart">&#8982;</button>
                </div>
              </div>
              <div class="pt-field">
                <label for="pt-tp">Take Profit (opt)</label>
                <div class="pt-in-wrap">
                  <input type="number" id="pt-tp" class="pt-num" step="any" placeholder="TP price">
                  <button type="button" class="pt-pick-btn" data-ptpick="tp" title="Pick Take Profit from chart">&#8982;</button>
                </div>
              </div>
            </div>
            <div class="pt-acts">
              <button type="button" class="pt-act-btn buy" id="pt-buy-btn">
                <span id="pt-buy-lbl">Buy / Long</span>
                <small id="pt-buy-px">&mdash;</small>
              </button>
              <button type="button" class="pt-act-btn sell" id="pt-sell-btn">
                <span id="pt-sell-lbl">Sell / Short</span>
                <small id="pt-sell-px">&mdash;</small>
              </button>
            </div>
          </div>

          <div class="pt-card" id="pt-pos-card" hidden>
            <div class="pt-hdr">
              <span><span class="pt-badge long" id="pt-pos-badge">LONG</span> <span id="pt-pos-qty">0 u</span></span>
              <span id="pt-pos-pnl">$0.00 (0.00%)</span>
            </div>
            <div class="pt-pos-meta">
              <span id="pt-pos-avg">Avg &mdash;</span>
              <span id="pt-pos-val">Val &mdash;</span>
            </div>
            <div class="pt-field-row">
              <div class="pt-field">
                <label for="pt-pos-sl">Position SL</label>
                <div class="pt-in-wrap">
                  <input type="number" id="pt-pos-sl" class="pt-num" step="any" placeholder="None">
                  <button type="button" class="pt-pick-btn" data-ptpick="pos-sl" title="Pick Position SL from chart">&#8982;</button>
                </div>
              </div>
              <div class="pt-field">
                <label for="pt-pos-tp">Position TP</label>
                <div class="pt-in-wrap">
                  <input type="number" id="pt-pos-tp" class="pt-num" step="any" placeholder="None">
                  <button type="button" class="pt-pick-btn" data-ptpick="pos-tp" title="Pick Position TP from chart">&#8982;</button>
                </div>
              </div>
              <button type="button" class="db-btn active" id="pt-pos-sltp-btn" style="align-self:flex-end;height:24px;">Set</button>
            </div>
            <div class="pt-pos-btns">
              <button type="button" class="db-btn" id="pt-close50-btn">Close 50%</button>
              <button type="button" class="db-btn danger" id="pt-close-btn">Close All</button>
              <button type="button" class="db-btn" id="pt-rev-btn">Reverse</button>
            </div>
          </div>

          <div class="pt-card" id="pt-orders-card" hidden>
            <div class="pt-hdr">
              <span id="pt-orders-title">Pending Orders (0)</span>
              <button type="button" class="db-btn danger" id="pt-cancel-all-btn">Cancel All</button>
            </div>
            <div class="pt-list" id="pt-orders-list"></div>
          </div>

          <div class="pt-card">
            <div class="pt-hdr">
              <span id="pt-hist-title">Trade History (0)</span>
            </div>
            <div class="pt-perf" id="pt-perf"></div>
            <div class="pt-list" id="pt-hist-list"></div>
          </div>
        </div>
      </div>
      <div class="side-body" id="stab-al" hidden>
        <form class="al-form" id="al-form">
          <div class="al-row-in">
            <select id="al-cond" style="flex:1">
              <option value="cross">Crossing</option>
              <option value="up">Crossing Up</option>
              <option value="down">Crossing Down</option>
            </select>
            <button type="button" class="db-btn" id="al-mute" title="Toggle alert sound">Sound</button>
          </div>
          <input type="number" id="al-price" step="any" placeholder="Target price" required>
          <div class="al-row-in">
            <input type="text" id="al-note" placeholder="Optional note" style="flex:1">
            <button type="submit" class="db-btn active">Create</button>
          </div>
        </form>
        <div class="al-list" id="al-list"></div>
      </div>
    </aside>
  </div>
  <footer class="statusbar">
    <div class="sb-left">
      <div class="pop-wrap">
        <button type="button" class="sb-btn" id="goto-btn" title="Go to date (Alt+G)">Go to&hellip;</button>
        <div id="goto-pop" class="pop-menu up" style="width:190px;" hidden>
          <div class="pop-pad" style="display:flex;gap:5px;">
            <input type="date" id="goto-input" class="pop-input">
            <button type="button" class="db-btn active" id="goto-go">Go</button>
          </div>
        </div>
      </div>
      <div class="hint" id="hint">Drag to pan &middot; Scroll to zoom &middot; Shift+drag measure &middot; Right-click menu &middot; / symbol</div>
    </div>
    <div class="sb-right">
      <span class="meta" id="tz-meta">Coinbase &middot; Local</span>
      <span class="sb-clock" id="sb-clock"></span>
      <button type="button" class="sb-btn" id="adj-btn" title="Adjust historical prices for dividends" hidden>ADJ</button>
      <div class="sb-scales" id="scale-buttons" role="group" aria-label="Price scale">
        <button type="button" data-scale="linear" title="Linear price scale">Lin</button>
        <button type="button" data-scale="log" title="Logarithmic price scale (L)">Log</button>
        <button type="button" data-scale="pct" title="Percent change from left edge">%</button>
      </div>
      <button type="button" class="sb-btn active" id="auto-btn" title="Auto-fit price axis (double-click price axis)">A</button>
    </div>
  </footer>
  <div class="ctx-menu" id="ctx-menu" hidden></div>
  <div class="pop-menu magnet-pop" id="magnet-pop" role="menu" aria-label="Magnet mode" hidden>
    <button type="button" class="mag-item" role="menuitemradio" data-mag="weak">
      <span class="mag-chk" aria-hidden="true"></span>
      <span class="mag-txt"><span class="mag-name">Weak Magnet</span><span class="mag-desc">Snap when close to OHLC (18 px)</span></span>
    </button>
    <button type="button" class="mag-item" role="menuitemradio" data-mag="strong">
      <span class="mag-chk" aria-hidden="true"></span>
      <span class="mag-txt"><span class="mag-name">Strong Magnet</span><span class="mag-desc">Always snap to nearest OHLC</span></span>
    </button>
    <div class="pop-sep"></div>
    <button type="button" class="mag-item" role="menuitemradio" data-mag="off">
      <span class="mag-chk" aria-hidden="true"></span>
      <span class="mag-txt"><span class="mag-name">Off</span><span class="mag-desc">Free cursor placement</span></span>
    </button>
  </div>
  <div class="nl-confirm-backdrop" id="nl-confirm-modal" hidden>
    <div class="nl-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="nl-confirm-title" aria-describedby="nl-confirm-msg">
      <div class="nl-confirm-title" id="nl-confirm-title">Delete note?</div>
      <div class="nl-confirm-meta" id="nl-confirm-msg"></div>
      <div class="nl-confirm-preview" id="nl-confirm-preview"></div>
      <div class="nl-confirm-acts">
        <button type="button" class="db-btn" id="nl-confirm-cancel">Cancel</button>
        <button type="button" class="db-btn nl-confirm-del" id="nl-confirm-ok">Delete</button>
      </div>
    </div>
  </div>
</div>
<!--__SERVER_STATE__-->
<script>
(() => {
  // Embedded daily index rows: [date, totalB, altB, btcDom, ethDom, totalVolB, altVolB, stableB]
  const INDICES_RAW = __INDICES_JSON__;
  // Packed newline-delimited US stocks & ETFs: "SYMBOL|Name|ExchCode"
  const STOCKS_RAW = __STOCKS_RAW_JSON__;
  // Packed newline-delimited HK/CN stocks & ETFs: "SYMBOL|Name|Exch|Cur[|Y]"
  const HKCN_STOCKS_RAW = __HKCN_STOCKS_RAW_JSON__;
  const DEFAULT_SYMBOL = __DEFAULT_SYMBOL_JSON__;
  // Active symbol's raw daily UTC candles & lazily fetched 1H UTC candles (swapped on setSymbol).
  let DAILY = [];
  let HOURLY = [];
  const DEFAULT_TIMEFRAME = __DEFAULT_TIMEFRAME_JSON__;
  const DEFAULT_SCALE = __DEFAULT_SCALE_JSON__;
  const DEFAULT_SIGNAL = __DEFAULT_SIGNAL_JSON__;

  const EARLIEST_TS = 1437350400; // 2015-07-20T00:00:00Z (Coinbase BTC-USD)
  const STOCK_HOURLY_EARLIEST_TS = 1262304000; // 2010-01-01T00:00:00Z (lazy-loaded; stops on empty)
  // First year after US Standard Time (1883-11-18); pre-1884 triggers a CNBC LMT +00:03:58 offset bug shifting dates back 1 day.
  const CNBC_DAILY_EARLIEST = "18840101000000";
  const QQ_DAILY_EARLIEST = "1900-01-01";
  const HOUR_SEC = 3600;
  const DAY_SEC = 86400;

  const TF_META = {
    "1H":  { name: "1-Hour",    kind: "hourly", unit: "hour",    step: 1,  hours: 1,       days: 1 / 24,   minBars: 10, defaultBars: 168 },
    "2H":  { name: "2-Hour",    kind: "hourly", unit: "hour",    step: 2,  hours: 2,       days: 2 / 24,   minBars: 10, defaultBars: 168 },
    "3H":  { name: "3-Hour",    kind: "hourly", unit: "hour",    step: 3,  hours: 3,       days: 3 / 24,   minBars: 10, defaultBars: 200 },
    "4H":  { name: "4-Hour",    kind: "hourly", unit: "hour",    step: 4,  hours: 4,       days: 4 / 24,   minBars: 10, defaultBars: 180 },
    "6H":  { name: "6-Hour",    kind: "hourly", unit: "hour",    step: 6,  hours: 6,       days: 6 / 24,   minBars: 10, defaultBars: 180 },
    "8H":  { name: "8-Hour",    kind: "hourly", unit: "hour",    step: 8,  hours: 8,       days: 8 / 24,   minBars: 10, defaultBars: 180 },
    "12H": { name: "12-Hour",   kind: "hourly", unit: "hour",    step: 12, hours: 12,      days: 12 / 24,  minBars: 10, defaultBars: 180 },
    "1D":  { name: "Daily",     kind: "daily",  unit: "day",     step: 1,  hours: 24,      days: 1,        minBars: 10, defaultBars: 365 },
    "2D":  { name: "2-Day",     kind: "daily",  unit: "day",     step: 2,  hours: 48,      days: 2,        minBars: 10, defaultBars: 200 },
    "3D":  { name: "3-Day",     kind: "daily",  unit: "day",     step: 3,  hours: 72,      days: 3,        minBars: 10, defaultBars: 240 },
    "4D":  { name: "4-Day",     kind: "daily",  unit: "day",     step: 4,  hours: 96,      days: 4,        minBars: 10, defaultBars: 240 },
    "1W":  { name: "Weekly",    kind: "daily",  unit: "week",    step: 1,  hours: 168,     days: 7,        minBars: 10, defaultBars: 160 },
    "2W":  { name: "2-Week",    kind: "daily",  unit: "week",    step: 2,  hours: 336,     days: 14,       minBars: 10, defaultBars: 140 },
    "3W":  { name: "3-Week",    kind: "daily",  unit: "week",    step: 3,  hours: 504,     days: 21,       minBars: 10, defaultBars: 220 },
    "1M":  { name: "Monthly",   kind: "daily",  unit: "month",   step: 1,  hours: 730.5,   days: 30.4375,  minBars: 10, defaultBars: 200 },
    "2M":  { name: "2-Month",   kind: "daily",  unit: "month",   step: 2,  hours: 1461,    days: 60.875,   minBars: 10, defaultBars: 200 },
    "3M":  { name: "3-Month",   kind: "daily",  unit: "month",   step: 3,  hours: 2191.5,  days: 91.3125,  minBars: 4,  defaultBars: 200 },
    "4M":  { name: "4-Month",   kind: "daily",  unit: "month",   step: 4,  hours: 2922,    days: 121.75,   minBars: 4,  defaultBars: 200 },
    "6M":  { name: "6-Month",   kind: "daily",  unit: "month",   step: 6,  hours: 4383,    days: 182.625,  minBars: 4,  defaultBars: 200 },
    "1Y":  { name: "Yearly",    kind: "daily",  unit: "year",    step: 1,  hours: 8766,    days: 365.25,   minBars: 3,  defaultBars: 200 },
  };
  const ALL_TFS = Object.keys(TF_META);

  // Active resampled candles: [keyIso, open, high, low, close, volume, startKey, endKey, tsSec]
  // DATA holds REAL_N actual candles followed by activeProjCount() projected candles.
  const DEFAULT_PROJ_ENABLED = true;
  const DEFAULT_PROJ_COUNT = 3;
  const DEFAULT_PROJ_TARGET = null;
  const DEFAULT_PROJ_WAVE = "line";
  const MAX_PROJ_BARS = 400;
  // Elliott wave forms: pts are [u, p, label] where u in (0, 1] is normalized bar fraction
  // and p is normalized log-price progress (0 = basePrice, 1 = target).
  const PROJ_WAVES = {
    line:     { id: "line",     label: "Straight",          short: "Straight", kind: "",                       minBars: 1, pts: null },
    impulse:  { id: "impulse",  label: "Impulse 1\u20135",  short: "Impulse",  kind: "Motive \u00b7 5 waves",     minBars: 5, pts: [
      [0.20, 1.000 / 2.382, "1"],
      [0.32, 0.382 / 2.382, "2"],
      [0.62, 2.000 / 2.382, "3"],
      [0.80, 1.382 / 2.382, "4"],
      [1.00, 1.0,           "5"],
    ] },
    diag:     { id: "diag",     label: "Diagonal 1\u20135", short: "Diagonal", kind: "Motive \u00b7 5 waves",     minBars: 5, pts: [
      [0.24, 1.00 / 1.18, "1"],
      [0.42, 0.34 / 1.18, "2"],
      [0.64, 1.12 / 1.18, "3"],
      [0.80, 0.60 / 1.18, "4"],
      [1.00, 1.0,         "5"],
    ] },
    zigzag:   { id: "zigzag",   label: "Zigzag A\u2013C",   short: "Zigzag",   kind: "Correction \u00b7 3 waves", minBars: 3, pts: [
      [0.38, 1.000 / 1.382, "A"],
      [0.62, 0.382 / 1.382, "B"],
      [1.00, 1.0,           "C"],
    ] },
    flat:     { id: "flat",     label: "Flat A\u2013C",     short: "Flat",     kind: "Correction \u00b7 3 waves", minBars: 3, pts: [
      [0.33, 0.90, "A"],
      [0.66, 0.08, "B"],
      [1.00, 1.0,  "C"],
    ] },
    triangle: { id: "triangle", label: "Triangle A\u2013E", short: "Triangle", kind: "Correction \u00b7 5 waves", minBars: 5, pts: [
      [0.24, 2.0 / 1.4, "A"],
      [0.46, 0.4 / 1.4, "B"],
      [0.66, 1.7 / 1.4, "C"],
      [0.84, 0.7 / 1.4, "D"],
      [1.00, 1.0,       "E"],
    ] },
  };
  const projWaveSpec = (id) => (typeof id === "string" && Object.prototype.hasOwnProperty.call(PROJ_WAVES, id) ? PROJ_WAVES[id] : PROJ_WAVES[DEFAULT_PROJ_WAVE]);
  function normalizeProjWavePts(waveId, rawPts) {
    const spec = projWaveSpec(waveId);
    if (!spec || !spec.pts || !Array.isArray(rawPts)) return null;
    const need = spec.pts.length - 1;
    if (rawPts.length !== need) return null;
    const out = new Array(need);
    let prevU = 0;
    for (let i = 0; i < need; i++) {
      const item = rawPts[i];
      if (!Array.isArray(item) || item.length < 2) return null;
      const u = Number(item[0]);
      const p = Number(item[1]);
      if (!Number.isFinite(u) || !Number.isFinite(p)) return null;
      const rem = need - i;
      const cu = Math.max(prevU + 0.0005, Math.min(1 - rem * 0.0005, Math.round(u * 10000) / 10000));
      const cp = Math.max(-50, Math.min(50, Math.round(p * 10000) / 10000));
      out[i] = [cu, cp];
      prevU = cu;
    }
    return out;
  }
  function projWavePtsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i][0] - b[i][0]) > 1e-6 || Math.abs(a[i][1] - b[i][1]) > 1e-6) return false;
    }
    return true;
  }
  function projWavePivots(spec, rawCount, customPts = null) {
    if (!spec || !spec.pts || rawCount < spec.pts.length) return null;
    const pts = spec.pts;
    const m = pts.length;
    const validCustom = customPts && customPts.length === m - 1 ? customPts : null;
    const out = new Array(m);
    let prev = 0;
    for (let i = 0; i < m; i++) {
      const rem = m - 1 - i;
      const u = i === m - 1 ? 1.0 : (validCustom ? validCustom[i][0] : pts[i][0]);
      const p = i === m - 1 ? 1.0 : (validCustom ? validCustom[i][1] : pts[i][1]);
      const ideal = Math.round(u * rawCount);
      const k = i === m - 1 ? rawCount : Math.max(prev + 1, Math.min(rawCount - rem, ideal));
      out[i] = { k, u, p, label: pts[i][2], isPeak: true };
      prev = k;
    }
    for (let i = 0; i < m; i++) {
      const prevP = i === 0 ? 0 : out[i - 1].p;
      const nextP = i === m - 1 ? out[i].p : out[i + 1].p;
      if (out[i].p >= prevP && out[i].p >= nextP) out[i].isPeak = true;
      else if (out[i].p <= prevP && out[i].p <= nextP) out[i].isPeak = false;
      else out[i].isPeak = out[i].p >= prevP;
    }
    return out;
  }
  let projEnabled = DEFAULT_PROJ_ENABLED;
  let projCount = DEFAULT_PROJ_COUNT;
  let projTarget = DEFAULT_PROJ_TARGET;
  let projLegacyPct = 0;
  let projWave = DEFAULT_PROJ_WAVE;
  let projWavePts = null;
  let projBaseTf = DEFAULT_TIMEFRAME;
  let projBySym = {};
  let projFallback = null;
  let projTargetTimer = null;
  let hoverProjPivotIdx = -1;
  let dragProjPivot = null;
  function currentProjBasePrice() {
    if (REAL_N > 0) {
      const c = DATA[REAL_N - 1][4];
      if (Number.isFinite(c) && c > 0) return c;
    }
    return NaN;
  }
  function resolveProjTarget(basePrice, nBase = projCount) {
    if (projTarget !== null && Number.isFinite(projTarget) && projTarget > 0) return projTarget;
    if (projLegacyPct && Number.isFinite(basePrice) && basePrice > 0 && nBase > 0) {
      return basePrice * Math.pow(Math.max(0.01, 1 + projLegacyPct / 100), nBase);
    }
    return null;
  }
  function projForTf(tf = timeframe, basePriceOverride = NaN) {
    const baseMeta = TF_META[projBaseTf] || TF_META[DEFAULT_TIMEFRAME];
    const tgtMeta = TF_META[tf] || baseMeta;
    const basePrice = Number.isFinite(basePriceOverride) && basePriceOverride > 0
      ? basePriceOverride
      : currentProjBasePrice();
    const target = resolveProjTarget(basePrice, projCount);
    const spec = projWaveSpec(projWave);
    if (!baseMeta || !tgtMeta || projCount === 0) {
      return { count: 0, rawCount: 0, baseCount: 0, pct: 0, target, wave: spec.id, wavePts: null, pivots: null, waveResampled: false, waveTooShort: false, scaled: false, coarser: false, approx: false, underOne: false, capped: false, ratio: 1 };
    }
    const scaled = baseMeta !== tgtMeta;
    const ratio = baseMeta.hours / tgtMeta.hours;
    const coarser = scaled && tgtMeta.hours > baseMeta.hours;
    const exactCount = scaled ? projCount * ratio : projCount;
    const underOne = coarser && exactCount < 0.5;
    const rawCount = scaled ? Math.max(1, Math.round(exactCount)) : projCount;
    const approx = coarser && !underOne && Math.abs(exactCount - rawCount) > 1e-6;
    const capped = rawCount > MAX_PROJ_BARS;
    const count = Math.max(1, Math.min(MAX_PROJ_BARS, rawCount));
    let pct = 0;
    if (rawCount > 0 && target !== null && Number.isFinite(basePrice) && basePrice > 0) {
      const factor = Math.pow(target / basePrice, 1 / rawCount);
      const rawPct = (factor - 1) * 100;
      pct = Math.abs(rawPct) < 1e-12 ? 0 : rawPct;
    } else if (projLegacyPct && !Number.isFinite(basePrice)) {
      pct = (Math.pow(Math.max(0.01, 1 + projLegacyPct / 100), projCount / rawCount) - 1) * 100;
    }
    const wavePts = spec.pts ? normalizeProjWavePts(spec.id, projWavePts) : null;
    const pivots = spec.pts ? projWavePivots(spec, rawCount, wavePts) : null;
    const waveResampled = Boolean(spec.pts && !pivots && coarser && projCount >= spec.minBars);
    const waveTooShort = Boolean(spec.pts && rawCount > 0 && !pivots && !waveResampled);
    return { count, rawCount, baseCount: projCount, pct, target, wave: spec.id, wavePts, pivots, waveResampled, waveTooShort, scaled, coarser, approx, underOne, capped, ratio };
  }
  const activeProjCount = (tf = timeframe) => (projEnabled ? projForTf(tf).count : 0);
  let timeframe = DEFAULT_TIMEFRAME;
  let DATA = [];
  let REAL_N = 0;
  let N = 0;
  let MIN_BARS = 1;
  const RIGHT_AXIS_W = 96;
  const CB_API = "https://api.exchange.coinbase.com";
  const WS_URL = "wss://ws-feed.exchange.coinbase.com";
  const KRAKEN_API = "https://api.kraken.com/0/public";
  const KRAKEN_WS_URL = "wss://ws.kraken.com/v2";
  const BITSTAMP_OHLC_API = "https://www.bitstamp.net/api/v2/ohlc";
  const BITSTAMP_WS_URL = "wss://ws.bitstamp.net";
  const BINANCE_US_API = "https://api.binance.us/api/v3";
  const BINANCE_US_WS_URL = "wss://stream.binance.us:9443/ws";
  const COINGECKO_GLOBAL_API = "https://api.coingecko.com/api/v3/global";
  const SPOT_SOURCE_LABEL = { coinbase: "Coinbase", kraken: "Kraken", bitstamp: "Bitstamp", binanceus: "Binance.US" };
  const CB_STALE_TRADE_MS = 90000;
  const CB_HEALTH_UP_TTL_MS = 20000;
  const CB_HEALTH_DOWN_TTL_MS = 10000;
  const CB_RECOVERY_PROBE_MS = 30000;
  const SPOT_FETCH_TIMEOUT_MS = 8000;
  let activeSpotSource = "coinbase";
  const cbHealth = { state: "unknown", checkedAt: 0, downSince: 0, reason: "", inFlight: null };
  let cbWsFailCount = 0;
  let cbWsDownUntil = 0;
  let cbRecoveryTimer = null;
  let activeWsProvider = null;
  let wsGotFreshTick = false;
  let _onCoinbaseStatusChange = null;
  const krakenMissing = new Set();
  const bitstampMissing = new Set();
  const binanceUsPairCache = new Map();
  const BITSTAMP_BACKFILL = {
    "BTC-USD": { pair: "btcusd", startTs: 1313625600, earliestIso: "2011-08-18" },
    "XRP-USD": { pair: "xrpusd", startTs: 1483228800, earliestIso: "2017-01-01" },
  };
  const CNBC_BARS_API = "https://ts-api.cnbc.com/harmony/app/bars";
  const CNBC_QUOTE_API = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol";
  const CNBC_SYMLOOKUP_API = "https://symlookup.cnbc.com/symlookup.do";
  const EM_DATACENTER_API = "https://datacenter.eastmoney.com/securities/api/data/v1/get";
  const QQ_QUOTE_API = "https://qt.gtimg.cn/q=";
  const QQ_DAILY_API = "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get";
  const QQ_HOURLY_API = "https://ifzq.gtimg.cn/appstock/app/kline/mkline";
  const TV_SCAN_API = "https://scanner.tradingview.com/global/scan";
  const COINLORE_GLOBAL_API = "https://api.coinlore.net/api/global/";
  const DEFILLAMA_STABLES_API = "https://stablecoins.llama.fi/stablecoincharts/all";
  const CRYPTO_IDX_POLL_MS = 5000;
  let cryptoIdxSourceLabel = "";
  const CNBC_HOURLY_CHUNK_SEC = 75 * DAY_SEC;
  const cnbcHourlyChunkSec = (sym) => (sym && (sym.kind === "stock" || sym.kind === "stock_idx") ? 140 : 75) * DAY_SEC;
  const CNBC_POLL_REG_MS = 1000;
  const CNBC_POLL_IDLE_MS = 60000;
  const candlesUrl = (productId) => `${CB_API}/products/${encodeURIComponent(productId)}/candles`;
  const MAX_CANDLES_PER_REQ = 300;
  const CHUNK_DELAY_MS = 100;
  const HOURLY_CHUNK_DELAY_MS = 50;
  const FETCH_CONCURRENCY = 3;
  const REST_RECONCILE_MS = 60000;
  const WS_CONNECT_TIMEOUT_MS = 12000;
  const WS_STALE_MS = 35000;
  const BOTTOM_AXIS_H = 28;
  const TOP_PAD = 24;
  const PANE_GAP = 10;
  const VOL_FRAC = 0.21;
  const VOL_FRAC_WITH_MACD = 0.14;
  const VOL_MA_PERIOD = 3;
  const MACD_FRAC = 0.24;
  const MACD_FAST = 12;
  const MACD_SLOW = 26;
  const MACD_SIGNAL = 9;
  const MACD_K_FAST = 2 / (MACD_FAST + 1);
  const MACD_K_SLOW = 2 / (MACD_SLOW + 1);
  const MACD_K_SIG = 2 / (MACD_SIGNAL + 1);

  const COLORS = {
    bg: "#ffffff",
    grid: "#eef2f6",
    zero: "#cbd5e1",
    divider: "#e2e8f0",
    text: "#0f172a",
    muted: "#64748b",
    up: "#089981",
    upSoft: "rgba(8, 153, 129, 0.35)",
    upVol: "rgba(8, 153, 129, 0.28)",
    upLine: "rgba(8, 153, 129, 0.55)",
    down: "#d92d20",
    downFill: "#f8d4d1",
    downSoft: "rgba(217, 45, 32, 0.35)",
    downVol: "rgba(217, 45, 32, 0.26)",
    downLine: "rgba(217, 45, 32, 0.55)",
    macd: "#2563eb",
    signal: "#d97706",
    volMa: "#d97706",
    cross: "rgba(71, 85, 105, 0.45)",
    crossBull: "#047857",
    crossBear: "#b91c1c",
    estBg: "rgba(148, 163, 184, 0.07)",
    estDivider: "rgba(100, 116, 139, 0.35)",
    estBar: "#475569",
    pillBg: "#1e293b",
    pillText: "#f8fafc",
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  };

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const stage = document.getElementById("stage");
  const canvas = document.getElementById("chart");
  const ctx = canvas.getContext("2d");
  const readoutEl = document.getElementById("readout");
  const hintEl = document.getElementById("hint");
  const maLegendEl = document.getElementById("ma-legend");
  const overlayEl = document.getElementById("stage-overlay");
  const overlayTextEl = document.getElementById("overlay-text");
  const overlayRetryBtn = document.getElementById("overlay-retry");
  const tfBtns = Array.from(document.querySelectorAll(".tf-strip button[data-tf]"));
  for (const b of tfBtns) b.dataset.baseTitle = b.title;
  const symWrap = document.getElementById("sym-wrap");
  const symBtn = document.getElementById("sym-btn");
  const symLabelEl = document.getElementById("sym-label");
  const symPop = document.getElementById("sym-pop");
  const symSearch = document.getElementById("sym-search");
  const symTabBtns = Array.from(document.querySelectorAll("#sym-tabs .sym-tab"));
  const symList = document.getElementById("sym-list");
  const tzMetaEl = document.getElementById("tz-meta");
  const maBtn = document.getElementById("ma-btn");
  const maCfgBtn = document.getElementById("ma-cfg-btn");
  const maPop = document.getElementById("ma-pop");
  const maTfSel = document.getElementById("ma-tf-sel");
  const maRowsEl = document.getElementById("ma-rows");
  const maApplyGrpBtn = document.getElementById("ma-apply-grp-btn");
  const maResetTfBtn = document.getElementById("ma-reset-tf-btn");
  const maMetaEl = document.getElementById("ma-meta");
  const maResetAllSep = document.getElementById("ma-reset-all-sep");
  const maResetAllBtn = document.getElementById("ma-reset-all-btn");
  const maCustomCntEl = document.getElementById("ma-custom-cnt");
  const macdBtn = document.getElementById("macd-btn");
  const sigSelect = document.getElementById("sig-select");
  const scaleBtns = Array.from(document.querySelectorAll("#scale-buttons button"));
  const liveBtn = document.getElementById("live-btn");
  const liveLabelEl = document.getElementById("live-label");
  const ctypeBtn = document.getElementById("ctype-btn");
  const ctypePop = document.getElementById("ctype-pop");
  const fxBtn = document.getElementById("fx-btn");
  const fxPop = document.getElementById("fx-pop");
  const projBtn = document.getElementById("proj-btn");
  const projCfgBtn = document.getElementById("proj-cfg-btn");
  const projPop = document.getElementById("proj-pop");
  const projPopHdr = document.getElementById("proj-pop-hdr");
  const projToggleBtn = document.getElementById("proj-toggle");
  const projToggleTxt = document.getElementById("proj-toggle-txt");
  const projBodyEl = document.getElementById("proj-body");
  const projCountIn = document.getElementById("proj-count");
  const projTargetIn = document.getElementById("proj-target");
  const projTargetClrBtn = document.getElementById("proj-target-clr");
  const projWaveHintEl = document.getElementById("proj-wave-hint");
  const projPtsSecEl = document.getElementById("proj-pts-sec");
  const projPtsResetBtn = document.getElementById("proj-pts-reset");
  const projPtsHintEl = document.getElementById("proj-pts-hint");
  const projPtsColsEl = document.getElementById("proj-pts-cols");
  const projPtsListEl = document.getElementById("proj-pts-list");
  const projDecBtn = document.getElementById("proj-dec");
  const projIncBtn = document.getElementById("proj-inc");
  const projMetaEl = document.getElementById("proj-meta");
  const projResetBtn = document.getElementById("proj-reset-btn");
  const cmpBtn = document.getElementById("cmp-btn");
  const cmpPop = document.getElementById("cmp-pop");
  const cmpSearch = document.getElementById("cmp-search");
  const cmpListEl = document.getElementById("cmp-list");
  const cmpPillsEl = document.getElementById("compare-pills");
  const replayBtn = document.getElementById("replay-btn");
  const replayBar = document.getElementById("replay-bar");
  const rpDateEl = document.getElementById("rp-date");
  const rpBadgeEl = document.getElementById("rp-badge");
  const rpBackBtn = document.getElementById("rp-back");
  const rpPlayBtn = document.getElementById("rp-play");
  const rpStepBtn = document.getElementById("rp-step");
  const rpSpeedSel = document.getElementById("rp-speed");
  const rpPickBtn = document.getElementById("rp-pick");
  const rpPoolSel = document.getElementById("rp-pool");
  const rpRandBtn = document.getElementById("rp-rand");
  const rpPaperBtn = document.getElementById("rp-paper-btn");
  const rpRevealBtn = document.getElementById("rp-reveal");
  const rpExitBtn = document.getElementById("rp-exit");
  const layoutBtn = document.getElementById("layout-btn");
  const layoutPop = document.getElementById("layout-pop");
  const stateBtn = document.getElementById("state-btn");
  const statePop = document.getElementById("state-pop");
  const stateExportBtn = document.getElementById("state-export-btn");
  const stateImportBtn = document.getElementById("state-import-btn");
  const splitGrid = document.getElementById("split-grid");
  const snapBtn = document.getElementById("snap-btn");
  const fsBtn = document.getElementById("fs-btn");
  const notesPanelBtn = document.getElementById("notes-panel-btn");
  const panelBtn = document.getElementById("panel-btn");
  const sidePanel = document.getElementById("side-panel");
  const sideClose = document.getElementById("side-close");
  const sideTabBtns = Array.from(document.querySelectorAll(".side-tab"));
  const sideTabNl = document.getElementById("side-tab-nl");
  const nlTabCntEl = document.getElementById("nl-tab-cnt");
  const nlSymSel = document.getElementById("nl-sym-sel");
  const nlTfSel = document.getElementById("nl-tf-sel");
  const nlCountEl = document.getElementById("nl-count");
  const nlClearBtn = document.getElementById("nl-clear-btn");
  const nlSortBtn = document.getElementById("nl-sort-btn");
  const nlAddBtn = document.getElementById("nl-add-btn");
  const nlListEl = document.getElementById("nl-list");
  const nlConfirmModal = document.getElementById("nl-confirm-modal");
  const nlConfirmTitle = document.getElementById("nl-confirm-title");
  const nlConfirmMsg = document.getElementById("nl-confirm-msg");
  const nlConfirmPreview = document.getElementById("nl-confirm-preview");
  const nlConfirmCancel = document.getElementById("nl-confirm-cancel");
  const nlConfirmOk = document.getElementById("nl-confirm-ok");
  const sideTabAl = document.getElementById("side-tab-al");
  const sideTabPt = document.getElementById("side-tab-pt");
  const ptStartBalIn = document.getElementById("pt-start-bal");
  const ptResetBtn = document.getElementById("pt-reset-btn");
  const ptEqEl = document.getElementById("pt-eq");
  const ptEqPctEl = document.getElementById("pt-eq-pct");
  const ptAvailEl = document.getElementById("pt-avail");
  const ptUsedEl = document.getElementById("pt-used");
  const ptUnrlEl = document.getElementById("pt-unrl");
  const ptRealEl = document.getElementById("pt-real");
  const ptMarkLbl = document.getElementById("pt-mark-lbl");
  const ptOrdTypeEl = document.getElementById("pt-ord-type");
  const ptSizeChipsEl = document.getElementById("pt-size-chips");
  const ptPctIn = document.getElementById("pt-pct");
  const ptEstUsdEl = document.getElementById("pt-est-usd");
  const ptPriceRow = document.getElementById("pt-price-row");
  const ptPriceLbl = document.getElementById("pt-price-lbl");
  const ptPriceIn = document.getElementById("pt-price");
  const ptSlIn = document.getElementById("pt-sl");
  const ptTpIn = document.getElementById("pt-tp");
  const ptBuyBtn = document.getElementById("pt-buy-btn");
  const ptBuyLbl = document.getElementById("pt-buy-lbl");
  const ptBuyPx = document.getElementById("pt-buy-px");
  const ptSellBtn = document.getElementById("pt-sell-btn");
  const ptSellLbl = document.getElementById("pt-sell-lbl");
  const ptSellPx = document.getElementById("pt-sell-px");
  const ptPosCard = document.getElementById("pt-pos-card");
  const ptPosBadge = document.getElementById("pt-pos-badge");
  const ptPosQty = document.getElementById("pt-pos-qty");
  const ptPosPnl = document.getElementById("pt-pos-pnl");
  const ptPosAvg = document.getElementById("pt-pos-avg");
  const ptPosVal = document.getElementById("pt-pos-val");
  const ptPosSlIn = document.getElementById("pt-pos-sl");
  const ptPosTpIn = document.getElementById("pt-pos-tp");
  const ptPosSlTpBtn = document.getElementById("pt-pos-sltp-btn");
  const ptClose50Btn = document.getElementById("pt-close50-btn");
  const ptCloseBtn = document.getElementById("pt-close-btn");
  const ptRevBtn = document.getElementById("pt-rev-btn");
  const ptOrdersCard = document.getElementById("pt-orders-card");
  const ptOrdersTitle = document.getElementById("pt-orders-title");
  const ptCancelAllBtn = document.getElementById("pt-cancel-all-btn");
  const ptOrdersList = document.getElementById("pt-orders-list");
  const ptHistTitle = document.getElementById("pt-hist-title");
  const ptPerfEl = document.getElementById("pt-perf");
  const ptHistList = document.getElementById("pt-hist-list");
  const ptPickBtns = Array.from(document.querySelectorAll(".pt-pick-btn"));
  const wlSelBtn = document.getElementById("wl-sel-btn");
  const wlSelNameEl = document.getElementById("wl-sel-name");
  const wlPop = document.getElementById("wl-pop");
  const wlListEl = document.getElementById("wl-list");
  const wlAddBtn = document.getElementById("wl-add-btn");
  const wlDetailsBtn = document.getElementById("wl-details-btn");
  const wlRefreshBtn = document.getElementById("wl-refresh-btn");
  const statsBoxEl = document.getElementById("stats-box");
  const statsHideBtn = document.getElementById("stats-hide-btn");
  const statsTitleEl = document.getElementById("stats-title");
  const statsGridEl = document.getElementById("stats-grid");
  const alForm = document.getElementById("al-form");
  const alCondSel = document.getElementById("al-cond");
  const alPriceIn = document.getElementById("al-price");
  const alNoteIn = document.getElementById("al-note");
  const alMuteBtn = document.getElementById("al-mute");
  const alListEl = document.getElementById("al-list");
  const gotoBtn = document.getElementById("goto-btn");
  const gotoPop = document.getElementById("goto-pop");
  const gotoInput = document.getElementById("goto-input");
  const gotoGoBtn = document.getElementById("goto-go");
  const sbClockEl = document.getElementById("sb-clock");
  const adjBtn = document.getElementById("adj-btn");
  const autoBtn = document.getElementById("auto-btn");
  const drawRail = document.getElementById("draw-rail");
  const toolBtns = Array.from(drawRail.querySelectorAll("button[data-tool]"));
  const magnetBtn = document.getElementById("magnet-btn");
  const magnetMenuBtn = document.getElementById("magnet-menu-btn");
  const magnetPop = document.getElementById("magnet-pop");
  const lockDrawBtn = document.getElementById("lock-draw-btn");
  const hideDrawBtn = document.getElementById("hide-draw-btn");
  const undoBtn = document.getElementById("undo-btn");
  const redoBtn = document.getElementById("redo-btn");
  const clearDrawBtn = document.getElementById("clear-draw-btn");
  const drawBar = document.getElementById("draw-bar");
  const dbLineGrp = document.getElementById("db-line-grp");
  const dbNoteGrp = document.getElementById("db-note-grp");
  const dbFsDecBtn = document.getElementById("db-fs-dec");
  const dbFsValBtn = document.getElementById("db-fs-val");
  const dbFsIncBtn = document.getElementById("db-fs-inc");
  const dbNoteEditBtn = document.getElementById("db-note-edit");
  const dbExtBtn = document.getElementById("db-ext");
  const dbExtLBtn = document.getElementById("db-ext-l");
  const dbExtRBtn = document.getElementById("db-ext-r");
  const dbVisBtn = document.getElementById("db-vis");
  const dbVisPop = document.getElementById("db-vis-pop");
  const dbVpOnly = document.getElementById("db-vp-only");
  const dbVpBelow = document.getElementById("db-vp-below");
  const dbVpAbove = document.getElementById("db-vp-above");
  const dbVisGroups = document.getElementById("db-vis-groups");
  const dbVisMeta = document.getElementById("db-vis-meta");
  const dbCloneBtn = document.getElementById("db-clone");
  const dbDelBtn = document.getElementById("db-del");
  const textEditor = document.getElementById("text-editor");
  const drawLblPop = document.getElementById("draw-lbl-pop");
  const notePop = document.getElementById("note-pop");
  const notePopMeta = document.getElementById("note-pop-meta");
  const noteFsDecBtn = document.getElementById("note-fs-dec");
  const noteFsValBtn = document.getElementById("note-fs-val");
  const noteFsIncBtn = document.getElementById("note-fs-inc");
  const notePopEditBtn = document.getElementById("note-pop-edit-btn");
  const notePopCloseBtn = document.getElementById("note-pop-close");
  const notePopBody = document.getElementById("note-pop-body");
  const notePopEdit = document.getElementById("note-pop-edit");
  const notePopTa = document.getElementById("note-pop-ta");
  const notePopCancelBtn = document.getElementById("note-pop-cancel");
  const notePopSaveBtn = document.getElementById("note-pop-save");
  const ctxMenu = document.getElementById("ctx-menu");
  const toastWrap = document.getElementById("toast-wrap");

  const IS_EMBED = (() => {
    try { return new URLSearchParams(window.location.search).get("embed") === "1"; } catch (_) { return false; }
  })();
  if (IS_EMBED) document.body.classList.add("embed");

  const SERVER_PERSISTED_KEYS = new Set([
    "tv.watchlists", "tv.drawings", "tv.alerts", "tv.alertMuted",
    "tv.maPeriods", "tv.showMa", "tv.maEnabled", "tv.showMacd",
    "tv.ind", "tv.chartType", "tv.proj", "tv.paneFracs",
    "tv.drawPrefs", "tv.scaleMode", "tv.signalMode",
    "tv.wlFontSize", "tv.wlDetails", "tv.showAlerts",
    "tv.sidePanel", "tv.splitPanes", "tv.adjDiv", "tv.noteList",
  ]);
  const _srvInit = window.__SERVER_STATE__ && typeof window.__SERVER_STATE__ === "object" ? window.__SERVER_STATE__ : null;
  try { delete window.__SERVER_STATE__; } catch (_) {}
  const serverSyncEnabled = Boolean(_srvInit);
  const serverStateFile = (_srvInit && typeof _srvInit.file === "string" && _srvInit.file) || "user_state.json";
  let serverStateRev = _srvInit && Number.isFinite(Number(_srvInit.rev)) ? Number(_srvInit.rev) : 0;
  let serverSyncStatus = serverSyncEnabled ? "ok" : "local";
  let serverPendingPatch = null;
  let serverPendingMerge = null;
  let serverPendingUnset = null;
  const serverDirtyKeys = new Set();
  let serverFlushInFlight = false;
  let serverWarnedMs = 0;

  // Optional pure-file:// auto-save via Chrome File System Access API (persists handle in IndexedDB)
  const FSA_IDB_NAME = "tv_file_sync_v1";
  const FSA_IDB_STORE = "handles";
  const FSA_IDB_KEY = "stateFile";
  const hasFsaSupport = () => typeof window.showOpenFilePicker === "function" && typeof window.showSaveFilePicker === "function";
  let linkedFileHandle = null;
  let linkedFileName = "";
  let linkedFileStatus = "none"; // "none" | "ok" | "prompt" | "err"
  let linkedFileTimer = null;
  let linkedFileInFlight = false;
  let linkedFilePending = false;
  let linkedFileDirtyBeforeReconnect = false;
  let linkedFileLastSavedStateJson = "";
  let linkedFileWarnedMs = 0;
  let _onScheduleLinkedFileSave = null;
  let _onSyncFsaUi = null;

  function openFsaDb() {
    return new Promise((resolve) => {
      try {
        if (!window.indexedDB) { resolve(null); return; }
        const req = window.indexedDB.open(FSA_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(FSA_IDB_STORE)) db.createObjectStore(FSA_IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }
  async function idbLoadFileHandle() {
    const db = await openFsaDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FSA_IDB_STORE, "readonly");
        const r = tx.objectStore(FSA_IDB_STORE).get(FSA_IDB_KEY);
        r.onsuccess = () => { db.close(); resolve(r.result || null); };
        r.onerror = () => { db.close(); resolve(null); };
      } catch (_) { try { db.close(); } catch (__) {} resolve(null); }
    });
  }
  async function idbSaveFileHandle(handle) {
    const db = await openFsaDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FSA_IDB_STORE, "readwrite");
        tx.objectStore(FSA_IDB_STORE).put(handle, FSA_IDB_KEY);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      } catch (_) { try { db.close(); } catch (__) {} resolve(); }
    });
  }
  async function idbClearFileHandle() {
    const db = await openFsaDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FSA_IDB_STORE, "readwrite");
        tx.objectStore(FSA_IDB_STORE).delete(FSA_IDB_KEY);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      } catch (_) { try { db.close(); } catch (__) {} resolve(); }
    });
  }

  const lastSeenLsRaw = new Map();
  let lsWarnedMs = 0;
  function readLsRaw(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }
  function lsGet(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return fallback;
      return JSON.parse(raw);
    } catch (_) { return fallback; }
  }
  function getSyncStatusMeta() {
    if (serverSyncEnabled) {
      if (serverSyncStatus === "ok") return { cls: "ok", text: `Auto-saved to ${serverStateFile}` };
      if (serverSyncStatus === "err") return { cls: "err", text: "Server disconnected (browser only)" };
      return { cls: "", text: "Saved in browser only" };
    }
    if (linkedFileStatus === "ok" && linkedFileName) return { cls: "ok", text: `Auto-saved to ${linkedFileName}` };
    if (linkedFileStatus === "prompt" && linkedFileName) return { cls: "warn", text: `Reconnect ${linkedFileName}` };
    if (linkedFileStatus === "err") return { cls: "err", text: "Auto-save paused (browser only)" };
    return { cls: "", text: "Saved in browser only" };
  }
  function syncServerStatusUi() {
    const meta = getSyncStatusMeta();
    const row = document.getElementById("state-sync-row");
    if (row) {
      row.className = "wl-pop-sync" + (meta.cls ? " " + meta.cls : "");
      const txt = row.querySelector(".wl-pop-sync-txt");
      if (txt) { txt.textContent = meta.text; txt.title = meta.text; }
    }
    const dot = document.getElementById("state-btn-dot");
    if (dot) dot.className = "state-btn-dot" + (meta.cls ? " " + meta.cls : "");
    const btn = document.getElementById("state-btn");
    if (btn) btn.title = `Data & backup (user_state.json) \u00b7 ${meta.text}`;
    if (_onSyncFsaUi) _onSyncFsaUi();
  }
  function queueServerPatch(key, val) {
    if (!serverSyncEnabled || !SERVER_PERSISTED_KEYS.has(key)) return;
    if (serverPendingMerge) delete serverPendingMerge[key];
    if (serverPendingUnset) delete serverPendingUnset[key];
    (serverPendingPatch ||= {})[key] = val;
    serverDirtyKeys.add(key);
    flushServerQueue();
  }
  function queueServerMerge(key, sub) {
    if (!serverSyncEnabled || !SERVER_PERSISTED_KEYS.has(key) || !sub || typeof sub !== "object") return;
    const entries = Object.entries(sub);
    if (!entries.length) return;
    if (serverPendingPatch && Object.prototype.hasOwnProperty.call(serverPendingPatch, key)) {
      const cur = serverPendingPatch[key];
      const base = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur } : {};
      for (const [sk, sv] of entries) base[sk] = sv;
      serverPendingPatch[key] = base;
    } else {
      const target = ((serverPendingMerge ||= {})[key] ||= {});
      for (const [sk, sv] of entries) {
        target[sk] = sv;
        if (serverPendingUnset && serverPendingUnset[key]) serverPendingUnset[key].delete(sk);
      }
    }
    serverDirtyKeys.add(key);
    flushServerQueue();
  }
  function queueServerUnset(key, subKeys) {
    if (!serverSyncEnabled || !SERVER_PERSISTED_KEYS.has(key) || !Array.isArray(subKeys) || !subKeys.length) return;
    if (serverPendingPatch && Object.prototype.hasOwnProperty.call(serverPendingPatch, key)) {
      const cur = serverPendingPatch[key];
      if (cur && typeof cur === "object" && !Array.isArray(cur)) {
        const base = { ...cur };
        for (const sk of subKeys) delete base[sk];
        serverPendingPatch[key] = base;
      }
    } else {
      const set = ((serverPendingUnset ||= {})[key] ||= new Set());
      for (const sk of subKeys) {
        set.add(sk);
        if (serverPendingMerge && serverPendingMerge[key]) delete serverPendingMerge[key][sk];
      }
    }
    serverDirtyKeys.add(key);
    flushServerQueue();
  }
  function takeServerPayload() {
    const body = {};
    let any = false;
    if (serverPendingPatch && Object.keys(serverPendingPatch).length) {
      body.patch = serverPendingPatch;
      any = true;
    }
    if (serverPendingMerge) {
      const m = {};
      for (const [k, v] of Object.entries(serverPendingMerge)) {
        if (v && Object.keys(v).length) m[k] = v;
      }
      if (Object.keys(m).length) { body.merge = m; any = true; }
    }
    if (serverPendingUnset) {
      const u = {};
      for (const [k, set] of Object.entries(serverPendingUnset)) {
        if (set && set.size) u[k] = Array.from(set);
      }
      if (Object.keys(u).length) { body.unset = u; any = true; }
    }
    serverPendingPatch = null;
    serverPendingMerge = null;
    serverPendingUnset = null;
    return any ? body : null;
  }
  function hasPendingServerWork() {
    return Boolean(
      (serverPendingPatch && Object.keys(serverPendingPatch).length) ||
      (serverPendingMerge && Object.keys(serverPendingMerge).length) ||
      (serverPendingUnset && Object.keys(serverPendingUnset).length)
    );
  }
  function requeueDirtyKeysFromStorage() {
    if (!serverDirtyKeys.size) return;
    for (const k of serverDirtyKeys) {
      const raw = readLsRaw(k);
      if (raw === null) continue;
      try { (serverPendingPatch ||= {})[k] = JSON.parse(raw); } catch (_) {}
    }
  }
  async function flushServerQueue() {
    if (!serverSyncEnabled || serverFlushInFlight) return;
    if (serverSyncStatus === "err" && serverDirtyKeys.size) requeueDirtyKeysFromStorage();
    const payload = takeServerPayload();
    if (!payload) return;
    serverFlushInFlight = true;
    const sentKeys = new Set([
      ...Object.keys(payload.patch || {}),
      ...Object.keys(payload.merge || {}),
      ...Object.keys(payload.unset || {}),
    ]);
    try {
      const raw = JSON.stringify(payload);
      const resp = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw,
        cache: "no-store",
        keepalive: raw.length < 60000,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const res = await resp.json().catch(() => null);
      if (res && Number.isFinite(Number(res.rev)) && Number(res.rev) > serverStateRev) {
        serverStateRev = Number(res.rev);
      }
      if (serverSyncStatus !== "ok") {
        serverSyncStatus = "ok";
        syncServerStatusUi();
      }
      for (const k of sentKeys) {
        const stillQueued = Boolean(
          (serverPendingPatch && Object.prototype.hasOwnProperty.call(serverPendingPatch, k)) ||
          (serverPendingMerge && serverPendingMerge[k] && Object.keys(serverPendingMerge[k]).length) ||
          (serverPendingUnset && serverPendingUnset[k] && serverPendingUnset[k].size)
        );
        if (!stillQueued) serverDirtyKeys.delete(k);
      }
    } catch (_) {
      if (serverSyncStatus !== "err") {
        serverSyncStatus = "err";
        syncServerStatusUi();
      }
      const now = Date.now();
      if (typeof showToast === "function" && now - serverWarnedMs > 15000) {
        serverWarnedMs = now;
        showToast("Auto-save server disconnected \u2014 changes saved in browser until reconnected", "alert");
      }
    } finally {
      serverFlushInFlight = false;
      if (serverSyncStatus === "ok" && hasPendingServerWork()) {
        flushServerQueue();
      }
    }
  }
  function flushServerQueueBeacon() {
    if (!serverSyncEnabled) return;
    if (serverSyncStatus === "err" && serverDirtyKeys.size) requeueDirtyKeysFromStorage();
    const payload = takeServerPayload();
    if (!payload) return;
    const raw = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon("/api/state", new Blob([raw], { type: "text/plain" }))) {
        return;
      }
      fetch("/api/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: raw, keepalive: raw.length < 60000 }).catch(() => {});
    } catch (_) {}
  }
  if (serverSyncEnabled && !IS_EMBED) {
    if (_srvInit.exists) {
      const st = _srvInit.state && typeof _srvInit.state === "object" ? _srvInit.state : {};
      for (const k of SERVER_PERSISTED_KEYS) {
        try {
          if (Object.prototype.hasOwnProperty.call(st, k)) {
            const raw = JSON.stringify(st[k]);
            window.localStorage.setItem(k, raw);
            lastSeenLsRaw.set(k, raw);
          } else {
            window.localStorage.removeItem(k);
            lastSeenLsRaw.set(k, null);
          }
        } catch (_) {}
      }
    } else {
      let anyLocal = false;
      for (const k of SERVER_PERSISTED_KEYS) {
        const raw = readLsRaw(k);
        if (raw !== null) {
          try { (serverPendingPatch ||= {})[k] = JSON.parse(raw); serverDirtyKeys.add(k); anyLocal = true; } catch (_) {}
        }
      }
      if (anyLocal) flushServerQueue();
    }
  }

  function lsSet(key, val, opts = null) {
    const raw = JSON.stringify(val);
    let ok = false;
    try {
      window.localStorage.setItem(key, raw);
      lastSeenLsRaw.set(key, raw);
      ok = true;
    } catch (_) {
      if (key !== "tv.idxBars" && key !== "tv.cbPrevClose") {
        try {
          window.localStorage.removeItem("tv.idxBars");
          window.localStorage.removeItem("tv.cbPrevClose");
          window.localStorage.setItem(key, raw);
          lastSeenLsRaw.set(key, raw);
          ok = true;
        } catch (_) {}
      }
      if (!ok) {
        const now = Date.now();
        if (typeof showToast === "function" && now - lsWarnedMs > 10000 && key !== "tv.idxBars" && key !== "tv.cbPrevClose") {
          lsWarnedMs = now;
          showToast("Could not save changes \u2014 browser storage is full or unavailable", "alert");
        }
      }
    }
    if (ok && !(opts && opts.skipServer)) queueServerPatch(key, val);
    if (ok && !(opts && opts.skipFileSave) && SERVER_PERSISTED_KEYS.has(key) && _onScheduleLinkedFileSave) {
      _onScheduleLinkedFileSave(false);
    }
    return ok;
  }
  function lsMergeObj(key, patch, fallback = {}) {
    const cur = lsGet(key, fallback);
    const base = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...fallback, ...cur } : { ...fallback };
    const mergeSub = {};
    const unsetKeys = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) { delete base[k]; unsetKeys.push(k); }
      else { base[k] = v; mergeSub[k] = v; }
    }
    const ok = lsSet(key, base, { skipServer: true });
    if (ok) {
      if (Object.keys(mergeSub).length) queueServerMerge(key, mergeSub);
      if (unsetKeys.length) queueServerUnset(key, unsetKeys);
    }
    return base;
  }

  let chartType = lsGet("tv.chartType", "hollow");
  if (!["hollow", "candles", "ha", "bars", "line", "area", "baseline"].includes(chartType)) chartType = "hollow";
  const DEFAULT_IND = { bb: false, ema: false, vwap: false, st: false, vol: true, rsi: false, stoch: false, atr: false };
  const ind = Object.assign({}, DEFAULT_IND, lsGet("tv.ind", {}));
  const DEFAULT_PANE_FRACS = { vol: 0.14, macd: 0.22, rsi: 0.16, stoch: 0.16, atr: 0.14 };
  let paneFracs = Object.assign({}, DEFAULT_PANE_FRACS, lsGet("tv.paneFracs", {}));
  function parseProjEntry(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const has = (k) => Object.prototype.hasOwnProperty.call(obj, k);
    if (!has("count") && !has("target") && !has("pct") && !has("enabled") && !has("wave")) return null;
    let count = DEFAULT_PROJ_COUNT;
    let target = DEFAULT_PROJ_TARGET;
    let legacyPct = 0;
    let wave = DEFAULT_PROJ_WAVE;
    let wavePts = null;
    let tf = DEFAULT_TIMEFRAME;
    let enabled = DEFAULT_PROJ_ENABLED;
    const sc = Math.round(Number(obj.count));
    if (obj.count !== undefined && Number.isFinite(sc)) count = Math.max(0, Math.min(MAX_PROJ_BARS, sc));
    if (has("target")) {
      const st = obj.target === null || obj.target === "" ? null : Number(obj.target);
      target = st !== null && Number.isFinite(st) && st > 0 ? st : null;
    } else if (has("pct") && obj.pct !== undefined && obj.pct !== null) {
      const sp = Number(obj.pct);
      if (Number.isFinite(sp) && Math.abs(sp) >= 1e-9) {
        legacyPct = Math.max(-99, Math.min(1000, Math.round(sp * 10000) / 10000));
      }
    }
    if (has("wave")) wave = projWaveSpec(obj.wave).id;
    if (has("wavePts")) wavePts = normalizeProjWavePts(wave, obj.wavePts);
    if (typeof obj.tf === "string" && TF_META[obj.tf]) tf = obj.tf;
    if (typeof obj.enabled === "boolean") enabled = obj.enabled;
    else if (count === 0) enabled = false;
    return { enabled, count, target, legacyPct, wave, wavePts, tf };
  }
  function loadProjForActiveSymbol(symId) {
    hoverProjPivotIdx = -1;
    const id = symId || DEFAULT_SYMBOL;
    const entry = (id && Object.prototype.hasOwnProperty.call(projBySym, id))
      ? projBySym[id]
      : projFallback;
    if (entry) {
      projEnabled = entry.enabled;
      projCount = entry.count;
      projTarget = entry.target;
      projLegacyPct = entry.legacyPct || 0;
      projWave = projWaveSpec(entry.wave).id;
      projWavePts = normalizeProjWavePts(projWave, entry.wavePts);
      projBaseTf = entry.tf;
    } else {
      projEnabled = DEFAULT_PROJ_ENABLED;
      projCount = DEFAULT_PROJ_COUNT;
      projTarget = DEFAULT_PROJ_TARGET;
      projLegacyPct = 0;
      projWave = DEFAULT_PROJ_WAVE;
      projWavePts = null;
      projBaseTf = DEFAULT_TIMEFRAME;
    }
  }
  function loadProjFromStorage(symId) {
    const savedProj = lsGet("tv.proj", null);
    projBySym = {};
    projFallback = null;
    if (savedProj && typeof savedProj === "object" && !Array.isArray(savedProj)) {
      projFallback = parseProjEntry(savedProj);
      for (const [k, v] of Object.entries(savedProj)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          const parsed = parseProjEntry(v);
          if (parsed) projBySym[k] = parsed;
        }
      }
    }
    loadProjForActiveSymbol(symId);
  }
  loadProjFromStorage(DEFAULT_SYMBOL);
  let autoScale = true;
  let manualLo = 0;
  let manualHi = 1;

  const COMPARE_COLORS = ["#0284c7", "#d97706", "#db2777", "#0d9488"];
  let compareList = [];
  let prevScaleBeforeCompare = null;

  let replayActive = false;
  let replayPicking = false;
  let replayLoading = false;
  let replaySwitchingSym = false;
  let replayBlind = false;
  let replayPriceScale = 1;
  let replayVolScale = 1;
  let replayAnchorTs = null;
  let replayAnchorDailyIdx = -1;
  let blindDrawings = [];
  let replayRandGen = 0;
  let replayCutoffTs = null;
  let replayCutoffHourly = false;
  let replayTimer = null;
  const isReplayBusy = () => replayActive || replayPicking || replaySwitchingSym || replayLoading;

  const EMA_SPECS = [
    { p: 9, color: "#0d9488" },
    { p: 21, color: "#2563eb" },
    { p: 50, color: "#d97706" },
    { p: 200, color: "#be123c" },
  ];
  let haData = [];
  let bbData = { upper: [], mid: [], lower: [] };
  let emaData = [[], [], [], []];
  let vwapData = [];
  let stData = { val: [], dir: [] };
  let rsiData = [];
  let stochData = { k: [], d: [] };
  let atrData = [];
  let lastDrawCtx = null;

  // Placeholder hooks populated by drawing/alert/replay sections below
  let _drawUnderCross = null;
  let _drawNotes = null;
  let _drawAlerts = null;
  let _drawPaperOverlay = null;
  let _drawMeasure = null;
  let _drawReplayGuide = null;
  const PAPER_DEFAULT_BALANCE = 100000;
  let paperStartBalance = PAPER_DEFAULT_BALANCE;
  let paperOrderType = "market";
  let paperPickTarget = null;
  let paperPrevSideState = null;
  let paper = {
    startBalance: PAPER_DEFAULT_BALANCE,
    realizedPnl: 0,
    peakEquity: PAPER_DEFAULT_BALANCE,
    maxDdPct: 0,
    nextId: 1,
    pos: null,
    orders: [],
    trades: [],
    fills: [],
    undoStack: [],
  };
  let _checkAlerts = null;
  let _updateStats = null;
  let _onSymbolChangedTv = null;
  let _onActiveQuoteFlushed = null;
  let _isWatchlistOwnedCnbc = null;
  let _getWlPrevClose = null;
  let _onCbPrevCloseUpdated = null;
  let _onNotesChanged = null;
  let _onNoteActiveChanged = null;
  let _openConfirmModal = null;
  let _closeNoteDeleteConfirm = null;
  let pendingFocusNote = null; // { symId, id, tf, ts, pane }
  let jumpingToNote = false;

  let width = 0;
  let height = 0;
  let dpr = window.devicePixelRatio || 1;

  // Visible index window [viewStart, viewEnd), in bar-index units (can be fractional).
  let viewStart = 0;
  let viewEnd = N;
  let pendingZoomSpan = null;
  let userZoomBars = null;
  let scaleMode = DEFAULT_SCALE;
  const MA_MIN_PERIOD = 1;
  const MA_MAX_PERIOD = 10000;
  const HOURLY_MA_PERIODS = [8, 32, 128, 512, 2048];
  const DAILY_MA_PERIODS = [7, 30, 91, 182, 365];
  const DAILY_5D_MA_PERIODS = [5, 21, 63, 126, 252];
  const WEEKLY_MA_PERIODS = [4, 13, 26, 52, 208];
  const MONTHLY_MA_PERIODS = [6, 24, 48, 96, 192];
  const MA_TF_GROUPS = [
    { key: "hourly",  label: "Hourly",    short: "1H\u201312H", tfs: ["1H", "2H", "3H", "4H", "6H", "8H", "12H"], defaults: HOURLY_MA_PERIODS },
    { key: "daily",   label: "Daily",     short: "1D\u20134D",  tfs: ["1D", "2D", "3D", "4D"],                    defaults: DAILY_MA_PERIODS },
    { key: "weekly",  label: "Weekly",    short: "1W\u20133W",  tfs: ["1W", "2W", "3W"],                          defaults: WEEKLY_MA_PERIODS },
    { key: "monthly", label: "Monthly+",  short: "1M\u20131Y",  tfs: ["1M", "2M", "3M", "4M", "6M", "1Y"],        defaults: MONTHLY_MA_PERIODS },
  ];
  const DAILY_MA_TF_SET = new Set(["1D", "2D", "3D", "4D"]);
  const DEFAULT_MA_PERIODS_BY_TF = {};
  for (const grp of MA_TF_GROUPS) {
    for (const tf of grp.tfs) {
      DEFAULT_MA_PERIODS_BY_TF[tf] = grp.defaults.slice();
    }
  }
  const MA_PERIOD_OVERRIDES = {};
  function clampMaPeriod(v, fallback) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(MA_MIN_PERIOD, Math.min(MA_MAX_PERIOD, n));
  }
  function isFiveDaySymbol(sym = activeSymbol) {
    return Boolean(sym && (sym.kind === "stock" || sym.kind === "stock_idx" || sym.kind === "fx" || sym.kind === "fut"));
  }
  function isDailyMaTf(tf) {
    return DAILY_MA_TF_SET.has(tf);
  }
  function maStoreKey(tf, sym = activeSymbol) {
    return isDailyMaTf(tf) && isFiveDaySymbol(sym) ? `${tf}:5` : tf;
  }
  function defaultMaPeriodsFor(tf, sym = activeSymbol) {
    if (isDailyMaTf(tf) && isFiveDaySymbol(sym)) return DAILY_5D_MA_PERIODS;
    return DEFAULT_MA_PERIODS_BY_TF[tf] || null;
  }
  function getMaPeriods(tf, sym = activeSymbol) {
    const ov = MA_PERIOD_OVERRIDES[maStoreKey(tf, sym)];
    if (ov) return ov;
    return defaultMaPeriodsFor(tf, sym);
  }
  function setMaPeriodsFor(tf, arr, sym = activeSymbol) {
    const def = defaultMaPeriodsFor(tf, sym);
    if (!def) return;
    const key = maStoreKey(tf, sym);
    if (!arr || arr.every((p, k) => p === def[k])) delete MA_PERIOD_OVERRIDES[key];
    else MA_PERIOD_OVERRIDES[key] = arr.slice();
  }
  function reloadMaPeriodsFromStorage() {
    for (const k of Object.keys(MA_PERIOD_OVERRIDES)) delete MA_PERIOD_OVERRIDES[k];
    const savedMaPeriods = lsGet("tv.maPeriods", null);
    if (savedMaPeriods && typeof savedMaPeriods === "object") {
      for (const [key, arr] of Object.entries(savedMaPeriods)) {
        if (!Array.isArray(arr)) continue;
        const is5d = key.endsWith(":5");
        const tf = is5d ? key.slice(0, -2) : key;
        if (is5d && !isDailyMaTf(tf)) continue;
        const def = is5d ? DAILY_5D_MA_PERIODS : DEFAULT_MA_PERIODS_BY_TF[tf];
        if (!def) continue;
        const cleaned = def.map((defP, k) => clampMaPeriod(arr[k], defP));
        if (cleaned.some((p, k) => p !== def[k])) MA_PERIOD_OVERRIDES[key] = cleaned;
      }
    }
  }
  reloadMaPeriodsFromStorage();
  function maGroupForTf(tf) {
    return MA_TF_GROUPS.find((g) => g.tfs.includes(tf)) || MA_TF_GROUPS[1];
  }
  function isMaTfCustom(tf, sym = activeSymbol) {
    return Object.prototype.hasOwnProperty.call(MA_PERIOD_OVERRIDES, maStoreKey(tf, sym));
  }
  function countCustomMaTfs(sym = activeSymbol) {
    let n = 0;
    for (const tf of Object.keys(DEFAULT_MA_PERIODS_BY_TF)) if (isMaTfCustom(tf, sym)) n++;
    return n;
  }
  function saveMaPeriods(changedKeys = null) {
    if (Array.isArray(changedKeys) && changedKeys.length) {
      const stored = lsGet("tv.maPeriods", {});
      const next = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
      const mergeSub = {};
      const unsetKeys = [];
      for (const k of changedKeys) {
        if (Object.prototype.hasOwnProperty.call(MA_PERIOD_OVERRIDES, k)) {
          const copy = MA_PERIOD_OVERRIDES[k].slice();
          next[k] = copy;
          mergeSub[k] = copy;
        } else {
          delete next[k];
          unsetKeys.push(k);
        }
      }
      for (const k of Object.keys(MA_PERIOD_OVERRIDES)) delete MA_PERIOD_OVERRIDES[k];
      Object.assign(MA_PERIOD_OVERRIDES, next);
      if (lsSet("tv.maPeriods", next, { skipServer: true })) {
        if (Object.keys(mergeSub).length) queueServerMerge("tv.maPeriods", mergeSub);
        if (unsetKeys.length) queueServerUnset("tv.maPeriods", unsetKeys);
      }
      return;
    }
    lsSet("tv.maPeriods", { ...MA_PERIOD_OVERRIDES });
  }
  let showMa = lsGet("tv.showMa", true) !== false;
  const MAS = [
    { name: "MA1", period: 7,   color: "#ca8a04", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA2", period: 30,  color: "#0284c7", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA3", period: 91,  color: "#ea580c", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA4", period: 182, color: "#db2777", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA5", period: 365, color: "#1e293b", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
  ];
  function loadMaEnabledFromStorage() {
    const saved = lsGet("tv.maEnabled", null);
    for (let i = 0; i < MAS.length; i++) {
      MAS[i].enabled = Array.isArray(saved) && typeof saved[i] === "boolean" ? saved[i] : true;
    }
  }
  function saveMaEnabled() {
    lsSet("tv.maEnabled", MAS.map((m) => Boolean(m.enabled)));
  }
  loadMaEnabledFromStorage();
  // Crosses: { idx, fast, slow, bull } for all pairs (filtered by enabled at draw time).
  let maCrosses = [];
  let maPairPrevSign = [];
  let volMa = [];
  let showMacd = lsGet("tv.showMacd", true) !== false;
  let adjDiv = lsGet("tv.adjDiv", true) !== false;
  let macd = { emaFast: [], emaSlow: [], line: [], signal: [], hist: [] };
  // MACD cross pairs: 0 = MACD × Signal, 1 = MACD × 0, 2 = Signal × 0
  const MACD_CROSS_META = [
    { aName: "MACD",   aColor: COLORS.macd,   bName: "Signal", bColor: COLORS.signal },
    { aName: "MACD",   aColor: COLORS.macd,   bName: "0",      bColor: COLORS.muted },
    { aName: "Signal", aColor: COLORS.signal, bName: "0",      bColor: COLORS.muted },
  ];
  let macdCrosses = [];
  let macdPairPrevSign = [0, 0, 0];
  function loadSavedSignalMode() {
    const v = lsGet("tv.signalMode", DEFAULT_SIGNAL);
    if (typeof v !== "string") return DEFAULT_SIGNAL;
    if (sigSelect && Array.from(sigSelect.options).some((o) => o.value === v)) return v;
    return DEFAULT_SIGNAL;
  }
  function loadSavedScaleMode() {
    const v = lsGet("tv.scaleMode", DEFAULT_SCALE);
    return v === "log" || v === "linear" || v === "pct" ? v : DEFAULT_SCALE;
  }
  let signalMode = loadSavedSignalMode();
  let strategySignals = [];
  let strategyStatus = "";

  let hoverIdx = null;
  let mouseX = null;
  let mouseY = null;
  let isDragging = false;
  let dragStartX = 0;
  let dragOrigStart = 0;
  let dragOrigEnd = 0;
  let rafId = 0;

  // --- Symbol catalog (Coinbase USD spot + embedded crypto indices + US stocks/indices via CNBC) ---
  const EXCH_LABEL = { Q: "NASDAQ", N: "NYSE", P: "ARCA", Z: "CBOE", A: "AMEX", V: "IEX", F: "US" };

  const INDEX_DEFS = [
    { id: "TOTAL",    label: "TOTAL",    tvSym: "CRYPTOCAP:TOTAL",    provider: "index", kind: "mcap", volUnit: "USD", source: "CMC",                  tag: "INDEX", desc: "Total Crypto Market Cap",                aliases: ["TOTALMCAP", "MCAP"] },
    { id: "TOTALES",  label: "TOTALES",  tvSym: "CRYPTOCAP:TOTALES",  provider: "index", kind: "mcap", volUnit: "USD", source: "CMC \u00b7 DefiLlama", tag: "INDEX", desc: "Total Market Cap Excl. Stablecoins",     aliases: ["TOTALE", "TOTALEXS", "TOTALEXCLSTABLES"] },
    { id: "TOTAL2",   label: "TOTAL2",   tvSym: "CRYPTOCAP:TOTAL2",   provider: "index", kind: "mcap", volUnit: "USD", source: "CMC",                  tag: "INDEX", desc: "Total Market Cap Excl. BTC",             aliases: ["ALTS", "ALTMCAP"] },
    { id: "TOTAL2ES", label: "TOTAL2ES", tvSym: "CRYPTOCAP:TOTAL2ES", provider: "index", kind: "mcap", volUnit: "USD", source: "CMC \u00b7 DefiLlama", tag: "INDEX", desc: "Market Cap Excl. BTC & Stablecoins",     aliases: ["TOTAL2E", "TOTAL2EXS"] },
    { id: "TOTAL3",   label: "TOTAL3",   tvSym: "CRYPTOCAP:TOTAL3",   provider: "index", kind: "mcap", volUnit: "USD", source: "CMC",                  tag: "INDEX", desc: "Total Market Cap Excl. BTC & ETH",       aliases: [] },
    { id: "TOTAL3ES", label: "TOTAL3ES", tvSym: "CRYPTOCAP:TOTAL3ES", provider: "index", kind: "mcap", volUnit: "USD", source: "CMC \u00b7 DefiLlama", tag: "INDEX", desc: "Market Cap Excl. BTC, ETH & Stables",    aliases: ["TOTAL3E", "TOTAL3EXS"] },
    { id: "STABLES",  label: "STABLES",  tvSym: "CRYPTOCAP:STABLE.C", provider: "index", kind: "mcap", volUnit: "",    source: "DefiLlama",            tag: "INDEX", desc: "Tracked Stablecoin Supply",              aliases: ["STABLECOINS", "STABLE"] },
    { id: "BTC.D",    label: "BTC.D",    tvSym: "CRYPTOCAP:BTC.D",    provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "INDEX", desc: "Bitcoin Dominance (%)",                  aliases: ["BTCD", "BTCDOM"] },
    { id: "ETH.D",    label: "ETH.D",    tvSym: "CRYPTOCAP:ETH.D",    provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "INDEX", desc: "Ethereum Dominance (%)",                 aliases: ["ETHD", "ETHDOM"] },
  ];

  const US_INDEX_DEFS = [
    { id: ".SPX",  label: "SPX",  cnbcSym: ".SPX",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "S&P 500 Index",                 aliases: ["SPX", "SP500", "GSPC"] },
    { id: ".IXIC", label: "IXIC", cnbcSym: ".IXIC", provider: "cnbc", kind: "stock_idx", volUnit: "sh", source: "CNBC", tag: "INDEX", desc: "NASDAQ Composite",              aliases: ["IXIC", "NASDAQ", "NASDAQCOMP"] },
    { id: ".NDX",  label: "NDX",  cnbcSym: ".NDX",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "NASDAQ-100 Index",              aliases: ["NDX", "NAS100", "NASDAQ100"] },
    { id: ".DJI",  label: "DJI",  cnbcSym: ".DJI",  provider: "cnbc", kind: "stock_idx", volUnit: "sh", source: "CNBC", tag: "INDEX", desc: "Dow Jones Industrial Average",  aliases: ["DJI", "DJIA", "DOWJONES"] },
    { id: ".RUT",  label: "RUT",  cnbcSym: ".RUT",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "Russell 2000 Index",            aliases: ["RUT", "RUSSELL", "RUSSELL2000"] },
    { id: ".SOX",  label: "SOX",  cnbcSym: ".SOX",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "PHLX Semiconductor Index",      aliases: ["SOX", "PHLX"] },
    { id: ".VIX",  label: "VIX",  cnbcSym: ".VIX",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "CBOE Volatility Index",         aliases: ["VIX"] },
    { id: ".DXY",  label: "DXY",  cnbcSym: ".DXY",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "ICE US Dollar Index",           aliases: ["DXY", "USDX"], dec: 3 },
  ];

  const CN_INDEX_DEFS = [
    { id: "SH:000001.IDX", label: "SSEC",      qqSym: "sh000001", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "Shanghai Composite \u00b7 \u4e0a\u8bc1\u6307\u6570",    aliases: ["SSEC", "SHCOMP", "SSE", "000001SS", "000001SH", "\u4e0a\u8bc1", "\u4e0a\u8bc1\u6307\u6570"] },
    { id: "SH:000300.IDX", label: "CSI300",    qqSym: "sh000300", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "CSI 300 Index \u00b7 \u6caa\u6df1300",                  aliases: ["CSI300", "HS300", "000300", "000300SS", "\u6caa\u6df1300"] },
    { id: "SZ:399001.IDX", label: "SZI",       qqSym: "sz399001", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "Shenzhen Component \u00b7 \u6df1\u8bc1\u6210\u6307",    aliases: ["SZI", "SZSE", "399001", "399001SZ", "\u6df1\u8bc1\u6210\u6307", "\u6df1\u6210\u6307"] },
    { id: "SZ:399006.IDX", label: "CHINEXT",   qqSym: "sz399006", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "ChiNext Index \u00b7 \u521b\u4e1a\u677f\u6307",         aliases: ["CHINEXT", "CNT", "399006", "399006SZ", "\u521b\u4e1a\u677f", "\u521b\u4e1a\u677f\u6307"] },
    { id: "SH:000688.IDX", label: "STAR50",    qqSym: "sh000688", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "STAR 50 Index \u00b7 \u79d1\u521b50",                  aliases: ["STAR50", "KC50", "000688", "000688SS", "\u79d1\u521b50"] },
    { id: "SH:000016.IDX", label: "SSE50",     qqSym: "sh000016", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "SSE 50 Index \u00b7 \u4e0a\u8bc150",                   aliases: ["SSE50", "SZ50", "000016", "000016SS", "\u4e0a\u8bc150"] },
    { id: "SH:000905.IDX", label: "CSI500",    qqSym: "sh000905", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "CSI 500 Index \u00b7 \u4e2d\u8bc1500",                 aliases: ["CSI500", "ZZ500", "000905", "000905SS", "\u4e2d\u8bc1500"] },
    { id: "SH:000852.IDX", label: "CSI1000",   qqSym: "sh000852", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "CSI 1000 Index \u00b7 \u4e2d\u8bc11000",               aliases: ["CSI1000", "ZZ1000", "000852", "000852SS", "\u4e2d\u8bc11000"] },
    { id: "SH:000510.IDX", label: "CSIA500",   qqSym: "sh000510", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "CSI A500 Index \u00b7 \u4e2d\u8bc1A500",               aliases: ["CSIA500", "A500", "000510", "000510SS", "\u4e2d\u8bc1A500"] },
    { id: "SH:000010.IDX", label: "SSE180",    qqSym: "sh000010", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "SSE 180 Index \u00b7 \u4e0a\u8bc1180",                 aliases: ["SSE180", "000010SS", "\u4e0a\u8bc1180"] },
    { id: "SH:000698.IDX", label: "STAR100",   qqSym: "sh000698", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "STAR 100 Index \u00b7 \u79d1\u521b100",                aliases: ["STAR100", "KC100", "000698", "000698SS", "\u79d1\u521b100"] },
    { id: "SH:000680.IDX", label: "STARCOMP",  qqSym: "sh000680", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "STAR Composite \u00b7 \u79d1\u521b\u7efc\u6307",       aliases: ["STARCOMP", "000680SS", "\u79d1\u521b\u7efc\u6307"] },
    { id: "SZ:399106.IDX", label: "SZCOMP",    qqSym: "sz399106", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "Shenzhen Composite \u00b7 \u6df1\u8bc1\u7efc\u6307",    aliases: ["SZCOMP", "SZSC", "399106", "399106SZ", "\u6df1\u8bc1\u7efc\u6307"] },
    { id: "SZ:399330.IDX", label: "SZ100",     qqSym: "sz399330", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "SZSE 100 Index \u00b7 \u6df1\u8bc1100",                aliases: ["SZ100", "SZSE100", "399330", "399330SZ", "\u6df1\u8bc1100"] },
    { id: "SZ:399005.IDX", label: "SME100",    qqSym: "sz399005", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "SME 100 Index \u00b7 \u4e2d\u5c0f100",                 aliases: ["SME100", "399005", "399005SZ", "\u4e2d\u5c0f100"] },
    { id: "SZ:399673.IDX", label: "CHINEXT50", qqSym: "sz399673", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "ChiNext 50 Index \u00b7 \u521b\u4e1a\u677f50",         aliases: ["CHINEXT50", "CYB50", "399673", "399673SZ", "\u521b\u4e1a\u677f50"] },
    { id: "SH:000985.IDX", label: "CSIALL",    qqSym: "sh000985", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "CSI All Share \u00b7 \u4e2d\u8bc1\u5168\u6307",        aliases: ["CSIALL", "000985SS", "\u4e2d\u8bc1\u5168\u6307"] },
    { id: "SH:000922.IDX", label: "CSIDIV",    qqSym: "sh000922", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "CSI Dividend \u00b7 \u4e2d\u8bc1\u7ea2\u5229",         aliases: ["CSIDIV", "000922SS", "\u4e2d\u8bc1\u7ea2\u5229"] },
    { id: "BJ:899050.IDX", label: "BSE50",     qqSym: "bj899050", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "", source: "Tencent", tag: "CN IDX", desc: "BSE 50 Index \u00b7 \u5317\u8bc150",                   aliases: ["BSE50", "BJ50", "899050", "899050BJ", "\u5317\u8bc150"] },
    { id: ".FTXIN9",       label: "A50",       cnbcSym: ".FTXIN9",provider: "cnbc", kind: "stock_idx", market: "cn", volUnit: "", source: "CNBC",    tag: "CN IDX", desc: "FTSE China A50 Index \u00b7 \u5bcc\u65f6A50",           aliases: ["A50", "FTXIN9", "FTSEA50", "CHINA50", "CN50", "\u5bcc\u65f6A50"] },
  ];

  const HK_INDEX_DEFS = [
    { id: ".HSI",    label: "HSI",    cnbcSym: ".HSI",    provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Index \u00b7 \u6052\u751f\u6307\u6570",              aliases: ["HSI", "HK50", "HANGSENG", "\u6052\u751f", "\u6052\u6307"] },
    { id: ".HSTECH", label: "HSTECH", cnbcSym: ".HSTECH", provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Tech Index \u00b7 \u6052\u751f\u79d1\u6280",         aliases: ["HSTECH", "HKTECH", "\u6052\u751f\u79d1\u6280", "\u6052\u79d1"] },
    { id: ".HSCE",   label: "HSCEI",  cnbcSym: ".HSCE",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng China Enterprises \u00b7 \u56fd\u4f01\u6307\u6570",  aliases: ["HSCEI", "HSCE", "HSHARES", "\u56fd\u4f01\u6307\u6570"] },
    { id: ".HSCI",   label: "HSCI",   cnbcSym: ".HSCI",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Composite Index \u00b7 \u6052\u751f\u7efc\u5408",    aliases: ["HSCI", "\u6052\u751f\u7efc\u5408"] },
    { id: ".HSCC",   label: "HSCCI",  cnbcSym: ".HSCC",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Red Chips \u00b7 \u7ea2\u7b79\u6307\u6570",          aliases: ["HSCCI", "HSCC", "REDCHIP", "\u7ea2\u7b79\u6307\u6570"] },
    { id: ".HSHDYI", label: "HSHDYI", cnbcSym: ".HSHDYI", provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng High Dividend Yield \u00b7 \u6052\u751f\u9ad8\u80a1\u606f", aliases: ["HSHDYI", "\u6052\u751f\u9ad8\u80a1\u606f"] },
    { id: ".HSNF",   label: "HSNF",   cnbcSym: ".HSNF",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Finance Sub-Index \u00b7 \u6052\u751f\u91d1\u878d",  aliases: ["HSNF", "\u6052\u751f\u91d1\u878d"] },
    { id: ".HSNU",   label: "HSNU",   cnbcSym: ".HSNU",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Utilities Sub-Index \u00b7 \u6052\u751f\u516c\u7528",aliases: ["HSNU", "\u6052\u751f\u516c\u7528"] },
    { id: ".HSNP",   label: "HSNP",   cnbcSym: ".HSNP",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Properties Sub-Index \u00b7 \u6052\u751f\u5730\u4ea7",aliases: ["HSNP", "\u6052\u751f\u5730\u4ea7"] },
    { id: ".HSNC",   label: "HSNC",   cnbcSym: ".HSNC",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Commerce & Industry \u00b7 \u6052\u751f\u5de5\u5546", aliases: ["HSNC", "\u6052\u751f\u5de5\u5546"] },
  ];

  const KR_INDEX_DEFS = [
    { id: ".KS11",   label: "KOSPI",     cnbcSym: ".KS11",   provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KOSPI Composite Index \u00b7 \ucf54\uc2a4\ud53c", aliases: ["KOSPI", "KS11", "KOSPICOMP", "KRX", "\ucf54\uc2a4\ud53c"] },
    { id: ".KS200",  label: "KOSPI200",  cnbcSym: ".KS200",  provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KOSPI 200 Index",                               aliases: ["KOSPI200", "KS200", "KR200"] },
    { id: ".KQ11",   label: "KOSDAQ",    cnbcSym: ".KQ11",   provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KOSDAQ Composite Index \u00b7 \ucf54\uc2a4\ub2e5", aliases: ["KOSDAQ", "KQ11", "\ucf54\uc2a4\ub2e5"] },
    { id: ".KQ150",  label: "KOSDAQ150", cnbcSym: ".KQ150",  provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KOSDAQ 150 Index",                              aliases: ["KOSDAQ150", "KQ150"] },
    { id: ".KRX300", label: "KRX300",    cnbcSym: ".KRX300", provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KRX 300 Index",                                 aliases: ["KRX300"] },
    { id: ".KRX100", label: "KRX100",    cnbcSym: ".KRX100", provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KRX 100 Equity Index",                          aliases: ["KRX100"] },
    { id: ".KS100",  label: "KOSPI100",  cnbcSym: ".KS100",  provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KOSPI 100 Index",                               aliases: ["KOSPI100", "KS100"] },
    { id: ".KS50",   label: "KOSPI50",   cnbcSym: ".KS50",   provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "", source: "CNBC", tag: "KR IDX", desc: "KOSPI 50 Index",                                aliases: ["KOSPI50", "KS50"] },
  ];

  const DE_INDEX_DEFS = [
    { id: ".GDAXI",  label: "DAX40",  cnbcSym: ".GDAXI",  provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "", source: "CNBC", tag: "DE IDX", desc: "Germany DAX 40 (Performance Index)", aliases: ["DAX40", "GDAXI", "GER40", "DE40", "GER30", "DE30"] },
    { id: ".GDAXIP", label: "DAXP",   cnbcSym: ".GDAXIP", provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "", source: "CNBC", tag: "DE IDX", desc: "Germany DAX Price Index (Kursindex)", aliases: ["DAXP", "GDAXIP", "DAXPRICE"] },
    { id: ".MDAXI",  label: "MDAX",   cnbcSym: ".MDAXI",  provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "", source: "CNBC", tag: "DE IDX", desc: "Germany MDAX (Mid-Cap Index)",        aliases: ["MDAX", "MDAXI"] },
    { id: ".SDAXI",  label: "SDAX",   cnbcSym: ".SDAXI",  provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "", source: "CNBC", tag: "DE IDX", desc: "Germany SDAX (Small-Cap Index)",      aliases: ["SDAX", "SDAXI"] },
    { id: ".TECDAX", label: "TECDAX", cnbcSym: ".TECDAX", provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "", source: "CNBC", tag: "DE IDX", desc: "Germany TecDAX (Technology Index)",   aliases: ["TECDAX", "TDXP"] },
    { id: ".CDAX",   label: "CDAX",   cnbcSym: ".CDAX",   provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "", source: "CNBC", tag: "DE IDX", desc: "Germany CDAX Composite Index",        aliases: ["CDAX"] },
  ];

  const JP_INDEX_DEFS = [
    { id: ".N225",     label: "N225",     cnbcSym: ".N225",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "Nikkei 225 Index \u00b7 \u65e5\u7d4c225",   aliases: ["N225", "NK225", "NI225", "NIKKEI", "NIKKEI225", "JP225", "JPN225", "\u65e5\u7d4c", "\u65e5\u7d4c225"] },
    { id: ".TOPX",     label: "TOPIX",    cnbcSym: ".TOPX",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "TOPIX (Tokyo Stock Price Index)",            aliases: ["TOPIX", "TOPX"] },
    { id: ".JPXNK400", label: "JPX400",   cnbcSym: ".JPXNK400", provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "JPX-Nikkei Index 400",                       aliases: ["JPX400", "JPXNK400", "JPXNIKKEI400"] },
    { id: ".MTHR",     label: "TSEG250",  cnbcSym: ".MTHR",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "TSE Growth Market 250 (ex-Mothers)",         aliases: ["TSEG250", "MTHR", "MOTHERS", "TSEGROWTH"] },
    { id: ".N500",     label: "N500",     cnbcSym: ".N500",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "Nikkei 500 Index",                           aliases: ["N500", "NIKKEI500"] },
    { id: ".N300",     label: "N300",     cnbcSym: ".N300",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "Nikkei 300 Index",                           aliases: ["N300", "NIKKEI300"] },
    { id: ".TOPXC",    label: "TOPIX30",  cnbcSym: ".TOPXC",    provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "TOPIX Core 30 Index",                        aliases: ["TOPIX30", "TOPXC", "TOPIXCORE30"] },
    { id: ".TOPX100",  label: "TOPIX100", cnbcSym: ".TOPX100",  provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "TOPIX 100 Index",                            aliases: ["TOPIX100", "TOPX100"] },
    { id: ".TOPX500",  label: "TOPIX500", cnbcSym: ".TOPX500",  provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "TOPIX 500 Index",                            aliases: ["TOPIX500", "TOPX500"] },
    { id: ".TOPXM",    label: "TOPIXM",   cnbcSym: ".TOPXM",    provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "TOPIX Mid 400 Index",                        aliases: ["TOPIXM", "TOPXM", "TOPIXMID400"] },
    { id: ".TOPXS",    label: "TOPIXS",   cnbcSym: ".TOPXS",    provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "", source: "CNBC", tag: "JP IDX", desc: "TOPIX Small Index",                          aliases: ["TOPIXS", "TOPXS", "TOPIXSMALL"] },
  ];

  const GLOBAL_INDEX_DEFS = [
    ...HK_INDEX_DEFS,
    ...CN_INDEX_DEFS,
    ...JP_INDEX_DEFS,
    ...KR_INDEX_DEFS,
    ...DE_INDEX_DEFS,
  ];

  const makeSpot = (base, desc, aliases = []) => ({
    id: `${base}-USD`,
    label: `${base}/USD`,
    base,
    provider: "coinbase",
    kind: "spot",
    volUnit: base,
    source: "Coinbase",
    tag: "CRYPTO",
    desc,
    aliases,
  });

  const makeStock = (ticker, desc, exchCode, aliases = []) => {
    const t = ticker.toUpperCase();
    const ex = EXCH_LABEL[exchCode] || exchCode || "US";
    const al = t.includes(".") ? [t.replace(/\./g, ""), t.replace(/\./g, "-"), ...aliases] : aliases;
    return {
      id: `US:${t}`,
      ticker: t,
      cnbcSym: t,
      label: t,
      provider: "cnbc",
      kind: "stock",
      market: "us",
      currency: "USD",
      volUnit: "sh",
      source: "CNBC",
      exchange: ex,
      tag: ex,
      desc: desc || t,
      descL: (desc || t).toLowerCase(),
      aliases: al,
    };
  };

  function padHkCode(rawCode) {
    const num = parseInt(String(rawCode || "").replace(/\D/g, ""), 10);
    if (!Number.isFinite(num) || num <= 0) return "";
    return num <= 9999 ? String(num).padStart(4, "0") : String(num);
  }

  const makeHkStock = (codeRaw, desc, cur = "HKD", aliases = []) => {
    const padded = padHkCode(codeRaw);
    const numStr = String(parseInt(padded, 10));
    const ticker = `${padded}.HK`;
    const cnbcSym = `${numStr}-HK`;
    const al = Array.from(new Set([
      numStr, padded, padded.padStart(5, "0"),
      `${numStr}HK`, `${padded}HK`, `${numStr}-HK`, `${padded}-HK`,
      ...aliases.map((a) => String(a).toUpperCase()),
    ]));
    return {
      id: `HK:${padded}`,
      code: padded,
      ticker,
      cnbcSym,
      label: ticker,
      provider: "cnbc",
      kind: "stock",
      market: "hk",
      currency: cur === "CNY" ? "CNY" : cur === "USD" ? "USD" : "HKD",
      volUnit: "sh",
      source: "CNBC",
      exchange: "HKEX",
      tag: cur === "CNY" ? "HK · RMB" : cur === "USD" ? "HK · USD" : "HKEX",
      desc: desc || ticker,
      descL: (desc || ticker).toLowerCase(),
      aliases: al,
    };
  };

  function inferCnMarket(code) {
    if (/^(6|5|900)/.test(code)) return "SH";
    if (/^(43|83|87|88|92)/.test(code)) return "BJ";
    return "SZ";
  }

  const makeCnStock = (symOrCode, desc, exchRaw = "", cur = "CNY", isEtf = false, aliases = []) => {
    const up = String(symOrCode || "").trim().toUpperCase();
    let code = "";
    let mkt = "";
    const m = up.match(/^(\d{6})\.(SS|SH|SZ|BJ)$/);
    if (m) {
      code = m[1];
      mkt = m[2] === "SS" ? "SH" : m[2];
    } else {
      code = up.replace(/\D/g, "").slice(0, 6);
      mkt = exchRaw === "STAR" || exchRaw === "SH" ? "SH" : exchRaw === "BJ" ? "BJ" : exchRaw === "SZ" ? "SZ" : inferCnMarket(code);
    }
    const suffix = mkt === "SH" ? "SS" : mkt;
    const ticker = `${code}.${suffix}`;
    const qqSym = `${mkt.toLowerCase()}${code}`;
    const isStar = mkt === "SH" && (exchRaw === "STAR" || /^68[89]/.test(code));
    const tag = isStar ? "STAR" : mkt;
    const exchange = isStar ? "STAR" : mkt === "SH" ? "SSE" : mkt === "BJ" ? "BSE" : "SZSE";
    const etfFlag = isEtf || /^(51|56|58|15|16)\d{4}$/.test(code);
    const al = Array.from(new Set([
      code, `${code}${mkt}`, `${code}${suffix}`, `${code}CN`, `${mkt}${code}`,
      ...aliases.map((a) => String(a).toUpperCase()),
    ]));
    const entry = {
      id: `${mkt}:${code}`,
      code,
      ticker,
      qqSym,
      label: ticker,
      provider: "qq",
      kind: "stock",
      market: "cn",
      currency: cur === "USD" ? "USD" : cur === "HKD" ? "HKD" : "CNY",
      volUnit: "sh",
      volMult: isStar ? 1 : 100,
      source: "Tencent",
      exchange,
      tag: etfFlag ? `${tag} ETF` : tag,
      desc: desc || ticker,
      descL: (desc || ticker).toLowerCase(),
      aliases: al,
    };
    if (etfFlag) entry.dec = 3;
    return entry;
  };

  const makeFx = (label, cnbcSym, desc, aliases = [], tag = "FX") => {
    const pair = label.replace(/\//g, "").toUpperCase();
    const cs = cnbcSym.toUpperCase();
    return {
      id: `FX:${pair}`,
      pair,
      cnbcSym: cs,
      label,
      provider: "cnbc",
      kind: "fx",
      volUnit: "",
      source: "CNBC",
      tag,
      desc: desc || label,
      descL: (desc || label).toLowerCase(),
      aliases: aliases.map((a) => String(a).toUpperCase()),
    };
  };

  const makeFut = (label, cnbcSym, desc, exch, aliases = [], volUnit = "ct", dec = null) => {
    const lbl = label.toUpperCase();
    const cs = cnbcSym.toUpperCase();
    const normSet = new Set();
    const exactKeys = [lbl, cs];
    for (const a of aliases) {
      const up = String(a).toUpperCase();
      if (/^[A-Z0-9]+(1!|1|=F)$/.test(up)) exactKeys.push(up);
      const n = up.replace(/[^A-Z0-9]/g, "");
      if (n) normSet.add(n);
    }
    const csNorm = cs.replace(/[^A-Z0-9]/g, "");
    if (csNorm) normSet.add(csNorm);
    const entry = {
      id: `FUT:${lbl}`,
      cnbcSym: cs,
      label: lbl,
      provider: "cnbc",
      kind: "fut",
      volUnit: volUnit || "",
      source: "CNBC",
      exchange: exch || "FUT",
      tag: exch ? `FUT · ${exch}` : "FUT",
      desc: desc || lbl,
      descL: (desc || lbl).toLowerCase(),
      aliases: Array.from(normSet),
      exactKeys,
    };
    if (typeof dec === "number") entry.dec = dec;
    return entry;
  };

  const POPULAR_COINS = [
    makeSpot("BTC",  "Bitcoin", ["XBT", "BITCOIN"]),
    makeSpot("ETH",  "Ethereum", ["ETHEREUM"]),
    makeSpot("XRP",  "XRP", ["RIPPLE"]),
    makeSpot("SOL",  "Solana", ["SOLANA"]),
    makeSpot("DOGE", "Dogecoin", ["DODGE", "DODGEUSD", "DOGECOIN"]),
    makeSpot("BNB",  "BNB"),
    makeSpot("ADA",  "Cardano", ["CARDANO"]),
    makeSpot("SUI",  "Sui"),
    makeSpot("LINK", "Chainlink", ["CHAINLINK"]),
    makeSpot("AVAX", "Avalanche", ["AVALANCHE"]),
    makeSpot("LTC",  "Litecoin", ["LITECOIN"]),
    makeSpot("BCH",  "Bitcoin Cash"),
    makeSpot("XLM",  "Stellar", ["STELLAR"]),
    makeSpot("HBAR", "Hedera", ["HEDERA"]),
    makeSpot("DOT",  "Polkadot", ["POLKADOT"]),
    makeSpot("TON",  "Toncoin", ["TONCOIN"]),
    makeSpot("UNI",  "Uniswap", ["UNISWAP"]),
    makeSpot("AAVE", "Aave"),
    makeSpot("SHIB", "Shiba Inu", ["SHIBA"]),
    makeSpot("PEPE", "Pepe"),
  ];

  const POPULAR_STOCKS = [
    makeStock("AAPL",  "Apple Inc.", "Q", ["APPLE"]),
    makeStock("MSFT",  "Microsoft Corp.", "Q", ["MICROSOFT"]),
    makeStock("NVDA",  "NVIDIA Corp.", "Q", ["NVIDIA"]),
    makeStock("GOOGL", "Alphabet Inc. (Class A)", "Q", ["GOOGLE", "ALPHABET"]),
    makeStock("GOOG",  "Alphabet Inc. (Class C)", "Q"),
    makeStock("AMZN",  "Amazon.com Inc.", "Q", ["AMAZON"]),
    makeStock("META",  "Meta Platforms Inc.", "Q", ["FACEBOOK"]),
    makeStock("TSLA",  "Tesla Inc.", "Q", ["TESLA"]),
    makeStock("BRK.B", "Berkshire Hathaway (Class B)", "N", ["BRKB", "BERKSHIRE"]),
    makeStock("AVGO",  "Broadcom Inc.", "Q", ["BROADCOM"]),
    makeStock("JPM",   "JPMorgan Chase & Co.", "N"),
    makeStock("LLY",   "Eli Lilly and Co.", "N"),
    makeStock("V",     "Visa Inc.", "N"),
    makeStock("WMT",   "Walmart Inc.", "N"),
    makeStock("AMD",   "Advanced Micro Devices", "Q"),
    makeStock("NFLX",  "Netflix Inc.", "Q"),
    makeStock("PLTR",  "Palantir Technologies", "Q"),
    makeStock("ORCL",  "Oracle Corp.", "N"),
    makeStock("COST",  "Costco Wholesale", "Q"),
    makeStock("INTC",  "Intel Corp.", "Q"),
    makeStock("COIN",  "Coinbase Global Inc.", "Q"),
    makeStock("MSTR",  "Strategy Inc.", "Q", ["MICROSTRATEGY"]),
    makeStock("SPY",   "SPDR S&P 500 ETF", "P"),
    makeStock("QQQ",   "Invesco QQQ Trust (NASDAQ-100)", "Q"),
    makeStock("VOO",   "Vanguard S&P 500 ETF", "P"),
    makeStock("VTI",   "Vanguard Total Stock Market ETF", "P"),
    makeStock("IWM",   "iShares Russell 2000 ETF", "P"),
    makeStock("DIA",   "SPDR Dow Jones Industrial ETF", "P"),
    makeStock("IBIT",  "iShares Bitcoin Trust ETF", "Q"),
    makeStock("GLD",   "SPDR Gold Shares", "P"),
    makeStock("TLT",   "iShares 20+ Year Treasury Bond ETF", "Q"),
  ];

  const POPULAR_HK_STOCKS = [
    makeHkStock("0700", "Tencent Holdings \u00b7 \u817e\u8baf\u63a7\u80a1", "HKD", ["TENCENT", "\u817e\u8baf"]),
    makeHkStock("9988", "Alibaba Group \u00b7 \u963f\u91cc\u5df4\u5df4-W", "HKD", ["ALIBABA", "BABA", "\u963f\u91cc", "\u963f\u91cc\u5df4\u5df4"]),
    makeHkStock("3690", "Meituan \u00b7 \u7f8e\u56e2-W", "HKD", ["MEITUAN", "\u7f8e\u56e2"]),
    makeHkStock("1810", "Xiaomi Corp \u00b7 \u5c0f\u7c73\u96c6\u56e2-W", "HKD", ["XIAOMI", "\u5c0f\u7c73"]),
    makeHkStock("1211", "BYD Company \u00b7 \u6bd4\u4e9a\u8fea\u80a1\u4efd", "HKD", ["BYD", "\u6bd4\u4e9a\u8fea"]),
    makeHkStock("0981", "SMIC \u00b7 \u4e2d\u82af\u56fd\u9645", "HKD", ["SMIC", "\u4e2d\u82af", "\u4e2d\u82af\u56fd\u9645"]),
    makeHkStock("9618", "JD.com \u00b7 \u4eac\u4e1c\u96c6\u56e2-SW", "HKD", ["JD", "\u4eac\u4e1c"]),
    makeHkStock("9999", "NetEase \u00b7 \u7f51\u6613-S", "HKD", ["NETEASE", "NTES", "\u7f51\u6613"]),
    makeHkStock("9888", "Baidu \u00b7 \u767e\u5ea6\u96c6\u56e2-SW", "HKD", ["BAIDU", "BIDU", "\u767e\u5ea6"]),
    makeHkStock("1024", "Kuaishou \u00b7 \u5feb\u624b-W", "HKD", ["KUAISHOU", "\u5feb\u624b"]),
    makeHkStock("2015", "Li Auto \u00b7 \u7406\u60f3\u6c7d\u8f66-W", "HKD", ["LIAUTO", "LI", "\u7406\u60f3"]),
    makeHkStock("9868", "XPeng \u00b7 \u5c0f\u9e4f\u6c7d\u8f66-W", "HKD", ["XPENG", "XPEV", "\u5c0f\u9e4f"]),
    makeHkStock("9866", "NIO \u00b7 \u851a\u6765-SW", "HKD", ["NIO", "\u851a\u6765"]),
    makeHkStock("9961", "Trip.com \u00b7 \u643a\u7a0b\u96c6\u56e2-S", "HKD", ["TCOM", "TRIP", "\u643a\u7a0b"]),
    makeHkStock("9992", "Pop Mart \u00b7 \u6ce1\u6ce1\u739b\u7279", "HKD", ["POPMART", "\u6ce1\u6ce1\u739b\u7279"]),
    makeHkStock("0992", "Lenovo Group \u00b7 \u8054\u60f3\u96c6\u56e2", "HKD", ["LENOVO", "\u8054\u60f3"]),
    makeHkStock("0005", "HSBC Holdings \u00b7 \u6c47\u4e30\u63a7\u80a1", "HKD", ["HSBC", "\u6c47\u4e30"]),
    makeHkStock("0388", "HKEX \u00b7 \u9999\u6e2f\u4ea4\u6613\u6240", "HKD", ["HKEX", "\u6e2f\u4ea4\u6240"]),
    makeHkStock("1299", "AIA Group \u00b7 \u53cb\u90a6\u4fdd\u9669", "HKD", ["AIA", "\u53cb\u90a6"]),
    makeHkStock("0941", "China Mobile \u00b7 \u4e2d\u56fd\u79fb\u52a8", "HKD", ["CHINAMOBILE", "\u4e2d\u56fd\u79fb\u52a8"]),
    makeHkStock("0883", "CNOOC \u00b7 \u4e2d\u56fd\u6d77\u6d0b\u77f3\u6cb9", "HKD", ["CNOOC", "\u4e2d\u6d77\u6cb9"]),
    makeHkStock("0939", "China Construction Bank \u00b7 \u5efa\u8bbe\u94f6\u884c", "HKD", ["CCB", "\u5efa\u884c"]),
    makeHkStock("1398", "ICBC \u00b7 \u5de5\u5546\u94f6\u884c", "HKD", ["ICBC", "\u5de5\u884c"]),
    makeHkStock("2318", "Ping An Insurance \u00b7 \u4e2d\u56fd\u5e73\u5b89", "HKD", ["PINGAN", "\u5e73\u5b89"]),
    makeHkStock("2359", "WuXi AppTec \u00b7 \u836f\u660e\u5eb7\u5fb7", "HKD", ["WUXI", "\u836f\u660e\u5eb7\u5fb7"]),
    makeHkStock("0175", "Geely Auto \u00b7 \u5409\u5229\u6c7d\u8f66", "HKD", ["GEELY", "\u5409\u5229"]),
    makeHkStock("0001", "CK Hutchison \u00b7 \u957f\u548c", "HKD", ["CKH", "\u957f\u548c"]),
    makeHkStock("2800", "Tracker Fund of HK \u00b7 \u76c8\u5bcc\u57fa\u91d1", "HKD", ["TRAHK", "\u76c8\u5bcc\u57fa\u91d1"]),
    makeHkStock("3033", "CSOP HSTECH ETF \u00b7 \u5357\u65b9\u6052\u751f\u79d1\u6280", "HKD", ["HSTECHETF", "\u6052\u79d1ETF"]),
  ];

  const POPULAR_CN_STOCKS = [
    makeCnStock("600519.SS", "\u8d35\u5dde\u8305\u53f0 \u00b7 Kweichow Moutai", "SH", "CNY", false, ["MOUTAI", "GZMT", "\u8305\u53f0"]),
    makeCnStock("300750.SZ", "\u5b81\u5fb7\u65f6\u4ee3 \u00b7 CATL", "SZ", "CNY", false, ["CATL", "NDSD", "\u5b81\u5fb7\u65f6\u4ee3"]),
    makeCnStock("688981.SS", "\u4e2d\u82af\u56fd\u9645 \u00b7 SMIC", "STAR", "CNY", false, ["SMIC", "ZXGJ", "\u4e2d\u82af"]),
    makeCnStock("688256.SS", "\u5bd2\u6b66\u7eaa \u00b7 Cambricon", "STAR", "CNY", false, ["CAMBRICON", "HWJ", "\u5bd2\u6b66\u7eaa"]),
    makeCnStock("688041.SS", "\u6d77\u5149\u4fe1\u606f \u00b7 Hygon", "STAR", "CNY", false, ["HYGON", "HGXX", "\u6d77\u5149"]),
    makeCnStock("002594.SZ", "\u6bd4\u4e9a\u8fea \u00b7 BYD", "SZ", "CNY", false, ["BYD", "\u6bd4\u4e9a\u8fea"]),
    makeCnStock("601318.SS", "\u4e2d\u56fd\u5e73\u5b89 \u00b7 Ping An", "SH", "CNY", false, ["PINGAN", "ZGPA", "\u5e73\u5b89"]),
    makeCnStock("600036.SS", "\u62db\u5546\u94f6\u884c \u00b7 China Merchants Bank", "SH", "CNY", false, ["CMB", "ZSYH", "\u62db\u884c"]),
    makeCnStock("601398.SS", "\u5de5\u5546\u94f6\u884c \u00b7 ICBC", "SH", "CNY", false, ["ICBC", "GSYH", "\u5de5\u884c"]),
    makeCnStock("601857.SS", "\u4e2d\u56fd\u77f3\u6cb9 \u00b7 PetroChina", "SH", "CNY", false, ["PETROCHINA", "ZGSY"]),
    makeCnStock("600900.SS", "\u957f\u6c5f\u7535\u529b \u00b7 Yangtze Power", "SH", "CNY", false, ["CJDL", "\u957f\u7535"]),
    makeCnStock("601899.SS", "\u7d2b\u91d1\u77ff\u4e1a \u00b7 Zijin Mining", "SH", "CNY", false, ["ZIJIN", "ZJKY"]),
    makeCnStock("000858.SZ", "\u4e94\u7cae\u6db2 \u00b7 Wuliangye", "SZ", "CNY", false, ["WULIANGYE", "WLY", "\u4e94\u7cae\u6db2"]),
    makeCnStock("000333.SZ", "\u7f8e\u7684\u96c6\u56e2 \u00b7 Midea", "SZ", "CNY", false, ["MIDEA", "MDJT", "\u7f8e\u7684"]),
    makeCnStock("000651.SZ", "\u683c\u529b\u7535\u5668 \u00b7 Gree", "SZ", "CNY", false, ["GREE", "GLDQ", "\u683c\u529b"]),
    makeCnStock("000001.SZ", "\u5e73\u5b89\u94f6\u884c \u00b7 Ping An Bank", "SZ", "CNY", false, ["PAB", "PAYH", "\u5e73\u5b89\u94f6\u884c"]),
    makeCnStock("002475.SZ", "\u7acb\u8baf\u7cbe\u5bc6 \u00b7 Luxshare", "SZ", "CNY", false, ["LUXSHARE", "LXJM"]),
    makeCnStock("300308.SZ", "\u4e2d\u9645\u65ed\u521b \u00b7 Innolight", "SZ", "CNY", false, ["INNOLIGHT", "ZJXC"]),
    makeCnStock("300059.SZ", "\u4e1c\u65b9\u8d22\u5bcc \u00b7 East Money", "SZ", "CNY", false, ["EASTMONEY", "DFCF"]),
    makeCnStock("300760.SZ", "\u8fc8\u745e\u533b\u7597 \u00b7 Mindray", "SZ", "CNY", false, ["MINDRAY", "MRYL"]),
    makeCnStock("600276.SS", "\u6052\u745e\u533b\u836f \u00b7 Hengrui Pharma", "SH", "CNY", false, ["HENGRUI", "HRYY"]),
    makeCnStock("603259.SS", "\u836f\u660e\u5eb7\u5fb7 \u00b7 WuXi AppTec", "SH", "CNY", false, ["WUXI", "YMKD"]),
    makeCnStock("601138.SS", "\u5de5\u4e1a\u5bcc\u8054 \u00b7 Foxconn Ind", "SH", "CNY", false, ["FII", "GYFL"]),
    makeCnStock("510300.SS", "\u6caa\u6df1300ETF \u00b7 Huatai-PB CSI 300 ETF", "SH", "CNY", true, ["CSI300ETF", "\u6caa\u6df1300ETF"]),
    makeCnStock("588000.SS", "\u79d1\u521b50ETF \u00b7 ChinaAMC STAR 50 ETF", "SH", "CNY", true, ["STAR50ETF", "\u79d1\u521b50ETF"]),
    makeCnStock("159915.SZ", "\u521b\u4e1a\u677fETF \u00b7 E Fund ChiNext ETF", "SZ", "CNY", true, ["CHINEXTETF", "\u521b\u4e1a\u677fETF"]),
    makeCnStock("510500.SS", "\u4e2d\u8bc1500ETF \u00b7 Southern CSI 500 ETF", "SH", "CNY", true, ["CSI500ETF"]),
  ];

  const FX_POPULAR = [
    makeFx("EUR/USD", "EUR="   , "Euro / US Dollar"                   , ["EUR", "EURO"], "FX"),
    makeFx("USD/JPY", "JPY="   , "US Dollar / Japanese Yen"           , ["JPY", "YEN"], "FX"),
    makeFx("GBP/USD", "GBP="   , "British Pound / US Dollar"          , ["GBP", "POUND", "STERLING", "CABLE"], "FX"),
    makeFx("USD/CHF", "CHF="   , "US Dollar / Swiss Franc"            , ["CHF", "SWISSIE"], "FX"),
    makeFx("AUD/USD", "AUD="   , "Australian Dollar / US Dollar"      , ["AUD", "AUSSIE"], "FX"),
    makeFx("USD/CAD", "CAD="   , "US Dollar / Canadian Dollar"        , ["CAD", "LOONIE"], "FX"),
    makeFx("NZD/USD", "NZD="   , "New Zealand Dollar / US Dollar"     , ["NZD", "KIWI"], "FX"),
    makeFx("USD/CNH", "CNH="   , "US Dollar / Chinese Yuan (Offshore)", ["CNH", "YUAN"], "FX"),
    makeFx("USD/CNY", "CNY="   , "US Dollar / Chinese Yuan"           , ["CNY", "RENMINBI"], "FX"),
    makeFx("EUR/GBP", "EURGBP=", "Euro / British Pound"               , [], "FX"),
    makeFx("EUR/JPY", "EURJPY=", "Euro / Japanese Yen"                , [], "FX"),
    makeFx("GBP/JPY", "GBPJPY=", "British Pound / Japanese Yen"       , [], "FX"),
    makeFx("XAU/USD", "XAU="   , "Gold / US Dollar Spot"              , ["GOLD", "XAU"], "METAL"),
    makeFx("XAG/USD", "XAG="   , "Silver / US Dollar Spot"            , ["SILVER", "XAG"], "METAL"),
    makeFx("XPD/USD", "XPD="   , "Palladium / US Dollar Spot"         , ["PALLADIUM", "XPD"], "METAL"),
  ];

  const FX_EXTRA_RAW = [
    "AUD/CAD|AUDCAD=|Australian Dollar / Canadian Dollar",
    "AUD/CHF|AUDCHF=|Australian Dollar / Swiss Franc",
    "AUD/CNY|AUDCNY=|Australian Dollar / Chinese Renminbi",
    "AUD/HKD|AUDHKD=|Australian Dollar / Hong Kong Dollar",
    "AUD/JPY|AUDJPY=|Australian Dollar / Japanese Yen",
    "AUD/MXN|AUDMXN=|Australian Dollar / Mexican Peso",
    "AUD/NZD|AUDNZD=|Australian Dollar / New Zealand Dollar",
    "AUD/SGD|AUDSGD=|Australian Dollar / Singapore Dollar",
    "AUD/ZAR|AUDZAR=|Australian Dollar / South African Rand",
    "BWP/USD|BWP=|Botswana Pula / US Dollar",
    "CAD/CHF|CADCHF=|Canadian Dollar / Swiss Franc",
    "CAD/CNY|CADCNY=|Canadian Dollar / Chinese Renminbi",
    "CAD/CZK|CADCZK=|Canadian Dollar / Czech Koruna",
    "CAD/DKK|CADDKK=|Canadian Dollar / Danish Krone",
    "CAD/HKD|CADHKD=|Canadian Dollar / Hong Kong Dollar",
    "CAD/JPY|CADJPY=|Canadian Dollar / Japanese Yen",
    "CAD/MXN|CADMXN=|Canadian Dollar / Mexican Peso",
    "CAD/NOK|CADNOK=|Canadian Dollar / Norwegian Krone",
    "CAD/PLN|CADPLN=|Canadian Dollar / Polish Zloty",
    "CAD/SEK|CADSEK=|Canadian Dollar / Swedish Krona",
    "CAD/SGD|CADSGD=|Canadian Dollar / Singapore Dollar",
    "CAD/TRY|CADTRY=|Canadian Dollar / Turkish Lira",
    "CAD/ZAR|CADZAR=|Canadian Dollar / South African Rand",
    "CHF/CNY|CHFCNY=|Swiss Franc / Chinese Renminbi",
    "CHF/CZK|CHFCZK=|Swiss Franc / Czech Koruna",
    "CHF/DKK|CHFDKK=|Swiss Franc / Danish Krone",
    "CHF/HKD|CHFHKD=|Swiss Franc / Hong Kong Dollar",
    "CHF/HUF|CHFHUF=|Swiss Franc / Hungarian Forint",
    "CHF/JPY|CHFJPY=|Swiss Franc / Japanese Yen",
    "CHF/MXN|CHFMXN=|Swiss Franc / Mexican Peso",
    "CHF/NOK|CHFNOK=|Swiss Franc / Norwegian Krone",
    "CHF/PLN|CHFPLN=|Swiss Franc / Polish Zloty",
    "CHF/SEK|CHFSEK=|Swiss Franc / Swedish Krona",
    "CHF/SGD|CHFSGD=|Swiss Franc / Singapore Dollar",
    "CHF/TRY|CHFTRY=|Swiss Franc / Turkish Lira",
    "CHF/ZAR|CHFZAR=|Swiss Franc / South African Rand",
    "CNY/JPY|CNYJPY=|Chinese Renminbi / Japanese Yen",
    "CZK/JPY|CZKJPY=|Czech Koruna / Japanese Yen",
    "DKK/JPY|DKKJPY=|Danish Krone / Japanese Yen",
    "EUR/AUD|EURAUD=|Euro / Australian Dollar",
    "EUR/BRL|EURBRL=|Euro / Brazilian Real",
    "EUR/CAD|EURCAD=|Euro / Canadian Dollar",
    "EUR/CHF|EURCHF=|Euro / Swiss Franc",
    "EUR/CNY|EURCNY=|Euro / Chinese Renminbi",
    "EUR/CZK|EURCZK=|Euro / Czech Koruna",
    "EUR/DKK|EURDKK=|Euro / Danish Krone",
    "EUR/HKD|EURHKD=|Euro / Hong Kong Dollar",
    "EUR/HUF|EURHUF=|Euro / Hungarian Forint",
    "EUR/IDR|EURIDR=|Euro / Indonesian Rupiah",
    "EUR/ILS|EURILS=|Euro / Israeli Shekel",
    "EUR/INR|EURINR=|Euro / Indian Rupee",
    "EUR/KRW|EURKRW=|Euro / Korean Won",
    "EUR/MXN|EURMXN=|Euro / Mexican Peso",
    "EUR/MYR|EURMYR=|Euro / Malaysian Ringgit",
    "EUR/NOK|EURNOK=|Euro / Norwegian Krone",
    "EUR/NZD|EURNZD=|Euro / New Zealand Dollar",
    "EUR/PHP|EURPHP=|Euro / Philippine Peso",
    "EUR/PLN|EURPLN=|Euro / Polish Zloty",
    "EUR/RON|EURRON=|Euro / Romanian New Leu",
    "EUR/SEK|EURSEK=|Euro / Swedish Krona",
    "EUR/SGD|EURSGD=|Euro / Singapore Dollar",
    "EUR/THB|EURTHB=|Euro / Thai Baht",
    "EUR/TRY|EURTRY=|Euro / Turkish Lira",
    "EUR/TWD|EURTWD=|Euro / Taiwan Dollar",
    "EUR/ZAR|EURZAR=|Euro / South African Rand",
    "FJD/USD|FJD=|Fiji Dollar / US Dollar",
    "GBP/AUD|GBPAUD=|British Pound / Australian Dollar",
    "GBP/CAD|GBPCAD=|British Pound / Canadian Dollar",
    "GBP/CHF|GBPCHF=|British Pound / Swiss Franc",
    "GBP/CNY|GBPCNY=|British Pound / Chinese Renminbi",
    "GBP/CZK|GBPCZK=|British Pound / Czech Koruna",
    "GBP/DKK|GBPDKK=|British Pound / Danish Krone",
    "GBP/HKD|GBPHKD=|British Pound / Hong Kong Dollar",
    "GBP/HUF|GBPHUF=|British Pound / Hungarian Forint",
    "GBP/INR|GBPINR=|British Pound / Indian Rupee",
    "GBP/MXN|GBPMXN=|British Pound / Mexican Peso",
    "GBP/NOK|GBPNOK=|British Pound / Norwegian Krone",
    "GBP/NZD|GBPNZD=|British Pound / New Zealand Dollar",
    "GBP/PLN|GBPPLN=|British Pound / Polish Zloty",
    "GBP/SEK|GBPSEK=|British Pound / Swedish Krona",
    "GBP/SGD|GBPSGD=|British Pound / Singapore Dollar",
    "GBP/TRY|GBPTRY=|British Pound / Turkish Lira",
    "GBP/ZAR|GBPZAR=|British Pound / South African Rand",
    "HKD/JPY|HKDJPY=|Hong Kong Dollar / Japanese Yen",
    "HUF/JPY|HUFJPY=|Hungarian Forint / Japanese Yen",
    "MXN/JPY|MXNJPY=|Mexican Peso / Japanese Yen",
    "NOK/JPY|NOKJPY=|Norwegian Krone / Japanese Yen",
    "NZD/CAD|NZDCAD=|New Zealand Dollar / Canadian Dollar",
    "NZD/CHF|NZDCHF=|New Zealand Dollar / Swiss Franc",
    "NZD/CNY|NZDCNY=|New Zealand Dollar / Chinese Renminbi",
    "NZD/CZK|NZDCZK=|New Zealand Dollar / Czech Koruna",
    "NZD/DKK|NZDDKK=|New Zealand Dollar / Danish Krone",
    "NZD/HKD|NZDHKD=|New Zealand Dollar / Hong Kong Dollar",
    "NZD/HUF|NZDHUF=|New Zealand Dollar / Hungarian Forint",
    "NZD/JPY|NZDJPY=|New Zealand Dollar / Japanese Yen",
    "NZD/MXN|NZDMXN=|New Zealand Dollar / Mexican Peso",
    "NZD/NOK|NZDNOK=|New Zealand Dollar / Norwegian Krone",
    "NZD/PLN|NZDPLN=|New Zealand Dollar / Polish Zloty",
    "NZD/SEK|NZDSEK=|New Zealand Dollar / Swedish Krona",
    "NZD/SGD|NZDSGD=|New Zealand Dollar / Singapore Dollar",
    "NZD/ZAR|NZDZAR=|New Zealand Dollar / South African Rand",
    "PGK/USD|PGK=|Papua New Guinea Kina / US Dollar",
    "PLN/JPY|PLNJPY=|Polish Zloty / Japanese Yen",
    "SEK/JPY|SEKJPY=|Swedish Krona / Japanese Yen",
    "SGD/JPY|SGDJPY=|Singapore Dollar / Japanese Yen",
    "TRY/JPY|TRYJPY=|Turkish Lira / Japanese Yen",
    "USD/AED|AED=|US Dollar / UAE Dirham",
    "USD/ALL|ALL=|US Dollar / Albanian Lek",
    "USD/AMD|AMD=|US Dollar / Armenian Dram",
    "USD/AOA|AOA=|US Dollar / Angolan Kwanza",
    "USD/ARS|ARS=|US Dollar / Argentine Peso",
    "USD/AZN|AZN=|US Dollar / Azerbaijan Manat",
    "USD/BAM|BAM=|US Dollar / Bosnian Mark",
    "USD/BBD|BBD=|US Dollar / Barbados Dollar",
    "USD/BDT|BDT=|US Dollar / Bangladesh Taka",
    "USD/BHD|BHD=|US Dollar / Bahraini Dinar",
    "USD/BND|BND=|US Dollar / Brunei Dollar",
    "USD/BOB|BOB=|US Dollar / Bolivian Boliviano",
    "USD/BRL|BRL=|US Dollar / Brazilian Real",
    "USD/BSD|BSD=|US Dollar / Bahamian Dollar",
    "USD/BYN|BYN=|US Dollar / Belarusian Ruble",
    "USD/CLP|CLP=|US Dollar / Chilean Peso",
    "USD/COP|COP=|US Dollar / Colombian Peso",
    "USD/CRC|CRC=|US Dollar / Costa Rica Colon",
    "USD/CZK|CZK=|US Dollar / Czech Koruna",
    "USD/DKK|DKK=|US Dollar / Danish Krone",
    "USD/DOP|DOP=|US Dollar / Dominican Peso",
    "USD/DZD|DZD=|US Dollar / Algerian Dinar",
    "USD/EGP|EGP=|US Dollar / Egyptian Pound",
    "USD/ETB|ETB=|US Dollar / Ethiopian Birr",
    "USD/GEL|GEL=|US Dollar / Georgian Lari",
    "USD/GHS|GHS=|US Dollar / Ghanaian Cedi",
    "USD/GTQ|GTQ=|US Dollar / Guatemala Quetzal",
    "USD/HKD|HKD=|US Dollar / Hong Kong Dollar",
    "USD/HNL|HNL=|US Dollar / Honduras Lempira",
    "USD/HUF|HUF=|US Dollar / Hungarian Forint",
    "USD/IDR|IDR=|US Dollar / Indonesian Rupiah",
    "USD/ILS|ILS=|US Dollar / Israeli Shekel",
    "USD/INR|INR=|US Dollar / Indian Rupee",
    "USD/ISK|ISK=|US Dollar / Iceland Krona",
    "USD/JMD|JMD=|US Dollar / Jamaican Dollar",
    "USD/JOD|JOD=|US Dollar / Jordanian Dinar",
    "USD/KES|KES=|US Dollar / Kenyan Shilling",
    "USD/KHR|KHR=|US Dollar / Cambodia Riel",
    "USD/KRW|KRW=|US Dollar / Korean Won",
    "USD/KWD|KWD=|US Dollar / Kuwaiti Dinar",
    "USD/KZT|KZT=|US Dollar / Kazakhstan Tenge",
    "USD/LAK|LAK=|US Dollar / Lao Kip",
    "USD/LBP|LBP=|US Dollar / Lebanese Pound",
    "USD/LKR|LKR=|US Dollar / Sri Lanka Rupee",
    "USD/MAD|MAD=|US Dollar / Moroccan Dirham",
    "USD/MDL|MDL=|US Dollar / Moldovan Leu",
    "USD/MKD|MKD=|US Dollar / North Macedonian Denar",
    "USD/MMK|MMK=|US Dollar / Myanmar Kyat",
    "USD/MNT|MNT=|US Dollar / Mongolian Tugrik",
    "USD/MOP|MOP=|US Dollar / Macau Pataca",
    "USD/MUR|MUR=|US Dollar / Mauritius Rupee",
    "USD/MXN|MXN=|US Dollar / Mexican Peso",
    "USD/MYR|MYR=|US Dollar / Malaysian Ringgit",
    "USD/MZN|MZN=|US Dollar / Mozambique Metical",
    "USD/NAD|NAD=|US Dollar / Namibian Dollar",
    "USD/NGN|NGN=|US Dollar / Nigerian Naira",
    "USD/NIO|NIO=|US Dollar / Nicaragua Cordoba",
    "USD/NOK|NOK=|US Dollar / Norwegian Krone",
    "USD/NPR|NPR=|US Dollar / Nepalese Rupee",
    "USD/OMR|OMR=|US Dollar / Omani Rial",
    "USD/PAB|PAB=|US Dollar / Panama Balboa",
    "USD/PEN|PEN=|US Dollar / Peruvian Sol",
    "USD/PHP|PHP=|US Dollar / Philippine Peso",
    "USD/PKR|PKR=|US Dollar / Pakistani Rupee",
    "USD/PLN|PLN=|US Dollar / Polish Zloty",
    "USD/PYG|PYG=|US Dollar / Paraguayan Guarani",
    "USD/QAR|QAR=|US Dollar / Qatar Rial",
    "USD/RON|RON=|US Dollar / Romanian New Leu",
    "USD/RSD|RSD=|US Dollar / Serbian Dinar",
    "USD/RUB|RUB=|US Dollar / Russian Ruble",
    "USD/RWF|RWF=|US Dollar / Rwanda Franc",
    "USD/SAR|SAR=|US Dollar / Saudi Arabian Riyal",
    "USD/SEK|SEK=|US Dollar / Swedish Krona",
    "USD/SGD|SGD=|US Dollar / Singapore Dollar",
    "USD/THB|THB=|US Dollar / Thai Baht",
    "USD/TND|TND=|US Dollar / Tunisian Dinar",
    "USD/TRY|TRY=|US Dollar / Turkish Lira",
    "USD/TTD|TTD=|US Dollar / Trinidad & Tobago Dollar",
    "USD/TWD|TWD=|US Dollar / Taiwan Dollar",
    "USD/TZS|TZS=|US Dollar / Tanzanian Shilling",
    "USD/UAH|UAH=|US Dollar / Ukraine Hryvnia",
    "USD/UGX|UGX=|US Dollar / Ugandan Shilling",
    "USD/UYU|UYU=|US Dollar / Uruguayan New Peso",
    "USD/UZS|UZS=|US Dollar / Uzbekistan Sum",
    "USD/VND|VND=|US Dollar / Vietnam Dong",
    "USD/XAF|XAF=|US Dollar / Central African CFA Franc BEAC",
    "USD/XOF|XOF=|US Dollar / West African CFA Franc BCEAO",
    "USD/ZAR|ZAR=|US Dollar / South African Rand",
    "USD/ZMW|ZMW=|US Dollar / Zambian Kwacha",
    "XAU/GBP|XAUGBP=|Gold / British Pound|M",
    "ZAR/JPY|ZARJPY=|South African Rand / Japanese Yen",
  ];

  const FUT_POPULAR_COUNT = 22;
  const FUT_DEFS = [
    makeFut("ES1!"  , "@SP.1" , "E-mini S&P 500 Futures"         , "CME"  , ["ES1", "ES=F", "SP1!", "ES", "SP500"], "ct", null),
    makeFut("NQ1!"  , "@ND.1" , "E-mini NASDAQ-100 Futures"      , "CME"  , ["NQ1", "NQ=F", "ND1!", "NQ", "NASDAQ100"], "ct", null),
    makeFut("YM1!"  , "@DJ.1" , "E-mini Dow Jones Futures"       , "CBOT" , ["YM1", "YM=F", "DJ1!", "YM", "DOW"], "ct", null),
    makeFut("RTY1!" , "@TFS.1", "E-mini Russell 2000 Futures"    , "ICE"  , ["RTY1", "RTY=F", "TFS1!", "RTY", "RUSSELL"], "ct", null),
    makeFut("CL1!"  , "@CL.1" , "WTI Crude Oil Futures"          , "NYMEX", ["CL1", "CL=F", "CL", "WTI", "CRUDE"], "ct", null),
    makeFut("BRN1!" , "@LCO.1", "ICE Brent Crude Oil Futures"    , "ICE"  , ["BZ1!", "BZ1", "BZ=F", "BRN1", "LCO1!", "BRENT"], "ct", null),
    makeFut("NG1!"  , "@NG.1" , "Henry Hub Natural Gas Futures"  , "NYMEX", ["NG1", "NG=F", "NG", "NATGAS"], "ct", 3),
    makeFut("GC1!"  , "@GC.1" , "Gold Futures"                   , "COMEX", ["GC1", "GC=F", "GC", "GOLD"], "ct", null),
    makeFut("SI1!"  , "@SI.1" , "Silver Futures"                 , "COMEX", ["SI1", "SI=F", "SI", "SILVER"], "ct", 3),
    makeFut("HG1!"  , "@HG.1" , "High Grade Copper Futures"      , "COMEX", ["HG1", "HG=F", "HG", "COPPER"], "ct", 4),
    makeFut("ZB1!"  , "@US.1" , "30-Year US Treasury Bond"       , "CBOT" , ["ZB1", "ZB=F", "US1!", "ZB", "TBOND"], "ct", 4),
    makeFut("ZN1!"  , "@TY.1" , "10-Year US Treasury Note"       , "CBOT" , ["ZN1", "ZN=F", "TY1!", "ZN", "TNOTE"], "ct", 4),
    makeFut("ZT1!"  , "@TU.1" , "2-Year US Treasury Note"        , "CBOT" , ["ZT1", "ZT=F", "TU1!", "ZT"], "ct", 4),
    makeFut("DX1!"  , "@DX.1" , "US Dollar Index Futures"        , "ICE"  , ["DX1", "DX=F", "DXY"], "ct", 3),
    makeFut("6E1!"  , "@URO.1", "Euro FX Futures"                , "CME"  , ["6E1", "6E=F", "URO1!", "6E"], "ct", 4),
    makeFut("6J1!"  , "@JY.1" , "Japanese Yen Futures"           , "CME"  , ["6J1", "6J=F", "JY1!", "6J"], "ct", 6),
    makeFut("VX1!"  , "@VX.1" , "CBOE VIX Futures"               , "CFE"  , ["VX1", "VX=F", "VX", "VIX"], "ct", null),
    makeFut("ZC1!"  , "@C.1"  , "Corn Futures"                   , "CBOT" , ["ZC1", "ZC=F", "C1!", "ZC", "CORN"], "ct", null),
    makeFut("ZS1!"  , "@S.1"  , "Soybean Futures"                , "CBOT" , ["ZS1", "ZS=F", "S1!", "ZS", "SOYBEANS"], "ct", null),
    makeFut("ZW1!"  , "@W.1"  , "Chicago SRW Wheat Futures"      , "CBOT" , ["ZW1", "ZW=F", "W1!", "ZW", "WHEAT"], "ct", null),
    makeFut("BTC1!" , "@BTC.1", "CME Bitcoin Futures"            , "CME"  , ["BTC1", "BTC=F"], "ct", null),
    makeFut("ETH1!" , "@ETH.1", "CME Ether Futures"              , "CME"  , ["ETH1", "ETH=F"], "ct", null),
    makeFut("EMD1!" , "@MD.1" , "E-mini S&P MidCap 400 Futures"  , "CME"  , ["EMD1", "EMD=F", "MD1!", "EMD"], "ct", null),
    makeFut("MYM1!" , "@MDJ.1", "Micro E-mini Dow Futures"       , "CBOT" , ["MYM1", "MYM=F", "MDJ1!", "MYM"], "ct", null),
    makeFut("NKD1!" , "@NK.1" , "Nikkei 225 USD Futures"         , "CME"  , ["NKD1", "NKD=F", "NK1!", "NKD", "NIKKEI"], "ct", null),
    makeFut("N2251!", "@JNI.1", "Nikkei 225 Futures (Osaka)"     , "OSE"  , ["JNI1!", "JNI1", "NK225", "NIKKEI225"], ""  , null),
    makeFut("Z1!"   , "@FFI.1", "FTSE 100 Index Futures"         , "ICE"  , ["FFI1!", "FFI1", "FTSE", "FTSE100"], "ct", null),
    makeFut("FCE1!" , "@FCE.1", "CAC 40 Index Futures"           , "ENXT" , ["FCE1", "CAC40"], ""  , null),
    makeFut("AP1!"  , "@SPI.1", "SPI 200 Index Futures"          , "ASX"  , ["SPI1!", "SPI1", "ASX200"], "ct", null),
    makeFut("YAP1!" , "@YAP.1", "S&P/ASX 200 Futures"            , "ASX"  , ["YAP1"], ""  , null),
    makeFut("RB1!"  , "@RB.1" , "RBOB Gasoline Futures"          , "NYMEX", ["RB1", "RB=F", "RB", "GASOLINE"], "ct", 4),
    makeFut("HO1!"  , "@HO.1" , "ULSD Heating Oil Futures"       , "NYMEX", ["HO1", "HO=F", "HO", "HEATINGOIL"], "ct", 4),
    makeFut("QM1!"  , "@QM.1" , "E-mini Crude Oil Futures"       , "NYMEX", ["QM1", "QM=F", "QM"], ""  , null),
    makeFut("G1!"   , "@GAS.1", "ICE Low Sulphur Gasoil Futures" , "ICE"  , ["GAS1!", "GAS1", "GASOIL"], "ct", null),
    makeFut("CB1!"  , "@CB.1" , "LA CARBOB Gasoline Futures"     , "NYMEX", ["CARBOB"], ""  , 4),
    makeFut("UX1!"  , "@UXX.1", "Uranium U3O8 Futures"           , "NYMEX", ["UX1", "UXX1!", "URANIUM"], ""  , null),
    makeFut("PL1!"  , "@PL.1" , "Platinum Futures"               , "NYMEX", ["PL1", "PL=F", "PL", "PLATINUM"], "ct", null),
    makeFut("PA1!"  , "@PA.1" , "Palladium Futures"              , "NYMEX", ["PA1", "PA=F", "PA", "PALLADIUM"], "ct", null),
    makeFut("MGC1!" , "@MGC.1", "Micro Gold Futures"             , "COMEX", ["MGC1", "MGC=F", "MGC"], "ct", null),
    makeFut("ALI1!" , "@AL.1" , "Aluminum Futures (COMEX)"       , "COMEX", ["ALI1", "AL1!", "ALUMINUM"], "ct", null),
    makeFut("HRC1!" , "@HRC.1", "US Hot-Rolled Coil Steel"       , "COMEX", ["HRC1", "STEEL"], "ct", null),
    makeFut("TIO1!" , "@TIO.1", "Iron Ore 62% Fe CFR China"      , "COMEX", ["TIO1", "IRONORE"], ""  , null),
    makeFut("LAL1!" , "@LAL.1", "LME Aluminum Futures"           , "LME"  , ["ALUMINIUM"], ""  , null),
    makeFut("NI1!"  , "@NI.1" , "LME Nickel Futures"             , "LME"  , ["NICKEL"], ""  , null),
    makeFut("LZN1!" , "@LZN.1", "LME Zinc Futures"               , "LME"  , ["ZINC"], ""  , null),
    makeFut("LSN1!" , "@LSN.1", "LME Tin Futures"                , "LME"  , ["TIN"], ""  , null),
    makeFut("LLH1!" , "@LLH.1", "LME Lithium Hydroxide Futures"  , "LME"  , ["LITHIUM"], ""  , null),
    makeFut("TN1!"  , "@TN.1" , "Ultra 10-Year US Treasury Note" , "CBOT" , ["TN1", "TN=F", "TN"], "ct", 4),
    makeFut("ZF1!"  , "@FV.1" , "5-Year US Treasury Note"        , "CBOT" , ["ZF1", "ZF=F", "FV1!", "ZF"], "ct", 4),
    makeFut("SR31!" , "@SRA.1", "CME 3-Month SOFR Rate"          , "CME"  , ["SR31", "SRA1!", "SOFR"], ""  , 4),
    makeFut("6B1!"  , "@BP.1" , "British Pound Futures"          , "CME"  , ["6B1", "6B=F", "BP1!", "6B"], "ct", 4),
    makeFut("6A1!"  , "@AD.1" , "Australian Dollar Futures"      , "CME"  , ["6A1", "6A=F", "AD1!", "6A"], "ct", 4),
    makeFut("KE1!"  , "@KW.1" , "KC HRW Wheat Futures"           , "CBOT" , ["KE1", "KE=F", "KW1!", "KE"], "ct", null),
    makeFut("ZM1!"  , "@SM.1" , "Soybean Meal Futures"           , "CBOT" , ["ZM1", "ZM=F", "SM1!"], "ct", null),
    makeFut("ZL1!"  , "@BO.1" , "Soybean Oil Futures"            , "CBOT" , ["ZL1", "ZL=F", "BO1!"], "ct", null),
    makeFut("ZO1!"  , "@O.1"  , "Oats Futures"                   , "CBOT" , ["ZO1", "ZO=F", "O1!", "OATS"], "ct", null),
    makeFut("ZR1!"  , "@RR.1" , "Rough Rice Futures"             , "CBOT" , ["ZR1", "ZR=F", "RR1!", "RICE"], "ct", null),
    makeFut("KC1!"  , "@KC.1" , "Coffee C Futures"               , "ICE"  , ["KC1", "KC=F", "KC", "COFFEE"], "ct", null),
    makeFut("RC1!"  , "@LRC.1", "Robusta Coffee Futures"         , "ICE"  , ["RC1", "LRC1!", "ROBUSTA"], ""  , null),
    makeFut("SB1!"  , "@SB.1" , "Sugar No. 11 Futures"           , "ICE"  , ["SB1", "SB=F", "SB", "SUGAR"], "ct", null),
    makeFut("CC1!"  , "@CC.1" , "US Cocoa Futures"               , "ICE"  , ["CC1", "CC=F", "CC", "COCOA"], "ct", null),
    makeFut("LCC1!" , "@LCC.1", "London Cocoa Futures"           , "ICE"  , ["LCC1"], ""  , null),
    makeFut("CT1!"  , "@CT.1" , "Cotton No. 2 Futures"           , "ICE"  , ["CT1", "CT=F", "CT", "COTTON"], "ct", null),
    makeFut("OJ1!"  , "@OJ.1" , "Orange Juice Futures"           , "ICE"  , ["OJ1", "OJ=F", "OJ"], "ct", null),
    makeFut("LBR1!" , "@LBR.1", "Lumber Futures"                 , "CME"  , ["LBR1", "LBR=F", "LBS1!", "LUMBER"], "ct", null),
    makeFut("LE1!"  , "@LC.1" , "Live Cattle Futures"            , "CME"  , ["LE1", "LE=F", "LC1!", "LE", "CATTLE"], "ct", 3),
    makeFut("GF1!"  , "@FC.1" , "Feeder Cattle Futures"          , "CME"  , ["GF1", "GF=F", "FC1!", "GF"], "ct", 3),
    makeFut("HE1!"  , "@LH.1" , "Lean Hogs Futures"              , "CME"  , ["HE1", "HE=F", "LH1!", "HE", "HOGS"], "ct", 3),
    makeFut("DC1!"  , "@DA.1" , "Class III Milk Futures"         , "CME"  , ["DC1", "DA1!", "MILK"], "ct", null),
  ];

  const allFx = [];
  for (let i = 0; i < FX_EXTRA_RAW.length; i++) {
    const parts = FX_EXTRA_RAW[i].split("|");
    allFx.push(makeFx(parts[0], parts[1], parts[2], [], parts[3] === "M" ? "METAL" : "FX"));
  }
  const FUT_POPULAR = FUT_DEFS.slice(0, FUT_POPULAR_COUNT);
  const FUT_REST = FUT_DEFS.slice(FUT_POPULAR_COUNT);

  const FX_BY_PAIR = new Map();
  const FX_BY_CNBC = new Map();
  const FUT_BY_KEY = new Map();
  const FUT_BY_CNBC = new Map();
  const CNBC_BY_SYM = new Map();
  const QQ_BY_SYM = new Map();
  const HK_BY_CODE = new Map();
  const CN_BY_ID = new Map();
  const CN_BY_CODE = new Map();
  const POPULAR_HK_CODES = new Set();
  const POPULAR_CN_IDS = new Set();
  for (const s of [...FX_POPULAR, ...allFx]) {
    FX_BY_PAIR.set(s.pair, s);
    FX_BY_CNBC.set(s.cnbcSym, s);
    CNBC_BY_SYM.set(s.cnbcSym, s);
  }
  for (const s of FUT_DEFS) {
    FUT_BY_CNBC.set(s.cnbcSym, s);
    CNBC_BY_SYM.set(s.cnbcSym, s);
    for (const k of s.exactKeys) {
      if (!FUT_BY_KEY.has(k)) FUT_BY_KEY.set(k, s);
    }
  }

  const SYMBOL_BY_ID = new Map();
  const POPULAR_IDS = new Set();
  const POPULAR_BASES = new Set();
  const POPULAR_STOCK_TICKERS = new Set();
  const STOCK_BY_TICKER = new Map();
  for (const s of POPULAR_COINS) {
    SYMBOL_BY_ID.set(s.id, s);
    POPULAR_IDS.add(s.id);
    POPULAR_BASES.add(s.base);
  }
  for (const s of INDEX_DEFS) SYMBOL_BY_ID.set(s.id, s);
  for (const s of US_INDEX_DEFS) SYMBOL_BY_ID.set(s.id, s);
  for (const s of POPULAR_STOCKS) {
    SYMBOL_BY_ID.set(s.id, s);
    POPULAR_STOCK_TICKERS.add(s.ticker);
    STOCK_BY_TICKER.set(s.ticker, s);
  }
  for (const s of FX_POPULAR) SYMBOL_BY_ID.set(s.id, s);
  for (const s of allFx) SYMBOL_BY_ID.set(s.id, s);
  for (const s of FUT_DEFS) SYMBOL_BY_ID.set(s.id, s);
  for (const s of US_INDEX_DEFS) if (s.cnbcSym) CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
  for (const s of GLOBAL_INDEX_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
    if (s.cnbcSym) CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
    if (s.qqSym) QQ_BY_SYM.set(s.qqSym.toLowerCase(), s);
  }
  for (const s of POPULAR_HK_STOCKS) {
    SYMBOL_BY_ID.set(s.id, s);
    HK_BY_CODE.set(s.code, s);
    POPULAR_HK_CODES.add(s.code);
    CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
  }
  for (const s of POPULAR_CN_STOCKS) {
    SYMBOL_BY_ID.set(s.id, s);
    CN_BY_ID.set(s.id, s);
    CN_BY_CODE.set(s.code, s);
    POPULAR_CN_IDS.add(s.id);
    QQ_BY_SYM.set(s.qqSym.toLowerCase(), s);
  }

  let stocksParsed = false;
  let allUsStocks = [];
  let allHkStocks = [];
  let allCnStocks = [];

  function ensureStocksParsed() {
    if (stocksParsed) return;
    stocksParsed = true;
    if (STOCKS_RAW) {
      const lines = STOCKS_RAW.split("\n");
      const extras = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const p1 = line.indexOf("|");
        const p2 = p1 >= 0 ? line.indexOf("|", p1 + 1) : -1;
        if (p1 <= 0 || p2 < 0) continue;
        const t = line.slice(0, p1);
        const name = line.slice(p1 + 1, p2);
        const ex = line.slice(p2 + 1);
        if (POPULAR_STOCK_TICKERS.has(t)) continue;
        const existing = STOCK_BY_TICKER.get(t);
        const entry = existing || makeStock(t, name, ex);
        if (!existing) {
          STOCK_BY_TICKER.set(t, entry);
          SYMBOL_BY_ID.set(entry.id, entry);
        }
        extras.push(entry);
      }
      allUsStocks = extras;
    }
    if (HKCN_STOCKS_RAW) {
      const lines = HKCN_STOCKS_RAW.split("\n");
      const hkExtras = [];
      const cnExtras = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const parts = line.split("|");
        if (parts.length < 3) continue;
        const sym = parts[0], name = parts[1], ex = parts[2], cur = parts[3] || "", etf = parts[4] === "Y";
        if (ex === "HK" || sym.endsWith(".HK")) {
          const code = padHkCode(sym);
          if (!code || POPULAR_HK_CODES.has(code) || HK_BY_CODE.has(code)) continue;
          const entry = makeHkStock(code, name, cur || "HKD");
          HK_BY_CODE.set(code, entry);
          SYMBOL_BY_ID.set(entry.id, entry);
          CNBC_BY_SYM.set(entry.cnbcSym.toUpperCase(), entry);
          hkExtras.push(entry);
        } else {
          const entry = makeCnStock(sym, name, ex, cur || "CNY", etf);
          if (!entry.code || POPULAR_CN_IDS.has(entry.id) || CN_BY_ID.has(entry.id)) continue;
          CN_BY_ID.set(entry.id, entry);
          if (!CN_BY_CODE.has(entry.code)) CN_BY_CODE.set(entry.code, entry);
          SYMBOL_BY_ID.set(entry.id, entry);
          QQ_BY_SYM.set(entry.qqSym.toLowerCase(), entry);
          cnExtras.push(entry);
        }
      }
      allHkStocks = hkExtras;
      allCnStocks = cnExtras;
    }
  }

  function totalStockCount() {
    ensureStocksParsed();
    return POPULAR_STOCKS.length + allUsStocks.length;
  }
  function totalHkCount() {
    ensureStocksParsed();
    return POPULAR_HK_STOCKS.length + allHkStocks.length;
  }
  function totalCnCount() {
    ensureStocksParsed();
    return POPULAR_CN_STOCKS.length + allCnStocks.length;
  }

  let allCoinbaseProducts = [];
  let productsFetchState = "idle"; // idle | loading | loaded | error
  let activeSymbol = SYMBOL_BY_ID.get("BTC-USD");

  function isCoinbaseSymbol(sym = activeSymbol) {
    return sym && sym.provider === "coinbase";
  }

  function isCnbcSymbol(sym = activeSymbol) {
    return sym && sym.provider === "cnbc";
  }

  function isQqSymbol(sym = activeSymbol) {
    return sym && sym.provider === "qq";
  }

  function isPollSymbol(sym = activeSymbol) {
    return isCnbcSymbol(sym) || isQqSymbol(sym);
  }

  function isSpotSymbol(sym = activeSymbol) {
    return sym && sym.provider !== "index";
  }

  function isIndexSymbol(sym = activeSymbol) {
    return Boolean(sym && sym.provider === "index");
  }

  function hasLiveFeed(sym = activeSymbol) {
    return isSpotSymbol(sym) || isIndexSymbol(sym);
  }

  function hourlyEarliestBound(sym = activeSymbol) {
    return isPollSymbol(sym) ? STOCK_HOURLY_EARLIEST_TS : EARLIEST_TS;
  }

  function hasVolume(sym = activeSymbol) {
    return Boolean(sym && sym.volUnit);
  }
  function canShowVolumePane() {
    if (!ind.vol || !hasVolume()) return false;
    if (REAL_N > 0) {
      for (let i = REAL_N - 1; i >= 0; i--) {
        if (DATA[i][5] > 0) return true;
      }
      return false;
    }
    return true;
  }

  function isDividendStock(sym = activeSymbol) {
    return Boolean(sym && sym.kind === "stock");
  }

  function needsDivAdjust(sym = activeSymbol) {
    return Boolean(sym && sym.kind === "stock" && sym.provider === "cnbc");
  }

  function yahooSymbolFor(sym) {
    if (!sym || sym.kind !== "stock" || !sym.ticker) return "";
    if (sym.market === "us") return sym.ticker.replace(/\./g, "-");
    if (sym.market === "hk" || sym.market === "cn") return sym.ticker;
    return "";
  }

  function exchangeTzFor(sym) {
    if (sym && sym.market === "hk") return "Asia/Hong_Kong";
    if (sym && sym.market === "cn") return "Asia/Shanghai";
    return "America/New_York";
  }

  function normQuery(s) {
    return String(s || "").toUpperCase().replace(/[^A-Z0-9.]/g, "");
  }

  function normNoDot(s) {
    return normQuery(s).replace(/\./g, "");
  }

  function getOrCreateDynamicStock(tickerRaw) {
    const t = String(tickerRaw || "").toUpperCase().replace(/[\s]+/g, "").replace(/[-$]/g, ".");
    ensureStocksParsed();
    const existing = STOCK_BY_TICKER.get(t);
    if (existing) return existing;
    const dyn = makeStock(t, `${t} (US)`, "US");
    STOCK_BY_TICKER.set(t, dyn);
    SYMBOL_BY_ID.set(dyn.id, dyn);
    return dyn;
  }

  function lookupUsStock(raw) {
    const up = String(raw || "").trim().toUpperCase();
    if (!up) return null;
    ensureStocksParsed();
    if (STOCK_BY_TICKER.has(up)) return STOCK_BY_TICKER.get(up);
    const dotted = up.replace(/[-$]/g, ".");
    if (STOCK_BY_TICKER.has(dotted)) return STOCK_BY_TICKER.get(dotted);
    return null;
  }

  function getOrCreateDynamicHkStock(codeRaw) {
    const code = padHkCode(codeRaw);
    if (!code) return null;
    ensureStocksParsed();
    if (HK_BY_CODE.has(code)) return HK_BY_CODE.get(code);
    const cur = parseInt(code, 10) >= 80000 ? "CNY" : "HKD";
    const dyn = makeHkStock(code, `${code}.HK (HKEX)`, cur);
    HK_BY_CODE.set(code, dyn);
    SYMBOL_BY_ID.set(dyn.id, dyn);
    CNBC_BY_SYM.set(dyn.cnbcSym.toUpperCase(), dyn);
    return dyn;
  }

  function getOrCreateDynamicCnStock(codeRaw, mktRaw = "") {
    const code = String(codeRaw || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(code)) return null;
    const mkt = mktRaw === "SS" ? "SH" : (mktRaw === "SH" || mktRaw === "SZ" || mktRaw === "BJ" ? mktRaw : inferCnMarket(code));
    ensureStocksParsed();
    const id = `${mkt}:${code}`;
    if (CN_BY_ID.has(id)) return CN_BY_ID.get(id);
    if (!mktRaw && CN_BY_CODE.has(code)) return CN_BY_CODE.get(code);
    const exch = mkt === "SH" && /^68[89]/.test(code) ? "STAR" : mkt;
    const cur = (mkt === "SH" && code.startsWith("900")) ? "USD" : (mkt === "SZ" && code.startsWith("200")) ? "HKD" : "CNY";
    const dyn = makeCnStock(code, `${code}.${mkt === "SH" ? "SS" : mkt} (${exch})`, exch, cur);
    CN_BY_ID.set(dyn.id, dyn);
    if (!CN_BY_CODE.has(code)) CN_BY_CODE.set(code, dyn);
    SYMBOL_BY_ID.set(dyn.id, dyn);
    QQ_BY_SYM.set(dyn.qqSym.toLowerCase(), dyn);
    return dyn;
  }

  function lookupHkOrCn(upper) {
    if (!upper) return null;
    if (QQ_BY_SYM.has(upper.toLowerCase())) return QQ_BY_SYM.get(upper.toLowerCase());
    // Explicit CN index disambiguation (e.g. 000001.SS = SSEC, 000001.SZ = Ping An Bank)
    const cnIdxCodes = [
      ["000001", "SH"], ["000010", "SH"], ["000016", "SH"], ["000300", "SH"], ["000510", "SH"],
      ["000680", "SH"], ["000688", "SH"], ["000698", "SH"], ["000852", "SH"], ["000905", "SH"],
      ["000922", "SH"], ["000985", "SH"], ["399001", "SZ"], ["399005", "SZ"], ["399006", "SZ"],
      ["399106", "SZ"], ["399330", "SZ"], ["399673", "SZ"], ["899050", "BJ"],
    ];
    for (const [code, mkt] of cnIdxCodes) {
      const idxId = `${mkt}:${code}.IDX`;
      if (mkt === "SH" && (upper === `${code}.SS` || upper === `${code}.SH` || upper === `SH${code}` || upper === `SH:${code}`)) return SYMBOL_BY_ID.get(idxId);
      if (mkt === "SZ" && (upper === `${code}.SZ` || upper === `SZ${code}` || upper === `SZ:${code}` || upper === code)) return SYMBOL_BY_ID.get(idxId);
      if (mkt === "BJ" && (upper === `${code}.BJ` || upper === `BJ${code}` || upper === `BJ:${code}` || upper === code)) return SYMBOL_BY_ID.get(idxId);
    }
    let m;
    if ((m = upper.match(/^HK:(\d{1,5})$/)) || (m = upper.match(/^(\d{1,5})[.\-]HK$/)) || (m = upper.match(/^HKEX:(\d{1,5})$/))) {
      return getOrCreateDynamicHkStock(m[1]);
    }
    if ((m = upper.match(/^(SH|SS|SZ|BJ|CN):(\d{6})$/))) {
      return getOrCreateDynamicCnStock(m[2], m[1] === "CN" ? "" : m[1]);
    }
    if ((m = upper.match(/^(\d{6})[.\-](SH|SS|SZ|BJ|CN)$/))) {
      return getOrCreateDynamicCnStock(m[1], m[2] === "CN" ? "" : m[2]);
    }
    if ((m = upper.match(/^(SH|SZ|BJ)(\d{6})$/))) {
      return getOrCreateDynamicCnStock(m[2], m[1]);
    }
    if (/^\d{6}$/.test(upper)) {
      return getOrCreateDynamicCnStock(upper, "");
    }
    if (/^\d{4,5}$/.test(upper)) {
      ensureStocksParsed();
      const code = padHkCode(upper);
      if (HK_BY_CODE.has(code)) return HK_BY_CODE.get(code);
    }
    return null;
  }

  const FX_DIRECT_BASES = new Set(["EUR", "GBP", "AUD", "NZD", "BWP", "FJD", "PGK", "XAU", "XAG", "XPT", "XPD"]);

  function getOrCreateDynamicCnbc(rawSym, desc = "", exch = "", issueType = "") {
    const cs = String(rawSym || "").trim().toUpperCase();
    if (!cs) return null;
    if (CNBC_BY_SYM.has(cs)) return CNBC_BY_SYM.get(cs);
    if (SYMBOL_BY_ID.has(cs)) return SYMBOL_BY_ID.get(cs);
    if (SYMBOL_BY_ID.has(`CNBC:${cs}`)) return SYMBOL_BY_ID.get(`CNBC:${cs}`);
    const it = String(issueType || "").toUpperCase();
    let entry;
    if (cs.endsWith("=") || it === "CURRENCY") {
      const code = cs.replace(/=+$/, "");
      let label = cs;
      if (code.length === 6) label = `${code.slice(0, 3)}/${code.slice(3)}`;
      else if (code.length === 3) label = FX_DIRECT_BASES.has(code) ? `${code}/USD` : `USD/${code}`;
      const pair = label.replace(/\//g, "");
      if (FX_BY_PAIR.has(pair)) return FX_BY_PAIR.get(pair);
      const cleanDesc = (desc || label).replace(/\s*FX (Spot|Cross) Rate$/i, "");
      entry = {
        id: `CNBC:${cs}`,
        pair,
        cnbcSym: cs,
        label,
        provider: "cnbc",
        kind: "fx",
        volUnit: "",
        source: "CNBC",
        tag: "FX",
        desc: cleanDesc,
        descL: cleanDesc.toLowerCase(),
        aliases: [],
      };
    } else if (cs.startsWith("@") || it === "DERIVATIVE") {
      const cleanEx = exch && exch !== "Exchange" ? exch.split(":")[0].slice(0, 10) : "";
      entry = {
        id: `CNBC:${cs}`,
        cnbcSym: cs,
        label: cs,
        provider: "cnbc",
        kind: "fut",
        volUnit: "ct",
        source: "CNBC",
        exchange: cleanEx || "FUT",
        tag: "FUT",
        desc: desc || `${cs} (CNBC)`,
        descL: (desc || cs).toLowerCase(),
        aliases: [],
      };
    } else if (cs.startsWith(".") || it === "INDEX") {
      entry = {
        id: `CNBC:${cs}`,
        cnbcSym: cs,
        label: cs.replace(/^\./, "") || cs,
        provider: "cnbc",
        kind: "stock_idx",
        volUnit: "",
        source: "CNBC",
        tag: "INDEX",
        desc: desc || `${cs} (CNBC)`,
        descL: (desc || cs).toLowerCase(),
        aliases: [],
      };
    } else {
      return getOrCreateDynamicStock(cs);
    }
    CNBC_BY_SYM.set(cs, entry);
    SYMBOL_BY_ID.set(entry.id, entry);
    return entry;
  }

  function lookupFxOrFut(upper) {
    if (!upper) return null;
    if (upper.startsWith("FX:")) {
      const rest = upper.slice(3).trim();
      const pair = rest.replace(/[^A-Z0-9]/g, "");
      if (FX_BY_PAIR.has(pair)) return FX_BY_PAIR.get(pair);
      if (FX_BY_CNBC.has(rest)) return FX_BY_CNBC.get(rest);
      if (rest.endsWith("=")) return getOrCreateDynamicCnbc(rest, "", "", "CURRENCY");
    }
    if (upper.startsWith("FUT:")) {
      const rest = upper.slice(4).trim();
      if (FUT_BY_KEY.has(rest)) return FUT_BY_KEY.get(rest);
      if (FUT_BY_KEY.has(`${rest}1!`)) return FUT_BY_KEY.get(`${rest}1!`);
      if (rest.startsWith("@")) return getOrCreateDynamicCnbc(rest, "", "", "DERIVATIVE");
    }
    if (upper.startsWith("CNBC:")) {
      const rest = upper.slice(5).trim();
      if (rest) return getOrCreateDynamicCnbc(rest);
    }
    if (FUT_BY_KEY.has(upper)) return FUT_BY_KEY.get(upper);
    if (FX_BY_CNBC.has(upper)) return FX_BY_CNBC.get(upper);
    const pairClean = upper.replace(/[\/\-\s]/g, "");
    if (/^[A-Z]{6}$/.test(pairClean) && FX_BY_PAIR.has(pairClean)) return FX_BY_PAIR.get(pairClean);
    if (/^@[A-Z0-9]{1,8}\.\d+$/.test(upper)) return getOrCreateDynamicCnbc(upper, "", "", "DERIVATIVE");
    if (/^[A-Z]{3,6}=$/.test(upper)) return getOrCreateDynamicCnbc(upper, "", "", "CURRENCY");
    return null;
  }

  function resolveSymbol(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return SYMBOL_BY_ID.get("BTC-USD");
    const upper = trimmed.toUpperCase();
    if (SYMBOL_BY_ID.has(upper)) return SYMBOL_BY_ID.get(upper);
    if (upper.startsWith("US:")) {
      const st = lookupUsStock(upper.slice(3));
      if (st) return st;
    }
    const ff = lookupFxOrFut(upper);
    if (ff) return ff;
    const hc = lookupHkOrCn(upper);
    if (hc) return hc;
    const q = normNoDot(upper);
    const qDot = normQuery(upper);
    if (upper === ".DAX" || upper === "^GDAXI") return SYMBOL_BY_ID.get(".GDAXI");
    for (const s of GLOBAL_INDEX_DEFS) {
      if ((q && (s.label === q || s.id === upper || s.id === "." + q)) || (s.aliases && s.aliases.some((a) => (q && a === q) || a === upper))) return s;
    }
    if (!q) return SYMBOL_BY_ID.get("BTC-USD");
    if (SYMBOL_BY_ID.has(qDot)) return SYMBOL_BY_ID.get(qDot);
    if (SYMBOL_BY_ID.has("." + q)) return SYMBOL_BY_ID.get("." + q);
    for (const s of US_INDEX_DEFS) {
      if (s.label === q || s.id === upper || (s.aliases && s.aliases.includes(q))) return s;
    }
    for (const s of INDEX_DEFS) {
      if (normNoDot(s.id) === q || (s.aliases && s.aliases.includes(q))) return s;
    }
    const qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q;
    if (SYMBOL_BY_ID.has(`${qBase}-USD`)) return SYMBOL_BY_ID.get(`${qBase}-USD`);
    for (const s of POPULAR_COINS) {
      if (s.base === q || s.base === qBase || (s.aliases && s.aliases.some((a) => a === q || a === qBase))) return s;
    }
    const st = lookupUsStock(upper);
    if (st) return st;
    for (const s of allCoinbaseProducts) {
      if (s.base === qBase || s.id === upper) return s;
    }
    return SYMBOL_BY_ID.get("BTC-USD");
  }

  const fmtUsd2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtUsd1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmtUsd0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const fmtVol2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function spotDecimals(refVal) {
    const a = Math.abs(refVal || 0);
    if (a >= 1) return 2;
    if (a >= 0.01) return 4;
    if (a >= 0.0001) return 6;
    if (a >= 1e-8) return 8;
    return 10;
  }

  const isNoDollarKind = (kind) => kind === "stock_idx" || kind === "fx" || kind === "fut";
  function currencyPrefix(sym = activeSymbol) {
    if (!sym || sym.kind === "mcap" || sym.kind === "pct" || isNoDollarKind(sym.kind)) return "";
    if (sym.currency === "HKD") return "HK$";
    if (sym.currency === "CNY") return "\u00a5";
    return "$";
  }
  const fmtNumCache = new Map([[0, fmtUsd0], [1, fmtUsd1], [2, fmtUsd2]]);
  function formatNumWithDec(v, dec) {
    if (dec <= 2) return (fmtNumCache.get(dec) || fmtUsd2).format(v);
    if (Math.abs(v) >= 1000) {
      let nf = fmtNumCache.get(dec);
      if (!nf) {
        nf = new Intl.NumberFormat("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
        fmtNumCache.set(dec, nf);
      }
      return nf.format(v);
    }
    return v.toFixed(dec);
  }

  function priceDecimalsFor(sym, refVal) {
    if (sym && typeof sym.dec === "number") return sym.dec;
    if (sym && sym.kind === "fx") {
      const a = Math.abs(refVal || 0);
      if (a >= 1000) return 2;
      if (a >= 100) return 3;
      if (a >= 0.01) return 4;
      if (a >= 0.0001) return 6;
      return 8;
    }
    return spotDecimals(refVal);
  }

  function fmtCompact(v, signed = false, prefix = "$", mode = "full", span = 0) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const clean = Math.abs(v) < 1e-12 ? 0 : v;
    const abs = Math.abs(clean);
    const sign = clean < 0 ? "-" : signed ? "+" : "";
    let div = 1;
    let suf = "";
    if (abs >= 1e12) { div = 1e12; suf = "T"; }
    else if (abs >= 1e9) { div = 1e9; suf = "B"; }
    else if (abs >= 1e6) { div = 1e6; suf = "M"; }
    else if (abs >= 1e3) { div = 1e3; suf = "K"; }
    const scaled = abs / div;
    let dec;
    if (suf === "") {
      dec = abs >= 100 ? 0 : 2;
    } else if (mode === "axis") {
      if (span > 0) {
        const s = span / div;
        dec = s < 0.02 ? 3 : s < 0.2 ? 2 : s < 2 ? 1 : 0;
      } else {
        dec = suf === "T" ? 2 : scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
      }
    } else {
      dec = suf === "T" && scaled < 10 ? 3 : 2;
    }
    return `${sign}${prefix}${scaled.toFixed(dec)}${suf}`;
  }

  function fmtPrice(v, refVal = v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    if (replayBlind) return formatNumWithDec(v, 2);
    const kind = activeSymbol.kind;
    if (kind === "mcap") return fmtCompact(v, false, "$", "full");
    if (kind === "pct") return `${v.toFixed(2)}%`;
    const dec = priceDecimalsFor(activeSymbol, refVal);
    return formatNumWithDec(v, dec);
  }

  function fmtPriceSigned(v, refVal = v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const clean = Math.abs(v) < 1e-14 ? 0 : v;
    const abs = Math.abs(clean);
    if (replayBlind) {
      const sign = Number(abs.toFixed(2)) === 0 ? "" : clean < 0 ? "-" : "+";
      return sign + formatNumWithDec(abs, 2);
    }
    const kind = activeSymbol.kind;
    if (kind === "mcap") return fmtCompact(clean, true, "$", "full");
    if (kind === "pct") {
      const sign = Number(abs.toFixed(2)) === 0 ? "" : clean < 0 ? "-" : "+";
      return `${sign}${abs.toFixed(2)}pp`;
    }
    const dec = priceDecimalsFor(activeSymbol, refVal);
    const sign = Number(abs.toFixed(dec)) === 0 ? "" : clean < 0 ? "-" : "+";
    return sign + formatNumWithDec(abs, dec);
  }

  function cleanPctVal(rawPct) {
    if (!Number.isFinite(rawPct)) return NaN;
    return Math.abs(rawPct) < 0.005 ? 0 : rawPct;
  }

  function fmtPctChange(rawPct) {
    const p = cleanPctVal(rawPct);
    if (!Number.isFinite(p)) return "\u2014";
    return `${p > 0 ? "+" : ""}${p.toFixed(2)}%`;
  }

  function pctChangeClass(rawPct, flatCls = "") {
    const p = cleanPctVal(rawPct);
    if (!Number.isFinite(p)) return "";
    return p > 0 ? "up" : p < 0 ? "down" : flatCls;
  }

  function fmtPriceFull(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    if (replayBlind) return fmtPrice(v);
    const kind = activeSymbol.kind;
    if (kind === "mcap" || kind === "pct" || isNoDollarKind(kind)) return fmtPrice(v);
    return currencyPrefix(activeSymbol) + fmtPrice(v);
  }

  function fmtMacd(v, span = 0, refVal = 0) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const clean = Math.abs(v) < 1e-14 ? 0 : v;
    const kind = replayBlind ? "spot" : activeSymbol.kind;
    if (kind === "mcap") return fmtCompact(clean, false, "", span > 0 ? "axis" : "full", span);
    if (kind === "pct") {
      if (span > 0 && span < 0.05) return clean.toFixed(4);
      if (span > 0 && span < 0.5) return clean.toFixed(3);
      return clean.toFixed(2);
    }
    if (span >= 400) return fmtUsd0.format(clean);
    if (span >= 40) return fmtUsd1.format(clean);
    const ref = span > 0 ? span : Math.max(Math.abs(refVal), Math.abs(clean));
    if (ref === 0 || ref >= 1) return fmtUsd2.format(clean);
    if (ref >= 0.01) return clean.toFixed(4);
    if (ref >= 0.0001) return clean.toFixed(6);
    if (ref >= 1e-6) return clean.toFixed(8);
    return clean.toFixed(9);
  }

  function fmtPriceAxis(v, span) {
    if (replayBlind) {
      if (v >= 100 && span >= 40) return fmtUsd0.format(v);
      if (span < 0.5) return v.toFixed(3);
      return fmtUsd2.format(v);
    }
    const kind = activeSymbol.kind;
    if (kind === "mcap") return fmtCompact(v, false, "$", "axis", span);
    if (kind === "pct") return `${v.toFixed(span < 0.5 ? 2 : span < 5 ? 1 : 0)}%`;
    const pfx = currencyPrefix(activeSymbol);
    if (v >= 1000 && span >= 100) return pfx + fmtUsd0.format(v);
    if (v >= 100 && span >= 20) return pfx + fmtUsd0.format(v);
    if (kind === "fx" && v >= 1 && v < 100) return pfx + v.toFixed(span < 0.5 ? 4 : span < 2 ? 3 : 2);
    if (kind === "fx" && v >= 100 && v < 1000 && span < 5) return pfx + v.toFixed(span < 1 ? 3 : 2);
    if (v >= 1 && span >= 0.5) return pfx + fmtUsd2.format(v);
    if (v >= 1) return pfx + v.toFixed(span < 0.05 ? 4 : 3);
    if (v >= 0.01) return pfx + v.toFixed(span < 0.005 ? 5 : 4);
    if (v >= 0.0001) return pfx + v.toFixed(span < 0.00005 ? 7 : 6);
    return pfx + v.toFixed(8);
  }

  function fmtVolAxis(v) {
    if (!hasVolume()) return "\u2014";
    const prefix = !replayBlind && activeSymbol.volUnit === "USD" ? "$" : "";
    if (v >= 1e12) return prefix + (v / 1e12).toFixed(1).replace(/\.0$/, "") + "T";
    if (v >= 1e9) return prefix + (v / 1e9).toFixed(v >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
    if (v >= 1e6) return prefix + (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
    if (v >= 1e3) return prefix + (v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
    return prefix + String(Math.round(v));
  }

  function fmtVol(v, withUnit = true) {
    if (!hasVolume() || v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    if (replayBlind) return fmtUsd0.format(Math.round(v));
    if (activeSymbol.volUnit === "USD") return fmtCompact(v, false, "$", "full");
    let num;
    if (v >= 1e6) num = fmtCompact(v, false, "", "full");
    else if (activeSymbol.volUnit === "sh" || activeSymbol.volUnit === "ct") num = fmtUsd0.format(Math.round(v));
    else num = fmtVol2.format(v);
    return withUnit ? `${num} ${activeSymbol.volUnit}` : num;
  }

  const pad2 = (n) => String(n).padStart(2, "0");

  function detectLocalTz() {
    const now = new Date();
    const offMin = -now.getTimezoneOffset();
    const sign = offMin >= 0 ? "+" : "-";
    const absMin = Math.abs(offMin);
    const oh = Math.floor(absMin / 60);
    const om = absMin % 60;
    const utcOff = om ? `UTC${sign}${oh}:${pad2(om)}` : `UTC${sign}${oh}`;
    let shortName = utcOff;
    let iana = utcOff;
    try {
      const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(now);
      const found = parts.find((p) => p.type === "timeZoneName");
      if (found && found.value) shortName = found.value;
      const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (resolved) iana = resolved;
    } catch (_) {}
    return { shortName, iana, utcOff };
  }

  const LOCAL_TZ = detectLocalTz();

  function updateTzMeta() {
    if (replayBlind) {
      tzMetaEl.textContent = "Blind Replay";
      tzMetaEl.title = "Symbol, date/time, and real prices are hidden during Blind Replay";
      return;
    }
    if (isCoinbaseSymbol()) {
      const srcName = SPOT_SOURCE_LABEL[activeSpotSource] || "Coinbase";
      const isFb = activeSpotSource !== "coinbase";
      tzMetaEl.textContent = isFb
        ? `${srcName} (fallback) \u00b7 ${LOCAL_TZ.shortName}`
        : `Coinbase \u00b7 ${LOCAL_TZ.shortName}`;
      tzMetaEl.title = isFb
        ? `Fallback via ${srcName} while Coinbase is unavailable (${cbHealth.reason || "retrying automatically"}) \u00b7 ${LOCAL_TZ.iana} (${LOCAL_TZ.utcOff}) \u00b7 Hourly times in local time; daily+ follow UTC`
        : `${LOCAL_TZ.iana} (${LOCAL_TZ.utcOff}) \u00b7 Hourly times shown in local time; daily+ candles follow UTC trading dates`;
    } else if (isPollSymbol()) {
      const srcName = isQqSymbol() ? "Tencent" : "CNBC";
      const left = activeSymbol.kind === "stock"
        ? `${activeSymbol.exchange || "US"} \u00b7 ${srcName}`
        : activeSymbol.kind === "fx"
          ? "FX \u00b7 CNBC"
          : activeSymbol.kind === "fut"
            ? `${activeSymbol.exchange || "FUT"} \u00b7 CNBC`
            : `${srcName} \u00b7 Index`;
      const dayTz = activeSymbol.market === "hk"
        ? "Hong Kong Time (UTC+8)"
        : activeSymbol.market === "cn"
          ? "China Standard Time (UTC+8)"
          : activeSymbol.market === "kr"
            ? "Korea Standard Time (UTC+9)"
            : activeSymbol.market === "jp"
              ? "Japan Standard Time (UTC+9)"
              : activeSymbol.market === "de"
                ? "Central European Time (CET/CEST)"
                : "US Eastern";
      tzMetaEl.textContent = `${left} \u00b7 ${LOCAL_TZ.shortName}`;
      tzMetaEl.title = `${activeSymbol.desc} \u00b7 ${srcName} market data \u00b7 Daily dates are ${dayTz}; hourly shown in ${LOCAL_TZ.shortName}`;
    } else {
      const liveSrc = cryptoIdxSourceLabel || "TradingView";
      tzMetaEl.textContent = `${liveSrc} \u00b7 UTC`;
      tzMetaEl.title = `${activeSymbol.desc} \u00b7 Live daily updates via ${liveSrc} (Coinlore / CoinGecko fallback; historical seed: ${activeSymbol.source}) \u00b7 UTC trading dates`;
    }
  }

  function formatLocalDateTime(tsSec) {
    const dt = new Date(tsSec * 1000);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  }

  function formatLocalClock(dt) {
    return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())} ${LOCAL_TZ.shortName}`;
  }

  function barDateParts(bar, hourly) {
    if (hourly) {
      const dt = new Date(bar[8] * 1000);
      return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate(), hr: dt.getHours(), min: dt.getMinutes() };
    }
    const [y, m, d] = parseDateParts(bar[0]);
    return { y, m, d, hr: 0, min: 0 };
  }

  function isHourly(tf = timeframe) {
    return TF_META[tf].kind === "hourly";
  }

  function supportsMa(tf = timeframe) {
    return Object.prototype.hasOwnProperty.call(DEFAULT_MA_PERIODS_BY_TF, tf);
  }

  function nowHourTs() {
    return Math.floor(Date.now() / (HOUR_SEC * 1000)) * HOUR_SEC;
  }

  function isoFromTs(tsSec) {
    return new Date(tsSec * 1000).toISOString().slice(0, 19) + "Z";
  }

  function tsFromDateIso(dateIso) {
    const [y, m, d] = parseDateParts(dateIso);
    return Math.floor(Date.UTC(y, m - 1, d) / 1000);
  }

  function parseDateParts(s) {
    return [Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10))];
  }

  function addDaysIso(iso, delta) {
    const [y, m, d] = parseDateParts(iso);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  }

  function dateIsoFromDayNum(dayNum) {
    return new Date(dayNum * DAY_SEC * 1000).toISOString().slice(0, 10);
  }

  function bucketKey(dateIso, tf) {
    const meta = TF_META[tf];
    if (meta.unit === "day") {
      if (meta.step === 1) return dateIso;
      const dayNum = Math.floor(tsFromDateIso(dateIso) / DAY_SEC);
      return dateIsoFromDayNum(Math.floor(dayNum / meta.step) * meta.step);
    }
    if (meta.unit === "week") {
      // Anchor to Monday 1970-01-05 (dayNum = 4; 1970-01-01 was Thursday).
      // Use Math.floor so pre-1970 dates (e.g. SPX 1950-1969) align to Monday too.
      const dayNum = Math.floor(tsFromDateIso(dateIso) / DAY_SEC);
      const mondayDay = Math.floor((dayNum + 3) / 7) * 7 - 3;
      const weekNum = Math.floor((mondayDay - 4) / 7);
      return dateIsoFromDayNum(4 + Math.floor(weekNum / meta.step) * meta.step * 7);
    }
    if (meta.unit === "month") {
      const m0 = Number(dateIso.slice(5, 7)) - 1;
      const bMonth = String(Math.floor(m0 / meta.step) * meta.step + 1).padStart(2, "0");
      return `${dateIso.slice(0, 4)}-${bMonth}-01`;
    }
    return dateIso.slice(0, 4) + "-01-01";
  }

  let _divTableSeq = 0;
  const _exchMidCache = new Map();
  const _tzFmtCache = new Map();

  function exchMidnightTs(dateIso, tz) {
    const key = `${tz}|${dateIso}`;
    const hit = _exchMidCache.get(key);
    if (hit !== undefined) return hit;
    const [y, m, d] = parseDateParts(dateIso);
    const utcMid = Date.UTC(y, m - 1, d, 0, 0, 0);
    let out = Math.floor(utcMid / 1000);
    try {
      let fmt = _tzFmtCache.get(tz);
      if (!fmt) {
        fmt = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          year: "numeric", month: "2-digit", day: "2-digit",
          hour: "2-digit", minute: "2-digit", second: "2-digit",
          hourCycle: "h23",
        });
        _tzFmtCache.set(tz, fmt);
      }
      const wallUtc = (ms) => {
        const parts = fmt.formatToParts(new Date(ms));
        let yy = 0, mo = 0, dd = 0, hh = 0, mi = 0, ss = 0;
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          if (p.type === "year") yy = Number(p.value);
          else if (p.type === "month") mo = Number(p.value);
          else if (p.type === "day") dd = Number(p.value);
          else if (p.type === "hour") hh = Number(p.value) % 24;
          else if (p.type === "minute") mi = Number(p.value);
          else if (p.type === "second") ss = Number(p.value);
        }
        return Date.UTC(yy, mo - 1, dd, hh, mi, ss);
      };
      let guess = utcMid - (wallUtc(utcMid) - utcMid);
      guess -= (wallUtc(guess) - utcMid);
      out = Math.floor(guess / 1000);
    } catch (_) {}
    if (_exchMidCache.size > 20000) _exchMidCache.clear();
    _exchMidCache.set(key, out);
    return out;
  }

  function isDivAdjustActive(sym = activeSymbol, st = activeState) {
    return Boolean(adjDiv && needsDivAdjust(sym) && st && Array.isArray(st.dividends) && st.dividends.length > 0 && st.daily.length > 0);
  }

  function getDivFactorTable(st = activeState, sym = activeSymbol) {
    if (!st || !needsDivAdjust(sym) || !Array.isArray(st.dividends) || !st.dividends.length || !st.daily.length) return null;
    const rows = st.daily;
    const n = rows.length;
    const lastDate = rows[n - 1][0];
    const prevRef = n > 1 ? rows[n - 2][4] : 0;
    const key = `${st.divVer}|${n}|${rows[0][0]}|${lastDate}|${prevRef}`;
    if (st.divTable && st.divTableKey === key) return st.divTable;

    // Standard CRSP/Yahoo backward multiplicative dividend adjustment:
    // for each ex-dividend date dd <= lastDate, scale the last trading bar strictly
    // before dd (and all earlier bars) by (C_prev - sum(D)) / C_prev.
    // Entries with a precomputed split-invariant stepFactor (from CNBC unadjusted
    // closes) apply that factor directly; entries without one (pending ex-div or
    // Yahoo fallback) divide by rows[idx][4]. Future ex-dates (> lastDate) are
    // ignored so the current bar always has factor 1.
    const facByIdx = new Map();
    const sumAmtByIdx = new Map();
    const divs = st.dividends;
    for (let k = 0; k < divs.length; k++) {
      const dd = divs[k][0];
      const amt = divs[k][1];
      const sf = divs[k].length >= 3 ? Number(divs[k][2]) : 0;
      if (!dd || dd > lastDate) continue;
      if (!(sf > 0 && sf < 1) && !(amt > 0)) continue;
      let lo = 0, hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rows[mid][0] < dd) lo = mid + 1;
        else hi = mid;
      }
      const idx = lo - 1;
      if (idx < 0) continue;
      if (sf > 0 && sf < 1) {
        facByIdx.set(idx, (facByIdx.get(idx) || 1) * sf);
      } else {
        sumAmtByIdx.set(idx, (sumAmtByIdx.get(idx) || 0) + amt);
      }
    }

    const factors = new Float64Array(n);
    const steps = [];
    let f = 1.0;
    for (let i = n - 1; i >= 0; i--) {
      const preF = facByIdx.get(i);
      const dAmt = sumAmtByIdx.get(i);
      let applied = false;
      if (preF !== undefined && preF > 0 && preF < 1) {
        f *= preF;
        applied = true;
      }
      if (dAmt !== undefined) {
        const prevC = rows[i][4];
        if (prevC > dAmt) {
          f *= (prevC - dAmt) / prevC;
          applied = true;
        }
      }
      if (applied && i + 1 < n) steps.push([rows[i + 1][0], f]);
      factors[i] = f;
    }
    steps.reverse();
    const tz = st.divTz || exchangeTzFor(sym);
    const stepTs = new Float64Array(steps.length);
    const stepFac = new Float64Array(steps.length);
    for (let j = 0; j < steps.length; j++) {
      stepTs[j] = exchMidnightTs(steps[j][0], tz);
      stepFac[j] = steps[j][1];
    }
    const tbl = { ver: ++_divTableSeq, factors, stepTs, stepFac, appliedCount: steps.length };
    st.divTable = tbl;
    st.divTableKey = key;
    return tbl;
  }

  function resampleDaily(dailyRows, tf, divTbl = null, maxLen = dailyRows.length, partialDay = null) {
    const lim = Math.min(dailyRows.length, Math.max(0, maxLen));
    if (!lim && !partialDay) return [];
    const facs = divTbl && divTbl.factors.length === dailyRows.length ? divTbl.factors : null;
    const skipIso = partialDay ? partialDay[0] : null;
    const out = [];
    const pushDay = (d, o, h, l, c, v) => {
      const key = bucketKey(d, tf);
      const prev = out.length ? out[out.length - 1] : null;
      if (prev && prev[0] === key) {
        if (h > prev[2]) prev[2] = h;
        if (l < prev[3]) prev[3] = l;
        prev[4] = c;
        prev[5] += v;
        prev[7] = d;
      } else {
        out.push([key, o, h, l, c, v, d, d, tsFromDateIso(key)]);
      }
    };
    for (let i = 0; i < lim; i++) {
      const row = dailyRows[i];
      const d = row[0];
      if (skipIso && d >= skipIso) break;
      const f = facs ? facs[i] : 1;
      pushDay(d, row[1] * f, row[2] * f, row[3] * f, row[4] * f, row[5]);
    }
    if (partialDay) {
      pushDay(partialDay[0], partialDay[1], partialDay[2], partialDay[3], partialDay[4], partialDay[5]);
    }
    return out;
  }

  function resampleHourly(hourlyRows, tf, divTbl = null, maxLen = hourlyRows.length) {
    const lim = Math.min(hourlyRows.length, Math.max(0, maxLen));
    if (!lim) return [];
    const tfSec = TF_META[tf].hours * HOUR_SEC;
    const stepTs = divTbl ? divTbl.stepTs : null;
    const stepFac = divTbl ? divTbl.stepFac : null;
    const stepLen = stepTs ? stepTs.length : 0;
    let si = 0;
    const out = [];
    for (let i = 0; i < lim; i++) {
      const row = hourlyRows[i];
      const ts = row[0];
      while (si < stepLen && ts >= stepTs[si]) si++;
      const f = si < stepLen ? stepFac[si] : 1;
      const o = row[1] * f, h = row[2] * f, l = row[3] * f, c = row[4] * f, v = row[5];
      const bTs = ts - (ts % tfSec);
      const prev = out.length ? out[out.length - 1] : null;
      if (prev && prev[8] === bTs) {
        if (h > prev[2]) prev[2] = h;
        if (l < prev[3]) prev[3] = l;
        prev[4] = c;
        prev[5] += v;
        prev[7] = ts;
      } else {
        out.push(["", o, h, l, c, v, ts, ts, bTs]);
      }
    }
    return out;
  }

  function dailyReplayLimit(cutoffTs) {
    if (!DAILY.length) return 0;
    const cutoffIso = isoFromTs(cutoffTs).slice(0, 10);
    let lo = 0, hi = DAILY.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (DAILY[mid][0] <= cutoffIso) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(1, lo);
  }

  function hourlyReplayLimit(cutoffTs, exactHour) {
    if (!HOURLY.length) return 0;
    const cutTs = exactHour ? cutoffTs : (cutoffTs + DAY_SEC - 1);
    let lo = 0, hi = HOURLY.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (HOURLY[mid][0] <= cutTs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function partialDayFromHourly(cutoffTs, divTbl = null) {
    if (!HOURLY.length) return null;
    const cutoffIso = isoFromTs(cutoffTs).slice(0, 10);
    const dayStart = tsFromDateIso(cutoffIso);
    const lim = hourlyReplayLimit(cutoffTs, true);
    if (!lim) return null;
    let lo = 0, hi = lim;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (HOURLY[mid][0] < dayStart) lo = mid + 1;
      else hi = mid;
    }
    if (lo >= lim) return null;
    const stepTs = divTbl ? divTbl.stepTs : null;
    const stepFac = divTbl ? divTbl.stepFac : null;
    const stepLen = stepTs ? stepTs.length : 0;
    let si = 0;
    let o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
    for (let i = lo; i < lim; i++) {
      const r = HOURLY[i];
      const ts = r[0];
      while (si < stepLen && ts >= stepTs[si]) si++;
      const f = si < stepLen ? stepFac[si] : 1;
      const ro = r[1] * f, rh = r[2] * f, rl = r[3] * f, rc = r[4] * f;
      if (i === lo) o = ro;
      if (rh > h) h = rh;
      if (rl < l) l = rl;
      c = rc;
      v += r[5];
    }
    return [cutoffIso, o, h, l, c, v];
  }

  function resampleActive(tf) {
    const hourly = isHourly(tf);
    const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
    const adjTag = divTbl ? divTbl.ver : 0;
    if (replayActive && replayCutoffTs !== null) {
      if (hourly) {
        const lim = hourlyReplayLimit(replayCutoffTs, replayCutoffHourly);
        return resampleHourly(HOURLY, tf, divTbl, lim);
      }
      const lim = dailyReplayLimit(replayCutoffTs);
      const partialDay = replayCutoffHourly ? partialDayFromHourly(replayCutoffTs, divTbl) : null;
      return resampleDaily(DAILY, tf, divTbl, lim, partialDay);
    }
    if (activeState) {
      const ver = hourly ? activeState.hourlyVer : activeState.dailyVer;
      const hit = activeState.tfCache.get(tf);
      if (hit && hit.ver === ver && hit.adj === adjTag) return hit.rows.slice();
      const rows = hourly ? resampleHourly(HOURLY, tf, divTbl) : resampleDaily(DAILY, tf, divTbl);
      activeState.tfCache.set(tf, { ver, adj: adjTag, rows });
      return rows.slice();
    }
    return hourly ? resampleHourly(HOURLY, tf, divTbl) : resampleDaily(DAILY, tf, divTbl);
  }

  function bumpGranularityVer(isHr, keepActiveTf = false) {
    if (!activeState) return;
    if (isHr) {
      activeState.hourlyVer++;
      if (keepActiveTf && isHourly(timeframe)) {
        const hit = activeState.tfCache.get(timeframe);
        if (hit) hit.ver = activeState.hourlyVer;
      }
    } else {
      activeState.dailyVer++;
      if (keepActiveTf && !isHourly(timeframe)) {
        const hit = activeState.tfCache.get(timeframe);
        if (hit) hit.ver = activeState.dailyVer;
      }
    }
  }

  function projLinearCloses(basePrice, n, rawCount, target, pct, pivots) {
    const out = new Float64Array(n + 1);
    out.fill(basePrice);
    if (n <= 0 || !Number.isFinite(basePrice) || basePrice <= 0) return out;
    if (target === null || !Number.isFinite(target) || target <= 0 || Math.abs(target - basePrice) <= 1e-12 || rawCount <= 0) {
      if (!pct) return out;
      const f = Math.max(1e-12, 1 + pct / 100);
      for (let k = 1; k <= n; k++) out[k] = out[k - 1] * f;
      return out;
    }
    const ratio = target / basePrice;
    if (!pivots) {
      const f = Math.pow(ratio, 1 / rawCount);
      for (let k = 1; k <= n; k++) out[k] = k === rawCount ? target : basePrice * Math.pow(f, k);
      return out;
    }
    const logRatio = Math.log(ratio);
    let pi = 0, prevK = 0, prevP = 0;
    for (let k = 1; k <= n; k++) {
      while (pi < pivots.length - 1 && k > pivots[pi].k) {
        prevK = pivots[pi].k;
        prevP = pivots[pi].p;
        pi++;
      }
      if (k === rawCount) {
        out[k] = target;
      } else {
        const cur = pivots[pi];
        const t = cur.k > prevK ? (k - prevK) / (cur.k - prevK) : 1;
        const p = prevP + (cur.p - prevP) * t;
        const v = basePrice * Math.exp(Math.max(-20, Math.min(20, logRatio * p)));
        out[k] = Number.isFinite(v) && v > 0 ? v : target;
      }
    }
    return out;
  }

  function projOhlcSeries(basePrice, eff) {
    const n = eff ? eff.count : 0;
    const out = new Array(n);
    if (n <= 0) return out;
    // Best-effort OHLC aggregation when a finer-TF Elliott wave has more legs than coarser-TF bars
    if (eff.waveResampled && eff.baseCount > n && Number.isFinite(basePrice) && basePrice > 0) {
      const m = eff.baseCount;
      const basePivots = projWavePivots(projWaveSpec(eff.wave), m, eff.wavePts);
      if (basePivots) {
        const baseCloses = projLinearCloses(basePrice, m, m, eff.target, 0, basePivots);
        let prev = 0;
        for (let k = 1; k <= n; k++) {
          const end = k === n ? m : Math.max(prev + 1, Math.min(m - (n - k), Math.round((k * m) / n)));
          const o = baseCloses[prev];
          const c = baseCloses[end];
          let h = Math.max(o, c), l = Math.min(o, c);
          for (let j = prev + 1; j < end; j++) {
            const v = baseCloses[j];
            if (v > h) h = v;
            if (v < l) l = v;
          }
          out[k - 1] = [o, h, l, c];
          prev = end;
        }
        return out;
      }
    }
    const closes = projLinearCloses(basePrice, n, eff.rawCount || n, eff.target, eff.pct, eff.pivots);
    for (let k = 1; k <= n; k++) {
      const o = closes[k - 1];
      const c = closes[k];
      out[k - 1] = [o, Math.max(o, c), Math.min(o, c), c];
    }
    return out;
  }

  function buildFutureBars(lastBar, tf, eff) {
    const meta = TF_META[tf];
    const count = eff ? eff.count : 0;
    const out = [];
    if (count <= 0) return out;
    const ohlc = projOhlcSeries(lastBar[4], eff);
    if (meta.unit === "hour") {
      const tfSec = meta.hours * HOUR_SEC;
      const baseTs = lastBar[8];
      for (let k = 1; k <= count; k++) {
        const ts = baseTs + k * tfSec;
        const endTs = ts + (meta.hours - 1) * HOUR_SEC;
        const [o, h, l, c] = ohlc[k - 1];
        out.push(["", o, h, l, c, 0, ts, endTs, ts]);
      }
    } else if (meta.unit === "day" || meta.unit === "week") {
      const spanDays = meta.unit === "week" ? meta.step * 7 : meta.step;
      let curIso = lastBar[0];
      const skipWeekends = meta.unit === "day" && meta.step === 1 && isPollSymbol();
      for (let k = 1; k <= count; k++) {
        let startIso = addDaysIso(curIso, spanDays);
        if (skipWeekends) {
          let dow = new Date(tsFromDateIso(startIso) * 1000).getUTCDay();
          while (dow === 0 || dow === 6) {
            startIso = addDaysIso(startIso, 1);
            dow = new Date(tsFromDateIso(startIso) * 1000).getUTCDay();
          }
        }
        curIso = startIso;
        const endIso = addDaysIso(startIso, spanDays - 1);
        const [o, h, l, c] = ohlc[k - 1];
        out.push([startIso, o, h, l, c, 0, startIso, endIso, tsFromDateIso(startIso)]);
      }
    } else if (meta.unit === "month") {
      const [y0, m0] = parseDateParts(lastBar[0]);
      for (let k = 1; k <= count; k++) {
        const startDt = new Date(Date.UTC(y0, (m0 - 1) + k * meta.step, 1));
        const endDt = new Date(Date.UTC(y0, (m0 - 1) + (k + 1) * meta.step, 0));
        const startIso = startDt.toISOString().slice(0, 10);
        const endIso = endDt.toISOString().slice(0, 10);
        const [o, h, l, c] = ohlc[k - 1];
        out.push([startIso, o, h, l, c, 0, startIso, endIso, Math.floor(startDt.getTime() / 1000)]);
      }
    } else {
      const y0 = Number(lastBar[0].slice(0, 4));
      for (let k = 1; k <= count; k++) {
        const y = y0 + k;
        const startIso = `${y}-01-01`;
        const [o, h, l, c] = ohlc[k - 1];
        out.push([startIso, o, h, l, c, 0, startIso, `${y}-12-31`, tsFromDateIso(startIso)]);
      }
    }
    return out;
  }

  function setActiveData(tf) {
    let rows = replayLoading ? [] : resampleActive(tf);
    if (replayBlind && rows.length > 0) {
      const ps = replayPriceScale;
      const vs = replayVolScale;
      rows = rows.map((r) => [r[0], r[1] * ps, r[2] * ps, r[3] * ps, r[4] * ps, r[5] * vs, r[6], r[7], r[8]]);
    }
    REAL_N = rows.length;
    const eff = projForTf(tf, REAL_N > 0 ? rows[REAL_N - 1][4] : NaN);
    const effProj = projEnabled ? eff.count : 0;
    if (REAL_N > 0 && effProj > 0 && !(replayActive && replayCutoffTs !== null)) {
      for (const fb of buildFutureBars(rows[REAL_N - 1], tf, eff)) rows.push(fb);
    }
    DATA = rows;
    N = DATA.length;
    updateReadoutMinWidth(tf);
  }

  function syncFutureBarsPrice(price) {
    const eff = projForTf(timeframe, price);
    const lim = Math.min(N - REAL_N, eff.count);
    if (lim <= 0) return;
    const ohlc = projOhlcSeries(price, eff);
    for (let k = 1; k <= lim; k++) {
      const fb = DATA[REAL_N - 1 + k];
      const [o, h, l, c] = ohlc[k - 1];
      fb[1] = o;
      fb[2] = h;
      fb[3] = l;
      fb[4] = c;
    }
  }

  function blindAnchorBarIdx() {
    if (!REAL_N || replayAnchorTs === null) return Math.max(0, REAL_N - 1);
    let a = 0;
    for (let i = 0; i < REAL_N; i++) {
      if (DATA[i][8] <= replayAnchorTs) a = i; else break;
    }
    return a;
  }

  function blindRelOffsetForBar(bar) {
    if (!bar || !N) return 0;
    const ts = bar[8];
    let idx = findTsIndex(ts);
    if (DATA[idx] && DATA[idx][8] !== ts) {
      for (let i = Math.max(0, idx - 2); i < Math.min(N, idx + 3); i++) {
        if (DATA[i][8] === ts) { idx = i; break; }
      }
    }
    return idx - blindAnchorBarIdx();
  }

  function fmtBlindOffset(off, withPrefix = true) {
    const s = off > 0 ? `+${off}` : String(off);
    return withPrefix ? `Bar ${s}` : s;
  }

  function fmtBlindDayIso(dateIso) {
    if (!dateIso || typeof dateIso !== "string" || dateIso.length < 10) return "";
    const [y, m, d] = parseDateParts(dateIso);
    const dow = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    const mon = MONTHS[m - 1] || "";
    return `${dow} ${d}/${mon}`;
  }

  function fmtBlindHourTs(tsSec, withTime = true) {
    const dt = new Date(tsSec * 1000);
    const d = dt.getDate();
    const dow = WEEKDAYS[dt.getDay()];
    const mon = MONTHS[dt.getMonth()] || "";
    const base = `${dow} ${d}/${mon}`;
    return withTime ? `${base} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}` : base;
  }

  function formatBlindBarLabel(bar, tf, compact = false) {
    if (!bar) return "";
    const meta = TF_META[tf];
    if (meta.kind === "hourly") {
      return fmtBlindHourTs(bar[7] || bar[8], true);
    }
    const endIso = (typeof bar[7] === "string" && bar[7].length >= 10) ? bar[7] : bar[0];
    const startIso = (typeof bar[6] === "string" && bar[6].length >= 10) ? bar[6] : endIso;
    const endStr = fmtBlindDayIso(endIso);
    if (compact || (meta.unit === "day" && meta.step === 1) || !startIso || startIso === endIso) {
      return endStr;
    }
    return `${fmtBlindDayIso(startIso)} \u2013 ${endStr}`;
  }

  function formatBarLabel(bar, tf, compact = false) {
    if (replayBlind) return formatBlindBarLabel(bar, tf, compact);
    const [key, , , , , , startDate, endDate] = bar;
    const meta = TF_META[tf];
    if (meta.kind === "hourly") {
      return formatLocalDateTime(bar[8]);
    }
    if (meta.unit === "day" && meta.step === 1) return key;
    if (meta.unit === "day" || meta.unit === "week") {
      if (compact || !endDate || startDate === endDate) return key;
      if (startDate.slice(0, 4) === endDate.slice(0, 4)) {
        return `${startDate} \u2013 ${endDate.slice(5)}`;
      }
      return `${startDate} \u2013 ${endDate}`;
    }
    if (meta.unit === "month") {
      const startYm = startDate ? startDate.slice(0, 7) : key.slice(0, 7);
      if (meta.step === 1) return startYm;
      const s = startDate || key;
      const e = endDate || s;
      if (compact) {
        const sm = MONTHS[Number(s.slice(5, 7)) - 1];
        const em = MONTHS[Number(e.slice(5, 7)) - 1];
        const yr = s.slice(0, 4);
        return sm === em ? `${sm} ${yr}` : `${sm}\u2013${em} ${yr}`;
      }
      if (s === e) return s;
      return s.slice(0, 4) === e.slice(0, 4) ? `${s} \u2013 ${e.slice(5)}` : `${s} \u2013 ${e}`;
    }
    return key.slice(0, 4);
  }

  function formatPillLabel(bar, tf) {
    if (replayBlind) return formatBlindBarLabel(bar, tf, true);
    const base = formatBarLabel(bar, tf, true);
    const meta = TF_META[tf];
    if (meta.kind === "hourly") {
      return `${base} (${WEEKDAYS[new Date(bar[8] * 1000).getDay()]})`;
    }
    if (meta.unit === "day" || meta.unit === "week") {
      return `${base} (${WEEKDAYS[new Date(tsFromDateIso(bar[0]) * 1000).getUTCDay()]})`;
    }
    return base;
  }

  function maxViewSpan() {
    return N + Math.max(0.5, N * 0.015);
  }

  function findTsIndex(targetTs) {
    let lo = 0;
    let hi = N - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (DATA[mid][8] < targetTs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function preferredBarsFor(tf) {
    return userZoomBars !== null ? userZoomBars : TF_META[tf].defaultBars;
  }

  function barsFromView() {
    const span = viewEnd - viewStart;
    if (!(span > 0)) return null;
    const pad = viewEnd > N ? (viewEnd - N) : 0;
    return Math.max(1, span - pad);
  }

  function showLastBars(barCount) {
    if (N === 0) {
      viewStart = 0;
      viewEnd = 1;
    } else {
      const count = Math.max(MIN_BARS, Math.min(N, barCount));
      const rightPad = Math.max(0.5, count * 0.015);
      const projBars = N - REAL_N;
      const minReal = Math.min(REAL_N, Math.max(3, Math.ceil(count * 0.65)));
      if (REAL_N > 0 && projBars > 0 && N - count > REAL_N - minReal) {
        viewStart = Math.max(0, REAL_N - minReal);
        viewEnd = Math.min(N + rightPad, viewStart + count + rightPad);
      } else {
        viewStart = Math.max(0, N - count);
        viewEnd = N + rightPad;
      }
    }
    scheduleDraw();
  }

  function hourlyTargetTsForBars(barCount) {
    const anchorTs = REAL_N > 0
      ? DATA[REAL_N - 1][8]
      : (replayActive && replayCutoffTs !== null ? replayCutoffTs : nowHourTs());
    const mult = isPollSymbol() ? 2.5 : 1;
    return Math.max(hourlyEarliestBound(), anchorTs - Math.ceil(barCount * mult) * TF_META[timeframe].hours * HOUR_SEC);
  }

  function recomputeMaCrosses() {
    maCrosses = [];
    maPairPrevSign = Array.from({ length: MAS.length }, () => new Array(MAS.length).fill(0));
    if (!supportsMa() || N < 2) return;
    for (let a = 0; a < MAS.length; a++) {
      const va = MAS[a].values;
      if (!va.length) continue;
      for (let b = a + 1; b < MAS.length; b++) {
        if (MAS[a].period === MAS[b].period) continue;
        const fast = MAS[a].period < MAS[b].period ? a : b;
        const slow = fast === a ? b : a;
        const vf = MAS[fast].values;
        const vs = MAS[slow].values;
        if (!vf.length || !vs.length) continue;
        let prevSign = 0;
        const start = MAS[slow].period - 1;
        for (let i = start; i < N; i++) {
          const fa = vf[i];
          const fb = vs[i];
          if (fa === null || fb === null) continue;
          const d = fa - fb;
          const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
          if (i === REAL_N - 1) maPairPrevSign[a][b] = prevSign;
          if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
            maCrosses.push({ idx: i, fast, slow, bull: sign > 0 });
          }
          if (sign !== 0) prevSign = sign;
        }
      }
    }
    maCrosses.sort((x, y) => x.idx - y.idx);
  }

  function updateMaCrossesLast() {
    if (!supportsMa() || REAL_N === 0 || N < 2 || !maPairPrevSign.length) return;
    const startIdx = REAL_N - 1;
    while (maCrosses.length && maCrosses[maCrosses.length - 1].idx >= startIdx) {
      maCrosses.pop();
    }
    const tailStart = maCrosses.length;
    for (let a = 0; a < MAS.length; a++) {
      const va = MAS[a].values;
      for (let b = a + 1; b < MAS.length; b++) {
        if (MAS[a].period === MAS[b].period) continue;
        const fast = MAS[a].period < MAS[b].period ? a : b;
        const slow = fast === a ? b : a;
        const vf = MAS[fast].values;
        const vs = MAS[slow].values;
        let prevSign = maPairPrevSign[a][b];
        for (let i = startIdx; i < N; i++) {
          const fa = vf[i];
          const fb = vs[i];
          if (fa === null || fa === undefined || fb === null || fb === undefined) continue;
          const d = fa - fb;
          const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
          if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
            maCrosses.push({ idx: i, fast, slow, bull: sign > 0 });
          }
          if (sign !== 0) prevSign = sign;
        }
      }
    }
    if (maCrosses.length > tailStart + 1) {
      maCrosses.sort((x, y) => x.idx - y.idx);
    }
  }

  function recomputeMas() {
    const periods = getMaPeriods(timeframe);
    if (!periods || N === 0) {
      for (const ma of MAS) ma.values = [];
      maCrosses = [];
      maPairPrevSign = [];
      return;
    }
    for (let k = 0; k < MAS.length; k++) MAS[k].period = periods[k];
    const prefix = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) prefix[i + 1] = prefix[i] + DATA[i][4];
    for (const ma of MAS) {
      const p = ma.period;
      const vals = new Array(N).fill(null);
      for (let i = p - 1; i < N; i++) {
        vals[i] = (prefix[i + 1] - prefix[i + 1 - p]) / p;
      }
      ma.values = vals;
      ma.tailSum = REAL_N >= p ? prefix[REAL_N - 1] - prefix[REAL_N - p] : 0;
    }
    recomputeMaCrosses();
  }

  function updateMaLast() {
    if (!supportsMa() || REAL_N === 0) return;
    const startIdx = REAL_N - 1;
    for (const ma of MAS) {
      const p = ma.period;
      if (ma.values.length !== N || N < p) continue;
      if (REAL_N >= p) {
        let s = ma.tailSum;
        for (let i = startIdx; i < N; i++) {
          s += DATA[i][4];
          ma.values[i] = s / p;
          s -= DATA[i - p + 1][4];
        }
      } else {
        const firstI = p - 1;
        let s = 0;
        for (let j = 0; j < firstI; j++) s += DATA[j][4];
        for (let i = firstI; i < N; i++) {
          s += DATA[i][4];
          ma.values[i] = s / p;
          s -= DATA[i - p + 1][4];
        }
      }
    }
    updateMaCrossesLast();
  }

  let maExtraEl = null;
  let maGearBtn = null;
  let maEyeBtn = null;
  const MA_EYE_ON_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 8s2.4-4 6.2-4 6.2 4 6.2 4-2.4 4-6.2 4-6.2-4-6.2-4z"/><circle cx="8" cy="8" r="1.7"/></svg>`;
  const MA_EYE_OFF_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.2 2.2l11.6 11.6"/><path d="M6.4 4.2A6.6 6.6 0 018 4c3.8 0 6.2 4 6.2 4a11 11 0 01-1.9 2.3M9.7 11.8A6.6 6.6 0 018 12c-3.8 0-6.2-4-6.2-4a11 11 0 012.5-2.7"/></svg>`;

  function updateMaLegend(idx) {
    const canMa = supportsMa() && REAL_N > 0;
    const showMas = canMa && showMa;
    const showEye = canMa && !IS_EMBED;
    const anyExtra = REAL_N > 0 && (ind.bb || ind.vwap || ind.st || ind.ema);
    maLegendEl.hidden = !(showMas || showEye || anyExtra);
    if (!showMas && !showEye && !anyExtra) return;
    if (maEyeBtn) {
      const anyOn = showMa && MAS.some((m) => m.enabled);
      maEyeBtn.hidden = !showEye;
      if (showEye) {
        const stateKey = anyOn ? "on" : (showMa ? "alloff" : "hidden");
        if (maEyeBtn.dataset.state !== stateKey) {
          maEyeBtn.dataset.state = stateKey;
          maEyeBtn.innerHTML = anyOn ? MA_EYE_ON_SVG : (showMa ? MA_EYE_OFF_SVG : `${MA_EYE_OFF_SVG}<span>MA</span>`);
        }
        maEyeBtn.classList.toggle("off", !anyOn);
        maEyeBtn.setAttribute("aria-pressed", String(anyOn));
        maEyeBtn.title = anyOn ? "Hide all moving averages" : "Show moving averages";
        maEyeBtn.setAttribute("aria-label", maEyeBtn.title);
      }
    }
    const i = idx == null ? REAL_N - 1 : Math.max(0, Math.min(N - 1, idx));
    const ri = Math.min(i, REAL_N - 1);
    const ref = Math.max(Math.abs(DATA[REAL_N - 1][4]), Math.abs(DATA[i][4]));
    for (const ma of MAS) {
      if (!ma.btn) continue;
      ma.btn.hidden = !showMas;
      if (!showMas) continue;
      const v = ma.values[i];
      ma.valEl.textContent = v === null || v === undefined ? "\u2014" : fmtPrice(v, ref);
      ma.btn.classList.toggle("off", !ma.enabled);
      ma.btn.setAttribute("aria-pressed", String(ma.enabled));
    }
    if (maGearBtn) maGearBtn.hidden = !showMas || IS_EMBED;
    if (!maExtraEl) {
      maExtraEl = document.createElement("span");
      maExtraEl.className = "ma-item";
      maExtraEl.style.cursor = "default";
      maExtraEl.style.pointerEvents = "none";
      maLegendEl.appendChild(maExtraEl);
    }
    if (!anyExtra) { maExtraEl.hidden = true; maExtraEl.innerHTML = ""; return; }
    const parts = [];
    if (ind.bb && bbData.mid[i] != null) parts.push(`<span style="color:#0284c7">BB</span> ${fmtPrice(bbData.upper[i], ref)}/${fmtPrice(bbData.mid[i], ref)}/${fmtPrice(bbData.lower[i], ref)}`);
    if (ind.vwap && vwapData[ri] != null) parts.push(`<span style="color:#0369a1">VWAP</span> ${fmtPrice(vwapData[ri], ref)}`);
    if (ind.st && stData.val[ri] != null) parts.push(`<span style="color:${stData.dir[ri] === 1 ? "#089981" : "#d92d20"}">ST</span> ${fmtPrice(stData.val[ri], ref)}`);
    if (ind.ema) {
      const ep = EMA_SPECS.map((s, k) => emaData[k]?.[i] != null ? `<span style="color:${s.color}">E${s.p}</span> ${fmtPrice(emaData[k][i], ref)}` : "").filter(Boolean);
      if (ep.length) parts.push(ep.join(" "));
    }
    maExtraEl.hidden = !parts.length;
    maExtraEl.innerHTML = parts.join(" &nbsp; ");
  }

  function initMaLegend() {
    maLegendEl.innerHTML = "";
    if (!IS_EMBED) {
      maEyeBtn = document.createElement("button");
      maEyeBtn.type = "button";
      maEyeBtn.className = "ma-item ma-gear ma-eye";
      maEyeBtn.id = "ma-legend-eye";
      maEyeBtn.title = "Hide all moving averages";
      maEyeBtn.setAttribute("aria-label", "Hide all moving averages");
      maEyeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      maEyeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleMa();
      });
      maLegendEl.appendChild(maEyeBtn);
    }
    for (const ma of MAS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ma-item";
      btn.dataset.ma = ma.name;
      btn.title = `Toggle ${ma.name} (${ma.period}-day SMA)`;
      btn.setAttribute("aria-pressed", String(ma.enabled));

      const swatch = document.createElement("span");
      swatch.className = "ma-swatch";
      swatch.style.background = ma.color;

      const lbl = document.createElement("span");
      lbl.textContent = `${ma.name}(${ma.period})`;

      const val = document.createElement("span");
      val.style.color = ma.color;
      val.textContent = "\u2014";

      btn.append(swatch, lbl, val);
      btn.addEventListener("click", () => {
        ma.enabled = !ma.enabled;
        saveMaEnabled();
        syncButtons();
        scheduleDraw();
      });
      ma.btn = btn;
      ma.lblEl = lbl;
      ma.valEl = val;
      maLegendEl.appendChild(btn);
    }
    if (!IS_EMBED) {
      maGearBtn = document.createElement("button");
      maGearBtn.type = "button";
      maGearBtn.className = "ma-item ma-gear";
      maGearBtn.id = "ma-legend-gear";
      maGearBtn.title = "Edit MA periods";
      maGearBtn.setAttribute("aria-label", "Edit MA periods");
      maGearBtn.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.3"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/></svg>`;
      maGearBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      maGearBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (maCfgBtn) maCfgBtn.click();
      });
      maLegendEl.appendChild(maGearBtn);
    }
  }

  function recomputeVolMa() {
    const out = new Array(N).fill(null);
    if (REAL_N >= VOL_MA_PERIOD) {
      let sum = 0;
      for (let i = 0; i < REAL_N; i++) {
        sum += DATA[i][5];
        if (i >= VOL_MA_PERIOD) sum -= DATA[i - VOL_MA_PERIOD][5];
        if (i >= VOL_MA_PERIOD - 1) out[i] = sum / VOL_MA_PERIOD;
      }
    }
    volMa = out;
  }

  function updateVolMaLast() {
    if (REAL_N < VOL_MA_PERIOD || volMa.length !== N) return;
    let sum = 0;
    for (let i = REAL_N - VOL_MA_PERIOD; i < REAL_N; i++) sum += DATA[i][5];
    volMa[REAL_N - 1] = sum / VOL_MA_PERIOD;
  }

  function recomputeMacdCrosses() {
    macdCrosses = [];
    macdPairPrevSign = [0, 0, 0];
    if (N < 2) return;
    const sigStart = MACD_SLOW + MACD_SIGNAL - 2;
    const starts = [sigStart, MACD_SLOW - 1, sigStart];
    for (let pair = 0; pair < 3; pair++) {
      let prevSign = 0;
      const va = pair === 2 ? macd.signal : macd.line;
      const vb = pair === 0 ? macd.signal : null;
      for (let i = starts[pair]; i < N; i++) {
        const fa = va[i];
        const fb = vb ? vb[i] : 0;
        if (fa === null || fb === null) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (i === REAL_N - 1) macdPairPrevSign[pair] = prevSign;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          macdCrosses.push({ idx: i, pair, bull: sign > 0 });
        }
        if (sign !== 0) prevSign = sign;
      }
    }
    macdCrosses.sort((x, y) => x.idx - y.idx);
  }

  function updateMacdCrossesLast() {
    if (REAL_N === 0 || N < 2) return;
    const startIdx = REAL_N - 1;
    while (macdCrosses.length && macdCrosses[macdCrosses.length - 1].idx >= startIdx) {
      macdCrosses.pop();
    }
    const tailStart = macdCrosses.length;
    for (let pair = 0; pair < 3; pair++) {
      let prevSign = macdPairPrevSign[pair];
      const va = pair === 2 ? macd.signal : macd.line;
      const vb = pair === 0 ? macd.signal : null;
      for (let i = startIdx; i < N; i++) {
        const fa = va[i];
        const fb = vb ? vb[i] : 0;
        if (fa === null || fa === undefined || fb === null || fb === undefined) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          macdCrosses.push({ idx: i, pair, bull: sign > 0 });
        }
        if (sign !== 0) prevSign = sign;
      }
    }
    if (macdCrosses.length > tailStart + 1) {
      macdCrosses.sort((x, y) => x.idx - y.idx);
    }
  }

  function recomputeMacd() {
    const emaFast = new Array(N).fill(null);
    const emaSlow = new Array(N).fill(null);
    const line = new Array(N).fill(null);
    const signal = new Array(N).fill(null);
    const hist = new Array(N).fill(null);

    if (N >= MACD_FAST) {
      let sum = 0;
      for (let i = 0; i < MACD_FAST; i++) sum += DATA[i][4];
      emaFast[MACD_FAST - 1] = sum / MACD_FAST;
      for (let i = MACD_FAST; i < N; i++) {
        emaFast[i] = DATA[i][4] * MACD_K_FAST + emaFast[i - 1] * (1 - MACD_K_FAST);
      }
    }

    if (N >= MACD_SLOW) {
      let sum = 0;
      for (let i = 0; i < MACD_SLOW; i++) sum += DATA[i][4];
      emaSlow[MACD_SLOW - 1] = sum / MACD_SLOW;
      line[MACD_SLOW - 1] = emaFast[MACD_SLOW - 1] - emaSlow[MACD_SLOW - 1];
      for (let i = MACD_SLOW; i < N; i++) {
        emaSlow[i] = DATA[i][4] * MACD_K_SLOW + emaSlow[i - 1] * (1 - MACD_K_SLOW);
        line[i] = emaFast[i] - emaSlow[i];
      }
    }

    const sigStart = MACD_SLOW + MACD_SIGNAL - 2;
    if (N > sigStart) {
      let sum = 0;
      for (let i = MACD_SLOW - 1; i <= sigStart; i++) sum += line[i];
      signal[sigStart] = sum / MACD_SIGNAL;
      hist[sigStart] = line[sigStart] - signal[sigStart];
      for (let i = sigStart + 1; i < N; i++) {
        signal[i] = line[i] * MACD_K_SIG + signal[i - 1] * (1 - MACD_K_SIG);
        hist[i] = line[i] - signal[i];
      }
    }

    macd = { emaFast, emaSlow, line, signal, hist };
    recomputeMacdCrosses();
    recomputeExtraIndicators();
  }

  function recomputeExtraIndicators() {
    const n = N;
    const rn = REAL_N;
    haData = [];
    bbData = { upper: [], mid: [], lower: [] };
    emaData = [[], [], [], []];
    vwapData = [];
    stData = { val: [], dir: [] };
    rsiData = [];
    stochData = { k: [], d: [] };
    atrData = [];
    if (rn === 0) return;

    if (chartType === "ha") {
      haData = new Array(n);
      for (let i = 0; i < n; i++) {
        const [, o, h, l, c] = DATA[i];
        const hc = (o + h + l + c) / 4;
        const ho = i === 0 ? (o + c) / 2 : (haData[i - 1][0] + haData[i - 1][3]) / 2;
        haData[i] = [ho, Math.max(h, ho, hc), Math.min(l, ho, hc), hc];
      }
    }

    if (ind.bb) {
      const p = 20, mult = 2;
      const up = new Array(n).fill(null), mid = new Array(n).fill(null), lo = new Array(n).fill(null);
      let sum = 0, sum2 = 0;
      for (let i = 0; i < n; i++) {
        const c = DATA[i][4];
        sum += c; sum2 += c * c;
        if (i >= p) { const old = DATA[i - p][4]; sum -= old; sum2 -= old * old; }
        if (i >= p - 1) {
          const m = sum / p;
          const sd = Math.sqrt(Math.max(0, sum2 / p - m * m));
          mid[i] = m; up[i] = m + mult * sd; lo[i] = m - mult * sd;
        }
      }
      bbData = { upper: up, mid, lower: lo };
    }

    if (ind.ema) {
      for (let s = 0; s < EMA_SPECS.length; s++) {
        const p = EMA_SPECS[s].p;
        const k = 2 / (p + 1);
        const arr = new Array(n).fill(null);
        if (n >= p) {
          let sum = 0;
          for (let i = 0; i < p; i++) sum += DATA[i][4];
          let prev = sum / p;
          arr[p - 1] = prev;
          for (let i = p; i < n; i++) { prev = DATA[i][4] * k + prev * (1 - k); arr[i] = prev; }
        }
        emaData[s] = arr;
      }
    }

    if (ind.vwap) {
      const arr = new Array(n).fill(null);
      const hourly = isHourly(timeframe);
      let bucket = null, cumPV = 0, cumV = 0;
      for (let i = 0; i < rn; i++) {
        const row = DATA[i];
        const h = row[2], l = row[3], c = row[4], v = row[5];
        const b = hourly ? Math.floor(row[8] / DAY_SEC) : row[0].slice(0, 4);
        if (b !== bucket) { bucket = b; cumPV = 0; cumV = 0; }
        if (v > 0) { cumPV += ((h + l + c) / 3) * v; cumV += v; }
        arr[i] = cumV > 0 ? cumPV / cumV : (i > 0 && b === bucket ? arr[i - 1] : null);
      }
      vwapData = arr;
    }

    const needStats = sidePanel && !sidePanel.hidden;
    if (ind.atr || needStats) {
      const p = 14;
      const arr = new Array(n).fill(null);
      if (rn >= p) {
        let sum = 0;
        for (let i = 0; i < rn; i++) {
          const [, , h, l] = DATA[i];
          const pc = i > 0 ? DATA[i - 1][4] : DATA[i][1];
          const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
          if (i < p) { sum += tr; if (i === p - 1) arr[i] = sum / p; }
          else arr[i] = (arr[i - 1] * (p - 1) + tr) / p;
        }
      }
      atrData = arr;
    }

    if (ind.st) {
      const p = 10, mult = 3;
      const val = new Array(n).fill(null), dir = new Array(n).fill(0);
      if (rn >= p) {
        let sum = 0, atr = 0, fu = 0, fl = 0, d = 1;
        for (let i = 0; i < rn; i++) {
          const [, , h, l, c] = DATA[i];
          const pc = i > 0 ? DATA[i - 1][4] : DATA[i][1];
          const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
          if (i < p) {
            sum += tr;
            if (i < p - 1) continue;
            atr = sum / p;
            const hl2 = (h + l) / 2;
            fu = hl2 + mult * atr; fl = hl2 - mult * atr;
            d = c >= fl ? 1 : -1;
          } else {
            atr = (atr * (p - 1) + tr) / p;
            const hl2 = (h + l) / 2;
            const bu = hl2 + mult * atr, bl = hl2 - mult * atr;
            const prevC = DATA[i - 1][4];
            fu = (bu < fu || prevC > fu) ? bu : fu;
            fl = (bl > fl || prevC < fl) ? bl : fl;
            if (d === -1 && c > fu) d = 1;
            else if (d === 1 && c < fl) d = -1;
          }
          dir[i] = d;
          val[i] = d === 1 ? fl : fu;
        }
      }
      stData = { val, dir };
    }

    if (ind.rsi || needStats) {
      const p = 14;
      const arr = new Array(n).fill(null);
      if (rn > p) {
        let avgG = 0, avgL = 0;
        for (let i = 1; i <= p; i++) {
          const diff = DATA[i][4] - DATA[i - 1][4];
          if (diff > 0) avgG += diff; else avgL -= diff;
        }
        avgG /= p; avgL /= p;
        arr[p] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
        for (let i = p + 1; i < n; i++) {
          const diff = DATA[i][4] - DATA[i - 1][4];
          avgG = (avgG * (p - 1) + (diff > 0 ? diff : 0)) / p;
          avgL = (avgL * (p - 1) + (diff < 0 ? -diff : 0)) / p;
          arr[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
        }
      }
      rsiData = arr;
    }

    if (ind.stoch) {
      const kp = 14, smooth = 3, dp = 3;
      const raw = new Array(n).fill(null);
      for (let i = kp - 1; i < rn; i++) {
        let hh = -Infinity, ll = Infinity;
        for (let j = i - kp + 1; j <= i; j++) {
          if (DATA[j][2] > hh) hh = DATA[j][2];
          if (DATA[j][3] < ll) ll = DATA[j][3];
        }
        raw[i] = hh === ll ? 50 : ((DATA[i][4] - ll) / (hh - ll)) * 100;
      }
      const smaArr = (src, len) => {
        const out = new Array(n).fill(null);
        for (let i = len - 1; i < n; i++) {
          let s = 0, ok = true;
          for (let j = i - len + 1; j <= i; j++) { if (src[j] === null) { ok = false; break; } s += src[j]; }
          if (ok) out[i] = s / len;
        }
        return out;
      };
      const kArr = smaArr(raw, smooth);
      stochData = { k: kArr, d: smaArr(kArr, dp) };
    }

    if (_updateStats) _updateStats();
  }

  function updateMacdLast() {
    if (REAL_N === 0) return;
    if (REAL_N <= MACD_SLOW + MACD_SIGNAL - 1) {
      recomputeMacd();
      return;
    }
    for (let i = REAL_N - 1; i < N; i++) {
      const c = DATA[i][4];
      const ef = c * MACD_K_FAST + macd.emaFast[i - 1] * (1 - MACD_K_FAST);
      const es = c * MACD_K_SLOW + macd.emaSlow[i - 1] * (1 - MACD_K_SLOW);
      const m = ef - es;
      const sg = m * MACD_K_SIG + macd.signal[i - 1] * (1 - MACD_K_SIG);
      macd.emaFast[i] = ef;
      macd.emaSlow[i] = es;
      macd.line[i] = m;
      macd.signal[i] = sg;
      macd.hist[i] = m - sg;
    }
    updateMacdCrossesLast();
    if (chartType === "ha" || ind.bb || ind.ema || ind.vwap || ind.st || ind.rsi || ind.stoch || ind.atr) {
      const now = Date.now();
      if (!updateMacdLast._t || now - updateMacdLast._t >= 250) {
        updateMacdLast._t = now;
        recomputeExtraIndicators();
      }
    }
  }

  function computeMacdArrays(closes, fast, slow, sigP) {
    const n = closes.length;
    const ef = new Array(n).fill(null);
    const es = new Array(n).fill(null);
    const line = new Array(n).fill(null);
    const sig = new Array(n).fill(null);
    const kf = 2 / (fast + 1);
    const ks = 2 / (slow + 1);
    const kg = 2 / (sigP + 1);
    if (n >= fast) {
      let s = 0;
      for (let i = 0; i < fast; i++) s += closes[i];
      ef[fast - 1] = s / fast;
      for (let i = fast; i < n; i++) ef[i] = closes[i] * kf + ef[i - 1] * (1 - kf);
    }
    if (n >= slow) {
      let s = 0;
      for (let i = 0; i < slow; i++) s += closes[i];
      es[slow - 1] = s / slow;
      line[slow - 1] = ef[slow - 1] - es[slow - 1];
      for (let i = slow; i < n; i++) {
        es[i] = closes[i] * ks + es[i - 1] * (1 - ks);
        line[i] = ef[i] - es[i];
      }
    }
    const s0 = slow + sigP - 2;
    if (n > s0) {
      let s = 0;
      for (let i = slow - 1; i <= s0; i++) s += line[i];
      sig[s0] = s / sigP;
      for (let i = s0 + 1; i < n; i++) sig[i] = line[i] * kg + sig[i - 1] * (1 - kg);
    }
    return { line, sig };
  }

  function recomputeSignals() {
    strategySignals = [];
    strategyStatus = "";
    if (timeframe !== "1D" || signalMode === "off" || REAL_N === 0) return;

    const n = REAL_N;
    const closes = new Array(n);
    const wkKeys = [];
    const wkCloses = [];
    const dayToWk = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      closes[i] = DATA[i][4];
      const mk = bucketKey(DATA[i][0], "1W");
      if (!wkKeys.length || wkKeys[wkKeys.length - 1] !== mk) {
        wkKeys.push(mk);
        wkCloses.push(closes[i]);
      } else {
        wkCloses[wkCloses.length - 1] = closes[i];
      }
      dayToWk[i] = wkKeys.length - 1;
    }

    const wMacd = computeMacdArrays(wkCloses, 12, 26, 9);
    const m12 = computeMacdArrays(closes, 12, 26, 9);
    const m5 = signalMode === "hybrid" ? computeMacdArrays(closes, 5, 13, 5) : null;

    let ma182 = null;
    if (signalMode === "hybrid" || signalMode === "s8c") {
      ma182 = new Array(n).fill(null);
      if (n >= 182) {
        const prefix = new Float64Array(n + 1);
        for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + closes[i];
        for (let i = 181; i < n; i++) ma182[i] = (prefix[i + 1] - prefix[i - 181]) / 182;
      }
    }

    let m12Bull = null;
    let m12Bear = null;
    if (signalMode === "r2" || signalMode === "dip") {
      m12Bull = new Uint8Array(n);
      m12Bear = new Uint8Array(n);
      let prev = 0;
      for (let i = 0; i < n; i++) {
        const fa = m12.line[i];
        const fb = m12.sig[i];
        if (fa === null || fb === null) continue;
        const d = fa - fb;
        const s = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (s !== 0 && prev !== 0 && s !== prev) {
          if (s > 0) m12Bull[i] = 1;
          else m12Bear[i] = 1;
        }
        if (s !== 0) prev = s;
      }
    }

    const todayIso = utcTodayIso();
    let cur = 0;
    let entryIdx = -1;
    let entryPrice = 0;

    for (let i = 0; i < n; i++) {
      const w = dayToWk[i];
      const isSun = new Date(tsFromDateIso(DATA[i][0]) * 1000).getUTCDay() === 0;
      const cw = isSun ? w : w - 1;
      const wl = cw >= 0 ? wMacd.line[cw] : null;
      const ws = cw >= 0 ? wMacd.sig[cw] : null;

      if (signalMode === "dip") {
        if (wl !== null && ws !== null && wl > 0 && ws > 0 && wl > ws && m12Bear[i]) {
          strategySignals.push({
            idx: i, kind: "dip", label: "DIP WATCH",
            price: closes[i], pnlPct: null, holdDays: null,
            live: i === n - 1 && DATA[i][0] === todayIso,
          });
        }
        continue;
      }

      let nxt = cur;
      if (signalMode === "hybrid") {
        if (wl !== null && ws !== null && ma182[i] !== null && m5.line[i] !== null && m5.sig[i] !== null) {
          const macroBull = wl > ws && closes[i] > ma182[i];
          nxt = (macroBull || m5.line[i] > m5.sig[i]) ? 1 : -1;
        }
      } else if (signalMode === "r2") {
        if (wl !== null && ws !== null) {
          if (wl > ws && m12Bear[i]) nxt = 1;
          else if (wl < ws && m12Bull[i]) nxt = -1;
        }
      } else if (signalMode === "s8c") {
        if (wl !== null && ws !== null && ma182[i] !== null && m12.line[i] !== null) {
          nxt = (wl > ws && closes[i] > ma182[i] && m12.line[i] > 0) ? 1 : 0;
        }
      }

      if (nxt !== cur) {
        const pnlPct = cur !== 0 && entryPrice > 0 ? cur * (closes[i] / entryPrice - 1) * 100 : null;
        const holdDays = cur !== 0 && entryIdx >= 0 ? i - entryIdx : null;
        const kind = nxt > 0 ? "long" : nxt < 0 ? "short" : "exit";
        const label = cur === 0
          ? (nxt > 0 ? "LONG" : "SHORT")
          : nxt === 0
            ? "EXIT \u2192 CASH"
            : (nxt > 0 ? "LONG (flip)" : "SHORT (flip)");
        strategySignals.push({
          idx: i, kind, label, price: closes[i], pnlPct, holdDays,
          prevDir: cur,
          live: i === n - 1 && DATA[i][0] === todayIso,
        });
        if (nxt !== 0) {
          entryIdx = i;
          entryPrice = closes[i];
        } else {
          entryIdx = -1;
          entryPrice = 0;
        }
        cur = nxt;
      }
    }

    if (signalMode === "dip") {
      strategyStatus = `${strategySignals.length} dip-watch alerts (1W Q1 + 1D MACD\u2193Sig)`;
    } else {
      const posName = cur > 0 ? "LONG" : cur < 0 ? "SHORT" : "CASH";
      const lastEv = strategySignals.length ? strategySignals[strategySignals.length - 1] : null;
      strategyStatus = lastEv
        ? `Current: ${posName} since ${DATA[lastEv.idx][0]} (${strategySignals.length} signals)`
        : `Current: ${posName}`;
    }
  }

  function setTimeframe(tf) {
    if (!TF_META[tf]) return;
    if (!isSpotSymbol() && isHourly(tf)) tf = "1D";
    const prevKind = TF_META[timeframe].kind;
    const nextKind = TF_META[tf].kind;

    if (prevKind === "hourly" && nextKind !== "hourly") {
      cancelHourlyFetch();
    }

    timeframe = tf;
    indicatorsDirty = false;
    setActiveData(tf);
    MIN_BARS = Math.max(1, Math.min(TF_META[tf].minBars, N || 1));
    recomputeMas();
    recomputeVolMa();
    recomputeMacd();
    recomputeSignals();
    hoverIdx = null;
    pendingZoomSpan = null;
    autoScale = true;

    const targetBars = preferredBarsFor(tf);
    if (nextKind === "hourly") {
      if (idlePrefetchTimer) { clearTimeout(idlePrefetchTimer); idlePrefetchTimer = null; }
      hourlyError = "";
      const replayHourlyOob = replayActive && replayCutoffTs !== null &&
        (replayCutoffHourly ? replayCutoffTs : (replayCutoffTs + DAY_SEC - 1)) < hourlyEarliestBound();
      if (!replayHourlyOob) {
        if (N < targetBars && !hourlyExhausted && (hourlyEarliestTs === null || hourlyEarliestTs > hourlyEarliestBound())) {
          pendingZoomSpan = targetBars;
        }
        showLastBars(targetBars);
        ensureHourlyRange(hourlyTargetTsForBars(targetBars));
      } else {
        showLastBars(targetBars);
      }
    } else {
      if (isSpotSymbol() && !dailyFullyLoaded && N < targetBars) {
        pendingZoomSpan = targetBars;
      }
      showLastBars(targetBars);
      if (isSpotSymbol() && !dailyFullyLoaded && !dailyAbort) {
        ensureDailyHistory(activeSymbol.id);
      }
    }

    if (dbVisPop && !dbVisPop.hidden) {
      dbVisPop.hidden = true;
      dbVisBtn.setAttribute("aria-expanded", "false");
    }
    if (openNoteId) {
      const nd = activeNoteDraw();
      if (!nd || !isDrawingVisibleOn(nd, tf)) closeNotePopover(true);
    }
    if (!jumpingToNote && pendingFocusNote && pendingFocusNote.tf !== tf) {
      pendingFocusNote = null;
    }
    if (_onNotesChanged) _onNotesChanged();
    if (selectedDrawId) {
      const selD = curDrawings().find((x) => x.id === selectedDrawId);
      if (!selD || !isDrawingVisibleOn(selD, tf)) selectedDrawId = null;
    }
    syncDrawBar();
    syncButtons();
    syncProjUi(true);
    refreshTitle(true);
    if (REAL_N === 0) {
      lastReadoutHtml = "";
      const emptyMsg = replayLoading
        ? "Loading blind replay\u2026"
        : (replayActive && replayCutoffTs !== null && isHourly(tf) && !hourlyAbort)
          ? "No hourly data for this replay date"
          : replayBlind
            ? "Loading hourly blind replay\u2026"
            : (!isSpotSymbol() ? "Unavailable" : `Loading ${activeSymbol.label} ${tf}\u2026`);
      readoutEl.innerHTML = `<span class="date">${emptyMsg}</span>`;
    } else {
      updateReadout(null);
      if (replayActive) {
        const lastLbl = formatBarLabel(DATA[REAL_N - 1], tf, true);
        if (rpDateEl) rpDateEl.textContent = lastLbl;
        if (rpBadgeEl && replayBlind) rpBadgeEl.textContent = `BLIND REPLAY \u00b7 ${lastLbl}`;
      }
      if (replayActive && !replayLoading) renderPaperPanel();
    }
  }

  function setScale(mode, persist = true) {
    scaleMode = mode;
    autoScale = true;
    if (persist) lsSet("tv.scaleMode", scaleMode);
    syncButtons();
    scheduleDraw();
  }

  function toggleMa() {
    if (!supportsMa()) return;
    let enabledChanged = false;
    if (showMa && MAS.some((m) => m.enabled)) {
      showMa = false;
    } else {
      showMa = true;
      if (MAS.every((m) => !m.enabled)) {
        for (const ma of MAS) ma.enabled = true;
        enabledChanged = true;
      }
    }
    lsSet("tv.showMa", showMa);
    if (enabledChanged) saveMaEnabled();
    if (_closeAllPopovers && maPop && !maPop.hidden) _closeAllPopovers();
    syncButtons();
    scheduleDraw();
  }

  function toggleMacd() {
    showMacd = !showMacd;
    lsSet("tv.showMacd", showMacd);
    if (_closeAllPopovers && maPop && !maPop.hidden) _closeAllPopovers();
    syncButtons();
    scheduleDraw();
  }

  function fmtDivAmt(amt, cur) {
    if (!Number.isFinite(amt)) return "";
    const pref = cur === "HKD" ? "HK$" : cur === "CNY" ? "\u00a5" : cur === "USD" ? "$" : (cur ? `${cur} ` : "");
    return `${pref}${Number(amt.toFixed(4))}`;
  }

  function syncAdjBtn() {
    if (!adjBtn) return;
    const sym = activeSymbol;
    if (replayBlind || !isDividendStock(sym)) {
      adjBtn.hidden = true;
      return;
    }
    adjBtn.hidden = false;
    adjBtn.classList.remove("active", "sb-locked", "sb-muted");
    adjBtn.removeAttribute("aria-disabled");
    if (isQqSymbol(sym)) {
      adjBtn.classList.add("active", "sb-locked");
      adjBtn.setAttribute("aria-pressed", "true");
      adjBtn.setAttribute("aria-disabled", "true");
      adjBtn.title = "Daily prices are already dividend-adjusted by Tencent (qfq)";
      return;
    }
    const st = activeState;
    const divs = st && Array.isArray(st.dividends) ? st.dividends : null;
    const status = st ? st.divStatus : "idle";
    const cur = (st && st.divCurrency) || sym.currency || "";
    const on = Boolean(adjDiv);
    adjBtn.classList.toggle("active", on && status !== "error");
    adjBtn.setAttribute("aria-pressed", String(on));
    if (status === "error" && (!divs || !divs.length)) {
      adjBtn.classList.add("sb-muted");
      adjBtn.title = "Dividend history unavailable \u00b7 Click to retry";
    } else if (status === "loading" && !divs) {
      adjBtn.title = on ? "Dividend-adjusted prices \u00b7 Loading dividend history\u2026" : "Unadjusted prices \u00b7 Click to adjust for dividends";
    } else if (divs && divs.length > 0) {
      const cutoff = DAILY.length ? DAILY[DAILY.length - 1][0] : utcTodayIso();
      let appliedCnt = 0;
      let lastApplied = null;
      let nextPending = null;
      for (let i = 0; i < divs.length; i++) {
        if (divs[i][0] <= cutoff) { appliedCnt++; lastApplied = divs[i]; }
        else if (!nextPending) nextPending = divs[i];
      }
      const parts = [];
      if (lastApplied) parts.push(`${appliedCnt} dividend${appliedCnt === 1 ? "" : "s"} \u00b7 last ${lastApplied[0]}: ${fmtDivAmt(lastApplied[1], cur)}`);
      else parts.push("no past dividends");
      if (nextPending) parts.push(`next ${nextPending[0]}: ${fmtDivAmt(nextPending[1], cur)}`);
      const note = parts.join(" \u00b7 ");
      adjBtn.title = on
        ? `Dividend-adjusted prices (${note}) \u00b7 Refreshed daily \u00b7 Click for unadjusted`
        : `Unadjusted prices (${note}) \u00b7 Click to adjust for dividends`;
    } else if (divs && divs.length === 0) {
      adjBtn.title = on ? "Dividend-adjusted (no cash dividends on record) \u00b7 Click to toggle" : "Unadjusted prices (no cash dividends on record) \u00b7 Click to toggle";
    } else {
      adjBtn.title = on ? "Dividend-adjusted prices \u00b7 Click for unadjusted" : "Unadjusted prices \u00b7 Click to adjust for dividends";
    }
  }

  function applyAdjDivState() {
    autoScale = true;
    if (adjDiv && activeSymbol && needsDivAdjust(activeSymbol)) {
      ensureDividends(activeSymbol.id);
      if (isHourly(timeframe) && !dailyFullyLoaded && !dailyAbort) {
        ensureDailyHistory(activeSymbol.id);
      }
    }
    if (REAL_N > 0 || DAILY.length > 0 || HOURLY.length > 0) {
      rebuildTimeframe();
    }
    syncButtons();
    scheduleDraw();
  }

  function toggleAdjDiv() {
    const sym = activeSymbol;
    if (!isDividendStock(sym)) return;
    if (isQqSymbol(sym)) {
      if (typeof showToast === "function") showToast("CN daily prices are already dividend-adjusted (Tencent qfq)");
      return;
    }
    if (adjDiv && activeState && activeState.divStatus === "error" && (!activeState.dividends || !activeState.dividends.length)) {
      ensureDividends(sym.id, true);
      syncAdjBtn();
      return;
    }
    adjDiv = !adjDiv;
    lsSet("tv.adjDiv", adjDiv);
    applyAdjDivState();
  }

  function syncButtons() {
    const spot = isSpotSymbol();
    for (const b of tfBtns) {
      b.classList.toggle("active", b.dataset.tf === timeframe);
      const dis = !spot && isHourly(b.dataset.tf);
      b.disabled = dis;
      b.title = dis ? "Hourly history is unavailable for crypto market-cap indices" : (b.dataset.baseTitle || b.title);
    }
    for (const b of scaleBtns) b.classList.toggle("active", b.dataset.scale === scaleMode);
    const periods = getMaPeriods(timeframe);
    const maAvail = Boolean(periods);
    const maActive = maAvail && showMa && MAS.some((m) => m.enabled);
    maBtn.disabled = !maAvail;
    maBtn.classList.toggle("active", maActive);
    maBtn.setAttribute("aria-pressed", String(maActive));
    if (maCfgBtn) {
      const maCust = maAvail && isMaTfCustom(timeframe);
      maCfgBtn.disabled = !maAvail;
      maCfgBtn.classList.toggle("active", maActive);
      maCfgBtn.classList.toggle("custom", maCust);
      maCfgBtn.title = maCust ? `Configure MA periods (${timeframe} customized)` : "Configure MA periods";
    }
    if (maAvail) {
      const meta = TF_META[timeframe];
      const periodList = periods.join(", ");
      const unitLabel = meta.step === 1 ? `-${meta.unit}` : ` ${timeframe}-bar`;
      maBtn.title = `${maActive ? "Hide" : "Show"} all moving averages (${periodList}${unitLabel} SMA)`;
      for (let k = 0; k < MAS.length; k++) {
        const ma = MAS[k];
        const p = periods[k];
        ma.period = p;
        if (ma.lblEl) ma.lblEl.textContent = `${ma.name}(${p})`;
        if (!ma.btn) continue;
        ma.btn.title = meta.step === 1
          ? `Toggle ${ma.name} (${p}-${meta.unit} SMA)`
          : `Toggle ${ma.name} (${p}-bar SMA \u00b7 ${fmtUsd0.format(p * meta.step)} ${meta.unit}s)`;
      }
    } else {
      maBtn.title = "Moving averages unavailable";
    }
    macdBtn.classList.toggle("active", showMacd);
    macdBtn.setAttribute("aria-pressed", String(showMacd));
    if (autoBtn) autoBtn.classList.toggle("active", autoScale);
    syncAdjBtn();
    if (fxBtn) {
      const anyExtra = ind.bb || ind.ema || ind.vwap || ind.st || ind.rsi || ind.stoch || ind.atr;
      fxBtn.classList.toggle("active", anyExtra);
    }
    const sigAvail = timeframe === "1D";
    sigSelect.disabled = !sigAvail;
    sigSelect.value = signalMode;
    sigSelect.classList.toggle("active", sigAvail && signalMode !== "off");
    sigSelect.title = !sigAvail
      ? "Strategy signal markers (1D timeframe only)"
      : signalMode === "off"
        ? "Show daily-close strategy buy/sell markers"
        : strategyStatus || "Strategy signal markers";
  }

  function clampView(start, end) {
    let span = end - start;
    const maxSpan = maxViewSpan();
    if (span < MIN_BARS) {
      const mid = (start + end) / 2;
      start = mid - MIN_BARS / 2;
      end = mid + MIN_BARS / 2;
      span = MIN_BARS;
    }
    if (span >= maxSpan) {
      return [0, maxSpan];
    }
    const maxEnd = N + Math.max(0.5, span * 0.015);
    if (start < 0) {
      end -= start;
      start = 0;
    }
    if (end > maxEnd) {
      start -= (end - maxEnd);
      end = maxEnd;
    }
    return [Math.max(0, start), Math.min(maxEnd, end)];
  }

  let lastReadoutHtml = "";
  let readoutProbeEl = null;
  let readoutMinKey = "";
  let readoutMinRealN = -1;
  let readoutMinPx = 0;
  let readoutProbeChars = 0;

  function buildReadoutHtml(label, oStr, hStr, lStr, cStr, cls, chgCls, diffStr, pctStr, volText) {
    return (
      `<span class="date">${label}</span>` +
      `<span class="kv"><span class="k">O</span><span class="${cls}">${oStr}</span></span>` +
      `<span class="kv"><span class="k">H</span><span class="${cls}">${hStr}</span></span>` +
      `<span class="kv"><span class="k">L</span><span class="${cls}">${lStr}</span></span>` +
      `<span class="kv"><span class="k">C</span><span class="${cls}">${cStr}</span></span>` +
      `<span class="kv ${chgCls}">${diffStr} (${pctStr})</span>` +
      `<span class="kv"><span class="k">Vol</span><span>${volText}</span></span>`
    );
  }

  function measureReadoutHtml(html) {
    if (!readoutProbeEl) {
      readoutProbeEl = document.createElement("div");
      readoutProbeEl.className = "readout";
      readoutProbeEl.setAttribute("aria-hidden", "true");
      readoutProbeEl.style.cssText = "position:fixed;top:-9999px;left:0;visibility:hidden;pointer-events:none;flex-wrap:nowrap;white-space:nowrap;min-width:0;width:max-content;";
      document.body.appendChild(readoutProbeEl);
    }
    readoutProbeEl.innerHTML = html;
    return Math.ceil(readoutProbeEl.getBoundingClientRect().width);
  }

  function updateReadoutMinWidth(tf = timeframe) {
    const key = `${activeSymbol.id}|${tf}|${replayBlind ? 1 : 0}`;
    if (key !== readoutMinKey) {
      readoutMinKey = key;
      readoutMinRealN = -1;
      readoutMinPx = 0;
      readoutProbeChars = 0;
    }
    if (REAL_N === 0) {
      readoutEl.style.minWidth = "";
      readoutMinRealN = 0;
      return;
    }
    if (REAL_N === readoutMinRealN) return;
    readoutMinRealN = REAL_N;
    const meta = TF_META[tf];
    const checkCrossYear = meta.kind !== "hourly" && ((meta.unit === "day" && meta.step > 1) || meta.unit === "week" || (meta.unit === "month" && meta.step > 1));
    let maxP = 0, minP = Infinity, maxD = 0, maxPct = 10, maxV = 0, maxSubMilV = 0, hasCrossYear = false;
    for (let i = 0; i < REAL_N; i++) {
      const b = DATA[i];
      if (b[2] > maxP) maxP = b[2];
      if (b[3] > 0 && b[3] < minP) minP = b[3];
      const prev = i > 0 ? DATA[i - 1][4] : b[1];
      const d = Math.abs(b[4] - prev);
      if (d > maxD) maxD = d;
      if (prev > 0) {
        const pc = (d / prev) * 100;
        if (pc > maxPct) maxPct = pc;
      }
      const v = b[5];
      if (v > maxV) maxV = v;
      if (v < 1e6 && v > maxSubMilV) maxSubMilV = v;
      if (checkCrossYear && !hasCrossYear && typeof b[6] === "string" && typeof b[7] === "string" && b[6].slice(0, 4) !== b[7].slice(0, 4)) hasCrossYear = true;
    }
    let sampleLbl = formatBarLabel(DATA[REAL_N - 1], tf, false);
    if (replayBlind) {
      if (meta.kind === "hourly") sampleLbl = "Thu 28/Dec 23:59";
      else if (meta.unit === "day" && meta.step === 1) sampleLbl = "Thu 28/Dec";
      else sampleLbl = "Thu 28/Dec \u2013 Thu 28/Dec";
    } else if (meta.kind === "hourly") sampleLbl = "2026-12-18 23:59";
    else if (meta.unit === "day" && meta.step === 1) sampleLbl = "2026-12-18";
    else if (meta.unit === "day" || meta.unit === "week") sampleLbl = hasCrossYear ? "2026-12-28 \u2013 2027-01-03" : "2026-12-14 \u2013 12-20";
    else if (meta.unit === "month") sampleLbl = meta.step === 1 ? "2026-12" : hasCrossYear ? "2026-10-01 \u2013 2027-03-31" : "2026-01-01 \u2013 06-30";
    else sampleLbl = "2026";
    const pickLongest = (a, b) => (b.length > a.length ? b : a);
    let pStr = fmtPrice(maxP, maxP);
    let diffStr = fmtPriceSigned(-maxD, maxP);
    if (Number.isFinite(minP) && minP < maxP) {
      pStr = pickLongest(pStr, fmtPrice(minP, minP));
      diffStr = pickLongest(diffStr, fmtPriceSigned(-minP, minP));
      if (activeSymbol.kind === "mcap" && minP < 1e12 && maxP >= 1e12) {
        pStr = pickLongest(pStr, fmtPrice(999.99e9, 999.99e9));
        diffStr = pickLongest(diffStr, fmtPriceSigned(-999.99e9, 999.99e9));
      }
      if (minP < 1 && maxP >= 1) {
        pStr = pickLongest(pStr, fmtPrice(0.9999, 0.9999));
      }
    }
    const pctStr = fmtPctChange(-maxPct);
    const volText = hasVolume()
      ? pickLongest(fmtVol(maxV, true), fmtVol(maxSubMilV, true))
      : "\u2014";
    const html = buildReadoutHtml(sampleLbl, pStr, pStr, pStr, pStr, "down", "down", diffStr, pctStr, volText);
    const measured = measureReadoutHtml(html);
    if (measured > readoutMinPx) {
      readoutMinPx = measured;
      readoutProbeChars = sampleLbl.length + pStr.length * 4 + diffStr.length + pctStr.length + volText.length;
      readoutEl.style.minWidth = `min(${readoutMinPx}px, 100%)`;
    }
  }

  function updateReadout(idx) {
    if (REAL_N === 0) return;
    const i = idx == null ? REAL_N - 1 : Math.max(0, Math.min(N - 1, idx));
    const isEst = i >= REAL_N;
    const bar = DATA[i];
    let [, o, h, l, c, v] = bar;
    const label = formatBarLabel(bar, timeframe, false);
    // displayedActiveQuote tracks the 1D daily quote (shared with tab title & watchlist),
    // so only apply it to the 1D last bar; other timeframes show their own bar's OHLC and change.
    const q = timeframe === "1D" && !replayActive && !isEst && i === REAL_N - 1 && displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id
      ? displayedActiveQuote
      : null;
    let prevClose, diff, pct;
    if (q) {
      if (Number.isFinite(q.price) && q.price > 0) {
        c = q.price;
        if (c > h) h = c;
        if (c < l) l = c;
      }
      prevClose = q.prevClose;
      diff = q.diff;
      pct = q.pct;
    } else {
      prevClose = i > 0 ? DATA[i - 1][4] : o;
      diff = c - prevClose;
      pct = prevClose > 0 ? (diff / prevClose) * 100 : 0;
    }
    const cls = isEst ? (Math.abs(c - o) < 1e-14 ? "" : c > o ? "up" : "down") : c >= o ? "up" : "down";
    const chgCls = isEst ? pctChangeClass(pct, "est-muted") : pctChangeClass(pct);
    const pctStr = fmtPctChange(pct);
    const ref = Math.max(Math.abs(o), Math.abs(h), Math.abs(l), Math.abs(c), Math.abs(Number.isFinite(prevClose) ? prevClose : 0));
    const oStr = fmtPrice(o, ref);
    const hStr = fmtPrice(h, ref);
    const lStr = fmtPrice(l, ref);
    const cStr = fmtPrice(c, ref);
    const volText = isEst ? "\u2014" : fmtVol(v, true);
    const diffStr = fmtPriceSigned(diff, ref);
    const html = buildReadoutHtml(label, oStr, hStr, lStr, cStr, cls, chgCls, diffStr, pctStr, volText);
    if (html !== lastReadoutHtml) {
      lastReadoutHtml = html;
      readoutEl.innerHTML = html;
      const chars = label.length + oStr.length + hStr.length + lStr.length + cStr.length + diffStr.length + pctStr.length + volText.length;
      if (chars > readoutProbeChars) {
        const measured = measureReadoutHtml(html);
        if (measured > readoutMinPx) {
          readoutMinPx = measured;
          readoutProbeChars = chars;
          readoutEl.style.minWidth = `min(${readoutMinPx}px, 100%)`;
        }
      }
    }
  }

  function layout() {
    const plotW = Math.max(40, width - RIGHT_AXIS_W);
    const totalH = Math.max(140, height - TOP_PAD - BOTTOM_AXIS_H);
    const defs = [];
    const showVolPane = canShowVolumePane();
    const onlyVol = showVolPane && !showMacd && !ind.rsi && !ind.stoch && !ind.atr;
    if (showMacd) defs.push({ id: "macd", frac: paneFracs.macd, min: 48 });
    if (showVolPane) defs.push({ id: "vol", frac: onlyVol ? Math.max(paneFracs.vol, VOL_FRAC) : paneFracs.vol, min: 32 });
    if (ind.rsi) defs.push({ id: "rsi", frac: paneFracs.rsi, min: 44 });
    if (ind.stoch) defs.push({ id: "stoch", frac: paneFracs.stoch, min: 44 });
    if (ind.atr) defs.push({ id: "atr", frac: paneFracs.atr, min: 44 });

    const gaps = defs.length * PANE_GAP;
    const avail = Math.max(80, totalH - gaps);
    const minPriceH = Math.max(70, Math.round(avail * 0.30));
    let subSum = defs.reduce((a, d) => a + d.frac, 0);
    const maxSubFrac = 1 - minPriceH / avail;
    const scale = subSum > maxSubFrac && subSum > 0 ? maxSubFrac / subSum : 1;

    let usedSub = 0;
    const subHeights = {};
    for (const d of defs) {
      const h = Math.max(d.min, Math.round(avail * d.frac * scale));
      subHeights[d.id] = h;
      usedSub += h;
    }
    const priceH = Math.max(60, avail - usedSub);
    const priceTop = TOP_PAD;
    const priceBottom = priceTop + priceH;

    let curY = priceBottom;
    let prevId = "price";
    const dividers = [];
    const subPanes = [];
    const box = {
      vol: { top: priceBottom, h: 0, bottom: priceBottom },
      macd: { top: priceBottom, h: 0, bottom: priceBottom },
      rsi: { top: priceBottom, h: 0, bottom: priceBottom },
      stoch: { top: priceBottom, h: 0, bottom: priceBottom },
      atr: { top: priceBottom, h: 0, bottom: priceBottom },
    };
    for (const d of defs) {
      const h = subHeights[d.id];
      dividers.push({ y: curY + PANE_GAP / 2, above: prevId, below: d.id });
      const top = curY + PANE_GAP;
      const bottom = top + h;
      box[d.id] = { top, h, bottom };
      subPanes.push({ id: d.id, top, h, bottom });
      curY = bottom;
      prevId = d.id;
    }
    return {
      plotX: 0,
      plotW,
      avail,
      priceTop,
      priceH,
      priceBottom,
      volTop: box.vol.top,
      volH: box.vol.h,
      volBottom: box.vol.bottom,
      macdTop: box.macd.top,
      macdH: box.macd.h,
      macdBottom: box.macd.bottom,
      rsiTop: box.rsi.top,
      rsiH: box.rsi.h,
      rsiBottom: box.rsi.bottom,
      stochTop: box.stoch.top,
      stochH: box.stoch.h,
      stochBottom: box.stoch.bottom,
      atrTop: box.atr.top,
      atrH: box.atr.h,
      atrBottom: box.atr.bottom,
      dividers,
      subPanes,
      axisX: plotW,
      axisY: curY,
    };
  }

  function niceLinearTicks(minVal, maxVal, targetCount) {
    const span = maxVal - minVal;
    if (!(span > 0)) return [minVal];
    const rough = span / Math.max(2, targetCount);
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / mag;
    let step;
    if (norm <= 1.2) step = 1 * mag;
    else if (norm <= 2.2) step = 2 * mag;
    else if (norm <= 2.8) step = 2.5 * mag;
    else if (norm <= 5.5) step = 5 * mag;
    else step = 10 * mag;

    const first = Math.ceil(minVal / step) * step;
    const ticks = [];
    for (let t = first; t <= maxVal + step * 1e-6; t += step) {
      ticks.push(Number(t.toPrecision(10)));
    }
    return ticks;
  }

  function niceLogTicks(minVal, maxVal, priceH) {
    const loExp = Math.floor(Math.log10(minVal));
    const hiExp = Math.ceil(Math.log10(maxVal));
    const decades = Math.log10(maxVal / minVal);
    let mults;
    if (decades > 2.2) mults = [1, 2, 5];
    else if (decades > 1.0) mults = [1, 1.5, 2, 3, 5, 7];
    else return niceLinearTicks(minVal, maxVal, Math.floor(priceH / 52));

    const ticks = [];
    for (let e = loExp; e <= hiExp; e++) {
      const base = Math.pow(10, e);
      for (const m of mults) {
        const v = m * base;
        if (v >= minVal && v <= maxVal) ticks.push(Number(v.toPrecision(6)));
      }
    }
    // Filter out ticks that would sit too close vertically.
    const logMin = Math.log10(minVal);
    const logMax = Math.log10(maxVal);
    const kept = [];
    let lastY = Infinity;
    for (const v of ticks) {
      const y = priceH - ((Math.log10(v) - logMin) / (logMax - logMin)) * priceH;
      if (lastY - y >= 26) {
        kept.push(v);
        lastY = y;
      }
    }
    return kept;
  }

  function computePriceBounds(i0, i1) {
    let lo = Infinity;
    let hi = -Infinity;
    let hasClippedOutlier = false;

    for (let i = i0; i <= i1; i++) {
      const [, o, h, l, c] = DATA[i];
      const bodyLo = Math.min(o, c);
      const bodyHi = Math.max(o, c);
      // Ignore extreme single-day glitch wicks (e.g. Coinbase's 2017-04-15 $0.06 low)
      // when auto-scaling the Y axis so the rest of the chart stays readable.
      const lowOutlier = l < bodyLo * 0.2;
      const highOutlier = h > bodyHi * 5.0;
      const effLo = lowOutlier ? bodyLo : l;
      const effHi = highOutlier ? bodyHi : h;
      if (lowOutlier || highOutlier) hasClippedOutlier = true;
      if (effLo < lo) lo = effLo;
      if (effHi > hi) hi = effHi;
    }

    if (!isFinite(lo) || !isFinite(hi)) return { lo: 0, hi: 1, hasClippedOutlier: false };

    if (scaleMode === "log") {
      const safeLo = Math.max(lo, 1e-12);
      const safeHi = Math.max(hi, safeLo * 1.01);
      const logLo = Math.log10(safeLo);
      const logHi = Math.log10(safeHi);
      const pad = Math.max(0.02, (logHi - logLo) * 0.08);
      return {
        lo: Math.pow(10, logLo - pad),
        hi: Math.pow(10, logHi + pad),
        hasClippedOutlier,
      };
    }

    const span = hi - lo || hi * 0.05 || 1;
    const pad = span * 0.07;
    return { lo: Math.max(0, lo - pad), hi: hi + pad, hasClippedOutlier };
  }

  function drawPill(x, y, w, h, text, bg, fg) {
    ctx.fillStyle = bg;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    ctx.fillStyle = fg;
    ctx.textBaseline = "middle";
    ctx.fillText(text, Math.round(x + w / 2), Math.round(y + h / 2) + 0.5);
  }

  function activeLoadState() {
    if (isHourly(timeframe)) return { err: hourlyError, prog: hourlyProgress };
    return { err: dailyError, prog: dailyProgress };
  }

  function updateOverlay() {
    if (replayLoading) {
      overlayEl.classList.add("visible");
      overlayTextEl.textContent = replayBlind ? "Loading blind replay\u2026" : `Loading random replay (${activeSymbol.label})\u2026`;
      overlayRetryBtn.hidden = true;
      return;
    }
    if (N > 0) {
      overlayEl.classList.remove("visible");
      return;
    }
    overlayEl.classList.add("visible");
    if (replayActive && replayCutoffTs !== null && isHourly(timeframe)) {
      overlayTextEl.textContent = hourlyAbort
        ? (replayBlind ? "Loading hourly blind replay\u2026" : (hourlyProgress || `Loading ${activeSymbol.label} ${timeframe} candles\u2026`))
        : "Hourly data unavailable for this replay date \u2014 switch to 1D or higher";
      overlayRetryBtn.hidden = true;
      return;
    }
    if (replayBlind) {
      overlayTextEl.textContent = "Loading blind replay\u2026";
      overlayRetryBtn.hidden = true;
      return;
    }
    if (!isSpotSymbol()) {
      overlayTextEl.textContent = `No embedded data for ${activeSymbol.label} \u2014 run update_crypto_data.py and build_market_charts.py.`;
      overlayRetryBtn.hidden = true;
      return;
    }
    const { err, prog } = activeLoadState();
    if (err) {
      overlayTextEl.textContent = err;
      overlayRetryBtn.hidden = false;
    } else {
      overlayTextEl.textContent = prog || `Loading ${activeSymbol.label} ${timeframe} candles from ${activeSymbol.source}\u2026`;
      overlayRetryBtn.hidden = true;
    }
  }

  function getProjWavePivotGeom(dc) {
    if (!dc || REAL_N <= 0 || REAL_N >= N || !projEnabled || projWave === DEFAULT_PROJ_WAVE) return null;
    if (replayActive && replayCutoffTs !== null) return null;
    const eff = projForTf(timeframe);
    if (!eff.pivots || Math.abs(eff.pct) < 1e-12 || eff.target === null) return null;
    const basePrice = DATA[REAL_N - 1][4];
    if (!Number.isFinite(basePrice) || basePrice <= 0 || !Number.isFinite(eff.target) || eff.target <= 0) return null;
    const logRatio = Math.log(eff.target / basePrice);
    if (!Number.isFinite(logRatio) || Math.abs(logRatio) < 1e-12) return null;
    const dir = eff.pct > 0 ? 1 : -1;
    const L = dc.L;
    const m = eff.pivots.length;
    const pts = [];
    for (let i = 0; i < m; i++) {
      const pv = eff.pivots[i];
      const idx = REAL_N - 1 + pv.k;
      const inData = idx >= REAL_N && idx < N;
      const price = inData ? DATA[idx][4] : basePrice * Math.exp(Math.max(-20, Math.min(20, logRatio * pv.p)));
      const x = dc.idxToX(idx);
      const y = dc.priceToY(price);
      const above = dir > 0 ? pv.isPeak : !pv.isPeak;
      const lblY = Math.max(L.priceTop + 10, Math.min(L.priceBottom - 10, y + (above ? -13 : 13)));
      const adjustable = i < m - 1 && inData;
      pts.push({ pi: i, pv, idx, k: pv.k, u: pv.u, p: pv.p, label: pv.label, isPeak: pv.isPeak, above, inData, price, x, y, lblY, adjustable });
    }
    return { eff, basePrice, target: eff.target, logRatio, dir, pts };
  }

  function hitTestProjWavePivot(x, y, dc) {
    if (!dc || activeTool !== "select") return -1;
    const L = dc.L;
    if (x < 0 || x > L.plotW || y < L.priceTop - 8 || y > L.priceBottom + 8) return -1;
    const g = getProjWavePivotGeom(dc);
    if (!g) return -1;
    let bestPi = -1;
    let bestD = 13;
    for (const pt of g.pts) {
      if (!pt.adjustable) continue;
      if (pt.x < -12 || pt.x > L.plotW + 12) continue;
      const dHandle = Math.hypot(x - pt.x, y - pt.y);
      const dLabel = Math.hypot(x - pt.x, y - pt.lblY);
      const d = Math.min(dHandle, dLabel);
      if (d <= bestD) {
        bestD = d;
        bestPi = pt.pi;
      }
    }
    return bestPi;
  }

  function draw() {
    rafId = 0;
    if (width <= 0 || height <= 0) return;

    updateOverlay();
    if (N === 0) {
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, width, height);
      const { err } = activeLoadState();
      lastReadoutHtml = "";
      const emptyMsg = replayLoading
        ? "Loading blind replay\u2026"
        : (replayActive && replayCutoffTs !== null && isHourly(timeframe) && !hourlyAbort)
          ? "No hourly data for this replay date"
          : replayBlind
            ? "Loading hourly blind replay\u2026"
            : (!isSpotSymbol() || err ? "Unavailable" : `Loading ${activeSymbol.label} ${timeframe}\u2026`);
      readoutEl.innerHTML = `<span class="date">${emptyMsg}</span>`;
      updateMaLegend(null);
      return;
    }

    const L = layout();
    const span = viewEnd - viewStart;
    const barW = L.plotW / span;
    const i0 = Math.max(0, Math.floor(viewStart) - 1);
    const i1 = Math.min(N - 1, Math.ceil(viewEnd));

    const vis0 = Math.max(0, Math.floor(viewStart));
    const vis1 = Math.min(N - 1, Math.ceil(viewEnd) - 1);
    const pctBase = DATA[Math.min(vis0, REAL_N - 1)][4] || 1;
    let bounds = (dragMode === "proj_pivot" && dragProjPivot && dragProjPivot.bounds)
      ? dragProjPivot.bounds
      : computePriceBounds(vis0, vis1);

    // Resolve aligned compare series values (as normalized ratios relative to vis0)
    const alignedCompares = [];
    if (!replayBlind && compareList.length > 0 && scaleMode === "pct") {
      const hourlyTf = isHourly(timeframe);
      for (const cmp of compareList) {
        const src = hourlyTf ? cmp.hourly : cmp.daily;
        if (!src || !src.length) continue;
        const map = cmp._mapTf === timeframe && cmp._mapLen === src.length ? cmp._map : null;
        let lookup = map;
        let resampled = cmp._res;
        if (!lookup) {
          resampled = hourlyTf ? resampleHourly(src, timeframe) : resampleDaily(src, timeframe);
          lookup = new Map();
          for (let k = 0; k < resampled.length; k++) lookup.set(hourlyTf ? resampled[k][8] : resampled[k][0], resampled[k][4]);
          cmp._map = lookup; cmp._res = resampled; cmp._mapTf = timeframe; cmp._mapLen = src.length;
        }
        // Binary search helper for forward-fill (e.g., comparing stock vs 24/7 crypto)
        const findVal = (key, ts) => {
          const exact = lookup.get(key);
          if (exact !== undefined) return exact;
          let lo = 0, hi = resampled.length - 1, ans = null;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (resampled[mid][8] <= ts) { ans = resampled[mid][4]; lo = mid + 1; }
            else hi = mid - 1;
          }
          return ans;
        };
        let cBase = null;
        for (let i = vis0; i <= vis1 && i < REAL_N; i++) {
          const v = findVal(hourlyTf ? DATA[i][8] : DATA[i][0], DATA[i][8]);
          if (v !== null && v > 0) { cBase = v; break; }
        }
        if (!cBase) continue;
        const pts = new Array(i1 - i0 + 1).fill(null);
        let cLo = Infinity, cHi = -Infinity, lastRatio = null;
        for (let i = i0; i <= i1 && i < REAL_N; i++) {
          const v = findVal(hourlyTf ? DATA[i][8] : DATA[i][0], DATA[i][8]);
          if (v !== null && v > 0) {
            const r = v / cBase;
            pts[i - i0] = r;
            if (i >= vis0 && i <= vis1) {
              if (r < cLo) cLo = r;
              if (r > cHi) cHi = r;
            }
            lastRatio = r;
          }
        }
        if (isFinite(cLo) && isFinite(cHi)) {
          const pLo = pctBase * cLo;
          const pHi = pctBase * cHi;
          const pad = (pHi - pLo || pctBase * 0.02) * 0.07;
          if (pLo - pad < bounds.lo) bounds.lo = pLo - pad;
          if (pHi + pad > bounds.hi) bounds.hi = pHi + pad;
          alignedCompares.push({ cmp, pts, i0, lastRatio });
        }
      }
    }

    if (!autoScale && isFinite(manualLo) && isFinite(manualHi) && manualHi > manualLo) {
      bounds = { lo: scaleMode === "log" ? Math.max(manualLo, 1e-12) : manualLo, hi: manualHi, hasClippedOutlier: false };
    }
    const logLo = scaleMode === "log" ? Math.log10(Math.max(bounds.lo, 1e-12)) : 0;
    const logSpan = scaleMode === "log" ? Math.max(1e-6, Math.log10(Math.max(bounds.hi, 1e-11)) - logLo) : 1;

    const priceToY = (p) => {
      if (scaleMode === "log") {
        const clamped = Math.max(p, 1e-12);
        return L.priceBottom - ((Math.log10(clamped) - logLo) / logSpan) * L.priceH;
      }
      return L.priceBottom - ((p - bounds.lo) / (bounds.hi - bounds.lo)) * L.priceH;
    };

    const yToPrice = (y) => {
      const frac = (L.priceBottom - y) / L.priceH;
      if (scaleMode === "log") return Math.pow(10, logLo + frac * logSpan);
      return bounds.lo + frac * (bounds.hi - bounds.lo);
    };

    const volLegendH = 14;
    const volPlotTop = L.volTop + volLegendH;
    const volPlotH = Math.max(18, L.volBottom - volPlotTop);
    let maxVol = 0;
    if (L.volH > 0) {
      for (let i = i0; i <= i1; i++) {
        if (DATA[i][5] > maxVol) maxVol = DATA[i][5];
        if (volMa[i] !== null && volMa[i] > maxVol) maxVol = volMa[i];
      }
    }
    maxVol = maxVol > 0 ? maxVol * 1.1 : 1;
    const volToY = (v) => L.volBottom - (v / maxVol) * volPlotH;
    const yToVol = (y) => ((L.volBottom - y) / volPlotH) * maxVol;
    const idxToX = (idx) => (idx + 0.5 - viewStart) * barW;
    const xToFracIdx = (x) => viewStart + (x / L.plotW) * span - 0.5;
    const panes = {
      price: { id: "price", top: L.priceTop, bottom: L.priceBottom, h: L.priceH, toY: priceToY, fromY: yToPrice },
    };
    if (L.volH > 0) {
      panes.vol = { id: "vol", top: L.volTop, bottom: L.volBottom, h: L.volH, plotTop: volPlotTop, toY: volToY, fromY: yToVol };
    }
    lastDrawCtx = { L, bounds, pctBase, logLo, logSpan, priceToY, yToPrice, idxToX, xToFracIdx, barW, span, panes };

    // Clear canvas
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle shaded region & dashed divider for estimated future candles
    if (REAL_N > 0 && N > REAL_N) {
      const fx = (REAL_N - viewStart) * barW;
      const fx0 = Math.max(0, fx);
      const fx1 = Math.min(L.plotW, (N - viewStart) * barW);
      if (fx1 > fx0) {
        ctx.fillStyle = COLORS.estBg;
        ctx.fillRect(fx0, L.priceTop, fx1 - fx0, L.priceH);
        for (const sp of L.subPanes) ctx.fillRect(fx0, sp.top, fx1 - fx0, sp.h);
      }
      if (fx >= 0 && fx <= L.plotW) {
        const px = Math.floor(fx) + 0.5;
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = COLORS.estDivider;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, L.priceTop);
        ctx.lineTo(px, L.priceBottom);
        for (const sp of L.subPanes) {
          ctx.moveTo(px, sp.top);
          ctx.lineTo(px, sp.bottom);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Subtle dividers between panes
    ctx.strokeStyle = COLORS.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const d of L.dividers) {
      const dy = Math.floor(d.y) + 0.5;
      ctx.moveTo(0, dy);
      ctx.lineTo(width, dy);
    }
    ctx.stroke();

    // Right axis border & bottom axis border
    ctx.beginPath();
    ctx.moveTo(Math.floor(L.axisX) + 0.5, 0);
    ctx.lineTo(Math.floor(L.axisX) + 0.5, L.axisY);
    ctx.moveTo(0, Math.floor(L.axisY) + 0.5);
    ctx.lineTo(width, Math.floor(L.axisY) + 0.5);
    ctx.stroke();

    // Horizontal price grid + labels
    const priceSpan = bounds.hi - bounds.lo;
    const isPct = scaleMode === "pct";
    const fmtPctTick = (pct) => {
      const clean = Math.abs(pct) < 1e-6 ? 0 : pct;
      const sign = clean > 0 ? "+" : "";
      const abs = Math.abs(clean);
      return `${sign}${clean.toFixed(abs >= 100 ? 0 : abs >= 10 ? 1 : 2)}%`;
    };
    const priceTicks = isPct
      ? niceLinearTicks((bounds.lo / pctBase - 1) * 100, (bounds.hi / pctBase - 1) * 100, Math.floor(L.priceH / 56))
      : scaleMode === "log"
        ? niceLogTicks(bounds.lo, bounds.hi, L.priceH)
        : niceLinearTicks(bounds.lo, bounds.hi, Math.floor(L.priceH / 56));

    ctx.font = `11px ${COLORS.mono}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 1;

    const last = DATA[REAL_N - 1];
    const lastUp = last[4] >= last[1];
    const lastY = priceToY(last[4]);
    const showLastBadge = lastY >= L.priceTop && lastY <= L.priceBottom;

    for (const t of priceTicks) {
      const y = priceToY(isPct ? pctBase * (1 + t / 100) : t);
      if (y < L.priceTop + 2 || y > L.priceBottom - 2) continue;
      const py = Math.floor(y) + 0.5;
      ctx.strokeStyle = isPct && Math.abs(t) < 1e-6 ? COLORS.zero : COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(L.plotW, py);
      ctx.stroke();

      if (showLastBadge && Math.abs(py - lastY) < 15) continue;
      ctx.fillStyle = COLORS.muted;
      ctx.fillText(isPct ? fmtPctTick(t) : fmtPriceAxis(t, priceSpan), width - 8, py);
    }

    // Volume axis label & midpoint line
    const showVol = L.volH > 0 && hasVolume();
    const volMid = maxVol / 1.1;
    if (L.volH > 0) {
      const volMidY = Math.floor(volToY(volMid)) + 0.5;
      if (showVol) {
        ctx.strokeStyle = COLORS.grid;
        ctx.beginPath();
        ctx.moveTo(0, volMidY);
        ctx.lineTo(L.plotW, volMidY);
        ctx.stroke();
      }
      ctx.fillStyle = COLORS.muted;
      ctx.textAlign = "right";
      ctx.fillText(showVol ? fmtVolAxis(volMid) : "\u2014", width - 8, volMidY);
      ctx.fillText("Vol", width - 8, L.volBottom - 8);
    }

    // Time ticks (vertical grid + bottom labels)
    const minLabelPx = 88;
    const approxLabels = Math.max(2, Math.floor(L.plotW / minLabelPx));
    const tfDays = TF_META[timeframe].days;
    const stepDays = (span * tfDays) / approxLabels;
    const hourlyTf = isHourly(timeframe);
    const timeTicks = [];

    if (replayBlind) {
      const unit = TF_META[timeframe].unit;
      if (hourlyTf && stepDays * 24 < 24) {
        const tfHours = TF_META[timeframe].hours;
        const stepHours = stepDays * 24;
        const candidates = [1, 2, 3, 4, 6, 8, 12];
        const hStep = candidates.find((h) => h >= stepHours && h >= tfHours) || 12;
        let prevDayKey = "";
        let prevBucket = -1;
        for (let i = i0; i <= i1; i++) {
          const { y, m, d, hr, min } = barDateParts(DATA[i], true);
          const dayKey = `${y}-${m}-${d}`;
          const bucket = Math.floor(hr / hStep);
          if (dayKey !== prevDayKey) {
            if (prevDayKey !== "") timeTicks.push([i, fmtBlindHourTs(DATA[i][8], false)]);
            prevDayKey = dayKey;
            prevBucket = bucket;
          } else if (bucket !== prevBucket) {
            timeTicks.push([i, `${pad2(hr)}:${pad2(min)}`]);
            prevBucket = bucket;
          }
        }
      } else {
        const anchorIdx = blindAnchorBarIdx();
        const rawStep = Math.max(1, span / approxLabels);
        const pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
        const norm = rawStep / pow;
        const barStep = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * pow;
        const firstOff = Math.ceil((i0 - anchorIdx) / barStep) * barStep;
        for (let off = firstOff; anchorIdx + off <= i1; off += barStep) {
          const idx = anchorIdx + off;
          if (idx >= i0 && idx <= i1) {
            const tickLbl = (unit === "month" || unit === "year")
              ? fmtBlindOffset(off, false)
              : hourlyTf
                ? fmtBlindHourTs(DATA[idx][7] || DATA[idx][8], false)
                : formatBlindBarLabel(DATA[idx], timeframe, true);
            timeTicks.push([idx, tickLbl]);
          }
        }
      }
    } else if (timeframe === "1Y") {
      const yearStep = stepDays >= 6500 ? 20 : stepDays >= 3200 ? 10 : stepDays >= 1500 ? 5 : stepDays >= 650 ? 2 : 1;
      for (let i = i0; i <= i1; i++) {
        const y = Number(DATA[i][0].slice(0, 4));
        if (y % yearStep === 0) timeTicks.push([i, String(y)]);
      }
    } else if (stepDays >= 300) {
      const yearStep = stepDays >= 6500 ? 20 : stepDays >= 3200 ? 10 : stepDays >= 1500 ? 5 : stepDays >= 650 ? 2 : 1;
      const yStep = barW < 0.25 ? Math.max(1, Math.floor(0.25 / barW)) : (hourlyTf && barW < 0.5 ? Math.max(1, Math.floor(1 / barW)) : 1);
      let prevYear = -1;
      for (let i = i0; i <= i1; i += yStep) {
        const { y } = barDateParts(DATA[i], hourlyTf);
        if (y !== prevYear) {
          if (prevYear !== -1 && y % yearStep === 0) timeTicks.push([i, String(y)]);
          prevYear = y;
        }
      }
    } else if (stepDays >= 18 || TF_META[timeframe].unit === "month") {
      let monthStep = stepDays >= 160 ? 6 : stepDays >= 80 ? 3 : stepDays >= 50 ? 2 : 1;
      if (TF_META[timeframe].unit === "month") {
        const s = TF_META[timeframe].step;
        monthStep = Math.max(s, Math.ceil(monthStep / s) * s);
        if (monthStep > 6) monthStep = 12;
      }
      const mStep = hourlyTf && barW < 0.5 ? Math.max(1, Math.floor(1 / barW)) : 1;
      let prevYm = "";
      for (let i = i0; i <= i1; i += mStep) {
        const { y, m } = barDateParts(DATA[i], hourlyTf);
        const ym = `${y}-${m}`;
        if (ym !== prevYm) {
          if (prevYm !== "") {
            if (m === 1 || (m - 1) % monthStep === 0) {
              const label = m === 1 ? String(y) : `${MONTHS[m - 1]} ${String(y).slice(2)}`;
              timeTicks.push([i, label]);
            }
          }
          prevYm = ym;
        }
      }
    } else if (hourlyTf) {
      const tfHours = TF_META[timeframe].hours;
      const stepHours = stepDays * 24;
      if (stepHours < 24) {
        const candidates = [1, 2, 3, 4, 6, 8, 12];
        const hStep = candidates.find((h) => h >= stepHours && h >= tfHours) || 12;
        let prevDayKey = "";
        let prevBucket = -1;
        for (let i = i0; i <= i1; i++) {
          const { y, m, d, hr, min } = barDateParts(DATA[i], true);
          const dayKey = `${y}-${m}-${d}`;
          const bucket = Math.floor(hr / hStep);
          if (dayKey !== prevDayKey) {
            if (prevDayKey !== "") timeTicks.push([i, `${MONTHS[m - 1]} ${d}`]);
            prevDayKey = dayKey;
            prevBucket = bucket;
          } else if (bucket !== prevBucket) {
            timeTicks.push([i, `${pad2(hr)}:${pad2(min)}`]);
            prevBucket = bucket;
          }
        }
      } else {
        const dayStride = stepDays >= 12 ? 14 : stepDays >= 6 ? 7 : stepDays >= 2.5 ? 3 : stepDays >= 1.4 ? 2 : 1;
        const dStep = barW < 0.5 ? Math.max(1, Math.floor(1 / barW)) : 1;
        let prevDay = "";
        let dayCount = 0;
        for (let i = i0; i <= i1; i += dStep) {
          const { y, m, d } = barDateParts(DATA[i], true);
          const day = `${y}-${m}-${d}`;
          if (day !== prevDay) {
            if (prevDay !== "" && dayCount % dayStride === 0) {
              timeTicks.push([i, `${MONTHS[m - 1]} ${d}`]);
            }
            prevDay = day;
            dayCount++;
          }
        }
      }
    } else {
      const dayStride = stepDays >= 12 ? 14 : stepDays >= 6 ? 7 : stepDays >= 3 ? 3 : 1;
      const barStride = Math.max(1, Math.round(dayStride / tfDays));
      for (let i = Math.ceil(i0 / barStride) * barStride; i <= i1; i += barStride) {
        const s = DATA[i][0];
        const m = Number(s.slice(5, 7));
        const d = Number(s.slice(8, 10));
        timeTicks.push([i, `${MONTHS[m - 1]} ${d}`]);
      }
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let blindLastPill = null;
    if (replayBlind && REAL_N > 0) {
      const lastX = idxToX(REAL_N - 1);
      if (lastX >= -barW && lastX <= L.plotW + barW) {
        const lbl = formatBlindBarLabel(DATA[REAL_N - 1], timeframe, true);
        if (lbl) {
          const pw = Math.max(54, Math.ceil(ctx.measureText(lbl).width) + 14);
          const px = Math.max(2, Math.min(L.plotW - pw - 2, lastX - pw / 2));
          blindLastPill = { x: px, w: pw, label: lbl, gridX: Math.floor(lastX) + 0.5 };
        }
      }
    }
    let lastLabelRight = -Infinity;
    for (const [idx, label] of timeTicks) {
      const x = idxToX(idx);
      if (x < 24 || x > L.plotW - 24) continue;
      const halfW = ctx.measureText(label).width / 2 + 8;
      if (x - halfW < lastLabelRight) continue;
      if (blindLastPill && x + halfW > blindLastPill.x - 4 && x - halfW < blindLastPill.x + blindLastPill.w + 4) continue;
      const px = Math.floor(x) + 0.5;
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(px, L.priceTop);
      ctx.lineTo(px, L.priceBottom);
      for (const sp of L.subPanes) {
        ctx.moveTo(px, sp.top);
        ctx.lineTo(px, sp.bottom);
      }
      ctx.stroke();

      ctx.fillStyle = COLORS.muted;
      ctx.fillText(label, px, L.axisY + BOTTOM_AXIS_H / 2 + 0.5);
      lastLabelRight = x + halfW;
    }
    if (blindLastPill) {
      if (blindLastPill.gridX >= 0 && blindLastPill.gridX <= L.plotW) {
        ctx.strokeStyle = COLORS.grid;
        ctx.beginPath();
        ctx.moveTo(blindLastPill.gridX, L.priceTop);
        ctx.lineTo(blindLastPill.gridX, L.priceBottom);
        for (const sp of L.subPanes) {
          ctx.moveTo(blindLastPill.gridX, sp.top);
          ctx.lineTo(blindLastPill.gridX, sp.bottom);
        }
        ctx.stroke();
      }
      drawPill(blindLastPill.x, L.axisY + 4, blindLastPill.w, 20, blindLastPill.label, "#0284c7", "#ffffff");
    }

    // Volume bars & 3-period MA (clipped to volume plot area)
    const realEnd = Math.min(i1, REAL_N - 1);
    if (L.volH > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, volPlotTop, L.plotW, volPlotH);
    ctx.clip();
    if (showVol && barW >= 1.2) {
      const w = Math.max(1, Math.min(56, Math.floor(barW * 0.72)));
      for (let i = i0; i <= realEnd; i++) {
        const [, o, , , c, v] = DATA[i];
        const x = Math.floor(idxToX(i) - w / 2);
        const y = volToY(v);
        ctx.fillStyle = c >= o ? COLORS.upVol : COLORS.downVol;
        ctx.fillRect(x, y, w, L.volBottom - y);
      }
    } else if (showVol) {
      // Bucket by pixel column to avoid muddy overdraw when viewing ALL 4k+ bars.
      let curPx = null;
      let bVol = 0;
      let bOpen = 0;
      let bClose = 0;
      const flushVol = () => {
        if (curPx === null) return;
        const y = volToY(bVol);
        ctx.fillStyle = bClose >= bOpen ? COLORS.upVol : COLORS.downVol;
        ctx.fillRect(curPx, y, 1, L.volBottom - y);
      };
      for (let i = i0; i <= realEnd; i++) {
        const px = Math.floor(idxToX(i));
        const [, o, , , c, v] = DATA[i];
        if (px !== curPx) {
          flushVol();
          curPx = px;
          bVol = v;
          bOpen = o;
          bClose = c;
        } else {
          if (v > bVol) bVol = v;
          bClose = c;
        }
      }
      flushVol();
    }

    if (showVol && volMa.length) {
      ctx.strokeStyle = COLORS.volMa;
      ctx.lineWidth = 1.25;
      ctx.lineJoin = "round";
      ctx.beginPath();
      let started = false;
      for (let i = i0; i <= i1; i++) {
        const v = volMa[i];
        if (v === null) { started = false; continue; }
        const x = idxToX(i);
        const y = volToY(v);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Inline volume & MA legend at top-left of volume pane
    {
      const lIdx = hoverIdx !== null ? hoverIdx : REAL_N - 1;
      const isEst = lIdx >= REAL_N;
      const lBar = DATA[lIdx];
      const vVal = lBar[5];
      const vUp = lBar[4] >= lBar[1];
      const vm = volMa[lIdx];
      const vy = L.volTop + 8;
      ctx.font = `11px ${COLORS.mono}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      let vx = 12;
      const drawSeg = (text, color) => {
        ctx.fillStyle = color;
        ctx.fillText(text, vx, vy);
        vx += ctx.measureText(text).width;
      };
      drawSeg("Vol ", COLORS.muted);
      drawSeg(isEst || !showVol ? "\u2014" : fmtVol(vVal, true), isEst || !showVol ? COLORS.muted : vUp ? COLORS.up : COLORS.down);
      drawSeg(`   MA(${VOL_MA_PERIOD}) `, COLORS.muted);
      drawSeg(
        isEst || !showVol || vm === null || vm === undefined ? "\u2014" : fmtVol(vm, false),
        isEst || !showVol || vm === null || vm === undefined ? COLORS.muted : COLORS.volMa
      );
    }
    } // end if (L.volH > 0)

    // Price candlesticks / chart styles (clipped to price pane so outlier wicks never spill)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, L.priceTop, L.plotW, L.priceH);
    ctx.clip();

    const strokePriceLine = (arr, color, lw = 1.2, dash = null, from = i0, to = realEnd) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let i = from; i <= to; i++) {
        const v = arr[i];
        if (v === null || v === undefined) { started = false; continue; }
        const x = idxToX(i), y = priceToY(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    // Bollinger Bands (20, 2) background fill + lines
    if (ind.bb && bbData.upper.length) {
      ctx.save();
      ctx.beginPath();
      let started = false;
      for (let i = i0; i <= i1; i++) {
        const v = bbData.upper[i];
        if (v === null) continue;
        const x = idxToX(i), y = priceToY(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      for (let i = i1; i >= i0; i--) {
        const v = bbData.lower[i];
        if (v === null) continue;
        ctx.lineTo(idxToX(i), priceToY(v));
      }
      if (started) {
        ctx.closePath();
        ctx.fillStyle = "rgba(2, 132, 199, 0.06)";
        ctx.fill();
      }
      ctx.restore();
      strokePriceLine(bbData.upper, "rgba(2, 132, 199, 0.55)", 1, null, i0, i1);
      strokePriceLine(bbData.mid, "rgba(217, 119, 6, 0.55)", 1, [3, 2], i0, i1);
      strokePriceLine(bbData.lower, "rgba(2, 132, 199, 0.55)", 1, null, i0, i1);
    }

    // Supertrend (10, 3)
    if (ind.st && stData.val.length) {
      let curDir = 0;
      ctx.save();
      ctx.lineWidth = 1.4;
      for (let i = i0; i <= realEnd; i++) {
        const v = stData.val[i], d = stData.dir[i];
        if (v === null) { if (curDir) { ctx.stroke(); curDir = 0; } continue; }
        const x = idxToX(i), y = priceToY(v);
        if (d !== curDir) {
          if (curDir) ctx.stroke();
          ctx.beginPath();
          ctx.strokeStyle = d === 1 ? "#089981" : "#d92d20";
          ctx.moveTo(x, y);
          curDir = d;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (curDir) ctx.stroke();
      ctx.restore();
    }

    // VWAP
    if (ind.vwap && vwapData.length) {
      strokePriceLine(vwapData, "#0369a1", 1.35, null, i0, realEnd);
    }

    // EMA Ribbon (9, 21, 50, 200)
    if (ind.ema) {
      for (let s = 0; s < EMA_SPECS.length; s++) {
        if (emaData[s] && emaData[s].length) {
          strokePriceLine(emaData[s], EMA_SPECS[s].color, 1.05, [2, 2], i0, i1);
        }
      }
    }

    const barOhlc = (i) => (i < REAL_N && chartType === "ha" && haData[i] ? haData[i] : [DATA[i][1], DATA[i][2], DATA[i][3], DATA[i][4]]);

    if (chartType === "line" || chartType === "area" || chartType === "baseline") {
      if (chartType === "area") {
        const grad = ctx.createLinearGradient(0, L.priceTop, 0, L.priceBottom);
        grad.addColorStop(0, "rgba(2, 132, 199, 0.22)");
        grad.addColorStop(1, "rgba(2, 132, 199, 0.0)");
        ctx.beginPath();
        let firstX = null, lastX = null;
        for (let i = i0; i <= realEnd; i++) {
          const x = idxToX(i), y = priceToY(DATA[i][4]);
          if (firstX === null) { ctx.moveTo(x, y); firstX = x; } else ctx.lineTo(x, y);
          lastX = x;
        }
        if (firstX !== null) {
          ctx.lineTo(lastX, L.priceBottom);
          ctx.lineTo(firstX, L.priceBottom);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();
        }
      }
      if (chartType === "baseline") {
        const baseP = pctBase;
        const baseY = priceToY(baseP);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = COLORS.zero;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, Math.floor(baseY) + 0.5);
        ctx.lineTo(L.plotW, Math.floor(baseY) + 0.5);
        ctx.stroke();
        ctx.restore();
        const drawHalf = (clipTop, clipH, strokeCol, fillCol) => {
          ctx.save();
          ctx.beginPath(); ctx.rect(0, clipTop, L.plotW, clipH); ctx.clip();
          ctx.beginPath();
          let fx = null, lx = null;
          for (let i = i0; i <= realEnd; i++) {
            const x = idxToX(i), y = priceToY(DATA[i][4]);
            if (fx === null) { ctx.moveTo(x, y); fx = x; } else ctx.lineTo(x, y);
            lx = x;
          }
          if (fx !== null) {
            ctx.strokeStyle = strokeCol; ctx.lineWidth = 1.6; ctx.stroke();
            ctx.lineTo(lx, baseY); ctx.lineTo(fx, baseY); ctx.closePath();
            ctx.fillStyle = fillCol; ctx.fill();
          }
          ctx.restore();
        };
        drawHalf(L.priceTop, Math.max(0, baseY - L.priceTop), COLORS.up, "rgba(8, 153, 129, 0.14)");
        drawHalf(baseY, Math.max(0, L.priceBottom - baseY), COLORS.down, "rgba(217, 45, 32, 0.14)");
      } else {
        ctx.beginPath();
        for (let i = i0; i <= realEnd; i++) {
          const x = idxToX(i), y = priceToY(DATA[i][4]);
          if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = "#0284c7";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (i1 >= REAL_N && REAL_N > 0) {
        const ep = projForTf(timeframe).pct;
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = ep > 0 ? COLORS.up : ep < 0 ? COLORS.down : COLORS.estBar;
        ctx.globalAlpha = ep === 0 ? 1 : 0.72;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(idxToX(REAL_N - 1), priceToY(DATA[REAL_N - 1][4]));
        for (let i = REAL_N; i <= i1; i++) {
          ctx.lineTo(idxToX(i), priceToY(DATA[i][4]));
        }
        ctx.stroke();
        ctx.restore();
      }
    } else if (barW >= 1.2) {
      let bodyW = Math.max(1, Math.min(56, Math.round(barW * 0.72)));
      if (bodyW >= 3 && bodyW <= 9 && bodyW % 2 === 0 && bodyW + 1 < barW) bodyW += 1;
      const borderW = bodyW >= 16 ? 0.75 : 0.5;
      const wickW = chartType === "bars" ? Math.max(1, borderW * 1.4) : 0.5;
      const inset = borderW / 2;
      const solidMode = chartType === "candles" || chartType === "ha";
      for (let i = i0; i <= i1; i++) {
        const [o, h, l, c] = barOhlc(i);
        const cx = Math.floor(idxToX(i)) + 0.5;
        const bx = Math.floor(cx - bodyW / 2);
        const yC = priceToY(c);
        if (i >= REAL_N) {
          const hasWick = h > Math.max(o, c) + 1e-12 || l < Math.min(o, c) - 1e-12;
          if (Math.abs(c - o) <= 1e-12 && !hasWick) {
            const ew = bodyW >= 3 ? bodyW : Math.max(1.2, bodyW);
            const eh = bodyW >= 8 ? 2 : 1.5;
            const ex = bodyW >= 3 ? bx : cx - ew / 2;
            ctx.fillStyle = COLORS.estBar;
            ctx.fillRect(ex, yC - eh / 2, ew, eh);
          } else {
            const pUp = c >= o;
            const pCol = pUp ? COLORS.up : COLORS.down;
            const yO = priceToY(o);
            const yH = priceToY(h);
            const yL = priceToY(l);
            ctx.save();
            ctx.globalAlpha = 0.58;
            ctx.strokeStyle = pCol;
            if (chartType === "bars") {
              const tick = Math.max(1.5, bodyW * 0.5);
              ctx.lineWidth = wickW;
              ctx.beginPath();
              ctx.moveTo(cx, yH); ctx.lineTo(cx, yL);
              ctx.moveTo(cx - tick, yO); ctx.lineTo(cx, yO);
              ctx.moveTo(cx, yC); ctx.lineTo(cx + tick, yC);
              ctx.stroke();
            } else {
              if (hasWick) {
                ctx.lineWidth = Math.max(wickW, 0.75);
                ctx.beginPath();
                ctx.moveTo(cx, yH);
                ctx.lineTo(cx, yL);
                ctx.stroke();
              }
              const top = Math.round(Math.min(yO, yC));
              const bottom = Math.round(Math.max(yO, yC));
              const hPx = Math.max(1.5, bottom - top);
              if (bodyW >= 3 && hPx >= 2) {
                ctx.fillStyle = solidMode ? pCol : (pUp ? COLORS.bg : COLORS.downFill);
                ctx.fillRect(bx, top, bodyW, hPx);
                ctx.lineWidth = Math.max(borderW, 0.75);
                if (bodyW >= 5 && hPx >= 6) ctx.setLineDash([2, 1.5]);
                ctx.strokeRect(bx + inset, top + inset, bodyW - borderW, hPx - borderW);
              } else if (bodyW >= 3) {
                ctx.fillStyle = pCol;
                ctx.fillRect(bx, (top + bottom - borderW) / 2, bodyW, Math.max(1, borderW));
              } else {
                ctx.fillStyle = pCol;
                ctx.fillRect(cx - bodyW / 4, top, Math.max(1, bodyW / 2), hPx);
              }
            }
            ctx.restore();
          }
          continue;
        }
        const up = c >= o;
        const color = up ? COLORS.up : COLORS.down;
        const yH = priceToY(h);
        const yL = priceToY(l);
        const yO = priceToY(o);

        ctx.strokeStyle = color;
        ctx.lineWidth = wickW;
        ctx.beginPath();
        ctx.moveTo(cx, yH);
        ctx.lineTo(cx, yL);
        if (chartType === "bars") {
          const tick = Math.max(1.5, bodyW * 0.5);
          ctx.moveTo(cx - tick, yO); ctx.lineTo(cx, yO);
          ctx.moveTo(cx, yC); ctx.lineTo(cx + tick, yC);
          ctx.stroke();
          continue;
        }
        ctx.stroke();

        const top = Math.round(Math.min(yO, yC));
        const bottom = Math.round(Math.max(yO, yC));
        const hPx = Math.max(1, bottom - top);
        if (bodyW >= 3 && hPx >= 2) {
          ctx.fillStyle = solidMode ? color : (up ? COLORS.bg : COLORS.downFill);
          ctx.fillRect(bx, top, bodyW, hPx);
          ctx.lineWidth = borderW;
          ctx.strokeStyle = color;
          ctx.strokeRect(bx + inset, top + inset, bodyW - borderW, hPx - borderW);
        } else if (bodyW >= 3) {
          ctx.fillStyle = color;
          ctx.fillRect(bx, (top + bottom - borderW) / 2, bodyW, borderW);
        } else {
          ctx.fillStyle = color;
          ctx.fillRect(cx - bodyW / 4, top, bodyW / 2, Math.max(borderW, hPx));
        }
      }
    } else {
      // Pixel-bucketed OHLC preserving exact highs/lows when heavily zoomed out.
      let curPx = null;
      let bO = 0, bH = -Infinity, bL = Infinity, bC = 0;
      const flushBar = () => {
        if (curPx === null) return;
        const color = bC >= bO ? COLORS.up : COLORS.down;
        const cx = curPx + 0.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(cx, priceToY(bH));
        ctx.lineTo(cx, priceToY(bL));
        ctx.stroke();
      };
      for (let i = i0; i <= realEnd; i++) {
        const px = Math.floor(idxToX(i));
        const [, o, h, l, c] = DATA[i];
        if (px !== curPx) {
          flushBar();
          curPx = px;
          bO = o; bH = h; bL = l; bC = c;
        } else {
          if (h > bH) bH = h;
          if (l < bL) bL = l;
          bC = c;
        }
      }
      flushBar();
      if (i1 >= REAL_N && REAL_N < N) {
        const ep = projForTf(timeframe).pct;
        ctx.save();
        ctx.globalAlpha = ep === 0 ? 1 : 0.65;
        ctx.strokeStyle = ep > 0 ? COLORS.up : ep < 0 ? COLORS.down : COLORS.estBar;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = REAL_N; i <= i1; i++) {
          const x = idxToX(i), y = priceToY(DATA[i][4]);
          if (i === REAL_N) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        if (i1 === REAL_N) ctx.lineTo(idxToX(REAL_N) + 2, priceToY(DATA[REAL_N][4]));
        ctx.stroke();
        ctx.restore();
      }
    }

    const crossR = barW >= 2.5 ? 4.2 : barW >= 1.0 ? 3.2 : 2.5;
    const crossHalo = barW >= 2.5 ? 3.8 : barW >= 1.0 ? 3.0 : 2.4;
    const crossStroke = barW >= 2.5 ? 1.75 : barW >= 1.0 ? 1.5 : 1.25;
    const crossAlpha = barW < 1.0 ? 0.85 : 1.0;
    const checkCrossHover = !isDragging && mouseX !== null && mouseY !== null;
    const drawCrossX = (cx, cy, r, haloW, strokeW, bull, alpha) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - r, cy - r);
      ctx.lineTo(cx + r, cy + r);
      ctx.moveTo(cx - r, cy + r);
      ctx.lineTo(cx + r, cy - r);
      ctx.strokeStyle = COLORS.bg;
      ctx.lineWidth = haloW;
      ctx.stroke();
      ctx.strokeStyle = bull ? COLORS.crossBull : COLORS.crossBear;
      ctx.lineWidth = strokeW;
      ctx.stroke();
      ctx.restore();
    };

    // Moving averages & crossing symbols
    let hoveredCross = null;
    if (supportsMa() && showMa) {
      ctx.lineWidth = 1.35;
      ctx.lineJoin = "round";
      const maStep = barW < 0.5 ? Math.max(1, Math.floor(0.5 / barW)) : 1;
      const strokeMaRange = (vals, from, to, dashed) => {
        if (from > to) return;
        if (dashed) {
          ctx.save();
          ctx.setLineDash([3, 2.5]);
        }
        ctx.beginPath();
        let started = false;
        const step = dashed ? 1 : maStep;
        for (let i = from; i <= to; i += step) {
          const v = vals[i];
          if (v === null) { started = false; continue; }
          const x = idxToX(i);
          const y = priceToY(v);
          if (!started) { ctx.moveTo(x, y); started = true; }
          else ctx.lineTo(x, y);
        }
        if (step > 1 && vals[to] !== null) {
          const x = idxToX(to), y = priceToY(vals[to]);
          if (started) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.stroke();
        if (dashed) ctx.restore();
      };
      for (const ma of MAS) {
        if (!ma.enabled || !ma.values.length) continue;
        ctx.strokeStyle = ma.color;
        strokeMaRange(ma.values, i0, realEnd, false);
        if (i1 >= REAL_N) strokeMaRange(ma.values, Math.max(i0, REAL_N - 1), i1, true);
      }

      if (maCrosses.length) {
        const visibleCrosses = [];
        let bestDistSq = 12 * 12;

        let loC = 0, hiC = maCrosses.length;
        while (loC < hiC) {
          const mid = (loC + hiC) >> 1;
          if (maCrosses[mid].idx < i0) loC = mid + 1; else hiC = mid;
        }
        for (let k = loC; k < maCrosses.length; k++) {
          const c = maCrosses[k];
          if (c.idx > i1) break;
          const mFast = MAS[c.fast];
          const mSlow = MAS[c.slow];
          if (!mFast.enabled || !mSlow.enabled) continue;
          const i = c.idx;
          const f0 = mFast.values[i - 1];
          const f1 = mFast.values[i];
          const s0 = mSlow.values[i - 1];
          const s1 = mSlow.values[i];
          if (f0 === null || f1 === null || s0 === null || s1 === null) continue;

          // Align X directly to the triggering candle bar (matching the wick
          // and crosshair), while keeping Y at the interpolated intersection.
          const yf0 = priceToY(f0);
          const yf1 = priceToY(f1);
          const ys0 = priceToY(s0);
          const ys1 = priceToY(s1);
          const dy0 = yf0 - ys0;
          const dy1 = yf1 - ys1;
          const t = dy0 === 0 ? 0 : dy1 === dy0 ? 1 : Math.max(0, Math.min(1, -dy0 / (dy1 - dy0)));
          const cx = Math.floor(idxToX(i)) + 0.5;
          const cy = yf0 + t * (yf1 - yf0);
          if (cx < -10 || cx > L.plotW + 10 || cy < L.priceTop - 10 || cy > L.priceBottom + 10) continue;

          const dp0 = f0 - s0;
          const dp1 = f1 - s1;
          const tp = dp0 === 0 ? 0 : dp1 === dp0 ? 1 : Math.max(0, Math.min(1, -dp0 / (dp1 - dp0)));
          const price = f0 + tp * (f1 - f0);
          const item = { c, cx, cy, price };
          visibleCrosses.push(item);

          if (checkCrossHover) {
            const dx = mouseX - cx;
            const dy = mouseY - cy;
            const d2 = dx * dx + dy * dy;
            if (d2 <= bestDistSq) {
              bestDistSq = d2;
              hoveredCross = item;
            }
          }
        }

        for (const item of visibleCrosses) {
          if (item === hoveredCross) continue;
          const alpha = item.c.idx >= REAL_N ? crossAlpha * 0.65 : crossAlpha;
          drawCrossX(item.cx, item.cy, crossR, crossHalo, crossStroke, item.c.bull, alpha);
        }
        if (hoveredCross) {
          drawCrossX(hoveredCross.cx, hoveredCross.cy, crossR + 1.4, crossHalo + 1.2, crossStroke + 0.4, hoveredCross.c.bull, 1);
        }
      }
    }

    // Strategy buy/sell/exit/dip-watch markers (1D only)
    let hoveredSignal = null;
    if (timeframe === "1D" && !replayBlind && strategySignals.length) {
      const sR = barW >= 14 ? 6.2 : barW >= 6 ? 5.2 : barW >= 2.2 ? 4.2 : 3.2;
      const gap = sR + 5;
      const visibleSigs = [];
      let bestSigDistSq = 13 * 13;

      for (let k = 0; k < strategySignals.length; k++) {
        const s = strategySignals[k];
        if (s.idx > i1) break;
        if (s.idx < i0) continue;
        const bar = DATA[s.idx];
        const [, o, h, l, c] = bar;
        const bodyLo = Math.min(o, c);
        const bodyHi = Math.max(o, c);
        const effLo = l < bodyLo * 0.2 ? bodyLo : l;
        const effHi = h > bodyHi * 5.0 ? bodyHi : h;
        const cx = Math.floor(idxToX(s.idx)) + 0.5;
        if (cx < -10 || cx > L.plotW + 10) continue;
        const isUp = s.kind === "long" || s.kind === "dip";
        const anchorY = isUp ? priceToY(effLo) : priceToY(effHi);
        if (anchorY < L.priceTop - 24 || anchorY > L.priceBottom + 24) continue;
        const cy = isUp
          ? Math.min(L.priceBottom - sR - 3, anchorY + gap)
          : Math.max(L.priceTop + sR + 22, anchorY - gap);
        const item = { s, cx, cy, isUp };
        visibleSigs.push(item);
        if (checkCrossHover) {
          const dx = mouseX - cx;
          const dy = mouseY - cy;
          const d2 = dx * dx + dy * dy;
          if (d2 <= bestSigDistSq) {
            bestSigDistSq = d2;
            hoveredSignal = item;
          }
        }
      }

      const drawTri = (cx, cy, r, isUp, kind, alpha) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineJoin = "round";
        ctx.beginPath();
        if (isUp) {
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx - r * 0.88, cy + r * 0.72);
          ctx.lineTo(cx + r * 0.88, cy + r * 0.72);
        } else {
          ctx.moveTo(cx, cy + r);
          ctx.lineTo(cx - r * 0.88, cy - r * 0.72);
          ctx.lineTo(cx + r * 0.88, cy - r * 0.72);
        }
        ctx.closePath();
        ctx.strokeStyle = COLORS.bg;
        ctx.lineWidth = 2.6;
        ctx.stroke();
        if (kind === "exit") {
          ctx.fillStyle = COLORS.bg;
          ctx.fill();
          ctx.strokeStyle = COLORS.estBar;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        } else {
          ctx.fillStyle = kind === "long" ? COLORS.up : kind === "short" ? COLORS.down : COLORS.signal;
          ctx.fill();
        }
        ctx.restore();
      };

      for (const item of visibleSigs) {
        if (item === hoveredSignal) continue;
        drawTri(item.cx, item.cy, sR, item.isUp, item.s.kind, item.s.live ? 0.65 : 0.95);
      }
      if (hoveredSignal) {
        drawTri(hoveredSignal.cx, hoveredSignal.cy, sR + 1.5, hoveredSignal.isUp, hoveredSignal.s.kind, 1);
      }
    }

    // Compare overlay curves
    for (const ac of alignedCompares) {
      ctx.save();
      ctx.strokeStyle = ac.cmp.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let started = false;
      for (let k = 0; k < ac.pts.length; k++) {
        const r = ac.pts[k];
        if (r === null) continue;
        const x = idxToX(ac.i0 + k), y = priceToY(pctBase * r);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Latest close reference line (when within vertical bounds)
    if (showLastBadge) {
      const ly = Math.floor(lastY) + 0.5;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = lastUp ? COLORS.upLine : COLORS.downLine;
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(L.plotW, ly);
      ctx.stroke();
      ctx.restore();
    }

    // Elliott wave guide line, draggable interior turning-point handles & pivot labels
    const pwGeom = i1 >= REAL_N ? getProjWavePivotGeom(lastDrawCtx) : null;
    if (pwGeom && pwGeom.pts.length) {
      const visPts = pwGeom.pts.filter((pt) => pt.inData);
      if (visPts.length) {
        const isInteracting = dragMode === "proj_pivot" || (!isDragging && hoverProjPivotIdx >= 0);
        const activePi = dragMode === "proj_pivot" && dragProjPivot
          ? dragProjPivot.pi
          : (!isDragging ? hoverProjPivotIdx : -1);
        ctx.save();
        if (isInteracting || (chartType !== "line" && chartType !== "area" && chartType !== "baseline" && barW >= 1.2)) {
          ctx.strokeStyle = "#0284c7";
          ctx.globalAlpha = isInteracting ? 0.62 : 0.38;
          ctx.lineWidth = isInteracting ? 1.25 : 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(idxToX(REAL_N - 1), priceToY(pwGeom.basePrice));
          for (const pt of visPts) ctx.lineTo(pt.x, pt.y);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        for (const pt of visPts) {
          if (pt.idx < i0 || pt.idx > i1 || pt.x < -8 || pt.x > L.plotW + 8) continue;
          const isAct = pt.pi === activePi;
          if (pt.adjustable) {
            if (isAct) {
              ctx.globalAlpha = 1;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
              ctx.fillStyle = "rgba(2, 132, 199, 0.22)";
              ctx.fill();
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 5.2, 0, Math.PI * 2);
              ctx.fillStyle = "#0284c7";
              ctx.fill();
              ctx.lineWidth = 1.8;
              ctx.strokeStyle = "#ffffff";
              ctx.stroke();
            } else if (barW >= 1.4) {
              ctx.globalAlpha = 0.92;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 4.2, 0, Math.PI * 2);
              ctx.fillStyle = COLORS.bg;
              ctx.fill();
              ctx.lineWidth = 1.75;
              ctx.strokeStyle = "#0284c7";
              ctx.stroke();
            }
          } else if (barW >= 1.4) {
            // Fixed end pivot (non-draggable anchor)
            ctx.globalAlpha = 0.65;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 2.6, 0, Math.PI * 2);
            ctx.fillStyle = "#0284c7";
            ctx.fill();
          }
        }
        if (barW >= 2.0 || activePi >= 0) {
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          let lastLblX = -Infinity;
          for (const pt of visPts) {
            if (pt.idx < i0 || pt.idx > i1) continue;
            const isAct = pt.pi === activePi;
            if (pt.x < 8 || pt.x > L.plotW - 8) continue;
            if (!isAct && (barW < 2.0 || pt.x - lastLblX < 11)) continue;
            ctx.globalAlpha = isAct ? 1 : 0.92;
            ctx.font = isAct ? `700 11.5px ${COLORS.mono}` : `600 10.5px ${COLORS.mono}`;
            ctx.lineWidth = 3.2;
            ctx.strokeStyle = COLORS.bg;
            ctx.strokeText(pt.label, pt.x, pt.lblY);
            ctx.fillStyle = isAct ? "#0284c7" : "#0369a1";
            ctx.fillText(pt.label, pt.x, pt.lblY);
            if (!isAct) lastLblX = pt.x;
          }
        }
        ctx.restore();
      }
    }
    ctx.restore();

    if (_drawAlerts && !replayBlind) _drawAlerts(L, priceToY);
    if (_drawPaperOverlay && replayActive && !replayLoading) _drawPaperOverlay(L, idxToX, priceToY, i0, i1);
    if (_drawUnderCross) _drawUnderCross(L, priceToY, idxToX);

    if (showLastBadge) {
      ctx.font = `11px ${COLORS.mono}`;
      ctx.textAlign = "center";
      const pillY = Math.max(L.priceTop, Math.min(L.priceBottom - 18, lastY - 9));
      const badgeTxt = isPct ? fmtPctTick((last[4] / pctBase - 1) * 100) : fmtPriceFull(last[4]);
      drawPill(
        L.axisX + 2,
        pillY,
        RIGHT_AXIS_W - 4,
        18,
        badgeTxt,
        lastUp ? COLORS.up : COLORS.down,
        "#ffffff"
      );
    }

    // Compare right-axis % pills
    for (const ac of alignedCompares) {
      if (ac.lastRatio === null) continue;
      const cy = priceToY(pctBase * ac.lastRatio);
      if (cy < L.priceTop || cy > L.priceBottom) continue;
      ctx.font = `10.5px ${COLORS.mono}`;
      ctx.textAlign = "center";
      const py = Math.max(L.priceTop, Math.min(L.priceBottom - 16, cy - 8));
      drawPill(L.axisX + 2, py, RIGHT_AXIS_W - 4, 16, fmtPctTick((ac.lastRatio - 1) * 100), ac.cmp.color, "#ffffff");
    }

    // MACD (12, 26, 9) pane
    let macdState = null;
    let hoveredMacdCross = null;
    if (L.macdH > 0) {
      const legendH = 18;
      const mPlotTop = L.macdTop + legendH;
      const mPlotH = Math.max(20, L.macdBottom - mPlotTop);
      const vis0 = Math.max(0, Math.floor(viewStart));
      const vis1 = Math.min(N - 1, Math.ceil(viewEnd) - 1);

      let mLo = 0;
      let mHi = 0;
      let hasMacd = false;
      for (let i = vis0; i <= vis1; i++) {
        const mv = macd.line[i];
        const sv = macd.signal[i];
        const hv = macd.hist[i];
        if (mv !== null) { if (mv < mLo) mLo = mv; if (mv > mHi) mHi = mv; hasMacd = true; }
        if (sv !== null) { if (sv < mLo) mLo = sv; if (sv > mHi) mHi = sv; hasMacd = true; }
        if (hv !== null) { if (hv < mLo) mLo = hv; if (hv > mHi) mHi = hv; hasMacd = true; }
      }

      if (!hasMacd) {
        ctx.font = `11.5px ${COLORS.mono}`;
        ctx.fillStyle = COLORS.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const msg =
          N < MACD_SLOW
            ? `Needs ${MACD_SLOW} candles for MACD (${MACD_FAST}, ${MACD_SLOW}, ${MACD_SIGNAL}) \u2014 ${N} available`
            : `MACD starts at candle ${MACD_SLOW} (pan right)`;
        ctx.fillText(msg, L.plotW / 2, mPlotTop + mPlotH / 2);
      } else {
        const rawSpan = mHi - mLo || Math.abs(mHi) || 1;
        const pad = rawSpan * 0.12;
        mLo -= pad;
        mHi += pad;
        const mSpan = mHi - mLo;
        const macdToY = (v) => L.macdBottom - ((v - mLo) / mSpan) * mPlotH;
        const yToMacd = (y) => mLo + ((L.macdBottom - y) / mPlotH) * mSpan;
        macdState = { mPlotTop, mPlotH, mSpan, macdToY, yToMacd };
        panes.macd = { id: "macd", top: L.macdTop, bottom: L.macdBottom, h: L.macdH, plotTop: mPlotTop, toY: macdToY, fromY: yToMacd };

        // Horizontal grid & right-axis ticks
        const mTicks = niceLinearTicks(mLo, mHi, Math.max(3, Math.floor(mPlotH / 28)));
        ctx.font = `11px ${COLORS.mono}`;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 1;
        let lastTY = Infinity;
        for (const t of mTicks) {
          const y = macdToY(t);
          if (y < mPlotTop + 2 || y > L.macdBottom - 2) continue;
          const py = Math.floor(y) + 0.5;
          ctx.strokeStyle = Math.abs(t) < 1e-14 ? COLORS.zero : COLORS.grid;
          ctx.beginPath();
          ctx.moveTo(0, py);
          ctx.lineTo(L.plotW, py);
          ctx.stroke();
          if (lastTY - py >= 16) {
            ctx.fillStyle = COLORS.muted;
            ctx.fillText(fmtMacd(t, mSpan), width - 8, py);
            lastTY = py;
          }
        }

        // Emphasize zero line even if not emitted as a tick
        const zeroY = macdToY(0);
        if (zeroY >= mPlotTop && zeroY <= L.macdBottom) {
          const zy = Math.floor(zeroY) + 0.5;
          ctx.strokeStyle = COLORS.zero;
          ctx.beginPath();
          ctx.moveTo(0, zy);
          ctx.lineTo(L.plotW, zy);
          ctx.stroke();
        }

        // Clipped histogram + MACD & signal lines
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, mPlotTop, L.plotW, mPlotH);
        ctx.clip();

        if (barW >= 1.2) {
          const hw = Math.max(1, Math.min(56, Math.floor(barW * 0.72)));
          for (let i = i0; i <= i1; i++) {
            const hv = macd.hist[i];
            if (hv === null) continue;
            const prevH = i > 0 && macd.hist[i - 1] !== null ? macd.hist[i - 1] : hv;
            if (hv >= 0) ctx.fillStyle = hv >= prevH ? COLORS.up : COLORS.upSoft;
            else ctx.fillStyle = hv <= prevH ? COLORS.down : COLORS.downSoft;
            ctx.globalAlpha = i >= REAL_N ? 0.42 : 1;
            const x = Math.floor(idxToX(i) - hw / 2);
            const y = macdToY(hv);
            const top = Math.min(zeroY, y);
            const hPx = Math.max(1, Math.abs(y - zeroY));
            ctx.fillRect(x, top, hw, hPx);
          }
          ctx.globalAlpha = 1;
        } else {
          let curPx = null;
          let bVal = 0;
          let bHas = false;
          let prevBucket = null;
          const flushHist = () => {
            if (curPx === null || !bHas) return;
            const ref = prevBucket === null ? bVal : prevBucket;
            if (bVal >= 0) ctx.fillStyle = bVal >= ref ? COLORS.up : COLORS.upSoft;
            else ctx.fillStyle = bVal <= ref ? COLORS.down : COLORS.downSoft;
            const y = macdToY(bVal);
            ctx.fillRect(curPx, Math.min(zeroY, y), 1, Math.max(1, Math.abs(y - zeroY)));
            prevBucket = bVal;
          };
          for (let i = i0; i <= i1; i++) {
            const px = Math.floor(idxToX(i));
            const hv = macd.hist[i];
            if (px !== curPx) {
              flushHist();
              curPx = px;
              bHas = hv !== null;
              bVal = hv !== null ? hv : 0;
            } else if (hv !== null && (!bHas || Math.abs(hv) > Math.abs(bVal))) {
              bHas = true;
              bVal = hv;
            }
          }
          flushHist();
        }

        const drawSeries = (arr, color) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.lineJoin = "round";
          const strokeRange = (from, to, dashed) => {
            if (from > to) return;
            if (dashed) {
              ctx.save();
              ctx.setLineDash([3, 2.5]);
            }
            ctx.beginPath();
            let started = false;
            const step = (!dashed && barW < 0.5) ? Math.max(1, Math.floor(0.5 / barW)) : 1;
            for (let i = from; i <= to; i += step) {
              const v = arr[i];
              if (v === null) { started = false; continue; }
              const x = idxToX(i);
              const y = macdToY(v);
              if (!started) { ctx.moveTo(x, y); started = true; }
              else ctx.lineTo(x, y);
            }
            if (step > 1 && arr[to] !== null) {
              const x = idxToX(to), y = macdToY(arr[to]);
              if (started) ctx.lineTo(x, y); else ctx.moveTo(x, y);
            }
            ctx.stroke();
            if (dashed) ctx.restore();
          };
          strokeRange(i0, realEnd, false);
          if (i1 >= REAL_N) strokeRange(Math.max(i0, REAL_N - 1), i1, true);
        };
        drawSeries(macd.line, COLORS.macd);
        drawSeries(macd.signal, COLORS.signal);

        if (macdCrosses.length) {
          const visibleMc = [];
          let bestMcDistSq = 12 * 12;
          let loM = 0, hiM = macdCrosses.length;
          while (loM < hiM) {
            const mid = (loM + hiM) >> 1;
            if (macdCrosses[mid].idx < i0) loM = mid + 1; else hiM = mid;
          }
          for (let k = loM; k < macdCrosses.length; k++) {
            const c = macdCrosses[k];
            if (c.idx > i1) break;
            const i = c.idx;
            const va = c.pair === 2 ? macd.signal : macd.line;
            const vb = c.pair === 0 ? macd.signal : null;
            const f0 = va[i - 1];
            const f1 = va[i];
            const s0 = vb ? vb[i - 1] : 0;
            const s1 = vb ? vb[i] : 0;
            if (f0 === null || f1 === null || s0 === null || s1 === null) continue;
            const yf0 = macdToY(f0);
            const yf1 = macdToY(f1);
            const ys0 = vb ? macdToY(s0) : zeroY;
            const ys1 = vb ? macdToY(s1) : zeroY;
            const dy0 = yf0 - ys0;
            const dy1 = yf1 - ys1;
            const t = dy0 === 0 ? 0 : dy1 === dy0 ? 1 : Math.max(0, Math.min(1, -dy0 / (dy1 - dy0)));
            const cx = Math.floor(idxToX(i)) + 0.5;
            const cy = yf0 + t * (yf1 - yf0);
            if (cx < -10 || cx > L.plotW + 10 || cy < mPlotTop - 10 || cy > L.macdBottom + 10) continue;
            const val = vb ? f0 + t * (f1 - f0) : 0;
            const item = { c, cx, cy, val };
            visibleMc.push(item);
            if (checkCrossHover) {
              const dx = mouseX - cx;
              const dy = mouseY - cy;
              const d2 = dx * dx + dy * dy;
              if (d2 <= bestMcDistSq) {
                bestMcDistSq = d2;
                hoveredMacdCross = item;
              }
            }
          }
          for (const item of visibleMc) {
            if (item === hoveredMacdCross) continue;
            const alpha = item.c.idx >= REAL_N ? crossAlpha * 0.65 : crossAlpha;
            drawCrossX(item.cx, item.cy, crossR, crossHalo, crossStroke, item.c.bull, alpha);
          }
          if (hoveredMacdCross) {
            drawCrossX(hoveredMacdCross.cx, hoveredMacdCross.cy, crossR + 1.4, crossHalo + 1.2, crossStroke + 0.4, hoveredMacdCross.c.bull, 1);
          }
        }
        ctx.restore();
      }

      // Inline MACD legend at top-left of pane
      const lIdx = hoverIdx !== null ? hoverIdx : REAL_N - 1;
      const mv = macd.line[lIdx];
      const sv = macd.signal[lIdx];
      const hv = macd.hist[lIdx];
      const ly = L.macdTop + 9.5;
      ctx.font = `11px ${COLORS.mono}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      let lx = 12;
      const drawSeg = (text, color) => {
        ctx.fillStyle = color;
        ctx.fillText(text, lx, ly);
        lx += ctx.measureText(text).width;
      };
      const mRef = Math.max(Math.abs(mv || 0), Math.abs(sv || 0), Math.abs(hv || 0));
      drawSeg(`MACD (${MACD_FAST}, ${MACD_SLOW}, ${MACD_SIGNAL})`, COLORS.muted);
      drawSeg("   MACD ", COLORS.muted);
      drawSeg(fmtMacd(mv, 0, mRef), COLORS.macd);
      drawSeg("   Signal ", COLORS.muted);
      drawSeg(fmtMacd(sv, 0, mRef), COLORS.signal);
      drawSeg("   Hist ", COLORS.muted);
      drawSeg(fmtMacd(hv, 0, mRef), hv === null ? COLORS.muted : hv >= 0 ? COLORS.up : COLORS.down);
      if (lIdx >= REAL_N) drawSeg("   (Est.)", COLORS.muted);
      if (N >= MACD_SLOW && N < MACD_SLOW + MACD_SIGNAL - 1) {
        drawSeg(`   \u00b7 Signal starts at ${MACD_SLOW + MACD_SIGNAL - 1} bars`, COLORS.muted);
      }
    }

    // Extra oscillator sub-panes: RSI (14), Stochastic (14, 3, 3), ATR (14)
    let rsiState = null, stochState = null, atrState = null;
    const drawOscPane = (top, h, bottom, lo, hi, ticks, bands, seriesList, legendFn, fmtFn) => {
      const legH = 16;
      const pTop = top + legH;
      const pH = Math.max(16, bottom - pTop);
      const sp = hi - lo || 1;
      const toY = (v) => bottom - ((v - lo) / sp) * pH;
      const fromY = (y) => lo + ((bottom - y) / pH) * sp;
      if (bands) {
        const yHi = toY(bands[1]), yLo = toY(bands[0]);
        ctx.fillStyle = "rgba(2, 132, 199, 0.05)";
        ctx.fillRect(0, yHi, L.plotW, yLo - yHi);
      }
      ctx.font = `10.5px ${COLORS.mono}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const t of ticks) {
        const y = toY(t);
        if (y < pTop + 1 || y > bottom - 1) continue;
        const py = Math.floor(y) + 0.5;
        ctx.save();
        ctx.strokeStyle = bands && (t === bands[0] || t === bands[1]) ? "#cbd5e1" : COLORS.grid;
        if (bands && (t === bands[0] || t === bands[1] || t === 50)) ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(L.plotW, py); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(fmtFn(t), width - 8, py);
      }
      ctx.save();
      ctx.beginPath(); ctx.rect(0, pTop, L.plotW, pH); ctx.clip();
      for (const ser of seriesList) {
        ctx.strokeStyle = ser.color;
        ctx.lineWidth = ser.lw || 1.35;
        ctx.beginPath();
        let started = false;
        const lim = ser.includeEst ? i1 : realEnd;
        for (let i = i0; i <= lim; i++) {
          const v = ser.arr[i];
          if (v === null || v === undefined) { started = false; continue; }
          const x = idxToX(i), y = toY(v);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
      ctx.font = `11px ${COLORS.mono}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      let lx = 12;
      const ly = top + 8.5;
      legendFn((txt, col) => { ctx.fillStyle = col; ctx.fillText(txt, lx, ly); lx += ctx.measureText(txt).width; });
      return { top: pTop, bottom, toY, fromY, fmtFn };
    };

    const legIdx = hoverIdx !== null ? hoverIdx : REAL_N - 1;
    if (L.rsiH > 0) {
      rsiState = drawOscPane(
        L.rsiTop, L.rsiH, L.rsiBottom, 0, 100, [30, 50, 70], [30, 70],
        [{ arr: rsiData, color: "#0284c7", includeEst: true }],
        (put) => {
          const v = rsiData[legIdx];
          put("RSI (14)  ", COLORS.muted);
          put(v === null || v === undefined ? "\u2014" : v.toFixed(2), "#0284c7");
        },
        (t) => String(Math.round(t))
      );
    }
    if (L.stochH > 0) {
      stochState = drawOscPane(
        L.stochTop, L.stochH, L.stochBottom, 0, 100, [20, 50, 80], [20, 80],
        [{ arr: stochData.k, color: "#0284c7" }, { arr: stochData.d, color: "#d97706" }],
        (put) => {
          const kv = stochData.k[Math.min(legIdx, REAL_N - 1)], dv = stochData.d[Math.min(legIdx, REAL_N - 1)];
          put("Stoch (14, 3, 3)  %K ", COLORS.muted);
          put(kv === null || kv === undefined ? "\u2014" : kv.toFixed(2), "#0284c7");
          put("  %D ", COLORS.muted);
          put(dv === null || dv === undefined ? "\u2014" : dv.toFixed(2), "#d97706");
        },
        (t) => String(Math.round(t))
      );
    }
    if (L.atrH > 0) {
      let aLo = Infinity, aHi = -Infinity;
      for (let i = vis0; i <= vis1; i++) {
        const v = atrData[i];
        if (v !== null && v !== undefined) { if (v < aLo) aLo = v; if (v > aHi) aHi = v; }
      }
      if (!isFinite(aLo)) { aLo = 0; aHi = 1; }
      const pad = (aHi - aLo || aHi || 1) * 0.12;
      aLo = Math.max(0, aLo - pad); aHi += pad;
      const aSpan = aHi - aLo;
      atrState = drawOscPane(
        L.atrTop, L.atrH, L.atrBottom, aLo, aHi, niceLinearTicks(aLo, aHi, 3), null,
        [{ arr: atrData, color: "#0d9488" }],
        (put) => {
          const v = atrData[Math.min(legIdx, REAL_N - 1)];
          put("ATR (14)  ", COLORS.muted);
          put(v === null || v === undefined ? "\u2014" : fmtMacd(v, 0, v), "#0d9488");
        },
        (t) => fmtMacd(t, aSpan)
      );
    }

    if (L.rsiH > 0 && rsiState) {
      panes.rsi = { id: "rsi", top: L.rsiTop, bottom: L.rsiBottom, h: L.rsiH, plotTop: rsiState.top, toY: rsiState.toY, fromY: rsiState.fromY };
    }
    if (L.stochH > 0 && stochState) {
      panes.stoch = { id: "stoch", top: L.stochTop, bottom: L.stochBottom, h: L.stochH, plotTop: stochState.top, toY: stochState.toY, fromY: stochState.fromY };
    }
    if (L.atrH > 0 && atrState) {
      panes.atr = { id: "atr", top: L.atrTop, bottom: L.atrBottom, h: L.atrH, plotTop: atrState.top, toY: atrState.toY, fromY: atrState.fromY };
    }

    if (_drawNotes) _drawNotes(lastDrawCtx);
    if (_drawMeasure) _drawMeasure(L, priceToY, idxToX);
    if (_drawReplayGuide) _drawReplayGuide(L, idxToX);

    // Subtle hint update when loading history or clipping an outlier wick
    const hintParts = [
      "Shift+drag measure",
      "Right-click menu",
      "Double-click to reset",
      "/ symbol",
      "L log",
      "M MACD",
    ];
    if (bounds.hasClippedOutlier) hintParts.push("Extreme outlier wick clipped");
    if (!replayLoading && !replayBlind) {
      const { err: loadErr, prog: loadProg } = activeLoadState();
      if (loadProg) hintParts.push(loadProg);
      else if (loadErr) hintParts.push(loadErr);
    }
    hintEl.textContent = hintParts.join(" \u00b7 ");

    // Crosshair + axis pills
    if (hoverIdx !== null && mouseX !== null && mouseY !== null && !isDragging) {
      const cx = Math.floor(idxToX(hoverIdx)) + 0.5;
      const inPrice = mouseY >= L.priceTop && mouseY <= L.priceBottom;
      const inVol = L.volH > 0 && mouseY >= volPlotTop && mouseY <= L.volBottom;
      const inMacd = macdState !== null && mouseY >= macdState.mPlotTop && mouseY <= L.macdBottom;
      const inRsi = rsiState !== null && mouseY >= rsiState.top && mouseY <= rsiState.bottom;
      const inStoch = stochState !== null && mouseY >= stochState.top && mouseY <= stochState.bottom;
      const inAtr = atrState !== null && mouseY >= atrState.top && mouseY <= atrState.bottom;

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = COLORS.cross;
      ctx.lineWidth = 1;
      if (cx >= 0 && cx <= L.plotW) {
        ctx.beginPath();
        ctx.moveTo(cx, L.priceTop);
        ctx.lineTo(cx, L.axisY);
        ctx.stroke();
      }
      if (inPrice || inVol || inMacd || inRsi || inStoch || inAtr) {
        const cy = Math.floor(mouseY) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, cy);
        ctx.lineTo(L.plotW, cy);
        ctx.stroke();
      }
      ctx.restore();

      ctx.font = `11px ${COLORS.mono}`;
      ctx.textAlign = "center";

      if (cx >= 0 && cx <= L.plotW) {
        const pillStr = formatPillLabel(DATA[hoverIdx], timeframe);
        const pw = Math.max(54, Math.ceil(ctx.measureText(pillStr).width) + 16);
        const px = Math.max(0, Math.min(L.plotW - pw, cx - pw / 2));
        drawPill(px, L.axisY + 4, pw, 20, pillStr, COLORS.pillBg, COLORS.pillText);
      }

      if (inPrice) {
        const p = yToPrice(mouseY);
        const label = isPct
          ? fmtPctTick((p / pctBase - 1) * 100)
          : replayBlind
            ? fmtPrice(p)
            : (activeSymbol.kind === "fx" || typeof activeSymbol.dec === "number")
              ? fmtPrice(p, Math.max(Math.abs(p), priceSpan))
              : (activeSymbol.kind === "spot" || activeSymbol.kind === "stock" || activeSymbol.kind === "stock_idx" || activeSymbol.kind === "fut") && p >= 1000
                ? currencyPrefix(activeSymbol) + fmtUsd2.format(p)
                : fmtPriceAxis(p, priceSpan);
        drawPill(L.axisX + 2, mouseY - 9, RIGHT_AXIS_W - 4, 18, label, COLORS.pillBg, COLORS.pillText);
      } else if (inVol) {
        const v = Math.max(0, ((L.volBottom - mouseY) / volPlotH) * maxVol);
        drawPill(L.axisX + 2, mouseY - 9, RIGHT_AXIS_W - 4, 18, fmtVolAxis(v), COLORS.pillBg, COLORS.pillText);
      } else if (inMacd) {
        const mv = macdState.yToMacd(mouseY);
        drawPill(L.axisX + 2, mouseY - 9, RIGHT_AXIS_W - 4, 18, fmtMacd(mv, macdState.mSpan), COLORS.pillBg, COLORS.pillText);
      } else if (inRsi) {
        drawPill(L.axisX + 2, mouseY - 9, RIGHT_AXIS_W - 4, 18, rsiState.fromY(mouseY).toFixed(2), COLORS.pillBg, COLORS.pillText);
      } else if (inStoch) {
        drawPill(L.axisX + 2, mouseY - 9, RIGHT_AXIS_W - 4, 18, stochState.fromY(mouseY).toFixed(2), COLORS.pillBg, COLORS.pillText);
      } else if (inAtr) {
        drawPill(L.axisX + 2, mouseY - 9, RIGHT_AXIS_W - 4, 18, atrState.fmtFn(atrState.fromY(mouseY)), COLORS.pillBg, COLORS.pillText);
      }
    }

    // Live overlay while dragging an Elliott wave turning point
    if (dragMode === "proj_pivot" && dragProjPivot && pwGeom) {
      const activePt = pwGeom.pts[dragProjPivot.pi];
      if (activePt && activePt.inData) {
        const px = Math.floor(activePt.x) + 0.5;
        const py = Math.floor(Math.max(L.priceTop, Math.min(L.priceBottom, activePt.y))) + 0.5;
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = "rgba(2, 132, 199, 0.55)";
        ctx.lineWidth = 1;
        if (px >= 0 && px <= L.plotW) {
          ctx.beginPath();
          ctx.moveTo(px, L.priceTop);
          ctx.lineTo(px, L.axisY);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(L.plotW, py);
        ctx.stroke();
        ctx.restore();

        ctx.font = `11px ${COLORS.mono}`;
        ctx.textAlign = "center";
        if (px >= 0 && px <= L.plotW) {
          const dStr = formatPillLabel(DATA[activePt.idx], timeframe);
          const dW = Math.max(54, Math.ceil(ctx.measureText(dStr).width) + 16);
          const dX = Math.max(0, Math.min(L.plotW - dW, px - dW / 2));
          drawPill(dX, L.axisY + 4, dW, 20, dStr, "#0284c7", "#ffffff");
        }
        const pLabel = isPct
          ? fmtPctTick((activePt.price / pctBase - 1) * 100)
          : fmtPrice(activePt.price, Math.max(Math.abs(activePt.price), priceSpan));
        drawPill(L.axisX + 2, Math.max(L.priceTop, Math.min(L.priceBottom - 18, py - 9)), RIGHT_AXIS_W - 4, 18, pLabel, "#0284c7", "#ffffff");

        const pctFromBase = ((activePt.price / pwGeom.basePrice) - 1) * 100;
        const pctStr = (pctFromBase >= 0 ? "+" : "") + pctFromBase.toFixed(Math.abs(pctFromBase) >= 100 ? 0 : 1) + "%";
        const tipText = `Wave ${activePt.label} \u00b7 Bar +${activePt.k}/${pwGeom.eff.rawCount} \u00b7 ${pLabel} (${pctStr})`;
        ctx.font = `600 11px ${COLORS.mono}`;
        const tw = Math.ceil(ctx.measureText(tipText).width) + 16;
        const th = 22;
        let tx = activePt.x + 12;
        if (tx + tw > L.plotW - 6) tx = activePt.x - tw - 12;
        tx = Math.max(6, Math.min(L.plotW - tw - 6, tx));
        let ty = activePt.y - th - 12;
        if (ty < L.priceTop + 6) ty = activePt.y + 14;
        ty = Math.max(L.priceTop + 6, Math.min(L.priceBottom - th - 6, ty));
        ctx.save();
        ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
        ctx.strokeStyle = "#0284c7";
        ctx.lineWidth = 1;
        ctx.shadowColor = "rgba(15, 23, 42, 0.14)";
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
        ctx.fillRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
        ctx.shadowColor = "transparent";
        ctx.strokeRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
        ctx.fillStyle = "#0f172a";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(tipText, tx + 8, ty + th / 2 + 0.5);
        ctx.restore();
      }
    }

    const drawCrossTooltip = (cx, cy, topBound, bottomBound, aName, aColor, bName, bColor, bull, idx, valText) => {
      const arrow = bull ? "\u2191" : "\u2193";
      const baseCrossDate = formatBarLabel(DATA[idx], timeframe, false);
      const crossDate = idx >= REAL_N ? `${baseCrossDate} (Est.)` : baseCrossDate;
      const suffix = valText ? `  ${valText}` : "";
      const label = `${aName} \u00d7 ${bName} ${arrow}  ${crossDate}${suffix}`;
      ctx.font = `11px ${COLORS.mono}`;
      const padX = 8;
      const tw = Math.ceil(ctx.measureText(label).width) + padX * 2;
      const th = 22;
      let tx = cx + 10;
      if (tx + tw > L.plotW - 6) tx = cx - tw - 10;
      tx = Math.max(6, Math.min(L.plotW - tw - 6, tx));
      let ty = cy - th - 8;
      if (ty < topBound + 4) ty = cy + 10;
      ty = Math.max(topBound + 4, Math.min(bottomBound - th - 4, ty));

      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.strokeStyle = COLORS.zero;
      ctx.lineWidth = 1;
      ctx.shadowColor = "rgba(15, 23, 42, 0.12)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      ctx.shadowColor = "transparent";
      ctx.strokeRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      let lx = Math.round(tx) + padX;
      const ly = Math.round(ty + th / 2) + 0.5;
      const put = (text, color) => {
        ctx.fillStyle = color;
        ctx.fillText(text, lx, ly);
        lx += ctx.measureText(text).width;
      };
      put(aName, aColor);
      put(" \u00d7 ", COLORS.muted);
      put(bName, bColor);
      put(` ${arrow}`, bull ? COLORS.crossBull : COLORS.crossBear);
      put(`  ${crossDate}`, COLORS.muted);
      if (suffix) put(suffix, COLORS.text);
      ctx.restore();
    };

    if (hoveredSignal) {
      const { s, cx, cy } = hoveredSignal;
      const sigColor = s.kind === "long" ? COLORS.crossBull : s.kind === "short" ? COLORS.crossBear : s.kind === "dip" ? COLORS.signal : COLORS.estBar;
      const dateStr = DATA[s.idx][0] + (s.live ? " (live)" : "");
      let pnlPart = "";
      if (s.pnlPct !== null) {
        const psign = s.pnlPct >= 0 ? "+" : "";
        pnlPart = `  (${psign}${s.pnlPct.toFixed(1)}%, ${s.holdDays}d)`;
      }
      const pricePart = `  ${fmtPriceFull(s.price)}`;
      const full = `${s.label}  ${dateStr}${pricePart}${pnlPart}`;
      ctx.font = `11px ${COLORS.mono}`;
      const padX = 8;
      const tw = Math.ceil(ctx.measureText(full).width) + padX * 2;
      const th = 22;
      let tx = cx + 10;
      if (tx + tw > L.plotW - 6) tx = cx - tw - 10;
      tx = Math.max(6, Math.min(L.plotW - tw - 6, tx));
      let ty = cy - th - 8;
      if (ty < L.priceTop + 4) ty = cy + 12;
      ty = Math.max(L.priceTop + 4, Math.min(L.priceBottom - th - 4, ty));
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.strokeStyle = COLORS.zero;
      ctx.lineWidth = 1;
      ctx.shadowColor = "rgba(15, 23, 42, 0.12)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      ctx.shadowColor = "transparent";
      ctx.strokeRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      let lx = Math.round(tx) + padX;
      const ly = Math.round(ty + th / 2) + 0.5;
      const put = (text, color) => {
        ctx.fillStyle = color;
        ctx.fillText(text, lx, ly);
        lx += ctx.measureText(text).width;
      };
      put(s.label, sigColor);
      put(`  ${dateStr}`, COLORS.muted);
      put(pricePart, COLORS.text);
      if (pnlPart) put(pnlPart, s.pnlPct >= 0 ? COLORS.crossBull : COLORS.crossBear);
      ctx.restore();
    } else if (hoveredCross) {
      const { c, cx, cy, price } = hoveredCross;
      const mFast = MAS[c.fast];
      const mSlow = MAS[c.slow];
      drawCrossTooltip(cx, cy, L.priceTop, L.priceBottom, mFast.name, mFast.color, mSlow.name, mSlow.color, c.bull, c.idx, fmtPriceFull(price));
    } else if (hoveredMacdCross && macdState) {
      const { c, cx, cy, val } = hoveredMacdCross;
      const meta = MACD_CROSS_META[c.pair];
      const valText = c.pair === 0 ? fmtMacd(val, 0, macdState.mSpan) : "";
      drawCrossTooltip(cx, cy, macdState.mPlotTop, L.macdBottom, meta.aName, meta.aColor, meta.bName, meta.bColor, c.bull, c.idx, valText);
    }

    updateReadout(hoverIdx);
    updateMaLegend(hoverIdx);
  }

  function scheduleDraw() {
    if (!rafId) rafId = requestAnimationFrame(draw);
  }

  function resize() {
    const rect = stage.getBoundingClientRect();
    width = Math.floor(rect.width);
    height = Math.floor(rect.height);
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scheduleDraw();
  }

  function xToIdx(x) {
    if (N === 0) return null;
    const L = layout();
    if (x < 0 || x > L.plotW) return null;
    const raw = Math.floor(viewStart + (x / L.plotW) * (viewEnd - viewStart));
    return Math.max(0, Math.min(N - 1, raw));
  }

  // --- TradingView interaction: drawings, ruler, pane resize, Y-axis zoom ---
  const VALID_DRAW_TYPES = new Set(["trend", "ray", "channel", "hline", "hray", "vline", "text", "note", "prange", "ptarget"]);
  const NOTE_FONT_MIN = 10;
  const NOTE_FONT_MAX = 28;
  const NOTE_FONT_DEFAULT = 13;
  const NOTE_PANE_LABELS = { price: "Price", vol: "Volume", macd: "MACD", rsi: "RSI", stoch: "Stoch", atr: "ATR" };
  let activeTool = "select";
  let drawColor = "#0284c7";
  let drawWidth = 1.5;
  let drawStyle = "solid";
  let drawFontSize = NOTE_FONT_DEFAULT;
  let magnetOn = false;
  let magnetStrength = "strong"; // "weak" | "strong"
  let drawLocked = false;
  let drawHidden = false;
  function clampNoteFontSize(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return NOTE_FONT_DEFAULT;
    return Math.max(NOTE_FONT_MIN, Math.min(NOTE_FONT_MAX, Math.round(n)));
  }
  function loadDrawPrefsFromStorage() {
    const p = lsGet("tv.drawPrefs", null);
    drawColor = p && typeof p.color === "string" && p.color ? p.color : "#0284c7";
    drawWidth = p && Number.isFinite(Number(p.width)) && Number(p.width) > 0 ? Number(p.width) : 1.5;
    drawStyle = p && (p.style === "solid" || p.style === "dashed" || p.style === "dotted") ? p.style : "solid";
    drawFontSize = p && p.fontSize !== undefined ? clampNoteFontSize(p.fontSize) : NOTE_FONT_DEFAULT;
    magnetOn = Boolean(p && p.magnet);
    magnetStrength = p && p.magnetStrength === "weak" ? "weak" : "strong";
    drawLocked = Boolean(p && p.locked);
    drawHidden = Boolean(p && p.hidden);
  }
  function saveDrawPrefs() {
    lsSet("tv.drawPrefs", { color: drawColor, width: drawWidth, style: drawStyle, fontSize: drawFontSize, magnet: magnetOn, magnetStrength, locked: drawLocked, hidden: drawHidden });
  }
  function syncDrawPrefsUi() {
    if (magnetBtn) {
      const isStrong = magnetOn && magnetStrength === "strong";
      magnetBtn.classList.toggle("active", magnetOn);
      magnetBtn.classList.toggle("magnet-strong", isStrong);
      magnetBtn.setAttribute("aria-pressed", String(magnetOn));
      if (!magnetOn) {
        magnetBtn.title = `Magnet mode: Off (click for ${magnetStrength === "strong" ? "Strong" : "Weak"} \u00b7 \u25b8 for options)`;
      } else if (isStrong) {
        magnetBtn.title = "Strong Magnet: always snap to nearest OHLC (click to turn off \u00b7 \u25b8 for options)";
      } else {
        magnetBtn.title = "Weak Magnet: snap when close to OHLC (click to turn off \u00b7 \u25b8 for options)";
      }
    }
    if (magnetPop) {
      const cur = magnetOn ? magnetStrength : "off";
      magnetPop.querySelectorAll("[data-mag]").forEach((b) => {
        const on = b.dataset.mag === cur;
        b.classList.toggle("active", on);
        b.setAttribute("aria-checked", String(on));
        const chk = b.querySelector(".mag-chk");
        if (chk) chk.textContent = on ? "\u2713" : "";
      });
    }
    if (lockDrawBtn) lockDrawBtn.classList.toggle("active", drawLocked);
    if (hideDrawBtn) hideDrawBtn.classList.toggle("active", drawHidden);
  }
  loadDrawPrefsFromStorage();
  let drawingsBySym = (() => {
    const raw = lsGet("tv.drawings", {});
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  })();
  let selectedDrawId = null;
  let draftDraw = null;
  let measureState = null; // { a:{ts,price,idx}, b:{ts,price,idx}, dragging }
  let undoStacks = new Map();
  let redoStacks = new Map();
  let dragMode = null; // null | "pan" | "yaxis" | "divider" | "measure" | "draw_handle" | "draw_move"
  let dragStartY = 0;
  let dragOrigLo = 0;
  let dragOrigHi = 1;
  let dragDivInfo = null;
  let dragDrawHandle = -1;
  let dragDrawOrig = null;
  let dragUndoPushed = false;
  let noteClickCand = null; // { id, moved }
  let editingTextDraw = null;
  let openNoteId = null;
  let editingNoteDraw = null;

  function drawStoreKey() {
    return replayBlind ? "__blind__" : (activeSymbol ? activeSymbol.id : "BTC-USD");
  }

  function curDrawings() {
    if (replayBlind) return blindDrawings;
    const id = activeSymbol ? activeSymbol.id : "BTC-USD";
    if (!Array.isArray(drawingsBySym[id])) drawingsBySym[id] = [];
    else if (drawingsBySym[id].some((d) => !d || !VALID_DRAW_TYPES.has(d.type))) {
      drawingsBySym[id] = drawingsBySym[id].filter((d) => d && VALID_DRAW_TYPES.has(d.type));
    }
    return drawingsBySym[id];
  }

  function saveDrawings(symId = activeSymbol ? activeSymbol.id : "BTC-USD") {
    if (replayBlind) return;
    const list = Array.isArray(drawingsBySym[symId]) ? drawingsBySym[symId] : [];
    const stored = lsGet("tv.drawings", {});
    const next = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
    next[symId] = list;
    drawingsBySym = next;
    if (lsSet("tv.drawings", next, { skipServer: true })) {
      queueServerMerge("tv.drawings", { [symId]: list });
    }
    if (_onNotesChanged) _onNotesChanged();
  }

  function pushUndo() {
    const id = drawStoreKey();
    let st = undoStacks.get(id);
    if (!st) { st = []; undoStacks.set(id, st); }
    st.push(JSON.stringify(curDrawings()));
    if (st.length > 50) st.shift();
    redoStacks.set(id, []);
    syncUndoBtns();
  }

  function syncUndoBtns() {
    const id = drawStoreKey();
    const u = undoStacks.get(id);
    const r = redoStacks.get(id);
    if (undoBtn) undoBtn.disabled = !u || !u.length;
    if (redoBtn) redoBtn.disabled = !r || !r.length;
  }

  function undoDrawing() {
    const id = drawStoreKey();
    const u = undoStacks.get(id);
    if (!u || !u.length) return;
    let r = redoStacks.get(id);
    if (!r) { r = []; redoStacks.set(id, r); }
    r.push(JSON.stringify(curDrawings()));
    const restored = JSON.parse(u.pop());
    if (replayBlind) blindDrawings = restored;
    else drawingsBySym[id] = restored;
    selectedDrawId = null;
    syncNoteAfterMutation();
    saveDrawings(); syncUndoBtns(); syncDrawBar(); scheduleDraw();
  }

  function redoDrawing() {
    const id = drawStoreKey();
    const r = redoStacks.get(id);
    if (!r || !r.length) return;
    let u = undoStacks.get(id);
    if (!u) { u = []; undoStacks.set(id, u); }
    u.push(JSON.stringify(curDrawings()));
    const restored = JSON.parse(r.pop());
    if (replayBlind) blindDrawings = restored;
    else drawingsBySym[id] = restored;
    selectedDrawId = null;
    syncNoteAfterMutation();
    saveDrawings(); syncUndoBtns(); syncDrawBar(); scheduleDraw();
  }

  function newDrawId() {
    return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function barStepSec() {
    const m = TF_META[timeframe];
    return m.unit === "hour" ? m.hours * HOUR_SEC : Math.round(m.days * DAY_SEC);
  }

  function tsToIdx(tsSec) {
    if (N === 0) return 0;
    const step = barStepSec();
    const t0 = DATA[0][8], tN = DATA[N - 1][8];
    if (tsSec <= t0) return (tsSec - t0) / step;
    if (tsSec >= tN) return (N - 1) + (tsSec - tN) / step;
    let lo = 0, hi = N - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (DATA[mid][8] < tsSec) lo = mid + 1; else hi = mid - 1;
    }
    const i1 = Math.min(N - 1, lo);
    const i0 = Math.max(0, i1 - 1);
    const d0 = DATA[i0][8], d1 = DATA[i1][8];
    if (d1 === d0) return i0;
    return i0 + (tsSec - d0) / (d1 - d0);
  }

  function idxToTs(fracIdx) {
    if (N === 0) return 0;
    const step = barStepSec();
    if (fracIdx <= 0) return Math.round(DATA[0][8] + fracIdx * step);
    if (fracIdx >= N - 1) return Math.round(DATA[N - 1][8] + (fracIdx - (N - 1)) * step);
    const i0 = Math.floor(fracIdx);
    const i1 = Math.min(N - 1, i0 + 1);
    return Math.round(DATA[i0][8] + (fracIdx - i0) * (DATA[i1][8] - DATA[i0][8]));
  }

  function snapPoint(x, y) {
    const dc = lastDrawCtx;
    if (!dc) return { ts: 0, price: 0, idx: 0 };
    const frac = dc.xToFracIdx(x);
    let idx = Math.round(frac);
    let ts = idxToTs(idx);
    let price = dc.yToPrice(y);
    if (magnetOn && idx >= 0 && idx < REAL_N) {
      const [, o, h, l, c] = DATA[idx];
      let bestP = price, bestD = magnetStrength === "strong" ? Infinity : 18;
      for (const p of [o, h, l, c]) {
        const d = Math.abs(dc.priceToY(p) - y);
        if (d < bestD) { bestD = d; bestP = p; }
      }
      price = bestP;
    }
    return { ts, price, idx };
  }

  function setActiveTool(t) {
    activeTool = t;
    draftDraw = null;
    if (t !== "select" && openNoteId) closeNotePopover(true);
    if (t !== "measure" && measureState && measureState.dragging) measureState = null;
    for (const b of toolBtns) b.classList.toggle("active", b.dataset.tool === t);
    canvas.style.cursor = t === "select" ? "crosshair" : (t === "text" || t === "note") ? "text" : "crosshair";
    scheduleDraw();
  }

  function noteTimeframe(d) {
    if (d && Array.isArray(d.tfs) && d.tfs.length > 0 && TF_META[d.tfs[0]]) return d.tfs[0];
    return DEFAULT_TIMEFRAME;
  }

  function isDrawingVisibleOn(d, tf = timeframe) {
    if (!d) return false;
    if (d.type === "note") return noteTimeframe(d) === tf;
    if (!Array.isArray(d.tfs)) return true;
    return d.tfs.includes(tf);
  }

  function normalizeDrawingTfs(list) {
    const set = new Set(list.filter((tf) => TF_META[tf]));
    if (set.size === 0) return null;
    const ordered = ALL_TFS.filter((tf) => set.has(tf));
    return ordered.length === ALL_TFS.length ? [] : ordered;
  }

  function fmtDrawingVis(d) {
    if (!d || !Array.isArray(d.tfs) || d.tfs.length === 0 || d.tfs.length >= ALL_TFS.length) {
      return { short: "All TF", tip: `Visible on all ${ALL_TFS.length} timeframes`, custom: false };
    }
    const list = ALL_TFS.filter((tf) => d.tfs.includes(tf));
    if (list.length === 0 || list.length === ALL_TFS.length) {
      return { short: "All TF", tip: `Visible on all ${ALL_TFS.length} timeframes`, custom: false };
    }
    if (list.length === 1) {
      return { short: list[0], tip: `Visible on ${list[0]} only`, custom: true };
    }
    const a = ALL_TFS.indexOf(list[0]);
    const b = ALL_TFS.indexOf(list[list.length - 1]);
    if (b - a + 1 === list.length) {
      if (a === 0) return { short: `\u2264${list[list.length - 1]}`, tip: `Visible on ${list[0]}\u2013${list[list.length - 1]} (${list.length})`, custom: true };
      if (b === ALL_TFS.length - 1) return { short: `\u2265${list[0]}`, tip: `Visible on ${list[0]}\u2013${list[list.length - 1]} (${list.length})`, custom: true };
      return { short: `${list[0]}\u2013${list[list.length - 1]}`, tip: `Visible on ${list.join(", ")}`, custom: true };
    }
    return { short: `${list.length} TF`, tip: `Visible on ${list.join(", ")}`, custom: true };
  }

  function buildDrawVisGroups() {
    if (!dbVisGroups || dbVisGroups.childElementCount) return;
    for (const grp of MA_TF_GROUPS) {
      const wrap = document.createElement("div");
      wrap.className = "vis-grp";
      const lbl = document.createElement("label");
      lbl.className = "vis-grp-toggle";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.dataset.vgrp = grp.key;
      const span = document.createElement("span");
      span.textContent = `${grp.label} (${grp.short})`;
      lbl.append(chk, span);
      const grid = document.createElement("div");
      grid.className = "vis-tf-grid";
      for (const tf of grp.tfs) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "proj-chip vis-tf-chip";
        b.dataset.vtf = tf;
        b.textContent = tf;
        grid.appendChild(b);
      }
      wrap.append(lbl, grid);
      dbVisGroups.appendChild(wrap);
    }
  }

  function syncDrawVisPop(d) {
    if (!dbVisPop || !d) return;
    buildDrawVisGroups();
    const isAll = !Array.isArray(d.tfs) || d.tfs.length === ALL_TFS.length;
    const visSet = new Set(isAll ? ALL_TFS : d.tfs.filter((tf) => TF_META[tf]));
    if (visSet.size === 0) { for (const tf of ALL_TFS) visSet.add(tf); }
    const curIdx = ALL_TFS.indexOf(timeframe);
    const sameSet = (arr) => arr.length === visSet.size && arr.every((tf) => visSet.has(tf));
    dbVpOnly.textContent = `Only ${timeframe}`;
    dbVpBelow.textContent = `\u2264 ${timeframe}`;
    dbVpAbove.textContent = `\u2265 ${timeframe}`;
    dbVisPop.querySelector('[data-vp="all"]').classList.toggle("active", visSet.size === ALL_TFS.length);
    dbVpOnly.classList.toggle("active", sameSet([timeframe]));
    dbVpBelow.classList.toggle("active", curIdx > 0 && sameSet(ALL_TFS.slice(0, curIdx + 1)));
    dbVpAbove.classList.toggle("active", curIdx < ALL_TFS.length - 1 && sameSet(ALL_TFS.slice(curIdx)));
    for (const grp of MA_TF_GROUPS) {
      const chk = dbVisGroups.querySelector(`[data-vgrp="${grp.key}"]`);
      if (!chk) continue;
      const inGrp = grp.tfs.filter((tf) => visSet.has(tf)).length;
      chk.checked = inGrp === grp.tfs.length;
      chk.indeterminate = inGrp > 0 && inGrp < grp.tfs.length;
      const wouldEmpty = inGrp === grp.tfs.length && visSet.size === inGrp;
      chk.disabled = wouldEmpty;
      chk.title = wouldEmpty ? "At least one timeframe must stay visible" : `Toggle all ${grp.label.toLowerCase()} timeframes`;
    }
    dbVisGroups.querySelectorAll("[data-vtf]").forEach((b) => {
      const tf = b.dataset.vtf;
      const on = visSet.has(tf);
      b.classList.toggle("active", on);
      b.classList.toggle("cur", tf === timeframe);
      b.disabled = on && visSet.size === 1;
      b.title = b.disabled ? "At least one timeframe must stay visible" : (tf === timeframe ? `${tf} (current)` : tf);
    });
    const info = fmtDrawingVis(d);
    dbVisMeta.textContent = !visSet.has(timeframe)
      ? `${info.tip} (hidden here)`
      : info.tip;
  }

  function applyDrawingTfs(nextList) {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || d.type === "note") return;
    const norm = normalizeDrawingTfs(nextList);
    if (norm === null) return;
    const prevKey = Array.isArray(d.tfs) ? d.tfs.join(",") : "";
    const nextKey = norm.length === 0 ? "" : norm.join(",");
    if (prevKey === nextKey) return;
    pushUndo();
    if (norm.length === 0) delete d.tfs;
    else d.tfs = norm;
    saveDrawings();
    syncDrawBar();
    scheduleDraw();
  }

  function openDrawVisPop() {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || d.type === "note" || drawHidden || !dbVisPop) return;
    const wasHidden = dbVisPop.hidden;
    if (_closeAllPopovers) _closeAllPopovers(wasHidden ? dbVisPop : null);
    if (!wasHidden) return;
    syncDrawVisPop(d);
    dbVisPop.hidden = false;
    const r = dbVisBtn.getBoundingClientRect();
    dbVisPop.classList.toggle("right", r.right >= 272 && (r.left > window.innerWidth - 272 || r.right > window.innerWidth * 0.55));
    dbVisBtn.setAttribute("aria-expanded", "true");
  }

  function onDrawVisPopClosed() {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (d && !isDrawingVisibleOn(d)) {
      const tip = fmtDrawingVis(d).tip;
      if (openNoteId === d.id) closeNotePopover(true);
      selectedDrawId = null;
      syncDrawBar();
      showToast(`Hidden on ${timeframe} \u00b7 ${tip.charAt(0).toLowerCase()}${tip.slice(1)}`);
    }
  }

  function syncDrawBar() {
    const d = (editingNoteDraw && editingNoteDraw.id === selectedDrawId)
      ? editingNoteDraw
      : curDrawings().find((x) => x.id === selectedDrawId);
    const keepForVis = dbVisPop && !dbVisPop.hidden;
    if (!d || drawHidden || (!isDrawingVisibleOn(d) && !keepForVis)) {
      drawBar.hidden = true;
      if (dbVisPop && !dbVisPop.hidden) {
        dbVisPop.hidden = true;
        dbVisBtn.setAttribute("aria-expanded", "false");
      }
      return;
    }
    const isNote = d.type === "note";
    drawBar.hidden = false;
    drawBar.querySelectorAll(".swatch-btn").forEach((b) => b.classList.toggle("active", b.dataset.dcol === d.color));
    if (dbLineGrp) dbLineGrp.hidden = isNote;
    if (dbNoteGrp) dbNoteGrp.hidden = !isNote;
    if (isNote) {
      const fs = clampNoteFontSize(d.fontSize);
      if (dbFsValBtn) dbFsValBtn.textContent = `${fs}px`;
    } else {
      drawBar.querySelectorAll("[data-dw]").forEach((b) => b.classList.toggle("active", Number(b.dataset.dw) === (d.width || 1.5)));
      drawBar.querySelectorAll("[data-ds]").forEach((b) => b.classList.toggle("active", b.dataset.ds === (d.style || "solid")));
    }
    const isChan = d.type === "channel";
    const canExt = d.type === "trend" || d.type === "ray" || d.type === "ptarget";
    dbExtBtn.hidden = !canExt;
    if (canExt) dbExtBtn.classList.toggle("active", d.type === "ray" || Boolean(d.extend));
    if (dbExtLBtn && dbExtRBtn) {
      dbExtLBtn.hidden = !isChan;
      dbExtRBtn.hidden = !isChan;
      if (isChan) {
        const ef = channelExtFlags(d);
        dbExtLBtn.classList.toggle("active", ef.left);
        dbExtRBtn.classList.toggle("active", ef.right);
      }
    }
    if (dbVisBtn) {
      if (isNote) {
        const ntf = noteTimeframe(d);
        if (dbVisPop && !dbVisPop.hidden) {
          dbVisPop.hidden = true;
          dbVisBtn.setAttribute("aria-expanded", "false");
        }
        dbVisBtn.textContent = ntf;
        dbVisBtn.title = `Notes are only visible on the timeframe where they were added (${ntf})`;
        dbVisBtn.classList.remove("active");
        dbVisBtn.classList.add("db-locked");
        dbVisBtn.setAttribute("aria-disabled", "true");
      } else {
        const vis = fmtDrawingVis(d);
        dbVisBtn.textContent = vis.short;
        dbVisBtn.title = `${vis.tip} \u00b7 Click to change`;
        dbVisBtn.classList.toggle("active", vis.custom);
        dbVisBtn.classList.remove("db-locked");
        dbVisBtn.removeAttribute("aria-disabled");
        if (keepForVis) syncDrawVisPop(d);
      }
    }
  }

  function applyDash(style, w) {
    if (style === "dashed") ctx.setLineDash([6 + w, 4]);
    else if (style === "dotted") ctx.setLineDash([Math.max(1.5, w), 3]);
    else ctx.setLineDash([]);
  }

  function distToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-6) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function channelExtFlags(d) {
    if (typeof d.extendLeft === "boolean" || typeof d.extendRight === "boolean") {
      return { left: Boolean(d.extendLeft), right: Boolean(d.extendRight) };
    }
    return { left: false, right: Boolean(d.extend) };
  }

  function channelGeom(d, priceToY, idxToX, plotW) {
    const x1 = idxToX(tsToIdx(d.p1.ts)), y1 = priceToY(d.p1.price);
    const x2 = idxToX(tsToIdx(d.p2.ts)), y2 = priceToY(d.p2.price);
    const p3 = d.p3 || d.p2;
    const x3 = idxToX(tsToIdx(p3.ts)), y3 = priceToY(p3.price);
    const dx = x2 - x1;
    const t3 = Math.abs(dx) > 1e-4 ? (x3 - x1) / dx : 0.5;
    const offY = y3 - (y1 + t3 * (y2 - y1));
    const x1Less = x1 <= x2;
    const lx = x1Less ? x1 : x2, ly = x1Less ? y1 : y2;
    const rx = x1Less ? x2 : x1, ry = x1Less ? y2 : y1;
    let sx = lx, sy = ly, ex = rx, ey = ry;
    if (Math.abs(dx) > 1e-4 && plotW > 0) {
      const ef = channelExtFlags(d);
      if (ef.left && lx > -20) {
        sx = -20;
        sy = y1 + ((sx - x1) / dx) * (y2 - y1);
      }
      if (ef.right && rx < plotW + 20) {
        ex = plotW + 20;
        ey = y1 + ((ex - x1) / dx) * (y2 - y1);
      }
    }
    return { x1, y1, x2, y2, sx, sy, ex, ey, offY };
  }

  const PTARGET_PT_NAMES = ["top", "left", "right", "break"];

  function projectBreakOntoNeck(pL, pR, pt, dc) {
    if (!pt || !pL || !pR || !dc) return pt ? clonePt(pt) : { ts: 0, price: 0 };
    const xL = dc.idxToX(tsToIdx(pL.ts)), yL = dc.priceToY(pL.price);
    const xR = dc.idxToX(tsToIdx(pR.ts)), yR = dc.priceToY(pR.price);
    const dx = xR - xL;
    if (Math.abs(dx) <= 1e-4) return { ts: pL.ts, price: pt.price };
    const xB = dc.idxToX(tsToIdx(pt.ts));
    const yB = yL + ((xB - xL) / dx) * (yR - yL);
    let price = pt.price;
    if (typeof dc.yToPrice === "function" && Number.isFinite(yB)) {
      price = scaleMode === "log" ? Math.max(1e-12, dc.yToPrice(yB)) : dc.yToPrice(yB);
    }
    return { ts: pt.ts, price };
  }

  function priceTargetGeom(d, priceToY, idxToX, yToPrice, plotW) {
    if (!d || !d.p1) return null;
    const step = Number.isInteger(d.step) ? d.step : 4;
    const pT = d.p1;
    const pL = d.p2 || pT;
    const pR = d.p3 || pL;
    const pB = d.p4 || pR;
    const xT = idxToX(tsToIdx(pT.ts)), yT = priceToY(pT.price);
    const xL = idxToX(tsToIdx(pL.ts)), yL = priceToY(pL.price);
    const xR = idxToX(tsToIdx(pR.ts)), yR = priceToY(pR.price);
    const dx = xR - xL;
    const isVert = Math.abs(dx) <= 1e-4;
    const yNeckAt = (x) => (!isVert ? yL + ((x - xL) / dx) * (yR - yL) : (yL + yR) * 0.5);
    // Always constrain "break" onto the "neck" line or its extension.
    const rawXB = idxToX(tsToIdx(pB.ts)), rawYB = priceToY(pB.price);
    const xB = isVert ? xL : rawXB;
    const yB = isVert ? rawYB : yNeckAt(xB);
    let breakPrice = pB.price;
    if (!isVert && typeof yToPrice === "function" && Number.isFinite(yB)) {
      breakPrice = scaleMode === "log" ? Math.max(1e-12, yToPrice(yB)) : yToPrice(yB);
    }
    const yNeckT = yNeckAt(xT);
    const hY = yNeckT - yT;
    const yTarget = yB + hY;
    let ex = xR, ey = yR;
    if (d.extend && !isVert && plotW > 0) {
      ex = dx >= 0 ? plotW + 20 : -20;
      ey = yNeckAt(ex);
    }
    const minNx = Math.min(xL, ex), maxNx = Math.max(xL, ex);
    let breakGuideX = null, breakGuideY = null;
    if (step >= 3) {
      if (!isVert && (xB < minNx - 0.5 || xB > maxNx + 0.5)) {
        if (Math.abs(xB - xL) <= Math.abs(xB - ex)) { breakGuideX = xL; breakGuideY = yL; }
        else { breakGuideX = ex; breakGuideY = ey; }
      } else if (isVert) {
        const minNy = Math.min(yL, yR), maxNy = Math.max(yL, yR);
        if (yB < minNy - 0.5) { breakGuideX = xL; breakGuideY = minNy; }
        else if (yB > maxNy + 0.5) { breakGuideX = xL; breakGuideY = maxNy; }
      }
    }
    let guideX = null, guideY = null;
    if (step >= 2 && !isVert && (xT < minNx - 0.5 || xT > maxNx + 0.5)) {
      const gx = Math.abs(xT - xL) <= Math.abs(xT - ex) ? xL : ex;
      const gy = gx === xL ? yL : ey;
      // Skip duplicate faint guide if break's dotted extension already covers xT on the same side.
      const coveredByBreak = breakGuideX !== null && breakGuideX === gx && (
        (gx === minNx && xB <= xT + 0.5) || (gx === maxNx && xB >= xT - 0.5)
      );
      if (!coveredByBreak) { guideX = gx; guideY = gy; }
    }
    let targetPrice = breakPrice;
    if (typeof yToPrice === "function" && Number.isFinite(yTarget)) {
      targetPrice = yToPrice(yTarget);
    }
    return {
      step, pT, pL, pR, pB, breakPrice,
      xT, yT, xL, yL, xR, yR, xB, yB,
      ex, ey, yNeckT, hY, yTarget,
      guideX, guideY, breakGuideX, breakGuideY, targetPrice,
    };
  }

  function priceTargetLabelBox(g, L) {
    if (!g || !Number.isFinite(g.xB) || !Number.isFinite(g.yB) || !Number.isFinite(g.yTarget)) return null;
    const minY = Math.min(g.yB, g.yTarget), maxY = Math.max(g.yB, g.yTarget);
    if (g.xB < 0 || g.xB > L.plotW || maxY < L.priceTop || minY > L.priceBottom) return null;
    const bp = g.breakPrice;
    const tp = g.targetPrice;
    const diff = tp - bp;
    const pct = bp > 0 ? (diff / bp) * 100 : 0;
    const refP = Math.max(Math.abs(bp), Math.abs(tp));
    const tpStr = tp < 0 ? `-${fmtPriceFull(-tp)}` : fmtPriceFull(tp);
    const chgStr = `${fmtPriceSigned(diff, refP)} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
    const lbl = `${tpStr} \u00b7 ${chgStr}`;
    ctx.save();
    ctx.font = `600 11px ${COLORS.mono}`;
    const pw = Math.ceil(ctx.measureText(lbl).width) + 6;
    ctx.restore();
    const ph = 18;
    const down = g.yTarget >= g.yB;
    const px = Math.max(4, Math.min(L.plotW - pw - 4, g.xB - pw * 0.5));
    const pyBox = Math.max(L.priceTop + 4, Math.min(L.priceBottom - ph - 4, down ? g.yTarget + 5 : g.yTarget - ph - 5));
    return { lbl, tpStr, chgStr, diff, pct, px, py: pyBox, pw, ph };
  }

  function drawSmallDrawTag(text, cx, cy, col, L) {
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    if (cx < 0 || cx > L.plotW || cy < L.priceTop || cy > L.priceBottom) return;
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = `600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const tw = Math.ceil(ctx.measureText(text).width) + 4;
    const th = 14;
    const x = Math.max(2, Math.min(L.plotW - tw - 2, Math.round(cx - tw * 0.5)));
    const y = Math.max(L.priceTop + 2, Math.min(L.priceBottom - th - 2, Math.round(cy - th * 0.5)));
    ctx.fillStyle = col;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + tw * 0.5, y + th * 0.5 + 0.5);
    ctx.restore();
  }

  function paneForNote(d, dc) {
    if (!dc || !dc.panes) return null;
    const pid = d && typeof d.pane === "string" && d.pane ? d.pane : "price";
    return dc.panes[pid] || null;
  }

  function paneAtY(y, dc) {
    if (!dc || !dc.panes) return null;
    for (const pid of Object.keys(dc.panes)) {
      const p = dc.panes[pid];
      if (p && p.h > 0 && y >= p.top && y <= p.bottom) return p;
    }
    return null;
  }

  function noteMarkerGeom(d, dc) {
    const pane = paneForNote(d, dc);
    if (!pane || !d || !d.p1) return null;
    const x = dc.idxToX(tsToIdx(d.p1.ts));
    const y = pane.toY(d.p1.price);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const bw = 20, bh = 16, tail = 4;
    const flip = (y - pane.top) < (bh + tail + 4) && (pane.bottom - y) >= (bh + tail + 2);
    const bx = Math.round(x - bw * 0.5);
    const by = Math.round(flip ? y + tail : y - bh - tail);
    return { x, y, bx, by, bw, bh, tail, flip, pane };
  }

  function snapNotePoint(x, y, dc, fallbackPane = null) {
    const pane = paneAtY(y, dc) || fallbackPane;
    if (!pane) return null;
    const clampedY = Math.max(pane.top + 3, Math.min(pane.bottom - 3, y));
    if (pane.id === "price") {
      const pt = snapPoint(x, clampedY);
      return { pane: "price", p1: { ts: pt.ts, price: pt.price } };
    }
    const idx = Math.round(dc.xToFracIdx(x));
    const ts = idxToTs(idx);
    const val = pane.fromY(clampedY);
    if (!Number.isFinite(val)) return null;
    return { pane: pane.id, p1: { ts, price: val } };
  }

  function drawingHandles(d, dc) {
    if (d.type === "note") return [];
    const tx = (ts) => dc.idxToX(tsToIdx(ts));
    const py = (p) => dc.priceToY(p);
    if (d.type === "hline") return [{ x: dc.L.plotW * 0.5, y: py(d.p1.price) }];
    if (d.type === "hray" || d.type === "text") return [{ x: tx(d.p1.ts), y: py(d.p1.price) }];
    if (d.type === "vline") return [{ x: tx(d.p1.ts), y: (dc.L.priceTop + dc.L.priceBottom) * 0.5 }];
    if (d.type === "trend" || d.type === "ray" || d.type === "prange") {
      return [{ x: tx(d.p1.ts), y: py(d.p1.price) }, { x: tx(d.p2.ts), y: py(d.p2.price) }];
    }
    if (d.type === "channel") {
      const g = channelGeom(d, dc.priceToY, dc.idxToX, dc.L.plotW);
      if (d.step === 1) return [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }];
      const mx = (g.x1 + g.x2) * 0.5, my = (g.y1 + g.y2) * 0.5;
      if (d.step === 2) return [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }, { x: mx, y: my + g.offY }];
      return [
        { x: g.x1, y: g.y1 },
        { x: g.x2, y: g.y2 },
        { x: mx, y: my },
        { x: g.x1, y: g.y1 + g.offY },
        { x: g.x2, y: g.y2 + g.offY },
        { x: mx, y: my + g.offY },
      ];
    }
    if (d.type === "ptarget") {
      const g = priceTargetGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
      if (!g) return [];
      const hs = [{ x: g.xT, y: g.yT }];
      if (d.p2) hs.push({ x: g.xL, y: g.yL });
      if (g.step >= 2 && d.p3) hs.push({ x: g.xR, y: g.yR });
      if (g.step >= 3 && d.p4) hs.push({ x: g.xB, y: g.yB });
      return hs;
    }
    return [];
  }

  function prangeLabelBox(d, lx, rx, ty, by, L) {
    const up = d.p2.price >= d.p1.price;
    const midX = Math.floor((lx + rx) * 0.5) + 0.5;
    if (!Number.isFinite(midX) || !Number.isFinite(ty) || !Number.isFinite(by)) return null;
    if (rx < 0 || lx > L.plotW || midX < -10 || midX > L.plotW + 10 || by < L.priceTop || ty > L.priceBottom) return null;
    const diff = d.p2.price - d.p1.price;
    const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0;
    const lbl = `${fmtPriceSigned(diff, Math.max(d.p1.price, d.p2.price))} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
    ctx.save();
    ctx.font = `600 11px ${COLORS.mono}`;
    const pw = Math.ceil(ctx.measureText(lbl).width) + 6;
    ctx.restore();
    const ph = 18;
    const px = Math.max(4, Math.min(L.plotW - pw - 4, midX - pw * 0.5));
    const pyBox = Math.max(L.priceTop + 4, Math.min(L.priceBottom - ph - 4, up ? ty - ph - 4 : by + 4));
    return { lbl, px, py: pyBox, pw, ph, midX };
  }

  function hitTestDrawing(d, mx, my, dc) {
    const tx = (ts) => dc.idxToX(tsToIdx(ts));
    const py = (p) => dc.priceToY(p);
    const L = dc.L;
    if (mx < 0 || mx > L.plotW) return null;
    if (d.type === "note") {
      const g = noteMarkerGeom(d, dc);
      if (!g) return null;
      if (my < g.pane.top || my > g.pane.bottom) return null;
      if (mx >= g.bx - 3 && mx <= g.bx + g.bw + 3 && my >= g.by - 3 && my <= g.by + g.bh + 3) {
        return { kind: "body" };
      }
      if (Math.hypot(mx - g.x, my - g.y) <= 9) return { kind: "body" };
      return null;
    }
    if (d.type === "vline") {
      if (my < L.priceTop || my > L.axisY) return null;
    } else if (my < L.priceTop || my > L.priceTop + L.priceH) {
      return null;
    }
    const handles = drawingHandles(d, dc);
    for (let i = 0; i < handles.length; i++) {
      if (Math.hypot(mx - handles[i].x, my - handles[i].y) <= 8) return { kind: "handle", idx: i };
    }
    const tol = 7;
    if (d.type === "hline") return Math.abs(my - py(d.p1.price)) <= tol ? { kind: "body" } : null;
    if (d.type === "hray") return mx >= tx(d.p1.ts) - tol && Math.abs(my - py(d.p1.price)) <= tol ? { kind: "body" } : null;
    if (d.type === "vline") return Math.abs(mx - tx(d.p1.ts)) <= tol ? { kind: "body" } : null;
    if (d.type === "trend" || d.type === "ray") {
      const x1 = tx(d.p1.ts), y1 = py(d.p1.price), x2 = tx(d.p2.ts), y2 = py(d.p2.price);
      let ex = x2, ey = y2;
      if ((d.type === "ray" || d.extend) && Math.abs(x2 - x1) > 1e-4) {
        const dir = x2 >= x1 ? 1 : -1;
        ex = dir > 0 ? L.plotW + 20 : -20;
        ey = y1 + ((ex - x1) / (x2 - x1)) * (y2 - y1);
      }
      return distToSeg(mx, my, x1, y1, ex, ey) <= tol ? { kind: "body" } : null;
    }
    if (d.type === "prange") {
      const x1 = tx(d.p1.ts), x2 = tx(d.p2.ts), y1 = py(d.p1.price), y2 = py(d.p2.price);
      const lx = Math.min(x1, x2), rx = Math.max(x1, x2), ty = Math.min(y1, y2), by = Math.max(y1, y2);
      const midX = Math.floor((lx + rx) * 0.5) + 0.5;
      if (
        distToSeg(mx, my, lx, y1, rx, y1) <= tol ||
        distToSeg(mx, my, lx, y2, rx, y2) <= tol ||
        (by - ty >= 6 && distToSeg(mx, my, midX, y1, midX, y2) <= tol)
      ) return { kind: "body" };
      const box = prangeLabelBox(d, lx, rx, ty, by, L);
      if (box && mx >= box.px - 2 && mx <= box.px + box.pw + 2 && my >= box.py - 2 && my <= box.py + box.ph + 2) {
        return { kind: "body" };
      }
      return null;
    }
    if (d.type === "channel") {
      const g = channelGeom(d, dc.priceToY, dc.idxToX, L.plotW);
      if (
        distToSeg(mx, my, g.sx, g.sy, g.ex, g.ey) <= tol ||
        (Math.abs(g.offY) > 0.5 && distToSeg(mx, my, g.sx, g.sy + g.offY, g.ex, g.ey + g.offY) <= tol) ||
        (Math.abs(g.offY) > 4 && distToSeg(mx, my, g.sx, g.sy + g.offY * 0.5, g.ex, g.ey + g.offY * 0.5) <= tol)
      ) return { kind: "body" };
      return null;
    }
    if (d.type === "ptarget") {
      const g = priceTargetGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, L.plotW);
      if (!g) return null;
      if (
        (g.step >= 2 && distToSeg(mx, my, g.xL, g.yL, g.ex, g.ey) <= tol) ||
        (g.breakGuideX !== null && distToSeg(mx, my, g.breakGuideX, g.breakGuideY, g.xB, g.yB) <= tol) ||
        (g.guideX !== null && distToSeg(mx, my, g.guideX, g.guideY, g.xT, g.yNeckT) <= tol) ||
        (g.step >= 2 && distToSeg(mx, my, g.xT, g.yT, g.xT, g.yNeckT) <= tol) ||
        (g.step >= 3 && distToSeg(mx, my, g.xB, g.yB, g.xB, g.yTarget) <= tol) ||
        (g.step >= 3 && distToSeg(mx, my, g.xB - 10, g.yTarget, g.xB + 10, g.yTarget) <= tol)
      ) return { kind: "body" };
      if (g.step >= 3) {
        const box = priceTargetLabelBox(g, L);
        if (box && mx >= box.px - 2 && mx <= box.px + box.pw + 2 && my >= box.py - 2 && my <= box.py + box.ph + 2) {
          return { kind: "body" };
        }
      }
      return null;
    }
    if (d.type === "text") {
      const x = tx(d.p1.ts), y = py(d.p1.price);
      ctx.save();
      ctx.font = `500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const tw = ctx.measureText(d.text || "Note").width + 8;
      ctx.restore();
      return mx >= x - 2 && mx <= x + tw + 2 && my >= y - 18 && my <= y + 6 ? { kind: "body" } : null;
    }
    return null;
  }

  function hexAlpha(hex, a) {
    if (!hex || hex[0] !== "#" || hex.length !== 7) return `rgba(2,132,199,${a})`;
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${a})`;
  }

  function renderOneDrawing(d, L, priceToY, idxToX, isSel) {
    const tx = (ts) => idxToX(tsToIdx(ts));
    const py = (p) => priceToY(p);
    const col = d.color || "#0284c7";
    const lw = d.width || 1.5;

    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    applyDash(d.style || "solid", lw);

    if (d.type === "vline") {
      const x = Math.floor(tx(d.p1.ts)) + 0.5;
      if (x >= 0 && x <= L.plotW) {
        ctx.beginPath(); ctx.moveTo(x, L.priceTop); ctx.lineTo(x, L.axisY); ctx.stroke();
      }
      ctx.restore();
    } else {
      ctx.beginPath(); ctx.rect(0, L.priceTop, L.plotW, L.priceH); ctx.clip();
      if (d.type === "hline" || d.type === "hray") {
        const y = Math.floor(py(d.p1.price)) + 0.5;
        const x0 = d.type === "hray" ? tx(d.p1.ts) : 0;
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(L.plotW, y); ctx.stroke();
      } else if (d.type === "trend" || d.type === "ray") {
        const x1 = tx(d.p1.ts), y1 = py(d.p1.price), x2 = tx(d.p2.ts), y2 = py(d.p2.price);
        let ex = x2, ey = y2;
        if ((d.type === "ray" || d.extend) && Math.abs(x2 - x1) > 1e-4) {
          ex = x2 >= x1 ? L.plotW + 20 : -20;
          ey = y1 + ((ex - x1) / (x2 - x1)) * (y2 - y1);
        }
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(ex, ey); ctx.stroke();
      } else if (d.type === "channel") {
        const g = channelGeom(d, priceToY, idxToX, L.plotW);
        ctx.beginPath();
        ctx.moveTo(g.sx, g.sy); ctx.lineTo(g.ex, g.ey);
        if (Math.abs(g.offY) > 0.5) {
          ctx.moveTo(g.sx, g.sy + g.offY); ctx.lineTo(g.ex, g.ey + g.offY);
        }
        ctx.stroke();
        if (Math.abs(g.offY) > 4) {
          ctx.save();
          ctx.strokeStyle = hexAlpha(col, 0.6);
          ctx.lineWidth = Math.max(1, lw * 0.75);
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(g.sx, g.sy + g.offY * 0.5);
          ctx.lineTo(g.ex, g.ey + g.offY * 0.5);
          ctx.stroke();
          ctx.restore();
        }
      } else if (d.type === "prange") {
        const x1 = tx(d.p1.ts), x2 = tx(d.p2.ts), y1 = py(d.p1.price), y2 = py(d.p2.price);
        const lx = Math.min(x1, x2), rx = Math.max(x1, x2);
        const ty = Math.min(y1, y2), by = Math.max(y1, y2), rh = by - ty;
        const up = d.p2.price >= d.p1.price;
        ctx.beginPath();
        ctx.moveTo(lx, Math.floor(y1) + 0.5); ctx.lineTo(rx, Math.floor(y1) + 0.5);
        ctx.moveTo(lx, Math.floor(y2) + 0.5); ctx.lineTo(rx, Math.floor(y2) + 0.5);
        ctx.stroke();
        const midX = Math.floor((lx + rx) * 0.5) + 0.5;
        if (rh >= 6) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.lineWidth = Math.max(1, lw);
          ctx.beginPath();
          ctx.moveTo(midX, y1); ctx.lineTo(midX, y2);
          if (rh >= 12) {
            const dir = y2 < y1 ? -1 : 1;
            ctx.moveTo(midX - 4, y2 - dir * 5);
            ctx.lineTo(midX, y2);
            ctx.lineTo(midX + 4, y2 - dir * 5);
          }
          ctx.stroke();
          ctx.restore();
        }
        const box = prangeLabelBox(d, lx, rx, ty, by, L);
        if (box) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.font = `600 11px ${COLORS.mono}`;
          ctx.fillStyle = col;
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(box.lbl, box.px + box.pw * 0.5, box.py + box.ph * 0.5 + 0.5);
          ctx.restore();
        }
      } else if (d.type === "ptarget") {
        const g = priceTargetGeom(d, priceToY, idxToX, lastDrawCtx && lastDrawCtx.yToPrice, L.plotW);
        if (g) {
          if (g.step === 1) {
            ctx.save();
            ctx.strokeStyle = hexAlpha(col, 0.45);
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(g.xT, g.yT);
            ctx.lineTo(g.xL, g.yL);
            ctx.stroke();
            ctx.restore();
          }
          if (g.step >= 2) {
            // Optional faint dotted guide when top is outside the left..right neck span
            if (g.guideX !== null) {
              ctx.save();
              ctx.strokeStyle = hexAlpha(col, 0.4);
              ctx.lineWidth = Math.max(1, lw * 0.8);
              ctx.setLineDash([2.5, 3]);
              ctx.beginPath();
              ctx.moveTo(g.guideX, g.guideY);
              ctx.lineTo(g.xT, g.yNeckT);
              ctx.stroke();
              ctx.restore();
            }
            // "neck" line between left and right (extended if d.extend)
            ctx.beginPath();
            ctx.moveTo(g.xL, g.yL);
            ctx.lineTo(g.ex, g.ey);
            ctx.stroke();
            // Dotted extension of "neck" to "break" when "break" lies beyond the neck segment
            if (g.breakGuideX !== null) {
              ctx.save();
              ctx.strokeStyle = hexAlpha(col, 0.85);
              ctx.lineWidth = Math.max(1, lw);
              ctx.setLineDash([Math.max(1.5, lw), 3]);
              ctx.beginPath();
              ctx.moveTo(g.breakGuideX, g.breakGuideY);
              ctx.lineTo(g.xB, g.yB);
              ctx.stroke();
              ctx.restore();
            }
            // "height" vertical line from top to neck
            const hx = Math.floor(g.xT) + 0.5;
            ctx.save();
            ctx.strokeStyle = hexAlpha(col, 0.85);
            ctx.lineWidth = Math.max(1, lw);
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(hx, g.yT);
            ctx.lineTo(hx, g.yNeckT);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(g.xT, g.yNeckT, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          if (g.step >= 3) {
            // "target" vertical line from break with same height as "height"
            const bx = Math.floor(g.xB) + 0.5;
            const ty = Math.floor(g.yTarget) + 0.5;
            const absH = Math.abs(g.yTarget - g.yB);
            ctx.save();
            ctx.setLineDash([]);
            ctx.strokeStyle = col;
            ctx.lineWidth = Math.max(1, lw);
            ctx.beginPath();
            ctx.moveTo(bx, g.yB);
            ctx.lineTo(bx, g.yTarget);
            if (absH >= 12) {
              const dir = g.yTarget >= g.yB ? 1 : -1;
              ctx.moveTo(bx - 4, g.yTarget - dir * 5);
              ctx.lineTo(bx, g.yTarget);
              ctx.lineTo(bx + 4, g.yTarget - dir * 5);
            }
            ctx.moveTo(bx - 10, ty);
            ctx.lineTo(bx + 10, ty);
            ctx.stroke();
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(g.xB, g.yB, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            // Price change label at end of "target" line
            const box = priceTargetLabelBox(g, L);
            if (box) {
              ctx.save();
              ctx.setLineDash([]);
              ctx.font = `600 11px ${COLORS.mono}`;
              ctx.fillStyle = col;
              ctx.textAlign = "center"; ctx.textBaseline = "middle";
              ctx.fillText(box.lbl, box.px + box.pw * 0.5, box.py + box.ph * 0.5 + 0.5);
              ctx.restore();
            }
          }
          if (isSel) {
            const topAbove = g.yT <= g.yNeckT;
            const targetDown = g.yTarget >= g.yB;
            drawSmallDrawTag("top", g.xT, g.yT + (g.step >= 2 ? (topAbove ? -13 : 13) : -13), col, L);
            drawSmallDrawTag("left", g.xL, g.yL + (g.step >= 2 ? (topAbove ? 13 : -13) : 13), col, L);
            if (g.step >= 2) {
              drawSmallDrawTag("right", g.xR, g.yR + (topAbove ? 13 : -13), col, L);
              if (Math.hypot(g.xR - g.xL, g.yR - g.yL) >= 44) {
                drawSmallDrawTag("neck", (g.xL + g.xR) * 0.5, (g.yL + g.yR) * 0.5 + (topAbove ? 11 : -11), col, L);
              }
              if (Math.abs(g.hY) >= 28) {
                drawSmallDrawTag("height", g.xT + 22, (g.yT + g.yNeckT) * 0.5, col, L);
              }
            }
            if (g.step >= 3) {
              drawSmallDrawTag("break", g.xB, g.yB + (targetDown ? -13 : 13), col, L);
              if (Math.abs(g.hY) >= 28) {
                drawSmallDrawTag("target", g.xB - 22, (g.yB + g.yTarget) * 0.5, col, L);
              }
            }
          }
        }
      } else if (d.type === "text") {
        const x = tx(d.p1.ts), y = py(d.p1.price);
        const txt = d.text || "Note";
        ctx.font = `500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.fillStyle = col; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(txt, x + 4, y - 6);
      }
      ctx.restore();

      // Right-axis price tag for hline / hray
      if (d.type === "hline" || d.type === "hray") {
        const y = py(d.p1.price);
        if ((d.type === "hline" || tx(d.p1.ts) <= L.plotW) && y >= L.priceTop && y <= L.priceBottom) {
          ctx.font = `10.5px ${COLORS.mono}`; ctx.textAlign = "center";
          drawPill(L.axisX + 2, y - 8, RIGHT_AXIS_W - 4, 16, fmtPriceFull(d.p1.price), col, "#ffffff");
        }
      }
    }

    if (isSel && lastDrawCtx) {
      const hs = drawingHandles(d, lastDrawCtx);
      const maxHY = (d.type === "vline" ? L.axisY : L.priceBottom) + 8;
      ctx.save();
      for (const h of hs) {
        if (h.x < -8 || h.x > L.plotW + 8 || h.y < L.priceTop - 8 || h.y > maxHY) continue;
        ctx.beginPath(); ctx.arc(h.x, h.y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff"; ctx.fill();
        ctx.strokeStyle = "#0284c7"; ctx.lineWidth = 1.6; ctx.stroke();
      }
      ctx.restore();
    }
  }

  function renderNoteMarker(d, dc, isSel) {
    const g = noteMarkerGeom(d, dc);
    if (!g) return;
    const { x, y, bx, by, bw, bh, flip, pane } = g;
    if (x < -bw || x > dc.L.plotW + bw || y < pane.top - bh - 8 || y > pane.bottom + bh + 8) return;
    const col = d.color || "#0284c7";
    const isOpen = openNoteId === d.id || (editingNoteDraw && editingNoteDraw.id === d.id);
    const r = 4;
    const tipX = Math.max(bx + r + 3, Math.min(bx + bw - r - 3, x));

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(bx + r, by);
      if (flip) {
        ctx.lineTo(tipX - 3.5, by);
        ctx.lineTo(x, y);
        ctx.lineTo(tipX + 3.5, by);
      }
      ctx.lineTo(bx + bw - r, by);
      ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
      ctx.lineTo(bx + bw, by + bh - r);
      ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
      if (!flip) {
        ctx.lineTo(tipX + 3.5, by + bh);
        ctx.lineTo(x, y);
        ctx.lineTo(tipX - 3.5, by + bh);
      }
      ctx.lineTo(bx + r, by + bh);
      ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
      ctx.lineTo(bx, by + r);
      ctx.quadraticCurveTo(bx, by, bx + r, by);
      ctx.closePath();
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, dc.L.plotW, pane.h);
    ctx.clip();
    ctx.setLineDash([]);
    ctx.lineJoin = "round";

    if (isSel || isOpen) {
      tracePath();
      ctx.strokeStyle = hexAlpha(col, 0.35);
      ctx.lineWidth = 6;
      ctx.stroke();
    }
    tracePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = isSel || isOpen ? 1.8 : 1.25;
    ctx.stroke();

    // Three subtle crisp horizontal lines representing note text inside the marker
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";
    const lx0 = bx + 4.5;
    const ly1 = by + 5.2, ly2 = by + 8.3, ly3 = by + 11.4;
    ctx.beginPath();
    ctx.moveTo(lx0, ly1); ctx.lineTo(bx + bw - 4.5, ly1);
    ctx.moveTo(lx0, ly2); ctx.lineTo(bx + bw - 4.5, ly2);
    ctx.moveTo(lx0, ly3); ctx.lineTo(bx + bw - 8, ly3);
    ctx.stroke();
    ctx.restore();
  }

  _drawUnderCross = (L, priceToY, idxToX) => {
    if (drawHidden) return;
    for (const d of curDrawings()) {
      if (d.type === "note") continue;
      if (isDrawingVisibleOn(d)) renderOneDrawing(d, L, priceToY, idxToX, d.id === selectedDrawId);
    }
    if (draftDraw && draftDraw.type !== "note") renderOneDrawing(draftDraw, L, priceToY, idxToX, true);
    if (activeTool === "ptarget") {
      const idx = draftDraw && draftDraw.type === "ptarget" ? Math.min(3, draftDraw.step || 0) : 0;
      const hint = `Price Target \u00b7 ${idx + 1}/4: Click "${PTARGET_PT_NAMES[idx]}"`;
      ctx.save();
      ctx.font = `500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const pw = Math.ceil(ctx.measureText(hint).width) + 16;
      const ph = 22;
      const px = Math.max(6, L.plotW - pw - 10);
      const py = L.priceTop + 8;
      ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(hint, px + pw * 0.5, py + ph * 0.5 + 0.5);
      ctx.restore();
    }
  };

  const DRAW_LBL_HOVER_MS = 220;
  let hoverLblTimer = null;
  let hoverLblKey = null;

  function hideDrawLabelPop() {
    if (hoverLblTimer) { clearTimeout(hoverLblTimer); hoverLblTimer = null; }
    hoverLblKey = null;
    if (drawLblPop && !drawLblPop.hidden) drawLblPop.hidden = true;
  }

  function showDrawLabelPop(hit, dc) {
    if (!drawLblPop || !hit || !dc) return;
    drawLblPop.textContent = hit.text;
    drawLblPop.style.color = hit.color || "#0284c7";
    drawLblPop.style.fontFamily = hit.mono ? "var(--mono)" : "var(--sans)";
    drawLblPop.style.fontWeight = String(hit.weight || 600);
    drawLblPop.style.fontSize = `${hit.size || 22}px`;
    drawLblPop.style.textAlign = hit.align || "center";
    drawLblPop.hidden = false;
    const L = dc.L;
    const pw = drawLblPop.offsetWidth || 120;
    const ph = drawLblPop.offsetHeight || 36;
    const rawL = hit.align === "left" ? hit.x : (hit.x + hit.w * 0.5 - pw * 0.5);
    const maxL = Math.max(6, Math.min(L.plotW - pw - 6, width - pw - 6));
    const left = Math.max(6, Math.min(maxL, rawL));
    const above = hit.y - ph - 8;
    const below = hit.y + hit.h + 8;
    let top = above >= L.priceTop + 4 ? above : below;
    top = Math.max(6, Math.min(height - ph - 6, top));
    drawLblPop.style.left = `${Math.round(left)}px`;
    drawLblPop.style.top = `${Math.round(top)}px`;
  }

  function measureLabelBox(m, L, priceToY, idxToX) {
    if (!m || !m.a || !m.b) return null;
    const { a, b } = m;
    const x1 = idxToX(tsToIdx(a.ts)), x2 = idxToX(tsToIdx(b.ts));
    const y1 = priceToY(a.price), y2 = priceToY(b.price);
    const mLx = Math.min(x1, x2), mRx = Math.max(x1, x2), mTy = Math.min(y1, y2), mBy = Math.max(y1, y2);
    if (mRx < 0 || mLx > L.plotW || mBy < L.priceTop || mTy > L.priceBottom) return null;
    const up = b.price >= a.price;
    const col = up ? "#0284c7" : "#d92d20";
    const diff = b.price - a.price;
    const pct = a.price > 0 ? (diff / a.price) * 100 : 0;
    const iA = Math.max(0, Math.min(REAL_N - 1, Math.round(tsToIdx(a.ts))));
    const iB = Math.max(0, Math.min(REAL_N - 1, Math.round(tsToIdx(b.ts))));
    const bars = Math.abs(iB - iA);
    let volSum = 0;
    for (let i = Math.min(iA, iB); i <= Math.max(iA, iB); i++) volSum += DATA[i][5];
    const dtSec = Math.abs(b.ts - a.ts);
    const dur = dtSec >= 86400 * 365 ? `${(dtSec / (86400 * 365.25)).toFixed(1)}y`
      : dtSec >= 86400 ? `${Math.round(dtSec / 86400)}d`
      : `${Math.round(dtSec / 3600)}h`;
    const line1 = `${fmtPriceSigned(diff, Math.max(a.price, b.price))} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
    const line2 = `${bars} bars, ${dur}` + (hasVolume() ? ` \u00b7 Vol ${fmtVol(volSum, false)}` : "");
    ctx.save();
    ctx.font = `600 11px ${COLORS.mono}`;
    const bw = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 8;
    ctx.restore();
    const bh = 32;
    const bx = Math.max(6, Math.min(L.plotW - bw - 6, (x1 + x2) / 2 - bw / 2));
    const by = Math.max(L.priceTop + 6, Math.min(L.priceBottom - bh - 6, up ? mTy - bh - 4 : mBy + 4));
    return { line1, line2, bx, by, bw, bh, col };
  }

  function hoveredDrawLabelAt(mx, my, dc) {
    if (!dc || mx === null || my === null) return null;
    const L = dc.L;
    if (mx < 0 || mx > L.plotW || my < L.priceTop || my > L.priceBottom) return null;
    if (measureState && !measureState.dragging && REAL_N > 0) {
      const mb = measureLabelBox(measureState, L, dc.priceToY, dc.idxToX);
      if (mb && mx >= mb.bx - 3 && mx <= mb.bx + mb.bw + 3 && my >= mb.by - 3 && my <= mb.by + mb.bh + 3) {
        return {
          key: "measure",
          text: `${mb.line1}\n${mb.line2}`,
          color: mb.col,
          mono: true,
          weight: 600,
          size: 22,
          align: "center",
          x: mb.bx, y: mb.by, w: mb.bw, h: mb.bh,
        };
      }
    }
    if (drawHidden) return null;
    const tx = (ts) => dc.idxToX(tsToIdx(ts));
    const py = (p) => dc.priceToY(p);
    const list = curDrawings();
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i];
      if (!isDrawingVisibleOn(d)) continue;
      if (d.type === "prange") {
        const x1 = tx(d.p1.ts), x2 = tx(d.p2.ts), y1 = py(d.p1.price), y2 = py(d.p2.price);
        const box = prangeLabelBox(d, Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2), L);
        if (box && mx >= box.px - 3 && mx <= box.px + box.pw + 3 && my >= box.py - 3 && my <= box.py + box.ph + 3) {
          return {
            key: `prange:${d.id}`, text: box.lbl, color: d.color || "#0284c7",
            mono: true, weight: 600, size: 22, align: "center",
            x: box.px, y: box.py, w: box.pw, h: box.ph,
          };
        }
      } else if (d.type === "ptarget") {
        const g = priceTargetGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, L.plotW);
        if (g && g.step >= 3) {
          const box = priceTargetLabelBox(g, L);
          if (box && mx >= box.px - 3 && mx <= box.px + box.pw + 3 && my >= box.py - 3 && my <= box.py + box.ph + 3) {
            return {
              key: `ptarget:${d.id}`, text: box.lbl, color: d.color || "#0284c7",
              mono: true, weight: 600, size: 22, align: "center",
              x: box.px, y: box.py, w: box.pw, h: box.ph,
            };
          }
        }
      } else if (d.type === "text") {
        const x = tx(d.p1.ts), y = py(d.p1.price);
        const txt = d.text || "Note";
        ctx.save();
        ctx.font = `500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        const tw = Math.ceil(ctx.measureText(txt).width) + 8;
        ctx.restore();
        if (x + tw >= 0 && x <= L.plotW && y + 4 >= L.priceTop && y - 16 <= L.priceBottom) {
          if (mx >= x - 2 && mx <= x + tw + 2 && my >= y - 18 && my <= y + 6) {
            return {
              key: `text:${d.id}`, text: txt, color: d.color || "#0284c7",
              mono: false, weight: 500, size: 24, align: "left",
              x, y: y - 16, w: tw, h: 20,
            };
          }
        }
      }
    }
    return null;
  }

  function updateDrawLabelHover(mx, my, dc) {
    if (!drawLblPop || isDragging || draftDraw || replayPicking || editingTextDraw || openNoteId || !dc) {
      hideDrawLabelPop();
      return;
    }
    const hit = hoveredDrawLabelAt(mx, my, dc);
    if (!hit) {
      hideDrawLabelPop();
      return;
    }
    if (hit.key === hoverLblKey) {
      if (!drawLblPop.hidden) showDrawLabelPop(hit, dc);
      return;
    }
    hideDrawLabelPop();
    hoverLblKey = hit.key;
    const expectedKey = hit.key;
    hoverLblTimer = setTimeout(() => {
      hoverLblTimer = null;
      if (hoverLblKey !== expectedKey || isDragging || draftDraw || replayPicking || editingTextDraw || openNoteId || !lastDrawCtx) return;
      const fresh = hoveredDrawLabelAt(mouseX, mouseY, lastDrawCtx);
      if (fresh && fresh.key === expectedKey) showDrawLabelPop(fresh, lastDrawCtx);
      else hideDrawLabelPop();
    }, DRAW_LBL_HOVER_MS);
  }

  _drawNotes = (dc) => {
    if (!drawHidden && dc) {
      for (const d of curDrawings()) {
        if (d.type !== "note") continue;
        if (isDrawingVisibleOn(d)) renderNoteMarker(d, dc, d.id === selectedDrawId);
      }
      if (editingNoteDraw && !curDrawings().includes(editingNoteDraw)) {
        renderNoteMarker(editingNoteDraw, dc, true);
      }
    }
    positionNotePopover(dc);
    if (drawLblPop && !drawLblPop.hidden) {
      const fresh = dc && !isDragging && !draftDraw && !replayPicking && !editingTextDraw && !openNoteId
        ? hoveredDrawLabelAt(mouseX, mouseY, dc) : null;
      if (fresh && fresh.key === hoverLblKey) showDrawLabelPop(fresh, dc);
      else hideDrawLabelPop();
    }
  };

  _drawMeasure = (L, priceToY, idxToX) => {
    if (!measureState) return;
    const { a, b } = measureState;
    const x1 = idxToX(tsToIdx(a.ts)), x2 = idxToX(tsToIdx(b.ts));
    const y1 = priceToY(a.price), y2 = priceToY(b.price);
    const up = b.price >= a.price;
    const col = up ? "#0284c7" : "#d92d20";
    ctx.save();
    ctx.beginPath(); ctx.rect(0, L.priceTop, L.plotW, L.priceH); ctx.clip();
    ctx.strokeStyle = col; ctx.lineWidth = 1;
    ctx.strokeRect(Math.min(x1, x2) + 0.5, Math.min(y1, y2) + 0.5, Math.abs(x2 - x1), Math.abs(y2 - y1));
    const mb = measureLabelBox(measureState, L, priceToY, idxToX);
    if (mb) {
      ctx.font = `600 11px ${COLORS.mono}`;
      ctx.fillStyle = mb.col; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(mb.line1, mb.bx + mb.bw / 2, mb.by + 10);
      ctx.fillText(mb.line2, mb.bx + mb.bw / 2, mb.by + 23);
    }
    ctx.restore();
  };

  function openTextEditor(d, x, y) {
    editingTextDraw = d;
    textEditor.value = d.text || "";
    textEditor.hidden = false;
    textEditor.style.left = `${Math.max(6, Math.min(width - 160, x))}px`;
    textEditor.style.top = `${Math.max(6, Math.min(height - 34, y - 14))}px`;
    textEditor.focus();
    textEditor.select();
  }

  function commitTextEditor(save) {
    if (!editingTextDraw) return;
    const d = editingTextDraw;
    editingTextDraw = null;
    textEditor.hidden = true;
    const txt = textEditor.value.trim();
    if (save && txt) {
      pushUndo();
      d.text = txt;
      if (!curDrawings().includes(d)) curDrawings().push(d);
      selectedDrawId = d.id;
      saveDrawings(); syncDrawBar();
    } else if (!curDrawings().includes(d) && save) {
      // ignore empty new note
    }
    scheduleDraw();
  }
  textEditor.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); commitTextEditor(true); }
    else if (e.key === "Escape") { e.preventDefault(); commitTextEditor(false); }
  });
  textEditor.addEventListener("blur", () => commitTextEditor(true));

  function activeNoteDraw() {
    if (editingNoteDraw) return editingNoteDraw;
    if (!openNoteId) return null;
    return curDrawings().find((x) => x.id === openNoteId && x.type === "note") || null;
  }

  function formatNoteMeta(d) {
    const pLbl = NOTE_PANE_LABELS[(d && d.pane) || "price"] || "Price";
    if (!d || !d.p1 || !Number.isFinite(d.p1.ts)) return pLbl;
    const dt = new Date(d.p1.ts * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    const dStr = isHourly(timeframe) && typeof formatLocalDateTime === "function"
      ? formatLocalDateTime(d.p1.ts)
      : `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
    return `${pLbl} \u00b7 ${dStr}`;
  }

  function syncNotePopoverStyle(d) {
    if (!notePop || !d) return;
    const fs = clampNoteFontSize(d.fontSize);
    const col = d.color || "#0284c7";
    notePop.style.borderLeftColor = col;
    if (notePopMeta) notePopMeta.textContent = formatNoteMeta(d);
    if (noteFsValBtn) noteFsValBtn.textContent = `${fs}px`;
    if (notePopBody) {
      notePopBody.style.fontSize = `${fs}px`;
      notePopBody.style.maxWidth = fs > 15 ? `min(${Math.round(340 + (fs - 15) * 18)}px, calc(100vw - 88px))` : "360px";
      notePopBody.textContent = d.text || "";
    }
    if (notePopTa) notePopTa.style.fontSize = `${fs}px`;
  }

  function positionNotePopover(dc = lastDrawCtx) {
    if (!notePop || notePop.hidden) return;
    const d = activeNoteDraw();
    if (!d || drawHidden || !isDrawingVisibleOn(d) || !dc) {
      if (!editingNoteDraw) closeNotePopover(false);
      else notePop.style.visibility = "hidden";
      return;
    }
    const g = noteMarkerGeom(d, dc);
    if (!g) {
      if (!editingNoteDraw) closeNotePopover(false);
      else notePop.style.visibility = "hidden";
      return;
    }
    const offscreen = g.x < -g.bw || g.x > dc.L.plotW + g.bw || g.y < g.pane.top - 10 || g.y > g.pane.bottom + 10;
    if (offscreen) {
      notePop.style.visibility = "hidden";
      return;
    }
    notePop.style.visibility = "visible";
    const pw = notePop.offsetWidth || (editingNoteDraw ? 358 : 240);
    const ph = notePop.offsetHeight || (editingNoteDraw ? 215 : 80);
    const maxL = Math.max(6, Math.min(dc.L.plotW - pw - 6, width - pw - 6));
    let left = g.x - pw * 0.5;
    left = Math.max(6, Math.min(maxL, left));
    const spaceAbove = (g.flip ? g.y : g.by) - 8;
    const spaceBelow = height - (g.flip ? g.by + g.bh : g.y) - 8;
    let top;
    if (spaceBelow >= ph || spaceBelow >= spaceAbove) {
      top = (g.flip ? g.by + g.bh : g.y) + 6;
    } else {
      top = (g.flip ? g.y : g.by) - ph - 6;
    }
    top = Math.max(6, Math.min(height - ph - 6, top));
    notePop.style.left = `${Math.round(left)}px`;
    notePop.style.top = `${Math.round(top)}px`;
  }

  function openNoteView(d) {
    if (!d || d.type !== "note" || !notePop) return;
    if (editingNoteDraw && editingNoteDraw.id !== d.id) commitNoteEditor(true);
    editingNoteDraw = null;
    openNoteId = d.id;
    selectedDrawId = d.id;
    syncNotePopoverStyle(d);
    notePopBody.hidden = false;
    notePopEdit.hidden = true;
    notePopEditBtn.hidden = false;
    notePop.hidden = false;
    notePop.style.visibility = "visible";
    syncDrawBar();
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  function openNoteEditor(d, isNew = false) {
    if (!d || d.type !== "note" || !notePop) return;
    if (editingNoteDraw && editingNoteDraw.id !== d.id) commitNoteEditor(true);
    editingNoteDraw = d;
    openNoteId = d.id;
    selectedDrawId = d.id;
    notePopTa.style.width = "";
    notePopTa.style.height = "";
    notePopTa.value = d.text || "";
    syncNotePopoverStyle(d);
    notePopBody.hidden = true;
    notePopEdit.hidden = false;
    notePopEditBtn.hidden = true;
    notePop.hidden = false;
    notePop.style.visibility = "visible";
    if (!isNew) syncDrawBar();
    else {
      // Allow tweaking color/font size in drawBar even while authoring a brand-new note
      syncDrawBar();
    }
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    requestAnimationFrame(() => {
      if (editingNoteDraw !== d) return;
      positionNotePopover(lastDrawCtx);
      notePopTa.focus();
      const len = notePopTa.value.length;
      notePopTa.setSelectionRange(len, len);
    });
  }

  function closeNotePopover(saveEdit = true) {
    if (editingNoteDraw) {
      commitNoteEditor(saveEdit);
      return;
    }
    if (openNoteId === null && (!notePop || notePop.hidden)) return;
    openNoteId = null;
    if (notePop) notePop.hidden = true;
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  function commitNoteEditor(save) {
    if (!editingNoteDraw) return;
    const d = editingNoteDraw;
    const isExisting = curDrawings().includes(d);
    const txt = notePopTa ? notePopTa.value.trim() : "";
    editingNoteDraw = null;
    openNoteId = null;
    if (notePop) notePop.hidden = true;
    if (save && txt) {
      if (!isExisting || d.text !== txt) {
        pushUndo();
        d.text = txt;
        if (!Number.isFinite(Number(d.createdMs)) || Number(d.createdMs) <= 0) d.createdMs = Date.now();
        if (!isExisting) curDrawings().push(d);
        saveDrawings();
      }
      if (isDrawingVisibleOn(d)) selectedDrawId = d.id;
    } else if (!isExisting) {
      if (selectedDrawId === d.id) selectedDrawId = null;
    }
    syncDrawBar();
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  function syncNoteAfterMutation() {
    if (!openNoteId) return;
    const d = curDrawings().find((x) => x.id === openNoteId && x.type === "note");
    if (!d) {
      editingNoteDraw = null;
      openNoteId = null;
      if (notePop) notePop.hidden = true;
    } else if (!editingNoteDraw) {
      syncNotePopoverStyle(d);
      positionNotePopover(lastDrawCtx);
    }
  }

  function setNoteFontSize(nextSize) {
    const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
    if (!d) return;
    const fs = clampNoteFontSize(nextSize);
    drawFontSize = fs;
    saveDrawPrefs();
    if (clampNoteFontSize(d.fontSize) !== fs) {
      const isExisting = curDrawings().includes(d);
      if (isExisting) pushUndo();
      d.fontSize = fs;
      if (isExisting) saveDrawings();
    }
    syncNotePopoverStyle(d);
    syncDrawBar();
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  if (notePop) {
    notePop.addEventListener("pointerdown", (e) => e.stopPropagation());
    notePopTa.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); commitNoteEditor(false); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); commitNoteEditor(true); }
    });
    notePopSaveBtn.addEventListener("click", () => commitNoteEditor(true));
    notePopCancelBtn.addEventListener("click", () => commitNoteEditor(false));
    notePopCloseBtn.addEventListener("click", () => closeNotePopover(false));
    notePopEditBtn.addEventListener("click", () => {
      const d = activeNoteDraw();
      if (d) openNoteEditor(d, false);
    });
    noteFsDecBtn.addEventListener("click", () => {
      const d = activeNoteDraw();
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) - 1);
    });
    noteFsIncBtn.addEventListener("click", () => {
      const d = activeNoteDraw();
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) + 1);
    });
    noteFsValBtn.addEventListener("click", () => setNoteFontSize(NOTE_FONT_DEFAULT));
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        if (!notePop.hidden) positionNotePopover(lastDrawCtx);
      }).observe(notePop);
    }
  }
  if (dbFsDecBtn) {
    dbFsDecBtn.addEventListener("click", () => {
      const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) - 1);
    });
    dbFsIncBtn.addEventListener("click", () => {
      const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) + 1);
    });
    dbFsValBtn.addEventListener("click", () => setNoteFontSize(NOTE_FONT_DEFAULT));
  }
  if (dbNoteEditBtn) {
    dbNoteEditBtn.addEventListener("click", () => {
      const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
      if (d) openNoteEditor(d, !curDrawings().includes(d));
    });
  }

  function clonePt(p) { return { ts: p.ts, price: p.price }; }
  function cloneDraw(d) { return JSON.parse(JSON.stringify(d)); }

  function shiftDrawing(d, orig, dIdx, dPriceMul, dPriceAdd, logM) {
    const mv = (p) => ({
      ts: idxToTs(tsToIdx(p.ts) + dIdx),
      price: logM ? Math.max(1e-12, p.price * dPriceMul) : p.price + dPriceAdd,
    });
    if (d.p1) d.p1 = mv(orig.p1);
    if (d.p2) d.p2 = mv(orig.p2);
    if (d.p3 && orig.p3) d.p3 = mv(orig.p3);
    if (d.p4 && orig.p4) d.p4 = mv(orig.p4);
  }

  for (const b of toolBtns) b.addEventListener("click", () => setActiveTool(b.dataset.tool));
  function openMagnetPop() {
    if (!magnetPop || !magnetBtn) return;
    const willOpen = magnetPop.hidden;
    if (_closeAllPopovers) _closeAllPopovers();
    if (!willOpen) return;
    syncDrawPrefsUi();
    magnetPop.hidden = false;
    const r = magnetBtn.getBoundingClientRect();
    const pw = magnetPop.offsetWidth || 210;
    const ph = magnetPop.offsetHeight || 130;
    const left = Math.min(window.innerWidth - pw - 6, r.right + 8);
    const top = Math.max(6, Math.min(window.innerHeight - ph - 6, r.top - 4));
    magnetPop.style.left = `${Math.round(left)}px`;
    magnetPop.style.top = `${Math.round(top)}px`;
    if (magnetMenuBtn) magnetMenuBtn.setAttribute("aria-expanded", "true");
  }
  magnetBtn.addEventListener("click", () => {
    magnetOn = !magnetOn;
    if (magnetPop && !magnetPop.hidden && _closeAllPopovers) _closeAllPopovers();
    syncDrawPrefsUi();
    saveDrawPrefs();
  });
  magnetBtn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openMagnetPop();
  });
  if (magnetMenuBtn) {
    magnetMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openMagnetPop();
    });
  }
  if (magnetPop) {
    magnetPop.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mag]");
      if (!btn) return;
      const mode = btn.dataset.mag;
      if (mode === "off") {
        magnetOn = false;
      } else if (mode === "weak" || mode === "strong") {
        magnetOn = true;
        magnetStrength = mode;
      }
      if (_closeAllPopovers) _closeAllPopovers();
      syncDrawPrefsUi();
      saveDrawPrefs();
    });
  }
  lockDrawBtn.addEventListener("click", () => { drawLocked = !drawLocked; syncDrawPrefsUi(); saveDrawPrefs(); });
  hideDrawBtn.addEventListener("click", () => { drawHidden = !drawHidden; if (drawHidden) closeNotePopover(true); syncDrawPrefsUi(); saveDrawPrefs(); syncDrawBar(); scheduleDraw(); });
  syncDrawPrefsUi();
  undoBtn.addEventListener("click", undoDrawing);
  redoBtn.addEventListener("click", redoDrawing);
  const DRAW_TYPE_LABELS = {
    trend: "Trendline", ray: "Ray", channel: "Parallel Channel",
    hline: "Horizontal Line", hray: "Horizontal Ray", vline: "Vertical Line",
    text: "Text Label", note: "Note Marker", prange: "Price Range", ptarget: "Price Target",
  };
  function requestConfirm(opts) {
    if (typeof _openConfirmModal === "function") _openConfirmModal(opts);
    else if (opts && typeof opts.onConfirm === "function") opts.onConfirm();
  }
  function requestDeleteDrawing(d, triggerEl = null) {
    if (!d || !activeSymbol) return;
    const wasBlind = replayBlind;
    const symId = activeSymbol.id;
    const symLabel = wasBlind ? "Blind Replay" : (activeSymbol.label || symId);
    const drawId = d.id;
    const isNote = d.type === "note";
    const isText = d.type === "text";
    const paneLbl = NOTE_PANE_LABELS[d.pane || "price"] || "Price";
    const typeLbl = DRAW_TYPE_LABELS[d.type] || "drawing";
    const title = isNote ? "Delete note?" : isText ? "Delete text label?" : "Delete drawing?";
    const message = isNote
      ? `Remove this note from ${symLabel} (${noteTimeframe(d)} \u00b7 ${paneLbl})?`
      : `Remove this ${typeLbl} from ${symLabel}?`;
    const preview = isNote ? String(d.text || "").trim() : isText ? String(d.text || "Note") : "";
    requestConfirm({
      title,
      message,
      preview,
      previewColor: d.color || "#0284c7",
      okLabel: "Delete",
      triggerEl,
      onConfirm: () => {
        if (wasBlind && replayBlind) {
          const next = blindDrawings.filter((x) => x && x.id !== drawId);
          if (next.length === blindDrawings.length) return;
          pushUndo();
          blindDrawings = next;
          if (openNoteId === drawId) closeNotePopover(false);
          if (selectedDrawId === drawId) selectedDrawId = null;
          syncUndoBtns(); syncDrawBar(); scheduleDraw();
          return;
        }
        const arr = Array.isArray(drawingsBySym[symId]) ? drawingsBySym[symId] : [];
        const next = arr.filter((x) => x && x.id !== drawId);
        if (next.length === arr.length) return;
        if (activeSymbol && activeSymbol.id === symId) pushUndo();
        drawingsBySym[symId] = next;
        if (activeSymbol && activeSymbol.id === symId) {
          if (openNoteId === drawId) closeNotePopover(false);
          if (selectedDrawId === drawId) selectedDrawId = null;
          syncDrawBar();
          scheduleDraw();
        }
        saveDrawings(symId);
      },
    });
  }
  clearDrawBtn.addEventListener("click", () => {
    const list = curDrawings();
    if (!list.length || !activeSymbol) return;
    const wasBlind = replayBlind;
    const symId = activeSymbol.id;
    const symLabel = wasBlind ? "Blind Replay" : (activeSymbol.label || symId);
    const total = list.length;
    const noteCnt = list.filter((x) => x && x.type === "note").length;
    const noteSuffix = noteCnt > 0 ? ` (including ${noteCnt} note${noteCnt === 1 ? "" : "s"})` : "";
    requestConfirm({
      title: "Remove all drawings?",
      message: `Remove all ${total} drawing${total === 1 ? "" : "s"}${noteSuffix} from ${symLabel}?`,
      okLabel: "Remove all",
      triggerEl: clearDrawBtn,
      onConfirm: () => {
        if (wasBlind && replayBlind) {
          if (!blindDrawings.length) return;
          pushUndo();
          blindDrawings = [];
          closeNotePopover(false);
          selectedDrawId = null;
          syncUndoBtns(); syncDrawBar(); scheduleDraw();
          return;
        }
        const cur = Array.isArray(drawingsBySym[symId]) ? drawingsBySym[symId] : [];
        if (!cur.length) return;
        if (activeSymbol && activeSymbol.id === symId) pushUndo();
        drawingsBySym[symId] = [];
        if (activeSymbol && activeSymbol.id === symId) {
          selectedDrawId = null;
          closeNotePopover(false);
          syncDrawBar();
          scheduleDraw();
        }
        saveDrawings(symId);
      },
    });
  });
  drawBar.querySelectorAll(".swatch-btn").forEach((b) => b.addEventListener("click", () => {
    const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    const isExisting = curDrawings().includes(d);
    if (isExisting) pushUndo();
    d.color = drawColor = b.dataset.dcol;
    if (isExisting) saveDrawings();
    saveDrawPrefs();
    if (d.type === "note" && (openNoteId === d.id || editingNoteDraw === d)) syncNotePopoverStyle(d);
    syncDrawBar(); scheduleDraw();
  }));
  drawBar.querySelectorAll("[data-dw]").forEach((b) => b.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    pushUndo(); d.width = drawWidth = Number(b.dataset.dw); saveDrawings(); saveDrawPrefs(); syncDrawBar(); scheduleDraw();
  }));
  drawBar.querySelectorAll("[data-ds]").forEach((b) => b.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    pushUndo(); d.style = drawStyle = b.dataset.ds; saveDrawings(); saveDrawPrefs(); syncDrawBar(); scheduleDraw();
  }));
  dbExtBtn.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    pushUndo();
    if (d.type === "ray") { d.type = "trend"; d.extend = false; }
    else d.extend = !d.extend;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  });
  function toggleChannelExt(side) {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || d.type !== "channel") return;
    pushUndo();
    const cur = channelExtFlags(d);
    d.extendLeft = side === "left" ? !cur.left : cur.left;
    d.extendRight = side === "right" ? !cur.right : cur.right;
    d.extend = d.extendLeft || d.extendRight;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  }
  if (dbExtLBtn) dbExtLBtn.addEventListener("click", () => toggleChannelExt("left"));
  if (dbExtRBtn) dbExtRBtn.addEventListener("click", () => toggleChannelExt("right"));
  if (dbVisBtn && dbVisPop) {
    dbVisBtn.addEventListener("click", (e) => { e.stopPropagation(); openDrawVisPop(); });
    dbVisPop.querySelectorAll("[data-vp]").forEach((b) => b.addEventListener("click", () => {
      const vp = b.dataset.vp;
      const curIdx = ALL_TFS.indexOf(timeframe);
      if (vp === "all") applyDrawingTfs(ALL_TFS);
      else if (vp === "only") applyDrawingTfs([timeframe]);
      else if (vp === "below") applyDrawingTfs(ALL_TFS.slice(0, curIdx + 1));
      else if (vp === "above") applyDrawingTfs(ALL_TFS.slice(curIdx));
    }));
    dbVisGroups.addEventListener("change", (e) => {
      const chk = e.target.closest("[data-vgrp]");
      if (!chk) return;
      const grp = MA_TF_GROUPS.find((g) => g.key === chk.dataset.vgrp);
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (!grp || !d) return;
      const set = new Set(Array.isArray(d.tfs) ? d.tfs : ALL_TFS);
      if (chk.checked) { for (const tf of grp.tfs) set.add(tf); }
      else { for (const tf of grp.tfs) set.delete(tf); }
      if (set.size === 0) { syncDrawVisPop(d); return; }
      applyDrawingTfs(Array.from(set));
    });
    dbVisGroups.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-vtf]");
      if (!btn || btn.disabled) return;
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (!d) return;
      const set = new Set(Array.isArray(d.tfs) ? d.tfs : ALL_TFS);
      const tf = btn.dataset.vtf;
      if (set.has(tf)) { if (set.size <= 1) return; set.delete(tf); }
      else set.add(tf);
      applyDrawingTfs(Array.from(set));
    });
  }
  dbCloneBtn.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || !lastDrawCtx) return;
    pushUndo();
    const c = cloneDraw(d); c.id = newDrawId();
    if (c.type === "note") {
      c.tfs = [timeframe];
      c.createdMs = Date.now();
      const pane = paneForNote(c, lastDrawCtx);
      c.p1.ts = idxToTs(tsToIdx(d.p1.ts) + 3);
      if (pane && pane.h > 0) {
        const ny = Math.max(pane.top + 8, Math.min(pane.bottom - 8, pane.toY(d.p1.price) + Math.max(10, pane.h * 0.04)));
        c.p1.price = pane.fromY(ny);
      }
    } else {
      const spanP = lastDrawCtx.bounds.hi - lastDrawCtx.bounds.lo;
      shiftDrawing(c, d, 3, 1.015, spanP * 0.02, scaleMode === "log");
    }
    curDrawings().push(c); selectedDrawId = c.id;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  });
  dbDelBtn.addEventListener("click", () => {
    if (!selectedDrawId) return;
    if (editingNoteDraw && editingNoteDraw.id === selectedDrawId && !curDrawings().includes(editingNoteDraw)) {
      closeNotePopover(false);
      return;
    }
    const d = curDrawings().find((x) => x && x.id === selectedDrawId);
    if (!d) return;
    requestDeleteDrawing(d, dbDelBtn);
  });

  function hitDivider(y, L) {
    for (const d of L.dividers) {
      if (Math.abs(y - d.y) <= 5) return d;
    }
    return null;
  }

  let _onReplayPick = null;
  let _closeAllPopovers = null;

  canvas.addEventListener("pointerdown", (e) => {
    hideDrawLabelPop();
    if (_closeAllPopovers) _closeAllPopovers();
    pendingFocusNote = null;
    if (editingNoteDraw) {
      commitNoteEditor(true);
      if (e.button === 0) return;
    }
    if (e.button !== 0 || N === 0 || !lastDrawCtx) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const dc = lastDrawCtx;
    const L = dc.L;

    if (replayPicking && x <= L.plotW && _onReplayPick) {
      const idx = xToIdx(x);
      if (idx !== null) _onReplayPick(Math.min(idx, REAL_N - 1));
      return;
    }

    if (paperPickTarget && replayActive && !replayLoading && x <= L.plotW && y >= L.priceTop && y <= L.priceBottom) {
      const picked = dc.yToPrice(y);
      if (Number.isFinite(picked) && picked > 0) applyPaperPickedPrice(picked);
      return;
    }

    // Pane divider resize
    const div = hitDivider(y, L);
    if (div) {
      dragMode = "divider";
      isDragging = true;
      dragStartY = e.clientY;
      dragDivInfo = { above: div.above, below: div.below, origFracs: { ...paneFracs }, avail: L.avail };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    // Right price axis vertical zoom
    if (x >= L.axisX && y >= L.priceTop && y <= L.priceBottom) {
      dragMode = "yaxis";
      isDragging = true;
      dragStartY = e.clientY;
      if (autoScale) { manualLo = dc.bounds.lo; manualHi = dc.bounds.hi; autoScale = false; syncButtons(); }
      dragOrigLo = manualLo;
      dragOrigHi = manualHi;
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    // Clear previous static measure box on click
    if (measureState && !measureState.dragging && !e.shiftKey && activeTool !== "measure") {
      measureState = null;
    }

    // Shift+drag or Measure tool
    if (x <= L.plotW && y >= L.priceTop && y <= L.priceBottom && (e.shiftKey || activeTool === "measure")) {
      const pt = snapPoint(x, y);
      measureState = { a: pt, b: pt, dragging: true };
      dragMode = "measure";
      isDragging = true;
      canvas.setPointerCapture(e.pointerId);
      scheduleDraw();
      return;
    }

    // Active drawing creation
    if (activeTool !== "select" && x <= L.plotW && y >= L.priceTop && y <= L.axisY) {
      const pt = snapPoint(x, y);
      if (activeTool === "hline" || activeTool === "hray" || activeTool === "vline") {
        pushUndo();
        const d = { id: newDrawId(), type: activeTool, p1: clonePt(pt), color: drawColor, width: drawWidth, style: drawStyle };
        curDrawings().push(d); selectedDrawId = d.id;
        saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
        return;
      }
      if (activeTool === "note") {
        e.preventDefault();
        const snapped = snapNotePoint(x, y, dc);
        if (!snapped) { setActiveTool("select"); return; }
        const d = {
          id: newDrawId(),
          type: "note",
          pane: snapped.pane,
          tfs: [timeframe],
          createdMs: Date.now(),
          p1: snapped.p1,
          text: "",
          fontSize: drawFontSize,
          color: drawColor,
          width: 1.5,
          style: "solid",
        };
        setActiveTool("select");
        openNoteEditor(d, true);
        return;
      }
      if (activeTool === "text") {
        e.preventDefault();
        const d = { id: newDrawId(), type: "text", p1: clonePt(pt), text: "", color: drawColor, width: drawWidth, style: "solid" };
        setActiveTool("select");
        requestAnimationFrame(() => openTextEditor(d, x, y));
        return;
      }
      // 4-click tool: price target (top, left, right, break)
      if (activeTool === "ptarget") {
        if (!draftDraw) {
          draftDraw = { id: newDrawId(), type: "ptarget", p1: clonePt(pt), p2: clonePt(pt), p3: clonePt(pt), p4: clonePt(pt), step: 1, color: drawColor, width: drawWidth, style: drawStyle, extend: false };
          scheduleDraw();
        } else if (draftDraw.step === 1) {
          draftDraw.p2 = clonePt(pt);
          draftDraw.p3 = clonePt(pt);
          draftDraw.step = 2;
          scheduleDraw();
        } else if (draftDraw.step === 2) {
          draftDraw.p3 = clonePt(pt);
          draftDraw.p4 = clonePt(pt);
          draftDraw.step = 3;
          scheduleDraw();
        } else {
          draftDraw.p4 = projectBreakOntoNeck(draftDraw.p2, draftDraw.p3, pt, dc);
          delete draftDraw.step;
          pushUndo();
          curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
          saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
        }
        return;
      }
      // 3-click tool: parallel channel
      if (activeTool === "channel") {
        if (!draftDraw) {
          draftDraw = { id: newDrawId(), type: "channel", p1: clonePt(pt), p2: clonePt(pt), p3: clonePt(pt), step: 1, color: drawColor, width: drawWidth, style: drawStyle, extend: true, extendLeft: true, extendRight: true };
          scheduleDraw();
        } else if (draftDraw.step === 1) {
          draftDraw.p2 = clonePt(pt);
          draftDraw.p3 = clonePt(pt);
          draftDraw.step = 2;
          scheduleDraw();
        } else {
          draftDraw.p3 = clonePt(pt);
          delete draftDraw.step;
          pushUndo();
          curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
          saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
        }
        return;
      }
      // 2-click tools: trend, ray, prange
      if (!draftDraw) {
        draftDraw = { id: newDrawId(), type: activeTool, p1: clonePt(pt), p2: clonePt(pt), color: drawColor, width: drawWidth, style: drawStyle };
        scheduleDraw();
      } else {
        draftDraw.p2 = clonePt(pt);
        pushUndo();
        curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
        saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
      }
      return;
    }

    // Drag projected Elliott wave interior turning point
    if (activeTool === "select" && x <= L.plotW) {
      const hitPi = hitTestProjWavePivot(x, y, dc);
      if (hitPi >= 0) {
        const g = getProjWavePivotGeom(dc);
        if (g && g.pts[hitPi] && g.pts[hitPi].adjustable) {
          const eff = g.eff;
          const m = eff.pivots.length;
          const minK = (hitPi === 0 ? 0 : eff.pivots[hitPi - 1].k) + 1;
          const rawMaxK = (hitPi === m - 2 ? eff.rawCount : eff.pivots[hitPi + 1].k) - 1;
          const maxK = Math.max(minK, Math.min(rawMaxK, eff.capped ? eff.count : eff.rawCount - 1));
          const curPts = eff.pivots.slice(0, m - 1).map((pv) => [pv.u, pv.p]);
          dragMode = "proj_pivot";
          isDragging = true;
          hoverProjPivotIdx = hitPi;
          dragProjPivot = {
            pi: hitPi,
            origK: eff.pivots[hitPi].k,
            origU: eff.pivots[hitPi].u,
            basePrice: g.basePrice,
            target: g.target,
            logRatio: g.logRatio,
            rawCount: eff.rawCount,
            minK,
            maxK,
            origPts: projWavePts ? projWavePts.map((a) => [a[0], a[1]]) : null,
            curPts,
            yToPrice: dc.yToPrice,
            xToFracIdx: dc.xToFracIdx,
            bounds: { ...dc.bounds },
          };
          canvas.style.cursor = "grabbing";
          canvas.setPointerCapture(e.pointerId);
          scheduleDraw();
          return;
        }
      }
    }

    // Select / drag existing drawing
    if (!drawHidden && x <= L.plotW) {
      const list = curDrawings();
      for (let i = list.length - 1; i >= 0; i--) {
        const d = list[i];
        if (!isDrawingVisibleOn(d)) continue;
        const hit = hitTestDrawing(d, x, y, dc);
        if (hit) {
          if (d.type === "note") {
            if (openNoteId && openNoteId !== d.id) closeNotePopover(true);
            selectedDrawId = d.id;
            syncDrawBar();
            noteClickCand = { id: d.id, moved: false };
            dragDrawOrig = cloneDraw(d);
            dragUndoPushed = false;
            dragStartX = x; dragStartY = y;
            dragMode = "draw_move";
            dragDrawHandle = -1;
            isDragging = true;
            canvas.setPointerCapture(e.pointerId);
            scheduleDraw();
            return;
          }
          if (openNoteId) closeNotePopover(true);
          selectedDrawId = d.id;
          syncDrawBar();
          if (!drawLocked) {
            pushUndo();
            dragDrawOrig = cloneDraw(d);
            dragUndoPushed = true;
            dragStartX = x; dragStartY = y;
            dragMode = hit.kind === "handle" ? "draw_handle" : "draw_move";
            dragDrawHandle = hit.idx !== undefined ? hit.idx : -1;
            isDragging = true;
            canvas.setPointerCapture(e.pointerId);
          }
          scheduleDraw();
          return;
        }
      }
      if (openNoteId) closeNotePopover(true);
      if (selectedDrawId) { selectedDrawId = null; syncDrawBar(); }
    }

    // Default chart pan (horizontal + vertical when autoScale is off)
    dragMode = "pan";
    isDragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragOrigStart = viewStart;
    dragOrigEnd = viewEnd;
    dragOrigLo = manualLo;
    dragOrigHi = manualHi;
    canvas.classList.add("dragging");
    canvas.setPointerCapture(e.pointerId);
    scheduleDraw();
  });

  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    mouseX = e.clientX - rect.left;
    mouseY = e.clientY - rect.top;
    const dc = lastDrawCtx;
    const L = dc ? dc.L : layout();

    if (dragMode === "divider" && dragDivInfo) {
      const dyFrac = (e.clientY - dragStartY) / Math.max(80, dragDivInfo.avail);
      const { above, below, origFracs } = dragDivInfo;
      if (above === "price") {
        paneFracs[below] = Math.max(0.06, Math.min(0.45, (origFracs[below] || 0.16) - dyFrac));
      } else {
        const tot = (origFracs[above] || 0.16) + (origFracs[below] || 0.16);
        const na = Math.max(0.06, Math.min(tot - 0.06, (origFracs[above] || 0.16) + dyFrac));
        paneFracs[above] = na; paneFracs[below] = tot - na;
      }
      scheduleDraw();
      return;
    }

    if (dragMode === "yaxis") {
      const factor = Math.exp((e.clientY - dragStartY) * 0.005);
      if (scaleMode === "log") {
        const l0 = Math.log10(Math.max(dragOrigLo, 1e-12)), l1 = Math.log10(Math.max(dragOrigHi, 1e-11));
        const mid = (l0 + l1) / 2, half = Math.max(0.005, ((l1 - l0) / 2) * factor);
        manualLo = Math.pow(10, mid - half); manualHi = Math.pow(10, mid + half);
      } else {
        const mid = (dragOrigLo + dragOrigHi) / 2, half = Math.max(1e-10, ((dragOrigHi - dragOrigLo) / 2) * factor);
        manualLo = mid - half; manualHi = mid + half;
      }
      scheduleDraw();
      return;
    }

    if (dragMode === "measure" && measureState && dc) {
      measureState.b = snapPoint(mouseX, mouseY);
      hoverIdx = xToIdx(mouseX);
      scheduleDraw();
      return;
    }

    if (dragMode === "proj_pivot" && dragProjPivot) {
      const dp = dragProjPivot;
      const clampedY = Math.max(L.priceTop + 4, Math.min(L.priceBottom - 4, mouseY));
      const rawK = Math.round(dp.xToFracIdx(mouseX) - (REAL_N - 1));
      const k = Math.max(dp.minK, Math.min(dp.maxK, rawK));
      const dragPrice = dp.yToPrice(clampedY);
      if (Number.isFinite(dragPrice) && dragPrice > 0) {
        const nextU = k === dp.origK ? dp.origU : Math.round((k / dp.rawCount) * 10000) / 10000;
        const rawP = Math.log(dragPrice / dp.basePrice) / dp.logRatio;
        const nextP = Math.max(-50, Math.min(50, Math.round(rawP * 10000) / 10000));
        dp.curPts[dp.pi] = [nextU, nextP];
        projWavePts = normalizeProjWavePts(projWave, dp.curPts);
        if (REAL_N > 0) {
          syncFutureBarsPrice(DATA[REAL_N - 1][4]);
          recomputeMas();
          recomputeMacd();
          recomputeExtraIndicators();
        }
        if (projPop && !projPop.hidden) syncProjUi(false);
      }
      scheduleDraw();
      return;
    }

    if ((dragMode === "draw_handle" || dragMode === "draw_move") && dragDrawOrig && dc) {
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (d) {
        if (d.type === "note") {
          const dist = Math.hypot(mouseX - dragStartX, mouseY - dragStartY);
          if (dist > 4 && noteClickCand) noteClickCand.moved = true;
          if (!drawLocked && dist > 4) {
            if (!dragUndoPushed) { pushUndo(); dragUndoPushed = true; }
            const targetPane = paneAtY(mouseY, dc) || paneForNote(d, dc);
            if (targetPane) {
              const dIdx = dc.xToFracIdx(mouseX) - dc.xToFracIdx(dragStartX);
              d.p1.ts = idxToTs(tsToIdx(dragDrawOrig.p1.ts) + dIdx);
              if (targetPane.id === (dragDrawOrig.pane || "price")) {
                const origPane = paneForNote(dragDrawOrig, dc) || targetPane;
                const origY = origPane.toY(dragDrawOrig.p1.price);
                const ny = Math.max(targetPane.top + 3, Math.min(targetPane.bottom - 3, origY + (mouseY - dragStartY)));
                d.pane = targetPane.id;
                d.p1.price = targetPane.fromY(ny);
              } else {
                const ny = Math.max(targetPane.top + 3, Math.min(targetPane.bottom - 3, mouseY));
                d.pane = targetPane.id;
                d.p1.price = targetPane.fromY(ny);
              }
              if (openNoteId === d.id) {
                syncNotePopoverStyle(d);
                positionNotePopover(dc);
              }
              scheduleDraw();
            }
          }
          return;
        }
        if (dragMode === "draw_move") {
          const dIdx = dc.xToFracIdx(mouseX) - dc.xToFracIdx(dragStartX);
          const p0 = dc.yToPrice(dragStartY), p1 = dc.yToPrice(mouseY);
          const logM = scaleMode === "log" && p0 > 0 && p1 > 0;
          shiftDrawing(d, dragDrawOrig, dIdx, logM ? p1 / p0 : 1, p1 - p0, logM);
        } else {
          const pt = snapPoint(mouseX, mouseY);
          if (d.type === "hline") d.p1.price = pt.price;
          else if (d.type === "vline") d.p1.ts = pt.ts;
          else if (d.type === "hray" || d.type === "text") d.p1 = clonePt(pt);
          else if (d.type === "ptarget") {
            if (dragDrawHandle === 0) d.p1 = clonePt(pt);
            else if (dragDrawHandle === 1) {
              d.p2 = clonePt(pt);
              const refB = (dragDrawOrig && dragDrawOrig.p4) || d.p4;
              if (d.p3 && refB) d.p4 = projectBreakOntoNeck(d.p2, d.p3, refB, dc);
            } else if (dragDrawHandle === 2) {
              d.p3 = clonePt(pt);
              const refB = (dragDrawOrig && dragDrawOrig.p4) || d.p4;
              if (d.p2 && refB) d.p4 = projectBreakOntoNeck(d.p2, d.p3, refB, dc);
            } else if (dragDrawHandle === 3) {
              d.p4 = projectBreakOntoNeck(d.p2, d.p3, pt, dc);
            }
          } else if (d.type === "channel") {
            const origG = channelGeom(dragDrawOrig, dc.priceToY, dc.idxToX, dc.L.plotW);
            const clampP = (v) => (scaleMode === "log" ? Math.max(1e-12, v) : v);
            const ptX = dc.idxToX(tsToIdx(pt.ts));
            const ptY = dc.priceToY(pt.price);
            if (dragDrawHandle === 5) {
              // Line B midpoint: adjust range while keeping Line A fixed
              d.p1 = clonePt(dragDrawOrig.p1);
              d.p2 = clonePt(dragDrawOrig.p2);
              const dx = origG.x2 - origG.x1;
              const tPt = Math.abs(dx) > 1e-4 ? (ptX - origG.x1) / dx : 0.5;
              const nextOff = ptY - (origG.y1 + tPt * (origG.y2 - origG.y1));
              const midIdx = (tsToIdx(d.p1.ts) + tsToIdx(d.p2.ts)) * 0.5;
              d.p3 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice((origG.y1 + origG.y2) * 0.5 + nextOff)) };
            } else if (dragDrawHandle === 2) {
              // Line A midpoint: adjust range while keeping Line B fixed
              const dx = origG.x2 - origG.x1;
              const tPt = Math.abs(dx) > 1e-4 ? (ptX - origG.x1) / dx : 0.5;
              const deltaY = ptY - (origG.y1 + tPt * (origG.y2 - origG.y1));
              d.p1 = { ts: dragDrawOrig.p1.ts, price: clampP(dc.yToPrice(origG.y1 + deltaY)) };
              d.p2 = { ts: dragDrawOrig.p2.ts, price: clampP(dc.yToPrice(origG.y2 + deltaY)) };
              const midIdx = (tsToIdx(d.p1.ts) + tsToIdx(d.p2.ts)) * 0.5;
              d.p3 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice((origG.y1 + origG.y2) * 0.5 + origG.offY)) };
            } else {
              // Endpoints (0/1 on Line A, 3/4 on Line B): rotate/resize keeping parallel range fixed
              const onB = dragDrawHandle === 3 || dragDrawHandle === 4;
              const adjPt = onB ? { ts: pt.ts, price: clampP(dc.yToPrice(ptY - origG.offY)) } : clonePt(pt);
              const isStart = dragDrawHandle === 0 || dragDrawHandle === 3;
              d.p1 = isStart ? adjPt : clonePt(dragDrawOrig.p1);
              d.p2 = isStart ? clonePt(dragDrawOrig.p2) : adjPt;
              const midIdx = (tsToIdx(d.p1.ts) + tsToIdx(d.p2.ts)) * 0.5;
              const midY = (dc.priceToY(d.p1.price) + dc.priceToY(d.p2.price)) * 0.5 + origG.offY;
              d.p3 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice(midY)) };
            }
          } else {
            if (dragDrawHandle === 0) d.p1 = clonePt(pt);
            else d.p2 = clonePt(pt);
          }
        }
        scheduleDraw();
      }
      return;
    }

    if (dragMode === "pan") {
      const dx = e.clientX - dragStartX;
      const shift = -(dx / L.plotW) * (dragOrigEnd - dragOrigStart);
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(dragOrigStart + shift, dragOrigEnd + shift);
      if (!autoScale && dc) {
        const dyFrac = (e.clientY - dragStartY) / Math.max(40, L.priceH);
        if (scaleMode === "log") {
          const l0 = Math.log10(Math.max(dragOrigLo, 1e-12)), l1 = Math.log10(Math.max(dragOrigHi, 1e-11));
          const sh = (l1 - l0) * dyFrac;
          manualLo = Math.pow(10, l0 + sh); manualHi = Math.pow(10, l1 + sh);
        } else {
          const sh = (dragOrigHi - dragOrigLo) * dyFrac;
          manualLo = dragOrigLo + sh; manualHi = dragOrigHi + sh;
        }
      }
      maybeBackfillHourlyLeft();
    } else {
      hoverIdx = xToIdx(mouseX);
      if (draftDraw && dc) {
        const pt = clonePt(snapPoint(mouseX, mouseY));
        if (draftDraw.type === "ptarget") {
          if (draftDraw.step === 1) draftDraw.p2 = pt;
          else if (draftDraw.step === 2) draftDraw.p3 = pt;
          else draftDraw.p4 = projectBreakOntoNeck(draftDraw.p2, draftDraw.p3, pt, dc);
        } else if (draftDraw.type === "channel" && draftDraw.step === 2) {
          draftDraw.p3 = pt;
        } else {
          draftDraw.p2 = pt;
          if (draftDraw.type === "channel") draftDraw.p3 = clonePt(pt);
        }
      }
      // Update cursor hint
      hoverProjPivotIdx = -1;
      if (hitDivider(mouseY, L)) canvas.style.cursor = "ns-resize";
      else if (mouseX >= L.axisX && mouseY >= L.priceTop && mouseY <= L.priceBottom) canvas.style.cursor = "ns-resize";
      else if (replayPicking) canvas.style.cursor = "col-resize";
      else if (paperPickTarget) canvas.style.cursor = "crosshair";
      else if (activeTool === "select" && dc && mouseX <= L.plotW) {
        const hitPi = hitTestProjWavePivot(mouseX, mouseY, dc);
        if (hitPi >= 0) {
          hoverProjPivotIdx = hitPi;
          canvas.style.cursor = "grab";
        } else if (!drawHidden) {
          const hovered = curDrawings().find((d) => isDrawingVisibleOn(d) && hitTestDrawing(d, mouseX, mouseY, dc));
          if (hovered) canvas.style.cursor = (hovered.type === "note" || drawLocked) ? "pointer" : "move";
          else canvas.style.cursor = "crosshair";
        } else {
          canvas.style.cursor = "crosshair";
        }
      } else {
        canvas.style.cursor = (activeTool === "text" || activeTool === "note") ? "text" : "crosshair";
      }
      updateDrawLabelHover(mouseX, mouseY, dc);
    }
    scheduleDraw();
  });

  function saveDraggedPaneFracs() {
    if (dragDivInfo) {
      const patch = {};
      if (dragDivInfo.above && Object.prototype.hasOwnProperty.call(paneFracs, dragDivInfo.above)) patch[dragDivInfo.above] = paneFracs[dragDivInfo.above];
      if (dragDivInfo.below && Object.prototype.hasOwnProperty.call(paneFracs, dragDivInfo.below)) patch[dragDivInfo.below] = paneFracs[dragDivInfo.below];
      if (Object.keys(patch).length) {
        paneFracs = lsMergeObj("tv.paneFracs", patch, DEFAULT_PANE_FRACS);
        return;
      }
    }
    lsSet("tv.paneFracs", paneFracs);
  }

  function endDrag(e) {
    if (!isDragging) return;
    const mode = dragMode;
    isDragging = false;
    dragMode = null;
    canvas.classList.remove("dragging");
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    if (mode === "divider") { saveDraggedPaneFracs(); dragDivInfo = null; }
    if (mode === "proj_pivot" && dragProjPivot) {
      const dp = dragProjPivot;
      dragProjPivot = null;
      canvas.style.cursor = "crosshair";
      if (e.type === "pointercancel") {
        projWavePts = dp.origPts;
        if (REAL_N > 0) {
          syncFutureBarsPrice(DATA[REAL_N - 1][4]);
          recomputeMas();
          recomputeMacd();
          recomputeExtraIndicators();
        }
        syncProjUi(true);
      } else {
        const finalPts = projWavePts;
        projWavePts = dp.origPts;
        applyProjection(projCount, projTarget, true, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, finalPts);
      }
    }
    if (mode === "measure" && measureState) {
      measureState.dragging = false;
      if (activeTool === "measure") setActiveTool("select");
    }
    if (mode === "draw_handle" || mode === "draw_move") {
      const cand = noteClickCand;
      noteClickCand = null;
      const moved = cand ? cand.moved : true;
      const dirty = cand ? (cand.moved && dragUndoPushed) : true;
      dragDrawOrig = null;
      dragUndoPushed = false;
      if (cand && !moved && e.type !== "pointercancel") {
        const d = curDrawings().find((x) => x.id === cand.id && x.type === "note");
        if (d) {
          if (openNoteId === d.id && !editingNoteDraw) closeNotePopover(false);
          else openNoteView(d);
        }
      } else if (dirty) {
        saveDrawings();
      }
    }
    const rect = canvas.getBoundingClientRect();
    hoverIdx = xToIdx(e.clientX - rect.left);
    scheduleDraw();
  }

  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener("pointerleave", () => {
    hideDrawLabelPop();
    if (!isDragging) {
      hoverIdx = null;
      hoverProjPivotIdx = -1;
      mouseX = null;
      mouseY = null;
      scheduleDraw();
    }
  });

  function zoomBy(factor, anchor, pinLatest = false) {
    if (N === 0) return;
    const span = viewEnd - viewStart;
    const loadedMax = maxViewSpan();

    const applySpan = (newSpan) => {
      const pivot = viewStart + anchor * span;
      let nextStart = pivot - anchor * newSpan;
      let nextEnd = pivot + (1 - anchor) * newSpan;
      if (pinLatest) {
        const barW = layout().plotW / newSpan;
        const minPad = (Math.min(56, Math.max(1, Math.floor(barW * 0.72))) / 2 + 6) / barW;
        const minEnd = N - 0.5 + minPad;
        if (nextEnd < minEnd) {
          const shift = minEnd - nextEnd;
          nextStart += shift;
          nextEnd += shift;
        }
      }
      [viewStart, viewEnd] = clampView(nextStart, nextEnd);
    };

    if (factor < 1) {
      pendingZoomSpan = null;
      applySpan(Math.max(MIN_BARS, span * factor));
      const nextSpan = viewEnd - viewStart;
      if (Math.abs(nextSpan - span) > 1e-6 || userZoomBars === null) {
        userZoomBars = barsFromView();
      }
      return;
    }

    const baseSpan = isHourly(timeframe) ? Math.max(span, pendingZoomSpan || 0) : span;
    const tfHours = TF_META[timeframe].hours;
    const totalBars = isHourly(timeframe)
      ? Math.max(N, Math.ceil((nowHourTs() - hourlyEarliestBound()) / (tfHours * HOUR_SEC)) + 1 + activeProjCount())
      : N;
    const maxPossible = totalBars + Math.max(0.5, totalBars * 0.015);
    const wanted = Math.max(MIN_BARS, Math.min(maxPossible, baseSpan * factor));

    applySpan(Math.min(loadedMax, wanted));

    if (
      isHourly(timeframe) &&
      !hourlyExhausted &&
      wanted > loadedMax &&
      (hourlyEarliestTs === null || hourlyEarliestTs > hourlyEarliestBound())
    ) {
      // Expand progressively as the user keeps zooming out all the way back to 2015.
      const barsPerChunk = Math.ceil(MAX_CANDLES_PER_REQ / tfHours);
      const stepCap = N + Math.max(barsPerChunk * 2, Math.ceil(N * 1.5));
      pendingZoomSpan = Math.min(wanted, stepCap);
      userZoomBars = Math.max(1, pendingZoomSpan - Math.max(0.5, (pendingZoomSpan * 0.015) / 1.015));
      hourlyError = "";
      ensureHourlyRange(hourlyTargetTsForBars(pendingZoomSpan));
    } else {
      const nextSpan = viewEnd - viewStart;
      if (Math.abs(nextSpan - span) > 1e-6 || userZoomBars === null) {
        userZoomBars = barsFromView();
      }
      if (isHourly(timeframe)) maybeBackfillHourlyLeft();
    }
  }

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    hideDrawLabelPop();
    if (N === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const L = layout();
    const span = viewEnd - viewStart;

    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) {
      pendingZoomSpan = null;
      const shift = (e.deltaX / L.plotW) * span;
      [viewStart, viewEnd] = clampView(viewStart + shift, viewEnd + shift);
      maybeBackfillHourlyLeft();
    } else {
      const rawAnchor = Math.max(0, Math.min(1, x / L.plotW));
      // When zooming inside the right 50% of the plot and the latest candle is
      // visible, anchor on the latest candle instead of the cursor position.
      const pinLatest = rawAnchor >= 0.5 && viewEnd >= N - 0.5;
      const anchor = pinLatest
        ? Math.max(0, Math.min(1, (N - 0.5 - viewStart) / span))
        : rawAnchor;
      const factor = Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0022);
      zoomBy(factor, anchor, pinLatest);
    }
    hoverIdx = xToIdx(x);
    scheduleDraw();
  }, { passive: false });

  canvas.addEventListener("dblclick", (e) => {
    if (N === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const L = lastDrawCtx ? lastDrawCtx.L : layout();
    if (hitDivider(y, L)) {
      paneFracs = { ...DEFAULT_PANE_FRACS }; lsSet("tv.paneFracs", paneFracs); scheduleDraw(); return;
    }
    if (x >= L.axisX && y >= L.priceTop && y <= L.priceBottom) {
      autoScale = true; syncButtons(); scheduleDraw(); return;
    }
    if (!drawHidden && lastDrawCtx) {
      for (const d of curDrawings()) {
        if (!isDrawingVisibleOn(d) || !hitTestDrawing(d, x, y, lastDrawCtx)) continue;
        if (d.type === "note") { openNoteEditor(d, false); return; }
        if (d.type === "text") { openTextEditor(d, x, y); return; }
      }
    }
    pendingZoomSpan = null;
    autoScale = true; syncButtons();
    if (isHourly(timeframe)) {
      cancelHourlyFetch();
      userZoomBars = null;
      showLastBars(TF_META[timeframe].defaultBars);
      return;
    }
    const span = viewEnd - viewStart;
    if (span >= maxViewSpan() - 1) {
      userZoomBars = null;
      showLastBars(TF_META[timeframe].defaultBars);
    } else {
      viewStart = 0;
      viewEnd = maxViewSpan();
      scheduleDraw();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (nlConfirmModal && !nlConfirmModal.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof _closeNoteDeleteConfirm === "function") _closeNoteDeleteConfirm(true);
        return;
      }
      if (e.key === "Tab" && nlConfirmCancel && nlConfirmOk) {
        e.preventDefault();
        if (document.activeElement === nlConfirmCancel) nlConfirmOk.focus();
        else nlConfirmCancel.focus();
        return;
      }
      if (e.key !== "Enter" && e.key !== " ") e.stopPropagation();
      return;
    }
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undoDrawing(); return; }
      if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redoDrawing(); return; }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const map = { t: "trend", e: "ray", c: "channel", h: "hline", j: "hray", v: "vline", n: "text", m: "note", p: "prange", r: "ptarget" };
      const k = e.key.toLowerCase();
      if (map[k]) { e.preventDefault(); setActiveTool(map[k]); return; }
      if (k === "g") { e.preventDefault(); gotoBtn.click(); return; }
      if (k === "w" && !IS_EMBED) { e.preventDefault(); openSidePanel("wl", true); return; }
      if (k === "l" && !IS_EMBED) { e.preventDefault(); openSidePanel("nl", true); return; }
      if (k === "a" && !IS_EMBED) { e.preventDefault(); openSidePanel("al", true); return; }
      return;
    }
    if (e.key === "Escape") {
      if (dragMode === "proj_pivot" && dragProjPivot) {
        const dp = dragProjPivot;
        dragProjPivot = null;
        isDragging = false;
        dragMode = null;
        hoverProjPivotIdx = -1;
        canvas.style.cursor = "crosshair";
        projWavePts = dp.origPts;
        if (REAL_N > 0) {
          syncFutureBarsPrice(DATA[REAL_N - 1][4]);
          recomputeMas();
          recomputeMacd();
          recomputeExtraIndicators();
        }
        syncProjUi(true);
        scheduleDraw();
        return;
      }
      const visWasOpen = dbVisPop && !dbVisPop.hidden;
      if (_closeAllPopovers) _closeAllPopovers();
      if (visWasOpen) { dbVisBtn.focus(); return; }
      if (openNoteId) { closeNotePopover(false); return; }
      if (paperPickTarget) { setPaperPickTarget(null); return; }
      if (draftDraw) { draftDraw = null; scheduleDraw(); return; }
      if (measureState) { measureState = null; scheduleDraw(); return; }
      if (activeTool !== "select") { setActiveTool("select"); return; }
      if (selectedDrawId) { selectedDrawId = null; syncDrawBar(); scheduleDraw(); return; }
      if (replayActive || replayPicking) { exitReplay(); return; }
      return;
    }
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openSymbolPicker();
      return;
    }
    if (e.key === "1") { setActiveTool("select"); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && selectedDrawId) {
      const selD = curDrawings().find((x) => x.id === selectedDrawId);
      if (selD && isDrawingVisibleOn(selD)) { e.preventDefault(); dbDelBtn.click(); return; }
    }
    if (N === 0) return;
    const span = viewEnd - viewStart;
    if (e.key === "ArrowLeft") {
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(viewStart - span * 0.15, viewEnd - span * 0.15);
      scheduleDraw();
      maybeBackfillHourlyLeft();
    } else if (e.key === "ArrowRight") {
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(viewStart + span * 0.15, viewEnd + span * 0.15);
      scheduleDraw();
    } else if (e.key === "+" || e.key === "=") {
      zoomBy(0.78, 1);
      scheduleDraw();
    } else if (e.key === "-") {
      zoomBy(1 / 0.78, 1);
      scheduleDraw();
    } else if (e.key === "l" || e.key === "L") {
      setScale(scaleMode === "log" ? "linear" : "log");
    } else if (e.key === "m" || e.key === "M") {
      toggleMacd();
    }
  });

  for (const b of tfBtns) b.addEventListener("click", () => setTimeframe(b.dataset.tf));
  maBtn.addEventListener("click", toggleMa);
  macdBtn.addEventListener("click", toggleMacd);
  sigSelect.addEventListener("change", () => {
    signalMode = sigSelect.value;
    lsSet("tv.signalMode", signalMode);
    sigSelect.blur();
    recomputeSignals();
    syncButtons();
    scheduleDraw();
  });
  for (const b of scaleBtns) b.addEventListener("click", () => setScale(b.dataset.scale));
  overlayRetryBtn.addEventListener("click", () => {
    if (!isSpotSymbol()) return;
    if (isHourly(timeframe)) {
      hourlyError = "";
      const targetBars = pendingZoomSpan || preferredBarsFor(timeframe);
      ensureHourlyRange(hourlyTargetTsForBars(targetBars));
    } else {
      dailyError = "";
      ensureDailyHistory(activeSymbol.id);
    }
  });

  // --- Real-time sync, per-symbol cache & multi-symbol picker ---
  const symbolCache = new Map();
  let activeState = null;
  let dailyIndex = new Map();
  let hourlyIndex = new Map();

  let liveEnabled = true;
  let ws = null;
  let wsSubscribedId = null;
  let reconnectTimer = null;
  let reconcileTimer = null;
  let cnbcPollTimer = null;
  let rolloverTimer = null;
  let hourlyRolloverTimer = null;
  let staleTimer = null;
  let lastWsMsgMs = 0;
  let reconnectAttempt = 0;

  // Dedicated Worker-backed timers avoid Chrome's main-thread background-tab
  // throttling so tab titles stay current while the tab is hidden.
  let bgWorker = null;
  let bgWorkerFailed = IS_EMBED || typeof Worker === "undefined";
  let bgTimerSeq = 1;
  const bgTimers = new Map();

  function fireBgTimer(id) {
    const entry = bgTimers.get(id);
    if (!entry) return;
    if (entry.repeat) {
      scheduleBgEntry(id, entry);
    } else {
      bgTimers.delete(id);
    }
    entry.fn();
  }

  function fallbackBgTimersToNative() {
    bgWorkerFailed = true;
    if (bgWorker) {
      try { bgWorker.terminate(); } catch (_) {}
      bgWorker = null;
    }
    const now = Date.now();
    for (const [id, entry] of bgTimers) {
      if (entry.nativeId === null) {
        entry.nativeId = window.setTimeout(() => { entry.nativeId = null; fireBgTimer(id); }, Math.max(0, entry.due - now));
      }
    }
  }

  function ensureBgWorker() {
    if (bgWorkerFailed) return null;
    if (bgWorker) return bgWorker;
    try {
      const code = "const m=new Map();onmessage=e=>{const d=e.data;if(d.op==='s'){clearTimeout(m.get(d.id));m.set(d.id,setTimeout(()=>{m.delete(d.id);postMessage(d.id);},d.ms));}else if(d.op==='c'){clearTimeout(m.get(d.id));m.delete(d.id);}};";
      const w = new Worker(URL.createObjectURL(new Blob([code], { type: "application/javascript" })));
      w.onmessage = (e) => fireBgTimer(e.data);
      w.onerror = () => fallbackBgTimersToNative();
      bgWorker = w;
      return w;
    } catch (_) {
      bgWorkerFailed = true;
      return null;
    }
  }

  function scheduleBgEntry(id, entry) {
    entry.due = Date.now() + entry.ms;
    const w = ensureBgWorker();
    if (w) {
      entry.nativeId = null;
      w.postMessage({ op: "s", id, ms: entry.ms });
    } else {
      entry.nativeId = window.setTimeout(() => { entry.nativeId = null; fireBgTimer(id); }, entry.ms);
    }
  }

  function bgSetTimeout(fn, ms, repeat = false) {
    const id = bgTimerSeq++;
    const entry = { fn, ms: Math.max(0, ms || 0), due: 0, nativeId: null, repeat };
    bgTimers.set(id, entry);
    scheduleBgEntry(id, entry);
    return id;
  }

  function bgClearTimeout(id) {
    if (id === null || id === undefined) return;
    const entry = bgTimers.get(id);
    if (!entry) return;
    bgTimers.delete(id);
    if (entry.nativeId !== null) window.clearTimeout(entry.nativeId);
    else if (bgWorker) bgWorker.postMessage({ op: "c", id });
  }
  let syncAbort = null;
  let dailyAbort = null;
  let hourlyAbort = null;
  let hourlyTargetStart = null;
  let indicatorsDirty = false;
  let idlePrefetchTimer = null;
  let batchRebuildTimer = null;

  // --- Persistent IndexedDB candle cache (shared across tabs & reloads; safe no-op if unavailable) ---
  const IDB_NAME = "tv_candles_v1";
  const DAILY_HIST_VERSION = 2;
  const HOURLY_HIST_VERSION = 2;
  const IDB_MAX_HOURLY_ROWS = 60000;
  const IDB_MAX_SYMBOLS = 80;
  const DIV_IDB_NAME = "tv_dividends_v1";
  const DIV_CACHE_VERSION = 2;
  const DIV_CACHE_TTL_MS = 24 * 3600 * 1000;
  const DIV_IDB_MAX_SYMBOLS = 2000;
  const DIV_BG_CONCURRENCY = 2;
  const DIV_BG_EXTRA_CAP = 40;
  const DIV_BG_POLL_MS = 60 * 60 * 1000;
  let idbPromise = null;
  let divIdbPromise = null;
  const idbSaveTimers = new Map();
  let idbWriteCount = 0;
  let divIdbWriteCount = 0;

  function openCandleDb() {
    if (idbPromise) return idbPromise;
    if (typeof indexedDB === "undefined") {
      idbPromise = Promise.resolve(null);
      return idbPromise;
    }
    idbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("daily")) db.createObjectStore("daily", { keyPath: "id" });
          if (!db.objectStoreNames.contains("hourly")) db.createObjectStore("hourly", { keyPath: "id" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return idbPromise;
  }

  async function idbGetRecord(storeName, id) {
    const db = await openCandleDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbPruneStore(db, storeName) {
    try {
      const entries = await new Promise((resolve) => {
        const out = [];
        const tx = db.transaction(storeName, "readonly");
        const cur = tx.objectStore(storeName).openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (c) { out.push([c.key, (c.value && c.value.savedMs) || 0]); c.continue(); }
          else resolve(out);
        };
        cur.onerror = () => resolve([]);
      });
      if (entries.length <= IDB_MAX_SYMBOLS) return;
      entries.sort((a, b) => a[1] - b[1]);
      const drop = entries.slice(0, entries.length - IDB_MAX_SYMBOLS);
      const tx = db.transaction(storeName, "readwrite");
      const st = tx.objectStore(storeName);
      for (const [k] of drop) st.delete(k);
    } catch (_) {}
  }

  function flushIdbSave(storeName, symId) {
    const key = `${storeName}:${symId}`;
    const prev = idbSaveTimers.get(key);
    if (prev) { clearTimeout(prev); idbSaveTimers.delete(key); }
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !isSpotSymbol(sym)) return;
    if (activeSymbol && activeSymbol.id === symId) saveActiveState();
    const st = symbolCache.get(symId);
    if (!st) return;
    let rec = null;
    if (storeName === "daily") {
      if (!st.daily.length) return;
      rec = { id: symId, rows: st.daily, fullyLoaded: st.dailyFullyLoaded, histVer: DAILY_HIST_VERSION, savedMs: Date.now() };
    } else {
      if (!st.hourly.length) return;
      const rows = st.hourly.length > IDB_MAX_HOURLY_ROWS ? st.hourly.slice(st.hourly.length - IDB_MAX_HOURLY_ROWS) : st.hourly;
      const trimmed = rows.length < st.hourly.length;
      rec = {
        id: symId,
        rows,
        earliestTs: trimmed ? rows[0][0] : st.hourlyEarliestTs,
        latestTs: st.hourlyLatestTs,
        exhausted: trimmed ? false : st.hourlyExhausted,
        histVer: HOURLY_HIST_VERSION,
        savedMs: Date.now(),
      };
    }
    openCandleDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(rec);
        idbWriteCount++;
        if (idbWriteCount % 12 === 0) idbPruneStore(db, storeName);
      } catch (_) {}
    });
  }

  function scheduleIdbSave(storeName, symId, delayMs = 700) {
    const key = `${storeName}:${symId}`;
    const prev = idbSaveTimers.get(key);
    if (prev) clearTimeout(prev);
    idbSaveTimers.set(key, setTimeout(() => flushIdbSave(storeName, symId), delayMs));
  }

  function hydrateDailyFromIdb(symId) {
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !isSpotSymbol(sym)) return Promise.resolve(false);
    const st = getOrCreateSymbolState(sym);
    if (st.idbDailyPromise) return st.idbDailyPromise;
    st.idbDailyPromise = (async () => {
      const rec = await idbGetRecord("daily", symId);
      if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return false;
      const isAct = activeSymbol && activeSymbol.id === symId;
      const recFull = Boolean(rec.fullyLoaded) && rec.histVer === DAILY_HIST_VERSION;
      if (isAct) {
        if (DAILY.length === 0 || rec.rows.length > DAILY.length || rec.rows[0][0] < DAILY[0][0] || rec.rows[rec.rows.length - 1][0] > DAILY[DAILY.length - 1][0]) {
          upsertDailyCandles(rec.rows, true, false);
        }
        if (recFull) dailyFullyLoaded = true;
        if (rec.savedMs && !lastDailyRestSyncMs) lastDailyRestSyncMs = rec.savedMs;
        activeState.dailySavedMs = rec.savedMs || 0;
        if (!isHourly(timeframe) && N > 0) refreshTitle(true);
      } else if (st.daily.length === 0) {
        st.daily = rec.rows;
        st.dailyIndexDirty = true;
        st.dailyVer++;
        st.dailyFullyLoaded = recFull;
        st.dailySavedMs = rec.savedMs || 0;
      }
      return true;
    })();
    return st.idbDailyPromise;
  }

  function hydrateHourlyFromIdb(symId) {
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !isSpotSymbol(sym)) return Promise.resolve(false);
    const st = getOrCreateSymbolState(sym);
    if (st.idbHourlyPromise) return st.idbHourlyPromise;
    st.idbHourlyPromise = (async () => {
      const rec = await idbGetRecord("hourly", symId);
      if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return false;
      const isAct = activeSymbol && activeSymbol.id === symId;
      const recEarliest = Number.isFinite(rec.earliestTs) ? rec.earliestTs : rec.rows[0][0];
      const recLatest = Number.isFinite(rec.latestTs) ? rec.latestTs : rec.rows[rec.rows.length - 1][0];
      const recExh = Boolean(rec.exhausted) && (!isPollSymbol(sym) || rec.histVer === HOURLY_HIST_VERSION);
      if (isAct) {
        if (HOURLY.length === 0 || rec.rows.length > HOURLY.length || recEarliest < (hourlyEarliestTs === null ? Infinity : hourlyEarliestTs)) {
          hourlyEarliestTs = hourlyEarliestTs === null ? recEarliest : Math.min(hourlyEarliestTs, recEarliest);
          hourlyLatestTs = hourlyLatestTs === null ? recLatest : Math.max(hourlyLatestTs, recLatest);
          if (recExh) hourlyExhausted = true;
          upsertHourlyCandles(rec.rows, true, false);
        }
        activeState.hourlySavedMs = rec.savedMs || 0;
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      } else if (st.hourly.length === 0) {
        st.hourly = rec.rows;
        st.hourlyIndexDirty = true;
        st.hourlyVer++;
        st.hourlyEarliestTs = recEarliest;
        st.hourlyLatestTs = recLatest;
        st.hourlyExhausted = recExh;
        st.hourlySavedMs = rec.savedMs || 0;
      }
      return true;
    })();
    return st.idbHourlyPromise;
  }

  function openDivDb() {
    if (divIdbPromise) return divIdbPromise;
    if (typeof indexedDB === "undefined") {
      divIdbPromise = Promise.resolve(null);
      return divIdbPromise;
    }
    divIdbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DIV_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("dividends")) db.createObjectStore("dividends", { keyPath: "id" });
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { try { db.close(); } catch (_) {} divIdbPromise = null; };
          resolve(db);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return divIdbPromise;
  }

  async function idbGetDivRecord(id) {
    const db = await openDivDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction("dividends", "readonly");
        const req = tx.objectStore("dividends").get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbListDivMeta() {
    const db = await openDivDb();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const out = [];
        const tx = db.transaction("dividends", "readonly");
        const cur = tx.objectStore("dividends").openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (c) {
            const v = c.value || {};
            out.push({ id: String(c.key), savedMs: Number(v.savedMs) || 0, savedDate: String(v.savedDate || ""), v: Number(v.v) || 0 });
            c.continue();
          } else resolve(out);
        };
        cur.onerror = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
  }

  function idbPutDivRecord(rec) {
    openDivDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction("dividends", "readwrite");
        tx.objectStore("dividends").put(rec);
        divIdbWriteCount++;
        if (divIdbWriteCount % 50 === 0) {
          const entries = [];
          const rtx = db.transaction("dividends", "readonly");
          const cur = rtx.objectStore("dividends").openCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (c) { entries.push([c.key, (c.value && c.value.savedMs) || 0]); c.continue(); }
            else if (entries.length > DIV_IDB_MAX_SYMBOLS) {
              entries.sort((a, b) => a[1] - b[1]);
              const dtx = db.transaction("dividends", "readwrite");
              const st = dtx.objectStore("dividends");
              for (const [k] of entries.slice(0, entries.length - DIV_IDB_MAX_SYMBOLS)) st.delete(k);
            }
          };
        }
      } catch (_) {}
    });
  }

  function scheduleBatchedRebuild() {
    if (batchRebuildTimer) return;
    batchRebuildTimer = setTimeout(() => {
      batchRebuildTimer = null;
      rebuildTimeframe();
    }, 220);
  }

  function flushBatchedRebuild() {
    if (batchRebuildTimer) {
      clearTimeout(batchRebuildTimer);
      batchRebuildTimer = null;
      rebuildTimeframe();
    }
  }

  function patchTailIndicators(price) {
    if (document.hidden) {
      indicatorsDirty = true;
      return;
    }
    indicatorsDirty = false;
    syncFutureBarsPrice(price);
    if (supportsMa()) updateMaLast();
    updateVolMaLast();
    updateMacdLast();
    if (timeframe === "1D" && signalMode !== "off") recomputeSignals();
    scheduleDraw();
  }

  function scheduleIdleHourlyPrefetch() {
    if (idlePrefetchTimer) { clearTimeout(idlePrefetchTimer); idlePrefetchTimer = null; }
    if (IS_EMBED || document.hidden || !liveEnabled || !isSpotSymbol() || isHourly(timeframe)) return;
    if (hourlyEarliestTs !== null || hourlyExhausted || hourlyAbort) return;
    const symId = activeSymbol.id;
    idlePrefetchTimer = setTimeout(async () => {
      idlePrefetchTimer = null;
      if (IS_EMBED || document.hidden || !liveEnabled || !activeSymbol || activeSymbol.id !== symId) return;
      if (hourlyEarliestTs !== null || hourlyExhausted || hourlyAbort) return;
      const had = await hydrateHourlyFromIdb(symId);
      if (had || !activeSymbol || activeSymbol.id !== symId) return;
      if (hourlyEarliestTs !== null || hourlyExhausted || hourlyAbort) return;
      const curHour = nowHourTs();
      const oneSpan = isPollSymbol() ? cnbcHourlyChunkSec(activeSymbol) : (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC;
      ensureHourlyRange(curHour - oneSpan);
    }, 1200);
  }

  let dailyLoadPromise = null;
  let dailyFullyLoaded = false;
  let dailyProgress = "";
  let dailyError = "";
  let hourlyEarliestTs = null;
  let hourlyLatestTs = null;
  let hourlyExhausted = false;
  let hourlyProgress = "";
  let hourlyError = "";
  let lastDailyRestSyncMs = 0;
  let lastHourlyRestSyncMs = 0;
  let lastSyncTime = "";
  let lastTradeId = 0;
  const TITLE_UPDATE_MS = 200;
  let lastQuoteFlushMs = 0;
  let quoteFlushTimer = null;
  let pendingActiveQuote = null;
  let displayedActiveQuote = null;
  let lastCnbcQuoteTsMs = 0;
  let cnbcQuoteBackoff = 0;
  let cnbcPollIsWatchdog = false;
  let symbolInitialized = false;

  const EMBEDDED_INDEX_LAST_DATE = INDICES_RAW.length > 0 ? INDICES_RAW[INDICES_RAW.length - 1][0] : "";
  const INDEX_BY_TV_SYM = new Map(INDEX_DEFS.filter((s) => s.tvSym).map((s) => [s.tvSym.toUpperCase(), s]));
  const savedIdxBars = (() => {
    const raw = lsGet("tv.idxBars", null);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  })();
  let idxBarsSaveTimer = null;
  let idxBarsDirty = false;

  function flushSavedIdxBars() {
    if (idxBarsSaveTimer) { clearTimeout(idxBarsSaveTimer); idxBarsSaveTimer = null; }
    if (!idxBarsDirty) return;
    idxBarsDirty = false;
    const stored = lsGet("tv.idxBars", null);
    const merged = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
    for (const [symId, list] of Object.entries(savedIdxBars)) {
      if (!Array.isArray(list)) continue;
      const byDate = new Map();
      const prev = Array.isArray(merged[symId]) ? merged[symId] : [];
      for (const r of prev) if (Array.isArray(r) && r[0]) byDate.set(r[0], r);
      for (const r of list) if (Array.isArray(r) && r[0]) byDate.set(r[0], r);
      let arr = Array.from(byDate.values()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      if (EMBEDDED_INDEX_LAST_DATE) arr = arr.filter((r) => r[0] > EMBEDDED_INDEX_LAST_DATE);
      if (arr.length > 90) arr = arr.slice(arr.length - 90);
      merged[symId] = arr;
      savedIdxBars[symId] = arr;
    }
    lsSet("tv.idxBars", merged);
  }

  function recordIdxBar(symId, bar, immediate = false) {
    if (!bar || !/^\d{4}-\d{2}-\d{2}$/.test(bar[0])) return;
    if (EMBEDDED_INDEX_LAST_DATE && bar[0] <= EMBEDDED_INDEX_LAST_DATE) return;
    let list = Array.isArray(savedIdxBars[symId]) ? savedIdxBars[symId] : [];
    const copy = [bar[0], bar[1], bar[2], bar[3], bar[4], Math.max(0, Number.isFinite(bar[5]) ? bar[5] : 0)];
    let isNewDate = false;
    if (list.length > 0 && list[list.length - 1][0] === copy[0]) {
      list[list.length - 1] = copy;
    } else if (list.length === 0 || copy[0] > list[list.length - 1][0]) {
      list.push(copy);
      isNewDate = true;
    } else {
      const idx = list.findIndex((r) => r[0] === copy[0]);
      if (idx >= 0) list[idx] = copy;
      else { list.push(copy); list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); isNewDate = true; }
    }
    if (EMBEDDED_INDEX_LAST_DATE) list = list.filter((r) => r && r[0] > EMBEDDED_INDEX_LAST_DATE);
    if (list.length > 90) list = list.slice(list.length - 90);
    savedIdxBars[symId] = list;
    idxBarsDirty = true;
    if (immediate || isNewDate) flushSavedIdxBars();
    else if (!idxBarsSaveTimer) idxBarsSaveTimer = setTimeout(flushSavedIdxBars, 15000);
  }

  function buildIndexRows(symId) {
    const out = [];
    let prev = null;
    let prevStB = null;
    for (const r of INDICES_RAW) {
      const [date, totB, altB, btcDom, ethDom, tvolB, avolB, stableB] = r;
      const hasOhlc = r.length >= 24;
      const stO = prevStB !== null ? prevStB : stableB;
      const stMid = 0.5 * (stO + stableB);
      let o = 0, h = 0, l = 0, c = 0, vol = 0;
      const setScaled = (bo, bh, bl, bc, subO, subMid, subC, v) => {
        c = Math.max(0, bc - subC) * 1e9;
        o = Math.max(0, bo - subO) * 1e9;
        h = Math.max(o, c, Math.max(0, bh - subMid) * 1e9);
        l = Math.min(o, c, Math.max(0, bl - subMid) * 1e9);
        vol = v * 1e9;
      };
      const t3Def = Math.max(0, altB - totB * (ethDom / 100));
      if (symId === "TOTAL") {
        if (hasOhlc) setScaled(r[8], r[9], r[10], totB, 0, 0, 0, tvolB);
        else { c = totB * 1e9; vol = tvolB * 1e9; }
      } else if (symId === "TOTALES") {
        if (hasOhlc) setScaled(r[8], r[9], r[10], totB, stO, stMid, stableB, tvolB);
        else { c = Math.max(0, totB - stableB) * 1e9; vol = tvolB * 1e9; }
      } else if (symId === "TOTAL2") {
        if (hasOhlc) setScaled(r[11], r[12], r[13], altB, 0, 0, 0, avolB);
        else { c = altB * 1e9; vol = avolB * 1e9; }
      } else if (symId === "TOTAL2ES") {
        if (hasOhlc) setScaled(r[11], r[12], r[13], altB, stO, stMid, stableB, avolB);
        else { c = Math.max(0, altB - stableB) * 1e9; vol = avolB * 1e9; }
      } else if (symId === "TOTAL3") {
        if (hasOhlc) setScaled(r[14], r[15], r[16], r[17], 0, 0, 0, avolB);
        else { c = t3Def * 1e9; vol = avolB * 1e9; }
      } else if (symId === "TOTAL3ES") {
        if (hasOhlc) setScaled(r[14], r[15], r[16], r[17], stO, stMid, stableB, avolB);
        else { c = Math.max(0, t3Def - stableB) * 1e9; vol = avolB * 1e9; }
      } else if (symId === "STABLES") {
        c = stableB * 1e9;
        o = prevStB !== null ? prevStB * 1e9 : c;
        h = Math.max(o, c);
        l = Math.min(o, c);
      } else if (symId === "BTC.D") {
        c = btcDom;
        if (hasOhlc) { o = r[18]; h = Math.max(o, c, r[19]); l = Math.min(o, c, r[20]); }
      } else if (symId === "ETH.D") {
        c = ethDom;
        if (hasOhlc) { o = r[21]; h = Math.max(o, c, r[22]); l = Math.min(o, c, r[23]); }
      }
      prevStB = stableB;
      if (!Number.isFinite(c) || c <= 0) continue;
      if (!hasOhlc && symId !== "STABLES") {
        o = prev !== null ? prev : c;
        h = Math.max(o, c);
        l = Math.min(o, c);
      }
      out.push([date, o, h, l, c, Math.max(0, Number.isFinite(vol) ? vol : 0)]);
      prev = c;
    }
    const extra = savedIdxBars[symId];
    if (Array.isArray(extra) && extra.length) {
      let lastD = out.length > 0 ? out[out.length - 1][0] : "";
      for (const r of extra) {
        if (!Array.isArray(r) || r.length < 5 || !/^\d{4}-\d{2}-\d{2}$/.test(r[0]) || r[0] <= lastD) continue;
        const c = Number(r[4]);
        if (!Number.isFinite(c) || c <= 0) continue;
        const o = Number.isFinite(Number(r[1])) && Number(r[1]) > 0 ? Number(r[1]) : (prev !== null ? prev : c);
        const h = Math.max(o, c, Number.isFinite(Number(r[2])) ? Number(r[2]) : c);
        const l = Math.min(o, c, Number.isFinite(Number(r[3])) && Number(r[3]) > 0 ? Number(r[3]) : c);
        const v = Number.isFinite(Number(r[5])) && Number(r[5]) >= 0 ? Number(r[5]) : 0;
        out.push([r[0], o, h, l, c, v]);
        lastD = r[0];
        prev = c;
      }
    }
    return out;
  }

  function getOrCreateSymbolState(sym) {
    let st = symbolCache.get(sym.id);
    if (st) return st;
    let daily = [];
    let loaded = false;
    if (!isSpotSymbol(sym)) {
      daily = buildIndexRows(sym.id);
      loaded = true;
    }
    const dIdx = new Map();
    for (let i = 0; i < daily.length; i++) dIdx.set(daily[i][0], i);
    st = {
      daily,
      hourly: [],
      dailyIndex: dIdx,
      hourlyIndex: new Map(),
      dailyIndexDirty: false,
      hourlyIndexDirty: false,
      dailyVer: 0,
      hourlyVer: 0,
      tfCache: new Map(),
      dailyFullyLoaded: loaded,
      hourlyEarliestTs: null,
      hourlyLatestTs: null,
      hourlyExhausted: false,
      lastDailyRestSyncMs: 0,
      lastHourlyRestSyncMs: 0,
      lastSyncTime: "",
      lastTradeId: 0,
      dailySavedMs: 0,
      hourlySavedMs: 0,
      idbDailyPromise: null,
      idbHourlyPromise: null,
      dividends: null,
      divStatus: "idle",
      divSavedMs: 0,
      divSavedDate: "",
      divRawSig: "",
      divSource: "",
      divCacheVer: 0,
      divVer: 0,
      divCurrency: "",
      divTz: "",
      divTable: null,
      divTableKey: "",
      divPromise: null,
    };
    symbolCache.set(sym.id, st);
    return st;
  }

  function saveActiveState() {
    if (!activeState) return;
    activeState.daily = DAILY;
    activeState.hourly = HOURLY;
    activeState.dailyIndex = dailyIndex;
    activeState.hourlyIndex = hourlyIndex;
    activeState.dailyFullyLoaded = dailyFullyLoaded;
    activeState.hourlyEarliestTs = hourlyEarliestTs;
    activeState.hourlyLatestTs = hourlyLatestTs;
    activeState.hourlyExhausted = hourlyExhausted;
    activeState.lastDailyRestSyncMs = lastDailyRestSyncMs;
    activeState.lastHourlyRestSyncMs = lastHourlyRestSyncMs;
    activeState.lastSyncTime = lastSyncTime;
    activeState.lastTradeId = lastTradeId;
  }

  function utcTodayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function setLiveStatus(state, label, detail) {
    liveBtn.className = `live-btn ${state}`;
    liveLabelEl.textContent = label;
    liveBtn.setAttribute("aria-pressed", String(hasLiveFeed() && liveEnabled));
    liveBtn.title = detail;
  }

  function shortTitleLabel(sym) {
    if (!sym) return "";
    if (sym.kind === "spot" && sym.base) return sym.base;
    if (sym.kind === "fx" && sym.pair) return sym.pair;
    return sym.label;
  }

  function fmtTitlePrice(price, sym) {
    if (!Number.isFinite(price)) return "";
    const kind = sym.kind;
    if (kind === "mcap") return fmtCompact(price, false, "", "full");
    if (kind === "pct") return `${price.toFixed(2)}%`;
    return price.toFixed(priceDecimalsFor(sym, price));
  }

  const CB_PREV_CLOSE_RETRY_MS = 15000;
  const CB_PREV_CLOSE_CONCURRENCY = 4;
  const cbDailyPrevClose = new Map(); // symId -> { d: "YYYY-MM-DD", pc, o }
  const cbPrevCloseInFlight = new Map(); // symId -> Promise<number>
  const cbPrevCloseFailed = new Map(); // symId -> failTsMs
  let cbPrevCloseSaveTimer = null;
  let cbPrevCloseDirty = false;

  function flushSavedCbPrevClose() {
    if (cbPrevCloseSaveTimer) { clearTimeout(cbPrevCloseSaveTimer); cbPrevCloseSaveTimer = null; }
    if (!cbPrevCloseDirty) return;
    cbPrevCloseDirty = false;
    const today = utcTodayIso();
    const stored = lsGet("tv.cbPrevClose", null);
    const obj = {};
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      for (const [k, v] of Object.entries(stored)) {
        if (v && v.d === today && Number.isFinite(v.pc) && v.pc > 0) obj[k] = v;
      }
    }
    for (const [k, v] of cbDailyPrevClose) {
      if (v && v.d === today && Number.isFinite(v.pc) && v.pc > 0) {
        obj[k] = Number.isFinite(v.o) && v.o > 0 ? { d: v.d, pc: v.pc, o: v.o } : { d: v.d, pc: v.pc };
      } else {
        cbDailyPrevClose.delete(k);
      }
    }
    lsSet("tv.cbPrevClose", obj);
  }

  (() => {
    const raw = lsGet("tv.cbPrevClose", null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const today = utcTodayIso();
    let pruned = false;
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.d === today && Number.isFinite(v.pc) && v.pc > 0) {
        cbDailyPrevClose.set(k, { d: today, pc: v.pc, o: Number.isFinite(v.o) && v.o > 0 ? v.o : NaN });
      } else {
        pruned = true;
      }
    }
    if (pruned) { cbPrevCloseDirty = true; flushSavedCbPrevClose(); }
  })();

  function recordCbPrevClose(symId, utcDate, pc, openUtc = NaN) {
    if (!symId || !utcDate || !Number.isFinite(pc) || pc <= 0) return false;
    const today = utcTodayIso();
    if (utcDate !== today) return false;
    cbPrevCloseFailed.delete(symId);
    const o = Number.isFinite(openUtc) && openUtc > 0 ? openUtc : NaN;
    const prev = cbDailyPrevClose.get(symId);
    if (prev && prev.d === today && prev.pc === pc && (Number.isNaN(prev.o) ? Number.isNaN(o) : prev.o === o)) {
      return false;
    }
    cbDailyPrevClose.set(symId, { d: today, pc, o });
    cbPrevCloseDirty = true;
    if (!cbPrevCloseSaveTimer) cbPrevCloseSaveTimer = setTimeout(flushSavedCbPrevClose, 500);
    return true;
  }

  function recordCbPrevCloseFromRows(symId, rows, syncedMs = Date.now()) {
    if (!symId || !Array.isArray(rows) || !rows.length) return NaN;
    const today = utcTodayIso();
    const yest = addDaysIso(today, -1);
    let todayRow = null;
    let yestRow = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (!r) continue;
      if (r[0] === today) todayRow = r;
      else if (r[0] === yest) yestRow = r;
    }
    let pc = NaN;
    const openUtc = todayRow && Number.isFinite(todayRow[1]) && todayRow[1] > 0 ? todayRow[1] : NaN;
    if (todayRow) {
      if (yestRow && Number.isFinite(yestRow[4]) && yestRow[4] > 0) pc = yestRow[4];
      else if (Number.isFinite(openUtc)) pc = openUtc;
    } else if (yestRow && syncedMs >= tsFromDateIso(today) * 1000 + 5000) {
      if (Number.isFinite(yestRow[4]) && yestRow[4] > 0) pc = yestRow[4];
    }
    if (!Number.isFinite(pc) || pc <= 0) return NaN;
    recordCbPrevClose(symId, today, pc, openUtc);
    return pc;
  }

  function ensureCbPrevClose(symId, force = false) {
    if (!symId || !navigator.onLine) return Promise.resolve(NaN);
    const today = utcTodayIso();
    if (!force) {
      const cached = cbDailyPrevClose.get(symId);
      if (cached && cached.d === today && Number.isFinite(cached.pc) && cached.pc > 0) {
        return Promise.resolve(cached.pc);
      }
      const failTs = cbPrevCloseFailed.get(symId);
      if (failTs && Date.now() - failTs < CB_PREV_CLOSE_RETRY_MS) {
        return Promise.resolve(NaN);
      }
    }
    const existing = cbPrevCloseInFlight.get(symId);
    if (existing) return existing;
    const task = (async () => {
      try {
        const reqToday = utcTodayIso();
        const startedMs = Date.now();
        const payload = await fetchCoinbaseCandles(
          symId,
          DAY_SEC,
          tsFromDateIso(addDaysIso(reqToday, -3)),
          tsFromDateIso(reqToday)
        );
        const rows = parseDailyPayload(payload, utcTodayIso());
        const pc = recordCbPrevCloseFromRows(symId, rows, startedMs);
        if (Number.isFinite(pc) && pc > 0) {
          if (activeSymbol && activeSymbol.id === symId) {
            refreshActiveQuoteFromBars(true);
          }
          if (_onCbPrevCloseUpdated) _onCbPrevCloseUpdated(symId, pc);
          return pc;
        }
        cbPrevCloseFailed.set(symId, Date.now());
        if (_onCbPrevCloseUpdated) _onCbPrevCloseUpdated(symId, NaN);
        return NaN;
      } catch (_) {
        cbPrevCloseFailed.set(symId, Date.now());
        if (_onCbPrevCloseUpdated) _onCbPrevCloseUpdated(symId, NaN);
        return NaN;
      }
    })();
    cbPrevCloseInFlight.set(symId, task);
    task.finally(() => {
      if (cbPrevCloseInFlight.get(symId) === task) cbPrevCloseInFlight.delete(symId);
    });
    return task;
  }

  async function fetchCbPrevClosesBatch(symIds, force = false) {
    if (!navigator.onLine || !Array.isArray(symIds) || !symIds.length) return;
    const today = utcTodayIso();
    const queue = [];
    const seen = new Set();
    for (const id of symIds) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!force) {
        const cached = cbDailyPrevClose.get(id);
        if (cached && cached.d === today && Number.isFinite(cached.pc) && cached.pc > 0) continue;
        const failTs = cbPrevCloseFailed.get(id);
        if (failTs && Date.now() - failTs < CB_PREV_CLOSE_RETRY_MS) continue;
      }
      queue.push(id);
    }
    if (!queue.length) return;
    let idx = 0;
    const worker = async () => {
      while (idx < queue.length) {
        const id = queue[idx++];
        await ensureCbPrevClose(id, force);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CB_PREV_CLOSE_CONCURRENCY, queue.length) }, worker));
  }

  function getCoinbaseDailyPrevClose(symId, forLiveTick = false) {
    const isAct = Boolean(activeSymbol && activeSymbol.id === symId);
    const st = isAct ? null : symbolCache.get(symId);
    const rows = isAct ? DAILY : (st?.daily || null);
    if (!forLiveTick) {
      if (!rows || rows.length < 2) return NaN;
      return rows[rows.length - 2][4];
    }
    const today = utcTodayIso();
    const cached = cbDailyPrevClose.get(symId);
    if (cached && cached.d === today && Number.isFinite(cached.pc) && cached.pc > 0) {
      return cached.pc;
    }
    if (!rows || rows.length === 0) return NaN;
    const last = rows[rows.length - 1];
    const yest = addDaysIso(today, -1);
    if (last[0] === today) {
      if (rows.length >= 2 && rows[rows.length - 2][0] === yest) return rows[rows.length - 2][4];
      return Number.isFinite(last[1]) && last[1] > 0 ? last[1] : NaN;
    }
    const stLastSyncMs = isAct ? lastDailyRestSyncMs : (st?.lastDailyRestSyncMs || 0);
    if (last[0] === yest && stLastSyncMs >= tsFromDateIso(today) * 1000 + 5000) {
      return last[4];
    }
    return NaN;
  }

  function getActiveDailyPrevClose(fallbackPrevClose = NaN, forLiveTick = false) {
    if (!activeSymbol) return NaN;
    if (isCoinbaseSymbol()) {
      const cbPc = getCoinbaseDailyPrevClose(activeSymbol.id, forLiveTick);
      if (Number.isFinite(cbPc) && cbPc > 0) return cbPc;
      if (forLiveTick) {
        if (cbPrevCloseFailed.has(activeSymbol.id)) {
          return Number.isFinite(fallbackPrevClose) && fallbackPrevClose > 0 ? fallbackPrevClose : NaN;
        }
        ensureCbPrevClose(activeSymbol.id);
        return NaN;
      }
    }
    if (!forLiveTick) {
      if (DAILY.length >= 2) return DAILY[DAILY.length - 2][4];
      if (DAILY.length === 1) return DAILY[0][1];
    }
    if (Number.isFinite(fallbackPrevClose) && fallbackPrevClose > 0) return fallbackPrevClose;
    const q = (pendingActiveQuote && pendingActiveQuote.symId === activeSymbol.id)
      ? pendingActiveQuote
      : (displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null);
    if (q && Number.isFinite(q.prevClose) && q.prevClose > 0) return q.prevClose;
    if (DAILY.length >= 2) return DAILY[DAILY.length - 2][4];
    if (DAILY.length === 1) return DAILY[0][1];
    if (REAL_N >= 2) return DATA[REAL_N - 2][4];
    if (REAL_N === 1) return DATA[0][1];
    return NaN;
  }

  function buildActiveQuote(price, prevClose, opts = {}) {
    if (!activeSymbol || !Number.isFinite(price) || price <= 0) return null;
    const pc = Number.isFinite(prevClose) && prevClose > 0 ? prevClose : NaN;
    const diff = Number.isFinite(pc) ? price - pc : NaN;
    const pct = Number.isFinite(opts.pctOverride)
      ? opts.pctOverride
      : (Number.isFinite(pc) ? (diff / pc) * 100 : NaN);
    return {
      symId: activeSymbol.id,
      price,
      prevClose: pc,
      diff,
      pct,
      ext: opts.ext,
      status: opts.status,
      src: opts.src || "api",
      ts: opts.ts || Date.now(),
    };
  }

  function syncActiveQuoteDom() {
    if (!activeSymbol) return;
    if (replayBlind) {
      if (document.title !== "Blind Replay") document.title = "Blind Replay";
      return;
    }
    const q = displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null;
    if ((hasLiveFeed() && !liveEnabled) || !q) {
      const idleTitle = `${shortTitleLabel(activeSymbol)} ${timeframe}`;
      if (document.title !== idleTitle) document.title = idleTitle;
    } else {
      const pctStr = fmtPctChange(q.pct);
      const nextTitle = pctStr === "\u2014"
        ? `${shortTitleLabel(activeSymbol)} ${fmtTitlePrice(q.price, activeSymbol)}`
        : `${shortTitleLabel(activeSymbol)} ${fmtTitlePrice(q.price, activeSymbol)} ${pctStr}`;
      if (document.title !== nextTitle) document.title = nextTitle;
    }
    if (!q) return;
    if (!document.hidden && REAL_N > 0 && !replayActive && (hoverIdx === null || hoverIdx === REAL_N - 1)) {
      updateReadout(hoverIdx);
    }
    if (!document.hidden && projPop && !projPop.hidden && (projTarget !== null || projLegacyPct)) {
      syncProjUi(false);
    }
    if (_onActiveQuoteFlushed) _onActiveQuoteFlushed(q);
  }

  function flushActiveQuoteDisplay() {
    bgClearTimeout(quoteFlushTimer);
    quoteFlushTimer = null;
    const q = pendingActiveQuote;
    pendingActiveQuote = null;
    if (q && activeSymbol && q.symId === activeSymbol.id) {
      displayedActiveQuote = q;
      lastQuoteFlushMs = Date.now();
    }
    syncActiveQuoteDom();
  }

  function publishActiveQuote(price, prevClose, opts = {}) {
    const q = buildActiveQuote(price, prevClose, opts);
    if (!q) return;
    if (q.ext === undefined && pendingActiveQuote && pendingActiveQuote.symId === q.symId && pendingActiveQuote.ext !== undefined) {
      q.ext = pendingActiveQuote.ext;
    }
    if (q.status === undefined && pendingActiveQuote && pendingActiveQuote.symId === q.symId && pendingActiveQuote.status !== undefined) {
      q.status = pendingActiveQuote.status;
    }
    const now = Date.now();
    const wait = TITLE_UPDATE_MS - (now - lastQuoteFlushMs);
    pendingActiveQuote = q;
    if (opts.force || !displayedActiveQuote || displayedActiveQuote.symId !== q.symId || wait <= 0) {
      flushActiveQuoteDisplay();
      return;
    }
    if (!quoteFlushTimer) {
      const symId = q.symId;
      quoteFlushTimer = bgSetTimeout(() => {
        quoteFlushTimer = null;
        if (activeSymbol && activeSymbol.id === symId && pendingActiveQuote && pendingActiveQuote.symId === symId) {
          flushActiveQuoteDisplay();
        }
      }, wait);
    }
  }

  function resetTitle() {
    bgClearTimeout(quoteFlushTimer);
    quoteFlushTimer = null;
    pendingActiveQuote = null;
    const idleTitle = replayBlind ? "Blind Replay" : `${shortTitleLabel(activeSymbol)} ${timeframe}`;
    if (document.title !== idleTitle) document.title = idleTitle;
  }

  function refreshActiveQuoteFromBars(force = false, opts = {}) {
    if (!activeSymbol) return;
    const existing = (pendingActiveQuote && pendingActiveQuote.symId === activeSymbol.id)
      ? pendingActiveQuote
      : (displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null);

    if (!opts.allowReplaceApi && existing && existing.src === "api") {
      if (isPollSymbol() || isIndexSymbol()) {
        if (force) flushActiveQuoteDisplay();
        else syncActiveQuoteDom();
        return;
      }
      if (isCoinbaseSymbol() && (!opts.syncStartedMs || existing.ts > opts.syncStartedMs)) {
        const freshPc = getActiveDailyPrevClose(existing.prevClose, true);
        if (Number.isFinite(freshPc) && freshPc > 0 && freshPc !== existing.prevClose) {
          publishActiveQuote(existing.price, freshPc, { src: "api", ts: existing.ts, force: true });
        } else if (force) {
          flushActiveQuoteDisplay();
        } else {
          syncActiveQuoteDom();
        }
        return;
      }
    }

    if (REAL_N === 0 && DAILY.length === 0) {
      resetTitle();
      return;
    }

    let price = NaN;
    let prevClose = NaN;
    if (isHourly(timeframe) && HOURLY.length > 0 && (DAILY.length === 0 || (isCoinbaseSymbol() && lastHourlyRestSyncMs > lastDailyRestSyncMs))) {
      const lh = HOURLY[HOURLY.length - 1];
      price = lh[4];
      const wlPrev = _getWlPrevClose ? _getWlPrevClose(activeSymbol.id) : NaN;
      const lhDate = new Date(lh[0] * 1000).toISOString().slice(0, 10);
      prevClose = getActiveDailyPrevClose(wlPrev, lhDate === utcTodayIso());
    } else if (DAILY.length > 0) {
      const ld = DAILY[DAILY.length - 1];
      price = ld[4];
      prevClose = DAILY.length >= 2 ? DAILY[DAILY.length - 2][4] : ld[1];
    } else if (REAL_N > 0) {
      price = DATA[REAL_N - 1][4];
      prevClose = REAL_N >= 2 ? DATA[REAL_N - 2][4] : DATA[0][1];
    }

    if (!Number.isFinite(price) || price <= 0) {
      resetTitle();
      return;
    }
    publishActiveQuote(price, prevClose, { src: "daily", force });
  }

  function refreshTitle(force = false) {
    refreshActiveQuoteFromBars(force);
  }

  function rebuildTimeframe() {
    if (batchRebuildTimer) { clearTimeout(batchRebuildTimer); batchRebuildTimer = null; }
    indicatorsDirty = false;
    const prevN = N;
    const prevFirstTs = prevN > 0 ? DATA[0][8] : null;
    const wasPinnedRight = prevN > 0 && viewEnd >= prevN - 0.5;

    setActiveData(timeframe);
    if (projPop && !projPop.hidden) syncProjUi(false);
    MIN_BARS = Math.max(1, Math.min(TF_META[timeframe].minBars, N || 1));
    recomputeMas();
    recomputeVolMa();
    recomputeMacd();
    recomputeSignals();
    if (timeframe === "1D" && signalMode !== "off") syncButtons();

    if (N === 0) {
      hoverIdx = null;
      scheduleDraw();
      return;
    }

    if (prevN === 0) {
      const target = pendingZoomSpan || preferredBarsFor(timeframe);
      showLastBars(target);
      if (
        N >= target ||
        (isHourly(timeframe)
          ? (hourlyExhausted || (hourlyEarliestTs !== null && hourlyEarliestTs <= hourlyEarliestBound()))
          : dailyFullyLoaded)
      ) {
        pendingZoomSpan = null;
      }
      if (pendingFocusNote && typeof focusPendingNote === "function") focusPendingNote();
      return;
    }

    let prepended = 0;
    if (prevFirstTs !== null) {
      const idx = findTsIndex(prevFirstTs);
      prepended = DATA[idx][8] >= prevFirstTs ? idx : N;
    }
    const appended = N - prevN - prepended;

    if (pendingZoomSpan !== null) {
      const targetSpan = Math.min(maxViewSpan(), pendingZoomSpan);
      if (wasPinnedRight) {
        const count = Math.max(MIN_BARS, Math.min(N, pendingZoomSpan));
        viewStart = Math.max(0, N - count);
        viewEnd = N + Math.max(0.5, count * 0.015);
      } else {
        const shiftedEnd = viewEnd + prepended + Math.max(0, appended);
        [viewStart, viewEnd] = clampView(shiftedEnd - targetSpan, shiftedEnd);
      }
      if (
        N >= pendingZoomSpan ||
        (isHourly(timeframe)
          ? (hourlyExhausted || (hourlyEarliestTs !== null && hourlyEarliestTs <= hourlyEarliestBound()))
          : dailyFullyLoaded)
      ) {
        pendingZoomSpan = null;
      }
    } else {
      if (prepended !== 0) {
        viewStart += prepended;
        viewEnd += prepended;
        if (isDragging) {
          dragOrigStart += prepended;
          dragOrigEnd += prepended;
        }
        if (hoverIdx !== null) hoverIdx += prepended;
      }
      if (appended > 0 && wasPinnedRight) {
        viewStart += appended;
        viewEnd += appended;
      }
      [viewStart, viewEnd] = clampView(viewStart, viewEnd);
    }

    if (hoverIdx !== null && hoverIdx >= N) hoverIdx = N - 1;
    if (pendingFocusNote && typeof focusPendingNote === "function") focusPendingNote();
    scheduleDraw();
  }

  function ensureDailyIndex() {
    if (!activeState || !activeState.dailyIndexDirty) return;
    dailyIndex.clear();
    for (let i = 0; i < DAILY.length; i++) dailyIndex.set(DAILY[i][0], i);
    activeState.dailyIndexDirty = false;
  }

  function ensureHourlyIndex() {
    if (!activeState || !activeState.hourlyIndexDirty) return;
    hourlyIndex.clear();
    for (let i = 0; i < HOURLY.length; i++) hourlyIndex.set(HOURLY[i][0], i);
    activeState.hourlyIndexDirty = false;
  }

  function dedupSortedByKey(rows, cmp) {
    if (rows.length <= 1) return rows.slice();
    const sorted = rows.slice().sort(cmp);
    const out = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i][0] === out[out.length - 1][0]) out[out.length - 1] = sorted[i];
      else out.push(sorted[i]);
    }
    return out;
  }

  function upsertDailyCandles(newRows, rebuild = true, persist = true) {
    if (!newRows.length) return 0;
    const cmp = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    let added = 0;
    if (DAILY.length === 0) {
      DAILY = dedupSortedByKey(newRows, cmp);
      if (activeState) { activeState.daily = DAILY; activeState.dailyIndexDirty = true; }
      added = DAILY.length;
    } else {
      let minK = newRows[0][0], maxK = newRows[0][0];
      for (let i = 1; i < newRows.length; i++) {
        const k = newRows[i][0];
        if (k < minK) minK = k;
        if (k > maxK) maxK = k;
      }
      if (maxK < DAILY[0][0]) {
        const prep = dedupSortedByKey(newRows, cmp);
        DAILY = prep.concat(DAILY);
        if (activeState) { activeState.daily = DAILY; activeState.dailyIndexDirty = true; }
        added = prep.length;
      } else if (minK > DAILY[DAILY.length - 1][0]) {
        const app = dedupSortedByKey(newRows, cmp);
        const startI = DAILY.length;
        for (let i = 0; i < app.length; i++) {
          DAILY.push(app[i]);
          if (activeState && !activeState.dailyIndexDirty) dailyIndex.set(app[i][0], startI + i);
        }
        added = app.length;
      } else {
        ensureDailyIndex();
        let needsSort = false;
        for (const row of newRows) {
          const idx = dailyIndex.get(row[0]);
          if (idx !== undefined) {
            DAILY[idx] = row;
          } else {
            if (DAILY.length > 0 && row[0] < DAILY[DAILY.length - 1][0]) needsSort = true;
            dailyIndex.set(row[0], DAILY.length);
            DAILY.push(row);
            added++;
          }
        }
        if (needsSort) {
          DAILY.sort(cmp);
          if (activeState) activeState.dailyIndexDirty = true;
        }
      }
    }

    if (activeState) {
      activeState.daily = DAILY;
      activeState.dailyVer++;
      if (persist && isSpotSymbol(activeSymbol)) scheduleIdbSave("daily", activeSymbol.id);
    }
    if (!isHourly(timeframe)) {
      if (rebuild) rebuildTimeframe();
      else scheduleBatchedRebuild();
    } else if (isDivAdjustActive() && HOURLY.length > 0 && activeState) {
      const prevTblVer = activeState.divTable ? activeState.divTable.ver : 0;
      const nextTbl = getDivFactorTable();
      if (nextTbl && nextTbl.ver !== prevTblVer) {
        if (rebuild) rebuildTimeframe();
        else scheduleBatchedRebuild();
      }
    }
    return added;
  }

  function upsertHourlyCandles(newRows, rebuild = true, persist = true) {
    if (!newRows.length) {
      if (isHourly(timeframe) && rebuild) scheduleDraw();
      return 0;
    }
    const cmp = (a, b) => a[0] - b[0];
    let added = 0;
    if (HOURLY.length === 0) {
      HOURLY = dedupSortedByKey(newRows, cmp);
      if (activeState) { activeState.hourly = HOURLY; activeState.hourlyIndexDirty = true; }
      added = HOURLY.length;
    } else {
      let minK = newRows[0][0], maxK = newRows[0][0];
      for (let i = 1; i < newRows.length; i++) {
        const k = newRows[i][0];
        if (k < minK) minK = k;
        if (k > maxK) maxK = k;
      }
      if (maxK < HOURLY[0][0]) {
        const prep = dedupSortedByKey(newRows, cmp);
        HOURLY = prep.concat(HOURLY);
        if (activeState) { activeState.hourly = HOURLY; activeState.hourlyIndexDirty = true; }
        added = prep.length;
      } else if (minK > HOURLY[HOURLY.length - 1][0]) {
        const app = dedupSortedByKey(newRows, cmp);
        const startI = HOURLY.length;
        for (let i = 0; i < app.length; i++) {
          HOURLY.push(app[i]);
          if (activeState && !activeState.hourlyIndexDirty) hourlyIndex.set(app[i][0], startI + i);
        }
        added = app.length;
      } else {
        ensureHourlyIndex();
        let needsSort = false;
        for (const row of newRows) {
          const idx = hourlyIndex.get(row[0]);
          if (idx !== undefined) {
            HOURLY[idx] = row;
          } else {
            if (HOURLY.length > 0 && row[0] < HOURLY[HOURLY.length - 1][0]) needsSort = true;
            hourlyIndex.set(row[0], HOURLY.length);
            HOURLY.push(row);
            added++;
          }
        }
        if (needsSort) {
          HOURLY.sort(cmp);
          if (activeState) activeState.hourlyIndexDirty = true;
        }
      }
    }

    if (activeState) {
      activeState.hourly = HOURLY;
      activeState.hourlyVer++;
      if (persist && isSpotSymbol(activeSymbol)) scheduleIdbSave("hourly", activeSymbol.id);
    }
    if (isHourly(timeframe)) {
      if (rebuild) rebuildTimeframe();
      else scheduleBatchedRebuild();
    }
    return added;
  }

  async function fetchWithTimeout(url, opts = {}, timeoutMs = SPOT_FETCH_TIMEOUT_MS) {
    const ctrl = new AbortController();
    const extSig = opts && opts.signal;
    if (extSig && extSig.aborted) {
      ctrl.abort();
      return fetch(url, { ...opts, signal: ctrl.signal });
    }
    const onExtAbort = () => ctrl.abort();
    if (extSig) extSig.addEventListener("abort", onExtAbort, { once: true });
    const tm = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...opts, signal: ctrl.signal });
    } finally {
      clearTimeout(tm);
      if (extSig) extSig.removeEventListener("abort", onExtAbort);
    }
  }

  function setActiveSpotSource(src) {
    const next = SPOT_SOURCE_LABEL[src] ? src : "coinbase";
    if (activeSpotSource === next) return;
    activeSpotSource = next;
    if (isCoinbaseSymbol()) updateTzMeta();
  }

  function isCoinbasePreferred(forWs = false) {
    if (cbHealth.state === "down") return false;
    if (forWs && cbWsDownUntil > Date.now()) return false;
    return true;
  }

  function scheduleCbRecoveryProbe(delayMs = CB_RECOVERY_PROBE_MS) {
    bgClearTimeout(cbRecoveryTimer);
    cbRecoveryTimer = null;
    if (cbHealth.state !== "down" && cbWsDownUntil <= Date.now()) return;
    if (!navigator.onLine) return;
    cbRecoveryTimer = bgSetTimeout(async () => {
      cbRecoveryTimer = null;
      if (!navigator.onLine) return;
      if (cbHealth.state === "down") {
        const up = await probeCoinbaseHealth(true);
        if (!up && cbHealth.state === "down") scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
      } else if (cbWsDownUntil > 0 && Date.now() >= cbWsDownUntil) {
        cbWsDownUntil = 0;
        cbWsFailCount = 0;
        if (_onCoinbaseStatusChange) _onCoinbaseStatusChange("up");
      } else if (cbWsDownUntil > Date.now()) {
        scheduleCbRecoveryProbe(Math.max(2000, cbWsDownUntil - Date.now() + 200));
      }
    }, Math.max(2000, delayMs));
  }

  function markCoinbaseDown(reason = "unavailable") {
    const wasDown = cbHealth.state === "down";
    cbHealth.state = "down";
    cbHealth.checkedAt = Date.now();
    if (!cbHealth.downSince) cbHealth.downSince = cbHealth.checkedAt;
    cbHealth.reason = reason;
    scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
    if (isCoinbaseSymbol()) updateTzMeta();
    if (!wasDown && _onCoinbaseStatusChange) _onCoinbaseStatusChange("down", reason);
  }

  function markCoinbaseUp() {
    const wasDown = cbHealth.state === "down";
    cbHealth.state = "up";
    cbHealth.checkedAt = Date.now();
    cbHealth.downSince = 0;
    cbHealth.reason = "";
    if (cbWsDownUntil <= Date.now()) {
      bgClearTimeout(cbRecoveryTimer);
      cbRecoveryTimer = null;
    }
    if (wasDown) {
      cbWsFailCount = 0;
      cbWsDownUntil = 0;
      if (_onCoinbaseStatusChange) _onCoinbaseStatusChange("up");
    }
  }

  function probeCoinbaseHealth(force = false) {
    if (!navigator.onLine) return Promise.resolve(false);
    const now = Date.now();
    if (!force && cbHealth.state !== "unknown") {
      const ttl = cbHealth.state === "up" ? CB_HEALTH_UP_TTL_MS : CB_HEALTH_DOWN_TTL_MS;
      if (now - cbHealth.checkedAt < ttl) return Promise.resolve(cbHealth.state === "up");
    }
    if (cbHealth.inFlight) return cbHealth.inFlight;
    const task = (async () => {
      try {
        const resp = await fetchWithTimeout(`${CB_API}/products/BTC-USD/ticker`, { cache: "no-store" }, 6000);
        if (!resp.ok) {
          markCoinbaseDown(`HTTP ${resp.status}`);
          return false;
        }
        const d = await resp.json();
        const px = Number(d && d.price);
        const tMs = d && d.time ? Date.parse(d.time) : NaN;
        if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(tMs)) {
          markCoinbaseDown("invalid ticker");
          return false;
        }
        const ageMs = Date.now() - tMs;
        if (ageMs > CB_STALE_TRADE_MS) {
          const mins = Math.max(1, Math.round(ageMs / 60000));
          markCoinbaseDown(`feed stale ${mins}m`);
          return false;
        }
        markCoinbaseUp();
        return true;
      } catch (_) {
        markCoinbaseDown("unreachable");
        return false;
      }
    })();
    cbHealth.inFlight = task;
    task.finally(() => { if (cbHealth.inFlight === task) cbHealth.inFlight = null; });
    return task;
  }

  async function fetchCoinbaseCandlesRaw(productId, granularity, startTs, endTs, signal) {
    const url =
      `${candlesUrl(productId)}?granularity=${granularity}` +
      `&start=${encodeURIComponent(isoFromTs(startTs))}` +
      `&end=${encodeURIComponent(isoFromTs(endTs))}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const resp = await fetchWithTimeout(url, { signal }, SPOT_FETCH_TIMEOUT_MS);
      if (resp.ok) {
        const payload = await resp.json();
        if (!Array.isArray(payload)) throw new Error("Unexpected candle payload");
        return payload;
      }
      const retryable = resp.status === 429 || resp.status >= 500;
      if (!retryable || attempt === 2) {
        const err = new Error(`HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      const retryAfter = Number(resp.headers.get("Retry-After"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(3000, retryAfter * 1000) : 400);
    }
    return [];
  }

  async function fetchKrakenCandles(productId, granularity, startTs, endTs, signal) {
    if (krakenMissing.has(productId)) return null;
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (endTs < nowSec - 700 * granularity) return null;
    const pair = productId.replace("-", "");
    const interval = granularity === DAY_SEC ? 1440 : 60;
    const since = Math.max(0, startTs - granularity);
    try {
      const resp = await fetchWithTimeout(
        `${KRAKEN_API}/OHLC?pair=${encodeURIComponent(pair)}&interval=${interval}&since=${since}`,
        { signal },
        SPOT_FETCH_TIMEOUT_MS
      );
      if (!resp.ok) return null;
      const json = await resp.json();
      if (Array.isArray(json && json.error) && json.error.length > 0) {
        if (json.error.some((e) => /Unknown asset pair/i.test(String(e)))) krakenMissing.add(productId);
        return null;
      }
      const res = json && json.result;
      const rk = res ? Object.keys(res).find((k) => k !== "last") : null;
      const list = rk && Array.isArray(res[rk]) ? res[rk] : null;
      if (!list) return null;
      const rows = [];
      for (const item of list) {
        if (!Array.isArray(item) || item.length < 7) continue;
        const ts = Number(item[0]);
        if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
        rows.push([ts, Number(item[3]), Number(item[2]), Number(item[1]), Number(item[4]), Number(item[6])]);
      }
      return { rows, source: "kraken" };
    } catch (e) {
      if (signal && signal.aborted) throw e;
      return null;
    }
  }

  async function fetchBitstampCandles(productId, granularity, startTs, endTs, signal) {
    if (bitstampMissing.has(productId)) return null;
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const pair = productId.replace("-", "").toLowerCase();
    const limit = Math.min(1000, Math.max(2, Math.ceil((endTs - startTs) / granularity) + 2));
    const endParam = endTs + granularity;
    try {
      const resp = await fetchWithTimeout(
        `${BITSTAMP_OHLC_API}/${encodeURIComponent(pair)}/?step=${granularity}&limit=${limit}&start=${startTs}&end=${endParam}`,
        { signal },
        SPOT_FETCH_TIMEOUT_MS
      );
      if (resp.status === 404 || resp.status === 400) {
        bitstampMissing.add(productId);
        return null;
      }
      if (!resp.ok) return null;
      const json = await resp.json();
      const ohlc = json && json.data && Array.isArray(json.data.ohlc) ? json.data.ohlc : null;
      if (!ohlc) return null;
      const rows = [];
      for (const item of ohlc) {
        const ts = Number(item && item.timestamp);
        if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
        rows.push([ts, Number(item.low), Number(item.high), Number(item.open), Number(item.close), Number(item.volume)]);
      }
      return { rows, source: "bitstamp" };
    } catch (e) {
      if (signal && signal.aborted) throw e;
      return null;
    }
  }

  async function fetchBinanceUsCandles(productId, granularity, startTs, endTs, signal) {
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const cached = binanceUsPairCache.get(productId);
    if (cached === null) return null;
    const base = productId.split("-")[0];
    const candidates = cached ? [cached] : [`${base}USD`, `${base}USDT`];
    const interval = granularity === DAY_SEC ? "1d" : "1h";
    const startMs = startTs * 1000;
    const endMs = (endTs + granularity - 1) * 1000;
    let invalidCount = 0;
    for (const sym of candidates) {
      try {
        const resp = await fetchWithTimeout(
          `${BINANCE_US_API}/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&startTime=${startMs}&endTime=${endMs}&limit=1000`,
          { signal },
          SPOT_FETCH_TIMEOUT_MS
        );
        if (resp.status === 400) {
          invalidCount++;
          continue;
        }
        if (!resp.ok) return null;
        const list = await resp.json();
        if (!Array.isArray(list)) return null;
        binanceUsPairCache.set(productId, sym);
        const rows = [];
        for (const item of list) {
          if (!Array.isArray(item) || item.length < 6) continue;
          const ts = Math.floor(Number(item[0]) / 1000);
          if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
          rows.push([ts, Number(item[3]), Number(item[2]), Number(item[1]), Number(item[4]), Number(item[5])]);
        }
        return { rows, source: "binanceus" };
      } catch (e) {
        if (signal && signal.aborted) throw e;
        return null;
      }
    }
    if (!cached && invalidCount === candidates.length) binanceUsPairCache.set(productId, null);
    return null;
  }

  async function fetchCoinbaseCandles(productId, granularity, startTs, endTs, signal, opts = null) {
    const nowSec = Math.floor(Date.now() / 1000);
    const isRecent = opts && opts.isTip !== undefined ? opts.isTip : (endTs >= nowSec - 2 * DAY_SEC);
    const forActiveTip = Boolean(opts && opts.forActiveTip);
    if (isRecent && cbHealth.state === "unknown") {
      await probeCoinbaseHealth(false);
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
    const skipCbPrimary = isRecent && cbHealth.state === "down";
    let cbErr = null;
    if (!skipCbPrimary) {
      try {
        const payload = await fetchCoinbaseCandlesRaw(productId, granularity, startTs, endTs, signal);
        if (forActiveTip) setActiveSpotSource("coinbase");
        return payload;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        cbErr = e;
        if (!e || e.status !== 404) probeCoinbaseHealth(true);
      }
    }

    let emptyResult = null;
    for (const fn of [fetchKrakenCandles, fetchBitstampCandles, fetchBinanceUsCandles]) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      const res = await fn(productId, granularity, startTs, endTs, signal);
      if (!res) continue;
      if (res.rows.length > 0) {
        if (forActiveTip) setActiveSpotSource(res.source);
        return res.rows;
      }
      if (!emptyResult) emptyResult = res;
    }

    if (emptyResult) {
      if (forActiveTip && !skipCbPrimary) setActiveSpotSource(emptyResult.source);
      return [];
    }

    // Rare Coinbase-only token while Coinbase live feed is stale: try Coinbase raw as last resort
    if (skipCbPrimary) {
      try {
        const payload = await fetchCoinbaseCandlesRaw(productId, granularity, startTs, endTs, signal);
        if (forActiveTip) setActiveSpotSource("coinbase");
        return payload;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        cbErr = e;
      }
    }
    throw cbErr || new Error("All crypto candle providers unavailable");
  }

  async function fetchSpotTickerStats(productId) {
    if (isCoinbasePreferred(false)) {
      try {
        const r = await fetchWithTimeout(`${CB_API}/products/${encodeURIComponent(productId)}/stats`, {}, 5000);
        if (r.ok) {
          const d = await r.json();
          const px = Number(d.last), op = Number(d.open);
          if (Number.isFinite(px) && px > 0) return { px, op, source: "coinbase" };
        } else if (r.status === 429 || r.status >= 500) {
          probeCoinbaseHealth(true);
        }
      } catch (_) {
        probeCoinbaseHealth(true);
      }
    }
    if (!krakenMissing.has(productId)) {
      try {
        const pair = productId.replace("-", "");
        const r = await fetchWithTimeout(`${KRAKEN_API}/Ticker?pair=${encodeURIComponent(pair)}`, {}, 5000);
        if (r.ok) {
          const j = await r.json();
          if (Array.isArray(j && j.error) && j.error.some((e) => /Unknown asset pair/i.test(String(e)))) {
            krakenMissing.add(productId);
          } else {
            const rk = j && j.result ? Object.keys(j.result)[0] : null;
            const t = rk ? j.result[rk] : null;
            const px = Number(t && t.c && t.c[0]), op = Number(t && t.o);
            if (Number.isFinite(px) && px > 0) return { px, op, source: "kraken" };
          }
        }
      } catch (_) {}
    }
    const cachedBu = binanceUsPairCache.get(productId);
    if (cachedBu !== null) {
      const base = productId.split("-")[0];
      const cands = cachedBu ? [cachedBu] : [`${base}USD`, `${base}USDT`];
      let inv = 0;
      for (const sym of cands) {
        try {
          const r = await fetchWithTimeout(`${BINANCE_US_API}/ticker/24hr?symbol=${encodeURIComponent(sym)}`, {}, 5000);
          if (r.status === 400) { inv++; continue; }
          if (r.ok) {
            const d = await r.json();
            const px = Number(d && d.lastPrice), op = Number(d && d.openPrice);
            if (Number.isFinite(px) && px > 0) {
              binanceUsPairCache.set(productId, sym);
              return { px, op, source: "binanceus" };
            }
          }
        } catch (_) { break; }
      }
      if (!cachedBu && inv === cands.length) binanceUsPairCache.set(productId, null);
    }
    if (!bitstampMissing.has(productId)) {
      const res = await fetchBitstampCandles(productId, DAY_SEC, tsFromDateIso(addDaysIso(utcTodayIso(), -1)), tsFromDateIso(utcTodayIso()));
      if (res && res.rows.length) {
        const last = res.rows[res.rows.length - 1];
        if (Number.isFinite(last[4]) && last[4] > 0) return { px: last[4], op: last[3], source: "bitstamp" };
      }
    }
    return null;
  }

  function parseDailyPayload(payload, today) {
    const out = [];
    for (const item of payload) {
      if (!Array.isArray(item) || item.length < 6) continue;
      const [ts, low, high, open, close, volume] = item;
      if (!Number.isInteger(ts) || ts % DAY_SEC !== 0) continue;
      const dateIso = new Date(ts * 1000).toISOString().slice(0, 10);
      if (dateIso > today) continue;
      const o = Number(open), h = Number(high), l = Number(low), c = Number(close), v = Number(volume);
      if (![o, h, l, c, v].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      out.push([dateIso, o, h, l, c, Math.max(0, v)]);
    }
    return out;
  }

  function cancelDailyFetch() {
    if (dailyAbort) {
      dailyAbort.abort();
      dailyAbort = null;
    }
    dailyLoadPromise = null;
    dailyProgress = "";
  }

  // --- CNBC market-data provider (US stocks, ETFs & indices; CORS=*) ---
  function formatCnbcTs(tsSec, utc = true) {
    const dt = new Date(tsSec * 1000);
    const y = utc ? dt.getUTCFullYear() : dt.getFullYear();
    const m = (utc ? dt.getUTCMonth() : dt.getMonth()) + 1;
    const d = utc ? dt.getUTCDate() : dt.getDate();
    const H = utc ? dt.getUTCHours() : dt.getHours();
    const M = utc ? dt.getUTCMinutes() : dt.getMinutes();
    const S = utc ? dt.getUTCSeconds() : dt.getSeconds();
    return `${y}${pad2(m)}${pad2(d)}${pad2(H)}${pad2(M)}${pad2(S)}`;
  }

  function parseCnbcNum(v) {
    if (v === null || v === undefined || v === "") return NaN;
    return Number(String(v).replace(/,/g, ""));
  }

  let _usEtFmt = null;
  function getUsEtClock(nowMs = Date.now()) {
    try {
      if (!_usEtFmt) {
        _usEtFmt = new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          weekday: "short",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        });
      }
      const parts = _usEtFmt.formatToParts(new Date(nowMs));
      let wd = "", y = "", m = "", d = "", hh = 0, mi = 0;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.type === "weekday") wd = p.value;
        else if (p.type === "year") y = p.value;
        else if (p.type === "month") m = p.value;
        else if (p.type === "day") d = p.value;
        else if (p.type === "hour") hh = Number(p.value) % 24;
        else if (p.type === "minute") mi = Number(p.value);
      }
      return {
        isWeekday: wd !== "Sat" && wd !== "Sun",
        mins: hh * 60 + mi,
        dateIso: `${y}-${m}-${d}`,
      };
    } catch (_) {
      return null;
    }
  }

  function isRegularMktStatus(status) {
    const s = String(status || "").toUpperCase();
    return s === "REG_MKT" || s === "REGULAR" || s === "OPEN" || s === "INTRADAY";
  }

  function visibleWlExt(sym, q) {
    const ext = q && q.ext;
    if (!ext) return null;
    const st = String((q && q.status) || "").toUpperCase();
    if (isRegularMktStatus(st)) return null;
    if (sym && sym.market === "us") {
      const us = getUsEtClock();
      if (us && us.isWeekday) {
        if (us.mins >= 9 * 60 + 30 && us.mins < 16 * 60) {
          // Suppress PM/AH during normal US regular open hours (09:30–16:00 ET).
          // Allow genuine early-close half-day AH (13:00–16:00 ET) only when CNBC
          // explicitly reports POST_MKT with a newer same-day extended quote.
          const halfDayAh = us.mins >= 13 * 60 && st === "POST_MKT" && ext.tag === "AH" &&
            Number.isFinite(ext.tsMs) && Number.isFinite(ext.regTsMs) && ext.tsMs > ext.regTsMs &&
            ext.dateIso === us.dateIso;
          if (!halfDayAh) return null;
        }
        // Drop stale same-day pre-market quote once regular session has closed (>= 16:00 ET).
        if (us.mins >= 16 * 60 && ext.tag === "PM" && ext.dateIso === us.dateIso) return null;
      }
    }
    return ext;
  }

  function parseCnbcQuote(fq) {
    if (!fq || Number(fq.code) !== 0) return null;
    const px = parseCnbcNum(fq.last);
    if (!Number.isFinite(px) || px <= 0) return null;
    const pc = parseCnbcNum(fq.previous_day_closing);
    const pctStr = parseCnbcNum(String(fq.change_pct || "").replace("%", ""));
    const chgPct = Number.isFinite(pctStr) ? pctStr : (Number.isFinite(pc) && pc > 0 ? ((px - pc) / pc) * 100 : NaN);
    const status = String(fq.curmktstatus || "").toUpperCase();
    const eq = fq.ExtendedMktQuote;
    let ext = null;
    if (eq && !isRegularMktStatus(status)) {
      const ePx = parseCnbcNum(eq.last);
      const ePctRaw = parseCnbcNum(String(eq.change_pct || "").replace("%", ""));
      const ePct = Number.isFinite(ePctRaw) ? ePctRaw : (Number.isFinite(ePx) ? ((ePx - px) / px) * 100 : NaN);
      const eType = String(eq.type || status).toUpperCase();
      if (Number.isFinite(ePx) && ePx > 0 && Number.isFinite(ePct) && (eType === "POST_MKT" || eType === "PRE_MKT")) {
        const regTsMs = Date.parse(fq.last_time || "");
        const tsMs = Date.parse(eq.last_time || "");
        ext = {
          tag: eType === "PRE_MKT" ? "PM" : "AH",
          px: ePx,
          chgPct: ePct,
          chg: String(eq.change || ""),
          when: String(eq.last_timedate || ""),
          tsMs: Number.isFinite(tsMs) ? tsMs : NaN,
          regTsMs: Number.isFinite(regTsMs) ? regTsMs : NaN,
          dateIso: String(eq.last_time || "").slice(0, 10),
        };
      }
    }
    return { fq, px, pc, chgPct, status, ext };
  }

  function normalizeDividends(raw) {
    if (!Array.isArray(raw)) return [];
    const byDate = new Map();
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!Array.isArray(item) || item.length < 2) continue;
      const d = String(item[0] || "").slice(0, 10);
      const amt = Number(item[1]);
      const sf = item.length >= 3 ? Number(item[2]) : 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const validSf = Number.isFinite(sf) && sf > 0 && sf < 1;
      const validAmt = Number.isFinite(amt) && amt > 0;
      if (!validAmt && !validSf) continue;
      const prev = byDate.get(d);
      if (!prev) {
        byDate.set(d, [d, validAmt ? amt : 0, validSf ? sf : 0]);
      } else {
        if (validAmt) prev[1] += amt;
        if (validSf) prev[2] = prev[2] > 0 && prev[2] < 1 ? prev[2] * sf : sf;
      }
    }
    return Array.from(byDate.values()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  function dividendsEqual(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const sfA = a[i].length >= 3 ? Number(a[i][2]) || 0 : 0;
      const sfB = b[i].length >= 3 ? Number(b[i][2]) || 0 : 0;
      if (a[i][0] !== b[i][0] || Math.abs(a[i][1] - b[i][1]) > 1e-8 || Math.abs(sfA - sfB) > 1e-9) return false;
    }
    return true;
  }

  function hasMaturedPendingDiv(divs, cutoffDate) {
    if (!Array.isArray(divs) || !divs.length || !cutoffDate) return false;
    for (let i = divs.length - 1; i >= 0; i--) {
      const d = divs[i][0];
      if (d > cutoffDate) continue;
      const sf = divs[i].length >= 3 ? Number(divs[i][2]) || 0 : 0;
      if (sf === 0) return true;
      break;
    }
    return false;
  }

  function isDivRecordFresh(savedMs, savedDate, cacheVer, divs, source, cutoffDate) {
    if (cacheVer !== DIV_CACHE_VERSION) return false;
    if (!savedMs || (Date.now() - savedMs) >= DIV_CACHE_TTL_MS) return false;
    if (savedDate !== utcTodayIso()) return false;
    if (source === "eastmoney" && hasMaturedPendingDiv(divs, cutoffDate)) return false;
    return true;
  }

  let _divFxCache = { ms: 0, usdHkd: 7.8, cnyHkd: 1.08 };
  let _divFxPromise = null;
  async function getDivFxRates() {
    if (Date.now() - _divFxCache.ms < DIV_CACHE_TTL_MS) return _divFxCache;
    if (_divFxPromise) return _divFxPromise;
    _divFxPromise = (async () => {
      try {
        const resp = await fetch(`${CNBC_QUOTE_API}?symbols=HKD=|CNY=&output=json`, { cache: "no-store" });
        if (resp.ok) {
          const j = await resp.json();
          const list = j && j.FormattedQuoteResult && j.FormattedQuoteResult.FormattedQuote;
          const arr = Array.isArray(list) ? list : (list ? [list] : []);
          let usdHkd = _divFxCache.usdHkd;
          let usdCny = NaN;
          for (const q of arr) {
            const sym = String(q && q.symbol || "").toUpperCase();
            const px = parseCnbcNum(q && q.last);
            if (sym === "HKD=" && Number.isFinite(px) && px > 5 && px < 10) usdHkd = px;
            if (sym === "CNY=" && Number.isFinite(px) && px > 4 && px < 12) usdCny = px;
          }
          const cnyHkd = Number.isFinite(usdCny) && usdCny > 0 ? usdHkd / usdCny : _divFxCache.cnyHkd;
          _divFxCache = { ms: Date.now(), usdHkd, cnyHkd };
        }
      } catch (_) {
        _divFxCache.ms = Date.now() - (DIV_CACHE_TTL_MS - 30 * 60 * 1000);
      } finally {
        _divFxPromise = null;
      }
      return _divFxCache;
    })();
    return _divFxPromise;
  }

  async function convertDivCurrency(amt, fromCur, toCur) {
    if (!Number.isFinite(amt) || amt <= 0) return null;
    const f = String(fromCur || "").toUpperCase();
    const t = String(toCur || "").toUpperCase();
    if (!f || !t || f === t) return amt;
    const fx = await getDivFxRates();
    if (f === "USD" && t === "HKD") return amt * fx.usdHkd;
    if (f === "CNY" && t === "HKD") return amt * fx.cnyHkd;
    if (f === "RMB" && t === "HKD") return amt * fx.cnyHkd;
    if (f === "HKD" && (t === "CNY" || t === "RMB")) return amt / fx.cnyHkd;
    if (f === "USD" && (t === "CNY" || t === "RMB")) return amt * (fx.usdHkd / fx.cnyHkd);
    if (f === "HKD" && t === "USD") return amt / fx.usdHkd;
    return null;
  }

  async function fetchEmReport(reportName, columns, filterExpr, sortCol) {
    const all = [];
    for (let page = 1; page <= 5; page++) {
      const params = new URLSearchParams({
        reportName,
        columns,
        filter: filterExpr,
        pageSize: "500",
        pageNumber: String(page),
        sortColumns: sortCol,
        sortTypes: "-1",
        source: "SECURITIES",
        client: "PC",
      });
      const resp = await fetch(`${EM_DATACENTER_API}?${params.toString()}`, { cache: "no-store" });
      if (!resp.ok) throw new Error(`EM HTTP ${resp.status}`);
      const j = await resp.json();
      if (!j || typeof j !== "object") throw new Error("EM bad JSON");
      if (j.code === 9201 || !j.result || !Array.isArray(j.result.data)) return all;
      for (const row of j.result.data) all.push(row);
      const pages = Number(j.result.pages) || 1;
      if (page >= pages || j.result.data.length < 500) break;
    }
    return all;
  }

  function parseEmUsPlan(plan) {
    const s = String(plan || "");
    if (!s) return null;
    const m = s.match(/\u6bcf\s*(\d+(?:\.\d+)?)\s*[\u80a1\u4efd][^\u6d3e]*\u6d3e\s*(\d+(?:\.\d+)?|\d+\.)\s*(\u7f8e\u5143|\u6e2f\u5143|\u6e2f\u5e01|\u4eba\u6c11\u5e01|\u6b27\u5143|\u82f1\u9551|\u65e5\u5143)?/);
    if (!m) return null;
    const denom = parseFloat(m[1]);
    const num = parseFloat(m[2]);
    const cur = m[3] || "\u7f8e\u5143";
    if (!(denom > 0) || !(num > 0) || cur !== "\u7f8e\u5143") return null;
    return num / denom;
  }

  async function parseEmHkPlan(plan, targetCur) {
    const s = String(plan || "");
    if (!s || s.includes("\u7279\u6b8a\u8bf4\u660e") || s.includes("\u4e0d\u6d3e") || s.includes("\u4e0d\u5206\u914d") || !s.includes("\u6d3e")) return null;
    const dm = s.match(/\u6bcf\s*(\d+(?:\.\d+)?)\s*[\u80a1\u4efd]/);
    const denom = dm && parseFloat(dm[1]) > 0 ? parseFloat(dm[1]) : 1;
    const sumMatches = (re) => {
      let tot = 0, m;
      while ((m = re.exec(s)) !== null) {
        const v = parseFloat(m[1] || m[2]);
        if (Number.isFinite(v) && v > 0) tot += v;
      }
      return tot;
    };
    const hkd = sumMatches(/(?:(?:\u6e2f\u5e01|\u6e2f\u5143)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:\u6e2f\u5e01|\u6e2f\u5143))/g);
    const cny = sumMatches(/(?:\u4eba\u6c11\u5e01\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*\u4eba\u6c11\u5e01)/g);
    const usd = sumMatches(/(?:\u7f8e\u5143\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*\u7f8e\u5143)/g);
    const tc = (targetCur || "HKD").toUpperCase();
    if (tc === "HKD") {
      if (hkd > 0) return hkd / denom;
      if (usd > 0) return convertDivCurrency(usd / denom, "USD", "HKD");
      if (cny > 0) return convertDivCurrency(cny / denom, "CNY", "HKD");
      return null;
    }
    if (tc === "CNY") {
      if (cny > 0) return cny / denom;
      if (hkd > 0) return convertDivCurrency(hkd / denom, "HKD", "CNY");
      if (usd > 0) return convertDivCurrency(usd / denom, "USD", "CNY");
      return null;
    }
    if (tc === "USD") {
      if (usd > 0) return usd / denom;
      if (hkd > 0) return convertDivCurrency(hkd / denom, "HKD", "USD");
      return null;
    }
    return null;
  }

  async function fetchEastmoneyRawDividends(sym) {
    const byDate = new Map();
    const add = (dd, amt) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dd) || !Number.isFinite(amt) || amt <= 0) return;
      byDate.set(dd, (byDate.get(dd) || 0) + amt);
    };
    if (sym.market === "us") {
      const emCode = String(sym.ticker || "").replace(/\./g, "_").replace(/"/g, "");
      if (!emCode) return [];
      const rows = await fetchEmReport(
        "RPT_USF10_INFO_DIVIDEND",
        "EX_DIVIDEND_DATE,ASSIGN_TYPE,PLAN_EXPLAIN",
        `(SECURITY_CODE="${emCode}")`,
        "EX_DIVIDEND_DATE"
      );
      for (const r of rows) {
        const dd = String(r && r.EX_DIVIDEND_DATE || "").slice(0, 10);
        const at = String(r && r.ASSIGN_TYPE || "").toLowerCase();
        if (at && !at.includes("cash")) continue;
        const amt = parseEmUsPlan(r && r.PLAN_EXPLAIN);
        if (amt !== null) add(dd, amt);
      }
    } else if (sym.market === "hk") {
      const code5 = String(sym.code || "").replace(/\D/g, "").padStart(5, "0");
      if (!code5 || code5 === "00000") return [];
      const cur = sym.currency || "HKD";
      const likelyEtf = /^(028|030|031|034|090|091|098|082|083)/.test(code5) || Boolean(sym.etf);
      const parseHkStockRows = async (rows) => {
        for (const r of rows) {
          if (String(r && r.IS_DIVIDEND || "") === "0") continue;
          const prog = String(r && r.ASSIGN_PROGRESS || "");
          if (prog.includes("\u4e0d\u5206\u914d") || prog.includes("\u53d6\u6d88") || prog.includes("\u672a\u901a\u8fc7") || prog.includes("\u5426\u51b3")) continue;
          const dd = String(r && r.EX_DIVIDEND_DATE || "").slice(0, 10);
          const amt = await parseEmHkPlan(r && r.PLAN_EXPLAIN, cur);
          if (amt !== null) add(dd, amt);
        }
      };
      const parseHkFundRows = async (rows) => {
        for (const r of rows) {
          const dd = String(r && r.EXCHANGE_EXDIVIDEND_DATE || "").slice(0, 10);
          const val = Number(r && r.DIVIDEND);
          if (!(val > 0)) continue;
          const amt = await convertDivCurrency(val, r && r.CURRENCY || cur, cur);
          if (amt !== null) add(dd, amt);
        }
      };
      if (likelyEtf) {
        const fRows = await fetchEmReport("RPT_HKF10_FUND_DIVIDEND", "EXCHANGE_EXDIVIDEND_DATE,DIVIDEND,CURRENCY", `(SECURITY_CODE="${code5}")`, "EXCHANGE_EXDIVIDEND_DATE");
        if (fRows.length) await parseHkFundRows(fRows);
        else {
          const sRows = await fetchEmReport("RPT_HKF10_INFO_DIVIDEND", "EX_DIVIDEND_DATE,PLAN_EXPLAIN,ASSIGN_PROGRESS,IS_DIVIDEND", `(SECURITY_CODE="${code5}")`, "EX_DIVIDEND_DATE");
          await parseHkStockRows(sRows);
        }
      } else {
        const sRows = await fetchEmReport("RPT_HKF10_INFO_DIVIDEND", "EX_DIVIDEND_DATE,PLAN_EXPLAIN,ASSIGN_PROGRESS,IS_DIVIDEND", `(SECURITY_CODE="${code5}")`, "EX_DIVIDEND_DATE");
        if (sRows.length) await parseHkStockRows(sRows);
        else {
          const fRows = await fetchEmReport("RPT_HKF10_FUND_DIVIDEND", "EXCHANGE_EXDIVIDEND_DATE,DIVIDEND,CURRENCY", `(SECURITY_CODE="${code5}")`, "EXCHANGE_EXDIVIDEND_DATE");
          await parseHkFundRows(fRows);
        }
      }
    }
    return Array.from(byDate.entries()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  async function fetchDirectDividends(sym, st, force = false) {
    const rawRows = await fetchEastmoneyRawDividends(sym);
    const rawSig = rawRows.length
      ? `${rawRows.length}|${rawRows[0][0]}|${rawRows[rawRows.length - 1][0]}|${rawRows[rawRows.length - 1][1].toFixed(6)}`
      : "0";
    const cutoff = st.daily.length ? st.daily[st.daily.length - 1][0] : utcTodayIso();
    if (
      !force &&
      st.divSource === "eastmoney" &&
      st.divCacheVer === DIV_CACHE_VERSION &&
      st.divRawSig === rawSig &&
      Array.isArray(st.dividends) &&
      !hasMaturedPendingDiv(st.dividends, cutoff)
    ) {
      return { dividends: st.dividends, rawSig, source: "eastmoney", currency: sym.currency || "", tz: exchangeTzFor(sym), unchanged: true };
    }
    if (!rawRows.length) {
      return { dividends: [], rawSig: "0", source: "eastmoney", currency: sym.currency || "", tz: exchangeTzFor(sym) };
    }

    // Reuse already-solved historical stepFactors when only newer dividends were appended.
    const reuse = new Map();
    if (!force && st.divSource === "eastmoney" && st.divCacheVer === DIV_CACHE_VERSION && Array.isArray(st.dividends)) {
      const prevMap = new Map();
      for (const e of st.dividends) {
        if (e.length >= 3 && e[2] > 0 && e[2] < 1) prevMap.set(e[0], e);
      }
      // Only reuse entries strictly before the first unsolved/new dividend date.
      for (const [dd] of rawRows) {
        const hit = prevMap.get(dd);
        if (hit && dd <= cutoff) reuse.set(dd, hit);
        else break;
      }
    }

    const toSolve = rawRows.filter(([dd]) => !reuse.has(dd));
    const solved = new Map();
    const pending = [];
    const maxNeededDate = addDaysIso(utcTodayIso(), 2);
    if (toSolve.length) {
      const earliestNeeded = toSolve[0][0];
      if (earliestNeeded <= maxNeededDate) {
        const rawStart = addDaysIso(earliestNeeded, -14).replace(/-/g, "") + "000000";
        const startStr = rawStart < CNBC_DAILY_EARLIEST ? CNBC_DAILY_EARLIEST : rawStart;
        const endStr = maxNeededDate.replace(/-/g, "") + "000000";
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endStr, "EST5EDT", undefined, "unadjusted");
        const rawDates = [];
        const rawCloses = [];
        let lastD = "";
        for (const b of bars) {
          const tt = String(b && b.tradeTime || "");
          if (tt.length < 8) continue;
          const ds = `${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`;
          const c = parseCnbcNum(b.close);
          if (!Number.isFinite(c) || c <= 0) continue;
          if (ds === lastD) {
            rawCloses[rawCloses.length - 1] = c;
          } else {
            rawDates.push(ds);
            rawCloses.push(c);
            lastD = ds;
          }
        }
        const rawLast = rawDates.length ? rawDates[rawDates.length - 1] : "";
        const adjByDate = new Map();
        for (let i = 0; i < st.daily.length; i++) adjByDate.set(st.daily[i][0], st.daily[i][4]);
        const groupByIdx = new Map();
        for (const [dd, rawAmt] of toSolve) {
          if (!rawLast || dd > rawLast) {
            pending.push([dd, Number(rawAmt.toFixed(8)), 0]);
            continue;
          }
          let lo = 0, hi = rawDates.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (rawDates[mid] < dd) lo = mid + 1;
            else hi = mid;
          }
          const idx = lo - 1;
          if (idx < 0) continue;
          let grp = groupByIdx.get(idx);
          if (!grp) { grp = { sum: 0, lastDd: dd, rawPrevC: rawCloses[idx], prevDate: rawDates[idx] }; groupByIdx.set(idx, grp); }
          grp.sum += rawAmt;
          if (dd > grp.lastDd) grp.lastDd = dd;
        }
        for (const grp of groupByIdx.values()) {
          const sf = grp.rawPrevC > grp.sum ? (grp.rawPrevC - grp.sum) / grp.rawPrevC : 0;
          const adjC = adjByDate.get(grp.prevDate);
          const dispAmt = (adjC > 0 && grp.rawPrevC > 0) ? grp.sum * (adjC / grp.rawPrevC) : grp.sum;
          solved.set(grp.lastDd, [grp.lastDd, Number(dispAmt.toFixed(8)), sf > 0 && sf < 1 ? Number(sf.toPrecision(12)) : 0]);
        }
      } else {
        for (const [dd, rawAmt] of toSolve) pending.push([dd, Number(rawAmt.toFixed(8)), 0]);
      }
    }

    const combined = Array.from(reuse.values()).concat(Array.from(solved.values()), pending);
    combined.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return { dividends: combined, rawSig, source: "eastmoney", currency: sym.currency || "", tz: exchangeTzFor(sym) };
  }

  function ensureDividends(symId, force = false) {
    const sym = (activeSymbol && activeSymbol.id === symId) ? activeSymbol : SYMBOL_BY_ID.get(symId);
    if (!sym || !needsDivAdjust(sym)) return Promise.resolve(false);
    const st = getOrCreateSymbolState(sym);
    const cutoff = st.daily.length ? st.daily[st.daily.length - 1][0] : utcTodayIso();
    if (!force && st.divStatus === "ready" && isDivRecordFresh(st.divSavedMs, st.divSavedDate, st.divCacheVer, st.dividends, st.divSource, cutoff)) {
      return Promise.resolve(true);
    }
    if (st.divPromise) return st.divPromise;
    st.divStatus = "loading";
    if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();

    st.divPromise = (async () => {
      try {
        if (!force && st.dividends === null) {
          const rec = await idbGetDivRecord(symId);
          if (rec && Array.isArray(rec.dividends)) {
            const norm = normalizeDividends(rec.dividends);
            const changed = !dividendsEqual(st.dividends, norm);
            st.dividends = norm;
            st.divCurrency = typeof rec.currency === "string" ? rec.currency : (sym.currency || "");
            st.divTz = typeof rec.tz === "string" ? rec.tz : exchangeTzFor(sym);
            st.divSavedMs = Number(rec.savedMs) || 0;
            st.divSavedDate = typeof rec.savedDate === "string" ? rec.savedDate : "";
            st.divRawSig = typeof rec.rawSig === "string" ? rec.rawSig : "";
            st.divSource = typeof rec.source === "string" ? rec.source : "";
            st.divCacheVer = Number(rec.v) || 1;
            if (changed) {
              st.divVer++;
              st.divTable = null;
              if (activeSymbol && activeSymbol.id === symId && adjDiv && (DAILY.length || HOURLY.length)) {
                rebuildTimeframe();
              }
            }
            if (isDivRecordFresh(st.divSavedMs, st.divSavedDate, st.divCacheVer, st.dividends, st.divSource, cutoff)) {
              st.divStatus = "ready";
              if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();
              return true;
            }
          }
        }

        let res = null;
        try {
          res = await fetchDirectDividends(sym, st, force);
        } catch (emErr) {
          if (serverSyncEnabled) {
            const ySym = yahooSymbolFor(sym);
            if (ySym) {
              const resp = await fetch(`/api/dividends?symbol=${encodeURIComponent(ySym)}`, { cache: "no-store" });
              if (!resp.ok) throw emErr;
              const payload = await resp.json();
              res = {
                dividends: normalizeDividends(payload && payload.dividends),
                rawSig: "",
                source: "yahoo",
                currency: (payload && typeof payload.currency === "string" && payload.currency) || sym.currency || "",
                tz: (payload && typeof payload.exchangeTimezoneName === "string" && payload.exchangeTimezoneName) || exchangeTzFor(sym),
              };
            } else throw emErr;
          } else throw emErr;
        }

        const norm = res.unchanged ? st.dividends : normalizeDividends(res.dividends);
        const cur = res.currency || sym.currency || "";
        const tz = res.tz || exchangeTzFor(sym);
        const changed = !res.unchanged && (!dividendsEqual(st.dividends, norm) || st.divTz !== tz);
        const today = utcTodayIso();
        st.dividends = norm;
        st.divCurrency = cur;
        st.divTz = tz;
        st.divSavedMs = Date.now();
        st.divSavedDate = today;
        st.divRawSig = res.rawSig || "";
        st.divSource = res.source || "eastmoney";
        st.divCacheVer = DIV_CACHE_VERSION;
        st.divStatus = "ready";
        idbPutDivRecord({
          id: symId,
          v: DIV_CACHE_VERSION,
          dividends: norm,
          currency: cur,
          tz,
          rawSig: st.divRawSig,
          source: st.divSource,
          savedMs: st.divSavedMs,
          savedDate: today,
        });
        if (changed) {
          st.divVer++;
          st.divTable = null;
          if (activeSymbol && activeSymbol.id === symId && adjDiv && (DAILY.length || HOURLY.length)) {
            rebuildTimeframe();
          }
        }
        if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();
        return true;
      } catch (_) {
        st.divStatus = st.dividends !== null ? "ready" : "error";
        if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();
        return false;
      } finally {
        st.divPromise = null;
      }
    })();
    return st.divPromise;
  }

  let divBgInFlight = false;
  let divLastSweepDate = "";
  let divBgTimer = null;
  async function runDailyDividendRefresh(getWatchlistIds) {
    if (IS_EMBED || !adjDiv || divBgInFlight) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    divBgInFlight = true;
    try {
      const today = utcTodayIso();
      const now = Date.now();
      const metaList = await idbListDivMeta();
      const metaById = new Map();
      for (const m of metaList) metaById.set(m.id, m);
      const isFreshMeta = (id) => {
        const st = symbolCache.get(id);
        if (st && st.divStatus === "ready" && st.divCacheVer === DIV_CACHE_VERSION && st.divSavedDate === today && (now - st.divSavedMs) < DIV_CACHE_TTL_MS) return true;
        const m = metaById.get(id);
        return Boolean(m && m.v === DIV_CACHE_VERSION && m.savedDate === today && (now - m.savedMs) < DIV_CACHE_TTL_MS);
      };

      const seen = new Set();
      const queue = [];
      const enqueue = (rawId) => {
        if (!rawId || seen.has(rawId)) return;
        const sym = SYMBOL_BY_ID.get(rawId) || resolveInitialSymbol(rawId);
        if (!sym || seen.has(sym.id) || !needsDivAdjust(sym)) return;
        seen.add(rawId);
        seen.add(sym.id);
        if (!isFreshMeta(sym.id)) queue.push(sym.id);
      };

      if (activeSymbol) enqueue(activeSymbol.id);
      const wlIds = typeof getWatchlistIds === "function" ? getWatchlistIds() : [];
      for (const id of wlIds) enqueue(id);
      const staleCached = metaList
        .filter((m) => !seen.has(m.id) && !(m.v === DIV_CACHE_VERSION && m.savedDate === today && (now - m.savedMs) < DIV_CACHE_TTL_MS))
        .sort((a, b) => a.savedMs - b.savedMs);
      let extra = 0;
      for (const m of staleCached) {
        if (extra >= DIV_BG_EXTRA_CAP) break;
        const before = queue.length;
        enqueue(m.id);
        if (queue.length > before) extra++;
      }

      if (queue.length) {
        let idx = 0;
        const worker = async () => {
          while (idx < queue.length) {
            if (!adjDiv) return;
            const symId = queue[idx++];
            try { await ensureDividends(symId, false); } catch (_) {}
            if (idx < queue.length) await sleep(200);
          }
        };
        const workers = [];
        for (let w = 0; w < Math.min(DIV_BG_CONCURRENCY, queue.length); w++) workers.push(worker());
        await Promise.all(workers);
      }
      divLastSweepDate = today;
    } catch (_) {
    } finally {
      divBgInFlight = false;
    }
  }

  async function fetchCnbcBars(cnbcSym, interval, startStr, endStr, tz, signal, adjMode = "adjusted") {
    const url =
      `${CNBC_BARS_API}/${encodeURIComponent(cnbcSym)}/${interval}/` +
      `${startStr}/${endStr}/${adjMode}/${tz}.json`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const resp = await fetch(url, { signal });
      if (resp.ok) {
        const payload = await resp.json();
        const bars = payload && payload.barData && Array.isArray(payload.barData.priceBars)
          ? payload.barData.priceBars
          : [];
        return { bars, status: payload && payload.status };
      }
      const retryable = resp.status === 429 || resp.status >= 500;
      if (!retryable || attempt === 3) throw new Error(`HTTP ${resp.status}`);
      await sleep(500 * attempt);
    }
    return { bars: [], status: "EMPTY" };
  }

  async function ensureCnbcDaily(symId) {
    const sym = activeSymbol;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";
    dailyProgress = `Loading ${sym.label} history from CNBC\u2026`;
    scheduleDraw();

    try {
      await hydrateDailyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      const isDelta = DAILY.length > 0 && dailyFullyLoaded;
      if (isDelta) {
        dailyProgress = "";
        scheduleDraw();
      }
      const startStr = isDelta
        ? addDaysIso(DAILY[DAILY.length - 1][0], -3).replace(/-/g, "") + "000000"
        : CNBC_DAILY_EARLIEST;
      const endIso = addDaysIso(utcTodayIso(), 2).replace(/-/g, "") + "000000";
      const startedMs = Date.now();
      const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endIso, "EST5EDT", controller.signal);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;

      const parseCnbcDailyBars = (srcBars) => {
        const out = [];
        let prevClose = null;
        for (const b of srcBars) {
          const tt = String(b && b.tradeTime || "");
          if (tt.length < 8) continue;
          const dateIso = `${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`;
          const c = parseCnbcNum(b.close);
          if (!Number.isFinite(c) || c <= 0) continue;
          const oRaw = parseCnbcNum(b.open);
          const hRaw = parseCnbcNum(b.high);
          const lRaw = parseCnbcNum(b.low);
          // Historical pre-1992 NASDAQ / pre-1962 index bars often report 0 for missing open/high/low.
          const o = Number.isFinite(oRaw) && oRaw > 0 ? oRaw : (prevClose !== null ? prevClose : c);
          const h = Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
          const l = Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
          const vRaw = parseCnbcNum(b.volume);
          const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
          out.push([dateIso, o, h, l, c, v]);
          prevClose = c;
        }
        return out;
      };
      const rows = parseCnbcDailyBars(bars);

      // Some load-balanced CNBC CDN origin nodes truncate responses at signed 32-bit time_t min (1901-12-13).
      // If a full index fetch lands right after that boundary (e.g. .DJI at 1902-05-26), probe tiny pre-1930 windows.
      if (!isDelta && sym.kind === "stock_idx" && rows.length > 0 && rows[0][0] >= "1901-12-13" && rows[0][0] <= "1905-01-01") {
        const cutoff = rows[0][0];
        const probes = [
          [CNBC_DAILY_EARLIEST, "19291231000000"],
          ["18950101000000", "19291231000000"],
          ["18960101000000", "19291231000000"],
          [CNBC_DAILY_EARLIEST, "19250101000000"],
          ["18950101000000", "19250101000000"],
        ];
        for (const [ps, pe] of probes) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
          try {
            const { bars: pBars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", ps, pe, "EST5EDT", controller.signal);
            if (controller.signal.aborted || activeSymbol.id !== symId) return;
            const older = parseCnbcDailyBars(pBars).filter((r) => r[0] < cutoff);
            if (older.length) {
              rows.unshift(...older);
              break;
            }
          } catch (_) {}
        }
      }

      if (!rows.length && sym.kind === "fut") {
        // Back-month & some micro futures on CNBC only publish 1H bars (no 1D series); roll up recent 1H bars.
        const hEnd = formatCnbcTs(nowHourTs() + HOUR_SEC, true);
        const hStart = formatCnbcTs(Math.max(STOCK_HOURLY_EARLIEST_TS, nowHourTs() - CNBC_HOURLY_CHUNK_SEC), true);
        try {
          const { bars: hBars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1H", hStart, hEnd, "UTC", controller.signal);
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
          const byDay = new Map();
          for (const b of hBars) {
            const tt = String(b && b.tradeTime || "");
            if (tt.length < 8) continue;
            const c = parseCnbcNum(b.close);
            if (!Number.isFinite(c) || c <= 0) continue;
            const oRaw = parseCnbcNum(b.open), hRaw = parseCnbcNum(b.high), lRaw = parseCnbcNum(b.low), vRaw = parseCnbcNum(b.volume);
            const o = Number.isFinite(oRaw) && oRaw > 0 ? oRaw : c;
            const h = Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
            const l = Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
            const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
            const dk = `${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`;
            const cur = byDay.get(dk);
            if (!cur) byDay.set(dk, [dk, o, h, l, c, v]);
            else {
              cur[2] = Math.max(cur[2], h);
              cur[3] = Math.min(cur[3], l);
              cur[4] = c;
              cur[5] += v;
            }
          }
          if (byDay.size) {
            for (const k of Array.from(byDay.keys()).sort()) rows.push(byDay.get(k));
          }
        } catch (_) {}
      }

      if (!rows.length && DAILY.length === 0) {
        dailyProgress = "";
        dailyError = `No daily data returned for ${sym.label} from CNBC.`;
        if (liveEnabled) setLiveStatus("offline", "Unavailable", dailyError);
        scheduleDraw();
        return;
      }

      if (rows.length) upsertDailyCandles(rows, true, false);
      dailyFullyLoaded = true;
      if (needsDivAdjust(sym)) syncAdjBtn();
      dailyProgress = "";
      pendingZoomSpan = null;
      lastDailyRestSyncMs = startedMs;
      lastSyncTime = formatLocalClock(new Date());
      scheduleIdbSave("daily", symId, 300);
      refreshTitle(true);
      scheduleDraw();
      if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
        syncCnbcQuote(false);
        scheduleIdleHourlyPrefetch();
      }
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${sym.label} from CNBC \u2014 check network.`;
        if (liveEnabled && !isReplayBusy()) setLiveStatus("offline", "Offline", `Unable to load ${sym.label} \u00b7 Click Retry or check network`);
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  function parseCnbcHourlyBars(bars, maxTs) {
    const rows = [];
    let minTs = Infinity;
    for (const b of bars) {
      const ms = Number(b && b.tradeTimeinMills);
      if (!Number.isFinite(ms)) continue;
      const tsSec = Math.round(ms / (HOUR_SEC * 1000)) * HOUR_SEC;
      if (tsSec > maxTs) continue;
      const o = parseCnbcNum(b.open);
      const h = parseCnbcNum(b.high);
      const l = parseCnbcNum(b.low);
      const c = parseCnbcNum(b.close);
      const vRaw = parseCnbcNum(b.volume);
      const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
      if (![o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      rows.push([tsSec, o, Math.max(o, h, l, c), Math.min(o, h, l, c), c, v]);
      if (tsSec < minTs) minTs = tsSec;
    }
    return { rows, minTs };
  }

  async function ensureCnbcHourly(targetStartTs) {
    const sym = activeSymbol;
    const symId = sym.id;
    await hydrateHourlyFromIdb(symId);
    if (!activeSymbol || activeSymbol.id !== symId) return false;

    const earliest = STOCK_HOURLY_EARLIEST_TS;
    const chunkSec = cnbcHourlyChunkSec(sym);
    const curHour = nowHourTs();
    const wantStart = Math.max(earliest, Math.floor(targetStartTs / HOUR_SEC) * HOUR_SEC);
    const needRecent = hourlyLatestTs !== null && (curHour - hourlyLatestTs) >= HOUR_SEC;
    let fetchStart = null;
    let fetchEnd = null;

    if (hourlyEarliestTs === null) {
      fetchEnd = curHour + HOUR_SEC;
      fetchStart = Math.max(earliest, Math.min(wantStart, curHour - chunkSec));
    } else if (wantStart < hourlyEarliestTs && hourlyEarliestTs > earliest && !hourlyExhausted) {
      fetchEnd = hourlyEarliestTs - HOUR_SEC;
      fetchStart = Math.max(earliest, Math.min(wantStart, fetchEnd - chunkSec));
    }

    if (fetchStart === null && !needRecent) return true;
    const effTarget = fetchStart !== null ? fetchStart : hourlyLatestTs;
    if (hourlyAbort && hourlyTargetStart !== null && hourlyTargetStart <= effTarget && !needRecent) return true;
    cancelHourlyFetch();

    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = effTarget;
    hourlyError = "";

    let chunkIdx = 0;
    let emptyStreak = 0;
    try {
      if (needRecent && hourlyLatestTs !== null) {
        const rStart = Math.max(earliest, hourlyLatestTs - HOUR_SEC);
        const rEnd = curHour + HOUR_SEC;
        const startedMs = Date.now();
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1H", formatCnbcTs(rStart, true), formatCnbcTs(rEnd, true), "UTC", controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        const { rows } = parseCnbcHourlyBars(bars, rEnd);
        hourlyLatestTs = Math.max(hourlyLatestTs, curHour);
        lastHourlyRestSyncMs = startedMs;
        if (rows.length) upsertHourlyCandles(rows, true, true);
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      }

      if (fetchStart !== null) {
        let cEnd = fetchEnd;
        while (cEnd >= fetchStart) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;
          const cStart = Math.max(fetchStart, cEnd - chunkSec);
          chunkIdx++;
          hourlyProgress = `Loading ${sym.label} hourly from CNBC (${chunkIdx})\u2026`;
          scheduleDraw();
          if (chunkIdx > 1) await sleep(HOURLY_CHUNK_DELAY_MS);
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;

          const startedMs = Date.now();
          const { bars } = await fetchCnbcBars(
            sym.cnbcSym || sym.ticker,
            "1H",
            formatCnbcTs(cStart, true),
            formatCnbcTs(cEnd, true),
            "UTC",
            controller.signal
          );
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;

          const { rows, minTs } = parseCnbcHourlyBars(bars, curHour + HOUR_SEC);

          // CNBC caps 1H at ~1,100-1,200 bars; if capped, continue from minTs to avoid gaps.
          const nextFloor = rows.length >= 1000 && minTs > cStart ? minTs : cStart;
          hourlyEarliestTs = hourlyEarliestTs === null ? nextFloor : Math.min(hourlyEarliestTs, nextFloor);
          hourlyLatestTs = hourlyLatestTs === null ? curHour : Math.max(hourlyLatestTs, curHour);
          if (chunkIdx === 1 && fetchEnd >= curHour) {
            lastHourlyRestSyncMs = startedMs;
            if (!lastSyncTime) lastSyncTime = formatLocalClock(new Date());
          }
          upsertHourlyCandles(rows, chunkIdx === 1, true);
          if (isHourly(timeframe) && N > 0) refreshTitle(chunkIdx === 1);

          if (rows.length === 0) {
            emptyStreak++;
            if (emptyStreak >= 2) {
              hourlyExhausted = true;
              pendingZoomSpan = null;
              break;
            }
          } else {
            emptyStreak = 0;
          }
          if (nextFloor <= fetchStart || nextFloor >= cEnd) break;
          cEnd = nextFloor - HOUR_SEC;
        }
      }
      if (controller.signal.aborted || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      flushBatchedRebuild();
      scheduleIdbSave("hourly", symId, 300);
      scheduleDraw();
      return true;
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      pendingZoomSpan = null;
      if (HOURLY.length === 0) {
        hourlyError = `Unable to load ${sym.label} hourly candles from CNBC \u2014 check network.`;
      }
      scheduleDraw();
      return false;
    } finally {
      if (hourlyAbort === controller) {
        hourlyAbort = null;
        hourlyTargetStart = null;
      }
    }
  }

  function scheduleCnbcPoll(delayMs = CNBC_POLL_REG_MS) {
    bgClearTimeout(cnbcPollTimer);
    cnbcPollTimer = null;
    cnbcPollIsWatchdog = false;
    if (!liveEnabled || !isPollSymbol()) return;
    let waitMs = delayMs;
    if (_isWatchlistOwnedCnbc && _isWatchlistOwnedCnbc() && waitMs < 4000) {
      waitMs = 4000;
      cnbcPollIsWatchdog = true;
    }
    cnbcPollTimer = bgSetTimeout(() => {
      cnbcPollTimer = null;
      cnbcPollIsWatchdog = false;
      if (!liveEnabled || !isPollSymbol()) return;
      if (IS_EMBED && document.hidden) return;
      if (isQqSymbol()) syncQqQuote(false);
      else syncCnbcQuote(false);
    }, waitMs);
  }

  function restoreCnbcPollIfWatchdog() {
    if (cnbcPollIsWatchdog && liveEnabled && isPollSymbol() && !(_isWatchlistOwnedCnbc && _isWatchlistOwnedCnbc())) {
      scheduleCnbcPoll(CNBC_POLL_REG_MS);
    }
  }

  function applyActiveCnbcQuote(parsed, symId) {
    if (!parsed || !activeSymbol || activeSymbol.id !== symId) return false;
    const { fq, px: last, pc, chgPct, status, ext } = parsed;
    const rawTimeMs = Date.parse(fq.last_time || "");
    if (Number.isFinite(rawTimeMs) && lastCnbcQuoteTsMs > 0 && rawTimeMs < lastCnbcQuoteTsMs - 500) {
      return false;
    }
    if (Number.isFinite(rawTimeMs) && rawTimeMs > lastCnbcQuoteTsMs) lastCnbcQuoteTsMs = rawTimeMs;

    const qOpen = parseCnbcNum(fq.open);
    const qHigh = parseCnbcNum(fq.high);
    const qLow = parseCnbcNum(fq.low);
    const qVol = parseCnbcNum(fq.volume);
    const rawDate = String(fq.last_time || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate) && DAILY.length > 0) {
      const lastDaily = DAILY[DAILY.length - 1];
      if (rawDate === lastDaily[0]) {
        const prevO = lastDaily[1], prevH = lastDaily[2], prevL = lastDaily[3], prevC = lastDaily[4], prevV = lastDaily[5];
        if (Number.isFinite(qOpen) && qOpen > 0) lastDaily[1] = qOpen;
        if (Number.isFinite(qHigh) && qHigh > 0) lastDaily[2] = Math.max(qHigh, last, lastDaily[2]);
        else lastDaily[2] = Math.max(lastDaily[2], last);
        if (Number.isFinite(qLow) && qLow > 0) lastDaily[3] = Math.min(qLow, last, lastDaily[3]);
        else lastDaily[3] = Math.min(lastDaily[3], last);
        lastDaily[4] = last;
        if (Number.isFinite(qVol) && qVol > 0 && qVol >= lastDaily[5]) lastDaily[5] = qVol;
        const dChanged = lastDaily[1] !== prevO || lastDaily[2] !== prevH || lastDaily[3] !== prevL || lastDaily[4] !== prevC || lastDaily[5] !== prevV;
        if (dChanged) {
          if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(rawDate, timeframe)) {
            const bar = DATA[REAL_N - 1];
            if (timeframe === "1D") {
              bar[1] = lastDaily[1]; bar[2] = lastDaily[2]; bar[3] = lastDaily[3]; bar[4] = lastDaily[4]; bar[5] = lastDaily[5];
            } else {
              bar[2] = Math.max(bar[2], lastDaily[2]);
              bar[3] = Math.min(bar[3], lastDaily[3]);
              bar[4] = lastDaily[4];
              bar[5] += Math.max(0, lastDaily[5] - prevV);
            }
            bumpGranularityVer(false, true);
            patchTailIndicators(last);
          } else if (!isHourly(timeframe)) {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          } else {
            bumpGranularityVer(false, false);
          }
        }
      } else if (rawDate > lastDaily[0] && (status === "REG_MKT" || (Number.isFinite(qOpen) && qOpen > 0))) {
        const o = Number.isFinite(qOpen) && qOpen > 0 ? qOpen : last;
        const h = Math.max(o, last, Number.isFinite(qHigh) && qHigh > 0 ? qHigh : last);
        const l = Math.min(o, last, Number.isFinite(qLow) && qLow > 0 ? qLow : last);
        const v = Number.isFinite(qVol) && qVol > 0 ? qVol : 0;
        upsertDailyCandles([[rawDate, o, h, l, last, v]]);
      }
    }

    // Only patch the latest 1H bar with regular-session last (avoid overwriting extended-hours bar with reg close).
    if (isHourly(timeframe) && HOURLY.length > 0 && status === "REG_MKT") {
      const lh = HOURLY[HOURLY.length - 1];
      if (nowHourTs() - lh[0] <= 2 * HOUR_SEC && last !== lh[4]) {
        lh[2] = Math.max(lh[2], last);
        lh[3] = Math.min(lh[3], last);
        lh[4] = last;
        const tfSec = TF_META[timeframe].hours * HOUR_SEC;
        const bTs = lh[0] - (lh[0] % tfSec);
        if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
          const bar = DATA[REAL_N - 1];
          bar[2] = Math.max(bar[2], last);
          bar[3] = Math.min(bar[3], last);
          bar[4] = last;
          bumpGranularityVer(true, true);
          patchTailIndicators(last);
        } else {
          bumpGranularityVer(true, false);
          rebuildTimeframe();
        }
      }
    }

    lastSyncTime = formatLocalClock(new Date());
    const prevClose = Number.isFinite(pc) && pc > 0 ? pc : getActiveDailyPrevClose();
    publishActiveQuote(last, prevClose, { pctOverride: chgPct, ext, status, src: "api", force: true });
    if (_checkAlerts) _checkAlerts(symId, last);
    const when = fq.last_timedate || lastSyncTime;
    const pollSec = status === "REG_MKT" ? CNBC_POLL_REG_MS / 1000 : CNBC_POLL_IDLE_MS / 1000;
    if (status === "REG_MKT") {
      setLiveStatus("live", "Live", `CNBC quote (${when}) \u00b7 polls every ${pollSec}s \u00b7 Click to pause`);
    } else if (status === "PRE_MKT") {
      setLiveStatus("syncing", "Pre-Mkt", `Pre-market \u00b7 Last ${when} \u00b7 CNBC quote \u00b7 Click to pause`);
    } else if (status === "POST_MKT") {
      setLiveStatus("snapshot", "After-Hrs", `After-hours \u00b7 Last ${when} \u00b7 CNBC quote \u00b7 Click to pause`);
    } else {
      setLiveStatus("paused", "Closed", `Market closed \u00b7 Last ${when} \u00b7 CNBC quote \u00b7 Click to pause`);
    }
    scheduleCnbcPoll(status === "REG_MKT" ? CNBC_POLL_REG_MS : CNBC_POLL_IDLE_MS);
    return true;
  }

  async function syncCnbcQuote(showSyncing = false) {
    if (!liveEnabled || !isCnbcSymbol() || syncAbort) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    const controller = new AbortController();
    syncAbort = controller;
    if (showSyncing) {
      setLiveStatus("syncing", "Syncing", `Fetching latest ${sym.label} quote from CNBC...`);
    }
    try {
      const url = `${CNBC_QUOTE_API}?symbols=${encodeURIComponent(sym.cnbcSym || sym.ticker)}&output=json&exthrs=1`;
      const resp = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      cnbcQuoteBackoff = 0;
      const payload = await resp.json();
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;

      const list = payload && payload.FormattedQuoteResult && payload.FormattedQuoteResult.FormattedQuote;
      const fq = Array.isArray(list) ? list[0] : list;
      const parsed = parseCnbcQuote(fq);
      if (!parsed) {
        scheduleCnbcPoll(CNBC_POLL_IDLE_MS);
        return false;
      }
      return applyActiveCnbcQuote(parsed, symId);
    } catch (_) {
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const last = lastSyncTime || "cache";
      cnbcQuoteBackoff = Math.min(4, cnbcQuoteBackoff + 1);
      const retryMs = Math.min(CNBC_POLL_IDLE_MS, 2000 * Math.pow(2, cnbcQuoteBackoff - 1));
      setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `CNBC quote error \u00b7 Last ${last} \u00b7 Click to pause`);
      scheduleCnbcPoll(retryMs);
      return false;
    } finally {
      if (syncAbort === controller) syncAbort = null;
    }
  }

  // --- Tencent Finance (gtimg.cn) provider for China A/B/STAR/ChiNext/BSE stocks, ETFs & indices ---
  function isCnMarketHours() {
    const nowCst = new Date(Date.now() + 8 * 3600 * 1000);
    const wd = nowCst.getUTCDay();
    if (wd === 0 || wd === 6) return false;
    const mins = nowCst.getUTCHours() * 60 + nowCst.getUTCMinutes();
    return (mins >= 9 * 60 + 15 && mins <= 11 * 60 + 35) || (mins >= 12 * 60 + 55 && mins <= 15 * 60 + 5);
  }

  function parseQqQuoteMap(text) {
    const out = new Map();
    if (!text) return out;
    const lines = String(text).split(";");
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].trim();
      if (!ln.startsWith("v_")) continue;
      const eq = ln.indexOf("=");
      if (eq < 3) continue;
      const key = ln.slice(2, eq).trim().toLowerCase();
      const body = ln.slice(eq + 1).trim().replace(/^"|"$/g, "");
      const p = body.split("~");
      if (p.length < 35) continue;
      const px = Number(p[3]);
      if (!Number.isFinite(px) || px <= 0) continue;
      const pc = Number(p[4]);
      const open = Number(p[5]);
      const vol = Number(p[6]);
      const chgPctRaw = Number(p[32]);
      const chgPct = Number.isFinite(chgPctRaw)
        ? chgPctRaw
        : (Number.isFinite(pc) && pc > 0 ? ((px - pc) / pc) * 100 : NaN);
      const high = Number(p[33]);
      const low = Number(p[34]);
      const tRaw = String(p[30] || "").replace(/\D/g, "");
      let rawDate = "";
      let when = "";
      let tsMs = NaN;
      if (tRaw.length >= 14) {
        const y = Number(tRaw.slice(0, 4)), mo = Number(tRaw.slice(4, 6)), d = Number(tRaw.slice(6, 8));
        const H = Number(tRaw.slice(8, 10)), M = Number(tRaw.slice(10, 12)), S = Number(tRaw.slice(12, 14));
        rawDate = `${tRaw.slice(0, 4)}-${tRaw.slice(4, 6)}-${tRaw.slice(6, 8)}`;
        when = `${rawDate} ${tRaw.slice(8, 10)}:${tRaw.slice(10, 12)}:${tRaw.slice(12, 14)} CST`;
        tsMs = Date.UTC(y, mo - 1, d, H, M, S) - 8 * 3600 * 1000;
      }
      out.set(key, {
        px,
        pc: Number.isFinite(pc) && pc > 0 ? pc : NaN,
        open: Number.isFinite(open) && open > 0 ? open : NaN,
        high: Number.isFinite(high) && high > 0 ? high : NaN,
        low: Number.isFinite(low) && low > 0 ? low : NaN,
        vol: Number.isFinite(vol) && vol >= 0 ? vol : NaN,
        chgPct,
        rawDate,
        when,
        tsMs,
      });
    }
    return out;
  }

  async function fetchQqDailyChunk(qqSym, endDateIso, volMult = 100, signal = undefined) {
    const startPart = endDateIso ? QQ_DAILY_EARLIEST : "";
    const endPart = endDateIso || "";
    const url = `${QQ_DAILY_API}?param=${encodeURIComponent(qqSym)},day,${startPart},${endPart},640,qfq`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const resp = await fetch(url, { signal, cache: endDateIso ? "default" : "no-store" });
      if (resp.ok) {
        const j = await resp.json();
        const sd = j && j.data && typeof j.data === "object" ? j.data[qqSym] : null;
        const arr = sd && typeof sd === "object" ? (sd.qfqday || sd.day || []) : [];
        const rows = [];
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (!Array.isArray(b) || b.length < 5) continue;
          const dk = String(b[0] || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
          // Tencent kline order: [date, open, close, high, low, volume]
          const o = Number(b[1]), c = Number(b[2]), h = Number(b[3]), l = Number(b[4]);
          const v = Number(b[5]);
          if (!Number.isFinite(c) || c <= 0) continue;
          const op = Number.isFinite(o) && o > 0 ? o : c;
          const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
          const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
          const vol = Number.isFinite(v) && v >= 0 ? v * volMult : 0;
          rows.push([dk, op, hi, lo, c, vol]);
        }
        return rows;
      }
      if ((resp.status !== 429 && resp.status < 500) || attempt === 3) throw new Error(`HTTP ${resp.status}`);
      await sleep(400 * attempt);
    }
    return [];
  }

  async function ensureQqDaily(symId) {
    const sym = activeSymbol;
    const qqSym = sym.qqSym;
    const volMult = typeof sym.volMult === "number" ? sym.volMult : 100;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";
    dailyProgress = `Loading ${sym.label} history from Tencent\u2026`;
    scheduleDraw();

    try {
      await hydrateDailyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      let isDelta = DAILY.length > 0 && dailyFullyLoaded;
      if (isDelta) {
        dailyProgress = "";
        scheduleDraw();
      }
      const startedMs = Date.now();
      const firstRows = await fetchQqDailyChunk(qqSym, "", volMult, controller.signal);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;

      if (!firstRows.length && DAILY.length === 0) {
        dailyProgress = "";
        dailyError = `No daily data returned for ${sym.label}.`;
        if (liveEnabled) setLiveStatus("offline", "Unavailable", dailyError);
        scheduleDraw();
        return;
      }

      // Detect qfq forward-adjustment shift (e.g. ex-dividend) against cached IDB history.
      if (firstRows.length >= 2 && DAILY.length >= 2) {
        const refRow = firstRows[Math.max(0, firstRows.length - 2)];
        const cachedIdx = DAILY.findIndex((r) => r[0] === refRow[0]);
        if (cachedIdx >= 0 && DAILY[cachedIdx][4] > 0 && Math.abs(refRow[4] - DAILY[cachedIdx][4]) / DAILY[cachedIdx][4] > 0.001) {
          DAILY.length = 0;
          activeState.dailyIndexDirty = true;
          bumpGranularityVer(false, false);
          isDelta = false;
        }
      }
      const contiguousCached = !isDelta && DAILY.length > 0 && firstRows.length > 0 && DAILY[DAILY.length - 1][0] >= firstRows[0][0];

      if (firstRows.length) upsertDailyCandles(firstRows, true, true);
      lastDailyRestSyncMs = startedMs;
      lastSyncTime = formatLocalClock(new Date());
      pendingZoomSpan = null;
      refreshTitle(true);

      if (!isDelta && (firstRows.length >= 600 || contiguousCached)) {
        let earliest = contiguousCached && DAILY[0][0] < firstRows[0][0] ? DAILY[0][0] : firstRows[0][0];
        for (let step = 0; step < 40; step++) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
          const endIso = addDaysIso(earliest, -1);
          if (endIso < QQ_DAILY_EARLIEST) break;
          dailyProgress = `Loading ${sym.label} history (before ${earliest})\u2026`;
          scheduleDraw();
          const older = await fetchQqDailyChunk(qqSym, endIso, volMult, controller.signal);
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
          if (!older.length || older[0][0] >= earliest) break;
          earliest = older[0][0];
          upsertDailyCandles(older, false, false);
          if (older.length < 600) break;
        }
      }

      dailyFullyLoaded = true;
      dailyProgress = "";
      scheduleIdbSave("daily", symId, 300);
      refreshTitle(true);
      scheduleDraw();
      if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
        syncQqQuote(false);
        scheduleIdleHourlyPrefetch();
      }
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${sym.label} from Tencent \u2014 check network.`;
        if (liveEnabled && !isReplayBusy()) setLiveStatus("offline", "Offline", `Unable to load ${sym.label} \u00b7 Check network`);
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  async function ensureQqHourly(targetStartTs) {
    const sym = activeSymbol;
    const symId = sym.id;
    if (hourlyExhausted || hourlyAbort) return;
    if (hourlyEarliestTs !== null && hourlyEarliestTs <= targetStartTs) return;
    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = targetStartTs;
    hourlyError = "";
    hourlyProgress = `Loading ${sym.label} hourly bars\u2026`;
    scheduleDraw();
    try {
      await hydrateHourlyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      const volMult = typeof sym.volMult === "number" ? sym.volMult : 100;
      const url = `${QQ_HOURLY_API}?param=${encodeURIComponent(sym.qqSym)},m60,,1000`;
      const resp = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const j = await resp.json();
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      const sd = j && j.data && typeof j.data === "object" ? j.data[sym.qqSym] : null;
      const arr = sd && typeof sd === "object" ? (sd.m60 || []) : [];
      const rows = [];
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (!Array.isArray(b) || b.length < 5) continue;
        const tsStr = String(b[0] || "").replace(/\D/g, "");
        if (tsStr.length < 12) continue;
        const y = Number(tsStr.slice(0, 4)), mo = Number(tsStr.slice(4, 6)), d = Number(tsStr.slice(6, 8));
        const H = Number(tsStr.slice(8, 10)), M = Number(tsStr.slice(10, 12));
        // Convert CST (UTC+8) bar-end to UTC bar-open rounded to whole hour (matches 1H bucketing).
        const ts = Math.round((Date.UTC(y, mo - 1, d, H, M) / 1000 - 9 * 3600) / HOUR_SEC) * HOUR_SEC;
        const o = Number(b[1]), c = Number(b[2]), h = Number(b[3]), l = Number(b[4]);
        const v = Number(b[5]);
        if (!Number.isFinite(c) || c <= 0) continue;
        const op = Number.isFinite(o) && o > 0 ? o : c;
        const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
        const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
        const vol = Number.isFinite(v) && v >= 0 ? v * volMult : 0;
        rows.push([ts, op, hi, lo, c, vol]);
      }
      rows.sort((a, b) => a[0] - b[0]);
      if (rows.length) {
        hourlyEarliestTs = hourlyEarliestTs === null ? rows[0][0] : Math.min(hourlyEarliestTs, rows[0][0]);
        hourlyLatestTs = hourlyLatestTs === null ? rows[rows.length - 1][0] : Math.max(hourlyLatestTs, rows[rows.length - 1][0]);
        lastHourlyRestSyncMs = Date.now();
        upsertHourlyCandles(rows, true, true);
        scheduleIdbSave("hourly", symId, 300);
      } else if (HOURLY.length === 0) {
        hourlyError = `No hourly bars available for ${sym.label}.`;
      }
      hourlyExhausted = true;
      hourlyProgress = "";
      if (isHourly(timeframe) && N > 0) refreshTitle(true);
      scheduleDraw();
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      hourlyProgress = "";
      if (HOURLY.length === 0) hourlyError = `Unable to load ${sym.label} hourly bars.`;
      scheduleDraw();
    } finally {
      if (hourlyAbort === controller) { hourlyAbort = null; hourlyTargetStart = null; }
    }
  }

  function applyActiveQqQuote(parsed, symId) {
    if (!parsed || !activeSymbol || activeSymbol.id !== symId) return false;
    const { px: last, pc, open: qOpen, high: qHigh, low: qLow, vol: qVolRaw, chgPct, rawDate, when, tsMs } = parsed;
    if (Number.isFinite(tsMs) && lastCnbcQuoteTsMs > 0 && tsMs < lastCnbcQuoteTsMs - 500) return false;
    if (Number.isFinite(tsMs) && tsMs > lastCnbcQuoteTsMs) lastCnbcQuoteTsMs = tsMs;
    const volMult = typeof activeSymbol.volMult === "number" ? activeSymbol.volMult : 100;
    const qVol = Number.isFinite(qVolRaw) ? qVolRaw * volMult : NaN;
    const status = isCnMarketHours() ? "REG_MKT" : "CLOSED";

    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate) && DAILY.length > 0) {
      const lastDaily = DAILY[DAILY.length - 1];
      if (rawDate === lastDaily[0]) {
        const prevO = lastDaily[1], prevH = lastDaily[2], prevL = lastDaily[3], prevC = lastDaily[4], prevV = lastDaily[5];
        if (Number.isFinite(qOpen)) lastDaily[1] = qOpen;
        lastDaily[2] = Number.isFinite(qHigh) ? Math.max(qHigh, last, lastDaily[2]) : Math.max(lastDaily[2], last);
        lastDaily[3] = Number.isFinite(qLow) ? Math.min(qLow, last, lastDaily[3]) : Math.min(lastDaily[3], last);
        lastDaily[4] = last;
        if (Number.isFinite(qVol) && qVol >= lastDaily[5]) lastDaily[5] = qVol;
        if (lastDaily[1] !== prevO || lastDaily[2] !== prevH || lastDaily[3] !== prevL || lastDaily[4] !== prevC || lastDaily[5] !== prevV) {
          if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(rawDate, timeframe)) {
            const bar = DATA[REAL_N - 1];
            if (timeframe === "1D") {
              bar[1] = lastDaily[1]; bar[2] = lastDaily[2]; bar[3] = lastDaily[3]; bar[4] = lastDaily[4]; bar[5] = lastDaily[5];
            } else {
              bar[2] = Math.max(bar[2], lastDaily[2]);
              bar[3] = Math.min(bar[3], lastDaily[3]);
              bar[4] = lastDaily[4];
              bar[5] += Math.max(0, lastDaily[5] - prevV);
            }
            bumpGranularityVer(false, true);
            patchTailIndicators(last);
          } else if (!isHourly(timeframe)) {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          } else {
            bumpGranularityVer(false, false);
          }
        }
      } else if (rawDate > lastDaily[0] && (status === "REG_MKT" || Number.isFinite(qOpen))) {
        const o = Number.isFinite(qOpen) ? qOpen : last;
        const h = Math.max(o, last, Number.isFinite(qHigh) ? qHigh : last);
        const l = Math.min(o, last, Number.isFinite(qLow) ? qLow : last);
        upsertDailyCandles([[rawDate, o, h, l, last, Number.isFinite(qVol) ? qVol : 0]]);
      }
    }

    if (isHourly(timeframe) && HOURLY.length > 0 && status === "REG_MKT") {
      const lh = HOURLY[HOURLY.length - 1];
      const nowSec = Math.floor(Date.now() / 1000);
      if (nowSec - lh[0] <= 2 * HOUR_SEC && nowSec >= lh[0] - 1800 && last !== lh[4]) {
        lh[2] = Math.max(lh[2], last);
        lh[3] = Math.min(lh[3], last);
        lh[4] = last;
        const tfSec = TF_META[timeframe].hours * HOUR_SEC;
        const bTs = lh[0] - (lh[0] % tfSec);
        if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
          const bar = DATA[REAL_N - 1];
          bar[2] = Math.max(bar[2], last);
          bar[3] = Math.min(bar[3], last);
          bar[4] = last;
          bumpGranularityVer(true, true);
          patchTailIndicators(last);
        } else {
          bumpGranularityVer(true, false);
          rebuildTimeframe();
        }
      }
    }

    lastSyncTime = formatLocalClock(new Date());
    const prevClose = Number.isFinite(pc) ? pc : getActiveDailyPrevClose();
    publishActiveQuote(last, prevClose, { pctOverride: chgPct, ext: null, status, src: "api", force: true });
    if (_checkAlerts) _checkAlerts(symId, last);
    const labelWhen = when || lastSyncTime;
    if (status === "REG_MKT") {
      setLiveStatus("live", "Live", `Tencent real-time quote (${labelWhen}) \u00b7 polls every ${CNBC_POLL_REG_MS / 1000}s \u00b7 Click to pause`);
    } else {
      setLiveStatus("paused", "Closed", `Market closed \u00b7 Last ${labelWhen} \u00b7 Tencent quote \u00b7 Click to pause`);
    }
    scheduleCnbcPoll(status === "REG_MKT" ? CNBC_POLL_REG_MS : CNBC_POLL_IDLE_MS);
    return true;
  }

  async function syncQqQuote(showSyncing = false) {
    if (!liveEnabled || !isQqSymbol() || syncAbort) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    const controller = new AbortController();
    syncAbort = controller;
    if (showSyncing) {
      setLiveStatus("syncing", "Syncing", `Fetching latest ${sym.label} quote from Tencent...`);
    }
    try {
      const resp = await fetch(`${QQ_QUOTE_API}${encodeURIComponent(sym.qqSym)}`, { signal: controller.signal, cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      cnbcQuoteBackoff = 0;
      const text = await resp.text();
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const parsed = parseQqQuoteMap(text).get(sym.qqSym.toLowerCase());
      if (!parsed) {
        scheduleCnbcPoll(CNBC_POLL_IDLE_MS);
        return false;
      }
      return applyActiveQqQuote(parsed, symId);
    } catch (_) {
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const last = lastSyncTime || "cache";
      cnbcQuoteBackoff = Math.min(4, cnbcQuoteBackoff + 1);
      const retryMs = Math.min(CNBC_POLL_IDLE_MS, 2000 * Math.pow(2, cnbcQuoteBackoff - 1));
      setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `Tencent quote error \u00b7 Last ${last} \u00b7 Click to pause`);
      scheduleCnbcPoll(retryMs);
      return false;
    } finally {
      if (syncAbort === controller) syncAbort = null;
    }
  }

  // Real-time crypto market-cap & dominance index feed (TradingView scanner primary, Coinlore + DefiLlama fallback)
  let cryptoIdxTimer = null;
  let cryptoIdxBackoff = 0;
  let cryptoIdxInFlight = null;
  let cryptoIdxLastFetchMs = 0;
  let cryptoIdxLastMap = null;
  let cryptoIdxHistFetched = false;
  let defillamaStableUsd = NaN;
  let defillamaStableMs = 0;
  let _onCryptoIdxBatch = null;

  function lastEmbeddedStableUsd() {
    for (let i = INDICES_RAW.length - 1; i >= 0; i--) {
      const s = Number(INDICES_RAW[i][7]);
      if (Number.isFinite(s) && s > 0) return s * 1e9;
    }
    return 0;
  }

  function prevClosedIndexClose(symId, todayIso) {
    const cached = symbolCache.get(symId);
    const rows = cached ? cached.daily : buildIndexRows(symId);
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i][0] < todayIso && Number.isFinite(rows[i][4]) && rows[i][4] > 0) return rows[i][4];
    }
    return NaN;
  }

  async function fetchCryptoIndexBatch(forceHist = false) {
    const now = Date.now();
    if (!forceHist && cryptoIdxLastMap && now - cryptoIdxLastFetchMs < 2000) return cryptoIdxLastMap;
    if (cryptoIdxInFlight) return cryptoIdxInFlight;
    const wantHist = forceHist || !cryptoIdxHistFetched;
    const task = (async () => {
      // 1. Primary: TradingView public global scanner (batch all 9 CRYPTOCAP tickers with real OHLCV)
      try {
        const tickers = INDEX_DEFS.map((s) => s.tvSym).filter(Boolean);
        const cols = ["time", "open", "high", "low", "close", "volume", "change", "close[1]"];
        if (wantHist) {
          cols.push("open[1]", "high[1]", "low[1]", "close[1]", "volume[1]", "open[2]", "high[2]", "low[2]", "close[2]", "volume[2]");
        }
        const resp = await fetchWithTimeout(TV_SCAN_API, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: JSON.stringify({ symbols: { tickers }, columns: cols }),
          cache: "no-store",
        }, 8000);
        if (!resp.ok) throw new Error(`TV HTTP ${resp.status}`);
        const json = await resp.json();
        const rows = Array.isArray(json && json.data) ? json.data : [];
        const map = new Map();
        const fallbackToday = utcTodayIso();
        for (const row of rows) {
          const sym = INDEX_BY_TV_SYM.get(String(row && row.s || "").toUpperCase());
          const d = row && Array.isArray(row.d) ? row.d : null;
          if (!sym || !d) continue;
          const c = Number(d[4]);
          if (!Number.isFinite(c) || c <= 0) continue;
          const tSec = Number(d[0]);
          const date = Number.isFinite(tSec) && tSec > 1e9 ? isoFromTs(tSec).slice(0, 10) : fallbackToday;
          const o = Number.isFinite(Number(d[1])) && Number(d[1]) > 0 ? Number(d[1]) : c;
          const h = Math.max(o, c, Number.isFinite(Number(d[2])) ? Number(d[2]) : c);
          const l = Math.min(o, c, Number.isFinite(Number(d[3])) && Number(d[3]) > 0 ? Number(d[3]) : c);
          const v = sym.volUnit && Number.isFinite(Number(d[5])) && Number(d[5]) >= 0 ? Number(d[5]) : 0;
          const pc = Number.isFinite(Number(d[7])) && Number(d[7]) > 0 ? Number(d[7]) : NaN;
          const rawChg = Number(d[6]);
          const chgPct = Number.isFinite(rawChg) ? rawChg : (Number.isFinite(pc) && pc > 0 ? ((c - pc) / pc) * 100 : NaN);
          const histBars = [];
          if (wantHist) {
            for (const [k, off] of [[2, 13], [1, 8]]) {
              const hc = Number(d[off + 3]);
              if (!Number.isFinite(hc) || hc <= 0) continue;
              const ho = Number.isFinite(Number(d[off])) && Number(d[off]) > 0 ? Number(d[off]) : hc;
              const hh = Math.max(ho, hc, Number.isFinite(Number(d[off + 1])) ? Number(d[off + 1]) : hc);
              const hl = Math.min(ho, hc, Number.isFinite(Number(d[off + 2])) && Number(d[off + 2]) > 0 ? Number(d[off + 2]) : hc);
              const hv = sym.volUnit && Number.isFinite(Number(d[off + 4])) && Number(d[off + 4]) >= 0 ? Number(d[off + 4]) : 0;
              histBars.push([addDaysIso(date, -k), ho, hh, hl, hc, hv]);
            }
          }
          map.set(sym.id, { date, o, h, l, c, v, pc, chgPct, histBars, src: "TradingView" });
        }
        if (map.size > 0) {
          cryptoIdxHistFetched = cryptoIdxHistFetched || wantHist;
          cryptoIdxBackoff = 0;
          cryptoIdxSourceLabel = "TradingView";
          cryptoIdxLastFetchMs = Date.now();
          cryptoIdxLastMap = map;
          applyCryptoIndexBatch(map);
          return map;
        }
      } catch (_) {}

      // 2. Fallback: Coinlore (or CoinGecko) global metrics + DefiLlama stablecoin supply
      const applyGlobalFallback = async (srcLabel, tot, btcD, ethD, vol, mChg) => {
        if (!Number.isFinite(tot) || tot <= 0) return null;
        if (!Number.isFinite(defillamaStableUsd) || Date.now() - defillamaStableMs > 15 * 60000) {
          try {
            const dr = await fetchWithTimeout(DEFILLAMA_STABLES_API, { cache: "no-store" }, 8000);
            if (dr.ok) {
              const dl = await dr.json();
              const last = Array.isArray(dl) && dl.length ? dl[dl.length - 1] : null;
              const sum = Object.values((last && last.totalCirculatingUSD) || {}).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
              if (sum > 0) { defillamaStableUsd = sum; defillamaStableMs = Date.now(); }
            }
          } catch (_) {}
        }
        const stable = Number.isFinite(defillamaStableUsd) && defillamaStableUsd > 0 ? defillamaStableUsd : lastEmbeddedStableUsd();
        const btcCap = Number.isFinite(btcD) ? tot * (btcD / 100) : 0;
        const ethCap = Number.isFinite(ethD) ? tot * (ethD / 100) : 0;
        const alt = Math.max(0, tot - btcCap);
        const t3 = Math.max(0, alt - ethCap);
        const today = utcTodayIso();
        const vals = {
          TOTAL:    [tot, vol],
          TOTALES:  [Math.max(0, tot - stable), vol],
          TOTAL2:   [alt, vol],
          TOTAL2ES: [Math.max(0, alt - stable), vol],
          TOTAL3:   [t3, vol],
          TOTAL3ES: [Math.max(0, t3 - stable), vol],
          STABLES:  [stable, 0],
          "BTC.D":  [btcD, 0],
          "ETH.D":  [ethD, 0],
        };
        const map = new Map();
        for (const [id, [c, v]] of Object.entries(vals)) {
          if (!Number.isFinite(c) || c <= 0) continue;
          let pc = prevClosedIndexClose(id, today);
          let chgPct = Number.isFinite(pc) && pc > 0 ? ((c - pc) / pc) * 100 : NaN;
          if (id === "TOTAL" && Number.isFinite(mChg) && (!Number.isFinite(pc) || pc <= 0)) {
            chgPct = mChg;
            pc = c / (1 + mChg / 100);
          }
          map.set(id, { date: today, o: NaN, h: c, l: c, c, v: Number.isFinite(v) && v >= 0 ? v : 0, pc, chgPct, histBars: [], src: srcLabel });
        }
        if (map.size > 0) {
          cryptoIdxBackoff = 0;
          cryptoIdxSourceLabel = srcLabel;
          cryptoIdxLastFetchMs = Date.now();
          cryptoIdxLastMap = map;
          applyCryptoIndexBatch(map);
          return map;
        }
        return null;
      };
      try {
        const r = await fetchWithTimeout(COINLORE_GLOBAL_API, { cache: "no-store" }, 8000);
        if (!r.ok) throw new Error(`Coinlore HTTP ${r.status}`);
        const arr = await r.json();
        const g = Array.isArray(arr) ? arr[0] : null;
        const map = await applyGlobalFallback(
          "Coinlore",
          Number(g && g.total_mcap),
          Number(g && g.btc_d),
          Number(g && g.eth_d),
          Number(g && g.total_volume),
          Number(g && g.mcap_change)
        );
        if (map) return map;
      } catch (_) {}

      // 3. Tertiary fallback: CoinGecko global metrics
      try {
        const r = await fetchWithTimeout(COINGECKO_GLOBAL_API, { cache: "no-store" }, 8000);
        if (!r.ok) throw new Error(`CoinGecko HTTP ${r.status}`);
        const j = await r.json();
        const g = j && j.data;
        const map = await applyGlobalFallback(
          "CoinGecko",
          Number(g && g.total_market_cap && g.total_market_cap.usd),
          Number(g && g.market_cap_percentage && g.market_cap_percentage.btc),
          Number(g && g.market_cap_percentage && g.market_cap_percentage.eth),
          Number(g && g.total_volume && g.total_volume.usd),
          Number(g && g.market_cap_change_percentage_24h_usd)
        );
        if (map) return map;
      } catch (_) {}

      cryptoIdxBackoff = Math.min(4, cryptoIdxBackoff + 1);
      return null;
    })();
    cryptoIdxInFlight = task;
    try { return await task; } finally { if (cryptoIdxInFlight === task) cryptoIdxInFlight = null; }
  }

  function mergeCachedIdxBar(st, bar, isOhlcAuthoritative) {
    const rows = st.daily;
    if (rows.length > 0 && rows[rows.length - 1][0] === bar[0]) {
      const cur = rows[rows.length - 1];
      if (isOhlcAuthoritative && Number.isFinite(bar[1]) && bar[1] > 0) cur[1] = bar[1];
      cur[2] = Math.max(cur[2], bar[2], bar[4]);
      cur[3] = Math.min(cur[3], bar[3], bar[4]);
      cur[4] = bar[4];
      if (Number.isFinite(bar[5]) && bar[5] >= 0) cur[5] = bar[5];
    } else if (rows.length === 0 || bar[0] > rows[rows.length - 1][0]) {
      const prevC = rows.length > 0 ? rows[rows.length - 1][4] : bar[4];
      const o = Number.isFinite(bar[1]) && bar[1] > 0 ? bar[1] : prevC;
      rows.push([bar[0], o, Math.max(o, bar[2], bar[4]), Math.min(o, bar[3], bar[4]), bar[4], Math.max(0, bar[5] || 0)]);
      st.dailyIndexDirty = true;
    } else {
      return;
    }
    st.dailyVer++;
  }

  function applyCryptoIndexBatch(qMap) {
    const nowLabel = formatLocalClock(new Date());
    for (const [symId, q] of qMap) {
      const auth = q.src === "TradingView";
      if (Array.isArray(q.histBars)) {
        for (const hb of q.histBars) {
          if (hb[0] < q.date && (!EMBEDDED_INDEX_LAST_DATE || hb[0] > EMBEDDED_INDEX_LAST_DATE)) {
            recordIdxBar(symId, hb);
          }
        }
      }
      if (!EMBEDDED_INDEX_LAST_DATE || q.date > EMBEDDED_INDEX_LAST_DATE) {
        const o = Number.isFinite(q.o) && q.o > 0 ? q.o : (Number.isFinite(q.pc) && q.pc > 0 ? q.pc : q.c);
        recordIdxBar(symId, [q.date, o, Math.max(o, q.h, q.c), Math.min(o, q.l, q.c), q.c, q.v]);
      }
      if (activeSymbol && activeSymbol.id === symId) {
        if (liveEnabled && !replayActive) applyActiveCryptoIdxQuote(q, symId);
      } else {
        const st = symbolCache.get(symId);
        if (st) {
          if (Array.isArray(q.histBars)) {
            for (const hb of q.histBars) {
              if (hb[0] < q.date && (!EMBEDDED_INDEX_LAST_DATE || hb[0] > EMBEDDED_INDEX_LAST_DATE)) {
                mergeCachedIdxBar(st, hb, true);
              }
            }
          }
          if (!EMBEDDED_INDEX_LAST_DATE || q.date > EMBEDDED_INDEX_LAST_DATE) {
            mergeCachedIdxBar(st, [q.date, q.o, q.h, q.l, q.c, q.v], auth);
          }
          st.lastSyncTime = nowLabel;
        }
      }
    }
    if (_onCryptoIdxBatch) _onCryptoIdxBatch(qMap);
  }

  function applyActiveCryptoIdxQuote(q, symId) {
    if (!q || !activeSymbol || activeSymbol.id !== symId) return false;
    const auth = q.src === "TradingView";
    if (Array.isArray(q.histBars) && q.histBars.length) {
      const toAdd = q.histBars.filter((hb) => hb[0] < q.date && (!EMBEDDED_INDEX_LAST_DATE || hb[0] > EMBEDDED_INDEX_LAST_DATE) && (DAILY.length === 0 || hb[0] > DAILY[DAILY.length - 1][0]));
      if (toAdd.length) upsertDailyCandles(toAdd, true, false);
    }
    if (DAILY.length === 0) {
      const o = Number.isFinite(q.o) && q.o > 0 ? q.o : q.c;
      upsertDailyCandles([[q.date, o, Math.max(o, q.h, q.c), Math.min(o, q.l, q.c), q.c, q.v]], true, false);
    } else {
      const lastDaily = DAILY[DAILY.length - 1];
      if (q.date === lastDaily[0]) {
        const prevO = lastDaily[1], prevH = lastDaily[2], prevL = lastDaily[3], prevC = lastDaily[4], prevV = lastDaily[5];
        if (auth && Number.isFinite(q.o) && q.o > 0) lastDaily[1] = q.o;
        lastDaily[2] = Math.max(lastDaily[2], q.h, q.c);
        lastDaily[3] = Math.min(lastDaily[3], q.l, q.c);
        lastDaily[4] = q.c;
        if (Number.isFinite(q.v) && q.v >= 0) lastDaily[5] = q.v;
        if (lastDaily[1] !== prevO || lastDaily[2] !== prevH || lastDaily[3] !== prevL || lastDaily[4] !== prevC || lastDaily[5] !== prevV) {
          if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(q.date, timeframe)) {
            const bar = DATA[REAL_N - 1];
            if (timeframe === "1D") {
              bar[1] = lastDaily[1]; bar[2] = lastDaily[2]; bar[3] = lastDaily[3]; bar[4] = lastDaily[4]; bar[5] = lastDaily[5];
            } else {
              bar[2] = Math.max(bar[2], lastDaily[2]);
              bar[3] = Math.min(bar[3], lastDaily[3]);
              bar[4] = lastDaily[4];
              bar[5] = Math.max(0, bar[5] + (lastDaily[5] - prevV));
            }
            bumpGranularityVer(false, true);
            patchTailIndicators(q.c);
          } else if (!isHourly(timeframe)) {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          }
        }
      } else if (q.date > lastDaily[0]) {
        const o = auth && Number.isFinite(q.o) && q.o > 0 ? q.o : lastDaily[4];
        upsertDailyCandles([[q.date, o, Math.max(o, q.h, q.c), Math.min(o, q.l, q.c), q.c, q.v]], true, false);
      }
    }
    lastSyncTime = formatLocalClock(new Date());
    const prevClose = Number.isFinite(q.pc) && q.pc > 0 ? q.pc : getActiveDailyPrevClose();
    publishActiveQuote(q.c, prevClose, { pctOverride: q.chgPct, ext: null, status: "REG_MKT", src: "api", force: true });
    if (_checkAlerts) _checkAlerts(symId, q.c);
    setLiveStatus("live", "Live", `${q.src} real-time quote (${lastSyncTime}) \u00b7 polls every ${CRYPTO_IDX_POLL_MS / 1000}s \u00b7 Click to pause`);
    updateTzMeta();
    return true;
  }

  function scheduleCryptoIdxPoll(delayMs = CRYPTO_IDX_POLL_MS) {
    bgClearTimeout(cryptoIdxTimer);
    cryptoIdxTimer = null;
    if (!liveEnabled || !isIndexSymbol()) return;
    cryptoIdxTimer = bgSetTimeout(() => {
      cryptoIdxTimer = null;
      if (!liveEnabled || !isIndexSymbol()) return;
      if (IS_EMBED && document.hidden) return;
      syncCryptoIdxQuote(false);
    }, delayMs);
  }

  async function syncCryptoIdxQuote(showSyncing = false) {
    if (!liveEnabled || !isIndexSymbol()) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    if (showSyncing && !cryptoIdxLastMap) {
      setLiveStatus("syncing", "Syncing", `Fetching live ${sym.label} quote...`);
    }
    const qMap = await fetchCryptoIndexBatch(false);
    if (!liveEnabled || activeSymbol.id !== symId) return false;
    const q = qMap && qMap.get(symId);
    if (q) {
      applyActiveCryptoIdxQuote(q, symId);
      scheduleCryptoIdxPoll(CRYPTO_IDX_POLL_MS);
      return true;
    }
    const last = lastSyncTime || "embedded CSV";
    const retryMs = Math.min(CNBC_POLL_IDLE_MS, CRYPTO_IDX_POLL_MS * Math.pow(2, Math.max(1, cryptoIdxBackoff)));
    setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `Live index quote error \u00b7 Last ${last} \u00b7 Click to pause`);
    scheduleCryptoIdxPoll(retryMs);
    return false;
  }

  async function backfillBitstampDaily(symId, signal) {
    const cfg = BITSTAMP_BACKFILL[symId];
    if (!cfg || !activeSymbol || activeSymbol.id !== symId || DAILY.length === 0) return true;
    const cutoffIso = DAILY[0][0];
    if (cutoffIso <= cfg.earliestIso) return true;
    const cutoffTs = tsFromDateIso(cutoffIso);
    const collected = [];
    let cursor = cfg.startTs;
    try {
      for (let step = 0; step < 8 && cursor < cutoffTs; step++) {
        if (signal && signal.aborted) return false;
        const url = `${BITSTAMP_OHLC_API}/${cfg.pair}/?step=86400&limit=1000&start=${cursor}`;
        const resp = await fetch(url, { signal });
        if (!resp.ok) return false;
        const j = await resp.json();
        const ohlc = j && j.data && Array.isArray(j.data.ohlc) ? j.data.ohlc : [];
        if (!ohlc.length) break;
        let maxTs = cursor - DAY_SEC;
        for (let i = 0; i < ohlc.length; i++) {
          const b = ohlc[i];
          const ts = Number(b && b.timestamp);
          if (!Number.isFinite(ts) || ts >= cutoffTs) continue;
          const o = Number(b.open), h = Number(b.high), l = Number(b.low), c = Number(b.close), v = Number(b.volume);
          if (![o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
          const dk = new Date(ts * 1000).toISOString().slice(0, 10);
          if (dk < cutoffIso) {
            collected.push([dk, o, Math.max(o, h, l, c), Math.min(o, h, l, c), c, Number.isFinite(v) && v >= 0 ? v : 0]);
          }
          if (ts > maxTs) maxTs = ts;
        }
        const lastRawTs = Number(ohlc[ohlc.length - 1] && ohlc[ohlc.length - 1].timestamp);
        if (!Number.isFinite(lastRawTs) || lastRawTs >= cutoffTs || ohlc.length < 1000) break;
        cursor = Math.max(maxTs, lastRawTs) + DAY_SEC;
      }
      if ((signal && signal.aborted) || !activeSymbol || activeSymbol.id !== symId) return false;
      if (collected.length) {
        collected.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        upsertDailyCandles(collected, true, false);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function ensureDailyHistory(symId) {
    if (!isSpotSymbol() || activeSymbol.id !== symId || dailyFullyLoaded) return Promise.resolve();
    if (dailyAbort) return dailyLoadPromise || Promise.resolve();
    const p = isCnbcSymbol()
      ? ensureCnbcDaily(symId)
      : isQqSymbol()
        ? ensureQqDaily(symId)
        : ensureCoinbaseDaily(symId);
    dailyLoadPromise = p;
    p.finally(() => { if (dailyLoadPromise === p) dailyLoadPromise = null; });
    return p;
  }

  async function ensureCoinbaseDaily(symId) {
    if (!isSpotSymbol() || activeSymbol.id !== symId || dailyFullyLoaded || dailyAbort) return;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";

    try {
      await hydrateDailyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      if (dailyFullyLoaded && DAILY.length > 0) {
        if (dailyAbort === controller) dailyAbort = null;
        if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
          const ok = await syncFromRest(false);
          if (ok && liveEnabled && activeSymbol.id === symId && !isReplayBusy()) ensureWsSubscribed();
          scheduleIdleHourlyPrefetch();
        }
        return;
      }

      const today = utcTodayIso();
      const earliestIso = "2015-07-20";
      const firstEnd = DAILY.length > 0 ? addDaysIso(DAILY[0][0], -1) : today;
      const fetchTip = DAILY.length === 0;
      const chunks = [];
      let cEnd = firstEnd;
      while (cEnd >= earliestIso) {
        const cStart = addDaysIso(cEnd, -(MAX_CANDLES_PER_REQ - 1));
        const clampedStart = cStart < earliestIso ? earliestIso : cStart;
        chunks.push([clampedStart, cEnd]);
        if (clampedStart <= earliestIso) break;
        cEnd = addDaysIso(clampedStart, -1);
      }

      if (!chunks.length) {
        const bfOk = await backfillBitstampDaily(symId, controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return;
        if (bfOk) {
          dailyFullyLoaded = true;
          scheduleIdbSave("daily", symId, 300);
        }
        scheduleIdleHourlyPrefetch();
        return;
      }

      let emptyStreak = 0;
      let seenAny = DAILY.length > 0;
      let doneCount = 0;
      let stopFlag = false;

      const fetchOne = async (idx) => {
        const [cStart, cEndItem] = chunks[idx];
        const startedMs = Date.now();
        const isTip = idx === 0 && cEndItem >= addDaysIso(today, -2);
        const payload = await fetchCoinbaseCandles(symId, DAY_SEC, tsFromDateIso(cStart), tsFromDateIso(cEndItem), controller.signal, { isTip, forActiveTip: isTip });
        return { idx, startedMs, rows: parseDailyPayload(payload, today) };
      };

      // Fetch newest chunk first for immediate first paint.
      dailyProgress = `Loading ${activeSymbol.label} history (1/${chunks.length})\u2026`;
      scheduleDraw();
      const first = await fetchOne(0);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      doneCount = 1;
      if (first.rows.length > 0) {
        seenAny = true;
        upsertDailyCandles(first.rows, true, true);
      } else {
        emptyStreak++;
      }
      if (fetchTip) {
        lastDailyRestSyncMs = first.startedMs;
        if (first.rows.length > 0) recordCbPrevCloseFromRows(symId, first.rows, first.startedMs);
        lastSyncTime = formatLocalClock(new Date());
        refreshTitle(true);
        if (liveEnabled && isSpotSymbol() && !isReplayBusy()) ensureWsSubscribed();
      } else if (liveEnabled && activeSymbol.id === symId && !syncAbort && !isReplayBusy()) {
        syncFromRest(false);
      }

      // Fetch remaining older chunks concurrently in batches of FETCH_CONCURRENCY, committing in order.
      if (chunks.length > 1) {
        const results = new Map();
        let nextDispatch = 1;
        let nextCommit = 1;
        const commitReady = () => {
          while (results.has(nextCommit)) {
            const res = results.get(nextCommit);
            results.delete(nextCommit);
            nextCommit++;
            if (res.rows.length > 0) {
              seenAny = true;
              emptyStreak = 0;
              upsertDailyCandles(res.rows, false, false);
            } else {
              emptyStreak++;
              if (emptyStreak >= 2) { stopFlag = true; break; }
            }
          }
        };
        const worker = async (slot) => {
          if (slot > 0) await sleep(slot * 40);
          while (!stopFlag && !controller.signal.aborted && activeSymbol.id === symId) {
            const idx = nextDispatch++;
            if (idx >= chunks.length) break;
            const res = await fetchOne(idx);
            if (controller.signal.aborted || activeSymbol.id !== symId) return;
            results.set(idx, res);
            doneCount++;
            dailyProgress = `Loading ${activeSymbol.label} history (${Math.min(doneCount, chunks.length)}/${chunks.length})\u2026`;
            scheduleDraw();
            commitReady();
          }
        };
        await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, chunks.length - 1) }, (_, s) => worker(s)));
        commitReady();
      }

      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      if (!seenAny) {
        dailyError = `No daily candles available for ${activeSymbol.label} on Coinbase.`;
        dailyProgress = "";
        scheduleDraw();
        return;
      }
      flushBatchedRebuild();
      const bfOk = await backfillBitstampDaily(symId, controller.signal);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyFullyLoaded = bfOk;
      dailyProgress = "";
      pendingZoomSpan = null;
      scheduleIdbSave("daily", symId, 300);
      scheduleDraw();
      scheduleIdleHourlyPrefetch();
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${activeSymbol.label} daily candles \u2014 check network.`;
        if (liveEnabled && isSpotSymbol() && !isReplayBusy()) {
          setLiveStatus("offline", "Offline", `Unable to load ${activeSymbol.label} \u00b7 Click Retry or check network`);
        }
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  function parseHourlyPayload(payload, maxTs) {
    const out = [];
    for (const item of payload) {
      if (!Array.isArray(item) || item.length < 6) continue;
      const [ts, low, high, open, close, volume] = item;
      if (!Number.isInteger(ts) || ts % HOUR_SEC !== 0 || ts > maxTs) continue;
      const o = Number(open), h = Number(high), l = Number(low), c = Number(close), v = Number(volume);
      if (![o, h, l, c, v].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      out.push([ts, o, h, l, c, Math.max(0, v)]);
    }
    return out;
  }

  function cancelHourlyFetch() {
    if (hourlyAbort) {
      hourlyAbort.abort();
      hourlyAbort = null;
    }
    hourlyTargetStart = null;
    hourlyProgress = "";
  }

  async function ensureHourlyRange(targetStartTs) {
    if (!isSpotSymbol()) return false;
    if (isCnbcSymbol()) return ensureCnbcHourly(targetStartTs);
    if (isQqSymbol()) return ensureQqHourly(targetStartTs);
    const symId = activeSymbol.id;
    await hydrateHourlyFromIdb(symId);
    if (!activeSymbol || activeSymbol.id !== symId) return false;

    const curHour = nowHourTs();
    const wantStart = Math.max(EARLIEST_TS, Math.floor(targetStartTs / HOUR_SEC) * HOUR_SEC);
    const needRecent = hourlyLatestTs !== null && (curHour - hourlyLatestTs) >= HOUR_SEC;
    let fetchStart = null;
    let fetchEnd = null;
    const minSpanSec = (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC;

    if (hourlyEarliestTs === null) {
      fetchStart = Math.max(EARLIEST_TS, Math.min(wantStart, curHour - minSpanSec));
      fetchEnd = curHour;
    } else if (!hourlyExhausted && wantStart < hourlyEarliestTs && hourlyEarliestTs > EARLIEST_TS) {
      fetchEnd = hourlyEarliestTs - HOUR_SEC;
      fetchStart = Math.max(EARLIEST_TS, Math.min(wantStart, fetchEnd - minSpanSec));
    }

    if (fetchStart === null && !needRecent) return true;
    const effTarget = fetchStart !== null ? fetchStart : hourlyLatestTs;
    if (hourlyAbort && hourlyTargetStart !== null && hourlyTargetStart <= effTarget && !needRecent) {
      return true;
    }
    cancelHourlyFetch();

    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = effTarget;
    hourlyError = "";

    try {
      if (needRecent && hourlyLatestTs !== null) {
        await syncHourlyRecent(symId, controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      }

      if (fetchStart !== null) {
        const chunks = [];
        let cEnd = fetchEnd;
        while (cEnd >= fetchStart) {
          const cStart = Math.max(fetchStart, cEnd - minSpanSec);
          chunks.push([cStart, cEnd]);
          cEnd = cStart - HOUR_SEC;
        }

        let emptyStreak = 0;
        let doneCount = 0;
        let stopFlag = false;
        const fetchOne = async (idx) => {
          const [cStart, cEndItem] = chunks[idx];
          const startedMs = Date.now();
          const isTip = idx === 0 && cEndItem >= curHour - 2 * HOUR_SEC;
          const payload = await fetchCoinbaseCandles(symId, HOUR_SEC, cStart, cEndItem, controller.signal, { isTip, forActiveTip: isTip });
          return { idx, cStart, cEndItem, startedMs, rows: parseHourlyPayload(payload, nowHourTs()) };
        };
        const applyCommitted = (res, immediate) => {
          hourlyEarliestTs = hourlyEarliestTs === null ? res.cStart : Math.min(hourlyEarliestTs, res.cStart);
          hourlyLatestTs = hourlyLatestTs === null ? res.cEndItem : Math.max(hourlyLatestTs, res.cEndItem);
          if (res.cEndItem >= curHour) {
            lastHourlyRestSyncMs = res.startedMs;
            if (!lastSyncTime) lastSyncTime = formatLocalClock(new Date());
          }
          upsertHourlyCandles(res.rows, immediate, immediate);
          if (isHourly(timeframe) && N > 0 && immediate) refreshTitle(true);
          if (res.rows.length === 0) {
            emptyStreak++;
            if (emptyStreak >= 2) {
              hourlyExhausted = true;
              pendingZoomSpan = null;
              stopFlag = true;
            }
          } else {
            emptyStreak = 0;
          }
        };

        // Fetch newest chunk first so recent candles render in 1 RTT.
        hourlyProgress = chunks.length > 1
          ? `Loading ${activeSymbol.label} hourly (1/${chunks.length})\u2026`
          : `Loading ${activeSymbol.label} ${timeframe} candles\u2026`;
        scheduleDraw();
        const first = await fetchOne(0);
        if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        doneCount = 1;
        applyCommitted(first, true);

        if (chunks.length > 1 && !stopFlag) {
          const results = new Map();
          let nextDispatch = 1;
          let nextCommit = 1;
          const commitReady = () => {
            while (results.has(nextCommit)) {
              const res = results.get(nextCommit);
              results.delete(nextCommit);
              nextCommit++;
              applyCommitted(res, false);
              if (stopFlag) break;
            }
          };
          const worker = async (slot) => {
            if (slot > 0) await sleep(slot * 40);
            while (!stopFlag && !controller.signal.aborted && activeSymbol.id === symId) {
              const idx = nextDispatch++;
              if (idx >= chunks.length) break;
              const res = await fetchOne(idx);
              if (controller.signal.aborted || activeSymbol.id !== symId) return;
              results.set(idx, res);
              doneCount++;
              hourlyProgress = `Loading ${activeSymbol.label} hourly (${Math.min(doneCount, chunks.length)}/${chunks.length})\u2026`;
              scheduleDraw();
              commitReady();
            }
          };
          await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, chunks.length - 1) }, (_, s) => worker(s)));
          commitReady();
        }
      }

      if (controller.signal.aborted || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      flushBatchedRebuild();
      scheduleIdbSave("hourly", symId, 300);
      scheduleDraw();
      return true;
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      pendingZoomSpan = null;
      hourlyError = `Unable to load ${activeSymbol.label} hourly candles \u2014 check network.`;
      scheduleDraw();
      return false;
    } finally {
      if (hourlyAbort === controller) {
        hourlyAbort = null;
        hourlyTargetStart = null;
      }
    }
  }

  function maybeBackfillHourlyLeft() {
    if (!isSpotSymbol() || !isHourly(timeframe) || N === 0 || hourlyAbort || hourlyError || hourlyExhausted) return;
    if (hourlyEarliestTs !== null && hourlyEarliestTs <= hourlyEarliestBound()) return;
    const span = viewEnd - viewStart;
    if (viewStart > Math.max(12, span * 0.2)) return;
    const lookbackHours = Math.max(MAX_CANDLES_PER_REQ, TF_META[timeframe].hours * Math.max(60, Math.ceil(span * 0.5)));
    const baseTs = hourlyEarliestTs !== null ? hourlyEarliestTs : DATA[0][8];
    ensureHourlyRange(baseTs - lookbackHours * HOUR_SEC);
  }

  async function syncHourlyRecent(symId, signal) {
    if (hourlyLatestTs === null || activeSymbol.id !== symId) return;
    const curHour = nowHourTs();
    const startTs = Math.max(EARLIEST_TS, hourlyLatestTs - HOUR_SEC);
    if (startTs > curHour) return;
    const minSpanSec = (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC;
    const collected = [];
    let cStart = startTs;
    let reqCount = 0;
    const startedMs = Date.now();
    while (cStart <= curHour) {
      if (!liveEnabled || activeSymbol.id !== symId || (signal && signal.aborted)) return;
      const cEnd = Math.min(curHour, cStart + minSpanSec);
      if (reqCount > 0) await sleep(HOURLY_CHUNK_DELAY_MS);
      const payload = await fetchCoinbaseCandles(symId, HOUR_SEC, cStart, cEnd, signal, { isTip: true, forActiveTip: true });
      reqCount++;
      collected.push(...parseHourlyPayload(payload, curHour));
      cStart = cEnd + HOUR_SEC;
    }
    if (!liveEnabled || activeSymbol.id !== symId || (signal && signal.aborted)) return;
    hourlyLatestTs = Math.max(hourlyLatestTs, curHour);
    lastHourlyRestSyncMs = startedMs;
    upsertHourlyCandles(collected);
  }

  async function syncFromRest(showSyncing = false) {
    if (!liveEnabled || !isSpotSymbol() || syncAbort) return false;
    if (isCnbcSymbol()) return syncCnbcQuote(showSyncing);
    if (isQqSymbol()) return syncQqQuote(showSyncing);
    const symId = activeSymbol.id;
    const symLabel = activeSymbol.label;
    const controller = new AbortController();
    syncAbort = controller;
    if (showSyncing) {
      const srcName = isCoinbasePreferred(false) ? "Coinbase" : (SPOT_SOURCE_LABEL[activeSpotSource] || "fallback");
      setLiveStatus("syncing", "Syncing", `Fetching latest ${symLabel} candles from ${srcName}...`);
    }
    const syncStartedMs = Date.now();
    try {
      await probeCoinbaseHealth(false);
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const today = utcTodayIso();
      if (DAILY.length > 0) {
        let cur = addDaysIso(DAILY[DAILY.length - 1][0], -1);
        if (cur > today) cur = addDaysIso(today, -1);

        const collected = [];
        let reqCount = 0;
        while (cur <= today) {
          if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
          const maxEnd = addDaysIso(cur, MAX_CANDLES_PER_REQ - 1);
          const chunkEnd = maxEnd < today ? maxEnd : today;
          if (reqCount > 0) await sleep(CHUNK_DELAY_MS);
          if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;

          const payload = await fetchCoinbaseCandles(
            symId,
            DAY_SEC,
            tsFromDateIso(cur),
            tsFromDateIso(chunkEnd),
            controller.signal,
            { isTip: true, forActiveTip: true }
          );
          reqCount++;
          collected.push(...parseDailyPayload(payload, today));
          cur = addDaysIso(chunkEnd, 1);
        }

        if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
        upsertDailyCandles(collected);
        lastDailyRestSyncMs = syncStartedMs;
        recordCbPrevCloseFromRows(symId, collected, syncStartedMs);
      }

      if (hourlyLatestTs !== null) {
        await syncHourlyRecent(symId, controller.signal);
      }
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;

      if (DAILY.length > 0 || hourlyLatestTs !== null) {
        lastSyncTime = formatLocalClock(new Date());
      }
      if (REAL_N > 0 || DAILY.length > 0) refreshActiveQuoteFromBars(true, { syncStartedMs });
      if (ws && ws.readyState === WebSocket.OPEN && wsSubscribedId === symId) {
        setSpotLiveStatus(activeWsProvider || activeSpotSource);
      } else if (showSyncing) {
        setLiveStatus("syncing", "Syncing", `REST synced ${lastSyncTime || "just now"} \u00b7 Connecting WebSocket...`);
      }
      scheduleIdleHourlyPrefetch();
      return true;
    } catch (_) {
      return false;
    } finally {
      if (syncAbort === controller) syncAbort = null;
    }
  }

  const wsFallbackSkip = new Set();
  let wsLastTargetId = null;

  function setSpotLiveStatus(provider) {
    const src = SPOT_SOURCE_LABEL[provider] ? provider : "coinbase";
    setActiveSpotSource(src);
    const srcLabel = SPOT_SOURCE_LABEL[src] || "Coinbase";
    const last = lastSyncTime || "just now";
    const detail = src === "coinbase"
      ? `Streaming ${activeSymbol.label} live from Coinbase \u00b7 REST synced ${last} \u00b7 Click to pause`
      : `Streaming ${activeSymbol.label} live from ${srcLabel} (fallback \u00b7 auto-returning to Coinbase) \u00b7 REST synced ${last} \u00b7 Click to pause`;
    setLiveStatus("live", "Live", detail);
  }

  function pickActiveWsProvider(symId) {
    if (isCoinbasePreferred(true)) return "coinbase";
    if (!krakenMissing.has(symId) && !wsFallbackSkip.has("kraken")) return "kraken";
    if (!bitstampMissing.has(symId) && !wsFallbackSkip.has("bitstamp")) return "bitstamp";
    if (binanceUsPairCache.get(symId) !== null && !wsFallbackSkip.has("binanceus")) return "binanceus";
    return null;
  }

  function applySpotLiveTick(symId, { price, volDelta = 0, tickMs = Date.now(), open24h = NaN, tradeId = 0, source = "coinbase" }) {
    if (!liveEnabled || !isCoinbaseSymbol() || !activeSymbol || activeSymbol.id !== symId) return;
    if (!Number.isFinite(price) || price <= 0) return;

    if (tradeId > 0 && tradeId <= lastTradeId) return;

    const ms = Number.isFinite(tickMs) ? tickMs : Date.now();
    const applyDaily = lastDailyRestSyncMs > 0 && ms >= lastDailyRestSyncMs;
    const applyHourly = hourlyLatestTs !== null && lastHourlyRestSyncMs > 0 && ms >= lastHourlyRestSyncMs;
    if (!applyDaily && !applyHourly) return;
    if (tradeId > 0) lastTradeId = tradeId;

    if (liveLabelEl.textContent !== "Live" || activeSpotSource !== source) {
      reconnectAttempt = 0;
      setSpotLiveStatus(source);
    }

    const vDelta = Number.isFinite(volDelta) && volDelta > 0 ? volDelta : 0;
    const tickDate = new Date(ms).toISOString().slice(0, 10);
    let updatedActive = false;

    if (applyDaily) {
      const lastDaily = DAILY.length > 0 ? DAILY[DAILY.length - 1] : null;
      if (lastDaily && tickDate === lastDaily[0]) {
        if (price > lastDaily[2]) lastDaily[2] = price;
        if (price < lastDaily[3]) lastDaily[3] = price;
        lastDaily[4] = price;
        lastDaily[5] += vDelta;
        if (!isHourly(timeframe)) {
          const key = bucketKey(tickDate, timeframe);
          if (REAL_N > 0 && DATA[REAL_N - 1][0] === key) {
            const bar = DATA[REAL_N - 1];
            if (price > bar[2]) bar[2] = price;
            if (price < bar[3]) bar[3] = price;
            bar[4] = price;
            bar[5] += vDelta;
            bumpGranularityVer(false, true);
            patchTailIndicators(price);
          } else {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          }
          updatedActive = true;
        } else {
          bumpGranularityVer(false, false);
        }
      } else if (!lastDaily || tickDate > lastDaily[0]) {
        upsertDailyCandles([[tickDate, price, price, price, price, vDelta]]);
        if (!isHourly(timeframe)) updatedActive = true;
        clearTimeout(rolloverTimer);
        rolloverTimer = setTimeout(() => {
          rolloverTimer = null;
          if (liveEnabled) syncFromRest(false);
        }, 1500);
      }
    }

    if (applyHourly) {
      const tickHourTs = Math.floor(ms / (HOUR_SEC * 1000)) * HOUR_SEC;
      const lastH = HOURLY.length > 0 ? HOURLY[HOURLY.length - 1] : null;
      if (lastH && tickHourTs === lastH[0]) {
        if (price > lastH[2]) lastH[2] = price;
        if (price < lastH[3]) lastH[3] = price;
        lastH[4] = price;
        lastH[5] += vDelta;
        if (isHourly(timeframe)) {
          const tfSec = TF_META[timeframe].hours * HOUR_SEC;
          const bTs = tickHourTs - (tickHourTs % tfSec);
          if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
            const bar = DATA[REAL_N - 1];
            if (price > bar[2]) bar[2] = price;
            if (price < bar[3]) bar[3] = price;
            bar[4] = price;
            bar[5] += vDelta;
            bumpGranularityVer(true, true);
            patchTailIndicators(price);
          } else {
            bumpGranularityVer(true, false);
            rebuildTimeframe();
          }
          updatedActive = true;
        } else {
          bumpGranularityVer(true, false);
        }
      } else if (!lastH || tickHourTs > lastH[0]) {
        hourlyLatestTs = Math.max(hourlyLatestTs, tickHourTs);
        upsertHourlyCandles([[tickHourTs, price, price, price, price, vDelta]]);
        if (isHourly(timeframe)) updatedActive = true;
        clearTimeout(hourlyRolloverTimer);
        hourlyRolloverTimer = setTimeout(() => {
          hourlyRolloverTimer = null;
          if (liveEnabled) syncFromRest(false);
        }, 1500);
      }
    }

    if (updatedActive || applyDaily) publishActiveQuote(price, getActiveDailyPrevClose(open24h, true), { src: "api" });
    if (_checkAlerts) _checkAlerts(activeSymbol.id, price);
  }

  function resetStaleTimer(timeoutMs = WS_STALE_MS) {
    clearTimeout(staleTimer);
    if (!liveEnabled) return;
    staleTimer = setTimeout(() => {
      if (ws && liveEnabled) {
        if (activeWsProvider === "coinbase") probeCoinbaseHealth(true);
        try { ws.close(); } catch (_) {}
      }
    }, timeoutMs);
  }

  function closeWs() {
    clearTimeout(staleTimer);
    staleTimer = null;
    wsSubscribedId = null;
    activeWsProvider = null;
    wsGotFreshTick = false;
    if (!ws) return;
    const sock = ws;
    ws = null;
    sock.onopen = sock.onmessage = sock.onerror = sock.onclose = null;
    try { sock.close(); } catch (_) {}
  }

  function ensureWsSubscribed() {
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    const targetId = activeSymbol.id;
    if (targetId !== wsLastTargetId) {
      wsLastTargetId = targetId;
      wsFallbackSkip.clear();
    }
    const wantProvider = pickActiveWsProvider(targetId);
    if (ws && ws.readyState === WebSocket.OPEN && activeWsProvider === wantProvider) {
      if (wsSubscribedId === targetId) return;
      try {
        if (activeWsProvider === "coinbase") {
          if (wsSubscribedId) {
            ws.send(JSON.stringify({ type: "unsubscribe", product_ids: [wsSubscribedId], channels: ["ticker"] }));
          }
          ws.send(JSON.stringify({ type: "subscribe", product_ids: [targetId], channels: ["ticker"] }));
          wsSubscribedId = targetId;
          wsGotFreshTick = false;
          resetStaleTimer();
          return;
        }
        if (activeWsProvider === "kraken") {
          if (wsSubscribedId) {
            const oldKr = wsSubscribedId.replace("-", "/");
            ws.send(JSON.stringify({ method: "unsubscribe", params: { channel: "ticker", symbol: [oldKr] } }));
            ws.send(JSON.stringify({ method: "unsubscribe", params: { channel: "trade", symbol: [oldKr] } }));
          }
          const newKr = targetId.replace("-", "/");
          ws.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: [newKr] } }));
          ws.send(JSON.stringify({ method: "subscribe", params: { channel: "trade", symbol: [newKr], snapshot: false } }));
          wsSubscribedId = targetId;
          wsGotFreshTick = false;
          lastTradeId = 0;
          resetStaleTimer();
          return;
        }
      } catch (_) {
        connectWs();
        return;
      }
      connectWs();
      return;
    }
    if (!ws || (ws.readyState === WebSocket.OPEN && activeWsProvider !== wantProvider)) connectWs();
  }

  function scheduleReconnect() {
    bgClearTimeout(reconnectTimer);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    const delay = Math.min(30000, 1000 * Math.pow(2, reconnectAttempt));
    reconnectAttempt++;
    const secs = Math.max(1, Math.round(delay / 1000));
    const label = navigator.onLine ? "Reconnecting" : "Offline";
    const last = lastSyncTime || "embedded CSV";
    setLiveStatus("offline", label, `Retrying in ${secs}s \u00b7 Last synced ${last} \u00b7 Click to pause`);
    reconnectTimer = bgSetTimeout(async () => {
      reconnectTimer = null;
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      wsFallbackSkip.clear();
      const ok = await syncFromRest(true);
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      if (ok) connectWs();
      else scheduleReconnect();
    }, delay);
  }

  function connectWs() {
    closeWs();
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    const targetId = activeSymbol.id;
    if (targetId !== wsLastTargetId) {
      wsLastTargetId = targetId;
      wsFallbackSkip.clear();
    }
    const provider = pickActiveWsProvider(targetId);
    if (!provider) {
      // No WS provider supports this symbol right now; keep REST polling active
      const last = lastSyncTime || "just now";
      const srcLabel = SPOT_SOURCE_LABEL[activeSpotSource] || "fallback";
      setLiveStatus("live", "Live", `${activeSymbol.label} REST polling via ${srcLabel} \u00b7 Last synced ${last} \u00b7 Click to pause`);
      return;
    }
    const wsUrl = provider === "coinbase"
      ? WS_URL
      : provider === "kraken"
        ? KRAKEN_WS_URL
        : provider === "bitstamp"
          ? BITSTAMP_WS_URL
          : BINANCE_US_WS_URL;
    let sock;
    try {
      sock = new WebSocket(wsUrl);
    } catch (_) {
      if (provider !== "coinbase") {
        wsFallbackSkip.add(provider);
        connectWs();
      } else {
        cbWsFailCount++;
        if (cbWsFailCount >= 2) {
          cbWsDownUntil = Date.now() + CB_RECOVERY_PROBE_MS;
          scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
          connectWs();
        } else {
          scheduleReconnect();
        }
      }
      return;
    }
    ws = sock;
    activeWsProvider = provider;
    wsGotFreshTick = false;
    resetStaleTimer(WS_CONNECT_TIMEOUT_MS);

    const krSym = targetId.replace("-", "/");
    const bsPair = targetId.replace("-", "").toLowerCase();
    const buPair = (binanceUsPairCache.get(targetId) || `${targetId.split("-")[0]}USD`).toLowerCase();

    sock.onopen = () => {
      if (ws !== sock || !liveEnabled || !isCoinbaseSymbol() || activeSymbol.id !== targetId) {
        try { sock.close(); } catch (_) {}
        return;
      }
      wsSubscribedId = targetId;
      lastWsMsgMs = Date.now();
      try {
        if (provider === "coinbase") {
          sock.send(JSON.stringify({ type: "subscribe", product_ids: [targetId], channels: ["ticker"] }));
        } else if (provider === "kraken") {
          sock.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: [krSym] } }));
          sock.send(JSON.stringify({ method: "subscribe", params: { channel: "trade", symbol: [krSym], snapshot: false } }));
        } else if (provider === "bitstamp") {
          sock.send(JSON.stringify({ event: "bts:subscribe", data: { channel: `live_trades_${bsPair}` } }));
        } else {
          sock.send(JSON.stringify({ method: "SUBSCRIBE", params: [`${buPair}@miniTicker`], id: 1 }));
          reconnectAttempt = 0;
          setSpotLiveStatus("binanceus");
        }
      } catch (_) {
        try { sock.close(); } catch (_) {}
        return;
      }
      resetStaleTimer();
    };

    sock.onmessage = (ev) => {
      if (ws !== sock || !liveEnabled || !isCoinbaseSymbol()) return;
      lastWsMsgMs = Date.now();
      resetStaleTimer();
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }

      if (provider === "coinbase") {
        if (msg.type === "subscriptions") {
          reconnectAttempt = 0;
          if (cbHealth.state === "up") setSpotLiveStatus("coinbase");
          return;
        }
        if (msg.type !== "ticker" || msg.product_id !== activeSymbol.id) return;
        const price = Number(msg.price);
        if (!Number.isFinite(price) || price <= 0) return;
        const parsedMs = msg.time ? Date.parse(msg.time) : Date.now();
        const tickMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
        const ageMs = Date.now() - tickMs;
        if (ageMs > CB_STALE_TRADE_MS) {
          if (msg.product_id === "BTC-USD") {
            const mins = Math.max(1, Math.round(ageMs / 60000));
            markCoinbaseDown(`feed stale ${mins}m`);
          } else {
            probeCoinbaseHealth(true);
          }
          return;
        }
        wsGotFreshTick = true;
        cbWsFailCount = 0;
        cbWsDownUntil = 0;
        if (msg.product_id === "BTC-USD") {
          cbHealth.state = "up";
          cbHealth.checkedAt = Date.now();
        }
        if (liveLabelEl.textContent !== "Live" || activeSpotSource !== "coinbase") {
          reconnectAttempt = 0;
          setSpotLiveStatus("coinbase");
        }
        applySpotLiveTick(msg.product_id, {
          price,
          volDelta: Number(msg.last_size),
          tickMs,
          open24h: Number(msg.open_24h),
          tradeId: typeof msg.trade_id === "number" ? msg.trade_id : 0,
          source: "coinbase",
        });
        return;
      }

      if (provider === "kraken") {
        if (msg.channel === "heartbeat" || msg.channel === "status") return;
        if (msg.method === "subscribe") {
          if (msg.success === false && msg.symbol === activeSymbol.id.replace("-", "/")) {
            krakenMissing.add(activeSymbol.id);
            wsFallbackSkip.add("kraken");
            connectWs();
          } else if (msg.success === true && msg.result && msg.result.channel === "ticker") {
            reconnectAttempt = 0;
            setSpotLiveStatus("kraken");
          }
          return;
        }
        const curKr = activeSymbol.id.replace("-", "/");
        if (msg.channel === "ticker" && Array.isArray(msg.data)) {
          for (const d of msg.data) {
            if (!d || d.symbol !== curKr) continue;
            const px = Number(d.last);
            if (!Number.isFinite(px) || px <= 0) continue;
            wsGotFreshTick = true;
            const chg = Number(d.change);
            const op = Number.isFinite(chg) ? px - chg : NaN;
            const tMs = d.timestamp ? Date.parse(d.timestamp) : Date.now();
            applySpotLiveTick(activeSymbol.id, { price: px, volDelta: 0, tickMs: tMs, open24h: op, tradeId: 0, source: "kraken" });
          }
        } else if (msg.channel === "trade" && Array.isArray(msg.data)) {
          for (const d of msg.data) {
            if (!d || d.symbol !== curKr) continue;
            const px = Number(d.price);
            if (!Number.isFinite(px) || px <= 0) continue;
            wsGotFreshTick = true;
            const tMs = d.timestamp ? Date.parse(d.timestamp) : Date.now();
            applySpotLiveTick(activeSymbol.id, {
              price: px,
              volDelta: Number(d.qty),
              tickMs: tMs,
              open24h: NaN,
              tradeId: Number(d.trade_id) || 0,
              source: "kraken",
            });
          }
        }
        return;
      }

      if (provider === "bitstamp") {
        if (msg.event === "bts:subscription_succeeded") {
          reconnectAttempt = 0;
          setSpotLiveStatus("bitstamp");
          return;
        }
        if (msg.event === "trade" && msg.data) {
          const px = Number(msg.data.price);
          if (!Number.isFinite(px) || px <= 0) return;
          wsGotFreshTick = true;
          const tSec = Number(msg.data.timestamp);
          const tMs = Number.isFinite(tSec) && tSec > 1e9 ? tSec * 1000 : Date.now();
          applySpotLiveTick(activeSymbol.id, {
            price: px,
            volDelta: Number(msg.data.amount),
            tickMs: tMs,
            open24h: NaN,
            tradeId: Number(msg.data.id) || 0,
            source: "bitstamp",
          });
        }
        return;
      }

      if (provider === "binanceus" && msg.e === "24hrMiniTicker") {
        const px = Number(msg.c);
        if (!Number.isFinite(px) || px <= 0) return;
        wsGotFreshTick = true;
        applySpotLiveTick(activeSymbol.id, {
          price: px,
          volDelta: 0,
          tickMs: Number(msg.E) || Date.now(),
          open24h: Number(msg.o),
          tradeId: 0,
          source: "binanceus",
        });
      }
    };

    sock.onerror = () => {
      if (ws === sock) {
        try { sock.close(); } catch (_) {}
      }
    };

    sock.onclose = () => {
      if (ws !== sock) return;
      const hadFresh = wsGotFreshTick;
      const closedProvider = activeWsProvider;
      ws = null;
      wsSubscribedId = null;
      activeWsProvider = null;
      wsGotFreshTick = false;
      clearTimeout(staleTimer);
      staleTimer = null;
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      if (closedProvider === "coinbase") {
        if (!hadFresh) {
          cbWsFailCount++;
          probeCoinbaseHealth(true).then((up) => {
            if (!liveEnabled || !isCoinbaseSymbol() || ws) return;
            if (!up) {
              connectWs();
            } else if (cbWsFailCount >= 2) {
              cbWsDownUntil = Date.now() + CB_RECOVERY_PROBE_MS;
              scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
              connectWs();
            } else {
              scheduleReconnect();
            }
          });
          return;
        }
        scheduleReconnect();
        return;
      }
      if (!hadFresh) {
        wsFallbackSkip.add(closedProvider);
        const nextProv = pickActiveWsProvider(activeSymbol.id);
        if (nextProv) { connectWs(); return; }
      }
      scheduleReconnect();
    };
  }

  _onCoinbaseStatusChange = (status) => {
    if (status === "down") {
      if (liveEnabled && isCoinbaseSymbol()) {
        if (activeWsProvider === "coinbase") closeWs();
        wsFallbackSkip.clear();
        lastTradeId = 0;
        if (!syncAbort && !dailyAbort) {
          syncFromRest(false).then((ok) => {
            if (!liveEnabled || !isCoinbaseSymbol()) return;
            if (ok && (!ws || activeWsProvider === "coinbase")) connectWs();
            else if (!ws && !reconnectTimer) connectWs();
          });
        } else if (!ws) {
          connectWs();
        }
      }
      if (typeof isWatchlistVisible === "function" && isWatchlistVisible() && wlWsProvider === "coinbase") {
        closeWatchlistWs();
        wlWsRetry = 0;
        syncWatchlistWs();
        ensureWatchlistCbPrevCloses(false);
      }
    } else if (status === "up") {
      wsFallbackSkip.clear();
      cbPrevCloseFailed.clear();
      if (liveEnabled && isCoinbaseSymbol()) {
        const wasOnFallback = activeWsProvider && activeWsProvider !== "coinbase";
        const wasRestFallback = activeSpotSource !== "coinbase";
        if (wasOnFallback || wasRestFallback || !ws) {
          if (syncAbort) { syncAbort.abort(); syncAbort = null; }
          closeWs();
          lastTradeId = 0;
          reconnectAttempt = 0;
          setActiveSpotSource("coinbase");
          syncFromRest(false).then((ok) => {
            if (!liveEnabled || !isCoinbaseSymbol()) return;
            if (ok && !ws) connectWs();
            else if (!ws && !reconnectTimer) scheduleReconnect();
          });
        }
      } else if (isCoinbaseSymbol()) {
        setActiveSpotSource("coinbase");
      }
      if (typeof isWatchlistVisible === "function" && isWatchlistVisible() && wlWsProvider !== "coinbase") {
        closeWatchlistWs();
        wlWsRetry = 0;
        syncWatchlistWs();
        ensureWatchlistCbPrevCloses(true);
      }
    }
  };

  function ensureReconcileTimer() {
    bgClearTimeout(reconcileTimer);
    reconcileTimer = bgSetTimeout(async () => {
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      if (IS_EMBED && document.hidden) return;
      if (cbHealth.state === "down" || cbWsDownUntil > 0) {
        if (!cbRecoveryTimer) scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
      }
      const wsOpen = ws && ws.readyState === WebSocket.OPEN;
      if (wsOpen && lastWsMsgMs > 0 && Date.now() - lastWsMsgMs > WS_STALE_MS) {
        if (activeWsProvider === "coinbase") probeCoinbaseHealth(true);
        try { ws.close(); } catch (_) {}
        return;
      }
      if (!document.hidden || !wsOpen) {
        const ok = await syncFromRest(false);
        if (ok && liveEnabled && isCoinbaseSymbol() && !ws && !reconnectTimer) connectWs();
      }
    }, REST_RECONCILE_MS, true);
  }

  function stopLiveTimersAndAbort() {
    if (syncAbort) {
      syncAbort.abort();
      syncAbort = null;
    }
    bgClearTimeout(reconnectTimer);
    bgClearTimeout(reconcileTimer);
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    clearTimeout(rolloverTimer);
    clearTimeout(hourlyRolloverTimer);
    reconnectTimer = reconcileTimer = cnbcPollTimer = cryptoIdxTimer = rolloverTimer = hourlyRolloverTimer = null;
  }

  async function startLive() {
    if (!hasLiveFeed()) return;
    liveEnabled = true;
    liveBtn.disabled = false;
    if (displayedActiveQuote && activeSymbol && displayedActiveQuote.symId === activeSymbol.id) {
      syncActiveQuoteDom();
    }
    reconnectAttempt = 0;
    bgClearTimeout(reconnectTimer);
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    reconnectTimer = cnbcPollTimer = cryptoIdxTimer = null;

    if (isIndexSymbol()) {
      bgClearTimeout(reconcileTimer);
      reconcileTimer = null;
      closeWs();
      await syncCryptoIdxQuote(true);
      return;
    }

    if (isPollSymbol()) {
      bgClearTimeout(reconcileTimer);
      reconcileTimer = null;
      closeWs();
      if (DAILY.length === 0 && !isHourly(timeframe) && !dailyFullyLoaded) {
        setLiveStatus("syncing", "Syncing", `Loading ${activeSymbol.label} from ${activeSymbol.source}...`);
        if (!dailyAbort) ensureDailyHistory(activeSymbol.id);
        return;
      }
      if (isQqSymbol()) await syncQqQuote(true);
      else await syncCnbcQuote(true);
      return;
    }

    ensureReconcileTimer();
    if (DAILY.length === 0 && !isHourly(timeframe) && !dailyFullyLoaded) {
      setLiveStatus("syncing", "Syncing", `Loading ${activeSymbol.label} from Coinbase...`);
      if (!dailyAbort) ensureDailyHistory(activeSymbol.id);
      return;
    }
    if (isCoinbaseSymbol() && DAILY.length === 0 && isHourly(timeframe)) {
      ensureCbPrevClose(activeSymbol.id);
    }
    const ok = await syncFromRest(true);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    if (ok) ensureWsSubscribed();
    else scheduleReconnect();
  }

  function stopLive() {
    liveEnabled = false;
    stopLiveTimersAndAbort();
    closeWs();
    if (hasLiveFeed()) {
      const last = lastSyncTime || (isIndexSymbol() ? "embedded CSV" : "cache");
      setLiveStatus("paused", "Paused", `Live sync paused \u00b7 Last synced ${last} \u00b7 Click to resume`);
    }
    resetTitle();
  }

  function suspendLiveForIndex() {
    stopLiveTimersAndAbort();
    closeWs();
    liveBtn.disabled = true;
    const lastDate = DAILY.length > 0 ? DAILY[DAILY.length - 1][0] : "none";
    setLiveStatus(
      "snapshot",
      "Snapshot",
      `Embedded daily index (${activeSymbol.source} \u00b7 through ${lastDate}) \u00b7 Run update_crypto_data.py && build_market_charts.py to refresh`
    );
  }

  liveBtn.addEventListener("click", () => {
    if (!hasLiveFeed()) return;
    liveEnabled ? stopLive() : startLive();
  });

  window.addEventListener("online", async () => {
    if (!liveEnabled || !hasLiveFeed()) return;
    if (isIndexSymbol()) {
      cryptoIdxBackoff = 0;
      cryptoIdxLastFetchMs = 0;
      bgClearTimeout(cryptoIdxTimer);
      cryptoIdxTimer = null;
      await syncCryptoIdxQuote(true);
      return;
    }
    if (isPollSymbol()) {
      bgClearTimeout(cnbcPollTimer);
      cnbcPollTimer = null;
      if (isQqSymbol()) await syncQqQuote(true);
      else await syncCnbcQuote(true);
      return;
    }
    reconnectAttempt = 0;
    wsFallbackSkip.clear();
    bgClearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (cbHealth.state === "down") await probeCoinbaseHealth(true);
    const ok = await syncFromRest(!ws);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    if (ok && !ws) connectWs();
    else if (!ok && !ws && !reconnectTimer) scheduleReconnect();
  });

  window.addEventListener("offline", () => {
    if (!liveEnabled || !hasLiveFeed()) return;
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    bgClearTimeout(cbRecoveryTimer);
    cnbcPollTimer = cryptoIdxTimer = cbRecoveryTimer = null;
    closeWs();
    const last = lastSyncTime || (isIndexSymbol() ? "embedded CSV" : "cache");
    setLiveStatus("offline", "Offline", `Waiting for network \u00b7 Last synced ${last} \u00b7 Click to pause`);
  });

  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) return;
    if (indicatorsDirty && REAL_N > 0) {
      patchTailIndicators(DATA[REAL_N - 1][4]);
      recomputeExtraIndicators();
      scheduleDraw();
    }
    syncActiveQuoteDom();
    if (cbHealth.state === "down" && navigator.onLine && Date.now() - cbHealth.checkedAt >= CB_RECOVERY_PROBE_MS) {
      probeCoinbaseHealth(true);
    }
    if (!liveEnabled || !hasLiveFeed()) return;
    if (isIndexSymbol()) {
      if (Date.now() - cryptoIdxLastFetchMs >= CRYPTO_IDX_POLL_MS) {
        bgClearTimeout(cryptoIdxTimer);
        cryptoIdxTimer = null;
        await syncCryptoIdxQuote(false);
      } else if (!cryptoIdxTimer) {
        scheduleCryptoIdxPoll(Math.max(500, CRYPTO_IDX_POLL_MS - (Date.now() - cryptoIdxLastFetchMs)));
      }
      return;
    }
    if (isPollSymbol()) {
      bgClearTimeout(cnbcPollTimer);
      cnbcPollTimer = null;
      cnbcPollIsWatchdog = false;
      if (_isWatchlistOwnedCnbc && _isWatchlistOwnedCnbc()) {
        scheduleCnbcPoll(CNBC_POLL_REG_MS);
        return;
      }
      if (isQqSymbol()) await syncQqQuote(false);
      else await syncCnbcQuote(false);
      return;
    }
    const ok = await syncFromRest(false);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    if (ok && !ws && !reconnectTimer) connectWs();
    else if (!ok && !ws && !reconnectTimer) scheduleReconnect();
  });

  window.addEventListener("beforeunload", () => {
    for (const key of Array.from(idbSaveTimers.keys())) {
      const idx = key.indexOf(":");
      if (idx > 0) flushIdbSave(key.slice(0, idx), key.slice(idx + 1));
    }
    cancelDailyFetch();
    cancelHourlyFetch();
    bgClearTimeout(quoteFlushTimer);
    quoteFlushTimer = null;
    closeWs();
    if (bgWorker) { try { bgWorker.terminate(); } catch (_) {} bgWorker = null; }
  });

  // --- Symbol picker UI & switching ---
  let pickerOpen = false;
  let pickerCat = "all"; // all | crypto | stock | index
  let pickerItems = [];
  let pickerSelIdx = 0;

  async function loadCoinbaseProducts() {
    if (productsFetchState === "loading" || productsFetchState === "loaded") return;
    productsFetchState = "loading";
    if (pickerOpen) renderSymbolList();
    try {
      const resp = await fetchWithTimeout(`${CB_API}/products`, {}, SPOT_FETCH_TIMEOUT_MS);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const list = await resp.json();
      if (!Array.isArray(list)) throw new Error("Unexpected products payload");
      const extras = [];
      for (const p of list) {
        if (!p || p.quote_currency !== "USD" || p.status !== "online" || p.trading_disabled) continue;
        const id = String(p.id || "").toUpperCase();
        const base = String(p.base_currency || "").toUpperCase();
        if (!id || !base || POPULAR_IDS.has(id)) continue;
        const existing = SYMBOL_BY_ID.get(id);
        const entry = existing || makeSpot(base, p.display_name || `${base}/USD`);
        if (!existing) SYMBOL_BY_ID.set(id, entry);
        extras.push(entry);
      }
      extras.sort((a, b) => (a.base < b.base ? -1 : a.base > b.base ? 1 : 0));
      allCoinbaseProducts = extras;
      productsFetchState = "loaded";
    } catch (_) {
      productsFetchState = "error";
    }
    if (pickerOpen) renderSymbolList();
  }

  function matchScore(sym, q, qDot, qBase, qLower, wantCrypto) {
    const hasCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(qLower);
    const qUp = qLower.toUpperCase();
    if (sym.kind === "stock") {
      if (wantCrypto) return -1;
      const t = sym.ticker;
      const tNoDot = t.includes(".") ? t.replace(/\./g, "") : t;
      if (q) {
        if (t === qDot || tNoDot === q) return 0;
        if (t.startsWith(qDot) || tNoDot.startsWith(q)) return 1;
      }
      const al = sym.aliases;
      if (al && al.length) {
        for (let i = 0; i < al.length; i++) {
          const a = al[i];
          if ((q && (a === q || a === qDot)) || (hasCjk && a === qUp)) return 0;
          if ((q && (a.startsWith(q) || a.startsWith(qDot))) || (hasCjk && a.startsWith(qUp))) return 1;
        }
      }
      const descL = sym.descL || (sym.desc || "").toLowerCase();
      if (qLower.length >= 2 || hasCjk) {
        if (descL.startsWith(qLower) || descL.includes(` ${qLower}`) || descL.includes(`\u00b7 ${qLower}`)) return 2;
        if ((q && tNoDot.includes(q)) || descL.includes(qLower)) return 3;
      } else if (q && tNoDot.includes(q)) {
        return 3;
      }
      return -1;
    }
    const idN = normNoDot(sym.id);
    const idD = normQuery(sym.id);
    const lblN = normNoDot(sym.label);
    const base = sym.base || "";
    const aliases = sym.aliases || [];
    if (q) {
      if (idN === q || idD === qDot || lblN === q || (base && (base === q || base === qBase))) return 0;
    }
    if (aliases.some((a) => (q && (a === q || a === qBase)) || (hasCjk && a === qUp))) return 0;
    if (q) {
      if ((base && (base.startsWith(q) || base.startsWith(qBase))) || lblN.startsWith(q) || idN.startsWith(q) || idD.startsWith(qDot)) return 1;
    }
    if (aliases.some((a) => (q && (a.startsWith(q) || a.startsWith(qBase))) || (hasCjk && a.startsWith(qUp)))) return 1;
    const descL = sym.descL || (sym.desc || "").toLowerCase();
    if (qLower && (descL.startsWith(qLower) || descL.includes(` ${qLower}`) || descL.includes(`\u00b7 ${qLower}`))) return 2;
    if ((q && (lblN.includes(q) || idN.includes(q))) || (qLower && descL.includes(qLower))) return 3;
    return -1;
  }

  function setPickerCat(cat) {
    pickerCat = cat;
    for (const b of symTabBtns) {
      const on = b.dataset.cat === cat;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    }
    renderSymbolList();
    symSearch.focus();
  }

  for (const b of symTabBtns) {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      setPickerCat(b.dataset.cat);
    });
  }

  let cnbcLookupTimer = null;
  let cnbcLookupAbort = null;
  let cnbcLookupQuery = "";
  let cnbcLookupResults = [];
  let cnbcLookupState = "idle"; // idle | loading | done

  function cancelCnbcLookup(reset = false) {
    if (cnbcLookupTimer) { clearTimeout(cnbcLookupTimer); cnbcLookupTimer = null; }
    if (cnbcLookupAbort) { cnbcLookupAbort.abort(); cnbcLookupAbort = null; }
    if (reset) { cnbcLookupQuery = ""; cnbcLookupResults = []; cnbcLookupState = "idle"; }
  }

  function scheduleCnbcLookup(raw) {
    const key = raw.toUpperCase();
    if (key === cnbcLookupQuery && (cnbcLookupState === "loading" || cnbcLookupState === "done")) return;
    cancelCnbcLookup(false);
    cnbcLookupQuery = key;
    cnbcLookupResults = [];
    cnbcLookupState = "loading";
    cnbcLookupTimer = setTimeout(async () => {
      cnbcLookupTimer = null;
      const controller = new AbortController();
      cnbcLookupAbort = controller;
      try {
        const url = `${CNBC_SYMLOOKUP_API}?prefix=${encodeURIComponent(raw)}&partnerId=20023&pgsize=20&output=json`;
        const resp = await fetch(url, { signal: controller.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const arr = await resp.json();
        if (controller.signal.aborted || cnbcLookupQuery !== key) return;
        const hits = [];
        if (Array.isArray(arr)) {
          for (let i = 1; i < arr.length; i++) {
            const it = arr[i];
            if (!it || !it.symbolName) continue;
            const symName = String(it.symbolName).toUpperCase();
            const type = String(it.issueType || "").toUpperCase();
            const name = String(it.companyName || "");
            const isFx = type === "CURRENCY" || symName.endsWith("=");
            const isFut = type === "DERIVATIVE" || symName.startsWith("@");
            const isIdx = type === "INDEX" || symName.startsWith(".");
            if (!isFx && !isFut && !isIdx) continue;
            // Skip clearly expired futures contracts (pre-2026 expiry tag).
            if (isFut && /\([A-Z][a-z]{2}'(0\d|1\d|2[0-5])\)/.test(name)) continue;
            hits.push({
              symbolName: symName,
              companyName: name,
              exchangeName: String(it.exchangeName || ""),
              issueType: type,
              cat: isFx ? "fx" : isFut ? "fut" : "index",
            });
          }
        }
        cnbcLookupResults = hits;
        cnbcLookupState = "done";
        if (pickerOpen && symSearch.value.trim().toUpperCase() === key) {
          renderSymbolList(true);
        }
      } catch (_) {
        if (controller.signal.aborted || cnbcLookupQuery !== key) return;
        cnbcLookupResults = [];
        cnbcLookupState = "done";
        if (pickerOpen && symSearch.value.trim().toUpperCase() === key && !pickerItems.length) {
          renderSymbolList(true);
        }
      } finally {
        if (cnbcLookupAbort === controller) cnbcLookupAbort = null;
      }
    }, 220);
  }

  function renderSymbolList(fromLookup = false) {
    ensureStocksParsed();
    const raw = symSearch.value.trim();
    const prevSel = pickerSelIdx;
    symList.innerHTML = "";
    pickerItems = [];

    const appendSection = (title) => {
      const el = document.createElement("div");
      el.className = "sym-sec";
      el.textContent = title;
      symList.appendChild(el);
    };

    const appendOpt = (sym, onPick = null) => {
      const idx = pickerItems.length;
      pickerItems.push({ sym, onPick });
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sym-opt" + (sym.id === activeSymbol.id ? " active" : "");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(sym.id === activeSymbol.id));
      btn.dataset.idx = String(idx);
      const idSpan = document.createElement("span");
      idSpan.className = "sym-id";
      idSpan.textContent = sym.label;
      const right = document.createElement("span");
      right.className = "sym-right";
      const descSpan = document.createElement("span");
      descSpan.className = "sym-desc";
      descSpan.textContent = sym.desc || sym.source;
      right.appendChild(descSpan);
      if (sym.tag) {
        const tagSpan = document.createElement("span");
        tagSpan.className = "sym-tag";
        tagSpan.textContent = sym.tag;
        right.appendChild(tagSpan);
      }
      btn.append(idSpan, right);
      btn.addEventListener("click", () => (onPick ? onPick() : setSymbol(sym.id)));
      symList.appendChild(btn);
    };

    if (!raw) {
      cancelCnbcLookup(true);
      const nStocks = totalStockCount();
      const nHk = totalHkCount();
      const nCn = totalCnCount();
      const nFx = FX_POPULAR.length + allFx.length;
      const nFut = FUT_DEFS.length;
      if (pickerCat === "all" || pickerCat === "crypto") {
        appendSection("Popular Crypto");
        const list = pickerCat === "all" ? POPULAR_COINS.slice(0, 6) : POPULAR_COINS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "stock") {
        appendSection("Popular US Stocks & ETFs");
        const list = pickerCat === "all" ? POPULAR_STOCKS.slice(0, 6) : POPULAR_STOCKS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "hk") {
        appendSection("Popular Hong Kong Stocks & ETFs (HKEX)");
        const list = pickerCat === "all" ? POPULAR_HK_STOCKS.slice(0, 6) : POPULAR_HK_STOCKS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "cn") {
        appendSection("Popular China Stocks & ETFs (SH / SZ / STAR)");
        const list = pickerCat === "all" ? POPULAR_CN_STOCKS.slice(0, 6) : POPULAR_CN_STOCKS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "fx") {
        appendSection("Popular Forex & Spot Metals");
        const list = pickerCat === "all" ? FX_POPULAR.slice(0, 5) : FX_POPULAR;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "fut") {
        appendSection(pickerCat === "all" ? "Popular Futures" : "Popular Continuous Futures");
        const list = pickerCat === "all" ? FUT_POPULAR.slice(0, 5) : FUT_POPULAR;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "index") {
        appendSection("US Market & Dollar Indices");
        const uList = pickerCat === "all" ? US_INDEX_DEFS.slice(0, 4).concat([US_INDEX_DEFS[US_INDEX_DEFS.length - 1]]) : US_INDEX_DEFS;
        for (const s of uList) appendOpt(s);
        if (pickerCat === "all") {
          appendSection("Global Market Indices (CN / HK / JP / KR / DE)");
          for (const s of [
            CN_INDEX_DEFS[0], CN_INDEX_DEFS[1], HK_INDEX_DEFS[0], HK_INDEX_DEFS[1],
            JP_INDEX_DEFS[0], JP_INDEX_DEFS[1], KR_INDEX_DEFS[0], KR_INDEX_DEFS[2],
            DE_INDEX_DEFS[0],
          ]) appendOpt(s);
        } else {
          appendSection(`China Indices (${CN_INDEX_DEFS.length})`);
          for (const s of CN_INDEX_DEFS) appendOpt(s);
          appendSection(`Hong Kong Indices (${HK_INDEX_DEFS.length})`);
          for (const s of HK_INDEX_DEFS) appendOpt(s);
          appendSection(`Japan Indices (${JP_INDEX_DEFS.length})`);
          for (const s of JP_INDEX_DEFS) appendOpt(s);
          appendSection(`South Korea Indices (${KR_INDEX_DEFS.length})`);
          for (const s of KR_INDEX_DEFS) appendOpt(s);
          appendSection(`Germany Indices (${DE_INDEX_DEFS.length})`);
          for (const s of DE_INDEX_DEFS) appendOpt(s);
        }
        appendSection(INDICES_RAW.length > 0 ? "Crypto Market Cap & Dominance" : "Crypto Indices (no CSV)");
        const cList = pickerCat === "all" ? INDEX_DEFS.slice(0, 4) : INDEX_DEFS;
        for (const s of cList) appendOpt(s);
      }
      if (pickerCat === "crypto") {
        if (productsFetchState === "loaded") {
          appendSection(`All Coinbase USD (${POPULAR_COINS.length + allCoinbaseProducts.length})`);
          for (const s of allCoinbaseProducts) appendOpt(s);
        } else if (productsFetchState === "loading") {
          appendSection("All Coinbase USD (loading\u2026)");
        } else if (productsFetchState === "error") {
          appendSection("All Coinbase USD (offline \u2014 pinned shown)");
        }
      } else if (pickerCat === "stock") {
        appendSection(`All US Stocks & ETFs (${fmtUsd0.format(nStocks)} \u2014 type to search)`);
        for (let i = 0; i < Math.min(80, allUsStocks.length); i++) appendOpt(allUsStocks[i]);
      } else if (pickerCat === "hk") {
        appendSection(`All HKEX Stocks & ETFs (${fmtUsd0.format(nHk)} \u2014 type code or name)`);
        for (let i = 0; i < Math.min(80, allHkStocks.length); i++) appendOpt(allHkStocks[i]);
      } else if (pickerCat === "cn") {
        appendSection(`All China Stocks & ETFs (${fmtUsd0.format(nCn)} \u2014 SH/STAR/SZ/BJ)`);
        for (let i = 0; i < Math.min(80, allCnStocks.length); i++) appendOpt(allCnStocks[i]);
      } else if (pickerCat === "fx") {
        appendSection(`All Verified Forex (${nFx})`);
        for (const s of allFx) appendOpt(s);
      } else if (pickerCat === "fut") {
        appendSection(`More Futures (${nFut} total \u2014 type @CL.2 etc. for back months)`);
        for (const s of FUT_REST) appendOpt(s);
      } else if (pickerCat === "all") {
        const nCrypto = productsFetchState === "loaded" ? `${POPULAR_COINS.length + allCoinbaseProducts.length}` : `${POPULAR_COINS.length}+`;
        appendSection(`Search ${nCrypto} crypto, ${fmtUsd0.format(nStocks)} US, ${fmtUsd0.format(nHk)} HK, ${fmtUsd0.format(nCn)} CN`);
      }
      pickerSelIdx = Math.max(0, pickerItems.findIndex((it) => it.sym.id === activeSymbol.id));
    } else {
      const upperRaw = raw.toUpperCase();
      const wantCrypto = upperRaw.includes("-USD") || upperRaw.includes("/USD");
      const wantFut = upperRaw.includes("!") || upperRaw.endsWith("=F") || upperRaw.startsWith("@");
      const wantFx = upperRaw.endsWith("=") || (/^[A-Z]{3}\/[A-Z]{3}$/.test(upperRaw) && FX_BY_PAIR.has(upperRaw.replace("/", "")));
      const wantHk = /\.(HK)$|-HK$|^HK:|^HKEX:/.test(upperRaw);
      const wantCn = /\.(SS|SH|SZ|BJ)$|-CN$|^(SH|SS|SZ|BJ|CN):/.test(upperRaw);
      const onlyFut = wantFut && pickerCat === "all";
      const onlyFx = upperRaw.endsWith("=") && pickerCat === "all";
      const onlyHk = wantHk && pickerCat === "all";
      const onlyCn = wantCn && pickerCat === "all";
      const hasCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(raw);
      const q = normNoDot(upperRaw);
      const qDot = normQuery(upperRaw.replace(/[-$]/g, "."));
      const qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q;
      const qLower = raw.toLowerCase();
      const scored = [];
      const seen = new Set();
      const seenCnbc = new Set();
      let hasExactStock = false;
      let hasExactCryptoOrIdx = false;
      let hasExactFxOrFut = false;
      const addPool = (pool, tier) => {
        for (let i = 0; i < pool.length; i++) {
          const s = pool[i];
          if (seen.has(s.id)) continue;
          let sc = matchScore(s, q, qDot, qBase, qLower, wantCrypto);
          if (sc < 0 && s.kind === "fut" && s.exactKeys && s.exactKeys.includes(upperRaw)) sc = 0;
          if (sc < 0 && s.kind === "fx" && s.cnbcSym === upperRaw) sc = 0;
          if (sc < 0 && s.market === "hk" && s.cnbcSym === upperRaw) sc = 0;
          if (sc >= 0) {
            seen.add(s.id);
            let adjTier = tier;
            if (wantFut && s.kind === "fut") adjTier = -1;
            if (wantFx && s.kind === "fx") adjTier = -1;
            if (wantHk && s.market === "hk") adjTier = -1;
            if (wantCn && s.market === "cn") adjTier = -1;
            if (sc === 0) {
              if (s.kind === "stock" && q && (s.ticker === qDot || s.ticker === q || s.code === q)) hasExactStock = true;
              else if (s.kind === "fx" || s.kind === "fut") hasExactFxOrFut = true;
              else hasExactCryptoOrIdx = true;
            }
            scored.push({ s, sc, tier: adjTier, len: s.label.length });
          }
        }
      };
      const allowAll = !onlyFut && !onlyFx && !onlyHk && !onlyCn;
      if ((allowAll || onlyHk || onlyCn) && (pickerCat === "all" || pickerCat === "index")) {
        if (allowAll) {
          addPool(INDEX_DEFS, 0);
          addPool(US_INDEX_DEFS, 0);
        }
        addPool(GLOBAL_INDEX_DEFS, 0);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "crypto")) {
        addPool(POPULAR_COINS, 1);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "stock")) {
        addPool(POPULAR_STOCKS, 2);
      }
      if ((allowAll || onlyHk) && (pickerCat === "all" || pickerCat === "hk")) {
        addPool(POPULAR_HK_STOCKS, 2);
      }
      if ((allowAll || onlyCn) && (pickerCat === "all" || pickerCat === "cn")) {
        addPool(POPULAR_CN_STOCKS, 2);
      }
      if ((allowAll || onlyFx) && (pickerCat === "all" || pickerCat === "fx")) {
        addPool(FX_POPULAR, 2);
      }
      if ((allowAll || onlyFut) && (pickerCat === "all" || pickerCat === "fut")) {
        addPool(FUT_POPULAR, 2);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "crypto")) {
        addPool(allCoinbaseProducts, 3);
      }
      if ((allowAll || onlyFx) && (pickerCat === "all" || pickerCat === "fx")) {
        addPool(allFx, 3);
      }
      if ((allowAll || onlyFut) && (pickerCat === "all" || pickerCat === "fut")) {
        addPool(FUT_REST, 3);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "stock")) {
        addPool(allUsStocks, 4);
      }
      if ((allowAll || onlyHk) && (pickerCat === "all" || pickerCat === "hk")) {
        addPool(allHkStocks, 4);
      }
      if ((allowAll || onlyCn) && (pickerCat === "all" || pickerCat === "cn")) {
        addPool(allCnStocks, 4);
      }
      scored.sort((a, b) => a.sc - b.sc || a.tier - b.tier || a.len - b.len || (a.s.label < b.s.label ? -1 : 1));
      const shown = scored.slice(0, 100);
      for (const item of shown) {
        appendOpt(item.s);
        if (item.s.cnbcSym) seenCnbc.add(item.s.cnbcSym.toUpperCase());
      }

      // Direct HK/CN ticker quick-load for unlisted/new IPOs (e.g. 9999.HK, 688999.SS, 301999.SZ, 920999.BJ).
      if ((wantHk || wantCn || (pickerCat === "hk" && /^\d{1,5}$/.test(upperRaw)) || (pickerCat === "cn" && /^\d{6}$/.test(upperRaw)))) {
        const directHk = wantHk || pickerCat === "hk" ? getOrCreateDynamicHkStock(upperRaw.replace(/^(HK|HKEX):/i, "")) : null;
        const directCn = !directHk ? lookupHkOrCn(upperRaw) : null;
        const cand = directHk || directCn;
        if (cand && !seen.has(cand.id)) {
          appendOpt(cand, () => setSymbol(cand.id));
          seen.add(cand.id);
          hasExactStock = true;
        }
      }

      // Direct back-month / raw CNBC RIC quick-load (e.g. @CL.2 or XAU=).
      const isDirectCnbc = (/^@[A-Z0-9]{1,8}\.\d+$/.test(upperRaw) || /^[A-Z]{3,6}=$/.test(upperRaw));
      if (isDirectCnbc && !seenCnbc.has(upperRaw)) {
        const dynSym = {
          id: `CNBC:${upperRaw}`,
          label: upperRaw,
          desc: upperRaw.startsWith("@") ? "Load futures contract from CNBC" : "Load FX pair from CNBC",
          tag: upperRaw.startsWith("@") ? "FUT" : "FX",
        };
        appendOpt(dynSym, () => {
          const entry = getOrCreateDynamicCnbc(upperRaw);
          if (entry) setSymbol(entry.id);
        });
        seenCnbc.add(upperRaw);
      }

      // Allow trying any unlisted/new US ticker directly on CNBC.
      const suppressTry = wantCrypto || wantFut || wantFx || wantHk || wantCn || hasCjk || hasExactFxOrFut ||
        (pickerCat === "all" && hasExactCryptoOrIdx && (q.endsWith("USD") || upperRaw.length > 5));
      if (
        (pickerCat === "all" || pickerCat === "stock") &&
        !suppressTry &&
        !hasExactStock &&
        /^[A-Z][A-Z0-9.\-$]{0,6}$/.test(upperRaw) &&
        !upperRaw.startsWith("TOTAL") &&
        !SYMBOL_BY_ID.has("." + upperRaw)
      ) {
        const cleanT = upperRaw.replace(/[-$]/g, ".");
        const trySym = { id: `US:${cleanT}`, label: cleanT, desc: "Try loading US ticker from CNBC", tag: "CNBC" };
        appendOpt(trySym, () => {
          const dyn = getOrCreateDynamicStock(cleanT);
          setSymbol(dyn.id);
        });
      }

      // Live CNBC symlookup fallback for additional FX pairs, back-month futures, and indices.
      const allowLookup = raw.length >= 2 && !hasCjk && !wantHk && !wantCn && (pickerCat === "all" || pickerCat === "fx" || pickerCat === "fut" || pickerCat === "index");
      if (allowLookup) {
        if (!fromLookup) scheduleCnbcLookup(raw);
        if (cnbcLookupQuery === upperRaw && cnbcLookupState === "done" && cnbcLookupResults.length) {
          const extraHits = cnbcLookupResults.filter((h) => {
            if (seenCnbc.has(h.symbolName)) return false;
            if (pickerCat !== "all" && h.cat !== pickerCat) return false;
            return true;
          }).slice(0, 12);
          if (extraHits.length) {
            appendSection("More on CNBC (live lookup)");
            for (const h of extraHits) {
              const preview = {
                id: `CNBC:${h.symbolName}`,
                label: h.symbolName,
                desc: h.companyName || h.symbolName,
                tag: h.cat === "fx" ? "FX" : h.cat === "fut" ? "FUT" : "INDEX",
              };
              appendOpt(preview, () => {
                const entry = getOrCreateDynamicCnbc(h.symbolName, h.companyName, h.exchangeName, h.issueType);
                if (entry) setSymbol(entry.id);
              });
            }
          }
        }
      } else {
        cancelCnbcLookup(true);
      }

      if (!pickerItems.length) {
        const empty = document.createElement("div");
        empty.className = "sym-empty";
        empty.textContent = (productsFetchState === "loading" || (allowLookup && cnbcLookupState === "loading"))
          ? "Searching markets\u2026"
          : `No matches for "${raw}"`;
        symList.appendChild(empty);
        pickerSelIdx = -1;
        return;
      }
      pickerSelIdx = fromLookup ? Math.min(Math.max(0, prevSel), pickerItems.length - 1) : 0;
    }
    updatePickerHighlight(false);
  }

  function updatePickerHighlight(scroll) {
    const opts = symList.querySelectorAll(".sym-opt");
    opts.forEach((el, i) => {
      const on = i === pickerSelIdx;
      el.classList.toggle("sel", on);
      if (on && scroll) el.scrollIntoView({ block: "nearest" });
    });
  }

  function openSymbolPicker() {
    if (pickerOpen) {
      symSearch.focus();
      symSearch.select();
      return;
    }
    pickerOpen = true;
    symPop.hidden = false;
    symBtn.setAttribute("aria-expanded", "true");
    symSearch.value = "";
    if (productsFetchState === "idle" || productsFetchState === "error") {
      loadCoinbaseProducts();
    }
    renderSymbolList();
    symSearch.focus();
  }

  function closeSymbolPicker(restoreFocus = false) {
    if (!pickerOpen) return;
    pickerOpen = false;
    cancelCnbcLookup(false);
    symPop.hidden = true;
    symBtn.setAttribute("aria-expanded", "false");
    if (restoreFocus) symBtn.focus();
  }

  symBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    pickerOpen ? closeSymbolPicker() : openSymbolPicker();
  });

  symSearch.addEventListener("input", () => renderSymbolList(false));
  symSearch.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeSymbolPicker(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (pickerItems.length) {
        pickerSelIdx = (pickerSelIdx + 1) % pickerItems.length;
        updatePickerHighlight(true);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (pickerItems.length) {
        pickerSelIdx = (pickerSelIdx - 1 + pickerItems.length) % pickerItems.length;
        updatePickerHighlight(true);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (pickerSelIdx >= 0 && pickerItems[pickerSelIdx]) {
        const it = pickerItems[pickerSelIdx];
        if (it.onPick) it.onPick();
        else setSymbol(it.sym.id);
      }
    }
  });

  document.addEventListener("pointerdown", (e) => {
    if (pickerOpen && !symWrap.contains(e.target)) closeSymbolPicker();
  });

  function isIndexLike(raw) {
    const d = normQuery(raw);
    return d.endsWith(".D") || d === "STABLES" || d === "STABLECOINS";
  }

  function resolveInitialSymbol(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return SYMBOL_BY_ID.get("BTC-USD");
    const upper = trimmed.toUpperCase();
    if (upper.startsWith("US:")) {
      const rest = upper.slice(3).trim();
      if (rest) return getOrCreateDynamicStock(rest);
      return SYMBOL_BY_ID.get("BTC-USD");
    }
    if (SYMBOL_BY_ID.has(upper)) return SYMBOL_BY_ID.get(upper);
    const ff = lookupFxOrFut(upper);
    if (ff) return ff;
    const hc = lookupHkOrCn(upper);
    if (hc) return hc;
    const q = normNoDot(upper);
    const qDot = normQuery(upper.replace(/[-$]/g, "."));
    if (upper === ".DAX" || upper === "^GDAXI") return SYMBOL_BY_ID.get(".GDAXI");
    for (const s of GLOBAL_INDEX_DEFS) {
      if ((q && (s.label === q || s.id === upper || s.id === "." + q)) || (s.aliases && s.aliases.some((a) => (q && a === q) || a === upper))) return s;
    }
    if (!q) return SYMBOL_BY_ID.get("BTC-USD");
    if (upper.startsWith(".") || upper.startsWith("^")) {
      const stripped = q;
      if (SYMBOL_BY_ID.has("." + stripped)) return SYMBOL_BY_ID.get("." + stripped);
      const u = US_INDEX_DEFS.find((s) => s.label === stripped || (s.aliases && s.aliases.includes(stripped)));
      if (u) return u;
    }
    for (const s of US_INDEX_DEFS) {
      if (s.label === q || (s.aliases && s.aliases.includes(q))) return s;
    }
    for (const s of INDEX_DEFS) {
      if (normNoDot(s.id) === q || (s.aliases && s.aliases.includes(q))) return s;
    }
    const explicitCrypto = upper.includes("-USD") || upper.includes("/USD");
    const qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q;
    if (explicitCrypto) {
      if (SYMBOL_BY_ID.has(`${qBase}-USD`)) return SYMBOL_BY_ID.get(`${qBase}-USD`);
      if (/^[A-Z0-9]{1,12}$/.test(qBase)) {
        const dyn = makeSpot(qBase, `${qBase}/USD`);
        SYMBOL_BY_ID.set(dyn.id, dyn);
        return dyn;
      }
      return SYMBOL_BY_ID.get("BTC-USD");
    }
    for (const s of POPULAR_COINS) {
      if (s.base === q || s.base === qBase || (s.aliases && s.aliases.some((a) => a === q || a === qBase))) return s;
    }
    const stock = lookupUsStock(upper);
    if (stock) return stock;
    if (q.endsWith("USD") && q.length > 3 && /^[A-Z0-9]{1,12}$/.test(qBase)) {
      const dyn = makeSpot(qBase, `${qBase}/USD`);
      SYMBOL_BY_ID.set(dyn.id, dyn);
      return dyn;
    }
    if (/^[A-Z][A-Z0-9.]{0,11}$/.test(qDot) && !q.startsWith("TOTAL") && !isIndexLike(upper)) {
      return getOrCreateDynamicStock(qDot);
    }
    return SYMBOL_BY_ID.get("BTC-USD");
  }

  function urlTokenForSymbol(sym) {
    if (sym.kind === "stock") {
      if (sym.market === "hk" || sym.market === "cn") return sym.ticker;
      return POPULAR_BASES.has(sym.ticker) ? sym.id : sym.ticker;
    }
    if (sym.kind === "stock_idx") return sym.id.startsWith("CNBC:") ? sym.id : sym.label;
    if (sym.kind === "fx" && !sym.id.startsWith("CNBC:")) return sym.pair;
    if (sym.kind === "fut" && !sym.id.startsWith("CNBC:")) return sym.label;
    return sym.id;
  }

  const DEFAULT_SYMBOL_ID = resolveInitialSymbol(DEFAULT_SYMBOL).id;

  function readSymbolFromUrl() {
    try {
      const rawHash = (window.location.hash || "").replace(/^#/, "").trim();
      if (rawHash) {
        if (rawHash.toUpperCase() === "BLIND") return "";
        const decoded = decodeURIComponent(rawHash);
        if (decoded.includes("=")) {
          const params = new URLSearchParams(decoded);
          const v = params.get("symbol") || params.get("s") || params.get("pair");
          if (v && v.trim()) return v.trim();
        }
        return decoded;
      }
      if (window.location.search) {
        const params = new URLSearchParams(window.location.search);
        const v = params.get("symbol") || params.get("s") || params.get("pair");
        if (v && v.trim()) return v.trim();
      }
    } catch (_) {}
    return "";
  }

  function writeSymbolToUrl(sym) {
    if (!sym) return;
    try {
      const params = new URLSearchParams(window.location.search || "");
      const hasQuerySym = Boolean(params.get("symbol") || params.get("s") || params.get("pair"));
      let wantHash;
      let encTok;
      if (replayBlind || replaySwitchingSym) {
        encTok = "BLIND";
        wantHash = "#BLIND";
      } else {
        const tok = urlTokenForSymbol(sym);
        encTok = encodeURIComponent(tok).replace(/%3A/gi, ":").replace(/%40/gi, "@");
        wantHash = sym.id === DEFAULT_SYMBOL_ID && !hasQuerySym ? "" : `#${encTok}`;
      }
      if ((window.location.hash || "") === wantHash) return;
      if (window.history && typeof window.history.replaceState === "function") {
        const target = wantHash || window.location.href.split("#")[0];
        window.history.replaceState(null, "", target);
        if ((window.location.hash || "") === wantHash) return;
      }
      window.location.hash = wantHash ? encTok : "";
    } catch (_) {}
  }

  function setSymbol(rawId, initial = false) {
    const sym = initial ? resolveInitialSymbol(rawId) : resolveSymbol(rawId);
    closeSymbolPicker();
    if (symbolInitialized && activeSymbol && activeSymbol.id === sym.id) return;

    cancelDailyFetch();
    cancelHourlyFetch();
    if (syncAbort) {
      syncAbort.abort();
      syncAbort = null;
    }
    clearTimeout(rolloverTimer);
    clearTimeout(hourlyRolloverTimer);
    clearTimeout(idlePrefetchTimer);
    clearTimeout(batchRebuildTimer);
    bgClearTimeout(reconnectTimer);
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    bgClearTimeout(quoteFlushTimer);
    rolloverTimer = hourlyRolloverTimer = idlePrefetchTimer = batchRebuildTimer = reconnectTimer = cnbcPollTimer = cryptoIdxTimer = quoteFlushTimer = null;
    pendingActiveQuote = null;
    displayedActiveQuote = null;
    lastQuoteFlushMs = 0;
    lastCnbcQuoteTsMs = 0;
    cnbcQuoteBackoff = 0;
    cnbcPollIsWatchdog = false;
    indicatorsDirty = false;

    if (symbolInitialized) flushProjTargetInput();
    saveActiveState();

    const nextState = getOrCreateSymbolState(sym);
    activeSymbol = sym;
    activeState = nextState;
    DAILY = nextState.daily;
    HOURLY = nextState.hourly;
    dailyIndex = nextState.dailyIndex;
    hourlyIndex = nextState.hourlyIndex;
    dailyFullyLoaded = nextState.dailyFullyLoaded;
    hourlyEarliestTs = nextState.hourlyEarliestTs;
    hourlyLatestTs = nextState.hourlyLatestTs;
    hourlyExhausted = nextState.hourlyExhausted;
    lastDailyRestSyncMs = nextState.lastDailyRestSyncMs;
    lastHourlyRestSyncMs = nextState.lastHourlyRestSyncMs;
    lastSyncTime = nextState.lastSyncTime;
    lastTradeId = nextState.lastTradeId;
    dailyProgress = "";
    dailyError = "";
    hourlyProgress = "";
    hourlyError = "";
    symbolInitialized = true;

    if (replayBlind || replaySwitchingSym) {
      symLabelEl.textContent = "HIDDEN";
      symBtn.title = "Hidden symbol (Blind Replay) \u2014 click Reveal or Exit to show";
    } else {
      symLabelEl.textContent = sym.label;
      symBtn.title = `${sym.label} \u2014 ${sym.desc || sym.source} (click or press / to switch)`;
    }
    writeSymbolToUrl(sym);
    updateTzMeta();
    autoScale = true;
    if (_onSymbolChangedTv) _onSymbolChangedTv(sym, "before");

    if (!jumpingToNote) pendingFocusNote = null;
    loadProjForActiveSymbol(sym.id);
    const nextTf = replaySwitchingSym || (!isSpotSymbol(sym) && isHourly(timeframe)) ? "1D" : timeframe;
    setTimeframe(nextTf);
    if (needsDivAdjust(sym)) {
      if (adjDiv) {
        ensureDividends(sym.id);
        if (isHourly(nextTf) && !dailyFullyLoaded && !dailyAbort) {
          ensureDailyHistory(sym.id);
        }
      }
    }
    syncAdjBtn();
    if (REAL_N === 0) {
      lastReadoutHtml = "";
      readoutEl.innerHTML = `<span class="date">${replayLoading || replayBlind ? "Loading blind replay\u2026" : (!isSpotSymbol(sym) ? "Unavailable" : `Loading ${sym.label} ${nextTf}\u2026`)}</span>`;
    }
    if (maPop && !maPop.hidden) syncMaPopUi(true);
    if (_onSymbolChangedTv) _onSymbolChangedTv(sym, "after");

    if (hasLiveFeed(sym)) {
      liveBtn.disabled = false;
      if (isPollSymbol(sym) || isIndexSymbol(sym)) {
        bgClearTimeout(reconcileTimer);
        reconcileTimer = null;
        closeWs();
      }
      if (liveEnabled && !replaySwitchingSym) {
        if (DAILY.length === 0 && !isHourly(nextTf) && !isIndexSymbol(sym)) {
          if (isCoinbaseSymbol(sym)) ensureReconcileTimer();
          setLiveStatus("syncing", "Syncing", `Loading ${sym.label} from ${sym.source}...`);
        } else {
          startLive();
        }
      } else if (!replaySwitchingSym) {
        const last = lastSyncTime || (isIndexSymbol(sym) ? "embedded CSV" : "cache");
        setLiveStatus("paused", "Paused", `Live sync paused \u00b7 Last synced ${last} \u00b7 Click to resume`);
      }
    } else {
      suspendLiveForIndex();
    }
    refreshTitle(true);
    scheduleDraw();
  }

  window.addEventListener("hashchange", () => {
    if (replayBlind && (window.location.hash || "").toUpperCase() === "#BLIND") return;
    setSymbol(readSymbolFromUrl() || DEFAULT_SYMBOL, true);
  });

  // --- TradingView chrome: popovers, compare, replay, split layout, watchlist, alerts, context menu ---
  function showToast(msg, kind = "") {
    while (toastWrap.children.length >= 3) toastWrap.firstChild.remove();
    const el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = msg;
    toastWrap.appendChild(el);
    setTimeout(() => { el.remove(); }, 4200);
  }

  const allPops = [ctypePop, fxPop, projPop, cmpPop, layoutPop, statePop, gotoPop, wlPop, maPop, dbVisPop, magnetPop];
  function closeAllPopovers(except = null) {
    const visWasOpen = dbVisPop && !dbVisPop.hidden && except !== dbVisPop;
    for (const p of allPops) {
      if (p && p !== except) p.hidden = true;
    }
    if (ctxMenu && ctxMenu !== except) ctxMenu.hidden = true;
    ctypeBtn.setAttribute("aria-expanded", String(!ctypePop.hidden));
    fxBtn.setAttribute("aria-expanded", String(!fxPop.hidden));
    projCfgBtn.setAttribute("aria-expanded", String(!projPop.hidden));
    cmpBtn.setAttribute("aria-expanded", String(!cmpPop.hidden));
    if (layoutBtn) layoutBtn.setAttribute("aria-expanded", String(!layoutPop.hidden));
    if (stateBtn && statePop) stateBtn.setAttribute("aria-expanded", String(!statePop.hidden));
    if (wlSelBtn && wlPop) wlSelBtn.setAttribute("aria-expanded", String(!wlPop.hidden));
    if (maCfgBtn && maPop) maCfgBtn.setAttribute("aria-expanded", String(!maPop.hidden));
    if (dbVisBtn && dbVisPop) dbVisBtn.setAttribute("aria-expanded", String(!dbVisPop.hidden));
    if (magnetMenuBtn && magnetPop) magnetMenuBtn.setAttribute("aria-expanded", String(!magnetPop.hidden));
    if (visWasOpen) onDrawVisPopClosed();
  }
  _closeAllPopovers = () => closeAllPopovers();

  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".pop-wrap") && !e.target.closest(".ctx-menu") && !e.target.closest("#magnet-pop")) closeAllPopovers();
    if (openNoteId && !e.target.closest("#note-pop") && !e.target.closest("#draw-bar") && !e.target.closest("#db-vis-pop") && !e.target.closest("#chart") && !e.target.closest("#nl-confirm-modal")) {
      closeNotePopover(true);
    }
  });

  // Chart Type popover
  const CTYPE_NAMES = { hollow: "Hollow Candles", candles: "Candles", ha: "Heikin-Ashi", bars: "Bars (OHLC)", line: "Line", area: "Area", baseline: "Baseline" };
  function syncChartTypeUi() {
    ctypeBtn.title = `Chart style (${CTYPE_NAMES[chartType] || chartType})`;
    ctypePop.querySelectorAll("[data-ctype]").forEach((b) => b.classList.toggle("active", b.dataset.ctype === chartType));
  }
  ctypeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = ctypePop.hidden;
    closeAllPopovers();
    ctypePop.hidden = !open;
    ctypeBtn.setAttribute("aria-expanded", String(open));
  });
  ctypePop.querySelectorAll("[data-ctype]").forEach((b) => b.addEventListener("click", () => {
    chartType = b.dataset.ctype;
    lsSet("tv.chartType", chartType);
    syncChartTypeUi();
    closeAllPopovers();
    recomputeExtraIndicators();
    scheduleDraw();
  }));
  syncChartTypeUi();

  // Indicators (Fx) popover
  function syncFxUi() {
    fxPop.querySelectorAll("input[data-ind]").forEach((cb) => { cb.checked = Boolean(ind[cb.dataset.ind]); });
    syncButtons();
  }
  fxBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = fxPop.hidden;
    closeAllPopovers();
    fxPop.hidden = !open;
    fxBtn.setAttribute("aria-expanded", String(open));
  });
  fxPop.querySelectorAll("input[data-ind]").forEach((cb) => cb.addEventListener("change", () => {
    const key = cb.dataset.ind;
    const val = cb.checked;
    Object.assign(ind, lsMergeObj("tv.ind", { [key]: val }, DEFAULT_IND));
    recomputeExtraIndicators();
    syncFxUi();
    scheduleDraw();
  }));
  document.getElementById("reset-panes-btn").addEventListener("click", () => {
    paneFracs = { ...DEFAULT_PANE_FRACS };
    lsSet("tv.paneFracs", paneFracs);
    closeAllPopovers();
    scheduleDraw();
  });

  // Projected Candles popover
  function roundProjPctDisplay(v) {
    if (Math.abs(v) < 1e-9) return 0;
    const dec = Math.abs(v) >= 1 ? 2 : Math.abs(v) >= 0.1 ? 3 : 4;
    return Number(v.toFixed(dec));
  }
  function fmtProjPct(v) {
    const s = roundProjPctDisplay(v);
    return (s > 0 ? "+" : "") + String(s) + "%";
  }
  function fmtProjTarget(v) {
    if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) return "flat";
    return activeSymbol ? fmtPrice(v, v) : String(v);
  }
  function fmtProjInputPrice(v) {
    if (!Number.isFinite(v) || v <= 0) return "";
    const abs = Math.abs(v);
    const dec = (activeSymbol && typeof activeSymbol.dec === "number")
      ? activeSymbol.dec
      : abs >= 10 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 4 : 6;
    return String(Number(v.toFixed(dec)));
  }
  let projPtsRowKey = "";
  let projPtsRows = [];
  let projPtPriceTimer = null;
  let projPtPendingCommit = null;
  function flushProjPtPriceInput() {
    if (projPtPriceTimer) {
      clearTimeout(projPtPriceTimer);
      projPtPriceTimer = null;
    }
    const fn = projPtPendingCommit;
    projPtPendingCommit = null;
    if (fn) fn(false);
  }
  function commitProjPivotBar(pi, rawVal, forceInputs = false) {
    flushProjTargetInput();
    const eff = projForTf(timeframe);
    if (!eff.pivots || pi < 0 || pi >= eff.pivots.length - 1) return;
    const need = eff.pivots.length - 1;
    const minK = (pi === 0 ? 0 : eff.pivots[pi - 1].k) + 1;
    const maxK = (pi === need - 1 ? eff.rawCount : eff.pivots[pi + 1].k) - 1;
    const v = Math.round(Number(rawVal));
    if (!Number.isFinite(v)) { if (forceInputs) syncProjUi(true); return; }
    if (!forceInputs && (v < minK || v > maxK)) return;
    const kClamped = Math.max(minK, Math.min(maxK, v));
    if (kClamped === eff.pivots[pi].k) { if (forceInputs) syncProjUi(true); return; }
    const nextPts = eff.pivots.slice(0, need).map((pv) => [pv.u, pv.p]);
    nextPts[pi][0] = Math.round((kClamped / eff.rawCount) * 10000) / 10000;
    applyProjection(projCount, projTarget, forceInputs, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, nextPts);
  }
  function commitProjPivotPrice(pi, rawVal, forceInputs = false) {
    flushProjTargetInput();
    const eff = projForTf(timeframe);
    const basePrice = currentProjBasePrice();
    if (!eff.pivots || pi < 0 || pi >= eff.pivots.length - 1 || !Number.isFinite(basePrice) || basePrice <= 0 || !eff.target || eff.target <= 0) {
      if (forceInputs) syncProjUi(true);
      return;
    }
    const logRatio = Math.log(eff.target / basePrice);
    if (!Number.isFinite(logRatio) || Math.abs(logRatio) < 1e-12) { if (forceInputs) syncProjUi(true); return; }
    const px = Number(rawVal);
    if (!Number.isFinite(px) || px <= 0) { if (forceInputs) syncProjUi(true); return; }
    const need = eff.pivots.length - 1;
    const nextP = Math.max(-50, Math.min(50, Math.round((Math.log(px / basePrice) / logRatio) * 10000) / 10000));
    const nextPts = eff.pivots.slice(0, need).map((pv) => [pv.u, pv.p]);
    nextPts[pi][1] = nextP;
    applyProjection(projCount, projTarget, forceInputs, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, nextPts);
  }
  function ensureProjPtsRows(waveSpec) {
    if (!projPtsListEl || !waveSpec || !waveSpec.pts) return;
    const need = waveSpec.pts.length - 1;
    const key = `${waveSpec.id}:${need}`;
    if (projPtsRowKey === key && projPtsRows.length === need) return;
    projPtsRowKey = key;
    projPtsRows = [];
    projPtsListEl.textContent = "";
    for (let i = 0; i < need; i++) {
      const lbl = waveSpec.pts[i][2];
      const row = document.createElement("div");
      row.className = "proj-pt-row";
      const badge = document.createElement("span");
      badge.className = "proj-pt-badge";
      badge.textContent = lbl;
      badge.title = `Wave ${lbl} turning point`;
      const barIn = document.createElement("input");
      barIn.type = "number";
      barIn.className = "proj-num proj-pt-bar";
      barIn.step = "1";
      barIn.dataset.ptIdx = String(i);
      barIn.dataset.ptField = "bar";
      barIn.setAttribute("aria-label", `Wave ${lbl} bar`);
      const pxIn = document.createElement("input");
      pxIn.type = "number";
      pxIn.className = "proj-num proj-pt-px";
      pxIn.min = "0";
      pxIn.step = "any";
      pxIn.dataset.ptIdx = String(i);
      pxIn.dataset.ptField = "price";
      pxIn.setAttribute("aria-label", `Wave ${lbl} price`);

      barIn.addEventListener("input", () => {
        if (barIn.value !== "") commitProjPivotBar(i, barIn.value, false);
      });
      barIn.addEventListener("change", () => {
        if (barIn.value !== "") commitProjPivotBar(i, barIn.value, true);
        else syncProjUi(true);
      });
      pxIn.addEventListener("input", () => {
        if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
        const val = pxIn.value.trim();
        if (val === "") { projPtPendingCommit = null; return; }
        const commitFn = (fi) => commitProjPivotPrice(i, pxIn.value.trim(), fi);
        projPtPendingCommit = commitFn;
        projPtPriceTimer = setTimeout(() => {
          projPtPriceTimer = null;
          projPtPendingCommit = null;
          commitFn(false);
        }, 280);
      });
      pxIn.addEventListener("change", () => {
        if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
        projPtPendingCommit = null;
        if (pxIn.value.trim() !== "") commitProjPivotPrice(i, pxIn.value.trim(), true);
        else syncProjUi(true);
      });
      for (const inp of [barIn, pxIn]) {
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
            projPtPendingCommit = null;
            syncProjUi(true);
            closeAllPopovers();
            projCfgBtn.focus();
          } else if (e.key === "Enter") {
            if (inp === barIn && barIn.value !== "") commitProjPivotBar(i, barIn.value, true);
            else if (inp === pxIn && pxIn.value.trim() !== "") {
              if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
              projPtPendingCommit = null;
              commitProjPivotPrice(i, pxIn.value.trim(), true);
            } else syncProjUi(true);
          }
        });
      }

      row.append(badge, barIn, pxIn);
      projPtsListEl.appendChild(row);
      projPtsRows.push({ badge, barIn, pxIn });
    }
  }
  function syncProjUi(forceInputs = false) {
    const eff = projForTf(timeframe);
    const isOn = projEnabled && projCount > 0;
    const disabled = !projEnabled;
    const hasTarget = projTarget !== null || projLegacyPct !== 0;
    const dispTarget = eff.target;
    const basePrice = currentProjBasePrice();
    if (projPopHdr) projPopHdr.textContent = replayBlind ? "Projected \u00b7 HIDDEN" : (activeSymbol ? `Projected \u00b7 ${activeSymbol.label}` : "Projected Candles");
    if (forceInputs || document.activeElement !== projCountIn) projCountIn.value = String(eff.count);
    if (forceInputs || (document.activeElement !== projTargetIn && !projTargetTimer)) {
      if (dispTarget === null) projTargetIn.value = "";
      else if (projTarget !== null) projTargetIn.value = String(projTarget);
      else projTargetIn.value = String(Number(dispTarget.toPrecision(8)));
    }
    projTargetIn.placeholder = Number.isFinite(basePrice) && basePrice > 0
      ? String(Number(basePrice.toPrecision(6)))
      : "Current";
    projToggleBtn.setAttribute("aria-checked", String(isOn));
    projToggleTxt.textContent = isOn ? "On" : "Off";
    projBodyEl.classList.toggle("is-off", disabled);
    projCountIn.disabled = disabled;
    projTargetIn.disabled = disabled;
    if (projTargetClrBtn) projTargetClrBtn.disabled = disabled || dispTarget === null;
    projDecBtn.disabled = disabled || eff.count <= 0;
    projIncBtn.disabled = disabled || eff.count >= MAX_PROJ_BARS;
    projPop.querySelectorAll("[data-pcount]").forEach((b) => {
      b.disabled = disabled;
      b.classList.toggle("active", Number(b.dataset.pcount) === eff.count);
    });
    const waveSpec = projWaveSpec(projWave);
    if (projWaveHintEl) projWaveHintEl.textContent = waveSpec.kind;
    projPop.querySelectorAll("[data-pwave]").forEach((b) => {
      b.disabled = disabled;
      b.classList.toggle("active", b.dataset.pwave === waveSpec.id);
    });
    if (projPtsSecEl) {
      const showPtsSec = Boolean(waveSpec.pts && projCount > 0);
      projPtsSecEl.hidden = !showPtsSec;
      if (showPtsSec) {
        if (projPtsResetBtn) projPtsResetBtn.disabled = disabled || !eff.wavePts;
        const canEditPts = Boolean(eff.pivots && Math.abs(eff.pct) >= 1e-12 && eff.target !== null && Number.isFinite(basePrice) && basePrice > 0);
        if (projPtsColsEl) projPtsColsEl.hidden = !canEditPts;
        if (projPtsListEl) projPtsListEl.hidden = !canEditPts;
        if (canEditPts) {
          const need = eff.pivots.length - 1;
          const firstLbl = eff.pivots[0].label;
          const lastLbl = eff.pivots[need - 1].label;
          const endLbl = eff.pivots[need].label;
          if (projPtsHintEl) projPtsHintEl.textContent = `Drag ${firstLbl}\u2013${lastLbl} on chart or edit below (start & ${endLbl} fixed)`;
          ensureProjPtsRows(waveSpec);
          const logRatio = Math.log(eff.target / basePrice);
          for (let i = 0; i < need && i < projPtsRows.length; i++) {
            const pv = eff.pivots[i];
            const { barIn, pxIn } = projPtsRows[i];
            const minK = (i === 0 ? 0 : eff.pivots[i - 1].k) + 1;
            const maxK = (i === need - 1 ? eff.rawCount : eff.pivots[i + 1].k) - 1;
            barIn.min = String(minK);
            barIn.max = String(maxK);
            barIn.disabled = disabled || minK > maxK;
            pxIn.disabled = disabled;
            if (forceInputs || document.activeElement !== barIn) barIn.value = String(pv.k);
            const pvPrice = basePrice * Math.exp(Math.max(-20, Math.min(20, logRatio * pv.p)));
            if (forceInputs || (document.activeElement !== pxIn && !projPtPriceTimer)) {
              pxIn.value = fmtProjInputPrice(pvPrice);
            }
          }
        } else if (projPtsHintEl) {
          if (eff.waveTooShort) projPtsHintEl.textContent = `Set at least ${waveSpec.minBars} bars to adjust turning points`;
          else if (eff.waveResampled) projPtsHintEl.textContent = `Switch to ${projBaseTf} or finer to adjust turning points`;
          else projPtsHintEl.textContent = "Set target price above/below current to adjust points";
        }
      }
    }
    const isCustom = projCount !== DEFAULT_PROJ_COUNT || hasTarget || waveSpec.id !== DEFAULT_PROJ_WAVE || Boolean(projWavePts) || (projCount > 0 && projBaseTf !== DEFAULT_TIMEFRAME);
    projBtn.classList.toggle("active", isOn);
    projBtn.setAttribute("aria-pressed", String(isOn));
    projCfgBtn.classList.toggle("custom", isCustom);
    const srcTag = eff.scaled ? ` · from ${projCount}×${projBaseTf}` : "";
    const waveTag = waveSpec.id !== DEFAULT_PROJ_WAVE ? ` · ${waveSpec.label}` : "";
    const tgtShort = hasTarget
      ? (eff.target !== null ? ` → ${fmtProjTarget(eff.target)}` : ` · ${fmtProjPct(projLegacyPct)}`)
      : " · flat";
    const hasWave = Boolean(eff.pivots || eff.waveResampled);
    const scaleTag = eff.capped ? " (max)" : eff.underOne ? " (<1 bar)" : eff.approx ? " (\u2248)" : "";
    projBtn.title = isOn
      ? `Projected candles: On (${eff.count}${tgtShort}${waveTag}${Math.abs(eff.pct) >= 1e-9 ? ` · ${hasWave ? "avg " : ""}${fmtProjPct(eff.pct)}/bar` : ""}${srcTag}) · Click to hide`
      : projCount > 0
        ? `Projected candles: Off (saved ${eff.count}${tgtShort}${waveTag}${srcTag}) · Click to show`
        : "Projected candles: Off · Click to show";
    const barWord = eff.count === 1 ? "bar" : "bars";
    const srcNote = eff.scaled ? ` · from ${projCount}×${projBaseTf}${scaleTag}` : "";
    const savedTgtDesc = hasTarget
      ? (eff.target !== null ? ` → ${fmtProjTarget(eff.target)}` : ` (${fmtProjPct(projLegacyPct)})`)
      : " (flat)";
    if (!projEnabled && projCount > 0) {
      projMetaEl.textContent = `Off · saved: ${eff.count} ${barWord}${savedTgtDesc}${waveTag}${srcNote}`;
    } else if (projCount === 0) {
      projMetaEl.textContent = "0 bars · hidden";
    } else if (eff.count === 0) {
      projMetaEl.textContent = `0 bars on ${timeframe} · < 1 bar${srcNote}`;
    } else if (Math.abs(eff.pct) < 1e-9) {
      projMetaEl.textContent = waveSpec.id === DEFAULT_PROJ_WAVE
        ? `${eff.count} ${barWord} · flat (0%)${srcNote}`
        : `${eff.count} ${barWord} · flat${waveTag} (set target)${srcNote}`;
    } else if (eff.capped && eff.target !== null) {
      const shortNote = eff.waveTooShort ? ` · ${waveSpec.short} needs \u2265${waveSpec.minBars}` : "";
      projMetaEl.textContent = hasWave
        ? `${eff.count} ${barWord}${waveTag} · to ${fmtProjTarget(eff.target)}${srcNote}`
        : `${eff.count} ${barWord} · ${fmtProjPct(eff.pct)}/bar · to ${fmtProjTarget(eff.target)}${shortNote}${srcNote}`;
    } else {
      const total = (Math.pow(Math.max(1e-12, 1 + eff.pct / 100), eff.count) - 1) * 100;
      const tStr = (total > 0 ? "+" : "") + total.toFixed(Math.abs(total) >= 100 ? 0 : 1) + "%";
      const shortNote = eff.waveTooShort ? ` · ${waveSpec.short} needs \u2265${waveSpec.minBars}` : "";
      projMetaEl.textContent = hasWave
        ? `${eff.count} ${barWord}${waveTag} (${tStr} net · avg ${fmtProjPct(eff.pct)}/bar)${srcNote}`
        : `${eff.count} ${barWord} · ${fmtProjPct(eff.pct)}/bar (${tStr} total)${shortNote}${srcNote}`;
    }
  }
  function applyProjection(nextCount, nextTarget, forceInputs = false, nextEnabled = projEnabled, nextBaseTf = timeframe, preserveLegacyPct = false, nextWave = projWave, nextWavePts = undefined) {
    if (forceInputs && projTargetTimer) { clearTimeout(projTargetTimer); projTargetTimer = null; }
    if (forceInputs && projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; projPtPendingCommit = null; }
    const c = Math.max(0, Math.min(MAX_PROJ_BARS, Math.round(Number(nextCount))));
    const rawT = nextTarget === null || nextTarget === undefined || nextTarget === "" ? null : Number(nextTarget);
    const cleanT = rawT !== null && Number.isFinite(rawT) && rawT > 0 ? rawT : null;
    const legP = preserveLegacyPct && cleanT === null ? projLegacyPct : 0;
    const en = Boolean(nextEnabled);
    const tf = typeof nextBaseTf === "string" && TF_META[nextBaseTf] ? nextBaseTf : timeframe;
    const wv = projWaveSpec(nextWave).id;
    const wp = nextWavePts === undefined
      ? (wv !== projWave ? null : normalizeProjWavePts(wv, projWavePts))
      : normalizeProjWavePts(wv, nextWavePts);
    const prevEff = activeProjCount();
    const changed = c !== projCount || cleanT !== projTarget || legP !== projLegacyPct || en !== projEnabled || tf !== projBaseTf || wv !== projWave || !projWavePtsEqual(wp, projWavePts);
    projCount = c;
    projTarget = cleanT;
    projLegacyPct = legP;
    projEnabled = en;
    projBaseTf = tf;
    projWave = wv;
    projWavePts = wp;
    if (changed) {
      const symId = activeSymbol ? activeSymbol.id : DEFAULT_SYMBOL;
      const entry = legP !== 0
        ? { enabled: projEnabled, count: projCount, pct: legP, tf: projBaseTf }
        : { enabled: projEnabled, count: projCount, target: projTarget, tf: projBaseTf };
      if (projWave !== DEFAULT_PROJ_WAVE) entry.wave = projWave;
      if (projWavePts) entry.wavePts = projWavePts;
      const stored = lsGet("tv.proj", null);
      const next = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
      next[symId] = entry;
      projBySym[symId] = { enabled: projEnabled, count: projCount, target: projTarget, legacyPct: legP, wave: projWave, wavePts: projWavePts, tf: projBaseTf };
      if (lsSet("tv.proj", next, { skipServer: true })) {
        queueServerMerge("tv.proj", { [symId]: entry });
      }
      if (REAL_N > 0 && (prevEff > 0 || activeProjCount() > 0)) {
        rebuildTimeframe();
      }
      scheduleDraw();
    }
    syncProjUi(forceInputs);
  }
  function commitProjTargetInput(forceInputs = false) {
    if (projTargetTimer) { clearTimeout(projTargetTimer); projTargetTimer = null; }
    if (!projTargetIn) return;
    const raw = projTargetIn.value.trim();
    const cur = projForTf();
    if (raw === "") {
      if (projTarget !== null || projLegacyPct !== 0) applyProjection(cur.count, null, forceInputs);
      else if (forceInputs) syncProjUi(true);
      return;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) {
      if (forceInputs) syncProjUi(true);
      return;
    }
    if (cur.target !== null && Math.abs(v - cur.target) <= 1e-12 && projBaseTf === timeframe && projLegacyPct === 0) {
      if (forceInputs) syncProjUi(true);
      return;
    }
    applyProjection(cur.count, v, forceInputs);
  }
  function flushProjTargetInput() {
    if (projTargetTimer) commitProjTargetInput(false);
    if (projPtPriceTimer) flushProjPtPriceInput();
  }
  function toggleProjection() {
    flushProjTargetInput();
    const nextOn = !(projEnabled && projCount > 0);
    if (nextOn && projCount === 0) {
      applyProjection(DEFAULT_PROJ_COUNT, projTarget, true, true, timeframe, true);
    } else {
      applyProjection(projCount, projTarget, true, nextOn, projBaseTf, true);
    }
  }
  projBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleProjection();
  });
  projToggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleProjection();
  });
  projCfgBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = projPop.hidden;
    closeAllPopovers();
    projPop.hidden = !open;
    projCfgBtn.setAttribute("aria-expanded", String(open));
    if (open) syncProjUi(true);
  });
  projDecBtn.addEventListener("click", () => { flushProjTargetInput(); const cur = projForTf(); applyProjection(cur.count - 1, cur.target, true); });
  projIncBtn.addEventListener("click", () => { flushProjTargetInput(); const cur = projForTf(); applyProjection(cur.count + 1, cur.target, true); });
  projCountIn.addEventListener("input", () => {
    const v = Number(projCountIn.value);
    if (projCountIn.value !== "" && Number.isFinite(v)) {
      const cur = projForTf();
      applyProjection(v, cur.target, false);
    }
  });
  projCountIn.addEventListener("change", () => syncProjUi(true));
  projTargetIn.addEventListener("input", () => {
    if (projTargetTimer) clearTimeout(projTargetTimer);
    if (projTargetIn.value.trim() === "") {
      commitProjTargetInput(false);
      return;
    }
    projTargetTimer = setTimeout(() => {
      projTargetTimer = null;
      commitProjTargetInput(false);
    }, 350);
  });
  projTargetIn.addEventListener("change", () => commitProjTargetInput(true));
  if (projTargetClrBtn) projTargetClrBtn.addEventListener("click", () => {
    const cur = projForTf();
    applyProjection(cur.count, null, true);
  });
  for (const inp of [projCountIn, projTargetIn]) {
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); if (projTargetTimer) { clearTimeout(projTargetTimer); projTargetTimer = null; } syncProjUi(true); closeAllPopovers(); projCfgBtn.focus(); }
      else if (e.key === "Enter") { if (inp === projTargetIn) commitProjTargetInput(true); else syncProjUi(true); closeAllPopovers(); }
    });
  }

  // MA Periods popover
  let maEditTf = timeframe;
  const maRowCtrls = [];
  function maUnitShort(tf) {
    const meta = TF_META[tf];
    if (!meta || meta.step > 1) return "bars";
    const map = { hour: "h", day: "d", week: "w", month: "mo", year: "yr" };
    return map[meta.unit] || "bars";
  }
  function populateMaTfSelect() {
    if (!maTfSel) return;
    maTfSel.innerHTML = "";
    for (const grp of MA_TF_GROUPS) {
      const og = document.createElement("optgroup");
      og.label = grp.label;
      for (const tf of grp.tfs) {
        const opt = document.createElement("option");
        opt.value = tf;
        opt.textContent = isMaTfCustom(tf) ? `${tf} \u2022` : tf;
        og.appendChild(opt);
      }
      maTfSel.appendChild(og);
    }
    maTfSel.value = maEditTf;
  }
  function refreshMaTfOptionLabels() {
    if (!maTfSel) return;
    for (const opt of maTfSel.querySelectorAll("option")) {
      const tf = opt.value;
      opt.textContent = isMaTfCustom(tf) ? `${tf} \u2022` : tf;
    }
    maTfSel.value = maEditTf;
  }
  function refreshActiveMaChartIfNeeded(touchedTfs) {
    if (touchedTfs.includes(timeframe)) {
      recomputeMas();
      syncButtons();
      scheduleDraw();
    } else {
      syncButtons();
    }
  }
  function syncMaPopUi(forceInputs = false) {
    if (!maPop || !supportsMa(maEditTf)) return;
    const periods = getMaPeriods(maEditTf);
    const defaults = defaultMaPeriodsFor(maEditTf);
    const grp = maGroupForTf(maEditTf);
    const unit = maUnitShort(maEditTf);
    const meta = TF_META[maEditTf];
    refreshMaTfOptionLabels();
    for (let k = 0; k < maRowCtrls.length; k++) {
      const { inp, dec, inc, unitEl } = maRowCtrls[k];
      const p = periods[k];
      if (forceInputs || document.activeElement !== inp) inp.value = String(p);
      inp.placeholder = String(defaults[k]);
      dec.disabled = p <= MA_MIN_PERIOD;
      inc.disabled = p >= MA_MAX_PERIOD;
      unitEl.textContent = unit;
      unitEl.title = meta.step === 1 ? `${p} ${meta.unit}${p === 1 ? "" : "s"}` : `${p} bars (${fmtUsd0.format(p * meta.step)} ${meta.unit}s)`;
    }
    if (maApplyGrpBtn) {
      const sameAsGrp = grp.tfs.every((tf) => getMaPeriods(tf).every((p, k) => p === periods[k]));
      maApplyGrpBtn.textContent = `Apply to ${grp.short}`;
      maApplyGrpBtn.disabled = sameAsGrp;
      maApplyGrpBtn.title = `Copy ${maEditTf} periods to ${grp.tfs.join(", ")}`;
    }
    const cust = isMaTfCustom(maEditTf);
    if (maResetTfBtn) {
      maResetTfBtn.textContent = `Reset ${maEditTf}`;
      maResetTfBtn.disabled = !cust;
      maResetTfBtn.title = `Reset ${maEditTf} to ${defaults.join(", ")}`;
    }
    if (maMetaEl) {
      const cal = isDailyMaTf(maEditTf) ? (isFiveDaySymbol() ? "5d/wk" : "7d/wk") : "";
      const prefix = cal ? (maEditTf === timeframe ? cal : `${maEditTf} ${cal}`) : (maEditTf === timeframe ? "active TF" : `editing ${maEditTf}`);
      maMetaEl.textContent = `${prefix} \u00b7 default ${defaults.join("/")}`;
    }
    const totalCust = countCustomMaTfs();
    if (maResetAllSep && maResetAllBtn) {
      maResetAllSep.hidden = totalCust === 0;
      maResetAllBtn.hidden = totalCust === 0;
      if (maCustomCntEl) maCustomCntEl.textContent = `${totalCust} custom`;
    }
  }
  function setMaPeriod(tf, idx, rawVal, forceInputs = false) {
    if (!supportsMa(tf)) return;
    const cur = getMaPeriods(tf);
    const prev = cur[idx];
    const next = clampMaPeriod(rawVal, prev);
    if (next !== prev) {
      const updated = cur.slice();
      updated[idx] = next;
      setMaPeriodsFor(tf, updated);
      saveMaPeriods([maStoreKey(tf)]);
      refreshActiveMaChartIfNeeded([tf]);
    }
    syncMaPopUi(forceInputs);
  }
  if (maRowsEl && maCfgBtn && maPop) {
    populateMaTfSelect();
    for (let k = 0; k < MAS.length; k++) {
      const ma = MAS[k];
      const row = document.createElement("div");
      row.className = "ma-cfg-row";
      const lbl = document.createElement("span");
      lbl.className = "ma-cfg-lbl";
      const sw = document.createElement("span");
      sw.className = "ma-swatch";
      sw.style.background = ma.color;
      const nm = document.createElement("span");
      nm.textContent = ma.name;
      lbl.append(sw, nm);

      const ctrl = document.createElement("div");
      ctrl.className = "proj-ctrl";
      const dec = document.createElement("button");
      dec.type = "button";
      dec.className = "proj-step";
      dec.setAttribute("aria-label", `Decrease ${ma.name} period`);
      dec.textContent = "\u2212";
      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = "proj-num wide";
      inp.min = String(MA_MIN_PERIOD);
      inp.max = String(MA_MAX_PERIOD);
      inp.step = "1";
      inp.dataset.maIdx = String(k);
      inp.setAttribute("aria-label", `${ma.name} period`);
      const inc = document.createElement("button");
      inc.type = "button";
      inc.className = "proj-step";
      inc.setAttribute("aria-label", `Increase ${ma.name} period`);
      inc.textContent = "+";
      const unitEl = document.createElement("span");
      unitEl.className = "ma-cfg-unit";

      dec.addEventListener("click", () => setMaPeriod(maEditTf, k, getMaPeriods(maEditTf)[k] - 1, true));
      inc.addEventListener("click", () => setMaPeriod(maEditTf, k, getMaPeriods(maEditTf)[k] + 1, true));
      inp.addEventListener("input", () => {
        if (inp.value === "") return;
        const v = Number(inp.value);
        if (Number.isFinite(v) && v >= MA_MIN_PERIOD && v <= MA_MAX_PERIOD) {
          setMaPeriod(maEditTf, k, v, false);
        }
      });
      inp.addEventListener("change", () => {
        if (inp.value !== "") setMaPeriod(maEditTf, k, Number(inp.value), true);
        else syncMaPopUi(true);
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { e.stopPropagation(); syncMaPopUi(true); closeAllPopovers(); maCfgBtn.focus(); }
        else if (e.key === "Enter") {
          if (inp.value !== "") setMaPeriod(maEditTf, k, Number(inp.value), true);
          else syncMaPopUi(true);
          closeAllPopovers();
        }
      });

      ctrl.append(dec, inp, inc);
      row.append(lbl, ctrl, unitEl);
      maRowsEl.appendChild(row);
      maRowCtrls.push({ inp, dec, inc, unitEl });
    }
    maTfSel.addEventListener("change", () => {
      if (supportsMa(maTfSel.value)) {
        maEditTf = maTfSel.value;
        syncMaPopUi(true);
      }
    });
    maApplyGrpBtn.addEventListener("click", () => {
      const grp = maGroupForTf(maEditTf);
      const src = getMaPeriods(maEditTf).slice();
      for (const tf of grp.tfs) setMaPeriodsFor(tf, src);
      saveMaPeriods(grp.tfs.map((tf) => maStoreKey(tf)));
      refreshActiveMaChartIfNeeded(grp.tfs);
      syncMaPopUi(true);
      const calTag = grp.key === "daily" ? ` (${isFiveDaySymbol() ? "5d/wk" : "7d/wk"})` : "";
      showToast(`Applied MA periods (${src.join("/")}) to ${grp.short}${calTag}`);
    });
    maResetTfBtn.addEventListener("click", () => {
      setMaPeriodsFor(maEditTf, null);
      saveMaPeriods([maStoreKey(maEditTf)]);
      refreshActiveMaChartIfNeeded([maEditTf]);
      syncMaPopUi(true);
    });
    maResetAllBtn.addEventListener("click", () => {
      const allTfs = Object.keys(DEFAULT_MA_PERIODS_BY_TF);
      for (const tf of allTfs) setMaPeriodsFor(tf, null);
      saveMaPeriods(allTfs.map((tf) => maStoreKey(tf)));
      refreshActiveMaChartIfNeeded(allTfs);
      syncMaPopUi(true);
      showToast("Reset all MA periods to defaults");
    });
    maCfgBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = maPop.hidden;
      closeAllPopovers(maPop);
      maPop.hidden = !open;
      maCfgBtn.setAttribute("aria-expanded", String(open));
      if (open) {
        maEditTf = supportsMa(timeframe) ? timeframe : "1D";
        syncMaPopUi(true);
      }
    });
    syncMaPopUi(true);
  }
  projPop.querySelectorAll("[data-pcount]").forEach((b) => b.addEventListener("click", () => { flushProjTargetInput(); const cur = projForTf(); applyProjection(Number(b.dataset.pcount), cur.target, true); }));
  projPop.querySelectorAll("[data-pwave]").forEach((b) => b.addEventListener("click", () => {
    flushProjTargetInput();
    const spec = projWaveSpec(b.dataset.pwave);
    const cur = projForTf();
    if (Math.max(cur.count, cur.baseCount) < spec.minBars) {
      const nextCount = cur.count === 0 ? Math.max(DEFAULT_PROJ_COUNT, spec.minBars) : spec.minBars;
      applyProjection(nextCount, cur.target, true, true, timeframe, false, spec.id);
    } else {
      applyProjection(projCount, projTarget, true, projEnabled, projBaseTf, true, spec.id);
    }
  }));
  if (projPtsResetBtn) projPtsResetBtn.addEventListener("click", () => {
    flushProjTargetInput();
    applyProjection(projCount, projTarget, true, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, null);
  });
  projResetBtn.addEventListener("click", () => applyProjection(DEFAULT_PROJ_COUNT, DEFAULT_PROJ_TARGET, true, DEFAULT_PROJ_ENABLED, timeframe, false, DEFAULT_PROJ_WAVE, null));
  syncProjUi(true);

  // Compare / overlay symbol
  async function loadCompareData(cmp) {
    const sym = cmp.sym;
    const cached = symbolCache.get(sym.id);
    if (cached && cached.daily.length > 0) {
      cmp.daily = cached.daily.slice();
      cmp.hourly = cached.hourly.slice();
      cmp.loading = false;
      renderComparePills(); scheduleDraw();
      return;
    }
    try {
      if (sym.provider === "index") {
        cmp.daily = buildIndexRows(sym.id);
      } else if (sym.provider === "cnbc") {
        const startStr = CNBC_DAILY_EARLIEST;
        const endIso = addDaysIso(utcTodayIso(), 2).replace(/-/g, "") + "000000";
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endIso, "EST5EDT");
        const rows = []; let pc = null;
        for (const b of bars) {
          const tt = String(b && b.tradeTime || "");
          if (tt.length < 8) continue;
          const c = parseCnbcNum(b.close);
          if (!Number.isFinite(c) || c <= 0) continue;
          const o = parseCnbcNum(b.open) > 0 ? parseCnbcNum(b.open) : (pc || c);
          rows.push([`${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`, o, Math.max(o, c), Math.min(o, c), c, 0]);
          pc = c;
        }
        cmp.daily = rows;
      } else if (sym.provider === "qq") {
        cmp.daily = await fetchQqDailyChunk(sym.qqSym, "", typeof sym.volMult === "number" ? sym.volMult : 100);
      } else {
        // Coinbase: fetch latest ~3 years (4 chunks newest-first)
        const today = utcTodayIso();
        let cEnd = today;
        const rows = [];
        for (let i = 0; i < 4; i++) {
          const cStart = addDaysIso(cEnd, -(MAX_CANDLES_PER_REQ - 1));
          const payload = await fetchCoinbaseCandles(sym.id, DAY_SEC, tsFromDateIso(cStart), tsFromDateIso(cEnd));
          const parsed = parseDailyPayload(payload, today);
          if (!parsed.length) break;
          rows.push(...parsed);
          cEnd = addDaysIso(cStart, -1);
          if (i < 3) await sleep(120);
        }
        rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        cmp.daily = rows;
      }
      if (isHourly(timeframe) && sym.provider !== "index") {
        await loadCompareHourly(cmp);
      }
    } catch (_) {
      showToast(`Could not load ${sym.label} for comparison`);
    }
    cmp.loading = false;
    renderComparePills(); scheduleDraw();
  }

  async function loadCompareHourly(cmp) {
    if (cmp.hourly.length > 0 || cmp.sym.provider === "index") return;
    try {
      const cur = nowHourTs();
      if (cmp.sym.provider === "cnbc") {
        const { bars } = await fetchCnbcBars(cmp.sym.cnbcSym || cmp.sym.ticker, "1H", formatCnbcTs(cur - CNBC_HOURLY_CHUNK_SEC, true), formatCnbcTs(cur + HOUR_SEC, true), "UTC");
        cmp.hourly = bars.map((b) => {
          const ts = Math.round(Number(b.tradeTimeinMills) / (HOUR_SEC * 1000)) * HOUR_SEC;
          const c = parseCnbcNum(b.close);
          return Number.isFinite(c) && c > 0 ? [ts, c, c, c, c, 0] : null;
        }).filter(Boolean).sort((a, b) => a[0] - b[0]);
      } else if (cmp.sym.provider === "qq") {
        const resp = await fetch(`${QQ_HOURLY_API}?param=${encodeURIComponent(cmp.sym.qqSym)},m60,,500`);
        if (resp.ok) {
          const j = await resp.json();
          const sd = j?.data?.[cmp.sym.qqSym];
          const arr = Array.isArray(sd?.m60) ? sd.m60 : [];
          cmp.hourly = arr.map((b) => {
            const s = String(b?.[0] || "").replace(/\D/g, "");
            if (s.length < 12) return null;
            const ts = Math.round((Date.UTC(+s.slice(0,4), +s.slice(4,6)-1, +s.slice(6,8), +s.slice(8,10), +s.slice(10,12)) / 1000 - 9 * 3600) / HOUR_SEC) * HOUR_SEC;
            const c = Number(b[2]);
            return Number.isFinite(c) && c > 0 ? [ts, c, c, c, c, 0] : null;
          }).filter(Boolean).sort((a, b) => a[0] - b[0]);
        }
      } else {
        const payload = await fetchCoinbaseCandles(cmp.sym.id, HOUR_SEC, cur - 299 * HOUR_SEC, cur);
        cmp.hourly = parseHourlyPayload(payload, cur).sort((a, b) => a[0] - b[0]);
      }
      scheduleDraw();
    } catch (_) {}
  }

  function renderComparePills() {
    cmpPillsEl.innerHTML = "";
    for (const cmp of compareList) {
      const pill = document.createElement("span");
      pill.className = "cmp-pill";
      pill.innerHTML = `<span class="dot" style="background:${cmp.color}"></span><span>${cmp.sym.label}${cmp.loading ? "\u2026" : ""}</span>`;
      const x = document.createElement("button");
      x.type = "button"; x.textContent = "\u00d7"; x.title = `Remove ${cmp.sym.label}`;
      x.addEventListener("click", () => {
        requestConfirm({
          title: "Remove comparison?",
          message: `Remove ${cmp.sym.label} from the chart comparison?`,
          okLabel: "Remove",
          triggerEl: x,
          onConfirm: () => removeCompareSymbol(cmp.sym.id),
        });
      });
      pill.appendChild(x);
      cmpPillsEl.appendChild(pill);
    }
    cmpBtn.classList.toggle("active", compareList.length > 0);
  }

  function addCompareSymbol(sym) {
    if (!sym || sym.id === activeSymbol.id || compareList.some((c) => c.sym.id === sym.id)) return;
    if (compareList.length >= 4) { showToast("Maximum 4 comparison symbols"); return; }
    const used = new Set(compareList.map((c) => c.color));
    const color = COMPARE_COLORS.find((c) => !used.has(c)) || COMPARE_COLORS[0];
    const cmp = { sym, color, daily: [], hourly: [], loading: true, _map: null, _res: null, _mapTf: "", _mapLen: 0 };
    if (compareList.length === 0 && scaleMode !== "pct") {
      prevScaleBeforeCompare = scaleMode;
      setScale("pct", false);
    }
    compareList.push(cmp);
    renderComparePills();
    closeAllPopovers();
    loadCompareData(cmp);
  }

  function removeCompareSymbol(symId) {
    compareList = compareList.filter((c) => c.sym.id !== symId);
    if (compareList.length === 0 && prevScaleBeforeCompare) {
      setScale(prevScaleBeforeCompare, false);
      prevScaleBeforeCompare = null;
    }
    renderComparePills();
    scheduleDraw();
  }

  function renderCompareSearch() {
    ensureStocksParsed();
    const raw = cmpSearch.value.trim();
    cmpListEl.innerHTML = "";
    let pool = [];
    if (!raw) {
      pool = [...POPULAR_COINS.slice(0, 4), ...POPULAR_STOCKS.slice(0, 4), ...FX_POPULAR.slice(0, 3), ...FUT_POPULAR.slice(0, 4), ...US_INDEX_DEFS.slice(0, 3), US_INDEX_DEFS[US_INDEX_DEFS.length - 1], ...INDEX_DEFS.slice(0, 2)];
    } else {
      const u = raw.toUpperCase();
      const q = normNoDot(u), qDot = normQuery(u.replace(/[-$]/g, ".")), qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q, qL = raw.toLowerCase();
      const seen = new Set();
      const scored = [];
      for (const arr of [INDEX_DEFS, US_INDEX_DEFS, GLOBAL_INDEX_DEFS, POPULAR_COINS, POPULAR_STOCKS, POPULAR_HK_STOCKS, POPULAR_CN_STOCKS, FX_POPULAR, FUT_DEFS, allCoinbaseProducts, allFx, allUsStocks, allHkStocks, allCnStocks]) {
        for (const s of arr) {
          if (seen.has(s.id)) continue;
          const sc = matchScore(s, q, qDot, qBase, qL, false);
          if (sc >= 0) { seen.add(s.id); scored.push({ s, sc, len: s.label.length }); }
        }
      }
      scored.sort((a, b) => a.sc - b.sc || a.len - b.len);
      pool = scored.slice(0, 40).map((x) => x.s);
    }
    for (const s of pool) {
      if (s.id === activeSymbol.id) continue;
      const b = document.createElement("button");
      b.type = "button"; b.className = "pop-item";
      const spId = document.createElement("span");
      spId.className = "sym-id"; spId.textContent = s.label;
      const spDesc = document.createElement("span");
      spDesc.className = "sym-desc"; spDesc.style.maxWidth = "150px"; spDesc.textContent = s.desc || s.source;
      b.append(spId, spDesc);
      b.addEventListener("click", () => addCompareSymbol(s));
      cmpListEl.appendChild(b);
    }
  }
  cmpBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = cmpPop.hidden;
    closeAllPopovers();
    if (open) {
      cmpPop.hidden = false; cmpSearch.value = "";
      if (productsFetchState === "idle") loadCoinbaseProducts();
      renderCompareSearch(); cmpSearch.focus();
    }
    cmpBtn.setAttribute("aria-expanded", String(open));
  });
  cmpSearch.addEventListener("input", renderCompareSearch);

  // Trigger compare hourly load when switching to an hourly timeframe
  for (const b of tfBtns) {
    b.addEventListener("click", () => {
      if (isHourly(timeframe)) {
        for (const cmp of compareList) loadCompareHourly(cmp);
      }
    });
  }

  // Bar Replay
  function setReplayBarVisible(vis) {
    const wantHidden = !vis;
    if (replayBar.hidden === wantHidden) return;
    replayBar.hidden = wantHidden;
    resize();
  }

  function syncReplayBtns() {
    const dis = !replayActive || replayLoading;
    rpBackBtn.disabled = dis;
    rpPlayBtn.disabled = dis;
    rpStepBtn.disabled = dis;
    if (rpRevealBtn) rpRevealBtn.hidden = !(replayBlind && replayActive && !replayLoading);
    const ptActive = !dis && sidePanel && !sidePanel.hidden && sideTabPt && sideTabPt.classList.contains("active");
    if (rpPaperBtn) {
      rpPaperBtn.hidden = dis;
      rpPaperBtn.classList.toggle("active", Boolean(ptActive));
    }
    if (sideTabPt) sideTabPt.hidden = dis;
  }

  function clearBlindReplayState(restoreChrome = true) {
    const wasBlind = replayBlind;
    replayBlind = false;
    replayPriceScale = 1;
    replayVolScale = 1;
    replayAnchorTs = null;
    replayAnchorDailyIdx = -1;
    blindDrawings = [];
    undoStacks.delete("__blind__");
    redoStacks.delete("__blind__");
    if (rpRevealBtn) rpRevealBtn.hidden = true;
    if (cmpPillsEl) cmpPillsEl.hidden = false;
    if (wasBlind && restoreChrome && activeSymbol) {
      symLabelEl.textContent = activeSymbol.label;
      symBtn.title = `${activeSymbol.label} \u2014 ${activeSymbol.desc || activeSymbol.source} (click or press / to switch)`;
      writeSymbolToUrl(activeSymbol);
      updateTzMeta();
      syncAdjBtn();
      syncUndoBtns();
      syncDrawBar();
      renderWatchlist();
      updateStatsBox();
    }
  }

  function revealBlindReplay() {
    if (!replayBlind || replayLoading) return;
    stopReplayTimer();
    setPaperPickTarget(null);
    const curCutoff = replayCutoffTs;
    const curHourly = replayCutoffHourly;
    clearBlindReplayState(true);
    autoScale = true;
    if (ptPriceIn) ptPriceIn.value = "";
    if (ptSlIn) ptSlIn.value = "";
    if (ptTpIn) ptTpIn.value = "";
    if (replayActive && curCutoff !== null) {
      applyReplayCutoff(curCutoff, curHourly);
      renderPaperPanel(true);
      resetTitle();
      if (REAL_N > 0) {
        const dtLbl = formatBarLabel(DATA[REAL_N - 1], timeframe, true);
        showToast(`Revealed \u00b7 ${activeSymbol.label}${activeSymbol.desc ? ` (${activeSymbol.desc})` : ""} \u00b7 ${dtLbl}`);
      }
    } else {
      rebuildTimeframe();
      refreshTitle(true);
    }
  }

  function stopReplayTimer() {
    clearInterval(replayTimer);
    replayTimer = null;
    rpPlayBtn.textContent = "Play";
  }

  function fullResampledForReplay() {
    const saved = replayActive;
    const savedLoad = replayLoading;
    replayActive = false;
    replayLoading = false;
    const rows = resampleActive(timeframe);
    replayActive = saved;
    replayLoading = savedLoad;
    return rows;
  }

  function replayBarEndTs(row, tf = timeframe) {
    if (!row) return null;
    return isHourly(tf) ? row[7] : tsFromDateIso(row[7] || row[0]);
  }

  function applyReplayCutoff(ts, isHr = replayCutoffHourly) {
    replayLoading = false;
    replayCutoffTs = ts;
    replayCutoffHourly = Boolean(isHr);
    replayActive = true;
    replayPicking = false;
    rpBadgeEl.textContent = replayBlind ? "BLIND REPLAY" : "REPLAY";
    rpBadgeEl.hidden = false;
    const curSpan = viewEnd - viewStart;
    const prevSpan = curSpan >= 20 ? curSpan : preferredBarsFor(timeframe);
    setActiveData(timeframe);
    if (projPop && !projPop.hidden) syncProjUi(false);
    MIN_BARS = Math.max(1, Math.min(TF_META[timeframe].minBars, N || 1));
    recomputeMas(); recomputeVolMa(); recomputeMacd(); recomputeSignals();
    viewEnd = N + Math.max(1, prevSpan * 0.08);
    viewStart = Math.max(0, viewEnd - prevSpan);
    if (REAL_N > 0) {
      const lastLbl = formatBarLabel(DATA[REAL_N - 1], timeframe, true);
      rpDateEl.textContent = lastLbl;
      if (replayBlind) rpBadgeEl.textContent = `BLIND REPLAY \u00b7 ${lastLbl}`;
      updateReadout(null);
    }
    syncReplayBtns();
    scheduleDraw();
  }

  function stepReplay(delta) {
    if (!replayActive || replayLoading || replayCutoffTs === null) return;
    const rows = fullResampledForReplay();
    if (!rows.length) return;
    const hourlyTf = isHourly(timeframe);
    const prevCutoffTs = replayCutoffTs;
    const prevCutoffHourly = replayCutoffHourly;
    const effCutTs = hourlyTf
      ? (prevCutoffHourly ? prevCutoffTs : (prevCutoffTs + DAY_SEC - 1))
      : tsFromDateIso(isoFromTs(prevCutoffTs).slice(0, 10));
    if (rows[0][8] > effCutTs) {
      stopReplayTimer();
      return;
    }
    let curIdx = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i][8] <= effCutTs) curIdx = i; else break;
    }
    const curEndTs = replayBarEndTs(rows[curIdx], timeframe);
    const isPartial = hourlyTf
      ? (effCutTs < curEndTs)
      : (effCutTs < curEndTs || (effCutTs === curEndTs && prevCutoffHourly));
    const nxt = delta > 0
      ? (isPartial ? curIdx + delta - 1 : curIdx + delta)
      : (curIdx + delta);
    if (nxt < 0) return;
    const hitLatest = nxt >= rows.length - 1;
    const targetIdx = hitLatest ? rows.length - 1 : nxt;
    const targetTs = replayBarEndTs(rows[targetIdx], timeframe);
    const didAdvance = delta > 0 && (targetTs > prevCutoffTs || (targetTs === prevCutoffTs && prevCutoffHourly && !hourlyTf));
    if (hitLatest) stopReplayTimer();
    if (didAdvance) pushPaperUndo(prevCutoffTs, prevCutoffHourly);
    applyReplayCutoff(targetTs, hourlyTf);
    if (didAdvance) {
      processPaperAdvance(prevCutoffTs, prevCutoffHourly, targetTs, hourlyTf);
      renderPaperPanel();
      scheduleDraw();
    } else if (delta < 0) {
      rewindPaperTo(targetTs, hourlyTf);
      renderPaperPanel();
      scheduleDraw();
    }
    if (hitLatest) showToast("Replay reached latest bar");
  }

  function exitReplay() {
    if (!replayActive && !replayPicking && !replayLoading && !replayBlind) return;
    replayRandGen++;
    stopReplayTimer();
    replayActive = false;
    replayPicking = false;
    replayLoading = false;
    replaySwitchingSym = false;
    replayCutoffTs = null;
    replayCutoffHourly = false;
    setReplayBarVisible(false);
    rpBadgeEl.hidden = true;
    replayBtn.classList.remove("active");
    teardownPaperForExit();
    clearBlindReplayState(true);
    syncReplayBtns();
    autoScale = true;
    rebuildTimeframe();
    syncActiveQuoteDom();
    if (liveEnabled && hasLiveFeed()) startLive();
  }

  function getRandomReplayPool(scope = "curated") {
    const out = [];
    const seen = new Set();
    const add = (sym) => {
      if (!sym || !sym.id || seen.has(sym.id)) return;
      seen.add(sym.id);
      out.push(sym);
    };
    if (scope === "wl") {
      for (const id of watchlist) add(resolveInitialSymbol(id));
      if (out.length) return out;
    }
    if (scope === "us") {
      ensureStocksParsed();
      for (const s of POPULAR_STOCKS) add(s);
      for (const s of allUsStocks) add(s);
      return out;
    }
    if (scope === "hkcn") {
      ensureStocksParsed();
      for (const s of POPULAR_HK_STOCKS) add(s);
      for (const s of allHkStocks) add(s);
      for (const s of POPULAR_CN_STOCKS) add(s);
      for (const s of allCnStocks) add(s);
      return out;
    }
    if (scope === "crypto") {
      for (const s of POPULAR_COINS) add(s);
      for (const s of allCoinbaseProducts) add(s);
      for (const s of INDEX_DEFS) add(s);
      return out;
    }
    if (scope === "fxfut") {
      for (const s of FX_POPULAR) add(s);
      for (const s of allFx) add(s);
      for (const s of FUT_DEFS) add(s);
      return out;
    }
    if (scope === "index") {
      for (const s of US_INDEX_DEFS) add(s);
      for (const s of GLOBAL_INDEX_DEFS) add(s);
      for (const s of INDEX_DEFS) add(s);
      return out;
    }
    if (scope === "all") {
      ensureStocksParsed();
      for (const s of SYMBOL_BY_ID.values()) add(s);
      return out;
    }
    // Default "curated" (Mix): user's watchlists + liquid popular symbols across all markets
    for (const wl of watchlists) {
      for (const id of wl.items) add(resolveInitialSymbol(id));
    }
    for (const grp of [POPULAR_COINS, POPULAR_STOCKS, POPULAR_HK_STOCKS, POPULAR_CN_STOCKS, FX_POPULAR, FUT_DEFS, US_INDEX_DEFS, GLOBAL_INDEX_DEFS, INDEX_DEFS]) {
      for (const s of grp) add(s);
    }
    return out;
  }

  function pickRandomDailyIndex(total) {
    if (total <= 2) return Math.max(0, total - 1);
    const lo = Math.max(1, Math.floor((total - 1) * 0.35));
    const hi = Math.max(lo, Math.min(total - 2, Math.floor((total - 1) * 0.50)));
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  async function startRandomReplay() {
    const gen = ++replayRandGen;
    stopReplayTimer();
    stopLiveTimersAndAbort();
    closeWs();
    replayActive = false;
    replayCutoffTs = null;
    replayCutoffHourly = false;
    replayPicking = true;
    replayLoading = true;
    replayBlind = true;
    replayPriceScale = 1;
    replayVolScale = 1;
    replayAnchorTs = null;
    replayAnchorDailyIdx = -1;
    blindDrawings = [];
    undoStacks.delete("__blind__");
    redoStacks.delete("__blind__");
    setReplayBarVisible(true);
    rpBadgeEl.textContent = replayBlind ? "BLIND REPLAY" : "REPLAY";
    rpBadgeEl.hidden = false;
    replayBtn.classList.add("active");
    if (cmpPillsEl) cmpPillsEl.hidden = true;
    symLabelEl.textContent = "HIDDEN";
    symBtn.title = "Hidden symbol (Blind Replay) \u2014 click Reveal or Exit to show";
    document.title = "Blind Replay";
    updateTzMeta();
    syncAdjBtn();
    setLiveStatus("paused", "Replay", "Blind Bar Replay active \u2014 live feed paused");
    syncReplayBtns();
    renderWatchlist();
    updateStatsBox();

    const scope = rpPoolSel ? rpPoolSel.value : "curated";
    const pool = getRandomReplayPool(scope);
    if (!pool.length) {
      replayLoading = false;
      clearBlindReplayState(true);
      rpDateEl.textContent = "Click a bar\u2026";
      syncReplayBtns();
      showToast("No symbols available for random replay");
      return;
    }

    const tried = new Set();
    if (pool.length > 1 && activeSymbol) tried.add(activeSymbol.id);
    const maxAttempts = Math.min(6, pool.length);

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (gen !== replayRandGen) return;
      const avail = pool.filter((s) => !tried.has(s.id));
      const pickPool = avail.length ? avail : pool;
      const sym = pickPool[Math.floor(Math.random() * pickPool.length)];
      tried.add(sym.id);

      rpDateEl.textContent = "Loading\u2026";
      replaySwitchingSym = true;
      try {
        setSymbol(sym.id);
        if (timeframe !== "1D") setTimeframe("1D");
      } finally {
        replaySwitchingSym = false;
      }
      if (gen !== replayRandGen) return;
      stopLiveTimersAndAbort();
      closeWs();
      scheduleDraw();

      if (isSpotSymbol(sym) && !dailyFullyLoaded) {
        const p = dailyLoadPromise || ensureDailyHistory(sym.id);
        await Promise.race([p, sleep(15000)]);
      }
      if (gen !== replayRandGen || !activeSymbol || activeSymbol.id !== sym.id) return;

      const minNeeded = attempt === maxAttempts - 1 ? 10 : 20;
      if (DAILY.length >= minNeeded) {
        const total = DAILY.length;
        const idx = pickRandomDailyIndex(total);
        const cutoffTs = tsFromDateIso(DAILY[idx][0]);
        const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
        const f0 = divTbl && divTbl.factors.length === total ? divTbl.factors[idx] : 1;
        const rawClose = DAILY[idx][4] * f0;
        replayPriceScale = Number.isFinite(rawClose) && rawClose > 0 ? 100 / rawClose : 1;
        let vSum = 0, vCnt = 0;
        for (let j = Math.max(0, idx - 59); j <= idx; j++) {
          if (DAILY[j][5] > 0) { vSum += DAILY[j][5]; vCnt++; }
        }
        replayVolScale = vCnt > 0 && vSum > 0 ? 100 / (vSum / vCnt) : 1;
        replayAnchorTs = cutoffTs;
        replayAnchorDailyIdx = idx;
        stopLiveTimersAndAbort();
        closeWs();
        autoScale = true;
        applyReplayCutoff(cutoffTs, false);
        resetPaperSession(paperStartBalance, false);
        openPaperPanelForReplay(true);
        setLiveStatus("paused", "Replay", "Blind Bar Replay active \u2014 live feed paused");
        renderWatchlist();
        updateStatsBox();
        const startLbl = REAL_N > 0 ? formatBarLabel(DATA[REAL_N - 1], timeframe, true) : "";
        showToast(`Blind Replay ready${startLbl ? ` \u00b7 ${startLbl}` : ""} (click Reveal anytime to uncover)`);
        return;
      }
    }

    if (gen !== replayRandGen) return;
    replayLoading = false;
    clearBlindReplayState(true);
    replayPicking = true;
    rpBadgeEl.hidden = true;
    rpDateEl.textContent = "Click a bar\u2026";
    syncReplayBtns();
    rebuildTimeframe();
    showToast("Could not load enough daily history \u2014 try Random again");
  }

  _onReplayPick = (idx) => {
    if (!replayLoading && idx >= 0 && idx < REAL_N) {
      stopLiveTimersAndAbort(); closeWs();
      applyReplayCutoff(replayBarEndTs(DATA[idx], timeframe), isHourly(timeframe));
      resetPaperSession(paperStartBalance, false);
      renderPaperPanel(true);
    }
  };

  _drawReplayGuide = (L, idxToX) => {
    if (!replayPicking || replayLoading || hoverIdx === null) return;
    const x = Math.floor(idxToX(hoverIdx)) + 0.5;
    ctx.save();
    ctx.fillStyle = "rgba(15, 23, 42, 0.08)";
    ctx.fillRect(x, L.priceTop, Math.max(0, L.plotW - x), L.axisY - L.priceTop);
    ctx.strokeStyle = "#0284c7"; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(x, L.priceTop); ctx.lineTo(x, L.axisY); ctx.stroke();
    ctx.restore();
  };

  replayBtn.addEventListener("click", () => {
    if (replayActive || replayPicking || replayLoading) { exitReplay(); return; }
    replayPicking = true;
    setReplayBarVisible(true);
    rpDateEl.textContent = "Click a bar\u2026";
    replayBtn.classList.add("active");
    if (cmpPillsEl) cmpPillsEl.hidden = true;
    syncReplayBtns();
    showToast("Click any candle or press Random to start Bar Replay");
    scheduleDraw();
  });
  rpPickBtn.addEventListener("click", () => {
    replayRandGen++;
    stopReplayTimer();
    setPaperPickTarget(null);
    replayLoading = false; replaySwitchingSym = false;
    replayActive = false; replayCutoffTs = null; replayCutoffHourly = false; replayPicking = true;
    rpBadgeEl.hidden = true;
    clearBlindReplayState(true);
    rpDateEl.textContent = "Click a bar\u2026";
    syncReplayBtns();
    autoScale = true;
    rebuildTimeframe();
  });
  rpRandBtn.addEventListener("click", startRandomReplay);
  if (rpPaperBtn) {
    rpPaperBtn.addEventListener("click", () => {
      if (!replayActive || replayLoading) return;
      if (paperPrevSideState === null) capturePaperPrevSideState();
      openSidePanel("pt", true, false);
      syncReplayBtns();
    });
  }
  if (rpRevealBtn) rpRevealBtn.addEventListener("click", revealBlindReplay);
  rpStepBtn.addEventListener("click", () => stepReplay(1));
  rpBackBtn.addEventListener("click", () => stepReplay(-1));
  rpPlayBtn.addEventListener("click", () => {
    if (!replayActive || replayLoading) return;
    if (replayTimer) { stopReplayTimer(); return; }
    rpPlayBtn.textContent = "Pause";
    replayTimer = setInterval(() => stepReplay(1), Number(rpSpeedSel.value) || 800);
  });
  rpSpeedSel.addEventListener("change", () => {
    if (replayTimer) {
      stopReplayTimer();
      rpPlayBtn.textContent = "Pause";
      replayTimer = setInterval(() => stepReplay(1), Number(rpSpeedSel.value) || 800);
    }
  });
  rpExitBtn.addEventListener("click", exitReplay);
  syncReplayBtns();

  // Multi-chart split layout (1x1, 1x2, 2x1, 2x2)
  let currentLayout = "1x1";
  const DEFAULT_SPLIT_SYMS = ["BTC-USD", "ETH-USD", "US:AAPL", "US:SPY"];
  function setSplitLayout(mode) {
    currentLayout = mode;
    layoutPop.querySelectorAll("[data-layout]").forEach((b) => b.classList.toggle("active", b.dataset.layout === mode));
    layoutBtn.classList.toggle("active", mode !== "1x1");
    closeAllPopovers();
    if (mode === "1x1") {
      document.body.classList.remove("split-mode");
      splitGrid.hidden = true;
      splitGrid.innerHTML = "";
      resize();
      if (liveEnabled && hasLiveFeed()) startLive();
      return;
    }
    document.body.classList.add("split-mode");
    stopLiveTimersAndAbort(); closeWs();
    const count = mode === "2x2" ? 4 : 2;
    const saved = lsGet("tv.splitPanes", DEFAULT_SPLIT_SYMS);
    const syms = [activeSymbol.id];
    for (const s of [...saved, ...DEFAULT_SPLIT_SYMS]) {
      if (!syms.includes(s) && syms.length < count) syms.push(s);
    }
    lsSet("tv.splitPanes", syms);
    const baseHref = window.location.href.split("#")[0].split("?")[0];
    splitGrid.className = `g-${mode}`;
    splitGrid.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const sym = resolveInitialSymbol(syms[i]);
      const tok = encodeURIComponent(urlTokenForSymbol(sym)).replace(/%3A/gi, ":");
      const fr = document.createElement("iframe");
      fr.src = `${baseHref}?embed=1#${tok}`;
      fr.title = sym.label;
      splitGrid.appendChild(fr);
    }
    splitGrid.hidden = false;
  }
  if (layoutBtn) {
    layoutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = layoutPop.hidden;
      closeAllPopovers();
      layoutPop.hidden = !open;
      layoutBtn.setAttribute("aria-expanded", String(open));
    });
    layoutPop.querySelectorAll("[data-layout]").forEach((b) => b.addEventListener("click", () => setSplitLayout(b.dataset.layout)));
  }
  if (stateBtn && statePop) {
    stateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = statePop.hidden;
      closeAllPopovers();
      statePop.hidden = !open;
      stateBtn.setAttribute("aria-expanded", String(open));
      if (open) syncServerStatusUi();
    });
    statePop.addEventListener("click", (e) => e.stopPropagation());
    if (stateExportBtn) stateExportBtn.addEventListener("click", () => exportSettingsJson());
    if (stateImportBtn) stateImportBtn.addEventListener("click", () => importSettingsJsonFile());
  }

  // Snapshot PNG
  snapBtn.addEventListener("click", () => {
    try {
      const off = document.createElement("canvas");
      off.width = canvas.width; off.height = canvas.height;
      const octx = off.getContext("2d");
      octx.fillStyle = "#ffffff"; octx.fillRect(0, 0, off.width, off.height);
      octx.drawImage(canvas, 0, 0);
      octx.scale(dpr, dpr);
      const last = REAL_N > 0 ? DATA[REAL_N - 1] : null;
      const wmSym = replayBlind ? "Blind Replay" : activeSymbol.label;
      const wm = `${wmSym} \u00b7 ${timeframe}` + (last ? ` \u00b7 ${fmtPriceFull(last[4])} \u00b7 ${formatBarLabel(last, timeframe, true)}` : "");
      octx.font = `600 12px ${COLORS.mono}`;
      octx.fillStyle = "rgba(15, 23, 42, 0.45)";
      octx.fillText(wm, 12, 18);
      const a = document.createElement("a");
      a.href = off.toDataURL("image/png");
      a.download = replayBlind
        ? `blind-replay_${timeframe}.png`
        : `${activeSymbol.label.replace(/[^A-Z0-9._-]/gi, "-")}_${timeframe}_${utcTodayIso()}.png`;
      a.click();
      showToast(`Saved ${a.download}`);
    } catch (_) {
      showToast("Could not export snapshot");
    }
  });

  // Fullscreen & Auto-scale
  if (fsBtn) {
    fsBtn.addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    });
  }
  if (adjBtn) adjBtn.addEventListener("click", () => toggleAdjDiv());
  autoBtn.addEventListener("click", () => { autoScale = true; syncButtons(); scheduleDraw(); });

  // Go to date
  gotoBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (replayBlind) { showToast("Go to date is hidden during Blind Replay"); return; }
    const open = gotoPop.hidden;
    closeAllPopovers();
    if (open) {
      gotoPop.hidden = false;
      gotoInput.value = REAL_N > 0 ? (isHourly(timeframe) ? isoFromTs(DATA[REAL_N - 1][8]) : DATA[REAL_N - 1][0]).slice(0, 10) : utcTodayIso();
      gotoInput.focus();
    }
  });
  function jumpToDate(iso) {
    if (!iso || REAL_N === 0) return;
    const targetTs = tsFromDateIso(iso);
    const idx = findTsIndex(targetTs);
    const span = viewEnd - viewStart;
    [viewStart, viewEnd] = clampView(idx - span * 0.5, idx + span * 0.5);
    closeAllPopovers();
    scheduleDraw();
  }
  gotoGoBtn.addEventListener("click", () => jumpToDate(gotoInput.value));
  gotoInput.addEventListener("keydown", (e) => { if (e.key === "Enter") jumpToDate(gotoInput.value); else if (e.key === "Escape") closeAllPopovers(); });

  // Live clock
  function tickClock() {
    if (sbClockEl) sbClockEl.textContent = formatLocalClock(new Date());
  }
  tickClock();
  setInterval(tickClock, 1000);

  // Watchlist & Alerts sidebar
  const DEFAULT_WATCHLIST = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "DOGE-USD", "US:AAPL", "US:NVDA", "US:SPY", "US:QQQ", ".SPX", "TOTALES", "TOTAL2ES", "BTC.D"];
  function newWlId() {
    return "wl_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  }
  function loadWatchlistsState() {
    const saved = lsGet("tv.watchlists", null);
    if (saved && Array.isArray(saved.lists) && saved.lists.length) {
      const lists = [];
      const seen = new Set();
      for (const raw of saved.lists) {
        if (!raw || typeof raw !== "object") continue;
        const id = typeof raw.id === "string" && raw.id.trim() && !seen.has(raw.id.trim()) ? raw.id.trim() : newWlId();
        seen.add(id);
        const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 40) : "Watchlist";
        const items = Array.isArray(raw.items) ? raw.items.filter((x) => typeof x === "string" && x) : [];
        lists.push({ id, name, items });
      }
      if (lists.length) {
        const activeId = lists.some((l) => l.id === saved.activeId) ? saved.activeId : lists[0].id;
        return { activeId, lists };
      }
    }
    const legacy = lsGet("tv.watchlist", null);
    const items = Array.isArray(legacy) && legacy.length
      ? legacy.filter((x) => typeof x === "string" && x)
      : DEFAULT_WATCHLIST.slice();
    return { activeId: "wl_default", lists: [{ id: "wl_default", name: "Watchlist", items: items.length ? items : DEFAULT_WATCHLIST.slice() }] };
  }
  const _wlInit = loadWatchlistsState();
  let watchlists = _wlInit.lists;
  let activeWlId = _wlInit.activeId;
  let watchlist = (watchlists.find((l) => l.id === activeWlId) || watchlists[0]).items;
  let wlMenuMode = null; // null | { type: "rename" | "delete", id } | { type: "create" }
  function activeWatchlist() {
    return watchlists.find((l) => l.id === activeWlId) || watchlists[0];
  }
  function wlItemMatches(id, symId) {
    if (id === symId) return true;
    return resolveInitialSymbol(id).id === symId;
  }
  function mutateWatchlists(mutator) {
    const latest = loadWatchlistsState();
    const lists = latest.lists;
    const targetId = lists.some((l) => l.id === activeWlId) ? activeWlId : latest.activeId;
    const res = mutator(lists, targetId);
    if (res === false || !lists.length) return false;
    const wantId = res && typeof res === "object" && typeof res.activeId === "string" ? res.activeId : targetId;
    activeWlId = lists.some((l) => l.id === wantId) ? wantId : lists[0].id;
    watchlists = lists;
    watchlist = (watchlists.find((l) => l.id === activeWlId) || watchlists[0]).items;
    lsSet("tv.watchlists", { activeId: activeWlId, lists: watchlists });
    return true;
  }
  function saveWatchlists() {
    const cur = activeWatchlist();
    if (cur) cur.items = watchlist;
    const snapId = activeWlId;
    const snapItems = watchlist.slice();
    mutateWatchlists((lists, tid) => {
      const wl = lists.find((l) => l.id === snapId) || lists.find((l) => l.id === tid);
      if (wl) wl.items = snapItems;
      return { activeId: wl ? wl.id : tid };
    });
  }
  function syncWatchlistsFromStorage() {
    if (wlDrag) { wlRenderPending = true; return; }
    const saved = loadWatchlistsState();
    const nextActiveId = saved.lists.some((l) => l.id === activeWlId) ? activeWlId : saved.activeId;
    const prevJson = JSON.stringify(watchlists);
    const nextJson = JSON.stringify(saved.lists);
    if (prevJson === nextJson && nextActiveId === activeWlId) return;
    const prevIds = new Set(watchlist.map((id) => resolveInitialSymbol(id).id));
    watchlists = saved.lists;
    activeWlId = nextActiveId;
    watchlist = (watchlists.find((l) => l.id === activeWlId) || watchlists[0]).items;
    const hasNew = watchlist.some((id) => !prevIds.has(resolveInitialSymbol(id).id));
    syncWlSelectorLabel();
    renderWatchlist();
    if (isWatchlistVisible()) {
      syncWatchlistWs();
      restoreCnbcPollIfWatchdog();
      if (hasNew) refreshWatchlistQuotes(true);
    }
    if (wlPop && !wlPop.hidden && !wlMenuMode) renderWatchlistMenu();
  }
  function removeSymbolFromWatchlistConfirmed(symId, triggerEl = null) {
    if (!symId) return;
    const wl = activeWatchlist();
    if (!wl || !wl.items.some((x) => wlItemMatches(x, symId))) return;
    const sym = resolveInitialSymbol(symId);
    const label = sym ? sym.label : symId;
    const wlId = wl.id;
    const wlName = wl.name;
    requestConfirm({
      title: "Remove from watchlist?",
      message: `Remove ${label} from "${wlName}"?`,
      okLabel: "Remove",
      triggerEl,
      onConfirm: () => {
        mutateWatchlists((lists) => {
          const target = lists.find((l) => l.id === wlId);
          if (!target) return false;
          const next = target.items.filter((x) => !wlItemMatches(x, symId));
          if (next.length === target.items.length) return false;
          target.items = next;
        });
        renderWatchlist();
        syncWatchlistWs();
        restoreCnbcPollIfWatchdog();
      },
    });
  }
  function toggleSymbolInWatchlist(symId, triggerEl = null) {
    if (!symId) return;
    const curWl = activeWatchlist();
    if (curWl && curWl.items.some((x) => wlItemMatches(x, symId))) {
      removeSymbolFromWatchlistConfirmed(symId, triggerEl);
      return;
    }
    let added = false;
    mutateWatchlists((lists, tid) => {
      const wl = lists.find((l) => l.id === tid);
      if (!wl) return false;
      if (wl.items.some((x) => wlItemMatches(x, symId))) return false;
      wl.items.unshift(symId);
      added = true;
    });
    renderWatchlist();
    syncWatchlistWs();
    restoreCnbcPollIfWatchdog();
    if (added && isWatchlistVisible()) refreshWatchlistQuotes(true);
  }
  function syncWlSelectorLabel() {
    const cur = activeWatchlist();
    if (!cur) return;
    if (wlSelNameEl) wlSelNameEl.textContent = cur.name;
    if (wlSelBtn) wlSelBtn.title = `${cur.name} \u2014 click to switch or manage watchlists`;
  }
  let showAlertsTab = lsGet("tv.showAlerts", false) === true;
  let wlQuotes = new Map(); // symId -> { px, chgPct }
  let wlSort = { col: null, dir: 1 };
  let wlTimer = null;

  let alerts = lsGet("tv.alerts", []);
  if (!Array.isArray(alerts)) alerts = [];
  let alertMuted = lsGet("tv.alertMuted", false);
  const prevAlertPrice = new Map();

  function playAlertBeep() {
    if (alertMuted) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = new AC();
      const osc = ac.createOscillator(), g = ac.createGain();
      osc.type = "sine"; osc.frequency.value = 880;
      g.gain.setValueAtTime(0.08, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.35);
      osc.connect(g); g.connect(ac.destination);
      osc.start(); osc.stop(ac.currentTime + 0.36);
    } catch (_) {}
  }

  function syncMuteBtn() {
    if (alMuteBtn) {
      alMuteBtn.textContent = alertMuted ? "Muted" : "Sound";
      alMuteBtn.classList.toggle("active", !alertMuted);
    }
  }
  if (alMuteBtn) {
    alMuteBtn.addEventListener("click", () => { alertMuted = !alertMuted; lsSet("tv.alertMuted", alertMuted); syncMuteBtn(); });
    syncMuteBtn();
  }

  const WL_CNBC_POLL_MS = 1000;
  const WL_FALLBACK_CRYPTO_POLL_MS = 5000;
  let wlWs = null;
  let wlWsProvider = null;
  let wlWsGotFresh = false;
  let wlWsStaleTimer = null;
  let wlWsSubs = new Set();
  let wlWsReconnectTimer = null;
  let wlWsRetry = 0;
  let wlFbCryptoLastMs = 0;
  let wlFbCryptoInFlight = false;
  let wlCnbcBackoff = 0;
  let wlCnbcInFlight = false;
  let wlCnbcReqId = 0;
  let wlCbLastTradeId = new Map();
  let wlLastUtcDate = utcTodayIso();
  let wlMidnightTimer = null;
  let wlRowRefs = new Map();
  let wlDirtyIds = new Set();
  let wlPatchTimer = null;
  let wlLastSortRenderMs = 0;

  function isWatchlistVisible() {
    const tabEl = document.getElementById("stab-wl");
    return Boolean(!IS_EMBED && sidePanel && !sidePanel.hidden && tabEl && !tabEl.hidden && !document.hidden);
  }

  function closeWatchlistWs() {
    clearTimeout(wlWsReconnectTimer); wlWsReconnectTimer = null;
    clearTimeout(wlWsStaleTimer); wlWsStaleTimer = null;
    wlWsSubs.clear();
    wlCbLastTradeId.clear();
    wlWsProvider = null;
    wlWsGotFresh = false;
    if (!wlWs) return;
    const s = wlWs; wlWs = null;
    s.onopen = s.onmessage = s.onerror = s.onclose = null;
    try { s.close(); } catch (_) {}
  }

  function resetWlWsStaleTimer(ms = WS_STALE_MS) {
    clearTimeout(wlWsStaleTimer);
    if (!wlWs || !isWatchlistVisible()) return;
    wlWsStaleTimer = setTimeout(() => {
      if (wlWs && isWatchlistVisible()) {
        if (wlWsProvider === "coinbase") probeCoinbaseHealth(true);
        try { wlWs.close(); } catch (_) {}
      }
    }, ms);
  }

  function syncWatchlistWs() {
    if (!isWatchlistVisible() || !navigator.onLine) {
      closeWatchlistWs();
      return;
    }
    const want = new Set();
    for (const id of watchlist) {
      const sym = resolveInitialSymbol(id);
      if (sym && sym.provider === "coinbase") want.add(sym.id);
    }
    if (!want.size) {
      closeWatchlistWs();
      return;
    }
    if (cbHealth.state === "unknown" && !wlWs) {
      probeCoinbaseHealth(false).then(() => {
        if (isWatchlistVisible() && !wlWs) syncWatchlistWs();
      });
      return;
    }
    const wantProvider = isCoinbasePreferred(true) ? "coinbase" : "kraken";
    const wantFiltered = wantProvider === "kraken"
      ? new Set(Array.from(want).filter((id) => !krakenMissing.has(id)))
      : want;
    if (!wantFiltered.size) {
      closeWatchlistWs();
      return;
    }
    if (wlWs && wlWsProvider !== wantProvider) {
      closeWatchlistWs();
    }
    if (wlWs && wlWs.readyState === WebSocket.OPEN) {
      const toAdd = [], toRem = [];
      for (const id of wantFiltered) if (!wlWsSubs.has(id)) toAdd.push(id);
      for (const id of wlWsSubs) if (!wantFiltered.has(id)) toRem.push(id);
      try {
        if (wantProvider === "coinbase") {
          if (toRem.length) {
            wlWs.send(JSON.stringify({ type: "unsubscribe", product_ids: toRem, channels: ["ticker"] }));
            for (const id of toRem) { wlWsSubs.delete(id); wlCbLastTradeId.delete(id); }
          }
          if (toAdd.length) {
            wlWs.send(JSON.stringify({ type: "subscribe", product_ids: toAdd, channels: ["ticker"] }));
            for (const id of toAdd) wlWsSubs.add(id);
          }
        } else {
          if (toRem.length) {
            wlWs.send(JSON.stringify({ method: "unsubscribe", params: { channel: "ticker", symbol: toRem.map((id) => id.replace("-", "/")) } }));
            for (const id of toRem) wlWsSubs.delete(id);
          }
          if (toAdd.length) {
            wlWs.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: toAdd.map((id) => id.replace("-", "/")) } }));
            for (const id of toAdd) wlWsSubs.add(id);
          }
        }
      } catch (_) {
        closeWatchlistWs();
        syncWatchlistWs();
      }
      return;
    }
    if (wlWs && wlWs.readyState === WebSocket.CONNECTING) return;
    clearTimeout(wlWsReconnectTimer); wlWsReconnectTimer = null;
    let sock;
    try { sock = new WebSocket(wantProvider === "coinbase" ? WS_URL : KRAKEN_WS_URL); } catch (_) { return; }
    wlWs = sock;
    wlWsProvider = wantProvider;
    wlWsGotFresh = false;
    resetWlWsStaleTimer(WS_CONNECT_TIMEOUT_MS);
    sock.onopen = () => {
      if (wlWs !== sock || !isWatchlistVisible()) { try { sock.close(); } catch (_) {} return; }
      wlWsRetry = 0;
      const ids = [];
      for (const id of watchlist) {
        const sym = resolveInitialSymbol(id);
        if (sym && sym.provider === "coinbase" && (wantProvider === "coinbase" || !krakenMissing.has(sym.id))) ids.push(sym.id);
      }
      if (!ids.length) { closeWatchlistWs(); return; }
      wlWsSubs = new Set(ids);
      try {
        if (wantProvider === "coinbase") {
          sock.send(JSON.stringify({ type: "subscribe", product_ids: ids, channels: ["ticker"] }));
        } else {
          sock.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: ids.map((id) => id.replace("-", "/")) } }));
        }
      } catch (_) {}
      resetWlWsStaleTimer();
    };
    sock.onmessage = (ev) => {
      if (wlWs !== sock || !isWatchlistVisible()) return;
      resetWlWsStaleTimer();
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (wantProvider === "coinbase") {
        if (msg.type !== "ticker" || !msg.product_id) return;
        const pid = msg.product_id;
        const tMs = msg.time ? Date.parse(msg.time) : Date.now();
        if (Number.isFinite(tMs) && Date.now() - tMs > CB_STALE_TRADE_MS) {
          if (pid === "BTC-USD" || pid === "ETH-USD") probeCoinbaseHealth(true);
          return;
        }
        wlWsGotFresh = true;
        const tradeId = typeof msg.trade_id === "number" ? msg.trade_id : 0;
        if (tradeId > 0) {
          const prevTid = wlCbLastTradeId.get(pid) || 0;
          if (tradeId < prevTid) return;
          wlCbLastTradeId.set(pid, tradeId);
        }
        if (activeSymbol && pid === activeSymbol.id && isCoinbaseSymbol(activeSymbol)) return;
        const px = Number(msg.price);
        if (!Number.isFinite(px) || px <= 0) return;
        applyCbWatchlistQuote(pid, px, Number(msg.open_24h), "ws");
      } else {
        if (msg.method === "subscribe" && msg.success === false && msg.symbol) {
          const pid = String(msg.symbol).replace("/", "-");
          krakenMissing.add(pid);
          wlWsSubs.delete(pid);
          return;
        }
        if (msg.channel !== "ticker" || !Array.isArray(msg.data)) return;
        for (const d of msg.data) {
          if (!d || !d.symbol) continue;
          const pid = String(d.symbol).replace("/", "-");
          if (activeSymbol && pid === activeSymbol.id && isCoinbaseSymbol(activeSymbol)) continue;
          const px = Number(d.last);
          if (!Number.isFinite(px) || px <= 0) continue;
          wlWsGotFresh = true;
          const chg = Number(d.change);
          const op = Number.isFinite(chg) ? px - chg : NaN;
          applyCbWatchlistQuote(pid, px, op, "ws");
        }
      }
    };
    sock.onerror = () => { if (wlWs === sock) { try { sock.close(); } catch (_) {} } };
    sock.onclose = () => {
      if (wlWs !== sock) return;
      const closedProv = wlWsProvider;
      const hadFresh = wlWsGotFresh;
      clearTimeout(wlWsStaleTimer); wlWsStaleTimer = null;
      wlWs = null;
      wlWsProvider = null;
      wlWsGotFresh = false;
      wlWsSubs.clear();
      if (!isWatchlistVisible() || !navigator.onLine) return;
      if (closedProv === "coinbase" && !hadFresh) {
        probeCoinbaseHealth(true).then((up) => {
          if (!isWatchlistVisible() || wlWs) return;
          if (!up) { wlWsRetry = 0; syncWatchlistWs(); return; }
          const delay = Math.min(10000, 2000 * Math.pow(2, wlWsRetry++));
          wlWsReconnectTimer = setTimeout(() => { wlWsReconnectTimer = null; syncWatchlistWs(); }, delay);
        });
        return;
      }
      const delay = Math.min(10000, 2000 * Math.pow(2, wlWsRetry++));
      wlWsReconnectTimer = setTimeout(() => { wlWsReconnectTimer = null; syncWatchlistWs(); }, delay);
    };
  }

  async function refreshWatchlistFallbackCrypto() {
    if (wlFbCryptoInFlight || !isWatchlistVisible() || !navigator.onLine) return;
    if (Date.now() - wlFbCryptoLastMs < WL_FALLBACK_CRYPTO_POLL_MS) return;
    const missing = [];
    const wsOpen = Boolean(wlWs && wlWs.readyState === WebSocket.OPEN);
    for (const id of watchlist) {
      const sym = resolveInitialSymbol(id);
      if (!sym || sym.provider !== "coinbase") continue;
      if (activeSymbol && sym.id === activeSymbol.id) continue;
      if (wsOpen && wlWsSubs.has(sym.id) && (wlWsProvider !== "coinbase" || cbHealth.state !== "down")) continue;
      missing.push(sym.id);
    }
    if (!missing.length) return;
    wlFbCryptoInFlight = true;
    wlFbCryptoLastMs = Date.now();
    try {
      let i = 0;
      const worker = async () => {
        while (i < missing.length && isWatchlistVisible()) {
          const pid = missing[i++];
          const st = await fetchSpotTickerStats(pid);
          if (st && isWatchlistVisible() && (!activeSymbol || pid !== activeSymbol.id)) {
            applyCbWatchlistQuote(pid, st.px, st.op, "stats");
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, missing.length) }, worker));
    } finally {
      wlFbCryptoInFlight = false;
    }
  }

  function applyCbWatchlistQuote(pid, px, op, src) {
    const prevQ = wlQuotes.get(pid);
    const open24h = Number.isFinite(op) && op > 0 ? op : (prevQ && Number.isFinite(prevQ.open24h) ? prevQ.open24h : NaN);
    const dPc = getCoinbaseDailyPrevClose(pid, true);
    let base = NaN;
    let prevCloseSrc = "";
    if (Number.isFinite(dPc) && dPc > 0) {
      base = dPc;
      prevCloseSrc = "utc";
    } else if (cbPrevCloseFailed.has(pid) && Number.isFinite(open24h) && open24h > 0) {
      base = open24h;
      prevCloseSrc = "24h";
    } else if (!cbPrevCloseFailed.has(pid)) {
      ensureCbPrevClose(pid);
    }
    const chgPct = Number.isFinite(base) && base > 0 ? ((px - base) / base) * 100 : NaN;
    wlQuotes.set(pid, { px, prevClose: base, prevCloseSrc, open24h, chgPct, src, ts: Date.now() });
    scheduleWlPatch(pid);
  }

  function ensureWatchlistCbPrevCloses(force = false) {
    const ids = [];
    for (const id of watchlist) {
      const sym = resolveInitialSymbol(id);
      if (!sym || sym.provider !== "coinbase") continue;
      if (!force && activeSymbol && sym.id === activeSymbol.id) {
        if (Number.isFinite(getCoinbaseDailyPrevClose(sym.id, true))) continue;
        if ((syncAbort || dailyAbort) && !(isHourly(timeframe) && DAILY.length === 0)) continue;
      }
      ids.push(sym.id);
    }
    return fetchCbPrevClosesBatch(ids, force);
  }

  function scheduleWlPatch(symId) {
    wlDirtyIds.add(symId);
    if (wlPatchTimer) return;
    wlPatchTimer = setTimeout(flushWlPatches, 200);
  }

  function patchWlRow(symId) {
    const ref = wlRowRefs.get(symId);
    if (!ref) return false;
    const isAct = Boolean(activeSymbol && symId === activeSymbol.id && displayedActiveQuote && displayedActiveQuote.symId === symId);
    const storedQ = wlQuotes.get(symId);
    const q = isAct
      ? {
          px: displayedActiveQuote.price,
          chgPct: displayedActiveQuote.pct,
          ext: displayedActiveQuote.ext !== undefined ? displayedActiveQuote.ext : (storedQ ? storedQ.ext : null),
          status: displayedActiveQuote.status !== undefined ? displayedActiveQuote.status : (storedQ ? storedQ.status : ""),
        }
      : storedQ;
    if (!q) return false;
    const visExt = visibleWlExt(ref.sym, q);
    const hasExt = Boolean(visExt);
    if (hasExt !== ref.hasExt) return true;
    const pxTxt = fmtWlPrice(ref.sym, q.px);
    if (ref.pxEl.textContent !== pxTxt) ref.pxEl.textContent = pxTxt;
    const chgCls = pctChangeClass(q.chgPct);
    const chgTxt = fmtPctChange(q.chgPct);
    if (ref.chgEl.textContent !== chgTxt) ref.chgEl.textContent = chgTxt;
    if (ref.chgEl.className !== chgCls) ref.chgEl.className = chgCls;
    if (hasExt) {
      const ext = visExt;
      const ePctCls = pctChangeClass(ext.chgPct);
      const eCls = ePctCls ? `wl-ext-val ${ePctCls}` : "wl-ext-val";
      const ePctTxt = fmtPctChange(ext.chgPct);
      const ePxTxt = fmtWlPrice(ref.sym, ext.px);
      const sess = ext.tag === "PM" ? "Pre-market" : "After-hours";
      const tip = `${sess}: ${ePxTxt}${ext.chg ? ` (${ext.chg}, ${ePctTxt})` : ` (${ePctTxt})`}${ext.when ? ` \u00b7 ${ext.when}` : ""}`;
      if (ref.extTagEl.textContent !== ext.tag) ref.extTagEl.textContent = ext.tag;
      if (ref.extTagEl.title !== tip) { ref.extTagEl.title = ref.extPxEl.title = ref.extChgEl.title = tip; }
      if (ref.extPxEl.textContent !== ePxTxt) ref.extPxEl.textContent = ePxTxt;
      if (ref.extChgEl.textContent !== ePctTxt) ref.extChgEl.textContent = ePctTxt;
      if (ref.extChgEl.className !== eCls) ref.extChgEl.className = eCls;
    }
    return false;
  }

  function flushWlPatches() {
    wlPatchTimer = null;
    if (!wlDirtyIds.size || !isWatchlistVisible()) { wlDirtyIds.clear(); return; }
    const ids = Array.from(wlDirtyIds);
    wlDirtyIds.clear();
    let needsFull = false;
    for (const symId of ids) {
      if (patchWlRow(symId)) { needsFull = true; break; }
    }
    const now = Date.now();
    if (needsFull || ((wlSort.col === "px" || wlSort.col === "chg") && now - wlLastSortRenderMs >= 1000)) {
      if (wlDrag) {
        if (needsFull) wlRenderPending = true;
      } else {
        wlLastSortRenderMs = now;
        renderWatchlist();
      }
    } else if (!wlDrag) {
      let needsFit = false;
      for (const symId of ids) {
        const ref = wlRowRefs.get(symId);
        if (ref && (ref.pxEl.offsetWidth > wlColPxW - 1 || ref.chgEl.offsetWidth > wlColChgW - 1)) {
          needsFit = true;
          break;
        }
      }
      if (needsFit) fitSidePanelWidth();
    }
  }

  _onActiveQuoteFlushed = (q) => {
    if (!q || !q.symId) return;
    const prevQ = wlQuotes.get(q.symId);
    const ext = q.ext !== undefined ? q.ext : (prevQ ? prevQ.ext : null);
    const status = q.status !== undefined ? q.status : (prevQ ? prevQ.status : "");
    const isCbAct = Boolean(activeSymbol && activeSymbol.id === q.symId && isCoinbaseSymbol(activeSymbol));
    const prevCloseSrc = isCbAct && Number.isFinite(q.prevClose) && q.prevClose > 0
      ? (q.src === "api" && cbPrevCloseFailed.has(q.symId) ? "24h" : "utc")
      : (prevQ && prevQ.prevCloseSrc ? prevQ.prevCloseSrc : "");
    wlQuotes.set(q.symId, {
      px: q.price,
      prevClose: q.prevClose,
      prevCloseSrc,
      open24h: prevQ && Number.isFinite(prevQ.open24h) ? prevQ.open24h : NaN,
      chgPct: q.pct,
      ext: ext || null,
      status: status || "",
      src: q.src || "api",
      ts: q.ts || Date.now(),
    });
    wlDirtyIds.delete(q.symId);
    if (!isWatchlistVisible()) return;
    const needsFull = patchWlRow(q.symId);
    const now = Date.now();
    if (needsFull || (wlRowRefs.has(q.symId) && (wlSort.col === "px" || wlSort.col === "chg") && now - wlLastSortRenderMs >= 1000)) {
      if (wlDrag) {
        if (needsFull) wlRenderPending = true;
      } else {
        wlLastSortRenderMs = now;
        renderWatchlist();
      }
    }
  };

  _onCbPrevCloseUpdated = (symId, pc) => {
    if (!symId) return;
    if (activeSymbol && activeSymbol.id === symId && displayedActiveQuote && displayedActiveQuote.symId === symId) return;
    const q = wlQuotes.get(symId);
    if (!q || !Number.isFinite(q.px) || q.px <= 0) return;
    let nextPc = NaN;
    let nextSrc = "";
    if (Number.isFinite(pc) && pc > 0) {
      nextPc = pc;
      nextSrc = "utc";
    } else if (cbPrevCloseFailed.has(symId) && Number.isFinite(q.open24h) && q.open24h > 0 && q.prevCloseSrc !== "utc") {
      nextPc = q.open24h;
      nextSrc = "24h";
    } else {
      return;
    }
    const nextChg = ((q.px - nextPc) / nextPc) * 100;
    if (q.prevClose === nextPc && q.prevCloseSrc === nextSrc && q.chgPct === nextChg) return;
    wlQuotes.set(symId, { ...q, prevClose: nextPc, prevCloseSrc: nextSrc, chgPct: nextChg });
    if (isWatchlistVisible()) scheduleWlPatch(symId);
  };

  let wlQqBackoff = 0;
  let wlQqInFlight = false;
  let wlQqReqId = 0;

  _isWatchlistOwnedCnbc = () => {
    if (!isWatchlistVisible() || !activeSymbol || !isPollSymbol(activeSymbol)) return false;
    if (isQqSymbol(activeSymbol) ? wlQqBackoff > 0 : wlCnbcBackoff > 0) return false;
    return watchlist.some((id) => resolveInitialSymbol(id).id === activeSymbol.id);
  };

  _getWlPrevClose = (symId) => {
    const q = wlQuotes.get(symId);
    if (!q || !Number.isFinite(q.prevClose) || q.prevClose <= 0 || q.prevCloseSrc === "24h") return NaN;
    return q.prevClose;
  };

  function scheduleWlCnbcPoll() {
    clearTimeout(wlTimer); wlTimer = null;
    if (!isWatchlistVisible()) return;
    const bo = Math.max(wlCnbcBackoff, wlQqBackoff);
    const delay = bo > 0 ? Math.min(10000, 1000 * Math.pow(2, bo)) : WL_CNBC_POLL_MS;
    wlTimer = setTimeout(async () => {
      wlTimer = null;
      if (!isWatchlistVisible()) return;
      if (!wlDrag) {
        for (const [sid, ref] of wlRowRefs) {
          if (!ref.sym || ref.sym.market !== "us") continue;
          const storedQ = wlQuotes.get(sid);
          const isAct = Boolean(activeSymbol && sid === activeSymbol.id && displayedActiveQuote && displayedActiveQuote.symId === sid);
          const curQ = isAct
            ? {
                ext: displayedActiveQuote.ext !== undefined ? displayedActiveQuote.ext : (storedQ ? storedQ.ext : null),
                status: displayedActiveQuote.status !== undefined ? displayedActiveQuote.status : (storedQ ? storedQ.status : ""),
              }
            : storedQ;
          if (Boolean(visibleWlExt(ref.sym, curQ)) !== ref.hasExt) {
            renderWatchlist();
            break;
          }
        }
      }
      const curUtc = utcTodayIso();
      if (curUtc !== wlLastUtcDate) {
        wlLastUtcDate = curUtc;
        cbPrevCloseFailed.clear();
        clearTimeout(wlMidnightTimer);
        wlMidnightTimer = setTimeout(() => {
          wlMidnightTimer = null;
          if (isWatchlistVisible()) ensureWatchlistCbPrevCloses(true);
        }, 5500);
      } else if (cbPrevCloseFailed.size > 0) {
        const now = Date.now();
        for (const [, ts] of cbPrevCloseFailed) {
          if (now - ts >= CB_PREV_CLOSE_RETRY_MS) { ensureWatchlistCbPrevCloses(false); break; }
        }
      }
      const idxInterval = CRYPTO_IDX_POLL_MS * Math.pow(2, cryptoIdxBackoff);
      const wantIdx = Date.now() - cryptoIdxLastFetchMs >= idxInterval && watchlist.some((id) => isIndexSymbol(resolveInitialSymbol(id)));
      const jobs = [refreshWatchlistCnbc(false), refreshWatchlistQq(false), refreshWatchlistFallbackCrypto()];
      if (wantIdx) jobs.push(refreshWatchlistCryptoIdx(false));
      await Promise.all(jobs);
      if (isWatchlistVisible()) scheduleWlCnbcPoll();
    }, delay);
  }

  function startWatchlistLive() {
    if (!isWatchlistVisible()) return;
    syncWatchlistWs();
    scheduleWlCnbcPoll();
  }

  function stopWatchlistLive() {
    clearTimeout(wlTimer); wlTimer = null;
    clearTimeout(wlMidnightTimer); wlMidnightTimer = null;
    clearTimeout(wlPatchTimer); wlPatchTimer = null;
    wlDirtyIds.clear();
    closeWatchlistWs();
    restoreCnbcPollIfWatchdog();
  }

  const WL_FONT_MIN = 9;
  const WL_FONT_MAX = 20;
  const WL_FONT_DEFAULT = 12;
  let wlFontSize = (() => {
    const v = Number(lsGet("tv.wlFontSize", WL_FONT_DEFAULT));
    return Number.isFinite(v) ? Math.max(WL_FONT_MIN, Math.min(WL_FONT_MAX, Math.round(v))) : WL_FONT_DEFAULT;
  })();
  let wlColPxW = 72;
  let wlColChgW = 56;

  function syncWlFontUi() {
    const dec = document.getElementById("wl-fs-dec");
    const inc = document.getElementById("wl-fs-inc");
    const val = document.getElementById("wl-fs-val");
    if (dec) dec.disabled = wlFontSize <= WL_FONT_MIN;
    if (inc) inc.disabled = wlFontSize >= WL_FONT_MAX;
    if (val) {
      const isCustom = wlFontSize !== WL_FONT_DEFAULT;
      val.textContent = `${wlFontSize}px`;
      val.classList.toggle("custom", isCustom);
      val.disabled = !isCustom;
      val.title = isCustom ? `Reset to default (${WL_FONT_DEFAULT}px)` : `Default (${WL_FONT_DEFAULT}px)`;
    }
  }

  function applyWlFontSize(persist = false) {
    wlFontSize = Math.max(WL_FONT_MIN, Math.min(WL_FONT_MAX, Math.round(wlFontSize)));
    const tabEl = document.getElementById("stab-wl");
    const scale = wlFontSize / WL_FONT_DEFAULT;
    if (tabEl) {
      if (wlFontSize === WL_FONT_DEFAULT) {
        tabEl.style.removeProperty("--wl-scale");
      } else {
        tabEl.style.setProperty("--wl-scale", String(scale));
      }
      wlColPxW = Math.round(72 * scale);
      wlColChgW = Math.round(56 * scale);
      tabEl.style.setProperty("--wl-col-px", `${wlColPxW}px`);
      tabEl.style.setProperty("--wl-col-chg", `${wlColChgW}px`);
      tabEl.style.setProperty("--wl-col-act", `${Math.round(28 * scale)}px`);
    }
    if (persist) lsSet("tv.wlFontSize", wlFontSize);
    syncWlFontUi();
    if (sidePanel && !sidePanel.hidden) fitSidePanelWidth();
  }

  function applyAlertsTabVis(persist = false) {
    if (persist) lsSet("tv.showAlerts", showAlertsTab);
    const alBody = document.getElementById("stab-al");
    const onAlerts = Boolean(sidePanel && !sidePanel.hidden && alBody && !alBody.hidden);
    if (sideTabAl) sideTabAl.hidden = !(showAlertsTab || onAlerts);
    if (panelBtn) panelBtn.title = showAlertsTab ? "Watchlist & Alerts (Alt+W / Alt+A)" : "Watchlist (Alt+W)";
    if (!showAlertsTab && onAlerts) openSidePanel("wl", false);
  }

  function switchWatchlist(id) {
    if (!id || id === activeWlId) return;
    if (wlDrag) finishWlDrag(false);
    const ok = mutateWatchlists((lists) => {
      if (!lists.some((w) => w.id === id)) return false;
      return { activeId: id };
    });
    if (!ok) return;
    wlSort = { col: null, dir: 1 };
    syncWlSelectorLabel();
    renderWatchlist();
    syncWatchlistWs();
    restoreCnbcPollIfWatchdog();
    if (isWatchlistVisible()) refreshWatchlistQuotes(true);
  }

  function createWatchlist(rawName) {
    const name = String(rawName || "").trim().slice(0, 40);
    if (!name) return false;
    if (wlDrag) finishWlDrag(false);
    const wl = { id: newWlId(), name, items: [] };
    mutateWatchlists((lists) => {
      lists.push(wl);
      return { activeId: wl.id };
    });
    wlSort = { col: null, dir: 1 };
    syncWlSelectorLabel();
    renderWatchlist();
    syncWatchlistWs();
    restoreCnbcPollIfWatchdog();
    if (isWatchlistVisible()) refreshWatchlistQuotes(true);
    return true;
  }

  function renameWatchlist(id, rawName) {
    const name = String(rawName || "").trim().slice(0, 40);
    if (!name) return false;
    const ok = mutateWatchlists((lists) => {
      const wl = lists.find((w) => w.id === id);
      if (!wl) return false;
      wl.name = name;
    });
    if (!ok) return false;
    syncWlSelectorLabel();
    renderWatchlist();
    return true;
  }

  function deleteWatchlist(id) {
    const prevActive = activeWlId;
    if (wlDrag) finishWlDrag(false);
    const ok = mutateWatchlists((lists) => {
      if (lists.length <= 1) return false;
      const idx = lists.findIndex((w) => w.id === id);
      if (idx < 0) return false;
      lists.splice(idx, 1);
      if (id === prevActive) {
        return { activeId: lists[Math.max(0, idx - 1)].id };
      }
    });
    if (!ok) return false;
    if (id === prevActive) {
      wlSort = { col: null, dir: 1 };
      syncWlSelectorLabel();
      renderWatchlist();
      syncWatchlistWs();
      restoreCnbcPollIfWatchdog();
      if (isWatchlistVisible()) refreshWatchlistQuotes(true);
    }
    return true;
  }

  function renderWatchlistMenu() {
    if (!wlPop) return;
    wlPop.innerHTML = "";
    const hdr = document.createElement("div");
    hdr.className = "pop-hdr";
    hdr.textContent = "Watchlists";
    wlPop.appendChild(hdr);

    let focusEl = null;
    for (const wl of watchlists) {
      const isAct = wl.id === activeWlId;
      const row = document.createElement("div");
      row.className = "wl-pop-row" + (isAct ? " active" : "");

      if (wlMenuMode && wlMenuMode.type === "rename" && wlMenuMode.id === wl.id) {
        row.classList.add("editing");
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "wl-pop-in";
        inp.maxLength = 40;
        inp.value = wl.name;
        inp.setAttribute("aria-label", "Watchlist name");
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "db-btn active";
        saveBtn.textContent = "Save";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "db-btn";
        cancelBtn.title = "Cancel (Esc)";
        cancelBtn.setAttribute("aria-label", "Cancel rename");
        cancelBtn.textContent = "\u00d7";
        const commit = () => {
          if (!renameWatchlist(wl.id, inp.value)) { inp.focus(); return; }
          wlMenuMode = null;
          renderWatchlistMenu();
        };
        const cancel = () => { wlMenuMode = null; renderWatchlistMenu(); };
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
        });
        saveBtn.addEventListener("click", (e) => { e.stopPropagation(); commit(); });
        cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); cancel(); });
        row.appendChild(inp);
        row.appendChild(saveBtn);
        row.appendChild(cancelBtn);
        wlPop.appendChild(row);
        focusEl = inp;
        continue;
      }

      if (wlMenuMode && wlMenuMode.type === "delete" && wlMenuMode.id === wl.id) {
        row.classList.add("editing");
        const msg = document.createElement("span");
        msg.className = "wl-pop-confirm";
        msg.textContent = `Delete "${wl.name}"?`;
        const yesBtn = document.createElement("button");
        yesBtn.type = "button";
        yesBtn.className = "db-btn danger";
        yesBtn.textContent = "Delete";
        const noBtn = document.createElement("button");
        noBtn.type = "button";
        noBtn.className = "db-btn";
        noBtn.textContent = "Cancel";
        yesBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = null;
          deleteWatchlist(wl.id);
          renderWatchlistMenu();
        });
        noBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = null;
          renderWatchlistMenu();
        });
        row.appendChild(msg);
        row.appendChild(yesBtn);
        row.appendChild(noBtn);
        wlPop.appendChild(row);
        continue;
      }

      const chk = document.createElement("span");
      chk.className = "wl-pop-chkmark";
      chk.textContent = isAct ? "\u2713" : "";
      const nameEl = document.createElement("span");
      nameEl.className = "wl-pop-name";
      nameEl.textContent = wl.name;
      nameEl.title = wl.name;
      const cnt = document.createElement("span");
      cnt.className = "wl-pop-cnt";
      cnt.textContent = String(wl.items.length);
      const acts = document.createElement("span");
      acts.className = "wl-pop-acts";

      const renBtn = document.createElement("button");
      renBtn.type = "button";
      renBtn.className = "wl-pop-act";
      renBtn.title = "Rename watchlist";
      renBtn.setAttribute("aria-label", `Rename ${wl.name}`);
      renBtn.textContent = "Rename";
      renBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        wlMenuMode = { type: "rename", id: wl.id };
        renderWatchlistMenu();
      });
      acts.appendChild(renBtn);

      if (watchlists.length > 1) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "wl-pop-act danger";
        delBtn.title = "Delete watchlist";
        delBtn.setAttribute("aria-label", `Delete ${wl.name}`);
        delBtn.textContent = "\u00d7";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = { type: "delete", id: wl.id };
          renderWatchlistMenu();
        });
        acts.appendChild(delBtn);
      }

      row.addEventListener("click", () => {
        wlMenuMode = null;
        switchWatchlist(wl.id);
        closeAllPopovers();
      });
      row.appendChild(chk);
      row.appendChild(nameEl);
      row.appendChild(cnt);
      row.appendChild(acts);
      wlPop.appendChild(row);
    }

    const sep1 = document.createElement("div");
    sep1.className = "pop-sep";
    wlPop.appendChild(sep1);

    if (wlMenuMode && wlMenuMode.type === "create") {
      const form = document.createElement("div");
      form.className = "wl-pop-form";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "wl-pop-in";
      inp.maxLength = 40;
      inp.placeholder = "New watchlist name";
      inp.setAttribute("aria-label", "New watchlist name");
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "db-btn active";
      addBtn.textContent = "Create";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "db-btn";
      cancelBtn.title = "Cancel (Esc)";
      cancelBtn.setAttribute("aria-label", "Cancel create");
      cancelBtn.textContent = "\u00d7";
      const commit = () => {
        if (!createWatchlist(inp.value)) { inp.focus(); return; }
        wlMenuMode = null;
        closeAllPopovers();
      };
      const cancel = () => { wlMenuMode = null; renderWatchlistMenu(); };
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
      });
      addBtn.addEventListener("click", (e) => { e.stopPropagation(); commit(); });
      cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); cancel(); });
      form.appendChild(inp);
      form.appendChild(addBtn);
      form.appendChild(cancelBtn);
      wlPop.appendChild(form);
      focusEl = inp;
    } else {
      const newBtn = document.createElement("button");
      newBtn.type = "button";
      newBtn.className = "pop-item wl-pop-add";
      newBtn.id = "wl-new-btn";
      newBtn.textContent = "+ New watchlist\u2026";
      newBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        wlMenuMode = { type: "create" };
        renderWatchlistMenu();
      });
      wlPop.appendChild(newBtn);

      const curWl = activeWatchlist();
      if (curWl) {
        const renCurBtn = document.createElement("button");
        renCurBtn.type = "button";
        renCurBtn.className = "pop-item";
        renCurBtn.id = "wl-rename-cur-btn";
        const renCurTxt = document.createElement("span");
        renCurTxt.className = "wl-pop-name";
        renCurTxt.textContent = `Rename "${curWl.name}"\u2026`;
        renCurBtn.title = `Rename "${curWl.name}"`;
        renCurBtn.appendChild(renCurTxt);
        renCurBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = { type: "rename", id: curWl.id };
          renderWatchlistMenu();
        });
        wlPop.appendChild(renCurBtn);
      }
    }

    const sep2 = document.createElement("div");
    sep2.className = "pop-sep";
    wlPop.appendChild(sep2);

    const fsRow = document.createElement("div");
    fsRow.className = "wl-pop-fs";
    fsRow.addEventListener("click", (e) => e.stopPropagation());
    const fsLbl = document.createElement("span");
    fsLbl.textContent = "Font size";
    const fsCtrl = document.createElement("span");
    fsCtrl.className = "proj-ctrl";
    const fsDec = document.createElement("button");
    fsDec.type = "button";
    fsDec.className = "proj-step";
    fsDec.id = "wl-fs-dec";
    fsDec.textContent = "\u2212";
    fsDec.setAttribute("aria-label", "Decrease watchlist font size");
    fsDec.title = `Smaller (min ${WL_FONT_MIN}px)`;
    fsDec.addEventListener("click", () => {
      if (wlFontSize > WL_FONT_MIN) { wlFontSize--; applyWlFontSize(true); }
    });
    const fsVal = document.createElement("button");
    fsVal.type = "button";
    fsVal.className = "wl-fs-val";
    fsVal.id = "wl-fs-val";
    fsVal.setAttribute("aria-label", "Reset watchlist font size");
    fsVal.addEventListener("click", () => {
      if (wlFontSize !== WL_FONT_DEFAULT) { wlFontSize = WL_FONT_DEFAULT; applyWlFontSize(true); }
    });
    const fsInc = document.createElement("button");
    fsInc.type = "button";
    fsInc.className = "proj-step";
    fsInc.id = "wl-fs-inc";
    fsInc.textContent = "+";
    fsInc.setAttribute("aria-label", "Increase watchlist font size");
    fsInc.title = `Larger (max ${WL_FONT_MAX}px)`;
    fsInc.addEventListener("click", () => {
      if (wlFontSize < WL_FONT_MAX) { wlFontSize++; applyWlFontSize(true); }
    });
    fsCtrl.appendChild(fsDec);
    fsCtrl.appendChild(fsVal);
    fsCtrl.appendChild(fsInc);
    fsRow.appendChild(fsLbl);
    fsRow.appendChild(fsCtrl);
    wlPop.appendChild(fsRow);
    syncWlFontUi();

    const alLbl = document.createElement("label");
    alLbl.className = "pop-item";
    const alLeft = document.createElement("span");
    alLeft.className = "pop-left";
    const alChk = document.createElement("input");
    alChk.type = "checkbox";
    alChk.id = "wl-show-alerts-chk";
    alChk.checked = showAlertsTab;
    alChk.addEventListener("change", () => {
      showAlertsTab = alChk.checked;
      applyAlertsTabVis(true);
    });
    const alTxt = document.createElement("span");
    alTxt.textContent = "Show Alerts tab";
    alLeft.appendChild(alChk);
    alLeft.appendChild(alTxt);
    alLbl.appendChild(alLeft);
    wlPop.appendChild(alLbl);

    if (focusEl) {
      focusEl.focus();
      if (focusEl.value) focusEl.select();
    }
  }

  function normalizeSideTab(tab) {
    if (tab === "nl") return "nl";
    if (tab === "al" && showAlertsTab) return "al";
    return "wl";
  }

  function closeSidePanel(persist = true) {
    const curTab = sideTabBtns.find((b) => b.classList.contains("active"))?.dataset.stab || "wl";
    sidePanel.hidden = true;
    panelBtn.classList.remove("active");
    if (notesPanelBtn) notesPanelBtn.classList.remove("active");
    if (rpPaperBtn) rpPaperBtn.classList.remove("active");
    if (wlPop) { wlPop.hidden = true; wlMenuMode = null; }
    if (wlSelBtn) wlSelBtn.setAttribute("aria-expanded", "false");
    stopWatchlistLive();
    if (persist) lsSet("tv.sidePanel", { open: false, tab: normalizeSideTab(curTab) });
    resize();
  }

  function openSidePanel(tab = "wl", toggle = false, persist = true) {
    if (IS_EMBED) return;
    if (tab === "pt" && (!replayActive || replayLoading)) tab = "wl";
    const isOpen = !sidePanel.hidden;
    const curTab = sideTabBtns.find((b) => b.classList.contains("active"))?.dataset.stab;
    if (toggle && isOpen && curTab === tab) {
      closeSidePanel(persist);
      return;
    }
    sidePanel.hidden = false;
    panelBtn.classList.toggle("active", tab === "wl" || tab === "al");
    if (notesPanelBtn) notesPanelBtn.classList.toggle("active", tab === "nl");
    if (rpPaperBtn) rpPaperBtn.classList.toggle("active", tab === "pt");
    if (wlPop) { wlPop.hidden = true; wlMenuMode = null; }
    if (wlSelBtn) wlSelBtn.setAttribute("aria-expanded", "false");
    sideTabBtns.forEach((b) => b.classList.toggle("active", b.dataset.stab === tab));
    document.getElementById("stab-wl").hidden = tab !== "wl";
    const nlBody = document.getElementById("stab-nl");
    if (nlBody) nlBody.hidden = tab !== "nl";
    const ptBody = document.getElementById("stab-pt");
    if (ptBody) ptBody.hidden = tab !== "pt";
    document.getElementById("stab-al").hidden = tab !== "al";
    if (sideTabAl) sideTabAl.hidden = !(showAlertsTab || tab === "al");
    if (sideTabPt) sideTabPt.hidden = !(replayActive && !replayLoading);
    if (persist && tab !== "pt") lsSet("tv.sidePanel", { open: true, tab: normalizeSideTab(tab) });
    if (tab === "wl") {
      recomputeExtraIndicators();
      syncWlSelectorLabel();
      renderWatchlist();
      updateStatsBox();
      refreshWatchlistQuotes(true);
      startWatchlistLive();
    } else if (tab === "nl") {
      stopWatchlistLive();
      const curW = parseInt(sidePanel.style.width, 10) || 256;
      if (curW < 284) sidePanel.style.width = `${Math.min(340, Math.max(284, Math.floor(window.innerWidth * 0.24)))}px`;
      renderNoteList();
    } else if (tab === "pt") {
      stopWatchlistLive();
      const curW = parseInt(sidePanel.style.width, 10) || 256;
      if (curW < 296) sidePanel.style.width = `${Math.min(340, Math.max(296, Math.floor(window.innerWidth * 0.24)))}px`;
      renderPaperPanel(true);
    } else {
      stopWatchlistLive();
      if (REAL_N > 0 && !alPriceIn.value) alPriceIn.value = String(DATA[REAL_N - 1][4]);
      renderAlerts();
    }
    resize();
  }

  if (panelBtn) {
    panelBtn.addEventListener("click", () => openSidePanel("wl", true));
    if (notesPanelBtn) notesPanelBtn.addEventListener("click", () => openSidePanel("nl", true));
    sideClose.addEventListener("click", () => closeSidePanel(true));
    if (wlSelBtn) {
      wlSelBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!wlSelBtn.classList.contains("active")) {
          openSidePanel("wl", false);
          return;
        }
        const open = wlPop.hidden;
        closeAllPopovers(wlPop);
        wlMenuMode = null;
        wlPop.hidden = !open;
        wlSelBtn.setAttribute("aria-expanded", String(!wlPop.hidden));
        if (!wlPop.hidden) renderWatchlistMenu();
      });
    }
    if (sideTabNl) {
      sideTabNl.addEventListener("click", () => {
        closeAllPopovers();
        openSidePanel("nl", false);
      });
    }
    if (sideTabPt) {
      sideTabPt.addEventListener("click", () => {
        closeAllPopovers();
        openSidePanel("pt", false, false);
        syncReplayBtns();
      });
    }
    if (sideTabAl) {
      sideTabAl.addEventListener("click", () => {
        closeAllPopovers();
        openSidePanel("al", false);
      });
    }
  }
  syncWlSelectorLabel();
  applyAlertsTabVis(false);
  applyWlFontSize(false);

  function fmtWlPrice(sym, v) {
    if (!Number.isFinite(v)) return "\u2014";
    if (sym.kind === "mcap") return fmtCompact(v, false, "$", "axis");
    if (sym.kind === "pct") return `${v.toFixed(2)}%`;
    const dec = priceDecimalsFor(sym, v);
    const pfx = currencyPrefix(sym);
    return pfx + formatNumWithDec(v, dec);
  }

  let wlDrag = null;
  let wlJustDragged = false;
  let wlRenderPending = false;

  function renderWatchlist() {
    if (!wlListEl) return;
    if (wlDrag) { wlRenderPending = true; return; }
    wlRenderPending = false;
    wlListEl.innerHTML = "";
    wlRowRefs.clear();
    // Keep active symbol row locked to displayedActiveQuote (the single source of truth shared
    // with the browser tab title and chart headline).
    if (activeSymbol && displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id) {
      const prevQ = wlQuotes.get(activeSymbol.id);
      const isCbAct = isCoinbaseSymbol(activeSymbol);
      const prevCloseSrc = isCbAct && Number.isFinite(displayedActiveQuote.prevClose) && displayedActiveQuote.prevClose > 0
        ? (displayedActiveQuote.src === "api" && cbPrevCloseFailed.has(activeSymbol.id) ? "24h" : "utc")
        : (prevQ && prevQ.prevCloseSrc ? prevQ.prevCloseSrc : "");
      wlQuotes.set(activeSymbol.id, {
        px: displayedActiveQuote.price,
        prevClose: displayedActiveQuote.prevClose,
        prevCloseSrc,
        open24h: prevQ && Number.isFinite(prevQ.open24h) ? prevQ.open24h : NaN,
        chgPct: displayedActiveQuote.pct,
        ext: displayedActiveQuote.ext !== undefined ? displayedActiveQuote.ext : (prevQ ? prevQ.ext : null),
        status: displayedActiveQuote.status !== undefined ? displayedActiveQuote.status : (prevQ ? prevQ.status : ""),
        src: displayedActiveQuote.src || "api",
        ts: displayedActiveQuote.ts || Date.now(),
      });
    }
    let items = watchlist.map((id) => {
      const sym = resolveInitialSymbol(id);
      return { id, sym, q: wlQuotes.get(sym.id) || wlQuotes.get(id) };
    });
    if (wlSort.col === "sym") items.sort((a, b) => wlSort.dir * a.sym.label.localeCompare(b.sym.label));
    else if (wlSort.col === "px") items.sort((a, b) => wlSort.dir * ((a.q?.px || 0) - (b.q?.px || 0)));
    else if (wlSort.col === "chg") items.sort((a, b) => wlSort.dir * ((Number.isFinite(a.q?.chgPct) ? a.q.chgPct : -1e9) - (Number.isFinite(b.q?.chgPct) ? b.q.chgPct : -1e9)));
    const displayedIds = items.map((it) => it.id);

    const colLabels = { sym: "Symbol", px: "Last", chg: "Chg%" };
    document.querySelectorAll("[data-wsort]").forEach((el) => {
      const col = el.dataset.wsort;
      el.textContent = colLabels[col] + (wlSort.col === col ? (wlSort.dir > 0 ? " \u25b2" : " \u25bc") : "");
    });

    items.forEach((it, idx) => {
      const row = document.createElement("div");
      row.className = "wl-row" + (!replayBlind && it.sym.id === activeSymbol.id ? " active" : "");
      row.dataset.wlIdx = String(idx);
      const chg = it.q ? it.q.chgPct : NaN;
      const chgCls = pctChangeClass(chg);
      const chgTxt = fmtPctChange(chg);
      const ext = visibleWlExt(it.sym, it.q);
      let extTagHtml = "", extPxHtml = "", extChgHtml = "";
      if (ext) {
        const eCls = pctChangeClass(ext.chgPct);
        const ePctTxt = fmtPctChange(ext.chgPct);
        const ePxTxt = fmtWlPrice(it.sym, ext.px);
        const sess = ext.tag === "PM" ? "Pre-market" : "After-hours";
        const tip = `${sess}: ${ePxTxt}${ext.chg ? ` (${ext.chg}, ${ePctTxt})` : ` (${ePctTxt})`}${ext.when ? ` \u00b7 ${ext.when}` : ""}`;
        extTagHtml = `<span class="wl-ext-tag" title="${tip}">${ext.tag}</span>`;
        extPxHtml = `<span class="wl-ext-val" title="${tip}">${ePxTxt}</span>`;
        extChgHtml = `<span class="wl-ext-val ${eCls}" title="${tip}">${ePctTxt}</span>`;
      }
      row.innerHTML =
        `<span class="wl-sym-col"><span class="wl-lead"><span class="wl-grip" aria-hidden="true" title="Drag to reorder">\u22ee\u22ee</span><span class="wl-sym" title="${it.sym.desc || it.sym.label}">${it.sym.label}</span></span>${extTagHtml}</span>` +
        `<span class="wl-px"><span>${it.q ? fmtWlPrice(it.sym, it.q.px) : "\u2014"}</span>${extPxHtml}</span>` +
        `<span class="wl-chg"><span class="${chgCls}">${chgTxt}</span>${extChgHtml}</span>` +
        `<span class="wl-acts"><button type="button" class="wl-open" title="Open in new tab">\u2197</button><button type="button" class="wl-rm" title="Remove">\u00d7</button></span>`;
      row.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || e.target.closest("button")) return;
        wlDrag = {
          fromIdx: idx,
          targetIdx: idx,
          startY: e.clientY,
          moved: false,
          row,
          order: displayedIds.slice(),
          pointerId: e.pointerId,
        };
      });
      row.addEventListener("click", () => {
        if (wlJustDragged) return;
        setSymbol(it.sym.id);
      });
      row.querySelector(".wl-open").addEventListener("click", (e) => {
        e.stopPropagation();
        const base = window.location.href.split("#")[0].split("?")[0];
        window.open(`${base}#${encodeURIComponent(urlTokenForSymbol(it.sym)).replace(/%3A/gi, ":")}`, "_blank");
      });
      row.querySelector(".wl-rm").addEventListener("click", (e) => {
        e.stopPropagation();
        removeSymbolFromWatchlistConfirmed(it.sym.id, e.currentTarget);
      });
      wlListEl.appendChild(row);
      const pxSpans = row.querySelectorAll(".wl-px span");
      const chgSpans = row.querySelectorAll(".wl-chg span");
      wlRowRefs.set(it.sym.id, {
        sym: it.sym,
        hasExt: Boolean(ext),
        pxEl: pxSpans[0],
        chgEl: chgSpans[0],
        extTagEl: row.querySelector(".wl-ext-tag"),
        extPxEl: pxSpans[1] || null,
        extChgEl: chgSpans[1] || null,
      });
    });
    if (items.length === 0) {
      const emp = document.createElement("div");
      emp.className = "wl-empty";
      emp.textContent = `No symbols yet. Click "+ Add current" to add ${activeSymbol ? activeSymbol.label : "a symbol"}.`;
      wlListEl.appendChild(emp);
    }
    if (wlAddBtn && activeSymbol) {
      if (replayBlind) {
        wlAddBtn.disabled = true;
        wlAddBtn.textContent = "Blind Replay";
        wlAddBtn.title = "Symbol hidden during Blind Replay";
      } else {
        wlAddBtn.disabled = false;
        const inList = watchlist.some((x) => wlItemMatches(x, activeSymbol.id));
        const curName = activeWatchlist().name;
        wlAddBtn.textContent = inList ? "\u2713 In list" : "+ Add current";
        wlAddBtn.title = inList ? `Remove ${activeSymbol.label} from "${curName}"` : `Add ${activeSymbol.label} to "${curName}"`;
      }
    }
    fitSidePanelWidth();
  }

  function fitSidePanelWidth() {
    const tabEl = document.getElementById("stab-wl");
    if (!sidePanel || sidePanel.hidden || !wlListEl || !tabEl || tabEl.hidden) return;
    const scale = wlFontSize / WL_FONT_DEFAULT;
    let maxSymW = 0;
    let maxPxW = 0;
    let maxChgW = 0;
    let gripW = Math.ceil(14 * scale);
    const rows = wlListEl.querySelectorAll(".wl-row");
    for (let i = 0; i < rows.length; i++) {
      const symEl = rows[i].querySelector(".wl-sym");
      if (symEl && symEl.scrollWidth > maxSymW) maxSymW = symEl.scrollWidth;
      const pxSpans = rows[i].querySelectorAll(".wl-px span");
      for (const sp of pxSpans) {
        const w = sp.offsetWidth;
        if (w > maxPxW) maxPxW = w;
      }
      const chgSpans = rows[i].querySelectorAll(".wl-chg span");
      for (const sp of chgSpans) {
        const w = sp.offsetWidth;
        if (w > maxChgW) maxChgW = w;
      }
      if (i === 0) {
        const g = rows[i].querySelector(".wl-grip");
        if (g) gripW = g.getBoundingClientRect().width + 3;
      }
    }
    const colsEl = tabEl.querySelector(".wl-cols");
    const colPx = Math.max(Math.round(72 * scale), Math.ceil(maxPxW + 2));
    const colChg = Math.max(Math.round(56 * scale), Math.ceil(maxChgW + 2));
    const colAct = Math.round(28 * scale);
    wlColPxW = colPx;
    wlColChgW = colChg;
    tabEl.style.setProperty("--wl-col-px", `${colPx}px`);
    tabEl.style.setProperty("--wl-col-chg", `${colChg}px`);
    tabEl.style.setProperty("--wl-col-act", `${colAct}px`);
    const sbW = Math.max(0, wlListEl.offsetWidth - wlListEl.clientWidth);
    if (colsEl) colsEl.style.paddingRight = `${8 + sbW}px`;
    // Last + Chg% + Acts + gaps (12) + row padding (16) + border (1) + slack (8) = colSum + 37
    const needed = Math.ceil(maxSymW + gripW + colPx + colChg + colAct + 37 + sbW);
    const maxAllowed = Math.max(256, Math.min(560, Math.floor(window.innerWidth * 0.45)));
    const target = Math.max(256, Math.min(maxAllowed, needed));
    const cur = parseInt(sidePanel.style.width, 10) || 256;
    if (cur !== target) {
      sidePanel.style.width = `${target}px`;
    }
  }

  function clearWlDropMarks() {
    if (!wlListEl) return;
    wlListEl.querySelectorAll(".drop-before, .drop-after").forEach((el) => el.classList.remove("drop-before", "drop-after"));
  }

  function finishWlDrag(commit) {
    const d = wlDrag;
    if (!d) return;
    wlDrag = null;
    clearWlDropMarks();
    if (wlListEl) wlListEl.classList.remove("is-dragging");
    d.row.classList.remove("dragging");
    if (d.moved) {
      wlJustDragged = true;
      setTimeout(() => { wlJustDragged = false; }, 0);
      if (commit && d.targetIdx !== d.fromIdx && d.targetIdx !== d.fromIdx + 1) {
        const movedId = d.order[d.fromIdx];
        const afterOrder = d.order.filter((_, idx) => idx !== d.fromIdx);
        const anchorIdx = d.targetIdx > d.fromIdx ? d.targetIdx - 1 : d.targetIdx;
        const anchorId = anchorIdx < afterOrder.length ? afterOrder[anchorIdx] : null;
        mutateWatchlists((lists, tid) => {
          const wl = lists.find((l) => l.id === tid);
          if (!wl) return false;
          const without = wl.items.filter((x) => x !== movedId);
          if (without.length === wl.items.length) return false;
          let ins = without.length;
          if (anchorId !== null) {
            const pos = without.indexOf(anchorId);
            if (pos >= 0) ins = pos;
          }
          without.splice(ins, 0, movedId);
          wl.items = without;
        });
        wlSort = { col: null, dir: 1 };
        renderWatchlist();
        return;
      }
      if (wlRenderPending) { syncWatchlistsFromStorage(); renderWatchlist(); }
    } else if (wlRenderPending) {
      setTimeout(() => { if (!wlDrag && wlRenderPending) { syncWatchlistsFromStorage(); renderWatchlist(); } }, 0);
    }
  }

  window.addEventListener("pointermove", (e) => {
    const d = wlDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.moved) {
      if (Math.abs(e.clientY - d.startY) < 4) return;
      d.moved = true;
      d.row.classList.add("dragging");
      if (wlListEl) wlListEl.classList.add("is-dragging");
    }
    e.preventDefault();
    const rows = Array.from(wlListEl.querySelectorAll(".wl-row"));
    clearWlDropMarks();
    let target = rows.length;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height * 0.5) {
        target = i;
        break;
      }
    }
    d.targetIdx = target;
    if (target !== d.fromIdx && target !== d.fromIdx + 1) {
      if (target < rows.length) rows[target].classList.add("drop-before");
      else if (rows.length) rows[rows.length - 1].classList.add("drop-after");
    }
  });
  window.addEventListener("pointerup", (e) => {
    if (wlDrag && e.pointerId === wlDrag.pointerId) finishWlDrag(true);
  });
  window.addEventListener("pointercancel", (e) => {
    if (wlDrag && e.pointerId === wlDrag.pointerId) finishWlDrag(false);
  });

  let wlRefreshGen = 0;

  async function refreshWatchlistCnbc(fullRender = false, gen = wlRefreshGen) {
    if (wlCnbcInFlight && !fullRender) return;
    const cnbcList = [];
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (s && s.provider === "cnbc") cnbcList.push(s);
    }
    if (!cnbcList.length) return;
    const reqId = ++wlCnbcReqId;
    wlCnbcInFlight = true;
    try {
      const qs = cnbcList.map((s) => s.cnbcSym || s.ticker).join("|");
      const r = await fetch(`${CNBC_QUOTE_API}?symbols=${encodeURIComponent(qs)}&output=json&exthrs=1`, { cache: "no-store" });
      if (r.status === 429 || r.status >= 500) {
        wlCnbcBackoff = Math.min(4, wlCnbcBackoff + 1);
        return;
      }
      if (!r.ok || gen !== wlRefreshGen || reqId !== wlCnbcReqId) return;
      wlCnbcBackoff = 0;
      const nowMs = Date.now();
      const d = await r.json();
      if (gen !== wlRefreshGen || reqId !== wlCnbcReqId) return;
      const fqs = d?.FormattedQuoteResult?.FormattedQuote;
      const arr = Array.isArray(fqs) ? fqs : fqs ? [fqs] : [];
      for (const fq of arr) {
        const parsed = parseCnbcQuote(fq);
        if (!parsed) continue;
        const fqSym = String(fq.symbol || "").toUpperCase();
        const sym = cnbcList.find((s) => (s.cnbcSym || s.ticker).toUpperCase() === fqSym);
        if (!sym) continue;
        if (activeSymbol && sym.id === activeSymbol.id) {
          if (liveEnabled && !replayActive) {
            cnbcQuoteBackoff = 0;
            applyActiveCnbcQuote(parsed, sym.id);
          }
          continue;
        }
        wlQuotes.set(sym.id, { px: parsed.px, prevClose: parsed.pc, chgPct: parsed.chgPct, ext: parsed.ext, status: parsed.status, src: "api", ts: nowMs });
        if (!fullRender) scheduleWlPatch(sym.id);
      }
      if (fullRender && gen === wlRefreshGen) renderWatchlist();
    } catch (_) {
      wlCnbcBackoff = Math.min(4, wlCnbcBackoff + 1);
    } finally {
      if (wlCnbcReqId === reqId) wlCnbcInFlight = false;
    }
  }

  async function refreshWatchlistQq(fullRender = false, gen = wlRefreshGen) {
    if (wlQqInFlight && !fullRender) return;
    const qqList = [];
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (s && s.provider === "qq" && s.qqSym) qqList.push(s);
    }
    if (!qqList.length) return;
    const reqId = ++wlQqReqId;
    wlQqInFlight = true;
    try {
      const qs = qqList.map((s) => encodeURIComponent(s.qqSym)).join(",");
      const r = await fetch(`${QQ_QUOTE_API}${qs}`, { cache: "no-store" });
      if (r.status === 429 || r.status >= 500) {
        wlQqBackoff = Math.min(4, wlQqBackoff + 1);
        return;
      }
      if (!r.ok || gen !== wlRefreshGen || reqId !== wlQqReqId) return;
      wlQqBackoff = 0;
      const nowMs = Date.now();
      const text = await r.text();
      if (gen !== wlRefreshGen || reqId !== wlQqReqId) return;
      const qMap = parseQqQuoteMap(text);
      for (const sym of qqList) {
        const parsed = qMap.get(sym.qqSym.toLowerCase());
        if (!parsed) continue;
        if (activeSymbol && sym.id === activeSymbol.id) {
          if (liveEnabled && !replayActive) {
            cnbcQuoteBackoff = 0;
            applyActiveQqQuote(parsed, sym.id);
          }
          continue;
        }
        wlQuotes.set(sym.id, { px: parsed.px, prevClose: parsed.pc, chgPct: parsed.chgPct, ext: null, src: "api", ts: nowMs });
        if (!fullRender) scheduleWlPatch(sym.id);
      }
      if (fullRender && gen === wlRefreshGen) renderWatchlist();
    } catch (_) {
      wlQqBackoff = Math.min(4, wlQqBackoff + 1);
    } finally {
      if (wlQqReqId === reqId) wlQqInFlight = false;
    }
  }

  function applyCryptoIdxToWatchlist(qMap, deferPatch = false) {
    if (!qMap) return;
    const nowMs = Date.now();
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (!s || s.provider !== "index") continue;
      if (activeSymbol && s.id === activeSymbol.id && liveEnabled) continue;
      const q = qMap.get(s.id);
      if (!q) continue;
      wlQuotes.set(s.id, { px: q.c, prevClose: q.pc, chgPct: q.chgPct, ext: null, src: "api", ts: nowMs });
      if (deferPatch) scheduleWlPatch(s.id);
    }
  }
  _onCryptoIdxBatch = (qMap) => {
    if (isWatchlistVisible()) applyCryptoIdxToWatchlist(qMap, true);
  };

  async function refreshWatchlistCryptoIdx(fullRender = false, gen = wlRefreshGen) {
    const hasIdx = watchlist.some((id) => isIndexSymbol(resolveInitialSymbol(id)));
    if (!hasIdx) return;
    const qMap = await fetchCryptoIndexBatch(false);
    if (!qMap || gen !== wlRefreshGen) return;
    applyCryptoIdxToWatchlist(qMap, !fullRender);
    if (fullRender && gen === wlRefreshGen) renderWatchlist();
  }

  async function refreshWatchlistQuotes(includeCoinbaseRest = true, forceCbPrev = false) {
    const gen = ++wlRefreshGen;
    const cbList = [];
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (s.provider === "index") {
        if (activeSymbol && s.id === activeSymbol.id && displayedActiveQuote && displayedActiveQuote.symId === s.id) continue;
        const liveQ = cryptoIdxLastMap && cryptoIdxLastMap.get(s.id);
        if (liveQ) {
          wlQuotes.set(s.id, { px: liveQ.c, prevClose: liveQ.pc, chgPct: liveQ.chgPct, ext: null, src: "api", ts: cryptoIdxLastFetchMs });
        } else {
          const rows = buildIndexRows(s.id);
          if (rows.length >= 2) {
            const c = rows[rows.length - 1][4], pc = rows[rows.length - 2][4];
            wlQuotes.set(s.id, { px: c, chgPct: pc > 0 ? ((c - pc) / pc) * 100 : 0, src: "daily", ts: Date.now() });
          }
        }
      } else if (s.provider === "coinbase") {
        cbList.push(s);
      }
    }
    renderWatchlist();
    const tasks = [refreshWatchlistCnbc(true, gen), refreshWatchlistQq(true, gen), refreshWatchlistCryptoIdx(true, gen)];
    if (cbList.length) {
      tasks.push(ensureWatchlistCbPrevCloses(forceCbPrev));
    }
    if (includeCoinbaseRest && cbList.length) {
      let sIdx = 0;
      const statsWorker = async () => {
        while (sIdx < cbList.length) {
          const s = cbList[sIdx++];
          if (activeSymbol && s.id === activeSymbol.id) continue;
          const wsOpen = Boolean(wlWs && wlWs.readyState === WebSocket.OPEN && wlWsSubs.has(s.id));
          const curQ = wlQuotes.get(s.id);
          if (curQ && curQ.src === "ws" && wsOpen) continue;
          try {
            const st = await fetchSpotTickerStats(s.id);
            if (st && gen === wlRefreshGen) {
              if (activeSymbol && s.id === activeSymbol.id) continue;
              const px = st.px, op = st.op;
              const prevQ = wlQuotes.get(s.id);
              const wsLive = Boolean(wlWs && wlWs.readyState === WebSocket.OPEN && wlWsSubs.has(s.id));
              if (prevQ && prevQ.src === "ws" && wsLive) {
                if (!Number.isFinite(prevQ.open24h) && Number.isFinite(op) && op > 0) {
                  wlQuotes.set(s.id, { ...prevQ, open24h: op });
                }
                continue;
              }
              if (Number.isFinite(px) && px > 0 && (!prevQ || (prevQ.src !== "api" && prevQ.src !== "ws") || Date.now() - prevQ.ts > 5000)) {
                applyCbWatchlistQuote(s.id, px, op, "stats");
              }
            }
          } catch (_) {}
        }
      };
      tasks.push(Promise.all(Array.from({ length: Math.min(CB_PREV_CLOSE_CONCURRENCY, cbList.length) }, statsWorker)));
    }
    await Promise.all(tasks);
  }

  function flushPendingEdits() {
    if (editingTextDraw) commitTextEditor(true);
    if (editingNoteDraw) commitNoteEditor(true);
    if (isDragging && (dragMode === "draw_handle" || dragMode === "draw_move")) saveDrawings();
    if (isDragging && dragMode === "divider") saveDraggedPaneFracs();
    if (wlDrag && wlDrag.moved) finishWlDrag(true);
    const ae = document.activeElement;
    if (ae && ae.tagName === "INPUT" && ae.value !== "") {
      if (ae.dataset && ae.dataset.maIdx !== undefined) {
        const v = Number(ae.value);
        if (Number.isFinite(v)) setMaPeriod(maEditTf, Number(ae.dataset.maIdx), v, false);
      } else if (ae === projCountIn) {
        const v = Number(ae.value);
        const cur = projForTf();
        if (Number.isFinite(v) && Math.abs(v - cur.count) > 1e-9) applyProjection(v, cur.target, false);
      } else if (ae === projTargetIn) {
        commitProjTargetInput(false);
      }
    }
    flushSavedIdxBars();
    flushSavedCbPrevClose();
    for (const key of Array.from(idbSaveTimers.keys())) {
      const idx = key.indexOf(":");
      if (idx > 0) flushIdbSave(key.slice(0, idx), key.slice(idx + 1));
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      flushPendingEdits();
      flushServerQueueBeacon();
      flushLinkedFileSave();
    } else {
      reconcileStorageKeys();
      pollServerStateIfChanged();
      if (!IS_EMBED && adjDiv && utcTodayIso() !== divLastSweepDate) {
        triggerDailyDividendRefresh();
      }
    }
    if (isWatchlistVisible()) {
      wlCnbcBackoff = 0;
      wlQqBackoff = 0;
      const curUtc = utcTodayIso();
      if (curUtc !== wlLastUtcDate) { wlLastUtcDate = curUtc; cbPrevCloseFailed.clear(); }
      refreshWatchlistCnbc(false);
      refreshWatchlistQq(false);
      ensureWatchlistCbPrevCloses(false);
      startWatchlistLive();
    } else {
      stopWatchlistLive();
    }
  });
  window.addEventListener("online", () => {
    if (isWatchlistVisible()) { wlCnbcBackoff = 0; wlQqBackoff = 0; cryptoIdxBackoff = 0; cryptoIdxLastFetchMs = 0; wlWsRetry = 0; cbPrevCloseFailed.clear(); refreshWatchlistQuotes(true, true); startWatchlistLive(); }
  });
  window.addEventListener("offline", stopWatchlistLive);
  window.addEventListener("pagehide", () => { flushPendingEdits(); flushServerQueueBeacon(); flushLinkedFileSave(); stopWatchlistLive(); });
  window.addEventListener("beforeunload", () => { flushPendingEdits(); flushServerQueueBeacon(); flushLinkedFileSave(); stopWatchlistLive(); });
  window.addEventListener("focus", () => { reconcileStorageKeys(); pollServerStateIfChanged(); });
  window.addEventListener("storage", (e) => {
    if (!e || e.key === null) reconcileStorageKeys();
    else {
      const raw = readLsRaw(e.key);
      if (lastSeenLsRaw.get(e.key) !== raw) {
        lastSeenLsRaw.set(e.key, raw);
        applyExternalStorageKey(e.key);
        if (SERVER_PERSISTED_KEYS.has(e.key)) scheduleLinkedFileSave(false);
      }
    }
  });
  window.addEventListener("resize", fitSidePanelWidth);

  if (wlAddBtn) {
    wlAddBtn.addEventListener("click", () => {
      if (activeSymbol) toggleSymbolInWatchlist(activeSymbol.id, wlAddBtn);
    });
    wlRefreshBtn.addEventListener("click", () => { wlCnbcBackoff = 0; wlQqBackoff = 0; cryptoIdxBackoff = 0; cryptoIdxLastFetchMs = 0; cbPrevCloseFailed.clear(); refreshWatchlistQuotes(true, true); });
    document.querySelectorAll("[data-wsort]").forEach((el) => el.addEventListener("click", () => {
      const col = el.dataset.wsort;
      if (wlSort.col !== col) wlSort = { col, dir: col === "sym" ? 1 : -1 };
      else if (wlSort.dir === (col === "sym" ? 1 : -1)) wlSort = { col, dir: -wlSort.dir };
      else wlSort = { col: null, dir: 1 };
      renderWatchlist();
    }));
  }

  let showWlDetails = lsGet("tv.wlDetails", true) !== false;

  function applyWlDetailsVis(persist = false) {
    if (statsBoxEl) statsBoxEl.hidden = !showWlDetails;
    if (wlDetailsBtn) {
      wlDetailsBtn.classList.toggle("active", showWlDetails);
      wlDetailsBtn.setAttribute("aria-pressed", String(showWlDetails));
      wlDetailsBtn.title = showWlDetails ? "Hide symbol details" : "Show symbol details";
    }
    if (persist) lsSet("tv.wlDetails", showWlDetails);
    if (showWlDetails && sidePanel && !sidePanel.hidden) {
      recomputeExtraIndicators();
      updateStatsBox();
    }
    if (sidePanel && !sidePanel.hidden) fitSidePanelWidth();
  }
  if (wlDetailsBtn) {
    wlDetailsBtn.addEventListener("click", () => { showWlDetails = !showWlDetails; applyWlDetailsVis(true); });
  }
  if (statsHideBtn) {
    statsHideBtn.addEventListener("click", () => { if (showWlDetails) { showWlDetails = false; applyWlDetailsVis(true); } });
  }
  applyWlDetailsVis(false);

  function updateStatsBox() {
    if (!statsGridEl || sidePanel.hidden || !showWlDetails) return;
    if (replayBlind) {
      statsTitleEl.textContent = "Blind Replay \u00b7 Details";
      statsGridEl.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:11px;">Symbol & real prices hidden — click Reveal to show.</div>';
      return;
    }
    statsTitleEl.textContent = `${activeSymbol.label} \u00b7 Details`;
    if (REAL_N === 0) { statsGridEl.innerHTML = ""; return; }
    const look = isPollSymbol() ? 252 : 365;
    let hi52 = -Infinity, lo52 = Infinity;
    const dSrc = DAILY.length ? DAILY : DATA.slice(0, REAL_N);
    const dTbl = DAILY.length && isDivAdjustActive() ? getDivFactorTable() : null;
    const dFacs = dTbl && dTbl.factors.length === dSrc.length ? dTbl.factors : null;
    for (let i = Math.max(0, dSrc.length - look); i < dSrc.length; i++) {
      const f = dFacs ? dFacs[i] : 1;
      const hi = dSrc[i][2] * f;
      const lo = dSrc[i][3] * f;
      if (hi > hi52) hi52 = hi;
      if (lo < lo52) lo52 = lo;
    }
    const last = DATA[REAL_N - 1], prev = REAL_N > 1 ? DATA[REAL_N - 2] : last;
    let relVol = "\u2014";
    if (hasVolume() && REAL_N >= 20) {
      let vs = 0; for (let i = REAL_N - 20; i < REAL_N; i++) vs += DATA[i][5];
      if (vs > 0) relVol = `${(last[5] / (vs / 20)).toFixed(2)}\u00d7`;
    }
    const rsiV = rsiData[REAL_N - 1];
    const atrV = atrData[REAL_N - 1];
    const cells = [
      ["52W High", isFinite(hi52) ? fmtPriceFull(hi52) : "\u2014"],
      ["52W Low", isFinite(lo52) ? fmtPriceFull(lo52) : "\u2014"],
      ["Prev Close", fmtPriceFull(prev[4])],
      ["Rel Vol (20)", relVol],
      ["RSI (14)", rsiV != null ? rsiV.toFixed(1) : "\u2014"],
      ["ATR (14)", atrV != null ? fmtMacd(atrV, 0, atrV) : "\u2014"],
    ];
    statsGridEl.innerHTML = cells.map(([k, v]) => `<div><span class="sk">${k}</span><span class="sv">${v}</span></div>`).join("");
  }
  _updateStats = updateStatsBox;

  // Note List sidebar tab (all Note Marker drawings across symbols & timeframes)
  const _nlSaved = lsGet("tv.noteList", null);
  let nlSymFilter = _nlSaved && typeof _nlSaved.sym === "string" ? _nlSaved.sym : "";
  let nlTfFilter = _nlSaved && typeof _nlSaved.tf === "string" ? _nlSaved.tf : "";
  let nlSortDir = _nlSaved && _nlSaved.sort === "asc" ? "asc" : "desc";
  function saveNoteListPrefs() {
    lsSet("tv.noteList", { sym: nlSymFilter, tf: nlTfFilter, sort: nlSortDir });
  }
  function noteCreatedMs(d) {
    const c = Number(d && d.createdMs);
    if (Number.isFinite(c) && c > 0) return c;
    // Recover creation timestamp from newDrawId() format: "d" + Date.now().toString(36) + 4-char rand
    const id = String((d && d.id) || "");
    if (/^d[0-9a-z]{11,13}$/i.test(id)) {
      const parsed = parseInt(id.slice(1, -4), 36);
      if (Number.isFinite(parsed) && parsed > 1577836800000 && parsed < 4102444800000) return parsed;
    }
    return d && d.p1 && Number.isFinite(d.p1.ts) ? d.p1.ts * 1000 : 0;
  }
  function fmtNoteAddedTime(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const dt = new Date(ms);
    const p2 = (n) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())} ${p2(dt.getHours())}:${p2(dt.getMinutes())}`;
  }
  function collectAllNotes() {
    const out = [];
    const src = drawingsBySym && typeof drawingsBySym === "object" ? drawingsBySym : {};
    for (const [symId, list] of Object.entries(src)) {
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!d || d.type !== "note") continue;
        const txt = String(d.text || "").trim();
        if (!txt) continue;
        const tf = noteTimeframe(d);
        const sym = SYMBOL_BY_ID.get(symId) || resolveInitialSymbol(symId);
        const label = sym ? sym.label : symId;
        out.push({
          symId,
          label,
          d,
          tf,
          pane: d.pane || "price",
          createdMs: noteCreatedMs(d),
          txt,
        });
      }
    }
    out.sort((a, b) => {
      const diff = nlSortDir === "asc" ? (a.createdMs - b.createdMs) : (b.createdMs - a.createdMs);
      if (diff !== 0) return diff;
      return nlSortDir === "asc" ? String(a.d.id).localeCompare(String(b.d.id)) : String(b.d.id).localeCompare(String(a.d.id));
    });
    return out;
  }
  function updateNoteTabCount(allNotes = null) {
    if (!nlTabCntEl) return;
    let cnt = 0;
    if (Array.isArray(allNotes)) cnt = allNotes.length;
    else {
      const src = drawingsBySym && typeof drawingsBySym === "object" ? drawingsBySym : {};
      for (const list of Object.values(src)) {
        if (!Array.isArray(list)) continue;
        for (let i = 0; i < list.length; i++) {
          if (list[i] && list[i].type === "note" && String(list[i].text || "").trim()) cnt++;
        }
      }
    }
    nlTabCntEl.textContent = String(cnt);
    nlTabCntEl.hidden = cnt === 0;
  }
  function focusPendingNote() {
    const pf = pendingFocusNote;
    if (!pf || !activeSymbol || activeSymbol.id !== pf.symId || timeframe !== pf.tf) return;
    if (REAL_N === 0) return;
    const d = curDrawings().find((x) => x.id === pf.id && x.type === "note");
    if (!d) { pendingFocusNote = null; return; }
    const ts = d.p1 && Number.isFinite(d.p1.ts) ? d.p1.ts : pf.ts;
    const earliestLoaded = DATA[0][8];
    const step = barStepSec();
    const stillFetchingOlder = ts < earliestLoaded - step && (
      isHourly(timeframe)
        ? (!hourlyExhausted && !hourlyError && (hourlyEarliestTs === null || hourlyEarliestTs > hourlyEarliestBound()))
        : (isSpotSymbol() && !dailyFullyLoaded && !dailyError)
    );
    if (stillFetchingOlder) return;
    const idx = tsToIdx(ts);
    const span = viewEnd - viewStart;
    [viewStart, viewEnd] = clampView(idx - span * 0.5, idx + span * 0.5);
    pendingZoomSpan = null;
    selectedDrawId = d.id;
    pendingFocusNote = null;
    syncDrawBar();
    scheduleDraw();
    if (drawHidden) {
      showToast("Drawings are currently hidden");
    } else {
      requestAnimationFrame(() => {
        if (activeSymbol && activeSymbol.id === pf.symId && timeframe === pf.tf && !drawHidden) {
          const cur = curDrawings().find((x) => x.id === pf.id && x.type === "note");
          if (cur) openNoteView(cur);
        }
      });
    }
    if (isNoteListVisible()) renderNoteList();
  }
  function jumpToNote(item) {
    if (!item || !item.d) return;
    const targetSymId = item.symId;
    const targetTf = item.tf;
    const pane = item.pane || "price";
    const ts = item.d.p1 && Number.isFinite(item.d.p1.ts) ? item.d.p1.ts : 0;
    // Ensure the note's indicator pane is visible if it was toggled off.
    if (pane === "macd" && !showMacd) toggleMacd();
    else if (pane === "vol" && !ind.vol) { ind.vol = true; lsMergeObj("tv.ind", { vol: true }, DEFAULT_IND); syncFxUi(); }
    else if (pane === "rsi" && !ind.rsi) { ind.rsi = true; lsMergeObj("tv.ind", { rsi: true }, DEFAULT_IND); recomputeExtraIndicators(); syncFxUi(); }
    else if (pane === "stoch" && !ind.stoch) { ind.stoch = true; lsMergeObj("tv.ind", { stoch: true }, DEFAULT_IND); recomputeExtraIndicators(); syncFxUi(); }
    else if (pane === "atr" && !ind.atr) { ind.atr = true; lsMergeObj("tv.ind", { atr: true }, DEFAULT_IND); recomputeExtraIndicators(); syncFxUi(); }
    pendingFocusNote = { symId: targetSymId, id: item.d.id, tf: targetTf, ts, pane };
    jumpingToNote = true;
    try {
      if (!activeSymbol || activeSymbol.id !== targetSymId) {
        setSymbol(targetSymId, false);
      }
      if (timeframe !== targetTf && TF_META[targetTf]) {
        setTimeframe(targetTf);
      }
      if (isHourly(timeframe) && ts > 0 && isSpotSymbol()) {
        const wantTs = ts - 12 * TF_META[timeframe].hours * HOUR_SEC;
        if (hourlyEarliestTs === null || wantTs < hourlyEarliestTs) {
          ensureHourlyRange(Math.max(hourlyEarliestBound(), wantTs));
        }
      }
    } finally {
      jumpingToNote = false;
    }
    focusPendingNote();
  }
  function isNoteListVisible() {
    const body = document.getElementById("stab-nl");
    return Boolean(!IS_EMBED && sidePanel && !sidePanel.hidden && body && !body.hidden);
  }
  function renderNoteList() {
    if (!nlListEl) return;
    const all = collectAllNotes();
    updateNoteTabCount(all);
    if (!isNoteListVisible()) return;

    // Populate symbol filter dropdown
    const symCounts = new Map();
    const symLabels = new Map();
    const tfCounts = new Map();
    for (const it of all) {
      symCounts.set(it.symId, (symCounts.get(it.symId) || 0) + 1);
      if (!symLabels.has(it.symId)) symLabels.set(it.symId, it.label);
      tfCounts.set(it.tf, (tfCounts.get(it.tf) || 0) + 1);
    }
    if (nlSymFilter && nlSymFilter !== "__cur__" && !symCounts.has(nlSymFilter)) {
      nlSymFilter = "";
      saveNoteListPrefs();
    }
    if (nlSymSel) {
      nlSymSel.innerHTML = "";
      const addOpt = (val, text) => {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = text;
        nlSymSel.appendChild(o);
      };
      addOpt("", `All symbols (${symCounts.size})`);
      if (activeSymbol) {
        addOpt("__cur__", replayBlind ? "Current: HIDDEN" : `Current: ${activeSymbol.label}`);
      }
      const sortedSyms = Array.from(symCounts.keys()).sort((a, b) => symLabels.get(a).localeCompare(symLabels.get(b)));
      for (const sid of sortedSyms) {
        addOpt(sid, `${symLabels.get(sid)} (${symCounts.get(sid)})`);
      }
      nlSymSel.value = nlSymFilter;
    }
    if (nlTfSel) {
      nlTfSel.innerHTML = "";
      const addOpt = (val, text) => {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = text;
        nlTfSel.appendChild(o);
      };
      addOpt("", "All timeframes");
      addOpt("__cur__", `Current: ${timeframe}`);
      for (const tf of ALL_TFS) {
        const c = tfCounts.get(tf) || 0;
        addOpt(tf, c > 0 ? `${tf} (${c})` : tf);
      }
      nlTfSel.value = nlTfFilter;
    }

    const effSym = nlSymFilter === "__cur__" ? (activeSymbol ? activeSymbol.id : "") : nlSymFilter;
    const effTf = nlTfFilter === "__cur__" ? timeframe : nlTfFilter;
    const filtered = all.filter((it) => (!effSym || it.symId === effSym) && (!effTf || it.tf === effTf));
    const hasFilter = Boolean(nlSymFilter || nlTfFilter);
    if (nlCountEl) {
      nlCountEl.textContent = hasFilter
        ? `${filtered.length} of ${all.length} note${all.length === 1 ? "" : "s"}`
        : `${all.length} note${all.length === 1 ? "" : "s"}`;
    }
    if (nlClearBtn) nlClearBtn.hidden = !hasFilter;
    if (nlSortBtn) nlSortBtn.textContent = nlSortDir === "asc" ? "Oldest \u2191" : "Newest \u2193";

    nlListEl.innerHTML = "";
    if (!filtered.length) {
      const emp = document.createElement("div");
      emp.className = "sym-empty";
      emp.textContent = all.length === 0
        ? "No notes yet. Click \"+ Add\" or press Alt+M to place a note marker on any chart panel."
        : "No notes match the current filter.";
      nlListEl.appendChild(emp);
      return;
    }
    for (const it of filtered) {
      const el = document.createElement("div");
      const isAct = Boolean(activeSymbol && it.symId === activeSymbol.id && (it.d.id === openNoteId || it.d.id === selectedDrawId));
      el.className = "nl-item" + (isAct ? " active" : "");
      el.dataset.noteId = it.d.id;
      el.dataset.noteSym = it.symId;
      el.dataset.noteTf = it.tf;
      el.style.borderLeftColor = it.d.color || "#0284c7";

      const top = document.createElement("div");
      top.className = "nl-item-top";
      const tags = document.createElement("span");
      tags.className = "nl-item-tags";
      const symEl = document.createElement("span");
      symEl.className = "nl-sym";
      symEl.textContent = it.label;
      const tfEl = document.createElement("span");
      tfEl.className = "nl-badge";
      tfEl.textContent = it.tf;
      const paneEl = document.createElement("span");
      paneEl.className = "nl-badge pane";
      paneEl.textContent = NOTE_PANE_LABELS[it.pane] || "Price";
      tags.append(symEl, tfEl, paneEl);

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "nl-rm";
      rm.title = "Delete note";
      rm.setAttribute("aria-label", "Delete note");
      rm.textContent = "\u00d7";
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        openNoteDeleteConfirm(it, rm);
      });
      top.append(tags, rm);

      const body = document.createElement("div");
      body.className = "nl-txt";
      body.textContent = it.txt;

      const meta = document.createElement("div");
      meta.className = "nl-time";
      const addedStr = fmtNoteAddedTime(it.createdMs);
      meta.textContent = addedStr ? `Added ${addedStr}` : "";

      el.append(top, body, meta);
      el.addEventListener("click", () => jumpToNote(it));
      nlListEl.appendChild(el);
    }
  }
  function updateNoteListActive() {
    if (!nlListEl || !isNoteListVisible()) return;
    const actSym = activeSymbol ? activeSymbol.id : "";
    const cards = nlListEl.querySelectorAll(".nl-item");
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      const on = Boolean(actSym && c.dataset.noteSym === actSym && (c.dataset.noteId === openNoteId || c.dataset.noteId === selectedDrawId));
      c.classList.toggle("active", on);
    }
  }
  let pendingConfirmCb = null;
  let pendingDeleteTrigger = null;
  function performNoteDelete(it) {
    if (!it || !it.d) return;
    const arr = Array.isArray(drawingsBySym[it.symId]) ? drawingsBySym[it.symId] : [];
    const next = arr.filter((x) => x && x.id !== it.d.id);
    if (next.length === arr.length) return;
    if (activeSymbol && it.symId === activeSymbol.id) pushUndo();
    drawingsBySym[it.symId] = next;
    if (activeSymbol && it.symId === activeSymbol.id) {
      if (openNoteId === it.d.id) closeNotePopover(false);
      if (selectedDrawId === it.d.id) selectedDrawId = null;
      syncDrawBar();
      scheduleDraw();
    }
    saveDrawings(it.symId);
  }
  function closeNoteDeleteConfirm(restoreFocus = true) {
    const trig = pendingDeleteTrigger;
    pendingConfirmCb = null;
    pendingDeleteTrigger = null;
    if (nlConfirmModal) nlConfirmModal.hidden = true;
    if (restoreFocus && trig && trig.isConnected) trig.focus();
  }
  function openConfirmModal(opts) {
    if (!opts || typeof opts.onConfirm !== "function") return;
    if (!nlConfirmModal) { opts.onConfirm(); return; }
    pendingConfirmCb = opts.onConfirm;
    pendingDeleteTrigger = opts.triggerEl || null;
    if (nlConfirmTitle) nlConfirmTitle.textContent = opts.title || "Confirm removal";
    if (nlConfirmMsg) nlConfirmMsg.textContent = opts.message || "";
    if (nlConfirmPreview) {
      const prev = typeof opts.preview === "string" ? opts.preview : "";
      nlConfirmPreview.textContent = prev;
      nlConfirmPreview.hidden = !prev;
      nlConfirmPreview.style.borderLeftColor = opts.previewColor || "#0284c7";
    }
    if (nlConfirmOk) nlConfirmOk.textContent = opts.okLabel || "Delete";
    nlConfirmModal.hidden = false;
    if (nlConfirmCancel) nlConfirmCancel.focus();
  }
  function openNoteDeleteConfirm(it, triggerEl = null) {
    if (!it || !it.d) return;
    const paneLbl = NOTE_PANE_LABELS[it.pane] || "Price";
    openConfirmModal({
      title: "Delete note?",
      message: `Remove this note from ${it.label} (${it.tf} \u00b7 ${paneLbl})?`,
      preview: it.txt,
      previewColor: it.d.color || "#0284c7",
      okLabel: "Delete",
      triggerEl,
      onConfirm: () => performNoteDelete(it),
    });
  }
  _openConfirmModal = openConfirmModal;
  _closeNoteDeleteConfirm = closeNoteDeleteConfirm;
  if (nlConfirmModal) {
    nlConfirmModal.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (e.target === nlConfirmModal) closeNoteDeleteConfirm(true);
    });
    if (nlConfirmCancel) nlConfirmCancel.addEventListener("click", () => closeNoteDeleteConfirm(true));
    if (nlConfirmOk) nlConfirmOk.addEventListener("click", () => {
      const cb = pendingConfirmCb;
      closeNoteDeleteConfirm(false);
      if (typeof cb === "function") cb();
    });
  }
  _onNotesChanged = () => renderNoteList();
  _onNoteActiveChanged = () => updateNoteListActive();
  if (nlSymSel) nlSymSel.addEventListener("change", () => { nlSymFilter = nlSymSel.value; saveNoteListPrefs(); renderNoteList(); });
  if (nlTfSel) nlTfSel.addEventListener("change", () => { nlTfFilter = nlTfSel.value; saveNoteListPrefs(); renderNoteList(); });
  if (nlClearBtn) nlClearBtn.addEventListener("click", () => { nlSymFilter = ""; nlTfFilter = ""; saveNoteListPrefs(); renderNoteList(); });
  if (nlSortBtn) nlSortBtn.addEventListener("click", () => { nlSortDir = nlSortDir === "asc" ? "desc" : "asc"; saveNoteListPrefs(); renderNoteList(); });
  if (nlAddBtn) nlAddBtn.addEventListener("click", () => setActiveTool("note"));

  // Alerts
  function saveAlerts() { lsSet("tv.alerts", alerts); }
  function mutateAlerts(mutator) {
    const raw = lsGet("tv.alerts", []);
    const list = Array.isArray(raw) ? raw.slice() : [];
    const res = mutator(list);
    if (res === false) return false;
    alerts = list;
    lsSet("tv.alerts", alerts);
    return true;
  }
  function renderAlerts() {
    if (!alListEl) return;
    alListEl.innerHTML = "";
    if (!alerts.length) {
      alListEl.innerHTML = `<div class="sym-empty">No alerts yet. Create one above or right-click the chart.</div>`;
      return;
    }
    for (const a of alerts) {
      const sym = resolveInitialSymbol(a.symId);
      const condTxt = a.cond === "up" ? "\u2191 above" : a.cond === "down" ? "\u2193 below" : "\u00d7 crossing";
      const el = document.createElement("div");
      el.className = "al-item" + (a.active ? "" : " trig");
      el.innerHTML =
        `<div><div class="wl-sym">${sym.label} ${condTxt} ${fmtWlPrice(sym, a.price)}</div>` +
        `<div class="al-meta">${a.active ? (a.note || "Active (tab open)") : `Triggered ${a.triggeredAt}`}</div></div>` +
        `<button type="button" class="side-close" title="Delete">&times;</button>`;
      el.addEventListener("click", () => setSymbol(sym.id));
      el.querySelector("button").addEventListener("click", (e) => {
        e.stopPropagation();
        requestConfirm({
          title: "Delete alert?",
          message: `Remove alert: ${sym.label} ${condTxt} ${fmtWlPrice(sym, a.price)}?`,
          preview: a.note ? String(a.note) : "",
          okLabel: "Delete",
          triggerEl: e.currentTarget,
          onConfirm: () => {
            mutateAlerts((list) => {
              const idx = list.findIndex((x) => x && x.id === a.id);
              if (idx < 0) return false;
              list.splice(idx, 1);
            });
            renderAlerts(); scheduleDraw();
          },
        });
      });
      alListEl.appendChild(el);
    }
  }

  function createAlert(symId, cond, price, note = "") {
    if (!Number.isFinite(price) || price <= 0) return;
    const sym = resolveInitialSymbol(symId);
    const entry = { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), symId: sym.id, cond, price, note, active: true, triggeredAt: null };
    mutateAlerts((list) => { list.unshift(entry); });
    renderAlerts(); scheduleDraw();
    showToast(`Alert set: ${sym.label} ${cond} ${fmtWlPrice(sym, price)}`, "alert");
    if (window.Notification && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  }

  if (alForm) {
    alForm.addEventListener("submit", (e) => {
      e.preventDefault();
      createAlert(activeSymbol.id, alCondSel.value, Number(alPriceIn.value), alNoteIn.value.trim());
      alNoteIn.value = "";
    });
  }

  _checkAlerts = (symId, price) => {
    const prev = prevAlertPrice.get(symId);
    prevAlertPrice.set(symId, price);
    if (prev === undefined || prev === price) return;
    const triggered = [];
    for (const a of alerts) {
      if (!a.active || a.symId !== symId) continue;
      const hitUp = prev < a.price && price >= a.price;
      const hitDn = prev > a.price && price <= a.price;
      if ((a.cond === "up" && hitUp) || (a.cond === "down" && hitDn) || (a.cond === "cross" && (hitUp || hitDn))) {
        triggered.push(a);
      }
    }
    if (triggered.length) {
      const when = formatLocalClock(new Date());
      const ids = new Set(triggered.map((a) => a.id));
      const actuallyHit = [];
      mutateAlerts((list) => {
        let any = false;
        for (const a of list) {
          if (a && a.active && ids.has(a.id)) {
            a.active = false;
            a.triggeredAt = when;
            any = true;
            actuallyHit.push(a);
          }
        }
        return any;
      });
      for (const a of actuallyHit) {
        const sym = resolveInitialSymbol(symId);
        const msg = `Alert: ${sym.label} hit ${fmtWlPrice(sym, price)}` + (a.note ? ` \u2014 ${a.note}` : "");
        showToast(msg, "alert");
        playAlertBeep();
        if (window.Notification && Notification.permission === "granted") {
          try { new Notification(msg); } catch (_) {}
        }
      }
      if (actuallyHit.length) { renderAlerts(); scheduleDraw(); }
    }
  };

  _drawAlerts = (L, priceToY) => {
    const list = alerts.filter((a) => a.active && a.symId === activeSymbol.id);
    if (!list.length) return;
    ctx.save();
    for (const a of list) {
      const y = Math.floor(priceToY(a.price)) + 0.5;
      if (y < L.priceTop || y > L.priceBottom) continue;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(217, 119, 6, 0.8)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(L.plotW, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `10px ${COLORS.mono}`; ctx.textAlign = "center";
      drawPill(L.axisX + 2, y - 8, RIGHT_AXIS_W - 4, 16, `AL ${fmtPrice(a.price)}`, "#d97706", "#ffffff");
    }
    ctx.restore();
  };

  // Paper Trading (Bar Replay simulator — fresh per Random Replay session)
  function createFreshPaperState(bal = paperStartBalance) {
    const start = Number.isFinite(bal) && bal >= 100 ? bal : PAPER_DEFAULT_BALANCE;
    return {
      startBalance: start,
      realizedPnl: 0,
      peakEquity: start,
      maxDdPct: 0,
      nextId: 1,
      pos: null,
      orders: [],
      trades: [],
      fills: [],
      undoStack: [],
    };
  }

  function paperDispScale() {
    return replayBlind && Number.isFinite(replayPriceScale) && replayPriceScale > 0 ? replayPriceScale : 1;
  }

  function paperDispPrice(rawP) {
    return rawP * paperDispScale();
  }

  function paperRawFromDisp(dispP) {
    return dispP / paperDispScale();
  }

  function paperDispQty(rawQty) {
    return rawQty / paperDispScale();
  }

  function paperNumStr(dispP) {
    if (!Number.isFinite(dispP) || dispP <= 0) return "";
    const dec = replayBlind ? 2 : priceDecimalsFor(activeSymbol, dispP);
    return dispP.toFixed(dec);
  }

  function fmtPaperUsd(v, signed = false) {
    if (!Number.isFinite(v)) return "$0.00";
    const s = signed ? (v > 1e-6 ? "+" : v < -1e-6 ? "\u2212" : "") : (v < -1e-6 ? "\u2212" : "");
    return s + "$" + fmtUsd2.format(Math.abs(v));
  }

  function fmtPaperUsdShort(v, signed = false) {
    if (!Number.isFinite(v)) return "$0";
    const s = signed ? (v > 1e-6 ? "+" : v < -1e-6 ? "\u2212" : "") : (v < -1e-6 ? "\u2212" : "");
    return s + "$" + fmtUsd0.format(Math.round(Math.abs(v)));
  }

  function fmtPaperQty(dispQty) {
    if (!Number.isFinite(dispQty) || dispQty <= 0) return "0 u";
    if (dispQty >= 1000) return fmtUsd0.format(Math.round(dispQty)) + " u";
    if (dispQty >= 10) return formatNumWithDec(dispQty, 2) + " u";
    return formatNumWithDec(dispQty, 4) + " u";
  }

  function paperFmtDate(iso, ts) {
    if (replayBlind) {
      if (isHourly(timeframe) && Number.isFinite(ts)) return fmtBlindHourTs(ts, true);
      return fmtBlindDayIso(iso || (Number.isFinite(ts) ? isoFromTs(ts).slice(0, 10) : ""));
    }
    if (isHourly(timeframe) && Number.isFinite(ts)) return formatLocalDateTime(ts);
    return iso || (Number.isFinite(ts) ? isoFromTs(ts).slice(0, 10) : "");
  }

  function paperCurrentBarMeta() {
    if (!replayActive || replayLoading || REAL_N === 0) return null;
    const bar = DATA[REAL_N - 1];
    const dispMark = bar[4];
    const scale = paperDispScale();
    const rawMark = dispMark / scale;
    const ts = replayBarEndTs(bar, timeframe);
    const iso = isHourly(timeframe)
      ? isoFromTs(ts).slice(0, 10)
      : ((typeof bar[7] === "string" && bar[7].length >= 10) ? bar[7] : bar[0]);
    return { rawMark, dispMark, iso, ts };
  }

  function paperEquity(rawMark) {
    const pos = paper.pos;
    const unrl = pos && Number.isFinite(rawMark) ? pos.side * (rawMark - pos.avgPrice) * pos.qty : 0;
    const eq = paper.startBalance + paper.realizedPnl + unrl;
    const usedMargin = pos ? pos.qty * pos.avgPrice : 0;
    const avail = Math.max(0, eq - usedMargin);
    return { eq, unrl, usedMargin, avail };
  }

  function updatePaperDrawdown(eq) {
    if (!Number.isFinite(eq)) return;
    if (eq > paper.peakEquity) paper.peakEquity = eq;
    if (paper.peakEquity > 0) {
      const dd = ((paper.peakEquity - eq) / paper.peakEquity) * 100;
      if (dd > paper.maxDdPct) paper.maxDdPct = dd;
    }
  }

  function clonePaperCore() {
    return {
      startBalance: paper.startBalance,
      realizedPnl: paper.realizedPnl,
      peakEquity: paper.peakEquity,
      maxDdPct: paper.maxDdPct,
      nextId: paper.nextId,
      pos: paper.pos ? { ...paper.pos } : null,
      orders: paper.orders.map((o) => ({ ...o })),
      trades: paper.trades.map((t) => ({ ...t })),
      fills: paper.fills.map((f) => ({ ...f })),
    };
  }

  function restorePaperCore(snap) {
    paper.startBalance = snap.startBalance;
    paper.realizedPnl = snap.realizedPnl;
    paper.peakEquity = snap.peakEquity;
    paper.maxDdPct = snap.maxDdPct;
    paper.nextId = snap.nextId;
    paper.pos = snap.pos ? { ...snap.pos } : null;
    paper.orders = snap.orders.map((o) => ({ ...o }));
    paper.trades = snap.trades.map((t) => ({ ...t }));
    paper.fills = snap.fills.map((f) => ({ ...f }));
  }

  function pushPaperUndo(cutoffTs, cutoffHourly) {
    if (cutoffTs === null) return;
    paper.undoStack.push({ cutoffTs, cutoffHourly: Boolean(cutoffHourly), snap: clonePaperCore() });
    if (paper.undoStack.length > 1000) paper.undoStack.shift();
  }

  function rewindPaperTo(newCutoffTs, newCutoffHourly) {
    if (newCutoffTs === null) return;
    let restored = null;
    while (paper.undoStack.length > 0) {
      const top = paper.undoStack[paper.undoStack.length - 1];
      if (top.cutoffTs > newCutoffTs || (top.cutoffTs === newCutoffTs && top.cutoffHourly && !newCutoffHourly)) {
        restored = paper.undoStack.pop();
      } else if (top.cutoffTs === newCutoffTs && top.cutoffHourly === Boolean(newCutoffHourly)) {
        restored = paper.undoStack.pop();
        break;
      } else {
        break;
      }
    }
    if (restored && restored.cutoffTs <= newCutoffTs) {
      restorePaperCore(restored.snap);
    }
    const maxTs = newCutoffHourly ? newCutoffTs : (newCutoffTs + DAY_SEC - 1);
    if (paper.pos && paper.pos.entryTs > maxTs) paper.pos = null;
    paper.orders = paper.orders.filter((o) => o.createdTs <= maxTs);
    paper.fills = paper.fills.filter((f) => f.ts <= maxTs);
    const prevLen = paper.trades.length;
    paper.trades = paper.trades.filter((t) => t.exitTs <= maxTs);
    if (paper.trades.length !== prevLen) {
      paper.realizedPnl = paper.trades.reduce((acc, t) => acc + t.pnl, 0);
    }
  }

  function setPaperPickTarget(target) {
    paperPickTarget = paperPickTarget === target ? null : target;
    for (const b of ptPickBtns) {
      b.classList.toggle("active", Boolean(paperPickTarget && b.dataset.ptpick === paperPickTarget));
    }
    if (paperPickTarget) {
      const names = { entry: "Entry", sl: "Stop Loss", tp: "Take Profit", "pos-sl": "Position SL", "pos-tp": "Position TP" };
      showToast(`Click chart price pane to set ${names[paperPickTarget] || "price"} (Esc to cancel)`);
    }
  }

  function applyPaperPickedPrice(dispP) {
    const tgt = paperPickTarget;
    setPaperPickTarget(null);
    if (!tgt || !Number.isFinite(dispP) || dispP <= 0) return;
    const val = paperNumStr(dispP);
    if (tgt === "entry" && ptPriceIn) {
      ptPriceIn.value = val;
      if (paperOrderType === "market") setPaperOrderType("limit");
      renderPaperPanel();
    } else if (tgt === "sl" && ptSlIn) {
      ptSlIn.value = val;
    } else if (tgt === "tp" && ptTpIn) {
      ptTpIn.value = val;
    } else if (tgt === "pos-sl" && ptPosSlIn) {
      ptPosSlIn.value = val;
      applyPaperPositionSlTp();
    } else if (tgt === "pos-tp" && ptPosTpIn) {
      ptPosTpIn.value = val;
      applyPaperPositionSlTp();
    }
  }

  function setPaperOrderType(ot) {
    if (ot !== "market" && ot !== "limit" && ot !== "stop") return;
    paperOrderType = ot;
    if (ptOrdTypeEl) {
      ptOrdTypeEl.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.ot === ot));
    }
    if (ptPriceRow) ptPriceRow.hidden = ot === "market";
    if (ptPriceLbl) ptPriceLbl.textContent = ot === "limit" ? "Limit Price" : "Stop Price";
    renderPaperPanel();
  }

  function capturePaperPrevSideState() {
    if (!sidePanel) return;
    const curTab = sideTabBtns.find((b) => b.classList.contains("active"))?.dataset.stab || "wl";
    paperPrevSideState = {
      open: !sidePanel.hidden,
      tab: normalizeSideTab(curTab),
      width: sidePanel.style.width || "",
    };
  }

  function openPaperPanelForReplay(autoOpen = true) {
    if (sideTabPt) sideTabPt.hidden = false;
    if (rpPaperBtn) rpPaperBtn.hidden = false;
    if (autoOpen && !IS_EMBED && sidePanel) {
      if (paperPrevSideState === null) capturePaperPrevSideState();
      openSidePanel("pt", false, false);
    } else {
      renderPaperPanel(true);
    }
    syncReplayBtns();
  }

  function teardownPaperForExit() {
    setPaperPickTarget(null);
    paper = createFreshPaperState(paperStartBalance);
    if (ptPriceIn) ptPriceIn.value = "";
    if (ptSlIn) ptSlIn.value = "";
    if (ptTpIn) ptTpIn.value = "";
    if (sideTabPt) sideTabPt.hidden = true;
    if (rpPaperBtn) { rpPaperBtn.hidden = true; rpPaperBtn.classList.remove("active"); }
    const prev = paperPrevSideState;
    paperPrevSideState = null;
    if (sidePanel) {
      const onPt = sideTabPt && sideTabPt.classList.contains("active");
      if (prev) {
        sidePanel.style.width = prev.width;
        if (onPt || !sidePanel.hidden) {
          if (prev.open) openSidePanel(prev.tab, false, false);
          else closeSidePanel(false);
        }
      } else if (onPt && !sidePanel.hidden) {
        openSidePanel("wl", false, false);
      }
    }
  }

  function resetPaperSession(bal = paperStartBalance, withConfirm = false) {
    const doReset = () => {
      setPaperPickTarget(null);
      paperStartBalance = Number.isFinite(bal) && bal >= 100 ? bal : PAPER_DEFAULT_BALANCE;
      paper = createFreshPaperState(paperStartBalance);
      if (ptStartBalIn) ptStartBalIn.value = String(Math.round(paperStartBalance));
      if (ptPriceIn) ptPriceIn.value = "";
      if (ptSlIn) ptSlIn.value = "";
      if (ptTpIn) ptTpIn.value = "";
      renderPaperPanel(true);
      scheduleDraw();
      if (withConfirm) showToast(`Paper account reset to ${fmtPaperUsdShort(paperStartBalance)}`);
    };
    if (withConfirm && (paper.pos || paper.orders.length || paper.trades.length)) {
      openConfirmModal({
        title: "Reset paper trading session?",
        message: "This clears your open position, pending orders, and trade history for this replay.",
        preview: `Starting balance: ${fmtPaperUsdShort(bal)}`,
        okLabel: "Reset",
        onConfirm: doReset,
      });
      return;
    }
    doReset();
  }

  function validatePaperSlTp(side, refRaw, slRaw, tpRaw) {
    if (slRaw !== null) {
      if (!Number.isFinite(slRaw) || slRaw <= 0) return "Invalid Stop Loss price";
      if (side === 1 && slRaw >= refRaw) return "Long Stop Loss must be below entry price";
      if (side === -1 && slRaw <= refRaw) return "Short Stop Loss must be above entry price";
    }
    if (tpRaw !== null) {
      if (!Number.isFinite(tpRaw) || tpRaw <= 0) return "Invalid Take Profit price";
      if (side === 1 && tpRaw <= refRaw) return "Long Take Profit must be above entry price";
      if (side === -1 && tpRaw >= refRaw) return "Short Take Profit must be below entry price";
    }
    return null;
  }

  function closePaperPosition(rawPrice, iso, ts, reason = "Close", action = "CLOSE", frac = 1) {
    const pos = paper.pos;
    if (!pos || !Number.isFinite(rawPrice) || rawPrice <= 0) return null;
    const f = Math.max(0, Math.min(1, frac));
    const closeQty = f >= 0.9999 ? pos.qty : pos.qty * f;
    if (closeQty <= 0) return null;
    const pnl = pos.side * (rawPrice - pos.avgPrice) * closeQty;
    const pnlPct = pos.avgPrice > 0 ? pos.side * (rawPrice / pos.avgPrice - 1) * 100 : 0;
    paper.realizedPnl += pnl;
    const trd = {
      id: paper.nextId++,
      side: pos.side,
      qty: closeQty,
      entryPrice: pos.avgPrice,
      exitPrice: rawPrice,
      entryTs: pos.entryTs,
      entryIso: pos.entryIso,
      exitTs: ts,
      exitIso: iso,
      pnl,
      pnlPct,
      reason: f < 0.9999 ? "Partial" : reason,
    };
    paper.trades.push(trd);
    paper.fills.push({
      id: paper.nextId++,
      side: -pos.side,
      action: f < 0.9999 ? "PARTIAL" : action,
      price: rawPrice,
      qty: closeQty,
      ts,
      iso,
      pnl,
    });
    if (f >= 0.9999) {
      paper.pos = null;
    } else {
      pos.qty -= closeQty;
    }
    updatePaperDrawdown(paperEquity(rawPrice).eq);
    return trd;
  }

  function executePaperFill(side, rawPrice, targetNotional, iso, ts, opts = {}) {
    if (!Number.isFinite(rawPrice) || rawPrice <= 0 || !Number.isFinite(targetNotional) || targetNotional <= 0) return null;
    const { eq, avail } = paperEquity(rawPrice);
    if (!paper.pos) {
      if (eq <= 0 || avail < 1) {
        if (!opts.silent) showToast("Insufficient equity — click Reset to restart");
        return null;
      }
      const notional = Math.min(targetNotional, avail);
      const qty = notional / rawPrice;
      paper.pos = {
        side,
        qty,
        avgPrice: rawPrice,
        entryTs: ts,
        entryIso: iso,
        sl: opts.sl ?? null,
        tp: opts.tp ?? null,
      };
      paper.fills.push({
        id: paper.nextId++,
        side,
        action: opts.action || "OPEN",
        price: rawPrice,
        qty,
        ts,
        iso,
        pnl: null,
      });
      updatePaperDrawdown(paperEquity(rawPrice).eq);
      return { kind: "open", side, price: rawPrice, notional };
    }

    if (paper.pos.side === side) {
      if (avail < 1) {
        if (!opts.silent) showToast("100% of equity is already deployed");
        return null;
      }
      const addNotional = Math.min(targetNotional, avail);
      const addQty = addNotional / rawPrice;
      const newQty = paper.pos.qty + addQty;
      paper.pos.avgPrice = (paper.pos.qty * paper.pos.avgPrice + addQty * rawPrice) / newQty;
      paper.pos.qty = newQty;
      if (opts.sl != null) paper.pos.sl = opts.sl;
      if (opts.tp != null) paper.pos.tp = opts.tp;
      paper.fills.push({
        id: paper.nextId++,
        side,
        action: opts.action || "ADD",
        price: rawPrice,
        qty: addQty,
        ts,
        iso,
        pnl: null,
      });
      updatePaperDrawdown(paperEquity(rawPrice).eq);
      return { kind: "add", side, price: rawPrice, notional: addNotional };
    }

    // Opposite side: reduce, close, or flip
    const orderQty = targetNotional / rawPrice;
    const prevQty = paper.pos.qty;
    if (orderQty < prevQty * 0.9999) {
      const trd = closePaperPosition(rawPrice, iso, ts, "Partial", "PARTIAL", orderQty / prevQty);
      return { kind: "partial", side, price: rawPrice, trade: trd };
    }
    const excessQty = Math.max(0, orderQty - prevQty);
    const willFlip = excessQty * rawPrice >= 1;
    const trd = closePaperPosition(rawPrice, iso, ts, willFlip ? "Reverse" : "Close", opts.closeAction || "CLOSE", 1);
    if (willFlip) {
      const after = paperEquity(rawPrice);
      const flipNotional = Math.min(excessQty * rawPrice, after.avail);
      if (flipNotional >= 1) {
        const flipQty = flipNotional / rawPrice;
        paper.pos = {
          side,
          qty: flipQty,
          avgPrice: rawPrice,
          entryTs: ts,
          entryIso: iso,
          sl: opts.sl ?? null,
          tp: opts.tp ?? null,
        };
        paper.fills.push({
          id: paper.nextId++,
          side,
          action: opts.action || "OPEN",
          price: rawPrice,
          qty: flipQty,
          ts,
          iso,
          pnl: null,
        });
      }
      updatePaperDrawdown(paperEquity(rawPrice).eq);
      return { kind: "flip", side, price: rawPrice, trade: trd };
    }
    return { kind: "close", side, price: rawPrice, trade: trd };
  }

  function parseOptionalDispRaw(inputEl) {
    if (!inputEl) return null;
    const raw = inputEl.value.trim();
    if (!raw) return null;
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) return NaN;
    return paperRawFromDisp(v);
  }

  function submitPaperOrder(side) {
    const meta = paperCurrentBarMeta();
    if (!meta) return;
    setPaperPickTarget(null);
    const pct = Math.max(1, Math.min(100, Number(ptPctIn ? ptPctIn.value : 25) || 25));
    const slRaw = parseOptionalDispRaw(ptSlIn);
    const tpRaw = parseOptionalDispRaw(ptTpIn);
    if (Number.isNaN(slRaw)) { showToast("Invalid Stop Loss price"); return; }
    if (Number.isNaN(tpRaw)) { showToast("Invalid Take Profit price"); return; }

    if (paperOrderType === "market") {
      const err = validatePaperSlTp(side, meta.rawMark, slRaw, tpRaw);
      if (err) { showToast(err); return; }
      const { eq } = paperEquity(meta.rawMark);
      const targetNotional = (pct / 100) * Math.max(0, eq);
      const res = executePaperFill(side, meta.rawMark, targetNotional, meta.iso, meta.ts, { sl: slRaw, tp: tpRaw });
      if (!res) return;
      if (ptSlIn) ptSlIn.value = "";
      if (ptTpIn) ptTpIn.value = "";
      const pTxt = fmtPrice(meta.dispMark);
      if (res.kind === "open") showToast(`${side === 1 ? "Long" : "Short"} opened @ ${pTxt} (${pct}%)`);
      else if (res.kind === "add") showToast(`Added to ${side === 1 ? "Long" : "Short"} @ ${pTxt}`);
      else if (res.kind === "partial" && res.trade) showToast(`Partial close @ ${pTxt} · ${fmtPaperUsd(res.trade.pnl, true)}`);
      else if (res.kind === "close" && res.trade) showToast(`Position closed @ ${pTxt} · ${fmtPaperUsd(res.trade.pnl, true)} (${fmtPctChange(res.trade.pnlPct)})`);
      else if (res.kind === "flip" && res.trade) showToast(`Reversed to ${side === 1 ? "Long" : "Short"} @ ${pTxt} · Closed ${fmtPaperUsd(res.trade.pnl, true)}`);
      renderPaperPanel(true);
      scheduleDraw();
      return;
    }

    // Limit or Stop pending order
    const entryRaw = parseOptionalDispRaw(ptPriceIn);
    if (entryRaw === null || Number.isNaN(entryRaw)) {
      showToast(`Enter a ${paperOrderType === "limit" ? "Limit" : "Stop"} price or click \u2316 to pick on chart`);
      if (ptPriceIn) ptPriceIn.focus();
      return;
    }
    if (paperOrderType === "limit") {
      if (side === 1 && entryRaw >= meta.rawMark) { showToast("Buy Limit must be below current price (use Market or Buy Stop)"); return; }
      if (side === -1 && entryRaw <= meta.rawMark) { showToast("Sell Limit must be above current price (use Market or Sell Stop)"); return; }
    } else {
      if (side === 1 && entryRaw <= meta.rawMark) { showToast("Buy Stop must be above current price (use Market or Buy Limit)"); return; }
      if (side === -1 && entryRaw >= meta.rawMark) { showToast("Sell Stop must be below current price (use Market or Sell Limit)"); return; }
    }
    const err = validatePaperSlTp(side, entryRaw, slRaw, tpRaw);
    if (err) { showToast(err); return; }
    paper.orders.push({
      id: paper.nextId++,
      side,
      kind: paperOrderType,
      price: entryRaw,
      pct,
      sl: slRaw,
      tp: tpRaw,
      createdTs: meta.ts,
      createdIso: meta.iso,
    });
    if (ptPriceIn) ptPriceIn.value = "";
    if (ptSlIn) ptSlIn.value = "";
    if (ptTpIn) ptTpIn.value = "";
    const kindLbl = paperOrderType === "limit" ? "Limit" : "Stop";
    showToast(`${side === 1 ? "Buy" : "Sell"} ${kindLbl} placed @ ${fmtPrice(paperDispPrice(entryRaw))} (${pct}%)`);
    renderPaperPanel();
    scheduleDraw();
  }

  function applyPaperPositionSlTp() {
    if (!paper.pos) return;
    const meta = paperCurrentBarMeta();
    if (!meta) return;
    const slRaw = parseOptionalDispRaw(ptPosSlIn);
    const tpRaw = parseOptionalDispRaw(ptPosTpIn);
    if (Number.isNaN(slRaw)) { showToast("Invalid Position SL price"); return; }
    if (Number.isNaN(tpRaw)) { showToast("Invalid Position TP price"); return; }
    const err = validatePaperSlTp(paper.pos.side, meta.rawMark, slRaw, tpRaw);
    if (err) { showToast(err); return; }
    paper.pos.sl = slRaw;
    paper.pos.tp = tpRaw;
    showToast(slRaw === null && tpRaw === null ? "Cleared Position SL/TP" : "Updated Position SL/TP");
    renderPaperPanel(true);
    scheduleDraw();
  }

  function reversePaperPosition() {
    if (!paper.pos) return;
    const meta = paperCurrentBarMeta();
    if (!meta) return;
    const newSide = -paper.pos.side;
    const prevNotional = paper.pos.qty * meta.rawMark;
    const trd = closePaperPosition(meta.rawMark, meta.iso, meta.ts, "Reverse", "CLOSE", 1);
    const { avail } = paperEquity(meta.rawMark);
    const openNotional = Math.min(prevNotional, avail);
    if (openNotional >= 1) {
      executePaperFill(newSide, meta.rawMark, openNotional, meta.iso, meta.ts, { silent: true });
    }
    if (trd) {
      showToast(`Reversed to ${newSide === 1 ? "Long" : "Short"} @ ${fmtPrice(meta.dispMark)} · Closed ${fmtPaperUsd(trd.pnl, true)}`);
    }
    renderPaperPanel(true);
    scheduleDraw();
  }

  function checkPaperPosSlTp(iso, ts, o, h, l, events, isSameBarEntry = false) {
    const pos = paper.pos;
    if (!pos || (pos.sl === null && pos.tp === null)) return;
    let trigger = null; // { kind: "SL"|"TP", price }
    if (pos.side === 1) {
      if (!isSameBarEntry && pos.sl !== null && o <= pos.sl) trigger = { kind: "SL", price: o };
      else if (!isSameBarEntry && pos.tp !== null && o >= pos.tp) trigger = { kind: "TP", price: o };
      else if (pos.sl !== null && l <= pos.sl) trigger = { kind: "SL", price: pos.sl };
      else if (!isSameBarEntry && pos.tp !== null && h >= pos.tp) trigger = { kind: "TP", price: pos.tp };
    } else {
      if (!isSameBarEntry && pos.sl !== null && o >= pos.sl) trigger = { kind: "SL", price: o };
      else if (!isSameBarEntry && pos.tp !== null && o <= pos.tp) trigger = { kind: "TP", price: o };
      else if (pos.sl !== null && h >= pos.sl) trigger = { kind: "SL", price: pos.sl };
      else if (!isSameBarEntry && pos.tp !== null && l <= pos.tp) trigger = { kind: "TP", price: pos.tp };
    }
    if (trigger) {
      const trd = closePaperPosition(trigger.price, iso, ts, trigger.kind, trigger.kind, 1);
      if (trd) {
        events.push(`${trigger.kind} filled @ ${fmtPrice(paperDispPrice(trigger.price))} · ${fmtPaperUsd(trd.pnl, true)} (${fmtPctChange(trd.pnlPct)})`);
      }
    }
  }

  function processPaperBar(iso, ts, o, h, l, c, events) {
    // 1. Check existing position SL/TP first
    checkPaperPosSlTp(iso, ts, o, h, l, events, false);

    // 2. Check pending Limit & Stop orders
    if (paper.orders.length > 0) {
      const remaining = [];
      for (const ord of paper.orders) {
        let fillPrice = null;
        if (ord.kind === "limit") {
          if (ord.side === 1 && l <= ord.price) fillPrice = o <= ord.price ? o : ord.price;
          else if (ord.side === -1 && h >= ord.price) fillPrice = o >= ord.price ? o : ord.price;
        } else {
          if (ord.side === 1 && h >= ord.price) fillPrice = o >= ord.price ? o : ord.price;
          else if (ord.side === -1 && l <= ord.price) fillPrice = o <= ord.price ? o : ord.price;
        }
        if (fillPrice === null) {
          remaining.push(ord);
          continue;
        }
        const { eq } = paperEquity(fillPrice);
        const notional = (ord.pct / 100) * Math.max(0, eq);
        const res = executePaperFill(ord.side, fillPrice, notional, iso, ts, {
          sl: ord.sl,
          tp: ord.tp,
          action: ord.kind === "limit" ? "LIMIT" : "STOP",
          silent: true,
        });
        if (res) {
          events.push(`${ord.side === 1 ? "Buy" : "Sell"} ${ord.kind === "limit" ? "Limit" : "Stop"} filled @ ${fmtPrice(paperDispPrice(fillPrice))}`);
          // Conservative same-bar SL protection after entry fill
          if (paper.pos && paper.pos.sl !== null && (res.kind === "open" || res.kind === "add" || res.kind === "flip")) {
            checkPaperPosSlTp(iso, ts, fillPrice, h, l, events, true);
          }
        }
      }
      paper.orders = remaining;
    }

    // 3. Update peak equity & max drawdown at bar close
    updatePaperDrawdown(paperEquity(c).eq);
  }

  function processPaperAdvance(prevCutoffTs, prevCutoffHourly, newCutoffTs, newCutoffHourly) {
    if (prevCutoffTs === null || newCutoffTs === null) return;
    if (!paper.pos && !paper.orders.length && paper.trades.length === 0) return;
    const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
    const events = [];

    if (newCutoffHourly && HOURLY.length > 0) {
      const prevEnd = prevCutoffHourly ? prevCutoffTs : (prevCutoffTs + DAY_SEC - 1);
      const stepTs = divTbl ? divTbl.stepTs : null;
      const stepFac = divTbl ? divTbl.stepFac : null;
      const stepLen = stepTs ? stepTs.length : 0;
      let lo = 0, hi = HOURLY.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (HOURLY[mid][0] <= prevEnd) lo = mid + 1; else hi = mid;
      }
      let si = 0;
      for (let i = lo; i < HOURLY.length; i++) {
        const r = HOURLY[i];
        if (r[0] > newCutoffTs) break;
        while (si < stepLen && r[0] >= stepTs[si]) si++;
        const f = si < stepLen ? stepFac[si] : 1;
        processPaperBar(isoFromTs(r[0]).slice(0, 10), r[0], r[1] * f, r[2] * f, r[3] * f, r[4] * f, events);
      }
    } else if (DAILY.length > 0) {
      const prevIso = isoFromTs(prevCutoffTs).slice(0, 10);
      const newIso = isoFromTs(newCutoffTs).slice(0, 10);
      const facs = divTbl && divTbl.factors.length === DAILY.length ? divTbl.factors : null;
      let lo = 0, hi = DAILY.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (DAILY[mid][0] <= prevIso) lo = mid + 1; else hi = mid;
      }
      for (let i = lo; i < DAILY.length; i++) {
        const r = DAILY[i];
        if (r[0] > newIso) break;
        const f = facs ? facs[i] : 1;
        processPaperBar(r[0], tsFromDateIso(r[0]), r[1] * f, r[2] * f, r[3] * f, r[4] * f, events);
      }
    }

    if (events.length) {
      showToast(events.length === 1 ? events[0] : `${events[0]} (+${events.length - 1} more)`);
    }
  }

  function renderPaperPanel(forceSyncInputs = false) {
    if (!ptEqEl) return;
    const meta = paperCurrentBarMeta();
    const rawMark = meta ? meta.rawMark : NaN;
    const dispMark = meta ? meta.dispMark : NaN;
    const { eq, unrl, usedMargin, avail } = paperEquity(rawMark);
    const totalPnlPct = paper.startBalance > 0 ? ((eq - paper.startBalance) / paper.startBalance) * 100 : 0;

    if (ptStartBalIn && (forceSyncInputs || document.activeElement !== ptStartBalIn)) {
      ptStartBalIn.value = String(Math.round(paper.startBalance));
    }

    ptEqEl.textContent = fmtPaperUsd(eq, false);
    ptEqPctEl.textContent = fmtPctChange(totalPnlPct);
    ptEqPctEl.className = "pt-stat-sub " + (totalPnlPct > 1e-6 ? "pt-up" : totalPnlPct < -1e-6 ? "pt-down" : "");
    ptAvailEl.textContent = fmtPaperUsd(avail, false);
    ptUsedEl.textContent = `Used ${fmtPaperUsdShort(usedMargin)}`;
    ptUnrlEl.textContent = fmtPaperUsd(unrl, true);
    ptUnrlEl.className = "pt-stat-v " + (unrl > 1e-6 ? "pt-up" : unrl < -1e-6 ? "pt-down" : "");
    ptRealEl.textContent = fmtPaperUsd(paper.realizedPnl, true);
    ptRealEl.className = "pt-stat-v " + (paper.realizedPnl > 1e-6 ? "pt-up" : paper.realizedPnl < -1e-6 ? "pt-down" : "");

    // Order ticket
    const pct = Math.max(1, Math.min(100, Number(ptPctIn ? ptPctIn.value : 25) || 25));
    if (ptSizeChipsEl) {
      ptSizeChipsEl.querySelectorAll(".pt-chip").forEach((b) => b.classList.toggle("active", Number(b.dataset.pct) === pct));
    }
    const estUsd = (pct / 100) * Math.max(0, eq);
    if (ptEstUsdEl) ptEstUsdEl.textContent = fmtPaperUsdShort(estUsd);
    if (ptMarkLbl) ptMarkLbl.textContent = Number.isFinite(dispMark) ? `Mark ${fmtPrice(dispMark)}` : "Mark \u2014";

    const disabled = !meta;
    if (ptBuyBtn) ptBuyBtn.disabled = disabled;
    if (ptSellBtn) ptSellBtn.disabled = disabled;
    const typedPx = ptPriceIn && ptPriceIn.value.trim() ? Number(ptPriceIn.value) : NaN;
    if (paperOrderType === "market") {
      if (ptBuyLbl) ptBuyLbl.textContent = "Buy / Long";
      if (ptSellLbl) ptSellLbl.textContent = "Sell / Short";
      const pxTxt = Number.isFinite(dispMark) ? `@ ${fmtPrice(dispMark)}` : "\u2014";
      if (ptBuyPx) ptBuyPx.textContent = pxTxt;
      if (ptSellPx) ptSellPx.textContent = pxTxt;
    } else {
      const kLbl = paperOrderType === "limit" ? "Limit" : "Stop";
      if (ptBuyLbl) ptBuyLbl.textContent = `Buy ${kLbl}`;
      if (ptSellLbl) ptSellLbl.textContent = `Sell ${kLbl}`;
      const pxTxt = Number.isFinite(typedPx) && typedPx > 0 ? `@ ${fmtPrice(typedPx)}` : "Enter price";
      if (ptBuyPx) ptBuyPx.textContent = pxTxt;
      if (ptSellPx) ptSellPx.textContent = pxTxt;
    }

    // Active position card
    const pos = paper.pos;
    if (ptPosCard) ptPosCard.hidden = !pos;
    if (pos) {
      const isLong = pos.side === 1;
      const dispAvg = paperDispPrice(pos.avgPrice);
      const dispQ = paperDispQty(pos.qty);
      const posVal = Number.isFinite(rawMark) ? pos.qty * rawMark : pos.qty * pos.avgPrice;
      const posPct = pos.avgPrice > 0 && Number.isFinite(rawMark) ? pos.side * (rawMark / pos.avgPrice - 1) * 100 : 0;
      ptPosBadge.textContent = isLong ? "LONG" : "SHORT";
      ptPosBadge.className = "pt-badge " + (isLong ? "long" : "short");
      ptPosQty.textContent = fmtPaperQty(dispQ);
      ptPosPnl.textContent = `${fmtPaperUsd(unrl, true)} (${fmtPctChange(posPct)})`;
      ptPosPnl.className = unrl > 1e-6 ? "pt-up" : unrl < -1e-6 ? "pt-down" : "";
      ptPosAvg.textContent = `Avg ${fmtPrice(dispAvg)}`;
      ptPosVal.textContent = `Val ${fmtPaperUsdShort(posVal)}`;
      if (ptPosSlIn && (forceSyncInputs || document.activeElement !== ptPosSlIn)) {
        ptPosSlIn.value = pos.sl !== null ? paperNumStr(paperDispPrice(pos.sl)) : "";
      }
      if (ptPosTpIn && (forceSyncInputs || document.activeElement !== ptPosTpIn)) {
        ptPosTpIn.value = pos.tp !== null ? paperNumStr(paperDispPrice(pos.tp)) : "";
      }
    }

    // Pending orders
    if (ptOrdersCard) ptOrdersCard.hidden = paper.orders.length === 0;
    if (ptOrdersTitle) ptOrdersTitle.textContent = `Pending Orders (${paper.orders.length})`;
    if (ptOrdersList) {
      ptOrdersList.textContent = "";
      for (const ord of paper.orders) {
        const row = document.createElement("div");
        row.className = "pt-ord-row";
        const top = document.createElement("div");
        top.className = "pt-ord-top";
        const left = document.createElement("span");
        left.className = ord.side === 1 ? "pt-up" : "pt-down";
        left.textContent = `${ord.side === 1 ? "BUY" : "SELL"} ${ord.kind === "limit" ? "LMT" : "STP"} @ ${fmtPrice(paperDispPrice(ord.price))}`;
        const xBtn = document.createElement("button");
        xBtn.type = "button";
        xBtn.className = "pt-x-btn";
        xBtn.title = "Cancel order";
        xBtn.textContent = "\u00d7";
        xBtn.addEventListener("click", () => {
          paper.orders = paper.orders.filter((o) => o.id !== ord.id);
          renderPaperPanel();
          scheduleDraw();
        });
        top.append(left, xBtn);

        const sub = document.createElement("div");
        sub.className = "pt-ord-sub";
        const tags = [`${ord.pct}%`];
        if (ord.sl !== null) tags.push(`SL ${fmtPrice(paperDispPrice(ord.sl))}`);
        if (ord.tp !== null) tags.push(`TP ${fmtPrice(paperDispPrice(ord.tp))}`);
        const subL = document.createElement("span");
        subL.textContent = tags.join(" \u00b7 ");
        const subR = document.createElement("span");
        subR.textContent = paperFmtDate(ord.createdIso, ord.createdTs);
        sub.append(subL, subR);
        row.append(top, sub);
        ptOrdersList.appendChild(row);
      }
    }

    // Performance stats + trade history
    const trds = paper.trades;
    if (ptHistTitle) ptHistTitle.textContent = `Trade History (${trds.length})`;
    if (ptPerfEl) {
      ptPerfEl.textContent = "";
      let wins = 0, grossWin = 0, grossLoss = 0;
      for (const t of trds) {
        if (t.pnl > 1e-6) { wins++; grossWin += t.pnl; }
        else if (t.pnl < -1e-6) { grossLoss += Math.abs(t.pnl); }
      }
      const winRate = trds.length ? `${((wins / trds.length) * 100).toFixed(0)}% (${wins}/${trds.length})` : "\u2014";
      const pf = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : (grossWin > 0 ? "\u221e" : "\u2014");
      const dd = paper.maxDdPct > 0.005 ? `\u2212${paper.maxDdPct.toFixed(2)}%` : "0.00%";
      const items = [["Win", winRate], ["PF", pf], ["Max DD", dd]];
      for (const [k, v] of items) {
        const sp = document.createElement("span");
        sp.textContent = `${k} `;
        const st = document.createElement("strong");
        st.textContent = v;
        sp.appendChild(st);
        ptPerfEl.appendChild(sp);
      }
    }
    if (ptHistList) {
      ptHistList.textContent = "";
      if (!trds.length) {
        const empty = document.createElement("div");
        empty.className = "pt-empty";
        empty.textContent = "No closed trades yet. Place an order and step forward.";
        ptHistList.appendChild(empty);
      } else {
        for (let i = trds.length - 1; i >= 0; i--) {
          const t = trds[i];
          const row = document.createElement("div");
          row.className = "pt-trd-row";
          const top = document.createElement("div");
          top.className = "pt-trd-top";
          const left = document.createElement("span");
          left.textContent = `#${i + 1} ${t.side === 1 ? "LONG" : "SHORT"} [${t.reason}]`;
          const right = document.createElement("span");
          right.className = t.pnl > 1e-6 ? "pt-up" : t.pnl < -1e-6 ? "pt-down" : "";
          right.textContent = `${fmtPaperUsd(t.pnl, true)} (${fmtPctChange(t.pnlPct)})`;
          top.append(left, right);

          const sub = document.createElement("div");
          sub.className = "pt-trd-sub";
          const sL = document.createElement("span");
          sL.textContent = `${fmtPrice(paperDispPrice(t.entryPrice))} \u2192 ${fmtPrice(paperDispPrice(t.exitPrice))}`;
          const sR = document.createElement("span");
          sR.textContent = `${paperFmtDate(t.entryIso, t.entryTs)} \u2192 ${paperFmtDate(t.exitIso, t.exitTs)}`;
          sub.append(sL, sR);
          row.append(top, sub);
          ptHistList.appendChild(row);
        }
      }
    }
  }

  _drawPaperOverlay = (L, idxToX, priceToY, i0, i1) => {
    const pos = paper.pos;
    const hasLines = Boolean(pos) || paper.orders.length > 0;
    const hasFills = paper.fills.length > 0;
    if (!hasLines && !hasFills) return;

    const drawHLevel = (dispP, color, dash, axisText, lineW = 1.25) => {
      const y = Math.floor(priceToY(dispP)) + 0.5;
      if (y < L.priceTop || y > L.priceBottom) return;
      ctx.save();
      ctx.setLineDash(dash);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(L.plotW, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `10px ${COLORS.mono}`;
      ctx.textAlign = "center";
      drawPill(L.axisX + 2, y - 8, RIGHT_AXIS_W - 4, 16, axisText || fmtPrice(dispP), color, "#ffffff");
      ctx.restore();
    };

    const meta = paperCurrentBarMeta();
    const rawMark = meta ? meta.rawMark : NaN;

    // 1. Pending order lines
    for (const ord of paper.orders) {
      const dispP = paperDispPrice(ord.price);
      const col = ord.side === 1 ? "#0284c7" : "#d97706";
      drawHLevel(dispP, col, [3, 3], fmtPrice(dispP), 1.15);
    }

    // 2. Active position entry + SL + TP lines
    if (pos) {
      const dispAvg = paperDispPrice(pos.avgPrice);
      const unrl = Number.isFinite(rawMark) ? pos.side * (rawMark - pos.avgPrice) * pos.qty : 0;
      const posCol = unrl >= 0 ? "#089981" : "#d92d20";
      drawHLevel(dispAvg, posCol, [], fmtPrice(dispAvg), 1.5);

      if (pos.sl !== null) {
        const dispSl = paperDispPrice(pos.sl);
        drawHLevel(dispSl, "#d92d20", [5, 4], `SL ${fmtPrice(dispSl)}`, 1.2);
      }
      if (pos.tp !== null) {
        const dispTp = paperDispPrice(pos.tp);
        drawHLevel(dispTp, "#089981", [5, 4], `TP ${fmtPrice(dispTp)}`, 1.2);
      }
    }

    // 3. Execution markers on visible candles (1D timeframe only)
    if (hasFills && REAL_N > 0 && timeframe === "1D") {
      const hourlyTf = isHourly(timeframe);
      const tfSec = hourlyTf ? TF_META[timeframe].hours * HOUR_SEC : DAY_SEC;
      const stackUp = new Map();
      const stackDn = new Map();
      const visEnd = Math.min(i1, REAL_N - 1);

      const findBarIdxForFill = (f) => {
        for (let k = i0; k <= visEnd; k++) {
          const b = DATA[k];
          if (hourlyTf) {
            const bStart = b[8];
            const bEnd = (k + 1 < REAL_N ? DATA[k + 1][8] - 1 : bStart + tfSec - 1);
            if (f.ts >= bStart && f.ts <= bEnd) return k;
          } else {
            const sIso = typeof b[6] === "string" && b[6].length >= 10 ? b[6] : b[0];
            const eIso = typeof b[7] === "string" && b[7].length >= 10 ? b[7] : sIso;
            if (f.iso >= sIso && f.iso <= eIso) return k;
          }
        }
        return -1;
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, L.priceTop, L.plotW, L.priceBottom - L.priceTop);
      ctx.clip();
      for (const f of paper.fills) {
        const idx = findBarIdxForFill(f);
        if (idx < 0) continue;
        const cx = idxToX(idx);
        if (cx < -16 || cx > L.plotW + 16) continue;
        const b = DATA[idx];
        const isBuy = f.side === 1;
        const map = isBuy ? stackUp : stackDn;
        const st = map.get(idx) || 0;
        map.set(idx, st + 1);
        const r = 5.2;
        const anchorY = isBuy ? priceToY(b[3]) : priceToY(b[2]);
        const cy = isBuy
          ? Math.min(L.priceBottom - r - 12, anchorY + 11 + st * 14)
          : Math.max(L.priceTop + r + 14, anchorY - 11 - st * 14);
        const col = f.action === "SL" ? "#d92d20" : f.action === "TP" ? "#089981" : (isBuy ? "#089981" : "#d92d20");

        ctx.beginPath();
        if (isBuy) {
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx - r * 0.9, cy + r * 0.78);
          ctx.lineTo(cx + r * 0.9, cy + r * 0.78);
        } else {
          ctx.moveTo(cx, cy + r);
          ctx.lineTo(cx - r * 0.9, cy - r * 0.78);
          ctx.lineTo(cx + r * 0.9, cy - r * 0.78);
        }
        ctx.closePath();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.fill();

        const tag = f.action === "SL" ? "SL" : f.action === "TP" ? "TP" : f.action === "CLOSE" ? "\u00d7" : f.action === "PARTIAL" ? "\u00bd" : (isBuy ? "B" : "S");
        ctx.font = `bold 9px ${COLORS.mono}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = col;
        ctx.fillText(tag, cx, isBuy ? cy + r + 6 : cy - r - 6);
      }
      ctx.restore();
    }
  };

  // Paper Trading DOM event listeners
  if (ptOrdTypeEl) {
    ptOrdTypeEl.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => setPaperOrderType(b.dataset.ot));
    });
  }
  if (ptSizeChipsEl) {
    ptSizeChipsEl.querySelectorAll(".pt-chip").forEach((b) => {
      b.addEventListener("click", () => {
        if (ptPctIn) ptPctIn.value = b.dataset.pct;
        renderPaperPanel();
      });
    });
  }
  if (ptPctIn) ptPctIn.addEventListener("input", () => renderPaperPanel());
  if (ptPriceIn) ptPriceIn.addEventListener("input", () => renderPaperPanel());
  if (ptStartBalIn) {
    ptStartBalIn.addEventListener("change", () => {
      const v = Number(ptStartBalIn.value);
      if (!Number.isFinite(v) || v < 100) {
        ptStartBalIn.value = String(Math.round(paper.startBalance));
        return;
      }
      paperStartBalance = v;
      if (!paper.pos && !paper.orders.length && !paper.trades.length) {
        paper = createFreshPaperState(v);
        renderPaperPanel(true);
      } else {
        showToast(`Next session / Reset will start at ${fmtPaperUsdShort(v)}`);
      }
    });
  }
  if (ptResetBtn) {
    ptResetBtn.addEventListener("click", () => {
      const v = Number(ptStartBalIn ? ptStartBalIn.value : paperStartBalance);
      resetPaperSession(Number.isFinite(v) && v >= 100 ? v : paperStartBalance, true);
    });
  }
  for (const b of ptPickBtns) {
    b.addEventListener("click", () => {
      if (!replayActive || replayLoading) return;
      setPaperPickTarget(b.dataset.ptpick);
    });
  }
  if (ptBuyBtn) ptBuyBtn.addEventListener("click", () => submitPaperOrder(1));
  if (ptSellBtn) ptSellBtn.addEventListener("click", () => submitPaperOrder(-1));
  if (ptPosSlTpBtn) ptPosSlTpBtn.addEventListener("click", applyPaperPositionSlTp);
  for (const inp of [ptPosSlIn, ptPosTpIn]) {
    if (inp) inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyPaperPositionSlTp(); } });
  }
  if (ptClose50Btn) {
    ptClose50Btn.addEventListener("click", () => {
      const meta = paperCurrentBarMeta();
      if (!meta || !paper.pos) return;
      const trd = closePaperPosition(meta.rawMark, meta.iso, meta.ts, "Partial", "PARTIAL", 0.5);
      if (trd) showToast(`Closed 50% @ ${fmtPrice(meta.dispMark)} · ${fmtPaperUsd(trd.pnl, true)}`);
      renderPaperPanel(true);
      scheduleDraw();
    });
  }
  if (ptCloseBtn) {
    ptCloseBtn.addEventListener("click", () => {
      const meta = paperCurrentBarMeta();
      if (!meta || !paper.pos) return;
      const trd = closePaperPosition(meta.rawMark, meta.iso, meta.ts, "Close", "CLOSE", 1);
      if (trd) showToast(`Closed position @ ${fmtPrice(meta.dispMark)} · ${fmtPaperUsd(trd.pnl, true)} (${fmtPctChange(trd.pnlPct)})`);
      renderPaperPanel(true);
      scheduleDraw();
    });
  }
  if (ptRevBtn) ptRevBtn.addEventListener("click", reversePaperPosition);
  if (ptCancelAllBtn) {
    ptCancelAllBtn.addEventListener("click", () => {
      if (!paper.orders.length) return;
      openConfirmModal({
        title: "Cancel all pending orders?",
        message: `Remove all ${paper.orders.length} pending paper order${paper.orders.length > 1 ? "s" : ""}?`,
        okLabel: "Cancel Orders",
        onConfirm: () => {
          paper.orders = [];
          renderPaperPanel();
          scheduleDraw();
          showToast("Cancelled all pending orders");
        },
      });
    });
  }

  // Right-click context menu
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (N === 0 || !lastDrawCtx) return;
    closeAllPopovers();
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const p = lastDrawCtx.yToPrice(y);
    const inPrice = y >= lastDrawCtx.L.priceTop && y <= lastDrawCtx.L.priceBottom;
    let hitDraw = null;
    if (!drawHidden && x <= lastDrawCtx.L.plotW) {
      for (let i = curDrawings().length - 1; i >= 0; i--) {
        if (isDrawingVisibleOn(curDrawings()[i]) && hitTestDrawing(curDrawings()[i], x, y, lastDrawCtx)) { hitDraw = curDrawings()[i]; break; }
      }
    }
    ctxMenu.innerHTML = "";
    const addItem = (label, fn, danger = false) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "pop-item";
      if (danger) b.style.color = "var(--down)";
      b.textContent = label;
      b.addEventListener("click", () => { ctxMenu.hidden = true; fn(); });
      ctxMenu.appendChild(b);
    };
    const addSep = () => { const s = document.createElement("div"); s.className = "pop-sep"; ctxMenu.appendChild(s); };
    if (inPrice && Number.isFinite(p) && p > 0) {
      const pTxt = fmtPriceFull(p);
      addItem(`Add horizontal line at ${pTxt}`, () => {
        pushUndo();
        const d = { id: newDrawId(), type: "hline", p1: { ts: idxToTs(Math.max(0, hoverIdx || 0)), price: p }, color: drawColor, width: drawWidth, style: drawStyle };
        curDrawings().push(d); selectedDrawId = d.id; saveDrawings(); syncDrawBar(); scheduleDraw();
      });
      if (!IS_EMBED && !replayBlind) {
        addItem(`Add alert at ${pTxt}`, () => {
          openSidePanel("al", false);
          alPriceIn.value = String(Number(p.toPrecision(8)));
          alPriceIn.focus();
        });
      }
      if (!IS_EMBED && replayActive && !replayLoading) {
        const meta = paperCurrentBarMeta();
        if (meta) {
          const pRaw = paperRawFromDisp(p);
          const isBelow = pRaw < meta.rawMark;
          addItem(`Paper: ${isBelow ? "Buy Limit" : "Buy Stop"} at ${pTxt}`, () => {
            openPaperPanelForReplay(true);
            setPaperOrderType(isBelow ? "limit" : "stop");
            if (ptPriceIn) ptPriceIn.value = paperNumStr(p);
            renderPaperPanel();
            if (ptPriceIn) ptPriceIn.focus();
          });
          addItem(`Paper: ${isBelow ? "Sell Stop" : "Sell Limit"} at ${pTxt}`, () => {
            openPaperPanelForReplay(true);
            setPaperOrderType(isBelow ? "stop" : "limit");
            if (ptPriceIn) ptPriceIn.value = paperNumStr(p);
            renderPaperPanel();
            if (ptPriceIn) ptPriceIn.focus();
          });
          if (paper.pos) {
            const isSlDir = (paper.pos.side === 1 && pRaw < meta.rawMark) || (paper.pos.side === -1 && pRaw > meta.rawMark);
            addItem(`Paper: Set Position ${isSlDir ? "SL" : "TP"} at ${pTxt}`, () => {
              if (isSlDir) { if (ptPosSlIn) ptPosSlIn.value = paperNumStr(p); }
              else { if (ptPosTpIn) ptPosTpIn.value = paperNumStr(p); }
              applyPaperPositionSlTp();
            });
          }
        }
      }
      addItem(`Copy price (${pTxt})`, () => {
        if (navigator.clipboard) navigator.clipboard.writeText(pTxt).then(() => showToast(`Copied ${pTxt}`)).catch(() => {});
      });
      addSep();
    }
    if (hitDraw) {
      if (hitDraw.type === "note") {
        addItem("Edit note\u2026", () => {
          openNoteEditor(hitDraw, false);
        });
      } else {
        addItem("Visibility on timeframes\u2026", () => {
          selectedDrawId = hitDraw.id;
          syncDrawBar();
          openDrawVisPop();
        });
      }
      if (!drawLocked) {
        addItem("Delete drawing", () => {
          requestDeleteDrawing(hitDraw);
        }, true);
      }
      addSep();
    }
    if (!IS_EMBED) {
      if (replayBlind) {
        addItem("Reveal hidden symbol", () => revealBlindReplay());
      } else {
        const inWl = watchlist.some((x) => wlItemMatches(x, activeSymbol.id));
        const wlTarget = watchlists.length > 1 ? `"${activeWatchlist().name}"` : "watchlist";
        addItem(inWl ? `Remove ${activeSymbol.label} from ${wlTarget}` : `Add ${activeSymbol.label} to ${wlTarget}`, () => {
          toggleSymbolInWatchlist(activeSymbol.id);
        });
        addItem(`Open ${activeSymbol.label} in new tab`, () => {
          const base = window.location.href.split("#")[0].split("?")[0];
          window.open(`${base}#${encodeURIComponent(urlTokenForSymbol(activeSymbol)).replace(/%3A/gi, ":")}`, "_blank");
        });
      }
      addSep();
    }
    addItem("Reset price scale (Auto)", () => { autoScale = true; syncButtons(); scheduleDraw(); });
    addItem("Reset chart view", () => { userZoomBars = null; autoScale = true; syncButtons(); showLastBars(TF_META[timeframe].defaultBars); });
    ctxMenu.hidden = false;
    const mw = ctxMenu.offsetWidth || 200, mh = ctxMenu.offsetHeight || 200;
    ctxMenu.style.left = `${Math.min(window.innerWidth - mw - 6, e.clientX)}px`;
    ctxMenu.style.top = `${Math.min(window.innerHeight - mh - 6, e.clientY)}px`;
  });

  _onSymbolChangedTv = (sym, phase = "before") => {
    if (phase === "after") {
      if (!sidePanel.hidden) { renderWatchlist(); updateStatsBox(); renderNoteList(); }
      else updateNoteTabCount();
      return;
    }
    if (!replaySwitchingSym && (replayActive || replayPicking || replayLoading || replayBlind)) {
      replayRandGen++;
      stopReplayTimer(); replayActive = false; replayPicking = false; replayLoading = false; replayCutoffTs = null; replayCutoffHourly = false;
      setReplayBarVisible(false); rpBadgeEl.hidden = true; replayBtn.classList.remove("active");
      teardownPaperForExit();
      clearBlindReplayState(false);
      syncReplayBtns();
    }
    closeNotePopover(true);
    selectedDrawId = null; draftDraw = null; measureState = null;
    syncUndoBtns(); syncDrawBar();
    if (alPriceIn) alPriceIn.value = "";
  };

  const SYNCED_LS_KEYS = [
    "tv.watchlists", "tv.drawings", "tv.alerts", "tv.alertMuted",
    "tv.maPeriods", "tv.showMa", "tv.maEnabled", "tv.showMacd",
    "tv.ind", "tv.chartType", "tv.proj", "tv.paneFracs",
    "tv.drawPrefs", "tv.scaleMode", "tv.signalMode",
    "tv.wlFontSize", "tv.wlDetails", "tv.showAlerts", "tv.adjDiv", "tv.noteList",
  ];
  function snapshotLsKeys() {
    for (const k of SYNCED_LS_KEYS) lastSeenLsRaw.set(k, readLsRaw(k));
  }
  function applyExternalStorageKey(key) {
    switch (key) {
      case "tv.watchlists":
        syncWatchlistsFromStorage();
        break;
      case "tv.drawings":
        if (!editingTextDraw && !editingNoteDraw && dragMode !== "draw_handle" && dragMode !== "draw_move") {
          const raw = lsGet("tv.drawings", {});
          drawingsBySym = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
          if (selectedDrawId && !curDrawings().some((d) => d.id === selectedDrawId)) selectedDrawId = null;
          syncNoteAfterMutation();
          syncDrawBar();
          renderNoteList();
          scheduleDraw();
        }
        break;
      case "tv.alerts": {
        const raw = lsGet("tv.alerts", []);
        alerts = Array.isArray(raw) ? raw : [];
        renderAlerts();
        scheduleDraw();
        break;
      }
      case "tv.alertMuted":
        alertMuted = Boolean(lsGet("tv.alertMuted", false));
        syncMuteBtn();
        break;
      case "tv.maPeriods":
        reloadMaPeriodsFromStorage();
        recomputeMas();
        if (maRowsEl) { populateMaTfSelect(); syncMaPopUi(true); }
        syncButtons();
        scheduleDraw();
        break;
      case "tv.showMa":
        showMa = lsGet("tv.showMa", true) !== false;
        syncButtons();
        scheduleDraw();
        break;
      case "tv.maEnabled":
        loadMaEnabledFromStorage();
        syncButtons();
        scheduleDraw();
        break;
      case "tv.showMacd":
        showMacd = lsGet("tv.showMacd", true) !== false;
        syncButtons();
        scheduleDraw();
        break;
      case "tv.ind":
        Object.assign(ind, DEFAULT_IND, lsGet("tv.ind", {}));
        recomputeExtraIndicators();
        syncFxUi();
        scheduleDraw();
        break;
      case "tv.chartType": {
        const v = lsGet("tv.chartType", "hollow");
        chartType = ["hollow", "candles", "ha", "bars", "line", "area", "baseline"].includes(v) ? v : "hollow";
        syncChartTypeUi();
        recomputeExtraIndicators();
        scheduleDraw();
        break;
      }
      case "tv.proj": {
        const pEn = projEnabled, pCnt = projCount, pTgt = projTarget, pLeg = projLegacyPct, pWv = projWave, pWp = projWavePts, pTf = projBaseTf;
        loadProjFromStorage(activeSymbol ? activeSymbol.id : DEFAULT_SYMBOL);
        if (pEn !== projEnabled || pCnt !== projCount || pTgt !== projTarget || pLeg !== projLegacyPct || pWv !== projWave || !projWavePtsEqual(pWp, projWavePts) || pTf !== projBaseTf) {
          syncProjUi(true);
          if (REAL_N > 0) rebuildTimeframe();
          scheduleDraw();
        }
        break;
      }
      case "tv.paneFracs":
        if (dragMode !== "divider") {
          paneFracs = Object.assign({}, DEFAULT_PANE_FRACS, lsGet("tv.paneFracs", {}));
          scheduleDraw();
        }
        break;
      case "tv.drawPrefs":
        loadDrawPrefsFromStorage();
        syncDrawPrefsUi();
        syncDrawBar();
        scheduleDraw();
        break;
      case "tv.scaleMode":
        if (compareList.length === 0) setScale(loadSavedScaleMode(), false);
        break;
      case "tv.signalMode":
        signalMode = loadSavedSignalMode();
        recomputeSignals();
        syncButtons();
        scheduleDraw();
        break;
      case "tv.wlFontSize": {
        const v = Number(lsGet("tv.wlFontSize", WL_FONT_DEFAULT));
        wlFontSize = Number.isFinite(v) ? Math.max(WL_FONT_MIN, Math.min(WL_FONT_MAX, Math.round(v))) : WL_FONT_DEFAULT;
        applyWlFontSize(false);
        break;
      }
      case "tv.wlDetails":
        showWlDetails = lsGet("tv.wlDetails", true) !== false;
        applyWlDetailsVis(false);
        break;
      case "tv.showAlerts":
        showAlertsTab = lsGet("tv.showAlerts", false) === true;
        applyAlertsTabVis(false);
        if (wlPop && !wlPop.hidden && !wlMenuMode) {
          const chk = document.getElementById("wl-show-alerts-chk");
          if (chk) chk.checked = showAlertsTab;
        }
        break;
      case "tv.adjDiv": {
        const next = lsGet("tv.adjDiv", true) !== false;
        if (next !== adjDiv) {
          adjDiv = next;
          applyAdjDivState();
        } else {
          syncAdjBtn();
        }
        break;
      }
      case "tv.noteList": {
        const saved = lsGet("tv.noteList", null);
        nlSymFilter = saved && typeof saved.sym === "string" ? saved.sym : "";
        nlTfFilter = saved && typeof saved.tf === "string" ? saved.tf : "";
        nlSortDir = saved && saved.sort === "asc" ? "asc" : "desc";
        renderNoteList();
        break;
      }
    }
  }
  let serverPollInFlight = false;
  async function pollServerStateIfChanged() {
    if (!serverSyncEnabled || IS_EMBED || serverPollInFlight) return;
    if (serverDirtyKeys.size) {
      requeueDirtyKeysFromStorage();
      await flushServerQueue();
      return;
    }
    if (serverFlushInFlight || hasPendingServerWork()) return;
    serverPollInFlight = true;
    try {
      const resp = await fetch(`/api/state?since=${serverStateRev}`, { cache: "no-store" });
      if (resp.status === 304) {
        if (serverSyncStatus !== "ok") { serverSyncStatus = "ok"; syncServerStatusUi(); }
        return;
      }
      if (!resp.ok) return;
      const data = await resp.json();
      if (serverSyncStatus !== "ok") { serverSyncStatus = "ok"; syncServerStatusUi(); }
      if (!data || !Number.isFinite(Number(data.rev)) || Number(data.rev) === serverStateRev) return;
      if (serverFlushInFlight || hasPendingServerWork() || serverDirtyKeys.size) return;
      serverStateRev = Number(data.rev);
      if (data.exists && data.state && typeof data.state === "object") {
        for (const k of SERVER_PERSISTED_KEYS) {
          try {
            if (Object.prototype.hasOwnProperty.call(data.state, k)) {
              window.localStorage.setItem(k, JSON.stringify(data.state[k]));
            }
          } catch (_) {}
        }
        reconcileStorageKeys();
      }
    } catch (_) {
    } finally {
      serverPollInFlight = false;
    }
  }

  function buildPersistedStatePayload() {
    const state = {};
    let count = 0;
    for (const k of SERVER_PERSISTED_KEYS) {
      const raw = readLsRaw(k);
      if (raw !== null) {
        try { state[k] = JSON.parse(raw); count++; } catch (_) {}
      }
    }
    if (!Object.prototype.hasOwnProperty.call(state, "tv.watchlists") && Array.isArray(watchlists) && watchlists.length) {
      state["tv.watchlists"] = { activeId: activeWlId, lists: watchlists };
      count++;
    }
    return { payload: { version: 1, updatedMs: Date.now(), state }, count };
  }

  function exportSettingsJson() {
    const { payload, count } = buildPersistedStatePayload();
    const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "user_state.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${count} setting${count === 1 ? "" : "s"} to user_state.json`);
  }

  function applyImportedSettingsObj(rawObj, opts = null) {
    if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return 0;
    const src = rawObj.state && typeof rawObj.state === "object" && !Array.isArray(rawObj.state) ? rawObj.state : rawObj;
    const imported = {};
    for (const [k, rawVal] of Object.entries(src)) {
      if (!SERVER_PERSISTED_KEYS.has(k)) continue;
      let val = rawVal;
      if (typeof val === "string") {
        try { val = JSON.parse(val); } catch (_) {}
      }
      imported[k] = val;
    }
    const keys = Object.keys(imported);
    if (!keys.length) return 0;
    const skipFileSave = Boolean(opts && opts.skipFileSave);
    const hadSidePanel = Object.prototype.hasOwnProperty.call(imported, "tv.sidePanel");
    const savedSidePanel = hadSidePanel ? imported["tv.sidePanel"] : null;
    if (Object.prototype.hasOwnProperty.call(imported, "tv.watchlists")) activeWlId = "";
    for (const k of keys) {
      lsSet(k, imported[k], { skipServer: true, skipFileSave: true });
      if (k !== "tv.sidePanel") applyExternalStorageKey(k);
      if (serverSyncEnabled) {
        if (serverPendingMerge) delete serverPendingMerge[k];
        if (serverPendingUnset) delete serverPendingUnset[k];
        (serverPendingPatch ||= {})[k] = imported[k];
        serverDirtyKeys.add(k);
      }
    }
    if (hadSidePanel && !IS_EMBED && sidePanel && savedSidePanel && typeof savedSidePanel === "object") {
      if (savedSidePanel.open) openSidePanel(normalizeSideTab(savedSidePanel.tab), false);
      else closeSidePanel();
    }
    if (serverSyncEnabled) flushServerQueue();
    if (!skipFileSave) scheduleLinkedFileSave(true);
    return keys.length;
  }

  function scheduleLinkedFileSave(immediate = false) {
    if (serverSyncEnabled || IS_EMBED) return;
    if (linkedFileHandle && (linkedFileStatus === "prompt" || linkedFileStatus === "err")) {
      linkedFileDirtyBeforeReconnect = true;
      return;
    }
    if (!linkedFileHandle || linkedFileStatus !== "ok") return;
    linkedFilePending = true;
    clearTimeout(linkedFileTimer);
    linkedFileTimer = setTimeout(() => {
      linkedFileTimer = null;
      flushLinkedFileSave(false);
    }, immediate ? 0 : 120);
  }

  async function flushLinkedFileSave(force = false) {
    clearTimeout(linkedFileTimer);
    linkedFileTimer = null;
    if (serverSyncEnabled || IS_EMBED || !linkedFileHandle) return false;
    if (!force && (linkedFileStatus !== "ok" || !linkedFilePending)) return false;
    if (linkedFileInFlight) { linkedFilePending = true; return false; }
    linkedFilePending = false;
    linkedFileInFlight = true;
    try {
      const { payload } = buildPersistedStatePayload();
      const stateJson = JSON.stringify(payload.state);
      if (!force && stateJson === linkedFileLastSavedStateJson) {
        return true;
      }
      const text = JSON.stringify(payload, null, 2) + "\n";
      const writable = await linkedFileHandle.createWritable();
      await writable.write(text);
      await writable.close();
      linkedFileLastSavedStateJson = stateJson;
      linkedFileDirtyBeforeReconnect = false;
      if (linkedFileStatus !== "ok") {
        linkedFileStatus = "ok";
        syncServerStatusUi();
      }
      return true;
    } catch (_) {
      linkedFileDirtyBeforeReconnect = true;
      if (linkedFileStatus !== "err") {
        linkedFileStatus = "err";
        syncServerStatusUi();
      }
      const now = Date.now();
      if (now - linkedFileWarnedMs > 15000) {
        linkedFileWarnedMs = now;
        showToast(`Could not auto-save to ${linkedFileName || "file"} \u2014 saved in browser`, "alert");
      }
      return false;
    } finally {
      linkedFileInFlight = false;
      if (linkedFilePending && linkedFileStatus === "ok") flushLinkedFileSave(false);
    }
  }

  const FSA_PICKER_TYPES = [{ description: "JSON files", accept: { "application/json": [".json"] } }];

  async function loadFromLinkedFileHandle(handle) {
    const file = await handle.getFile();
    const rawText = String(await file.text() || "").trim();
    if (!rawText) return { empty: true, count: 0 };
    const parsed = JSON.parse(rawText);
    const count = applyImportedSettingsObj(parsed, { skipFileSave: true });
    return { empty: count === 0, count };
  }

  async function linkExistingStateFile() {
    if (serverSyncEnabled || IS_EMBED || !hasFsaSupport()) return;
    try {
      const picks = await window.showOpenFilePicker({ multiple: false, id: "market-charts-state", types: FSA_PICKER_TYPES });
      const handle = picks && picks[0];
      if (!handle) return;
      const perm = await handle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        showToast("Write permission was not granted for that file", "alert");
        return;
      }
      let res;
      try {
        res = await loadFromLinkedFileHandle(handle);
      } catch (_) {
        showToast("Selected file is not valid JSON \u2014 not linked", "alert");
        return;
      }
      linkedFileHandle = handle;
      linkedFileName = handle.name || "user_state.json";
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      linkedFileLastSavedStateJson = res.empty ? "" : JSON.stringify(buildPersistedStatePayload().payload.state);
      await idbSaveFileHandle(handle);
      if (res.empty) await flushLinkedFileSave(true);
      syncServerStatusUi();
      showToast(res.empty
        ? `Auto-saving to ${linkedFileName}`
        : `Loaded ${res.count} setting${res.count === 1 ? "" : "s"} & auto-saving to ${linkedFileName}`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast("Could not link auto-save file", "alert");
    }
  }

  async function linkNewStateFile() {
    if (serverSyncEnabled || IS_EMBED || !hasFsaSupport()) return;
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: "user_state.json", id: "market-charts-state", types: FSA_PICKER_TYPES });
      if (!handle) return;
      linkedFileHandle = handle;
      linkedFileName = handle.name || "user_state.json";
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      linkedFileLastSavedStateJson = "";
      const wrote = await flushLinkedFileSave(true);
      if (!wrote) {
        linkedFileHandle = null;
        linkedFileName = "";
        linkedFileStatus = "none";
        syncServerStatusUi();
        return;
      }
      await idbSaveFileHandle(handle);
      syncServerStatusUi();
      showToast(`Auto-saving to ${linkedFileName}`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast("Could not create auto-save file", "alert");
    }
  }

  async function reconnectLinkedFile() {
    if (serverSyncEnabled || IS_EMBED || !linkedFileHandle) return;
    try {
      const perm = await linkedFileHandle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        showToast("Write permission was not granted", "alert");
        return;
      }
      linkedFileStatus = "ok";
      if (linkedFileDirtyBeforeReconnect) {
        const wrote = await flushLinkedFileSave(true);
        syncServerStatusUi();
        if (wrote) showToast(`Reconnected & saved changes to ${linkedFileName}`);
      } else {
        try {
          const res = await loadFromLinkedFileHandle(linkedFileHandle);
          linkedFileLastSavedStateJson = res.empty ? "" : JSON.stringify(buildPersistedStatePayload().payload.state);
          if (res.empty) await flushLinkedFileSave(true);
        } catch (_) {
          await flushLinkedFileSave(true);
        }
        syncServerStatusUi();
        showToast(`Reconnected to ${linkedFileName}`);
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
      linkedFileStatus = "err";
      syncServerStatusUi();
      showToast(`Could not reconnect to ${linkedFileName || "file"}`, "alert");
    }
  }

  async function unlinkStateFile() {
    clearTimeout(linkedFileTimer);
    linkedFileTimer = null;
    linkedFileHandle = null;
    linkedFileName = "";
    linkedFileStatus = "none";
    linkedFilePending = false;
    linkedFileDirtyBeforeReconnect = false;
    linkedFileLastSavedStateJson = "";
    await idbClearFileHandle();
    syncServerStatusUi();
    showToast("Unlinked auto-save file (saving in browser only)");
  }

  function syncFsaUi() {
    const sec = document.getElementById("state-fsa-sec");
    const row = document.getElementById("state-fsa-row");
    if (!row) return;
    row.innerHTML = "";
    const show = !serverSyncEnabled && !IS_EMBED && hasFsaSupport();
    if (sec) sec.hidden = !show;
    if (!show) return;
    const mk = (id, text, title, onClick, extraCls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "db-btn" + (extraCls ? " " + extraCls : "");
      if (id) b.id = id;
      b.textContent = text;
      b.title = title;
      b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
      return b;
    };
    if (linkedFileStatus === "ok") {
      row.appendChild(mk("state-fsa-open-btn", "Change file\u2026", "Switch to a different user_state.json file", linkExistingStateFile));
      row.appendChild(mk("state-fsa-unlink-btn", "Unlink", "Stop auto-saving to this local file", unlinkStateFile));
    } else if (linkedFileHandle && (linkedFileStatus === "prompt" || linkedFileStatus === "err")) {
      row.appendChild(mk("state-fsa-reconn-btn", "Reconnect", `Resume auto-saving to ${linkedFileName || "user_state.json"}`, reconnectLinkedFile, "active"));
      row.appendChild(mk("state-fsa-unlink-btn", "Unlink", "Stop linking this local file", unlinkStateFile));
    } else {
      row.appendChild(mk("state-fsa-open-btn", "Link file\u2026", "Open an existing user_state.json and auto-save all watchlists, notes, drawings & settings to it", linkExistingStateFile));
      row.appendChild(mk("state-fsa-new-btn", "New file\u2026", "Create a new user_state.json to auto-save all watchlists, notes, drawings & settings", linkNewStateFile));
    }
  }
  _onScheduleLinkedFileSave = scheduleLinkedFileSave;
  _onSyncFsaUi = syncFsaUi;

  async function initLinkedFileOnBoot() {
    if (serverSyncEnabled || IS_EMBED || !hasFsaSupport()) {
      syncServerStatusUi();
      return;
    }
    const handle = await idbLoadFileHandle();
    if (!handle || typeof handle.queryPermission !== "function") {
      syncServerStatusUi();
      return;
    }
    linkedFileHandle = handle;
    linkedFileName = handle.name || "user_state.json";
    try {
      const perm = await handle.queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        linkedFileStatus = "ok";
        try {
          const res = await loadFromLinkedFileHandle(handle);
          linkedFileLastSavedStateJson = res.empty ? "" : JSON.stringify(buildPersistedStatePayload().payload.state);
          if (res.empty) await flushLinkedFileSave(true);
        } catch (_) {}
      } else {
        linkedFileStatus = "prompt";
      }
    } catch (_) {
      linkedFileStatus = "prompt";
    }
    syncServerStatusUi();
  }

  function importSettingsJsonFile() {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "application/json,.json";
    inp.addEventListener("change", () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || ""));
          const n = applyImportedSettingsObj(parsed);
          if (n > 0) {
            closeAllPopovers();
            showToast(`Imported ${n} setting${n === 1 ? "" : "s"}`);
          } else {
            showToast("No chart settings found in file", "alert");
          }
        } catch (_) {
          showToast("Invalid JSON settings file", "alert");
        }
      };
      reader.onerror = () => showToast("Could not read file", "alert");
      reader.readAsText(file);
    });
    inp.click();
  }

  function reconcileStorageKeys() {
    let anyPersisted = false;
    for (const k of SYNCED_LS_KEYS) {
      const raw = readLsRaw(k);
      if (lastSeenLsRaw.get(k) !== raw) {
        lastSeenLsRaw.set(k, raw);
        applyExternalStorageKey(k);
        if (SERVER_PERSISTED_KEYS.has(k)) anyPersisted = true;
      }
    }
    if (anyPersisted) scheduleLinkedFileSave(false);
  }

  function collectAllWatchlistIds() {
    const out = [];
    if (!Array.isArray(watchlists)) return out;
    for (const wl of watchlists) {
      if (wl && Array.isArray(wl.items)) {
        for (const id of wl.items) out.push(id);
      }
    }
    return out;
  }
  function triggerDailyDividendRefresh() {
    runDailyDividendRefresh(collectAllWatchlistIds);
  }

  initMaLegend();
  syncFxUi();
  new ResizeObserver(resize).observe(stage);
  scaleMode = loadSavedScaleMode();
  timeframe = DEFAULT_TIMEFRAME;
  setSymbol(readSymbolFromUrl() || DEFAULT_SYMBOL, true);
  if (!IS_EMBED) {
    setTimeout(triggerDailyDividendRefresh, 2500);
    divBgTimer = setInterval(triggerDailyDividendRefresh, DIV_BG_POLL_MS);
  }
  if (!IS_EMBED && sidePanel) {
    const savedPanel = lsGet("tv.sidePanel", null);
    if (savedPanel && savedPanel.open) {
      openSidePanel(normalizeSideTab(savedPanel.tab), false);
    }
  }
  updateNoteTabCount();
  syncServerStatusUi();
  initLinkedFileOnBoot();
  snapshotLsKeys();
  resize();
})();
</script>
</body>
</html>
"""


def load_indices(path: Path) -> list[list]:
  if not path.is_file():
    return []
  rows: list[list] = []
  with path.open("r", encoding="utf-8", newline="") as f:
    reader = csv.DictReader(f)
    if not reader.fieldnames or not all(c in reader.fieldnames for c in INDEX_COLUMNS):
      raise ValueError(
          f"Expected columns {list(INDEX_COLUMNS)} in {path}, "
          f"found {reader.fieldnames}"
      )
    has_ohlc = all(c in reader.fieldnames for c in INDEX_OHLC_COLUMNS)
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
      rows.append(entry)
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


def write_atomic(path: Path, content: str) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp_name = tempfile.mkstemp(
      prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
  )
  try:
    with os.fdopen(fd, "w", encoding="utf-8") as f:
      f.write(content)
    os.chmod(tmp_name, 0o644)
    os.replace(tmp_name, path)
  except BaseException:
    if os.path.exists(tmp_name):
      os.unlink(tmp_name)
    raise


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  parser = argparse.ArgumentParser(
      description="Build a multi-asset candlestick chart (crypto, stocks, forex, futures, indices) as a standalone HTML file."
  )
  parser.add_argument(
      "--indices",
      type=Path,
      default=DEFAULT_INDICES,
      help=f"Optional crypto indices daily CSV path (default: {DEFAULT_INDICES})",
  )
  parser.add_argument(
      "--stocks",
      type=Path,
      default=DEFAULT_STOCKS,
      help=f"Optional US stocks/ETFs CSV path (default: {DEFAULT_STOCKS})",
  )
  parser.add_argument(
      "--hkcn-stocks",
      type=Path,
      default=DEFAULT_HKCN_STOCKS,
      help=f"Optional HK/CN stocks/ETFs CSV path (default: {DEFAULT_HKCN_STOCKS})",
  )
  parser.add_argument(
      "-s",
      "--symbol",
      dest="default_symbol",
      default="BTC-USD",
      help="Initial symbol or index (e.g. BTC-USD, ETH-USD, AAPL, EURUSD, ES1!, SPX, TOTALES; default: BTC-USD).",
  )
  parser.add_argument(
      "-o",
      "--output",
      type=Path,
      default=DEFAULT_OUTPUT,
      help=f"Output HTML path (default: {DEFAULT_OUTPUT})",
  )
  parser.add_argument(
      "-t",
      "--timeframe",
      dest="default_timeframe",
      choices=VALID_TIMEFRAMES,
      default="1D",
      help="Initial candle timeframe (default: 1D).",
  )
  parser.add_argument(
      "--scale",
      dest="default_scale",
      choices=("linear", "log"),
      default="log",
      help="Initial price axis scale (default: log).",
  )
  parser.add_argument(
      "--signal",
      dest="default_signal",
      choices=VALID_SIGNALS,
      default="off",
      help="Initial 1D strategy signal overlay (default: off).",
  )
  parser.add_argument(
      "--open",
      action="store_true",
      help="Open the generated chart in the default web browser.",
  )
  return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  indices = load_indices(args.indices)
  stocks_packed, stocks_count = load_stocks_packed(args.stocks)
  hkcn_packed, hkcn_count = load_hkcn_stocks_packed(args.hkcn_stocks)
  indices_json = json.dumps(indices, separators=(",", ":")).replace("</", "<\\/")
  stocks_json = json.dumps(stocks_packed).replace("</", "<\\/")
  hkcn_json = json.dumps(hkcn_packed).replace("</", "<\\/")
  html = (
      HTML_TEMPLATE
      .replace("__INDICES_JSON__", indices_json)
      .replace("__STOCKS_RAW_JSON__", stocks_json)
      .replace("__HKCN_STOCKS_RAW_JSON__", hkcn_json)
      .replace("__DEFAULT_SYMBOL_JSON__", json.dumps(args.default_symbol))
      .replace("__DEFAULT_TIMEFRAME_JSON__", json.dumps(args.default_timeframe))
      .replace("__DEFAULT_SCALE_JSON__", json.dumps(args.default_scale))
      .replace("__DEFAULT_SIGNAL_JSON__", json.dumps(args.default_signal))
  )
  write_atomic(args.output, html)
  parts = []
  if indices:
    parts.append(f"{len(indices)} crypto index days ({indices[0][0]}..{indices[-1][0]})")
  if stocks_count:
    parts.append(f"{stocks_count} US stocks/ETFs")
  if hkcn_count:
    parts.append(f"{hkcn_count} HK/CN stocks/ETFs")
  summary = ", ".join(parts) if parts else "no embedded CSVs"
  print(
      f"Wrote {args.output} ({summary}; initial: "
      f"{args.default_symbol} {args.default_timeframe} {args.default_scale})."
  )
  if args.open:
    webbrowser.open(args.output.resolve().as_uri())
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
