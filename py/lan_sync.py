"""Opt-in token-authenticated LAN / Direct Sync listener for Option B.

Shares the same thread-safe `StateStore` as the local loopback Desktop server,
exposing ONLY `/sync/ping` and `/sync/state` (user_state.json — never market
candle caches, HTML, docs, or filesystem path controls) over a dedicated
opt-in port (default 8766, OFF by default).
"""

from __future__ import annotations

import hmac
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
from typing import Any
from urllib.parse import parse_qs, quote, urlparse

from py.io_utils import write_bytes_atomic

DEFAULT_LAN_SYNC_PORT = 8766
MAX_SYNC_BODY_BYTES = 10 * 1024 * 1024  # 10 MiB
AUTH_FAIL_WINDOW_SEC = 60.0
AUTH_FAIL_MAX = 10
_IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
_TAILSCALE_NET = ipaddress.ip_network("100.64.0.0/10")


def default_lan_sync_config_path() -> Path:
  """Return per-user config file storing opt-in LAN sync enablement, port, and secret token."""
  sys_name = platform.system()
  if sys_name == "Darwin":
    base = Path.home() / "Library" / "Application Support" / "MyTradingGears"
  elif sys_name == "Windows":
    base = Path(os.environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming")) / "MyTradingGears"
  else:
    base = Path(os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config")) / "mytradinggears"
  return (base / "lan_sync.json").resolve()


def _ip_priority(ip_str: str) -> tuple[int, str]:
  """Sort private LAN IPs first, then Tailscale CGNAT, then other routable IPv4s."""
  try:
    addr = ipaddress.ip_address(ip_str)
  except ValueError:
    return (99, ip_str)
  if addr.version != 4 or addr.is_loopback or addr.is_link_local or addr.is_unspecified or addr.is_multicast:
    return (99, ip_str)
  if addr in _TAILSCALE_NET:
    return (2, ip_str)
  if addr.is_private:
    if ip_str.startswith("192.168."):
      return (0, ip_str)
    if ip_str.startswith("10."):
      return (1, ip_str)
    return (1, ip_str)
  return (5, ip_str)


def detect_lan_ips() -> list[str]:
  """Return candidate non-loopback IPv4 addresses reachable on local LAN / Tailscale."""
  found: set[str] = set()

  def _add(raw: str) -> None:
    s = raw.strip()
    try:
      addr = ipaddress.ip_address(s)
    except ValueError:
      return
    if addr.version == 4 and not addr.is_loopback and not addr.is_link_local and not addr.is_unspecified and not addr.is_multicast:
      found.add(s)

  # 1) Primary outbound interface via UDP socket (never transmits packets)
  try:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
      s.connect(("192.0.2.1", 80))
      _add(s.getsockname()[0])
  except OSError:
    pass

  # 2) Linux `ip -o -4 addr show up` (discovers Wi-Fi + Ethernet + Tailscale interfaces cleanly)
  if shutil.which("ip"):
    try:
      res = subprocess.run(["ip", "-o", "-4", "addr", "show", "up"], capture_output=True, text=True, timeout=2)
      if res.returncode == 0:
        for line in res.stdout.splitlines():
          parts = line.split()
          if "inet" in parts:
            idx = parts.index("inet")
            if idx + 1 < len(parts):
              _add(parts[idx + 1].split("/")[0])
    except Exception:
      pass
  elif shutil.which("ifconfig"):
    try:
      res = subprocess.run(["ifconfig"], capture_output=True, text=True, timeout=2)
      if res.returncode == 0:
        for m in _IPV4_RE.findall(res.stdout):
          _add(m)
    except Exception:
      pass

  # 3) Hostname lookup fallback
  try:
    for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
      if info and info[4]:
        _add(str(info[4][0]))
  except OSError:
    pass

  return sorted(found, key=_ip_priority)


def build_pair_code(url: str, token: str) -> str:
  if not url or not token:
    return ""
  return f"mtg-sync://pair?url={quote(url, safe='')}&token={quote(token, safe='')}"


class _LanSyncHTTPServer(ThreadingHTTPServer):
  allow_reuse_address = True
  daemon_threads = True

  def __init__(self, addr: tuple[str, int], manager: "LanSyncManager") -> None:
    if ":" in addr[0]:
      self.address_family = socket.AF_INET6
    self.manager = manager
    super().__init__(addr, _LanSyncHandler)
    self.bound_port = int(self.server_address[1])


class _LanSyncHandler(BaseHTTPRequestHandler):
  server: _LanSyncHTTPServer
  protocol_version = "HTTP/1.1"
  timeout = 20

  def log_message(self, fmt: str, *args: object) -> None:
    if self.server.manager.verbose:
      super().log_message(fmt, *args)

  def _cors_origin(self) -> str:
    origin = (self.headers.get("Origin") or "").strip()
    if origin in ("https://appassets.androidplatform.net", "null"):
      return origin
    return ""

  def _send_common_headers(self, content_type: str | None, length: int) -> None:
    if content_type:
      self.send_header("Content-Type", content_type)
    self.send_header("Content-Length", str(length))
    self.send_header("Cache-Control", "no-store")
    self.send_header("X-Content-Type-Options", "nosniff")
    co = self._cors_origin()
    if co:
      self.send_header("Access-Control-Allow-Origin", co)
      self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
      self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
      self.send_header("Vary", "Origin")

  def _send_json(self, status: int, obj: object) -> None:
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    self.send_response(status)
    self._send_common_headers("application/json; charset=utf-8", len(data))
    self.end_headers()
    if self.command != "HEAD":
      self.wfile.write(data)

  def _check_auth(self) -> bool:
    mgr = self.server.manager
    client_ip = str(self.client_address[0] if self.client_address else "")
    if mgr.is_rate_limited(client_ip):
      self._send_json(HTTPStatus.TOO_MANY_REQUESTS, {"ok": False, "error": "too_many_attempts"})
      return False
    auth = (self.headers.get("Authorization") or "").strip()
    if not auth.lower().startswith("bearer "):
      mgr.record_auth_failure(client_ip)
      self._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "unauthorized"})
      return False
    supplied = auth[7:].strip()
    expected = mgr.current_token()
    if not expected or not hmac.compare_digest(supplied, expected):
      mgr.record_auth_failure(client_ip)
      self._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "unauthorized"})
      return False
    mgr.clear_auth_failures(client_ip)
    return True

  def do_OPTIONS(self) -> None:
    self.send_response(HTTPStatus.NO_CONTENT)
    self._send_common_headers(None, 0)
    self.end_headers()

  def do_GET(self) -> None:
    if not self._check_auth():
      return
    parsed = urlparse(self.path)
    path = parsed.path
    mgr = self.server.manager
    client_ip = str(self.client_address[0] if self.client_address else "")

    if path == "/sync/ping":
      snap = mgr.store.snapshot()
      mgr.note_client_activity(client_ip)
      self._send_json(HTTPStatus.OK, {
          "ok": True,
          "rev": snap["rev"],
          "exists": snap["exists"],
          "updatedMs": snap.get("updatedMs", 0),
          "file": snap.get("file", "user_state.json"),
          "serverTimeMs": int(time.time() * 1000),
      })
      return

    if path == "/sync/state":
      qs = parse_qs(parsed.query)
      since_raw = qs.get("since", [None])[0]
      snap = mgr.store.snapshot()
      mgr.note_client_activity(client_ip)
      if since_raw is not None:
        try:
          if int(since_raw) == int(snap["rev"]):
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self._send_common_headers(None, 0)
            self.end_headers()
            return
        except ValueError:
          pass
      self._send_json(HTTPStatus.OK, {
          "ok": True,
          "rev": snap["rev"],
          "exists": snap["exists"],
          "updatedMs": snap.get("updatedMs", 0),
          "file": snap.get("file", "user_state.json"),
          "state": snap.get("state", {}),
      })
      return

    self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})

  def do_POST(self) -> None:
    if not self._check_auth():
      return
    parsed = urlparse(self.path)
    if parsed.path != "/sync/state":
      self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not_found"})
      return
    try:
      length = int(self.headers.get("Content-Length") or "0")
    except ValueError:
      self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_content_length"})
      return
    if length <= 0 or length > MAX_SYNC_BODY_BYTES:
      code = HTTPStatus.REQUEST_ENTITY_TOO_LARGE if length > MAX_SYNC_BODY_BYTES else HTTPStatus.BAD_REQUEST
      self._send_json(code, {"ok": False, "error": "invalid_body_size"})
      return
    raw = self.rfile.read(length)
    try:
      body = json.loads(raw.decode("utf-8"))
    except Exception:
      self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid_json"})
      return
    if not isinstance(body, dict):
      self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "expected_object"})
      return

    # Convenience support for `{ state: {...} }` full replacement payloads in addition to StateStore `{ replace|patch|merge|unset }`
    apply_body = dict(body)
    if "state" in apply_body and isinstance(apply_body["state"], dict) and "replace" not in apply_body and "patch" not in apply_body:
      apply_body = {"replace": apply_body["state"]}

    mgr = self.server.manager
    client_ip = str(self.client_address[0] if self.client_address else "")
    try:
      rev, changed = mgr.store.apply(apply_body)
      snap = mgr.store.snapshot()
    except OSError as exc:
      sys.stderr.write(f"[error] LAN sync write failed: {exc}\n")
      self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": "write_failed"})
      return
    mgr.note_client_activity(client_ip)
    self._send_json(HTTPStatus.OK, {
        "ok": True,
        "rev": rev,
        "updatedMs": snap.get("updatedMs", 0),
        "changed": changed,
    })


class LanSyncManager:
  """Manages lifecycle, config persistence, auth rate-limiting, and status for the opt-in LAN sync listener."""

  def __init__(
      self,
      store: Any,
      *,
      config_path: Path | None = None,
      bind_host: str = "0.0.0.0",
      verbose: bool = False,
      auto_start: bool = True,
  ) -> None:
    self.store = store
    self.config_path = (config_path or default_lan_sync_config_path()).resolve()
    self.bind_host = bind_host
    self.verbose = verbose
    self._lock = threading.Lock()
    self._server: _LanSyncHTTPServer | None = None
    self._thread: threading.Thread | None = None
    self._enabled = False
    self._preferred_port = DEFAULT_LAN_SYNC_PORT
    self._bound_port = 0
    self._token = ""
    self._last_client_sync_ms = 0
    self._last_client_ip = ""
    self._auth_fails: dict[str, list[float]] = {}
    self._load_config_locked()
    if auto_start and self._enabled:
      try:
        self._start_server_locked()
      except OSError as exc:
        sys.stderr.write(f"[warn] Could not auto-start LAN sync listener on port {self._preferred_port}: {exc}\n")

  def _load_config_locked(self) -> None:
    if not self.config_path.is_file():
      self._enabled = False
      self._preferred_port = DEFAULT_LAN_SYNC_PORT
      self._token = ""
      return
    try:
      raw = json.loads(self.config_path.read_text(encoding="utf-8"))
      if not isinstance(raw, dict):
        return
      self._enabled = bool(raw.get("enabled", False))
      port = int(raw.get("port") or DEFAULT_LAN_SYNC_PORT)
      if port == 0 or 1024 <= port <= 65535:
        self._preferred_port = port
      tok = str(raw.get("token") or "").strip()
      if len(tok) >= 16:
        self._token = tok
    except Exception:
      pass

  def _save_config_locked(self) -> None:
    payload = {
        "version": 1,
        "enabled": self._enabled,
        "port": self._preferred_port,
        "token": self._token,
        "updatedMs": int(time.time() * 1000),
    }
    data = (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    write_bytes_atomic(self.config_path, data, mode=0o600, fsync=True)

  def _ensure_token_locked(self) -> str:
    if not self._token or len(self._token) < 16:
      self._token = secrets.token_urlsafe(24)
    return self._token

  def _start_server_locked(self) -> None:
    if self._server is not None:
      return
    self._ensure_token_locked()
    try:
      srv = _LanSyncHTTPServer((self.bind_host, self._preferred_port), self)
    except OSError:
      if self._preferred_port == 0:
        raise
      srv = _LanSyncHTTPServer((self.bind_host, 0), self)
    t = threading.Thread(target=srv.serve_forever, name="mytradinggears-lan-sync", daemon=True)
    t.start()
    self._server = srv
    self._thread = t
    self._bound_port = srv.bound_port

  def _stop_server_locked(self) -> None:
    srv = self._server
    self._server = None
    self._thread = None
    self._bound_port = 0
    if srv is not None:
      try:
        srv.shutdown()
        srv.server_close()
      except Exception:
        pass

  def current_token(self) -> str:
    with self._lock:
      return self._token

  def is_rate_limited(self, client_ip: str) -> bool:
    now = time.monotonic()
    with self._lock:
      arr = self._auth_fails.get(client_ip)
      if not arr:
        return False
      kept = [ts for ts in arr if now - ts <= AUTH_FAIL_WINDOW_SEC]
      self._auth_fails[client_ip] = kept
      return len(kept) >= AUTH_FAIL_MAX

  def record_auth_failure(self, client_ip: str) -> None:
    now = time.monotonic()
    with self._lock:
      arr = [ts for ts in self._auth_fails.get(client_ip, []) if now - ts <= AUTH_FAIL_WINDOW_SEC]
      arr.append(now)
      self._auth_fails[client_ip] = arr

  def clear_auth_failures(self, client_ip: str) -> None:
    with self._lock:
      self._auth_fails.pop(client_ip, None)

  def note_client_activity(self, client_ip: str) -> None:
    with self._lock:
      self._last_client_sync_ms = int(time.time() * 1000)
      self._last_client_ip = client_ip

  def _status_locked(self) -> dict[str, Any]:
    running = self._server is not None
    port = self._bound_port if running else self._preferred_port
    urls: list[str] = []
    if running and port > 0:
      if self.bind_host in ("127.0.0.1", "localhost"):
        urls = [f"http://127.0.0.1:{port}"]
      else:
        for ip in detect_lan_ips():
          urls.append(f"http://{ip}:{port}")
        if not urls:
          urls.append(f"http://127.0.0.1:{port}")
    primary_url = urls[0] if urls else ""
    adb_url = f"http://127.0.0.1:{port}" if running and port > 0 else ""
    return {
        "ok": True,
        "enabled": self._enabled,
        "running": running,
        "port": port,
        "preferredPort": self._preferred_port,
        "bindHost": self.bind_host,
        "token": self._token if self._enabled else "",
        "urls": urls,
        "primaryUrl": primary_url,
        "adbUrl": adb_url,
        "pairCode": build_pair_code(primary_url, self._token) if running and primary_url else "",
        "lastClientSyncMs": self._last_client_sync_ms,
        "lastClientIp": self._last_client_ip,
    }

  def status(self) -> dict[str, Any]:
    with self._lock:
      return self._status_locked()

  def enable(self, port: int | None = None) -> dict[str, Any]:
    with self._lock:
      if port is not None:
        p = int(port)
        if p != 0 and not (1024 <= p <= 65535):
          raise ValueError("Port must be between 1024 and 65535")
        if p != self._preferred_port and self._server is not None:
          self._stop_server_locked()
        self._preferred_port = p
      self._enabled = True
      self._ensure_token_locked()
      self._start_server_locked()
      self._save_config_locked()
      return self._status_locked()

  def disable(self) -> dict[str, Any]:
    with self._lock:
      self._enabled = False
      self._stop_server_locked()
      self._save_config_locked()
      return self._status_locked()

  def rotate_token(self) -> dict[str, Any]:
    with self._lock:
      self._token = secrets.token_urlsafe(24)
      self._auth_fails.clear()
      self._save_config_locked()
      return self._status_locked()

  def set_port(self, port: int) -> dict[str, Any]:
    p = int(port)
    if p != 0 and not (1024 <= p <= 65535):
      raise ValueError("Port must be between 1024 and 65535")
    with self._lock:
      self._preferred_port = p
      if self._enabled:
        self._stop_server_locked()
        self._start_server_locked()
      self._save_config_locked()
      return self._status_locked()

  def stop(self) -> None:
    with self._lock:
      self._stop_server_locked()
