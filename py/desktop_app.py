"""Standalone zero-dependency Desktop App launcher for MyTradingGears.

Embeds the local 127.0.0.1 MyTradingGears engine (auto-save user_state.json,
SQLite candle & indicator cache, dividend/volume helpers, and User Guide docs)
inside a single 1-click desktop application lifecycle:
  1. Checks if a MyTradingGears instance is already running locally (single-instance
     guard) — if healthy, opens/focuses a window to the existing instance without
     spawning a duplicate server.
  2. Otherwise starts the embedded loopback server (preferred port 8765 with
     automatic fallback to any free local port), rebuilding market_charts.html
     automatically if missing or requested.
  3. Opens a clean, chromeless desktop app window via Chrome/Chromium/Brave/Edge
     `--app=<url>` with a dedicated persistent browser profile and WM class
     `MyTradingGears` (falling back gracefully to pywebview, ChromeOS
     `garcon-url-handler`, or the system default browser).
  4. Automatically shuts down the embedded server (flushing SQLite & releasing
     the instance lock) as soon as the app window closes.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
from typing import Any, Callable
from urllib.parse import urlsplit
import urllib.request
import webbrowser

try:
  import fcntl
except ImportError:  # Windows
  fcntl = None  # type: ignore[assignment]

from py.builder import build_html
from py.data_sync import CandleCacheStore, DEFAULT_DB_PATH
from py.io_utils import write_text_atomic
from py.server import (
    DEFAULT_HOST,
    DEFAULT_HTML,
    DEFAULT_PORT,
    DEFAULT_STATE,
    MarketChartsServer,
    StateStore,
    TRADING_DIR,
    resolve_default_state_file,
)

APP_PROFILE_NAME = "Default"
APP_URL_PATH = "/mytradinggears"


def wm_class_for_host(host: str = DEFAULT_HOST) -> str:
  """Compute the exact Wayland app_id / X11 WM_CLASS Chrome emits for `--app=http://<host>:<port>/mytradinggears`."""
  h = (host or DEFAULT_HOST).strip().strip("[]") or DEFAULT_HOST
  slug = APP_URL_PATH.lstrip("/")
  return f"chrome-{h}__{slug}-{APP_PROFILE_NAME}"


APP_WM_CLASS = wm_class_for_host(DEFAULT_HOST)
DEFAULT_WINDOW_WIDTH = 1480
DEFAULT_WINDOW_HEIGHT = 920


def default_runtime_dir() -> Path:
  """Return per-user runtime/cache directory for instance lockfile & logs."""
  sys_name = platform.system()
  if sys_name == "Darwin":
    base = Path.home() / "Library" / "Caches" / "MyTradingGears"
  elif sys_name == "Windows":
    base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local")) / "MyTradingGears"
  else:
    base = Path(os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache")) / "mytradinggears"
  return base.resolve()


def default_browser_profile_dir() -> Path:
  """Return persistent browser profile directory for Chrome/Chromium --app mode."""
  sys_name = platform.system()
  if sys_name == "Darwin":
    base = Path.home() / "Library" / "Application Support" / "MyTradingGears" / "browser-profile"
  elif sys_name == "Windows":
    base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local")) / "MyTradingGears" / "browser-profile"
  else:
    base = Path(os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share")) / "mytradinggears" / "browser-profile"
  return base.resolve()


def find_app_mode_browser() -> str | None:
  """Locate an installed Chromium-based browser supporting native `--app=<url>` windows."""
  env_override = os.environ.get("MYTRADINGGEARS_BROWSER", "").strip()
  if env_override:
    p = shutil.which(env_override) or (env_override if os.path.isfile(env_override) else None)
    if p:
      return p

  sys_name = platform.system()
  candidates: list[str] = []
  if sys_name == "Darwin":
    candidates = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ]
  elif sys_name == "Windows":
    pf = os.environ.get("PROGRAMFILES", r"C:\Program Files")
    pf86 = os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")
    la = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        os.path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(la, "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    ]
  else:
    for bin_name in (
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "brave-browser",
        "microsoft-edge",
        "microsoft-edge-stable",
    ):
      found = shutil.which(bin_name)
      if found:
        return found

  for cand in candidates:
    if cand and os.path.isfile(cand):
      return cand
  return None


def build_app_browser_cmd(
    browser_bin: str,
    url: str,
    profile_dir: Path,
    *,
    width: int = DEFAULT_WINDOW_WIDTH,
    height: int = DEFAULT_WINDOW_HEIGHT,
) -> list[str]:
  """Build command line for a clean, chromeless desktop app window."""
  parsed = urlsplit(url)
  wm_class = wm_class_for_host(parsed.hostname or DEFAULT_HOST)
  return [
      browser_bin,
      f"--app={url}",
      f"--user-data-dir={profile_dir}",
      f"--profile-directory={APP_PROFILE_NAME}",
      f"--class={wm_class}",
      f"--window-size={int(width)},{int(height)}",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
  ]


def _normalize_app_url(url: str) -> str:
  """Ensure a loopback server URL points to APP_URL_PATH so Chrome's Wayland app_id matches StartupWMClass."""
  p = urlsplit(url.strip())
  if not p.scheme or not p.netloc:
    return url.strip()
  return f"{p.scheme}://{p.netloc}{APP_URL_PATH}"


def is_server_healthy(url: str, *, timeout: float = 1.5) -> bool:
  """Return True if a local MyTradingGears engine is actively serving `url`."""
  p = urlsplit(url.strip())
  if not p.scheme or not p.netloc:
    return False
  check_url = f"{p.scheme}://{p.netloc}/api/state"
  try:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(check_url, headers={"Accept": "application/json"})
    with opener.open(req, timeout=timeout) as resp:
      if resp.status != 200:
        return False
      data = json.loads(resp.read().decode("utf-8", errors="replace"))
      return isinstance(data, dict) and "rev" in data
  except Exception:
    return False


def _choose_bind_port(host: str, preferred_port: int) -> int:
  """Use preferred_port if available, otherwise fall back to an ephemeral free port (0)."""
  if preferred_port <= 0:
    return 0
  af = socket.AF_INET6 if ":" in host else socket.AF_INET
  with socket.socket(af, socket.SOCK_STREAM) as sock:
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
      sock.bind((host, preferred_port))
      return preferred_port
    except OSError:
      return 0


def compute_code_fingerprint(repo_dir: Path = TRADING_DIR) -> str:
  """Return a short deterministic content hash of py/*.py to detect stale engines after updates."""
  h = hashlib.sha256()
  py_dir = repo_dir / "py"
  if py_dir.is_dir():
    for p in sorted(py_dir.glob("*.py")):
      try:
        h.update(p.name.encode("utf-8"))
        h.update(b"\0")
        h.update(p.read_bytes())
        h.update(b"\0")
      except OSError:
        continue
  return h.hexdigest()[:16]


def _pid_is_alive(pid: int) -> bool:
  if pid <= 0:
    return False
  try:
    os.kill(pid, 0)
    return True
  except ProcessLookupError:
    return False
  except PermissionError:
    return True
  except OSError:
    return False


def stop_stale_instance(
    runtime_dir: Path,
    expected_fingerprint: str,
    *,
    wait_sec: float = 3.0,
) -> bool:
  """If desktop_instance.json points to an older background engine, stop it so updates take effect."""
  inst_file = runtime_dir / "desktop_instance.json"
  if not inst_file.is_file():
    return False
  try:
    info = json.loads(inst_file.read_text(encoding="utf-8"))
  except Exception:
    return False
  if info.get("codeFingerprint") == expected_fingerprint:
    return False
  try:
    pid = int(info.get("pid") or 0)
  except Exception:
    return False
  if pid <= 0 or pid == os.getpid():
    return False
  if not stop_running_instance(runtime_dir):
    return False
  deadline = time.monotonic() + max(0.2, float(wait_sec))
  while time.monotonic() < deadline:
    if not _pid_is_alive(pid):
      break
    time.sleep(0.05)
  return True


def read_running_instance_url(
    runtime_dir: Path,
    *,
    preferred_host: str = DEFAULT_HOST,
    preferred_port: int = DEFAULT_PORT,
) -> str | None:
  """Return the URL of an already-running healthy local MyTradingGears instance, if any."""
  inst_file = runtime_dir / "desktop_instance.json"
  if inst_file.is_file():
    try:
      info = json.loads(inst_file.read_text(encoding="utf-8"))
      url = str(info.get("url") or "").strip()
      if url and is_server_healthy(url, timeout=1.0):
        return _normalize_app_url(url)
    except Exception:
      pass
  # Also detect a manually started serve_market_charts.py on the default port
  if preferred_port > 0:
    host_disp = f"[{preferred_host}]" if ":" in preferred_host else preferred_host
    cand = f"http://{host_disp}:{preferred_port}{APP_URL_PATH}"
    if is_server_healthy(cand, timeout=0.8):
      return cand
  return None


def stop_running_instance(runtime_dir: Path | None = None) -> bool:
  """Send SIGTERM to a running MyTradingGears desktop engine recorded in runtime_dir."""
  rt = (runtime_dir or default_runtime_dir()).resolve()
  inst_file = rt / "desktop_instance.json"
  if not inst_file.is_file():
    return False
  try:
    info = json.loads(inst_file.read_text(encoding="utf-8"))
    pid = int(info.get("pid") or 0)
  except Exception:
    return False
  if pid <= 0 or pid == os.getpid():
    return False
  try:
    os.kill(pid, signal.SIGTERM)
    return True
  except OSError:
    try:
      inst_file.unlink()
    except OSError:
      pass
    return False


class DesktopAppSession:
  """Manages embedded loopback engine lifecycle & single-instance coordination."""

  def __init__(
      self,
      *,
      host: str = DEFAULT_HOST,
      preferred_port: int = DEFAULT_PORT,
      html_path: Path = DEFAULT_HTML,
      state_path: Path | None = None,
      runtime_dir: Path | None = None,
      rebuild: bool = False,
      verbose: bool = False,
  ) -> None:
    self.host = host
    self.preferred_port = int(preferred_port)
    self.html_path = html_path.resolve()
    self._explicit_state = state_path is not None
    self.state_path = resolve_default_state_file(state_path)
    self.runtime_dir = (runtime_dir or default_runtime_dir()).resolve()
    self.rebuild = bool(rebuild)
    self.verbose = bool(verbose)

    self._lock_fh: Any = None
    self._server: MarketChartsServer | None = None
    self._server_thread: threading.Thread | None = None
    self._code_fingerprint: str = compute_code_fingerprint()
    self.url: str = ""
    self.reused_existing: bool = False

  def _acquire_lock(self) -> bool:
    self.runtime_dir.mkdir(parents=True, exist_ok=True)
    lock_path = self.runtime_dir / "desktop_instance.lock"
    fh = open(lock_path, "a+", encoding="utf-8")
    if fcntl is not None:
      try:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
      except OSError:
        fh.close()
        return False
    self._lock_fh = fh
    return True

  def _write_instance_file(self, port: int) -> None:
    inst_path = self.runtime_dir / "desktop_instance.json"
    payload = {
        "pid": os.getpid(),
        "host": self.host,
        "port": port,
        "url": self.url,
        "stateFile": str(self.state_path),
        "codeFingerprint": self._code_fingerprint,
        "startedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    inst_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    try:
      os.chmod(inst_path, 0o600)
    except OSError:
      pass

  def _remove_instance_file(self) -> None:
    inst_path = self.runtime_dir / "desktop_instance.json"
    try:
      if inst_path.is_file():
        info = json.loads(inst_path.read_text(encoding="utf-8"))
        if info.get("pid") == os.getpid():
          inst_path.unlink()
    except Exception:
      pass

  def start(self) -> str:
    """Start embedded loopback server or attach to an already-running healthy instance."""
    stop_stale_instance(self.runtime_dir, self._code_fingerprint)
    existing = read_running_instance_url(
        self.runtime_dir,
        preferred_host=self.host,
        preferred_port=self.preferred_port,
    )
    if existing:
      self.url = existing
      self.reused_existing = True
      return self.url

    got_lock = self._acquire_lock()
    if not got_lock:
      # Another launcher instance is mid-startup — wait briefly for it to come up
      deadline = time.monotonic() + 6.0
      while time.monotonic() < deadline:
        existing = read_running_instance_url(
            self.runtime_dir,
            preferred_host=self.host,
            preferred_port=self.preferred_port,
        )
        if existing:
          self.url = existing
          self.reused_existing = True
          return self.url
        time.sleep(0.15)

    if self.rebuild or not self.html_path.is_file():
      html_txt, _meta = build_html()
      write_text_atomic(self.html_path, html_txt)

    bind_port = _choose_bind_port(self.host, self.preferred_port)
    store = StateStore(self.state_path, default_path=DEFAULT_STATE)
    # Keep market_data_cache.sqlite strictly local (never inside a synced user_state.json folder).
    candle_db = (self.state_path.parent / "market_data_cache.sqlite") if self._explicit_state else DEFAULT_DB_PATH
    candle_store = CandleCacheStore(candle_db)
    lan_cfg = (self.runtime_dir / "lan_sync.json") if self._explicit_state else None
    gh_cfg = (self.runtime_dir / "github_sync.json") if self._explicit_state else None
    srv = MarketChartsServer(
        (self.host, bind_port),
        self.html_path,
        store,
        verbose=self.verbose,
        candle_store=candle_store,
        lan_sync_config_path=lan_cfg,
        lan_sync_auto_start=not self._explicit_state,
        github_sync_config_path=gh_cfg,
        github_sync_auto_start=not self._explicit_state,
    )

    thread = threading.Thread(
        target=srv.serve_forever,
        name="mytradinggears-desktop-httpd",
        daemon=True,
    )
    thread.start()

    actual_port = int(srv.bound_port)
    host_disp = f"[{self.host}]" if ":" in self.host else self.host
    self._server = srv
    self._server_thread = thread
    self.url = f"http://{host_disp}:{actual_port}{APP_URL_PATH}"
    self.reused_existing = False
    self._write_instance_file(actual_port)
    return self.url

  def stop(self) -> None:
    """Cleanly stop embedded engine, close SQLite cache, and release instance lock."""
    srv = self._server
    self._server = None
    self._server_thread = None
    if srv is not None:
      try:
        srv.shutdown()
        srv.server_close()
      except Exception:
        pass
    self._remove_instance_file()
    if self._lock_fh is not None:
      try:
        if fcntl is not None:
          fcntl.flock(self._lock_fh.fileno(), fcntl.LOCK_UN)
        self._lock_fh.close()
      except Exception:
        pass
      self._lock_fh = None


def launch_desktop_window(
    url: str,
    *,
    profile_dir: Path | None = None,
    use_system_browser: bool = False,
    wait_for_close: bool = True,
    browser_finder: Callable[[], str | None] = find_app_mode_browser,
    garcon_finder: Callable[[], str | None] | None = None,
    popen_fn: Callable[..., Any] = subprocess.Popen,
) -> tuple[str, int]:
  """Launch MyTradingGears in a standalone desktop app window and optionally wait for close.

  Returns `(mode, exit_code)` where mode is `'chrome_app'`, `'pywebview'`,
  `'garcon_browser'`, or `'system_browser'`.
  """
  if not use_system_browser:
    browser_bin = browser_finder()
    if browser_bin:
      prof = (profile_dir or default_browser_profile_dir()).resolve()
      prof.mkdir(parents=True, exist_ok=True)
      cmd = build_app_browser_cmd(browser_bin, url, prof)
      proc = popen_fn(
          cmd,
          stdout=subprocess.DEVNULL,
          stderr=subprocess.DEVNULL,
      )
      if not wait_for_close:
        return ("chrome_app", 0)
      rc = int(proc.wait() or 0)
      return ("chrome_app", rc)

    # Optional native WebView fallback if pywebview is installed
    try:
      import webview  # type: ignore[import-not-found]
      webview.create_window(
          "MyTradingGears",
          url,
          width=DEFAULT_WINDOW_WIDTH,
          height=DEFAULT_WINDOW_HEIGHT,
          min_size=(960, 640),
      )
      webview.start()
      return ("pywebview", 0)
    except Exception:
      pass

  # ChromeOS Crostini host-browser opener fallback when no Linux Chromium binary is installed
  find_garcon = garcon_finder or (lambda: shutil.which("garcon-url-handler"))
  garcon_bin = find_garcon()
  if garcon_bin:
    popen_fn([garcon_bin, url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return ("garcon_browser", 0)

  webbrowser.open(url)
  return ("system_browser", 0)


def _configure_log_file(runtime_dir: Path) -> None:
  """When launched GUI-only (no TTY stdout), redirect diagnostics to a local log file."""
  if sys.stdout and sys.stdout.isatty():
    return
  try:
    runtime_dir.mkdir(parents=True, exist_ok=True)
    log_path = runtime_dir / "desktop_app.log"
    fh = open(log_path, "w", encoding="utf-8")
    os.chmod(log_path, 0o600)
    sys.stdout = fh  # type: ignore[assignment]
    sys.stderr = fh  # type: ignore[assignment]
  except Exception:
    pass


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
  p = argparse.ArgumentParser(
      description="Launch MyTradingGears as a standalone 1-click desktop application (no separate server needed)."
  )
  p.add_argument("--host", default=DEFAULT_HOST, help=f"Loopback bind host (default {DEFAULT_HOST})")
  p.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Preferred loopback port (default {DEFAULT_PORT}; auto-falls back if busy)")
  p.add_argument("--html", type=Path, default=DEFAULT_HTML, help=f"Path to market_charts.html (default {DEFAULT_HTML})")
  p.add_argument("--state-file", type=Path, default=None, help=f"Path to user_state.json (default: saved sync config or {DEFAULT_STATE})")
  p.add_argument("--rebuild", action="store_true", help="Rebuild market_charts.html before opening")
  p.add_argument("--use-system-browser", action="store_true", help="Open in default/ChromeOS host browser tab instead of isolated app window")
  p.add_argument("--profile-dir", type=Path, default=None, help="Override persistent Chrome/Chromium app profile directory")
  p.add_argument("--stop", action="store_true", help="Stop an already-running MyTradingGears background desktop engine and exit")
  p.add_argument("--verbose", action="store_true", help="Log HTTP requests")
  return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
  args = parse_args(argv)
  if args.host not in ("127.0.0.1", "localhost", "::1"):
    sys.stderr.write(f"[error] Refusing to bind to non-loopback address {args.host!r}\n")
    return 2

  rt_dir = default_runtime_dir()
  if args.stop:
    stopped = stop_running_instance(rt_dir)
    print("Stopped MyTradingGears engine." if stopped else "No running MyTradingGears desktop engine found.")
    return 0

  _configure_log_file(rt_dir)

  session = DesktopAppSession(
      host=args.host,
      preferred_port=args.port,
      html_path=args.html,
      state_path=args.state_file,
      runtime_dir=rt_dir,
      rebuild=args.rebuild,
      verbose=args.verbose,
  )

  stop_event = threading.Event()

  def _handle_sig(_signum: int, _frame: Any) -> None:
    stop_event.set()
    session.stop()
    raise SystemExit(0)

  for sig_name in ("SIGINT", "SIGTERM"):
    sig = getattr(signal, sig_name, None)
    if sig is not None:
      try:
        signal.signal(sig, _handle_sig)
      except Exception:
        pass

  url = session.start()
  print(
      f"MyTradingGears Desktop App {'attached to existing engine' if session.reused_existing else 'engine started'} at {url}",
      flush=True,
  )

  try:
    # If reusing an already-running engine, simply open/focus a window and exit launcher immediately
    wait_close = not session.reused_existing
    mode, _ = launch_desktop_window(
        url,
        profile_dir=args.profile_dir,
        use_system_browser=args.use_system_browser,
        wait_for_close=wait_close,
    )
    if mode in ("system_browser", "garcon_browser") and not session.reused_existing:
      # Browser tab opener does not block on tab close; stay alive until SIGINT/SIGTERM or --stop
      print(f"Running with {mode}. Stop via Ctrl+C or `python3 mytradinggears_app.py --stop`.", flush=True)
      while not stop_event.wait(1.0):
        pass
  except (KeyboardInterrupt, SystemExit):
    pass
  finally:
    if not session.reused_existing:
      session.stop()
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
