#!/usr/bin/env python3
"""Unit & integration test suite for the Python backend modules (py/)."""

import datetime as dt
import json
import os
import re
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from py import crypto_feeds, data_sync, guide_builder, indicators, io_utils, server, state_schema, sync_android_assets


class TestIoUtils(unittest.TestCase):
    def test_atomic_json_and_text_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            p_txt = Path(tmp) / "sub" / "hello.txt"
            io_utils.write_text_atomic(p_txt, "hello world\n")
            self.assertEqual(p_txt.read_text(encoding="utf-8"), "hello world\n")

            p_json = Path(tmp) / "state.json"
            payload = {"a": 1, "b": ["x", "y"]}
            io_utils.write_json_atomic(p_json, payload, mode=0o600)
            self.assertEqual(json.loads(p_json.read_text(encoding="utf-8")), payload)
            self.assertEqual(os.stat(p_json).st_mode & 0o777, 0o600)
            leftovers = [f for f in Path(tmp).rglob("*.tmp")]
            self.assertEqual(leftovers, [])


class TestStateSchemaParity(unittest.TestCase):
    def test_critical_keys_present(self):
        # C1 regression: tv.fixAnomalies & tv.tradeHistory must be persisted & accepted by server
        self.assertIn("tv.fixAnomalies", state_schema.PERSISTED_STATE_KEYS)
        self.assertIn("tv.tradeHistory", state_schema.PERSISTED_STATE_KEYS)
        self.assertTrue(
            set(state_schema.MERGEABLE_STATE_KEYS).issubset(
                set(state_schema.PERSISTED_STATE_KEYS)
            )
        )

    def test_built_html_matches_python_schema(self):
        html_path = ROOT / "market_charts.html"
        self.assertTrue(html_path.exists(), "market_charts.html must be built first")
        html = html_path.read_text(encoding="utf-8")
        for token in (
            "__CSS__",
            "__JS__",
            "__BODY__",
            "__PERSISTED_KEYS_JSON__",
            "__INDICES_JSON__",
            "__BENCHMARKS_JSON__",
            "__STOCKS_RAW__",
            "__HKCN_STOCKS_RAW__",
        ):
            self.assertNotIn(token, html, f"Unreplaced builder placeholder: {token}")

        self.assertIn('<script type="application/json" id="data-indices">', html)
        self.assertIn('<script type="text/plain" id="data-stocks">', html)
        self.assertIn('<canvas id="chart-overlay"', html)

        m = re.search(r"const SERVER_PERSISTED_KEYS = new Set\((\[[^\]]+\])\);", html)
        self.assertIsNotNone(m, "SERVER_PERSISTED_KEYS not found in market_charts.html")
        js_keys = json.loads(m.group(1))
        self.assertEqual(js_keys, list(state_schema.PERSISTED_STATE_KEYS))


class TestServerStateStore(unittest.TestCase):
    def test_http_state_roundtrip_and_merge(self):
        with tempfile.TemporaryDirectory() as tmp:
            state_file = Path(tmp) / "user_state.json"
            html_file = Path(tmp) / "market_charts.html"
            html_file.write_text(
                "<!doctype html><html><head><!--__SERVER_STATE__--></head><body>ok</body></html>",
                encoding="utf-8",
            )
            store = server.StateStore(state_file)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_file, store, verbose=False)
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                base = f"http://127.0.0.1:{port}"
                body = json.dumps({
                    "patch": {
                        "tv.fixAnomalies": False,
                        "tv.theme": "dark",
                        "tv.tradeHistory": {"trades": [{"id": "th_1", "sym": "AAPL"}]},
                        "tv.disallowedEvilKey": "nope",
                    },
                    "merge": {
                        "tv.drawings": {"BTC-USD": [{"id": "d1"}]},
                    },
                }).encode("utf-8")
                req = urllib.request.Request(
                    f"{base}/api/state",
                    data=body,
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    res = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(res.get("ok"))

                with urllib.request.urlopen(f"{base}/api/state", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    got = json.loads(resp.read().decode("utf-8"))
                st = got.get("state", {})
                self.assertIs(st.get("tv.fixAnomalies"), False)
                self.assertEqual(st.get("tv.theme"), "dark")
                self.assertEqual(st["tv.tradeHistory"]["trades"][0]["sym"], "AAPL")
                self.assertEqual(st["tv.drawings"]["BTC-USD"][0]["id"], "d1")
                self.assertNotIn("tv.disallowedEvilKey", st)

                # Verify disk persistence + 0600 permissions
                disk = json.loads(state_file.read_text(encoding="utf-8"))
                self.assertIs(disk["state"].get("tv.fixAnomalies"), False)
                self.assertEqual(disk["state"].get("tv.theme"), "dark")
                self.assertEqual(os.stat(state_file).st_mode & 0o777, 0o600)

                # Verify /api/volume rejects invalid symbol cleanly
                try:
                    urllib.request.urlopen(f"{base}/api/volume?symbol=BAD%20SYM!", timeout=5)
                    self.fail("Expected HTTP 400 on invalid /api/volume symbol")
                except urllib.error.HTTPError as exc:
                    self.assertEqual(exc.code, 400)

                # Verify HTML injection includes __SERVER_STATE__ & C1 keys
                with urllib.request.urlopen(f"{base}/market_charts.html", timeout=5) as resp:
                    page = resp.read().decode("utf-8")
                    self.assertIn("window.__SERVER_STATE__=", page)
                    self.assertIn("tv.fixAnomalies", page)
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_synced_state_file_option_c_retarget_and_transient_safety(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            default_state = root / "user_state.json"
            sync_dir = root / "synced_drive"
            sync_dir.mkdir()
            synced_file = sync_dir / "user_state.json"
            cfg_file = root / "state_file_cfg.json"
            html_file = root / "market_charts.html"
            html_file.write_text(
                "<!doctype html><html><head><!--__SERVER_STATE__--></head><body>ok</body></html>",
                encoding="utf-8",
            )

            # Seed synced file as if created by Android (via Syncthing / Google Drive)
            synced_file.write_text(json.dumps({
                "version": 1,
                "updatedMs": 1798500000000,
                "state": {
                    "tv.theme": "dark",
                    "tv.scaleMode": "linear",
                    "tv.drawings": {"BTC-USD": [{"id": "from_android", "type": "hline", "p1": {"ts": 1700000000, "price": 50000}}]},
                },
            }), encoding="utf-8")

            store = server.StateStore(default_state, default_path=default_state)
            httpd = server.MarketChartsServer(
                ("127.0.0.1", 0),
                html_file,
                store,
                verbose=False,
                state_config_path=cfg_file,
            )
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                base = f"http://127.0.0.1:{port}"
                # 1) Retarget server live to synced_file (mode=link) -> loads Android state & persists config
                req = urllib.request.Request(
                    f"{base}/api/state-file",
                    data=json.dumps({"action": "set", "path": str(synced_file), "mode": "link"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    res = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(res.get("ok"))
                self.assertTrue(res.get("isCustom"))
                self.assertEqual(res.get("loadedCount"), 3)
                self.assertEqual(res["snapshot"]["state"].get("tv.theme"), "dark")
                self.assertEqual(server.load_configured_state_file(cfg_file), synced_file.resolve())
                # Verify market_data_cache.sqlite is NEVER placed inside synced_dir!
                self.assertFalse((sync_dir / "market_data_cache.sqlite").exists())

                # 2) Simulate mid-write transient corrupt/empty file from Syncthing/Drive -> must NOT quarantine or wipe state!
                synced_file.write_text("{truncated_json", encoding="utf-8")
                with urllib.request.urlopen(f"{base}/api/state", timeout=5) as resp:
                    snap_mid = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(snap_mid["state"].get("tv.theme"), "dark")
                self.assertEqual(list(sync_dir.glob("*.corrupt.*")), [])

                # 3) External sync completes with a new edit from Android -> server detects & serves updated state!
                synced_file.write_text(json.dumps({
                    "version": 1,
                    "updatedMs": 1798500060000,
                    "state": {
                        "tv.theme": "light",
                        "tv.scaleMode": "log",
                        "tv.drawings": {"BTC-USD": [{"id": "from_android", "type": "hline"}, {"id": "from_android_2", "type": "vline"}]},
                    },
                }), encoding="utf-8")
                with urllib.request.urlopen(f"{base}/api/state", timeout=5) as resp:
                    snap_after = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(snap_after["state"].get("tv.theme"), "light")
                self.assertEqual(len(snap_after["state"]["tv.drawings"]["BTC-USD"]), 2)

                # 4) Reject invalid JSON file on retarget without corrupting active store.path
                bad_file = sync_dir / "broken.json"
                bad_file.write_text("NOT JSON", encoding="utf-8")
                req_bad = urllib.request.Request(
                    f"{base}/api/state-file",
                    data=json.dumps({"action": "set", "path": str(bad_file), "mode": "link"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                try:
                    urllib.request.urlopen(req_bad, timeout=5)
                    self.fail("Expected HTTP 400 on invalid JSON retarget")
                except urllib.error.HTTPError as exc:
                    self.assertEqual(exc.code, 400)
                with urllib.request.urlopen(f"{base}/api/state-file", timeout=5) as resp:
                    info = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(Path(info["path"]).resolve(), synced_file.resolve())

                # 5) Reset back to default clears saved config
                req_rst = urllib.request.Request(
                    f"{base}/api/state-file",
                    data=json.dumps({"action": "reset"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_rst, timeout=5) as resp:
                    rst = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(rst.get("ok"))
                self.assertFalse(rst.get("isCustom"))
                self.assertIsNone(server.load_configured_state_file(cfg_file))
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_lan_sync_option_b_auth_state_roundtrip_and_isolation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state_file = root / "user_state.json"
            lan_cfg = root / "lan_sync.json"
            html_file = root / "market_charts.html"
            html_file.write_text(
                "<!doctype html><html><head><!--__SERVER_STATE__--></head><body>ok</body></html>",
                encoding="utf-8",
            )
            store = server.StateStore(state_file, default_path=state_file)
            store.apply({"patch": {"tv.theme": "dark", "tv.scaleMode": "log"}})
            httpd = server.MarketChartsServer(
                ("127.0.0.1", 0),
                html_file,
                store,
                verbose=False,
                lan_sync_config_path=lan_cfg,
                lan_sync_bind_host="127.0.0.1",
                lan_sync_auto_start=False,
            )
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                base = f"http://127.0.0.1:{port}"
                # 1) OFF by default
                with urllib.request.urlopen(f"{base}/api/lan-sync", timeout=5) as resp:
                    st0 = json.loads(resp.read().decode("utf-8"))
                self.assertFalse(st0["enabled"])
                self.assertFalse(st0["running"])

                # 2) Enable LAN sync via loopback API (ephemeral port=0) -> starts listener & creates token
                req_en = urllib.request.Request(
                    f"{base}/api/lan-sync",
                    data=json.dumps({"action": "enable", "port": 0}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_en, timeout=5) as resp:
                    st1 = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(st1["enabled"] and st1["running"])
                self.assertGreater(st1["port"], 0)
                token = st1["token"]
                self.assertGreaterEqual(len(token), 24)
                self.assertTrue(st1["pairCode"].startswith("mtg-sync://pair?"))
                self.assertEqual(os.stat(lan_cfg).st_mode & 0o777, 0o600)
                lan_base = f"http://127.0.0.1:{st1['port']}"

                # 3) Unauthenticated / wrong-token requests must be rejected with 401
                for hdrs in ({}, {"Authorization": "Bearer wrong-token-123"}):
                    try:
                        urllib.request.urlopen(urllib.request.Request(f"{lan_base}/sync/state", headers=hdrs), timeout=5)
                        self.fail("Expected 401 Unauthorized on LAN sync without valid token")
                    except urllib.error.HTTPError as exc:
                        self.assertEqual(exc.code, 401)

                # 4) Non-sync paths (HTML / market candles) must NEVER be exposed on LAN listener
                auth_hdr = {"Authorization": f"Bearer {token}"}
                for blocked_path in ("/market_charts.html", "/api/candles", "/api/state-file"):
                    try:
                        urllib.request.urlopen(urllib.request.Request(f"{lan_base}{blocked_path}", headers=auth_hdr), timeout=5)
                        self.fail(f"Expected 404 on {blocked_path} over LAN sync listener")
                    except urllib.error.HTTPError as exc:
                        self.assertEqual(exc.code, 404)

                # 5) Authenticated ping, pull, 304 conditional pull, and push -> visible on Desktop loopback /api/state!
                with urllib.request.urlopen(urllib.request.Request(f"{lan_base}/sync/ping", headers=auth_hdr), timeout=5) as resp:
                    ping = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(ping["ok"])
                with urllib.request.urlopen(urllib.request.Request(f"{lan_base}/sync/state", headers=auth_hdr), timeout=5) as resp:
                    pulled = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(pulled["state"].get("tv.theme"), "dark")
                rev1 = pulled["rev"]
                try:
                    urllib.request.urlopen(urllib.request.Request(f"{lan_base}/sync/state?since={rev1}", headers=auth_hdr), timeout=5)
                    self.fail("Expected 304 Not Modified")
                except urllib.error.HTTPError as exc:
                    self.assertEqual(exc.code, 304)

                # Push edit from Android over LAN -> Desktop loopback /api/state sees it immediately
                req_push = urllib.request.Request(
                    f"{lan_base}/sync/state",
                    data=json.dumps({"patch": {"tv.theme": "light", "tv.drawings": {"US:AAPL": [{"id": "lan_d1"}]}}}).encode("utf-8"),
                    headers={**auth_hdr, "Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_push, timeout=5) as resp:
                    pushed = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(pushed["ok"] and pushed["changed"])
                with urllib.request.urlopen(f"{base}/api/state", timeout=5) as resp:
                    desk_snap = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(desk_snap["state"].get("tv.theme"), "light")
                self.assertEqual(desk_snap["state"]["tv.drawings"]["US:AAPL"][0]["id"], "lan_d1")

                # 6) Rotate token -> old token fails (401), new token succeeds (200)
                req_rot = urllib.request.Request(
                    f"{base}/api/lan-sync",
                    data=json.dumps({"action": "rotate_token"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_rot, timeout=5) as resp:
                    st2 = json.loads(resp.read().decode("utf-8"))
                new_tok = st2["token"]
                self.assertNotEqual(new_tok, token)
                try:
                    urllib.request.urlopen(urllib.request.Request(f"{lan_base}/sync/ping", headers=auth_hdr), timeout=5)
                    self.fail("Old token should fail after rotate_token")
                except urllib.error.HTTPError as exc:
                    self.assertEqual(exc.code, 401)
                with urllib.request.urlopen(urllib.request.Request(f"{lan_base}/sync/ping", headers={"Authorization": f"Bearer {new_tok}"}), timeout=5) as resp:
                    self.assertEqual(resp.status, 200)

                # 7) Disable LAN sync -> stops listener cleanly
                req_dis = urllib.request.Request(
                    f"{base}/api/lan-sync",
                    data=json.dumps({"action": "disable"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_dis, timeout=5) as resp:
                    st3 = json.loads(resp.read().decode("utf-8"))
                self.assertFalse(st3["enabled"])
                self.assertFalse(st3["running"])
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_github_repo_sync_option_a_repo_pat_3way_merge_etag_and_conflict(self):
        import base64
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from py import github_sync

        VALID_TOK = "ghp_test_token_0123456789abcdef"
        FG_TOK = "github_pat_finegrained_0123456789abcdef"
        mock_state = {
            "repos": {},  # "owner/repo": {"private": bool, "files": {path: {"content": str, "sha": str, "etag": str}}}
            "seq": 1,
            "force_large_blob": False,
            "force_one_conflict": False,
            "not_modified_hits": 0,
            "blob_hits": 0,
            "conflict_hits": 0,
        }

        class MockGitHubRepoHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def _tok(self):
                auth = (self.headers.get("Authorization") or "").strip()
                return auth[7:].strip() if auth.startswith("Bearer ") else ""

            def _auth_ok(self):
                return self._tok() in (VALID_TOK, FG_TOK)

            def _send_json(self, code, obj, extra_hdrs=None):
                data = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                if extra_hdrs:
                    for k, v in extra_hdrs.items():
                        self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def _read_json(self):
                n = int(self.headers.get("Content-Length") or "0")
                return json.loads(self.rfile.read(n).decode("utf-8")) if n > 0 else {}

            def do_GET(self):
                if not self._auth_ok():
                    self._send_json(401, {"message": "Bad credentials"})
                    return
                path = self.path.split("?", 1)[0]
                if path == "/user":
                    if self._tok() == FG_TOK:
                        self._send_json(403, {"message": "Resource not accessible by personal access token"})
                        return
                    self._send_json(200, {"login": "octotest"})
                    return
                parts = [p for p in path.split("/") if p]
                # GET /repos/{owner}/{repo}
                if len(parts) == 3 and parts[0] == "repos":
                    rf = f"{parts[1]}/{parts[2]}"
                    if rf not in mock_state["repos"]:
                        self._send_json(404, {"message": "Not Found"})
                        return
                    self._send_json(200, {"full_name": rf, "private": mock_state["repos"][rf]["private"]})
                    return
                # GET /repos/{owner}/{repo}/contents/{file_path}
                if len(parts) >= 5 and parts[0] == "repos" and parts[3] == "contents":
                    rf = f"{parts[1]}/{parts[2]}"
                    fp = "/".join(parts[4:])
                    repo_obj = mock_state["repos"].get(rf)
                    if not repo_obj or fp not in repo_obj["files"]:
                        self._send_json(404, {"message": "Not Found"})
                        return
                    f = repo_obj["files"][fp]
                    inm = (self.headers.get("If-None-Match") or "").strip()
                    if inm and inm == f["etag"]:
                        mock_state["not_modified_hits"] += 1
                        self.send_response(304)
                        self.send_header("ETag", f["etag"])
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    b64 = base64.b64encode(f["content"].encode("utf-8")).decode("ascii")
                    if mock_state["force_large_blob"]:
                        self._send_json(
                            200,
                            {"path": fp, "sha": f["sha"], "size": len(f["content"]), "encoding": "none", "content": ""},
                            {"ETag": f["etag"]},
                        )
                    else:
                        self._send_json(
                            200,
                            {"path": fp, "sha": f["sha"], "size": len(f["content"]), "encoding": "base64", "content": b64},
                            {"ETag": f["etag"]},
                        )
                    return
                # GET /repos/{owner}/{repo}/git/blobs/{sha}
                if len(parts) == 6 and parts[0] == "repos" and parts[3] == "git" and parts[4] == "blobs":
                    rf = f"{parts[1]}/{parts[2]}"
                    sha = parts[5]
                    repo_obj = mock_state["repos"].get(rf)
                    if repo_obj:
                        for f in repo_obj["files"].values():
                            if f["sha"] == sha:
                                mock_state["blob_hits"] += 1
                                b64 = base64.b64encode(f["content"].encode("utf-8")).decode("ascii")
                                self._send_json(200, {"sha": sha, "encoding": "base64", "content": b64})
                                return
                    self._send_json(404, {"message": "Not Found"})
                    return
                self._send_json(404, {"message": "Not Found"})

            def do_POST(self):
                if not self._auth_ok():
                    self._send_json(401, {"message": "Bad credentials"})
                    return
                if self.path.split("?", 1)[0] == "/user/repos":
                    if self._tok() == FG_TOK:
                        self._send_json(403, {"message": "Forbidden"})
                        return
                    body = self._read_json()
                    rname = str(body.get("name") or "").strip()
                    rf = f"octotest/{rname}"
                    mock_state["repos"][rf] = {"private": bool(body.get("private", False)), "files": {}}
                    self._send_json(201, {"full_name": rf, "private": mock_state["repos"][rf]["private"]})
                    return
                self._send_json(404, {"message": "Not Found"})

            def do_PUT(self):
                if not self._auth_ok():
                    self._send_json(401, {"message": "Bad credentials"})
                    return
                path = self.path.split("?", 1)[0]
                parts = [p for p in path.split("/") if p]
                if len(parts) >= 5 and parts[0] == "repos" and parts[3] == "contents":
                    rf = f"{parts[1]}/{parts[2]}"
                    fp = "/".join(parts[4:])
                    repo_obj = mock_state["repos"].get(rf)
                    if not repo_obj:
                        self._send_json(404, {"message": "Not Found"})
                        return
                    body = self._read_json()
                    if mock_state["force_one_conflict"]:
                        mock_state["force_one_conflict"] = False
                        mock_state["conflict_hits"] += 1
                        self._send_json(409, {"message": "sha does not match"})
                        return
                    cur = repo_obj["files"].get(fp)
                    req_sha = str(body.get("sha") or "").strip()
                    if cur is not None and req_sha != cur["sha"]:
                        self._send_json(409, {"message": "sha mismatch"})
                        return
                    txt = base64.b64decode(str(body.get("content") or "").encode("ascii")).decode("utf-8")
                    new_sha = f"sha_{mock_state['seq']:06x}"
                    new_etag = f'"v{mock_state["seq"]}"'
                    mock_state["seq"] += 1
                    repo_obj["files"][fp] = {"content": txt, "sha": new_sha, "etag": new_etag}
                    self._send_json(200 if cur else 201, {"content": {"path": fp, "sha": new_sha}})
                    return
                self._send_json(404, {"message": "Not Found"})

        gh_srv = ThreadingHTTPServer(("127.0.0.1", 0), MockGitHubRepoHandler)
        gh_port = gh_srv.server_address[1]
        gh_base = f"http://127.0.0.1:{gh_port}"
        gh_thread = threading.Thread(target=gh_srv.serve_forever, daemon=True)
        gh_thread.start()

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state_file = root / "user_state.json"
            gh_cfg = root / "github_sync.json"
            lan_cfg = root / "lan_sync.json"
            html_file = root / "market_charts.html"
            html_file.write_text(
                "<!doctype html><html><head><!--__SERVER_STATE__--></head><body>ok</body></html>",
                encoding="utf-8",
            )
            store = server.StateStore(state_file, default_path=state_file)
            store.apply({"patch": {"tv.theme": "dark", "tv.drawings": {"BTC-USD": [{"id": "d_init"}]}}})
            httpd = server.MarketChartsServer(
                ("127.0.0.1", 0),
                html_file,
                store,
                verbose=False,
                lan_sync_config_path=lan_cfg,
                lan_sync_bind_host="127.0.0.1",
                lan_sync_auto_start=False,
                github_sync_config_path=gh_cfg,
                github_sync_api_base=gh_base,
                github_sync_auto_start=False,
            )
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                base = f"http://127.0.0.1:{port}"
                # 1) Default OFF, zero secrets exposed
                with urllib.request.urlopen(f"{base}/api/github-sync", timeout=5) as resp:
                    st0 = json.loads(resp.read().decode("utf-8"))
                self.assertFalse(st0["enabled"])
                self.assertNotIn("token", st0)

                # 2) Missing repo or invalid PAT rejected
                for bad_body in (
                    {"action": "connect", "token": VALID_TOK, "repo": ""},
                    {"action": "connect", "token": "ghp_wrong_token_000000000", "repo": "octotest/sync-repo"},
                ):
                    req_bad = urllib.request.Request(
                        f"{base}/api/github-sync",
                        data=json.dumps(bad_body).encode("utf-8"),
                        headers={"Content-Type": "application/json", "Origin": base},
                        method="POST",
                    )
                    try:
                        urllib.request.urlopen(req_bad, timeout=5)
                        self.fail(f"Expected 400 for {bad_body}")
                    except urllib.error.HTTPError as exc:
                        self.assertEqual(exc.code, 400)

                # 3) Connect with bare repo name + PAT -> resolves octotest/mytradinggears-sync, auto-creates PRIVATE repo & seeds user_state.json
                req_conn = urllib.request.Request(
                    f"{base}/api/github-sync",
                    data=json.dumps({"action": "connect", "token": VALID_TOK, "repo": "mytradinggears-sync"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_conn, timeout=5) as resp:
                    res1 = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(res1["ok"])
                self.assertEqual(res1["action"], "created")
                self.assertEqual(res1["status"]["repo"], "octotest/mytradinggears-sync")
                self.assertNotIn("token", res1["status"])
                self.assertNotIn(VALID_TOK, json.dumps(res1))
                self.assertTrue(mock_state["repos"]["octotest/mytradinggears-sync"]["private"])
                self.assertEqual(os.stat(gh_cfg).st_mode & 0o777, 0o600)

                # 4) Pair code returns mtg-gh://pair?token=...&repo=...
                req_pair = urllib.request.Request(
                    f"{base}/api/github-sync",
                    data=json.dumps({"action": "pair_code"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_pair, timeout=5) as resp:
                    pair_res = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(pair_res["ok"])
                self.assertTrue(pair_res["pairCode"].startswith("mtg-gh://pair?"))
                self.assertIn("octotest%2Fmytradinggears-sync", pair_res["pairCode"])

                # 5) First poll captures ETag, second poll hits 304 Not Modified (0 rate-limit cost)
                p1 = httpd.github_sync.sync_now(reason="poll")
                self.assertTrue(p1["ok"])
                p2 = httpd.github_sync.sync_now(reason="poll")
                self.assertTrue(p2["ok"])
                self.assertEqual(p2["action"], "not_modified")
                self.assertGreaterEqual(mock_state["not_modified_hits"], 1)

                # 6) Concurrent offline edits + >1MB Git Blob fallback + 409 Conflict retry -> 3-way merge preserves BOTH!
                repo_files = mock_state["repos"]["octotest/mytradinggears-sync"]["files"]
                cur_obj = json.loads(repo_files["user_state.json"]["content"])
                cur_obj["updatedMs"] = int(time.time() * 1000) + 2000
                cur_obj["state"]["tv.drawings"]["BTC-USD"].append({"id": "d_android"})
                repo_files["user_state.json"]["content"] = json.dumps(cur_obj)
                repo_files["user_state.json"]["sha"] = "sha_android_edit"
                repo_files["user_state.json"]["etag"] = '"v_android"'
                store.apply({"patch": {"tv.drawings": {"BTC-USD": [{"id": "d_init"}, {"id": "d_desktop"}]}}})

                mock_state["force_large_blob"] = True
                mock_state["force_one_conflict"] = True
                req_sync = urllib.request.Request(
                    f"{base}/api/github-sync",
                    data=json.dumps({"action": "sync_now"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_sync, timeout=5) as resp:
                    sync_res = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(sync_res["ok"])
                self.assertEqual(sync_res["action"], "merged")
                self.assertGreaterEqual(mock_state["blob_hits"], 1)
                self.assertEqual(mock_state["conflict_hits"], 1)
                desk_ids = {d["id"] for d in store.snapshot()["state"]["tv.drawings"]["BTC-USD"]}
                repo_ids = {
                    d["id"]
                    for d in json.loads(repo_files["user_state.json"]["content"])["state"]["tv.drawings"]["BTC-USD"]
                }
                self.assertEqual(desk_ids, {"d_init", "d_desktop", "d_android"})
                self.assertEqual(repo_ids, {"d_init", "d_desktop", "d_android"})

                # 7) Fine-grained PAT (GET /user -> 403) + explicit owner/repo on a second device pulls merged drawings cleanly!
                mock_state["force_large_blob"] = False
                store2 = server.StateStore(root / "device2_state.json", default_path=root / "device2_state.json")
                mgr2 = github_sync.GitHubSyncManager(
                    store2,
                    config_path=root / "device2_gh.json",
                    api_base=gh_base,
                    auto_start=False,
                )
                try:
                    c2 = mgr2.connect(FG_TOK, "octotest/mytradinggears-sync")
                    self.assertTrue(c2["ok"])
                    self.assertEqual(c2["status"]["repo"], "octotest/mytradinggears-sync")
                    d2_ids = {d["id"] for d in store2.snapshot()["state"]["tv.drawings"]["BTC-USD"]}
                    self.assertEqual(d2_ids, {"d_init", "d_desktop", "d_android"})
                finally:
                    mgr2.stop()

                # 8) Disconnect removes config cleanly
                req_disc = urllib.request.Request(
                    f"{base}/api/github-sync",
                    data=json.dumps({"action": "disconnect"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with urllib.request.urlopen(req_disc, timeout=5) as resp:
                    disc_res = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(disc_res["ok"])
                self.assertFalse(disc_res["status"]["enabled"])
                self.assertFalse(gh_cfg.exists())
            finally:
                httpd.shutdown()
                httpd.server_close()
                gh_srv.shutdown()
                gh_srv.server_close()

    def test_github_sync_fresh_install_defaults_first_connect_choice_and_watchlist_merge(self):
        import base64
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from py import github_sync

        VALID_TOK = "ghp_fresh_sync_tok_0123456789abcdef"
        default_wls = {
            "activeId": "wl_default",
            "seeded": ["wl_crypto", "wl_stock_indices", "wl_commodities"],
            "lists": [
                {"id": "wl_default", "name": "Watchlist", "items": ["BTC-USD", "ETH-USD", "SOL-USD", "DOGE-USD", "US:AAPL"]},
                {"id": "wl_crypto", "name": "Crypto", "items": ["BTC-USD", "ETH-USD"]},
                {"id": "wl_stock_indices", "name": "Stock Indices", "items": [".SPX", ".NDX"]},
                {"id": "wl_commodities", "name": "Commodities", "items": ["FUT:GC1!"]},
            ],
        }
        factory_defaults = {
            "tv.watchlists": default_wls,
            "tv.theme": "system",
            "tv.lang": "en",
            "tv.scaleMode": "log",
            "tv.fixAnomalies": True,
        }
        # Desktop customized watchlists: deleted SOL-USD, DOGE-USD, US:AAPL; reordered NVDA & MSFT above BTC;
        # deleted entire built-in Commodities & Stock Indices lists!
        desktop_state = {
            "tv.watchlists": {
                "activeId": "wl_default",
                "seeded": ["wl_crypto", "wl_stock_indices", "wl_commodities"],
                "lists": [
                    {"id": "wl_default", "name": "Watchlist", "items": ["US:NVDA", "US:MSFT", "BTC-USD"]},
                    {"id": "wl_crypto", "name": "Crypto", "items": ["BTC-USD"]},
                ],
            },
            "tv.theme": "dark",
            "tv.drawings": {"BTC-USD": [{"id": "d_desk_only", "type": "hline"}]},
        }
        desktop_payload_str = json.dumps(
            {"version": 1, "updatedMs": int(time.time() * 1000) - 60000, "state": desktop_state},
            sort_keys=True,
        )
        mock_repo = {
            "content": desktop_payload_str,
            "sha": "sha_desk_001",
            "etag": '"v_desk_001"',
            "puts": 0,
            "seq": 2,
        }

        class MockFreshGhHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def _send(self, code, obj, hdrs=None):
                data = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                if hdrs:
                    for k, v in hdrs.items():
                        self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                p = self.path.split("?", 1)[0]
                if p == "/user":
                    self._send(200, {"login": "octo"})
                elif p == "/repos/octo/sync":
                    self._send(200, {"full_name": "octo/sync", "private": True})
                elif p == "/repos/octo/sync/contents/user_state.json":
                    b64 = base64.b64encode(mock_repo["content"].encode("utf-8")).decode("ascii")
                    self._send(
                        200,
                        {"path": "user_state.json", "sha": mock_repo["sha"], "size": len(mock_repo["content"]), "encoding": "base64", "content": b64},
                        {"ETag": mock_repo["etag"]},
                    )
                else:
                    self._send(404, {"message": "Not Found"})

            def do_PUT(self):
                n = int(self.headers.get("Content-Length") or "0")
                body = json.loads(self.rfile.read(n).decode("utf-8")) if n > 0 else {}
                mock_repo["puts"] += 1
                mock_repo["content"] = base64.b64decode(str(body.get("content") or "").encode("ascii")).decode("utf-8")
                mock_repo["sha"] = f"sha_put_{mock_repo['seq']}"
                mock_repo["etag"] = f'"v_{mock_repo["seq"]}"'
                mock_repo["seq"] += 1
                self._send(200, {"content": {"path": "user_state.json", "sha": mock_repo["sha"]}})

        gh_srv = ThreadingHTTPServer(("127.0.0.1", 0), MockFreshGhHandler)
        gh_base = f"http://127.0.0.1:{gh_srv.server_address[1]}"
        threading.Thread(target=gh_srv.serve_forever, daemon=True).start()

        try:
            # 1) Pure unit tests for 3-way merge: seeded stays array, reorder preserved, factory-default baseline never resurrects defaults
            m_reord = github_sync.merge_synced_states(
                {"tv.watchlists": {"activeId": "w1", "seeded": ["wl_crypto"], "lists": [{"id": "w1", "name": "Main", "items": ["A", "B", "C"]}]}},
                {"tv.watchlists": {"activeId": "w1", "seeded": True, "lists": [{"id": "w1", "name": "Main", "items": ["A", "B", "C", "D"]}]}},
                {"tv.watchlists": {"activeId": "w1", "seeded": ["wl_crypto", "wl_commodities"], "lists": [{"id": "w1", "name": "Main", "items": ["C", "B", "A"]}]}},
                local_ms=999999,
                remote_ms=100,
            )
            self.assertEqual(m_reord["tv.watchlists"]["lists"][0]["items"], ["C", "B", "A", "D"])
            self.assertIsInstance(m_reord["tv.watchlists"]["seeded"], list)
            self.assertIn("wl_commodities", m_reord["tv.watchlists"]["seeded"])

            # Factory-default baseline merge when local has default watchlists + 1 newly added ticker US:TSLA
            local_plus_tsla = json.loads(json.dumps(default_wls))
            local_plus_tsla["lists"][0]["items"].append("US:TSLA")
            m_def = github_sync.merge_synced_states(
                None,
                {"tv.watchlists": local_plus_tsla, "tv.theme": "system"},
                desktop_state,
                local_ms=0,
                remote_ms=1000,
                default_base=factory_defaults,
                force_prefer_remote=True,
            )
            self.assertEqual(m_def["tv.watchlists"]["lists"][0]["items"], ["US:NVDA", "US:MSFT", "BTC-USD", "US:TSLA"])
            self.assertEqual([x["id"] for x in m_def["tv.watchlists"]["lists"]], ["wl_default", "wl_crypto"])
            self.assertEqual(m_def["tv.theme"], "dark")
            self.assertIsInstance(m_def["tv.watchlists"]["seeded"], list)

            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                # 2) Pristine fresh install (even if factory defaults were saved locally) -> auto-pulls cleanly with 0 PUTs!
                st_fresh = server.StateStore(root / "fresh.json", default_path=root / "fresh.json")
                st_fresh.apply({"replace": {"tv.watchlists": default_wls, "tv.theme": "system", "tv.sidePanel": {"open": True, "tab": "wl"}}})
                mgr_fresh = github_sync.GitHubSyncManager(st_fresh, config_path=root / "fresh_gh.json", api_base=gh_base, auto_start=False)
                try:
                    r_fresh = mgr_fresh.connect(VALID_TOK, "octo/sync", interactive=True, factory_defaults=factory_defaults)
                    self.assertTrue(r_fresh["ok"])
                    self.assertEqual(r_fresh["action"], "pulled")
                    self.assertEqual(mock_repo["puts"], 0)
                    self.assertEqual(mock_repo["content"], desktop_payload_str)
                    got_wl = st_fresh.snapshot()["state"]["tv.watchlists"]
                    self.assertEqual(got_wl["lists"][0]["items"], ["US:NVDA", "US:MSFT", "BTC-USD"])
                    self.assertEqual([x["id"] for x in got_wl["lists"]], ["wl_default", "wl_crypto"])
                    self.assertNotIn("tv.sidePanel", st_fresh.snapshot()["state"])
                finally:
                    mgr_fresh.stop()

                # 3) Device with genuine custom data -> interactive connect pauses for explicit user choice (0 PUTs, not enabled yet!)
                st_cust = server.StateStore(root / "cust.json", default_path=root / "cust.json")
                st_cust.apply({"replace": {"tv.watchlists": default_wls, "tv.drawings": {"ETH-USD": [{"id": "d_local_pre", "type": "hline"}]}}})
                gh_cust_cfg = root / "cust_gh.json"
                mgr_cust = github_sync.GitHubSyncManager(st_cust, config_path=gh_cust_cfg, api_base=gh_base, auto_start=False)
                try:
                    r_choice = mgr_cust.connect(VALID_TOK, "octo/sync", interactive=True, factory_defaults=factory_defaults)
                    self.assertTrue(r_choice["ok"])
                    self.assertTrue(r_choice.get("needsChoice"))
                    self.assertEqual(r_choice["action"], "needs_choice")
                    self.assertEqual(mock_repo["puts"], 0)
                    self.assertFalse(mgr_cust.status()["enabled"])
                    self.assertFalse(gh_cust_cfg.exists())

                    # Choosing 'pull' replaces local cleanly with 0 PUTs to GitHub
                    r_pull = mgr_cust.connect(VALID_TOK, "octo/sync", initial_mode="pull", interactive=False, factory_defaults=factory_defaults)
                    self.assertTrue(r_pull["ok"])
                    self.assertEqual(r_pull["action"], "pulled")
                    self.assertEqual(mock_repo["puts"], 0)
                    self.assertEqual(st_cust.snapshot()["state"]["tv.watchlists"]["lists"][0]["items"], ["US:NVDA", "US:MSFT", "BTC-USD"])
                    self.assertNotIn("ETH-USD", st_cust.snapshot()["state"].get("tv.drawings", {}))
                finally:
                    mgr_cust.stop()

                # 4) Choosing 'merge' keeps Desktop watchlist order/deletions intact while merging only real local drawings!
                st_m = server.StateStore(root / "merge.json", default_path=root / "merge.json")
                st_m.apply({"replace": {"tv.watchlists": default_wls, "tv.drawings": {"ETH-USD": [{"id": "d_local_pre", "type": "hline"}]}}})
                mgr_m = github_sync.GitHubSyncManager(st_m, config_path=root / "merge_gh.json", api_base=gh_base, auto_start=False)
                try:
                    r_m = mgr_m.connect(VALID_TOK, "octo/sync", initial_mode="merge", interactive=False, factory_defaults=factory_defaults)
                    self.assertTrue(r_m["ok"])
                    self.assertEqual(r_m["action"], "merged")
                    self.assertEqual(mock_repo["puts"], 1)
                    merged_repo_state = json.loads(mock_repo["content"])["state"]
                    self.assertEqual(merged_repo_state["tv.watchlists"]["lists"][0]["items"], ["US:NVDA", "US:MSFT", "BTC-USD"])
                    self.assertEqual([x["id"] for x in merged_repo_state["tv.watchlists"]["lists"]], ["wl_default", "wl_crypto"])
                    self.assertIsInstance(merged_repo_state["tv.watchlists"]["seeded"], list)
                    self.assertEqual(set(merged_repo_state["tv.drawings"].keys()), {"BTC-USD", "ETH-USD"})
                finally:
                    mgr_m.stop()
        finally:
            gh_srv.shutdown()
            gh_srv.server_close()


class TestIndicators(unittest.TestCase):
    def test_sma_and_macd_basic(self):
        vals = [10.0 + i for i in range(40)]
        s5 = indicators.sma(vals, 5)
        self.assertIsNone(s5[3])
        self.assertAlmostEqual(s5[4], 12.0)
        self.assertAlmostEqual(s5[-1], 47.0)

        m, sig, hist = indicators.compute_macd(vals, 12, 26, 9)
        self.assertIsNone(m[24])
        self.assertIsNotNone(m[25])
        self.assertIsNone(sig[32])
        self.assertIsNotNone(sig[33])
        self.assertAlmostEqual(hist[33], m[33] - sig[33])

    def test_weekly_macd_forming_sunday_bar_h4_and_calendar_hold_days_l6(self):
        start = dt.date(2024, 1, 1)  # Monday
        rows = []
        # 42 weeks = 294 days ending on 2024-10-20 (Sunday)
        for d_off in range(42 * 7):
            d = start + dt.timedelta(days=d_off)
            w_idx = d_off // 7
            px = 100.0 - w_idx * 1.2 if w_idx < 30 else 64.0 + (w_idx - 30) * 5.0
            rows.append((d, px, px * 1.01, px * 0.99, px, 1000.0))

        last_sun = rows[-1][0]
        self.assertEqual(last_sun.weekday(), 6)  # Sunday

        dates = [r[0] for r in rows]
        closes = [r[4] for r in rows]
        # When today == last_sun, the final Sunday candle is FORMING -> must use previous week (cw = w - 1)
        wl_form, ws_form, wd_form = indicators.compute_completed_weekly_macd(
            dates, closes, today=last_sun
        )
        # When today > last_sun, the final Sunday candle is COMPLETED -> uses current week (cw = w)
        wl_done, ws_done, wd_done = indicators.compute_completed_weekly_macd(
            dates, closes, today=last_sun + dt.timedelta(days=1)
        )
        self.assertEqual(wd_form[-1], last_sun - dt.timedelta(days=7))
        self.assertEqual(wd_done[-1], last_sun)
        self.assertNotEqual(wl_form[-1], wl_done[-1])

        # Verify L6 calendar hold days in evaluate_strategy (even with gaps in dates)
        sparse_rows = [r for idx, r in enumerate(rows) if idx % 2 == 0]  # 2-day gaps
        ind = indicators.compute_all_indicators(sparse_rows, today=last_sun + dt.timedelta(days=1))
        _, events = indicators.evaluate_strategy(ind, "hybrid")
        for ev_idx in range(1, len(events)):
            ev = events[ev_idx]
            prev = events[ev_idx - 1]
            if ev["prev_hold_days"] is not None:
                d0 = dt.date.fromisoformat(prev["date"])
                d1 = dt.date.fromisoformat(ev["date"])
                self.assertEqual(ev["prev_hold_days"], (d1 - d0).days)


class TestCryptoFeedsStaleRuns(unittest.TestCase):
    def test_find_stale_flat_runs(self):
        rows_by_date = {}
        start = dt.date(2021, 1, 1)
        # 15 normal active days so pos_vol >= 10 threshold passes
        for i in range(15):
            d = (start + dt.timedelta(days=i)).isoformat()
            px = 0.25 + i * 0.005
            rows_by_date[d] = {
                "date": d,
                "open": f"{px:.4f}",
                "high": f"{px + 0.02:.4f}",
                "low": f"{px - 0.01:.4f}",
                "close": f"{px + 0.003:.4f}",
                "volume": "50000000",
            }
        # 5-day identical zero-volume flatline (Coinbase XRP suspension pattern)
        for i in range(15, 20):
            d = (start + dt.timedelta(days=i)).isoformat()
            rows_by_date[d] = {
                "date": d,
                "open": "0.30",
                "high": "0.30",
                "low": "0.30",
                "close": "0.30",
                "volume": "0",
            }
        # 3 normal days after relisting
        for i in range(20, 23):
            d = (start + dt.timedelta(days=i)).isoformat()
            rows_by_date[d] = {
                "date": d,
                "open": "0.35",
                "high": "0.38",
                "low": "0.34",
                "close": "0.37",
                "volume": "60000000",
            }

        runs = crypto_feeds.find_stale_flat_runs(rows_by_date, min_len=3)
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0][0], "2021-01-16")
        self.assertEqual(runs[0][1], "2021-01-20")
        self.assertEqual(runs[0][2], "2021-01-15")
        self.assertEqual(runs[0][3], "2021-01-21")

        # Pure active series produces 0 false positives
        normal = {k: v for k, v in rows_by_date.items() if float(v["volume"]) > 0}
        self.assertEqual(crypto_feeds.find_stale_flat_runs(normal, min_len=3), [])


class TestUserGuideAndDocsServing(unittest.TestCase):
    def test_guide_renderer_escapes_html_and_serves_docs_safely(self):
        md = "# Test <script>alert(1)</script>\n\n## Section One\n\nSee [bad](javascript:alert(1)) and ![pic](guide/x.png).\n"
        rendered = guide_builder.render_guide_html(md)
        self.assertNotIn("<script>alert(1)", rendered)
        self.assertNotIn("javascript:alert(1)", rendered)
        self.assertIn('id="section-one"', rendered)

        zh_md = "# 中文指南\n\n[English](USER_GUIDE.md) | **简体中文**\n\n## 目录\n\n1. [快速开始](#1-快速开始)\n\n---\n\n## 1. 快速开始\n\n![演示](guide/demo.gif)\n"
        zh_html = guide_builder.render_guide_html(zh_md, lang="zh-CN")
        self.assertIn('<html lang="zh-CN">', zh_html)
        self.assertIn("使用指南", zh_html)
        self.assertIn("动态演示", zh_html)
        self.assertIn('href="user_guide.html"', zh_html)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            html_path = root / "market_charts.html"
            html_path.write_text("<html><script></script></html>", encoding="utf-8")
            state_path = root / "user_state.json"
            state_path.write_text('{"secret":true}', encoding="utf-8")
            docs_dir = root / "docs"
            docs_dir.mkdir()
            (docs_dir / "user_guide.html").write_text("<!doctype html><title>Guide</title>", encoding="utf-8")

            store = server.StateStore(state_path)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_path, store, verbose=False)
            port = httpd.bound_port
            th = threading.Thread(target=httpd.serve_forever, daemon=True)
            th.start()
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                with opener.open(f"http://127.0.0.1:{port}/docs/user_guide.html", timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertIn("text/html", r.headers.get("Content-Type", ""))
                    self.assertIn(b"<title>Guide</title>", r.read())
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    opener.open(f"http://127.0.0.1:{port}/docs/%2e%2e/user_state.json", timeout=5)
                self.assertEqual(ctx.exception.code, 404)
            finally:
                httpd.shutdown()
                httpd.server_close()


class TestAndroidAssetSync(unittest.TestCase):
    def test_sync_android_assets_copies_html_and_guides(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "market_charts.html").write_text("<html>ok</html>", encoding="utf-8")
            (root / "docs" / "guide").mkdir(parents=True)
            (root / "docs" / "user_guide.html").write_text("<html>en</html>", encoding="utf-8")
            (root / "docs" / "user_guide_zh.html").write_text("<html>zh</html>", encoding="utf-8")
            (root / "docs" / "guide" / "sample.png").write_bytes(b"\x89PNG\r\n")
            (root / "docs" / "guide" / "ignore.txt").write_text("skip", encoding="utf-8")
            dest = root / "android_assets"
            stats = sync_android_assets.sync_android_assets(dest=dest, root=root)
            self.assertEqual(stats["files"], 4)
            self.assertEqual(stats["guide_media"], 1)
            self.assertTrue((dest / "market_charts.html").is_file())
            self.assertTrue((dest / "docs" / "user_guide.html").is_file())
            self.assertTrue((dest / "docs" / "user_guide_zh.html").is_file())
            self.assertTrue((dest / "docs" / "guide" / "sample.png").is_file())
            self.assertFalse((dest / "docs" / "guide" / "ignore.txt").exists())

    def test_android_updater_manifest_fileprovider_and_release_workflow(self):
        manifest = (ROOT / "android" / "app" / "src" / "main" / "AndroidManifest.xml").read_text(encoding="utf-8")
        self.assertIn("android.permission.REQUEST_INSTALL_PACKAGES", manifest)
        self.assertIn("androidx.core.content.FileProvider", manifest)
        self.assertIn("${applicationId}.fileprovider", manifest)
        file_paths = (ROOT / "android" / "app" / "src" / "main" / "res" / "xml" / "file_paths.xml").read_text(encoding="utf-8")
        self.assertIn('path="apk_updates/"', file_paths)
        updater_kt = (ROOT / "android" / "app" / "src" / "main" / "java" / "com" / "mytradinggears" / "app" / "AppUpdateClient.kt").read_text(encoding="utf-8")
        self.assertIn("releases/latest", updater_kt)
        self.assertIn("SHA-256", updater_kt)
        wf = (ROOT / ".github" / "workflows" / "android-apk.yml").read_text(encoding="utf-8")
        self.assertIn("github.event_name == 'push' && github.ref == 'refs/heads/main'", wf)
        self.assertIn("sha256sum dist-apk/MyTradingGears.apk", wf)
        self.assertIn("gh release create", wf)


class TestDataSyncAndCandleCacheApi(unittest.TestCase):
    def test_catalog_loader_includes_all_available_symbols(self):
        all_syms = data_sync.load_all_symbols(ROOT, scope="all", include_live_coinbase=False)
        by_id = {s["id"]: s for s in all_syms}
        self.assertGreater(len(all_syms), 20000, f"Expected >20k symbols, got {len(all_syms)}")
        for expected in ("BTC-USD", "US:AAPL", ".SPX", "HK:0700", "SH:600519", "FUT:GC1!", "FX:EURUSD", ".BCOM"):
            self.assertIn(expected, by_id, f"Missing expected symbol {expected} from catalog")
        self.assertEqual(by_id["HK:0700"]["cnbc_sym"], "700-HK", "HKEX CNBC symbol must strip leading zero")
        self.assertEqual(by_id[".KS11"].get("kind"), "stock_idx")
        self.assertEqual(by_id[".KS11"].get("market"), "kr")
        self.assertTrue(by_id[".CMBI10"].get("cnbc_daily_only"))

    def test_candle_cache_store_and_server_endpoints(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db_path = root / "market_data_cache.sqlite"
            cs = data_sync.CandleCacheStore(db_path)
            try:
                rows_d = [["2026-12-20", 100.0, 105.0, 99.0, 104.0, 1200], ["2026-12-21", 104.0, 108.0, 103.0, 107.0, 1500]]
                rows_h = [[1797724800, 104.0, 106.0, 103.5, 105.5, 300], [1797728400, 105.5, 108.0, 105.0, 107.0, 420]]
                self.assertEqual(cs.put("US:AAPL", "daily", rows_d, fully_loaded=True), 2)
                self.assertEqual(cs.put("US:AAPL", "hourly", rows_h, fully_loaded=True), 2)
                got_d = cs.get("US:AAPL", "daily")
                self.assertIsNotNone(got_d)
                self.assertEqual(len(got_d["rows"]), 2)
                self.assertTrue(got_d["fullyLoaded"])
                st = cs.stats(include_ids=True)
                self.assertEqual(st["countDaily"], 1)
                self.assertEqual(st["countHourly"], 1)
                self.assertIn("US:AAPL", st["dailyIds"])
            finally:
                cs.close()

            # Test HTTP /api/candles GET, POST, stats
            state_file = root / "user_state.json"
            html_file = root / "market_charts.html"
            html_file.write_text("<html><!--__SERVER_STATE__--></html>", encoding="utf-8")
            store = server.StateStore(state_file)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_file, store, verbose=False)
            port = httpd.bound_port
            th = threading.Thread(target=httpd.serve_forever, daemon=True)
            th.start()
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            base = f"http://127.0.0.1:{port}"
            try:
                with opener.open(f"{base}/api/candles?id=US:AAPL&gran=daily", timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    rec = json.loads(r.read().decode("utf-8"))
                    self.assertEqual(rec["id"], "US:AAPL")
                    self.assertEqual(len(rec["rows"]), 2)

                post_body = json.dumps({
                    "id": "BTC-USD",
                    "gran": "daily",
                    "rows": [["2026-12-21", 90000, 92000, 89500, 91500, 5000]],
                    "altFixes": [["2026-12-21", [90000, 92100, 89400, 91600, 5100, "Binance"]]],
                    "fullyLoaded": True,
                }).encode("utf-8")
                req = urllib.request.Request(
                    f"{base}/api/candles",
                    data=post_body,
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with opener.open(req, timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertTrue(json.loads(r.read().decode("utf-8")).get("ok"))

                with opener.open(f"{base}/api/candles?id=BTC-USD&gran=daily", timeout=5) as r:
                    rec_btc = json.loads(r.read().decode("utf-8"))
                    self.assertEqual(len(rec_btc.get("altFixes") or []), 1)
                    self.assertEqual(rec_btc["altFixes"][0][1][5], "Binance")

                with opener.open(f"{base}/api/candles/stats", timeout=5) as r:
                    st = json.loads(r.read().decode("utf-8"))
                    self.assertEqual(st["countDaily"], 2)
                    self.assertIn("BTC-USD", st["dailyIds"])

                # Batch POST /api/candles + fast counts_only=1 stats
                batch_body = json.dumps({
                    "items": [
                        {
                            "id": "US:MSFT",
                            "gran": "daily",
                            "rows": [["2026-12-21", 440, 445, 438, 444, 18000]],
                            "fullyLoaded": True,
                        },
                        {
                            "id": "US:NVDA",
                            "gran": "hourly",
                            "rows": [[1797724800, 140, 142, 139, 141, 9000]],
                            "exhausted": False,
                        },
                    ]
                }).encode("utf-8")
                req_batch = urllib.request.Request(
                    f"{base}/api/candles",
                    data=batch_body,
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with opener.open(req_batch, timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertEqual(json.loads(r.read().decode("utf-8")).get("count"), 2)

                with opener.open(f"{base}/api/candles/stats?counts_only=1", timeout=5) as r:
                    st_fast = json.loads(r.read().decode("utf-8"))
                    self.assertEqual(st_fast["countDaily"], 3)
                    self.assertEqual(st_fast["countHourly"], 2)
                    self.assertNotIn("dailyIds", st_fast)
                    self.assertNotIn("hourlyIds", st_fast)
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_server_sync_manager_and_wal_concurrency_no_deadlock(self):
        from unittest import mock

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state_file = root / "user_state.json"
            html_file = root / "market_charts.html"
            html_file.write_text("<html><!--__SERVER_STATE__--></html>", encoding="utf-8")
            store = server.StateStore(state_file)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_file, store, verbose=False)
            port = httpd.bound_port
            th = threading.Thread(target=httpd.serve_forever, daemon=True)
            th.start()
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            base = f"http://127.0.0.1:{port}"

            # 1. Stress concurrent SQLite WAL readers & writers (zero deadlocks / zero OperationalError)
            rw_errors: list[str] = []
            stop_rw = threading.Event()

            def _writer():
                try:
                    for b in range(15):
                        items = [{
                            "id": f"US:T{b}_{j}",
                            "gran": "daily",
                            "rows": [["2026-12-20", 10, 11, 9, 10.5, 1000], ["2026-12-21", 10.5, 12, 10, 11.5, 1200]],
                            "fullyLoaded": True,
                        } for j in range(5)]
                        httpd.candles.put_many(items)
                except Exception as exc:
                    rw_errors.append(f"writer:{exc}")
                finally:
                    stop_rw.set()

            def _reader():
                try:
                    while not stop_rw.is_set():
                        st = httpd.candles.stats(include_ids=False)
                        self.assertIn("countDaily", st)
                        httpd.candles.get("US:T0_0", "daily")
                except Exception as exc:
                    rw_errors.append(f"reader:{exc}")

            w_th = threading.Thread(target=_writer)
            r_ths = [threading.Thread(target=_reader) for _ in range(4)]
            w_th.start()
            for rt in r_ths:
                rt.start()
            w_th.join(timeout=10)
            stop_rw.set()
            for rt in r_ths:
                rt.join(timeout=5)
            self.assertEqual(rw_errors, [], f"Concurrent WAL read/write errors: {rw_errors}")
            self.assertEqual(httpd.candles.stats(include_ids=False)["countDaily"], 75)

            # 2. ServerSyncManager HTTP lifecycle: start -> double-start -> pause -> stop-while-paused -> restart
            def _fake_prepare(_store, sym, *, tf_mode="all", force=False, **_kw):
                time.sleep(0.03)
                sid = str(sym["id"])
                rows = [["2026-12-20", 100.0, 105.0, 99.0, 104.0, 5000], ["2026-12-21", 104.0, 108.0, 103.0, 107.0, 6000]]
                return (
                    "ok",
                    "1D:2",
                    [{"id": sid, "gran": "daily", "rows": rows, "fullyLoaded": True, "histVer": 2, "savedMs": 1000}],
                    [],
                    0,
                )

            def _post_json(path: str, obj: dict):
                req = urllib.request.Request(
                    f"{base}{path}",
                    data=json.dumps(obj).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with opener.open(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    return json.loads(resp.read().decode("utf-8"))

            try:
                with mock.patch.object(data_sync, "_prepare_symbol_writes", side_effect=_fake_prepare):
                    syms = [f"US:SYM{i}" for i in range(40)]
                    r1 = _post_json("/api/sync/start", {"scope": "us_all", "tfMode": "daily", "mode": "full", "concurrency": 4, "symbolIds": syms})
                    self.assertTrue(r1["started"])
                    self.assertTrue(r1["status"]["running"])

                    # Re-entrant double start must NOT deadlock and must return started=False
                    r2 = _post_json("/api/sync/start", {"scope": "us_all", "tfMode": "daily", "mode": "full", "concurrency": 4, "symbolIds": syms})
                    self.assertFalse(r2["started"])

                    # Pause, verify status responds instantly, then STOP WHILE PAUSED (deadlock check!)
                    rp = _post_json("/api/sync/pause", {})
                    self.assertTrue(rp["status"]["paused"])
                    with opener.open(f"{base}/api/sync/status?stats=1", timeout=5) as resp:
                        st_mid = json.loads(resp.read().decode("utf-8"))
                        self.assertTrue(st_mid["paused"])
                    rs = _post_json("/api/sync/stop", {})
                    self.assertFalse(rs["status"]["running"])
                    self.assertTrue(rs["status"]["cancelled"])

                    # Immediately restart a small batch and verify completion + SQLite persistence
                    r3 = _post_json("/api/sync/start", {"scope": "us_all", "tfMode": "daily", "mode": "full", "concurrency": 4, "symbolIds": ["US:FIN1", "US:FIN2", "US:FIN3"]})
                    self.assertTrue(r3["started"])
                    deadline = time.monotonic() + 8.0
                    st_end = None
                    while time.monotonic() < deadline:
                        with opener.open(f"{base}/api/sync/status?stats=1", timeout=5) as resp:
                            st_end = json.loads(resp.read().decode("utf-8"))
                        if not st_end["running"]:
                            break
                        time.sleep(0.05)
                    self.assertIsNotNone(st_end)
                    self.assertFalse(st_end["running"])
                    self.assertEqual(st_end["done"], 3)
                    self.assertEqual(st_end["synced"], 3)
                    self.assertIsNotNone(httpd.candles.get("US:FIN1", "daily"))
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_non_destructive_stale_run_alt_fixes(self):
        start = dt.date(2021, 1, 1)
        rows = []
        for i in range(15):
            d = (start + dt.timedelta(days=i)).isoformat()
            px = 0.25 + i * 0.005
            rows.append([d, px, px + 0.02, px - 0.01, px + 0.003, 50000000.0])
        for i in range(15, 20):
            d = (start + dt.timedelta(days=i)).isoformat()
            rows.append([d, 0.30, 0.30, 0.30, 0.30, 0.0])
        for i in range(20, 23):
            d = (start + dt.timedelta(days=i)).isoformat()
            rows.append([d, 0.35, 0.38, 0.34, 0.37, 60000000.0])

        raw_snapshot = [r[:] for r in rows]

        def fake_alt(_pair, s_dt, e_dt):
            out = []
            cur = s_dt
            while cur <= e_dt:
                out.append({
                    "date": cur.isoformat(),
                    "open": "0.31", "high": "0.34", "low": "0.29", "close": "0.33", "volume": "75000000",
                })
                cur += dt.timedelta(days=1)
            return out, "Binance"

        alt_fixes, stale_runs = data_sync.collect_coinbase_stale_alt_fixes(
            "XRP-USD", rows, alt_fetcher=fake_alt
        )
        self.assertEqual(stale_runs, 1)
        self.assertEqual(rows, raw_snapshot, "Raw rows must remain untouched for non-destructive toggle")
        af_by_d = {k: v for k, v in alt_fixes}
        self.assertIn("2021-01-16", af_by_d)
        self.assertIn("2021-01-20", af_by_d)
        self.assertEqual(af_by_d["2021-01-18"][3], 0.33)
        self.assertEqual(af_by_d["2021-01-18"][5], "Binance")

    def test_batch_quote_daily_delta_rules_and_batch_store(self):
        base_rows = [
            ["2026-12-17", 98.0, 101.0, 97.0, 100.0, 1000.0],
            ["2026-12-18", 100.0, 106.0, 99.0, 105.0, 2000.0],
        ]
        sym = {"id": "US:TEST", "provider": "cnbc"}

        # 1) Same-day OHLCV update
        ok, rows, chg = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-18", "px": 107.0, "pc": 100.0,
            "open": 100.0, "high": 108.0, "low": 99.0, "vol": 2500.0, "status": "REG_MKT",
        })
        self.assertTrue(ok and chg and len(rows) == 2 and rows[-1] == ["2026-12-18", 100.0, 108.0, 99.0, 107.0, 2500.0])

        # 2) Same-day overnight PRE_MKT with O/H/L=0.00 and rolled pc == last close (even when last close moved +5% vs prev)
        ok, rows, chg = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-18", "px": 105.0, "pc": 105.0,
            "open": 0.0, "high": 0.0, "low": 0.0, "vol": 0.0, "status": "PRE_MKT",
        })
        self.assertTrue(ok and (not chg) and rows == base_rows)

        # 2b) Same-day overnight PRE_MKT with split-adjusted pc (neither prev nor last close) -> reject
        ok, _, _ = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-18", "px": 105.0, "pc": 52.5,
            "open": 0.0, "high": 0.0, "low": 0.0, "vol": 0.0, "status": "PRE_MKT",
        })
        self.assertFalse(ok)

        # 3) Same-day PRE_MKT with O/H/L=0.00 and CHANGED close -> reject (fallback to /bars)
        ok, _, _ = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-18", "px": 106.5, "pc": 100.0,
            "open": 0.0, "high": 0.0, "low": 0.0, "vol": 0.0, "status": "PRE_MKT",
        })
        self.assertFalse(ok)

        # 4) Next trading day across a 3-day weekend (Fri -> Mon) with matching previous_day_closing
        ok, rows, chg = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-21", "px": 108.0, "pc": 105.0,
            "open": 106.0, "high": 109.0, "low": 105.0, "vol": 3000.0, "status": "CLOSED",
        })
        self.assertTrue(ok and chg and len(rows) == 3 and rows[-1] == ["2026-12-21", 106.0, 109.0, 105.0, 108.0, 3000.0])

        # 5) Split / dividend pc mismatch (>0.2%) on new day -> reject
        ok, _, _ = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-21", "px": 54.0, "pc": 52.5,
            "open": 53.0, "high": 55.0, "low": 52.0, "vol": 6000.0, "status": "CLOSED",
        })
        self.assertFalse(ok)

        # 6) Same-day split / qfq ex-dividend pc mismatch (>0.2%) -> reject
        ok, _, _ = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-18", "px": 105.0, "pc": 98.0,
            "open": 100.0, "high": 106.0, "low": 99.0, "vol": 2000.0, "status": "CLOSED",
        })
        self.assertFalse(ok)

        # 7) Gap > 4 calendar days -> reject
        ok, _, _ = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-23", "px": 108.0, "pc": 105.0,
            "open": 106.0, "high": 109.0, "low": 105.0, "vol": 3000.0, "status": "CLOSED",
        })
        self.assertFalse(ok)

        # 8) New day with missing OHLC (0.00) on normal symbol -> reject
        ok, _, _ = data_sync.apply_batch_quote_to_daily_rows(sym, base_rows, {
            "rawDate": "2026-12-21", "px": 108.0, "pc": 105.0,
            "open": 0.0, "high": 0.0, "low": 0.0, "vol": 0.0, "status": "PRE_MKT",
        })
        self.assertFalse(ok)

        # 9) Close-only symbol appends cleanly without OHLC
        ok, rows, chg = data_sync.apply_batch_quote_to_daily_rows({"id": ".CO", "close_only": True}, base_rows, {
            "rawDate": "2026-12-21", "px": 108.0, "pc": 105.0,
            "open": 0.0, "high": 0.0, "low": 0.0, "vol": 0.0, "status": "CLOSED",
        })
        self.assertTrue(ok and chg and rows[-1] == ["2026-12-21", 105.0, 108.0, 105.0, 108.0, 0])

        # 10) SQLite batch read/write helpers preserve altFixes and support timestamp-only bumps
        with tempfile.TemporaryDirectory() as tmp:
            cs = data_sync.CandleCacheStore(Path(tmp) / "batch.sqlite")
            try:
                cs.put("US:A", "daily", base_rows, alt_fixes=[["2026-12-17", [98, 101, 97, 100, 1000, "Alt"]]], saved_ms=1000)
                cs.put("US:B", "daily", base_rows, saved_ms=1000)
                meta = cs.get_all_meta("daily")
                self.assertEqual(set(meta.keys()), {"US:A", "US:B"})
                got = cs.get_many(["US:A", "US:B"], "daily")
                self.assertEqual(len(got), 2)
                updated_a = base_rows + [["2026-12-21", 106.0, 109.0, 105.0, 108.0, 3000.0]]
                self.assertEqual(cs.put_many_daily([("US:A", updated_a, 9999), ("US:B", None, 8888)]), 2)
                rec_a = cs.get("US:A", "daily")
                rec_b = cs.get("US:B", "daily")
                self.assertEqual(len(rec_a["rows"]), 3)
                self.assertEqual(rec_a["savedMs"], 9999)
                self.assertEqual(len(rec_a.get("altFixes") or []), 1)
                self.assertEqual(len(rec_b["rows"]), 2)
                self.assertEqual(rec_b["savedMs"], 8888)
            finally:
                cs.close()

    def test_full_history_indicator_cache_and_api(self):
        # Generate 600 days of daily data (with a close spike anomaly) + 2,500 hours of hourly data
        start_d = dt.date(2024, 1, 1)
        daily_rows = []
        px = 100.0
        for i in range(600):
            d_iso = (start_d + dt.timedelta(days=i)).isoformat()
            px = 100.0 + 25.0 * (0.5 + 0.5 * ((i % 90) / 90.0)) + i * 0.08
            c = px * 10.0 if i == 250 else px  # 10x single-day close spike anomaly
            daily_rows.append([d_iso, px * 0.99, max(px, c) * 1.01, min(px, c) * 0.98, c, 10000.0])

        t0 = int(dt.datetime(2025, 1, 1, tzinfo=dt.timezone.utc).timestamp())
        hourly_rows = []
        for i in range(2500):
            ts = t0 + i * 3600
            c = 200.0 + 15.0 * ((i % 120) / 120.0) + i * 0.01
            hourly_rows.append([ts, c * 0.995, c * 1.005, c * 0.99, c, 500.0])

        sym_us = {"id": "US:AAPL", "provider": "cnbc", "kind": "stock", "group": "us"}
        sym_btc = {"id": "BTC-USD", "provider": "coinbase", "group": "crypto"}
        sym_cd20 = {"id": ".CD20", "provider": "cnbc", "kind": "stock_idx", "crypto7d": True, "group": "crypto"}

        self.assertTrue(indicators.is_five_day_symbol(sym_us))
        self.assertFalse(indicators.is_five_day_symbol(sym_btc))
        self.assertFalse(indicators.is_five_day_symbol(sym_cd20))

        d_part = indicators.compute_daily_indicator_partial(sym_us, daily_rows, saved_ms=1111)
        h_part = indicators.compute_hourly_indicator_partial(sym_us, hourly_rows, saved_ms=2222)
        self.assertIsNotNone(d_part)
        self.assertIsNotNone(h_part)
        self.assertEqual(set(d_part["tfs"].keys()), set(indicators.DAILY_PLUS_TFS))
        self.assertEqual(set(h_part["tfs"].keys()), set(indicators.HOURLY_TFS))
        self.assertEqual(d_part["tfs"]["1D"]["maP"], [5, 21, 63, 126, 252])
        self.assertEqual(h_part["tfs"]["1H"]["maP"], [8, 32, 128, 512, 2048])

        d_btc = indicators.compute_daily_indicator_partial(sym_btc, daily_rows, saved_ms=1111)
        self.assertEqual(d_btc["tfs"]["1D"]["maP"], [7, 30, 91, 182, 365])

        # Verify trailing 30-day monthly trading value (mtv) for stocks, mcap, and DEX.VOL
        cleaned = indicators.clean_daily_closes_for_indicators(daily_rows, sym_us)
        last_dt = dt.date.fromisoformat(cleaned[-1][0])
        cutoff_iso = (last_dt - dt.timedelta(days=30)).isoformat()
        exp_mtv_stock = sum(c * daily_rows[i][5] for i, (d, c) in enumerate(cleaned) if d > cutoff_iso)
        self.assertAlmostEqual(d_part["mtv"], exp_mtv_stock, places=4)
        exp_mtv_mcap = sum(daily_rows[i][5] for i, (d, _) in enumerate(cleaned) if d > cutoff_iso)
        self.assertAlmostEqual(
            indicators.compute_monthly_trading_value(daily_rows, cleaned, {"id": "TOTAL", "kind": "mcap"}),
            exp_mtv_mcap,
            places=4,
        )
        exp_mtv_dex = sum(c for (d, c) in cleaned if d > cutoff_iso)
        self.assertAlmostEqual(
            indicators.compute_monthly_trading_value(daily_rows, cleaned, {"id": "DEX.VOL"}),
            exp_mtv_dex,
            places=4,
        )

        # Verify 1D & 1W full-history parity against independent sma() + compute_macd() (with anomaly repaired)
        self.assertLess(cleaned[250][1], daily_rows[250][4] * 0.2, "10x close spike should be repaired")
        d_closes = [c for _, c in cleaned]
        snap_1d = d_part["tfs"]["1D"]
        last_tail = snap_1d["tail"][-1]
        for k, p in enumerate([5, 21, 63, 126, 252]):
            ref_ma = indicators.sma(d_closes, p)[-1]
            self.assertAlmostEqual(last_tail[2][k], ref_ma, places=10)
        ref_l, ref_s, ref_h = indicators.compute_macd(d_closes, 12, 26, 9)
        self.assertAlmostEqual(last_tail[3], ref_l[-1], places=10)
        self.assertAlmostEqual(last_tail[4], ref_s[-1], places=10)
        self.assertAlmostEqual(last_tail[5], ref_h[-1], places=10)

        # Verify O(1) forming-bar live-price update using emaPrev & maTailSums matches full recomputation bit-for-bit
        live_px = d_closes[-1] * 1.07
        mut_closes = d_closes[:-1] + [live_px]
        mut_l, mut_s, mut_h = indicators.compute_macd(mut_closes, 12, 26, 9)
        ef_prev, es_prev, sig_prev = snap_1d["emaPrev"]
        ef_new = live_px * indicators.MACD_K_FAST + ef_prev * (1.0 - indicators.MACD_K_FAST)
        es_new = live_px * indicators.MACD_K_SLOW + es_prev * (1.0 - indicators.MACD_K_SLOW)
        l_new = ef_new - es_new
        s_new = l_new * indicators.MACD_K_SIG + sig_prev * (1.0 - indicators.MACD_K_SIG)
        self.assertAlmostEqual(l_new, mut_l[-1], places=10)
        self.assertAlmostEqual(s_new, mut_s[-1], places=10)
        self.assertAlmostEqual(l_new - s_new, mut_h[-1], places=10)
        for k, p in enumerate([5, 21, 63, 126, 252]):
            ma_o1 = (snap_1d["maTailSums"][k] + live_px) / p
            self.assertAlmostEqual(ma_o1, indicators.sma(mut_closes, p)[-1], places=10)

        # Verify 1H MA5(2048) & 12H MACD are non-null with 2,500 hourly bars
        snap_1h = h_part["tfs"]["1H"]
        self.assertIsNotNone(snap_1h["tail"][-1][2][4], "1H MA5(2048) should be populated with 2500 hourly bars")
        snap_12h = h_part["tfs"]["12H"]
        self.assertIsNotNone(snap_12h["tail"][-1][4], "12H MACD signal should be populated with 2500 hourly bars")

        # Verify SQLite merge (daily + hourly -> all 20 TFs) + HTTP /api/indicators single & batch endpoints
        with tempfile.TemporaryDirectory() as tmp:
            state_file = Path(tmp) / "user_state.json"
            html_file = Path(tmp) / "market_charts.html"
            html_file.write_text("<!doctype html><html><body>ok</body></html>", encoding="utf-8")
            store = server.StateStore(state_file)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_file, store, verbose=False)
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                base = f"http://127.0.0.1:{port}"
                # POST daily partial, then POST hourly partial -> server merges both to 20 TFs
                for payload in (d_part, h_part):
                    req = urllib.request.Request(
                        f"{base}/api/indicators",
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json", "Origin": base},
                        method="POST",
                    )
                    with opener.open(req, timeout=5) as resp:
                        self.assertEqual(resp.status, 200)
                        self.assertTrue(json.loads(resp.read().decode("utf-8")).get("ok"))

                # Batch POST for BTC-USD
                req_b = urllib.request.Request(
                    f"{base}/api/indicators",
                    data=json.dumps({"items": [d_btc]}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": base},
                    method="POST",
                )
                with opener.open(req_b, timeout=5) as resp:
                    self.assertEqual(json.loads(resp.read().decode("utf-8")).get("count"), 1)

                # Single GET (daily + hourly merge preserves all 20 TFs AND mtv)
                with opener.open(f"{base}/api/indicators?id=US%3AAAPL", timeout=5) as resp:
                    got_aapl = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(got_aapl["tfs"]), 20)
                self.assertIn("1W", got_aapl["tfs"])
                self.assertIn("4H", got_aapl["tfs"])
                self.assertAlmostEqual(got_aapl["mtv"], exp_mtv_stock, places=4)

                # Batch GET
                with opener.open(f"{base}/api/indicators?ids=US%3AAAPL,BTC-USD", timeout=5) as resp:
                    got_many = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(set(got_many["items"].keys()), {"US:AAPL", "BTC-USD"})

                # Stats include countIndicators & indicatorIds
                with opener.open(f"{base}/api/candles/stats", timeout=5) as resp:
                    st_api = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(st_api["countIndicators"], 2)
                self.assertEqual(set(st_api["indicatorIds"]), {"US:AAPL", "BTC-USD"})
            finally:
                httpd.shutdown()
                httpd.server_close()


class TestChromeOsInstallerAndWebManifest(unittest.TestCase):
    def test_standalone_desktop_app_lifecycle_and_installer(self):
        import struct
        import install_chromeos
        from desktop.install_desktop_launcher import install_linux, install_macos, uninstall_linux
        from py.app_icon import APP_ICON_SVG, render_app_icon_png
        from py.desktop_app import (
            DesktopAppSession,
            build_app_browser_cmd,
            is_server_healthy,
            launch_desktop_window,
        )

        # 1. Verify generated PNG headers & dimensions for all sizes
        for sz in (48, 128, 192, 256):
            data = render_app_icon_png(sz)
            self.assertTrue(data.startswith(b"\x89PNG\r\n\x1a\n"))
            w, h = struct.unpack(">II", data[16:24])
            self.assertEqual((w, h), (sz, sz))
        self.assertIn("<svg", APP_ICON_SVG)

        # 2. Standalone embedded DesktopAppSession lifecycle + single-instance reuse + clean stop
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            rt_dir = tpath / "runtime"
            html_file = tpath / "market_charts.html"
            html_file.write_text("<!doctype html><html><head><title>T</title></head><body>ok</body></html>", encoding="utf-8")
            state_file = tpath / "user_state.json"

            sess1 = DesktopAppSession(
                preferred_port=0,
                html_path=html_file,
                state_path=state_file,
                runtime_dir=rt_dir,
            )
            url1 = sess1.start()
            try:
                self.assertFalse(sess1.reused_existing)
                self.assertTrue(is_server_healthy(url1))
                inst_path = rt_dir / "desktop_instance.json"
                self.assertTrue(inst_path.is_file())
                inst_info = json.loads(inst_path.read_text(encoding="utf-8"))
                self.assertEqual(len(str(inst_info.get("codeFingerprint") or "")), 16)

                # Verify stale external codeFingerprint triggers automatic restart
                from unittest import mock
                from py.desktop_app import stop_stale_instance
                stale_dir = tpath / "stale_rt"
                stale_dir.mkdir()
                (stale_dir / "desktop_instance.json").write_text(
                    json.dumps({"pid": 999999, "codeFingerprint": "0000000000000000"}),
                    encoding="utf-8",
                )
                with mock.patch("py.desktop_app.stop_running_instance", return_value=True) as m_stop, \
                     mock.patch("py.desktop_app._pid_is_alive", return_value=False):
                    self.assertTrue(stop_stale_instance(stale_dir, inst_info["codeFingerprint"]))
                    m_stop.assert_called_once_with(stale_dir)
                # Matching fingerprint does NOT stop the running instance
                with mock.patch("py.desktop_app.stop_running_instance", return_value=True) as m_stop:
                    self.assertFalse(stop_stale_instance(stale_dir, "0000000000000000"))
                    m_stop.assert_not_called()

                # Second launcher detects running instance and reuses it without spawning a duplicate server
                sess2 = DesktopAppSession(
                    preferred_port=0,
                    html_path=html_file,
                    state_path=state_file,
                    runtime_dir=rt_dir,
                )
                url2 = sess2.start()
                self.assertTrue(sess2.reused_existing)
                self.assertEqual(url2, url1)

                # Verify Chrome --app window launch command & wait_for_close behavior
                captured: dict[str, object] = {}

                class _FakeProc:
                    def wait(self):
                        captured["waited"] = True
                        return 0

                def _fake_popen(cmd, **_kw):
                    captured["cmd"] = list(cmd)
                    return _FakeProc()

                prof_dir = tpath / "browser-profile"
                mode, rc = launch_desktop_window(
                    url1,
                    profile_dir=prof_dir,
                    browser_finder=lambda: "/usr/bin/google-chrome",
                    popen_fn=_fake_popen,
                    wait_for_close=True,
                )
                self.assertEqual(mode, "chrome_app")
                self.assertEqual(rc, 0)
                self.assertTrue(captured.get("waited"))
                cmd = captured["cmd"]
                self.assertEqual(cmd, build_app_browser_cmd("/usr/bin/google-chrome", url1, prof_dir))
                self.assertTrue(url1.endswith("/mytradinggears"))
                self.assertIn(f"--app={url1}", cmd)
                self.assertIn("--profile-directory=Default", cmd)
                self.assertIn("--class=chrome-127.0.0.1__mytradinggears-Default", cmd)
                self.assertTrue(prof_dir.is_dir())

                # Verify ChromeOS Crostini garcon-url-handler fallback when no Linux Chromium binary is present
                garcon_cap: dict[str, object] = {}

                def _fake_garcon_popen(cmd, **_kw):
                    garcon_cap["cmd"] = list(cmd)
                    return _FakeProc()

                mode_g, rc_g = launch_desktop_window(
                    url1,
                    use_system_browser=True,
                    garcon_finder=lambda: "/usr/bin/garcon-url-handler",
                    popen_fn=_fake_garcon_popen,
                )
                self.assertEqual((mode_g, rc_g), ("garcon_browser", 0))
                self.assertEqual(garcon_cap["cmd"], ["/usr/bin/garcon-url-handler", url1])
            finally:
                sess1.stop()

            # After stop(), embedded server is down and instance file is cleaned up
            self.assertFalse(is_server_healthy(url1, timeout=0.3))
            self.assertFalse((rt_dir / "desktop_instance.json").exists())

            # 3. Verify Linux/ChromeOS & macOS installers + install_chromeos.py wrapper + uninstall
            fake_home = tpath / "home"
            (fake_home / "Desktop").mkdir(parents=True)
            res_lin = install_linux(
                home_dir=fake_home,
                python_bin="/usr/bin/python3",
                port=18765,
                autostart=True,
            )
            self.assertTrue(Path(res_lin["icon"]).is_file())
            self.assertTrue(Path(res_lin["svgIcon"]).is_file())
            self.assertTrue(Path(res_lin["appMenu"]).is_file())
            self.assertTrue(Path(res_lin["desktopShortcut"]).is_file())
            self.assertTrue((fake_home / ".config" / "systemd" / "user" / "mytradinggears.service").is_file())

            desk_txt = Path(res_lin["appMenu"]).read_text(encoding="utf-8")
            self.assertIn("Name=MyTradingGears", desk_txt)
            self.assertIn("Terminal=false", desk_txt)
            self.assertIn("StartupWMClass=chrome-127.0.0.1__mytradinggears-Default", desk_txt)
            self.assertIn("mytradinggears_app.py", desk_txt)
            self.assertIn("--port 18765", desk_txt)
            self.assertIn("[Desktop Action StopApp]", desk_txt)

            removed = uninstall_linux(home_dir=fake_home)
            self.assertGreaterEqual(len(removed), 6)
            self.assertFalse(Path(res_lin["appMenu"]).exists())
            self.assertFalse(Path(res_lin["desktopShortcut"]).exists())

            # Wrapper CLI (install_chromeos.py) roundtrip
            self.assertEqual(install_chromeos.main(["--home", str(fake_home), "--no-desktop"]), 0)
            self.assertTrue((fake_home / ".local" / "share" / "applications" / "mytradinggears.desktop").is_file())
            self.assertEqual(install_chromeos.main(["--home", str(fake_home), "--uninstall"]), 0)
            self.assertFalse((fake_home / ".local" / "share" / "applications" / "mytradinggears.desktop").exists())

            res_mac = install_macos(home_dir=fake_home, python_bin="/usr/bin/python3")
            self.assertTrue((Path(res_mac["appBundle"]) / "Contents" / "MacOS" / "MyTradingGears").is_file())

    def test_server_web_manifest_and_icons(self):
        with tempfile.TemporaryDirectory() as tmp:
            state_file = Path(tmp) / "user_state.json"
            html_file = Path(tmp) / "market_charts.html"
            html_file.write_text("<!doctype html><html><head><title>T</title></head><body>ok</body></html>", encoding="utf-8")
            store = server.StateStore(state_file)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_file, store, verbose=False)
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                base = f"http://127.0.0.1:{port}"
                with opener.open(f"{base}/market_charts.html", timeout=5) as resp:
                    body = resp.read().decode("utf-8")
                self.assertIn('/manifest.webmanifest', body)
                self.assertIn('/favicon.png', body)

                with opener.open(f"{base}/mytradinggears", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    body_app = resp.read().decode("utf-8")
                self.assertEqual(body_app, body)

                with opener.open(f"{base}/manifest.webmanifest", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    mf = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(mf["name"], "MyTradingGears")
                self.assertEqual(mf["display"], "standalone")
                self.assertEqual(len(mf["icons"]), 2)

                for pth in ("/favicon.png", "/favicon.ico", "/icon-192.png", "/icon-512.png"):
                    with opener.open(f"{base}{pth}", timeout=5) as resp:
                        raw = resp.read()
                    self.assertTrue(raw.startswith(b"\x89PNG\r\n\x1a\n"), f"{pth} did not return PNG")
            finally:
                httpd.shutdown()
                httpd.server_close()


class TestCryptoIndexFeedsAndApi(unittest.TestCase):
    def test_packet_parsing_and_failover_and_cache(self):
        from unittest import mock
        from py import crypto_index_feeds as cif

        # 1. TV packet framing parser
        pkts = cif._parse_tv_packets('~m~5~m~~h~12~m~17~m~{"m":"du","p":[]}')
        self.assertEqual(pkts, ["~h~12", '{"m":"du","p":[]}'])

        # 2. All 31 INDEX_DEFS + 3 benchmarks registered
        self.assertIn("TOTALES", cif.INDEX_TV_SYM_MAP)
        self.assertIn("TOTAL2ES", cif.INDEX_TV_SYM_MAP)
        self.assertEqual(len(cif.INDEX_TV_SYM_MAP), 31)
        self.assertEqual(cif.BENCH_IDS, frozenset({"ALTSEASON", "CMC100", "CMC20"}))

        # 3. Failover: if TradingView WS raises, falls back to CoinMarketCap+DefiLlama
        fake_fb = [[1798426800, 1.48e12, 1.49e12, 1.47e12, 1.485e12, 3e10]]
        with mock.patch.object(cif, "fetch_tv_candles", side_effect=RuntimeError("tv down")), \
             mock.patch.object(cif, "fetch_cmc_defillama_index_candles", return_value=fake_fb) as m_fb:
            res = cif.fetch_crypto_index_candles("TOTALES", "hourly", bars=500)
            self.assertEqual(res["source"], "CoinMarketCap+DefiLlama")
            self.assertEqual(res["rows"], fake_fb)
            m_fb.assert_called_once_with("TOTALES", "hourly")

        # 4. Cache deduplication: second call hits cache without re-fetching
        cache = cif.CryptoIndexFeedCache(ttl_sec=60.0)
        fake_tv = ([[1798426800, 5.0e11, 5.1e11, 4.9e11, 5.05e11, 1.4e10]], False)
        with mock.patch.object(cif, "fetch_tv_candles", return_value=fake_tv) as m_tv:
            r1 = cache.get("TOTAL2ES", "hourly", 5000)
            r2 = cache.get("TOTAL2ES", "hourly", 2500)
            self.assertEqual(r1["rows"], r2["rows"])
            self.assertEqual(m_tv.call_count, 1)

    def test_server_crypto_indices_endpoint_and_data_sync_index_support(self):
        from unittest import mock
        from py import crypto_index_feeds as cif
        from py import data_sync

        # Verify catalog includes TOTALES & TOTAL2ES as hourly-capable index symbols
        syms = {str(s["id"]): s for s in data_sync.load_all_symbols(ROOT, scope="crypto", include_live_coinbase=False)}
        self.assertIn("TOTALES", syms)
        self.assertIn("TOTAL2ES", syms)
        self.assertEqual(syms["TOTALES"]["provider"], "index")
        self.assertFalse(syms["TOTALES"]["no_hourly"])
        self.assertTrue(syms["ALTSEASON"]["no_hourly"])

        fake_daily = {
            "symbol": "TOTALES",
            "gran": "daily",
            "source": "TradingView",
            "rows": [
                ["2026-12-26", 1.50e12, 1.52e12, 1.49e12, 1.51e12, 3e10],
                ["2026-12-27", 1.51e12, 1.53e12, 1.49e12, 1.50e12, 3.1e10],
                ["2026-12-28", 1.50e12, 1.51e12, 1.47e12, 1.48e12, 3.2e10],
            ],
            "exhausted": True,
            "fetchedMs": 1798430400000,
        }
        fake_hourly = {
            "symbol": "TOTALES",
            "gran": "hourly",
            "source": "TradingView",
            "rows": [[1798430400 - i * 3600, 1.48e12, 1.49e12, 1.47e12, 1.485e12, 1e9] for i in range(60, -1, -1)],
            "exhausted": False,
            "fetchedMs": 1798430400000,
        }

        with tempfile.TemporaryDirectory() as tmp:
            state_file = Path(tmp) / "user_state.json"
            html_file = Path(tmp) / "market_charts.html"
            html_file.write_text("<!doctype html><html><head></head><body>ok</body></html>", encoding="utf-8")
            store = server.StateStore(state_file)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_file, store, verbose=False)
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                base = f"http://127.0.0.1:{port}"
                with mock.patch.object(cif, "fetch_crypto_index_candles", side_effect=lambda sid, g, bars=5000: fake_daily if g == "daily" else fake_hourly):
                    with opener.open(f"{base}/api/crypto-indices?id=TOTALES&gran=hourly&bars=5000", timeout=5) as resp:
                        self.assertEqual(resp.status, 200)
                        got = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(got["symbol"], "TOTALES")
                    self.assertEqual(got["gran"], "hourly")
                    self.assertEqual(len(got["rows"]), 61)

                    # Invalid symbol returns 400
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        opener.open(f"{base}/api/crypto-indices?id=NOT_AN_INDEX&gran=hourly", timeout=5)
                    self.assertEqual(ctx.exception.code, 400)

                    # Data sync stores both daily + hourly + indicators for TOTALES
                    status, detail = data_sync.sync_symbol_to_store(httpd.candles, syms["TOTALES"], tf_mode="all", force=True)
                    self.assertEqual(status, "ok", detail)
                    d_rec = httpd.candles.get("TOTALES", "daily")
                    h_rec = httpd.candles.get("TOTALES", "hourly")
                    ind_rec = httpd.candles.get_indicator("TOTALES")
                    self.assertIsNotNone(d_rec)
                    self.assertIsNotNone(h_rec)
                    self.assertIsNotNone(ind_rec)
                    self.assertEqual(d_rec["rows"][-1][0], "2026-12-28")
                    self.assertEqual(len(h_rec["rows"]), 61)
                    self.assertIn("1H", ind_rec["tfs"])
                    self.assertIn("1D", ind_rec["tfs"])
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_alt_bars_feeds_parsing_merge_failover_and_cache(self):
        from unittest import mock
        from py import alt_bars_feeds as abf
        from py import crypto_index_feeds as cif

        # 1. Daily Yahoo parsing: NY timezone mapping, weekend skip, holiday V=0 skip, bad-bar skip, drop_volume
        daily_payload = {
            "chart": {
                "result": [{
                    "meta": {"exchangeTimezoneName": "America/New_York", "gmtoffset": -18000},
                    "timestamp": [
                        1499659200,  # 2017-07-10 00:00 EDT (Mon)
                        1499745600,  # 2017-07-11 00:00 EDT (Tue)
                        1500091200,  # 2017-07-15 00:00 EDT (Sat -> must skip)
                        1751601600,  # 2025-07-04 00:00 EDT (July 4 holiday V=0 -> must skip)
                        1499832000,  # 2017-07-12 00:00 EDT (Wed, null close -> must skip)
                    ],
                    "indicators": {
                        "quote": [{
                            "open": [1416.4, 1408.6, 1420.0, 2262.0, 1413.5],
                            "high": [1419.3, 1414.1, 1425.0, 2262.0, 1432.8],
                            "low": [1403.7, 1400.0, 1415.0, 2235.7, 1411.6],
                            "close": [1408.7, 1413.1, 1422.0, 2239.0, None],
                            "volume": [2658, 5843, 10, 0, 5998],
                        }]
                    },
                }]
            }
        }
        d_rows = abf.parse_yahoo_chart_payload(daily_payload, "daily", now_ts=1800000000)
        self.assertEqual([r[0] for r in d_rows], ["2017-07-10", "2017-07-11"])
        self.assertEqual(d_rows[0][5], 2658.0)
        d_novol = abf.parse_yahoo_chart_payload(daily_payload, "daily", drop_volume=True, now_ts=1800000000)
        self.assertEqual([r[5] for r in d_novol], [0.0, 0.0, 0.0])

        # 2. Hourly Yahoo parsing: merges :30 early-close bar and trailing live tick (:07), skips 17:00 ET CME closed-hour flat tick
        hourly_payload = {
            "chart": {
                "result": [{
                    "meta": {"exchangeTimezoneName": "America/New_York", "gmtoffset": -18000},
                    "timestamp": [
                        1798484400,       # 14:00 EST
                        1798488000,       # 15:00 EST
                        1798488000 + 420, # 15:07 EST live tick -> merges into 15:00
                        1798495200,       # 17:00 EST CME maintenance flat tick V=1 -> must skip
                    ],
                    "indicators": {
                        "quote": [{
                            "open": [2710.1, 2711.9, 2711.4, 2712.9],
                            "high": [2712.0, 2712.5, 2713.2, 2712.9],
                            "low": [2709.5, 2711.0, 2710.8, 2712.9],
                            "close": [2711.8, 2711.4, 2712.9, 2712.9],
                            "volume": [5812, 839, 120, 1],
                        }]
                    },
                }]
            }
        }
        h_rows = abf.parse_yahoo_chart_payload(hourly_payload, "hourly", now_ts=1798499000)
        self.assertEqual(len(h_rows), 2)
        self.assertEqual(h_rows[1][0], 1798488000)
        self.assertEqual(h_rows[1][1], 2711.9)  # first open kept
        self.assertEqual(h_rows[1][2], 2713.2)  # max high
        self.assertEqual(h_rows[1][3], 2710.8)  # min low
        self.assertEqual(h_rows[1][4], 2712.9)  # last close
        self.assertEqual(h_rows[1][5], 959.0)   # summed volume

        # 3. Backfill merge prepends strictly older dates with zero overlap
        bf = [["2017-07-07", 1401.3, 1416.7, 1401.3, 1415.8, 0.0], ["2017-07-10", 1415.3, 1418.1, 1405.8, 1408.5, 0.0]]
        merged = abf.merge_backfill_daily_rows(d_rows, bf)
        self.assertEqual([r[0] for r in merged], ["2017-07-07", "2017-07-10", "2017-07-11"])
        self.assertEqual(merged[1][1], 1416.4)  # primary CME row preserved on cutoff date

        # 4. Failover to TradingView CAPITALCOM:RTY when Yahoo raises
        fake_tv = ([[1798484400, 2710.0, 2713.0, 2709.0, 2712.0, 100.0]], False)
        with mock.patch.object(abf, "fetch_yahoo_chart_rows", side_effect=RuntimeError("yahoo 429")), \
             mock.patch.object(cif, "fetch_tv_candles", return_value=fake_tv) as m_tv:
            res = abf.fetch_alt_bars("FUT:RTY1!", "hourly")
            self.assertIn("TradingView", str(res["source"]))
            self.assertEqual(res["rows"], fake_tv[0])
            m_tv.assert_called_once()

        # 5. Cache deduplication
        cache = abf.AltBarsFeedCache(ttl_sec=60.0)
        with mock.patch.object(abf, "fetch_alt_bars", return_value={"symbol": "FUT:RTY1!", "gran": "daily", "rows": merged, "histVer": 3}) as m_fb:
            c1 = cache.get("FUT:RTY1!", "daily")
            c2 = cache.get("FUT:RTY1!", "daily")
            self.assertEqual(c1["rows"], c2["rows"])
            self.assertEqual(m_fb.call_count, 1)

    def test_server_alt_bars_endpoint_and_rty_cache_upgrade(self):
        from unittest import mock
        from py import alt_bars_feeds as abf
        from py import data_sync

        syms = {str(s["id"]): s for s in data_sync.load_all_symbols(ROOT, scope="comm_fut", include_live_coinbase=False)}
        self.assertIn("FUT:RTY1!", syms)
        self.assertEqual(syms["FUT:RTY1!"].get("alt_bars_id"), "FUT:RTY1!")
        self.assertEqual(syms["FUT:RTY1!"].get("hist_ver"), 4)

        fake_daily = {
            "symbol": "FUT:RTY1!",
            "gran": "daily",
            "source": "Yahoo (RTY=F + ^RUT)",
            "rows": [
                ["2015-06-01", 1245.0, 1255.0, 1240.0, 1250.0, 0.0],
                ["2026-04-21", 2805.6, 2828.7, 2767.7, 2775.2, 241283.0],
                ["2026-12-24", 2712.3, 2728.2, 2706.7, 2719.5, 113194.0],
                ["2026-12-28", 2714.1, 2722.0, 2703.9, 2711.4, 72309.0],
            ],
            "exhausted": True,
            "histVer": 4,
            "fetchedMs": 1798488000000,
        }
        fake_hourly = {
            "symbol": "FUT:RTY1!",
            "gran": "hourly",
            "source": "Yahoo (RTY=F)",
            "rows": [[1798488000 - i * 3600, 2710.0, 2715.0, 2705.0, 2712.0, 5000.0] for i in range(60, -1, -1)],
            "exhausted": True,
            "histVer": 4,
            "fetchedMs": 1798488000000,
        }

        with tempfile.TemporaryDirectory() as tmp:
            state_file = Path(tmp) / "user_state.json"
            html_file = Path(tmp) / "market_charts.html"
            html_file.write_text("<!doctype html><html><head></head><body>ok</body></html>", encoding="utf-8")
            store = server.StateStore(state_file)
            httpd = server.MarketChartsServer(("127.0.0.1", 0), html_file, store, verbose=False)
            port = httpd.bound_port
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                base = f"http://127.0.0.1:{port}"
                with mock.patch.object(abf, "fetch_alt_bars", side_effect=lambda sid, g: fake_daily if g == "daily" else fake_hourly):
                    with opener.open(f"{base}/api/alt-bars?id=FUT%3ARTY1%21&gran=daily", timeout=5) as resp:
                        self.assertEqual(resp.status, 200)
                        got = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(got["symbol"], "FUT:RTY1!")
                    self.assertEqual(got["histVer"], 4)
                    self.assertEqual(len(got["rows"]), 4)

                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        opener.open(f"{base}/api/alt-bars?id=US%3AAAPL&gran=daily", timeout=5)
                    self.assertEqual(ctx.exception.code, 400)

                    # Seed stale histVer=3 infected record (with Dec 25/26 ghost bars & stale altFixes)
                    httpd.candles.put(
                        "FUT:RTY1!",
                        "daily",
                        [["2026-12-24", 2712.3, 2728.2, 2706.7, 2719.5, 65528], ["2026-12-25", 2718.5, 2718.5, 2718.5, 2718.5, 3], ["2026-12-26", 2718.5, 2718.5, 2718.5, 2718.5, 2]],
                        alt_fixes=[["2026-04-21", [2800.0, 2810.0, 2790.0, 2805.0, 100.0, "old"]]],
                        fully_loaded=True,
                        hist_ver=3,
                        saved_ms=int(time.time() * 1000),
                    )
                    httpd.candles.put(
                        "FUT:RTY1!",
                        "hourly",
                        [[1798484400, 2710.0, 2711.0, 2709.0, 2710.5, 100]],
                        fully_loaded=True,
                        exhausted=True,
                        hist_ver=3,
                        saved_ms=int(time.time() * 1000),
                    )

                    # Non-forced incremental sync MUST upgrade stale histVer=3 -> histVer=4 and wipe ghost bars / old altFixes
                    status, detail = data_sync.sync_symbol_to_store(httpd.candles, syms["FUT:RTY1!"], tf_mode="all", force=False)
                    self.assertEqual(status, "ok", detail)
                    d_rec = httpd.candles.get("FUT:RTY1!", "daily")
                    h_rec = httpd.candles.get("FUT:RTY1!", "hourly")
                    self.assertEqual(d_rec["histVer"], 4)
                    self.assertEqual([r[0] for r in d_rec["rows"]], ["2015-06-01", "2026-04-21", "2026-12-24", "2026-12-28"])
                    self.assertNotIn("altFixes", d_rec)
                    self.assertEqual(h_rec["histVer"], 4)
                    self.assertEqual(len(h_rec["rows"]), 61)
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_universal_daily_and_hourly_ghost_bar_sanitization(self):
        import datetime
        # 1. FX:XAUUSD — strips Sat/Sun (2026-12-05, 2026-12-06) & Christmas flat V=0 bars, keeps Mon-Fri
        xau_d = [
            ["2026-12-04", 3733.31, 3792.49, 3630.84, 3790.05, 0],
            ["2026-12-05", 3790.05, 3790.05, 3790.05, 3790.05, 0],  # Sat ghost
            ["2026-12-06", 3790.05, 3790.05, 3790.05, 3790.05, 0],  # Sun ghost
            ["2026-12-07", 3791.21, 3821.72, 3755.76, 3767.23, 0],
            ["2026-12-25", 3639.45, 3639.45, 3639.45, 3639.45, 0],  # Christmas flat V=0 ghost
        ]
        self.assertEqual([r[0] for r in data_sync.sanitize_daily_rows("FX:XAUUSD", xau_d)], ["2026-12-04", "2026-12-07"])

        # 2. FX:EURUSD & .DXY & .GDM — strip CNBC Sunday duplicate bars
        eur_d = [
            ["2026-12-04", 1.0812, 1.0859, 1.0789, 1.0826, 0],
            ["2026-12-06", 1.0815, 1.0824, 1.0817, 1.0826, 2197],  # Sun duplicate
            ["2026-12-07", 1.0815, 1.0878, 1.0814, 1.0871, 0],
        ]
        self.assertEqual([r[0] for r in data_sync.sanitize_daily_rows("FX:EURUSD", eur_d)], ["2026-12-04", "2026-12-07"])
        dxy_d = [
            ["2026-12-04", 105.12, 105.31, 104.65, 104.90, 0],
            ["2026-12-06", 104.95, 105.31, 104.65, 104.95, 0],
            ["2026-12-07", 104.95, 105.06, 104.56, 104.64, 0],
        ]
        self.assertEqual([r[0] for r in data_sync.sanitize_daily_rows(".DXY", dxy_d)], ["2026-12-04", "2026-12-07"])
        self.assertEqual([r[0] for r in data_sync.sanitize_daily_rows(".GDM", dxy_d)], ["2026-12-04", "2026-12-07"])

        # 3. US stocks: drop V=0 Sat/Sun/Thanksgiving (US:SPCX) while preserving high-volume Sun-Thu collision (US:RACC)
        spcx_d = [
            ["2026-11-25", 118.47, 128.45, 112.93, 127.44, 146132578],
            ["2026-11-26", 124.60, 129.20, 112.93, 128.96, 0],  # Thanksgiving V=0 ghost
            ["2026-11-27", 131.19, 134.44, 129.10, 133.59, 51364369],
            ["2026-11-28", 134.00, 134.44, 129.10, 132.63, 0],  # Sat V=0 ghost
        ]
        self.assertEqual([r[0] for r in data_sync.sanitize_daily_rows("US:SPCX", spcx_d)], ["2026-11-25", "2026-11-27"])
        racc_d = [
            ["2026-12-03", 8.30, 8.39, 8.21, 8.37, 751363],
            ["2026-12-06", 8.37, 8.38, 8.24, 8.30, 535870],  # real Sun-Thu exchange volume
        ]
        self.assertEqual(len(data_sync.sanitize_daily_rows("US:RACC", racc_d)), 2)

        # 4. Futures: non-US LME non-flat Saturday preserved (FUT:LAL1!), flat V=0 Sat stripped (FUT:LLH1!)
        lal_d = [["2026-12-04", 2831.5, 2853.5, 2800.0, 2848.5, 0], ["2026-12-05", 2847.5, 2859.5, 2846.0, 2856.0, 0]]
        self.assertEqual(len(data_sync.sanitize_daily_rows("FUT:LAL1!", lal_d)), 2)
        llh_d = [["2026-12-04", 11297.8, 11526.1, 11297.8, 11526.1, 0], ["2026-12-05", 11526.1, 11526.1, 11526.1, 11526.1, 0]]
        self.assertEqual([r[0] for r in data_sync.sanitize_daily_rows("FUT:LLH1!", llh_d)], ["2026-12-04"])

        # 5. CN historical 1993 Sat preserved; post-1995 Sat dropped; Crypto 7d (BTC-USD, .CD5, .CD20) preserved
        sz_d = [["1993-08-21", 3.67, 3.67, 3.67, 3.67, 53344], ["2026-12-05", 5.0, 5.1, 4.9, 5.0, 100]]
        self.assertEqual([r[0] for r in data_sync.sanitize_daily_rows("SZ:000507", sz_d)], ["1993-08-21"])
        for c_id in ("BTC-USD", ".CD5", ".CD20", "TOTALES"):
            self.assertEqual(len(data_sync.sanitize_daily_rows(c_id, xau_d)), len(xau_d))

        # 6. Hourly weekend closed-market flat ghost bars stripped across XAU/USD, US stocks, HK stocks, Indices, Futures
        ts_sat_21utc = int(datetime.datetime(2026, 12, 5, 21, 0, tzinfo=datetime.timezone.utc).timestamp())   # Sat 16:00 ET
        ts_sun_13utc = int(datetime.datetime(2026, 12, 6, 13, 0, tzinfo=datetime.timezone.utc).timestamp())   # Sun 08:00 ET
        ts_sun_23utc = int(datetime.datetime(2026, 12, 6, 23, 0, tzinfo=datetime.timezone.utc).timestamp())   # Sun 18:00 ET (FX open)
        xau_h = [
            [ts_sat_21utc, 3790.05, 3790.05, 3790.05, 3790.05, 0],
            [ts_sun_13utc, 3790.05, 3790.05, 3790.05, 3790.05, 0],
            [ts_sun_23utc, 3791.21, 3817.29, 3784.48, 3809.49, 0],
        ]
        self.assertEqual([r[0] for r in data_sync.sanitize_hourly_rows("FX:XAUUSD", xau_h)], [ts_sun_23utc])
        ts_aapl_sat = int(datetime.datetime(2026, 12, 26, 8, 0, tzinfo=datetime.timezone.utc).timestamp())   # Sat 03:00 ET
        ts_aapl_mon = int(datetime.datetime(2026, 12, 28, 15, 0, tzinfo=datetime.timezone.utc).timestamp())  # Mon 10:00 ET
        aapl_h = [
            [ts_aapl_sat, 345.53, 345.53, 345.53, 345.53, 5158242],
            [ts_aapl_mon, 344.00, 345.00, 343.50, 344.50, 2000000],
        ]
        self.assertEqual([r[0] for r in data_sync.sanitize_hourly_rows("US:AAPL", aapl_h)], [ts_aapl_mon])
        ts_hk_sat = int(datetime.datetime(2026, 12, 12, 15, 0, tzinfo=datetime.timezone.utc).timestamp())    # Sat 23:00 HKT
        ts_hk_mon = int(datetime.datetime(2026, 12, 14, 2, 0, tzinfo=datetime.timezone.utc).timestamp())     # Mon 10:00 HKT
        hk_h = [
            [ts_hk_sat, 62.4, 62.4, 62.4, 62.4, 1000],
            [ts_hk_mon, 62.4, 63.0, 62.1, 62.8, 50000],
        ]
        self.assertEqual([r[0] for r in data_sync.sanitize_hourly_rows("HK:9995", hk_h)], [ts_hk_mon])

        # 7. CandleCacheStore automatically sanitizes on put & get
        with tempfile.TemporaryDirectory() as tmp:
            st = data_sync.CandleCacheStore(Path(tmp) / "c.sqlite")
            try:
                st.put("FX:XAUUSD", "daily", xau_d, fully_loaded=True, hist_ver=2)
                rec = st.get("FX:XAUUSD", "daily")
                self.assertEqual([r[0] for r in rec["rows"]], ["2026-12-04", "2026-12-07"])
            finally:
                st.close()

    def test_overnight_session_rollover_trade_dates(self):
        from py import alt_bars_feeds as abf
        from zoneinfo import ZoneInfo

        et = ZoneInfo("America/New_York")

        # 1. Yahoo Finance RTY=F (FUTURE) overnight Globex rollover:
        # Wed 00:00 EST stays 2026-12-30; Wed 22:04 EST rolls to 2026-12-31 (never overwrites Wed);
        # Sun 18:05 EST rolls to Mon 2026-12-28 (never dropped as weekend); Sat/Sun daytime still dropped.
        ts_sat_noon = int(dt.datetime(2026, 12, 26, 12, 0, tzinfo=et).timestamp())
        ts_sun_noon = int(dt.datetime(2026, 12, 27, 12, 0, tzinfo=et).timestamp())
        ts_sun_open = int(dt.datetime(2026, 12, 27, 18, 5, tzinfo=et).timestamp())
        ts_wed_settle = int(dt.datetime(2026, 12, 30, 0, 0, tzinfo=et).timestamp())
        ts_wed_night = int(dt.datetime(2026, 12, 30, 22, 4, tzinfo=et).timestamp())
        now_wed_night = int(dt.datetime(2026, 12, 30, 22, 30, tzinfo=et).timestamp())

        yahoo_fut_payload = {
            "chart": {
                "result": [{
                    "meta": {"symbol": "RTY=F", "instrumentType": "FUTURE", "exchangeTimezoneName": "America/New_York", "gmtoffset": -18000},
                    "timestamp": [ts_sat_noon, ts_sun_noon, ts_sun_open, ts_wed_settle, ts_wed_night],
                    "indicators": {
                        "quote": [{
                            "open": [2710.0, 2710.0, 2714.1, 2705.1, 2663.5],
                            "high": [2710.0, 2710.0, 2722.3, 2712.1, 2664.5],
                            "low": [2710.0, 2710.0, 2703.9, 2653.3, 2656.7],
                            "close": [2710.0, 2710.0, 2712.0, 2663.5, 2657.0],
                            "volume": [0, 0, 103503, 105645, 3266],
                        }]
                    },
                }]
            }
        }
        fut_rows = abf.parse_yahoo_chart_payload(yahoo_fut_payload, "daily", now_ts=now_wed_night)
        self.assertEqual([r[0] for r in fut_rows], ["2026-12-28", "2026-12-30", "2026-12-31"])
        self.assertEqual(fut_rows[1][1], 2705.1)  # Wed open intact
        self.assertEqual(fut_rows[1][4], 2663.5)  # Wed close intact
        self.assertEqual(fut_rows[2][1], 2663.5)  # Thu open clean
        self.assertEqual(fut_rows[2][4], 2657.0)  # Thu close clean

        # 2. CNBC quote trade-date resolution across all asset classes
        nq_rows = [
            ["2026-12-29", 28210.75, 28262.25, 27962.75, 28020.75, 384932.0],
            ["2026-12-30", 28001.00, 28196.00, 27631.00, 27819.25, 350000.0],
        ]
        nq_sym = {"id": "FUT:NQ1!", "provider": "cnbc"}
        nq_q_thu = {
            "rawDate": "2026-12-30",
            "rawLastTime": "2026-12-30T22:33:16.000-0500",
            "px": 27824.75,
            "pc": 27819.25,
            "open": 27810.50,
            "high": 27884.00,
            "low": 27764.50,
            "vol": 24875.0,
            "status": "REG_MKT",
        }
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date(nq_sym, nq_q_thu, nq_rows[-1], nq_rows[-2]), "2026-12-31")
        ok, next_nq, chg = data_sync.apply_batch_quote_to_daily_rows(nq_sym, nq_rows, nq_q_thu)
        self.assertTrue(ok and chg and len(next_nq) == 3)
        self.assertEqual(next_nq[1], nq_rows[1])  # Wed untouched!
        self.assertEqual(next_nq[2], ["2026-12-31", 27810.50, 27884.00, 27764.50, 27824.75, 24875.0])

        # Late settlement print at 18:02 ET before CNBC resets `pc` (still Tue close) -> stays Wed
        nq_q_stale = {**nq_q_thu, "rawLastTime": "2026-12-30T18:02:00.000-0500", "pc": 28020.75}
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date(nq_sym, nq_q_stale, nq_rows[-1], nq_rows[-2]), "2026-12-30")

        # Sun 18:05 ET rolls to Mon; Fri 18:15 ET stays Fri (never rolls to Sat)
        self.assertEqual(
            data_sync.resolve_cnbc_quote_trade_date(nq_sym, {"rawLastTime": "2026-12-27T18:05:00.000-0500", "pc": 28100.0, "open": 28110.0, "status": "REG_MKT"}),
            "2026-12-28",
        )
        self.assertEqual(
            data_sync.resolve_cnbc_quote_trade_date(nq_sym, {"rawLastTime": "2026-12-25T18:15:00.000-0500", "pc": 28100.0, "open": 28110.0, "status": "REG_MKT"}),
            "2026-12-25",
        )

        # Spot FX / Metals roll at 17:00 ET Sun-Thu; overnight indices (.DXY, .BCOM, .SPGSCI) roll at 18:00 ET
        xau_rows = [["2026-12-29", 3593.9, 3623.1, 3537.8, 3541.49, 0.0], ["2026-12-30", 3542.77, 3567.79, 3514.28, 3524.89, 0.0]]
        xau_q = {"rawDate": "2026-12-30", "rawLastTime": "2026-12-30T17:15:00.000-0500", "px": 3571.89, "pc": 3525.19, "open": 3565.12, "high": 3575.26, "low": 3563.25, "vol": 0.0, "status": "REG_MKT"}
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": "FX:XAUUSD"}, xau_q, xau_rows[-1], xau_rows[-2]), "2026-12-31")
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": ".DXY"}, {"rawLastTime": "2026-12-30T22:43:27.000-0500", "pc": 107.0, "open": 106.951, "status": "REG_MKT"}), "2026-12-31")
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": ".BCOM"}, {"rawLastTime": "2026-12-30T22:43:19.000-0500", "pc": 122.226, "open": 124.741, "status": "REG_MKT"}), "2026-12-31")
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": ".SPGSCI"}, {"rawLastTime": "2026-12-30T22:43:25.000-0500", "pc": 609.454, "open": 609.454, "status": "REG_MKT"}), "2026-12-31")

        # Unopened futures quote (O=H=L=V=0, px==pc like @KC.1/@LC.1) must NOT create a fake flat bar
        kc_rows = [["2026-12-29", 289.95, 290.30, 281.60, 282.85, 12059.0], ["2026-12-30", 283.40, 283.90, 279.00, 283.75, 9614.0]]
        ok_kc, rows_kc, chg_kc = data_sync.apply_batch_quote_to_daily_rows(
            {"id": "FUT:KC1!"}, kc_rows,
            {"rawDate": "2026-12-30", "rawLastTime": "2026-12-30T22:33:17.000-0500", "px": 283.75, "pc": 283.75, "open": 0.0, "high": 0.0, "low": 0.0, "vol": 0.0, "status": "REG_MKT"},
        )
        self.assertTrue(ok_kc and (not chg_kc) and len(rows_kc) == 2)

        # US stocks, cash equity indices (.NDX 17:15 ET, .RUT 16:30 ET), 24/7 crypto indices (.CD20), and non-ET local TZ (.HSI +0800, @LCO.1 +0100) NEVER shift
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": "US:AAPL"}, {"rawLastTime": "2026-12-30T20:15:00.000-0500"}), "2026-12-30")
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": ".NDX"}, {"rawLastTime": "2026-12-30T17:15:59.000-0500"}), "2026-12-30")
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": ".CD20"}, {"rawLastTime": "2026-12-30T22:44:14.000-0500"}), "2026-12-30")
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": ".HSI"}, {"rawLastTime": "2026-12-31T11:28:26.000+0800"}), "2026-12-31")
        self.assertEqual(data_sync.resolve_cnbc_quote_trade_date({"id": "FUT:BRN1!"}, {"rawLastTime": "2026-12-31T04:33:25.000+0100"}), "2026-12-31")

    def test_cnbc_futures_daily_overnight_corruption_repair_from_hourly(self):
        import datetime
        from zoneinfo import ZoneInfo

        et = ZoneInfo("America/New_York")

        def mk_1h(y, m, d, hh, o, h, lo, c, v):
            ms = int(datetime.datetime(y, m, d, hh, 0, tzinfo=et).timestamp() * 1000)
            return {
                "tradeTimeinMills": ms,
                "tradeTime": f"{y:04d}{m:02d}{d:02d}{hh:02d}0000",
                "open": f"{o:.4f}",
                "high": f"{h:.4f}",
                "low": f"{lo:.4f}",
                "close": f"{c:.4f}",
                "volume": str(v),
            }

        # 1. NQ1! corrupted 2026-12-30 bar (catalog dict without 'kind', O=27810.50 matches 2026-12-31 Globex open)
        nq_1h = [
            mk_1h(2026, 12, 29, 18, 28001.0, 28022.0, 27977.0, 28003.75, 5352),
            mk_1h(2026, 12, 30, 7, 28147.75, 28196.0, 28129.25, 28178.75, 120000),
            mk_1h(2026, 12, 30, 14, 27740.0, 27764.75, 27631.0, 27719.5, 180000),
            mk_1h(2026, 12, 30, 16, 27797.5, 27810.5, 27780.25, 27801.5, 121821),
            mk_1h(2026, 12, 30, 18, 27810.5, 27884.0, 27764.5, 27799.75, 7677),
        ]
        nq_raw = [
            {"tradeTime": "20261229000000", "open": "28210.75", "high": "28262.25", "low": "27962.75", "close": "28020.75", "volume": "384932"},
            {"tradeTime": "20261230000000", "open": "27810.50", "high": "27884.00", "low": "27764.50", "close": "27819.25", "volume": "22064"},
        ]
        nq_parsed = [
            ["2026-12-29", 28210.75, 28262.25, 27962.75, 28020.75, 384932.0],
            ["2026-12-30", 27810.50, 27884.00, 27764.50, 27819.25, 22064.0],
        ]
        nq_fixed = data_sync.repair_cnbc_futures_daily_rows(
            {"id": "FUT:NQ1!"},
            nq_raw,
            nq_parsed,
            data_sync._rollup_cnbc_futures_hourly_by_trade_date(nq_1h),
        )
        self.assertEqual(nq_fixed[0], nq_parsed[0])
        self.assertEqual(nq_fixed[1], ["2026-12-30", 28001.0, 28196.0, 27631.0, 27819.25, 427173])

        # 2. ES1! corrupted 2026-12-30 bar (O=7387.75 matches 2026-12-31 open)
        es_1h = [
            mk_1h(2026, 12, 29, 18, 7450.0, 7453.75, 7446.5, 7451.25, 5318),
            mk_1h(2026, 12, 30, 7, 7462.75, 7472.0, 7460.0, 7469.75, 400000),
            mk_1h(2026, 12, 30, 14, 7377.0, 7383.75, 7359.0, 7372.75, 500000),
            mk_1h(2026, 12, 30, 16, 7385.75, 7390.5, 7383.25, 7386.0, 214122),
            mk_1h(2026, 12, 30, 18, 7387.75, 7393.5, 7380.0, 7385.25, 6685),
        ]
        es_raw = [{"tradeTime": "20261230000000", "open": "7387.75", "high": "7393.50", "low": "7380.00", "close": "7391.50", "volume": "22926"}]
        es_parsed = [["2026-12-30", 7387.75, 7393.50, 7380.00, 7391.50, 22926.0]]
        es_fixed = data_sync.repair_cnbc_futures_daily_rows(
            {"id": "FUT:ES1!", "kind": "fut"},
            es_raw,
            es_parsed,
            data_sync._rollup_cnbc_futures_hourly_by_trade_date(es_1h),
        )
        self.assertEqual(es_fixed[0], ["2026-12-30", 7450.0, 7472.0, 7359.0, 7391.50, 1119440])

        # 3. CL1! close outside raw H/L (L=77.19 > C=76.36) & KC1! zero raw O/H/L
        cl_1h = [
            mk_1h(2026, 12, 29, 18, 78.77, 78.85, 78.55, 78.57, 30000),
            mk_1h(2026, 12, 30, 9, 78.0, 78.2, 77.0, 77.2, 40000),
            mk_1h(2026, 12, 30, 13, 77.2, 77.4, 76.18, 76.5, 45000),
            mk_1h(2026, 12, 30, 16, 77.1, 77.46, 77.03, 77.43, 28538),
        ]
        cl_fixed = data_sync.repair_cnbc_futures_daily_rows(
            {"id": "FUT:CL1!", "kind": "fut"},
            [{"tradeTime": "20261230000000", "open": "77.43", "high": "79.05", "low": "77.19", "close": "76.36", "volume": "17902"}],
            [["2026-12-30", 77.43, 79.05, 76.36, 76.36, 17902.0]],
            data_sync._rollup_cnbc_futures_hourly_by_trade_date(cl_1h),
        )
        self.assertEqual(cl_fixed[0], ["2026-12-30", 78.77, 78.85, 76.18, 76.36, 143538])

        kc_1h = [
            mk_1h(2026, 12, 30, 5, 283.4, 283.9, 282.0, 282.5, 8000),
            mk_1h(2026, 12, 30, 8, 282.5, 283.2, 279.0, 281.0, 10000),
            mk_1h(2026, 12, 30, 11, 281.0, 283.5, 280.5, 283.0, 9000),
            mk_1h(2026, 12, 30, 13, 283.0, 283.8, 282.8, 283.6, 7507),
        ]
        kc_fixed = data_sync.repair_cnbc_futures_daily_rows(
            {"id": "FUT:KC1!", "kind": "fut"},
            [{"tradeTime": "20261230000000", "open": "0.00", "high": "0.00", "low": "0.00", "close": "283.75", "volume": "0"}],
            [["2026-12-30", 282.85, 283.75, 282.85, 283.75, 0.0]],
            data_sync._rollup_cnbc_futures_hourly_by_trade_date(kc_1h),
        )
        self.assertEqual(kc_fixed[0], ["2026-12-30", 283.4, 283.9, 279.0, 283.75, 34507])

        # 4. Contract-roll day (e.g. BZ1! 1D=expiring Feb contract, 1H=new Mar contract) must NOT be overwritten
        bz_1h = [
            mk_1h(2026, 12, 29, 20, 87.00, 87.00, 86.38, 86.55, 50000),
            mk_1h(2026, 12, 30, 4, 86.22, 86.24, 85.10, 85.19, 50000),
            mk_1h(2026, 12, 30, 14, 84.75, 84.76, 84.11, 84.30, 50000),
            mk_1h(2026, 12, 30, 17, 85.45, 85.61, 85.38, 85.56, 45482),
            mk_1h(2026, 12, 30, 20, 85.57, 87.20, 85.56, 86.35, 12621),
        ]
        bz_parsed = [["2026-12-30", 88.75, 88.92, 86.92, 87.03, 17482.0]]
        bz_fixed = data_sync.repair_cnbc_futures_daily_rows(
            {"id": "FUT:BZ1!", "kind": "fut"},
            [{"tradeTime": "20261230000000", "open": "88.75", "high": "88.92", "low": "86.92", "close": "87.03", "volume": "17482"}],
            bz_parsed,
            data_sync._rollup_cnbc_futures_hourly_by_trade_date(bz_1h),
        )
        self.assertEqual(bz_fixed[0], bz_parsed[0])

        # 5. Batch-quote delta refuses shortcut when cached futures rows have duplicate consecutive Opens (triggers full 1D+1H self-heal)
        ok_dup, _, _ = data_sync.apply_batch_quote_to_daily_rows(
            {"id": "FUT:NQ1!", "kind": "fut"},
            [["2026-12-30", 27810.5, 27884.0, 27764.5, 27819.25, 22064.0], ["2026-12-31", 27810.5, 27884.0, 27726.75, 27741.25, 37808.0]],
            {"rawDate": "2026-12-31", "rawLastTime": "2026-12-31T02:05:00.000-0500", "px": 27740.0, "pc": 27819.25, "open": 27810.5, "high": 27884.0, "low": 27720.0, "vol": 38000.0, "status": "REG_MKT"},
        )
        self.assertFalse(ok_dup)

    def test_hyperliquid_xyz_24_7_symbol_cache_parity(self):
        self.assertTrue(data_sync.is_crypto7d_sym_id("XYZ:CL"))
        self.assertTrue(data_sync.is_crypto7d_sym_id("XYZ:NVDA"))
        self.assertTrue(data_sync.is_crypto7d_sym_id("XYZ:XYZ100"))
        self.assertIsNotNone(data_sync.CANDLE_ID_RE.match("XYZ:CL"))
        self.assertIsNotNone(data_sync.CANDLE_ID_RE.match("XYZ:BRENTOIL"))
        # Weekend bars must be preserved for 24/7 Hyperliquid xyz perpetuals (not stripped as 5-day ghosts)
        sat_sun_rows = [
            ["2026-12-25", 71.0, 72.5, 70.5, 72.0, 12000.0],
            ["2026-12-26", 72.0, 73.0, 71.8, 72.8, 9500.0],
            ["2026-12-27", 72.8, 73.5, 72.4, 73.1, 11000.0],
        ]
        with tempfile.TemporaryDirectory() as tmp:
            cs = data_sync.CandleCacheStore(Path(tmp) / "hl.sqlite")
            try:
                self.assertEqual(cs.put("XYZ:CL", "daily", sat_sun_rows, fully_loaded=True), 3)
                rec = cs.get("XYZ:CL", "daily")
                self.assertIsNotNone(rec)
                self.assertEqual([r[0] for r in rec["rows"]], ["2026-12-25", "2026-12-26", "2026-12-27"])
            finally:
                cs.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
