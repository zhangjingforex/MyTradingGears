"""Single source of truth for persisted state keys, timeframes, signals & CSV schemas.

Shared by py/builder.py (injected into JS via __PERSISTED_KEYS_JSON__),
py/server.py (serve_market_charts.py ALLOWED_KEYS & MERGEABLE_KEYS),
and update_crypto_data.py — preventing client/server state-key drift.
"""

from __future__ import annotations

# All user-preference & workspace keys synced between browser localStorage,
# linked user_state.json (File System Access API), and serve_market_charts.py.
PERSISTED_STATE_KEYS: tuple[str, ...] = (
    "tv.watchlists",
    "tv.drawings",
    "tv.alerts",
    "tv.alertMuted",
    "tv.maPeriods",
    "tv.showMa",
    "tv.maEnabled",
    "tv.showMacd",
    "tv.ind",
    "tv.chartType",
    "tv.proj",
    "tv.paneFracs",
    "tv.paneMin",
    "tv.drawPrefs",
    "tv.scaleMode",
    "tv.signalMode",
    "tv.wlFontSize",
    "tv.wlDetails",
    "tv.showAlerts",
    "tv.sidePanel",
    "tv.splitPanes",
    "tv.adjDiv",
    "tv.noteList",
    "tv.fixAnomalies",
    "tv.tradeHistory",
    "tv.lang",
    "tv.theme",
    "tv.toolbarOrder",
)

ALLOWED_STATE_KEYS: frozenset[str] = frozenset(PERSISTED_STATE_KEYS)

MERGEABLE_STATE_KEYS: frozenset[str] = frozenset({
    "tv.drawings",
    "tv.maPeriods",
    "tv.ind",
    "tv.paneFracs",
    "tv.paneMin",
    "tv.proj",
})

EXCLUDED_CACHE_KEYS: frozenset[str] = frozenset({
    "tv.idxBars",
    "tv.cbPrevClose",
    "tv.watchlist",
    "tv.wlExtCache",
})

# Built-in seeded watchlist IDs (must stay in sync with src/js/06-ui/watchlist.js).
BUILTIN_WATCHLIST_IDS: tuple[str, ...] = (
    "wl_crypto",
    "wl_stock_indices",
    "wl_commodities",
)

# Canonical factory defaults for persisted state keys (used to distinguish untouched
# fresh-install defaults from genuine user customizations during first-time sync).
FACTORY_DEFAULT_STATE: dict[str, object] = {
    "tv.drawings": {},
    "tv.alerts": [],
    "tv.alertMuted": False,
    "tv.maPeriods": {},
    "tv.showMa": True,
    "tv.maEnabled": [True, True, True, True, True],
    "tv.showMacd": True,
    "tv.ind": {
        "bb": False,
        "ema": False,
        "vwap": False,
        "st": False,
        "vol": True,
        "rsi": False,
        "stoch": False,
        "atr": False,
    },
    "tv.chartType": "hollow",
    "tv.proj": {},
    "tv.paneFracs": {"vol": 0.14, "macd": 0.22, "rsi": 0.16, "stoch": 0.16, "atr": 0.14},
    "tv.paneMin": {"macd": False, "vol": False},
    "tv.drawPrefs": {
        "color": "#0284c7",
        "width": 1.5,
        "style": "solid",
        "fontSize": 13,
        "magnet": False,
        "magnetStrength": "strong",
        "locked": False,
        "hidden": False,
    },
    "tv.scaleMode": "log",
    "tv.signalMode": "off",
    "tv.wlFontSize": 12,
    "tv.wlDetails": True,
    "tv.showAlerts": False,
    "tv.sidePanel": {"open": False, "tab": "wl"},
    "tv.splitPanes": [],
    "tv.adjDiv": True,
    "tv.noteList": {"sym": "", "tf": "", "sort": "alert", "sortVer": 2},
    "tv.fixAnomalies": True,
    "tv.tradeHistory": {"trades": [], "meta": None},
    "tv.lang": "en",
    "tv.theme": "system",
}

# Timeframe & signal enums
HOURLY_TIMEFRAMES: tuple[str, ...] = ("1H", "2H", "3H", "4H", "6H", "8H", "12H")
DAILY_TIMEFRAMES: tuple[str, ...] = (
    "1D", "2D", "3D", "4D",
    "1W", "2W", "3W",
    "1M", "2M", "3M", "4M", "6M",
    "1Y",
)
VALID_TIMEFRAMES: tuple[str, ...] = HOURLY_TIMEFRAMES + DAILY_TIMEFRAMES
VALID_SIGNALS: tuple[str, ...] = ("off", "hybrid", "r2", "s8c", "dip")

# Shared CSV column schemas
SPOT_COLUMNS: tuple[str, ...] = ("date", "open", "high", "low", "close", "volume")

INDEX_BASE_COLUMNS: tuple[str, ...] = (
    "date", "total_usd", "alt_usd", "btc_dom", "eth_dom",
    "total_vol_usd", "alt_vol_usd", "stable_usd",
)

INDEX_OHLC_COLUMNS: tuple[str, ...] = (
    "total_o", "total_h", "total_l",
    "alt_o", "alt_h", "alt_l",
    "t3_o", "t3_h", "t3_l", "t3_usd",
    "btc_dom_o", "btc_dom_h", "btc_dom_l",
    "eth_dom_o", "eth_dom_h", "eth_dom_l",
)

INDEX_EXTRA_COLUMNS: tuple[str, ...] = (
    "usdt_usd", "usdc_usd", "others_usd",
    "sol_dom", "bnb_dom", "xrp_dom", "doge_dom",
    "trx_dom", "ada_dom", "link_dom", "avax_dom",
    "ltc_dom", "bch_dom", "sui_dom", "shib_dom",
)

INDEX_ALL_COLUMNS: tuple[str, ...] = (
    INDEX_BASE_COLUMNS + INDEX_OHLC_COLUMNS + INDEX_EXTRA_COLUMNS
)

BENCHMARK_COLUMNS: tuple[str, ...] = ("date", "altseason", "cmc100", "cmc20")
