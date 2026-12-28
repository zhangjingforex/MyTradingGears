#!/usr/bin/env python3
"""Install or uninstall the 1-click MyTradingGears standalone Desktop App shortcut.

ChromeOS (Crostini) & Linux:
  - Installs crisp PNG icons (48/128/256px) + scalable SVG icon under
    ~/.local/share/icons/hicolor/ (PNG ensures ChromeOS Launcher & Shelf always
    display the custom candlestick icon)
  - Installs app menu launcher to ~/.local/share/applications/mytradinggears.desktop
    running mytradinggears_app.py directly (chromeless standalone app window via
    Chrome/Chromium --app mode, with embedded auto-save server lifecycle)
  - Installs desktop icon to ~/Desktop/MyTradingGears.desktop (if ~/Desktop exists)
  - Optional --autostart installs a systemd --user service for serve_market_charts.py
  - Refreshes desktop & icon caches and marks launcher trusted when supported

macOS:
  - Creates ~/Applications/MyTradingGears.app bundle launching mytradinggears_app.py
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import platform
import shlex
import shutil
import stat
import subprocess
import sys

PROJECT_DIR = Path(__file__).resolve().parent.parent
if str(PROJECT_DIR) not in sys.path:
  sys.path.insert(0, str(PROJECT_DIR))

from py.app_icon import APP_ICON_SVG, render_app_icon_png
from py.desktop_app import APP_WM_CLASS, find_app_mode_browser, stop_running_instance, wm_class_for_host
from py.io_utils import write_bytes_atomic, write_text_atomic
from py.server import DEFAULT_HOST, DEFAULT_PORT

APP_ID = "mytradinggears"
APP_NAME = "MyTradingGears"
ICON_SRC = PROJECT_DIR / "desktop" / "mytradinggears.svg"
ENTRYPOINT = PROJECT_DIR / "mytradinggears_app.py"
ICON_SIZES = (48, 128, 256)


def _is_crostini() -> bool:
  return (
      Path("/dev/.cros_milestone").exists()
      or shutil.which("garcon-url-handler") is not None
      or os.environ.get("SOMMELIER_VERSION") is not None
  )


def _desktop_entry_content(
    python_bin: str,
    entrypoint: Path,
    icon_name_or_path: str,
    *,
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    use_system_browser: bool = False,
) -> str:
  parts = [shlex.quote(python_bin), shlex.quote(str(entrypoint))]
  if host != DEFAULT_HOST:
    parts.extend(["--host", shlex.quote(host)])
  if port != DEFAULT_PORT:
    parts.extend(["--port", str(int(port))])
  if use_system_browser:
    parts.append("--use-system-browser")
  exec_cmd = " ".join(parts)
  stop_cmd = f"{shlex.quote(python_bin)} {shlex.quote(str(entrypoint))} --stop"
  return "\n".join([
      "[Desktop Entry]",
      "Version=1.0",
      "Type=Application",
      f"Name={APP_NAME}",
      "GenericName=Market Charts & Signal Screener",
      "Comment=100% local multi-asset Market Charts, Watchlist, Replay & Signal Screener",
      f"Exec={exec_cmd}",
      f"Path={entrypoint.parent}",
      f"Icon={icon_name_or_path}",
      "Terminal=false",
      "Categories=Finance;Office;Utility;",
      "Keywords=stocks;crypto;charts;trading;screener;watchlist;replay;",
      "StartupNotify=true",
      f"StartupWMClass={wm_class_for_host(host)}",
      "Actions=StopApp;",
      "",
      "[Desktop Action StopApp]",
      "Name=Stop background engine",
      f"Exec={stop_cmd}",
      "",
  ])


def _systemd_unit_content(repo_dir: Path, python_bin: str, host: str, port: int) -> str:
  q_py = shlex.quote(python_bin)
  q_srv = shlex.quote(str(repo_dir / "serve_market_charts.py"))
  q_host = shlex.quote(host)
  return f"""[Unit]
Description=MyTradingGears local auto-save chart server
After=network-online.target

[Service]
Type=simple
WorkingDirectory={repo_dir}
ExecStart={q_py} {q_srv} --no-open --host {q_host} --port {port}
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
"""


def _refresh_desktop_caches(home: Path) -> None:
  apps_dir = home / ".local" / "share" / "applications"
  icons_dir = home / ".local" / "share" / "icons" / "hicolor"
  upd = shutil.which("update-desktop-database")
  if upd and apps_dir.is_dir():
    try:
      subprocess.run([upd, str(apps_dir)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
    except Exception:
      pass
  gtk_cache = shutil.which("gtk-update-icon-cache")
  if gtk_cache and icons_dir.is_dir():
    try:
      subprocess.run([gtk_cache, "-q", "-t", "-f", str(icons_dir)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
    except Exception:
      pass


def install_linux(
    *,
    home_dir: Path | None = None,
    python_bin: str | None = None,
    entrypoint: Path = ENTRYPOINT,
    icon_src: Path = ICON_SRC,
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    use_system_browser: bool = False,
    autostart: bool = False,
    skip_desktop: bool = False,
) -> dict[str, str]:
  home = (home_dir or Path.home()).expanduser().resolve()
  py_exec = python_bin or sys.executable or shutil.which("python3") or "python3"
  ep = entrypoint.resolve()
  repo_dir = ep.parent

  # Ensure market_charts.html exists so 1-click launch is instant
  html_path = repo_dir / "market_charts.html"
  build_script = repo_dir / "build_market_charts.py"
  if not html_path.is_file() and build_script.is_file():
    subprocess.run([py_exec, str(build_script)], cwd=str(repo_dir), check=True)

  icons_root = home / ".local" / "share" / "icons" / "hicolor"
  svg_dst = icons_root / "scalable" / "apps" / f"{APP_ID}.svg"
  if icon_src.is_file():
    write_bytes_atomic(svg_dst, icon_src.read_bytes())
  else:
    write_text_atomic(svg_dst, APP_ICON_SVG)

  png_256 = icons_root / "256x256" / "apps" / f"{APP_ID}.png"
  for sz in ICON_SIZES:
    dst = icons_root / f"{sz}x{sz}" / "apps" / f"{APP_ID}.png"
    write_bytes_atomic(dst, render_app_icon_png(sz))

  apps_dir = home / ".local" / "share" / "applications"
  apps_dir.mkdir(parents=True, exist_ok=True)
  entry_txt = _desktop_entry_content(
      py_exec,
      ep,
      str(png_256),
      host=host,
      port=port,
      use_system_browser=use_system_browser,
  )

  app_desktop = apps_dir / f"{APP_ID}.desktop"
  write_text_atomic(app_desktop, entry_txt)
  app_desktop.chmod(0o755)

  installed: dict[str, str] = {
      "icon": str(png_256),
      "svgIcon": str(svg_dst),
      "appMenu": str(app_desktop),
  }

  desktop_dir = home / "Desktop"
  if not skip_desktop and desktop_dir.is_dir():
    desk_shortcut = desktop_dir / f"{APP_NAME}.desktop"
    write_text_atomic(desk_shortcut, entry_txt)
    desk_shortcut.chmod(0o755)
    installed["desktopShortcut"] = str(desk_shortcut)
    gio = shutil.which("gio")
    if gio:
      try:
        subprocess.run(
            [gio, "set", str(desk_shortcut), "metadata::trusted", "true"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3,
        )
      except Exception:
        pass

  if autostart:
    service = home / ".config" / "systemd" / "user" / f"{APP_ID}.service"
    write_text_atomic(service, _systemd_unit_content(repo_dir, py_exec, host, port))
    systemd_status = "written_only"
    if home == Path.home().resolve() and shutil.which("systemctl"):
      r1 = subprocess.run(["systemctl", "--user", "daemon-reload"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
      r2 = subprocess.run(["systemctl", "--user", "enable", "--now", f"{APP_ID}.service"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
      if r1.returncode == 0 and r2.returncode == 0:
        systemd_status = "enabled"
    installed["systemdService"] = f"{service} ({systemd_status})"

  # Ensure mytradinggears_app.py itself is executable
  if ep.is_file():
    try:
      st = ep.stat()
      ep.chmod(st.st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    except OSError:
      pass

  if home == Path.home().resolve():
    _refresh_desktop_caches(home)

  return installed


def uninstall_linux(*, home_dir: Path | None = None) -> list[str]:
  home = (home_dir or Path.home()).expanduser().resolve()
  is_real_home = home == Path.home().resolve()

  service = home / ".config" / "systemd" / "user" / f"{APP_ID}.service"
  if is_real_home and shutil.which("systemctl") and service.exists():
    subprocess.run(["systemctl", "--user", "disable", "--now", f"{APP_ID}.service"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
  if is_real_home:
    stop_running_instance()

  icons_root = home / ".local" / "share" / "icons" / "hicolor"
  targets = [
      home / ".local" / "share" / "applications" / f"{APP_ID}.desktop",
      home / "Desktop" / f"{APP_NAME}.desktop",
      icons_root / "scalable" / "apps" / f"{APP_ID}.svg",
      *(icons_root / f"{sz}x{sz}" / "apps" / f"{APP_ID}.png" for sz in ICON_SIZES),
      service,
      home / ".local" / "bin" / f"{APP_ID}-launch",  # clean up legacy bash wrapper if present
  ]
  removed: list[str] = []
  for p in targets:
    if p.is_file() or p.is_symlink():
      try:
        p.unlink()
        removed.append(str(p))
      except OSError:
        pass

  if is_real_home:
    if shutil.which("systemctl"):
      subprocess.run(["systemctl", "--user", "daemon-reload"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    _refresh_desktop_caches(home)
  return removed


def install_macos(
    *,
    home_dir: Path | None = None,
    python_bin: str | None = None,
    entrypoint: Path = ENTRYPOINT,
) -> dict[str, str]:
  home = (home_dir or Path.home()).expanduser().resolve()
  py_exec = python_bin or sys.executable or shutil.which("python3") or "/usr/bin/python3"
  ep = entrypoint.resolve()

  app_dir = home / "Applications" / f"{APP_NAME}.app"
  mac_dir = app_dir / "Contents" / "MacOS"
  mac_dir.mkdir(parents=True, exist_ok=True)

  plist = app_dir / "Contents" / "Info.plist"
  write_text_atomic(
      plist,
      f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>{APP_NAME}</string>
  <key>CFBundleDisplayName</key><string>{APP_NAME}</string>
  <key>CFBundleIdentifier</key><string>com.mytradinggears.desktop</string>
  <key>CFBundleVersion</key><string>1.0</string>
  <key>CFBundleExecutable</key><string>{APP_NAME}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
</dict>
</plist>
""",
  )

  launcher = mac_dir / APP_NAME
  write_text_atomic(
      launcher,
      f"#!/bin/sh\nexec {shlex.quote(py_exec)} {shlex.quote(str(ep))} \"$@\"\n",
  )
  launcher.chmod(0o755)
  return {"appBundle": str(app_dir)}


def main(argv: list[str] | None = None) -> int:
  ap = argparse.ArgumentParser(
      description="Install/uninstall the 1-click MyTradingGears standalone Desktop App launcher (ChromeOS, Linux & macOS)."
  )
  ap.add_argument("--host", default=DEFAULT_HOST, help=f"Loopback bind host (default: {DEFAULT_HOST})")
  ap.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Preferred loopback port (default: {DEFAULT_PORT})")
  ap.add_argument("--use-system-browser", action="store_true", help="Open in default/ChromeOS host browser instead of Chrome --app window")
  ap.add_argument("--autostart", action="store_true", help="Also install & enable a systemd --user service for serve_market_charts.py")
  ap.add_argument("--no-desktop", action="store_true", help="Install only in Applications menu (skip ~/Desktop)")
  ap.add_argument("--launch", action="store_true", help="Launch MyTradingGears immediately after installing")
  ap.add_argument("--uninstall", action="store_true", help="Remove installed desktop shortcuts, icons, and optional systemd service")
  ap.add_argument("--home", type=Path, default=None, help="Override target home directory (default: current user's $HOME)")
  args = ap.parse_args(argv)

  if args.port < 1 or args.port > 65535:
    sys.stderr.write(f"[error] Invalid --port: {args.port} (must be 1..65535)\n")
    return 2

  sys_name = platform.system()
  if args.uninstall:
    if sys_name == "Darwin" and args.home is None:
      app_dir = Path.home() / "Applications" / f"{APP_NAME}.app"
      if app_dir.exists():
        shutil.rmtree(app_dir)
        print(f"Removed {app_dir}")
      return 0
    removed = uninstall_linux(home_dir=args.home)
    print(f"Removed {len(removed)} file(s):" if removed else "No installed shortcuts found.")
    for r in removed:
      print(f"  - {r}")
    return 0

  if sys_name == "Darwin" and args.home is None:
    res = install_macos()
  else:
    res = install_linux(
        home_dir=args.home,
        host=args.host,
        port=args.port,
        use_system_browser=args.use_system_browser,
        autostart=args.autostart,
        skip_desktop=args.no_desktop,
    )

  print("Installed MyTradingGears Standalone Desktop App launcher:")
  for k, v in res.items():
    print(f"  {k}: {v}")

  if sys_name != "Darwin":
    browser_bin = find_app_mode_browser()
    print()
    if browser_bin:
      print(f"Window mode: standalone chromeless app window via {browser_bin}")
    else:
      print("Window mode: ChromeOS/system browser fallback (no Linux Chrome/Chromium binary found).")
      if _is_crostini():
        print("  Tip: for a true chromeless standalone window inside ChromeOS, run `sudo apt install chromium`")
        print("       or once open in Chrome click ⋮ -> Cast, save, and share -> Create shortcut... -> 'Open as window'.")
    print("ChromeOS 1-click setup:")
    print("  1. Open ChromeOS Launcher -> Linux apps -> MyTradingGears.")
    print("  2. Right-click MyTradingGears -> Pin to shelf.")
    print("  Uninstall anytime with: python3 desktop/install_desktop_launcher.py --uninstall")

  if args.launch:
    py_exec = sys.executable or shutil.which("python3") or "python3"
    subprocess.Popen([py_exec, str(ENTRYPOINT)])
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
