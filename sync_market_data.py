#!/usr/bin/env python3
"""CLI wrapper to download/sync all timeframe data for all available symbols."""

import sys

from py.data_sync import main

if __name__ == "__main__":
  raise SystemExit(main())
