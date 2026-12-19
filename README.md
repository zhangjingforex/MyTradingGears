# MyTradingGears

A lightweight, self-contained multi-asset charting and market-analysis toolkit built with **stdlib-only Python 3** and a **zero-dependency HTML5 Canvas** frontend.

The main artifact, `market_charts.html`, runs directly from `file://` in any desktop browser (including Chromebooks) with **no backend server, no API keys, and no external JavaScript libraries**.

---

## Key Features

### Multi-Asset Coverage & Deep History
- **Crypto:** Major spot pairs via Coinbase Exchange (live WebSocket ticks + REST history), with automatic pre-Coinbase daily backfill via Bitstamp (`BTC/USD` back to `2011-08-18`, `XRP/USD` back to `2017-01-01`).
- **Crypto Market-Cap & Dominance Indices:** `TOTAL`, `TOTALES`, `TOTAL2`, `TOTAL2ES`, `TOTAL3`, `TOTAL3ES`, `STABLES`, `BTC.D`, `ETH.D` (seeded from `crypto_indices_daily.csv`, with live polling via TradingView/CoinLore/DefiLlama).
- **US Stocks & ETFs:** `13,280` symbols (`us_stocks_list.csv`), live & historical data from CNBC.
- **HK & China Stocks/ETFs:** `10,705` symbols (`hk_cn_stocks_list.csv`, HKEX/SSE/STAR/SZSE/ChiNext/BSE), live & historical data from Tencent Finance (`qfq` forward-adjusted).
- **Global Indices, Forex & Futures:** US, China, Hong Kong, South Korea, Germany, and Japan indices plus FX pairs and futures via CNBC (including long historical series such as `DJI` back to `1896-05-26`, `SPX` to `1928-01-03`, and pre-1980 stocks/FX/futures where published).
- **Hourly History:** Lazy-loaded on pan/zoom (Coinbase back to `2015-07-20`; CNBC stocks/FX/futures back to earliest available down to `2010-01-01`).
- **IndexedDB Caching:** Versioned local candle & dividend caches (`tv_candles_v1`, `tv_dividends_v1`) for fast switching and offline viewing.
- **Dividend Adjustment:** Automatic background dividend adjustment (`ADJ`, enabled by default) using Eastmoney + CNBC unadjusted closes.

### Charting & Indicators
- **20 Timeframes:** `1H`, `2H`, `3H`, `4H`, `6H`, `8H`, `12H`, `1D`, `2D`, `3D`, `4D`, `1W`, `2W`, `3W`, `1M`, `2M`, `3M`, `4M`, `6M`, `1Y`.
- **Scales & Layout:** Linear, Log (default), and `%` scales; hollow candlesticks on a white chart canvas with system light/dark-matched browser chrome; pane order **Price → MACD → Volume → RSI → Stoch → ATR** (Volume auto-hides for symbols without volume data).
- **Moving Averages (SMA):** Editable `MA1–MA5` periods per timeframe group with 1-click hide-all and crossover markers aligned to the crossing candle:
  - `1H–12H`: `8, 32, 128, 512, 2048`
  - `1D–4D` (7-day / crypto): `7, 30, 91, 182, 365`
  - `1D–4D` (5-day / stocks & indices): `5, 21, 63, 126, 252`
  - `1W–3W`: `4, 13, 26, 52, 208`
  - `1M–1Y`: `6, 24, 48, 96, 192`
- **MACD & Oscillators:** MACD (`12, 26, 9`) with intersection cross markers (MACD/signal/zero), plus optional RSI, Stochastic, and ATR sub-panes.
- **Navigation & Readout:** Preserves zoom bar count across symbols and timeframes; anchors the last candle when zooming on the right half of the chart; configurable projected candle bars (on/off, count, `%` step); header OHLC and change reflect the active timeframe's own bar while `1D` stays synced with the browser tab title and watchlist.
- **Multi-Tab, Compare & Replay:** Independent symbol URL hashes (`#BTC-USD`, `#US:AAPL`, `#SPX`) so multiple browser tabs keep their own charts; split/multi-chart view; comparison overlays; bar replay mode.

### Drawing Tools
- **Tools:** Trendline, Ray, Parallel Channel (6 control handles — 3 per line; left & right extensions enabled by default with independent `Ext L` / `Ext R` toggles), Horizontal Line, Horizontal Ray, Vertical Line, Text Label, Note Marker (multi-panel, adjustable font size, scoped to its creation timeframe), Price Range, Price Target (4-point `top`/`left`/`right`/`break` with neck-line constraint and dotted extension), and Measure ruler.
- **Usability:** Unfilled shapes with line-only hit-testing; text-only labels that hide when off-screen and pop up at 2× font size on hover dwell; Strong (default) and Weak Magnet Mode; docked fixed-position formatting toolbar; per-drawing timeframe visibility; confirmation dialogs on all removals; undo/redo.

### Watchlists, Notes & State Persistence
- **Multiple Watchlists:** Create, rename, and drag-reorder watchlists; adjustable font size; collapsible details pane; periodic updates synced with the tab title (suppresses pre/after-market badges during regular US market hours).
- **Note List Panel:** Search/filter all chart notes by symbol or timeframe, sort newest/oldest, jump straight to a note's symbol, timeframe, and bar.
- **Portable State (`user_state.json`):** Managed from the header **Data & Backup** menu:
  - Pure `file://` auto-save via the browser **File System Access API** (*Link file…* / *New file…* / *Reconnect* / *Unlink*) plus manual Export/Import.
  - Or run the optional local server (`serve_market_charts.py`) to auto-save directly to `user_state.json` on disk.

---

## Quick Start

### 1. Open directly (no server)
Open `market_charts.html` in Chrome (or any Chromium-based browser) via `file://`. All embedded data loads immediately and live updates connect directly to public APIs.

### 2. Optional: run with local auto-save server
```bash
python3 serve_market_charts.py
```
Serves `market_charts.html` on `http://127.0.0.1:8765` and auto-saves watchlists, drawings, notes, alerts, and preferences to `user_state.json` (pass `--no-open` or `--port <N>` as needed).

### 3. Rebuild `market_charts.html` after updating data or code
```bash
python3 build_market_charts.py
```
Common options:
- `-s, --symbol` — initial symbol (default: `BTC-USD`)
- `-t, --timeframe` — initial timeframe (default: `1D`)
- `--scale {linear,log}` — initial price scale (default: `log`)
- `--signal {off,hybrid,r2,s8c,dip}` — initial 1D strategy overlay (default: `off`)
- `--open` — open the generated HTML file in your browser

### 4. Refresh local CSV datasets
All updater scripts use only the Python 3 standard library and require no API keys:
```bash
python3 update_btc_daily.py          # Incremental Coinbase BTC/USD daily OHLCV -> btc_daily.csv
python3 update_crypto_indices.py     # CoinMarketCap + DefiLlama daily indices -> crypto_indices_daily.csv
python3 update_us_stocks.py          # NASDAQ Trader US stock/ETF directory -> us_stocks_list.csv
python3 update_hk_cn_stocks.py       # HKEX/SSE/Sina HK & China directory -> hk_cn_stocks_list.csv
```

### 5. Run the BTC/USD daily signal CLI
```bash
python3 btc_signal.py                # Default 'hybrid' strategy + Dip Watch
python3 btc_signal.py -s all         # Compare hybrid, r2, and s8c
python3 btc_signal.py --update-csv --only-on-change --state-file .btc_sig_state.json
```
Evaluates daily-close strategies (`hybrid`, `r2`, `s8c`, plus `dip` watch) using the exact same zero-look-ahead weekly/daily indicator formulas as `market_charts.html`. Suitable for scheduling via `cron` shortly after `00:00 UTC`.

> **Disclaimer:** `btc_signal.py` and the chart signal overlays are for research and alerting only—they do not execute orders and are not financial advice.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `/` | Open symbol picker |
| `L` | Toggle Log / Linear scale |
| `M` | Toggle MACD pane |
| `Alt+W` | Toggle Watchlist panel |
| `Alt+L` | Toggle Note List panel |
| `Alt+G` | Go to date |
| `Alt+T` / `Alt+E` | Trendline / Ray |
| `Alt+C` | Parallel Channel |
| `Alt+H` / `Alt+J` / `Alt+V` | Horizontal Line / Horizontal Ray / Vertical Line |
| `Alt+N` / `Alt+M` | Text Label / Note Marker |
| `Alt+P` / `Alt+R` | Price Range / Price Target |
| `Shift+Drag` | Measure / Ruler |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` | Undo / Redo drawing |
| `Double-click` | Reset chart view |

---

## Repository Layout

| File | Description |
| --- | --- |
| `build_market_charts.py` | Generator script producing the standalone `market_charts.html` (Python 3 stdlib) |
| `market_charts.html` | Pre-built single-file interactive chart (ready to open via `file://`) |
| `serve_market_charts.py` | Optional loopback HTTP server with atomic `user_state.json` persistence |
| `btc_signal.py` | Daily-close BTC/USD strategy signal & alert CLI |
| `update_btc_daily.py` | Updates `btc_daily.csv` from Coinbase Exchange |
| `update_crypto_indices.py` | Updates `crypto_indices_daily.csv` from CoinMarketCap & DefiLlama |
| `update_us_stocks.py` | Updates `us_stocks_list.csv` from NASDAQ Trader |
| `update_hk_cn_stocks.py` | Updates `hk_cn_stocks_list.csv` from HKEX, SSE, and Sina Finance |
| `get_data.py` | Standalone `yfinance` OHLCV sample script (requires `yfinance` and `pandas`; unused by the main chart) |
| `btc_daily.csv` | Embedded BTC/USD daily OHLCV seed (`4,167` rows from `2015-07-20`) |
| `crypto_indices_daily.csv` | Embedded crypto market-cap/dominance daily OHLCV seed (`4,169` rows from `2015-07-20`) |
| `us_stocks_list.csv` | US stock & ETF symbol directory (`13,280` entries) |
| `hk_cn_stocks_list.csv` | HK & China stock/ETF symbol directory (`10,705` entries) |
| `user_state.json` | Saved watchlists, drawings, notes, and UI preferences |
| `.gitignore` | Ignores Python caches, archives, logs, and local scratch artifacts |

---

## Requirements

- **Chart UI:** Any modern Chromium-based browser (File System Access API auto-save requires Chrome/Edge; `localStorage` + Export/Import work everywhere).
- **Generator, server, updaters & signal CLI:** Python 3.9+ (standard library only; no `pip install` required).
- **`get_data.py` (optional standalone sample):** `yfinance`, `pandas`.
