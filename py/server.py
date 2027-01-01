"""Local loopback HTTP server for market_charts.html with atomic user_state.json sync.

Shares PERSISTED_STATE_KEYS / ALLOWED_STATE_KEYS / MERGEABLE_STATE_KEYS directly
from py/state_schema.py so client and server persisted keys never drift.
"""

from __future__ import annotations

import argparse
import datetime
import gzip
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import platform
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
from urllib.parse import parse_qs, quote, unquote, urlparse
import urllib.request
import webbrowser

from py.alt_bars_feeds import ALL_SUPPORTED_ALT_BARS_IDS, AltBarsFeedCache
from py.app_icon import APP_ICON_SVG, render_app_icon_png
from py.crypto_index_feeds import ALL_SUPPORTED_INDEX_IDS, CryptoIndexFeedCache
from py.data_sync import CANDLE_ID_RE, CandleCacheStore, DEFAULT_DB_PATH, ServerSyncManager
from py.github_sync import GitHubSyncManager, default_github_sync_config_path
from py.io_utils import write_bytes_atomic
from py.lan_sync import LanSyncManager, default_lan_sync_config_path
from py.state_schema import (
    ALLOWED_STATE_KEYS,
    EXCLUDED_CACHE_KEYS,
    MERGEABLE_STATE_KEYS,
)

try:
  from zoneinfo import ZoneInfo
except ImportError:
  ZoneInfo = None

TRADING_DIR = Path(__file__).resolve().parent.parent
DEFAULT_HTML = TRADING_DIR / "market_charts.html"
DEFAULT_STATE = TRADING_DIR / "user_state.json"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
MAX_BODY_BYTES = 10 * 1024 * 1024  # 10 MiB
STATE_MARKER = b"<!--__SERVER_STATE__-->"

# Backwards-compatible aliases
ALLOWED_KEYS = ALLOWED_STATE_KEYS
MERGEABLE_KEYS = MERGEABLE_STATE_KEYS
ALLOWED_DOCS_MIME = {
    ".html": "text/html; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".png": "image/png",
    ".gif": "image/gif",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
}

KEY_RE = re.compile(r"^tv\.[A-Za-z0-9_]{1,40}$")
DIV_SYMBOL_RE = re.compile(r"^[A-Za-z0-9._^=-]{1,20}$")
DIV_CACHE_TTL_SEC = 6 * 3600
VOL_CACHE_TTL_SEC = 1800
DIV_CACHE_MAX_ENTRIES = 5000
DIV_YAHOO_HOSTS = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")


def _is_valid_key(key: object) -> bool:
  return (
      isinstance(key, str)
      and key in ALLOWED_STATE_KEYS
      and key not in EXCLUDED_CACHE_KEYS
      and bool(KEY_RE.match(key))
  )


def _safe_inline_json(obj: object) -> bytes:
  text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
  text = text.replace("</", "<\\/").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
  return text.encode("utf-8")


def _extract_state_dict(raw: object) -> dict[str, object]:
  """Accept either {version, state: {tv.*: val}} or flat {tv.*: val_or_json_str}."""
  if not isinstance(raw, dict):
    return {}
  src = raw.get("state") if isinstance(raw.get("state"), dict) else raw
  out: dict[str, object] = {}
  for k, v in src.items():
    if not _is_valid_key(k):
      continue
    if isinstance(v, str):
      try:
        v = json.loads(v)
      except json.JSONDecodeError:
        pass
    out[k] = v
  return out


def default_state_file_config_path() -> Path:
  """Return per-user config file storing an optional custom synced user_state.json path."""
  sys_name = platform.system()
  if sys_name == "Darwin":
    base = Path.home() / "Library" / "Application Support" / "MyTradingGears"
  elif sys_name == "Windows":
    base = Path(os.environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming")) / "MyTradingGears"
  else:
    base = Path(os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config")) / "mytradinggears"
  return (base / "state_file.json").resolve()


def load_configured_state_file(config_path: Path | None = None) -> Path | None:
  """Load saved custom synced state-file path if configured and its parent directory exists."""
  cfg = (config_path or default_state_file_config_path()).resolve()
  if not cfg.is_file():
    return None
  try:
    raw = json.loads(cfg.read_text(encoding="utf-8"))
    p_str = str(raw.get("stateFile") or "").strip() if isinstance(raw, dict) else ""
    if not p_str:
      return None
    p = Path(p_str).expanduser().resolve()
    if p.suffix.lower() != ".json":
      return None
    if p.exists() or p.parent.is_dir():
      return p
  except Exception:
    pass
  return None


def save_configured_state_file(state_path: Path | None, config_path: Path | None = None) -> None:
  """Persist (or clear when None) custom synced user_state.json path."""
  cfg = (config_path or default_state_file_config_path()).resolve()
  if state_path is None:
    try:
      if cfg.is_file():
        cfg.unlink()
    except OSError:
      pass
    return
  payload = {
      "version": 1,
      "stateFile": str(state_path.expanduser().resolve()),
      "updatedMs": int(time.time() * 1000),
  }
  data = (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
  write_bytes_atomic(cfg, data, mode=0o600, fsync=True)


def resolve_default_state_file(explicit: Path | None = None, config_path: Path | None = None) -> Path:
  """Resolve effective user_state.json path: explicit CLI arg > saved synced config > DEFAULT_STATE."""
  if explicit is not None:
    return explicit.expanduser().resolve()
  configured = load_configured_state_file(config_path)
  if configured is not None:
    return configured
  return DEFAULT_STATE.resolve()


def _validate_state_file_target(raw_path: str) -> tuple[Path | None, str]:
  s = str(raw_path or "").strip()
  if not s or "\x00" in s:
    return None, "Please enter a valid .json file path"
  try:
    p = Path(s).expanduser().resolve()
  except Exception:
    return None, "Invalid file path"
  if p.is_dir():
    p = p / "user_state.json"
  if p.suffix.lower() != ".json":
    return None, "Synced state file must end with .json"
  if ".git" in p.parts:
    return None, "Cannot place synced state file inside a .git directory"
  if not p.parent.exists():
    return None, f"Parent folder does not exist: {p.parent}"
  return p, ""


def has_native_file_picker() -> bool:
  sys_name = platform.system()
  if sys_name == "Darwin":
    return bool(shutil.which("osascript"))
  if sys_name != "Windows":
    if shutil.which("zenity") or shutil.which("kdialog"):
      return True
  try:
    import tkinter  # noqa: F401
    return True
  except Exception:
    return False


def open_native_state_file_dialog(mode: str = "open", initial_path: Path | None = None) -> tuple[bool, str | None]:
  """Open a native OS file dialog to pick or create a synced user_state.json.

  Returns `(supported, selected_path_or_none)`.
  """
  is_save = mode == "save"
  init_dir = str((initial_path.parent if initial_path else Path.home()).resolve())
  init_file = str((initial_path if initial_path else Path.home() / "user_state.json").resolve())
  sys_name = platform.system()

  if sys_name == "Darwin" and shutil.which("osascript"):
    script = (
        'POSIX path of (choose file name with prompt "Create synced user_state.json" default name "user_state.json")'
        if is_save
        else 'POSIX path of (choose file with prompt "Select synced user_state.json" of type {"public.json", "json"})'
    )
    try:
      res = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=180)
      if res.returncode == 0 and res.stdout.strip():
        return True, res.stdout.strip()
      return True, None
    except Exception:
      return False, None

  if sys_name != "Windows":
    zenity = shutil.which("zenity")
    if zenity:
      cmd = [
          zenity,
          "--file-selection",
          "--title=" + ("Create Synced user_state.json" if is_save else "Select Synced user_state.json"),
          f"--filename={init_file if is_save else init_dir + '/'}",
          "--file-filter=JSON files | *.json",
          "--file-filter=All files | *",
      ]
      if is_save:
        cmd.extend(["--save", "--confirm-overwrite"])
      try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if res.returncode == 0 and res.stdout.strip():
          return True, res.stdout.strip()
        if res.returncode in (1, 5):
          return True, None
      except Exception:
        pass
    kdialog = shutil.which("kdialog")
    if kdialog:
      cmd = (
          [kdialog, "--getsavefilename", init_file, "*.json|JSON files"]
          if is_save
          else [kdialog, "--getopenfilename", init_dir, "*.json|JSON files"]
      )
      try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if res.returncode == 0 and res.stdout.strip():
          return True, res.stdout.strip()
        if res.returncode == 1:
          return True, None
      except Exception:
        pass

  try:
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    try:
      root.attributes("-topmost", True)
    except Exception:
      pass
    if is_save:
      picked = filedialog.asksaveasfilename(
          title="Create Synced user_state.json",
          initialdir=init_dir,
          initialfile="user_state.json",
          defaultextension=".json",
          filetypes=[("JSON files", "*.json"), ("All files", "*.*")],
      )
    else:
      picked = filedialog.askopenfilename(
          title="Select Synced user_state.json",
          initialdir=init_dir,
          filetypes=[("JSON files", "*.json"), ("All files", "*.*")],
      )
    root.destroy()
    return True, (picked or None)
  except Exception:
    return False, None


class StateStore:
  """Thread-safe, crash-safe JSON state store backed by a single file."""

  def __init__(self, path: Path, default_path: Path | None = None) -> None:
    self.path = path.resolve()
    self._default_path = (default_path or DEFAULT_STATE).resolve()
    self._lock = threading.Lock()
    self._state: dict[str, object] = {}
    self._rev = 0
    self._exists = False
    self._mtime_ns = -1
    self._size = -1
    self._updated_ms = 0
    self._reload_locked()

  def _reload_locked(self) -> None:
    try:
      st = self.path.stat()
    except FileNotFoundError:
      if self._exists:
        self._state = {}
        self._exists = False
        self._mtime_ns = -1
        self._size = -1
        self._updated_ms = 0
        self._rev += 1
      return
    if st.st_mtime_ns == self._mtime_ns and st.st_size == self._size and self._exists:
      return
    # Retry briefly in case an external sync client (Syncthing / Google Drive) is mid-write.
    raw = None
    last_exc: Exception | None = None
    raw_text = ""
    for attempt in range(3):
      try:
        st = self.path.stat()
        raw_text = self.path.read_text(encoding="utf-8")
        if not raw_text.strip():
          if self._exists and attempt < 2:
            time.sleep(0.08)
            continue
          if self._exists:
            # Transient empty read during external sync — keep last good in-memory state.
            return
          raw = {}
          last_exc = None
          break
        raw = json.loads(raw_text)
        last_exc = None
        break
      except Exception as exc:
        last_exc = exc
        if attempt < 2:
          time.sleep(0.08)
    if last_exc is not None or not isinstance(raw, dict):
      if self._exists:
        # Never quarantine or wipe an active synced file on a transient mid-sync read failure.
        sys.stderr.write(f"[warn] Transient read error on {self.path} (keeping previous state): {last_exc}\n")
        return
      backup = self.path.with_name(f"{self.path.stem}.corrupt.{int(time.time())}{self.path.suffix}")
      try:
        os.replace(self.path, backup)
        sys.stderr.write(f"[warn] Corrupt state file moved to {backup}: {last_exc}\n")
      except OSError as move_exc:
        sys.stderr.write(f"[warn] Failed to read state file {self.path}: {last_exc} (backup failed: {move_exc})\n")
      self._state = {}
      self._exists = False
      self._mtime_ns = -1
      self._size = -1
      self._updated_ms = 0
      self._rev += 1
      return
    parsed = _extract_state_dict(raw)
    changed = (not self._exists) or (parsed != self._state)
    self._state = parsed
    self._exists = True
    self._mtime_ns = st.st_mtime_ns
    self._size = st.st_size
    up_ms = raw.get("updatedMs")
    self._updated_ms = int(up_ms) if isinstance(up_ms, (int, float)) and up_ms > 0 else int(st.st_mtime_ns // 1_000_000)
    if changed or self._rev == 0:
      self._rev += 1

  def _write_locked(self) -> None:
    now_ms = int(time.time() * 1000)
    payload = {
        "version": 1,
        "updatedMs": now_ms,
        "state": self._state,
    }
    data = (json.dumps(payload, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")
    write_bytes_atomic(self.path, data, mode=0o600, fsync=True)
    st = self.path.stat()
    self._exists = True
    self._mtime_ns = st.st_mtime_ns
    self._size = st.st_size
    self._updated_ms = now_ms
    self._rev += 1

  def file_info(self) -> dict[str, object]:
    with self._lock:
      self._reload_locked()
      return {
          "path": str(self.path),
          "file": self.path.name,
          "defaultPath": str(self._default_path),
          "isCustom": self.path != self._default_path,
          "exists": self._exists,
          "rev": self._rev,
          "updatedMs": self._updated_ms,
          "hasNativePicker": has_native_file_picker(),
      }

  def retarget(self, new_path: Path, *, mode: str = "link") -> dict[str, object]:
    """Switch backing state file live (used for Option C synced Drive/Syncthing folder)."""
    target = new_path.expanduser().resolve()
    with self._lock:
      prev_path = self.path
      prev_state = json.loads(json.dumps(self._state))
      prev_exists = self._exists
      prev_mtime = self._mtime_ns
      prev_size = self._size
      prev_updated = self._updated_ms
      wrote_initial = False
      loaded_count = 0
      try:
        if mode == "new" or not target.is_file():
          self.path = target
          self._state = prev_state
          self._write_locked()
          wrote_initial = True
        else:
          raw_text = target.read_text(encoding="utf-8")
          if not raw_text.strip():
            self.path = target
            self._state = prev_state
            self._write_locked()
            wrote_initial = True
          else:
            parsed_raw = json.loads(raw_text)
            if not isinstance(parsed_raw, dict):
              raise ValueError("Selected file must contain a JSON object")
            parsed = _extract_state_dict(parsed_raw)
            st = target.stat()
            self.path = target
            if parsed:
              self._state = parsed
              loaded_count = len(parsed)
              self._exists = True
              self._mtime_ns = st.st_mtime_ns
              self._size = st.st_size
              up_ms = parsed_raw.get("updatedMs")
              self._updated_ms = int(up_ms) if isinstance(up_ms, (int, float)) and up_ms > 0 else int(st.st_mtime_ns // 1_000_000)
              self._rev += 1
            else:
              self._state = prev_state
              self._write_locked()
              wrote_initial = True
      except Exception:
        self.path = prev_path
        self._state = prev_state
        self._exists = prev_exists
        self._mtime_ns = prev_mtime
        self._size = prev_size
        self._updated_ms = prev_updated
        raise
      snap = {
          "rev": self._rev,
          "exists": self._exists,
          "file": self.path.name,
          "path": str(self.path),
          "isCustom": self.path != self._default_path,
          "updatedMs": self._updated_ms,
          "state": json.loads(json.dumps(self._state)),
      }
      return {
          "ok": True,
          "path": str(self.path),
          "file": self.path.name,
          "defaultPath": str(self._default_path),
          "isCustom": self.path != self._default_path,
          "loadedCount": loaded_count,
          "wroteInitial": wrote_initial,
          "snapshot": snap,
      }

  def snapshot(self) -> dict[str, object]:
    with self._lock:
      self._reload_locked()
      return {
          "rev": self._rev,
          "exists": self._exists,
          "file": self.path.name,
          "path": str(self.path),
          "isCustom": self.path != self._default_path,
          "updatedMs": self._updated_ms,
          "state": json.loads(json.dumps(self._state)),
      }

  def apply(self, body: dict[str, object]) -> tuple[int, bool]:
    with self._lock:
      self._reload_locked()
      changed = False

      replace = body.get("replace")
      if isinstance(replace, dict):
        next_state = _extract_state_dict(replace)
        if next_state != self._state or not self._exists:
          self._state = next_state
          changed = True

      patch = body.get("patch")
      if isinstance(patch, dict):
        for k, v in patch.items():
          if not _is_valid_key(k):
            continue
          if self._state.get(k) != v or k not in self._state:
            self._state[k] = v
            changed = True

      merge = body.get("merge")
      if isinstance(merge, dict):
        for k, sub in merge.items():
          if k not in MERGEABLE_STATE_KEYS or not isinstance(sub, dict):
            continue
          cur = self._state.get(k)
          base = dict(cur) if isinstance(cur, dict) else {}
          sub_changed = False
          for sk, sv in sub.items():
            if not isinstance(sk, str):
              continue
            if base.get(sk) != sv or sk not in base:
              base[sk] = sv
              sub_changed = True
          if sub_changed or k not in self._state:
            self._state[k] = base
            changed = True

      unset = body.get("unset")
      if isinstance(unset, dict):
        for k, keys in unset.items():
          if k not in MERGEABLE_STATE_KEYS or not isinstance(keys, list):
            continue
          cur = self._state.get(k)
          if not isinstance(cur, dict):
            continue
          base = dict(cur)
          sub_changed = False
          for sk in keys:
            if isinstance(sk, str) and sk in base:
              del base[sk]
              sub_changed = True
          if sub_changed:
            self._state[k] = base
            changed = True

      delete = body.get("delete")
      if isinstance(delete, list):
        for k in delete:
          if _is_valid_key(k) and k in self._state:
            del self._state[k]
            changed = True

      if changed:
        self._write_locked()
      return self._rev, changed


class DividendCache:
  """Thread-safe in-memory cache of Yahoo Finance dividend history per symbol."""

  def __init__(self, ttl_sec: float = DIV_CACHE_TTL_SEC, max_entries: int = DIV_CACHE_MAX_ENTRIES) -> None:
    self._ttl = ttl_sec
    self._max = max_entries
    self._lock = threading.Lock()
    self._cache: dict[str, tuple[float, dict[str, object]]] = {}
    self._inflight: dict[str, list[object]] = {}

  def get(self, symbol: str) -> dict[str, object]:
    sym = symbol.strip().upper()
    now = time.monotonic()
    with self._lock:
      hit = self._cache.get(sym)
      if hit is not None and (now - hit[0]) < self._ttl:
        return hit[1]
      holder = self._inflight.get(sym)
      is_owner = holder is None
      if is_owner:
        holder = [threading.Event(), None, None]
        self._inflight[sym] = holder

    if not is_owner:
      ev = holder[0]
      assert isinstance(ev, threading.Event)
      if not ev.wait(timeout=20.0):
        raise TimeoutError("Timed out waiting for upstream dividend fetch")
      if holder[2] is not None:
        raise holder[2]  # type: ignore[misc]
      if isinstance(holder[1], dict):
        return holder[1]
      raise RuntimeError("Upstream dividend fetch failed")

    ev = holder[0]
    assert isinstance(ev, threading.Event)
    try:
      payload = _fetch_yahoo_dividends(sym)
    except Exception as exc:
      with self._lock:
        holder[2] = exc
        self._inflight.pop(sym, None)
        ev.set()
      raise

    with self._lock:
      if len(self._cache) >= self._max:
        oldest = sorted(self._cache.items(), key=lambda kv: kv[1][0])[: max(1, self._max // 10)]
        for k, _ in oldest:
          self._cache.pop(k, None)
      self._cache[sym] = (time.monotonic(), payload)
      holder[1] = payload
      self._inflight.pop(sym, None)
      ev.set()
    return payload


def _resolve_tz(tz_name: object, gmtoffset: object) -> datetime.tzinfo:
  if ZoneInfo is not None and isinstance(tz_name, str) and tz_name:
    try:
      return ZoneInfo(tz_name)
    except Exception:
      pass
  try:
    return datetime.timezone(datetime.timedelta(seconds=int(gmtoffset or 0)))
  except Exception:
    return datetime.timezone.utc


def _fetch_yahoo_dividends(symbol: str) -> dict[str, object]:
  end_ts = int(time.time()) + 2 * 86400
  enc = quote(symbol, safe="")
  last_err: Exception | None = None
  data: dict[str, object] | None = None
  for host in DIV_YAHOO_HOSTS:
    url = f"https://{host}/v8/finance/chart/{enc}?period1=0&period2={end_ts}&interval=1mo&events=div"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
        },
    )
    try:
      with urllib.request.urlopen(req, timeout=12) as resp:
        raw = resp.read()
        if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
          raw = gzip.decompress(raw)
        data = json.loads(raw.decode("utf-8"))
        break
    except urllib.error.HTTPError as exc:
      if exc.code in (400, 404):
        return {
            "symbol": symbol,
            "dividends": [],
            "notFound": True,
            "source": "yahoo",
            "fetchedMs": int(time.time() * 1000),
        }
      last_err = exc
    except Exception as exc:
      last_err = exc

  if data is None:
    raise last_err or RuntimeError("Yahoo Finance dividend fetch failed")

  chart = data.get("chart") if isinstance(data, dict) else None
  if not isinstance(chart, dict):
    raise RuntimeError("Unexpected Yahoo Finance response")
  err = chart.get("error")
  results = chart.get("result")
  if err or not isinstance(results, list) or not results or not isinstance(results[0], dict):
    code = err.get("code") if isinstance(err, dict) else ""
    if code == "Not Found" or not results:
      return {
          "symbol": symbol,
          "dividends": [],
          "notFound": True,
          "source": "yahoo",
          "fetchedMs": int(time.time() * 1000),
      }
    raise RuntimeError(f"Yahoo Finance error: {code or err}")

  res = results[0]
  meta = res.get("meta") if isinstance(res.get("meta"), dict) else {}
  tz_name = meta.get("exchangeTimezoneName") if isinstance(meta.get("exchangeTimezoneName"), str) else ""
  tz = _resolve_tz(tz_name, meta.get("gmtoffset"))
  events = res.get("events") if isinstance(res.get("events"), dict) else {}
  raw_divs = events.get("dividends") if isinstance(events.get("dividends"), dict) else {}
  by_date: dict[str, float] = {}
  for item in raw_divs.values():
    if not isinstance(item, dict):
      continue
    ts = item.get("date")
    amt = item.get("amount")
    if ts is None or amt is None:
      continue
    try:
      amt_f = float(amt)
      dt_str = datetime.datetime.fromtimestamp(float(ts), tz=tz).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OverflowError, OSError):
      continue
    if math.isfinite(amt_f) and amt_f > 0:
      by_date[dt_str] = by_date.get(dt_str, 0.0) + amt_f

  dividends = [[d, round(v, 8)] for d, v in sorted(by_date.items())]
  return {
      "symbol": symbol,
      "currency": meta.get("currency") if isinstance(meta.get("currency"), str) else "",
      "exchangeTimezoneName": tz_name,
      "dividends": dividends,
      "source": "yahoo",
      "fetchedMs": int(time.time() * 1000),
  }


def _fetch_yahoo_volumes(symbol: str) -> dict[str, object]:
  """Fetch daily historical volumes from Yahoo Finance for symbols lacking primary volume."""
  end_ts = int(time.time()) + 2 * 86400
  enc = quote(symbol, safe="")
  last_err: Exception | None = None
  data: dict[str, object] | None = None
  for host in DIV_YAHOO_HOSTS:
    url = f"https://{host}/v8/finance/chart/{enc}?period1=0&period2={end_ts}&interval=1d"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
        },
    )
    try:
      with urllib.request.urlopen(req, timeout=12) as resp:
        raw = resp.read()
        if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
          raw = gzip.decompress(raw)
        data = json.loads(raw.decode("utf-8"))
        break
    except urllib.error.HTTPError as exc:
      if exc.code in (400, 404):
        return {
            "symbol": symbol,
            "volumes": [],
            "notFound": True,
            "source": "yahoo",
            "fetchedMs": int(time.time() * 1000),
        }
      last_err = exc
    except Exception as exc:
      last_err = exc

  if data is None:
    raise last_err or RuntimeError("Yahoo Finance volume fetch failed")

  chart = data.get("chart") if isinstance(data, dict) else None
  results = chart.get("result") if isinstance(chart, dict) else None
  if not isinstance(results, list) or not results or not isinstance(results[0], dict):
    return {
        "symbol": symbol,
        "volumes": [],
        "notFound": True,
        "source": "yahoo",
        "fetchedMs": int(time.time() * 1000),
    }

  res = results[0]
  meta = res.get("meta") if isinstance(res.get("meta"), dict) else {}
  tz_name = meta.get("exchangeTimezoneName") if isinstance(meta.get("exchangeTimezoneName"), str) else ""
  tz = _resolve_tz(tz_name, meta.get("gmtoffset"))
  timestamps = res.get("timestamp") if isinstance(res.get("timestamp"), list) else []
  quotes = ((res.get("indicators") or {}).get("quote") or [{}])
  raw_vols = quotes[0].get("volume") if (isinstance(quotes, list) and quotes and isinstance(quotes[0], dict)) else []
  is_future = (
      str(meta.get("instrumentType") or "").upper() == "FUTURE"
      or str(symbol or "").upper().endswith("=F")
  )
  by_date: dict[str, float] = {}
  for ts, vol in zip(timestamps, raw_vols or []):
    if ts is None or vol is None:
      continue
    try:
      v = float(vol)
      if not math.isfinite(v) or v <= 0:
        continue
      d_dt = datetime.datetime.fromtimestamp(float(ts), tz=tz)
      bar_date = d_dt.date()
      if is_future and d_dt.weekday() in (6, 0, 1, 2, 3) and d_dt.hour >= 18:
        bar_date += datetime.timedelta(days=1)
      if bar_date.weekday() >= 5:
        continue
      d_str = bar_date.isoformat()
      by_date[d_str] = max(by_date.get(d_str, 0.0), v)
    except (TypeError, ValueError, OverflowError, OSError):
      continue

  return {
      "symbol": symbol,
      "volumes": [[d, int(round(v))] for d, v in sorted(by_date.items())],
      "source": "yahoo",
      "fetchedMs": int(time.time() * 1000),
  }


class VolumeCache:
  """Thread-safe in-memory cache of Yahoo Finance daily volumes per symbol."""

  def __init__(self, ttl_sec: float = VOL_CACHE_TTL_SEC, max_entries: int = 500) -> None:
    self._ttl = ttl_sec
    self._max = max_entries
    self._lock = threading.Lock()
    self._cache: dict[str, tuple[float, dict[str, object]]] = {}
    self._inflight: dict[str, list[object]] = {}

  def get(self, symbol: str) -> dict[str, object]:
    sym = symbol.strip().upper()
    now = time.monotonic()
    with self._lock:
      hit = self._cache.get(sym)
      if hit is not None and (now - hit[0]) < self._ttl:
        return hit[1]
      holder = self._inflight.get(sym)
      is_owner = holder is None
      if is_owner:
        holder = [threading.Event(), None, None]
        self._inflight[sym] = holder

    if not is_owner:
      ev = holder[0]
      assert isinstance(ev, threading.Event)
      if not ev.wait(timeout=20.0):
        raise TimeoutError("Timed out waiting for upstream volume fetch")
      if holder[2] is not None:
        raise holder[2]  # type: ignore[misc]
      if isinstance(holder[1], dict):
        return holder[1]
      raise RuntimeError("Upstream volume fetch failed")

    ev = holder[0]
    assert isinstance(ev, threading.Event)
    try:
      payload = _fetch_yahoo_volumes(sym)
    except Exception as exc:
      with self._lock:
        holder[2] = exc
        self._inflight.pop(sym, None)
        ev.set()
      raise

    with self._lock:
      if len(self._cache) >= self._max:
        oldest = sorted(self._cache.items(), key=lambda kv: kv[1][0])[: max(1, self._max // 10)]
        for k, _ in oldest:
          self._cache.pop(k, None)
      self._cache[sym] = (time.monotonic(), payload)
      holder[1] = payload
      self._inflight.pop(sym, None)
      ev.set()
    return payload


class MarketChartsServer(ThreadingHTTPServer):
  allow_reuse_address = True
  daemon_threads = True

  def __init__(
      self,
      addr: tuple[str, int],
      html_path: Path,
      store: StateStore,
      verbose: bool,
      candle_store: CandleCacheStore | None = None,
      state_config_path: Path | None = None,
      lan_sync_config_path: Path | None = None,
      lan_sync_bind_host: str = "0.0.0.0",
      lan_sync_auto_start: bool = False,
      github_sync_config_path: Path | None = None,
      github_sync_api_base: str | None = None,
      github_sync_auto_start: bool = False,
  ) -> None:
    if ":" in addr[0]:
      self.address_family = socket.AF_INET6
    self.html_path = html_path.resolve()
    self.store = store
    self.state_config_path = state_config_path
    self.candles = candle_store or CandleCacheStore(store.path.parent / "market_data_cache.sqlite")
    self.sync_mgr = ServerSyncManager(self.candles, base_dir=TRADING_DIR)
    self.lan_sync = LanSyncManager(
        self.store,
        config_path=lan_sync_config_path or default_lan_sync_config_path(),
        bind_host=lan_sync_bind_host,
        verbose=verbose,
        auto_start=lan_sync_auto_start,
    )
    gh_kwargs: dict[str, object] = {
        "config_path": github_sync_config_path or default_github_sync_config_path(),
        "auto_start": github_sync_auto_start,
        "verbose": verbose,
    }
    if github_sync_api_base:
      gh_kwargs["api_base"] = github_sync_api_base
    self.github_sync = GitHubSyncManager(self.store, **gh_kwargs)  # type: ignore[arg-type]
    self.dividends = DividendCache()
    self.volumes = VolumeCache()
    self.crypto_indices = CryptoIndexFeedCache()
    self.alt_bars = AltBarsFeedCache()
    self.verbose = verbose
    super().__init__(addr, MarketChartsHandler)
    self.bound_port = self.server_address[1]
    self.allowed_hosts = frozenset({
        f"127.0.0.1:{self.bound_port}",
        f"localhost:{self.bound_port}",
        f"[::1]:{self.bound_port}",
    })
    self.allowed_origins = frozenset({
        f"http://127.0.0.1:{self.bound_port}",
        f"http://localhost:{self.bound_port}",
        f"http://[::1]:{self.bound_port}",
    })

  def server_close(self) -> None:
    try:
      self.github_sync.stop()
    except Exception:
      pass
    try:
      self.lan_sync.stop()
    except Exception:
      pass
    try:
      self.sync_mgr.stop(wait_sec=2.0)
    except Exception:
      pass
    try:
      self.candles.close()
    except Exception:
      pass
    super().server_close()


class MarketChartsHandler(BaseHTTPRequestHandler):
  server: MarketChartsServer
  protocol_version = "HTTP/1.1"
  timeout = 30

  def log_message(self, fmt: str, *args: object) -> None:
    if self.server.verbose:
      super().log_message(fmt, *args)

  def _check_same_origin(self, require_origin: bool = False) -> bool:
    host = (self.headers.get("Host") or "").strip().lower()
    if host not in self.server.allowed_hosts:
      return False
    origin = (self.headers.get("Origin") or "").strip().lower()
    if origin:
      return origin in self.server.allowed_origins
    if require_origin:
      sfs = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
      if sfs in ("same-origin", "none"):
        return True
      return not sfs
    return True

  def _send_bytes(self, status: int, content_type: str, data: bytes, cache_control: str = "no-store") -> None:
    self.send_response(status)
    self.send_header("Content-Type", content_type)
    self.send_header("Content-Length", str(len(data)))
    self.send_header("Cache-Control", cache_control)
    self.send_header("X-Content-Type-Options", "nosniff")
    self.end_headers()
    if self.command != "HEAD":
      self.wfile.write(data)

  def _send_json(self, status: int, obj: object) -> None:
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    self._send_bytes(status, "application/json; charset=utf-8", data, "no-store")

  def do_GET(self) -> None:
    parsed = urlparse(self.path)
    path = parsed.path

    if path == "/":
      self.send_response(HTTPStatus.FOUND)
      self.send_header("Location", "/market_charts.html")
      self.send_header("Content-Length", "0")
      self.send_header("Cache-Control", "no-store")
      self.end_headers()
      return

    if path in ("/favicon.ico", "/favicon.png"):
      self._send_bytes(HTTPStatus.OK, "image/png", render_app_icon_png(48), "public, max-age=86400")
      return

    if path == "/icon.svg":
      self._send_bytes(HTTPStatus.OK, "image/svg+xml; charset=utf-8", APP_ICON_SVG.encode("utf-8"), "public, max-age=86400")
      return

    if path == "/icon-192.png":
      self._send_bytes(HTTPStatus.OK, "image/png", render_app_icon_png(192), "public, max-age=86400")
      return

    if path == "/icon-512.png":
      self._send_bytes(HTTPStatus.OK, "image/png", render_app_icon_png(512), "public, max-age=86400")
      return

    if path == "/manifest.webmanifest":
      manifest = {
          "name": "MyTradingGears",
          "short_name": "MyTradingGears",
          "description": "Multi-asset Market Charts, Watchlist & Signal Screener",
          "start_url": "/mytradinggears",
          "scope": "/",
          "display": "standalone",
          "background_color": "#ffffff",
          "theme_color": "#0f172a",
          "icons": [
              {"src": "/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
              {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
          ],
      }
      data = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
      self._send_bytes(HTTPStatus.OK, "application/manifest+json; charset=utf-8", data, "no-cache")
      return

    if path == "/mytradinggears/":
      self.send_response(HTTPStatus.FOUND)
      self.send_header("Location", "/mytradinggears")
      self.send_header("Content-Length", "0")
      self.send_header("Cache-Control", "no-store")
      self.end_headers()
      return

    if path in ("/market_charts.html", "/mytradinggears"):
      if not self._check_same_origin(require_origin=False):
        self._send_bytes(HTTPStatus.FORBIDDEN, "text/plain; charset=utf-8", b"Forbidden")
        return
      try:
        html = self.server.html_path.read_bytes()
      except FileNotFoundError:
        msg = f"Missing {self.server.html_path.name}. Run build_market_charts.py first.\n".encode("utf-8")
        self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain; charset=utf-8", msg)
        return
      head_tags = (
          b'<link rel="icon" type="image/png" href="/favicon.png">'
          b'<link rel="manifest" href="/manifest.webmanifest">'
          b'<meta name="theme-color" content="#0f172a">'
      )
      if b"</head>" in html and b"/manifest.webmanifest" not in html:
        html = html.replace(b"</head>", head_tags + b"\n</head>", 1)
      snap = self.server.store.snapshot()
      snippet = b"<script>window.__SERVER_STATE__=" + _safe_inline_json(snap) + b";</script>"
      if STATE_MARKER in html:
        html = html.replace(STATE_MARKER, snippet, 1)
      else:
        html = html.replace(b"<script>", snippet + b"\n<script>", 1)
      self._send_bytes(HTTPStatus.OK, "text/html; charset=utf-8", html, "no-cache")
      return

    if path.startswith("/docs/"):
      if not self._check_same_origin(require_origin=False):
        self._send_bytes(HTTPStatus.FORBIDDEN, "text/plain; charset=utf-8", b"Forbidden")
        return
      docs_root = (self.server.html_path.parent / "docs").resolve()
      rel = unquote(path[len("/docs/"):]).lstrip("/")
      if not rel or "\x00" in rel:
        self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain; charset=utf-8", b"Not Found")
        return
      target = (docs_root / rel).resolve()
      if not target.is_relative_to(docs_root) or not target.is_file():
        self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain; charset=utf-8", b"Not Found")
        return
      mime = ALLOWED_DOCS_MIME.get(target.suffix.lower())
      if not mime:
        self._send_bytes(HTTPStatus.FORBIDDEN, "text/plain; charset=utf-8", b"Forbidden")
        return
      cache = "no-cache" if target.suffix.lower() in (".html", ".md") else "public, max-age=3600"
      self._send_bytes(HTTPStatus.OK, mime, target.read_bytes(), cache)
      return

    if path == "/api/state":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      since_raw = qs.get("since", [None])[0]
      snap = self.server.store.snapshot()
      if since_raw is not None:
        try:
          if int(since_raw) == snap["rev"]:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        except ValueError:
          pass
      self._send_json(HTTPStatus.OK, snap)
      return

    if path == "/api/state-file":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      self._send_json(HTTPStatus.OK, self.server.store.file_info())
      return

    if path == "/api/lan-sync":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      self._send_json(HTTPStatus.OK, self.server.lan_sync.status())
      return

    if path == "/api/github-sync":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      self._send_json(HTTPStatus.OK, self.server.github_sync.status())
      return

    if path == "/api/dividends":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      sym = (qs.get("symbol", [""])[0] or "").strip().upper()
      if not DIV_SYMBOL_RE.match(sym):
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid symbol"})
        return
      try:
        payload = self.server.dividends.get(sym)
      except Exception as exc:
        if self.server.verbose:
          sys.stderr.write(f"[warn] Dividend fetch failed for {sym}: {exc}\n")
        self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "upstream unavailable", "symbol": sym})
        return
      self._send_json(HTTPStatus.OK, payload)
      return

    if path == "/api/volume":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      sym = (qs.get("symbol", [""])[0] or "").strip().upper()
      if not DIV_SYMBOL_RE.match(sym):
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid symbol"})
        return
      try:
        payload = self.server.volumes.get(sym)
      except Exception as exc:
        if self.server.verbose:
          sys.stderr.write(f"[warn] Volume fetch failed for {sym}: {exc}\n")
        self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "upstream unavailable", "symbol": sym})
        return
      self._send_json(HTTPStatus.OK, payload)
      return

    if path == "/api/crypto-indices":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      sym_id = (qs.get("id", [""])[0] or qs.get("symbol", [""])[0] or "").strip().upper()
      gran = (qs.get("gran", ["daily"])[0] or "daily").strip().lower()
      try:
        bars = max(10, min(10000, int(qs.get("bars", ["5000"])[0] or "5000")))
      except ValueError:
        bars = 5000
      if gran not in ("daily", "hourly") or sym_id not in ALL_SUPPORTED_INDEX_IDS:
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid crypto index parameters"})
        return
      try:
        payload = self.server.crypto_indices.get(sym_id, gran, bars)
      except Exception as exc:
        if self.server.verbose:
          sys.stderr.write(f"[warn] Crypto index fetch failed for {sym_id} ({gran}): {exc}\n")
        self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "upstream unavailable", "symbol": sym_id})
        return
      self._send_json(HTTPStatus.OK, payload)
      return

    if path == "/api/alt-bars":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      sym_id = (qs.get("id", [""])[0] or qs.get("symbol", [""])[0] or "").strip().upper()
      gran = (qs.get("gran", ["daily"])[0] or "daily").strip().lower()
      if gran not in ("daily", "hourly") or sym_id not in ALL_SUPPORTED_ALT_BARS_IDS:
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid alt-bars parameters"})
        return
      try:
        payload = self.server.alt_bars.get(sym_id, gran)
      except Exception as exc:
        if self.server.verbose:
          sys.stderr.write(f"[warn] Alt-bars fetch failed for {sym_id} ({gran}): {exc}\n")
        self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "upstream unavailable", "symbol": sym_id})
        return
      self._send_json(HTTPStatus.OK, payload)
      return

    if path == "/api/candles/stats":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      counts_only = (qs.get("counts_only", ["0"])[0] or "").strip().lower() in ("1", "true", "yes")
      self._send_json(HTTPStatus.OK, self.server.candles.stats(include_ids=not counts_only))
      return

    if path == "/api/candles":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      sym_id = (qs.get("id", [""])[0] or "").strip()
      gran = (qs.get("gran", ["daily"])[0] or "daily").strip().lower()
      if gran not in ("daily", "hourly") or not CANDLE_ID_RE.match(sym_id):
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid parameters"})
        return
      rec = self.server.candles.get(sym_id, gran)
      if rec is None:
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "not cached"})
        return
      self._send_json(HTTPStatus.OK, rec)
      return

    if path == "/api/indicators":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      ids_raw = (qs.get("ids", [""])[0] or "").strip()
      if ids_raw:
        id_list = [s.strip() for s in ids_raw.split(",") if s.strip()][:100]
        if not id_list or not all(CANDLE_ID_RE.match(s) for s in id_list):
          self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid ids"})
          return
        self._send_json(HTTPStatus.OK, {"items": self.server.candles.get_indicators_many(id_list)})
        return
      sym_id = (qs.get("id", [""])[0] or "").strip()
      if not CANDLE_ID_RE.match(sym_id):
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid id"})
        return
      rec = self.server.candles.get_indicator(sym_id)
      if rec is None:
        self._send_json(HTTPStatus.NOT_FOUND, {"error": "not cached"})
        return
      self._send_json(HTTPStatus.OK, rec)
      return

    if path == "/api/sync/status":
      if not self._check_same_origin(require_origin=False):
        self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
        return
      qs = parse_qs(parsed.query)
      inc_stats = (qs.get("stats", ["1"])[0] or "1").strip().lower() not in ("0", "false", "no")
      self._send_json(HTTPStatus.OK, self.server.sync_mgr.status(include_stats=inc_stats))
      return

    self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain; charset=utf-8", b"Not found")

  def do_POST(self) -> None:
    parsed = urlparse(self.path)
    if parsed.path not in ("/api/state", "/api/state-file", "/api/lan-sync", "/api/github-sync", "/api/candles", "/api/indicators", "/api/sync/start", "/api/sync/pause", "/api/sync/stop"):
      self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})
      return
    if not self._check_same_origin(require_origin=True):
      self._send_json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
      return
    if parsed.path in ("/api/sync/pause", "/api/sync/stop"):
      try:
        length = int(self.headers.get("Content-Length") or "0")
      except ValueError:
        length = 0
      if 0 < length <= MAX_BODY_BYTES:
        try:
          self.rfile.read(length)
        except Exception:
          pass
      st = self.server.sync_mgr.toggle_pause() if parsed.path == "/api/sync/pause" else self.server.sync_mgr.stop(wait_sec=0.0)
      self._send_json(HTTPStatus.OK, {"ok": True, "status": st})
      return
    try:
      length = int(self.headers.get("Content-Length") or "0")
    except ValueError:
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid content-length"})
      return
    if length <= 0 or length > MAX_BODY_BYTES:
      status = HTTPStatus.REQUEST_ENTITY_TOO_LARGE if length > MAX_BODY_BYTES else HTTPStatus.BAD_REQUEST
      self._send_json(status, {"error": "invalid body size"})
      return
    raw = self.rfile.read(length)
    try:
      body = json.loads(raw.decode("utf-8"))
    except Exception:
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid json"})
      return
    if not isinstance(body, dict):
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "expected json object"})
      return
    if parsed.path == "/api/github-sync":
      action = str(body.get("action") or "").strip().lower()
      try:
        if action == "connect":
          raw_fd = body.get("factoryDefaults")
          res = self.server.github_sync.connect(
              str(body.get("token") or ""),
              str(body.get("repo") or ""),
              str(body.get("path") or "user_state.json"),
              initial_mode=str(body.get("initialMode") or "auto"),
              interactive=bool(body.get("interactive", False)),
              factory_defaults=raw_fd if isinstance(raw_fd, dict) else None,
          )
          self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST, res)
          return
        if action == "sync_now":
          res = self.server.github_sync.sync_now(reason="manual")
          self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_GATEWAY, res)
          return
        if action == "disconnect":
          self._send_json(HTTPStatus.OK, self.server.github_sync.disconnect())
          return
        if action == "pair_code":
          res = self.server.github_sync.get_pair_code()
          self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST, res)
          return
      except Exception as exc:
        self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
        return
      self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid action"})
      return
    if parsed.path == "/api/lan-sync":
      action = str(body.get("action") or "").strip().lower()
      try:
        if action == "enable":
          raw_port = body.get("port")
          port_val = int(raw_port) if raw_port is not None and str(raw_port).strip() != "" else None
          self._send_json(HTTPStatus.OK, self.server.lan_sync.enable(port=port_val))
          return
        if action == "disable":
          self._send_json(HTTPStatus.OK, self.server.lan_sync.disable())
          return
        if action == "rotate_token":
          self._send_json(HTTPStatus.OK, self.server.lan_sync.rotate_token())
          return
        if action == "set_port":
          port_val = int(body.get("port"))
          self._send_json(HTTPStatus.OK, self.server.lan_sync.set_port(port_val))
          return
      except Exception as exc:
        self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
        return
      self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid action"})
      return
    if parsed.path == "/api/state-file":
      action = str(body.get("action") or "").strip().lower()
      cfg_path = self.server.state_config_path
      if action == "sync_now":
        self._send_json(HTTPStatus.OK, {"ok": True, "snapshot": self.server.store.snapshot()})
        return
      if action == "reset":
        default_p = self.server.store._default_path
        try:
          res = self.server.store.retarget(default_p, mode="link")
          save_configured_state_file(None, cfg_path)
        except Exception as exc:
          self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
          return
        self._send_json(HTTPStatus.OK, res)
        return
      if action in ("pick", "pick_new"):
        dlg_mode = "save" if action == "pick_new" else "open"
        supported, picked = open_native_state_file_dialog(dlg_mode, self.server.store.path)
        if not supported:
          self._send_json(HTTPStatus.OK, {"ok": False, "supported": False})
          return
        if not picked:
          self._send_json(HTTPStatus.OK, {"ok": False, "supported": True, "cancelled": True})
          return
        target, err = _validate_state_file_target(picked)
        if target is None:
          self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "supported": True, "error": err})
          return
        try:
          res = self.server.store.retarget(target, mode="new" if action == "pick_new" else "link")
          save_configured_state_file(None if target == self.server.store._default_path else target, cfg_path)
        except Exception as exc:
          self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "supported": True, "error": str(exc)})
          return
        res["supported"] = True
        self._send_json(HTTPStatus.OK, res)
        return
      if action == "set":
        raw_p = str(body.get("path") or "")
        mode = "new" if str(body.get("mode") or "link").strip().lower() == "new" else "link"
        target, err = _validate_state_file_target(raw_p)
        if target is None:
          self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": err})
          return
        try:
          res = self.server.store.retarget(target, mode=mode)
          save_configured_state_file(None if target == self.server.store._default_path else target, cfg_path)
        except Exception as exc:
          self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
          return
        self._send_json(HTTPStatus.OK, res)
        return
      self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid action"})
      return
    if parsed.path == "/api/sync/start":
      sym_ids_raw = body.get("symbolIds")
      sym_ids = [str(x).strip() for x in sym_ids_raw if isinstance(x, str) and x.strip()] if isinstance(sym_ids_raw, list) else None
      started, st = self.server.sync_mgr.start(
          scope=str(body.get("scope") or "all_avail"),
          tf_mode=str(body.get("tfMode") or "all"),
          mode=str(body.get("mode") or "incremental"),
          concurrency=int(body.get("concurrency") or 6),
          symbol_ids=sym_ids,
          start_idx=int(body.get("startIdx") or 0),
          keep_log=bool(body.get("keepLog", False)),
      )
      self._send_json(HTTPStatus.OK, {"ok": True, "started": started, "status": st})
      return
    if parsed.path == "/api/candles":
      items = body.get("items")
      if isinstance(items, list):
        if not items or len(items) > 100:
          self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid candle batch"})
          return
        try:
          wrote = self.server.candles.put_many(items)
        except Exception as exc:
          self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
          return
        self._send_json(HTTPStatus.OK, {"ok": True, "count": wrote})
        return
      sym_id = str(body.get("id") or "").strip()
      gran = str(body.get("gran") or "daily").strip().lower()
      rows = body.get("rows")
      if gran not in ("daily", "hourly") or not CANDLE_ID_RE.match(sym_id) or not isinstance(rows, list) or not rows:
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid candle payload"})
        return
      try:
        raw_af = body.get("altFixes")
        alt_fixes = raw_af if isinstance(raw_af, list) else None
        cnt = self.server.candles.put(
            sym_id,
            gran,
            rows,
            alt_fixes=alt_fixes,
            fully_loaded=bool(body.get("fullyLoaded", True)),
            exhausted=bool(body.get("exhausted", False)),
            hist_ver=int(body.get("histVer") or 2),
            saved_ms=int(body.get("savedMs") or int(time.time() * 1000)),
            overwrite=bool(body.get("overwrite", False)),
        )
      except Exception as exc:
        self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
        return
      self._send_json(HTTPStatus.OK, {"ok": True, "count": cnt})
      return
    if parsed.path == "/api/indicators":
      items = body.get("items")
      if isinstance(items, list):
        if not items or len(items) > 200:
          self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid indicator batch"})
          return
        try:
          wrote = self.server.candles.put_indicators_many(items)
        except Exception as exc:
          self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
          return
        self._send_json(HTTPStatus.OK, {"ok": True, "count": wrote})
        return
      sym_id = str(body.get("id") or "").strip()
      tfs = body.get("tfs")
      if not CANDLE_ID_RE.match(sym_id) or not isinstance(tfs, dict) or not tfs:
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid indicator payload"})
        return
      try:
        ok = self.server.candles.put_indicator(body)
      except Exception as exc:
        self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
        return
      self._send_json(HTTPStatus.OK, {"ok": bool(ok), "count": 1 if ok else 0})
      return
    try:
      rev, changed = self.server.store.apply(body)
    except OSError as exc:
      sys.stderr.write(f"[error] Failed saving {self.server.store.path}: {exc}\n")
      self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "write failed"})
      return
    if changed:
      self.server.github_sync.notify_local_change()
    self._send_json(HTTPStatus.OK, {"ok": True, "rev": rev, "changed": changed})


def main(argv: list[str] | None = None) -> int:
  ap = argparse.ArgumentParser(description="Serve market_charts.html locally with auto-save to user_state.json.")
  ap.add_argument("--host", default=DEFAULT_HOST, help=f"Bind address (default: {DEFAULT_HOST})")
  ap.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Bind port (default: {DEFAULT_PORT}, 0 for ephemeral)")
  ap.add_argument("--html", type=Path, default=DEFAULT_HTML, help=f"Path to market_charts.html (default: {DEFAULT_HTML})")
  ap.add_argument("--state-file", type=Path, default=None, help=f"Path to JSON state file (default: saved sync config or {DEFAULT_STATE})")
  ap.add_argument("--import-file", type=Path, default=None, help="Optional exported JSON file to merge into state on startup")
  ap.add_argument("--no-open", action="store_true", help="Do not launch a browser tab automatically")
  ap.add_argument("--verbose", action="store_true", help="Log every HTTP request")
  args = ap.parse_args(argv)

  if args.host not in ("127.0.0.1", "localhost", "::1"):
    sys.stderr.write(f"[error] Refusing to bind to non-loopback address {args.host!r}\n")
    return 2
  if not args.html.exists():
    sys.stderr.write(f"[error] Missing {args.html}. Run build_market_charts.py first.\n")
    return 1

  resolved_state = resolve_default_state_file(args.state_file)
  store = StateStore(resolved_state, default_path=DEFAULT_STATE)
  if args.import_file is not None:
    try:
      imp = json.loads(args.import_file.read_text(encoding="utf-8"))
      extracted = _extract_state_dict(imp)
      rev, changed = store.apply({"patch": extracted})
      print(f"Imported {len(extracted)} key(s) from {args.import_file} into {store.path} (rev={rev}, changed={changed})")
    except Exception as exc:
      sys.stderr.write(f"[error] Failed to import {args.import_file}: {exc}\n")
      return 1

  # Keep market_data_cache.sqlite local to the app dir (never inside a synced state-file folder).
  local_candle_store = CandleCacheStore(DEFAULT_DB_PATH)
  try:
    srv = MarketChartsServer(
        (args.host, args.port),
        args.html,
        store,
        verbose=args.verbose,
        candle_store=local_candle_store,
        lan_sync_auto_start=True,
        github_sync_auto_start=True,
    )
  except OSError as exc:
    sys.stderr.write(f"[error] Could not start server on http://{args.host}:{args.port}: {exc}\n")
    sys.stderr.write("        Another instance may already be running, or pass --port <num>.\n")
    return 1

  url = f"http://{args.host}:{srv.bound_port}/market_charts.html"
  print(f"Serving:    {url}")
  print(f"State file: {store.path}")
  print("Press Ctrl+C to stop.", flush=True)

  if not args.no_open:
    webbrowser.open(url)

  try:
    srv.serve_forever(poll_interval=0.25)
  except KeyboardInterrupt:
    print("\nStopped.")
  finally:
    srv.server_close()
  return 0
