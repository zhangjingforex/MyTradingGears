#!/usr/bin/env python3
"""Generate a self-contained interactive multi-asset market chart (HTML).

Thin backwards-compatible CLI wrapper around py/builder.py, assembling the
modular sources under src/{html,css,js} and local CSV datasets into a single
zero-dependency standalone market_charts.html runnable directly via file://.
"""

from __future__ import annotations

from py.builder import (  # noqa: F401
    BASE_DIR,
    DEFAULT_BENCHMARKS,
    DEFAULT_HKCN_STOCKS,
    DEFAULT_INDICES,
    DEFAULT_OUTPUT,
    DEFAULT_STOCKS,
    assemble_css,
    assemble_html_shell,
    assemble_js,
    build_html,
    load_benchmarks,
    load_hkcn_stocks_packed,
    load_indices,
    load_stocks_packed,
    main,
    parse_args,
)

if __name__ == "__main__":
  raise SystemExit(main())
