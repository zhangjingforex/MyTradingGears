# MyTradingGears

A lightweight, self-contained multi-asset charting and market-analysis toolkit built with **stdlib-only Python 3** and a **zero-dependency HTML5 Canvas** frontend.

The main artifact, `market_charts.html`, runs directly from `file://` in any desktop browser (including Chromebooks) with **no backend server, no API keys, and no external JavaScript libraries**.

---

## Key Features

### Multi-Asset Coverage & Deep History
- **Crypto (with Auto-Failover):** All spot pairs (`BTC/USD`, `ETH/USD`, `SOL/USD`, `XRP/USD`, `DOGE/USD`, and any Coinbase USD pair) load on demand via Coinbase Exchange (live WebSocket ticks + REST history, cached in IndexedDB) with automatic pre-Coinbase daily backfill via Bitstamp (`BTC/USD` back to `2011-08-18`, `XRP/USD` back to `2017-01-01`). If Coinbase is unreachable or serves stale prices, live feeds and history automatically cascade through **Kraken → Bitstamp → Binance.US** and probe Coinbase every 30s to recover automatically.
- **Crypto Market-Cap & Dominance Indices:** `TOTAL`, `TOTALES`, `TOTAL2`, `TOTAL2ES`, `TOTAL3`, `TOTAL3ES`, `STABLES`, `BTC.D`, `ETH.D` (seeded from `crypto_indices_daily.csv`, with live polling via TradingView → CoinLore → CoinGecko fallback).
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
- **Navigation & Readout:** Preserves zoom bar count across symbols and timeframes; anchors the last candle when zooming on the right half of the chart; per-symbol **Projected Candles** (on/off, bar count, target price, Elliott Wave forms — Straight, Impulse 1–5, Diagonal 1–5, Zigzag A–C, Flat A–C, Triangle A–E — automatically scaled across smaller and larger timeframes); header OHLC and change reflect the active timeframe's own bar while `1D` stays synced with the browser tab title and watchlist.
- **Multi-Tab, Compare, Bar Replay & Paper Trading:** Independent symbol URL hashes (`#BTC-USD`, `#US:AAPL`, `#SPX`) so multiple browser tabs keep their own charts; split/multi-chart view; comparison overlays; manual & blind random bar replay with built-in paper trading (see [Bar Replay & Paper Trading](#bar-replay--paper-trading)).

### Drawing Tools
- **Tools:** Trendline, Ray, Parallel Channel (6 control handles — 3 per line; left & right extensions enabled by default with independent `Ext L` / `Ext R` toggles), Horizontal Line, Horizontal Ray, Vertical Line, Text Label, Note Marker (multi-panel, adjustable font size, scoped to its creation timeframe), Price Range, Price Target (4-point `top`/`left`/`right`/`break` with neck-line constraint and dotted extension), and Measure ruler.
- **Usability:** Enlarged tool rail icons; unfilled shapes with line-only hit-testing; text-only labels that hide when off-screen and pop up at 2× font size on hover dwell; Strong (default) and Weak Magnet Mode; docked fixed-position formatting toolbar; per-drawing timeframe visibility; confirmation dialogs on all removals; undo/redo.

### Watchlists, Notes & State Persistence
- **Multiple Watchlists:** Create, rename, and drag-reorder watchlists; adjustable font size; collapsible details pane; periodic updates synced with the tab title (suppresses pre/after-market badges during regular US market hours).
- **Note List Panel:** Search/filter all chart notes by symbol or timeframe, sort newest/oldest, jump straight to a note's symbol, timeframe, and bar.
- **Portable State (`user_state.json`):** Managed from the header **Data & Backup** menu:
  - Pure `file://` auto-save via the browser **File System Access API** (*Link file…* / *New file…* / *Reconnect* / *Unlink*) plus manual Export/Import.
  - Or run the optional local server (`serve_market_charts.py`) to auto-save directly to `user_state.json` on disk.

---

## Bar Replay & Paper Trading

Practice chart reading and trade execution on historical candles — either on a chosen symbol/date (**Manual Replay**) or completely blind on a randomized hidden chart (**Blind Random Replay**) with an integrated **Paper Trading** simulator.

![Bar Replay and Paper Trading Demo](docs/replay_paper_demo.gif)

### 1. Manual Bar Replay
1. Click **Replay** in the top-right toolbar to open the docked replay control bar below the chart (automatically resizing the canvas so Price, MACD, Volume, and all sub-panes stay unobstructed).
2. Click any candle on the chart to cut history at that bar (live feeds pause automatically).
3. Use the replay controls to step through history:
   - **`‹` / `›`**: Step backward or forward one bar in the active timeframe.
   - **`Play` / `Pause`**: Auto-advance bars at **`1×`** (default, 800 ms), **`2×`** (350 ms), or **`5×`** (120 ms).
   - **`Jump`**: Pick a different starting candle on the chart.
   - **`Paper`**: Toggle the Paper Trading side panel during manual replay.
   - **`Exit`** (or `Esc`): End replay and resume the live chart.
4. **Cross-Timeframe Consistency:** History is truncated at the underlying daily/hourly level *before* resampling into higher timeframes, so switching between `1D`, `2D`–`4D`, `1W`–`3W`, `1M`–`6M`, and `1Y` always shows the exact same closing price with zero future-bar leakage. Stepping forward on a partial `1W`/`1M` candle finishes that bar first, then advances full bars.

### 2. Blind Random Bar Replay
Eliminate hindsight bias by replaying an unknown symbol from a random point near the first half of its daily history:

1. Open **Replay**, pick a symbol pool from the dropdown:
   - **`Mix`** (default — your watchlists + liquid symbols across all markets), **`Watchlist`**, **`All (24k)`**, **`US`**, **`HK/CN`**, **`Crypto`**, **`FX/Fut`**, or **`Indices`**.
2. Click **`Random`**. The chart randomly selects a symbol and starts uniformly between **35% and 50%** of its daily history:
   - **Hidden Identity & Normalized Prices:** Symbol name (`HIDDEN`), URL hash (`#BLIND`), browser tab title, watchlist highlight, details box, and dividend button are masked; prices are normalized so the starting bar closes at **`100.00`** and volume is unitless (~`100` average); drawings are isolated to an in-memory session stack.
   - **Year-Free Calendar Context:** Dates display as **`<Day> <d>/<Mon>`** (e.g. `Mon 5/Dec`, `Fri 28/Feb`) so you can recognize week-end and month-end closes without revealing the year. The last candle bar's date stays pinned in a sky-blue pill on the bottom X-axis, in the replay bar, and in the top-right `BLIND REPLAY · <date>` badge.
3. Click **`Reveal`** anytime (or right-click → *Reveal hidden symbol*) to uncover the real ticker, real `YYYY-MM-DD` dates, and real prices right at the current replay bar — while keeping replay and any paper trades active.

### 3. Paper Trading Simulator
Clicking **`Random`** automatically opens the **`Paper`** side-panel tab with a fresh virtual account (**`$100,000`** default, editable via `Start $`), leaving the entire candle chart unobstructed. Exiting replay restores your previous side-panel state.

| Capability | How to Use |
| --- | --- |
| **Order Types** | Choose **`Market`**, **`Limit`**, or **`Stop`** in the Order Ticket, then click **Buy / Long** or **Sell / Short**. |
| **Position Sizing** | Pick **`10%`**, **`25%`** (default), **`50%`**, **`100%`**, or type any custom `%` of current equity (live `$` estimate shown). |
| **Stop Loss & Take Profit** | Enter optional `SL` / `TP` prices before opening, or modify/clear `Position SL` / `Position TP` live on an open position (`Enter` or **Set**). |
| **Chart Price Picker (`⌖`)** | Click the **`⌖`** crosshair button next to any Entry, SL, or TP field, then click directly on the chart's price pane to fill or apply that price (`Esc` cancels). |
| **Right-Click Shortcuts** | Right-click any price level on the chart during replay to pre-fill **Buy/Sell Limit or Stop** orders or set **Position SL / TP** at that exact price. |
| **Position Controls** | Manage open trades with **`Close 50%`**, **`Close All`**, and **`Reverse`** (flips Long ↔ Short in one click). |
| **Chronological Fill Engine & Rewind** | Stepping forward (`›` / `Play`) evaluates every newly revealed underlying daily/hourly bar in chronological order (even when viewing `1W`/`1M`), handling gap opens, Limit/Stop triggers, and SL/TP fills. Stepping back (`‹`) rewinds fills and account state cleanly. |
| **Unobstructed Chart Overlays** | Entry (solid), SL/TP (dashed), and pending order (dotted) horizontal lines display their price tags on the right price axis only (never blocking candles). Trade execution markers (`▲` / `▼`) appear on **`1D`** and auto-hide on other timeframes. |
| **Metrics & Blind → Reveal Continuity** | Tracks **Equity**, **Available / Used**, **Unrealized & Realized P&L**, **Win Rate**, **Profit Factor**, **Max Drawdown**, and **Trade History**. Clicking **Reveal** seamlessly rescales every entry line, SL/TP, marker, and trade log entry from blind prices/dates to real prices/dates with identical P&L. |

#### Visual Walkthrough

**1. Blind Random Replay (`1D`) with Active Position, Stop Loss, Execution Markers & Trade History**
![Blind Random Replay and Paper Trading on 1D](docs/blind_replay_paper_trading.png)

**2. Multi-Timeframe Consistency (`1W`) — Identical Close & P&L, `1D`-Only Markers Hidden**
![Multi-Timeframe Bar Replay on 1W](docs/replay_multi_timeframe.png)

**3. After Clicking `Reveal` — Real Symbol, Real Dates & Prices, Identical P&L**
![Revealed Bar Replay and Paper Trading Session](docs/replay_revealed.png)

---

## Quick Start

### 1. Open directly (no server)
Open `market_charts.html` in Chrome (or any Chromium-based browser) via `file://`. Symbol directories and crypto market-cap indices are embedded for instant search, while live and historical candles for all crypto pairs, stocks, FX, futures, and indices fetch directly from public APIs and cache locally in IndexedDB.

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
python3 update_crypto_data.py                   # CoinMarketCap + DefiLlama daily indices -> crypto_indices_daily.csv
python3 update_crypto_data.py --pair BTC-USD    # Optional: download/update any spot crypto pair CSV (ETH-USD, SOL-USD, ...)
python3 update_us_stocks.py                     # NASDAQ Trader US stock/ETF directory -> us_stocks_list.csv
python3 update_hk_cn_stocks.py                  # HKEX/SSE/Sina HK & China directory -> hk_cn_stocks_list.csv
```

### 5. Run the crypto daily signal CLI
```bash
python3 crypto_signal.py                              # Default BTC-USD 'hybrid' strategy + Dip Watch
python3 crypto_signal.py -p ETH-USD SOL-USD -s all    # Evaluate multiple crypto pairs across hybrid, r2, and s8c
python3 crypto_signal.py -p BTC-USD --only-on-change --state-file .crypto_sig_state.json
```
Evaluates daily-close strategies (`hybrid`, `r2`, `s8c`, plus `dip` watch) for any USD crypto pair using the shared multi-source fetcher (Coinbase Exchange with Bitstamp/Kraken failover) and the exact same zero-look-ahead weekly/daily indicator formulas as `market_charts.html`. Suitable for scheduling via `cron` shortly after `00:00 UTC`.

> **Disclaimer:** `crypto_signal.py` and the chart signal overlays are for research and alerting only—they do not execute orders and are not financial advice.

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
| `Esc` | Cancel tool / chart price picker / exit Bar Replay |
| `Double-click` | Reset chart view |

---

## Repository Layout

| File | Description |
| --- | --- |
| `build_market_charts.py` | Generator script producing the standalone `market_charts.html` (Python 3 stdlib) |
| `market_charts.html` | Pre-built single-file interactive chart (ready to open via `file://`) |
| `serve_market_charts.py` | Optional loopback HTTP server with atomic `user_state.json` persistence |
| `crypto_signal.py` | Daily-close crypto strategy signal & alert CLI (any USD pair) |
| `update_crypto_data.py` | Updates `crypto_indices_daily.csv` (CoinMarketCap & DefiLlama) and any spot crypto pair daily CSV (Coinbase with Bitstamp/Kraken failover) |
| `update_us_stocks.py` | Updates `us_stocks_list.csv` from NASDAQ Trader |
| `update_hk_cn_stocks.py` | Updates `hk_cn_stocks_list.csv` from HKEX, SSE, and Sina Finance |
| `get_data.py` | Standalone `yfinance` OHLCV sample script (requires `yfinance` and `pandas`; unused by the main chart) |
| `crypto_indices_daily.csv` | Embedded crypto market-cap/dominance daily OHLCV seed (`4,169` rows from `2015-07-20`) |
| `us_stocks_list.csv` | US stock & ETF symbol directory (`13,280` entries) |
| `hk_cn_stocks_list.csv` | HK & China stock/ETF symbol directory (`10,705` entries) |
| `docs/` | README walkthrough screenshots and animated GIF demo for Bar Replay & Paper Trading |
| `.gitignore` | Ignores Python caches, local `user_state.json`, archives, logs, and scratch artifacts |

---

## Requirements

- **Chart UI:** Any modern Chromium-based browser (File System Access API auto-save requires Chrome/Edge; `localStorage` + Export/Import work everywhere).
- **Generator, server, updaters & signal CLI:** Python 3.9+ (standard library only; no `pip install` required).
- **`get_data.py` (optional standalone sample):** `yfinance`, `pandas`.
