#!/usr/bin/env python3
"""Local HTTP server for market_charts.html with instant auto-save to user_state.json.

Thin CLI wrapper around py/server.py preserving all flags and exports.
"""

from __future__ import annotations

from py.server import (  # noqa: F401
    ALLOWED_KEYS,
    DEFAULT_HOST,
    DEFAULT_HTML,
    DEFAULT_PORT,
    DEFAULT_STATE,
    DividendCache,
    MERGEABLE_KEYS,
    MarketChartsHandler,
    MarketChartsServer,
    StateStore,
    main,
)

if __name__ == "__main__":
  raise SystemExit(main())
