# MyTradingGears — Complete User Guide & Manual

**English** | [简体中文](USER_GUIDE_zh.md)

Welcome to the complete user manual for **MyTradingGears** (`market_charts.html`), a fast, zero-dependency, multi-asset HTML5 Canvas charting and market-analysis workspace that runs directly from `file://` in your browser, as a 1-click standalone desktop app (ChromeOS / Linux / macOS), or as a TradingView-style Android mobile app — with no API keys and no external JavaScript libraries.

---

## Table of Contents

1. [Getting Started, Running Modes, Themes & Language](#1-getting-started-running-modes-themes-language)
2. [Workspace Overview, Toolbar Reordering & Panel Controls](#2-workspace-overview-toolbar-reordering-panel-controls)
3. [Finding & Switching Markets (Symbol Picker & Symbol Info)](#3-finding-switching-markets-symbol-picker-symbol-info)
4. [Timeframes & Chart Styles (Hollow Candles / Line Switch)](#4-timeframes-chart-styles-hollow-candles-line-switch)
5. [Moving Averages, MACD, Indicators & Signals](#5-moving-averages-macd-indicators-signals)
6. [Compare / Overlay Symbols (Dual Scales & % Mode)](#6-compare-overlay-symbols-dual-scales-mode)
7. [Projected Candles & Draggable Elliott Waves](#7-projected-candles-draggable-elliott-waves)
8. [Drawing Tools, Classical Chart Patterns, Layers, Locking & Chart Notes](#8-drawing-tools-classical-chart-patterns-layers-locking-chart-notes)
9. [Signal Screener & All-Timeframe Market Data Sync](#9-signal-screener-all-timeframe-market-data-sync)
10. [Bar Replay & Paper Trading Simulator](#10-bar-replay-paper-trading-simulator)
11. [Correlation Chart](#11-correlation-chart)
12. [Volatility Chart](#12-volatility-chart)
13. [Trading History Review](#13-trading-history-review)
14. [Automatic Data Anomaly Detection & Repair](#14-automatic-data-anomaly-detection-repair)
15. [Watchlists, Extended-Hours Quotes & Price Alerts](#15-watchlists-extended-hours-quotes-price-alerts)
16. [Multi-Chart Layouts, Snapshots & Cross-Device Sync](#16-multi-chart-layouts-snapshots-cross-device-sync)
17. [Android Mobile App](#17-android-mobile-app)
18. [Complete Keyboard Shortcuts Reference](#18-complete-keyboard-shortcuts-reference)
19. [Troubleshooting & FAQ](#19-troubleshooting-faq)

---

## 1. Getting Started, Running Modes, Themes & Language

### Option A: Open Directly (No Server Needed)
Double-click `market_charts.html` or open it in Chrome/Edge via `file://`:
- All UI code, crypto index histories, and 24,000+ symbol directories are bundled inside the single HTML file.
- Live quotes and candle history fetch directly from public market feeds and cache locally in your browser's IndexedDB (`tv_candles_v1`, `tv_dividends_v1`).
- Watchlists, drawings, notes, toolbar order, and settings save automatically in `localStorage` and can auto-save to a local `user_state.json` file or sync via GitHub (see [Section 16](#16-multi-chart-layouts-snapshots-cross-device-sync)).

### Option B: Run with Local Auto-Save & SQLite Cache Server
```bash
python3 serve_market_charts.py
```
- Opens `http://127.0.0.1:8765/market_charts.html` (use `--port <N>` or `--no-open` to customize).
- Automatically syncs `user_state.json` on disk with atomic writes, powers the local SQLite WAL candle & indicator cache (`market_data_cache.sqlite`), and enables optional LAN Sync & Cross-Device Synced File mode.

### Option C: 1-Click Standalone Desktop App (ChromeOS, Linux & macOS)
Run MyTradingGears as a dedicated chromeless desktop application with its own pinned shelf/dash icon (`StartupWMClass=MyTradingGears`), embedded auto-save + SQLite cache server, single-instance reuse, and clean shutdown on window close:
```bash
python3 mytradinggears_app.py                     # Launch standalone desktop app directly
python3 desktop/install_desktop_launcher.py       # Install 1-click Launcher / Shelf shortcut (alias: python3 install_chromeos.py)
python3 desktop/install_desktop_launcher.py --uninstall
```
- On **ChromeOS (Crostini)**, run the installer once, open **Launcher → Linux apps → right-click MyTradingGears → Pin to shelf** for 1-click launch.

### Option D: Android Mobile App
Install the signed release APK (`MyTradingGears.apk`) from GitHub Releases for a TradingView-style mobile experience with Watchlist-first launch, 1D intraday overview, full touch bar chart, cross-device sync, offline user guides, and in-place updates (see [Section 17](#17-android-mobile-app)).

### Theme Mode (`System` / `Light` / `Dark`) & Language (`EN` / `中`)
- **Theme Mode:** Click the **Theme** icon in the top toolbar (or `•••` overflow menu / Android **Menu → Appearance**) to cycle **`System` → `Light` → `Dark`**. Your choice persists across reloads (`tv.theme`). Browser chrome (headers, rails, side panels, watchlists, modals) switches smoothly while the chart canvas remains crisp pure white (`#ffffff`) for maximum candle and indicator clarity.
- **Language Switch:** Click **`EN` / `中`** in the top toolbar (or `•••` menu, or **Right-click chart → Switch to 简体中文 / Switch to English**). Saved in `tv.lang` and synchronized across tabs; pressing **`F1`** or clicking **`?`** automatically opens the matching English (`docs/user_guide.html`) or Simplified Chinese (`docs/user_guide_zh.html`) manual.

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
python3 sync_market_data.py          # CLI background market data & indicator sync
python3 build_market_charts.py       # Rebuild market_charts.html & HTML User Guides
```

---

## 2. Workspace Overview, Toolbar Reordering & Panel Controls

![Workspace Overview](guide/01_workspace_overview.png)

### Layout Regions
| Region | What It Contains |
| --- | --- |
| **Top Header** | Symbol Picker (`BTC/USD ▾`), 1-click Chart Style switch (**Hollow Candles ↔ Line**), 20 Timeframe buttons (`1H`–`1Y`), Customizable Single-Line Feature Toolbar, and Live Feed status pill (`Live` / `Syncing` / `After-Hrs` / `Snapshot` — click to pause/resume live updates). |
| **Single-Line Feature Toolbar** | Enlarged controls ordered by your preference (default: **Projected Candles → Correlation → Bar Replay → MA / MACD → Trading History → Compare → Volatility → Signal Screener → Indicators (Fx) → Watchlist → Notes → Signals → Layout → Snapshot → Data & Backup → Fullscreen → User Guide (`?`) → Theme → Language**). Lower-priority items spill cleanly into the **`•••`** overflow menu. |
| **Sub-Header Strip** | Left: real-time **OHLCV & change readout** for the hovered (or latest) candle. Right: **Selected Drawing Bar** (appears whenever a drawing or note is selected), **Replay badge**, and active **Compare pills**. |
| **Left Drawing Rail** | All drawing tools including the **Classical Chart Patterns** flyout (9 patterns) and Measure ruler, Magnet mode (`Strong` / `Weak` / `Off`), **Lock All Drawings**, **Hide/Show Drawings**, **Undo**, **Redo**, and **Remove All Drawings**. |
| **Main Chart Stage** | Pure white (`#ffffff`) 2-layer batched canvas stacked **Price → MACD → Volume → RSI → Stoch → ATR** (Volume auto-hides for instruments without volume data). MACD & Volume panes feature upper-right **Minimize (`−`)** and **Maximize (`□`)** buttons. Hovering shows a **1.5× enlarged price pill** on the right Y-axis and date/time pill on the bottom X-axis. |
| **Right Side Panel** | Switch between **Watchlist** (with collapsible **Details** card), **Notes** (`Alt+L`), **Trades** (`Alt+Y`), **Paper** (during replay), and optional **Alerts** (`Alt+A`). |
| **Bottom Status Bar** | **`Go to…`** date jump (`Alt+G`), background Market Data Sync progress pill (when syncing), shortcut hints, data provider & local clock, **`ADJ`** dividend-adjustment toggle, price scale buttons (**`Lin`**, **`Log`**, **`%`**), and **`A`** (Auto-fit price axis). |

### Customizing Top-Right Toolbar Order
Reorder any feature button so your most-used tools always stay visible on the main toolbar instead of spilling into `•••`:
- **Drag & drop directly on the top-right bar:** Grab any toolbar icon and drag it left or right to its new slot.
- **Arrange Toolbar panel:** Click **`•••` → `Arrange Toolbar…`** to drag rows, click `↑` / `↓` / `⤒` (Move to top), see which icons currently sit **`On bar`** vs **`In •••`**, or click **`Reset`** to restore the default order.
- Your custom icon order saves automatically (`tv.toolbarOrder`) and persists across reloads and cross-device sync.

### Maximizing & Minimizing MACD and Volume Panels
Both the **MACD** and **Volume** sub-panes include compact window controls in their upper-right corner:
- Click **`−`** (**Minimize**) to collapse the panel down to a slim header bar, giving extra vertical height to the Price chart (click `+` to restore).
- Click **`□`** (**Maximize**) to expand MACD or Volume full-height across the chart area for detailed inspection; click again (or press **`Esc`**) to restore all panes.
- You can also drag any horizontal pane divider manually or click **`Fx → Reset pane heights`**.

### Core Navigation & Right-Click Chart Menu
- **Pan & Zoom:** Drag horizontally to pan (or press `←` / `→`); scroll wheel / pinch or press `+` / `-` to zoom (visible bar count is preserved across symbol & timeframe switches). Drag vertically on the right price axis for manual Y-scale; double-click the axis or click **`A`** to re-enable Auto-fit. Double-click empty chart space to toggle full history / default zoom.
- **Jump to Date:** Click **`Go to…`** (`Alt+G`), enter a date, and press `Enter`.
- **Right-Click Chart Menu:**
  - **Smaller Timeframe** / **Larger Timeframe** — step smoothly up or down through all 20 timeframes.
  - **Symbol Info (`Alt+I`)** — open detailed instrument description, ETF underlying ticker, and key metrics.
  - **Add to Watchlist…** — add the current symbol to **any** existing watchlist in one click.
  - **Add horizontal line at `$...`** / **Add alert at `$...`** / **Copy price (`$...`)**.
  - Drawing-specific actions when right-clicking a drawing (**Lock/Unlock**, **Send behind / Bring on top of bars**, **Visibility on timeframes…**, **Hide/Show target level**, **Flip target direction**, **Edit note…**, **Delete**).
  - **Open in new tab**, **Reset price scale (Auto)**, **Reset chart view**, **User Guide (`F1`)**, and **Switch to 简体中文 / Switch to English**.

### Inspecting Any Candle (Candle Click Inspector)
Click directly on any candle's body or wick to open the floating **Candle OHLC Inspector**:

![Candle Click Inspector](guide/01b_candle_inspector.png)

- Highlights the selected bar across all panes with a light sky-blue vertical band.
- Displays **Date**, **Timeframe**, **Change ($ and %)**, **Open / High / Low / Close**, **Open→Close move**, **High–Low Range ($ and %)**, and **Volume**.
- Use **`‹`** and **`›`** in the popup header to step backward or forward candle-by-candle; press `Esc` or click **`×`** to close.

### Scales & Dividend Adjustment
- **`Log` (default):** Equal vertical distance = equal percentage change (`L` toggles `Log` ↔ `Lin`).
- **`Lin`:** Equal vertical distance = equal dollar amount.
- **`%`:** Measures percentage change relative to the leftmost visible bar.
- **`ADJ` (stocks & ETFs):** Enabled by default; automatically adjusts historical OHLC bars for cash dividends in the background (cached in IndexedDB). Click **`ADJ`** to toggle on/off.

---

## 3. Finding & Switching Markets (Symbol Picker & Symbol Info)

Press **`/`** anywhere on the chart (or click the symbol button in the top-left corner) to open the **Symbol Picker**:

![Symbol Picker searching Gold across multi-asset categories](guide/02_symbol_picker.png)

### Concrete Example: Finding Gold Across Markets
1. Press **`/`** and type `Gold`.
2. Instant ranked results appear across every market simultaneously:
   - **`GC1!`** — Gold Futures (`COMEX`)
   - **`XAU/USD`** — Spot Gold / USD (`METAL`)
   - **`SPGSGC`**, **`XAU.IDX`**, **`GDM`**, **`HUI`** — Gold & Gold-Miners Commodity Indices
   - **`GLD`**, **`GOLD`** — Gold ETFs and mining equities
3. Use `↑` / `↓` and `Enter` (or click) to open any instrument.

### Detailed Symbol Info Modal (`Alt+I`)
Right-click anywhere on the bar chart and choose **`Symbol Info`** (or press **`Alt+I`**, or tap the **`ⓘ`** button in the Android Symbol Overview) to view a comprehensive instrument profile:

![Symbol Info modal showing BITU leveraged ETF base ticker BTC/USD and key metrics](guide/16_symbol_info.png)

- **ETF Base / Underlying Ticker Resolution:** For spot, sector, and leveraged/inverse ETFs (such as `BITU → BTC/USD (2× Long)`, `ETHD → ETH/USD (2× Inverse)`, `SPY → SPX`, `TQQQ → QQQ`), clearly highlights the **Base / Underlying Ticker**, leverage factor, and provides 1-click **`Open <Base> Chart →`** and **`Correlate`** buttons.
- **Instrument Profile & Metrics:** Displays asset type, exchange, description, category, expense ratio, AUM / market cap, dividend yield, last ex-dividend date, 10D average volume, 52W high/low, data source, intraday availability, and loaded history span.

### Supported Asset Categories (9 Tabs)
| Tab | Coverage | Data Source & Data-Quality Notes |
| --- | --- | --- |
| **All** | Unified instant search across 24,800+ symbols | Large US and HK/CN directories lazy-load on first search for instant startup. |
| **Crypto** | All Coinbase USD spot pairs (`BTC/USD`, `ETH/USD`, `SOL/USD`, `XRP/USD`, `DOGE/USD`, …) + **Crypto Indices** (`TOTAL`, `TOTALES`, `TOTAL2`, `TOTAL2ES`, `TOTAL3`, `TOTAL3ES`, `STABLES`, `BTC.D`, `ETH.D`, `CMC100`, `CMC20`, `ALTSEASON`, DeFi TVL, Crypto Fear & Greed) | Primary live WebSocket + REST via Coinbase Exchange with Bitstamp pre-Coinbase daily backfill. Automatic multi-source failover (**Binance Vision / OKX / Kraken / Bitstamp / Binance.US**) with 30-second recovery probes. Crypto market-cap indices (`TOTALES`, `TOTAL2ES`, etc.) feature multi-source **hourly OHLC (`1H`–`12H`)** and daily gap-fill. |
| **US** | `13,280` US stocks & ETFs (`AAPL`, `NVDA`, `SPY`, `QQQ`, `BITU`, …) | Live & historical data via CNBC with dividend adjustment (`ADJ`) and smart extended-hours (PM/AH) handling. |
| **HK** | Hong Kong equities & ETFs (`0700.HK`, `9988.HK`, `2800.HK`, …) | Tencent Finance (`qfq` forward-adjusted). |
| **CN** | Shanghai, Shenzhen, STAR, ChiNext & Beijing A-shares (`600519.SS`, `000001.SZ`, …) | Tencent Finance (`qfq` forward-adjusted). |
| **FX** | Major & cross currency pairs (`EUR/USD`, `USD/JPY`, `GBP/USD`, `USD/CNH`, `DXY`, …) | CNBC FX feeds with automatic weekend/holiday ghost-bar sanitization. |
| **Commodities** | Energy, metals, agriculture spot/futures & 40+ commodity indices (`CL1!`, `NG1!`, `GC1!`, `SI1!`, `HG1!`, `XAU/USD`, `ZW1!`, `ZC1!`, `BCOM`, `SPGSCI`, …) | CNBC feeds with automatic daily & hourly ghost-bar sanitization (removing non-trading weekend/holiday artifacts such as `XAU/USD` weekend bars). |
| **Futures** | Equity index, treasury, energy, metal & grain futures (`ES1!`, `NQ1!`, `RTY1!`, `YM1!`, `ZB1!`, …) | CME/Yahoo/CNBC feeds (`RTY1!` uses Yahoo CME `RTY=F` + `^RUT` deep backfill), accurate overnight Globex session rollover trade-date alignment, automatic weekend/holiday ghost-bar removal, and automatic repair of nightly futures `1D` OHLCV open/high/low corruption from `1H` Globex bars. |
| **Indices** | Global stock indices (US `SPX`/`DJI` back to 1896/`NDX`/`RUT`/`VIX`, China `SSEC`/`CSI300`, Hong Kong `HSI`/`HSTECH`, Japan `N225`, Korea `KOSPI`, Germany `DAX`) & US Fear & Greed | Primary feed plus automatic alternative-source volume enrichment (`SSEC`, `CSI300`, `SPX` display real volume; indices without volume such as `VIX` cleanly hide the Volume pane). |

---

## 4. Timeframes & Chart Styles (Hollow Candles / Line Switch)

### 20 Timeframes
- **Hourly (local time, lazy-fetched on demand):** `1H`, `2H`, `3H`, `4H`, `6H`, `8H`, `12H`. Panning left automatically backfills older hourly history into IndexedDB.
- **Daily (UTC):** `1D`, `2D`, `3D`, `4D`.
- **Weekly (UTC, Monday-aligned):** `1W`, `2W`, `3W`.
- **Monthly (UTC, calendar-aligned):** `1M`, `2M`, `3M`, `4M`, `6M`.
- **Yearly (UTC):** `1Y`.

> **Tip:** Right-click anywhere on the chart and pick **Smaller Timeframe** or **Larger Timeframe** to step rapidly through all 20 timeframes.

### 2 Chart Styles (1-Click Toggle Switch)
Click the chart-style icon right next to the Symbol Picker to switch directly between the two streamlined chart styles in a single click:
1. **Hollow Candles** *(default)* — Crisp hollow green bodies when Close ≥ Open; solid red bodies when Close < Open.
2. **Line** — Clean continuous closing-price curve.

*(On Android, the same two options — **Hollow Candles** and **Line** — appear in the **Chart Actions** sheet.)*

---

## 5. Moving Averages, MACD, Indicators & Signals

![Indicators and MA Configuration](guide/04_indicators_and_ma_config.png)

### Moving Averages (`MA1`–`MA5`) & Cross Markers
- Click **`MA`** in the top toolbar to toggle all moving averages on/off.
- Click the **`▾`** arrow beside **`MA`** to open **MA Periods**:
  - Customize all 5 SMA periods (`MA1`–`MA5`) independently for any timeframe (`1H` through `1Y`).
  - Click **`Apply to 1D–4D`** (or the active timeframe group) to copy periods across the group, **`Reset 1D`** for one timeframe, or **`Reset all timeframes`**.
- **Individual visibility:** Click the eye icon or any individual `MA1`–`MA5` label in the top-left chart legend to toggle individual lines directly.
- **Intersection Cross Markers (`×`):**
  - Green `×` = bullish cross; Red `×` = bearish cross. Hover any `×` marker for the exact pair, date, and crossover price.
  - **Current-bar highlight:** Whenever an MA cross occurs on the **current (latest) candle bar**, its `×` marker renders **thicker and bright blue**.

### MACD (`12, 26, 9`)
- Click **`MACD`** (or press `M`) to toggle the MACD pane.
- Displays the MACD line (blue), Signal line (amber), 4-tone momentum histogram, crossover `×` markers (also highlighted **thicker and blue** on the current candle bar), and upper-right **Minimize (`−`) / Maximize (`□`)** controls.

### Extra Overlays & Oscillators (`Fx`)
Click **`Fx`** to enable additional technical tools:
- **Price Overlays:** Bollinger Bands (`20, 2`), EMA Ribbon (`9/21/50/200`), VWAP (`Day / YTD`), Supertrend (`10, 3`).
- **Sub-Panes:** Volume + `MA(3)` (on by default, with upper-right **`−` / `□`** controls), RSI (`14`), Stochastic (`14, 3, 3`), ATR (`14`).
- Click **Reset pane heights** at the bottom of the `Fx` menu anytime after manually resizing dividers.

### Strategy Signal Markers (`1D`), Signal Screener & CLI
- Use the **Signals** dropdown (in the toolbar or `•••` overflow menu) to overlay `1D` research signal triangles (**`Hybrid SAR`**, **`R2 Contrarian`**, **`S8c Long-Only`**, **`Dip Watch`**).
- To screen **all 24,000+ symbols** for live MA/MACD crossovers, MA trends, MACD value ranges, or monthly trading value across any timeframe, use the built-in **Signal Screener (`Alt+S`)** — see [Section 9](#9-signal-screener-all-timeframe-market-data-sync).
- Run the exact same zero-look-ahead strategies from the terminal (e.g., via `cron`):
  ```bash
  python3 crypto_signal.py -p BTC-USD ETH-USD SOL-USD -s all
  ```

---

## 6. Compare / Overlay Symbols (Dual Scales & % Mode)

Overlay one or more symbols directly onto your active chart to spot divergences and relative strength — even when their prices differ by orders of magnitude.

![Dual-Scale Compare Overlay: BTC/USD with SPX](guide/03_compare_dual_scale.png)

### Concrete Example: Comparing `BTC/USD` with `SPX`
1. Click the **`⊕` (Compare / Overlay)** icon in the top toolbar.
2. Choose scale mode at the top of the popover:
   - **`Separate scales` *(default)*** — Assigns each overlaid symbol its own independent Y-axis scale (color-coded secondary axis on the far right) so neither series gets squeezed flat.
   - **`Same % scale`** — Switches the chart to `%` mode so all series start at `0%` on the left edge.
3. Type `SPX` and click **S&P 500 Index**.
4. A colored pill **`● SPX 7,301.33 ×`** appears in the sub-header:
   - Click a pill (when comparing multiple symbols) to bring that symbol's scale to the secondary right Y-axis.
   - Drag vertically on the secondary Y-axis to zoom the overlaid series independently; double-click it to auto-fit.
   - **Removing / clearing overlays:** Click **`×`** on any pill in the sub-header, or open **`⊕` (Compare)** and click **`Clear all`** (or click an active symbol) to remove overlays immediately.

---

## 7. Projected Candles & Draggable Elliott Waves

Preview how future price paths and Elliott Wave structures would affect your Moving Averages and MACD **before** they happen.

![Projected Candles with Elliott Wave Impulse 1-5](guide/05_projected_elliott_wave.png)

![Projected Candles & Elliott Wave Walkthrough](guide/demo_elliott_wave_projection.gif)

### Concrete Walkthrough: Sketching a 20-Bar Bullish Impulse Wave
> **Note:** Projected Candles are **Off by default** so charts stay clean on first load. Click the **Projected Candles** icon (or toggle **`On`** inside its **`▾`** popover) whenever you want to forecast future candles.

1. Click **`▾`** next to the **Projected Candles** button and toggle the top switch **`On`**.
2. Choose **Bars** (`20`, or type any number from `0` to `400`).
3. Enter a **Target price**. Projected candles render in a softly shaded future region, and dashed extensions of `MA1`–`MA5` and `MACD` update live.
4. Pick a **Wave form**: **`Straight`**, **`Impulse 1–5`**, **`Diagonal 1–5`**, **`Zigzag A–C`**, **`Flat A–C`**, or **`Triangle A–E`**.
5. **Customize Wave Turning Points:**
   - **Directly on the chart:** Drag any numbered/lettered circular pivot handle (`1`, `2`, `3`, `4` or `A`, `B`, …) to any bar and price (`Esc` cancels mid-drag).
   - **Exact coordinates:** Edit the **Bar** or **Price** inputs under **Turning points** in the popover, or click **`Reset pts`** to snap back to Fibonacci ratios.
6. Projections save **per symbol** and scale automatically across timeframes.

---

## 8. Drawing Tools, Classical Chart Patterns, Layers, Locking & Chart Notes

![Drawings, Behind-Bars Layer, Locking, and Note List](guide/06_drawings_lock_layer.png)

![Drawing Tools, Layering, and Locking Walkthrough](guide/demo_drawings_lock_layer.gif)

### All Drawing Tools on the Left Rail
| Tool | Shortcut | How to Place & Use |
| --- | --- | --- |
| **Cursor / Crosshair** | `1` or `Esc` | Default selection, pan, and crosshair inspection mode. |
| **Trendline** | `Alt+T` | Click start → click end. Toggle right extension via **`Ext`**. |
| **Ray** | `Alt+E` | Click origin → click direction; extends infinitely rightward. |
| **Parallel Channel** | `Alt+C` | **3 clicks:** Line A start → Line A end → channel width (Line B). Left & right extensions start enabled (`Ext L` / `Ext R`). **6 handles** (endpoints rotate/resize keeping width constant; midpoints adjust width). |
| **Horizontal Line** | `Alt+H` | 1 click at target price; shows a colored price pill on the right Y-axis. |
| **Horizontal Ray** | `Alt+J` | 1 click; extends rightward from that bar with a right-axis price pill. |
| **Vertical Line** | `Alt+V` | 1 click; spans vertically across Price, MACD, Volume, and all oscillator panes. |
| **Text Label** | `Alt+N` | 1 click → type inline text → `Enter` to save. Double-click to edit; hover-dwell zooms text 2×. |
| **Note Marker** | `Alt+M` | 1 click on **any pane** (Price, Volume, MACD, RSI, Stoch, ATR) → write multi-line note (`Ctrl/Cmd+Enter` to save) and attach **multiple scheduled alerts**. Scoped to its creation timeframe. |
| **Price Range** | `Alt+P` | Click point 1 → click point 2 to display persistent `$` and `%` span. Hover-dwell zooms label 2×. |
| **Price Target** | `Alt+R` | **4 clicks:** `top` → `left` → `right` (neckline + height) → `break` (projects equal height to the target price). Enabling **`Ext`** extends the neckline right AND extends the **dotted target level line both left and right** across the entire chart with a right-axis price pill. |
| **Classical Chart Patterns** *(9 patterns)* | Left-rail flyout | Click the **Chart Patterns** icon to open the 9-pattern menu (**Wedges**, **Flags & Pennants**, **Triangles**) with automatic measured-move target projection and bidirectional dotted target level lines (details below). |
| **Measure / Ruler** | `Shift+Drag` | Click-drag between any two bars to measure `$` change, `%` change, bar count, calendar duration, and cumulative volume. |

### Classical Chart Patterns (9 Patterns with Measured-Move Targets)
Click the **Chart Patterns** button on the left drawing rail (or open **Drawing Tools** on Android) to place any of 9 classic technical patterns:

![Classical Chart Patterns with wireframe boundaries, apex-capped rail extensions, and bidirectional dotted target levels](guide/13_classical_patterns.png)

- **Wedges (4 clicks):** **Falling Wedge** (bullish upward target), **Rising Wedge** (bearish downward target).
- **Flags & Pennants (4 clicks):** **Bullish Flag**, **Bearish Flag**, **Bullish Pennant**, **Bearish Pennant** (measures pole height from breakout).
- **Triangles (3 clicks):** **Ascending Triangle** (horizontal top, bullish), **Descending Triangle** (horizontal bottom, bearish), **Symmetrical Triangle** (bilateral — click **`▲ Up` / `▼ Down`** in the drawing bar or right-click → **`Flip target direction`** to switch target direction).
- **Unfilled Wireframe Clarity:** All patterns render with crisp outlines and **no interior color fill**, keeping every candlestick unobstructed.
- **Smart Apex-Capped Extension (`Ext`, ON by default):** Boundary trendlines extend rightward and **automatically stop at their intersection point** (never shooting past the apex). Parallel flag channels extend cleanly rightward.
- **Draggable Breakout Anchor & Target Toggle:** Drag the `break` dot to reposition the breakout point along the breakout rail (or beyond it with a faint guide), and click **`Target`** (or right-click → **`Hide/Show target level`**) to toggle the measured-move projection.

### Bidirectional Target-Level Dotted Extension & `From now` Hover Readout
Both **Price Target (`ptarget`)** and all **9 Classical Chart Patterns** share unified target-level behavior:
- **Left & Right Dotted Extension:** When **`Ext`** is enabled, the horizontal **dotted target level line** extends across the **entire chart width (both left and right)**, remains clickable/selectable along both sides, and keeps its colored price pill pinned on the right Y-axis (even if the pattern itself scrolls off-screen).
- **Clean Fixed Label + Large `From now` Hover Popup:**
  - The fixed canvas label at the target level stays compact and single-line (`Target Price · Breakout Move (%)`).
  - Hover your cursor over the fixed target label to display a **large-font (`22px`) floating popup** showing both the breakout move AND **`From now: ±$... (±...%)`** — the live price change from the current market price to the projected target!

### Default Timeframe Visibility by Group
Every new drawing (excluding Note Markers, which stay scoped to their exact creation timeframe) automatically defaults its timeframe visibility to the **timeframe group in which it was created**:
- **Hourly (`1H–12H`):** visible on `1H`, `2H`, `3H`, `4H`, `6H`, `8H`, `12H`.
- **Daily (`1D–4D`):** visible on `1D`, `2D`, `3D`, `4D`.
- **Weekly (`1W–3W`):** visible on `1W`, `2W`, `3W`.
- **Monthly+ (`1M–1Y`):** visible on `1M`, `2M`, `3M`, `4M`, `6M`, `1Y`.

For example, drawing a trendline or chart pattern on `2D` keeps it visible on `1D`, `2D`, `3D`, and `4D`, without cluttering your `1H`, `1W`, or `1M` charts. Click the timeframe button (e.g., **`1D–4D`**) in the drawing bar anytime to change it to **`All`**, **`Only <TF>`**, **`≤ <TF>`**, **`≥ <TF>`**, or any custom combination.

### Magnet Mode, Formatting Bar, Layers (`Front` / `Behind`) & Locking
- **Magnet Mode:** Click the Magnet icon (right-click or click its corner arrow to pick **`Strong Magnet`** *(default when on)*, **`Weak Magnet`**, or **`Off`**).
- **Formatting Bar:** Select any drawing to customize **Color** (6 swatches), **Width** (`1px`/`1.5`/`2.5`), **Line Style** (`Solid`/`Dashed`/`Dotted`), **Extensions** (`Ext`, `Ext L`/`Ext R`), **Pattern Controls** (`Target`, `▲ Up`/`▼ Down`), **Timeframe Visibility**, **Layer (`Front`/`Behind`)**, **Lock**, **`Clone`** (produces an unlocked copy), and **`Del`** (`Delete`/`Backspace`, with confirmation).
- **Layer (`Front` / `Behind`):** Click **`Front`** (or right-click → **`Send behind bars`**) to render any drawing or note **behind** candlesticks, MAs, volume bars, and indicator curves. While actively selected, its handles remain on top for easy editing.
- **Per-Drawing Lock & Global Lock:** Click **`Lock`** (or right-click → **`Lock drawing`**) to freeze an individual drawing against accidental moves, edits, or deletions (locked drawings are **preserved** during *Remove all drawings*). Click the padlock on the left rail to freeze all drawings at once.

### Note Markers, Multi-Alert Scheduling & Note List Panel (`Alt+L`)
- Click any Note Marker on the chart to read it in a floating popover: adjust font size (`− 13px +`, `10px`–`28px`), **`Lock`**, or **`Edit`**.
- **Multiple Scheduled Alerts per Note:** Click **`Alert`** inside a Note popover to add **one or more date/time alerts** (defaults to `11:00 AM`). Due alerts show a golden **`Due`** badge and can be dismissed individually without removing other upcoming alerts on the same note.
- **Note List Panel (`Alt+L`):** Browse notes across all symbols and timeframes, filter by symbol or timeframe, sort by **Alert time (`Alert ↑` / `Alert ↓`)**, **Newest ↓**, or **Oldest ↑**, hover any note card for a **1.5× enlarged preview popup**, or click any card to jump straight to its symbol, timeframe, pane, and exact bar!

---

## 9. Signal Screener & All-Timeframe Market Data Sync

Scan watchlists, market sectors, or **all 24,800+ symbols** for technical setups across any of the 20 timeframes — backed by full-history precomputed indicator caches and live-quote parity verification.

![Signal Screener with multi-criteria AND/OR logical rules and instant match actions](guide/14_signal_screener.png)

### Signal Screener (`Alt+S`)
Click the **Signal Screener** (magnifying glass) icon in the top toolbar or press **`Alt+S`**:

1. **5 Criteria Types:**
   - **`MACD Cross`:** `MACD × Zero (0)`, `MACD × Signal`, `Signal × Zero (0)`, or `Any MACD Cross` (filter direction: `Both`, `Bull ↑`, `Bear ↓`).
   - **`MA Cross`:** Any chart MA pair (using your custom MA periods for that timeframe) or custom `Fast × Slow` SMA periods (`Bull ↑` / `Bear ↓` / `Both`).
   - **`MA Trend`:** Filter for any MA line sloping **`Upward ↑`** or **`Downward ↓`**.
   - **`MACD Value`:** Constrain `MACD Line`, `Signal Line`, `MACD & Signal`, or `Histogram` within an exact `Min – Max` numeric range.
   - **`Monthly Value`:** Constrain 30-day average trading dollar value (`Min – Max` in `K`, `M`, or `B`) to filter out illiquid tickers.
2. **Timeframe & Lookback Window:** Pick any of the **20 timeframes** (`1H`–`1Y`) and bar lookback (**`Current bar`**, **`≤ 2 bars`**, **`≤ 3 bars`**, **`≤ 5 bars`**).
3. **Multi-Criteria Logical Operations (`AND` / `OR`):**
   - Click **`+ Add Criteria`** to stack as many rules as you need (even mixing different timeframes, e.g., `1W MA Cross` **AND** `1D MACD Cross` **AND** `Monthly Value ≥ 50M`).
   - Toggle **`AND`** / **`OR`** between individual rules, or click **`All AND`** / **`All OR`** for quick grouping.
4. **Symbol Universe & Instant Cached Mode:**
   - Scan any custom Watchlist, Crypto & Indices, US / HK / CN universes, or **All Available Symbols (24,800+)**.
   - Check **`Cached only`** to scan locally synced data in ~2 seconds with zero network traffic.
5. **Chained Re-Scanning & Watchlist Export:**
   - Click **`Scan Matches`** after a scan to feed the matching tickers directly into a follow-up scan with new criteria.
   - Click **`+ Watchlist…`** to save all matching symbols to any existing or brand-new watchlist.
   - Click any matched row to jump immediately to that symbol and timeframe on the main chart.
6. **Chart Parity Guarantee:** Every screener candidate is automatically verified against live quotes and dividend adjustments (`ADJ`) using full historical data so the MA and MACD values you see when opening a matched chart match the screener results cleanly without drifting.

### All-Timeframe Market Data Sync (`Alt+D`)
Click **`Sync Data…`** inside the Signal Screener, press **`Alt+D`**, or open **`Data & Backup → Download / Sync Data…`**:

![Market Data Sync modal caching Daily+, Hourly, and full-history MA/MACD indicators](guide/15_market_data_sync.png)

- **Scope & Coverage:** Choose a Watchlist, asset class, or All Available Symbols, and sync **`All (1H–1Y)`**, **`Daily+ (1D–1Y)`**, or **`Hourly (1H–12H)`** in **`Incremental`** (fast batch-quote updates) or **`Force Full`** mode.
- **Automatic Full-History MA & MACD Precomputation:** Automatically calculates and caches full-history MA and MACD values across all 20 timeframes for every synced symbol so Signal Screener scans complete in seconds.
- **Non-Blocking Background Execution:** Bulk sync runs off the UI thread with lock-free SQLite WAL reads and cooperative browser yielding so the chart stays responsive and never freezes. You can close the Sync modal while downloading — a live progress pill stays visible in the bottom status bar, and interrupted syncs can be **Paused**, **Resumed**, or **Retried**.
- **Cache Portability:** Use **`Export Cache…`**, **`Import Cache…`**, or **`Clear Cache`** anytime.

---

## 10. Bar Replay & Paper Trading Simulator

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
1. Open **Bar Replay** and select a symbol pool: **`Mix`** *(default)*, **`Watchlist`**, **`All (24k)`**, **`US`**, **`HK/CN`**, **`Crypto`**, **`FX/Fut`**, or **`Indices`**.
2. Click **`Random`**. The app picks a random symbol and starts uniformly between **35% and 50%** of its daily history:
   - Symbol name (`HIDDEN`), URL hash (`#BLIND`), browser title, and real prices are hidden; prices are normalized so the starting candle closes at **`100.00`**.
   - Dates display without the year as **`<Weekday> <d>/<Mon>`** (e.g., `Mon 5/Dec`, `Fri 28/Feb`). The latest bar's date stays pinned in a sky-blue X-axis pill.
   - Drawings made during blind replay stay isolated in memory so they never leak onto your real charts.
3. Click **`Reveal`** anytime (or right-click → **`Reveal hidden symbol`**) to reveal the real ticker, real `YYYY-MM-DD` dates, and real prices at the exact current bar — keeping your replay and paper trades running with identical P&L.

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
2. Select position size: **`10%`**, **`25%`** *(default)*, **`50%`**, **`100%`**, or any custom `%` of current equity.
3. *(Optional)* Set **`Stop Loss`** and **`Take Profit`** manually OR click the **`⌖`** crosshair button next to any Entry / SL / TP input and click directly on the chart.
4. **Right-Click Shortcuts:** Right-click any price level during replay to pre-fill **Paper: Buy/Sell Limit or Stop** or immediately set **Position SL / TP**.
5. Click **`Buy / Long`** or **`Sell / Short`**. Entry (solid), SL/TP (dashed), and pending order (dotted) lines show right-axis price tags only. Trade markers (`▲` / `▼`) appear on `1D` and auto-hide on other timeframes.
6. Step forward (`›` or `Play`): every newly revealed underlying bar is evaluated chronologically (handling gap opens, Limit/Stop triggers, and SL/TP fills even on `1W` or `1M`). Stepping back (`‹`) cleanly rewinds fills and account equity.
7. Manage open positions with **`Close 50%`**, **`Close All`**, **`Reverse`**, or live **`Position SL` / `Position TP`** edits, and track **Equity**, **P&L**, **Win Rate**, **Profit Factor**, **Max Drawdown**, and **Trade History**.

---

## 11. Correlation Chart

Measure how closely any two assets move together over time — ideal for portfolio hedging, macro analysis, and cross-asset confirmation.

![Correlation Chart: BTC/USD vs SPX](guide/07_correlation_chart.png)

### Concrete Walkthrough: Measuring `BTC/USD` vs `SPX` Correlation
1. Click the **Correlation** icon in the top toolbar (or press **`Alt+K`**).
2. Pick **Symbol A** (blue pill) and **Symbol B** (amber pill); click **`⇄`** to swap them.
3. Configure **TF** (`1D`, `1W`, `1M`), **Window** (`20`, `30`, `60`, `90`, `180`, or custom `5–500`), **Mode** (**`Returns`** or **`Price`**), and **Range** (`3M`–`ALL`).
4. Read the **6-Tier Correlation Strength Badge** (`Strong / Medium / Weak Positive` or `Negative`) and stats cards (**Latest Rolling `r`**, **Overall `r`**, **`R²`**, **Beta**, **Rolling Min / Avg / Max**, and **Same-Direction Bars %**).
5. Hover any of the 3 synchronized charts (**Rolling `r`**, **Rebased `%` Performance**, **Scatter + OLS Regression**) or click **`Export PNG`**.

---

## 12. Volatility Chart

Analyze how volatile any instrument is right now compared to its historical distribution and across timeframes.

![Volatility Chart: BTC/USD Multi-Timeframe HV](guide/08_volatility_chart.png)

### Concrete Walkthrough: Checking `BTC/USD` Volatility Regime
1. Click the **Volatility Chart** icon (or press **`Alt+U`**).
2. Select **Symbol**, **TF** (`1H`, `4H`, `1D`, `1W`, `1M`), **Metric** (**`HV (Ann%)`**, **`Parkinson`**, or **`ATR%`**), **Window** (`10`–`90` or custom), and **Range** (`3M`–`ALL`).
3. Read the regime badge (`Low`, `Normal`, `Elevated`, `High`, `Extreme High`), **1σ expected bar move (`%` and `$`)**, **Percentile Rank**, and **Max Bar Swing**.
4. Toggle the bottom-right panel between **`Multi-TF`**, **`Term`** (term structure), and **`Dist`** (return distribution histogram), or click **`Export PNG`**.

---

## 13. Trading History Review

Import your real brokerage execution history (Fidelity CSV or generic CSV), automatically sanitize and match trades, and visually review every entry and exit right on the candlestick chart.

![Trading History Review: BITU 2x ETF auto-routed to BTC/USD chart](guide/09_trading_history_review.png)

![Correlation, Volatility, and Trading History Review Walkthrough](guide/demo_analytics_and_trades.gif)

### Concrete Walkthrough: Importing & Reviewing Brokerage Trades
1. Click the **Trading History** icon (or press **`Alt+Y`**) to open the **`Trades`** side-panel tab, then click **`Import CSV…`**.
2. **Automatic Sanitization & FIFO Accounting:** Filters out dividends, transfers, money-market sweeps (`SPAXX`), and options; preserves fractional shares; accurately matches both **LONG** and **SHORT** FIFO trades (including partial closes and open positions).
3. **Click any trade** (e.g., `BITU  23d  →BTC  +$870.00 (+20.47%)`):
   - **Automatic Leveraged ETF Routing:** Leveraged/inverse ETFs (`BITU → BTC/USD`, `ETHU`/`ETHD`/`ETHT → ETH/USD`, `TQQQ`/`SQQQ → QQQ`, `SOXL`/`SOXS` → `SOXX`) automatically open the **underlying asset chart** so you see true price structure (click **`View BITU`** in the popup to switch to the ETF's own chart).
   - Jumps to the trade's exact dates on **`1D`**, shades the holding window, plots entry/exit markers, and opens a compact **Trade Review Popup** (use **`‹`** / **`›`** to step through trades).
   - **Timeframe Anchoring:** Switching to `4H`, `1W`, or any other timeframe while reviewing a trade keeps the chart anchored on that trade's window.

---

## 14. Automatic Data Anomaly Detection & Repair

Public market feeds occasionally contain corrupted prints (e.g., 100× single-bar volume glitches, impossible outlier wicks, holiday/weekend ghost bars, or multi-month frozen zero-volume flatlines during exchange suspensions).

![Data Anomaly Detection and Repair Marker on BTC/USD 1D](guide/10_anomaly_repair.png)

### How It Works
- **Enabled ON by default:** On **`1D` and higher timeframes** (`1D`–`1Y`), MyTradingGears automatically scans loaded bars for extreme price spikes, volume spikes, and frozen stale-flatline ranges — repairing them non-destructively (including pulling clean replacement bars from Binance/OKX when Coinbase has stale flatlines).
- **Intraday timeframes (`< 1D`, i.e. `1H`–`12H`) are intentionally left untouched** without anomaly fixes.
- **Ghost-Bar & Futures Rollover Hygiene:** Daily and hourly bars across all asset classes automatically filter non-trading weekend/holiday ghost bars, and nightly futures (`ES1!`, `NQ1!`, `RTY1!`, etc.) automatically align Globex rollover dates and repair corrupted daily OHLCV from `1H` session bars.
- Whenever anomalies are detected on a chart, a sky-blue pill appears at the top-right (e.g., **`F  2 anomalies fixed  ↳`**):
  - Click **`↳`** to jump directly to each anomaly on the chart.
  - Hover any blue **`F`** (fixed) or amber **`!`** (raw) marker to compare **repaired vs original raw OHLCV values** and repair reason.
  - Click an individual marker to toggle the fix on/off for **only that specific bar/range** (without changing your global anomaly-repair default), or click the top-right pill to toggle all repairs on/off globally.

---

## 15. Watchlists, Extended-Hours Quotes & Price Alerts

![Watchlist Manager and Symbol Details](guide/11_watchlist_hover.png)

### Curated Default Watchlists
Open **`Watchlist`** (`Alt+W`) and click the watchlist name dropdown to switch between built-in lists or create your own:
- **`Watchlist`** — Personal default mix of major Crypto, US tech/ETFs, and crypto market-cap indices.
- **`Crypto`** — All crypto indices & major cryptocurrencies ordered by market cap (descending).
- **`Stock Indices`** — Major equity indices across the US, China, Hong Kong, Japan, and Korea.
- **`Commodities`** — Oil, Natural Gas, Gold, Silver, Copper, Platinum, Wheat, Corn, and major commodity indices.

### Managing Watchlists, Rows & Extended-Hours Quotes
- Click **`+ Add current`** to add the active symbol, or **`+ New watchlist…`** / **`Rename`** / font size (`− 12px +`) in the dropdown.
- **1-Second Per-Item Hover Preview:** Resting your cursor on any single inactive watchlist row for **1 second** opens a **1.5× enlarged** quote summary popup (preventing accidental popups when moving across rows; hidden for the currently active chart symbol).
- **Reordering & Right-Click Actions:**
  - Drag and drop rows directly to reorder.
  - **Right-click any row** for: **Add to Watchlist…** *(add the symbol to any other existing watchlist)*, **Move to top** / **Move to bottom** *(keeps your scroll position steady)*, **Open in new tab**, **Compare on chart**, **Correlation**, **Volatility**, or **Remove from watchlist**.
- **Smart Extended-Hours Quotes (PM / AH):**
  - Automatically **hidden while the US regular market is open** (`09:30–16:00 ET`).
  - Immediately after market close, if no after-hours trade has occurred yet, displays **`AH 0.00%`** anchored to the regular close price (never showing stale morning Pre-Market quotes).
  - After After-Market hours end (or on holiday early-close sessions), the **latest after-hours quote remains visible** via cache fallback instead of disappearing or zeroing out.
- **Collapsible Details Box:** Click **`Details`** to show/hide key stats (`52W High/Low`, `Prev Close`, `Rel Vol (20)`, `RSI (14)`, `ATR (14)`).

### Price Alerts (`Alt+A`)
- Enable **`Show Alerts tab`** inside the Watchlist dropdown (or press **`Alt+A`**), or right-click any price level on the chart and pick **`Add alert at $...`**.
- Choose **`Crossing`**, **`Crossing Up`**, or **`Crossing Down`**, add an optional note, toggle **`Sound`**, and receive live toast + beep + browser notifications while open. Active alerts render as amber dashed lines.

---

## 16. Multi-Chart Layouts, Snapshots & Cross-Device Sync

### Multi-Chart Split View
![2x2 Multi-Chart Grid Layout](guide/12_multi_chart_split.png)

1. Click the **Chart Layout** icon in the top toolbar (or `•••` menu).
2. Choose **`Single (1 × 1)`**, **`Side-by-side (1 × 2)`**, **`Stacked (2 × 1)`**, or **`Grid (2 × 2)`**.
3. Each pane runs independently with its own symbol, timeframe, scale, indicators, and live feed.

### Snapshots & Fullscreen
- **Save Snapshot (Camera icon):** Downloads a crisp PNG image of the entire chart canvas (including indicators, drawings, and active overlays).
- **Fullscreen:** Expands the workspace to full screen.

### Persistent State (`user_state.json`) & Cross-Device Sync
Click the **Data & Backup** (floppy disk) icon in the top toolbar (or Android **Menu → Data & Backup**). Every sync option transfers **only `user_state.json`** (watchlists, drawings, notes, alerts, MA periods, projected candles, trading history, toolbar icon order, theme, and language) — **never** historical market candle data:

1. **GitHub Sync (Repository + PAT) — Recommended for Desktop + Android + `file://`:**
   - Click **`Connect GitHub…`**, enter your private repository (`owner/repo` or `repo-name`) and a GitHub Personal Access Token (`ghp_…` / `github_pat_…` with **Contents: Read & write** permission), and click **`Connect & Sync`**.
   - Uses conditional `ETag` polling (`304 Not Modified`) and 3-way conflict-safe merging so concurrent edits across Desktop and Android merge cleanly.
   - Click **`Copy Pairing Code`** (`mtg-gh://pair?…`) to pair another computer or your Android phone in one paste!
2. **LAN / Direct Sync (Desktop ↔ Android):**
   - When running the local server or Standalone Desktop App, enable **LAN Sync** (opt-in token-authenticated listener on port `8766`) to sync directly over local Wi-Fi, Tailscale, or USB `adb reverse` using a 1-paste pairing code (`mtg-sync://pair?…`).
3. **Cross-Device Synced File (Google Drive / Syncthing / Android SAF):**
   - On Desktop (local server / standalone app), use **Cross-device file sync** (`Link File…`, `New File…`, `Path…`) to point at a `user_state.json` inside a cloud-synced folder (Google Drive, Syncthing, Dropbox).
   - On Android, link the exact same synced file via persistent **Storage Access Framework (SAF)** URI.
4. **Browser Storage, File System Access API & Manual Backup:**
   - `localStorage` is always active and syncs across browser tabs.
   - On standalone `file://` (Chrome / Edge), use **Auto-save to local file** (`Link file…` / `New file…`) to auto-save directly to disk.
   - Use **`Export…`** and **`Import…`** anytime for manual JSON backup/restore.

---

## 17. Android Mobile App

MyTradingGears ships as a dedicated TradingView-style Android app built from the exact same HTML5 Canvas engine with native Kotlin integration, offline guides, and seamless cross-device sync.

![Android Symbol Overview with 1D intraday chart and key stats](guide/17_android_overview.png)

![Android Full Bar Chart with compact price axis, pane controls, and quick toolbar](guide/18_android_chart.png)

### Navigation & TradingView-Style Flow
- **5-Tab Bottom Bar:** **`Watchlist`** (opens first on launch) · **`Chart`** · **`Notes`** · **`Trades`** · **`Menu`**.
- **Watchlist → 1D Intraday Overview → Full Bar Chart:**
  - Tap any symbol in the Watchlist to open its **Symbol Overview** featuring a live `1D` intraday line chart (preserving extended-hours quotes smoothly after market close), quick range chips (`1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, `All`), ETF base-ticker card, and Key Stats.
  - Tap **`See on Bar Chart`** (or the top-right **`Chart`** button) to enter the full multi-pane candlestick chart.
  - Tap **`Edit`** in the Watchlist header to drag-reorder or remove rows, or long-press any row for quick actions.

### Mobile Chart Controls & Touch Gestures
- **Smooth Touch Gestures:** Single-finger horizontal pan (including seamless handoff when starting near the right axis), two-finger pinch-to-zoom (visible bar count persists across symbols, timeframes, and app restarts), vertical right-axis zoom, and right-edge back swipe.
- **Compact Mobile Layout:** Halved 48px right price scale with compact numeric ticks, upper-right **`−` / `□`** minimize/maximize buttons on MACD & Volume, and a bottom quick bar (**Symbol pill** & **TF pill** — tap to pick or **swipe up/down** to step to the next/previous watchlist symbol or timeframe — plus **Drawing Tools**, **Indicators**, **Undo**, and **Chart Actions**).
- **Drawings & Timeframe Visibility on Mobile:** All drawing tools (including the **9 Classical Chart Patterns**) work via touch placement, and the drawing timeframe visibility selector opens as a full unclipped bottom card with a dedicated **`×`** close button.

### In-App Updates, Themes & Sync on Android
- **In-Place APK Upgrades (`Menu → App Updates`):** Release APKs are permanently signed so new versions upgrade directly in place without uninstalling or losing local data. Open **Menu → App Updates** to check the latest GitHub Release, download with live progress, verify the SHA-256 checksum automatically, and launch the Android installer.
- **Themes, Language, Sync & Offline Guides:** Switch **`System / Light / Dark`** theme, **`English / 简体中文`**, configure **GitHub Sync**, **LAN Sync**, or **SAF Synced File** under **Menu → Data & Backup**, and open the offline **User Guide** anytime from **Menu → User Guide**.

---

## 18. Complete Keyboard Shortcuts Reference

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
| | `Alt+I` | Open Symbol Info modal |
| | `Alt+S` | Open Signal Screener modal |
| | `Alt+D` | Open Market Data Sync modal |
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
| **General** | `F1` | Open User Guide (`docs/user_guide.html` or `docs/user_guide_zh.html`) |
| | `Esc` | Close popover/menu → cancel active tool/picker → deselect drawing → restore maximized pane → exit Bar Replay |

---

## 19. Troubleshooting & FAQ

- **How do I sync my watchlists, drawings, and notes between Desktop and Android?**
  Open **Data & Backup** on Desktop and **Menu → Data & Backup** on Android. The easiest universal option is **GitHub Sync** (private repo + PAT, then copy/paste the `mtg-gh://pair?…` pairing code). You can also use **LAN / Direct Sync** over Wi-Fi/Tailscale or a **Synced File** via Google Drive / Syncthing. Only `user_state.json` is synced (never historical market data).
- **Can I upgrade the Android app without uninstalling the old version?**
  Yes! Release APKs use permanent release signing. Simply open **Menu → App Updates** inside the Android app to check for new GitHub Releases, verify SHA-256 integrity, and install the upgrade in place while keeping all local settings and caches intact.
- **Why did a new drawing disappear when I switched from `1D` to `1W` or `1H`?**
  By default, new drawings are scoped to their creation timeframe group (**Hourly** `1H–12H`, **Daily** `1D–4D`, **Weekly** `1W–3W`, **Monthly+** `1M–1Y`) so higher/lower timeframes stay uncluttered. Select the drawing and click the timeframe button (e.g., **`1D–4D`**) → **`All`** to make it visible across all 20 timeframes.
- **Why don't Signal Screener MA/MACD values change when I open the matched chart?**
  Market Data Sync precomputes full-history MA and MACD across all 20 timeframes, and Signal Screener verifies matches against live quotes and dividend adjustments (`ADJ`), guaranteeing parity between screener results and the opened chart.
- **Why are extended-hours quotes hidden during the day and still shown late at night?**
  Extended-hours (Pre-Market / After-Hours) badges are automatically hidden during US regular market hours (`09:30–16:00 ET`). Immediately after close they anchor at `AH 0.00%` until the first after-hours trade prints, and once after-hours trading closes they persist the latest after-hours quote via cache fallback.
- **Why is a crypto chart still streaming when Coinbase has an outage?**
  MyTradingGears automatically fails over to public backup exchanges (Binance Vision, OKX, Kraken, Bitstamp, Binance.US) whenever Coinbase disconnects or stalls, and probes Coinbase every 30 seconds to switch back automatically once it recovers.
- **Why does the Volume pane disappear for some symbols (like `VIX` or Fear & Greed)?**
  For symbols with alternative volume sources (such as `SSEC`, `CSI300`, and `SPX`), the app automatically enriches volume; if no source provides volume, the Volume pane auto-hides to give more room to Price and MACD.
- **Why can't I drag, recolor, re-layer, or delete a drawing?**
  Check whether the drawing has a padlock badge (**per-drawing Lock** — click **`Locked`** in the drawing bar or right-click → **`Unlock drawing`**) or whether the padlock icon on the left rail (**Lock all drawings**) is highlighted.
- **Why didn't my anomaly fix pill appear on `1H` or `4H`?**
  Price and volume anomaly repairs are applied only on `1D` and higher timeframes (ON by default); intraday (`< 1D`) bars are always displayed raw.
