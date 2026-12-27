#!/usr/bin/env python3
"""Convenience top-level wrapper for desktop/install_desktop_launcher.py.

Installs the 1-click standalone MyTradingGears desktop app (mytradinggears_app.py)
into ChromeOS Launcher -> Linux apps (and Linux/macOS application menus).
"""

from __future__ import annotations

from desktop.install_desktop_launcher import (  # noqa: F401
    install_linux,
    install_macos,
    main,
    uninstall_linux,
)

if __name__ == "__main__":
  raise SystemExit(main())
