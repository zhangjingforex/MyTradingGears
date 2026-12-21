# MyTradingGears — Complete User Guide & Manual

**English** | [简体中文](USER_GUIDE_zh.md)

Welcome to the complete user manual for **MyTradingGears** (`market_charts.html`), a fast, zero-dependency, multi-asset HTML5 Canvas charting and market-analysis workspace that runs directly from `file://` in your browser with no backend server, no API keys, and no external JavaScript libraries.

---

## Table of Contents

1. [Getting Started & Running Modes](#1-getting-started--running-modes)
2. [Workspace Overview & Basic Navigation](#2-workspace-overview--basic-navigation)
3. [Finding & Switching Markets (Symbol Picker)](#3-finding--switching-markets-symbol-picker)
4. [Timeframes & Chart Styles](#4-timeframes--chart-styles)
5. [Moving Averages, MACD, Indicators & Signals](#5-moving-averages-macd-indicators--signals)
6. [Compare / Overlay Symbols (Dual Scales & % Mode)](#6-compare--overlay-symbols-dual-scales--mode)
7. [Projected Candles & Draggable Elliott Waves](#7-projected-candles--draggable-elliott-waves)
8. [Drawing Tools, Layers, Locking & Chart Notes](#8-drawing-tools-layers-locking--chart-notes)
9. [Bar Replay & Paper Trading Simulator](#9-bar-replay--paper-trading-simulator)
10. [Correlation Chart](#10-correlation-chart)
11. [Volatility Chart](#11-volatility-chart)
12. [Trading History Review](#12-trading-history-review)
13. [Automatic Data Anomaly Detection & Repair](#13-automatic-data-anomaly-detection--repair)
14. [Watchlists, Symbol Details & Price Alerts](#14-watchlists-symbol-details--price-alerts)
15. [Multi-Chart Layouts, Snapshots & State Backup](#15-multi-chart-layouts-snapshots--state-backup)
16. [Complete Keyboard Shortcuts Reference](#16-complete-keyboard-shortcuts-reference)
17. [Troubleshooting & FAQ](#17-troubleshooting--faq)

---

## 1. Getting Started & Running Modes

### Option A: Open Directly (No Server Needed)
Double-click `market_charts.html` or open it in Chrome/Edge via `file://`:
- All UI code, crypto index histories, and symbol directories are bundled inside the single HTML file.
- Live quotes and candle history fetch directly from public market feeds and cache locally in your browser's IndexedDB (`tv_candles_v1`, `tv_dividends_v1`).
- Watchlists, drawings, notes, and settings save automatically in `localStorage` and can optionally auto-save to a local `user_state.json` file via the browser's **File System Access API** (see [Section 15](#15-multi-chart-layouts-snapshots--state-backup)).

### Option B: Run with Local Auto-Save Server (Optional)
```bash
python3 serve_market_charts.py
```
- Opens `http://127.0.0.1:8765/market_charts.html` (use `--port <N>` or `--no-open` to customize).
- Automatically syncs watchlists, drawings, notes, alerts, and preferences directly to `user_state.json` on disk with atomic writes.

### Opening Specific Symbols in Separate Tabs (URL Hash)
Every browser tab tracks its own independent symbol via the URL hash:
- `market_charts.html#BTC-USD` — Bitcoin / USD
- `market_charts.html#US:AAPL` — Apple Inc.
- `market_charts.html#SPX` — S&P 500 Index
- `market_charts.html#HK:0700` — Tencent Holdings (HKEX)
- `market_charts.html#CNBC:GC1!` — Gold Futures

### Keeping Datasets & Build Fresh (Optional)
All helper scripts use Python 3.9+ standard library only (no `pip install`):
```bash
python3 update_crypto_data.py        # Refresh crypto indices & benchmarks CSVs
python3 update_us_stocks.py          # Refresh 13,280 US stocks & ETFs directory
python3 update_hk_cn_stocks.py       # Refresh 10,705 HK & China stocks/ETFs directory
python3 build_market_charts.py       # Rebuild standalone market_charts.html
```

---

## 2. Workspace Overview & Basic Navigation

![Workspace Overview](guide/01_workspace_overview.png)

### Layout Regions
| Region | What It Contains |
| --- | --- |
| **Top Header** | Symbol Picker (`BTC/USD ▾`), Chart Style button, 20 Timeframe buttons (`1H`–`1Y`), Single-Line Feature Toolbar, and Live Feed status pill (`Live` / `Syncing` / `After-Hrs` / `Snapshot` — click to pause/resume live updates). |
| **Single-Line Feature Toolbar** | Enlarged controls prioritized left-to-right: **Projected Candles → Correlation → Bar Replay → MA / MACD → Trading History → Compare → Volatility → Indicators (Fx) → Watchlist → Notes → Signals → Layout → Snapshot → Data & Backup → Fullscreen → User Guide (`?`)**. If the window is narrow, lower-priority tools spill cleanly into the **`•••`** overflow menu. |
| **Sub-Header Strip** | Left: real-time **OHLCV & change readout** for the hovered (or latest) candle. Right: **Selected Drawing Bar** (appears whenever a drawing or note is selected), **Replay badge**, and active **Compare pills**. |
| **Left Drawing Rail** | All 11 drawing & measure tools, Magnet mode (`Weak` / `Strong` / `Off`), **Lock All Drawings**, **Hide/Show Drawings**, **Undo**, **Redo**, and **Remove All Drawings**. |
| **Main Chart Stage** | White high-contrast canvas stacked **Price → MACD → Volume → RSI → Stoch → ATR** (Volume auto-hides for instruments without volume data). Hovering shows a **1.5× enlarged price pill** on the right Y-axis and date/time pill on the bottom X-axis. |
| **Right Side Panel** | Switch between **Watchlist** (with collapsible **Details** card), **Notes** (`Alt+L`), **Trades** (`Alt+Y`), **Paper** (during replay), and optional **Alerts** (`Alt+A`). |
| **Bottom Status Bar** | **`Go to…`** date jump (`Alt+G`), shortcut hints, data provider & local clock, **`ADJ`** dividend-adjustment toggle, price scale buttons (**`Lin`**, **`Log`**, **`%`**), and **`A`** (Auto-fit price axis). |

### Core Navigation Controls
- **Pan horizontally:** Click and drag anywhere on the chart background.
- **Zoom time axis:** Scroll mouse wheel / two-finger trackpad scroll, or press `+` / `-`. Your visible bar count is remembered when switching symbols or timeframes.
- **Pan left/right with keyboard:** `←` and `→` arrow keys.
- **Manual price zoom (Y-axis):** Click and drag vertically on the right price axis. This unlocks Auto-scale (`A` dims) so you can pan vertically too. Double-click the price axis (or click **`A`**) to re-enable Auto-scale.
- **Resize panes:** Drag the thin horizontal divider between Price, MACD, Volume, and oscillator panes. Double-click any divider (or open **Fx → Reset pane heights**) to restore defaults.
- **Reset chart view:** Double-click an empty area of the chart (toggles between full history and default zoom).
- **Jump to any date:** Click **`Go to…`** in the bottom-left status bar (or press `Alt+G`), enter a date, and press `Enter`.
- **Right-click Chart Menu:** Right-click anywhere on the chart to access quick actions:
  - **Smaller Timeframe** / **Larger Timeframe** — step smoothly up or down through all 20 timeframes.
  - **Add horizontal line at `$...`** / **Add alert at `$...`** / **Copy price (`$...`)**.
  - Drawing-specific actions when right-clicking a drawing (**Lock/Unlock**, **Send behind / Bring on top of bars**, **Visibility on timeframes…**, **Edit note…**, **Delete**).
  - **Add/Remove from Watchlist**, **Open in new tab**, **Reset price scale (Auto)**, **Reset chart view**.

### Inspecting Any Candle (Candle Click Inspector)
Click directly on any candle's body or wick to open the floating **Candle OHLC Inspector** without cluttering the chart:

![Candle Click Inspector](guide/01b_candle_inspector.png)

- Highlights the selected bar across all panes with a light sky-blue vertical band.
- Displays **Date**, **Timeframe**, **Change ($ and %)**, **Open / High / Low / Close**, **Open→Close move**, **High–Low Range ($ and %)**, and **Volume**.
- Use **`‹`** and **`›`** in the popup header to step backward or forward candle-by-candle; press `Esc` or click **`×`** to close.

### Scales & Dividend Adjustment
- **`Log` (default):** Equal vertical distance = equal percentage change — ideal for multi-year crypto and growth charts. Press `L` to toggle `Log` ↔ `Lin`.
- **`Lin`:** Equal vertical distance = equal dollar amount.
- **`%`:** Measures percentage change relative to the leftmost visible bar.
- **`ADJ` (stocks & ETFs):** Automatically adjusts historical OHLC bars for cash dividends in the background (cached in IndexedDB). Click **`ADJ`** in the status bar to toggle dividend adjustment on/off.

---

## 3. Finding & Switching Markets (Symbol Picker)

Press **`/`** anywhere on the chart (or click the symbol button in the top-left corner) to open the **Symbol Picker**:

![Symbol Picker searching Gold across multi-asset categories](guide/02_symbol_picker.png)

### Concrete Example: Finding Gold Across Markets
1. Press **`/`**.
2. Type `Gold`.
3. Instant ranked results appear across every market simultaneously:
   - **`GC1!`** — Gold Futures (`COMEX`)
   - **`XAU/USD`** — Spot Gold / USD (`METAL`)
   - **`SPGSGC`**, **`XAU.IDX`**, **`GDM`**, **`HUI`** — Gold & Gold-Miners Commodity Indices
   - **`GLD`**, **`GOLD`** — Gold ETFs and mining equities
4. Use `↑` / `↓` and `Enter` (or click) to open any instrument.

### Supported Asset Categories (9 Tabs)
| Tab | Coverage | Data Source & Notes |
| --- | --- | --- |
| **All** | Unified instant search across 24,000+ symbols | Large US and HK/CN directories lazy-load on first search for instant startup. |
| **Crypto** | All Coinbase USD spot pairs (`BTC/USD`, `ETH/USD`, `SOL/USD`, `XRP/USD`, `DOGE/USD`, …) + **Crypto Indices** (`TOTAL`, `TOTAL2`, `TOTAL3`, `STABLES`, `BTC.D`, `ETH.D`, `CMC100`, `CMC20`, `ALTSEASON`, DeFi TVL, Crypto Fear & Greed) | Primary live WebSocket + REST via Coinbase Exchange with Bitstamp pre-Coinbase daily backfill. Automatic multi-source failover (**Binance Vision / OKX / Kraken / Bitstamp / Binance.US**) if Coinbase stalls, with automatic 30-second probe to recover to primary. |
| **US** | `13,280` US stocks & ETFs (`AAPL`, `NVDA`, `SPY`, `QQQ`, `BITU`, …) | Live & historical data via CNBC, with pre/after-hours readout (suppressed during regular US hours). |
| **HK** | Hong Kong equities & ETFs (`0700.HK`, `9988.HK`, `2800.HK`, …) | Tencent Finance (`qfq` forward-adjusted). |
| **CN** | Shanghai, Shenzhen, STAR, ChiNext & Beijing A-shares (`600519.SS`, `000001.SZ`, …) | Tencent Finance (`qfq` forward-adjusted). |
| **FX** | Major & cross currency pairs (`EUR/USD`, `USD/JPY`, `GBP/USD`, `USD/CNH`, `DXY`, …) | CNBC FX feeds. |
| **Commodities** | Energy, metals, agriculture spot/futures & 40+ commodity indices (`CL1!`, `NG1!`, `GC1!`, `SI1!`, `HG1!`, `XPT/USD`, `ZW1!`, `ZC1!`, `BCOM`, `SPGSCI`, …) | CNBC futures & indices. |
| **Futures** | Equity index, treasury, energy, metal & grain futures (`ES1!`, `NQ1!`, `YM1!`, `ZB1!`, …) | CNBC futures feeds. |
| **Indices** | Global stock indices (US `SPX`/`DJI` back to 1896/`NDX`/`RUT`/`VIX`, China `SSEC`/`CSI300`, Hong Kong `HSI`/`HSTECH`, Japan `N225`, Korea `KOSPI`, Germany `DAX`) & US Fear & Greed | Primary feed plus automatic alternative-source volume enrichment (e.g., `SSEC`, `CSI300`, `SPX` display real volume; indices with no volume anywhere such as `VIX` cleanly hide the Volume pane). |

---

## 4. Timeframes & Chart Styles

### 20 Timeframes
- **Hourly (local time, lazy-fetched on demand):** `1H`, `2H`, `3H`, `4H`, `6H`, `8H`, `12H`. Panning left automatically backfills older hourly history into IndexedDB.
- **Daily (UTC):** `1D`, `2D`, `3D`, `4D`.
- **Weekly (UTC, Monday-aligned):** `1W`, `2W`, `3W`.
- **Monthly (UTC, calendar-aligned):** `1M`, `2M`, `3M`, `4M`, `6M`.
- **Yearly (UTC):** `1Y`.

> **Tip:** Right-click anywhere on the chart and pick **Smaller Timeframe** or **Larger Timeframe** to step rapidly through timeframes without hunting the top strip.

### 7 Chart Styles
Click the candlestick style button next to the Symbol Picker to choose:
1. **Hollow Candles** *(default)* — Hollow green bodies when Close ≥ Open; solid red bodies when Close < Open.
2. **Candles** — Solid filled green and red candlestick bodies.
3. **Heikin-Ashi** — Smoothed trend candles computed from averaged OHLC.
4. **Bars (OHLC)** — Classic open-left / close-right bar chart.
5. **Line** — Clean continuous closing-price curve.
6. **Area** — Closing-price curve with translucent sky-blue gradient fill.
7. **Baseline** — Green above / red below the left-edge baseline price.

---

## 5. Moving Averages, MACD, Indicators & Signals

![Indicators and MA Configuration](guide/04_indicators_and_ma_config.png)

### Moving Averages (`MA1`–`MA5`) & Cross Markers
- Click **`MA`** in the top toolbar to toggle all moving averages on/off.
- Click the **`▾`** arrow beside **`MA`** to open **MA Periods**:
  - Customize all 5 SMA periods (`MA1`–`MA5`) independently for any timeframe (`1H` through `1Y`).
  - Click **`Apply to 1D–4D`** (or the active timeframe group) to copy your periods across the whole group, **`Reset 1D`** to restore one timeframe, or **`Reset all timeframes`**.
- **Individual visibility:** Click the small eye icon or any individual `MA1`–`MA5` label in the top-left MA legend on the chart to toggle individual lines without opening settings.
- **Intersection Cross Markers (`×`):**
  - Green `×` = bullish cross (faster MA crossing above slower MA); Red `×` = bearish cross.
  - Hover any `×` marker to see the exact pair, date, and crossover price.
  - **Current-bar highlight:** Whenever an MA cross occurs on the **current (latest) candle bar**, its `×` marker renders **thicker and bright blue** so active crossovers immediately stand out.

### MACD (`12, 26, 9`)
- Click **`MACD`** (or press `M`) to toggle the MACD pane.
- Displays the MACD line (blue), Signal line (amber), 4-tone momentum histogram (expanding/contracting green & red), and crossover `×` markers (also highlighted **thicker and blue** when crossing on the current candle bar).

### Extra Overlays & Oscillators (`Fx`)
Click **`Fx`** to enable additional technical tools:
- **Price Overlays:** Bollinger Bands (`20, 2`), EMA Ribbon (`9/21/50/200`), VWAP (`Day / YTD`), Supertrend (`10, 3`).
- **Sub-Panes:** Volume + `MA(3)` (on by default), RSI (`14`), Stochastic (`14, 3, 3`), ATR (`14`).
- Click **Reset pane heights** at the bottom of the `Fx` menu anytime after manually resizing dividers.

### Strategy Signal Markers (`1D`) & CLI
Use the **Signals** dropdown (in the toolbar or `•••` overflow menu) to overlay `1D` research signal triangles:
- **`Hybrid SAR`**, **`R2 Contrarian`**, **`S8c Long-Only`**, and **`Dip Watch`**.
- You can run the exact same zero-look-ahead strategies from the terminal on any crypto pair (e.g., in a daily cron job):
  ```bash
  python3 crypto_signal.py -p BTC-USD ETH-USD SOL-USD -s all
  ```

---

## 6. Compare / Overlay Symbols (Dual Scales & % Mode)

Overlay one or more symbols directly onto your active chart to spot divergences and relative strength — even when their prices differ by orders of magnitude.

![Dual-Scale Compare Overlay: BTC/USD with SPX](guide/03_compare_dual_scale.png)

### Concrete Example: Comparing `BTC/USD` (~$45,000) with `SPX` (~7,300)
1. Click the **`⊕` (Compare / Overlay)** icon in the top toolbar.
2. Choose scale mode at the top of the popover:
   - **`Separate scales` *(default)*** — Assigns each overlaid symbol its own independent Y-axis scale (shown as a color-coded secondary axis on the far right, e.g., blue `SPX 7,301.33`) so neither series gets squeezed flat!
   - **`Same % scale`** — Switches the chart to `%` mode so all series start at `0%` on the left edge for pure relative-return comparison.
3. Type `SPX` and click **S&P 500 Index**.
4. A colored pill **`● SPX 7,301.33 ×`** appears in the sub-header:
   - Click a pill (when comparing multiple symbols) to bring that symbol's scale to the secondary right Y-axis.
   - Drag vertically on the secondary Y-axis to zoom the overlaid series independently; double-click it to auto-fit.
   - Click **`×`** on a pill to remove the overlay.

---

## 7. Projected Candles & Draggable Elliott Waves

Preview how future price paths and Elliott Wave structures would affect your Moving Averages and MACD **before** they happen.

![Projected Candles with Elliott Wave Impulse 1-5](guide/05_projected_elliott_wave.png)

![Projected Candles & Elliott Wave Walkthrough](guide/demo_elliott_wave_projection.gif)

### Concrete Walkthrough: Sketching a 20-Bar Bullish Impulse Wave on `BTC/USD`
1. Click **`▾`** next to the **Projected Candles** button (the first tool on the top feature bar).
2. Ensure the switch at the top is **`On`** (you can click the main icon anytime to quickly hide/show projections).
3. Choose **Bars** (`20`, or type any number from `0` to `400`).
4. Enter a **Target price** (for example, `59259` for a +32% rally). Projected candles render in a softly shaded future region, and dashed extensions of `MA1`–`MA5` and `MACD` update live!
5. Pick a **Wave form**:
   - **`Straight`** — Smooth geometric trend line (no corrections).
   - **`Impulse 1–5`** — 5-wave motive move with adjustable turning points `1`, `2`, `3`, `4` (end point `5` fixed at Target price).
   - **`Diagonal 1–5`** — Overlapping contracting 5-wave diagonal.
   - **`Zigzag A–C`** — Sharp 3-wave correction with adjustable `A` and `B` turning points.
   - **`Flat A–C`** — Sideways 3-wave correction (`A`, `B` adjustable).
   - **`Triangle A–E`** — 5-wave contracting consolidation (`A`–`D` adjustable).
6. **Customize Wave Turning Points:**
   - **Directly on the chart:** Hover any numbered/lettered circular pivot handle (`1`, `2`, `3`, `4` or `A`, `B`, …) until the cursor turns into a grab hand, then drag it to any bar and price! (Press `Esc` while dragging to cancel.)
   - **Exact coordinates:** Edit the **Bar** or **Price** inputs under **Turning points** in the popover.
   - Click **`Reset pts`** to snap back to Fibonacci default ratios, or **`Reset to default`** to return to `3 · flat`.
7. Projections save **per symbol** and automatically scale when you switch timeframes!

---

## 8. Drawing Tools, Layers, Locking & Chart Notes

![Drawings, Behind-Bars Layer, Locking, and Note List](guide/06_drawings_lock_layer.png)

![Drawing Tools, Layering, and Locking Walkthrough](guide/demo_drawings_lock_layer.gif)

### All 11 Tools on the Left Drawing Rail
| Tool | Shortcut | How to Place & Use |
| --- | --- | --- |
| **Cursor / Crosshair** | `1` or `Esc` | Default selection, pan, and crosshair inspection mode. |
| **Trendline** | `Alt+T` | Click start point → click end point. Toggle right extension via **`Ext`** in the drawing bar. |
| **Ray** | `Alt+E` | Click origin → click direction; extends infinitely rightward. |
| **Parallel Channel** | `Alt+C` | **3 clicks:** start of Line A → end of Line A → channel width (Line B). Left & right extensions start enabled (`Ext L` / `Ext R`). Features **6 handles** (endpoints rotate/resize keeping width constant; midpoints adjust channel width independently). |
| **Horizontal Line** | `Alt+H` | 1 click at target price; shows a colored price pill on the right Y-axis. |
| **Horizontal Ray** | `Alt+J` | 1 click; extends rightward from that bar with a right-axis price pill. |
| **Vertical Line** | `Alt+V` | 1 click; spans vertically across Price, MACD, Volume, and all oscillator panes. |
| **Text Label** | `Alt+N` | 1 click → type inline text → `Enter` to save. Double-click later to edit; hover-dwell zooms text 2×. |
| **Note Marker** | `Alt+M` | 1 click on **any pane** (Price, Volume, MACD, RSI, Stoch, ATR) → write multi-line note (`Ctrl/Cmd+Enter` to save). Scoped to the timeframe where it was created. |
| **Price Range** | `Alt+P` | Click point 1 → click point 2 to display persistent `$` and `%` span. Hover-dwell zooms label 2×. |
| **Price Target** | `Alt+R` | **4 clicks:** `top` → `left` → `right` (defines neckline + height) → `break` (constrained along the neckline or its dotted extension, projecting equal height to the target price). |
| **Measure / Ruler** | `Shift+Drag` | Click-drag between any two bars to measure `$` change, `%` change, bar count, calendar duration, and cumulative volume. |

### Magnet Mode (Snapping to OHLC)
- Click the **Magnet** icon on the left rail to toggle OHLC snapping on/off.
- Click the tiny corner triangle (or right-click the Magnet icon) to select:
  - **`Strong Magnet` *(default when on)*** — Always snaps to the nearest candle Open/High/Low/Close.
  - **`Weak Magnet`** — Snaps when cursor is within 18 px of OHLC.
  - **`Off`** — Completely free cursor placement.

### Formatting Bar (Selected Drawing Options)
Click any drawing to select it and reveal its formatting toolbar in the sub-header:
- **Colors:** 6 curated swatches (Blue, Slate, Green, Red, Amber, Pink).
- **Line Width & Style:** `1px`, `1.5`, `2.5` and Solid (`—`), Dashed (`---`), Dotted (`···`).
- **Extensions:** `Ext` (Trendline/Ray/Price Target) or `Ext L` / `Ext R` (Parallel Channel).
- **Timeframe Visibility (`All TF`):** Click to restrict a drawing to specific timeframes (`All`, `Only 1D`, `≤ 1D`, `≥ 1D`, or individual timeframe chips/groups).
- **Layer (`Front` / `Behind`):** Toggle whether the drawing renders **on top of** or **behind** candle bars.
- **Lock (`Lock` / `Locked`):** Protect the drawing from any further changes until unlocked.
- **`Clone`:** Duplicates the drawing slightly offset (cloning a locked drawing always creates an **unlocked** copy).
- **`Del`:** Deletes the drawing (with confirmation prompt; shortcut `Delete` or `Backspace`).

### Changing Drawing Layer (`Front` vs `Behind` Candle Bars)
When support/resistance lines, channels, or notes pass right through candles, you can push them **behind** the bars so every candle body and wick stays 100% visible:
1. Select the drawing and click **`Front`** in the drawing bar (it highlights sky-blue and reads **`Behind`**), **or** right-click the drawing and choose **`Send behind bars`**.
2. The drawing immediately moves underneath candlesticks, Moving Averages, Volume bars, and sub-pane indicator curves.
3. While actively selected, its circular drag handles remain on top so you can still adjust it easily; once deselected, the candle bars sit completely unobstructed on top.
4. Click **`Behind`** (or right-click → **`Bring on top of bars`**) anytime to move it back in front.

### Locking Drawings (`Lock` / `Locked`) & Global Lock
Prevent accidental moves, resizes, style edits, or deletions on important levels:
- **Per-Drawing Lock:** Select any drawing and click **`Lock`** in the drawing bar (or right-click → **`Lock drawing`**, or click **`Lock`** inside a Note Marker popover).
  - A crisp **padlock badge** appears on the chart (subtle when unselected, sky-blue when selected) and a **`Locked`** badge appears in the Note List.
  - All mutating controls (color, width, style, extensions, visibility, layer, edit, delete, dragging, `Delete` key) are disabled and blocked until you click **`Locked`** (or right-click → **`Unlock drawing`**).
  - Clicking **Remove all drawings** (trash icon on the left rail) **preserves all locked drawings** and only removes unlocked ones!
- **Global Lock:** Click the padlock icon on the left drawing rail (**Lock all drawings**) to temporarily freeze every drawing on the chart at once.

### Note Markers & the Note List Panel (`Alt+L`)
- Click any Note Marker on the chart to read it in a floating popover. Use **`− 13px +`** to resize note text (`10px`–`28px`), **`Lock`** to freeze it, or **`Edit`** to modify.
- Open the **`Notes`** side-panel tab (`Alt+L`) to browse every note across **all symbols and timeframes**:
  - Filter by symbol or timeframe, sort **Newest ↓** / **Oldest ↑**, or click **`+ Add`**.
  - Click any note card to jump straight to its symbol, timeframe, pane (auto-opening MACD/RSI/Volume if hidden), and exact bar!

---

## 9. Bar Replay & Paper Trading Simulator

Practice price-action reading and trade execution on historical candles — either on a chosen chart/date (**Manual Replay**) or completely blind on a hidden randomized symbol (**Blind Random Replay**) with an integrated **Paper Trading** account.

![Bar Replay & Paper Trading Demo](replay_paper_demo.gif)

### Part A: Manual Bar Replay
1. Click **`Bar Replay`** in the top toolbar to open the docked replay control bar beneath the chart (automatically resizing the canvas so Price, MACD, and Volume are never covered).
2. Click any historical candle on the chart to slice history at that bar. Live feeds pause automatically.
3. Control playback:
   - **`‹` / `›`**: Step backward or forward one bar in the active timeframe.
   - **`Play` / `Pause`**: Auto-advance at **`1×`** *(default, 800 ms)*, **`2×`** *(350 ms)*, or **`5×`** *(120 ms)*.
   - **`Jump`**: Pick a different starting candle on the chart.
   - **`Paper`**: Open/close the Paper Trading panel during manual replay.
   - **`Exit`** (or `Esc`): Exit replay and resume live data.
4. **Strict Cross-Timeframe Consistency:** History is cut at the underlying daily/hourly series *before* resampling into higher timeframes. Switching between `1D`, `1W`, and `1M` mid-replay always shows the exact same closing price with zero future-candle leakage.

### Part B: Blind Random Bar Replay
Eliminate hindsight bias by practicing on an unknown asset:
1. Open **Bar Replay** and select a symbol pool:
   - **`Mix`** *(default — watchlists + liquid markets)*, **`Watchlist`**, **`All (24k)`**, **`US`**, **`HK/CN`**, **`Crypto`**, **`FX/Fut`**, or **`Indices`**.
2. Click **`Random`**. The app picks a random symbol and starts uniformly between **35% and 50%** of its daily history:
   - Symbol name (`HIDDEN`), URL hash (`#BLIND`), browser title, and real prices are hidden; prices are normalized so the starting candle closes at **`100.00`**.
   - Dates display without the year as **`<Weekday> <d>/<Mon>`** (e.g., `Mon 5/Dec`, `Fri 28/Feb`) so you can spot weekly/monthly closes without guessing the year. The latest bar's date stays pinned in a sky-blue X-axis pill.
   - Drawings made during blind replay stay isolated in memory so they never leak onto your real charts.
3. Click **`Reveal`** anytime (or right-click → **`Reveal hidden symbol`**) to reveal the real ticker, real `YYYY-MM-DD` dates, and real prices at the exact current bar — keeping your replay and paper trades running with identical P&L!

### Part C: Paper Trading Simulator
Clicking **`Random`** automatically opens the **`Paper`** side-panel tab with a fresh **`$100,000`** virtual account (customizable via **`Start $`**).

**1. Active Position, Stop Loss, Execution Markers & Trade History on `1D`:**
![Blind Random Replay and Paper Trading on 1D](blind_replay_paper_trading.png)

**2. Switching to `1W` Mid-Trade (Consistent Close & P&L; `1D`-Only Markers Cleanly Hidden):**
![Multi-Timeframe Replay on 1W](replay_multi_timeframe.png)

**3. After Clicking `Reveal` (Real Symbol, Dates & Prices Rescaled Seamlessly):**
![Revealed Replay Session](replay_revealed.png)

#### Concrete Paper Trading Workflow
1. Choose order type: **`Market`**, **`Limit`**, or **`Stop`**.
2. Select position size: **`10%`**, **`25%`** *(default)*, **`50%`**, **`100%`**, or type any custom `%` of current equity.
3. *(Optional)* Set **`Stop Loss`** and **`Take Profit`** — type prices manually OR click the **`⌖`** crosshair button next to any Entry / SL / TP input and click directly on the chart!
4. **Right-Click Shortcuts:** Right-click any price level on the chart during replay to pre-fill **Paper: Buy/Sell Limit or Stop** or immediately set **Position SL / TP** at that exact level.
5. Click **`Buy / Long`** or **`Sell / Short`**. Entry (solid), SL/TP (dashed), and pending order (dotted) lines show right-axis price tags only (never blocking candles). Trade markers (`▲` / `▼`) appear on `1D` and hide automatically on other timeframes.
6. Step forward (`›` or `Play`): every newly revealed underlying bar is evaluated chronologically (handling gap opens, Limit/Stop triggers, and SL/TP fills even if you're viewing `1W` or `1M`). Stepping back (`‹`) cleanly rewinds fills and account equity!
7. Manage open positions with **`Close 50%`**, **`Close All`**, **`Reverse`**, or live **`Position SL` / `Position TP`** edits. Review **Equity**, **Unrealized/Realized P&L**, **Win Rate**, **Profit Factor**, **Max Drawdown**, and **Trade History** in real time.

---

## 10. Correlation Chart

Measure how closely any two assets move together over time — ideal for portfolio hedging, macro analysis, and cross-asset confirmation.

![Correlation Chart: BTC/USD vs SPX](guide/07_correlation_chart.png)

### Concrete Walkthrough: Measuring `BTC/USD` vs `SPX` Correlation
1. Click the **Correlation** icon in the top toolbar (or press **`Alt+K`**).
2. Pick **Symbol A** (blue pill, defaults to your active chart) and **Symbol B** (amber pill, defaults to `SPX` or `BTC/USD`). Click **`⇄`** to swap them.
3. Configure analysis controls:
   - **TF:** `1D`, `1W`, or `1M`.
   - **Window:** Rolling correlation window (`20`, `30`, `60`, `90`, `180`, or custom `5–500` bars).
   - **Mode:** **`Returns`** *(standard Pearson `r` of period percentage returns)* or **`Price`** *(Pearson `r` of raw price levels)*.
   - **Range:** Visible lookback (`3M`, `6M`, `1Y`, `2Y`, `5Y`, `ALL`).
4. Read the **6-Tier Correlation Strength Badge** & stats strip:
   - **Strong Positive** (`r ≥ +0.70`), **Medium Positive** (`+0.30 ≤ r < +0.70`), **Weak Positive** (`0 ≤ r < +0.30`), **Weak Negative** (`-0.30 < r < 0`), **Medium Negative** (`-0.70 < r ≤ -0.30`), **Strong Negative** (`r ≤ -0.70`).
   - Stats cards show **Latest Rolling `r`**, **Overall `r`**, **`R²` (explained variance)**, **Beta (OLS slope)**, **Rolling Min / Avg / Max**, and **Same-Direction Bars %**.
5. Hover any of the 3 synchronized charts — **Rolling `r`**, **Rebased `%` Performance**, and **Scatter + OLS Regression** — to inspect exact date values, or click **`Export PNG`** to save the full dashboard.

---

## 11. Volatility Chart

Analyze how volatile any instrument is right now compared to its historical distribution and across timeframes.

![Volatility Chart: BTC/USD Multi-Timeframe HV](guide/08_volatility_chart.png)

### Concrete Walkthrough: Checking `BTC/USD` Volatility Regime
1. Click the **Volatility Chart** icon (or press **`Alt+U`**).
2. Choose any symbol via the top pill (defaults to your active chart).
3. Select:
   - **TF:** `1H`, `4H`, `1D`, `1W`, or `1M`.
   - **Metric:**
     - **`HV (Ann%)`** — Annualized close-to-close log-return volatility.
     - **`Parkinson`** — Annualized High–Low range volatility (captures intraday swings missed by close-to-close).
     - **`ATR%`** — Wilder Average True Range expressed as `%` of close per bar.
   - **Window:** `10`, `14`, `20`, `30`, `60`, `90`, or custom (`3–365`).
   - **Range:** `3M`, `6M`, `1Y`, `2Y`, `5Y`, `ALL`.
4. Read the regime badge (e.g., `Low`, `Normal`, `Elevated`, `High`, `Extreme High (100th)`), **1σ expected bar move (`%` and `$`)**, **Percentile Rank**, and **Max Bar Swing**.
5. In the bottom-right panel, toggle between **`Multi-TF`** (comparing `1H`, `4H`, `1D`, `1W`, `1M` side-by-side against their averages), **`Term`** (volatility term structure across windows), and **`Dist`** (bar return distribution histogram). Click **`Export PNG`** to download.

---

## 12. Trading History Review

Import your real brokerage execution history (Fidelity CSV or generic CSV), automatically sanitize and match trades, and visually review every entry and exit right on the candlestick chart!

![Trading History Review: BITU 2x ETF auto-routed to BTC/USD chart](guide/09_trading_history_review.png)

![Correlation, Volatility, and Trading History Review Walkthrough](guide/demo_analytics_and_trades.gif)

### Concrete Walkthrough: Importing & Reviewing Fidelity Trades (Including Leveraged ETFs)
1. Click the **Trading History** icon in the top toolbar (or press **`Alt+Y`**) to open the **`Trades`** side-panel tab.
2. Click **`Import CSV…`** and select your brokerage CSV file (for example, Fidelity's `Trading History.csv`).
3. **Automatic Sanitization & FIFO Accounting:**
   - Filters out non-trade rows (dividends, transfers, money-market sweeps such as `SPAXX`, and option contracts).
   - Preserves fractional shares and accurately matches both **LONG** (`Buy → Sell`) and **SHORT** (`Sell Short → Buy to Cover`) trades using FIFO, including partial closes and still-open positions.
   - Displays summary stats (**Net P&L**, **Win Rate**, **Trades**, **Profit Factor**) plus symbol, outcome (`Wins`/`Losses`/`Open`), and sort filters.
4. **Click any trade in the list** (e.g., `BITU  23d  →BTC  +$870.00 (+20.47%)`):
   - **Automatic Leveraged ETF Routing:** For 2×/3× bull/bear ETFs (such as `BITU` → `BTC/USD`, `ETHU`/`ETHD`/`ETHT` → `ETH/USD`, `TQQQ`/`SQQQ` → `QQQ`, `SOXL`/`SOXS`/`USD` → `SOXX`), the chart automatically jumps to the **underlying asset chart** so you see true price structure! Click **`View BITU`** inside the popup anytime if you want to toggle to the ETF's own chart.
   - Jumps to the trade's exact dates on **`1D`**, shades the holding window, plots entry/exit markers, and opens a compact, legible **Trade Review Popup** showing Open/Close prices & dates, Profit ($ and %), holding days, quantity, cost/proceeds, and multi-leg fills.
   - Use **`‹`** / **`›`** in the popup to step through your entire trade log rapidly.
   - **Timeframe Anchoring:** While reviewing a trade, switching to `4H`, `1W`, or any other timeframe keeps the chart **anchored on the trade's open/close window** instead of snapping back to today's candle!

---

## 13. Automatic Data Anomaly Detection & Repair

Public market feeds occasionally contain corrupted prints (e.g., 100× single-bar volume glitches, impossible outlier wicks, or multi-month frozen zero-volume flatlines during exchange suspensions).

![Data Anomaly Detection and Repair Marker on BTC/USD 1D](guide/10_anomaly_repair.png)

### How It Works
- On **`1D` and higher timeframes** (`1D`–`1Y`), MyTradingGears automatically scans loaded bars for extreme price spikes, volume spikes, and frozen stale-flatline ranges — repairing them non-destructively (including pulling clean replacement bars from Binance/OKX when Coinbase has stale flatlines).
- **Intraday timeframes (`< 1D`, i.e. `1H`–`12H`) are intentionally left untouched** without anomaly fixes.
- Whenever anomalies are detected on a chart, a sky-blue pill appears at the top-right (e.g., **`F  2 anomalies fixed  ↳`**):
  - Click **`↳`** to jump directly to each anomaly on the chart.
  - Hover any blue **`F`** (fixed) or amber **`!`** (raw) marker on the Price or Volume pane to compare the **repaired vs original raw OHLCV values** and repair reason.
  - Click an individual marker to toggle the fix on/off for that specific bar/range, or click the top-right pill to toggle all repairs globally.

---

## 14. Watchlists, Symbol Details & Price Alerts

![Watchlist Manager and Symbol Details](guide/11_watchlist_hover.png)

### Curated Default Watchlists
Open the **`Watchlist`** side panel (press **`Alt+W`**) and click the watchlist name dropdown at the top to switch between built-in lists or create your own:
- **`Watchlist`** — Your personal default mix of major Crypto, US tech/ETFs, and crypto market-cap indices.
- **`Crypto`** — All crypto indices & major cryptocurrencies ordered by market cap (descending).
- **`Stock Indices`** — Major equity indices across the US, China, Hong Kong, Japan, and Korea.
- **`Commodities`** — Oil, Natural Gas, Gold, Silver, Copper, Platinum, Wheat, Corn, and major commodity indices.

### Managing Watchlists & Rows
- Click **`+ Add current`** to add the active chart symbol, or **`+ New watchlist…`** / **`Rename`** in the watchlist dropdown.
- Adjust row font size (`− 12px +`) inside the watchlist dropdown.
- **1.5× Hover Preview:** Hover over any inactive row in the watchlist to pop up a **1.5× enlarged** quote summary (automatically hidden for the symbol already displayed on the chart).
- **Reordering & Row Actions:**
  - Drag and drop rows directly to reorder.
  - **Right-click any row** for quick actions: **Move to top** / **Move to bottom** *(keeps your scroll position right where you are without jumping)*, **Open in new tab**, **Compare on chart**, or **Remove from watchlist**.
- **Collapsible Details Box:** Click **`Details`** to show or hide key stats (`52W High/Low`, `Prev Close`, `Rel Vol (20)`, `RSI (14)`, `ATR (14)`) for the active symbol.

### Price Alerts (`Alt+A`)
- Enable **`Show Alerts tab`** inside the Watchlist dropdown (or press **`Alt+A`**), or right-click any price level on the chart and pick **`Add alert at $...`**.
- Choose **`Crossing`**, **`Crossing Up`**, or **`Crossing Down`**, add an optional note, toggle **`Sound`**, and receive live toast + beep + browser notifications while the tab is open. Active alerts draw as amber dashed lines on the price pane.

---

## 15. Multi-Chart Layouts, Snapshots & State Backup

### Multi-Chart Split View
![2x2 Multi-Chart Grid Layout](guide/12_multi_chart_split.png)

1. Click the **Chart Layout** icon in the top toolbar (or `•••` overflow menu).
2. Choose **`Single (1 × 1)`**, **`Side-by-side (1 × 2)`**, **`Stacked (2 × 1)`**, or **`Grid (2 × 2)`**.
3. Each pane runs independently with its own symbol, timeframe, scale, indicators, and live feed!

### Snapshots & Fullscreen
- **Save Snapshot (Camera icon):** Downloads a crisp PNG image of the entire chart canvas (including indicators, drawings, and active overlays).
- **Fullscreen:** Expands the workspace to full screen.

### Persistent Data & Backup (`user_state.json`)
Click the **Data & Backup** (floppy disk) icon in the top toolbar (or `•••` menu) to manage everything you've created (watchlists, drawings, notes, alerts, MA periods, projected candles, trading history, and settings):
1. **Browser Storage (Always On):** Automatically saves to `localStorage` and synchronizes live across multiple open browser tabs.
2. **Auto-Save to Local File on `file://` (Chrome / Edge):** Under *Auto-save to local file*, click **`Link file…`** (to connect an existing `user_state.json`) or **`New file…`** (to create one). Every subsequent change auto-saves directly to disk via the File System Access API. After restarting Chrome, simply click **`Reconnect`** once to resume auto-saving.
3. **Manual Backup:** Use **`Export…`** to download `user_state.json` and **`Import…`** to restore or move your workspace to another computer.
4. **Optional Local Server:** Running `python3 serve_market_charts.py` reads and writes `user_state.json` automatically with no browser permission prompt.

---

## 16. Complete Keyboard Shortcuts Reference

| Category | Shortcut | Action |
| --- | --- | --- |
| **Navigation** | `/` | Open Symbol Picker |
| | `Alt+G` | Open `Go to…` date jump |
| | `←` / `→` | Pan chart left / right |
| | `+` / `-` | Zoom in / zoom out |
| | `Double-click chart` | Reset chart view (toggle full history / default zoom) |
| | `Double-click price axis` | Reset price scale to Auto-fit |
| **Chart & Panels** | `L` | Toggle Logarithmic / Linear price scale |
| | `M` | Toggle MACD pane |
| | `Alt+W` | Toggle Watchlist side panel |
| | `Alt+L` | Toggle Note List side panel |
| | `Alt+Y` | Toggle Trading History side panel |
| | `Alt+A` | Toggle Alerts side panel |
| | `Alt+K` | Open Correlation Chart modal |
| | `Alt+U` | Open Volatility Chart modal |
| **Drawing Tools** | `1` | Switch to Cursor / Crosshair tool |
| | `Alt+T` / `Alt+E` | Trendline / Ray |
| | `Alt+C` | Parallel Channel |
| | `Alt+H` / `Alt+J` / `Alt+V` | Horizontal Line / Horizontal Ray / Vertical Line |
| | `Alt+N` / `Alt+M` | Text Label / Note Marker |
| | `Alt+P` / `Alt+R` | Price Range / Price Target |
| | `Shift+Drag` | Measure / Ruler tool |
| | `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` | Undo / Redo drawing |
| | `Delete` / `Backspace` | Delete selected unlocked drawing |
| **General** | `F1` | Open User Guide (`docs/user_guide.html`) |
| | `Esc` | Close popover/menu → cancel active tool/picker → deselect drawing → exit Bar Replay |

---

## 17. Troubleshooting & FAQ

- **Why is a crypto chart still streaming when Coinbase has an outage?**
  MyTradingGears automatically fails over to public backup exchanges (Binance Vision, OKX, Kraken, Bitstamp, Binance.US) whenever Coinbase disconnects or stalls, and checks Coinbase every 30 seconds to switch back automatically once it recovers.
- **Why does the Volume pane disappear for some symbols (like `VIX` or Fear & Greed)?**
  Some indices do not publish volume on any data source. For symbols with alternative volume sources (such as `SSEC`, `CSI300`, and `SPX`), the app automatically enriches volume; if no source provides volume, the Volume pane auto-hides to give more room to Price and MACD.
- **Why can't I drag, recolor, re-layer, or delete a drawing?**
  Check whether the drawing has a padlock badge (**per-drawing Lock** — click **`Locked`** in the drawing bar or right-click → **`Unlock drawing`**) or whether the padlock icon on the left rail (**Lock all drawings**) is highlighted.
- **Why didn't my anomaly fix pill appear on `1H` or `4H`?**
  Price and volume anomaly repairs are applied only on `1D` and higher timeframes; intraday (`< 1D`) bars are always displayed raw.
- **How do I keep `user_state.json` synced across machines?**
  Export `user_state.json` (or link it in a synced folder via **Data & Backup → Link file…**). Note that `user_state.json` is `.gitignore`d so your personal watchlists, notes, and trade history stay private and are never committed to Git.
