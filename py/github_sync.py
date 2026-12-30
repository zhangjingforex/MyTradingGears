"""Private GitHub Gist bidirectional sync engine (Option A) for MyTradingGears.

Syncs ONLY `user_state.json` (watchlists, drawings, notes, alerts, trade history,
and chart settings) via a single secret (`public: false`) GitHub Gist over HTTPS.
Historical market candle data (`market_data_cache.sqlite`) is never synced.
Uses conditional `ETag` / `If-None-Match` polling (`304 Not Modified` uses zero
GitHub API rate limit) and deterministic 3-way conflict-safe merging.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import platform
import re
import sys
import threading
import time
from typing import Any
import urllib.error
from urllib.parse import parse_qs, quote, urlparse
import urllib.request

from py.io_utils import write_bytes_atomic
from py.state_schema import ALLOWED_STATE_KEYS, MERGEABLE_STATE_KEYS

GITHUB_API_BASE = "https://api.github.com"
GIST_FILENAME = "mytradinggears_user_state.json"
GIST_DESCRIPTION = "MyTradingGears Sync State (auto-managed)"
POLL_INTERVAL_SEC = 30.0
DEBOUNCE_PUSH_SEC = 1.5
_GIST_ID_RE = re.compile(r"^[A-Fa-f0-9]{16,64}$")
_MERGEABLE_DICT_KEYS = frozenset({"tv.maPeriods", "tv.ind", "tv.paneFracs", "tv.paneMin", "tv.proj"})


def default_github_sync_config_path() -> Path:
  """Return per-user config file storing GitHub Gist sync credentials & state (0600 perms)."""
  sys_name = platform.system()
  if sys_name == "Darwin":
    base = Path.home() / "Library" / "Application Support" / "MyTradingGears"
  elif sys_name == "Windows":
    base = Path(os.environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming")) / "MyTradingGears"
  else:
    base = Path(os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config")) / "mytradinggears"
  return (base / "github_sync.json").resolve()


def canonical_json(obj: Any) -> str:
  return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def extract_persisted_state(raw: Any) -> dict[str, Any]:
  if not isinstance(raw, dict):
    return {}
  src = raw.get("state") if isinstance(raw.get("state"), dict) else raw
  out: dict[str, Any] = {}
  for k, v in src.items():
    if k not in ALLOWED_STATE_KEYS:
      continue
    if isinstance(v, str):
      try:
        v = json.loads(v)
      except json.JSONDecodeError:
        pass
    out[k] = v
  return out


def _merge_drawing_arrays_3way(
    base_arr: Any, local_arr: Any, remote_arr: Any, prefer_remote: bool
) -> list[Any]:
  b_list = base_arr if isinstance(base_arr, list) else []
  l_list = local_arr if isinstance(local_arr, list) else []
  r_list = remote_arr if isinstance(remote_arr, list) else []
  b_map = {d["id"]: d for d in b_list if isinstance(d, dict) and d.get("id")}
  l_map = {d["id"]: d for d in l_list if isinstance(d, dict) and d.get("id")}
  r_map = {d["id"]: d for d in r_list if isinstance(d, dict) and d.get("id")}
  order: list[str] = []
  seen: set[str] = set()
  for src in (l_list, r_list):
    for d in src:
      if isinstance(d, dict) and d.get("id") and d["id"] not in seen:
        seen.add(d["id"])
        order.append(d["id"])
  out: list[Any] = []
  for did in order:
    b = b_map.get(did)
    l = l_map.get(did)
    r = r_map.get(did)
    if l is not None and r is not None:
      lj, rj = canonical_json(l), canonical_json(r)
      if lj == rj:
        out.append(l)
        continue
      bj = canonical_json(b) if b is not None else ""
      if b is not None and lj == bj:
        out.append(r)
        continue
      if b is not None and rj == bj:
        out.append(l)
        continue
      out.append(r if prefer_remote else l)
    elif l is not None:
      if b is None or canonical_json(l) != canonical_json(b):
        out.append(l)
    elif r is not None:
      if b is None or canonical_json(r) != canonical_json(b):
        out.append(r)
  return out


def _merge_flat_dict_3way(
    base_obj: Any, local_obj: Any, remote_obj: Any, prefer_remote: bool
) -> dict[str, Any]:
  b = base_obj if isinstance(base_obj, dict) else {}
  l = local_obj if isinstance(local_obj, dict) else {}
  r = remote_obj if isinstance(remote_obj, dict) else {}
  out: dict[str, Any] = {}
  for k in set(b) | set(l) | set(r):
    hb, hl, hr = k in b, k in l, k in r
    if hl == hr and (not hl or canonical_json(l[k]) == canonical_json(r[k])):
      if hl:
        out[k] = l[k]
      continue
    l_eq_b = hl == hb and (not hl or canonical_json(l[k]) == canonical_json(b[k]))
    r_eq_b = hr == hb and (not hr or canonical_json(r[k]) == canonical_json(b[k]))
    if l_eq_b:
      if hr:
        out[k] = r[k]
      continue
    if r_eq_b:
      if hl:
        out[k] = l[k]
      continue
    if prefer_remote:
      if hr:
        out[k] = r[k]
    else:
      if hl:
        out[k] = l[k]
  return out


def _merge_wl_items_3way(b_items: Any, l_items: Any, r_items: Any) -> list[str]:
  b_set = set(b_items if isinstance(b_items, list) else [])
  l_arr = list(l_items) if isinstance(l_items, list) else []
  r_arr = list(r_items) if isinstance(r_items, list) else []
  l_set = set(l_arr)
  r_set = set(r_arr)
  out: list[str] = []
  seen: set[str] = set()
  for sym in l_arr:
    if sym in seen:
      continue
    if sym in b_set and sym not in r_set:
      continue
    seen.add(sym)
    out.append(sym)
  for sym in r_arr:
    if sym in seen:
      continue
    if sym not in b_set and sym not in l_set:
      seen.add(sym)
      out.append(sym)
  return out


def _merge_watchlists_3way(
    base_wl: Any, local_wl: Any, remote_wl: Any, prefer_remote: bool
) -> dict[str, Any]:
  b_lists = base_wl.get("lists", []) if isinstance(base_wl, dict) and isinstance(base_wl.get("lists"), list) else []
  l_lists = local_wl.get("lists", []) if isinstance(local_wl, dict) and isinstance(local_wl.get("lists"), list) else []
  r_lists = remote_wl.get("lists", []) if isinstance(remote_wl, dict) and isinstance(remote_wl.get("lists"), list) else []
  b_map = {x["id"]: x for x in b_lists if isinstance(x, dict) and x.get("id")}
  l_map = {x["id"]: x for x in l_lists if isinstance(x, dict) and x.get("id")}
  r_map = {x["id"]: x for x in r_lists if isinstance(x, dict) and x.get("id")}
  order: list[str] = []
  seen: set[str] = set()
  for src in (l_lists, r_lists):
    for x in src:
      if isinstance(x, dict) and x.get("id") and x["id"] not in seen:
        seen.add(x["id"])
        order.append(x["id"])
  merged_lists: list[dict[str, Any]] = []
  for wid in order:
    b, l, r = b_map.get(wid), l_map.get(wid), r_map.get(wid)
    if l is not None and r is not None:
      lj, rj = canonical_json(l), canonical_json(r)
      if lj == rj:
        merged_lists.append(l)
        continue
      bj = canonical_json(b) if b is not None else ""
      if b is not None and lj == bj:
        merged_lists.append(r)
        continue
      if b is not None and rj == bj:
        merged_lists.append(l)
        continue
      if b is not None and l.get("name") == b.get("name"):
        name = r.get("name")
      elif b is not None and r.get("name") == b.get("name"):
        name = l.get("name")
      else:
        name = r.get("name") if prefer_remote else l.get("name")
      items = _merge_wl_items_3way(b.get("items") if b else None, l.get("items"), r.get("items"))
      base_item = dict(r if prefer_remote else l)
      base_item.update({"id": wid, "name": name, "items": items})
      merged_lists.append(base_item)
    elif l is not None:
      if b is None or canonical_json(l) != canonical_json(b):
        merged_lists.append(l)
    elif r is not None:
      if b is None or canonical_json(r) != canonical_json(b):
        merged_lists.append(r)
  base_pref = dict((remote_wl if prefer_remote else local_wl) or local_wl or remote_wl or {})
  valid_ids = {x["id"] for x in merged_lists}
  active_id = base_pref.get("activeId") if base_pref.get("activeId") in valid_ids else (merged_lists[0]["id"] if merged_lists else "")
  base_pref["activeId"] = active_id
  base_pref["lists"] = merged_lists
  base_pref["seeded"] = bool((isinstance(local_wl, dict) and local_wl.get("seeded")) or (isinstance(remote_wl, dict) and remote_wl.get("seeded")))
  return base_pref


def merge_synced_states(
    base_state: dict[str, Any] | None,
    local_state: dict[str, Any] | None,
    remote_state: dict[str, Any] | None,
    local_ms: int = 0,
    remote_ms: int = 0,
) -> dict[str, Any]:
  """Deterministic 3-way merge across persisted state keys (mirrors JS mergeSyncedStates)."""
  base = base_state if isinstance(base_state, dict) else {}
  local = local_state if isinstance(local_state, dict) else {}
  remote = remote_state if isinstance(remote_state, dict) else {}
  prefer_remote = int(remote_ms or 0) > int(local_ms or 0)
  merged: dict[str, Any] = {}
  for k in ALLOWED_STATE_KEYS:
    hb, hl, hr = k in base, k in local, k in remote
    if not hl and not hr:
      continue
    if hl == hr and (not hl or canonical_json(local[k]) == canonical_json(remote[k])):
      if hl:
        merged[k] = local[k]
      continue
    l_eq_b = hl == hb and (not hl or canonical_json(local[k]) == canonical_json(base[k]))
    r_eq_b = hr == hb and (not hr or canonical_json(remote[k]) == canonical_json(base[k]))
    if l_eq_b:
      if hr:
        merged[k] = remote[k]
      continue
    if r_eq_b:
      if hl:
        merged[k] = local[k]
      continue
    if k == "tv.drawings" and hl and hr:
      b_obj = base[k] if hb and isinstance(base[k], dict) else {}
      l_obj = local[k] if isinstance(local[k], dict) else {}
      r_obj = remote[k] if isinstance(remote[k], dict) else {}
      out_d: dict[str, Any] = {}
      for sid in set(b_obj) | set(l_obj) | set(r_obj):
        arr = _merge_drawing_arrays_3way(b_obj.get(sid), l_obj.get(sid), r_obj.get(sid), prefer_remote)
        if arr:
          out_d[sid] = arr
      merged[k] = out_d
    elif k == "tv.watchlists" and hl and hr:
      merged[k] = _merge_watchlists_3way(base[k] if hb else None, local[k], remote[k], prefer_remote)
    elif k in _MERGEABLE_DICT_KEYS and hl and hr:
      merged[k] = _merge_flat_dict_3way(base[k] if hb else None, local[k], remote[k], prefer_remote)
    elif prefer_remote:
      if hr:
        merged[k] = remote[k]
    else:
      if hl:
        merged[k] = local[k]
  return merged


def build_github_pair_code(token: str, gist_id: str) -> str:
  if not token:
    return ""
  parts = [f"token={quote(token, safe='')}"]
  if gist_id:
    parts.append(f"gist={quote(gist_id, safe='')}")
  return "mtg-gh://pair?" + "&".join(parts)


def mask_token(token: str) -> str:
  t = (token or "").strip()
  if not t:
    return ""
  if len(t) <= 10:
    return "••••••"
  return f"{t[:4]}••••{t[-4:]}"


class GitHubSyncManager:
  """Manages Desktop-side background & on-demand sync with a private GitHub Gist."""

  def __init__(
      self,
      store: Any,
      *,
      config_path: Path | None = None,
      api_base: str = GITHUB_API_BASE,
      auto_start: bool = False,
      verbose: bool = False,
  ) -> None:
    self.store = store
    self.config_path = (config_path or default_github_sync_config_path()).resolve()
    self.base_state_path = self.config_path.with_name(f"{self.config_path.stem}_base.json")
    self.api_base = api_base.rstrip("/")
    self.verbose = verbose

    self._cfg_lock = threading.Lock()
    self._sync_lock = threading.Lock()
    self._enabled = False
    self._token = ""
    self._gist_id = ""
    self._filename = GIST_FILENAME
    self._login = ""
    self._etag = ""
    self._status = "off"  # "off" | "ok" | "offline" | "auth_err" | "err"
    self._last_sync_ms = 0
    self._last_action = ""
    self._last_error = ""

    self._stop_ev = threading.Event()
    self._wake_ev = threading.Event()
    self._local_dirty = False
    self._dirty_since = 0.0
    self._bg_thread: threading.Thread | None = None

    self._load_config()
    if auto_start and self._enabled and self._token and self._gist_id:
      self._start_bg_thread()

  def _load_config(self) -> None:
    if not self.config_path.is_file():
      return
    try:
      raw = json.loads(self.config_path.read_text(encoding="utf-8"))
      if not isinstance(raw, dict):
        return
      self._enabled = bool(raw.get("enabled", False))
      self._token = str(raw.get("token") or "").strip()
      self._gist_id = str(raw.get("gistId") or "").strip()
      self._filename = str(raw.get("filename") or GIST_FILENAME).strip() or GIST_FILENAME
      self._login = str(raw.get("login") or "").strip()
      self._etag = str(raw.get("etag") or "").strip()
      self._last_sync_ms = int(raw.get("lastSyncMs") or 0)
      self._last_action = str(raw.get("lastAction") or "")
      if self._enabled and self._token and self._gist_id:
        self._status = "ok"
    except Exception:
      pass

  def _save_config_locked(self) -> None:
    payload = {
        "version": 1,
        "enabled": self._enabled,
        "token": self._token,
        "gistId": self._gist_id,
        "filename": self._filename,
        "login": self._login,
        "etag": self._etag,
        "lastSyncMs": self._last_sync_ms,
        "lastAction": self._last_action,
        "updatedMs": int(time.time() * 1000),
    }
    data = (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    write_bytes_atomic(self.config_path, data, mode=0o600, fsync=True)

  def _load_base_state(self) -> dict[str, Any] | None:
    if not self.base_state_path.is_file():
      return None
    try:
      raw = json.loads(self.base_state_path.read_text(encoding="utf-8"))
      if isinstance(raw, dict) and isinstance(raw.get("state"), dict):
        return extract_persisted_state(raw["state"])
    except Exception:
      pass
    return None

  def _save_base_state(self, state: dict[str, Any] | None) -> None:
    if state is None:
      try:
        if self.base_state_path.is_file():
          self.base_state_path.unlink()
      except OSError:
        pass
      return
    payload = {"version": 1, "updatedMs": int(time.time() * 1000), "state": state}
    data = (json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
    write_bytes_atomic(self.base_state_path, data, mode=0o600, fsync=False)

  def _gh_request(
      self,
      method: str,
      path_or_url: str,
      token: str,
      *,
      body: dict[str, Any] | None = None,
      etag: str = "",
      timeout: float = 15.0,
  ) -> tuple[int, dict[str, str], bytes]:
    url = path_or_url if path_or_url.startswith(("http://", "https://")) else f"{self.api_base}{path_or_url}"
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "MyTradingGears-Sync",
    }
    if etag:
      headers["If-None-Match"] = etag
    data_bytes: bytes | None = None
    if body is not None:
      headers["Content-Type"] = "application/json; charset=utf-8"
      data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
    try:
      with urllib.request.urlopen(req, timeout=timeout) as resp:
        resp_hdrs = {k.lower(): v for k, v in resp.headers.items()}
        return int(resp.status), resp_hdrs, resp.read()
    except urllib.error.HTTPError as exc:
      resp_hdrs = {k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])}
      try:
        err_body = exc.read()
      except Exception:
        err_body = b""
      return int(exc.code), resp_hdrs, err_body

  def _extract_gist_file_content(
      self, gist_obj: dict[str, Any], token: str, preferred_name: str
  ) -> tuple[str, str]:
    """Return `(filename, content_text)` from a GitHub Gist response (handling >1MB truncated raw_url)."""
    files = gist_obj.get("files")
    if not isinstance(files, dict) or not files:
      return preferred_name, ""
    f_obj = files.get(preferred_name)
    fname = preferred_name
    if not isinstance(f_obj, dict):
      for cand in (GIST_FILENAME, "user_state.json"):
        if isinstance(files.get(cand), dict):
          f_obj = files[cand]
          fname = cand
          break
    if not isinstance(f_obj, dict):
      for k, v in files.items():
        if isinstance(v, dict) and str(k).lower().endswith(".json"):
          f_obj = v
          fname = str(k)
          break
    if not isinstance(f_obj, dict):
      return preferred_name, ""
    if f_obj.get("truncated") and f_obj.get("raw_url"):
      st, _h, raw_b = self._gh_request("GET", str(f_obj["raw_url"]), token, timeout=20.0)
      if st == 200:
        return fname, raw_b.decode("utf-8", errors="replace")
    return fname, str(f_obj.get("content") or "")

  def _discover_existing_gist(self, token: str) -> tuple[str, str]:
    """Find an existing secret MyTradingGears sync Gist in the user's GitHub account."""
    st, _h, body = self._gh_request("GET", "/gists?per_page=100", token, timeout=15.0)
    if st != 200:
      return "", GIST_FILENAME
    try:
      arr = json.loads(body.decode("utf-8", errors="replace"))
    except Exception:
      return "", GIST_FILENAME
    if not isinstance(arr, list):
      return "", GIST_FILENAME
    for g in arr:
      if not isinstance(g, dict):
        continue
      files = g.get("files")
      if not isinstance(files, dict):
        continue
      if GIST_FILENAME in files:
        return str(g.get("id") or ""), GIST_FILENAME
      desc = str(g.get("description") or "")
      if "user_state.json" in files and "MyTradingGears" in desc:
        return str(g.get("id") or ""), "user_state.json"
    return "", GIST_FILENAME

  def _create_secret_gist(self, token: str, initial_state: dict[str, Any]) -> tuple[bool, str, str, str]:
    """Create a new secret (`public: false`) Gist seeded with initial_state."""
    payload_str = json.dumps(
        {"version": 1, "updatedMs": int(time.time() * 1000), "state": initial_state},
        indent=2,
        ensure_ascii=False,
        sort_keys=True,
    ) + "\n"
    st, hdrs, body = self._gh_request(
        "POST",
        "/gists",
        token,
        body={
            "description": GIST_DESCRIPTION,
            "public": False,
            "files": {GIST_FILENAME: {"content": payload_str}},
        },
        timeout=20.0,
    )
    if st in (200, 201):
      try:
        j = json.loads(body.decode("utf-8", errors="replace"))
        gid = str(j.get("id") or "").strip()
        if gid:
          return True, gid, hdrs.get("etag", ""), ""
      except Exception:
        pass
      return False, "", "", "Unexpected response from GitHub when creating Gist"
    if st == 401:
      return False, "", "", "Invalid GitHub token"
    if st in (403, 404, 422):
      return False, "", "", "GitHub token needs Gists (Read and write) permission"
    return False, "", "", f"GitHub API error (HTTP {st})"

  def _push_gist(self, token: str, gist_id: str, filename: str, state: dict[str, Any]) -> tuple[bool, str, str, int]:
    payload_str = json.dumps(
        {"version": 1, "updatedMs": int(time.time() * 1000), "state": state},
        indent=2,
        ensure_ascii=False,
        sort_keys=True,
    ) + "\n"
    st, hdrs, _body = self._gh_request(
        "PATCH",
        f"/gists/{quote(gist_id, safe='')}",
        token,
        body={"files": {filename: {"content": payload_str}}},
        timeout=20.0,
    )
    if st == 200:
      return True, hdrs.get("etag", ""), "", 200
    if st == 401:
      return False, "", "Invalid GitHub token", 401
    if st == 403:
      return False, "", "GitHub token needs Gists write permission", 403
    if st == 404:
      return False, "", "Synced Gist not found or token lacks Gists write permission", 404
    return False, "", f"GitHub update failed (HTTP {st})", st

  def connect(self, raw_token: str, raw_gist_id: str = "") -> dict[str, Any]:
    token = str(raw_token or "").strip()
    gist_id = str(raw_gist_id or "").strip()
    if token.lower().startswith("mtg-gh://"):
      try:
        parsed_p = urlparse(token)
        qs_p = parse_qs(parsed_p.query)
        p_tok = (qs_p.get("token", [""])[0] or "").strip()
        p_gid = (qs_p.get("gist", [""])[0] or qs_p.get("gistId", [""])[0] or "").strip()
        if p_tok:
          token = p_tok
        if p_gid and not gist_id:
          gist_id = p_gid
      except Exception:
        pass
    if len(token) < 10:
      return {"ok": False, "error": "Please enter a valid GitHub Personal Access Token"}
    if gist_id and not _GIST_ID_RE.match(gist_id):
      # Also allow pasting a full Gist URL like https://gist.github.com/user/<id>
      m = re.search(r"([A-Fa-f0-9]{20,64})(?:[/?#]|$)", gist_id)
      if m:
        gist_id = m.group(1)
      else:
        return {"ok": False, "error": "Invalid Gist ID (leave blank to auto-find or create one)"}

    # 1) Validate token & fetch login username (optional for fine-grained tokens without user:read -> fallback to /gists)
    login = ""
    try:
      st_u, _h_u, b_u = self._gh_request("GET", "/user", token, timeout=12.0)
      if st_u == 401:
        return {"ok": False, "error": "Invalid GitHub token"}
      if st_u == 200:
        try:
          login = str(json.loads(b_u.decode("utf-8", errors="replace")).get("login") or "")
        except Exception:
          pass
    except Exception as exc:
      return {"ok": False, "error": f"Could not reach GitHub: {exc}"}

    filename = GIST_FILENAME
    created_new = False
    new_etag = ""

    with self._sync_lock:
      snap = self.store.snapshot()
      local_state = extract_persisted_state(snap.get("state") or {})
      try:
        if gist_id:
          st_g, _h_g, b_g = self._gh_request("GET", f"/gists/{quote(gist_id, safe='')}", token, timeout=15.0)
          if st_g == 401:
            return {"ok": False, "error": "Invalid GitHub token"}
          if st_g != 200:
            return {"ok": False, "error": f"Could not access Gist {gist_id} (HTTP {st_g})"}
          g_obj = json.loads(b_g.decode("utf-8", errors="replace"))
          filename, _ = self._extract_gist_file_content(g_obj, token, GIST_FILENAME)
        else:
          found_id, found_name = self._discover_existing_gist(token)
          if found_id:
            gist_id = found_id
            filename = found_name
          else:
            ok_c, gid, et, err_c = self._create_secret_gist(token, local_state)
            if not ok_c:
              return {"ok": False, "error": err_c}
            gist_id = gid
            filename = GIST_FILENAME
            new_etag = et
            created_new = True
      except Exception as exc:
        return {"ok": False, "error": f"Could not reach GitHub: {exc}"}

      with self._cfg_lock:
        changed_gist = self._gist_id != gist_id
        self._enabled = True
        self._token = token
        self._gist_id = gist_id
        self._filename = filename
        self._login = login
        self._etag = new_etag if created_new else ""
        self._status = "ok"
        self._last_error = ""
        if created_new:
          self._last_sync_ms = int(time.time() * 1000)
          self._last_action = "created"
          self._save_base_state(local_state)
        elif changed_gist:
          self._save_base_state(None)
        self._save_config_locked()

    self._start_bg_thread()
    if created_new:
      return {"ok": True, "action": "created", "status": self.status(), "snapshot": self.store.snapshot()}
    return self.sync_now(reason="connect")

  def sync_now(self, reason: str = "manual") -> dict[str, Any]:
    with self._cfg_lock:
      if not self._enabled or not self._token or not self._gist_id:
        return {"ok": False, "error": "GitHub Sync is not connected", "status": self._status_locked()}
      token = self._token
      gist_id = self._gist_id
      filename = self._filename
      cur_etag = self._etag

    with self._sync_lock:
      snap = self.store.snapshot()
      local_state = extract_persisted_state(snap.get("state") or {})
      local_json = canonical_json(local_state)
      local_ms = int(snap.get("updatedMs") or int(time.time() * 1000))
      base_state = self._load_base_state()
      base_json = canonical_json(base_state) if base_state is not None else ""
      local_unchanged = bool(base_state is not None and local_json == base_json)

      use_etag = cur_etag if (reason == "poll" and local_unchanged and cur_etag) else ""
      try:
        st, hdrs, body = self._gh_request(
            "GET", f"/gists/{quote(gist_id, safe='')}", token, etag=use_etag, timeout=15.0
        )
      except Exception as exc:
        with self._cfg_lock:
          self._status = "offline"
          self._last_error = f"GitHub unreachable: {exc}"
          return {"ok": False, "error": self._last_error, "status": self._status_locked()}

      if st == 304:
        with self._cfg_lock:
          self._status = "ok"
          self._last_error = ""
          self._last_sync_ms = int(time.time() * 1000)
          self._last_action = "not_modified"
          self._save_config_locked()
          return {"ok": True, "action": "not_modified", "status": self._status_locked(), "snapshot": snap}

      if st != 200:
        err_msg = (
            "Invalid GitHub token"
            if st == 401
            else ("Synced Gist not found" if st == 404 else f"GitHub sync error (HTTP {st})")
        )
        with self._cfg_lock:
          self._status = "auth_err" if st in (401, 403) else "err"
          self._last_error = err_msg
          return {"ok": False, "error": err_msg, "status": self._status_locked()}

      new_etag = hdrs.get("etag", "") or cur_etag
      try:
        gist_obj = json.loads(body.decode("utf-8", errors="replace"))
        actual_name, content_str = self._extract_gist_file_content(gist_obj, token, filename)
      except Exception as exc:
        with self._cfg_lock:
          self._status = "err"
          self._last_error = f"Could not parse Gist response: {exc}"
          return {"ok": False, "error": self._last_error, "status": self._status_locked()}

      remote_raw: dict[str, Any] = {}
      if content_str.strip():
        try:
          parsed_c = json.loads(content_str)
          if isinstance(parsed_c, dict):
            remote_raw = parsed_c
        except Exception:
          remote_raw = {}
      remote_state = extract_persisted_state(remote_raw)
      remote_json = canonical_json(remote_state)
      remote_ms = int(remote_raw.get("updatedMs") or 0)

      action = "noop"
      final_state = local_state
      final_snap = snap

      if remote_json == local_json:
        action = "noop"
        final_state = local_state
      elif not remote_state:
        if local_state:
          ok_p, p_et, err_p, p_code = self._push_gist(token, gist_id, actual_name, local_state)
          if not ok_p:
            with self._cfg_lock:
              self._status = "auth_err" if p_code in (401, 403) else "err"
              self._last_error = err_p
              return {"ok": False, "error": err_p, "status": self._status_locked()}
          if p_et:
            new_etag = p_et
          action = "pushed"
          final_state = local_state
      else:
        remote_unchanged = bool(base_state is not None and remote_json == base_json)
        if remote_unchanged:
          ok_p, p_et, err_p, p_code = self._push_gist(token, gist_id, actual_name, local_state)
          if not ok_p:
            with self._cfg_lock:
              self._status = "auth_err" if p_code in (401, 403) else "err"
              self._last_error = err_p
              return {"ok": False, "error": err_p, "status": self._status_locked()}
          if p_et:
            new_etag = p_et
          action = "pushed"
          final_state = local_state
        elif local_unchanged or (base_state is None and not local_state):
          self.store.apply({"replace": remote_state})
          final_snap = self.store.snapshot()
          action = "pulled"
          final_state = remote_state
        else:
          # Both sides diverged (or first connect when BOTH Desktop & Gist already have data) -> 3-way merge!
          merged = merge_synced_states(base_state, local_state, remote_state, local_ms, remote_ms)
          merged_json = canonical_json(merged)
          if merged_json != local_json:
            self.store.apply({"replace": merged})
            final_snap = self.store.snapshot()
          if merged_json != remote_json:
            ok_p, p_et, err_p, p_code = self._push_gist(token, gist_id, actual_name, merged)
            if not ok_p:
              with self._cfg_lock:
                self._status = "auth_err" if p_code in (401, 403) else "err"
                self._last_error = err_p
                return {"ok": False, "error": err_p, "status": self._status_locked()}
            if p_et:
              new_etag = p_et
          action = "merged"
          final_state = merged

      self._save_base_state(final_state)
      with self._cfg_lock:
        self._filename = actual_name
        self._etag = new_etag
        self._status = "ok"
        self._last_error = ""
        self._last_sync_ms = int(time.time() * 1000)
        self._last_action = action
        self._save_config_locked()
        return {"ok": True, "action": action, "status": self._status_locked(), "snapshot": final_snap}

  def disconnect(self) -> dict[str, Any]:
    self._stop_bg_thread()
    with self._cfg_lock:
      self._enabled = False
      self._token = ""
      self._gist_id = ""
      self._login = ""
      self._etag = ""
      self._status = "off"
      self._last_sync_ms = 0
      self._last_action = ""
      self._last_error = ""
      self._local_dirty = False
      self._save_base_state(None)
      try:
        if self.config_path.is_file():
          self.config_path.unlink()
      except OSError:
        pass
      return {"ok": True, "status": self._status_locked()}

  def get_pair_code(self) -> dict[str, Any]:
    with self._cfg_lock:
      if not self._enabled or not self._token or not self._gist_id:
        return {"ok": False, "error": "GitHub Sync is not connected"}
      return {
          "ok": True,
          "pairCode": build_github_pair_code(self._token, self._gist_id),
          "gistId": self._gist_id,
      }

  def notify_local_change(self) -> None:
    with self._cfg_lock:
      if not self._enabled or not self._token or not self._gist_id:
        return
      self._local_dirty = True
      self._dirty_since = time.monotonic()
    self._wake_ev.set()

  def _status_locked(self) -> dict[str, Any]:
    return {
        "ok": True,
        "enabled": self._enabled,
        "status": self._status,
        "gistId": self._gist_id,
        "gistUrl": f"https://gist.github.com/{self._gist_id}" if self._gist_id else "",
        "filename": self._filename,
        "login": self._login,
        "tokenMask": mask_token(self._token),
        "lastSyncMs": self._last_sync_ms,
        "lastAction": self._last_action,
        "lastError": self._last_error,
    }

  def status(self) -> dict[str, Any]:
    with self._cfg_lock:
      return self._status_locked()

  def _start_bg_thread(self) -> None:
    with self._cfg_lock:
      if self._bg_thread is not None and self._bg_thread.is_alive():
        return
      self._stop_ev.clear()
      t = threading.Thread(target=self._bg_loop, name="mytradinggears-github-sync", daemon=True)
      self._bg_thread = t
      t.start()

  def _stop_bg_thread(self) -> None:
    self._stop_ev.set()
    self._wake_ev.set()
    t = self._bg_thread
    if t is not None and t.is_alive() and t is not threading.current_thread():
      t.join(timeout=2.0)
    self._bg_thread = None

  def _bg_loop(self) -> None:
    # Initial boot pull/merge shortly after startup
    if not self._stop_ev.wait(0.8):
      try:
        self.sync_now(reason="poll")
      except Exception:
        pass
    last_poll = time.monotonic()
    while not self._stop_ev.is_set():
      self._wake_ev.wait(timeout=1.0)
      self._wake_ev.clear()
      if self._stop_ev.is_set():
        break
      now = time.monotonic()
      should_push = False
      with self._cfg_lock:
        if self._local_dirty and (now - self._dirty_since) >= DEBOUNCE_PUSH_SEC:
          self._local_dirty = False
          should_push = True
      if should_push:
        try:
          self.sync_now(reason="save")
          last_poll = time.monotonic()
        except Exception:
          pass
      elif now - last_poll >= POLL_INTERVAL_SEC:
        try:
          self.sync_now(reason="poll")
        except Exception:
          pass
        last_poll = time.monotonic()

  def stop(self) -> None:
    # Best-effort flush if local edits were pending on shutdown
    dirty = False
    with self._cfg_lock:
      dirty = self._enabled and self._local_dirty
      self._local_dirty = False
    if dirty:
      try:
        self.sync_now(reason="save")
      except Exception:
        pass
    self._stop_bg_thread()
