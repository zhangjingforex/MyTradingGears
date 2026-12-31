# MyTradingGears

**English** | [简体中文](README_zh.md)

A lightweight, self-contained multi-asset charting and market-analysis toolkit built with **stdlib-only Python 3** and a **zero-dependency HTML5 Canvas** frontend.

The main artifact, `market_charts.html`, runs directly from `file://` in any desktop browser (including Chromebooks) with **no backend server, no API keys, and no external JavaScript libraries**.

> **Full Manual:** See the **[Complete User Guide (`docs/USER_GUIDE.md`)](docs/USER_GUIDE.md)** (or **[中文使用指南 (`docs/USER_GUIDE_zh.md`)](docs/USER_GUIDE_zh.md)**) for step-by-step walkthroughs, concrete examples, screenshots, and animated demos of every feature.

---

## Key Features

### Multi-Asset Coverage & Deep History
- **Crypto (with Auto-Failover & Stale-Run Healing):** All spot pairs (`BTC/USD`, `ETH/USD`, `SOL/USD`, `XRP/USD`, `DOGE/USD`, and any Coinbase USD pair) load on demand via Coinbase Exchange (live WebSocket ticks + REST history, cached in IndexedDB) with automatic pre-Coinbase daily backfill via Bitstamp (`BTC/USD` back to `2011-08-18`, `XRP/USD` back to `2017-01-01`). If Coinbase is unreachable, stale, or contains frozen zero-volume flatline ranges (e.g. suspended trading periods), live feeds and history automatically cascade through **Binance Vision / OKX / Kraken / Bitstamp / Binance.US**, non-destructively healing anomalies with a chart-level toggle and probing Coinbase every 30s to recover automatically.
- **Crypto Indices, Benchmarks & Sentiment:** `TOTAL`, `TOTALES`, `TOTAL2`, `TOTAL2ES`, `TOTAL3`, `TOTAL3ES`, `STABLES`, dominance indices (`BTC.D`, `ETH.D`, `SOL.D`, etc.), institutional & broad benchmarks (`CMC100`, `CMC20`, `ALTSEASON`, MVDA/CoinDesk/S&P crypto indices), DeFi TVL/DEX volume, and Crypto/US Fear & Greed indices.
- **US Stocks & ETFs:** `13,280` symbols (`us_stocks_list.csv`), live & historical data from CNBC (lazy-loaded on first search or symbol lookup for fast boot).
- **HK & China Stocks/ETFs:** `10,705` symbols (`hk_cn_stocks_list.csv`, HKEX/SSE/STAR/SZSE/ChiNext/BSE), live & historical data from Tencent Finance (`qfq` forward-adjusted).
- **Global Indices, Commodities, Forex & Futures:** US, China, Hong Kong, South Korea, Germany, and Japan indices plus commodities, commodity indices, FX pairs, and futures via CNBC (including long historical series such as `DJI` back to `1896-05-26` and `SPX` to `1928-01-03`).
- **Hourly History & IndexedDB Caching:** Lazy-loaded on pan/zoom; versioned local candle & dividend caches (`tv_candles_v1`, `tv_dividends_v1`) with merge-on-write safety and LRU eviction.
- **Dividend Adjustment & Anomaly Repair:** Automatic background dividend adjustment (`ADJ`, enabled by default) and non-destructive price/volume/stale-range anomaly detection & repair with per-bar/range toggles.

### Charting, Analytics & Performance
- **2-Layer Batched HTML5 Canvas Renderer:** Splits static chart geometry (batched candles, grids, MAs, MACD, Volume, drawings on an opaque base `#chart` canvas) from interactive crosshair, axis pills, legends, and hover markers on a dedicated `#chart-overlay` canvas — delivering locked 60 FPS cursor tracking with zero forced layout reflows.
- **20 Timeframes:** `1H`, `2H`, `3H`, `4H`, `6H`, `8H`, `12H`, `1D`, `2D`, `3D`, `4D`, `1W`, `2W`, `3W`, `1M`, `2M`, `3M`, `4M`, `6M`, `1Y` (plus right-click *Smaller/Larger Timeframe* navigation).
- **Scales & Layout:** Linear, Log (default), and `%` scales; dual independent Y-axes for Compare overlays; hollow candlesticks on a white chart canvas with system light/dark-matched browser chrome; pane order **Price → MACD → Volume → RSI → Stoch → ATR** (Volume auto-hides for symbols without volume data).
- **Moving Averages (SMA), MACD & Oscillators:** Editable `MA1–MA5` periods per timeframe group and MACD (`12, 26, 9`) with intersection cross markers (thick blue highlight when crossing on the current candle), plus optional BB, EMA, VWAP, Supertrend, RSI, Stochastic, and ATR.
- **Interactive Analytics Modals:**
  - **Correlation Chart:** Rolling Pearson `r`, rebased `%` overlay, scatter + OLS regression, and 6-tier strength badges between any two symbols.
  - **Volatility Chart:** Historical Volatility (Ann%), Parkinson range volatility, Wilder ATR%, multi-timeframe comparison (`1H`/`4H`/`1D`/`1W`/`1M`), term structure, and return distribution.
  - **Trading History Review:** Import and sanitize Fidelity/generic CSV exports (FIFO long & short accounting, leveraged ETF → underlying chart jump, timeframe anchoring, and trade summary popups).
- **Navigation, Projected Candles & Candle Inspector:** Preserves zoom bar count across symbols and timeframes; per-symbol **Projected Candles** with draggable Elliott Wave pivot handles (Straight, Impulse 1–5, Diagonal 1–5, Zigzag A–C, Flat A–C, Triangle A–E); click any candle to inspect OHLC, change, range, and volume in a floating popup.
- **Multi-Tab, Compare, Bar Replay & Paper Trading:** Independent symbol URL hashes (`#BTC-USD`, `#US:AAPL`, `#SPX`); split/multi-chart view; manual & blind random bar replay with built-in paper trading (see [Bar Replay & Paper Trading](#bar-replay--paper-trading)).

### Drawing Tools
- **Tools:** Trendline, Ray, Parallel Channel (6 control handles — 3 per line; left & right extensions enabled by default with independent `Ext L` / `Ext R` toggles), Horizontal Line, Horizontal Ray, Vertical Line, Text Label, Note Marker (multi-panel, adjustable font size, scoped to its creation timeframe), Price Range, Price Target (4-point `top`/`left`/`right`/`break` with neck-line constraint and dotted extension), **Classical Chart Patterns** (9 patterns via left-rail flyout & Android Drawing Tools sheet: Falling/Rising Wedge, Bullish/Bearish Flag, Bullish/Bearish Pennant, Ascending/Descending/Symmetrical Triangle — each with automatic measured-move target projection, draggable breakout anchor, **dotted horizontal target level line** + right-axis price pill, `Target`/`Ext` toggles, and Up/Down flip on Symmetrical Triangle), and Measure ruler.
- **Usability:** Enlarged tool rail icons; unfilled shapes with line-only hit-testing; text-only labels that hide when off-screen and pop up at 2× font size on hover dwell; Strong (default) and Weak Magnet Mode; docked fixed-position formatting toolbar; per-drawing timeframe visibility; confirmation dialogs on all removals; undo/redo.

### Watchlists, Notes & State Persistence
- **Multiple Watchlists:** Create, rename, and drag-reorder watchlists; adjustable font size; collapsible details pane; periodic updates synced with the tab title (suppresses pre/after-market badges during regular US market hours).
- **Note List Panel:** Search/filter all chart notes by symbol or timeframe, sort newest/oldest, jump straight to a note's symbol, timeframe, and bar.
- **Portable State (`user_state.json`) & Cross-Device Sync:** Managed from the header **Data & Backup** menu (Desktop) and **Menu → Data & Backup** (Android). Syncs ONLY `user_state.json` (watchlists, drawings, notes, alerts, trades, toolbar icon order, settings) — never historical market candle data:
  - **GitHub Sync (Repository + PAT):** Auto-syncs `user_state.json` across Desktop, Android, and standalone `file://` browsers via a user-specified GitHub repository (`owner/repo` or `repo-name`) and Personal Access Token (PAT) using the GitHub Contents API, conditional `ETag` polling (`304 Not Modified`), 1-paste pairing codes (`mtg-gh://pair?…`), and 3-way conflict-safe merging.
  - **LAN / Direct Sync (Android):** Opt-in token-authenticated sync listener (`py/lan_sync.py`, port `8766`) over local Wi-Fi, Tailscale, or USB `adb reverse` with 1-paste pairing codes (`mtg-sync://pair?…`).
  - **Cross-Device Synced File (Drive / Syncthing):** Link a shared `user_state.json` via Desktop file path / File System Access API and Android persistent Storage Access Framework URI, plus manual Export/Import.
  - **Android In-App Updates:** Every push to `main` publishes a signed GitHub Release (`MyTradingGears.apk` + SHA-256). Check and install updates in place from Android **Menu → App Updates** (with automatic SHA-256 integrity verification and live download progress).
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

### 2b. 1-Click Standalone Desktop App (ChromeOS, Linux & macOS)
Run MyTradingGears as a standalone desktop application — it embeds the local auto-save server + SQLite cache automatically, opens in a clean chromeless Chrome/Chromium app window (`--app` mode with dedicated profile & `StartupWMClass=MyTradingGears`), enforces single-instance reuse, and shuts down cleanly when you close the window:
```bash
python3 mytradinggears_app.py                     # Launch standalone desktop app directly
python3 desktop/install_desktop_launcher.py       # Install 1-click Launcher/Shelf/Desktop shortcut (alias: python3 install_chromeos.py)
python3 desktop/install_desktop_launcher.py --uninstall
```
On **ChromeOS (Crostini)**, open **Launcher → Linux apps → right-click MyTradingGears → Pin to shelf** for 1-click launch. *(If Linux Chromium isn't installed in Crostini, `mytradinggears_app.py` falls back automatically to ChromeOS's host browser via `garcon-url-handler`; install `chromium` or use Chrome's **Create shortcut… → Open as window** for a chromeless window.)*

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

### 6. Run the verification test suite
```bash
python3 tests/test_python_suite.py    # Python unit & server/schema integration tests (stdlib unittest)
python3 tests/verify_chrome.py        # Headless Chrome E2E verification (XSS, Trading History, Replay, Modals)
```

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

| Path | Description |
| --- | --- |
| `src/` | Modular frontend source assembled into `market_charts.html`: `src/css/` (10 ordered stylesheets), `src/html/` (6 HTML partials), and `src/js/` (`manifest.json` + 39 ordered JS modules across `00-core`, `01-catalog`, `02-engine`, `03-chart`, `04-drawings`, `05-providers`, `06-ui`, `07-modals`, `99-boot.js`) |
| `py/` | Shared stdlib-only Python 3 backend package: `state_schema.py` (single source of truth for persisted keys), `io_utils.py` (atomic fsync writes), `http_utils.py` (retry/backoff fetcher), `indicators.py` (shared SMA/MACD/weekly signals), `crypto_feeds.py` (multi-source failover + stale-run healing), `builder.py` (HTML bundler), `server.py` (loopback state/dividend server) |
| `tests/` | Automated test suites: `test_python_suite.py` (Python unit & HTTP/schema tests) and `verify_chrome.py` (headless Chrome E2E verification) |
| `build_market_charts.py` | CLI wrapper for `py/builder.py` generating standalone `market_charts.html` |
| `market_charts.html` | Pre-built single-file interactive chart (ready to open directly via `file://`) |
| `serve_market_charts.py` | CLI wrapper for `py/server.py` with atomic `user_state.json` persistence |
| `crypto_signal.py` | Daily-close crypto strategy signal & alert CLI (any USD pair) |
| `update_crypto_data.py` | Updates `crypto_indices_daily.csv`, `crypto_benchmarks_daily.csv`, and any spot crypto pair daily CSV |
| `update_us_stocks.py` | Updates `us_stocks_list.csv` from NASDAQ Trader |
| `update_hk_cn_stocks.py` | Updates `hk_cn_stocks_list.csv` from HKEX, SSE, and Sina Finance |
| `get_data.py` | Standalone `yfinance` OHLCV sample script (requires `yfinance` and `pandas`; unused by the main chart) |
| `crypto_indices_daily.csv` | Embedded crypto market-cap/dominance daily OHLCV seed (`4,171` rows from `2015-07-20`) |
| `crypto_benchmarks_daily.csv` | Embedded crypto benchmark indices daily seed (`ALTSEASON`, `CMC100`, `CMC20`) |
| `us_stocks_list.csv` | US stock & ETF symbol directory (`13,280` entries) |
| `hk_cn_stocks_list.csv` | HK & China stock/ETF symbol directory (`10,705` entries) |
| `docs/` | README walkthrough screenshots and animated GIF demo for Bar Replay & Paper Trading |
| `.gitignore` | Ignores Python caches, local `user_state.json`, archives, logs, and scratch artifacts |

---

## Requirements

- **Chart UI:** Any modern Chromium-based browser (File System Access API auto-save requires Chrome/Edge; `localStorage` + Export/Import work everywhere).
- **Generator, server, updaters & signal CLI:** Python 3.9+ (standard library only; no `pip install` required).
- **`get_data.py` (optional standalone sample):** `yfinance`, `pandas`.
