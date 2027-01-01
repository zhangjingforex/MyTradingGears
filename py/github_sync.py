"""Private GitHub Repository bidirectional sync engine for MyTradingGears.

Syncs ONLY `user_state.json` (watchlists, drawings, notes, alerts, trade history,
and chart settings) to a user-specified GitHub repository over HTTPS using the
GitHub REST Contents API (`GET`/`PUT /repos/{owner}/{repo}/contents/{path}`)
and a Personal Access Token (PAT). Historical market candle data
(`market_data_cache.sqlite`) is never synced.

Uses conditional `ETag` / `If-None-Match` polling (`304 Not Modified` uses zero
GitHub API rate limit), handles >1 MB files via the Git Blobs API, handles
concurrent `409 Conflict` pushes via automatic re-pull + retry, and uses
deterministic 3-way conflict-safe merging.
"""

from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import platform
import re
import threading
import time
from typing import Any
import urllib.error
from urllib.parse import parse_qs, quote, urlparse
import urllib.request

from py.io_utils import write_bytes_atomic
from py.state_schema import (
    ALLOWED_STATE_KEYS,
    BUILTIN_WATCHLIST_IDS,
    FACTORY_DEFAULT_STATE,
)

GITHUB_API_BASE = "https://api.github.com"
DEFAULT_SYNC_PATH = "user_state.json"
POLL_INTERVAL_SEC = 30.0
DEBOUNCE_PUSH_SEC = 1.5
_OWNER_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
_REPO_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
_MERGEABLE_DICT_KEYS = frozenset({"tv.maPeriods", "tv.ind", "tv.paneFracs", "tv.paneMin", "tv.proj"})


def default_github_sync_config_path() -> Path:
  """Return per-user config file storing GitHub sync credentials & state (0600 perms)."""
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


def _normalize_wl_seeded(val: Any) -> list[str]:
  """Normalize tv.watchlists.seeded into a deduplicated string list (never a boolean)."""
  if val is True:
    return list(BUILTIN_WATCHLIST_IDS)
  if not isinstance(val, list):
    return []
  out: list[str] = []
  for x in val:
    if isinstance(x, str) and x and x not in out:
      out.append(x)
  return out


def _normalize_watchlists_for_cmp(wl: Any) -> dict[str, Any] | None:
  if not isinstance(wl, dict) or not isinstance(wl.get("lists"), list):
    return None
  lists = []
  for item in wl["lists"]:
    if not isinstance(item, dict) or not item.get("id"):
      continue
    lists.append({
        "id": str(item["id"]),
        "name": str(item.get("name") or ""),
        "items": [str(s) for s in (item.get("items") or []) if isinstance(s, str) and s],
    })
  return {
      "activeId": str(wl.get("activeId") or (lists[0]["id"] if lists else "")),
      "lists": lists,
  }


def is_key_at_factory_default(key: str, val: Any, factory_defaults: dict[str, Any] | None = None) -> bool:
  """Return True if persisted key `key` holds an empty or unmodified factory-default value."""
  defaults = dict(FACTORY_DEFAULT_STATE)
  if isinstance(factory_defaults, dict):
    defaults.update(factory_defaults)
  if key == "tv.drawings":
    if not isinstance(val, dict):
      return True
    return all(not (isinstance(arr, list) and len(arr) > 0) for arr in val.values())
  if key == "tv.alerts":
    return not (isinstance(val, list) and len(val) > 0)
  if key == "tv.tradeHistory":
    return not (isinstance(val, dict) and isinstance(val.get("trades"), list) and len(val["trades"]) > 0)
  if key in ("tv.maPeriods", "tv.proj"):
    return not (isinstance(val, dict) and len(val) > 0)
  if key == "tv.splitPanes":
    return not (isinstance(val, list) and len(val) > 0)
  if key == "tv.watchlists":
    if "tv.watchlists" not in defaults:
      return False
    return canonical_json(_normalize_watchlists_for_cmp(val)) == canonical_json(
        _normalize_watchlists_for_cmp(defaults["tv.watchlists"])
    )
  if key in defaults:
    return canonical_json(val) == canonical_json(defaults[key])
  return False


def get_custom_local_keys(
    local_state: dict[str, Any] | None,
    factory_defaults: dict[str, Any] | None = None,
) -> list[str]:
  """Return persisted keys in `local_state` that differ from factory defaults."""
  if not isinstance(local_state, dict) or not local_state:
    return []
  custom: list[str] = []
  for k, v in local_state.items():
    if k not in ALLOWED_STATE_KEYS:
      continue
    # Transient sidebar open/close alone is device-local UI state, not custom user data.
    if k == "tv.sidePanel":
      continue
    if not is_key_at_factory_default(k, v, factory_defaults):
      custom.append(k)
  return custom


def is_pristine_local_state(
    local_state: dict[str, Any] | None,
    factory_defaults: dict[str, Any] | None = None,
) -> bool:
  """True when local state has zero user customizations beyond factory defaults."""
  return len(get_custom_local_keys(local_state, factory_defaults)) == 0


def summarize_state_brief(
    state: dict[str, Any] | None,
    factory_defaults: dict[str, Any] | None = None,
) -> dict[str, Any]:
  """Return a compact, non-sensitive summary for first-connect confirmation UI."""
  st = state if isinstance(state, dict) else {}
  wl = st.get("tv.watchlists")
  wl_lists = wl.get("lists") if isinstance(wl, dict) and isinstance(wl.get("lists"), list) else []
  wl_syms = sum(len(x.get("items") or []) for x in wl_lists if isinstance(x, dict))
  dr = st.get("tv.drawings")
  draw_cnt = sum(len(v) for v in dr.values() if isinstance(v, list)) if isinstance(dr, dict) else 0
  al = st.get("tv.alerts")
  alert_cnt = len(al) if isinstance(al, list) else 0
  th = st.get("tv.tradeHistory")
  trade_cnt = len(th.get("trades") or []) if isinstance(th, dict) and isinstance(th.get("trades"), list) else 0
  custom_keys = get_custom_local_keys(st, factory_defaults)
  return {
      "watchlists": len(wl_lists),
      "symbols": wl_syms,
      "drawings": draw_cnt,
      "alerts": alert_cnt,
      "trades": trade_cnt,
      "customKeys": custom_keys,
  }


def _merge_wl_items_3way(
    b_items: Any, l_items: Any, r_items: Any, prefer_remote: bool = False
) -> list[str]:
  b_arr = list(b_items) if isinstance(b_items, list) else []
  l_arr = list(l_items) if isinstance(l_items, list) else []
  r_arr = list(r_items) if isinstance(r_items, list) else []
  b_set = set(b_arr)
  l_set = set(l_arr)
  r_set = set(r_arr)

  b_common = [s for s in b_arr if s in l_set and s in r_set]
  l_common = [s for s in l_arr if s in b_set and s in r_set]
  r_common = [s for s in r_arr if s in b_set and s in l_set]
  l_reordered = len(l_common) == len(b_common) and l_common != b_common
  r_reordered = len(r_common) == len(b_common) and r_common != b_common

  if r_reordered and not l_reordered:
    use_remote_order = True
  elif l_reordered and not r_reordered:
    use_remote_order = False
  else:
    use_remote_order = bool(prefer_remote)

  primary_arr = r_arr if use_remote_order else l_arr
  secondary_arr = l_arr if use_remote_order else r_arr
  primary_set = r_set if use_remote_order else l_set
  secondary_set = l_set if use_remote_order else r_set

  out: list[str] = []
  seen: set[str] = set()
  for sym in primary_arr:
    if sym in seen:
      continue
    if sym in b_set and sym not in secondary_set:
      continue
    seen.add(sym)
    out.append(sym)
  for sym in secondary_arr:
    if sym in seen:
      continue
    if sym not in b_set and sym not in primary_set:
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

  b_ids = [x["id"] for x in b_lists if isinstance(x, dict) and x.get("id")]
  l_ids = [x["id"] for x in l_lists if isinstance(x, dict) and x.get("id")]
  r_ids = [x["id"] for x in r_lists if isinstance(x, dict) and x.get("id")]
  b_id_set, l_id_set, r_id_set = set(b_ids), set(l_ids), set(r_ids)
  b_common = [i for i in b_ids if i in l_id_set and i in r_id_set]
  l_common = [i for i in l_ids if i in b_id_set and i in r_id_set]
  r_common = [i for i in r_ids if i in b_id_set and i in l_id_set]
  l_reord = len(l_common) == len(b_common) and l_common != b_common
  r_reord = len(r_common) == len(b_common) and r_common != b_common
  use_remote_list_order = True if (r_reord and not l_reord) else (False if (l_reord and not r_reord) else bool(prefer_remote))

  order: list[str] = []
  seen: set[str] = set()
  for src in ((r_lists, l_lists) if use_remote_list_order else (l_lists, r_lists)):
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
      items = _merge_wl_items_3way(b.get("items") if b else None, l.get("items"), r.get("items"), prefer_remote)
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
  merged_seeded: list[str] = []
  for src_wl in (base_wl, local_wl, remote_wl):
    if isinstance(src_wl, dict):
      for sid in _normalize_wl_seeded(src_wl.get("seeded")):
        if sid not in merged_seeded:
          merged_seeded.append(sid)
  base_pref["seeded"] = merged_seeded
  return base_pref


def merge_synced_states(
    base_state: dict[str, Any] | None,
    local_state: dict[str, Any] | None,
    remote_state: dict[str, Any] | None,
    local_ms: int = 0,
    remote_ms: int = 0,
    *,
    default_base: dict[str, Any] | None = None,
    force_prefer_remote: bool = False,
) -> dict[str, Any]:
  """Deterministic 3-way merge across persisted state keys (mirrors JS mergeSyncedStates).

  When `base_state` is None (first-time connect) and `default_base` is provided,
  `default_base` acts as the implicit factory-default ancestor so untouched
  factory defaults on either device never overwrite or resurrect deleted items
  on the other device.
  """
  use_default_base = base_state is None and isinstance(default_base, dict) and bool(default_base)
  base = base_state if isinstance(base_state, dict) else (default_base if use_default_base else {})
  local = local_state if isinstance(local_state, dict) else {}
  remote = remote_state if isinstance(remote_state, dict) else {}
  prefer_remote = True if force_prefer_remote else (int(remote_ms or 0) > int(local_ms or 0))
  merged: dict[str, Any] = {}
  for k in ALLOWED_STATE_KEYS:
    hb, hl, hr = k in base, k in local, k in remote
    if not hl and not hr:
      continue
    if hl == hr and (not hl or canonical_json(local[k]) == canonical_json(remote[k])):
      if hl:
        merged[k] = local[k]
      continue
    if use_default_base:
      l_eq_b = (not hl) or is_key_at_factory_default(k, local[k], base)
      r_eq_b = (not hr) or is_key_at_factory_default(k, remote[k], base)
    else:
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
  if isinstance(merged.get("tv.watchlists"), dict) and merged["tv.watchlists"].get("seeded") is True:
    merged["tv.watchlists"] = {**merged["tv.watchlists"], "seeded": _normalize_wl_seeded(True)}
  return merged


def parse_repo_input(raw_repo: str) -> tuple[str, str, str]:
  """Parse `owner/repo`, `https://github.com/owner/repo(.git)`, or bare `repo-name`.

  Returns `(owner, repo, error)`. `owner` may be empty when only a bare repo name
  was provided (resolved against `GET /user` login).
  """
  s = str(raw_repo or "").strip()
  if not s:
    return "", "", "Please enter a GitHub repository name (e.g. owner/repo or repo-name)"
  # Strip github.com URL prefix or git@github.com: prefix
  m_url = re.match(r"^(?:https?://(?:www\.)?github\.com/|git@github\.com:)([^/?#\s]+)/([^/?#\s]+)", s, re.IGNORECASE)
  if m_url:
    owner = m_url.group(1).strip()
    repo = m_url.group(2).strip()
  else:
    s = s.strip("/")
    parts = [p for p in s.split("/") if p]
    if len(parts) == 1:
      owner, repo = "", parts[0]
    elif len(parts) == 2:
      owner, repo = parts[0], parts[1]
    else:
      return "", "", "Invalid repository format (use owner/repo or repo-name)"
  if repo.endswith(".git"):
    repo = repo[:-4]
  if owner and not _OWNER_RE.match(owner):
    return "", "", "Invalid GitHub owner/username"
  if not _REPO_RE.match(repo) or repo in (".", ".."):
    return "", "", "Invalid GitHub repository name"
  return owner, repo, ""


def build_github_pair_code(token: str, repo: str, path: str = DEFAULT_SYNC_PATH) -> str:
  if not token or not repo:
    return ""
  parts = [f"token={quote(token, safe='')}", f"repo={quote(repo, safe='')}"]
  if path and path != DEFAULT_SYNC_PATH:
    parts.append(f"path={quote(path, safe='')}")
  return "mtg-gh://pair?" + "&".join(parts)


def mask_token(token: str) -> str:
  t = (token or "").strip()
  if not t:
    return ""
  if len(t) <= 10:
    return "••••••"
  return f"{t[:4]}••••{t[-4:]}"


def _decode_b64_utf8(b64_text: str) -> str:
  cleaned = "".join(str(b64_text or "").split())
  if not cleaned:
    return ""
  return base64.b64decode(cleaned.encode("ascii")).decode("utf-8", errors="replace")


class GitHubSyncManager:
  """Manages Desktop-side background & on-demand sync with a GitHub repository."""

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
    self._repo = ""  # normalized "owner/repo"
    self._path = DEFAULT_SYNC_PATH
    self._login = ""
    self._sha = ""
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
    if auto_start and self._enabled and self._token and self._repo:
      self._start_bg_thread()

  def _load_config(self) -> None:
    if not self.config_path.is_file():
      return
    try:
      raw = json.loads(self.config_path.read_text(encoding="utf-8"))
      if not isinstance(raw, dict):
        return
      repo = str(raw.get("repo") or "").strip()
      if not repo:
        return
      self._enabled = bool(raw.get("enabled", False))
      self._token = str(raw.get("token") or "").strip()
      self._repo = repo
      self._path = str(raw.get("path") or DEFAULT_SYNC_PATH).strip().lstrip("/") or DEFAULT_SYNC_PATH
      self._login = str(raw.get("login") or "").strip()
      self._sha = str(raw.get("sha") or "").strip()
      self._etag = str(raw.get("etag") or "").strip()
      self._last_sync_ms = int(raw.get("lastSyncMs") or 0)
      self._last_action = str(raw.get("lastAction") or "")
      if self._enabled and self._token and self._repo:
        self._status = "ok"
    except Exception:
      pass

  def _save_config_locked(self) -> None:
    payload = {
        "version": 2,
        "enabled": self._enabled,
        "token": self._token,
        "repo": self._repo,
        "path": self._path,
        "login": self._login,
        "sha": self._sha,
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

  def _contents_api_path(self, repo_full: str, file_path: str) -> str:
    owner, repo = repo_full.split("/", 1)
    enc_path = "/".join(quote(seg, safe="") for seg in file_path.strip("/").split("/") if seg)
    return f"/repos/{quote(owner, safe='')}/{quote(repo, safe='')}/contents/{enc_path}"

  def _pull_file(
      self, token: str, repo_full: str, file_path: str, etag: str = ""
  ) -> tuple[int, str, str, str, str]:
    """Pull file from repo via Contents API.

    Returns `(http_status, content_text, blob_sha, new_etag, error_msg)`.
    For `404`/`409` (file missing or empty repo), returns `(404, "", "", "", "")`.
    """
    st, hdrs, body = self._gh_request(
        "GET", self._contents_api_path(repo_full, file_path), token, etag=etag, timeout=15.0
    )
    if st == 304:
      return 304, "", "", hdrs.get("etag", "") or etag, ""
    if st in (404, 409):
      return 404, "", "", "", ""
    if st != 200:
      err = (
          "Invalid GitHub token"
          if st == 401
          else ("GitHub token lacks repository Contents read permission" if st == 403 else f"GitHub sync error (HTTP {st})")
      )
      return st, "", "", "", err
    new_etag = hdrs.get("etag", "")
    try:
      obj = json.loads(body.decode("utf-8", errors="replace"))
      if not isinstance(obj, dict):
        return 500, "", "", "", "Unexpected response from GitHub Contents API"
      sha = str(obj.get("sha") or "").strip()
      enc = str(obj.get("encoding") or "").strip().lower()
      raw_c = str(obj.get("content") or "")
      if raw_c and enc == "base64":
        return 200, _decode_b64_utf8(raw_c), sha, new_etag, ""
      # Files > 1 MB return empty content in Contents API; fetch full blob via Git Blobs API.
      size = int(obj.get("size") or 0)
      if size > 0 and sha:
        owner, repo = repo_full.split("/", 1)
        st_b, _hb, b_body = self._gh_request(
            "GET",
            f"/repos/{quote(owner, safe='')}/{quote(repo, safe='')}/git/blobs/{quote(sha, safe='')}",
            token,
            timeout=20.0,
        )
        if st_b == 200:
          b_obj = json.loads(b_body.decode("utf-8", errors="replace"))
          if isinstance(b_obj, dict) and b_obj.get("content"):
            return 200, _decode_b64_utf8(str(b_obj["content"])), sha, new_etag, ""
      return 200, raw_c, sha, new_etag, ""
    except Exception as exc:
      return 500, "", "", "", f"Could not decode GitHub file: {exc}"

  def _push_file(
      self,
      token: str,
      repo_full: str,
      file_path: str,
      state: dict[str, Any],
      sha: str = "",
      message: str = "Sync user_state.json (Desktop)",
  ) -> tuple[bool, str, str, int]:
    """Create or update `file_path` in `repo_full`. Returns `(ok, new_sha, error, status)`."""
    payload_str = json.dumps(
        {"version": 1, "updatedMs": int(time.time() * 1000), "state": state},
        indent=2,
        ensure_ascii=False,
        sort_keys=True,
    ) + "\n"
    b64_content = base64.b64encode(payload_str.encode("utf-8")).decode("ascii")
    body: dict[str, Any] = {"message": message, "content": b64_content}
    if sha:
      body["sha"] = sha
    st, _hdrs, resp_body = self._gh_request(
        "PUT",
        self._contents_api_path(repo_full, file_path),
        token,
        body=body,
        timeout=20.0,
    )
    if st in (200, 201):
      new_sha = sha
      try:
        j = json.loads(resp_body.decode("utf-8", errors="replace"))
        if isinstance(j, dict) and isinstance(j.get("content"), dict):
          new_sha = str(j["content"].get("sha") or sha).strip()
      except Exception:
        pass
      return True, new_sha, "", st
    if st == 401:
      return False, "", "Invalid GitHub token", 401
    if st == 403:
      return False, "", "GitHub token needs Contents (Read and write) permission for this repository", 403
    if st == 404:
      return False, "", f"Repository {repo_full} not found or token lacks write permission", 404
    if st == 409:
      return False, "", "Remote repository changed concurrently", 409
    return False, "", f"GitHub push failed (HTTP {st})", st

  def connect(
      self,
      raw_token: str,
      raw_repo: str = "",
      raw_path: str = DEFAULT_SYNC_PATH,
      *,
      initial_mode: str = "auto",
      interactive: bool = False,
      factory_defaults: dict[str, Any] | None = None,
  ) -> dict[str, Any]:
    token = str(raw_token or "").strip()
    repo_in = str(raw_repo or "").strip()
    file_path = str(raw_path or DEFAULT_SYNC_PATH).strip().lstrip("/") or DEFAULT_SYNC_PATH
    mode = str(initial_mode or "auto").strip().lower()
    if mode not in ("auto", "pull", "merge", "push"):
      mode = "auto"
    if token.lower().startswith("mtg-gh://"):
      try:
        parsed_p = urlparse(token)
        qs_p = parse_qs(parsed_p.query)
        p_tok = (qs_p.get("token", [""])[0] or "").strip()
        p_repo = (qs_p.get("repo", [""])[0] or "").strip()
        p_path = (qs_p.get("path", [""])[0] or "").strip().lstrip("/")
        if p_tok:
          token = p_tok
        if p_repo and not repo_in:
          repo_in = p_repo
        if p_path:
          file_path = p_path
      except Exception:
        pass
    if len(token) < 10:
      return {"ok": False, "error": "Please enter a valid GitHub Personal Access Token"}
    owner, repo_name, repo_err = parse_repo_input(repo_in)
    if repo_err:
      return {"ok": False, "error": repo_err}

    # Best-effort /user lookup (fine-grained repo PATs may return 403 on /user; required only if owner was omitted).
    login = ""
    try:
      st_u, _hu, b_u = self._gh_request("GET", "/user", token, timeout=12.0)
      if st_u == 401:
        return {"ok": False, "error": "Invalid GitHub token"}
      if st_u == 200:
        try:
          login = str(json.loads(b_u.decode("utf-8", errors="replace")).get("login") or "").strip()
        except Exception:
          pass
    except Exception as exc:
      return {"ok": False, "error": f"Could not reach GitHub: {exc}"}

    if not owner:
      if login:
        owner = login
      else:
        return {
            "ok": False,
            "error": "Enter repository as owner/repo (e.g. username/my-repo) when using a fine-grained token",
        }
    repo_full = f"{owner}/{repo_name}"

    with self._sync_lock:
      # Verify repository access; if 404 and owned by authenticated user, offer seamless private repo auto-creation.
      try:
        st_r, _hr, b_r = self._gh_request(
            "GET", f"/repos/{quote(owner, safe='')}/{quote(repo_name, safe='')}", token, timeout=15.0
        )
        if st_r == 401:
          return {"ok": False, "error": "Invalid GitHub token"}
        if st_r == 404:
          # Try creating private repository if classic token has repo creation rights for the user
          if login and owner.lower() == login.lower():
            st_c, _hc, b_c = self._gh_request(
                "POST",
                "/user/repos",
                token,
                body={
                    "name": repo_name,
                    "private": True,
                    "auto_init": False,
                    "description": "MyTradingGears Sync State (user_state.json)",
                },
                timeout=15.0,
            )
            if st_c not in (200, 201):
              return {
                  "ok": False,
                  "error": f"Repository {repo_full} not found (create it on GitHub first or grant repo access)",
              }
            try:
              c_obj = json.loads(b_c.decode("utf-8", errors="replace"))
              if isinstance(c_obj, dict) and c_obj.get("full_name"):
                repo_full = str(c_obj["full_name"]).strip()
            except Exception:
              pass
          else:
            return {
                "ok": False,
                "error": f"Repository {repo_full} not found or token lacks access",
            }
        elif st_r != 200:
          msg = (
              f"Token lacks access to repository {repo_full}"
              if st_r == 403
              else f"Could not access repository {repo_full} (HTTP {st_r})"
          )
          return {"ok": False, "error": msg}
        else:
          try:
            r_obj = json.loads(b_r.decode("utf-8", errors="replace"))
            if isinstance(r_obj, dict) and r_obj.get("full_name"):
              repo_full = str(r_obj["full_name"]).strip()
          except Exception:
            pass
      except Exception as exc:
        return {"ok": False, "error": f"Could not reach GitHub: {exc}"}

      # Probe existing remote state BEFORE persisting credentials/enabling sync so that
      # first-time connect with custom data on BOTH sides can safely ask the user first.
      with self._cfg_lock:
        changed_target = (self._repo != repo_full) or (self._path != file_path)
      existing_base = None if changed_target else self._load_base_state()
      if existing_base is None and interactive and mode == "auto":
        try:
          st_p, content_p, _sha_p, _etag_p, err_p = self._pull_file(token, repo_full, file_path, etag="")
        except Exception as exc:
          return {"ok": False, "error": f"Could not reach GitHub: {exc}"}
        if st_p not in (200, 404):
          return {"ok": False, "error": err_p or f"GitHub sync error (HTTP {st_p})"}
        if st_p == 200 and content_p.strip():
          try:
            parsed_p = json.loads(content_p)
          except Exception:
            parsed_p = {}
          remote_state_p = extract_persisted_state(parsed_p if isinstance(parsed_p, dict) else {})
          if remote_state_p:
            snap_p = self.store.snapshot()
            local_state_p = extract_persisted_state(snap_p.get("state") or {})
            if (
                canonical_json(local_state_p) != canonical_json(remote_state_p)
                and not is_pristine_local_state(local_state_p, factory_defaults)
            ):
              return {
                  "ok": True,
                  "action": "needs_choice",
                  "needsChoice": True,
                  "repo": repo_full,
                  "path": file_path,
                  "localSummary": summarize_state_brief(local_state_p, factory_defaults),
                  "remoteSummary": summarize_state_brief(remote_state_p, factory_defaults),
              }

      with self._cfg_lock:
        changed_target = (self._repo != repo_full) or (self._path != file_path)
        self._enabled = True
        self._token = token
        self._repo = repo_full
        self._path = file_path
        self._login = login or owner
        self._etag = ""
        if changed_target:
          self._sha = ""
          self._save_base_state(None)
        self._status = "ok"
        self._last_error = ""
        self._save_config_locked()

    self._start_bg_thread()
    return self.sync_now(reason="connect", initial_mode=mode, factory_defaults=factory_defaults)

  def sync_now(
      self,
      reason: str = "manual",
      *,
      initial_mode: str = "auto",
      factory_defaults: dict[str, Any] | None = None,
  ) -> dict[str, Any]:
    with self._cfg_lock:
      if not self._enabled or not self._token or not self._repo:
        return {"ok": False, "error": "GitHub Sync is not connected", "status": self._status_locked()}
      token = self._token
      repo_full = self._repo
      file_path = self._path
      cur_etag = self._etag

    mode = str(initial_mode or "auto").strip().lower()
    if mode not in ("auto", "pull", "merge", "push"):
      mode = "auto"

    with self._sync_lock:
      for attempt in range(2):
        snap = self.store.snapshot()
        local_state = extract_persisted_state(snap.get("state") or {})
        local_json = canonical_json(local_state)
        local_ms = int(snap.get("updatedMs") or 0)
        base_state = self._load_base_state()
        base_json = canonical_json(base_state) if base_state is not None else ""
        local_unchanged = bool(base_state is not None and local_json == base_json)

        use_etag = cur_etag if (attempt == 0 and reason == "poll" and local_unchanged and cur_etag) else ""
        try:
          st, content_str, remote_sha, new_etag, pull_err = self._pull_file(
              token, repo_full, file_path, etag=use_etag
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

        if st not in (200, 404):
          with self._cfg_lock:
            self._status = "auth_err" if st in (401, 403) else "err"
            self._last_error = pull_err or f"GitHub sync error (HTTP {st})"
            return {"ok": False, "error": self._last_error, "status": self._status_locked()}

        remote_raw: dict[str, Any] = {}
        if st == 200 and content_str.strip():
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
        final_sha = remote_sha
        final_etag = new_etag

        if st == 200 and remote_json == local_json:
          action = "noop"
          final_state = local_state
        elif st == 404 or not remote_state:
          ok_p, pushed_sha, err_p, p_code = self._push_file(
              token,
              repo_full,
              file_path,
              local_state,
              sha=remote_sha if st == 200 else "",
              message="Initialize user_state.json (Desktop)" if st == 404 else "Sync user_state.json (Desktop)",
          )
          if p_code == 409 and attempt == 0:
            cur_etag = ""
            continue
          if not ok_p:
            with self._cfg_lock:
              self._status = "auth_err" if p_code in (401, 403) else "err"
              self._last_error = err_p
              return {"ok": False, "error": err_p, "status": self._status_locked()}
          final_sha = pushed_sha
          final_etag = ""
          action = "created" if st == 404 else "pushed"
          final_state = local_state
        else:
          remote_unchanged = bool(base_state is not None and remote_json == base_json)
          if (base_state is None and mode == "push") or remote_unchanged:
            ok_p, pushed_sha, err_p, p_code = self._push_file(
                token, repo_full, file_path, local_state, sha=remote_sha
            )
            if p_code == 409 and attempt == 0:
              cur_etag = ""
              continue
            if not ok_p:
              with self._cfg_lock:
                self._status = "auth_err" if p_code in (401, 403) else "err"
                self._last_error = err_p
                return {"ok": False, "error": err_p, "status": self._status_locked()}
            final_sha = pushed_sha
            final_etag = ""
            action = "pushed"
            final_state = local_state
          elif (
              (base_state is None and mode == "pull")
              or local_unchanged
              or (base_state is None and mode == "auto" and is_pristine_local_state(local_state, factory_defaults))
          ):
            self.store.apply({"replace": remote_state})
            final_snap = self.store.snapshot()
            action = "pulled"
            final_state = remote_state
          else:
            merged = merge_synced_states(
                base_state,
                local_state,
                remote_state,
                local_ms,
                remote_ms,
                default_base=factory_defaults if base_state is None else None,
                force_prefer_remote=(base_state is None),
            )
            merged_json = canonical_json(merged)
            if merged_json != local_json:
              self.store.apply({"replace": merged})
              final_snap = self.store.snapshot()
            if merged_json != remote_json:
              ok_p, pushed_sha, err_p, p_code = self._push_file(
                  token, repo_full, file_path, merged, sha=remote_sha, message="Merge user_state.json (Desktop)"
              )
              if p_code == 409 and attempt == 0:
                cur_etag = ""
                continue
              if not ok_p:
                with self._cfg_lock:
                  self._status = "auth_err" if p_code in (401, 403) else "err"
                  self._last_error = err_p
                  return {"ok": False, "error": err_p, "status": self._status_locked()}
              final_sha = pushed_sha
              final_etag = ""
            action = "pulled" if merged_json == remote_json else "merged"
            final_state = merged

        self._save_base_state(final_state)
        with self._cfg_lock:
          self._sha = final_sha
          self._etag = final_etag
          self._status = "ok"
          self._last_error = ""
          self._last_sync_ms = int(time.time() * 1000)
          self._last_action = action
          self._save_config_locked()
          return {"ok": True, "action": action, "status": self._status_locked(), "snapshot": final_snap}

      with self._cfg_lock:
        self._status = "err"
        self._last_error = "Conflict while syncing with GitHub — retry Sync Now"
        return {"ok": False, "error": self._last_error, "status": self._status_locked()}

  def disconnect(self) -> dict[str, Any]:
    self._stop_bg_thread()
    with self._cfg_lock:
      self._enabled = False
      self._token = ""
      self._repo = ""
      self._path = DEFAULT_SYNC_PATH
      self._login = ""
      self._sha = ""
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
      if not self._enabled or not self._token or not self._repo:
        return {"ok": False, "error": "GitHub Sync is not connected"}
      return {
          "ok": True,
          "pairCode": build_github_pair_code(self._token, self._repo, self._path),
          "repo": self._repo,
          "path": self._path,
      }

  def notify_local_change(self) -> None:
    with self._cfg_lock:
      if not self._enabled or not self._token or not self._repo:
        return
      self._local_dirty = True
      self._dirty_since = time.monotonic()
    self._wake_ev.set()

  def _status_locked(self) -> dict[str, Any]:
    return {
        "ok": True,
        "enabled": self._enabled,
        "status": self._status,
        "repo": self._repo,
        "repoUrl": f"https://github.com/{self._repo}" if self._repo else "",
        "path": self._path,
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
