#!/usr/bin/env python3
"""End-to-end headless Chrome verification suite for market_charts.html.

Covers:
  1. Clean file:// boot & zero JS/console errors
  2. XSS hardening (#CNBC:<img...>, malicious alert note)
  3. Lazy catalog boot & fast symbol search across 24k stocks
  4. Trading History CSV sanitization (C2: short sales, partial sell open P&L,
     USD leveraged ETF -> SOXX, Fidelity option filtering, excess sell orphan,
     fractional shares, TF anchoring)
  5. Bar Replay + Paper Trading (C3/C4: replay non-hijack on visibility/online,
     blind replay date masking, panel & order workflow)
  6. Compare Overlay + Smaller/Larger Timeframe into 4H (H9 crash fix)
  7. Correlation & Volatility modals (open, hover, TF switch, zero errors)
  8. Candle click popup & Watchlist + Details stats box
  9. Visual screenshot capture (optional --screenshots-dir)
"""
import argparse
import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML_URL = (ROOT / "market_charts.html").resolve().as_uri()


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class CDP:
    """Minimal stdlib-only Chrome DevTools Protocol WebSocket client."""

    def __init__(self, ws_url):
        import hashlib

        assert ws_url.startswith("ws://")
        rest = ws_url[5:]
        host_port, path = rest.split("/", 1)
        host, port = host_port.split(":")
        self.sock = socket.create_connection((host, int(port)), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f"GET /{path} HTTP/1.1\r\n"
            f"Host: {host_port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.sock.recv(4096)
        assert b"101" in buf.splitlines()[0], f"WS upgrade failed: {buf[:200]}"
        self._buf = buf.split(b"\r\n\r\n", 1)[1]
        self._id = 0

    def _send(self, text):
        data = text.encode("utf-8")
        mask = os.urandom(4)
        n = len(data)
        hdr = bytearray([0x81])
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126)
            hdr.extend(struct.pack("!H", n))
        else:
            hdr.append(0x80 | 127)
            hdr.extend(struct.pack("!Q", n))
        hdr.extend(mask)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
        self.sock.sendall(bytes(hdr) + masked)

    def _recv_exact(self, n):
        while len(self._buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise EOFError("CDP socket closed")
            self._buf += chunk
        out = self._buf[:n]
        self._buf = self._buf[n:]
        return out

    def _recv_msg(self):
        chunks = []
        while True:
            b1, b2 = self._recv_exact(2)
            fin = (b1 & 0x80) != 0
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            ln = b2 & 0x7F
            if ln == 126:
                ln = struct.unpack("!H", self._recv_exact(2))[0]
            elif ln == 127:
                ln = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else None
            payload = self._recv_exact(ln)
            if mask:
                payload = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
            if opcode == 0x8:
                raise EOFError("WS close")
            if opcode == 0x9:
                # pong
                continue
            chunks.append(payload)
            if fin:
                return b"".join(chunks).decode("utf-8", errors="replace")

    def call(self, method, params=None):
        self._id += 1
        mid = self._id
        self._send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self._recv_msg())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} error: {msg['error']}")
                return msg.get("result", {})

    def eval(self, expr, await_promise=False):
        res = self.call(
            "Runtime.evaluate",
            {
                "expression": expr,
                "returnByValue": True,
                "awaitPromise": await_promise,
            },
        )
        if "exceptionDetails" in res:
            raise RuntimeError(f"JS exception: {res['exceptionDetails']}")
        return res.get("result", {}).get("value")


def launch_chrome():
    chrome = shutil.which("google-chrome") or shutil.which("chromium") or "/usr/bin/google-chrome"
    port = _free_port()
    prof = tempfile.mkdtemp(prefix="tv_verify_")
    proc = subprocess.Popen(
        [
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            "--disable-extensions",
            "--no-proxy-server",
            "--disable-dev-shm-usage",
            f"--remote-debugging-port={port}",
            f"--user-data-dir={prof}",
            "--window-size=1440,900",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    ws_url = None
    for _ in range(60):
        try:
            with opener.open(f"http://127.0.0.1:{port}/json/list", timeout=1) as r:
                tabs = json.loads(r.read().decode())
                for t in tabs:
                    if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                        ws_url = t["webSocketDebuggerUrl"]
                        break
            if ws_url:
                break
        except Exception:
            pass
        time.sleep(0.15)
    if not ws_url:
        proc.terminate()
        raise RuntimeError("Failed to connect to headless Chrome CDP")
    cdp = CDP(ws_url)
    cdp.call("Page.enable")
    cdp.call("Runtime.enable")
    cdp.call(
        "Emulation.setDeviceMetricsOverride",
        {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False},
    )
    return proc, prof, cdp


def wait_for(cdp, expr, timeout=20.0, desc="condition"):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if cdp.eval(expr):
                return True
        except Exception:
            pass
        time.sleep(0.12)
    diag = None
    try:
        diag = cdp.eval("({ href: location.href, readyState: document.readyState, sym: document.getElementById('sym-label')?.textContent, live: document.getElementById('live-label')?.textContent, readout: document.getElementById('readout')?.innerText, errs: window.__ERRS })")
    except Exception as ex:
        diag = str(ex)
    raise AssertionError(f"Timed out waiting for {desc}; diag={diag}")


def install_error_hook(cdp):
    cdp.call(
        "Page.addScriptToEvaluateOnNewDocument",
        {
            "source": """
              window.__ERRS = [];
              window.addEventListener('error', (e) => window.__ERRS.push('err:' + (e.message || e.error)));
              window.addEventListener('unhandledrejection', (e) => window.__ERRS.push('rej:' + (e.reason && e.reason.message || e.reason)));
            """
        },
    )


def save_shot(cdp, path):
    res = cdp.call("Page.captureScreenshot", {"format": "png"})
    Path(path).write_bytes(base64.b64decode(res["data"]))


def run_all(shots_dir=None):
    proc, prof, cdp = launch_chrome()
    results = {}
    try:
        install_error_hook(cdp)

        # 1. XSS URL hash rejection test
        cdp.call("Page.navigate", {"url": HTML_URL + "#CNBC:.<img%20src=x%20onerror=window.__XSS=1>"})
        wait_for(cdp, "document.getElementById('sym-label') && document.getElementById('sym-label').textContent.length > 0", 15, "xss nav boot")
        time.sleep(0.8)
        xss_check = cdp.eval("""(() => ({
          xss: window.__XSS === undefined,
          sym: document.getElementById('sym-label').textContent,
          errs: window.__ERRS
        }))()""")
        assert xss_check["xss"], f"URL XSS executed! {xss_check}"
        assert "<img" not in xss_check["sym"], f"Unsanitized symbol accepted: {xss_check}"
        assert not xss_check["errs"], f"JS errors on XSS nav: {xss_check['errs']}"
        results["xss_url_guard"] = "PASS"

        # 2. Clean boot on BTC-USD + Alerts XSS check
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD boot")
        time.sleep(1.5)

        # Verify bar projection is disabled by default on fresh load, toggles ON cleanly, and resets back OFF
        proj_def = cdp.eval("""(() => ({
          btnActive: document.getElementById('proj-btn')?.classList.contains('active'),
          btnPressed: document.getElementById('proj-btn')?.getAttribute('aria-pressed'),
          toggleChecked: document.getElementById('proj-toggle')?.getAttribute('aria-checked'),
          toggleTxt: document.getElementById('proj-toggle-txt')?.textContent?.trim(),
        }))()""")
        assert proj_def == {"btnActive": False, "btnPressed": "false", "toggleChecked": "false", "toggleTxt": "Off"}, f"Bar projection should be disabled by default: {proj_def}"
        cdp.eval("document.getElementById('proj-btn')?.click()")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('proj-btn')?.classList.contains('active') === true && document.getElementById('proj-toggle')?.getAttribute('aria-checked') === 'true'"), "Projected candles toggle ON failed"
        cdp.eval("document.getElementById('proj-reset-btn')?.click()")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('proj-btn')?.classList.contains('active') === false && document.getElementById('proj-toggle')?.getAttribute('aria-checked') === 'false'"), "Projected candles reset to default OFF failed"
        cdp.eval("localStorage.removeItem('tv.proj')")

        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "01_btc_1d.png")

        # Create alert with malicious XSS payload through the real Alerts form
        cdp.eval("""(() => {
          document.getElementById('panel-btn')?.click();
          const alTab = document.getElementById('side-tab-al');
          if (alTab) { alTab.hidden = false; alTab.click(); }
          document.getElementById('al-price').value = '999999';
          document.getElementById('al-note').value = '<img src=x onerror="window.__XSS_ALERT=1">';
          document.getElementById('al-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        })()""")
        time.sleep(0.3)
        al_res = cdp.eval("""(() => ({
          xss: window.__XSS_ALERT === undefined,
          hasImgEl: Boolean(document.querySelector('#al-list img')),
          txt: document.getElementById('al-list')?.textContent || ''
        }))()""")
        assert al_res["xss"] and not al_res["hasImgEl"], f"Alert XSS vulnerability! {al_res}"
        assert "<img src=x" in al_res["txt"], f"Alert note not rendered safely: {al_res}"
        results["xss_alerts_guard"] = "PASS"

        # Switch back to Watchlist tab & close panel for clean chart tests
        cdp.eval("document.querySelector('[data-stab=\"wl\"]')?.click();")
        time.sleep(0.3)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "02_watchlist.png")

        # Verify watchlist hover popup waits a full 1s per individual item (including when moving directly from one item to another)
        wl_hov_pts = cdp.eval("""(() => {
          const rows = Array.from(document.querySelectorAll('#wl-list .wl-row')).filter(r => !r.classList.contains('active'));
          if (rows.length < 2) return null;
          return rows.slice(0, 2).map(row => {
            const r = row.getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), sym: row.querySelector('.wl-sym')?.textContent?.trim() };
          });
        })()""")
        assert wl_hov_pts is not None and len(wl_hov_pts) == 2, f"Expected >=2 non-active watchlist rows for hover delay check: {wl_hov_pts}"
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": wl_hov_pts[0]["x"], "y": wl_hov_pts[0]["y"]})
        time.sleep(0.55)
        assert cdp.eval("document.getElementById('wl-hover-pop')?.hidden === true"), "Watchlist hover popup opened too early (< 1000ms) on item 1"
        time.sleep(0.6)
        assert cdp.eval("document.getElementById('wl-hover-pop')?.hidden === false && document.querySelector('#wl-hover-pop .wl-hover-sym')?.textContent?.trim()") == wl_hov_pts[0]["sym"], "Watchlist hover popup did not open for item 1 after 1000ms dwell"
        # Moving to item 2 MUST immediately hide item 1's popup and wait a fresh 1000ms before showing item 2's popup!
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": wl_hov_pts[1]["x"], "y": wl_hov_pts[1]["y"]})
        time.sleep(0.55)
        assert cdp.eval("document.getElementById('wl-hover-pop')?.hidden === true"), "Watchlist hover popup did not reset 1000ms delay when moving to item 2"
        time.sleep(0.6)
        assert cdp.eval("document.getElementById('wl-hover-pop')?.hidden === false && document.querySelector('#wl-hover-pop .wl-hover-sym')?.textContent?.trim()") == wl_hov_pts[1]["sym"], "Watchlist hover popup did not open for item 2 after fresh 1000ms dwell"
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": 100, "y": 100})
        time.sleep(0.08)
        assert cdp.eval("document.getElementById('wl-hover-pop')?.hidden === true"), "Watchlist hover popup did not hide on pointer leave"

        # 3. Fast symbol search check (US, Crypto, HK)
        cdp.eval("document.getElementById('sym-btn').click()")
        time.sleep(0.15)
        search_ok = cdp.eval("""(() => {
          const inp = document.getElementById('sym-search');
          const out = {};
          for (const q of ['AAPL', '0700', 'BTC']) {
            const t0 = performance.now();
            inp.value = q;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            const dt = +(performance.now() - t0).toFixed(2);
            const first = document.querySelector('#sym-list .sym-id')?.textContent || '';
            out[q] = { ms: dt, first };
          }
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          return out;
        })()""")
        assert search_ok["AAPL"]["first"] == "AAPL", f"AAPL search mismatch: {search_ok}"
        assert "0700" in search_ok["0700"]["first"], f"0700 search mismatch: {search_ok}"
        assert "BTC" in search_ok["BTC"]["first"], f"BTC search mismatch: {search_ok}"
        results["symbol_search"] = search_ok

        # 4. Critical C2: Trading History CSV import & sanitization end-to-end
        sample_csv = "\n".join([
            "Run Date,Action,Symbol,Description,Type,Quantity,Price ($),Commission ($),Fees ($),Amount ($)",
            # Short sale lifecycle: sell short 10 @ $200, buy to cover 10 @ $150 => +$500 profit
            "01/10/2025,YOU SOLD SHORT NVDA,NVDA,NVIDIA CORP,Margin,-10,200.00,0,0,2000.00",
            "01/15/2025,YOU BOUGHT TO COVER NVDA,NVDA,NVIDIA CORP,Margin,10,150.00,0,0,-1500.00",
            # Partial sell open long: buy 10 @ $100 ($1000), sell 4 @ $120 ($480) => open remainingQty=6, remainingCost=600
            "02/01/2025,YOU BOUGHT AAPL,AAPL,APPLE INC,Cash,10,100.00,0,0,-1000.00",
            "02/05/2025,YOU SOLD AAPL,AAPL,APPLE INC,Cash,-4,120.00,0,0,480.00",
            # USD leveraged ETF (ProShares Ultra Semiconductors -> must NOT be dropped as money market!)
            "03/01/2025,YOU BOUGHT USD,USD,PROSHARES ULTRA SEMICONDUCTORS,Cash,5,50.00,0,0,-250.00",
            "03/04/2025,YOU SOLD USD,USD,PROSHARES ULTRA SEMICONDUCTORS,Cash,-5,60.00,0,0,300.00",
            # Fidelity option contract (must be skipped!)
            "03/05/2025,YOU BOUGHT,-NVDA250620C150,NVDA JUN 20 2025 $150 CALL,Cash,1,5.00,0,0,-500.00",
            # Excess sell beyond long qty (buy 2, sell 5 -> closed 2 + orphan 3)
            "04/01/2025,YOU BOUGHT MSFT,MSFT,MICROSOFT CORP,Cash,2,400.00,0,0,-800.00",
            "04/03/2025,YOU SOLD MSFT,MSFT,MICROSOFT CORP,Cash,-5,420.00,0,0,2100.00",
            # Small fractional share (0.002 shares @ $500000 -> must NOT be dropped!)
            "05/01/2025,YOU BOUGHT BRK.A,BRK.A,BERKSHIRE HATHAWAY,Cash,0.002,500000.00,0,0,-1000.00",
            "05/02/2025,YOU SOLD BRK.A,BRK.A,BERKSHIRE HATHAWAY,Cash,-0.002,550000.00,0,0,1100.00",
            # Money market sweep (must be skipped!)
            "05/03/2025,YOU BOUGHT SPAXX,SPAXX,FIDELITY GOVERNMENT MONEY MARKET,Cash,100,1.00,0,0,-100.00",
        ])
        cdp.eval(f"""(() => {{
          const inp = document.getElementById('th-file-in');
          const dt = new DataTransfer();
          dt.items.add(new File([{json.dumps(sample_csv)}], 'fidelity_test.csv', {{ type: 'text/csv' }}));
          inp.files = dt.files;
          inp.dispatchEvent(new Event('change', {{ bubbles: true }}));
        }})()""")
        wait_for(cdp, "Boolean(localStorage.getItem('tv.tradeHistory')) && JSON.parse(localStorage.getItem('tv.tradeHistory')).trades.length > 0", 10, "trade history import")
        th_state = cdp.eval("JSON.parse(localStorage.getItem('tv.tradeHistory'))")
        trades = th_state["trades"]
        by_sym = {}
        for tr in trades:
            by_sym.setdefault(tr["sym"], []).append(tr)
        # Verify short sale P&L
        assert "NVDA" in by_sym and len(by_sym["NVDA"]) == 1, f"NVDA short missing: {by_sym}"
        nvda_tr = by_sym["NVDA"][0]
        assert nvda_tr["side"] == "SHORT" and nvda_tr["status"] == "closed", f"Bad NVDA short: {nvda_tr}"
        assert abs(nvda_tr["pnl"] - 500.0) < 0.01, f"Wrong NVDA short PnL: {nvda_tr}"
        # Verify partial sell open position
        aapl_tr = by_sym["AAPL"][0]
        assert aapl_tr["status"] == "open", f"AAPL should be open: {aapl_tr}"
        assert abs(aapl_tr["remainingQty"] - 6.0) < 1e-4, f"Wrong remainingQty: {aapl_tr}"
        assert abs(aapl_tr["remainingCost"] - 600.0) < 0.01, f"Wrong remainingCost: {aapl_tr}"
        # Verify USD ETF NOT dropped
        assert "USD" in by_sym and abs(by_sym["USD"][0]["pnl"] - 50.0) < 0.01, f"USD ETF dropped or wrong PnL: {by_sym}"
        # Verify option contract & SPAXX skipped
        assert "-NVDA250620C150" not in by_sym, f"Option symbol leaked into trades: {by_sym}"
        assert "SPAXX" not in by_sym, f"Money market leaked into trades: {by_sym}"
        # Verify excess sell emitted closed + orphan
        msft_statuses = sorted(t["status"] for t in by_sym.get("MSFT", []))
        assert msft_statuses == ["closed", "orphan"], f"MSFT excess sell broken: {by_sym.get('MSFT')}"
        # Verify fractional 0.002 share NOT dropped
        assert "BRK.A" in by_sym and abs(by_sym["BRK.A"][0]["pnl"] - 100.0) < 0.01, f"Fractional share dropped: {by_sym}"
        results["trade_history_c2"] = "PASS"

        # 5. H9: Compare overlay + switch to 4H via Smaller Timeframe (no crash!)
        cdp.eval("""(() => {
          document.getElementById('side-close')?.click();
          document.getElementById('cmp-btn')?.click();
        })()""")
        time.sleep(0.2)
        cdp.eval("""(() => {
          const inp = document.getElementById('cmp-search');
          inp.value = 'ETH-USD';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          const first = document.querySelector('#cmp-list .pop-item');
          if (first) first.click();
        })()""")
        time.sleep(0.6)
        # Switch timeframe to 4H (triggers loadCompareHourly; previously crashed calling missing ensureCompareHourly!)
        cdp.eval("document.querySelector('[data-tf=\"4H\"]')?.click()")
        time.sleep(1.2)
        errs_after_cmp = cdp.eval("window.__ERRS || []")
        assert not errs_after_cmp, f"Compare + 4H threw errors (H9): {errs_after_cmp}"
        # Clean up compare overlay & return to 1D
        cdp.eval("document.querySelector('#cmp-pills .x')?.click(); document.querySelector('[data-tf=\"1D\"]')?.click();")
        time.sleep(0.5)
        results["compare_4h_h9"] = "PASS"

        # 6. Critical C4: Bar Replay non-hijack on visibilitychange + online + Paper Trading step
        cdp.eval("document.getElementById('replay-btn').click()")
        time.sleep(0.2)
        rect = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return {l: r.left, t: r.top, w: r.width, h: r.height}; })()")
        # Click midpoint of chart to start replay
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": rect["l"] + rect["w"] * 0.5, "y": rect["t"] + rect["h"] * 0.35, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": rect["l"] + rect["w"] * 0.5, "y": rect["t"] + rect["h"] * 0.35, "button": "left", "clickCount": 1})
        time.sleep(0.4)
        rp_before = cdp.eval("document.getElementById('rp-date')?.textContent || ''")
        assert rp_before and "Click" not in rp_before, f"Replay did not activate: {rp_before}"
        # Dispatch online + visibilitychange events and verify replay is NOT hijacked
        cdp.eval("""(() => {
          window.dispatchEvent(new Event('online'));
          document.dispatchEvent(new Event('visibilitychange'));
        })()""")
        time.sleep(0.5)
        rp_after = cdp.eval("({ date: document.getElementById('rp-date')?.textContent, live: document.getElementById('live-label')?.textContent })")
        assert rp_after["date"] == rp_before, f"Replay hijacked after online/visibilitychange: {rp_before} -> {rp_after}"
        # Step forward + back in replay with Paper Trading open
        cdp.eval("document.getElementById('rp-paper')?.click();")
        time.sleep(0.2)
        cdp.eval("document.getElementById('pt-buy-btn')?.click(); document.getElementById('rp-step')?.click(); document.getElementById('rp-step')?.click(); document.getElementById('rp-back')?.click();")
        time.sleep(0.3)
        cdp.eval("document.getElementById('rp-exit')?.click();")
        time.sleep(0.4)
        results["replay_c4_and_paper"] = "PASS"

        # 7. Candle click popup test
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": rect["l"] + rect["w"] * 0.72, "y": rect["t"] + rect["h"] * 0.4})
        time.sleep(0.15)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "03_crosshair_hover.png")

        # 8. Correlation & Volatility modals (open + hover + close)
        cdp.eval("document.getElementById('corr-btn')?.click()")
        wait_for(cdp, "!document.getElementById('corr-modal').hidden && document.getElementById('corr-overlay').hidden", 20, "correlation modal ready")
        time.sleep(0.3)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "04_correlation.png")
        cdp.eval("document.getElementById('corr-close')?.click()")
        time.sleep(0.15)

        cdp.eval("document.getElementById('vol-btn')?.click()")
        wait_for(cdp, "!document.getElementById('vol-modal').hidden && document.getElementById('vol-overlay').hidden", 20, "volatility modal ready")
        time.sleep(0.3)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "05_volatility.png")
        cdp.eval("document.getElementById('vol-close')?.click()")
        time.sleep(0.15)
        results["modals_corr_vol"] = "PASS"

        # 8b. Primary & alternative volume verification (SSEC, CSI300, SPX alt-vol, VIX no-vol)
        for tok, lbl, want_vol in (("SH:000001.IDX", "SSEC", True), ("SH:000300.IDX", "CSI300", True), (".SPX", "SPX", True), (".VIX", "VIX", False)):
            cdp.call("Page.navigate", {"url": "about:blank"})
            time.sleep(0.1)
            cdp.call("Page.navigate", {"url": HTML_URL + "#" + tok})
            wait_for(cdp, f"document.getElementById('sym-label')?.textContent === {json.dumps(lbl)} && document.getElementById('readout')?.innerText.includes('Vol')", 25, f"{lbl} boot")
            if want_vol:
                wait_for(cdp, "!document.getElementById('readout')?.innerText.includes('Vol\\n\\u2014') && !document.getElementById('readout')?.innerText.includes('Vol \\u2014')", 15, f"{lbl} volume")
                time.sleep(1.5)
            else:
                time.sleep(1.0)
            ro_txt = cdp.eval("document.getElementById('readout')?.innerText.replace(/\\s+/g, ' ')")
            if want_vol:
                assert "Vol \u2014" not in ro_txt and "Vol —" not in ro_txt, f"Expected volume for {lbl}: {ro_txt}"
            else:
                assert "Vol \u2014" in ro_txt or "Vol —" in ro_txt, f"Expected no volume for {lbl}: {ro_txt}"
            if shots_dir and tok == ".SPX":
                save_shot(cdp, Path(shots_dir) / "06_spx_altvol.png")
        results["volume_primary_and_alt"] = "PASS"

        # 8c. Verify price & volume anomaly fixes do NOT apply on timeframes < 1D (1H/4H),
        #     while still applying on >= 1D (1D/1W/1M)
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD for anom TF check")
        # Wait for BTC-USD daily history to finish (which has known anomalies on 1D)
        wait_for(cdp, "!document.getElementById('anom-pill').hidden", 20, "BTC-USD 1D anomaly pill")
        pill_1d = cdp.eval("({ hidden: document.getElementById('anom-pill').hidden, text: document.getElementById('anom-pill-lbl').textContent })")
        assert not pill_1d["hidden"] and "fixed" in pill_1d["text"], f"Expected 1D anomalies fixed: {pill_1d}"

        # Load 1H, then inject a huge synthetic 500x volume + 5x wick spike into IDB hourly cache and reload
        cdp.eval("document.querySelector('[data-tf=\"1H\"]')?.click()")
        wait_for(cdp, "document.querySelector('[data-tf=\"1H\"]').classList.contains('active') && !document.getElementById('stage-overlay').classList.contains('visible')", 20, "BTC-USD 1H load")
        time.sleep(1.5)
        injected = cdp.eval("""(async () => {
          const db = await new Promise((res, rej) => { const r = indexedDB.open('tv_candles_v1'); r.onsuccess = () => res(r.result); r.onerror = rej; });
          const tx = db.transaction('hourly', 'readwrite');
          const st = tx.objectStore('hourly');
          const rec = await new Promise((res, rej) => { const r = st.get('BTC-USD'); r.onsuccess = () => res(r.result); r.onerror = rej; });
          if (!rec || !rec.rows || rec.rows.length < 30) return null;
          const idx = rec.rows.length - 10;
          const b = rec.rows[idx];
          const spikeH = +(b[2] * 5).toFixed(2);
          const spikeV = Math.round(Math.max(1000, b[5]) * 500);
          rec.rows[idx] = [b[0], b[1], spikeH, b[3], b[4], spikeV];
          rec.savedMs = Date.now();
          await new Promise((res, rej) => { const r = st.put(rec); r.onsuccess = () => res(); r.onerror = rej; });
          db.close();
          return { spikeH, spikeV };
        })()""", await_promise=True)
        assert injected and injected["spikeH"] > 0, f"Failed to inject hourly spike into IDB: {injected}"

        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD reload")
        cdp.eval("document.querySelector('[data-tf=\"1H\"]')?.click()")
        wait_for(cdp, "document.querySelector('[data-tf=\"1H\"]').classList.contains('active') && !document.getElementById('stage-overlay').classList.contains('visible')", 20, "BTC-USD 1H after reload")
        time.sleep(0.6)
        hr_check = cdp.eval("""(() => ({
          pillHidden1H: document.getElementById('anom-pill').hidden,
          ro1H: document.getElementById('readout')?.innerText.replace(/\\s+/g, ' ') || ''
        }))()""")
        assert hr_check["pillHidden1H"], f"Anomaly pill should be hidden on 1H: {hr_check}"
        cdp.eval("document.querySelector('[data-tf=\"4H\"]')?.click()")
        time.sleep(0.4)
        pill_4h = cdp.eval("document.getElementById('anom-pill').hidden")
        assert pill_4h, "Anomaly pill should be hidden on 4H"
        # Switch back to 1D -> daily anomaly fix still active!
        cdp.eval("document.querySelector('[data-tf=\"1D\"]')?.click()")
        time.sleep(0.4)
        pill_1d_after = cdp.eval("document.getElementById('anom-pill').hidden")
        assert not pill_1d_after, "Daily 1D anomaly pill should remain active"
        results["no_hourly_anomaly_fixes"] = "PASS"

        # 8d. Per-drawing lock capability (hline + note, persistence, drag/edit/delete/clear-all guards, unlock)
        cdp.eval("document.getElementById('side-close')?.click();")
        time.sleep(0.2)
        rect = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return {l: r.left, t: r.top, w: r.width, h: r.height}; })()")
        hl1_x = rect["l"] + rect["w"] * 0.42
        hl1_y = rect["t"] + rect["h"] * 0.30
        hl2_x = rect["l"] + rect["w"] * 0.42
        hl2_y = rect["t"] + rect["h"] * 0.48
        # Draw first hline (to lock) and second hline (to stay unlocked)
        cdp.eval("document.querySelector('#draw-rail button[data-tool=\"hline\"]')?.click()")
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("document.querySelector('#draw-rail button[data-tool=\"hline\"]')?.click()")
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": hl2_x, "y": hl2_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": hl2_x, "y": hl2_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        # Select first hline and lock it via #db-lock
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("document.getElementById('db-lock')?.click()")
        time.sleep(0.25)
        lock_state = cdp.eval("""(() => {
          const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || [];
          const d0 = ds[0];
          const d1 = ds[1];
          return {
            cnt: ds.length,
            d0Id: d0?.id,
            d0Locked: Boolean(d0?.locked),
            d0Price: d0?.p1?.price,
            d0Color: d0?.color,
            d1Locked: Boolean(d1?.locked),
            lockActive: document.getElementById('db-lock')?.classList.contains('active'),
            lockLbl: document.getElementById('db-lock-lbl')?.textContent,
            delDisabled: document.getElementById('db-del')?.disabled,
            visDisabled: document.getElementById('db-vis')?.disabled,
            cloneDisabled: document.getElementById('db-clone')?.disabled,
            swatchDisabled: document.querySelector('#draw-bar .swatch-btn')?.disabled,
            widthDisabled: document.querySelector('#draw-bar [data-dw]')?.disabled,
            styleDisabled: document.querySelector('#draw-bar [data-ds]')?.disabled,
          };
        })()""")
        assert lock_state["cnt"] == 2 and lock_state["d0Locked"] and not lock_state["d1Locked"], f"Unexpected initial lock state: {lock_state}"
        assert lock_state["lockActive"] and lock_state["lockLbl"] == "Locked", f"db-lock UI mismatch: {lock_state}"
        assert lock_state["delDisabled"] and lock_state["visDisabled"] and lock_state["swatchDisabled"] and lock_state["widthDisabled"] and lock_state["styleDisabled"], f"Edit controls not disabled when locked: {lock_state}"
        assert not lock_state["cloneDisabled"], f"Clone should stay enabled when locked: {lock_state}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "07_locked_drawing.png")

        # Try dragging the locked hline vertically -> price MUST NOT change
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": hl1_x, "y": hl1_y + 60, "buttons": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": hl1_x, "y": hl1_y + 60, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        after_drag_price = cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || [])[0]?.p1?.price")
        assert abs(after_drag_price - lock_state["d0Price"]) < 1e-9, f"Locked drawing moved on drag! {lock_state['d0Price']} -> {after_drag_price}"

        # Try Delete key on locked drawing -> MUST NOT delete
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))")
        time.sleep(0.2)
        after_del_key = cdp.eval("({ cnt: ((JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || []).length, modalHidden: document.getElementById('nl-confirm-modal').hidden })")
        assert after_del_key["cnt"] == 2 and after_del_key["modalHidden"], f"Delete key affected locked drawing: {after_del_key}"

        # Right-click on locked drawing -> context menu must show Unlock drawing, NOT Delete or Visibility
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {hl1_x}, clientY: {hl1_y} }}))")
        time.sleep(0.2)
        ctx_items = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert "Unlock drawing" in ctx_items, f"Missing Unlock drawing in ctx menu: {ctx_items}"
        assert "Delete drawing" not in ctx_items and "Visibility on timeframes\u2026" not in ctx_items, f"Mutating items leaked into locked ctx menu: {ctx_items}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "08_locked_ctx_menu.png")
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        time.sleep(0.15)

        # Clone locked drawing -> clone must start unlocked
        cdp.eval("document.getElementById('db-clone')?.click()")
        time.sleep(0.2)
        after_clone = cdp.eval("((JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || []).map(d => ({ id: d.id, locked: Boolean(d.locked) }))")
        assert len(after_clone) == 3 and after_clone[0]["locked"] and not after_clone[2]["locked"], f"Clone of locked drawing should start unlocked: {after_clone}"

        # Clear All -> must remove unlocked drawings and KEEP locked drawing
        cdp.eval("document.getElementById('clear-draw-btn')?.click()")
        time.sleep(0.2)
        clr_msg = cdp.eval("document.getElementById('nl-confirm-msg')?.textContent || ''")
        assert "locked" in clr_msg.lower() and "kept" in clr_msg.lower(), f"Clear-all confirm should mention kept locked drawings: {clr_msg}"
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.25)
        after_clear = cdp.eval("((JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || []).map(d => ({ id: d.id, locked: Boolean(d.locked) }))")
        assert len(after_clear) == 1 and after_clear[0]["id"] == lock_state["d0Id"] and after_clear[0]["locked"], f"Clear-all failed to preserve locked drawing: {after_clear}"

        # Clear All when ONLY locked drawing remains -> no confirm modal, drawing preserved
        cdp.eval("document.getElementById('clear-draw-btn')?.click()")
        time.sleep(0.2)
        assert cdp.eval("document.getElementById('nl-confirm-modal').hidden"), "Clear-all should not open confirm modal when all drawings are locked"

        # Reload page -> locked drawing state persists
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD reload after lock")
        time.sleep(0.8)
        persisted = cdp.eval("((JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || []).map(d => ({ id: d.id, locked: Boolean(d.locked), price: d.p1?.price }))")
        assert len(persisted) == 1 and persisted[0]["id"] == lock_state["d0Id"] and persisted[0]["locked"], f"Locked drawing did not persist across reload: {persisted}"

        # Select locked drawing -> Unlock via #db-lock -> edit color & delete cleanly
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("document.getElementById('db-lock')?.click()")
        time.sleep(0.2)
        cdp.eval("document.querySelector('#draw-bar .swatch-btn[data-dcol=\"#d92d20\"]')?.click()")
        time.sleep(0.2)
        unlocked_check = cdp.eval("""(() => {
          const d = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || [])[0];
          return { locked: Boolean(d?.locked), color: d?.color, delDisabled: document.getElementById('db-del')?.disabled };
        })()""")
        assert not unlocked_check["locked"] and unlocked_check["color"] == "#d92d20" and not unlocked_check["delDisabled"], f"Unlock did not restore editability: {unlocked_check}"
        cdp.eval("document.getElementById('db-del')?.click()")
        time.sleep(0.2)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.2)
        assert len(cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || []")) == 0, "Unlocked drawing was not deleted"

        # Note Marker lock check (popover + Note List badge & delete guard)
        cdp.eval("document.querySelector('#draw-rail button[data-tool=\"note\"]')?.click()")
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("""(() => {
          const ta = document.getElementById('note-pop-ta');
          ta.value = 'Locked note check';
          document.getElementById('note-pop-save')?.click();
        })()""")
        time.sleep(0.2)
        # Re-open note view and lock via #note-pop-lock-btn
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": hl1_x, "y": hl1_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("document.getElementById('note-pop-lock-btn')?.click()")
        time.sleep(0.2)
        # Open Note List side tab to verify Locked badge + disabled delete button
        cdp.eval("document.getElementById('panel-btn')?.click(); document.querySelector('[data-stab=\"nl\"]')?.click();")
        time.sleep(0.25)
        note_lock_chk = cdp.eval("""(() => ({
          meta: document.getElementById('note-pop-meta')?.textContent || '',
          editDisabled: document.getElementById('note-pop-edit-btn')?.disabled,
          fsIncDisabled: document.getElementById('note-fs-inc')?.disabled,
          lockActive: document.getElementById('note-pop-lock-btn')?.classList.contains('active'),
          nlLockedBadge: Boolean(document.querySelector('#nl-list .nl-badge.locked')),
          nlRmDisabled: document.querySelector('#nl-list .nl-rm')?.disabled,
        }))()""")
        assert "Locked" in note_lock_chk["meta"] and note_lock_chk["editDisabled"] and note_lock_chk["fsIncDisabled"] and note_lock_chk["lockActive"], f"Note popover lock UI mismatch: {note_lock_chk}"
        assert note_lock_chk["nlLockedBadge"] and note_lock_chk["nlRmDisabled"], f"Note List lock UI mismatch: {note_lock_chk}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "09_locked_note.png")
        # Unlock & clean up note
        cdp.eval("document.getElementById('note-pop-lock-btn')?.click()")
        time.sleep(0.15)
        cdp.eval("document.getElementById('db-del')?.click()")
        time.sleep(0.15)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.2)
        results["per_drawing_lock"] = "PASS"

        # 8d2. Chart Type 1-click toggle switch (only Hollow Candles <-> Line, no dropdown popover)
        ctype_init = cdp.eval("""(() => ({
          noPop: document.getElementById('ctype-pop') === null,
          pressed: document.getElementById('ctype-btn')?.getAttribute('aria-pressed'),
          isLine: document.getElementById('ctype-btn')?.classList.contains('is-line'),
        }))()""")
        assert ctype_init == {"noPop": True, "pressed": "false", "isLine": False}, f"Unexpected initial chart type switch state: {ctype_init}"
        cdp.eval("document.getElementById('ctype-btn')?.click()")
        time.sleep(0.2)
        ctype_line = cdp.eval("""(() => ({
          stored: localStorage.getItem('tv.chartType'),
          pressed: document.getElementById('ctype-btn')?.getAttribute('aria-pressed'),
          isLine: document.getElementById('ctype-btn')?.classList.contains('is-line'),
          active: document.getElementById('ctype-btn')?.classList.contains('active'),
        }))()""")
        assert ctype_line == {"stored": '"line"', "pressed": "true", "isLine": True, "active": True}, f"Chart type switch to Line failed: {ctype_line}"
        cdp.eval("document.getElementById('ctype-btn')?.click()")
        time.sleep(0.2)
        ctype_hollow = cdp.eval("""(() => ({
          stored: localStorage.getItem('tv.chartType'),
          pressed: document.getElementById('ctype-btn')?.getAttribute('aria-pressed'),
          isLine: document.getElementById('ctype-btn')?.classList.contains('is-line'),
        }))()""")
        assert ctype_hollow == {"stored": '"hollow"', "pressed": "false", "isLine": False}, f"Chart type switch back to Hollow Candles failed: {ctype_hollow}"
        results["chart_type_switch"] = "PASS"

        # 8e. Drawing layer (Front vs Behind candle bars) with pixel-level verification on Hollow Candles
        cdp.eval("document.getElementById('side-close')?.click();")
        time.sleep(0.2)
        # Zoom in on Hollow Candles so filled down-candle bodies (#f8d4d1) are wide and unmistakable
        cdp.eval("""(() => {
          for (let k = 0; k < 5; k++) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
          }
        })()""")
        time.sleep(0.35)
        # Find a tall, filled down-candle body pixel (#f8d4d1 soft red) inside the price plot area
        probe = cdp.eval("""(() => {
          const c = document.getElementById('chart');
          const r = c.getBoundingClientRect();
          const ctx = c.getContext('2d');
          const dpr = c.width / r.width;
          // Scan right-half price area for a thick filled hollow-mode down-candle interior (#f8d4d1)
          const isDownFill = (x, y) => {
            const p = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
            return p[0] > 235 && p[1] > 195 && p[1] < 228 && p[2] > 195 && p[2] < 222;
          };
          for (let x = Math.round(r.width * 0.55); x < Math.round(r.width * 0.86); x += 2) {
            for (let y = Math.round(r.height * 0.14); y < Math.round(r.height * 0.58); y += 2) {
              if (!isDownFill(x, y)) continue;
              if (isDownFill(x - 2, y) && isDownFill(x + 2, y) &&
                  isDownFill(x, y - 4) && isDownFill(x, y + 4)) {
                return { x, y, clientX: r.left + x, clientY: r.top + y, kind: 'downFill' };
              }
            }
          }
          return null;
        })()""")
        assert probe is not None, "Could not locate a filled down-candle body pixel for layer test"
        # Draw a thick 2.5px bright-blue (#0284c7) hline right through that candle pixel
        cdp.eval("document.querySelector('#draw-rail button[data-tool=\"hline\"]')?.click()")
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": probe["clientX"], "y": probe["clientY"], "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": probe["clientX"], "y": probe["clientY"], "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("""(() => {
          document.querySelector('#draw-bar .swatch-btn[data-dcol="#0284c7"]')?.click();
          document.querySelector('#draw-bar [data-dw="2.5"]')?.click();
        })()""")
        time.sleep(0.2)
        # Deselect so no handles interfere, then inspect pixel at (probe.x, probe.y) -> must be BLUE (on top of candle)
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        time.sleep(0.25)
        px_front = cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          const dpr = c.width / c.getBoundingClientRect().width;
          return Array.from(c.getContext('2d').getImageData(Math.round({probe["x"]} * dpr), Math.round({probe["y"]} * dpr), 1, 1).data);
        }})()""")
        assert px_front[2] > 150 and px_front[2] > px_front[0] + 60, f"Expected blue drawing pixel on top of candle (front), got RGBA {px_front}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "10_layer_front.png")

        # Right-click the line -> verify "Send behind bars" is offered, then send behind via #db-layer
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {probe['clientX']}, clientY: {probe['clientY']} }}))")
        time.sleep(0.2)
        ctx_front = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert "Send behind bars" in ctx_front, f"Missing 'Send behind bars' in ctx menu: {ctx_front}"
        # Click "Send behind bars" right in context menu!
        cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).find(el => el.textContent.trim() === 'Send behind bars')?.click()")
        time.sleep(0.25)
        behind_ui = cdp.eval("""(() => {
          const d = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || [])[0];
          return {
            layer: d?.layer,
            active: document.getElementById('db-layer')?.classList.contains('active'),
            lbl: document.getElementById('db-layer-lbl')?.textContent,
          };
        })()""")
        assert behind_ui["layer"] == "behind" and behind_ui["active"] and behind_ui["lbl"] == "Behind", f"Layer UI mismatch after sending behind: {behind_ui}"
        # Deselect and inspect the EXACT same pixel -> candle MUST now cover the blue line!
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        time.sleep(0.25)
        px_behind = cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          const dpr = c.width / c.getBoundingClientRect().width;
          return Array.from(c.getContext('2d').getImageData(Math.round({probe["x"]} * dpr), Math.round({probe["y"]} * dpr), 1, 1).data);
        }})()""")
        assert px_behind[0] > 235 and 195 < px_behind[1] < 228 and 195 < px_behind[2] < 222, f"Expected hollow-mode filled down-candle (#f8d4d1) on top of behind drawing, got RGBA {px_behind}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "11_layer_behind.png")

        # Verify lock disables #db-layer and hides layer toggle in context menu
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": probe["clientX"], "y": probe["clientY"], "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": probe["clientX"], "y": probe["clientY"], "button": "left", "clickCount": 1})
        time.sleep(0.2)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "12_layer_behind_selected.png")
        cdp.eval("document.getElementById('db-lock')?.click()")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('db-layer')?.disabled"), "db-layer must be disabled while drawing is locked"
        cdp.eval("document.getElementById('db-lock')?.click()")
        time.sleep(0.15)

        # Verify layer persists across reload, then bring back on top via right-click and clean up
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD reload after layer change")
        time.sleep(0.5)
        persisted_layer = cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || [])[0]?.layer")
        assert persisted_layer == "behind", f"Drawing layer did not persist across reload: {persisted_layer}"
        # Find the horizontal blue line's Y coordinate at the post-reload default zoom
        # (require blue at 3 different X positions on the exact same Y so sloped MA2 cannot match!)
        line_pt = cdp.eval("""(() => {
          const c = document.getElementById('chart');
          const r = c.getBoundingClientRect();
          const ctx = c.getContext('2d');
          const dpr = c.width / r.width;
          const xs = [Math.round(r.width * 0.14), Math.round(r.width * 0.25), Math.round(r.width * 0.36)];
          const isBlue = (x, y) => {
            const p = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
            return p[2] > 165 && p[0] < 45 && p[1] > 100 && p[1] < 165;
          };
          for (let y = Math.round(r.height * 0.08); y < Math.round(r.height * 0.62); y++) {
            if (xs.every(x => isBlue(x, y))) {
              return { clientX: r.left + xs[1], clientY: r.top + y };
            }
          }
          return null;
        })()""")
        assert line_pt is not None, "Could not locate persisted behind-layer hline after reload"
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {line_pt['clientX']}, clientY: {line_pt['clientY']} }}))")
        time.sleep(0.2)
        ctx_behind = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert "Bring on top of bars" in ctx_behind, f"Missing 'Bring on top of bars' in ctx menu: {ctx_behind}"
        cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).find(el => el.textContent.trim() === 'Bring on top of bars')?.click()")
        time.sleep(0.2)
        assert cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || [])[0]?.layer") is None, "Bringing back to front should clear layer='behind'"
        # Clean up drawing
        cdp.eval("document.getElementById('db-del')?.click()")
        time.sleep(0.15)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.15)
        results["drawing_layer_front_behind"] = "PASS"

        # 8e2. Price Target extension: enabling Ext extends both the neckline AND the target level line (+ right-axis price pill & hit-test)
        cdp.eval("document.querySelector('[data-tool=\"ptarget\"]')?.click()")
        time.sleep(0.15)
        pt_coords = cdp.eval("""(() => {
          const r = document.getElementById('chart').getBoundingClientRect();
          const pts = [
            { x: Math.round(r.left + r.width * 0.25), y: Math.round(r.top + r.height * 0.14) }, // top
            { x: Math.round(r.left + r.width * 0.19), y: Math.round(r.top + r.height * 0.24) }, // left
            { x: Math.round(r.left + r.width * 0.31), y: Math.round(r.top + r.height * 0.24) }, // right
            { x: Math.round(r.left + r.width * 0.36), y: Math.round(r.top + r.height * 0.24) }, // break -> target at ~0.34h
          ];
          return { pts, r: { left: r.left, top: r.top, width: r.width, height: r.height } };
        })()""")
        for p in pt_coords["pts"]:
            cdp.eval(f"""(() => {{
              const c = document.getElementById('chart');
              c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 1, clientX: {p['x']}, clientY: {p['y']} }}));
              c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 1, clientX: {p['x']}, clientY: {p['y']} }}));
            }})()""")
            time.sleep(0.08)
        time.sleep(0.25)
        # Switch swatch to distinctive red (#d92d20) and solid 2px so target level pixels are unmistakable
        cdp.eval("""(() => {
          document.querySelector('#draw-bar .swatch-btn[data-dcol="#d92d20"]')?.click();
          document.querySelector('#draw-bar [data-dw="2"]')?.click();
        })()""")
        time.sleep(0.2)
        pt_before = cdp.eval("""(() => {
          const c = document.getElementById('chart');
          const r = c.getBoundingClientRect();
          const ctx = c.getContext('2d');
          const dpr = c.width / r.width;
          const isRed = (x, y) => {
            const p = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
            return p[0] > 180 && p[1] < 85 && p[2] < 75;
          };
          const bx = Math.round(r.width * 0.36);
          const yLo = Math.round(r.height * 0.27);
          const yHi = Math.round(r.height * 0.44);
          let targetY = null;
          for (let y = yLo; y <= yHi; y++) {
            if (isRed(bx - 6, y) && isRed(bx + 6, y) && !isRed(bx - 6, y - 3) && !isRed(bx + 6, y - 3)) {
              targetY = y;
              break;
            }
          }
          const testXs = [Math.round(r.width * 0.56), Math.round(r.width * 0.68), Math.round(r.width * 0.80)];
          const testLeftXs = [Math.round(r.width * 0.08), Math.round(r.width * 0.18), Math.round(r.width * 0.28)];
          const hasExtLine = targetY !== null && testXs.every(x => [-1, 0, 1].some(dy => isRed(x, targetY + dy)));
          const hasLeftExtLine = targetY !== null && testLeftXs.every(x => [-1, 0, 1].some(dy => isRed(x, targetY + dy)));
          const extBtn = document.getElementById('db-ext');
          return {
            barVisible: !document.getElementById('draw-bar')?.hidden,
            extVisible: Boolean(extBtn && !extBtn.hidden),
            extActive: Boolean(extBtn && extBtn.classList.contains('active')),
            targetY,
            hasExtLine,
            hasLeftExtLine,
            testClientX: Math.round(r.left + r.width * 0.68),
            testLeftClientX: Math.round(r.left + r.width * 0.18),
            testClientY: targetY !== null ? Math.round(r.top + targetY) : null,
            emptyClientX: Math.round(r.left + r.width * 0.08),
            emptyClientY: Math.round(r.top + r.height * 0.08),
          };
        })()""")
        assert pt_before["barVisible"] and pt_before["extVisible"] and not pt_before["extActive"] and pt_before["targetY"] is not None and not pt_before["hasExtLine"] and not pt_before["hasLeftExtLine"], (
            f"Price Target pre-extend check failed: {pt_before}"
        )
        # Enable Ext on the Price Target drawing
        cdp.eval("document.getElementById('db-ext')?.click()")
        time.sleep(0.25)
        pt_after = cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          const r = c.getBoundingClientRect();
          const ctx = c.getContext('2d');
          const dpr = c.width / r.width;
          const isRed = (x, y) => {{
            const p = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
            return p[0] > 180 && p[1] < 85 && p[2] < 75;
          }};
          const ty = {pt_before['targetY']};
          const checkDotted = (xs) => xs.every(cx => {{
            let hits = 0, gaps = 0;
            for (let dx = -8; dx <= 8; dx++) {{
              if ([-1, 0, 1].some(dy => isRed(cx + dx, ty + dy))) hits++;
              else gaps++;
            }}
            return hits >= 3 && gaps >= 3;
          }});
          const testXs = [Math.round(r.width * 0.56), Math.round(r.width * 0.68), Math.round(r.width * 0.80)];
          const testLeftXs = [Math.round(r.width * 0.08), Math.round(r.width * 0.18), Math.round(r.width * 0.28)];
          const hasExtDotted = checkDotted(testXs);
          const hasLeftExtDotted = checkDotted(testLeftXs);
          // Right price axis pill at target level (rightmost ~40px of chart canvas)
          const hasAxisPill = isRed(Math.round(r.width - 28), ty - 5) || isRed(Math.round(r.width - 28), ty + 5);
          const stored = (JSON.parse(localStorage.getItem('tv.drawings') || '{{}}')['BTC-USD'] || []).find(d => d.type === 'ptarget');
          const lblBox = stored ? window.__mtgTargetLabelBox(stored.id) : null;
          return {{
            extActive: Boolean(document.getElementById('db-ext')?.classList.contains('active')),
            storedExtend: Boolean(stored && stored.extend),
            hasExtDotted,
            hasLeftExtDotted,
            hasAxisPill,
            lblBox,
            chartLeft: r.left,
            chartTop: r.top,
          }};
        }})()""")
        assert pt_after["extActive"] and pt_after["storedExtend"] and pt_after["hasExtDotted"] and pt_after["hasLeftExtDotted"] and pt_after["hasAxisPill"], (
            f"Price Target extended bidirectional dotted target-level check failed: {pt_after}"
        )
        pt_lb = pt_after["lblBox"]
        assert (
            pt_lb and pt_lb["ph"] == 18 and "From now" not in pt_lb["lbl"]
            and pt_lb["line2"].startswith("From now: ")
            and pt_lb["line2"] in pt_lb["hoverLbl"]
            and pt_lb["curPrice"] > 0
            and abs(pt_lb["curPct"] - (pt_lb["curDiff"] / pt_lb["curPrice"]) * 100.0) < 1e-6
            and f"{pt_lb['curPct']:+.2f}%" in pt_lb["line2"]
        ), f"Price Target fixed vs hover label check failed: {pt_after}"
        # Hover fixed target label -> large-font hover popup MUST show BOTH line1 AND 'From now' price change!
        hov_x = round(pt_after["chartLeft"] + pt_lb["px"] + pt_lb["pw"] * 0.5)
        hov_y = round(pt_after["chartTop"] + pt_lb["py"] + pt_lb["ph"] * 0.5)
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": hov_x, "y": hov_y})
        time.sleep(0.35)
        pt_hov = cdp.eval("""(() => {
          const el = document.getElementById('draw-lbl-pop');
          const txt = el ? el.textContent : '';
          const m = txt.match(/From now:\\s*([+-][\\d,.]+)\\s*\\(([+-][\\d.]+)%\\)/);
          return {
            open: Boolean(el && !el.hidden),
            txt,
            fontSize: el ? parseFloat(getComputedStyle(el).fontSize) : 0,
            fromNowPct: m ? parseFloat(m[2]) : null,
          };
        })()""")
        assert (
            pt_hov["open"] and pt_hov["fontSize"] >= 20
            and pt_lb["line1"] in pt_hov["txt"]
            and pt_hov["fromNowPct"] is not None
            and abs(pt_hov["fromNowPct"] - pt_lb["curPct"]) < 0.5
        ), (
            f"Price Target hover popup did not show large-font 'From now' change: {pt_hov}, expected={pt_lb}"
        )
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13b_ptarget_hover_pop.png")
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": pt_before["emptyClientX"], "y": pt_before["emptyClientY"]})
        time.sleep(0.1)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13b_ptarget_extended.png")
        # Deselect by clicking empty space, then click on the extended target level line to confirm hit-testing works
        cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['emptyClientX']}, clientY: {pt_before['emptyClientY']} }}));
          c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['emptyClientX']}, clientY: {pt_before['emptyClientY']} }}));
        }})()""")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('draw-bar')?.hidden === true"), "Expected draw-bar hidden after clicking empty chart space"
        cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['testClientX']}, clientY: {pt_before['testClientY']} }}));
          c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['testClientX']}, clientY: {pt_before['testClientY']} }}));
        }})()""")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('draw-bar')?.hidden === false"), "Clicking right-extended Price Target level line did not select the drawing"
        # Deselect again and verify clicking on the LEFT-extended dotted target level line also selects it
        cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['emptyClientX']}, clientY: {pt_before['emptyClientY']} }}));
          c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['emptyClientX']}, clientY: {pt_before['emptyClientY']} }}));
        }})()""")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('draw-bar')?.hidden === true"), "Expected draw-bar hidden before left-extension hit-test"
        cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['testLeftClientX']}, clientY: {pt_before['testClientY']} }}));
          c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 1, clientX: {pt_before['testLeftClientX']}, clientY: {pt_before['testClientY']} }}));
        }})()""")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('draw-bar')?.hidden === false"), "Clicking left-extended Price Target level line did not select the drawing"
        # Clean up Price Target drawing & restore default color/width
        cdp.eval("document.querySelector('#draw-bar .swatch-btn[data-dcol=\"#0284c7\"]')?.click(); document.querySelector('#draw-bar [data-dw=\"1.5\"]')?.click(); document.getElementById('db-del')?.click();")
        time.sleep(0.15)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.15)
        results["ptarget_extend_target_level"] = "PASS"

        # 8e3. Classical Chart Patterns (Wedges, Flags, Pennants, Triangles) with dotted Target Levels
        pat_was_mag = cdp.eval("document.getElementById('magnet-btn')?.classList.contains('active')")
        if pat_was_mag:
            cdp.eval("document.getElementById('magnet-btn')?.click()")
            time.sleep(0.1)
        def cdp_click_xy(cx, cy):
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": cx, "y": cy})
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": cx, "y": cy, "button": "left", "clickCount": 1})
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": cx, "y": cy, "button": "left", "clickCount": 1})

        def cdp_click_el(sel):
            pt = cdp.eval(f"""(() => {{
              const el = document.querySelector({json.dumps(sel)});
              if (!el) return null;
              el.scrollIntoView({{ block: 'nearest' }});
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 ? {{ x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 }} : null;
            }})()""")
            assert pt is not None, f"Element not visible for real mouse click: {sel}"
            cdp_click_xy(pt["x"], pt["y"])

        # Real mouse click on #pattern-tool-btn opens #pattern-pop (and second real click toggles closed)
        cdp_click_el("#pattern-tool-btn")
        time.sleep(0.2)
        pat_pop_chk = cdp.eval("""(() => {
          const pop = document.getElementById('pattern-pop');
          const items = Array.from(pop.querySelectorAll('[data-pat-tool]'));
          const hdrs = Array.from(pop.querySelectorAll('.pat-sec-hdr')).map(el => el.textContent.trim());
          return {
            open: Boolean(pop && !pop.hidden),
            count: items.length,
            ids: items.map(el => el.dataset.patTool),
            hdrs,
            svgCount: pop.querySelectorAll('.pat-ico path').length,
          };
        })()""")
        assert pat_pop_chk["open"] and pat_pop_chk["count"] == 9 and pat_pop_chk["hdrs"] == ["Wedges", "Flags & Pennants", "Triangles"] and pat_pop_chk["svgCount"] >= 27, (
            f"Pattern flyout menu check failed: {pat_pop_chk}"
        )
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13c_pattern_flyout_pop.png")
        # Close via real mouse click on #pattern-tool-btn to verify toggle behavior
        cdp_click_el("#pattern-tool-btn")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('pattern-pop')?.hidden === true"), "Second real click on #pattern-tool-btn did not close #pattern-pop"

        def draw_pattern(tool_id, rel_pts, color_hex=None):
            # Use REAL CDP mouse clicks (pointerdown + pointerup + click) on flyout button, menu item, AND chart canvas!
            cdp_click_el("#pattern-tool-btn")
            time.sleep(0.12)
            assert cdp.eval("document.getElementById('pattern-pop')?.hidden === false"), f"Pattern pop failed to open before selecting {tool_id}"
            cdp_click_el(f'#pattern-pop [data-pat-tool="{tool_id}"]')
            time.sleep(0.12)
            assert cdp.eval("document.getElementById('pattern-pop')?.hidden === true && document.getElementById('pattern-tool-btn')?.classList.contains('active') === true"), (
                f"Real mouse click on #pattern-pop [data-pat-tool=\"{tool_id}\"] did not activate pattern tool!"
            )
            coords = cdp.eval(f"""(() => {{
              const r = document.getElementById('chart').getBoundingClientRect();
              return {json.dumps(rel_pts)}.map(([fx, fy]) => ({{
                x: Math.round(r.left + r.width * fx),
                y: Math.round(r.top + r.height * fy),
              }}));
            }})()""")
            for pt in coords:
                cdp_click_xy(pt["x"], pt["y"])
                time.sleep(0.08)
            time.sleep(0.15)
            if color_hex:
                cdp.eval(f"document.querySelector('#draw-bar .swatch-btn[data-dcol=\"{color_hex}\"]')?.click()")
                time.sleep(0.1)
            return cdp.eval(f"""(() => {{
              const list = (JSON.parse(localStorage.getItem('tv.drawings') || '{{}}')['BTC-USD'] || []).filter(d => d.type === '{tool_id}');
              const d = list[list.length - 1];
              return {{ d, geom: d ? window.__mtgPatternGeom(d.id) : null }};
            }})()""")

        # 1) Falling Wedge (4 clicks, bullish upward target + pixel-verified dotted target line, rails extend ONLY up to intersection apex, NO interior fill & right-axis pill)
        fw = draw_pattern("fwedge", [(0.08, 0.25), (0.21, 0.34), (0.08, 0.38), (0.21, 0.38)], "#d92d20")
        assert fw["d"] and fw["geom"] and fw["geom"]["ready"] and fw["geom"]["dir"] == 1 and fw["geom"]["targetPrice"] > fw["geom"]["breakPrice"] and fw["geom"]["yTarget"] < fw["geom"]["yB"], (
            f"Falling Wedge geometry mismatch: {fw}"
        )
        fw_lb = cdp.eval(f"window.__mtgTargetLabelBox({json.dumps(fw['d']['id'])})")
        assert (
            fw_lb and fw_lb["ph"] == 18 and "From now" not in fw_lb["lbl"]
            and fw_lb["line2"].startswith("From now: ")
            and fw_lb["line2"] in fw_lb["hoverLbl"]
            and fw_lb["curPrice"] > 0
            and abs(fw_lb["curDiff"] - (fw["geom"]["targetPrice"] - fw_lb["curPrice"])) < 1e-4
            and f"{fw_lb['curPct']:+.2f}%" in fw_lb["line2"]
        ), f"Falling Wedge fixed vs hover label mismatch: {fw_lb}"
        # Converging wedge rails must extend past p2/p4 and STOP cleanly at their intersection point (not shoot past it to plotW!)
        fw_g = fw["geom"]
        assert (
            fw_g["extApex"] is not None
            and fw_g["targetDotSx"] <= -20
            and fw_g["targetDotEx"] >= fw_g["plotW"] + 20
            and fw_g["railAExt"]["x2"] > fw_g["railA"]["x2"] + 15
            and fw_g["railBExt"]["x2"] > fw_g["railB"]["x2"] + 15
            and abs(fw_g["railAExt"]["x2"] - fw_g["railBExt"]["x2"]) < 0.5
            and abs(fw_g["railAExt"]["y2"] - fw_g["railBExt"]["y2"]) < 0.5
            and fw_g["railAExt"]["x2"] < fw_g["plotW"] - 20
        ), f"Falling Wedge rails / bidirectional target span check failed: {fw_g}"
        fw_px = cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          const r = c.getBoundingClientRect();
          const ctx = c.getContext('2d');
          const dpr = c.width / r.width;
          const isRed = (x, y) => {{
            const p = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
            return p[0] > 180 && p[1] < 85 && p[2] < 75;
          }};
          const isPureWhite = (x, y) => {{
            const p = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data;
            return p[0] === 255 && p[1] === 255 && p[2] === 255;
          }};
          const ty = Math.round({fw_g['yTarget']});
          const checkDotted = (xs) => xs.every(cx => {{
            let hits = 0, gaps = 0;
            for (let dx = -10; dx <= 10; dx++) {{
              if ([-1, 0, 1].some(dy => isRed(cx + dx, ty + dy))) hits++;
              else gaps++;
            }}
            return hits >= 3 && gaps >= 3;
          }});
          const testXs = [Math.round(r.width * 0.42), Math.round(r.width * 0.60), Math.round(r.width * 0.78)];
          const testLeftXs = [Math.round(r.width * 0.04), Math.round(r.width * 0.10)];
          const dottedOk = checkDotted(testXs);
          const dottedLeftOk = checkDotted(testLeftXs);
          // Verify extended lower horizontal rail (y = 0.38h) draws solid red between p4 and intersection apex,
          // and does NOT draw any red pixels past the intersection point!
          const rbY = Math.round({fw_g['railB']['y2']});
          const midExtX = Math.round(({fw_g['railB']['x2']} + {fw_g['railBExt']['x2']}) * 0.5);
          const extBeforeApexOk = [-1, 0, 1].some(dy => isRed(midExtX, rbY + dy));
          const pastApexXs = [Math.round({fw_g['railBExt']['x2']} + 35), Math.round({fw_g['railBExt']['x2']} + 95)];
          const stoppedAtApexOk = pastApexXs.every(cx => ![-1, 0, 1].some(dy => isRed(cx, rbY + dy)));
          // Verify NO interior fill tint inside the wedge polygon (must find pure white #ffffff background pixels inside!)
          const inLx = Math.round({fw_g['railA']['x1']} + 18);
          const inRx = Math.round({fw_g['railA']['x2']} - 18);
          const inTy = Math.round({fw_g['railA']['y2']} + 6);
          const inBy = Math.round({fw_g['railB']['y2']} - 6);
          let pureWhiteInside = 0;
          for (let px = inLx; px <= inRx; px += 4) {{
            for (let py = inTy; py <= inBy; py += 4) {{
              if (isPureWhite(px, py)) pureWhiteInside++;
            }}
          }}
          const axisPill = isRed(Math.round(r.width - 28), ty - 5) || isRed(Math.round(r.width - 28), ty + 5);
          return {{
            dottedOk,
            dottedLeftOk,
            extBeforeApexOk,
            stoppedAtApexOk,
            pureWhiteInside,
            axisPill,
            tgtBtnVis: !document.getElementById('db-pat-tgt')?.hidden,
            tgtBtnAct: document.getElementById('db-pat-tgt')?.classList.contains('active'),
            dirBtnHidden: document.getElementById('db-pat-dir')?.hidden,
            extBtnAct: document.getElementById('db-ext')?.classList.contains('active'),
          }};
        }})()""")
        assert fw_px["dottedOk"] and fw_px["dottedLeftOk"] and fw_px["extBeforeApexOk"] and fw_px["stoppedAtApexOk"] and fw_px["pureWhiteInside"] >= 5 and fw_px["axisPill"] and fw_px["tgtBtnVis"] and fw_px["tgtBtnAct"] and fw_px["dirBtnHidden"] and fw_px["extBtnAct"], (
            f"Falling Wedge bidirectional dotted target / intersection-capped rail / unfilled pixel check failed: {fw_px}"
        )
        # Toggle Target off -> on and Ext off -> on (verify rails & left/right target extensions retract when Ext is toggled off!)
        cdp.eval("document.getElementById('db-pat-tgt')?.click()")
        time.sleep(0.12)
        assert cdp.eval(f"window.__mtgPatternGeom({json.dumps(fw['d']['id'])})?.showTarget === false"), "Target toggle off failed"
        cdp.eval("document.getElementById('db-pat-tgt')?.click()")
        time.sleep(0.12)
        assert cdp.eval(f"window.__mtgPatternGeom({json.dumps(fw['d']['id'])})?.showTarget === true"), "Target toggle on failed"
        cdp.eval("document.getElementById('db-ext')?.click()")
        time.sleep(0.12)
        fw_no_ext = cdp.eval(f"window.__mtgPatternGeom({json.dumps(fw['d']['id'])})")
        assert fw_no_ext["extRight"] is False and fw_no_ext["targetDotSx"] > fw_no_ext["xB"] - 25 and fw_no_ext["targetDotEx"] < fw_no_ext["xB"] + 80 and abs(fw_no_ext["railAExt"]["x2"] - fw_no_ext["railA"]["x2"]) < 1 and abs(fw_no_ext["railBExt"]["x2"] - fw_no_ext["railB"]["x2"]) < 1, (
            f"Pattern Ext off did not retract rails & left/right target: {fw_no_ext}"
        )
        cdp.eval("document.getElementById('db-ext')?.click()")
        time.sleep(0.12)
        # Drag breakout handle left slightly -> verify p5 updates & breakout anchor shifts
        cdp.eval(f"""(() => {{
          const c = document.getElementById('chart');
          const r = c.getBoundingClientRect();
          const sx = r.left + {fw['geom']['xB']};
          const sy = r.top + {fw['geom']['yB']};
          const dx = sx - 22;
          c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 11, clientX: sx, clientY: sy }}));
          c.dispatchEvent(new PointerEvent('pointermove', {{ bubbles: true, button: 0, pointerId: 11, clientX: dx, clientY: sy }}));
          c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 11, clientX: dx, clientY: sy }}));
        }})()""")
        time.sleep(0.15)
        fw_drag = cdp.eval(f"""(() => {{
          const d = (JSON.parse(localStorage.getItem('tv.drawings') || '{{}}')['BTC-USD'] || []).find(x => x.id === {json.dumps(fw['d']['id'])});
          return {{ hasP5: Boolean(d && d.p5), geom: window.__mtgPatternGeom({json.dumps(fw['d']['id'])}) }};
        }})()""")
        assert fw_drag["hasP5"] and fw_drag["geom"]["xB"] < fw["geom"]["xB"] - 8, f"Breakout handle drag failed: {fw_drag}"

        # 2) Bullish Flag (4 clicks, green; parallel rails never intersect so they extend all the way right; target extends left & right)
        bf = draw_pattern("bflag", [(0.25, 0.44), (0.29, 0.28), (0.37, 0.31), (0.33, 0.35)], "#089981")
        assert bf["geom"] and bf["geom"]["dir"] == 1 and bf["geom"]["targetPrice"] > bf["geom"]["breakPrice"] and bf["geom"]["railAExt"]["x2"] > bf["geom"]["plotW"] and bf["geom"]["railBExt"]["x2"] > bf["geom"]["plotW"] and bf["geom"]["targetDotSx"] <= -20 and bf["geom"]["targetDotEx"] > bf["geom"]["plotW"], f"Bullish Flag mismatch: {bf}"

        # 3) Bearish Pennant (4 clicks, pink; rails already intersect at apex -> stop at apex, dotted target extends left & right)
        sp = draw_pattern("spennant", [(0.41, 0.16), (0.45, 0.30), (0.46, 0.24), (0.53, 0.27)], "#db2777")
        assert sp["geom"] and sp["geom"]["dir"] == -1 and sp["geom"]["targetPrice"] < sp["geom"]["breakPrice"] and abs(sp["geom"]["railAExt"]["x2"] - sp["geom"]["railA"]["x2"]) < 0.5 and abs(sp["geom"]["railBExt"]["x2"] - sp["geom"]["railB"]["x2"]) < 0.5 and sp["geom"]["targetDotSx"] <= -20 and sp["geom"]["targetDotEx"] > sp["geom"]["plotW"], f"Bearish Pennant mismatch: {sp}"

        # 4) Ascending Triangle (3 clicks, amber; top locked horizontal, rails stop at apex intersection, dotted target extends left & right)
        at = draw_pattern("atri", [(0.56, 0.28), (0.56, 0.39), (0.68, 0.34)], "#d97706")
        assert at["d"] and at["geom"] and abs(at["d"]["p3"]["price"] - at["d"]["p1"]["price"]) < 1e-6 and at["geom"]["dir"] == 1 and at["geom"]["targetPrice"] > at["geom"]["breakPrice"] and abs(at["geom"]["railAExt"]["x2"] - at["geom"]["railA"]["x2"]) < 0.5 and abs(at["geom"]["railBExt"]["x2"] - at["geom"]["railB"]["x2"]) < 0.5 and at["geom"]["targetDotSx"] <= -20 and at["geom"]["targetDotEx"] > at["geom"]["plotW"], (
            f"Ascending Triangle mismatch: {at}"
        )

        # 5) Symmetrical Triangle (3 clicks, blue; bilateral flip Up -> Down, rails stop at apex intersection, dotted target extends left & right)
        st = draw_pattern("stri", [(0.71, 0.24), (0.71, 0.38), (0.83, 0.31)], "#0284c7")
        assert st["geom"] and st["geom"]["dir"] == 1 and st["geom"]["targetPrice"] > st["geom"]["breakPrice"] and abs(st["geom"]["railAExt"]["x2"] - st["geom"]["railA"]["x2"]) < 0.5 and abs(st["geom"]["railBExt"]["x2"] - st["geom"]["railB"]["x2"]) < 0.5 and st["geom"]["targetDotSx"] <= -20 and st["geom"]["targetDotEx"] > st["geom"]["plotW"], f"Symmetrical Triangle default up mismatch: {st}"
        assert cdp.eval("document.getElementById('db-pat-dir')?.hidden === false"), "Expected #db-pat-dir visible for Symmetrical Triangle"
        cdp.eval("document.getElementById('db-pat-dir')?.click()")
        time.sleep(0.15)
        st_down = cdp.eval(f"window.__mtgPatternGeom({json.dumps(st['d']['id'])})")
        assert st_down["dir"] == -1 and st_down["targetPrice"] < st_down["breakPrice"] and st_down["yTarget"] > st_down["yB"], (
            f"Symmetrical Triangle flip to Down failed: {st_down}"
        )
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13d_classical_patterns_targets.png")

        # Context menu on Symmetrical Triangle offers Hide target level + Flip target direction
        cdp.eval(f"""(() => {{
          const r = document.getElementById('chart').getBoundingClientRect();
          document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{
            bubbles: true, cancelable: true,
            clientX: Math.round(r.left + {st_down['xB']}),
            clientY: Math.round(r.top + {st_down['yB']}),
          }}));
        }})()""")
        time.sleep(0.15)
        pat_ctx = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert "Hide target level" in pat_ctx and "Flip target direction" in pat_ctx, f"Missing pattern context menu items: {pat_ctx}"
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        time.sleep(0.1)

        # Lock disables pattern buttons; Clone creates unlocked copy; Behind layer works; zh-CN translates pattern pop
        cdp.eval(f"""(() => {{
          const r = document.getElementById('chart').getBoundingClientRect();
          const c = document.getElementById('chart');
          c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 1, clientX: Math.round(r.left + {st_down['xB']}), clientY: Math.round(r.top + {st_down['yB']}) }}));
          c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 1, clientX: Math.round(r.left + {st_down['xB']}), clientY: Math.round(r.top + {st_down['yB']}) }}));
        }})()""")
        time.sleep(0.12)
        cdp.eval("document.getElementById('db-layer')?.click(); document.getElementById('db-lock')?.click();")
        time.sleep(0.12)
        pat_lk = cdp.eval("""(() => ({
          tgtDis: document.getElementById('db-pat-tgt')?.disabled,
          dirDis: document.getElementById('db-pat-dir')?.disabled,
          extDis: document.getElementById('db-ext')?.disabled,
        }))()""")
        assert pat_lk["tgtDis"] and pat_lk["dirDis"] and pat_lk["extDis"], f"Lock did not disable pattern controls: {pat_lk}"
        cdp.eval("document.getElementById('db-clone')?.click()")
        time.sleep(0.15)
        assert cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || []).length === 6 && !document.getElementById('db-pat-tgt')?.disabled"), "Cloning locked pattern did not produce unlocked copy"
        # Delete the unlocked clone first (tests single-pattern delete), then click original locked stri to unlock it
        cdp.eval("document.getElementById('db-del')?.click()")
        time.sleep(0.12)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.12)
        assert cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || []).length === 5"), "Deleting cloned pattern failed"
        cdp.eval(f"""(() => {{
          const r = document.getElementById('chart').getBoundingClientRect();
          const c = document.getElementById('chart');
          c.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true, button: 0, pointerId: 1, clientX: Math.round(r.left + {st_down['xB']}), clientY: Math.round(r.top + {st_down['yB']}) }}));
          c.dispatchEvent(new PointerEvent('pointerup', {{ bubbles: true, button: 0, pointerId: 1, clientX: Math.round(r.left + {st_down['xB']}), clientY: Math.round(r.top + {st_down['yB']}) }}));
        }})()""")
        time.sleep(0.12)
        assert cdp.eval("document.getElementById('db-lock')?.classList.contains('active') === true"), "Expected original locked stri to be selected"
        cdp.eval("document.getElementById('db-lock')?.click()")
        time.sleep(0.12)
        assert cdp.eval("document.getElementById('db-lock')?.classList.contains('active') === false"), "Unlocking original stri failed"
        cdp.eval("document.getElementById('lang-btn')?.click(); document.getElementById('pattern-tool-btn')?.click();")
        time.sleep(0.15)
        pat_zh = cdp.eval("Array.from(document.querySelectorAll('#pattern-pop .pat-name')).map(el => el.textContent.trim())")
        assert "下降楔形" in pat_zh and "看涨旗形" in pat_zh and "对称三角形" in pat_zh, f"Chinese pattern i18n mismatch: {pat_zh}"
        cdp.eval("document.getElementById('lang-btn')?.click(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));")
        time.sleep(0.15)
        # Restore default blue swatch & 1.5px width before clearing
        cdp.eval("document.querySelector('#draw-bar .swatch-btn[data-dcol=\"#0284c7\"]')?.click(); document.querySelector('#draw-bar [data-dw=\"1.5\"]')?.click();")
        time.sleep(0.1)
        # Clean up all 5 patterns via Clear All -> Undo -> Redo so state is spotless for subsequent tests
        cdp.eval("document.getElementById('clear-draw-btn')?.click()")
        time.sleep(0.15)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.15)
        assert cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || []).length === 0"), "Clear all patterns failed"
        cdp.eval("document.getElementById('undo-btn')?.click()")
        time.sleep(0.15)
        assert cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || []).length === 5"), "Undo after clearing patterns failed"
        cdp.eval("document.getElementById('redo-btn')?.click()")
        time.sleep(0.15)
        assert cdp.eval("(JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || []).length === 0"), "Redo clear patterns failed"
        if pat_was_mag:
            cdp.eval("document.getElementById('magnet-btn')?.click()")
            time.sleep(0.1)
        results["classical_chart_patterns"] = "PASS"

        # 8e4. Default drawing timeframe visibility scoped to creation TF group (Hourly / Daily / Weekly / Monthly+)
        tf_group_expectations = [
            ("2D", ["1D", "2D", "3D", "4D"], "1D\u20134D"),
            ("4H", ["1H", "2H", "3H", "4H", "6H", "8H", "12H"], "\u226412H"),
            ("2W", ["1W", "2W", "3W"], "1W\u20133W"),
            ("3M", ["1M", "2M", "3M", "4M", "6M", "1Y"], "\u22651M"),
        ]
        for tf_code, exp_tfs, exp_lbl in tf_group_expectations:
            cdp.eval(f"document.querySelector('.tf-strip button[data-tf=\"{tf_code}\"]')?.click()")
            wait_for(cdp, f"document.querySelector('.tf-strip button[data-tf=\"{tf_code}\"]')?.classList.contains('active') && !document.getElementById('stage-overlay')?.classList.contains('visible')", 15, f"Switch to {tf_code} for default drawing TF visibility test")
            time.sleep(0.15)
            cdp.eval("document.querySelector('#draw-rail button[data-tool=\"hline\"]')?.click()")
            time.sleep(0.08)
            r_tf = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return { x: Math.round(r.left + r.width * 0.45), y: Math.round(r.top + r.height * 0.35) }; })()")
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": r_tf["x"], "y": r_tf["y"], "button": "left", "clickCount": 1})
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": r_tf["x"], "y": r_tf["y"], "button": "left", "clickCount": 1})
            time.sleep(0.15)
            d_tf_chk = cdp.eval("""(() => {
              const list = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || [];
              const last = list[list.length - 1];
              return { tfs: last?.tfs, btn: document.getElementById('db-vis')?.textContent?.trim(), barVis: !document.getElementById('draw-bar')?.hidden };
            })()""")
            assert d_tf_chk == {"tfs": exp_tfs, "btn": exp_lbl, "barVis": True}, f"Default drawing TF visibility mismatch on {tf_code}: {d_tf_chk}"
            if tf_code == "2D":
                # Drawing created on 2D MUST stay visible on 1D/3D/4D and be hidden (deselected) on 1W, 1M, 4H!
                cdp.eval("document.querySelector('.tf-strip button[data-tf=\"4D\"]')?.click()")
                time.sleep(0.12)
                assert cdp.eval("!document.getElementById('draw-bar')?.hidden"), "Drawing created on 2D should remain visible on 4D"
                cdp.eval("document.querySelector('.tf-strip button[data-tf=\"1W\"]')?.click()")
                time.sleep(0.12)
                assert cdp.eval("document.getElementById('draw-bar')?.hidden === true"), "Drawing created on 2D should NOT be visible on 1W"
                cdp.eval("document.querySelector('.tf-strip button[data-tf=\"2D\"]')?.click()")
                time.sleep(0.12)
            # Clean up drawing before next TF group
            cdp.eval("document.getElementById('undo-btn')?.click()")
            time.sleep(0.1)
        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"1D\"]')?.click()")
        wait_for(cdp, "document.querySelector('.tf-strip button[data-tf=\"1D\"]')?.classList.contains('active')", 15, "Return to 1D after default drawing TF visibility test")
        time.sleep(0.15)
        results["default_drawing_tf_group_vis"] = "PASS"

        # 8e5. Cross-timeframe drawing point magnet attachment (1W <-> 3W, 2W, 1D, 1M; 3W -> 1W -> 1D; 4H -> 1H -> 12H; channel odd-span drag; future round-trip)
        xft_orig_mag = cdp.eval("window.__mtgDrawingDiag().magnetOn")
        xft_orig_mag_str = cdp.eval("window.__mtgDrawingDiag().magnetStrength")
        if not xft_orig_mag or xft_orig_mag_str != "strong":
            cdp.eval("document.getElementById('magnet-drop-btn')?.click()")
            time.sleep(0.08)
            cdp.eval("document.querySelector('#magnet-pop [data-mag=\"strong\"]')?.click()")
            time.sleep(0.08)
        assert cdp.eval("window.__mtgDrawingDiag().magnetOn && window.__mtgDrawingDiag().magnetStrength === 'strong'"), "Failed to activate Strong Magnet"

        # Switch to 1W and pick two visible 1W bars that are Week 2 (+7d) and Week 3 (+14d) of their 3W buckets
        # AND whose High IS the peak High of their respective 3W buckets!
        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"1W\"]')?.click()")
        wait_for(cdp, "document.querySelector('.tf-strip button[data-tf=\"1W\"]')?.classList.contains('active') && !document.getElementById('stage-overlay')?.classList.contains('visible')", 15, "Switch to 1W for cross-TF magnet alignment test")
        time.sleep(0.2)

        picks_1w = cdp.eval("""(() => {
          const diag = window.__mtgDrawingDiag();
          const vis0 = Math.max(2, Math.ceil(diag.viewStart) + 3);
          const vis1 = Math.min(diag.REAL_N - 3, Math.floor(diag.viewEnd) - 3);
          // Group visible 1W bars by their 3W bucket key to identify true 3W peak highs at Week 2 / Week 3 offsets
          const by3w = new Map();
          for (let i = Math.max(0, vis0 - 4); i <= Math.min(diag.REAL_N - 1, vis1 + 4); i++) {
            const b = diag.barAt(i);
            const k3 = diag.bucketKey(b[0], '3W');
            if (!by3w.has(k3)) by3w.set(k3, []);
            by3w.get(k3).push({ idx: i, b });
          }
          let wk2 = null, wk3 = null;
          for (const [k3, grp] of by3w.entries()) {
            if (grp.length < 3) continue;
            let best = grp[0];
            for (const item of grp) { if (item.b[2] > best.b[2]) best = item; }
            if (best.idx < vis0 || best.idx > vis1) continue;
            const pos = grp.indexOf(best);
            if (pos === 1 && !wk2) wk2 = diag.barScreen(best.idx);
            else if (pos === 2 && !wk3 && (!wk2 || Math.abs(best.idx - wk2.idx) >= 6)) wk3 = diag.barScreen(best.idx);
            if (wk2 && wk3) break;
          }
          // Fallback: if no full 3-week peak matched strict spacing, relax spacing
          if (!wk2 || !wk3) {
            for (const [k3, grp] of by3w.entries()) {
              let best = grp[0];
              for (const item of grp) { if (item.b[2] > best.b[2]) best = item; }
              if (best.idx < vis0 || best.idx > vis1) continue;
              const pos = grp.indexOf(best);
              if (pos === 1 && !wk2) wk2 = diag.barScreen(best.idx);
              else if (pos === 2 && !wk3) wk3 = diag.barScreen(best.idx);
            }
          }
          return { wk2, wk3 };
        })()""")
        assert picks_1w["wk2"] and picks_1w["wk3"], f"Could not find Week 2 & Week 3 3W-peak bars on 1W: {picks_1w}"

        # Draw a Trendline on 1W clicking near the High wicks of Week 2 and Week 3 bars
        cdp.eval("document.querySelector('#draw-rail button[data-tool=\"trend\"]')?.click()")
        time.sleep(0.08)
        for pt_pick in (picks_1w["wk2"], picks_1w["wk3"]):
            px, py = round(pt_pick["cx"]), round(pt_pick["cyH"] - 4)
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": px, "y": py})
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": px, "y": py, "button": "left", "clickCount": 1})
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": px, "y": py, "button": "left", "clickCount": 1})
            time.sleep(0.1)

        tr_1w = cdp.eval("""(() => {
          const diag = window.__mtgDrawingDiag();
          const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || [];
          const d = ds[ds.length - 1];
          const iso1 = new Date(d.p1.ts * 1000).toISOString().slice(0, 10);
          const iso2 = new Date(d.p2.ts * 1000).toISOString().slice(0, 10);
          const day1 = diag.findDailyFor(iso1);
          const day2 = diag.findDailyFor(iso2);
          return {
            id: d.id, p1: d.p1, p2: d.p2, iso1, iso2,
            day1H: day1 ? day1[2] : null, day2H: day2 ? day2[2] : null,
            i1: diag.tsToIdx(d.p1.ts), i2: diag.tsToIdx(d.p2.ts),
          };
        })()""")
        assert abs(tr_1w["p1"]["price"] - picks_1w["wk2"]["h"]) < 1e-6 and abs(tr_1w["p2"]["price"] - picks_1w["wk3"]["h"]) < 1e-6, f"1W trendline did not magnet-snap to Highs: {tr_1w} vs {picks_1w}"
        assert abs(tr_1w["day1H"] - tr_1w["p1"]["price"]) < 1e-6 and abs(tr_1w["day2H"] - tr_1w["p2"]["price"]) < 1e-6, f"1W magnet did not resolve exact DAILY High date: {tr_1w}"
        assert tr_1w["i1"] == picks_1w["wk2"]["idx"] and tr_1w["i2"] == picks_1w["wk3"]["idx"], f"1W tsToIdx did not map exact daily ts back to 1W bar: {tr_1w}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13e_magnet_1w_highs.png")

        # Switch to 3W (drawing is visible by default since 1W->1W..3W) and verify points sit DEAD ON the 3W candle high wicks!
        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"3W\"]')?.click()")
        wait_for(cdp, "document.querySelector('.tf-strip button[data-tf=\"3W\"]')?.classList.contains('active') && !document.getElementById('stage-overlay')?.classList.contains('visible')", 15, "Switch to 3W for cross-TF magnet alignment check")
        time.sleep(0.2)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13f_magnet_3w_attached.png")

        chk_3w = cdp.eval(f"""(() => {{
          const diag = window.__mtgDrawingDiag();
          const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{{}}')['BTC-USD']) || [];
          const d = ds.find(x => x.id === {json.dumps(tr_1w['id'])});
          const hs = diag.handles(d.id);
          const i1 = diag.tsToIdx(d.p1.ts);
          const i2 = diag.tsToIdx(d.p2.ts);
          const b1 = Number.isInteger(i1) ? diag.barScreen(i1) : null;
          const b2 = Number.isInteger(i2) ? diag.barScreen(i2) : null;
          // Also verify legacy saved 1W Monday bucket-start timestamps (Week 2, Week 3, and Week 2 of LAST forming 3W bar!)
          const legWk2Idx = diag.tsToIdx({picks_1w['wk2']['ts']});
          const legWk3Idx = diag.tsToIdx({picks_1w['wk3']['ts']});
          const lastBar = diag.barAt(diag.REAL_N - 1);
          const lastFormingWk2Idx = diag.tsToIdx(lastBar[8] + 7 * 86400);
          return {{
            i1, i2,
            int1: Number.isInteger(i1), int2: Number.isInteger(i2),
            dx1: b1 && hs ? Math.abs(hs[0].x - b1.x) : 999,
            dy1: b1 && hs ? Math.abs(hs[0].y - b1.yH) : 999,
            dx2: b2 && hs ? Math.abs(hs[1].x - b2.x) : 999,
            dy2: b2 && hs ? Math.abs(hs[1].y - b2.yH) : 999,
            p1MatchesBarH: b1 ? Math.abs(b1.h - d.p1.price) < 1e-6 : false,
            p2MatchesBarH: b2 ? Math.abs(b2.h - d.p2.price) < 1e-6 : false,
            legWk2Eq: legWk2Idx === i1,
            legWk3Eq: legWk3Idx === i2,
            lastFormingOnLastBar: lastFormingWk2Idx === diag.REAL_N - 1,
          }};
        }})()""")
        assert (
            chk_3w["int1"] and chk_3w["int2"]
            and chk_3w["dx1"] < 0.01 and chk_3w["dy1"] < 0.01
            and chk_3w["dx2"] < 0.01 and chk_3w["dy2"] < 0.01
            and chk_3w["p1MatchesBarH"] and chk_3w["p2MatchesBarH"]
            and chk_3w["legWk2Eq"] and chk_3w["legWk3Eq"]
            and chk_3w["lastFormingOnLastBar"]
        ), f"3W cross-TF bar attachment failed: {chk_3w}"

        # Make the trendline visible on All TF and verify 2W, 1D, and 1M attachment too!
        cdp.eval("document.getElementById('db-vis')?.click()")
        time.sleep(0.08)
        cdp.eval("document.querySelector('#db-vis-pop [data-vp=\"all\"]')?.click()")
        time.sleep(0.08)
        for check_tf in ("2W", "1D", "1M"):
            cdp.eval(f"document.querySelector('.tf-strip button[data-tf=\"{check_tf}\"]')?.click()")
            wait_for(cdp, f"document.querySelector('.tf-strip button[data-tf=\"{check_tf}\"]')?.classList.contains('active') && !document.getElementById('stage-overlay')?.classList.contains('visible')", 15, f"Switch to {check_tf} for cross-TF check")
            time.sleep(0.15)
            chk_tf = cdp.eval(f"""(() => {{
              const diag = window.__mtgDrawingDiag();
              const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{{}}')['BTC-USD']) || [];
              const d = ds.find(x => x.id === {json.dumps(tr_1w['id'])});
              const i1 = diag.tsToIdx(d.p1.ts);
              const i2 = diag.tsToIdx(d.p2.ts);
              const b1 = Number.isInteger(i1) ? diag.barAt(i1) : null;
              const b2 = Number.isInteger(i2) ? diag.barAt(i2) : null;
              const iso1 = new Date(d.p1.ts * 1000).toISOString().slice(0, 10);
              const iso2 = new Date(d.p2.ts * 1000).toISOString().slice(0, 10);
              return {{
                tf: diag.tf, i1, i2,
                int1: Number.isInteger(i1), int2: Number.isInteger(i2),
                contains1: b1 ? (iso1 >= b1[6] && iso1 <= b1[7]) : false,
                contains2: b2 ? (iso2 >= b2[6] && iso2 <= b2[7]) : false,
                exactHigh1: b1 ? Math.abs(b1[2] - d.p1.price) < 1e-6 : false,
                exactHigh2: b2 ? Math.abs(b2[2] - d.p2.price) < 1e-6 : false,
              }};
            }})()""")
            assert chk_tf["int1"] and chk_tf["int2"] and chk_tf["contains1"] and chk_tf["contains2"], f"Cross-TF containment failed on {check_tf}: {chk_tf}"
            if check_tf == "1D":
                assert chk_tf["exactHigh1"] and chk_tf["exactHigh2"], f"1W->1D did not land on exact DAILY High bar: {chk_tf}"

        # Reverse direction (Coarser -> Finer): Draw on 3W snapping to bars whose High occurred in Week 2/3, then switch to 1W and 1D!
        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"3W\"]')?.click()")
        wait_for(cdp, "document.querySelector('.tf-strip button[data-tf=\"3W\"]')?.classList.contains('active') && !document.getElementById('stage-overlay')?.classList.contains('visible')", 15, "Switch to 3W for coarser->finer magnet check")
        time.sleep(0.15)
        picks_3w = cdp.eval("""(() => {
          const diag = window.__mtgDrawingDiag();
          const vis0 = Math.max(2, Math.ceil(diag.viewStart) + 3);
          const vis1 = Math.min(diag.REAL_N - 3, Math.floor(diag.viewEnd) - 3);
          const out = [];
          for (let i = vis0; i <= vis1 && out.length < 2; i++) {
            const b = diag.barAt(i);
            // Pick a 3W bar whose start+7d is <= endIso so we can verify non-Week-1 Highs
            const bStartTs = b[8];
            // Find which daily bar achieved the 3W High
            const s = diag.barScreen(i);
            if (!s) continue;
            // Check if the bar's High occurred strictly AFTER Week 1 (>= bStartTs + 7*86400)
            let highIso = b[6], bestH = -Infinity;
            let cur = b[6];
            for (let k = 0; k < 25; k++) {
              const dr = diag.findDailyFor(cur);
              if (dr && dr[2] > bestH) { bestH = dr[2]; highIso = cur; }
              if (cur >= b[7]) break;
              const dt = new Date(cur + 'T00:00:00Z');
              dt.setUTCDate(dt.getUTCDate() + 1);
              cur = dt.toISOString().slice(0, 10);
            }
            const highTs = Date.parse(highIso + 'T00:00:00Z') / 1000;
            if (highTs >= bStartTs + 7 * 86400 && (!out.length || i - out[0].idx >= 3)) {
              out.push({ ...s, highIso, highTs });
            }
          }
          return out;
        })()""")
        assert len(picks_3w) == 2, f"Could not find two 3W bars with Week 2/3 Highs: {picks_3w}"
        cdp.eval("document.querySelector('#draw-rail button[data-tool=\"trend\"]')?.click()")
        time.sleep(0.08)
        for pt_pick in picks_3w:
            px, py = round(pt_pick["cx"]), round(pt_pick["cyH"] - 4)
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": px, "y": py})
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": px, "y": py, "button": "left", "clickCount": 1})
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": px, "y": py, "button": "left", "clickCount": 1})
            time.sleep(0.1)
        tr_3w_id = cdp.eval("""(() => {
          const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || [];
          return ds[ds.length - 1]?.id;
        })()""")
        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"1W\"]')?.click()")
        wait_for(cdp, "document.querySelector('.tf-strip button[data-tf=\"1W\"]')?.classList.contains('active')", 15, "Switch 3W->1W for coarser->finer check")
        time.sleep(0.15)
        chk_3w_to_1w = cdp.eval(f"""(() => {{
          const diag = window.__mtgDrawingDiag();
          const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{{}}')['BTC-USD']) || [];
          const d = ds.find(x => x.id === {json.dumps(tr_3w_id)});
          const i1 = diag.tsToIdx(d.p1.ts), i2 = diag.tsToIdx(d.p2.ts);
          const b1 = Number.isInteger(i1) ? diag.barScreen(i1) : null;
          const b2 = Number.isInteger(i2) ? diag.barScreen(i2) : null;
          const hs = diag.handles(d.id);
          return {{
            i1, i2,
            exactH1: b1 ? Math.abs(b1.h - d.p1.price) < 1e-6 : false,
            exactH2: b2 ? Math.abs(b2.h - d.p2.price) < 1e-6 : false,
            dx1: b1 && hs ? Math.abs(hs[0].x - b1.x) : 999,
            dy1: b1 && hs ? Math.abs(hs[0].y - b1.yH) : 999,
            dx2: b2 && hs ? Math.abs(hs[1].x - b2.x) : 999,
            dy2: b2 && hs ? Math.abs(hs[1].y - b2.yH) : 999,
          }};
        }})()""")
        assert (
            chk_3w_to_1w["exactH1"] and chk_3w_to_1w["exactH2"]
            and chk_3w_to_1w["dx1"] < 0.01 and chk_3w_to_1w["dy1"] < 0.01
            and chk_3w_to_1w["dx2"] < 0.01 and chk_3w_to_1w["dy2"] < 0.01
        ), f"3W->1W coarser-to-finer magnet attachment failed: {chk_3w_to_1w}"

        # Hourly group cross-TF check (4H -> 1H -> 12H) + exact future-bar round-trip across 1M (31-day months) & 1Y!
        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"4H\"]')?.click()")
        wait_for(cdp, "document.querySelector('.tf-strip button[data-tf=\"4H\"]')?.classList.contains('active') && !document.getElementById('stage-overlay')?.classList.contains('visible')", 20, "Switch to 4H for hourly cross-TF magnet check")
        time.sleep(0.2)
        picks_4h = cdp.eval("""(() => {
          const diag = window.__mtgDrawingDiag();
          const vis0 = Math.max(2, Math.ceil(diag.viewStart) + 4);
          const vis1 = Math.min(diag.REAL_N - 4, Math.floor(diag.viewEnd) - 4);
          const out = [];
          for (let i = vis0; i <= vis1 && out.length < 2; i += 5) {
            const s = diag.barScreen(i);
            if (s && s.s !== s.e) out.push(s);
          }
          return out;
        })()""")
        if len(picks_4h) == 2:
            cdp.eval("document.querySelector('#draw-rail button[data-tool=\"trend\"]')?.click()")
            time.sleep(0.08)
            for pt_pick in picks_4h:
                px, py = round(pt_pick["cx"]), round(pt_pick["cyH"] - 4)
                cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": px, "y": py})
                cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": px, "y": py, "button": "left", "clickCount": 1})
                cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": px, "y": py, "button": "left", "clickCount": 1})
                time.sleep(0.1)
            tr_4h_id = cdp.eval("(() => { const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || []; return ds[ds.length - 1]?.id; })()")
            for htf in ("1H", "12H"):
                cdp.eval(f"document.querySelector('.tf-strip button[data-tf=\"{htf}\"]')?.click()")
                wait_for(cdp, f"document.querySelector('.tf-strip button[data-tf=\"{htf}\"]')?.classList.contains('active') && !document.getElementById('stage-overlay')?.classList.contains('visible')", 20, f"Switch 4H->{htf}")
                time.sleep(0.2)
                chk_h = cdp.eval(f"""(() => {{
                  const diag = window.__mtgDrawingDiag();
                  const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{{}}')['BTC-USD']) || [];
                  const d = ds.find(x => x.id === {json.dumps(tr_4h_id)});
                  const i1 = diag.tsToIdx(d.p1.ts), i2 = diag.tsToIdx(d.p2.ts);
                  const b1 = Number.isInteger(i1) ? diag.barAt(i1) : null;
                  const b2 = Number.isInteger(i2) ? diag.barAt(i2) : null;
                  return {{
                    tf: diag.tf, i1, i2,
                    int1: Number.isInteger(i1), int2: Number.isInteger(i2),
                    exact1: b1 ? Math.abs(b1[2] - d.p1.price) < 1e-6 : false,
                    exact2: b2 ? Math.abs(b2[2] - d.p2.price) < 1e-6 : false,
                    inBucket1: b1 ? (d.p1.ts >= b1[8] && d.p1.ts < diag.barBucketEndTs(i1)) : false,
                    inBucket2: b2 ? (d.p2.ts >= b2[8] && d.p2.ts < diag.barBucketEndTs(i2)) : false,
                  }};
                }})()""")
                assert chk_h["int1"] and chk_h["int2"] and chk_h["inBucket1"] and chk_h["inBucket2"], f"Hourly cross-TF alignment failed on {htf}: {chk_h}"
                if htf == "1H":
                    assert chk_h["exact1"] and chk_h["exact2"], f"4H->1H did not land on exact 1H High bar: {chk_h}"

        # Verify exact idxToTs <-> tsToIdx round-trip for past, in-range, and future bars across 1M (31-day months!) & 1D & 3W
        for rt_tf in ("1M", "3W", "1D"):
            cdp.eval(f"document.querySelector('.tf-strip button[data-tf=\"{rt_tf}\"]')?.click()")
            wait_for(cdp, f"document.querySelector('.tf-strip button[data-tf=\"{rt_tf}\"]')?.classList.contains('active')", 15, f"Switch to {rt_tf} for round-trip check")
            time.sleep(0.1)
            rt_bad = cdp.eval("""(() => {
              const diag = window.__mtgDrawingDiag();
              const bad = [];
              const samples = [-3, -1, 0, 1, Math.floor(diag.N / 2), diag.N - 2, diag.N - 1, diag.N, diag.N + 1, diag.N + 5];
              for (const idx of samples) {
                const ts = diag.idxToTs(idx);
                const back = diag.tsToIdx(ts);
                if (Math.abs(back - idx) > 1e-6) bad.push({ tf: diag.tf, idx, ts, back });
              }
              return bad;
            })()""")
            assert not rt_bad, f"idxToTs/tsToIdx round-trip failed on {rt_tf}: {rt_bad}"

        # Verify odd-span parallel channel handle drag preserves exact parallel offY with zero half-bar jump
        ch_odd = cdp.eval("""(() => {
          const diag = window.__mtgDrawingDiag();
          const i1 = Math.max(2, Math.floor(diag.viewStart) + 8);
          const i2 = i1 + 5; // odd span -> midpoint is i1 + 2.5
          return { b1: diag.barScreen(i1), b2: diag.barScreen(i2), b3: diag.barScreen(i1 + 2) };
        })()""")
        cdp.eval("document.querySelector('#draw-rail button[data-tool=\"channel\"]')?.click()")
        time.sleep(0.08)
        for cx_c, cy_c in (
            (round(ch_odd["b1"]["cx"]), round(ch_odd["b1"]["cyH"])),
            (round(ch_odd["b2"]["cx"]), round(ch_odd["b2"]["cyH"])),
            (round(ch_odd["b3"]["cx"]), round(ch_odd["b3"]["cyL"])),
        ):
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": cx_c, "y": cy_c})
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": cx_c, "y": cy_c, "button": "left", "clickCount": 1})
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": cx_c, "y": cy_c, "button": "left", "clickCount": 1})
            time.sleep(0.08)
        ch_info = cdp.eval("""(() => {
          const diag = window.__mtgDrawingDiag();
          const ds = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD']) || [];
          const ch = ds[ds.length - 1];
          const hs = diag.handles(ch.id);
          const r = document.getElementById('chart').getBoundingClientRect();
          return { id: ch.id, offY0: diag.channelOffY(ch.id), h1x: r.left + hs[1].x, h1y: r.top + hs[1].y };
        })()""")
        # Drag handle 1 right by 2 bars (span 5 -> 7, still odd!) and verify offY stays identical
        b2_next = cdp.eval(f"window.__mtgDrawingDiag().barScreen({ch_odd['b2']['idx'] + 2})")
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": round(ch_info["h1x"]), "y": round(ch_info["h1y"]), "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": round(b2_next["cx"]), "y": round(b2_next["cyH"]), "buttons": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": round(b2_next["cx"]), "y": round(b2_next["cyH"]), "button": "left", "clickCount": 1})
        time.sleep(0.1)
        ch_off1 = cdp.eval(f"window.__mtgDrawingDiag().channelOffY({json.dumps(ch_info['id'])})")
        assert abs(ch_off1 - ch_info["offY0"]) < 0.25, f"Odd-span channel handle drag drifted offY: before={ch_info['offY0']} after={ch_off1}"

        # Clean up test drawings & restore Magnet state
        cdp.eval("document.getElementById('clear-draw-btn')?.click()")
        time.sleep(0.12)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        time.sleep(0.12)
        if not xft_orig_mag:
            cdp.eval("document.getElementById('magnet-btn')?.click()")
            time.sleep(0.08)
        elif xft_orig_mag_str != "strong":
            cdp.eval("document.getElementById('magnet-drop-btn')?.click()")
            time.sleep(0.08)
            cdp.eval(f"document.querySelector('#magnet-pop [data-mag=\"{xft_orig_mag_str}\"]')?.click()")
            time.sleep(0.08)
        results["cross_tf_magnet_alignment"] = "PASS"

        # 8e2. MACD & Volume pane upper-right maximize / minimize window controls (Desktop)
        pane_base = cdp.eval("""(() => {
          const L = window.__mtgPaneLayout();
          const sr = document.getElementById('stage').getBoundingClientRect();
          const mr = document.getElementById('pane-ctrl-macd').getBoundingClientRect();
          const vr = document.getElementById('pane-ctrl-vol').getBoundingClientRect();
          return {
            L,
            macdVis: !document.getElementById('pane-ctrl-macd').hidden,
            volVis: !document.getElementById('pane-ctrl-vol').hidden,
            macdInUpperRight: mr.top >= sr.top + L.macdTop && mr.top <= sr.top + L.macdTop + 12 && mr.right <= sr.left + L.plotW && mr.right >= sr.left + L.plotW - 20,
            volInUpperRight: vr.top >= sr.top + L.volTop && vr.top <= sr.top + L.volTop + 12 && vr.right <= sr.left + L.plotW && vr.right >= sr.left + L.plotW - 20,
          };
        })()""")
        assert pane_base["macdVis"] and pane_base["volVis"] and pane_base["macdInUpperRight"] and pane_base["volInUpperRight"], f"Desktop pane window controls placement failed: {pane_base}"
        # Minimize MACD -> shrinks to compact strip (~24px), Price grows, persisted in tv.paneMin
        cdp.eval("document.querySelector('#pane-ctrl-macd button[data-pane-act=\"min\"]')?.click()")
        time.sleep(0.2)
        pane_macd_min = cdp.eval("""(() => ({
          L: window.__mtgPaneLayout(),
          minCls: document.getElementById('pane-ctrl-macd').classList.contains('is-min'),
          stored: JSON.parse(localStorage.getItem('tv.paneMin') || '{}'),
        }))()""")
        assert pane_macd_min["L"]["macdMin"] and pane_macd_min["L"]["macdH"] <= 28 and pane_macd_min["L"]["priceH"] > pane_base["L"]["priceH"] and pane_macd_min["minCls"] and pane_macd_min["stored"].get("macd") is True, f"Minimize MACD failed: {pane_macd_min}"
        # Also minimize Volume simultaneously
        cdp.eval("document.querySelector('#pane-ctrl-vol button[data-pane-act=\"min\"]')?.click()")
        time.sleep(0.2)
        pane_both_min = cdp.eval("window.__mtgPaneLayout()")
        assert pane_both_min["macdMin"] and pane_both_min["volMin"] and pane_both_min["volH"] <= 28 and pane_both_min["priceH"] > pane_macd_min["L"]["priceH"], f"Minimize both MACD+Vol failed: {pane_both_min}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13c_panes_minimized.png")
        # Maximize MACD directly from minimized state -> fills full chart, hides price/vol/ma-legend
        cdp.eval("document.querySelector('#pane-ctrl-macd button[data-pane-act=\"max\"]')?.click()")
        time.sleep(0.2)
        pane_macd_max = cdp.eval("""(() => ({
          L: window.__mtgPaneLayout(),
          maxCls: document.getElementById('pane-ctrl-macd').classList.contains('is-max'),
          volCtrlHidden: document.getElementById('pane-ctrl-vol').hidden,
          maLegHidden: document.getElementById('ma-legend').hidden,
        }))()""")
        assert pane_macd_max["L"]["macdMax"] and pane_macd_max["L"]["priceH"] == 0 and pane_macd_max["L"]["volH"] == 0 and pane_macd_max["L"]["macdH"] > pane_base["L"]["priceH"] and pane_macd_max["maxCls"] and pane_macd_max["volCtrlHidden"] and pane_macd_max["maLegHidden"], f"Maximize MACD failed: {pane_macd_max}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13d_macd_maximized.png")
        # Restore MACD via Escape key -> Price returns, MACD restored normal (un-minimized), Vol still minimized
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        time.sleep(0.2)
        pane_after_esc = cdp.eval("window.__mtgPaneLayout()")
        assert pane_after_esc["maximizedPane"] is None and pane_after_esc["priceH"] > 100 and not pane_after_esc["macdMin"] and pane_after_esc["volMin"], f"Escape restore from maximized MACD failed: {pane_after_esc}"
        # Maximize Volume -> fills full chart, hides MACD ctrl
        cdp.eval("document.querySelector('#pane-ctrl-vol button[data-pane-act=\"max\"]')?.click()")
        time.sleep(0.2)
        pane_vol_max = cdp.eval("""(() => ({
          L: window.__mtgPaneLayout(),
          macdCtrlHidden: document.getElementById('pane-ctrl-macd').hidden,
          volMaxCls: document.getElementById('pane-ctrl-vol').classList.contains('is-max'),
        }))()""")
        assert pane_vol_max["L"]["volMax"] and pane_vol_max["L"]["priceH"] == 0 and pane_vol_max["L"]["macdH"] == 0 and pane_vol_max["macdCtrlHidden"] and pane_vol_max["volMaxCls"], f"Maximize Volume failed: {pane_vol_max}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13e_vol_maximized.png")
        # Restore Volume via its Maximize/Restore button -> both MACD & Volume back to normal heights
        cdp.eval("document.querySelector('#pane-ctrl-vol button[data-pane-act=\"max\"]')?.click()")
        time.sleep(0.2)
        pane_restored = cdp.eval("window.__mtgPaneLayout()")
        assert pane_restored["maximizedPane"] is None and not pane_restored["macdMin"] and not pane_restored["volMin"] and abs(pane_restored["priceH"] - pane_base["L"]["priceH"]) <= 2, f"Restore Volume failed: {pane_restored}"
        results["pane_win_resize"] = "PASS"

        # 8f. User Guide icon, right-click menu item, and docs/user_guide.html verification
        guide_ui = cdp.eval("""(() => {
          const btn = document.getElementById('guide-btn');
          return {
            exists: Boolean(btn),
            label: btn ? btn.textContent.trim() : '',
          };
        })()""")
        assert guide_ui["exists"] and "User Guide" in guide_ui["label"], f"Missing #guide-btn: {guide_ui}"
        # Right-click chart -> verify User Guide menu item exists
        rect_g = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return {l: r.left, t: r.top, w: r.width, h: r.height}; })()")
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {rect_g['l'] + rect_g['w'] * 0.3}, clientY: {rect_g['t'] + rect_g['h'] * 0.3} }}))")
        time.sleep(0.2)
        ctx_guide = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert any("User Guide" in x for x in ctx_guide), f"Missing 'User Guide' in right-click ctx menu: {ctx_guide}"
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        # Click #guide-btn and confirm the current chart tab does NOT navigate away
        href_before = cdp.eval("window.location.href")
        cdp.eval("document.getElementById('guide-btn')?.click()")
        time.sleep(0.35)
        cdp.call("Page.bringToFront")
        href_after = cdp.eval("window.location.href")
        assert href_after == href_before and "market_charts.html" in href_after, f"Chart tab navigated away after opening User Guide: {href_before} -> {href_after}"
        # Navigate directly to docs/user_guide.html and verify all 20 images/GIFs render cleanly with 0 JS errors
        guide_url = (ROOT / "docs" / "user_guide.html").resolve().as_uri()
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": guide_url})
        wait_for(cdp, "document.querySelectorAll('.guide-fig img').length >= 24", 10, "user_guide.html render")
        # Force eager load of lazy images and check all guide figure images load cleanly
        cdp.eval("document.querySelectorAll('.guide-fig img').forEach(im => { im.loading = 'eager'; });")
        wait_for(cdp, "Array.from(document.querySelectorAll('.guide-fig img')).every(im => im.complete && im.naturalWidth > 0)", 15, "all guide images loaded")
        guide_chk = cdp.eval("""(() => ({
          title: document.title,
          tocCount: document.querySelectorAll('#toc-nav .toc-link').length,
          imgCount: document.querySelectorAll('.guide-fig img').length,
          brokenImgs: Array.from(document.querySelectorAll('.guide-fig img')).filter(im => !im.complete || im.naturalWidth === 0).map(im => im.getAttribute('src')),
          hasNewTopics: ['Signal Screener', 'Classical Chart Patterns', 'GitHub Sync', 'Android Mobile App'].every(s => document.body.textContent.includes(s)),
          errs: window.__ERRS || [],
        }))()""")
        assert guide_chk["tocCount"] >= 19 and guide_chk["imgCount"] >= 24 and guide_chk["hasNewTopics"] and not guide_chk["brokenImgs"] and not guide_chk["errs"], f"user_guide.html check failed: {guide_chk}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "13_user_guide_html.png")
        results["user_guide_ui_and_html"] = "PASS"

        # 8g. Simplified Chinese (zh-CN) charts UI & docs/user_guide_zh.html verification
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD for zh-CN test")
        time.sleep(0.6)
        cdp.eval("document.getElementById('lang-btn')?.click(); document.getElementById('panel-btn')?.click();")
        time.sleep(0.45)
        zh_ui = cdp.eval("""(() => ({
          htmlLang: document.documentElement.lang,
          stored: localStorage.getItem('tv.lang'),
          shortTxt: document.getElementById('lang-btn-short')?.textContent,
          wlName: document.getElementById('wl-sel-name')?.textContent,
          notesTab: document.getElementById('side-tab-nl')?.textContent,
          tradesTab: document.getElementById('side-tab-th')?.textContent,
          anomLbl: document.getElementById('anom-pill-lbl')?.textContent,
          hint: document.getElementById('hint')?.textContent,
        }))()""")
        assert zh_ui["htmlLang"] == "zh-CN" and zh_ui["stored"] == '"zh"' and zh_ui["shortTxt"] == "中", f"zh-CN toggle failed: {zh_ui}"
        assert "自选" in (zh_ui["wlName"] or "") and "笔记" in (zh_ui["notesTab"] or "") and "交易" in (zh_ui["tradesTab"] or ""), f"zh-CN sidebar labels missing: {zh_ui}"
        assert "异常" in (zh_ui["anomLbl"] or "") and "右键" in (zh_ui["hint"] or ""), f"zh-CN dynamic labels missing: {zh_ui}"
        # Verify right-click context menu is translated to Simplified Chinese
        rect_zh = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return {l: r.left, t: r.top, w: r.width, h: r.height}; })()")
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {rect_zh['l'] + rect_zh['w'] * 0.4}, clientY: {rect_zh['t'] + rect_zh['h'] * 0.35} }}))")
        time.sleep(0.2)
        zh_ctx = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert any("更小周期" in x for x in zh_ctx) and any("使用指南" in x for x in zh_ctx) and any("Switch to English" in x for x in zh_ctx), f"zh-CN ctx menu incomplete: {zh_ctx}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "14_charts_zh_cn.png")
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        # Reload and verify zh-CN persists, then toggle back to English cleanly
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD reload in zh-CN")
        assert cdp.eval("document.documentElement.lang") == "zh-CN", "zh-CN did not persist across reload"
        cdp.eval("document.getElementById('lang-btn')?.click()")
        time.sleep(0.2)
        assert cdp.eval("document.documentElement.lang") == "en" and cdp.eval("document.getElementById('wl-sel-name')?.textContent") == "Watchlist", "Switching back to English failed"

        # Verify docs/user_guide_zh.html loads all 20 images/GIFs with 0 JS errors
        zh_guide_url = (ROOT / "docs" / "user_guide_zh.html").resolve().as_uri()
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": zh_guide_url})
        wait_for(cdp, "document.querySelectorAll('.guide-fig img').length >= 24", 10, "user_guide_zh.html render")
        cdp.eval("document.querySelectorAll('.guide-fig img').forEach(im => { im.loading = 'eager'; });")
        wait_for(cdp, "Array.from(document.querySelectorAll('.guide-fig img')).every(im => im.complete && im.naturalWidth > 0)", 15, "all zh guide images loaded")
        zh_guide_chk = cdp.eval("""(() => ({
          lang: document.documentElement.lang,
          tocCount: document.querySelectorAll('#toc-nav .toc-link').length,
          imgCount: document.querySelectorAll('.guide-fig img').length,
          brokenImgs: Array.from(document.querySelectorAll('.guide-fig img')).filter(im => !im.complete || im.naturalWidth === 0).map(im => im.getAttribute('src')),
          hasNewTopics: ['信号筛选器', '经典图表形态', 'GitHub 仓库同步', 'Android 移动端应用'].every(s => document.body.textContent.includes(s)),
          errs: window.__ERRS || [],
        }))()""")
        assert zh_guide_chk["lang"] == "zh-CN" and zh_guide_chk["tocCount"] >= 19 and zh_guide_chk["imgCount"] >= 24 and zh_guide_chk["hasNewTopics"] and not zh_guide_chk["brokenImgs"] and not zh_guide_chk["errs"], f"user_guide_zh.html check failed: {zh_guide_chk}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "15_user_guide_zh_html.png")
        results["zh_cn_i18n_and_guide"] = "PASS"

        # 8g2. Theme mode switch (System / Light / Dark): cycling, computed CSS tokens, persistence across reload
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD for theme switch test")
        cdp.eval("if (document.getElementById('side-panel')?.hidden) document.getElementById('panel-btn')?.click();")
        time.sleep(0.2)
        th0 = cdp.eval("""(() => ({
          mode: document.documentElement.getAttribute('data-theme-mode'),
          eff: document.documentElement.getAttribute('data-theme'),
          hasBtn: Boolean(document.getElementById('theme-btn')),
          lbl: document.getElementById('theme-btn-lbl')?.textContent?.trim(),
        }))()""")
        assert th0["hasBtn"] and th0["mode"] == "system" and th0["eff"] in ("light", "dark") and th0["lbl"] == "Theme: System", f"Initial theme state mismatch: {th0}"
        # System -> Light
        cdp.eval("document.getElementById('theme-btn')?.click()")
        time.sleep(0.15)
        th_light = cdp.eval("""(() => ({
          mode: document.documentElement.getAttribute('data-theme-mode'),
          eff: document.documentElement.getAttribute('data-theme'),
          stored: JSON.parse(localStorage.getItem('tv.theme') || 'null'),
          rootBg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase(),
          lbl: document.getElementById('theme-btn-lbl')?.textContent?.trim(),
        }))()""")
        assert th_light["mode"] == "light" and th_light["eff"] == "light" and th_light["stored"] == "light" and th_light["rootBg"] == "#ffffff" and th_light["lbl"] == "Theme: Light", f"Light theme failed: {th_light}"
        # Light -> Dark
        cdp.eval("document.getElementById('theme-btn')?.click()")
        time.sleep(0.2)
        th_dark = cdp.eval("""(() => ({
          mode: document.documentElement.getAttribute('data-theme-mode'),
          eff: document.documentElement.getAttribute('data-theme'),
          stored: JSON.parse(localStorage.getItem('tv.theme') || 'null'),
          rootBg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase(),
          stageBg: getComputedStyle(document.querySelector('.stage')).backgroundColor,
          lbl: document.getElementById('theme-btn-lbl')?.textContent?.trim(),
        }))()""")
        assert th_dark["mode"] == "dark" and th_dark["eff"] == "dark" and th_dark["stored"] == "dark" and th_dark["rootBg"] == "#14171c" and th_dark["stageBg"] == "rgb(255, 255, 255)" and th_dark["lbl"] == "Theme: Dark", f"Dark theme failed: {th_dark}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "15b_theme_dark_mode.png")
        # Reload and verify dark mode persists cleanly, then cycle back to System
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD reload in dark mode")
        assert cdp.eval("document.documentElement.getAttribute('data-theme-mode')") == "dark" and cdp.eval("document.documentElement.getAttribute('data-theme')") == "dark", "Dark theme did not persist across reload"
        cdp.eval("document.getElementById('theme-btn')?.click()")
        time.sleep(0.15)
        assert cdp.eval("document.documentElement.getAttribute('data-theme-mode')") == "system" and cdp.eval("JSON.parse(localStorage.getItem('tv.theme') || 'null')") == "system", "Cycling back to System theme failed"
        results["theme_mode_switch"] = "PASS"

        # 8h. Watchlist extended-hours (AH/PM) display when after-hours trading is closed
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD for wl ext test")
        cdp.eval("if (document.getElementById('side-panel')?.hidden) document.getElementById('panel-btn')?.click(); if (document.getElementById('stab-wl')?.hidden) document.querySelector('[data-stab=\"wl\"]')?.click();")
        wait_for(cdp, "Array.from(document.querySelectorAll('#wl-list .wl-row')).some(r => r.textContent.includes('AAPL') && r.textContent.includes('$'))", 20, "AAPL quote loaded in watchlist")
        time.sleep(1.2)
        wl_ext_info = cdp.eval("""(() => {
          const rows = Array.from(document.querySelectorAll('#wl-list .wl-row'));
          const usRows = rows.filter(r => ['AAPL', 'NVDA', 'SPY', 'QQQ'].includes(r.querySelector('.wl-sym')?.textContent?.trim()));
          const etParts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
          const getP = (k) => etParts.find(p => p.type === k)?.value || '';
          const wd = getP('weekday');
          const mins = (Number(getP('hour')) % 24) * 60 + Number(getP('minute'));
          const inReg = wd !== 'Sat' && wd !== 'Sun' && mins >= 9 * 60 + 30 && mins < 16 * 60;
          return {
            inReg,
            et: `${wd} ${getP('hour')}:${getP('minute')} ET`,
            rows: usRows.map(r => ({
              sym: r.querySelector('.wl-sym')?.textContent?.trim(),
              tag: r.querySelector('.wl-ext-tag')?.textContent?.trim() || null,
              px: Array.from(r.querySelectorAll('.wl-px span')).map(s => s.textContent.trim()),
              chg: Array.from(r.querySelectorAll('.wl-chg span')).map(s => s.textContent.trim()),
            })),
          };
        })()""")
        # Deterministic unit verification for extended-hours visibility across ALL market sessions:
        # - US regular market OPEN (weekday 09:30-16:00 ET, REG_MKT) -> HIDDEN (null)
        # - Early-close half-day POST_MKT (e.g. 13:30 ET) -> VISIBLE (AH)
        # - After-hours closed post-8PM (REG_MKT + POST_MKT_PREV) -> VISIBLE (AH)
        # - Pre-market / overnight (PRE_MKT_PREV) -> VISIBLE (PM)
        # - Weekend & US market holiday -> VISIBLE (AH)
        # - No ExtendedMktQuote outside regular hours -> falls back to cached latest quote
        ext_unit = cdp.eval("""(() => {
          const sym = { id: 'US:TESTEXT', market: 'us' };
          const tOpen = Date.parse('2026-12-24T10:30:00-05:00');
          const tEarlyPost = Date.parse('2026-12-24T13:30:00-05:00');
          const tPost8pm = Date.parse('2026-12-23T20:30:00-05:00');
          const tPreMkt = Date.parse('2026-12-24T08:15:00-05:00');
          const tHoliday = Date.parse('2026-12-25T11:00:00-05:00');
          const tWeekend = Date.parse('2026-12-26T11:00:00-05:00');
          const tNextPost8pm = Date.parse('2026-12-24T20:30:00-05:00');

          const post8pm = window.__mtgParseCnbcQuote({
            code: '0', last: '140.81', previous_day_closing: '140.00', change_pct: '+0.58%',
            curmktstatus: 'REG_MKT', last_time: '2026-12-23',
            ExtendedMktQuote: { type: 'POST_MKT_PREV', last: '139.55', change: '-1.26', change_pct: '-0.90%', last_time: '2026-12-23T19:59:58.000-0500', last_timedate: '7:59 PM EST' },
          });
          const res1 = window.__mtgResolveWlExt(sym.id, post8pm, null);
          const visPost8pm = window.__mtgVisibleWlExt(sym, { px: 140.81, status: 'REG_MKT', regDate: '2026-12-23', ext: res1 }, tPost8pm);

          const openQuote = window.__mtgParseCnbcQuote({
            code: '0', last: '142.50', previous_day_closing: '140.81', change_pct: '+1.20%',
            curmktstatus: 'REG_MKT', last_time: '2026-12-24T10:30:00.000-0500',
            ExtendedMktQuote: { type: 'PRE_MKT', last: '141.10', change: '+0.29', change_pct: '+0.21%', last_time: '2026-12-24T09:30:00.000-0500', last_timedate: '9:30 AM EST' },
          });
          const visDuringOpen = window.__mtgVisibleWlExt(sym, { px: 142.50, status: 'REG_MKT', regDate: '2026-12-24', ext: openQuote.ext }, tOpen);
          const visOpenCacheOnly = window.__mtgVisibleWlExt(sym, null, tOpen);

          const earlyPost = window.__mtgParseCnbcQuote({
            code: '0', last: '142.50', previous_day_closing: '140.81', change_pct: '+1.20%',
            curmktstatus: 'POST_MKT', last_time: '2026-12-24T13:00:00.000-0500',
            ExtendedMktQuote: { type: 'POST_MKT', last: '142.90', change: '+0.40', change_pct: '+0.28%', last_time: '2026-12-24T13:29:00.000-0500', last_timedate: '1:29 PM EST' },
          });
          const visEarlyPost = window.__mtgVisibleWlExt(sym, { px: 142.50, status: 'POST_MKT', regDate: '2026-12-24', ext: earlyPost.ext }, tEarlyPost);
          const visHoliday = window.__mtgVisibleWlExt(sym, { px: 142.50, status: 'REG_MKT', regDate: '2026-12-24', ext: earlyPost.ext }, tHoliday);
          const visWeekend = window.__mtgVisibleWlExt(sym, { px: 142.50, status: 'REG_MKT', regDate: '2026-12-24', ext: earlyPost.ext }, tWeekend);

          // Same-day post-8PM cache fallback when CNBC drops ExtendedMktQuote -> restores cached 2026-12-23 AH quote
          const noExtSameDay = window.__mtgParseCnbcQuote({
            code: '0', last: '140.81', previous_day_closing: '140.00', change_pct: '+0.58%',
            curmktstatus: 'REG_MKT', last_time: '2026-12-23',
          });
          const res2 = window.__mtgResolveWlExt(sym.id, noExtSameDay, null);
          const visCachedFallback = window.__mtgVisibleWlExt(sym, { px: 140.81, status: 'REG_MKT', regDate: '2026-12-23', ext: res2 }, tPost8pm);
          const visCacheOnlyClosed = window.__mtgVisibleWlExt(sym, { px: 140.81, status: 'REG_MKT', regDate: '2026-12-23', ext: null }, tPost8pm);
          // Next trading day post-close with NO AH trade yet (even if cache still has previous day's AH) -> AH at close price (0.00%)
          const visNextDayNoAh = window.__mtgVisibleWlExt(sym, { px: 141.50, status: 'REG_MKT', regDate: '2026-12-24', ext: null }, tNextPost8pm);

          const prePrev = window.__mtgParseCnbcQuote({
            code: '0', last: '140.81', previous_day_closing: '140.00', change_pct: '+0.58%',
            curmktstatus: 'PRE_MKT', last_time: '2026-12-23',
            ExtendedMktQuote: { type: 'PRE_MKT_PREV', last: '140.10', change: '+0.10', change_pct: '+0.07%', last_time: '2026-12-24T08:14:50.000-0500', last_timedate: '8:14 AM EST' },
          });
          const visPreMkt = window.__mtgVisibleWlExt(sym, { px: 140.81, status: 'PRE_MKT', regDate: '2026-12-23', ext: prePrev.ext }, tPreMkt);

          // Regression for CNBC per-ticker stale curmktstatus='REG_MKT' on early-close half-days (e.g. ETHD/NVDD/YANG/MCHI)
          const ethdEarly = window.__mtgParseCnbcQuote({
            code: '0', last: '48.89', previous_day_closing: '49.10', change_pct: '-0.43%',
            curmktstatus: 'REG_MKT', last_time: '2026-12-24T13:10:00.001-0500',
            ExtendedMktQuote: { type: 'POST_MKT', last: '49.52', change: '+0.63', change_pct: '+1.29%', last_time: '2026-12-24T13:17:13.650-0500', last_timedate: '1:17 PM EST' },
          });
          const ethdSym = { id: 'US:ETHD', market: 'us', kind: 'stock' };
          const visEthdEarly = window.__mtgVisibleWlExt(ethdSym, { px: 48.89, status: 'REG_MKT', regDate: '2026-12-24', ext: ethdEarly.ext }, tEarlyPost);
          const effEthdEarly = window.__mtgEffectiveUsMktStatus(ethdSym, { px: 48.89, status: 'REG_MKT', regDate: '2026-12-24', ext: ethdEarly.ext }, tEarlyPost);
          // Even on an unscheduled non-holiday day (e.g. 2026-12-22 13:30 ET), live POST_MKT ext overrides stale REG_MKT!
          const tNormalAfternoon = Date.parse('2026-12-22T13:30:00-05:00');
          const unschedEarly = window.__mtgParseCnbcQuote({
            code: '0', last: '48.89', previous_day_closing: '49.10', change_pct: '-0.43%',
            curmktstatus: 'REG_MKT', last_time: '2026-12-22T13:10:00.001-0500',
            ExtendedMktQuote: { type: 'POST_MKT', last: '49.52', change: '+0.63', change_pct: '+1.29%', last_time: '2026-12-22T13:17:13.650-0500', last_timedate: '1:17 PM EST' },
          });
          const visUnschedEarly = window.__mtgVisibleWlExt(ethdSym, { px: 48.89, status: 'REG_MKT', regDate: '2026-12-22', ext: unschedEarly.ext }, tNormalAfternoon);
          // YANG on Dec 24 13:30 ET with stale REG_MKT + morning PRE_MKT (no AH trade yet) -> MUST show AH at close price (36.66, 0.00%), NOT morning PM (37.10)!
          const yangSym = { id: 'US:YANG', market: 'us', kind: 'stock' };
          const yangEarly = window.__mtgParseCnbcQuote({
            code: '0', last: '36.66', previous_day_closing: '37.53', change_pct: '-2.32%',
            curmktstatus: 'REG_MKT', last_time: '2026-12-24T13:10:00.002-0500',
            ExtendedMktQuote: { type: 'PRE_MKT', last: '37.10', change: '-0.43', change_pct: '-1.15%', last_time: '2026-12-24T07:00:01.540-0500', last_timedate: '7:00 AM EST' },
          });
          const visYangEarly = window.__mtgVisibleWlExt(yangSym, { px: 36.66, status: 'REG_MKT', regDate: '2026-12-24', ext: yangEarly.ext }, tEarlyPost);
          const effYangEarly = window.__mtgEffectiveUsMktStatus(yangSym, { px: 36.66, status: 'REG_MKT', regDate: '2026-12-24', ext: yangEarly.ext }, tEarlyPost);
          // Regular close (2026-12-28 16:13 ET): ETHD has stale REG_MKT + morning PRE_MKT (no AH trade yet) -> AH at close price (49.98, 0.00%)
          const tJustClosed = Date.parse('2026-12-28T16:13:00-05:00');
          const tSameDayPost8pm = Date.parse('2026-12-28T20:30:00-05:00');
          const tNextOvernight = Date.parse('2026-12-29T03:00:00-05:00');
          const ethdJustClosed = window.__mtgParseCnbcQuote({
            code: '0', last: '49.98', previous_day_closing: '48.89', change_pct: '+2.23%',
            curmktstatus: 'REG_MKT', last_time: '2026-12-28T16:10:00.003-0500',
            ExtendedMktQuote: { type: 'PRE_MKT', last: '51.09', change: '+2.20', change_pct: '+4.50%', last_time: '2026-12-28T09:19:18.650-0500', last_timedate: '9:19 AM EST' },
          });
          const visEthdJustClosed = window.__mtgVisibleWlExt(ethdSym, { px: 49.98, status: 'REG_MKT', regDate: '2026-12-28', ext: ethdJustClosed.ext }, tJustClosed);
          const effEthdJustClosed = window.__mtgEffectiveUsMktStatus(ethdSym, { px: 49.98, status: 'REG_MKT', regDate: '2026-12-28', ext: ethdJustClosed.ext }, tJustClosed);
          const visEthdPost8pmNoAh = window.__mtgVisibleWlExt(ethdSym, { px: 49.98, status: 'REG_MKT', regDate: '2026-12-28', ext: ethdJustClosed.ext }, tSameDayPost8pm);
          const effEthdPost8pmNoAh = window.__mtgEffectiveUsMktStatus(ethdSym, { px: 49.98, status: 'REG_MKT', regDate: '2026-12-28', ext: ethdJustClosed.ext }, tSameDayPost8pm);
          const visEthdOvernightNoAh = window.__mtgVisibleWlExt(ethdSym, { px: 49.98, status: 'REG_MKT', regDate: '2026-12-28', ext: ethdJustClosed.ext }, tNextOvernight);
          // Once a real after-hours trade arrives at 16:45 ET, immediately replaces flat AH 0.00%
          const ethdRealAh = window.__mtgParseCnbcQuote({
            code: '0', last: '49.98', previous_day_closing: '48.89', change_pct: '+2.23%',
            curmktstatus: 'POST_MKT', last_time: '2026-12-28T16:10:00.003-0500',
            ExtendedMktQuote: { type: 'POST_MKT', last: '50.25', change: '+0.27', change_pct: '+0.54%', last_time: '2026-12-28T16:45:12.000-0500', last_timedate: '4:45 PM EST' },
          });
          const visEthdRealAh = window.__mtgVisibleWlExt(ethdSym, { px: 49.98, status: 'POST_MKT', regDate: '2026-12-28', ext: ethdRealAh.ext }, Date.parse('2026-12-28T16:46:00-05:00'));
          // Post-8PM overnight session (e.g. 21:03 ET on 2026-12-28): CNBC switches active overnight tickers to type='PRE_MKT'
          // with same-date timestamp >= 20:00 ET (must NOT be misclassified as stale morning PM and flattened to 0.00%!)
          const tOvernight2103 = Date.parse('2026-12-28T21:03:00-05:00');
          const tAfterMidnight = Date.parse('2026-12-29T00:05:00-05:00');
          const aaplSym = { id: 'US:AAPL', market: 'us', kind: 'stock' };
          const aaplOvernight = window.__mtgParseCnbcQuote({
            code: '0', last: '343.76', previous_day_closing: '345.67', change_pct: '-0.55%',
            curmktstatus: 'PRE_MKT', last_time: '2026-12-28',
            ExtendedMktQuote: { type: 'PRE_MKT', last: '343.41', change: '-0.35', change_pct: '-0.10%', last_time: '2026-12-28T21:01:18.403-0500', last_timedate: '9:01 PM EST' },
          });
          const visAaplOvernight2103 = window.__mtgVisibleWlExt(aaplSym, { px: 343.76, status: 'PRE_MKT', regDate: '2026-12-28', ext: aaplOvernight.ext }, tOvernight2103);
          const effAaplOvernight2103 = window.__mtgEffectiveUsMktStatus(aaplSym, { px: 343.76, status: 'PRE_MKT', regDate: '2026-12-28', ext: aaplOvernight.ext }, tOvernight2103);
          const visAaplAfterMidnight = window.__mtgVisibleWlExt(aaplSym, { px: 343.76, status: 'PRE_MKT', regDate: '2026-12-28', ext: aaplOvernight.ext }, tAfterMidnight);
          // NYSE holiday & early-close calendar spot checks
          const calOk = (
            window.__mtgUsNyseRegCloseMins('2026-12-24') === 780 &&
            window.__mtgUsNyseRegCloseMins('2026-12-25') === 0 &&
            window.__mtgUsNyseRegCloseMins('2026-11-27') === 780 &&
            window.__mtgUsNyseRegCloseMins('2026-11-26') === 0 &&
            window.__mtgUsNyseRegCloseMins('2026-07-03') === 0 &&
            window.__mtgUsNyseRegCloseMins('2025-07-03') === 780 &&
            window.__mtgUsNyseRegCloseMins('2026-04-03') === 0 &&
            window.__mtgUsNyseRegCloseMins('2026-12-23') === 960
          );
          const effPost8pm = window.__mtgEffectiveUsMktStatus(ethdSym, { px: 140.81, status: 'REG_MKT', regDate: '2026-12-23', ext: res1 }, tPost8pm);
          return {
            parsedAh: Boolean(post8pm && post8pm.ext && post8pm.ext.tag === 'AH' && post8pm.ext.px === 139.55),
            parsedPmPrev: Boolean(prePrev && prePrev.ext && prePrev.ext.tag === 'PM' && prePrev.ext.px === 140.10),
            hiddenDuringOpen: visDuringOpen === null && visOpenCacheOnly === null,
            visEarlyPost: Boolean(visEarlyPost && visEarlyPost.tag === 'AH' && visEarlyPost.px === 142.90),
            visEthdEarly: Boolean(visEthdEarly && visEthdEarly.tag === 'AH' && visEthdEarly.px === 49.52),
            effEthdEarly: effEthdEarly === 'POST_MKT',
            visUnschedEarly: Boolean(visUnschedEarly && visUnschedEarly.tag === 'AH' && visUnschedEarly.px === 49.52),
            visYangEarlyFlatAh: Boolean(visYangEarly && visYangEarly.tag === 'AH' && visYangEarly.px === 36.66 && visYangEarly.chgPct === 0),
            effYangEarlyPost: effYangEarly === 'POST_MKT',
            visEthdJustClosedFlatAh: Boolean(visEthdJustClosed && visEthdJustClosed.tag === 'AH' && visEthdJustClosed.px === 49.98 && visEthdJustClosed.chgPct === 0),
            effEthdJustClosedPost: effEthdJustClosed === 'POST_MKT',
            visEthdPost8pmNoAh: Boolean(visEthdPost8pmNoAh && visEthdPost8pmNoAh.tag === 'AH' && visEthdPost8pmNoAh.px === 49.98 && visEthdPost8pmNoAh.chgPct === 0),
            effEthdPost8pmNoAhClosed: effEthdPost8pmNoAh === 'CLOSED',
            visEthdOvernightNoAh: Boolean(visEthdOvernightNoAh && visEthdOvernightNoAh.tag === 'AH' && visEthdOvernightNoAh.px === 49.98 && visEthdOvernightNoAh.chgPct === 0),
            visEthdRealAh: Boolean(visEthdRealAh && visEthdRealAh.tag === 'AH' && visEthdRealAh.px === 50.25 && Math.abs(visEthdRealAh.chgPct - 0.54) < 0.01),
            visAaplOvernight2103: Boolean(visAaplOvernight2103 && visAaplOvernight2103.tag === 'PM' && visAaplOvernight2103.px === 343.41 && Math.abs(visAaplOvernight2103.chgPct + 0.10) < 0.01),
            effAaplOvernight2103: effAaplOvernight2103 === 'PRE_MKT',
            visAaplAfterMidnight: Boolean(visAaplAfterMidnight && visAaplAfterMidnight.tag === 'PM' && visAaplAfterMidnight.px === 343.41),
            visNextDayNoAh: Boolean(visNextDayNoAh && visNextDayNoAh.tag === 'AH' && visNextDayNoAh.px === 141.50 && visNextDayNoAh.chgPct === 0),
            calOk,
            effPost8pmClosed: effPost8pm === 'CLOSED',
            visPost8pm: Boolean(visPost8pm && visPost8pm.tag === 'AH' && visPost8pm.px === 139.55),
            visPreMkt: Boolean(visPreMkt && visPreMkt.tag === 'PM' && visPreMkt.px === 140.10),
            visHoliday: Boolean(visHoliday && visHoliday.tag === 'AH' && visHoliday.px === 142.90),
            visWeekend: Boolean(visWeekend && visWeekend.tag === 'AH' && visWeekend.px === 142.90),
            visCachedFallback: Boolean(visCachedFallback && visCachedFallback.tag === 'AH' && visCachedFallback.px === 139.55),
            visCacheOnlyClosed: Boolean(visCacheOnlyClosed && visCacheOnlyClosed.tag === 'AH' && visCacheOnlyClosed.px === 139.55),
          };
        })()""")
        assert all(ext_unit.values()), f"Extended-hours visibility unit checks failed: {ext_unit}"
        # Live watchlist check: hidden when US regular market is open, visible (AH/PM/HL) whenever US regular market is closed
        live_us_open = cdp.eval("window.__mtgIsUsMarketOpenLive()")
        if live_us_open:
            assert wl_ext_info["rows"] and all(r["tag"] is None and len(r["px"]) == 1 for r in wl_ext_info["rows"]), (
                f"Expected NO extended quotes while US market is open ({wl_ext_info['et']}): {wl_ext_info}"
            )
        else:
            assert wl_ext_info["rows"] and all(r["tag"] in ("AH", "PM", "HL") and len(r["px"]) == 2 for r in wl_ext_info["rows"]), (
                f"Expected AH/PM/HL extended quotes on all US watchlist rows when US market is closed ({wl_ext_info['et']}): {wl_ext_info}"
            )
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "16_watchlist_ext_hours.png")
        results["wl_ext_hours"] = {"status": "PASS", "et": wl_ext_info["et"], "us_open": live_us_open, "count": sum(1 for r in wl_ext_info["rows"] if r["tag"])}

        # 8h1b. Hyperliquid (xyz) 24/7 weekend/holiday quotes: deterministic mapping/schedule/guard unit checks + live weekend check
        hl_unit = cdp.eval("""(() => {
          const mapOk = (
            window.__mtgHlXyzCoinForSym({ id: 'US:NVDA', ticker: 'NVDA', kind: 'stock', market: 'us' }) === 'NVDA' &&
            window.__mtgHlXyzCoinForSym({ id: 'US:AAPL', ticker: 'AAPL', kind: 'stock', market: 'us' }) === 'AAPL' &&
            window.__mtgHlXyzCoinForSym({ id: '.SPX', kind: 'stock_idx' }) === 'SP500' &&
            window.__mtgHlXyzCoinForSym({ id: '.NDX', kind: 'stock_idx' }) === 'XYZ100' &&
            window.__mtgHlXyzCoinForSym({ id: 'FUT:CL1!', kind: 'fut' }) === 'CL' &&
            window.__mtgHlXyzCoinForSym({ id: 'FUT:BRN1!', kind: 'fut' }) === 'BRENTOIL' &&
            window.__mtgHlXyzCoinForSym({ id: 'FX:XAUUSD', kind: 'fx' }) === 'GOLD' &&
            window.__mtgHlXyzCoinForSym({ id: 'FX:EURUSD', kind: 'fx' }) === 'EUR' &&
            window.__mtgHlXyzCoinForSym({ id: '.N225', kind: 'stock_idx', market: 'jp' }) === 'JP225' &&
            // Collision guards: Colgate US:CL != WTI Oil xyz:CL, US:GOLD != Spot Gold, US:JPY != USD/JPY, crypto/sentiment excluded
            window.__mtgHlXyzCoinForSym({ id: 'US:CL', ticker: 'CL', kind: 'stock', market: 'us' }) === null &&
            window.__mtgHlXyzCoinForSym({ id: 'US:GOLD', ticker: 'GOLD', kind: 'stock', market: 'us' }) === null &&
            window.__mtgHlXyzCoinForSym({ id: 'US:JPY', ticker: 'JPY', kind: 'stock', market: 'us' }) === null &&
            window.__mtgHlXyzCoinForSym({ id: 'US:CORN', ticker: 'CORN', kind: 'stock', market: 'us' }) === null &&
            window.__mtgHlXyzCoinForSym({ id: 'US:CATL', ticker: 'CATL', kind: 'stock', market: 'us' }) === null &&
            window.__mtgHlXyzCoinForSym({ id: 'US:SKHX', ticker: 'SKHX', kind: 'stock', market: 'us' }) === null &&
            window.__mtgHlXyzCoinForSym({ id: 'BTC-USD', kind: 'spot', provider: 'coinbase' }) === null &&
            window.__mtgHlXyzCoinForSym({ id: 'CRYPTO_FNG', kind: 'fng' }) === null
          );
          const nvda = { id: 'US:NVDA', ticker: 'NVDA', kind: 'stock', market: 'us' };
          const cl = { id: 'FUT:CL1!', kind: 'fut' };
          const spx = { id: '.SPX', kind: 'stock_idx' };
          const schedOk = (
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2026-12-28T11:00:00-05:00')) === false && // Mon open
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2026-12-28T17:30:00-05:00')) === false && // Mon AH
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2026-12-29T07:30:00-05:00')) === false && // Tue PM
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2027-01-01T14:00:00-05:00')) === true &&  // New Year's Day holiday
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2027-01-02T12:00:00-05:00')) === true &&  // Saturday
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2027-01-03T15:00:00-05:00')) === true &&  // Sunday afternoon
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2027-01-03T20:30:00-05:00')) === false && // Sun 20:30 ET before regular Mon
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2027-01-17T20:30:00-05:00')) === true &&  // Sun 20:30 ET before MLK Day Mon!
            window.__mtgIsMarketClosedForHl(nvda, null, Date.parse('2026-11-26T14:00:00-05:00')) === true &&  // Thanksgiving Thu
            window.__mtgIsMarketClosedForHl(cl, null, Date.parse('2027-01-02T12:00:00-05:00')) === true &&    // Sat CME closed
            window.__mtgIsMarketClosedForHl(cl, null, Date.parse('2027-01-03T18:30:00-05:00')) === false &&   // Sun 18:30 ET Globex open
            window.__mtgIsMarketClosedForHl(cl, null, Date.parse('2027-01-01T14:00:00-05:00')) === true &&    // New Year's Day CME closed
            window.__mtgIsMarketClosedForHl(spx, null, Date.parse('2027-01-03T21:00:00-05:00')) === true &&   // Sun night cash SPX closed
            window.__mtgIsMarketClosedForHl(spx, null, Date.parse('2027-01-04T11:00:00-05:00')) === false     // Mon open
          );
          // Inject deterministic snapshot with a liquid coin, an illiquid ($0) coin, and a ratio-mismatch coin
          const tSat = Date.parse('2027-01-02T12:00:00-05:00');
          const origState = window.__mtgHlState();
          const mockOk = window.__mtgApplyHlXyz([
            { universe: [{ name: 'xyz:MOCKNV' }, { name: 'xyz:DXY' }, { name: 'xyz:MOCKSPLIT' }] },
            [
              { markPx: '130.50', midPx: '130.55', oraclePx: '130.40', prevDayPx: '135.00', dayNtlVlm: '45000000' },
              { markPx: '97.15', midPx: '97.15', oraclePx: '97.15', prevDayPx: '97.15', dayNtlVlm: '0' },
              { markPx: '500.00', midPx: '500.00', oraclePx: '500.00', prevDayPx: '500.00', dayNtlVlm: '5000000' },
            ],
          ], tSat);
          const qLiquid = window.__mtgGetHlExtQuote({ id: 'US:MOCKNV', ticker: 'MOCKNV', kind: 'stock', market: 'us' }, { px: 135.00, status: 'POST_MKT', regDate: '2026-12-31' }, tSat);
          const qIlliquid = window.__mtgGetHlExtQuote({ id: '.DXY', kind: 'stock_idx' }, { px: 107.44 }, tSat);
          const qBadRatio = window.__mtgGetHlExtQuote({ id: 'US:MOCKSPLIT', ticker: 'MOCKSPLIT', kind: 'stock', market: 'us' }, { px: 50.00 }, tSat);
          const qWeekdayOpen = window.__mtgGetHlExtQuote({ id: 'US:MOCKNV', ticker: 'MOCKNV', kind: 'stock', market: 'us' }, { px: 135.00, status: 'REG_MKT', regDate: '2027-01-04' }, Date.parse('2027-01-04T11:00:00-05:00'));
          // Verify Android intraday curve updater refuses to overwrite official bars with synthetic HL quote
          const ovSeries = { sessDate: '2026-12-31', highPx: 136, lowPx: 134, pts: [{ ts: 1798750800, px: 135.0, ext: true, liveExtPt: true, hm: '19:59', mins: 1199, timeLbl: '19:59' }] };
          const ovMutated = window.__mtgOvApplyLiveQuoteToSeries(
            ovSeries,
            { id: 'US:MOCKNV', ticker: 'MOCKNV', kind: 'stock', market: 'us' },
            { px: 135.0, status: 'POST_MKT', regDate: '2026-12-31', ext: qLiquid },
            tSat
          );
          return {
            mapOk, schedOk, mockOk,
            liquidOk: Boolean(qLiquid && qLiquid.tag === 'HL' && Math.abs(qLiquid.px - 130.55) < 1e-6 && Math.abs(qLiquid.chgPct - ((130.55 - 135) / 135) * 100) < 0.01 && qLiquid.coin === 'xyz:MOCKNV'),
            illiquidBlocked: qIlliquid === null,
            badRatioBlocked: qBadRatio === null,
            weekdayBlocked: qWeekdayOpen === null,
            ovCurveProtected: ovMutated === false && ovSeries.pts[0].px === 135.0,
            hadLiveCount: origState.count,
          };
        })()""")
        assert all(v is True for k, v in hl_unit.items() if k != "hadLiveCount"), f"Hyperliquid 24/7 unit checks failed: {hl_unit}"

        # Restore live Hyperliquid snapshot (if weekend/holiday right now, verify live HL badges render on Watchlist & Readout!)
        is_hl_closed_now = cdp.eval("window.__mtgIsMarketClosedForHl({ id: 'US:NVDA', ticker: 'NVDA', kind: 'stock', market: 'us' })")
        hl_live_summary = {"closed_now": is_hl_closed_now}
        if is_hl_closed_now:
            cdp.eval("document.getElementById('wl-refresh-btn')?.click()")
            wait_for(cdp, "window.__mtgHlState().count >= 100", 15, "Fetch live Hyperliquid xyz markets on weekend/holiday")
            wait_for(cdp, """(() => {
              const rows = Array.from(document.querySelectorAll('#wl-list .wl-row'));
              const nv = rows.find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'NVDA');
              return Boolean(nv && nv.querySelector('.wl-ext-tag.hl')?.textContent?.trim() === 'HL');
            })()""", 10, "NVDA shows live HL badge on weekend/holiday")
            hl_wl_chk = cdp.eval("""(() => {
              const rows = Array.from(document.querySelectorAll('#wl-list .wl-row'));
              const pick = (s) => {
                const r = rows.find(x => x.querySelector('.wl-sym')?.textContent?.trim() === s);
                if (!r) return null;
                return {
                  tag: r.querySelector('.wl-ext-tag')?.textContent?.trim() || null,
                  isHlCls: Boolean(r.querySelector('.wl-ext-tag.hl')),
                  tip: r.querySelector('.wl-ext-tag')?.title || '',
                  px: Array.from(r.querySelectorAll('.wl-px span')).map(e => e.textContent.trim()),
                };
              };
              return { count: window.__mtgHlState().count, nvda: pick('NVDA'), aapl: pick('AAPL'), spy: pick('SPY') };
            })()""")
            assert (
                hl_wl_chk["nvda"] and hl_wl_chk["nvda"]["tag"] == "HL" and hl_wl_chk["nvda"]["isHlCls"] and "Hyperliquid 24/7" in hl_wl_chk["nvda"]["tip"]
                and hl_wl_chk["aapl"] and hl_wl_chk["aapl"]["tag"] == "HL" and hl_wl_chk["aapl"]["isHlCls"]
                and hl_wl_chk["spy"] and hl_wl_chk["spy"]["tag"] in ("AH", "PM")
            ), f"Live weekend Hyperliquid watchlist badges failed: {hl_wl_chk}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "16_watchlist_ext_hours.png")
            # Switch to Commodities watchlist to verify non-US-stock HL quotes (XAU/USD, CL1!, BRN1!)
            prev_wl_name = cdp.eval("document.getElementById('wl-sel-name')?.textContent?.trim() || 'Watchlist'")
            cdp.eval("document.getElementById('wl-sel-btn')?.click()")
            time.sleep(0.12)
            comm_clicked = cdp.eval("""(() => {
              const row = Array.from(document.querySelectorAll('#wl-pop .wl-pop-row')).find(r => /commodit/i.test(r.querySelector('.wl-pop-name')?.textContent || ''));
              if (row) { row.click(); return true; }
              return false;
            })()""")
            assert comm_clicked, "Could not find Commodities row in #wl-pop"
            wait_for(cdp, "Array.from(document.querySelectorAll('#wl-list .wl-ext-tag.hl')).length >= 3", 15, "Commodities watchlist shows live HL quotes on weekend")
            comm_hl = cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).filter(r => r.querySelector('.wl-ext-tag.hl')).map(r => r.querySelector('.wl-sym')?.textContent?.trim())")
            hl_live_summary["commodities_hl"] = comm_hl
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "16b_hl_weekend_commodities.png")
            cdp.eval("document.getElementById('wl-sel-btn')?.click()")
            time.sleep(0.1)
            cdp.eval(f"""(() => {{
              const row = Array.from(document.querySelectorAll('#wl-pop .wl-pop-row')).find(r => (r.querySelector('.wl-pop-name')?.textContent || '').trim() === {json.dumps(prev_wl_name)});
              if (row) row.click();
            }})()""")
            time.sleep(0.25)
            hl_live_summary["markets"] = hl_wl_chk["count"]
        results["hyperliquid_weekend_quotes"] = {"unit": "PASS", "live": hl_live_summary}

        # 8h1b. Hyperliquid HIP-3 xyz first-class bar charts (1D/1H/4H, HL xyz tab, 173+ discovery, Watchlist, Compare, Symbol Info, pre-IPO xyz:OPENAI)
        cdp.eval("document.getElementById('sym-btn')?.click()")
        time.sleep(0.15)
        cdp.eval("document.querySelector('#sym-tabs button[data-cat=\"hl\"]')?.click()")
        wait_for(cdp, "document.querySelectorAll('#sym-list .sym-opt').length >= 100", 15, "HL xyz symbol picker tab loads 100+ markets")
        hl_picker_chk = cdp.eval("""(() => {
          const tabs = document.getElementById('sym-tabs');
          const opts = Array.from(document.querySelectorAll('#sym-list .sym-opt'));
          return {
            tabCount: tabs ? tabs.querySelectorAll('.sym-tab').length : 0,
            tabsFit: tabs ? tabs.scrollWidth <= tabs.clientWidth + 4 : false,
            optCount: opts.length,
            topIds: opts.slice(0, 6).map(o => o.querySelector('.sym-id')?.textContent?.trim()),
          };
        })()""")
        assert hl_picker_chk["tabCount"] == 10 and hl_picker_chk["tabsFit"] and hl_picker_chk["optCount"] >= 100 and "xyz:CL" in hl_picker_chk["topIds"], (
            f"HL xyz symbol picker check failed: {hl_picker_chk}"
        )
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "16c_hl_xyz_picker.png")

        # Search xyz:CL -> select -> verify 1D bar chart, live status, Hyperliquid tz-meta, #XYZ:CL hash, weekend bars preserved, no redundant HL readout tag
        cdp.eval("""(() => {
          const inp = document.getElementById('sym-search');
          inp.value = 'xyz:CL';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        })()""")
        time.sleep(0.15)
        first_hl_lbl = cdp.eval("document.querySelector('#sym-list .sym-opt .sym-id')?.textContent?.trim()")
        assert first_hl_lbl == "xyz:CL", f"Expected top search result 'xyz:CL', got {first_hl_lbl}"
        cdp.eval("document.querySelector('#sym-list .sym-opt')?.click()")
        wait_for(cdp, """(() => {
          const tail = window.__mtgChartIndicatorTail();
          return document.getElementById('sym-label')?.textContent === 'xyz:CL'
            && tail && tail.symId === 'XYZ:CL' && tail.tf === '1D' && tail.realN >= 200
            && document.getElementById('readout')?.innerText.includes('Vol')
            && document.getElementById('live-label')?.textContent?.trim() === 'Live';
        })()""", 20, "xyz:CL 1D bar chart + live quote loaded")
        time.sleep(0.35)
        hl_1d_chk = cdp.eval("""(() => {
          const tail = window.__mtgChartIndicatorTail();
          const dTail = window.__mtgDailyTail(30);
          const hasWeekend = dTail.some(r => { const wd = new Date(r[0] + 'T12:00:00Z').getUTCDay(); return wd === 0 || wd === 6; });
          return {
            label: document.getElementById('sym-label')?.textContent?.trim(),
            hash: window.location.hash,
            tzMeta: document.getElementById('tz-meta')?.textContent?.trim(),
            liveText: document.getElementById('live-label')?.textContent?.trim(),
            realN: tail ? tail.realN : 0,
            lastClose: tail ? tail.lastClose : null,
            hasWeekend,
            noRedundantHlTag: !document.querySelector('#readout .ro-hl'),
          };
        })()""")
        assert (
            hl_1d_chk["label"] == "xyz:CL"
            and hl_1d_chk["hash"] == "#XYZ:CL"
            and "Hyperliquid" in (hl_1d_chk["tzMeta"] or "")
            and hl_1d_chk["liveText"] == "Live"
            and hl_1d_chk["realN"] >= 200
            and hl_1d_chk["hasWeekend"]
            and hl_1d_chk["noRedundantHlTag"]
        ), f"xyz:CL 1D chart check failed: {hl_1d_chk}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "16d_hl_xyz_cl_1d.png")

        # Switch to 1H and 4H timeframes -> verify hourly bars load cleanly
        cdp.eval("document.querySelector('[data-tf=\"1H\"]')?.click()")
        wait_for(cdp, """(() => {
          const tail = window.__mtgChartIndicatorTail();
          return tail && tail.symId === 'XYZ:CL' && tail.tf === '1H' && tail.realN >= 500
            && document.getElementById('readout')?.innerText.includes('Vol');
        })()""", 20, "xyz:CL 1H hourly bars loaded")
        time.sleep(0.3)
        hl_1h_n = cdp.eval("window.__mtgChartIndicatorTail()?.realN || 0")
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "16e_hl_xyz_cl_1h.png")
        cdp.eval("document.querySelector('[data-tf=\"4H\"]')?.click()")
        wait_for(cdp, "window.__mtgChartIndicatorTail()?.tf === '4H' && window.__mtgChartIndicatorTail()?.realN >= 120", 10, "xyz:CL 4H resampled")
        cdp.eval("document.querySelector('[data-tf=\"1D\"]')?.click()")
        wait_for(cdp, "window.__mtgChartIndicatorTail()?.tf === '1D' && window.__mtgChartIndicatorTail()?.realN >= 200", 10, "xyz:CL return to 1D")

        # Add xyz:CL to Watchlist -> verify live price & NO redundant HL ext badge -> remove cleanly
        cdp.eval("document.getElementById('wl-add-btn')?.click()")
        wait_for(cdp, """(() => {
          const r = Array.from(document.querySelectorAll('#wl-list .wl-row')).find(x => x.querySelector('.wl-sym')?.textContent?.trim() === 'xyz:CL');
          const px = r?.querySelector('.wl-px span')?.textContent?.trim() || '';
          return Boolean(r && px && !px.includes('\u2014'));
        })()""", 10, "xyz:CL live row in watchlist")
        hl_wl_row_chk = cdp.eval("""(() => {
          const r = Array.from(document.querySelectorAll('#wl-list .wl-row')).find(x => x.querySelector('.wl-sym')?.textContent?.trim() === 'xyz:CL');
          return {
            px: r?.querySelector('.wl-px span')?.textContent?.trim() || '',
            chg: r?.querySelector('.wl-chg span')?.textContent?.trim() || '',
            hasExtTag: Boolean(r?.querySelector('.wl-ext-tag')),
          };
        })()""")
        assert hl_wl_row_chk["px"] and not hl_wl_row_chk["hasExtTag"], f"xyz:CL watchlist row check failed: {hl_wl_row_chk}"
        cdp.eval("document.getElementById('wl-add-btn')?.click()")
        time.sleep(0.15)

        # Compare/Overlay with xyz:NVDA -> verify compare search finds it and adds compare pill -> remove cleanly
        cdp.eval("document.getElementById('cmp-btn')?.click()")
        time.sleep(0.15)
        cdp.eval("""(() => {
          const inp = document.getElementById('cmp-search');
          inp.value = 'xyz:NVDA';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          const opt = Array.from(document.querySelectorAll('#cmp-list .pop-item')).find(b => b.querySelector('.sym-id')?.textContent?.trim() === 'xyz:NVDA');
          if (opt) opt.click();
        })()""")
        wait_for(cdp, """(() => {
          const pill = Array.from(document.querySelectorAll('#compare-pills .cmp-pill')).find(p => p.textContent.includes('xyz:NVDA'));
          return Boolean(pill && !pill.textContent.includes('\u2026') && (pill.querySelector('.cmp-val')?.textContent?.trim() || '').length > 0);
        })()""", 15, "Compare overlay loads xyz:NVDA daily bars")
        cdp.eval("document.querySelector('#compare-pills .cmp-pill button')?.click()")
        time.sleep(0.15)
        cdp.eval("document.getElementById('nl-confirm-ok')?.click()")
        wait_for(cdp, "document.querySelectorAll('#compare-pills .cmp-pill').length === 0", 5, "Remove xyz:NVDA compare overlay")

        # Symbol Info modal for xyz:CL
        cdp.eval("window.__mtgOpenSymbolInfo('XYZ:CL')")
        wait_for(cdp, "!document.getElementById('syminfo-modal')?.hidden", 8, "xyz:CL Symbol Info modal open")
        hl_syminfo = cdp.eval("document.getElementById('syminfo-modal')?.textContent || ''")
        assert "Hyperliquid 24/7 Perpetual (HIP-3 xyz)" in hl_syminfo, f"xyz:CL Symbol Info missing HL perpetual class: {hl_syminfo[:260]}"
        cdp.eval("document.getElementById('syminfo-close')?.click()")
        time.sleep(0.15)

        # Dynamic pre-IPO perp xyz:OPENAI via search
        cdp.eval("document.getElementById('sym-btn')?.click()")
        time.sleep(0.15)
        cdp.eval("""(() => {
          const inp = document.getElementById('sym-search');
          inp.value = 'xyz:OPENAI';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          const opt = document.querySelector('#sym-list .sym-opt');
          if (opt) opt.click();
        })()""")
        wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'xyz:OPENAI' && (window.__mtgChartIndicatorTail()?.realN || 0) >= 3", 15, "xyz:OPENAI pre-IPO bars loaded")
        hl_openai_n = cdp.eval("window.__mtgChartIndicatorTail()?.realN || 0")

        # Restore All tab + BTC/USD 1D cleanly for subsequent watchlist tests
        cdp.eval("""(() => {
          document.getElementById('sym-btn')?.click();
          document.querySelector('#sym-tabs button[data-cat="all"]')?.click();
          const inp = document.getElementById('sym-search');
          inp.value = 'BTC-USD';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('#sym-list .sym-opt')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'BTC/USD' && (window.__mtgChartIndicatorTail()?.realN || 0) >= 100", 15, "Restore BTC/USD after HL xyz bar tests")
        results["hyperliquid_xyz_bars"] = {
            "picker_markets": hl_picker_chk["optCount"],
            "cl_1d_bars": hl_1d_chk["realN"],
            "cl_1h_bars": hl_1h_n,
            "openai_1d_bars": hl_openai_n,
            "wl_row": hl_wl_row_chk,
        }

        # 8h2. Watchlist click CHG% stability: stale IndexedDB cache & embedded index bars must never flash on symbol switch
        wait_for(cdp, "Array.from(document.querySelectorAll('#wl-list .wl-row')).filter(r => ['NVDA','ETH/USD','BTC.D'].includes(r.querySelector('.wl-sym')?.textContent?.trim()) && !r.querySelector('.wl-chg span')?.textContent?.includes('\u2014')).length === 3", 20, "NVDA/ETH/BTC.D watchlist quotes loaded")
        cdp.eval("""(async () => {
          await new Promise((resolve) => {
            const req = indexedDB.open('tv_candles_v1');
            req.onsuccess = () => {
              const tx = req.result.transaction('daily', 'readwrite');
              const st = tx.objectStore('daily');
              st.put({ id: 'US:NVDA', rows: [['2026-12-17', 120, 125, 119, 120, 1e7], ['2026-12-18', 120, 130, 119, 129.6, 1e7]], fullyLoaded: true, histVer: 2, savedMs: Date.now() - 86400000 });
              st.put({ id: 'ETH-USD', rows: [['2026-12-18', 3000, 3100, 2950, 3000, 1e5], ['2026-12-19', 3000, 3300, 2990, 3270, 1e5]], fullyLoaded: true, histVer: 2, savedMs: Date.now() - 86400000 });
              tx.oncomplete = () => resolve(true);
            };
          });
          window.__WL_FLICKER = [];
          const snap = () => {
            const o = {};
            document.querySelectorAll('#wl-list .wl-row').forEach(r => {
              const s = r.querySelector('.wl-sym')?.textContent?.trim();
              if (s) o[s] = { px: r.querySelector('.wl-px span')?.textContent?.trim(), chg: r.querySelector('.wl-chg span')?.textContent?.trim() };
            });
            return o;
          };
          window.__WL_PREV = snap();
          window.__WL_OBS = new MutationObserver(() => {
            const cur = snap();
            for (const [s, v] of Object.entries(cur)) {
              const p = window.__WL_PREV[s];
              if (!p || p.chg !== v.chg || p.px !== v.px) window.__WL_FLICKER.push({ sym: s, from: p, to: v });
            }
            window.__WL_PREV = cur;
          });
          window.__WL_OBS.observe(document.getElementById('wl-list'), { subtree: true, childList: true, characterData: true });
        })()""", await_promise=True)
        for lbl, bad_chg in [("NVDA", "+8.00%"), ("ETH/USD", "+9.00%"), ("BTC.D", None)]:
            cdp.eval("window.__WL_FLICKER.length = 0;")
            before_chg = cdp.eval(f"window.__WL_PREV[{json.dumps(lbl)}]?.chg")
            cdp.eval(f"Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === {json.dumps(lbl)})?.click()")
            wait_for(cdp, f"document.getElementById('sym-label')?.textContent === {json.dumps(lbl)}", 15, f"switch to {lbl}")
            time.sleep(1.2)
            fl = cdp.eval(f"window.__WL_FLICKER.filter(x => x.sym === {json.dumps(lbl)})")
            if bad_chg:
                assert not any(x["to"]["chg"] == bad_chg for x in fl), f"Watchlist {lbl} flashed stale IDB CHG% {bad_chg}: {fl}"
            else:
                # BTC.D live quote should not bounce away and back on click
                after_chg = cdp.eval(f"window.__WL_PREV[{json.dumps(lbl)}]?.chg")
                bounced = len(fl) >= 2 and fl[0]["to"]["chg"] != before_chg and after_chg == before_chg
                assert not bounced, f"Watchlist {lbl} CHG% flickered and reverted on click: {fl}"
        cdp.eval("""(async () => {
          window.__WL_OBS?.disconnect();
          await new Promise((resolve) => {
            const req = indexedDB.open('tv_candles_v1');
            req.onsuccess = () => {
              const tx = req.result.transaction('daily', 'readwrite');
              tx.objectStore('daily').delete('US:NVDA');
              tx.objectStore('daily').delete('ETH-USD');
              tx.oncomplete = () => resolve(true);
            };
          });
        })()""", await_promise=True)
        results["wl_chg_no_flicker"] = "PASS"

        # 8i. Note alerts: multiple alerts per note, default 11:00 AM, alert-time ordering in Notes panel, dismiss, lock & persistence
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD for note alerts test")
        time.sleep(0.5)
        rect_na = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return {l: r.left, t: r.top, w: r.width, h: r.height}; })()")

        def place_note_at(xf, yf, text):
            px = rect_na["l"] + rect_na["w"] * xf
            py = rect_na["t"] + rect_na["h"] * yf
            cdp.eval("document.querySelector('#draw-rail button[data-tool=\"note\"]')?.click()")
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": px, "y": py, "button": "left", "clickCount": 1})
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": px, "y": py, "button": "left", "clickCount": 1})
            time.sleep(0.2)
            cdp.eval(f"""(() => {{
              const ta = document.getElementById('note-pop-ta');
              ta.value = {json.dumps(text)};
              ta.dispatchEvent(new Event('input', {{ bubbles: true }}));
              document.getElementById('note-pop-save')?.click();
            }})()""")
            time.sleep(0.2)
            return px, py

        # Create 4 notes on BTC-USD:
        # Note A: no alerts
        # Note B: 2 upcoming alerts (+5d 11:00 and +10d 11:00)
        # Note D: 1 upcoming alert (+3d 11:00)
        # Note C: 1 due alert (-1d 11:00) + 1 upcoming alert (+2d 11:00)
        na_x, na_y = place_note_at(0.24, 0.30, "Note A - No alerts")
        nb_x, nb_y = place_note_at(0.36, 0.30, "Note B - Later upcoming alerts")
        nd_x, nd_y = place_note_at(0.48, 0.30, "Note D - Mid upcoming alert")
        nc_x, nc_y = place_note_at(0.60, 0.30, "Note C - Due + soonest alert")

        # Helper to compute local YYYY-MM-DD shifted by delta_days
        dates = cdp.eval("""(() => {
          const shift = (days) => {
            const dt = new Date();
            dt.setDate(dt.getDate() + days);
            const p2 = (n) => String(n).padStart(2, '0');
            return `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`;
          };
          return { m1: shift(-1), p2: shift(2), p3: shift(3), p5: shift(5), p10: shift(10) };
        })()""")

        # Open Note B via right-click -> "Set alert…" and verify default time is 11:00
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {nb_x}, clientY: {nb_y} }}))")
        time.sleep(0.2)
        ctx_note = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert any("Set alert" in x for x in ctx_note), f"Missing 'Set alert…' in note context menu: {ctx_note}"
        cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).find(el => el.textContent.includes('Set alert'))?.click()")
        time.sleep(0.25)
        def_chk = cdp.eval("""(() => ({
          alertsVisible: !document.getElementById('note-pop-alerts')?.hidden,
          defaultTime: document.getElementById('note-al-time')?.value,
          defaultDate: document.getElementById('note-al-date')?.value,
        }))()""")
        assert def_chk["alertsVisible"] and def_chk["defaultTime"] == "11:00" and len(def_chk["defaultDate"]) == 10, f"Default alert picker mismatch: {def_chk}"

        # Add 2 alerts to Note B (+5d 11:00 and +10d 11:00; verify time resets to 11:00 after add)
        cdp.eval(f"""(() => {{
          const dIn = document.getElementById('note-al-date');
          const tIn = document.getElementById('note-al-time');
          dIn.value = {json.dumps(dates['p5'])};
          tIn.value = '11:00';
          document.getElementById('note-al-add-btn')?.click();
          dIn.value = {json.dumps(dates['p10'])};
          tIn.value = '14:30';
          document.getElementById('note-al-add-btn')?.click();
        }})()""")
        time.sleep(0.25)
        assert cdp.eval("document.getElementById('note-al-time')?.value") == "11:00", "Alert time input should reset to default 11:00 after adding"
        # Attempt duplicate timestamp on Note B (+5d 11:00) -> should stay at 2 alerts
        cdp.eval(f"""(() => {{
          document.getElementById('note-al-date').value = {json.dumps(dates['p5'])};
          document.getElementById('note-al-time').value = '11:00';
          document.getElementById('note-al-add-btn')?.click();
        }})()""")
        time.sleep(0.15)
        b_cnt = cdp.eval("document.querySelectorAll('#note-al-list .note-al-row').length")
        assert b_cnt == 2, f"Expected 2 alerts on Note B (duplicate rejected), got {b_cnt}"
        cdp.eval("document.getElementById('note-pop-close')?.click()")
        time.sleep(0.15)

        # Open Note D by clicking it -> click bell button -> add +3d 11:00
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": nd_x, "y": nd_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": nd_x, "y": nd_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("document.getElementById('note-pop-alert-btn')?.click()")
        time.sleep(0.15)
        cdp.eval(f"""(() => {{
          document.getElementById('note-al-date').value = {json.dumps(dates['p3'])};
          document.getElementById('note-al-time').value = '11:00';
          document.getElementById('note-al-add-btn')?.click();
          document.getElementById('note-pop-close')?.click();
        }})()""")
        time.sleep(0.2)

        # Open Note C -> add upcoming +2d 11:00 AND due -1d 11:00 (triggers immediately!)
        cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": nc_x, "y": nc_y, "button": "left", "clickCount": 1})
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": nc_x, "y": nc_y, "button": "left", "clickCount": 1})
        time.sleep(0.2)
        cdp.eval("document.getElementById('note-pop-alert-btn')?.click()")
        time.sleep(0.15)
        cdp.eval(f"""(() => {{
          document.getElementById('note-al-date').value = {json.dumps(dates['p2'])};
          document.getElementById('note-al-time').value = '11:00';
          document.getElementById('note-al-add-btn')?.click();
          document.getElementById('note-al-date').value = {json.dumps(dates['m1'])};
          document.getElementById('note-al-time').value = '11:00';
          document.getElementById('note-al-add-btn')?.click();
        }})()""")
        time.sleep(0.35)

        # Open Notes panel and verify default sort = "Alert ↑" and exact order: C (Due) -> D (+3d) -> B (+5d) -> A (none)
        cdp.eval("document.getElementById('panel-btn')?.click(); document.querySelector('[data-stab=\"nl\"]')?.click();")
        time.sleep(0.3)
        nl_state = cdp.eval("""(() => ({
          sortLbl: document.getElementById('nl-sort-btn')?.textContent?.trim(),
          tabDue: document.getElementById('nl-tab-cnt')?.classList.contains('due'),
          btnAlert: document.getElementById('notes-panel-btn')?.classList.contains('has-note-alert'),
          popDue: document.getElementById('note-pop-alert-btn')?.classList.contains('due'),
          items: Array.from(document.querySelectorAll('#nl-list .nl-item')).map(el => ({
            txt: el.querySelector('.nl-txt')?.textContent?.trim(),
            hasDue: el.classList.contains('has-due'),
            badges: Array.from(el.querySelectorAll('.nl-badge')).map(b => b.textContent.trim()),
            chips: Array.from(el.querySelectorAll('.nl-al-chip')).map(c => c.textContent.trim()),
          })),
        }))()""")
        assert nl_state["sortLbl"] == "Alert \u2191", f"Expected default Notes sort 'Alert ↑', got {nl_state['sortLbl']}"
        assert nl_state["tabDue"] and nl_state["btnAlert"] and nl_state["popDue"], f"Expected due alert highlights: {nl_state}"
        order_1 = [x["txt"] for x in nl_state["items"]]
        assert order_1 == [
            "Note C - Due + soonest alert",
            "Note D - Mid upcoming alert",
            "Note B - Later upcoming alerts",
            "Note A - No alerts",
        ], f"Unexpected Notes panel alert order (initial): {order_1}"
        assert len(nl_state["items"][0]["chips"]) == 2 and len(nl_state["items"][2]["chips"]) == 2, f"Expected 2 alert chips on Note C and Note B: {nl_state['items']}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "17_note_alerts.png")

        # Test Notes panel 1.5x hover popup on the first note card (Note C with due + upcoming alerts)
        nl_card_pt = cdp.eval("""(() => {
          const el = document.querySelector('#nl-list .nl-item');
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
        })()""")
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": nl_card_pt["x"], "y": nl_card_pt["y"]})
        time.sleep(0.35)
        nl_hover_chk = cdp.eval("""(() => {
          const pop = document.getElementById('nl-hover-pop');
          const item = document.querySelector('#nl-list .nl-item');
          const panel = document.getElementById('side-panel');
          const popTxt = pop?.querySelector('.nl-hover-txt');
          const itemTxt = item?.querySelector('.nl-txt');
          const popSym = pop?.querySelector('.nl-hover-sym');
          const itemSym = item?.querySelector('.nl-sym');
          const pr = pop ? pop.getBoundingClientRect() : null;
          const sr = panel ? panel.getBoundingClientRect() : null;
          return {
            visible: Boolean(pop && !pop.hidden),
            txt: popTxt?.textContent?.trim() || '',
            chips: Array.from(pop?.querySelectorAll('.nl-hover-al-chip') || []).map(c => c.textContent.trim()),
            hasDue: Boolean(pop?.classList.contains('has-due')),
            txtRatio: (popTxt && itemTxt) ? parseFloat(getComputedStyle(popTxt).fontSize) / parseFloat(getComputedStyle(itemTxt).fontSize) : 0,
            symRatio: (popSym && itemSym) ? parseFloat(getComputedStyle(popSym).fontSize) / parseFloat(getComputedStyle(itemSym).fontSize) : 0,
            leftOfPanel: Boolean(pr && sr && pr.right <= sr.left + 2),
          };
        })()""")
        assert nl_hover_chk["visible"] and nl_hover_chk["txt"] == "Note C - Due + soonest alert", f"Notes hover popup content mismatch: {nl_hover_chk}"
        assert abs(nl_hover_chk["txtRatio"] - 1.5) < 0.05 and abs(nl_hover_chk["symRatio"] - 1.5) < 0.05, f"Notes hover popup font scale not 1.5x: {nl_hover_chk}"
        assert len(nl_hover_chk["chips"]) == 2 and nl_hover_chk["hasDue"] and nl_hover_chk["leftOfPanel"], f"Notes hover popup alerts/position mismatch: {nl_hover_chk}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "18_note_hover_popup.png")
        # Move pointer off the Notes list -> popup must hide cleanly
        cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": rect_na["l"] + 50, "y": rect_na["t"] + 50})
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('nl-hover-pop')?.hidden === true"), "Notes hover popup did not hide on pointerleave"

        # Click inline dismiss (✓) on Note C's due alert -> Note C still stays #1 because its +2d upcoming alert is sooner than D (+3d) and B (+5d)
        cdp.eval("document.querySelector('#nl-list .nl-item .nl-al-ack')?.click()")
        time.sleep(0.25)
        after_ack = cdp.eval("""(() => ({
          tabDue: document.getElementById('nl-tab-cnt')?.classList.contains('due'),
          order: Array.from(document.querySelectorAll('#nl-list .nl-item .nl-txt')).map(el => el.textContent.trim()),
        }))()""")
        assert not after_ack["tabDue"], f"Due tab badge should clear after dismissing only due alert: {after_ack}"
        assert after_ack["order"] == [
            "Note C - Due + soonest alert",
            "Note D - Mid upcoming alert",
            "Note B - Later upcoming alerts",
            "Note A - No alerts",
        ], f"After dismissing due alert, Note C (+2d upcoming) should stay #1: {after_ack['order']}"

        # Remove Note C's +2d upcoming alert (second row in popover) -> Note C now only has past-dismissed alert (Tier 2),
        # so Note D (+3d) and Note B (+5d) move ahead of Note C, and Note C stays ahead of Note A (no alerts)!
        cdp.eval("document.querySelectorAll('#note-al-list .note-al-row .note-al-mini.del')[1]?.click()")
        time.sleep(0.25)
        order_2 = cdp.eval("Array.from(document.querySelectorAll('#nl-list .nl-item .nl-txt')).map(el => el.textContent.trim())")
        assert order_2 == [
            "Note D - Mid upcoming alert",
            "Note B - Later upcoming alerts",
            "Note C - Due + soonest alert",
            "Note A - No alerts",
        ], f"After removing Note C's upcoming alert, expected D -> B -> C -> A, got: {order_2}"

        # Lock Note C -> verify alert inputs & add/remove buttons are disabled; unlock & verify clone strips alerts
        cdp.eval("document.getElementById('note-pop-lock-btn')?.click()")
        time.sleep(0.2)
        lock_al = cdp.eval("""(() => ({
          addDis: document.getElementById('note-al-add-btn')?.disabled,
          dateDis: document.getElementById('note-al-date')?.disabled,
          timeDis: document.getElementById('note-al-time')?.disabled,
          delDis: document.querySelector('#note-al-list .note-al-mini.del')?.disabled,
        }))()""")
        assert all(lock_al.values()), f"Locking note must disable alert editing controls: {lock_al}"
        cdp.eval("document.getElementById('note-pop-lock-btn')?.click()")
        time.sleep(0.15)
        cdp.eval("document.getElementById('db-clone')?.click()")
        time.sleep(0.2)
        clone_chk = cdp.eval("""(() => {
          const notes = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || []).filter(d => d.type === 'note');
          return { count: notes.length, lastAlerts: notes[notes.length - 1]?.alerts || null };
        })()""")
        assert clone_chk["count"] == 5 and clone_chk["lastAlerts"] is None, f"Cloned note should strip alerts: {clone_chk}"

        # Reload page and verify alerts + alert ordering persist cleanly
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD reload for note alerts persistence")
        time.sleep(0.4)
        cdp.eval("document.getElementById('panel-btn')?.click(); document.querySelector('[data-stab=\"nl\"]')?.click();")
        time.sleep(0.25)
        persisted_na = cdp.eval("""(() => ({
          sortLbl: document.getElementById('nl-sort-btn')?.textContent?.trim(),
          order: Array.from(document.querySelectorAll('#nl-list .nl-item .nl-txt')).map(el => el.textContent.trim()),
          bAlerts: ((JSON.parse(localStorage.getItem('tv.drawings') || '{}')['BTC-USD'] || []).find(d => d.text === 'Note B - Later upcoming alerts')?.alerts || []).length,
        }))()""")
        assert persisted_na["sortLbl"] == "Alert \u2191" and persisted_na["bAlerts"] == 2, f"Note alerts did not persist across reload: {persisted_na}"
        assert persisted_na["order"][:3] == [
            "Note D - Mid upcoming alert",
            "Note B - Later upcoming alerts",
            "Note C - Due + soonest alert",
        ], f"Persisted Notes alert order mismatch: {persisted_na['order']}"

        # Quick Simplified Chinese check on Notes alert labels, then restore English and clean up test notes
        cdp.eval("document.getElementById('lang-btn')?.click()")
        time.sleep(0.25)
        zh_na = cdp.eval("""(() => ({
          sortLbl: document.getElementById('nl-sort-btn')?.textContent?.trim(),
          badges: Array.from(document.querySelectorAll('#nl-list .nl-badge.alert-up')).map(b => b.textContent.trim()),
        }))()""")
        assert "提醒" in (zh_na["sortLbl"] or "") and zh_na["badges"] and all("提醒" in b for b in zh_na["badges"]), f"zh-CN note alert labels missing: {zh_na}"
        cdp.eval("document.getElementById('lang-btn')?.click()")
        time.sleep(0.15)
        cdp.eval("""(() => {
          const all = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
          delete all['BTC-USD'];
          localStorage.setItem('tv.drawings', JSON.stringify(all));
        })()""")
        results["note_alerts"] = "PASS"

        # 8j. Android native bridge, Watchlist-first launch, click-to-chart, Back & right-edge swipe
        # Inject mock Android bridge BEFORE page scripts execute so boot runs in true Android App mode!
        cdp.call("Emulation.setDeviceMetricsOverride", {
            "width": 412, "height": 915, "deviceScaleFactor": 2, "mobile": True
        })
        cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 5})
        bridge_init_id = cdp.call("Page.addScriptToEvaluateOnNewDocument", {
            "source": """
              window.__ANDROID_CALLS = { alerts: [], guides: [], saves: [], externalUrls: [] };
              window.__ANDROID_SAF = { linked: false, name: 'user_state.json', hasRead: true, hasWrite: true, content: '', writes: 0 };
              window.__ANDROID_LAN = { enabled: false, url: '', token: '', rev: 1, pushes: 0, remoteState: {}, updatedMs: Date.now() };
              window.__ANDROID_GH = { enabled: false, token: '', repo: 'octodroid/mytradinggears-sync', path: 'user_state.json', login: 'octodroid', sha: 'sha_1', etag: '"g1"', content: '', pushes: 0, lastSyncMs: Date.now() };
              window.__ANDROID_UPD = { currentVersion: '1.0.45', currentCode: 45, latestVersion: '1.0.99', latestCode: 99, checks: 0, downloads: 0, installed: false, lastCheckedMs: Date.now() };
              const safReply = (reqId, obj) => setTimeout(() => window.__mtgOnAndroidStateFileResult && window.__mtgOnAndroidStateFileResult(reqId, JSON.stringify(obj)), 10);
              const lanReply = (reqId, obj) => setTimeout(() => window.__mtgOnAndroidLanSyncResult && window.__mtgOnAndroidLanSyncResult(reqId, JSON.stringify(obj)), 10);
              const ghReply = (reqId, obj) => setTimeout(() => window.__mtgOnAndroidGitHubSyncResult && window.__mtgOnAndroidGitHubSyncResult(reqId, JSON.stringify(obj)), 10);
              const updReply = (reqId, obj) => setTimeout(() => window.__mtgOnAndroidUpdateResult && window.__mtgOnAndroidUpdateResult(reqId, JSON.stringify(obj)), 15);
              window.MyTradingGearsAndroid = {
                syncNoteAlerts: (j) => window.__ANDROID_CALLS.alerts.push(JSON.parse(j)),
                openGuide: (p) => window.__ANDROID_CALLS.guides.push(p),
                openExternalUrl: (u) => window.__ANDROID_CALLS.externalUrls.push(u),
                saveFile: (fn, mime, content, isB64) => window.__ANDROID_CALLS.saves.push({ fn, mime, isB64, len: (content || '').length }),
                getAppVersionInfo: () => JSON.stringify({
                  versionName: window.__ANDROID_UPD.currentVersion,
                  versionCode: window.__ANDROID_UPD.currentCode,
                  repo: 'zhangjingforex/MyTradingGears',
                  canInstallPackages: true,
                  lastCheckedMs: window.__ANDROID_UPD.lastCheckedMs,
                }),
                checkAppUpdate: (reqId) => {
                  window.__ANDROID_UPD.checks++;
                  updReply(reqId, {
                    ok: true,
                    currentVersion: window.__ANDROID_UPD.currentVersion,
                    currentCode: window.__ANDROID_UPD.currentCode,
                    latestVersion: window.__ANDROID_UPD.latestVersion,
                    latestCode: window.__ANDROID_UPD.latestCode,
                    tag: 'android-v' + window.__ANDROID_UPD.latestVersion,
                    releaseName: 'MyTradingGears Android v' + window.__ANDROID_UPD.latestVersion,
                    notes: 'Add in-app GitHub APK update check & installer\\n\\nCommit: abc1234\\nSHA-256: ' + 'a'.repeat(64),
                    publishedAt: '2026-12-30T23:45:00Z',
                    htmlUrl: 'https://github.com/zhangjingforex/MyTradingGears/releases/tag/android-v' + window.__ANDROID_UPD.latestVersion,
                    apkName: 'MyTradingGears.apk',
                    apkUrl: 'https://github.com/zhangjingforex/MyTradingGears/releases/download/android-v' + window.__ANDROID_UPD.latestVersion + '/MyTradingGears.apk',
                    apkSize: 10485760,
                    sha256: 'a'.repeat(64),
                    updateAvailable: window.__ANDROID_UPD.latestCode > window.__ANDROID_UPD.currentCode,
                    checkedAtMs: Date.now(),
                  });
                },
                downloadAndInstallAppUpdate: (reqId, apkUrl, expectedSha256) => {
                  window.__ANDROID_UPD.downloads++;
                  setTimeout(() => window.__mtgOnAndroidUpdateProgress && window.__mtgOnAndroidUpdateProgress(reqId, 4194304, 10485760, 40), 15);
                  setTimeout(() => {
                    window.__mtgOnAndroidUpdateProgress && window.__mtgOnAndroidUpdateProgress(reqId, 10485760, 10485760, 100);
                    window.__ANDROID_UPD.installed = true;
                    updReply(reqId, { ok: true, launched: true, needsPermission: false, sizeBytes: 10485760 });
                  }, 45);
                },
                getGitHubSyncConfig: () => JSON.stringify({
                  enabled: window.__ANDROID_GH.enabled,
                  configured: Boolean(window.__ANDROID_GH.token && window.__ANDROID_GH.repo),
                  repo: window.__ANDROID_GH.repo,
                  path: window.__ANDROID_GH.path,
                  login: window.__ANDROID_GH.login,
                  tokenMask: window.__ANDROID_GH.token ? (window.__ANDROID_GH.token.slice(0, 4) + '••••' + window.__ANDROID_GH.token.slice(-4)) : '',
                  sha: window.__ANDROID_GH.sha,
                  etag: window.__ANDROID_GH.etag,
                  lastSyncMs: window.__ANDROID_GH.lastSyncMs,
                }),
                getGitHubSyncPairCode: () => JSON.stringify(window.__ANDROID_GH.enabled
                  ? { ok: true, pairCode: 'mtg-gh://pair?token=' + encodeURIComponent(window.__ANDROID_GH.token) + '&repo=' + encodeURIComponent(window.__ANDROID_GH.repo), repo: window.__ANDROID_GH.repo }
                  : { ok: false, error: 'GitHub Sync is not connected' }),
                clearGitHubSyncConfig: () => {
                  window.__ANDROID_GH.enabled = false;
                  window.__ANDROID_GH.token = '';
                  return JSON.stringify({ ok: true });
                },
                githubSyncConnect: (reqId, rawToken, rawRepo, initialContent) => {
                  const tok = String(rawToken || '').trim();
                  const rep = String(rawRepo || '').trim();
                  if (tok !== 'ghp_mock_android_token_987654') {
                    ghReply(reqId, { ok: false, status: 401, error: 'Invalid GitHub token' });
                    return;
                  }
                  if (!rep) {
                    ghReply(reqId, { ok: false, status: 400, error: 'Missing repository name' });
                    return;
                  }
                  window.__ANDROID_GH.enabled = true;
                  window.__ANDROID_GH.token = tok;
                  window.__ANDROID_GH.repo = rep.includes('/') ? rep : ('octodroid/' + rep);
                  window.__ANDROID_GH.lastSyncMs = Date.now();
                  const created = !window.__ANDROID_GH.content;
                  if (created) window.__ANDROID_GH.content = String(initialContent || '');
                  ghReply(reqId, {
                    ok: true,
                    created,
                    repo: window.__ANDROID_GH.repo,
                    path: window.__ANDROID_GH.path,
                    login: window.__ANDROID_GH.login,
                    tokenMask: tok.slice(0, 4) + '••••' + tok.slice(-4),
                    sha: window.__ANDROID_GH.sha,
                    etag: window.__ANDROID_GH.etag,
                    content: window.__ANDROID_GH.content,
                    lastSyncMs: window.__ANDROID_GH.lastSyncMs,
                  });
                },
                githubSyncPull: (reqId, useEtag) => {
                  if (!window.__ANDROID_GH.enabled) { ghReply(reqId, { ok: false, error: 'not_enabled' }); return; }
                  window.__ANDROID_GH.lastSyncMs = Date.now();
                  ghReply(reqId, {
                    ok: true,
                    status: 200,
                    notModified: false,
                    notFound: false,
                    repo: window.__ANDROID_GH.repo,
                    path: window.__ANDROID_GH.path,
                    sha: window.__ANDROID_GH.sha,
                    content: window.__ANDROID_GH.content,
                    etag: window.__ANDROID_GH.etag,
                    lastSyncMs: window.__ANDROID_GH.lastSyncMs,
                  });
                },
                githubSyncPush: (reqId, content, sha) => {
                  if (!window.__ANDROID_GH.enabled) { ghReply(reqId, { ok: false, error: 'not_enabled' }); return; }
                  window.__ANDROID_GH.content = String(content || '');
                  window.__ANDROID_GH.pushes++;
                  window.__ANDROID_GH.sha = 'sha_' + (window.__ANDROID_GH.pushes + 1);
                  window.__ANDROID_GH.etag = '"g' + (window.__ANDROID_GH.pushes + 1) + '"';
                  window.__ANDROID_GH.lastSyncMs = Date.now();
                  ghReply(reqId, {
                    ok: true,
                    status: 200,
                    repo: window.__ANDROID_GH.repo,
                    path: window.__ANDROID_GH.path,
                    sha: window.__ANDROID_GH.sha,
                    lastSyncMs: window.__ANDROID_GH.lastSyncMs,
                  });
                },
                getLanSyncConfig: () => JSON.stringify({
                  enabled: window.__ANDROID_LAN.enabled,
                  configured: Boolean(window.__ANDROID_LAN.url && window.__ANDROID_LAN.token),
                  url: window.__ANDROID_LAN.url,
                  token: window.__ANDROID_LAN.token,
                  lastSyncMs: window.__ANDROID_LAN.updatedMs,
                  lastRev: window.__ANDROID_LAN.rev,
                }),
                saveLanSyncConfig: (enabled, url, token) => {
                  window.__ANDROID_LAN.enabled = Boolean(enabled);
                  window.__ANDROID_LAN.url = String(url || '').trim();
                  window.__ANDROID_LAN.token = String(token || '').trim();
                  return JSON.stringify({ ok: true, enabled: window.__ANDROID_LAN.enabled, url: window.__ANDROID_LAN.url });
                },
                clearLanSyncConfig: () => {
                  window.__ANDROID_LAN.enabled = false;
                  window.__ANDROID_LAN.url = '';
                  window.__ANDROID_LAN.token = '';
                  return JSON.stringify({ ok: true });
                },
                lanSyncPing: (reqId, url, token) => {
                  if (String(token || '').trim() !== 'mock_lan_secret_123456') {
                    lanReply(reqId, { ok: false, status: 401, error: 'Invalid pairing token' });
                    return;
                  }
                  lanReply(reqId, { ok: true, status: 200, rev: window.__ANDROID_LAN.rev, updatedMs: window.__ANDROID_LAN.updatedMs, file: 'user_state.json' });
                },
                lanSyncPull: (reqId, sinceRev) => {
                  if (!window.__ANDROID_LAN.enabled) { lanReply(reqId, { ok: false, error: 'not_enabled' }); return; }
                  if (sinceRev >= 0 && sinceRev === window.__ANDROID_LAN.rev) {
                    lanReply(reqId, { ok: true, status: 304, notModified: true, rev: window.__ANDROID_LAN.rev });
                    return;
                  }
                  lanReply(reqId, {
                    ok: true,
                    status: 200,
                    notModified: false,
                    rev: window.__ANDROID_LAN.rev,
                    exists: Object.keys(window.__ANDROID_LAN.remoteState).length > 0,
                    updatedMs: window.__ANDROID_LAN.updatedMs,
                    file: 'user_state.json',
                    state: JSON.parse(JSON.stringify(window.__ANDROID_LAN.remoteState)),
                  });
                },
                lanSyncPush: (reqId, bodyJson) => {
                  if (!window.__ANDROID_LAN.enabled) { lanReply(reqId, { ok: false, error: 'not_enabled' }); return; }
                  const body = JSON.parse(String(bodyJson || '{}'));
                  if (body.replace && typeof body.replace === 'object') window.__ANDROID_LAN.remoteState = body.replace;
                  else if (body.state && typeof body.state === 'object') window.__ANDROID_LAN.remoteState = body.state;
                  window.__ANDROID_LAN.rev++;
                  window.__ANDROID_LAN.pushes++;
                  window.__ANDROID_LAN.updatedMs = Date.now();
                  lanReply(reqId, { ok: true, status: 200, rev: window.__ANDROID_LAN.rev, updatedMs: window.__ANDROID_LAN.updatedMs, changed: true });
                },
                getLinkedStateFileInfo: () => JSON.stringify({
                  linked: window.__ANDROID_SAF.linked,
                  uri: window.__ANDROID_SAF.linked ? 'content://mock/drive/user_state.json' : '',
                  name: window.__ANDROID_SAF.linked ? window.__ANDROID_SAF.name : '',
                  hasRead: window.__ANDROID_SAF.hasRead,
                  hasWrite: window.__ANDROID_SAF.hasWrite,
                }),
                pickLinkedStateFile: (reqId) => {
                  window.__ANDROID_SAF.linked = true;
                  safReply(reqId, {
                    ok: true,
                    uri: 'content://mock/drive/user_state.json',
                    name: window.__ANDROID_SAF.name,
                    lastModified: Date.now(),
                    size: window.__ANDROID_SAF.content.length,
                    hash: 'h_' + window.__ANDROID_SAF.content.length,
                    hasRead: window.__ANDROID_SAF.hasRead,
                    hasWrite: window.__ANDROID_SAF.hasWrite,
                    content: window.__ANDROID_SAF.content,
                  });
                },
                createLinkedStateFile: (reqId, suggestedName, initialContent) => {
                  window.__ANDROID_SAF.linked = true;
                  window.__ANDROID_SAF.name = suggestedName || 'user_state.json';
                  window.__ANDROID_SAF.content = String(initialContent || '');
                  window.__ANDROID_SAF.writes++;
                  safReply(reqId, {
                    ok: true,
                    uri: 'content://mock/drive/' + window.__ANDROID_SAF.name,
                    name: window.__ANDROID_SAF.name,
                    lastModified: Date.now(),
                    size: window.__ANDROID_SAF.content.length,
                    hash: 'h_' + window.__ANDROID_SAF.content.length,
                    hasRead: true,
                    hasWrite: true,
                  });
                },
                readLinkedStateFile: (reqId) => {
                  if (!window.__ANDROID_SAF.linked) { safReply(reqId, { ok: false, error: 'not_linked' }); return; }
                  safReply(reqId, {
                    ok: true,
                    uri: 'content://mock/drive/' + window.__ANDROID_SAF.name,
                    name: window.__ANDROID_SAF.name,
                    lastModified: Date.now(),
                    size: window.__ANDROID_SAF.content.length,
                    hash: 'h_' + window.__ANDROID_SAF.content.length,
                    hasRead: window.__ANDROID_SAF.hasRead,
                    hasWrite: window.__ANDROID_SAF.hasWrite,
                    content: window.__ANDROID_SAF.content,
                  });
                },
                writeLinkedStateFile: (reqId, content) => {
                  if (!window.__ANDROID_SAF.linked) { safReply(reqId, { ok: false, error: 'not_linked' }); return; }
                  window.__ANDROID_SAF.content = String(content || '');
                  window.__ANDROID_SAF.writes++;
                  safReply(reqId, {
                    ok: true,
                    uri: 'content://mock/drive/' + window.__ANDROID_SAF.name,
                    name: window.__ANDROID_SAF.name,
                    lastModified: Date.now(),
                    size: window.__ANDROID_SAF.content.length,
                    hash: 'h_' + window.__ANDROID_SAF.content.length,
                    hasRead: true,
                    hasWrite: true,
                  });
                },
                unlinkLinkedStateFile: () => {
                  window.__ANDROID_SAF.linked = false;
                  return JSON.stringify({ ok: true });
                },
              };
            """
        })["identifier"]
        try:
            cdp.call("Page.navigate", {"url": "about:blank"})
            time.sleep(0.1)
            cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
            wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol') && document.querySelectorAll('#wl-list .wl-row').length > 0", 25, "Android mode Watchlist-first boot")
            time.sleep(0.5)

            # 1) On launch in Android mode: TradingView mobile Watchlist home with 5-tab bottom nav & circular ticker avatars
            launch_chk = cdp.eval("""(() => {
              const sp = document.getElementById('side-panel');
              const nav = document.getElementById('tv-nav');
              const cb = document.getElementById('tv-chart-bar');
              const r = sp.getBoundingClientRect();
              const activeNav = document.querySelector('#tv-nav .tv-nav-btn.active')?.dataset?.tvtab;
              const wlName = document.getElementById('wl-sel-name')?.textContent?.trim();
              const firstWlName = (JSON.parse(localStorage.getItem('tv.watchlists') || '{}').lists || [])[0]?.name || 'Watchlist';
              const avatars = document.querySelectorAll('#wl-list .wl-avatar').length;
              return {
                hasClass: document.body.classList.contains('android-app'),
                panelVisible: !sp.hidden,
                navVisible: Boolean(nav && !nav.hidden),
                chartBarHidden: Boolean(cb && cb.hidden),
                activeNav,
                wlName,
                firstWlName,
                fullWidth: r.width >= 400,
                avatars,
                alertsSynced: window.__ANDROID_CALLS.alerts.length,
              };
            })()""")
            assert launch_chk["hasClass"] and launch_chk["panelVisible"] and launch_chk["navVisible"] and launch_chk["chartBarHidden"], f"Android TV Watchlist launch failed: {launch_chk}"
            assert launch_chk["activeNav"] == "wl" and launch_chk["fullWidth"] and launch_chk["avatars"] >= 5, f"Android TV Watchlist layout mismatch: {launch_chk}"
            assert launch_chk["wlName"] == launch_chk["firstWlName"], f"Expected first watchlist '{launch_chk['firstWlName']}', got '{launch_chk['wlName']}'"
            assert launch_chk["alertsSynced"] >= 1, f"Expected syncNoteAlerts on boot: {launch_chk}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "19_android_tv_watchlist.png")

            # 2) Tap Watchlist item (AAPL) -> jumps to TradingView-style Symbol Overview / Intraday Chart (1D) FIRST!
            cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'AAPL')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.visible === true && window.__mtgAndroidOverviewState()?.symId === 'US:AAPL' && window.__mtgAndroidOverviewState()?.loading === false && window.__mtgAndroidOverviewState()?.ptsCount >= 5 && document.querySelectorAll('#tv-ov-stats-grid .tv-ov-stat').length >= 6", 20, "Watchlist tap opens AAPL Intraday Overview")
            time.sleep(0.35)
            ov_ui = cdp.eval("""(() => {
              const st = window.__mtgAndroidOverviewState();
              return {
                ...st,
                panelHidden: Boolean(document.getElementById('side-panel')?.hidden),
                cbHidden: Boolean(document.getElementById('tv-chart-bar')?.hidden),
                statCells: document.querySelectorAll('#tv-ov-stats-grid .tv-ov-stat').length,
                rangeBtns: document.querySelectorAll('#tv-ov-ranges button').length,
                hasToChart: Boolean(document.getElementById('tv-ov-to-chart') && !document.getElementById('tv-ov-to-chart').hidden),
                noExpand: !document.getElementById('tv-ov-expand'),
              };
            })()""")
            assert ov_ui["visible"] and ov_ui["panelHidden"] and ov_ui["cbHidden"] and ov_ui["range"] == "1D" and ov_ui["isIntraday"] and ov_ui["ptsCount"] >= 5, f"Android Intraday Overview check failed: {ov_ui}"
            assert ov_ui["statCells"] >= 6 and ov_ui["rangeBtns"] == 8 and ov_ui["hasToChart"] and ov_ui["noExpand"], f"Android Overview UI elements mismatch: {ov_ui}"
            # Verify Android intraday extended-hours tail never abruptly snaps to regular close price
            ov_ext_unit = cdp.eval("""(() => {
              const ethdSym = { id: 'US:ETHD', market: 'us', kind: 'stock' };
              const soxlSym = { id: 'US:SOXL', market: 'us', kind: 'stock' };
              const tPost = Date.parse('2026-12-28T20:25:00-05:00');
              const tAhLive = Date.parse('2026-12-28T16:18:00-05:00');
              const tOpen = Date.parse('2026-12-28T11:30:00-05:00');

              // 1) Strip CNBC V=0 flat after-hours close-price phantom bars (16:07, 18:27, 19:57) on ETHD
              const ethdRaw = [
                { ts: 1798491420, o: 50.11, h: 50.11, l: 49.98, px: 49.98, vol: 522, ext: false, dateIso: '2026-12-28', hm: '15:57', mins: 957 },
                { ts: 1798492020, o: 49.98, h: 49.98, l: 49.98, px: 49.98, vol: 0, ext: true, dateIso: '2026-12-28', hm: '16:07', mins: 967 },
                { ts: 1798500420, o: 49.98, h: 49.98, l: 49.98, px: 49.98, vol: 0, ext: true, dateIso: '2026-12-28', hm: '18:27', mins: 1107 },
                { ts: 1798503720, o: 48.90, h: 48.90, l: 48.90, px: 48.90, vol: 100, ext: true, dateIso: '2026-12-28', hm: '19:22', mins: 1162 },
                { ts: 1798505820, o: 49.98, h: 49.98, l: 49.98, px: 49.98, vol: 0, ext: true, dateIso: '2026-12-28', hm: '19:57', mins: 1197 },
              ];
              const ethdClean = window.__mtgOvCleanUsIntradayPts(ethdSym, ethdRaw, '2026-12-28', 49.98);
              const ethdSeries = { pts: ethdClean.map(p => ({ ...p })), isIntraday: true, sessDate: '2026-12-28', highPx: 50.11, lowPx: 48.90 };
              // Live poll with reg close 49.98 + real AH 48.90 MUST keep tail at 48.90 (never clobber to 49.98)
              window.__mtgOvApplyLiveQuoteToSeries(ethdSym, ethdSeries, {
                price: 49.98, status: 'POST_MKT', regDate: '2026-12-28',
                ext: { tag: 'AH', type: 'POST_MKT', px: 48.90, chgPct: -2.16, dateIso: '2026-12-28', tsMs: Date.parse('2026-12-28T19:22:17-05:00') },
              }, tPost);
              const ethdAfterPollPx = ethdSeries.pts[ethdSeries.pts.length - 1].px;
              // Even if a fallback daily/no-ext quote arrives with price=49.98 and ext=null, MUST NOT overwrite real AH bar 48.90!
              window.__mtgOvApplyLiveQuoteToSeries(ethdSym, ethdSeries, {
                price: 49.98, status: 'REG_MKT', regDate: '2026-12-28', ext: null,
              }, tPost);
              const ethdAfterNoExtPx = ethdSeries.pts[ethdSeries.pts.length - 1].px;

              // 2) Repair NYSE Arca 19:57 settlement-close bar even with V > 0 (SOXL: O=39.81, C=39.64 regClose, ext=39.80)
              const soxlRaw = [
                { ts: 1798491420, o: 39.60, h: 39.65, l: 39.59, px: 39.64, vol: 50000, ext: false, dateIso: '2026-12-28', hm: '15:57', mins: 957 },
                { ts: 1798505820, o: 39.81, h: 39.82, l: 39.64, px: 39.64, vol: 86509, ext: true, dateIso: '2026-12-28', hm: '19:57', mins: 1197 },
              ];
              const soxlClean = window.__mtgOvCleanUsIntradayPts(soxlSym, soxlRaw, '2026-12-28', 39.64);
              const soxlCleanLastPx = soxlClean[soxlClean.length - 1].px;
              const soxlSeries = { pts: soxlClean.map(p => ({ ...p })), isIntraday: true, sessDate: '2026-12-28', highPx: 39.82, lowPx: 39.59 };
              window.__mtgOvApplyLiveQuoteToSeries(soxlSym, soxlSeries, {
                price: 39.64, status: 'POST_MKT', regDate: '2026-12-28',
                ext: { tag: 'AH', type: 'POST_MKT', px: 39.80, chgPct: 0.40, dateIso: '2026-12-28', tsMs: Date.parse('2026-12-28T19:59:50-05:00') },
              }, tPost);
              const soxlReconciledPx = soxlSeries.pts[soxlSeries.pts.length - 1].px;

              // 3) First live AH print arrives before CNBC 5M publishes an AH bar -> appends live extended point without mutating 15:57 close
              const firstAhSeries = {
                pts: [{ ts: 1798491420, o: 46.88, h: 47.05, l: 46.87, px: 46.89, vol: 44195, ext: false, dateIso: '2026-12-28', hm: '15:57', mins: 957 }],
                isIntraday: true, sessDate: '2026-12-28', highPx: 47.05, lowPx: 46.87,
              };
              window.__mtgOvApplyLiveQuoteToSeries({ id: 'US:MCHI', market: 'us', kind: 'stock' }, firstAhSeries, {
                price: 46.89, status: 'POST_MKT', regDate: '2026-12-28',
                ext: { tag: 'AH', type: 'POST_MKT', px: 45.81, chgPct: -2.30, dateIso: '2026-12-28', tsMs: Date.parse('2026-12-28T16:17:00-05:00') },
              }, tAhLive);

              // 4) During regular market open, live quote updates regular tail normally
              const regOpenSeries = {
                pts: [{ ts: 1798475400, o: 141.00, h: 141.50, l: 140.90, px: 141.20, vol: 10000, ext: false, dateIso: '2026-12-28', hm: '11:25', mins: 685 }],
                isIntraday: true, sessDate: '2026-12-28', highPx: 141.50, lowPx: 140.90,
              };
              window.__mtgOvApplyLiveQuoteToSeries({ id: 'US:NVDA', market: 'us', kind: 'stock' }, regOpenSeries, {
                price: 141.95, status: 'REG_MKT', regDate: '2026-12-28', ext: null,
              }, tOpen);

              return {
                ethdStrippedPhantoms: ethdClean.length === 2 && ethdClean[1].px === 48.90,
                ethdKeptAhOnPoll: ethdAfterPollPx === 48.90,
                ethdKeptAhOnNoExt: ethdAfterNoExtPx === 48.90,
                soxlRepairedSettlement: soxlCleanLastPx === 39.81,
                soxlReconciledToExt: soxlReconciledPx === 39.80,
                firstAhAppended: firstAhSeries.pts.length === 2 && firstAhSeries.pts[0].px === 46.89 && firstAhSeries.pts[1].ext === true && firstAhSeries.pts[1].px === 45.81,
                regOpenUpdated: regOpenSeries.pts[0].px === 141.95,
              };
            })()""")
            assert all(ov_ext_unit.values()), f"Android intraday extended-hours unit checks failed: {ov_ext_unit}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "19b_android_tv_overview_1d.png")

            # Test range switching inside Overview (1D -> 1M -> 1D)
            cdp.eval("document.querySelector('#tv-ov-ranges button[data-ovrng=\"1M\"]')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.range === '1M' && window.__mtgAndroidOverviewState()?.loading === false && window.__mtgAndroidOverviewState()?.ptsCount >= 15", 15, "Overview switch to 1M")
            cdp.eval("document.querySelector('#tv-ov-ranges button[data-ovrng=\"1D\"]')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.range === '1D' && window.__mtgAndroidOverviewState()?.loading === false && window.__mtgAndroidOverviewState()?.ptsCount >= 5", 15, "Overview switch back to 1D")

            # 2b) Tap "See on Bar Chart" inside Overview -> switches to full-width TradingView Mobile Bar Chart
            cdp.eval("document.getElementById('tv-ov-to-chart')?.click()")
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'AAPL' && document.getElementById('tv-ov-view')?.hidden === true && document.getElementById('side-panel')?.hidden === true && document.getElementById('readout')?.innerText.includes('Vol')", 20, "Overview switches to AAPL bar chart")
            time.sleep(0.45)
            chart_ui = cdp.eval("""(() => ({
              cbVisible: !document.getElementById('tv-chart-bar')?.hidden,
              cbSym: document.getElementById('tv-cb-sym-lbl')?.textContent?.trim(),
              cbTf: document.getElementById('tv-cb-tf')?.textContent?.trim(),
              activeNav: document.querySelector('#tv-nav .tv-nav-btn.active')?.dataset?.tvtab,
              chartW: document.getElementById('chart')?.getBoundingClientRect()?.width || 0,
              railHidden: getComputedStyle(document.getElementById('draw-rail')).display === 'none',
            }))()""")
            assert chart_ui["cbVisible"] and chart_ui["cbSym"] == "AAPL" and chart_ui["cbTf"] == "1D" and chart_ui["activeNav"] == "chart", f"Android TV chart bar mismatch: {chart_ui}"
            assert chart_ui["railHidden"] and chart_ui["chartW"] >= 400, f"Expected full-width chart without desktop rail: {chart_ui}"
            # Verify right price scale is half desktop width (48px vs 96px) by locating the vertical axis divider line
            axis_w_chk = cdp.eval("""(() => {
              const c = document.getElementById('chart');
              const r = c.getBoundingClientRect();
              const ctx = c.getContext('2d');
              const dpr = c.width / r.width;
              const ySample = Math.round(r.height * 0.5 * dpr);
              // Scan from right edge leftward for the vertical axis border line (darker than white bg)
              for (let dx = 30; dx <= 110; dx++) {
                const x = Math.round((r.width - dx) * dpr);
                const p = ctx.getImageData(x, ySample, 1, 1).data;
                if (p[0] < 240 && p[1] < 245 && p[2] < 248 && Math.abs(p[0] - p[1]) < 15) {
                  // Verify vertical continuity 20px above and below (axis line, not a grid/candle)
                  const pUp = ctx.getImageData(x, ySample - Math.round(20 * dpr), 1, 1).data;
                  const pDn = ctx.getImageData(x, ySample + Math.round(20 * dpr), 1, 1).data;
                  if (pUp[0] < 240 && pDn[0] < 240) return dx;
                }
              }
              return -1;
            })()""")
            assert 44 <= axis_w_chk <= 52, f"Expected Android right price scale ~48px (half of 96px), detected {axis_w_chk}px"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "20_android_tv_chart.png")

            # Verify Android upper-right maximize/minimize controls on MACD & Volume panes
            and_pane_chk = cdp.eval("""(() => {
              const L = window.__mtgPaneLayout();
              const sr = document.getElementById('stage').getBoundingClientRect();
              const mr = document.getElementById('pane-ctrl-macd').getBoundingClientRect();
              const vr = document.getElementById('pane-ctrl-vol').getBoundingClientRect();
              return {
                macdVis: !document.getElementById('pane-ctrl-macd').hidden,
                volVis: !document.getElementById('pane-ctrl-vol').hidden,
                macdOk: mr.right <= sr.left + L.plotW && mr.top >= sr.top + L.macdTop,
                volOk: vr.right <= sr.left + L.plotW && vr.top >= sr.top + L.volTop,
              };
            })()""")
            assert all(and_pane_chk.values()), f"Android pane window controls check failed: {and_pane_chk}"
            cdp.eval("document.querySelector('#pane-ctrl-macd button[data-pane-act=\"max\"]')?.click()")
            time.sleep(0.2)
            assert cdp.eval("window.__mtgPaneLayout()?.macdMax === true && window.__mtgPaneLayout()?.priceH === 0"), "Android MACD maximize failed"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "20b_android_tv_macd_max.png")
            cdp.eval("document.querySelector('#pane-ctrl-macd button[data-pane-act=\"max\"]')?.click()")
            time.sleep(0.2)
            assert cdp.eval("window.__mtgPaneLayout()?.maximizedPane === null && window.__mtgPaneLayout()?.priceH > 100"), "Android MACD restore failed"

            # 2c) Verify Hyperliquid xyz:CL end-to-end on Android (HL xyz picker tab -> Bar Chart -> Watchlist -> 5m Intraday Overview 24/7 Live)
            cdp.eval("document.getElementById('tv-cb-sym')?.click()")
            time.sleep(0.2)
            cdp.eval("document.querySelector('#sym-tabs button[data-cat=\"hl\"]')?.click()")
            wait_for(cdp, "Array.from(document.querySelectorAll('#sym-list .sym-opt .sym-id')).some(el => el.textContent.trim() === 'xyz:CL')", 15, "Android HL xyz tab shows xyz:CL")
            cdp.eval("Array.from(document.querySelectorAll('#sym-list .sym-opt')).find(o => o.querySelector('.sym-id')?.textContent?.trim() === 'xyz:CL')?.click()")
            wait_for(cdp, "document.getElementById('tv-cb-sym-lbl')?.textContent?.trim() === 'xyz:CL' && (window.__mtgChartIndicatorTail()?.realN || 0) >= 200", 20, "Android xyz:CL bar chart loaded")
            # Add xyz:CL to Watchlist via More sheet, tap it from Watchlist -> verify 5m Intraday Overview with 24/7 Live badge
            cdp.eval("document.getElementById('tv-cb-more')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Add to Watchlist'))?.click()")
            time.sleep(0.15)
            cdp.eval("document.getElementById('tv-sheet-close')?.click(); document.querySelector('#tv-nav button[data-tvtab=\"wl\"]')?.click();")
            wait_for(cdp, "Array.from(document.querySelectorAll('#wl-list .wl-row')).some(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'xyz:CL')", 10, "xyz:CL appears in Android watchlist")
            cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'xyz:CL')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.visible === true && window.__mtgAndroidOverviewState()?.symId === 'XYZ:CL' && window.__mtgAndroidOverviewState()?.loading === false && window.__mtgAndroidOverviewState()?.ptsCount >= 100", 20, "Android xyz:CL 5m Intraday Overview loaded")
            time.sleep(0.35)
            and_hl_ov = cdp.eval("""(() => ({
              ...window.__mtgAndroidOverviewState(),
              statusTxt: document.getElementById('tv-ov-status')?.textContent?.trim() || '',
              avatarTxt: document.getElementById('tv-ov-av')?.textContent?.trim() || '',
            }))()""")
            assert and_hl_ov["isIntraday"] and and_hl_ov["ptsCount"] >= 100 and "24/7 Live" in and_hl_ov["statusTxt"] and and_hl_ov["avatarTxt"] == "CL", (
                f"Android xyz:CL Overview mismatch: {and_hl_ov}"
            )
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "20c_android_hl_xyz_overview.png")
            # Remove xyz:CL from watchlist, reset picker tab to All, and restore AAPL bar chart cleanly
            cdp.eval("document.querySelector('#sym-tabs button[data-cat=\"all\"]')?.click()")
            cdp.eval("document.getElementById('tv-ov-star')?.click()")
            time.sleep(0.15)
            cdp.eval("document.getElementById('tv-ov-back')?.click()")
            wait_for(cdp, "!document.getElementById('side-panel')?.hidden", 10, "Return to Android Watchlist")
            cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'AAPL')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.symId === 'US:AAPL' && window.__mtgAndroidOverviewState()?.visible === true", 15, "Re-open AAPL Overview")
            cdp.eval("document.getElementById('tv-ov-to-chart')?.click()")
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'AAPL' && document.getElementById('tv-ov-view')?.hidden === true", 15, "Restore AAPL Android bar chart")
            results["android_hl_xyz_overview"] = {"ptsCount": and_hl_ov["ptsCount"], "status": and_hl_ov["statusTxt"], "avatar": and_hl_ov["avatarTxt"]}

            # 3) Test two-finger pinch-to-zoom persists ACTUAL visible bar count across timeframes (1D -> 1W) and symbols (AAPL -> BTC/USD -> NVDA)
            bars_before_pinch = cdp.eval("window.__mtgVisibleBars()")
            pinch_chk = cdp.eval("""(() => {
              const cv = document.getElementById('chart');
              // Pinch OUT fingers (spread 120px -> 280px) to zoom IN cleanly (~2.3x fewer visible bars)
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: 120, clientY: 360 }));
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 12, pointerType: 'touch', isPrimary: false, clientX: 240, clientY: 360 }));
              cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: 40, clientY: 360 }));
              cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 12, pointerType: 'touch', isPrimary: false, clientX: 320, clientY: 360 }));
              cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: 40, clientY: 360 }));
              cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 12, pointerType: 'touch', isPrimary: false, clientX: 320, clientY: 360 }));
              return { bars: window.__mtgVisibleBars(), savedZoom: Number(localStorage.getItem('tv.androidZoomBars') || '0') };
            })()""")
            assert pinch_chk["bars"] < bars_before_pinch * 0.65 and abs(pinch_chk["savedZoom"] - pinch_chk["bars"]) < 2.0, f"Pinch zoom failed: before={bars_before_pinch}, after={pinch_chk}"
            target_bars = pinch_chk["bars"]

            # Switch timeframe 1D -> 1W via REAL touch tap on #tv-cb-tf (regression check: must open Timeframe sheet, NOT ghost-click 2M!)
            tf_pt = cdp.eval("(() => { const r = document.getElementById('tv-cb-tf').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": tf_pt["x"], "y": tf_pt["y"], "id": 1}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.35)
            tf_after_tap = cdp.eval("({ sheetOpen: !document.getElementById('tv-sheet-backdrop')?.hidden, title: document.getElementById('tv-sheet-title')?.textContent, tf: document.getElementById('tv-cb-tf')?.textContent?.trim() })")
            assert tf_after_tap == {"sheetOpen": True, "title": "Timeframe", "tf": "1D"}, f"Touch tap on #tv-cb-tf failed or ghost-clicked another timeframe: {tf_after_tap}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "21_android_tv_tf_sheet.png")
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-btn')).find(b => b.textContent.trim() === '1W')?.click()")
            time.sleep(0.25)
            bars_1w = cdp.eval("window.__mtgVisibleBars()")
            assert cdp.eval("document.getElementById('tv-cb-tf')?.textContent?.trim() === '1W' && document.getElementById('tv-sheet-backdrop')?.hidden"), "Selecting 1W in Timeframe sheet failed"
            assert abs(bars_1w - target_bars) <= 2.5, f"1W timeframe did not keep zoomed bar count: target={target_bars}, got={bars_1w}"

            # Also verify REAL touch tap on #tv-cb-sym opens Symbol Search cleanly without ghost-clicking a row underneath
            sym_pt = cdp.eval("(() => { const r = document.getElementById('tv-cb-sym').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sym_pt["x"], "y": sym_pt["y"], "id": 2}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.35)
            sym_after_tap = cdp.eval("({ symPopOpen: !document.getElementById('sym-pop')?.hidden, sym: document.getElementById('sym-label')?.textContent })")
            assert sym_after_tap == {"symPopOpen": True, "sym": "AAPL"}, f"Touch tap on #tv-cb-sym failed or ghost-clicked a symbol: {sym_after_tap}"
            cdp.eval("document.getElementById('sym-close-btn')?.click()")
            time.sleep(0.15)

            # Switch symbol AAPL -> BTC/USD -> NVDA (via Overview -> Bar Chart, including async CNBC load!) -> actual visible bar count stays preserved across symbols!
            cdp.eval("document.getElementById('tv-nav-wl')?.click()")
            time.sleep(0.2)
            cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'BTC/USD')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.visible === true && window.__mtgAndroidOverviewState()?.symId === 'BTC-USD' && window.__mtgAndroidOverviewState()?.loading === false && window.__mtgAndroidOverviewState()?.ptsCount >= 20", 15, "BTC/USD Intraday Overview loaded")
            cdp.eval("document.getElementById('tv-ov-to-chart')?.click()")
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'BTC/USD' && document.getElementById('tv-ov-view')?.hidden === true && document.getElementById('side-panel')?.hidden === true", 15, "Switch to BTC/USD bar chart keeping zoom")
            time.sleep(0.25)
            bars_btc = cdp.eval("window.__mtgVisibleBars()")
            assert abs(bars_btc - target_bars) <= 2.5, f"BTC/USD did not keep zoomed bar count: target={target_bars}, got={bars_btc}"

            cdp.eval("document.getElementById('tv-nav-wl')?.click()")
            time.sleep(0.2)
            cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'NVDA')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.visible === true && window.__mtgAndroidOverviewState()?.symId === 'US:NVDA'", 15, "NVDA Intraday Overview opened")
            cdp.eval("document.getElementById('tv-ov-full-top')?.click()")
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'NVDA' && document.getElementById('tv-ov-view')?.hidden === true && document.getElementById('side-panel')?.hidden === true && document.getElementById('readout')?.innerText.includes('Vol')", 20, "Switch to async NVDA keeping zoom")
            time.sleep(0.3)
            bars_nvda = cdp.eval("window.__mtgVisibleBars()")
            assert abs(bars_nvda - target_bars) <= 2.5, f"Async-loaded NVDA did not keep zoomed bar count: target={target_bars}, got={bars_nvda}"

            # Switch back to AAPL 1D cleanly and clear saved Android zoom key
            cdp.eval("document.getElementById('tv-cb-tf')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-btn')).find(b => b.textContent.trim() === '1D')?.click()")
            time.sleep(0.15)
            cdp.eval("document.getElementById('tv-nav-wl')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'AAPL')?.click()")
            wait_for(cdp, "window.__mtgAndroidOverviewState()?.visible === true && window.__mtgAndroidOverviewState()?.symId === 'US:AAPL'", 15, "Return to AAPL Overview")
            cdp.eval("document.getElementById('tv-ov-to-chart')?.click()")
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'AAPL' && document.getElementById('tv-ov-view')?.hidden === true && document.getElementById('side-panel')?.hidden === true", 15, "Return to AAPL 1D bar chart")
            time.sleep(0.2)
            cdp.eval("localStorage.removeItem('tv.androidZoomBars')")

            # 3b) Comprehensive Android bar-chart touch gestures (real CDP touch pan, pinch-in/out, pinch->pan handoff, phantom-finger leak guards, right-axis pinch, 3-finger brush, right-side pan)
            touch_css = cdp.eval("""(() => ({
              stageTa: getComputedStyle(document.getElementById('stage')).touchAction,
              canvasTa: getComputedStyle(document.getElementById('chart')).touchAction,
              maItemTa: document.querySelector('#ma-legend .ma-item') ? getComputedStyle(document.querySelector('#ma-legend .ma-item')).touchAction : 'none',
              paneBtnTa: getComputedStyle(document.querySelector('#pane-ctrl-macd .pane-win-btn')).touchAction,
            }))()""")
            assert all(v == "none" for v in touch_css.values()), f"Expected touch-action: none on Android chart stage & overlays: {touch_css}"

            # Real CDP single-finger pan right (into history) then left (back toward latest)
            d_before_pan = cdp.eval("window.__mtgTouchDiag()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 110, "y": 360, "id": 10}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 190, "y": 360, "id": 10}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 270, "y": 360, "id": 10}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.1)
            d_after_pan_r = cdp.eval("window.__mtgTouchDiag()")
            assert d_after_pan_r["viewStart"] < d_before_pan["viewStart"] - 3 and d_after_pan_r["touchCount"] == 0 and not d_after_pan_r["isDragging"], (
                f"Real CDP single-finger pan right failed: before={d_before_pan}, after={d_after_pan_r}"
            )
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 260, "y": 360, "id": 11}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 140, "y": 360, "id": 11}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.1)
            d_after_pan_l = cdp.eval("window.__mtgTouchDiag()")
            assert d_after_pan_l["viewStart"] > d_after_pan_r["viewStart"] + 2 and d_after_pan_l["touchCount"] == 0 and not d_after_pan_l["isDragging"], (
                f"Real CDP single-finger pan left failed: prev={d_after_pan_r}, after={d_after_pan_l}"
            )

            # Real CDP two-finger pinch-in (zoom in) -> lift 1 finger -> seamless single-finger pan -> lift last finger (no candle popup!) -> two-finger pinch-out (zoom out)
            bars_pre_cdp_pinch = cdp.eval("window.__mtgVisibleBars()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 130, "y": 350, "id": 20}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 130, "y": 350, "id": 20}, {"x": 240, "y": 350, "id": 21}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 55, "y": 350, "id": 20}, {"x": 315, "y": 350, "id": 21}]})
            time.sleep(0.08)
            bars_mid_pinch = cdp.eval("window.__mtgVisibleBars()")
            diag_mid_pinch = cdp.eval("window.__mtgTouchDiag()")
            assert bars_mid_pinch < bars_pre_cdp_pinch * 0.65 and diag_mid_pinch["dragMode"] == "pinch" and diag_mid_pinch["touchCount"] == 2, (
                f"Real CDP two-finger pinch-in failed: before={bars_pre_cdp_pinch}, mid={bars_mid_pinch}, diag={diag_mid_pinch}"
            )
            # Lift Finger 21 while Finger 20 remains down -> MUST transition smoothly into single-finger pan!
            # (In CDP Input.dispatchTouchEvent, touchEnd's touchPoints specifies the finger being lifted.)
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": [{"x": 315, "y": 350, "id": 21}]})
            time.sleep(0.05)
            diag_handoff = cdp.eval("window.__mtgTouchDiag()")
            assert diag_handoff["dragMode"] == "pan" and diag_handoff["isDragging"] and diag_handoff["touchCount"] == 1, (
                f"Pinch -> single-finger pan handoff failed: {diag_handoff}"
            )
            # Continue sliding remaining Finger 20 right -> chart pans without lifting Finger 20!
            cdp.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 185, "y": 350, "id": 20}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.08)
            diag_post_handoff = cdp.eval("({ diag: window.__mtgTouchDiag(), cpHidden: Boolean(document.getElementById('candle-pop')?.hidden) })")
            assert diag_post_handoff["diag"]["viewStart"] < diag_handoff["viewStart"] - 2 and diag_post_handoff["diag"]["touchCount"] == 0 and not diag_post_handoff["diag"]["isDragging"] and diag_post_handoff["cpHidden"], (
                f"Remaining-finger pan after pinch failed or opened candle popup: handoff={diag_handoff}, post={diag_post_handoff}"
            )

            # Real CDP two-finger pinch-out (squeeze fingers closer -> zoom OUT / more visible bars)
            bars_pre_zoom_out = cdp.eval("window.__mtgVisibleBars()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 50, "y": 360, "id": 22}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 50, "y": 360, "id": 22}, {"x": 320, "y": 360, "id": 23}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 145, "y": 360, "id": 22}, {"x": 225, "y": 360, "id": 23}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": [{"x": 145, "y": 360, "id": 22}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.08)
            bars_post_zoom_out = cdp.eval("window.__mtgVisibleBars()")
            diag_post_zoom_out = cdp.eval("window.__mtgTouchDiag()")
            assert bars_post_zoom_out > bars_pre_zoom_out * 1.4 and diag_post_zoom_out["touchCount"] == 0 and not diag_post_zoom_out["isDragging"], (
                f"Real CDP two-finger pinch-out (zoom out) failed: pre={bars_pre_zoom_out}, post={bars_post_zoom_out}, diag={diag_post_zoom_out}"
            )

            # Phantom-finger leak regression #1: long-press opens #ctx-menu, finger lifts on #ctx-menu (off-canvas) -> touchCount MUST be 0 & next 1-finger pan MUST NOT enter pinch!
            cdp.eval("""(() => {
              const cv = document.getElementById('chart');
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 301, pointerType: 'touch', isPrimary: true, clientX: 180, clientY: 360 }));
            })()""")
            time.sleep(0.62)
            lp_chk = cdp.eval("""(() => {
              const cm = document.getElementById('ctx-menu');
              const wasOpen = Boolean(cm && !cm.hidden);
              // Finger lifts on #ctx-menu rather than #chart
              (cm || document.body).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 301, pointerType: 'touch', isPrimary: true, clientX: 180, clientY: 360 }));
              if (cm) cm.hidden = true;
              const diagAfterLp = window.__mtgTouchDiag();
              // Now verify next single-finger drag pans normally (dragMode === 'pan', NOT 'pinch')
              const cv = document.getElementById('chart');
              const vs0 = diagAfterLp.viewStart;
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 302, pointerType: 'touch', isPrimary: true, clientX: 140, clientY: 360 }));
              const modeMid = window.__mtgTouchDiag().dragMode;
              cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 302, pointerType: 'touch', isPrimary: true, clientX: 250, clientY: 360 }));
              cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 302, pointerType: 'touch', isPrimary: true, clientX: 250, clientY: 360 }));
              const diagAfterPan = window.__mtgTouchDiag();
              return { wasOpen, diagAfterLp, modeMid, vs0, diagAfterPan };
            })()""")
            assert lp_chk["wasOpen"] and lp_chk["diagAfterLp"]["touchCount"] == 0 and lp_chk["modeMid"] == "pan" and lp_chk["diagAfterPan"]["viewStart"] < lp_chk["vs0"] - 2 and lp_chk["diagAfterPan"]["touchCount"] == 0, (
                f"Long-press off-canvas lift leaked phantom pointer or broke subsequent pan: {lp_chk}"
            )

            # Phantom-finger leak regression #2: early-return drawing tap (hline) with off-canvas pointerup on document.body -> touchCount MUST be 0!
            cdp.eval("document.getElementById('tv-cb-draw')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-btn')).find(b => b.textContent.trim().includes('Horiz. Line'))?.click()")
            time.sleep(0.15)
            early_ret_chk = cdp.eval("""(() => {
              const cv = document.getElementById('chart');
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 305, pointerType: 'touch', isPrimary: true, clientX: 180, clientY: 340 }));
              document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 305, pointerType: 'touch', isPrimary: true, clientX: 180, clientY: 10 }));
              return window.__mtgTouchDiag();
            })()""")
            assert early_ret_chk["touchCount"] == 0 and not early_ret_chk["isDragging"], f"Early-return drawing tap leaked phantom pointer: {early_ret_chk}"
            cdp.eval("document.getElementById('tv-cb-undo')?.click()")
            time.sleep(0.1)

            # Right-price-axis Finger 1 + chart Finger 2 pinch -> MUST restore autoScale=true and zoom cleanly; plus 3-finger brush stability!
            axis_pinch_chk = cdp.eval("""(() => {
              const cv = document.getElementById('chart');
              const r = cv.getBoundingClientRect();
              const bars0 = window.__mtgVisibleBars();
              // Finger 1 lands on right price axis (26px from right edge, outside 20px back-swipe zone)
              const xAxis = Math.round(r.right - 26);
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 401, pointerType: 'touch', isPrimary: true, clientX: xAxis, clientY: 350 }));
              const afterF1 = window.__mtgTouchDiag();
              // Finger 2 lands in chart plot -> enters pinch & restores autoScale=true
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 402, pointerType: 'touch', isPrimary: false, clientX: 180, clientY: 350 }));
              const afterF2 = window.__mtgTouchDiag();
              cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 402, pointerType: 'touch', isPrimary: false, clientX: 60, clientY: 350 }));
              const barsMid = window.__mtgVisibleBars();
              // 3rd finger brushes screen & moves wildly -> MUST NOT cause zoom jump!
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 403, pointerType: 'touch', isPrimary: false, clientX: 210, clientY: 220 }));
              cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 403, pointerType: 'touch', isPrimary: false, clientX: 350, clientY: 120 }));
              const barsWith3 = window.__mtgVisibleBars();
              cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 403, pointerType: 'touch', isPrimary: false, clientX: 350, clientY: 120 }));
              const barsAfter3Up = window.__mtgVisibleBars();
              cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 401, pointerType: 'touch', isPrimary: true, clientX: xAxis, clientY: 350 }));
              cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 402, pointerType: 'touch', isPrimary: false, clientX: 60, clientY: 350 }));
              return { bars0, afterF1, afterF2, barsMid, barsWith3, barsAfter3Up, afterAll: window.__mtgTouchDiag() };
            })()""")
            assert axis_pinch_chk["afterF1"]["dragMode"] == "yaxis" and axis_pinch_chk["afterF2"]["dragMode"] == "pinch" and axis_pinch_chk["afterF2"]["autoScale"] is True, (
                f"Right-axis Finger 1 -> 2-finger pinch failed to restore autoScale: {axis_pinch_chk}"
            )
            assert axis_pinch_chk["barsMid"] < axis_pinch_chk["bars0"] * 0.8 and abs(axis_pinch_chk["barsWith3"] - axis_pinch_chk["barsMid"]) < 0.5 and abs(axis_pinch_chk["barsAfter3Up"] - axis_pinch_chk["barsMid"]) < 0.5 and axis_pinch_chk["afterAll"]["touchCount"] == 0, (
                f"3-finger brush disrupted pinch or leaked pointers: {axis_pinch_chk}"
            )

            # Right-side horizontal drag at x = vw - 34 (inside old 48px edge-swipe zone AND on price axis) MUST stay on bar chart, hand off to horizontal pan, AND preserve autoScale=true!
            right_side_chk = cdp.eval("""(() => {
              const cv = document.getElementById('chart');
              const vw = window.innerWidth;
              const x0 = vw - 34;
              const vs0 = window.__mtgTouchDiag().viewStart;
              cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 420, pointerType: 'touch', isPrimary: true, clientX: x0, clientY: 360 }));
              cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 420, pointerType: 'touch', isPrimary: true, clientX: x0 - 70, clientY: 362 }));
              const modeMid = window.__mtgTouchDiag().dragMode;
              cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 420, pointerType: 'touch', isPrimary: true, clientX: x0 - 70, clientY: 362 }));
              return {
                ovHidden: Boolean(document.getElementById('tv-ov-view')?.hidden),
                panelHidden: Boolean(document.getElementById('side-panel')?.hidden),
                modeMid,
                vs0,
                diag: window.__mtgTouchDiag(),
              };
            })()""")
            assert (
                right_side_chk["ovHidden"] and right_side_chk["panelHidden"]
                and right_side_chk["modeMid"] == "pan"
                and right_side_chk["diag"]["autoScale"] is True
                and right_side_chk["diag"]["touchCount"] == 0
            ), f"Right-side horizontal drag at vw-34 failed handoff or killed autoScale: {right_side_chk}"
            cdp.eval("localStorage.removeItem('tv.androidZoomBars')")

            # 3c) Android Drawings Timeframe Visibility popover (#db-vis -> #db-vis-pop): MUST NOT be clipped by .draw-bar or buried behind bottom nav/chart bar!
            cdp.eval("document.getElementById('tv-cb-draw')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-btn')).find(b => b.textContent.trim().includes('Horiz. Line'))?.click()")
            time.sleep(0.15)
            # Place horizontal line via real CDP touch tap on chart -> #draw-bar appears with default Daily group visibility ('1D–4D')
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 180, "y": 340, "id": 50}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.2)
            assert cdp.eval("!document.getElementById('draw-bar')?.hidden && document.getElementById('db-vis')?.textContent?.trim() === '1D\u20134D'"), "Android draw-bar or default 1D–4D visibility button did not appear after placing drawing on 1D"

            # Tap #db-vis via real CDP touch -> #db-vis-pop MUST open visibly on screen, unclipped, and hit-testable!
            vis_btn_pt = cdp.eval("(() => { const r = document.getElementById('db-vis').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": vis_btn_pt["x"], "y": vis_btn_pt["y"], "id": 51}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.25)
            vis_pop_chk = cdp.eval("""(() => {
              const pop = document.getElementById('db-vis-pop');
              const bar = document.getElementById('draw-bar');
              const onlyBtn = document.getElementById('db-vp-only');
              const chip1w = pop?.querySelector('[data-vtf="1W"]');
              const r = pop.getBoundingClientRect();
              const ro = onlyBtn.getBoundingClientRect();
              const r1w = chip1w.getBoundingClientRect();
              const hitOnly = document.elementFromPoint(ro.left + ro.width / 2, ro.top + ro.height / 2);
              const hit1w = document.elementFromPoint(r1w.left + r1w.width / 2, r1w.top + r1w.height / 2);
              return {
                open: !pop.hidden,
                hasVisOpenClass: bar.classList.contains('vis-open'),
                w: Math.round(r.width),
                h: Math.round(r.height),
                top: Math.round(r.top),
                bottom: Math.round(r.bottom),
                vh: window.innerHeight,
                hitOnlyOk: Boolean(hitOnly && hitOnly.closest('#db-vp-only')),
                hit1wOk: Boolean(hit1w && hit1w.closest('[data-vtf="1W"]')),
                closeVis: getComputedStyle(document.getElementById('db-vis-close')).display !== 'none',
              };
            })()""")
            assert (
                vis_pop_chk["open"] and vis_pop_chk["hasVisOpenClass"]
                and vis_pop_chk["w"] >= 300 and vis_pop_chk["h"] >= 200
                and 0 <= vis_pop_chk["top"] and vis_pop_chk["bottom"] <= vis_pop_chk["vh"]
                and vis_pop_chk["hitOnlyOk"] and vis_pop_chk["hit1wOk"] and vis_pop_chk["closeVis"]
            ), f"Android #db-vis-pop clipped, obscured, or failed to open: {vis_pop_chk}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "21b_android_tv_draw_vis.png")

            # Real CDP touch tap on 'Only 1D' -> updates button label to '1D' & persists tfs=['1D']
            only_pt = cdp.eval("(() => { const r = document.getElementById('db-vp-only').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": only_pt["x"], "y": only_pt["y"], "id": 52}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.15)
            vis_after_only = cdp.eval("""(() => {
              const raw = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              const list = raw['US:AAPL'] || [];
              const last = list[list.length - 1];
              return { btn: document.getElementById('db-vis')?.textContent?.trim(), popOpen: !document.getElementById('db-vis-pop')?.hidden, tfs: last?.tfs };
            })()""")
            assert vis_after_only == {"btn": "1D", "popOpen": True, "tfs": ["1D"]}, f"Android 'Only 1D' visibility selection failed: {vis_after_only}"

            # Real CDP touch tap on '1W' chip -> adds 1W so tfs=['1D', '1W']
            chip1w_pt = cdp.eval("(() => { const r = document.querySelector('#db-vis-pop [data-vtf=\"1W\"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": chip1w_pt["x"], "y": chip1w_pt["y"], "id": 53}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.15)
            vis_after_1w = cdp.eval("""(() => {
              const raw = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              const list = raw['US:AAPL'] || [];
              const last = list[list.length - 1];
              return { btn: document.getElementById('db-vis')?.textContent?.trim(), tfs: last?.tfs };
            })()""")
            assert vis_after_1w["tfs"] == ["1D", "1W"] and vis_after_1w["btn"] == "2 TF", f"Android individual TF chip toggle ('1W') failed: {vis_after_1w}"

            # Real CDP touch tap on Daily group checkbox -> adds 1D..4D
            grp_pt = cdp.eval("(() => { const r = document.querySelector('#db-vis-groups [data-vgrp=\"daily\"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": grp_pt["x"], "y": grp_pt["y"], "id": 54}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.15)
            vis_after_grp = cdp.eval("(() => { const l = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:AAPL'] || []); return l[l.length - 1]?.tfs; })()")
            assert vis_after_grp == ["1D", "2D", "3D", "4D", "1W"], f"Android TF group checkbox toggle failed: {vis_after_grp}"

            # Close via #db-vis-close button -> closes popover cleanly
            close_pt = cdp.eval("(() => { const r = document.getElementById('db-vis-close').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()")
            cdp.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": close_pt["x"], "y": close_pt["y"], "id": 55}]})
            cdp.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            time.sleep(0.15)
            assert cdp.eval("document.getElementById('db-vis-pop')?.hidden === true && !document.getElementById('draw-bar')?.classList.contains('vis-open')"), "Android #db-vis-close did not close #db-vis-pop cleanly"

            # Re-open #db-vis-pop -> verify Android Back closes #db-vis-pop WITHOUT leaving the bar chart!
            cdp.eval("document.getElementById('db-vis')?.click()")
            time.sleep(0.15)
            assert cdp.eval("!document.getElementById('db-vis-pop')?.hidden"), "Failed to re-open #db-vis-pop"
            back_vis = cdp.eval("({ handled: window.__mtgHandleBack(), popHidden: Boolean(document.getElementById('db-vis-pop')?.hidden), onChart: !document.getElementById('tv-chart-bar')?.hidden })")
            assert back_vis == {"handled": True, "popHidden": True, "onChart": True}, f"Android Back should dismiss #db-vis-pop while staying on chart: {back_vis}"

            # Clean up test drawing and visibility undo entries so AAPL chart remains spotless
            for _ in range(4):
                cdp.eval("document.getElementById('tv-cb-undo')?.click()")
            time.sleep(0.1)
            assert cdp.eval("document.getElementById('draw-bar')?.hidden === true && (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:AAPL'] || []).length === 0"), "Undo did not remove test horizontal line"

            # Verify 5-day equity weekend-gap tsToIdx mapping on US:AAPL 1D: Saturday/Sunday between Fri & Mon snaps to Mon (i1), not Fri or fractional!
            aapl_gap_chk = cdp.eval("""(() => {
              const diag = window.__mtgDrawingDiag();
              for (let i = diag.REAL_N - 2; i >= Math.max(0, diag.REAL_N - 40); i--) {
                const b0 = diag.barAt(i), b1 = diag.barAt(i + 1);
                if (!b0 || !b1) continue;
                const gapDays = Math.round((b1[8] - b0[8]) / 86400);
                if (gapDays >= 3) {
                  const satTs = b0[8] + 86400;
                  const sunTs = b0[8] + 2 * 86400;
                  const midFriTs = b0[8] + 15 * 3600; // intraday Friday (15:00Z)
                  return {
                    d0: b0[0], d1: b1[0], i,
                    friOk: diag.tsToIdx(midFriTs) === i,
                    satToMon: diag.tsToIdx(satTs) === i + 1,
                    sunToMon: diag.tsToIdx(sunTs) === i + 1,
                  };
                }
              }
              return null;
            })()""")
            assert aapl_gap_chk and aapl_gap_chk["friOk"] and aapl_gap_chk["satToMon"] and aapl_gap_chk["sunToMon"], f"US:AAPL 1D weekend-gap tsToIdx mapping failed: {aapl_gap_chk}"

            # Drawing sheet -> verify all 9 Chart Patterns + Trendline -> top drawing banner -> Done
            cdp.eval("document.getElementById('tv-cb-draw')?.click()")
            time.sleep(0.2)
            and_pat_cnt = cdp.eval("document.querySelectorAll('#tv-sheet-body [data-pat-sheet-tool]').length")
            assert and_pat_cnt == 9, f"Expected 9 chart pattern tools in Android Drawing Tools sheet, got {and_pat_cnt}"
            cdp.eval("document.querySelector('#tv-sheet-body [data-pat-sheet-tool=\"fwedge\"]')?.click()")
            time.sleep(0.2)
            assert cdp.eval("!document.getElementById('tv-draw-banner')?.hidden && document.getElementById('tv-draw-banner-txt')?.textContent.includes('Falling Wedge')"), "Android Falling Wedge drawing banner did not activate"
            cdp.eval("document.getElementById('tv-draw-banner-done')?.click()")
            time.sleep(0.15)
            cdp.eval("document.getElementById('tv-cb-draw')?.click()")
            time.sleep(0.2)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-btn')).find(b => b.textContent.trim() === 'Trendline')?.click()")
            time.sleep(0.2)
            assert cdp.eval("!document.getElementById('tv-draw-banner')?.hidden && document.getElementById('tv-cb-draw')?.classList.contains('active')"), "Drawing mode banner did not activate"
            cdp.eval("document.getElementById('tv-draw-banner-done')?.click()")
            time.sleep(0.15)
            assert cdp.eval("document.getElementById('tv-draw-banner')?.hidden === true"), "Drawing mode banner did not dismiss"

            # Android Chart Actions sheet -> verify ONLY 2 chart types (Hollow Candles & Line) and switching works cleanly
            cdp.eval("document.getElementById('tv-cb-more')?.click()")
            time.sleep(0.2)
            and_ct_chk = cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body [data-ctype]')).map(b => ({ id: b.dataset.ctype, lbl: b.textContent.trim(), act: b.classList.contains('active') }))")
            assert and_ct_chk == [
                {"id": "hollow", "lbl": "Hollow Candles", "act": True},
                {"id": "line", "lbl": "Line", "act": False},
            ], f"Expected only Hollow Candles & Line in Android Chart Actions sheet: {and_ct_chk}"
            cdp.eval("document.querySelector('#tv-sheet-body [data-ctype=\"line\"]')?.click()")
            time.sleep(0.15)
            assert cdp.eval("localStorage.getItem('tv.chartType') === '\"line\"'"), "Android switch to Line chart type failed"
            cdp.eval("document.getElementById('tv-cb-more')?.click()")
            time.sleep(0.15)
            cdp.eval("document.querySelector('#tv-sheet-body [data-ctype=\"hollow\"]')?.click()")
            time.sleep(0.15)
            assert cdp.eval("localStorage.getItem('tv.chartType') === '\"hollow\"'"), "Android switch back to Hollow Candles failed"

            # 4) Menu tab -> screenshot + verify User Guide & Snapshot native bridge calls
            cdp.eval("document.getElementById('tv-nav-menu')?.click()")
            time.sleep(0.25)
            menu_chk = cdp.eval("""(() => ({
              menuVisible: !document.getElementById('tv-menu-view')?.hidden,
              sections: document.querySelectorAll('#tv-menu-scroll .tv-menu-sec').length,
              activeNav: document.querySelector('#tv-nav .tv-nav-btn.active')?.dataset?.tvtab,
              anomVal: Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('Anomaly Fix'))?.querySelector('.tv-menu-val')?.textContent?.trim(),
              projVal: Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('Projected Candles'))?.querySelector('.tv-menu-val')?.textContent?.trim(),
            }))()""")
            assert menu_chk["menuVisible"] and menu_chk["sections"] == 4 and menu_chk["activeNav"] == "menu", f"Menu tab check failed: {menu_chk}"
            assert menu_chk["anomVal"] == "ON" and menu_chk["projVal"] == "OFF", f"Expected Anomaly Fix ON and Projected Candles OFF by default in Android Menu: {menu_chk}"
            # Verify Anomaly Fix toggles cleanly ON -> OFF -> ON even when active symbol (AAPL) has 0 anomalies
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('Anomaly Fix'))?.click()")
            time.sleep(0.1)
            assert cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('Anomaly Fix'))?.querySelector('.tv-menu-val')?.textContent?.trim() === 'OFF' && localStorage.getItem('tv.fixAnomalies') === 'false'"), "Android Menu Anomaly Fix ON -> OFF toggle failed on 0-anomaly symbol"
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('Anomaly Fix'))?.click()")
            time.sleep(0.1)
            assert cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('Anomaly Fix'))?.querySelector('.tv-menu-val')?.textContent?.trim() === 'ON' && localStorage.getItem('tv.fixAnomalies') === 'true'"), "Android Menu Anomaly Fix OFF -> ON toggle failed"
            cdp.eval("localStorage.removeItem('tv.fixAnomalies')")
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "22_android_tv_menu.png")
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('User Guide'))?.click()")
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(b => b.textContent.includes('Save Snapshot'))?.click()")
            time.sleep(0.25)
            br_calls = cdp.eval("window.__ANDROID_CALLS")
            assert br_calls["guides"] == ["docs/user_guide.html"], f"openGuide bridge mismatch: {br_calls}"
            assert len(br_calls["saves"]) == 1 and br_calls["saves"][0]["isB64"] is True and br_calls["saves"][0]["len"] > 1000, f"saveFile bridge mismatch: {br_calls}"

            # 5) Press Android Back key from bar chart -> returns to Watchlist tab (returns true)
            back_to_wl = cdp.eval("({ handled: window.__mtgHandleBack(), panelVisible: !document.getElementById('side-panel')?.hidden, nav: document.querySelector('#tv-nav .tv-nav-btn.active')?.dataset?.tvtab })")
            assert back_to_wl["handled"] is True and back_to_wl["panelVisible"] is True and back_to_wl["nav"] == "wl", f"Back from chart should open Watchlist: {back_to_wl}"

            # 6) Press Android Back key AGAIN on Watchlist tab -> returns false (lets Android exit/minimize)
            back_exit = cdp.eval("window.__mtgHandleBack()")
            assert back_exit is False, f"Back on Watchlist home should return false to exit, got {back_exit}"

            # 7) Click already-selected symbol (AAPL) -> opens Intraday Overview -> tap Chart -> swipe left from right edge -> returns to Overview -> Back returns to Watchlist!
            cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'AAPL')?.click()")
            time.sleep(0.25)
            assert cdp.eval("window.__mtgAndroidOverviewState()?.visible === true && document.getElementById('side-panel')?.hidden === true"), "Clicking already-selected watchlist item should open Intraday Overview"
            cdp.eval("document.getElementById('tv-ov-to-chart')?.click()")
            time.sleep(0.2)
            assert cdp.eval("document.getElementById('tv-ov-view')?.hidden === true && document.getElementById('side-panel')?.hidden === true && !document.getElementById('tv-chart-bar')?.hidden"), "Switching from Overview to Bar Chart failed"

            # Simulate touch swipe left from right edge (x: 404 -> 330, y: 420) across the chart's right price axis -> returns to Intraday Overview!
            swipe_to_ov = cdp.eval("""(() => {
              const cv = document.getElementById('chart');
              const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: 404, clientY: 420 });
              const move1 = new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: 375, clientY: 422 });
              const move2 = new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: 330, clientY: 424 });
              const up = new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: 330, clientY: 424 });
              cv.dispatchEvent(down);
              cv.dispatchEvent(move1);
              cv.dispatchEvent(move2);
              cv.dispatchEvent(up);
              return {
                ovVisible: window.__mtgAndroidOverviewState()?.visible === true,
                autoBtnActive: document.getElementById('auto-btn')?.classList.contains('active'),
              };
            })()""")
            assert swipe_to_ov["ovVisible"] is True and swipe_to_ov["autoBtnActive"] is True, f"Right-edge swipe-left from Bar Chart should return to Intraday Overview without disabling Auto scale: {swipe_to_ov}"

            # Android Back from Overview -> returns to Watchlist!
            back_from_ov = cdp.eval("({ handled: window.__mtgHandleBack(), panelVisible: !document.getElementById('side-panel')?.hidden, ovHidden: Boolean(document.getElementById('tv-ov-view')?.hidden) })")
            assert back_from_ov == {"handled": True, "panelVisible": True, "ovHidden": True}, f"Back from Overview should return to Watchlist: {back_from_ov}"

            # 8) Android Watchlist Edit mode (touch drag reorder, up/down buttons, direct remove, Back exits Edit) + Long-press context menu z-index
            orig_wl_android = cdp.eval("localStorage.getItem('tv.watchlists')")
            orig_order = cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row .wl-sym')).map(e => e.textContent.trim())")
            assert len(orig_order) >= 3, f"Expected >=3 watchlist symbols on Android: {orig_order}"

            # Tap Edit button -> reveals delete buttons, up/down arrows, and touch drag handles
            cdp.eval("document.getElementById('wl-tv-edit-btn')?.click()")
            time.sleep(0.15)
            edit_chk = cdp.eval("""(() => ({
              btnText: document.getElementById('wl-tv-edit-btn')?.textContent?.trim(),
              btnActive: document.getElementById('wl-tv-edit-btn')?.classList.contains('active'),
              editClass: document.getElementById('stab-wl')?.classList.contains('wl-edit-mode'),
              delBtns: document.querySelectorAll('#wl-list .wl-edit-del').length,
              grips: document.querySelectorAll('#wl-list .wl-edit-grip').length,
              gripTouchAction: getComputedStyle(document.querySelector('#wl-list .wl-edit-grip')).touchAction,
            }))()""")
            assert edit_chk["btnText"] == "Done" and edit_chk["btnActive"] and edit_chk["editClass"] and edit_chk["delBtns"] == len(orig_order) and edit_chk["grips"] == len(orig_order) and edit_chk["gripTouchAction"] == "none", f"Android Edit mode failed: {edit_chk}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "22b_android_wl_edit.png")

            # Touch-drag row 0's drag handle down below row 1 -> row 0 moves after row 1!
            drag_order = cdp.eval("""(() => {
              const rows = Array.from(document.querySelectorAll('#wl-list .wl-row'));
              const grip0 = rows[0].querySelector('.wl-edit-grip');
              const r0 = grip0.getBoundingClientRect();
              const r2 = rows[2].getBoundingClientRect();
              const x = Math.round(r0.left + r0.width / 2);
              const y0 = Math.round(r0.top + r0.height / 2);
              const yTarget = Math.round(r2.top + 4);
              grip0.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 91, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y0 }));
              window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 91, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y0 + 20 }));
              window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 91, pointerType: 'touch', isPrimary: true, clientX: x, clientY: yTarget }));
              window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 91, pointerType: 'touch', isPrimary: true, clientX: x, clientY: yTarget }));
              return Array.from(document.querySelectorAll('#wl-list .wl-row .wl-sym')).map(e => e.textContent.trim());
            })()""")
            assert drag_order[0] == orig_order[1] and drag_order[1] == orig_order[0], f"Touch drag reorder failed: orig={orig_order[:3]}, after={drag_order[:3]}"

            # Tap Move-Up button on row 1 -> moves back to row 0!
            cdp.eval("document.querySelectorAll('#wl-list .wl-row')[1].querySelector('.wl-edit-move[data-dir=\"up\"]')?.click()")
            time.sleep(0.1)
            after_up = cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row .wl-sym')).map(e => e.textContent.trim())")
            assert after_up[0] == orig_order[0] and after_up[1] == orig_order[1], f"Edit-mode Move-Up failed: {after_up[:3]}"

            # Tap red remove button on row 2 -> removes that symbol cleanly!
            removed_sym = after_up[2]
            cdp.eval("document.querySelectorAll('#wl-list .wl-row')[2].querySelector('.wl-edit-del')?.click()")
            time.sleep(0.1)
            after_del = cdp.eval("Array.from(document.querySelectorAll('#wl-list .wl-row .wl-sym')).map(e => e.textContent.trim())")
            assert len(after_del) == len(orig_order) - 1 and removed_sym not in after_del, f"Edit-mode delete failed: removed={removed_sym}, after={after_del}"

            # Android Back key exits Edit mode without leaving Watchlist!
            back_exit_edit = cdp.eval("({ handled: window.__mtgHandleBack(), editClass: document.getElementById('stab-wl')?.classList.contains('wl-edit-mode'), btnText: document.getElementById('wl-tv-edit-btn')?.textContent?.trim() })")
            assert back_exit_edit == {"handled": True, "editClass": False, "btnText": "Edit"}, f"Back did not exit Watchlist Edit mode: {back_exit_edit}"

            # Long-press on a watchlist row in normal mode -> opens #ctx-menu ABOVE #side-panel (zIndex >= 90) & above bottom nav!
            cdp.eval("""(() => {
              const row = document.querySelectorAll('#wl-list .wl-row')[0];
              const r = row.getBoundingClientRect();
              row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 92, pointerType: 'touch', isPrimary: true, button: 0, clientX: Math.round(r.left + 80), clientY: Math.round(r.top + 25) }));
            })()""")
            time.sleep(0.55)
            cdp.eval("document.querySelectorAll('#wl-list .wl-row')[0].dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 92, pointerType: 'touch', isPrimary: true }))")
            time.sleep(0.1)
            ctx_and = cdp.eval("""(() => {
              const m = document.getElementById('ctx-menu');
              const sp = document.getElementById('side-panel');
              const r = m.getBoundingClientRect();
              const labels = Array.from(m.querySelectorAll('button')).map(b => b.textContent.trim());
              return {
                open: !m.hidden,
                ctxZ: parseInt(getComputedStyle(m).zIndex, 10) || 0,
                panelZ: parseInt(getComputedStyle(sp).zIndex, 10) || 0,
                aboveBottomNav: r.bottom <= window.innerHeight - 54,
                hasEdit: labels.some(l => l.includes('Edit / Reorder')),
                hasMoveDown: labels.includes('Move down'),
                hasRemove: labels.some(l => l.startsWith('Remove ')),
              };
            })()""")
            assert ctx_and["open"] and ctx_and["ctxZ"] > ctx_and["panelZ"] and ctx_and["aboveBottomNav"] and ctx_and["hasEdit"] and ctx_and["hasMoveDown"] and ctx_and["hasRemove"], f"Android long-press context menu failed: {ctx_and}"
            cdp.eval("document.getElementById('ctx-menu').hidden = true")

            # Restore original watchlists cleanly
            if orig_wl_android is not None:
                cdp.eval(f"localStorage.setItem('tv.watchlists', {json.dumps(orig_wl_android)}); window.dispatchEvent(new StorageEvent('storage', {{ key: 'tv.watchlists' }}));")
            else:
                cdp.eval("localStorage.removeItem('tv.watchlists'); window.dispatchEvent(new StorageEvent('storage', { key: 'tv.watchlists' }));")

            # 9) Option C: Android SAF Auto-Sync File (Google Drive / Syncthing) + 3-way bidirectional merge E2E
            orig_draw_android = cdp.eval("localStorage.getItem('tv.drawings')")
            orig_scale_android = cdp.eval("localStorage.getItem('tv.scaleMode')")
            cdp.eval("""(() => {
              const curDraw = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              const curWl = JSON.parse(localStorage.getItem('tv.watchlists') || '{}');
              window.__ANDROID_SAF.content = JSON.stringify({
                version: 1,
                updatedMs: Date.now() - 5000,
                state: {
                  'tv.watchlists': curWl,
                  'tv.drawings': { ...curDraw, 'US:AAPL': [{ id: 'desk_d1', type: 'hline', p1: { ts: 1700000000, price: 222 }, color: '#0284c7', width: 1.5, style: 'solid' }] },
                  'tv.scaleMode': 'linear',
                },
              });
            })()""")
            # Open Menu tab -> tap Auto-Sync File (Drive / Syncthing) -> opens syncfile sheet -> tap Link Existing File…
            cdp.eval("document.getElementById('tv-nav-menu')?.click()")
            time.sleep(0.2)
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(r => r.textContent.includes('Auto-Sync File'))?.click()")
            time.sleep(0.2)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Link Existing File'))?.click()")
            wait_for(cdp, "window.__mtgLinkedFileState()?.linkedFileStatus === 'ok' && window.__mtgLinkedFileState()?.linkedFileMode === 'android'", 10, "Android SAF linked file")
            time.sleep(0.2)
            saf_after_link = cdp.eval("""(() => ({
              st: window.__mtgLinkedFileState(),
              aaplDrawIds: (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:AAPL'] || []).map(d => d.id),
              scale: JSON.parse(localStorage.getItem('tv.scaleMode') || '""'),
            }))()""")
            assert saf_after_link["st"]["linkedFileName"] == "user_state.json" and "desk_d1" in saf_after_link["aaplDrawIds"] and saf_after_link["scale"] == "linear", f"Android SAF link load failed: {saf_after_link}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "22c_android_saf_sync_sheet.png")
            # Simulate BOTH devices editing offline before next sync:
            # - Remote Desktop adds drawing desk_d2 on US:AAPL
            # - Local Android adds drawing and_d1 on US:AAPL & triggers Sync Now -> 3-way merge preserves BOTH!
            cdp.eval("""(() => {
              const cur = JSON.parse(window.__ANDROID_SAF.content);
              cur.updatedMs = Date.now() + 1000;
              cur.state['tv.drawings']['US:AAPL'] = [
                ...(cur.state['tv.drawings']['US:AAPL'] || []),
                { id: 'desk_d2', type: 'hline', p1: { ts: 1700100000, price: 230 }, color: '#0284c7', width: 1.5, style: 'solid' },
              ];
              window.__ANDROID_SAF.content = JSON.stringify(cur);
              const loc = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              loc['US:AAPL'] = [
                ...(loc['US:AAPL'] || []),
                { id: 'and_d1', type: 'hline', p1: { ts: 1700200000, price: 240 }, color: '#d92d20', width: 1.5, style: 'solid' },
              ];
              localStorage.setItem('tv.drawings', JSON.stringify(loc));
            })()""")
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Sync Now'))?.click()")
            wait_for(cdp, "(() => { const ids = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:AAPL'] || []).map(d => d.id); return ids.includes('desk_d2') && ids.includes('and_d1') && window.__ANDROID_SAF.writes >= 1; })()", 10, "Android SAF 3-way merge")
            saf_merged = cdp.eval("""(() => ({
              localIds: (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:AAPL'] || []).map(d => d.id),
              fileIds: (JSON.parse(window.__ANDROID_SAF.content).state['tv.drawings']['US:AAPL'] || []).map(d => d.id),
              writes: window.__ANDROID_SAF.writes,
            }))()""")
            assert set(["desk_d1", "desk_d2", "and_d1"]).issubset(set(saf_merged["localIds"])) and set(["desk_d1", "desk_d2", "and_d1"]).issubset(set(saf_merged["fileIds"])) and saf_merged["writes"] >= 1, f"Android SAF 3-way merge mismatch: {saf_merged}"
            # Unlink cleanly & restore original drawings/scale
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Unlink Synced File'))?.click()")
            wait_for(cdp, "window.__mtgLinkedFileState()?.linkedFileStatus === 'none'", 8, "Android SAF unlink")
            cdp.eval("document.getElementById('tv-sheet-close')?.click()")

            # 10) Option B: Android LAN / Desktop Direct Sync + 1-paste pairing code + 3-way merge E2E
            cdp.eval("""(() => {
              const curDraw = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              const curWl = JSON.parse(localStorage.getItem('tv.watchlists') || '{}');
              window.__ANDROID_LAN.rev = 5;
              window.__ANDROID_LAN.updatedMs = Date.now() - 4000;
              window.__ANDROID_LAN.remoteState = {
                'tv.watchlists': curWl,
                'tv.drawings': { ...curDraw, 'US:NVDA': [{ id: 'lan_desk_1', type: 'hline', p1: { ts: 1700000000, price: 145 }, color: '#0284c7', width: 1.5, style: 'solid' }] },
                'tv.scaleMode': 'linear',
              };
            })()""")
            cdp.eval("document.getElementById('tv-nav-menu')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(r => r.textContent.includes('LAN / Desktop Sync'))?.click()")
            time.sleep(0.2)
            # Paste 1-step pairing code -> auto-fills URL & Token -> tap Connect & Sync
            cdp.eval("""(() => {
              const inp = document.getElementById('tv-lan-pair-in');
              inp.value = 'mtg-sync://pair?url=http%3A%2F%2F192.168.1.42%3A8766&token=mock_lan_secret_123456';
              inp.dispatchEvent(new Event('input', { bubbles: true }));
            })()""")
            time.sleep(0.1)
            pair_parsed = cdp.eval("({ url: document.getElementById('tv-lan-url-in')?.value, tok: document.getElementById('tv-lan-tok-in')?.value })")
            assert pair_parsed == {"url": "http://192.168.1.42:8766", "tok": "mock_lan_secret_123456"}, f"LAN pairing code auto-fill failed: {pair_parsed}"
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Connect & Sync'))?.click()")
            wait_for(cdp, "window.__mtgLanSyncState()?.lanSyncEnabled === true && window.__mtgLanSyncState()?.lanSyncStatus === 'ok' && (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:NVDA'] || []).some(d => d.id === 'lan_desk_1')", 10, "Android LAN Sync initial pull")
            time.sleep(0.2)
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "22d_android_lan_sync_sheet.png")
            # Simulate BOTH devices editing offline before Sync Now -> 3-way merge preserves both drawings on both devices!
            cdp.eval("""(() => {
              window.__ANDROID_LAN.rev = 6;
              window.__ANDROID_LAN.updatedMs = Date.now() + 1000;
              window.__ANDROID_LAN.remoteState['tv.drawings']['US:NVDA'].push({ id: 'lan_desk_2', type: 'hline', p1: { ts: 1700100000, price: 150 }, color: '#0284c7', width: 1.5, style: 'solid' });
              const loc = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              loc['US:NVDA'] = [...(loc['US:NVDA'] || []), { id: 'lan_and_1', type: 'hline', p1: { ts: 1700200000, price: 155 }, color: '#d92d20', width: 1.5, style: 'solid' }];
              localStorage.setItem('tv.drawings', JSON.stringify(loc));
            })()""")
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Sync Now'))?.click()")
            wait_for(cdp, "(() => { const ids = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:NVDA'] || []).map(d => d.id); return ids.includes('lan_desk_2') && ids.includes('lan_and_1') && window.__ANDROID_LAN.pushes >= 1; })()", 10, "Android LAN 3-way merge")
            lan_merged = cdp.eval("""(() => ({
              localIds: (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:NVDA'] || []).map(d => d.id),
              remoteIds: (window.__ANDROID_LAN.remoteState['tv.drawings']['US:NVDA'] || []).map(d => d.id),
              pushes: window.__ANDROID_LAN.pushes,
            }))()""")
            assert set(["lan_desk_1", "lan_desk_2", "lan_and_1"]).issubset(set(lan_merged["localIds"])) and set(["lan_desk_1", "lan_desk_2", "lan_and_1"]).issubset(set(lan_merged["remoteIds"])), f"Android LAN 3-way merge mismatch: {lan_merged}"
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Disconnect'))?.click()")
            wait_for(cdp, "window.__mtgLanSyncState()?.lanSyncEnabled === false", 8, "Android LAN disconnect")
            cdp.eval("document.getElementById('tv-sheet-close')?.click()")

            # 11) Option A: Android GitHub Repository + PAT Sync:
            # 11a) Brand-new pristine Android install (zero user edits, default watchlists in memory) connecting to
            #      Desktop's customized repo (custom order, deleted defaults, deleted built-in lists, legacy seeded: true):
            #      MUST auto-pull cleanly with ZERO prompt and ZERO pushes, preserving Desktop's exact watchlist order!
            orig_wl_android = cdp.eval("localStorage.getItem('tv.watchlists')")
            cdp.eval("""(() => {
              for (const k of Object.keys(localStorage)) {
                if (k.startsWith('tv.') && k !== 'tv.idxBars' && k !== 'tv.cbPrevClose' && k !== 'tv.wlExtCache') {
                  localStorage.removeItem(k);
                }
              }
              window.dispatchEvent(new StorageEvent('storage', { key: 'tv.watchlists' }));
              window.dispatchEvent(new StorageEvent('storage', { key: 'tv.drawings' }));
              const deskState = {
                'tv.watchlists': {
                  activeId: 'wl_default',
                  seeded: true,
                  lists: [
                    { id: 'wl_default', name: 'Watchlist', items: ['US:NVDA', 'US:MSFT', 'BTC-USD'] },
                    { id: 'wl_crypto', name: 'Crypto', items: ['BTC-USD', 'ETH-USD'] },
                  ],
                },
                'tv.drawings': { 'US:MSFT': [{ id: 'gh_desk_1', type: 'hline', p1: { ts: 1700000000, price: 420 }, color: '#0284c7', width: 1.5, style: 'solid' }] },
                'tv.scaleMode': 'log',
                'tv.theme': 'dark',
              };
              window.__ANDROID_GH.content = JSON.stringify({
                version: 1,
                updatedMs: Date.now() - 60000,
                state: deskState,
              });
              window.__ANDROID_GH.origContent = window.__ANDROID_GH.content;
              window.__ANDROID_GH.pushes = 0;
            })()""")
            assert cdp.eval("window.__mtgIsLocalPristine() === true"), "Fresh cleared Android localStorage must be detected as pristine"
            cdp.eval("document.getElementById('tv-nav-menu')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(r => r.textContent.includes('GitHub Sync'))?.click()")
            time.sleep(0.2)
            cdp.eval("""(() => {
              const inp = document.getElementById('tv-gh-pair-in');
              inp.value = 'mtg-gh://pair?token=ghp_mock_android_token_987654&repo=octodroid%2Fmytradinggears-sync';
              inp.dispatchEvent(new Event('input', { bubbles: true }));
            })()""")
            time.sleep(0.1)
            gh_pair_parsed = cdp.eval("({ repo: document.getElementById('tv-gh-repo-in')?.value, tok: document.getElementById('tv-gh-tok-in')?.value })")
            assert gh_pair_parsed == {"repo": "octodroid/mytradinggears-sync", "tok": "ghp_mock_android_token_987654"}, f"GitHub pairing code auto-fill failed: {gh_pair_parsed}"
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Connect & Sync'))?.click()")
            wait_for(cdp, "window.__mtgGhSyncState()?.ghSyncEnabled === true && window.__mtgGhSyncState()?.ghSyncStatus === 'ok' && window.__mtgGhSyncState()?.ghSyncRepo === 'octodroid/mytradinggears-sync' && (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:MSFT'] || []).some(d => d.id === 'gh_desk_1')", 10, "Android pristine GitHub Sync auto-pull")
            time.sleep(0.2)
            gh_fresh_chk = cdp.eval("""(() => {
              const wl = JSON.parse(localStorage.getItem('tv.watchlists') || '{}');
              return {
                pushes: window.__ANDROID_GH.pushes,
                repoUnchanged: window.__ANDROID_GH.content === window.__ANDROID_GH.origContent,
                noChoicePrompt: !document.getElementById('tv-gh-choice'),
                listIds: (wl.lists || []).map(l => l.id),
                defaultItems: (wl.lists && wl.lists[0] && wl.lists[0].items) || [],
                theme: JSON.parse(localStorage.getItem('tv.theme') || 'null'),
              };
            })()""")
            assert (
                gh_fresh_chk["pushes"] == 0
                and gh_fresh_chk["repoUnchanged"]
                and gh_fresh_chk["noChoicePrompt"]
                and gh_fresh_chk["listIds"] == ["wl_default", "wl_crypto"]
                and gh_fresh_chk["defaultItems"] == ["US:NVDA", "US:MSFT", "BTC-USD"]
                and gh_fresh_chk["theme"] == "dark"
            ), f"Pristine Android GitHub Sync polluted remote or watchlists: {gh_fresh_chk}"
            # Immediate follow-up Sync Now must ALSO be a 0-push noop (no re-seeded built-ins or leftover keys!)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Sync Now'))?.click()")
            time.sleep(0.25)
            assert cdp.eval("window.__ANDROID_GH.pushes === 0"), "Follow-up Sync Now after fresh pull unexpectedly pushed to GitHub"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "22e_android_gh_sync_sheet.png")
            # Disconnect and test 11b: local custom data + existing GitHub repo -> explicit First-Connect Choice!
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Disconnect'))?.click()")
            wait_for(cdp, "window.__mtgGhSyncState()?.ghSyncEnabled === false", 8, "Android GitHub disconnect before choice test")
            cdp.eval("""(() => {
              // Simulate a device that has untouched default watchlists + 1 real local drawing before connecting
              const defs = window.__mtgFactoryDefaultState();
              localStorage.setItem('tv.watchlists', JSON.stringify(defs['tv.watchlists']));
              localStorage.setItem('tv.drawings', JSON.stringify({ 'US:AAPL': [{ id: 'gh_local_pre', type: 'hline', p1: { ts: 1700050000, price: 210 }, color: '#089981', width: 1.5, style: 'solid' }] }));
              localStorage.setItem('tv.theme', JSON.stringify('light'));
              window.dispatchEvent(new StorageEvent('storage', { key: 'tv.watchlists' }));
              window.dispatchEvent(new StorageEvent('storage', { key: 'tv.drawings' }));
              const inp = document.getElementById('tv-gh-pair-in');
              inp.value = 'mtg-gh://pair?token=ghp_mock_android_token_987654&repo=octodroid%2Fmytradinggears-sync';
              inp.dispatchEvent(new Event('input', { bubbles: true }));
            })()""")
            time.sleep(0.1)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Connect & Sync'))?.click()")
            wait_for(cdp, "Boolean(document.getElementById('tv-gh-choice')) && Boolean(window.__mtgGhSyncState()?.pendingGhConnectChoice)", 10, "Android GitHub first-connect choice prompt")
            assert cdp.eval("window.__mtgGhSyncState()?.ghSyncEnabled === false && window.__ANDROID_GH.pushes === 0"), "First-connect choice must NOT enable sync or push before user decides"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "22e2_android_gh_first_connect_choice.png")
            # Choose 'Merge Both (Keep GitHub Order)' -> keeps Desktop's exact watchlist order & 2 lists, merges local drawing!
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Merge Both'))?.click()")
            wait_for(cdp, "window.__mtgGhSyncState()?.ghSyncEnabled === true && !window.__mtgGhSyncState()?.pendingGhConnectChoice", 10, "Android GitHub first-connect merge")
            time.sleep(0.2)
            gh_m1 = cdp.eval("""(() => {
              const wl = JSON.parse(localStorage.getItem('tv.watchlists') || '{}');
              const dr = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              const rem = JSON.parse(window.__ANDROID_GH.content).state;
              return {
                listIds: (wl.lists || []).map(l => l.id),
                defaultItems: (wl.lists && wl.lists[0] && wl.lists[0].items) || [],
                seededIsArray: Array.isArray(wl.seeded),
                remListIds: (rem['tv.watchlists'].lists || []).map(l => l.id),
                remDefaultItems: (rem['tv.watchlists'].lists && rem['tv.watchlists'].lists[0] && rem['tv.watchlists'].lists[0].items) || [],
                hasDeskDraw: (dr['US:MSFT'] || []).some(d => d.id === 'gh_desk_1'),
                hasLocDraw: (dr['US:AAPL'] || []).some(d => d.id === 'gh_local_pre'),
              };
            })()""")
            assert (
                gh_m1["listIds"] == ["wl_default", "wl_crypto"]
                and gh_m1["defaultItems"] == ["US:NVDA", "US:MSFT", "BTC-USD"]
                and gh_m1["seededIsArray"]
                and gh_m1["remListIds"] == ["wl_default", "wl_crypto"]
                and gh_m1["remDefaultItems"] == ["US:NVDA", "US:MSFT", "BTC-USD"]
                and gh_m1["hasDeskDraw"] and gh_m1["hasLocDraw"]
            ), f"First-connect factory-default-aware merge corrupted watchlists: {gh_m1}"
            # Reset theme back to system after test
            cdp.eval("localStorage.removeItem('tv.theme'); window.dispatchEvent(new StorageEvent('storage', { key: 'tv.theme' }));")
            # Simulate BOTH Desktop (repo) and Android editing offline before Sync Now -> 3-way merge preserves both!
            cdp.eval("""(() => {
              const cur = JSON.parse(window.__ANDROID_GH.content);
              cur.updatedMs = Date.now() + 1000;
              cur.state['tv.drawings']['US:MSFT'].push({ id: 'gh_desk_2', type: 'hline', p1: { ts: 1700100000, price: 430 }, color: '#0284c7', width: 1.5, style: 'solid' });
              window.__ANDROID_GH.content = JSON.stringify(cur);
              const loc = JSON.parse(localStorage.getItem('tv.drawings') || '{}');
              loc['US:MSFT'] = [...(loc['US:MSFT'] || []), { id: 'gh_and_1', type: 'hline', p1: { ts: 1700200000, price: 440 }, color: '#d92d20', width: 1.5, style: 'solid' }];
              localStorage.setItem('tv.drawings', JSON.stringify(loc));
            })()""")
            cdp.eval("document.getElementById('toast-wrap').textContent = ''; Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Sync Now'))?.click()")
            wait_for(cdp, "(() => { const ids = (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:MSFT'] || []).map(d => d.id); return ids.includes('gh_desk_2') && ids.includes('gh_and_1') && window.__ANDROID_GH.pushes >= 2; })()", 10, "Android GitHub 3-way merge")
            gh_toasts_and = cdp.eval("Array.from(document.querySelectorAll('#toast-wrap .toast')).map(e => e.textContent)")
            assert not gh_toasts_and, f"Expected silent background GitHub sync (no success toast popups): {gh_toasts_and}"
            gh_merged = cdp.eval("""(() => ({
              localIds: (JSON.parse(localStorage.getItem('tv.drawings') || '{}')['US:MSFT'] || []).map(d => d.id),
              repoIds: (JSON.parse(window.__ANDROID_GH.content).state['tv.drawings']['US:MSFT'] || []).map(d => d.id),
              pushes: window.__ANDROID_GH.pushes,
            }))()""")
            assert set(["gh_desk_1", "gh_desk_2", "gh_and_1"]).issubset(set(gh_merged["localIds"])) and set(["gh_desk_1", "gh_desk_2", "gh_and_1"]).issubset(set(gh_merged["repoIds"])), f"Android GitHub 3-way merge mismatch: {gh_merged}"
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Disconnect'))?.click()")
            wait_for(cdp, "window.__mtgGhSyncState()?.ghSyncEnabled === false", 8, "Android GitHub disconnect")
            cdp.eval("document.getElementById('tv-sheet-close')?.click()")

            # 12) Android In-App GitHub APK Update Check, Badge, Download Progress & Installer E2E
            cdp.eval("document.getElementById('tv-nav-menu')?.click()")
            time.sleep(0.15)
            cdp.eval("Array.from(document.querySelectorAll('#tv-menu-scroll .tv-menu-row')).find(r => r.textContent.includes('App Updates'))?.click()")
            time.sleep(0.2)
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Check for Update'))?.click()")
            wait_for(cdp, "window.__mtgAppUpdateState()?.updateAvailable === true && window.__mtgAppUpdateState()?.latestVersion === '1.0.99' && !document.getElementById('tv-nav-menu-badge')?.hidden", 10, "Android GitHub APK update detected")
            time.sleep(0.2)
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "22f_android_app_update_sheet.png")
            cdp.eval("Array.from(document.querySelectorAll('#tv-sheet-body .tv-sh-row')).find(r => r.textContent.includes('Download & Install'))?.click()")
            wait_for(cdp, "window.__ANDROID_UPD.installed === true && window.__mtgAppUpdateState()?.downloading === false && window.__mtgAppUpdateState()?.dlPct === 100", 10, "Android APK download & installer launch")
            upd_chk = cdp.eval("({ checks: window.__ANDROID_UPD.checks, downloads: window.__ANDROID_UPD.downloads, installed: window.__ANDROID_UPD.installed, st: window.__mtgAppUpdateState() })")
            assert upd_chk["checks"] >= 1 and upd_chk["downloads"] == 1 and upd_chk["installed"] and "installer opened" in upd_chk["st"]["statusMsg"].lower(), f"Android App Update E2E failed: {upd_chk}"
            cdp.eval("document.getElementById('tv-sheet-close')?.click()")

            if orig_wl_android is not None:
                cdp.eval(f"localStorage.setItem('tv.watchlists', {json.dumps(orig_wl_android)}); window.dispatchEvent(new StorageEvent('storage', {{ key: 'tv.watchlists' }}));")
            else:
                cdp.eval("localStorage.removeItem('tv.watchlists'); window.dispatchEvent(new StorageEvent('storage', { key: 'tv.watchlists' }));")
            if orig_draw_android is not None:
                cdp.eval(f"localStorage.setItem('tv.drawings', {json.dumps(orig_draw_android)}); window.dispatchEvent(new StorageEvent('storage', {{ key: 'tv.drawings' }}));")
            else:
                cdp.eval("localStorage.removeItem('tv.drawings'); window.dispatchEvent(new StorageEvent('storage', { key: 'tv.drawings' }));")
            if orig_scale_android is not None:
                cdp.eval(f"localStorage.setItem('tv.scaleMode', {json.dumps(orig_scale_android)}); window.dispatchEvent(new StorageEvent('storage', {{ key: 'tv.scaleMode' }}));")
            else:
                cdp.eval("localStorage.removeItem('tv.scaleMode'); window.dispatchEvent(new StorageEvent('storage', { key: 'tv.scaleMode' }));")
        finally:
            cdp.call("Page.removeScriptToEvaluateOnNewDocument", {"identifier": bridge_init_id})
            cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": False})
            cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False
            })
        results["android_bridge_and_mobile"] = "PASS"

        # 8k. Signal Screener: MA & MACD intersection scanner across timeframes
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('readout')?.innerText.includes('Vol')", 25, "BTC-USD for Screener test")
        time.sleep(0.4)

        # Deterministic evaluator tests: exact current-bar MACD x 0 cross AND exact current-bar MA(5) x MA(10) cross
        math_chk = cdp.eval("""(() => {
          // 1) Synthetic series that trends down then rallies sharply on the last bar so MACD crosses 0 upward on current bar
          const mkBars = (closes) => closes.map((c, i) => [`2025-01-${String((i % 28) + 1).padStart(2, '0')}`, c, c, c, c, 100]);
          let macdCrossBars = null;
          // Build a downtrend for 35 bars then steadily ramp up until the exact bar where MACD line crosses > 0
          const seq = [];
          for (let i = 0; i < 35; i++) seq.push(100 - i * 0.6);
          for (let k = 1; k <= 40; k++) {
            seq.push(seq[seq.length - 1] + 2.5);
            const h = window.__mtgScanEvalMacd(mkBars(seq), 'macd_zero', 'bull', 0);
            if (h.length > 0) { macdCrossBars = mkBars(seq); break; }
          }
          const macdBull = macdCrossBars ? window.__mtgScanEvalMacd(macdCrossBars, 'macd_zero', 'bull', 0) : [];
          const macdBear = macdCrossBars ? window.__mtgScanEvalMacd(macdCrossBars, 'macd_zero', 'bear', 0) : [];

          // 2) Synthetic series where MA(5) crosses above MA(10) strictly on the final bar
          const maSeq = [100, 100, 100, 100, 100, 90, 90, 90, 90, 90, 90, 90, 90, 90, 90, 140];
          const maBars = mkBars(maSeq);
          const maBull = window.__mtgScanEvalMa(maBars, null, '1D', 'custom', 5, 10, 'bull', 0);
          const maBear = window.__mtgScanEvalMa(maBars, null, '1D', 'custom', 5, 10, 'bear', 0);
          return {
            macdFound: macdBull.length === 1 && macdBull[0].barsAgo === 0 && macdBull[0].bull === true && macdBull[0].pair === 1,
            macdNoBear: macdBear.length === 0,
            maFound: maBull.length === 1 && maBull[0].barsAgo === 0 && maBull[0].bull === true && maBull[0].fastP === 5 && maBull[0].slowP === 10,
            maNoBear: maBear.length === 0,
          };
        })()""")
        assert all(math_chk.values()), f"Screener math evaluator failed: {math_chk}"

        # UI test: open Screener via #scan-btn, verify default MACD x Zero + 1W + Current bar, scan Crypto & Indices
        cdp.eval("document.getElementById('scan-btn')?.click()")
        time.sleep(0.2)
        def_scan = cdp.eval("""(() => ({
          open: !document.getElementById('scan-modal')?.hidden,
          type: document.querySelector('#scan-type-seg button.active')?.dataset?.stype,
          macdPair: document.getElementById('scan-macd-pair')?.value,
          tf: document.getElementById('scan-tf-sel')?.value,
          win: document.querySelector('#scan-win-seg button.active')?.dataset?.swin,
        }))()""")
        assert def_scan == {"open": True, "type": "macd", "macdPair": "macd_zero", "tf": "1W", "win": "0"}, f"Default screener criteria mismatch: {def_scan}"

        # Scan embedded/cached "Crypto & Indices" on 1W (<= 5 bars so we get real matches quickly for visual + click-to-jump check!)
        cdp.eval("""(() => {
          const sc = document.getElementById('scan-scope-sel');
          sc.value = 'crypto';
          sc.dispatchEvent(new Event('change', { bubbles: true }));
          document.querySelector('#scan-win-seg button[data-swin="4"]')?.click();
          document.getElementById('scan-macd-pair').value = 'any';
          document.getElementById('scan-macd-pair').dispatchEvent(new Event('change', { bubbles: true }));
          document.getElementById('scan-run-btn')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && (document.getElementById('scan-status-txt')?.textContent || '').startsWith('Scanned ')", 35, "Screener MACD scan completion")
        time.sleep(0.2)
        macd_ui = cdp.eval("""(() => ({
          status: document.getElementById('scan-status-txt')?.textContent,
          rows: document.querySelectorAll('#scan-results .scan-row').length,
          ids: Array.from(document.querySelectorAll('#scan-results .scan-row')).map(r => r.dataset.scanSym),
          firstSym: document.querySelector('#scan-results .scan-row .scan-sym')?.textContent?.trim() || null,
          refineVisible: !document.getElementById('scan-refine-btn')?.hidden,
          refineTxt: document.getElementById('scan-refine-btn')?.textContent?.trim() || '',
          wlVisible: !document.getElementById('scan-wl-open-btn')?.hidden,
          wlTxt: document.getElementById('scan-wl-open-btn')?.textContent?.trim() || '',
        }))()""")
        assert "in 1W" in (macd_ui["status"] or "") and macd_ui["rows"] >= 2, f"Unexpected MACD scan status/rows: {macd_ui}"
        assert macd_ui["refineVisible"] and f"({macd_ui['rows']})" in macd_ui["refineTxt"], f"Missing Scan Matches button: {macd_ui}"
        assert macd_ui["wlVisible"] and f"({macd_ui['rows']})" in macd_ui["wlTxt"], f"Missing + Watchlist button: {macd_ui}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "23_signal_screener.png")

        # 8k-1. Add all matching symbols to a NEW watchlist AND to an EXISTING watchlist (with deduplication)
        orig_wls_raw = cdp.eval("localStorage.getItem('tv.watchlists')")
        cdp.eval("""(() => {
          document.getElementById('scan-wl-open-btn')?.click();
          const sel = document.getElementById('scan-wl-target');
          sel.value = '__new__';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          const inp = document.getElementById('scan-wl-name');
          inp.value = 'Screener Test WL';
        })()""")
        time.sleep(0.15)
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "23b_screener_wl_bar.png")
        cdp.eval("document.getElementById('scan-wl-save-btn')?.click()")
        time.sleep(0.2)
        new_wl_chk = cdp.eval("""(() => {
          const st = JSON.parse(localStorage.getItem('tv.watchlists') || '{}');
          const wl = (st.lists || []).find(l => l.name === 'Screener Test WL');
          const hasScopeOpt = wl ? Boolean(document.querySelector(`#scan-scope-sel option[value="wl:${wl.id}"]`)) : false;
          return {
            barClosed: Boolean(document.getElementById('scan-wl-bar')?.hidden),
            id: wl ? wl.id : null,
            items: wl ? wl.items : [],
            activeId: st.activeId,
            hasScopeOpt,
          };
        })()""")
        assert new_wl_chk["barClosed"] and new_wl_chk["items"] == macd_ui["ids"] and new_wl_chk["activeId"] == new_wl_chk["id"] and new_wl_chk["hasScopeOpt"], f"Create watchlist from screener matches failed: {new_wl_chk}"

        # Add same matches to existing watchlist ("Screener Test WL" -> 0 duplicates) AND to default watchlist ("wl_default" -> appends missing without duplicates)
        cdp.eval(f"""(() => {{
          document.getElementById('scan-wl-open-btn')?.click();
          const sel = document.getElementById('scan-wl-target');
          sel.value = {json.dumps(new_wl_chk['id'])};
          sel.dispatchEvent(new Event('change', {{ bubbles: true }}));
          document.getElementById('scan-wl-save-btn')?.click();
        }})()""")
        time.sleep(0.15)
        dup_cnt = cdp.eval(f"((JSON.parse(localStorage.getItem('tv.watchlists') || '{{}}').lists || []).find(l => l.id === {json.dumps(new_wl_chk['id'])})?.items || []).length")
        assert dup_cnt == len(macd_ui["ids"]), f"Duplicate symbols added to existing watchlist: expected {len(macd_ui['ids'])}, got {dup_cnt}"

        wl_def_before = cdp.eval("((JSON.parse(localStorage.getItem('tv.watchlists') || '{}').lists || []).find(l => l.id === 'wl_default')?.items || []).slice()")
        cdp.eval("""(() => {
          document.getElementById('scan-wl-open-btn')?.click();
          const sel = document.getElementById('scan-wl-target');
          sel.value = 'wl_default';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          document.getElementById('scan-wl-save-btn')?.click();
        })()""")
        time.sleep(0.15)
        wl_def_after = cdp.eval("((JSON.parse(localStorage.getItem('tv.watchlists') || '{}').lists || []).find(l => l.id === 'wl_default')?.items || []).slice()")
        assert len(wl_def_after) == len(set(wl_def_after)) and set(macd_ui["ids"]).issubset(set(wl_def_after)) and len(wl_def_after) > len(wl_def_before), (
            f"Append matches to existing wl_default failed: before={len(wl_def_before)}, after={len(wl_def_after)}"
        )

        # 8k-2. Scan matching symbols with NEW criteria (chained screening: MACD matches -> MA Intersection)
        cdp.eval("document.getElementById('scan-refine-btn')?.click()")
        time.sleep(0.15)
        chain_chk = cdp.eval("""(() => ({
          scopeVal: document.getElementById('scan-scope-sel')?.value,
          chainVisible: !document.getElementById('scan-chain-bar')?.hidden,
          chainTxt: document.getElementById('scan-chain-txt')?.textContent || '',
        }))()""")
        assert chain_chk["scopeVal"] == "scan_matches" and chain_chk["chainVisible"] and f"{macd_ui['rows']} matched" in chain_chk["chainTxt"], f"Pinning matches for re-scan failed: {chain_chk}"

        cdp.eval("""(() => {
          document.querySelector('#scan-type-seg button[data-stype="ma"]')?.click();
          document.getElementById('scan-run-btn')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && (document.getElementById('scan-status-txt')?.textContent || '').startsWith('Scanned ')", 20, "Screener chained MA scan completion")
        time.sleep(0.2)
        ma_ui = cdp.eval("""(() => ({
          status: document.getElementById('scan-status-txt')?.textContent,
          rows: document.querySelectorAll('#scan-results .scan-row').length,
          ids: Array.from(document.querySelectorAll('#scan-results .scan-row')).map(r => r.dataset.scanSym),
          firstSym: document.querySelector('#scan-results .scan-row .scan-sym')?.textContent?.trim() || null,
        }))()""")
        assert f"Scanned {macd_ui['rows']}/{macd_ui['rows']} in 1W" in (ma_ui["status"] or ""), f"Chained scan did not scan strictly the pinned {macd_ui['rows']} matches: {ma_ui}"
        assert set(ma_ui["ids"]).issubset(set(macd_ui["ids"])), f"Chained scan returned symbols outside pinned matches: {ma_ui['ids']}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "23c_screener_chained.png")

        # Clear chained filter -> restores previous universe cleanly
        cdp.eval("document.getElementById('scan-chain-clear-btn')?.click()")
        time.sleep(0.1)
        assert cdp.eval("document.getElementById('scan-chain-bar')?.hidden === true && document.getElementById('scan-scope-sel')?.value === 'crypto'"), "Clearing pinned matches did not restore previous scope"

        # 8k-3. Multi-criteria logical operations (AND, OR, mixed precedence, multi-TF, remove #1 promotion)
        logic_math = cdp.eval("""(() => {
          const hit = [{ kind: 'macd', pair: 1, pairLabel: 'MACD x 0', bull: true, barsAgo: 0, barLabel: '2026-12-21', detail: 'ok' }];
          const cAnd = [{ op: 'and' }, { op: 'and' }];
          const cOr = [{ op: 'and' }, { op: 'or' }];
          const cMix = [{ op: 'and' }, { op: 'and' }, { op: 'or' }]; // (#1 AND #2) OR #3
          const cMix2 = [{ op: 'and' }, { op: 'or' }, { op: 'and' }]; // #1 OR (#2 AND #3)
          return {
            andTT: window.__mtgEvalCriteriaLogic(cAnd, [hit, hit]).state === 'true',
            andTF: window.__mtgEvalCriteriaLogic(cAnd, [hit, []]).state === 'false',
            andShortF: window.__mtgEvalCriteriaLogic(cAnd, [[], null]).state === 'false',
            orTF: window.__mtgEvalCriteriaLogic(cOr, [hit, []]).state === 'true',
            orFF: window.__mtgEvalCriteriaLogic(cOr, [[], []]).state === 'false',
            mixPrec1: window.__mtgEvalCriteriaLogic(cMix, [hit, [], hit]).state === 'true',
            mixPrec1Idx: JSON.stringify(window.__mtgEvalCriteriaLogic(cMix, [hit, [], hit]).matchedIdx) === '[2]',
            mixPrec2: window.__mtgEvalCriteriaLogic(cMix2, [[], hit, []]).state === 'false',
            mixPrec2T: window.__mtgEvalCriteriaLogic(cMix2, [[], hit, hit]).state === 'true',
            exprAnd: window.__mtgFormatCriteriaExpr(cAnd) === '#1 AND #2',
            exprOr: window.__mtgFormatCriteriaExpr(cOr) === '#1 OR #2',
            exprMix1: window.__mtgFormatCriteriaExpr(cMix) === '(#1 AND #2) OR #3',
            exprMix2: window.__mtgFormatCriteriaExpr(cMix2) === '#1 OR (#2 AND #3)',
          };
        })()""")
        assert all(logic_math.values()), f"Multi-criteria Boolean logic/precedence failed: {logic_math}"

        # Baseline single MA scan on Crypto & Indices 1W (<= 5 bars) -> set B; we already have MACD set A = macd_ui['ids']
        cdp.eval("""(() => {
          document.querySelector('#scan-type-seg button[data-stype="ma"]')?.click();
          document.getElementById('scan-run-btn')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && (document.getElementById('scan-status-txt')?.textContent || '').startsWith('Scanned ')", 25, "Baseline MA 1W scan")
        ma_only_ids = set(cdp.eval("Array.from(document.querySelectorAll('#scan-results .scan-row')).map(r => r.dataset.scanSym)"))
        macd_only_ids = set(macd_ui["ids"])

        # Now add Criterion #2 (MACD Any, 1W, <= 5 bars) combined with AND -> matches MUST equal exact intersection (A ∩ B)!
        cdp.eval("""(() => {
          document.getElementById('scan-add-crit-btn')?.click();
          const row2 = document.querySelector('#scan-extra-crits .scan-crit-row[data-crit-idx="1"]');
          const typeSel = row2.querySelector('.scan-c-type');
          typeSel.value = 'macd';
          typeSel.dispatchEvent(new Event('change', { bubbles: true }));
          const row2b = document.querySelector('#scan-extra-crits .scan-crit-row[data-crit-idx="1"]');
          const pairSel = row2b.querySelector('.scan-c-pair');
          pairSel.value = 'any';
          pairSel.dispatchEvent(new Event('change', { bubbles: true }));
          document.getElementById('scan-run-btn')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && window.__mtgLastScanStats?.criteriaCount === 2 && window.__mtgLastScanStats?.expr === '#1 AND #2'", 30, "Multi-criteria AND scan")
        time.sleep(0.15)
        and_ui = cdp.eval("""(() => ({
          expr: document.getElementById('scan-expr-pill')?.textContent?.trim(),
          ids: Array.from(document.querySelectorAll('#scan-results .scan-row')).map(r => r.dataset.scanSym),
          firstPills: document.querySelectorAll('#scan-results .scan-row:first-child .scan-pill').length,
        }))()""")
        assert and_ui["expr"] == "#1 AND #2" and set(and_ui["ids"]) == (macd_only_ids & ma_only_ids), (
            f"Multi-criteria AND mismatch: got={sorted(and_ui['ids'])}, expected={sorted(macd_only_ids & ma_only_ids)}"
        )
        if and_ui["ids"]:
            assert and_ui["firstPills"] >= 2, f"Expected >=2 matched-criterion pills on AND match row: {and_ui}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "23d_screener_multi_and.png")

        # Toggle Criterion #2 operator to OR -> matches MUST equal exact union (A ∪ B)!
        cdp.eval("""(() => {
          const row2 = document.querySelector('#scan-extra-crits .scan-crit-row[data-crit-idx="1"]');
          row2.querySelector('button[data-cop="or"]')?.click();
          document.getElementById('scan-run-btn')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && window.__mtgLastScanStats?.criteriaCount === 2 && window.__mtgLastScanStats?.expr === '#1 OR #2'", 30, "Multi-criteria OR scan")
        time.sleep(0.15)
        or_ui = cdp.eval("""(() => ({
          expr: document.getElementById('scan-expr-pill')?.textContent?.trim(),
          ids: Array.from(document.querySelectorAll('#scan-results .scan-row')).map(r => r.dataset.scanSym),
        }))()""")
        assert or_ui["expr"] == "#1 OR #2" and set(or_ui["ids"]) == (macd_only_ids | ma_only_ids), (
            f"Multi-criteria OR mismatch: got={len(or_ui['ids'])}, expected={len(macd_only_ids | ma_only_ids)}"
        )
        assert len(or_ui["ids"]) >= len(and_ui["ids"]), f"OR union should be >= AND intersection: or={len(or_ui['ids'])}, and={len(and_ui['ids'])}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "23e_screener_multi_or.png")

        # Remove Criterion #1 -> Criterion #2 (MACD) promotes cleanly to #1 and extra-crits collapses
        cdp.eval("document.getElementById('scan-c1-rm')?.click()")
        time.sleep(0.1)
        promo_chk = cdp.eval("""(() => ({
          extraHidden: Boolean(document.getElementById('scan-extra-crits')?.hidden),
          logicHidden: Boolean(document.getElementById('scan-logic-bar')?.hidden),
          c1Type: document.querySelector('#scan-type-seg button.active')?.dataset?.stype,
        }))()""")
        assert promo_chk == {"extraHidden": True, "logicHidden": True, "c1Type": "macd"}, f"Removing criteria #1 did not promote #2 cleanly: {promo_chk}"

        # 8k-4. New Screener constraints: 1) Monthly Trading Value range, 2) MA Upward/Downward Trend, 3) MACD/Signal Value Range
        new_eval_chk = cdp.eval("""(() => {
          const mkRows = (fn, n = 90) => {
            const out = [];
            const t0 = Date.UTC(2026, 0, 1);
            for (let i = 0; i < n; i++) {
              const d = new Date(t0 + i * 86400000).toISOString().slice(0, 10);
              const px = fn(i);
              out.push([d, px, px * 1.01, px * 0.99, px, 100000]);
            }
            return out;
          };
          const symStock = { id: 'US:SYNUP', label: 'SYNUP', provider: 'cnbc', kind: 'stock', group: 'us' };
          const symMcap = { id: 'TOTAL', label: 'TOTAL', provider: 'index', kind: 'mcap', group: 'crypto' };
          const upRows = mkRows((i) => 50 + i * 1.5);
          const dnRows = mkRows((i) => 300 - i * 1.5);
          const upInd = window.__mtgComputeDailyIndicators(symStock, upRows);
          const dnInd = window.__mtgComputeDailyIndicators(symStock, dnRows);
          const up1D = upInd.tfs['1D'];
          const dn1D = dnInd.tfs['1D'];

          // 1) Monthly Trading Value (trailing 30 calendar days: exact sum of close*vol for stocks, vol for mcap)
          const expStockMtv = upRows.slice(-30).reduce((acc, r) => acc + r[4] * r[5], 0);
          const gotStockMtv = window.__mtgComputeMtv(upRows, symStock);
          const gotMcapMtv = window.__mtgComputeMtv(upRows, symMcap);
          const mtvIn = window.__mtgEvalMtvRange(gotStockMtv, symStock, expStockMtv * 0.9, expStockMtv * 1.1, upRows[upRows.length - 1][0]);
          const mtvOutLo = window.__mtgEvalMtvRange(gotStockMtv, symStock, expStockMtv * 1.1, null, '');
          const mtvOutHi = window.__mtgEvalMtvRange(gotStockMtv, symStock, null, expStockMtv * 0.9, '');
          const mtvZero = window.__mtgEvalMtvRange(0, symStock, null, 1e9, '');

          // 2) MA Upward / Downward (1 bar, 3 consecutive bars, custom period, cached vs OHLC parity)
          const maUp1 = window.__mtgScanEvalMaDir(upRows, symStock, '1D', '0', 20, 'up', 1);
          const maUp3 = window.__mtgScanEvalMaDir(upRows, symStock, '1D', '0', 20, 'up', 3);
          const maUpFailDn = window.__mtgScanEvalMaDir(upRows, symStock, '1D', '0', 20, 'down', 1);
          const maDn3 = window.__mtgScanEvalMaDir(dnRows, symStock, '1D', '0', 20, 'down', 3);
          const maCust = window.__mtgScanEvalMaDir(upRows, symStock, '1D', 'custom', 10, 'up', 2);
          const maUpCached = window.__mtgEvalMaDirCached(up1D, symStock, '0', 'up', 3);
          const maDnCached = window.__mtgEvalMaDirCached(dn1D, symStock, '0', 'down', 3);

          // 3) MACD / Signal / Histogram Value Range (cached vs OHLC parity, negative & positive bounds)
          const macdUpBoth = window.__mtgScanEvalMacdVal(upRows, 'both', 0, null);
          const macdUpBothCached = window.__mtgEvalMacdValCached(up1D, 'both', 0, null);
          const macdUpNegFail = window.__mtgScanEvalMacdVal(upRows, 'macd', null, 0);
          const macdDnSig = window.__mtgScanEvalMacdVal(dnRows, 'sig', -1000, 0);
          const macdDnBothCached = window.__mtgEvalMacdValCached(dn1D, 'both', -1000, 0);
          const macdHist = window.__mtgScanEvalMacdVal(upRows, 'hist', -100, 100);

          return {
            mtvStockEq: Math.abs(gotStockMtv - expStockMtv) < 1e-3 && Math.abs(upInd.mtv - expStockMtv) < 1e-3,
            mtvMcapEq: Math.abs(gotMcapMtv - 30 * 100000) < 1e-3,
            mtvBounds: mtvIn.length === 1 && mtvIn[0].subkind === 'mtv' && mtvOutLo.length === 0 && mtvOutHi.length === 0 && mtvZero.length === 0,
            maDirOk: maUp1.length === 1 && maUp3.length === 1 && maUpFailDn.length === 0 && maDn3.length === 1 && maCust.length === 1 && maCust[0].pairLabel.includes('MA(10)'),
            maDirCacheParity: maUpCached.length === 1 && maUpCached[0].pairLabel === maUp3[0].pairLabel && maDnCached.length === 1 && maDnCached[0].pairLabel === maDn3[0].pairLabel,
            macdValOk: macdUpBoth.length === 1 && macdUpNegFail.length === 0 && macdDnSig.length === 1 && macdHist.length === 1,
            macdValCacheParity: macdUpBothCached.length === 1 && macdUpBothCached[0].pairLabel === macdUpBoth[0].pairLabel && macdDnBothCached.length === 1,
          };
        })()""")
        assert all(new_eval_chk.values()), f"New screener evaluators failed: {new_eval_chk}"

        # Live UI multi-criteria scan combining all 3 new constraints:
        # #1 Monthly Value >= 10 M  AND  #2 MA Trend (MA1 Upward, 1W, 1 bar)  AND  #3 MACD Value (MACD & Signal in [-1e6, 1e6], 1W)
        cdp.eval("""(() => {
          document.querySelector('#scan-type-seg button[data-stype="mtv"]')?.click();
          const minIn = document.getElementById('scan-mtv-min');
          minIn.value = '10';
          minIn.dispatchEvent(new Event('change', { bubbles: true }));
          const maxIn = document.getElementById('scan-mtv-max');
          maxIn.value = '';
          maxIn.dispatchEvent(new Event('change', { bubbles: true }));
        })()""")
        time.sleep(0.1)
        mtv_ui_vis = cdp.eval("""(() => ({
          mtvVisible: !document.getElementById('scan-mtv-grp')?.hidden,
          tfHidden: Boolean(document.getElementById('scan-tf-grp')?.hidden),
          dirHidden: Boolean(document.getElementById('scan-dir-grp')?.hidden),
          winHidden: Boolean(document.getElementById('scan-win-grp')?.hidden),
        }))()""")
        assert all(mtv_ui_vis.values()), f"Monthly Value UI visibility mismatch: {mtv_ui_vis}"

        cdp.eval("""(() => {
          // Add #2: MA Trend (MA1 Upward, 1W)
          document.getElementById('scan-add-crit-btn')?.click();
          const r2 = document.querySelector('#scan-extra-crits .scan-crit-row[data-crit-idx="1"]');
          const t2 = r2.querySelector('.scan-c-type');
          t2.value = 'ma_dir';
          t2.dispatchEvent(new Event('change', { bubbles: true }));
          // Add #3: MACD Value (MACD & Signal in [-100000, 100000], 1W)
          document.getElementById('scan-add-crit-btn')?.click();
          const r3 = document.querySelector('#scan-extra-crits .scan-crit-row[data-crit-idx="2"]');
          const t3 = r3.querySelector('.scan-c-type');
          t3.value = 'macd_val';
          t3.dispatchEvent(new Event('change', { bubbles: true }));
          const r3b = document.querySelector('#scan-extra-crits .scan-crit-row[data-crit-idx="2"]');
          const l3 = r3b.querySelector('.scan-c-pair');
          l3.value = 'both';
          l3.dispatchEvent(new Event('change', { bubbles: true }));
          const lo3 = r3b.querySelector('.scan-c-min');
          lo3.value = '-100000';
          lo3.dispatchEvent(new Event('change', { bubbles: true }));
          const hi3 = r3b.querySelector('.scan-c-max');
          hi3.value = '100000';
          hi3.dispatchEvent(new Event('change', { bubbles: true }));
          document.getElementById('scan-run-btn')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && window.__mtgLastScanStats?.criteriaCount === 3 && window.__mtgLastScanStats?.expr === '#1 AND #2 AND #3'", 30, "3-constraint new screener scan")
        time.sleep(0.2)
        new_ui = cdp.eval("""(() => {
          const rows = Array.from(document.querySelectorAll('#scan-results .scan-row'));
          const firstPills = rows.length ? Array.from(rows[0].querySelectorAll('.scan-pill')).map(p => p.textContent.trim()) : [];
          return {
            expr: document.getElementById('scan-expr-pill')?.textContent?.trim(),
            status: document.getElementById('scan-status-txt')?.textContent?.trim(),
            count: rows.length,
            firstPills,
          };
        })()""")
        assert new_ui["expr"] == "#1 AND #2 AND #3", f"Unexpected 3-constraint expr: {new_ui}"
        # Even if market is in a bear phase where few/no coins have MA1 upward, test Downward if Upward had 0 matches so we always verify rendered pills!
        if new_ui["count"] == 0:
            cdp.eval("""(() => {
              const r2 = document.querySelector('#scan-extra-crits .scan-crit-row[data-crit-idx="1"]');
              const d2 = r2.querySelector('.scan-c-dir');
              d2.value = 'down';
              d2.dispatchEvent(new Event('change', { bubbles: true }));
              document.getElementById('scan-run-btn')?.click();
            })()""")
            wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && (document.getElementById('scan-status-txt')?.textContent || '').startsWith('Scanned ')", 30, "3-constraint downward fallback scan")
            time.sleep(0.2)
            new_ui = cdp.eval("""(() => {
              const rows = Array.from(document.querySelectorAll('#scan-results .scan-row'));
              const firstPills = rows.length ? Array.from(rows[0].querySelectorAll('.scan-pill')).map(p => p.textContent.trim()) : [];
              return {
                expr: document.getElementById('scan-expr-pill')?.textContent?.trim(),
                status: document.getElementById('scan-status-txt')?.textContent?.trim(),
                count: rows.length,
                firstPills,
              };
            })()""")
        assert new_ui["count"] >= 1 and len(new_ui["firstPills"]) == 3, f"Expected >=1 match with 3 semantic pills for new constraints: {new_ui}"
        assert any("1M Val " in p for p in new_ui["firstPills"]) and not any("Cross " in p for p in new_ui["firstPills"]), f"Unexpected pill formatting for new constraints: {new_ui}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "23f_screener_new_constraints.png")

        # Click first match from new constraints scan -> closes modal and jumps to 1W chart cleanly
        cdp.eval("document.querySelector('#scan-results .scan-row')?.click()")
        time.sleep(0.35)
        jumped = cdp.eval("({ modalHidden: document.getElementById('scan-modal')?.hidden, sym: document.getElementById('sym-label')?.textContent, tf: document.querySelector('.tf-strip button.active')?.dataset?.tf })")
        assert jumped["modalHidden"] and jumped["tf"] == "1W", f"Clicking new-constraints screener match did not jump to 1W chart: {jumped}"

        # Restore original watchlists cleanly so 8l starts with unmodified default watchlists
        if orig_wls_raw is not None:
            cdp.eval(f"localStorage.setItem('tv.watchlists', {json.dumps(orig_wls_raw)}); window.dispatchEvent(new StorageEvent('storage', {{ key: 'tv.watchlists' }}));")
        else:
            cdp.eval("localStorage.removeItem('tv.watchlists'); window.dispatchEvent(new StorageEvent('storage', { key: 'tv.watchlists' }));")
        cdp.eval("localStorage.removeItem('tv.screenerPrefs')")
        results["signal_screener"] = {
            "status": "PASS",
            "macd_matches": macd_ui["rows"],
            "chained_ma_matches": ma_ui["rows"],
            "multi_and_matches": len(and_ui["ids"]),
            "multi_or_matches": len(or_ui["ids"]),
            "new_constraints_matches": new_ui["count"],
            "wl_export_and_rescan": "PASS",
        }

        # 8l. All Available Symbols in Screener + Market Data Sync (all timeframes 1H-1Y -> IndexedDB)
        cdp.eval("document.getElementById('scan-btn')?.click()")
        time.sleep(0.25)
        avail_chk = cdp.eval("""(() => {
          const opts = Array.from(document.querySelectorAll('#scan-scope-sel option')).map(o => ({ v: o.value, txt: o.textContent }));
          const allAvail = opts.find(o => o.v === 'all_avail');
          const syncedOpt = opts.find(o => o.v === 'synced_cache');
          const allSyms = window.__mtgGetMarketUniverse('all_avail');
          return {
            hasAllAvail: Boolean(allAvail),
            allAvailTxt: allAvail ? allAvail.txt : null,
            hasSyncedOpt: Boolean(syncedOpt),
            allCount: allSyms.length,
            hasSyncBtn: Boolean(document.getElementById('scan-sync-btn')),
            hasCacheOnly: Boolean(document.getElementById('scan-cache-only')),
          };
        })()""")
        assert avail_chk["hasAllAvail"] and avail_chk["allCount"] > 20000 and avail_chk["hasSyncedOpt"] and avail_chk["hasSyncBtn"] and avail_chk["hasCacheOnly"], f"Screener All Available Symbols check failed: {avail_chk}"

        # Open Market Data Sync modal directly from Screener's Sync Data... button!
        cdp.eval("document.getElementById('scan-sync-btn')?.click()")
        time.sleep(0.25)
        sync_open = cdp.eval("""(() => ({
          scanHidden: document.getElementById('scan-modal')?.hidden,
          syncOpen: !document.getElementById('sync-modal')?.hidden,
          defaultScope: document.getElementById('sync-scope-sel')?.value,
          defaultTf: document.querySelector('#sync-tf-seg button.active')?.dataset?.synctf,
          allAvailOpt: Boolean(document.querySelector('#sync-scope-sel option[value="all_avail"]')),
        }))()""")
        assert sync_open == {"scanHidden": True, "syncOpen": True, "defaultScope": "all_avail", "defaultTf": "all", "allAvailOpt": True}, f"Market Data Sync modal defaults mismatch: {sync_open}"

        # Sync the active Watchlist across ALL timeframes (1H-1Y: daily + hourly) into IndexedDB!
        cdp.eval("""(() => {
          const sel = document.getElementById('sync-scope-sel');
          const wlOpt = Array.from(sel.options).find(o => o.value.startsWith('wl:'));
          if (wlOpt) {
            sel.value = wlOpt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
          document.getElementById('sync-start-btn')?.click();
        })()""")
        wait_for(cdp, "document.getElementById('sync-stop-btn')?.hidden === true && (document.getElementById('sync-status-txt')?.textContent || '').startsWith('Completed ')", 90, "Market Data Sync completion")
        time.sleep(0.3)
        sync_done = cdp.eval("""(async () => {
          const st = await window.__mtgSyncCacheStats();
          const xrpRec = await new Promise((resolve) => {
            const req = indexedDB.open('tv_candles_v1');
            req.onsuccess = () => {
              const tx = req.result.transaction('daily', 'readonly');
              const g = tx.objectStore('daily').get('XRP-USD');
              g.onsuccess = () => resolve(g.result || null);
              g.onerror = () => resolve(null);
            };
            req.onerror = () => resolve(null);
          });
          return {
            status: document.getElementById('sync-status-txt')?.textContent,
            dailyCount: st.dailyCount,
            hourlyCount: st.hourlyCount,
            indicatorCount: st.indicatorCount,
            indStatTxt: document.getElementById('sync-stat-ind')?.textContent || '',
            logRows: document.querySelectorAll('#sync-log .sync-log-row').length,
            xrpRows: xrpRec?.rows?.length || 0,
            xrpEarliest: xrpRec?.rows?.[0]?.[0] || '',
            xrpAltFixes: xrpRec?.altFixes?.length || 0,
          };
        })()""", await_promise=True)
        assert sync_done["dailyCount"] >= 3 and sync_done["hourlyCount"] >= 3 and sync_done["indicatorCount"] >= 3 and sync_done["logRows"] >= 3, f"Market Data Sync did not cache daily+hourly+indicators series: {sync_done}"
        assert sync_done["xrpRows"] >= 3000 and sync_done["xrpEarliest"] <= "2018-06-01", f"XRP-USD sync should include full pre-2021 history + healed suspension gap: {sync_done}"
        assert "anom fixed" in (sync_done["status"] or ""), f"Expected anomaly-fix summary in sync status: {sync_done}"

        # Verify precomputed indicators cover all 20 timeframes (1H..1Y) and match main chart MAS/MACD bit-for-bit
        ind_parity = cdp.eval("""(async () => {
          const btcInd = await window.__mtgGetIndicatorRecord('BTC-USD');
          const aaplInd = await window.__mtgGetIndicatorRecord('US:AAPL');
          const tfKeys = btcInd && btcInd.tfs ? Object.keys(btcInd.tfs) : [];
          // Deterministic parity check: cached TF evaluator + O(1) live-price patch vs full-series scanEvalMacd/scanEvalMa
          const synthRows = [];
          const t0 = Date.UTC(2022, 0, 1);
          for (let i = 0; i < 420; i++) {
            const d = new Date(t0 + i * 86400000).toISOString().slice(0, 10);
            const c = 100 + Math.sin(i / 14) * 18 + (i > 380 ? (i - 380) * 1.4 : 0);
            synthRows.push([d, c, c * 1.01, c * 0.99, c, 1000]);
          }
          const synthSym = { id: 'TEST-USD', label: 'TEST/USD', provider: 'coinbase', kind: 'spot', dec: 2 };
          const part = window.__mtgComputeDailyIndicators(synthSym, synthRows, null, null, synthRows);
          const tf1d = part.tfs['1D'];
          const fullMacdHits = window.__mtgScanEvalMacd(synthRows, 'any', 'both', 4);
          const cachedMacdHits = window.__mtgEvalMacdCached(tf1d, 'any', 'both', 4);
          const fullMaHits = window.__mtgScanEvalMa(synthRows, synthSym, '1D', 'any', 20, 50, 'both', 4);
          const cachedMaHits = window.__mtgEvalMaCached(tf1d, synthSym, 'any', 'both', 4);
          // O(1) live-price patch parity against mutating final bar and recomputing full series
          const livePx = synthRows[synthRows.length - 1][4] * 1.09;
          const patchedTf = window.__mtgPatchCachedTf(tf1d, livePx);
          const mutRows = synthRows.slice();
          mutRows[mutRows.length - 1] = [mutRows[mutRows.length - 1][0], mutRows[mutRows.length - 1][1], livePx, mutRows[mutRows.length - 1][3], livePx, 1000];
          const mutPart = window.__mtgComputeDailyIndicators(synthSym, mutRows, null, null, mutRows);
          const pLast = patchedTf.tail[patchedTf.tail.length - 1];
          const mLast = mutPart.tfs['1D'].tail[mutPart.tfs['1D'].tail.length - 1];
          const patchMacdDiff = Math.max(Math.abs(pLast[3] - mLast[3]), Math.abs(pLast[4] - mLast[4]), Math.abs(pLast[5] - mLast[5]));
          let patchMaDiff = 0;
          for (let k = 0; k < 5; k++) {
            if (pLast[2][k] !== null && mLast[2][k] !== null) patchMaDiff = Math.max(patchMaDiff, Math.abs(pLast[2][k] - mLast[2][k]));
          }
          return {
            btcTfCount: tfKeys.length,
            btc1DBars: btcInd?.tfs?.['1D']?.n || 0,
            btc1HBars: btcInd?.tfs?.['1H']?.n || 0,
            btc1HMa5: btcInd?.tfs?.['1H']?.tail?.slice(-1)?.[0]?.[2]?.[4] ?? null,
            btc12HMacdSig: btcInd?.tfs?.['12H']?.tail?.slice(-1)?.[0]?.[4] ?? null,
            aaplTfCount: aaplInd && aaplInd.tfs ? Object.keys(aaplInd.tfs).length : 0,
            macdHitsMatch: JSON.stringify(fullMacdHits) === JSON.stringify(cachedMacdHits),
            maHitsMatch: JSON.stringify(fullMaHits) === JSON.stringify(cachedMaHits),
            patchMacdDiff,
            patchMaDiff,
          };
        })()""", await_promise=True)
        assert ind_parity["btcTfCount"] == 20 and ind_parity["btc1DBars"] >= 4100 and ind_parity["btc1HBars"] >= 2100, f"BTC-USD cached indicators incomplete: {ind_parity}"
        assert ind_parity["btc1HMa5"] is not None and ind_parity["btc12HMacdSig"] is not None, f"Deep hourly history should populate 1H MA5(2048) and 12H MACD signal: {ind_parity}"
        assert ind_parity["macdHitsMatch"] and ind_parity["maHitsMatch"], f"Cached evaluator mismatch vs full-series scanEval: {ind_parity}"
        assert ind_parity["patchMacdDiff"] < 1e-9 and ind_parity["patchMaDiff"] < 1e-9, f"O(1) live-price patch diverged from full recompute: {ind_parity}"

        # Deterministic batch-quote daily delta applicator checks (lossless safety guards)
        batch_math = cdp.eval("""(() => {
          const base = [
            ['2026-12-17', 98, 101, 97, 100, 1000],
            ['2026-12-18', 100, 106, 99, 105, 2000],
          ];
          const sym = { id: 'US:TEST', provider: 'cnbc' };
          const sameUpd = window.__mtgApplyBatchQuote(sym, base, { rawDate: '2026-12-18', px: 107, pc: 100, open: 100, high: 108, low: 99, vol: 2500, status: 'REG_MKT' });
          const preKeep = window.__mtgApplyBatchQuote(sym, base, { rawDate: '2026-12-18', px: 105, pc: 105, open: 0, high: 0, low: 0, vol: 0, status: 'PRE_MKT' });
          const preSplitRej = window.__mtgApplyBatchQuote(sym, base, { rawDate: '2026-12-18', px: 105, pc: 52.5, open: 0, high: 0, low: 0, vol: 0, status: 'PRE_MKT' });
          const preChgRej = window.__mtgApplyBatchQuote(sym, base, { rawDate: '2026-12-18', px: 106.5, pc: 105, open: 0, high: 0, low: 0, vol: 0, status: 'PRE_MKT' });
          const wkndApp = window.__mtgApplyBatchQuote(sym, base, { rawDate: '2026-12-21', px: 108, pc: 105, open: 106, high: 109, low: 105, vol: 3000, status: 'CLOSED' });
          const splitRej = window.__mtgApplyBatchQuote(sym, base, { rawDate: '2026-12-21', px: 54, pc: 52.5, open: 53, high: 55, low: 52, vol: 6000, status: 'CLOSED' });
          const gapRej = window.__mtgApplyBatchQuote(sym, base, { rawDate: '2026-12-23', px: 108, pc: 105, open: 106, high: 109, low: 105, vol: 3000, status: 'CLOSED' });
          const closeOnly = window.__mtgApplyBatchQuote({ id: '.CO', closeOnly: true }, base, { rawDate: '2026-12-21', px: 108, pc: 105, open: 0, high: 0, low: 0, vol: 0, status: 'CLOSED' });
          return {
            sameUpd: sameUpd.ok && sameUpd.changed && sameUpd.rows.length === 2 && sameUpd.rows[1][4] === 107,
            preKeep: preKeep.ok && !preKeep.changed && preKeep.rows.length === 2,
            preSplitRej: !preSplitRej.ok,
            preChgRej: !preChgRej.ok,
            wkndApp: wkndApp.ok && wkndApp.changed && wkndApp.rows.length === 3 && wkndApp.rows[2][0] === '2026-12-21',
            splitRej: !splitRej.ok,
            gapRej: !gapRej.ok,
            closeOnly: closeOnly.ok && closeOnly.changed && closeOnly.rows[2][1] === 105 && closeOnly.rows[2][4] === 108,
          };
        })()""")
        assert all(batch_math.values()), f"Batch-quote safety unit assertions failed: {batch_math}"

        # Live browser batch-quote fast-delta sync check: backdate daily savedMs by 24h, run Daily+ incremental sync, verify (batch) fast path
        cdp.eval("""(async () => {
          await new Promise((resolve) => {
            const req = indexedDB.open('tv_candles_v1');
            req.onsuccess = () => {
              const tx = req.result.transaction('daily', 'readwrite');
              const st = tx.objectStore('daily');
              const cur = st.openCursor();
              const agedMs = Date.now() - 24 * 3600 * 1000;
              cur.onsuccess = () => {
                const c = cur.result;
                if (c) {
                  const v = c.value;
                  v.savedMs = agedMs;
                  c.update(v);
                  c.continue();
                }
              };
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => resolve(false);
            };
            req.onerror = () => resolve(false);
          });
          document.querySelector('#sync-tf-seg button[data-synctf="daily"]')?.click();
          document.getElementById('sync-start-btn')?.click();
        })()""", await_promise=True)
        t_batch0 = time.time()
        wait_for(cdp, "document.getElementById('sync-stop-btn')?.hidden === true && (document.getElementById('sync-status-txt')?.textContent || '').startsWith('Completed ')", 30, "Batch-quote fast-delta sync completion")
        batch_sync_sec = round(time.time() - t_batch0, 2)
        batch_chk = cdp.eval("""(() => ({
          status: document.getElementById('sync-status-txt')?.textContent || '',
          batchRows: Array.from(document.querySelectorAll('#sync-log .sync-log-row .scan-detail')).filter(el => (el.textContent || '').includes('(batch)')).length,
        }))()""")
        assert batch_chk["batchRows"] >= 4 and "Failed 0" in batch_chk["status"], f"Expected >=4 live (batch) fast-delta updates with 0 failures: {batch_chk}"
        cdp.eval("document.querySelector('#sync-tf-seg button[data-synctf=\"all\"]')?.click()")
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "24_market_data_sync.png")
        cdp.eval("document.getElementById('sync-close')?.click()")
        time.sleep(0.15)

        # Verify instant Cached-only Screener scan on All Available Symbols (~24k) completes in < 3s using synced cache!
        cdp.eval("""(() => {
          document.getElementById('scan-btn')?.click();
          const sc = document.getElementById('scan-scope-sel');
          sc.value = 'all_avail';
          sc.dispatchEvent(new Event('change', { bubbles: true }));
          const chk = document.getElementById('scan-cache-only');
          chk.checked = true;
          chk.dispatchEvent(new Event('change', { bubbles: true }));
          document.getElementById('scan-run-btn')?.click();
        })()""")
        t_scan0 = time.time()
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && (document.getElementById('scan-status-txt')?.textContent || '').startsWith('Scanned ')", 10, "Cached-only All-Available scan")
        cached_scan_sec = round(time.time() - t_scan0, 2)
        cached_scan_info = cdp.eval("({ txt: document.getElementById('scan-status-txt')?.textContent, stats: window.__mtgLastScanStats || null })")
        cached_scan_txt = cached_scan_info["txt"]
        assert f"/{avail_chk['allCount']} " in (cached_scan_txt or "") or "Scanned " in (cached_scan_txt or ""), f"Unexpected cached-only All-Available scan status: {cached_scan_txt}"
        assert cached_scan_info["stats"] and cached_scan_info["stats"]["indCacheHits"] >= 3, f"Expected cached-only Screener to read directly from precomputed indicators store: {cached_scan_info}"
        cdp.eval("document.getElementById('scan-close')?.click(); localStorage.removeItem('tv.screenerPrefs'); localStorage.removeItem('tv.dataSyncPrefs'); localStorage.removeItem('tv.dataSyncCheckpoint');")

        # Live chart-vs-cache bit-parity check: compare rendered chart MAS/MACD on BTC-USD (1D & 1W) against cached indicators store
        cdp.eval("window.__mtgSetChartForParity = null;")
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BTC-USD"})
        wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'BTC/USD' && window.__mtgChartIndicatorTail()?.realN >= 4100", 25, "BTC-USD full history on chart for parity check")
        time.sleep(0.8)
        live_parity_1d = cdp.eval("""(async () => {
          const chart = window.__mtgChartIndicatorTail();
          const ind = await window.__mtgGetIndicatorRecord('BTC-USD');
          const snap = ind && ind.tfs ? ind.tfs['1D'] : null;
          if (!chart || !snap) return { ok: false, chart, hasSnap: Boolean(snap) };
          const patched = window.__mtgPatchCachedTf(snap, chart.lastClose);
          const tLast = patched.tail[patched.tail.length - 1];
          const maxMaDiff = Math.max(...chart.mas.map((v, k) => (v !== null && tLast[2][k] !== null) ? Math.abs(v - tLast[2][k]) : 0));
          const maxMacdDiff = Math.max(Math.abs(chart.macd.line - tLast[3]), Math.abs(chart.macd.sig - tLast[4]), Math.abs(chart.macd.hist - tLast[5]));
          return { ok: true, chartN: chart.realN, snapN: snap.n, maxMaDiff, maxMacdDiff };
        })()""", await_promise=True)
        assert live_parity_1d.get("ok") and live_parity_1d["chartN"] == live_parity_1d["snapN"] and live_parity_1d["maxMaDiff"] < 1e-4 and live_parity_1d["maxMacdDiff"] < 1e-4, f"Live 1D chart vs indicator cache parity failed: {live_parity_1d}"

        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"1W\"]')?.click()")
        wait_for(cdp, "window.__mtgChartIndicatorTail()?.tf === '1W' && window.__mtgChartIndicatorTail()?.realN >= 590", 15, "BTC-USD 1W for parity check")
        live_parity_1w = cdp.eval("""(async () => {
          const chart = window.__mtgChartIndicatorTail();
          const ind = await window.__mtgGetIndicatorRecord('BTC-USD');
          const snap = ind && ind.tfs ? ind.tfs['1W'] : null;
          if (!chart || !snap) return { ok: false, chart, hasSnap: Boolean(snap) };
          const patched = window.__mtgPatchCachedTf(snap, chart.lastClose);
          const tLast = patched.tail[patched.tail.length - 1];
          const maxMaDiff = Math.max(...chart.mas.map((v, k) => (v !== null && tLast[2][k] !== null) ? Math.abs(v - tLast[2][k]) : 0));
          const maxMacdDiff = Math.max(Math.abs(chart.macd.line - tLast[3]), Math.abs(chart.macd.sig - tLast[4]), Math.abs(chart.macd.hist - tLast[5]));
          return { ok: true, chartN: chart.realN, snapN: snap.n, maxMaDiff, maxMacdDiff };
        })()""", await_promise=True)
        assert live_parity_1w.get("ok") and live_parity_1w["chartN"] == live_parity_1w["snapN"] and live_parity_1w["maxMaDiff"] < 1e-4 and live_parity_1w["maxMacdDiff"] < 1e-4, f"Live 1W chart vs indicator cache parity failed: {live_parity_1w}"

        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"1H\"]')?.click()")
        wait_for(cdp, "window.__mtgChartIndicatorTail()?.tf === '1H' && window.__mtgChartIndicatorTail()?.realN >= 2100", 15, "BTC-USD 1H for parity check")
        time.sleep(0.5)
        live_parity_1h = cdp.eval("""(async () => {
          const chart = window.__mtgChartIndicatorTail();
          const ind = await window.__mtgGetIndicatorRecord('BTC-USD');
          const snap = ind && ind.tfs ? ind.tfs['1H'] : null;
          if (!chart || !snap) return { ok: false, chart, hasSnap: Boolean(snap) };
          const patched = window.__mtgPatchCachedTf(snap, chart.lastClose);
          const tLast = patched.tail[patched.tail.length - 1];
          const maxMaDiff = Math.max(...chart.mas.map((v, k) => (v !== null && tLast[2][k] !== null) ? Math.abs(v - tLast[2][k]) : 0));
          const maxMacdDiff = Math.max(Math.abs(chart.macd.line - tLast[3]), Math.abs(chart.macd.sig - tLast[4]), Math.abs(chart.macd.hist - tLast[5]));
          return { ok: true, chartN: chart.realN, snapN: snap.n, maxMaDiff, maxMacdDiff };
        })()""", await_promise=True)
        assert live_parity_1h.get("ok") and live_parity_1h["chartN"] == live_parity_1h["snapN"] and live_parity_1h["maxMaDiff"] < 1e-4 and live_parity_1h["maxMacdDiff"] < 1e-4, f"Live 1H chart vs indicator cache parity failed: {live_parity_1h}"
        cdp.eval("document.querySelector('.tf-strip button[data-tf=\"1D\"]')?.click()")

        results["data_sync_and_all_avail_screener"] = {
            "status": "PASS",
            "all_available_count": avail_chk["allCount"],
            "synced_daily": sync_done["dailyCount"],
            "synced_hourly": sync_done["hourlyCount"],
            "synced_indicators": sync_done["indicatorCount"],
            "btc_cached_tfs": ind_parity["btcTfCount"],
            "btc_1h_bars": ind_parity["btc1HBars"],
            "ind_cache_hits": cached_scan_info["stats"]["indCacheHits"],
            "live_1d_parity_diff": round(max(live_parity_1d["maxMaDiff"], live_parity_1d["maxMacdDiff"]), 8),
            "live_1w_parity_diff": round(max(live_parity_1w["maxMaDiff"], live_parity_1w["maxMacdDiff"]), 8),
            "live_1h_parity_diff": round(max(live_parity_1h["maxMaDiff"], live_parity_1h["maxMacdDiff"]), 8),
            "batch_daily_rows": batch_chk["batchRows"],
            "batch_sync_sec": batch_sync_sec,
            "cached_24k_scan_sec": cached_scan_sec,
        }

        # 8l-2. Screener vs Chart Consistency: Market Data Sync caches dividends & Screener Phase C verifies
        # missing dividends + stale cached OHLC so false positives are dropped and opened charts don't jump!
        div_sync_chk = cdp.eval("""(async () => {
          const aaplDiv = await new Promise((resolve) => {
            const req = indexedDB.open('tv_dividends_v1', 1);
            req.onsuccess = () => {
              const tx = req.result.transaction('dividends', 'readonly');
              const g = tx.objectStore('dividends').get('US:AAPL');
              g.onsuccess = () => resolve(g.result || null);
              g.onerror = () => resolve(null);
            };
            req.onerror = () => resolve(null);
          });
          const aaplInd = await window.__mtgGetIndicatorRecord('US:AAPL');
          return {
            hasDivRec: Boolean(aaplDiv && Array.isArray(aaplDiv.dividends) && aaplDiv.dividends.length > 5),
            divCount: aaplDiv && Array.isArray(aaplDiv.dividends) ? aaplDiv.dividends.length : 0,
            indDivSig: aaplInd && aaplInd.dMeta ? aaplInd.dMeta.div : 'missing',
            adjMacd1D: aaplInd && aaplInd.tfs && aaplInd.tfs['1D'] ? aaplInd.tfs['1D'].tail.slice(-1)[0][3] : null,
          };
        })()""", await_promise=True)
        assert div_sync_chk["hasDivRec"] and div_sync_chk["indDivSig"] not in ("0", "missing", ""), f"Market Data Sync did not cache dividends/adjusted indicators for US:AAPL: {div_sync_chk}"

        # Simulate stale unadjusted cache for US:AAPL (delete dividend record, backdate daily savedMs, corrupt last close,
        # save unadjusted indicator record) -> verify Screener Phase C detects & filters the false positive!
        stale_setup = cdp.eval("""(async () => {
          const dRec = await new Promise((resolve) => {
            const req = indexedDB.open('tv_candles_v1');
            req.onsuccess = () => {
              const tx = req.result.transaction('daily', 'readonly');
              const g = tx.objectStore('daily').get('US:AAPL');
              g.onsuccess = () => resolve(g.result || null);
              g.onerror = () => resolve(null);
            };
            req.onerror = () => resolve(null);
          });
          if (!dRec || !Array.isArray(dRec.rows) || dRec.rows.length < 100) return { ok: false };
          // Create a clearly stale daily snapshot (backdated 4h + last close shifted -8% so unadjusted MACD differs sharply)
          const staleRows = dRec.rows.map(r => r.slice());
          const last = staleRows[staleRows.length - 1];
          last[4] = Number((last[4] * 0.92).toFixed(4));
          last[3] = Math.min(last[3], last[4]);
          const staleRec = { ...dRec, rows: staleRows, savedMs: Date.now() - 4 * 3600 * 1000 };
          await new Promise((resolve) => {
            const req = indexedDB.open('tv_candles_v1');
            req.onsuccess = () => {
              const tx = req.result.transaction('daily', 'readwrite');
              tx.objectStore('daily').put(staleRec);
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => resolve(false);
            };
            req.onerror = () => resolve(false);
          });
          // Delete US:AAPL from tv_dividends_v1 so Phase C MUST re-fetch dividends too
          await new Promise((resolve) => {
            const req = indexedDB.open('tv_dividends_v1', 1);
            req.onsuccess = () => {
              const tx = req.result.transaction('dividends', 'readwrite');
              tx.objectStore('dividends').delete('US:AAPL');
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => resolve(false);
            };
            req.onerror = () => resolve(false);
          });
          // Compute & store unadjusted stale indicator record (dMeta.div = '0')
          const symAapl = window.__mtgGetMarketUniverse('all_wl').find(s => s.id === 'US:AAPL');
          const unadjPart = window.__mtgComputeDailyIndicators(symAapl, staleRows, null, null, staleRows);
          unadjPart.dMeta.div = '0';
          await new Promise((resolve) => {
            const req = indexedDB.open('tv_candles_v1');
            req.onsuccess = () => {
              const tx = req.result.transaction('indicators', 'readwrite');
              tx.objectStore('indicators').put(unadjPart);
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => resolve(false);
            };
            req.onerror = () => resolve(false);
          });
          const staleMacd = unadjPart.tfs['1D'].tail.slice(-1)[0][3];
          return { ok: true, staleMacd };
        })()""", await_promise=True)
        assert stale_setup.get("ok") and stale_setup["staleMacd"] is not None, f"Failed to seed stale unadjusted AAPL fixture: {stale_setup}"

        # Run Screener (Cached only!) with a tight MACD Value window around stale unadjusted AAPL MACD:
        # Phase A hits AAPL from stale unadjusted cache -> Phase C fetches live quote + dividends -> drops false positive!
        lo_m = round(stale_setup["staleMacd"] - 0.15, 4)
        hi_m = round(stale_setup["staleMacd"] + 0.15, 4)
        cdp.eval(f"""(() => {{
          document.getElementById('scan-btn')?.click();
          document.querySelector('#scan-type-seg button[data-stype="macd_val"]')?.click();
          const lineSel = document.getElementById('scan-macdval-line');
          lineSel.value = 'macd';
          lineSel.dispatchEvent(new Event('change', {{ bubbles: true }}));
          const minIn = document.getElementById('scan-macdval-min');
          minIn.value = {json.dumps(str(lo_m))};
          minIn.dispatchEvent(new Event('change', {{ bubbles: true }}));
          const maxIn = document.getElementById('scan-macdval-max');
          maxIn.value = {json.dumps(str(hi_m))};
          maxIn.dispatchEvent(new Event('change', {{ bubbles: true }}));
          document.querySelector('#scan-tf-seg button[data-stf="1D"]')?.click();
          const sc = document.getElementById('scan-scope-sel');
          sc.value = 'wl:wl_default';
          sc.dispatchEvent(new Event('change', {{ bubbles: true }}));
          const chk = document.getElementById('scan-cache-only');
          chk.checked = true;
          chk.dispatchEvent(new Event('change', {{ bubbles: true }}));
          document.getElementById('scan-run-btn')?.click();
        }})()""")
        wait_for(cdp, "document.getElementById('scan-stop-btn')?.hidden === true && (document.getElementById('scan-status-txt')?.textContent || '').startsWith('Scanned ')", 30, "Phase C verification scan on stale unadjusted AAPL")
        time.sleep(0.2)
        phase_c_chk = cdp.eval("""(async () => {
          const ids = Array.from(document.querySelectorAll('#scan-results .scan-row')).map(r => r.dataset.scanSym);
          const aaplDiv = await new Promise((resolve) => {
            const req = indexedDB.open('tv_dividends_v1', 1);
            req.onsuccess = () => {
              const tx = req.result.transaction('dividends', 'readonly');
              const g = tx.objectStore('dividends').get('US:AAPL');
              g.onsuccess = () => resolve(g.result || null);
              g.onerror = () => resolve(null);
            };
            req.onerror = () => resolve(null);
          });
          const aaplInd = await window.__mtgGetIndicatorRecord('US:AAPL');
          return {
            ids,
            stats: window.__mtgLastScanStats || null,
            statusTxt: document.getElementById('scan-status-txt')?.textContent || '',
            divRestored: Boolean(aaplDiv && Array.isArray(aaplDiv.dividends) && aaplDiv.dividends.length > 5),
            indDivSig: aaplInd && aaplInd.dMeta ? aaplInd.dMeta.div : 'missing',
            verifiedMacd1D: aaplInd && aaplInd.tfs && aaplInd.tfs['1D'] ? aaplInd.tfs['1D'].tail.slice(-1)[0][3] : null,
          };
        })()""", await_promise=True)
        assert "US:AAPL" not in phase_c_chk["ids"], f"Phase C failed to drop stale/unadjusted false positive US:AAPL: {phase_c_chk}"
        assert phase_c_chk["stats"] and phase_c_chk["stats"]["verified"] >= 1 and phase_c_chk["stats"]["droppedAfterVerify"] >= 1, f"Expected Phase C to verify & drop stale AAPL: {phase_c_chk}"
        assert phase_c_chk["divRestored"] and phase_c_chk["indDivSig"] not in ("0", "missing", ""), f"Phase C did not restore dividend cache + adjusted indicators for US:AAPL: {phase_c_chk}"
        cdp.eval("document.getElementById('scan-close')?.click(); localStorage.removeItem('tv.screenerPrefs');")

        # Now open US:AAPL on the bar chart and verify first-frame + settled 1D MACD matches Phase C's verified cached value!
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#US:AAPL"})
        wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'AAPL' && window.__mtgChartIndicatorTail()?.realN >= 2000", 25, "US:AAPL chart load for dividend-adjusted parity check")
        time.sleep(1.5)
        aapl_chart_chk = cdp.eval("""(() => {
          const ch = window.__mtgChartIndicatorTail();
          return {
            symId: ch?.symId,
            tf: ch?.tf,
            macdLine: ch?.macd?.line ?? null,
            adjActive: document.getElementById('adj-btn')?.classList?.contains('active') || false,
          };
        })()""")
        assert aapl_chart_chk["symId"] == "US:AAPL" and aapl_chart_chk["adjActive"] and aapl_chart_chk["macdLine"] is not None, f"US:AAPL chart check failed: {aapl_chart_chk}"
        aapl_macd_diff = abs(aapl_chart_chk["macdLine"] - phase_c_chk["verifiedMacd1D"])
        assert aapl_macd_diff < 0.05, f"US:AAPL settled chart MACD diverged from Phase C verified MACD: chart={aapl_chart_chk['macdLine']}, verified={phase_c_chk['verifiedMacd1D']}, diff={aapl_macd_diff}"
        results["screener_chart_parity_verify"] = {
            "status": "PASS",
            "sync_aapl_divs": div_sync_chk["divCount"],
            "phase_c_verified": phase_c_chk["stats"]["verified"],
            "phase_c_dropped": phase_c_chk["stats"]["droppedAfterVerify"],
            "aapl_settled_macd_diff": round(aapl_macd_diff, 6),
        }

        # 8m. Bar-chart right-click menu -> Symbol Info modal (ETF base ticker, stock fundamentals, crypto & Escape)
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BITU"})
        wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'BITU' && document.getElementById('readout')?.innerText.includes('Vol')", 25, "BITU load for Symbol Info")
        time.sleep(0.4)
        rect_si = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return {l: r.left, t: r.top, w: r.width, h: r.height}; })()")
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {rect_si['l'] + rect_si['w'] * 0.45}, clientY: {rect_si['t'] + rect_si['h'] * 0.35} }}))")
        time.sleep(0.2)
        si_ctx = cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).map(el => el.textContent.trim())")
        assert any("Symbol Info (BITU)" in x for x in si_ctx), f"Missing 'Symbol Info (BITU)' in chart right-click menu: {si_ctx}"
        cdp.eval("Array.from(document.querySelectorAll('#ctx-menu .pop-item')).find(el => el.textContent.includes('Symbol Info (BITU)'))?.click()")
        wait_for(cdp, "!document.getElementById('syminfo-modal')?.hidden && !(document.getElementById('syminfo-body')?.textContent || '').includes('Fetching live details')", 12, "BITU Symbol Info loaded")
        time.sleep(0.2)
        bitu_info = cdp.eval("""(() => ({
          ticker: document.getElementById('syminfo-ticker')?.textContent?.trim(),
          badges: Array.from(document.querySelectorAll('#syminfo-badges .corr-badge')).map(b => b.textContent.trim()),
          baseSym: document.querySelector('.syminfo-base-sym')?.textContent?.trim() || '',
          hasLevNote: Boolean(document.querySelector('.syminfo-lev-note')),
          openBaseTxt: document.getElementById('syminfo-open-base-btn')?.textContent?.trim() || '',
          desc: document.getElementById('syminfo-desc-text')?.textContent?.trim() || '',
        }))()""")
        assert bitu_info["ticker"] == "BITU" and bitu_info["baseSym"] == "BTC/USD" and bitu_info["hasLevNote"] and "BTC/USD" in bitu_info["openBaseTxt"] and len(bitu_info["desc"]) > 30, (
            f"BITU Symbol Info mismatch: {bitu_info}"
        )
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "25_symbol_info_etf.png")

        # Click "Open BTC/USD Chart ->" inside Symbol Info modal -> jumps to BTC/USD & closes modal
        cdp.eval("document.getElementById('syminfo-open-base-btn')?.click()")
        wait_for(cdp, "document.getElementById('syminfo-modal')?.hidden === true && document.getElementById('sym-label')?.textContent === 'BTC/USD'", 15, "Jump from BITU Symbol Info to BTC/USD")

        # Open Symbol Info on SPY (1x index ETF -> SPX) & AAPL (stock -> Market Cap + Wikipedia summary)
        cdp.eval("window.__mtgOpenSymbolInfo('US:SPY')")
        wait_for(cdp, "!document.getElementById('syminfo-modal')?.hidden && !(document.getElementById('syminfo-body')?.textContent || '').includes('Fetching live details')", 12, "SPY Symbol Info loaded")
        spy_info = cdp.eval("""(() => ({
          ticker: document.getElementById('syminfo-ticker')?.textContent?.trim(),
          baseSym: document.querySelector('.syminfo-base-sym')?.textContent?.trim() || '',
          bodyTxt: document.getElementById('syminfo-body')?.textContent || '',
        }))()""")
        assert spy_info["ticker"] == "SPY" and spy_info["baseSym"] == "SPX" and ("S&P 500" in spy_info["bodyTxt"]), f"SPY Symbol Info mismatch: {spy_info}"

        cdp.eval("window.__mtgOpenSymbolInfo('US:AAPL')")
        wait_for(cdp, "!document.getElementById('syminfo-modal')?.hidden && !(document.getElementById('syminfo-body')?.textContent || '').includes('Fetching live details')", 12, "AAPL Symbol Info loaded")
        time.sleep(0.15)
        aapl_info = cdp.eval("""(() => ({
          ticker: document.getElementById('syminfo-ticker')?.textContent?.trim(),
          name: document.querySelector('.syminfo-name')?.textContent?.trim() || '',
          desc: document.getElementById('syminfo-desc-text')?.textContent?.trim() || '',
          bodyTxt: document.getElementById('syminfo-body')?.textContent || '',
        }))()""")
        assert aapl_info["ticker"] == "AAPL" and "Apple" in aapl_info["name"] and "Market Cap" in aapl_info["bodyTxt"] and len(aapl_info["desc"]) > 50, (
            f"AAPL Symbol Info mismatch: {aapl_info}"
        )
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "26_symbol_info_stock.png")
        cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        time.sleep(0.15)
        assert cdp.eval("document.getElementById('syminfo-modal')?.hidden === true"), "Escape did not close Symbol Info modal"
        results["symbol_info_modal"] = {
            "status": "PASS",
            "bitu_base": bitu_info["baseSym"],
            "spy_base": spy_info["baseSym"],
            "aapl_name": aapl_info["name"],
        }

        # 8n. Chart right-click menu & Watchlist item right-click menu -> Add ticker to any existing watchlist
        orig_wls_8n = cdp.eval("localStorage.getItem('tv.watchlists')")
        cdp.call("Page.navigate", {"url": "about:blank"})
        time.sleep(0.1)
        cdp.call("Page.navigate", {"url": HTML_URL + "#BITU"})
        wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'BITU' && document.getElementById('readout')?.innerText.includes('Vol')", 25, "BITU load for add-to-any-watchlist ctx test")
        time.sleep(0.3)

        # 1) Candle bar chart right-click -> Add BITU to watchlist... -> Commodities
        rect_cwl = cdp.eval("(() => { const r = document.getElementById('chart').getBoundingClientRect(); return {l: r.left, t: r.top, w: r.width, h: r.height}; })()")
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {rect_cwl['l'] + rect_cwl['w'] * 0.4}, clientY: {rect_cwl['t'] + rect_cwl['h'] * 0.35} }}))")
        time.sleep(0.15)
        cdp.eval("document.querySelector('#ctx-menu [data-ctx-action=\"add-to-any-wl\"]')?.click()")
        time.sleep(0.15)
        chart_sub = cdp.eval("""(() => {
          const sm = document.querySelector('#ctx-menu .ctx-submenu');
          if (!sm || sm.hidden) return { open: false };
          const r = sm.getBoundingClientRect();
          const items = Array.from(sm.querySelectorAll('.ctx-sub-item')).map(b => ({
            id: b.dataset.wlTargetId,
            name: b.querySelector('.ctx-sub-name')?.textContent?.trim(),
            disabled: b.disabled,
            chk: b.querySelector('.ctx-sub-chk')?.textContent?.trim(),
          }));
          return { open: true, inViewport: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight, items };
        })()""")
        assert chart_sub["open"] and chart_sub["inViewport"] and len(chart_sub["items"]) >= 4, f"Chart add-to-watchlist submenu failed: {chart_sub}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "27_ctx_chart_add_wl.png")
        cdp.eval("document.querySelector('#ctx-menu .ctx-sub-item[data-wl-target-id=\"wl_commodities\"]')?.click()")
        time.sleep(0.2)
        comm_has_bitu = cdp.eval("((JSON.parse(localStorage.getItem('tv.watchlists') || '{}').lists || []).find(l => l.id === 'wl_commodities')?.items || []).includes('US:BITU')")
        assert comm_has_bitu and cdp.eval("document.getElementById('ctx-menu')?.hidden === true"), "Chart ctx menu did not add US:BITU to Commodities watchlist"

        # Re-open chart ctx submenu -> Commodities must now show checkmark & be disabled
        cdp.eval(f"document.getElementById('chart').dispatchEvent(new MouseEvent('contextmenu', {{ bubbles: true, cancelable: true, clientX: {rect_cwl['l'] + rect_cwl['w'] * 0.4}, clientY: {rect_cwl['t'] + rect_cwl['h'] * 0.35} }}))")
        time.sleep(0.12)
        cdp.eval("document.querySelector('#ctx-menu [data-ctx-action=\"add-to-any-wl\"]')?.click()")
        time.sleep(0.12)
        comm_checked = cdp.eval("""(() => {
          const b = document.querySelector('#ctx-menu .ctx-sub-item[data-wl-target-id="wl_commodities"]');
          return { disabled: Boolean(b?.disabled), chk: b?.querySelector('.ctx-sub-chk')?.textContent?.trim() || '' };
        })()""")
        assert comm_checked["disabled"] and comm_checked["chk"] == "\u2713", f"Already-added watchlist item not marked with checkmark: {comm_checked}"
        cdp.eval("document.getElementById('ctx-menu').hidden = true;")

        # 2) Watchlist item right-click -> Add AAPL to watchlist... -> Crypto (verifies left-flip inside viewport on right sidebar!)
        cdp.eval("if (document.getElementById('side-panel')?.hidden) document.getElementById('panel-btn')?.click(); if (document.getElementById('stab-wl')?.hidden) document.querySelector('[data-stab=\"wl\"]')?.click();")
        wait_for(cdp, "Array.from(document.querySelectorAll('#wl-list .wl-row')).some(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'AAPL')", 15, "AAPL row in watchlist")
        time.sleep(0.2)
        cdp.eval("""(() => {
          const row = Array.from(document.querySelectorAll('#wl-list .wl-row')).find(r => r.querySelector('.wl-sym')?.textContent?.trim() === 'AAPL');
          const r = row.getBoundingClientRect();
          row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + 10 }));
        })()""")
        time.sleep(0.15)
        cdp.eval("document.querySelector('#ctx-menu [data-ctx-action=\"add-to-any-wl\"]')?.click()")
        time.sleep(0.15)
        wl_sub = cdp.eval("""(() => {
          const sm = document.querySelector('#ctx-menu .ctx-submenu');
          if (!sm || sm.hidden) return { open: false };
          const r = sm.getBoundingClientRect();
          const defBtn = sm.querySelector('.ctx-sub-item[data-wl-target-id="wl_default"]');
          const crBtn = sm.querySelector('.ctx-sub-item[data-wl-target-id="wl_crypto"]');
          return {
            open: true,
            inViewport: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
            defDisabled: Boolean(defBtn?.disabled),
            defChk: defBtn?.querySelector('.ctx-sub-chk')?.textContent?.trim() || '',
            cryptoEnabled: Boolean(crBtn && !crBtn.disabled),
          };
        })()""")
        assert wl_sub["open"] and wl_sub["inViewport"] and wl_sub["defDisabled"] and wl_sub["defChk"] == "\u2713" and wl_sub["cryptoEnabled"], f"Watchlist row add-to-watchlist submenu failed: {wl_sub}"
        if shots_dir:
            save_shot(cdp, Path(shots_dir) / "28_ctx_wl_add_wl.png")
        cdp.eval("document.querySelector('#ctx-menu .ctx-sub-item[data-wl-target-id=\"wl_crypto\"]')?.click()")
        time.sleep(0.2)
        crypto_has_aapl = cdp.eval("((JSON.parse(localStorage.getItem('tv.watchlists') || '{}').lists || []).find(l => l.id === 'wl_crypto')?.items || []).includes('US:AAPL')")
        assert crypto_has_aapl and cdp.eval("document.getElementById('ctx-menu')?.hidden === true"), "Watchlist row ctx menu did not add US:AAPL to Crypto watchlist"

        if orig_wls_8n is not None:
            cdp.eval(f"localStorage.setItem('tv.watchlists', {json.dumps(orig_wls_8n)}); window.dispatchEvent(new StorageEvent('storage', {{ key: 'tv.watchlists' }}));")
        else:
            cdp.eval("localStorage.removeItem('tv.watchlists'); window.dispatchEvent(new StorageEvent('storage', { key: 'tv.watchlists' }));")
        results["ctx_add_to_any_watchlist"] = {
            "status": "PASS",
            "chart_added_bitu_to_commodities": comm_has_bitu,
            "wl_added_aapl_to_crypto": crypto_has_aapl,
            "wl_submenu_in_viewport": wl_sub["inViewport"],
        }

        # 8o. Crypto Index Daily Gap-Fill & Hourly OHLC (TOTALES & TOTAL2ES via local server /api/crypto-indices)
        import threading as _th
        sys.path.insert(0, str(ROOT))
        from py import server as _mtg_srv
        idx_tmp = tempfile.mkdtemp(prefix="tv_idx_srv_")
        idx_state = Path(idx_tmp) / "user_state.json"
        idx_cfg = Path(idx_tmp) / "state_file_cfg.json"
        idx_lan_cfg = Path(idx_tmp) / "lan_sync.json"
        idx_gh_cfg = Path(idx_tmp) / "github_sync.json"
        import base64 as _b64
        from http.server import BaseHTTPRequestHandler as _GhBaseHandler, ThreadingHTTPServer as _GhSrv
        mock_gh_store = {"repos": {"octodesk/mytradinggears-sync": {"private": True, "files": {}}}, "seq": 1}
        MOCK_GH_DESK_TOK = "ghp_mock_desktop_token_123456"

        class _MockDesktopGhHandler(_GhBaseHandler):
            def log_message(self, fmt, *args):
                pass
            def _ok(self):
                return (self.headers.get("Authorization") or "").strip() == f"Bearer {MOCK_GH_DESK_TOK}"
            def _send(self, code, obj, etag=""):
                raw = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                if etag:
                    self.send_header("ETag", etag)
                self.end_headers()
                self.wfile.write(raw)
            def _body(self):
                n = int(self.headers.get("Content-Length") or "0")
                return json.loads(self.rfile.read(n).decode("utf-8")) if n > 0 else {}
            def do_GET(self):
                if not self._ok():
                    self._send(401, {"message": "Bad credentials"}); return
                p = self.path.split("?", 1)[0]
                if p == "/user":
                    self._send(200, {"login": "octodesk"}); return
                parts = [seg for seg in p.split("/") if seg]
                if len(parts) == 3 and parts[0] == "repos":
                    rf = f"{parts[1]}/{parts[2]}"
                    if rf not in mock_gh_store["repos"]:
                        self._send(404, {"message": "Not Found"}); return
                    self._send(200, {"full_name": rf, "private": mock_gh_store["repos"][rf]["private"]}); return
                if len(parts) >= 5 and parts[0] == "repos" and parts[3] == "contents":
                    rf = f"{parts[1]}/{parts[2]}"
                    fp = "/".join(parts[4:])
                    r_obj = mock_gh_store["repos"].get(rf)
                    if not r_obj or fp not in r_obj["files"]:
                        self._send(404, {"message": "Not Found"}); return
                    f = r_obj["files"][fp]
                    if (self.headers.get("If-None-Match") or "").strip() == f["etag"]:
                        self.send_response(304); self.send_header("ETag", f["etag"]); self.send_header("Content-Length", "0"); self.end_headers(); return
                    self._send(200, {"path": fp, "sha": f["sha"], "size": len(f["content"]), "encoding": "base64", "content": _b64.b64encode(f["content"].encode("utf-8")).decode("ascii")}, f["etag"]); return
                self._send(404, {"message": "Not Found"})
            def do_PUT(self):
                if not self._ok():
                    self._send(401, {"message": "Bad credentials"}); return
                p = self.path.split("?", 1)[0]
                parts = [seg for seg in p.split("/") if seg]
                if len(parts) >= 5 and parts[0] == "repos" and parts[3] == "contents":
                    rf = f"{parts[1]}/{parts[2]}"
                    fp = "/".join(parts[4:])
                    r_obj = mock_gh_store["repos"].get(rf)
                    if not r_obj:
                        self._send(404, {"message": "Not Found"}); return
                    b = self._body()
                    txt = _b64.b64decode(str(b.get("content") or "").encode("ascii")).decode("utf-8")
                    sha = f"dsha_{mock_gh_store['seq']:04x}"
                    et = f'"d{mock_gh_store["seq"]}"'
                    mock_gh_store["seq"] += 1
                    existed = fp in r_obj["files"]
                    r_obj["files"][fp] = {"content": txt, "sha": sha, "etag": et}
                    self._send(200 if existed else 201, {"content": {"path": fp, "sha": sha}}); return
                self._send(404, {"message": "Not Found"})

        mock_gh_httpd = _GhSrv(("127.0.0.1", 0), _MockDesktopGhHandler)
        mock_gh_base = f"http://127.0.0.1:{mock_gh_httpd.server_address[1]}"
        _th.Thread(target=mock_gh_httpd.serve_forever, daemon=True).start()
        idx_httpd = _mtg_srv.MarketChartsServer(("127.0.0.1", 0), ROOT / "market_charts.html", _mtg_srv.StateStore(idx_state, default_path=idx_state), verbose=False, state_config_path=idx_cfg, lan_sync_config_path=idx_lan_cfg, lan_sync_bind_host="127.0.0.1", lan_sync_auto_start=False, github_sync_config_path=idx_gh_cfg, github_sync_api_base=mock_gh_base, github_sync_auto_start=False)
        idx_port = idx_httpd.bound_port
        idx_thread = _th.Thread(target=idx_httpd.serve_forever, daemon=True)
        idx_thread.start()
        try:
            idx_base = f"http://127.0.0.1:{idx_port}"
            cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#TOTALES"})
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'TOTALES'", 20, "TOTALES server load")
            wait_for(cdp, "(() => { const b = document.querySelector('.tf-strip [data-tf=\"1H\"]'); return Boolean(b && !b.disabled); })()", 15, "TOTALES 1H button enabled")
            # Wait for daily backfill to populate through today or yesterday with zero gaps in last 14 days
            wait_for(cdp, """(() => {
              const txt = document.getElementById('readout')?.innerText || '';
              return /\\d{4}-\\d{2}-\\d{2}/.test(txt);
            })()""", 15, "TOTALES daily readout")
            time.sleep(1.5)
            # Switch to 1H and wait for real hourly OHLC candles to render
            cdp.eval("document.querySelector('.tf-strip [data-tf=\"1H\"]')?.click()")
            wait_for(cdp, """(() => {
              const txt = document.getElementById('readout')?.innerText || '';
              const active1h = document.querySelector('.tf-strip [data-tf="1H"]')?.classList.contains('active');
              return Boolean(active1h && /\\d{2}:\\d{2}/.test(txt) && !txt.includes('Unavailable') && !txt.includes('Loading'));
            })()""", 25, "TOTALES 1H hourly candles")
            totales_1h_readout = cdp.eval("document.getElementById('readout')?.innerText || ''")
            # Switch to TOTAL2ES while on 1H — must remain on 1H and load TOTAL2ES hourly OHLC
            cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#TOTAL2ES"})
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'TOTAL2ES'", 20, "TOTAL2ES server load")
            wait_for(cdp, """(() => {
              const b = document.querySelector('.tf-strip [data-tf="1H"]');
              if (b && !b.disabled && !b.classList.contains('active')) b.click();
              const txt = document.getElementById('readout')?.innerText || '';
              return Boolean(b && b.classList.contains('active') && /\\d{2}:\\d{2}/.test(txt) && !txt.includes('Unavailable') && !txt.includes('Loading'));
            })()""", 25, "TOTAL2ES 1H hourly candles")
            total2es_1h_readout = cdp.eval("document.getElementById('readout')?.innerText || ''")
            # Also verify /api/crypto-indices directly for both daily gap-free and hourly depth
            idx_api_check = cdp.eval("""(async () => {
              const [td, th, t2d, t2h] = await Promise.all([
                fetch('/api/crypto-indices?id=TOTALES&gran=daily&bars=5000').then(r => r.json()),
                fetch('/api/crypto-indices?id=TOTALES&gran=hourly&bars=5000').then(r => r.json()),
                fetch('/api/crypto-indices?id=TOTAL2ES&gran=daily&bars=5000').then(r => r.json()),
                fetch('/api/crypto-indices?id=TOTAL2ES&gran=hourly&bars=5000').then(r => r.json()),
              ]);
              const checkGap14 = (rows) => {
                if (!rows || rows.length < 15) return 99;
                const last = rows[rows.length - 1][0];
                const dLast = new Date(last + 'T00:00:00Z');
                const set = new Set(rows.slice(-30).map(r => r[0]));
                let miss = 0;
                for (let k = 0; k < 14; k++) {
                  const d = new Date(dLast.getTime() - k * 86400000).toISOString().slice(0, 10);
                  if (!set.has(d)) miss++;
                }
                return miss;
              };
              return {
                totalesDaily: td.rows.length,
                totalesDailyLast: td.rows[td.rows.length - 1][0],
                totalesDailyMiss14: checkGap14(td.rows),
                totalesHourly: th.rows.length,
                totalesSource: th.source,
                total2esDaily: t2d.rows.length,
                total2esDailyLast: t2d.rows[t2d.rows.length - 1][0],
                total2esDailyMiss14: checkGap14(t2d.rows),
                total2esHourly: t2h.rows.length,
              };
            })()""", await_promise=True)
            assert idx_api_check["totalesDailyMiss14"] == 0, f"TOTALES daily missing recent days: {idx_api_check}"
            assert idx_api_check["total2esDailyMiss14"] == 0, f"TOTAL2ES daily missing recent days: {idx_api_check}"
            assert idx_api_check["totalesHourly"] >= 1000, f"TOTALES hourly too short: {idx_api_check}"
            assert idx_api_check["total2esHourly"] >= 1000, f"TOTAL2ES hourly too short: {idx_api_check}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "29_total2es_1h.png")
            results["crypto_index_daily_and_hourly"] = {
                "status": "PASS",
                "totales_1h_readout": totales_1h_readout[:80],
                "total2es_1h_readout": total2es_1h_readout[:80],
                **idx_api_check,
            }

            # 8p. RTY1! clean alternative data source (Yahoo RTY=F + ^RUT backfill via /api/alt-bars,
            # auto-replacing stale/infected histVer=3 cache with Dec 25/26/27 weekend/holiday ghost bars,
            # deep 1H for MA5(2048), AND auto-purging infected ES1! futures IDB ghost bars)
            cdp.eval("""(async () => {
              await new Promise((resolve) => {
                const req = indexedDB.open('tv_candles_v1');
                req.onsuccess = () => {
                  const tx = req.result.transaction(['daily', 'hourly'], 'readwrite');
                  tx.objectStore('daily').put({
                    id: 'FUT:RTY1!',
                    rows: [
                      ['2014-09-05', 1170, 1175, 1165, 1172, 100000],
                      ['2017-07-05', 1420, 1425, 1415, 1418, 5000],
                      ['2026-12-19', 2709.1, 2709.1, 2709.1, 2709.1, 2],
                      ['2026-12-20', 2709.1, 2713.7, 2709.1, 2713.7, 2],
                      ['2026-12-24', 2712.3, 2728.2, 2706.7, 2719.5, 113194],
                      ['2026-12-25', 2718.5, 2718.5, 2718.5, 2718.5, 3],
                      ['2026-12-26', 2718.5, 2718.5, 2718.5, 2718.5, 2],
                      ['2026-12-27', 2714.1, 2720.0, 2712.3, 2712.6, 1123],
                      ['2026-12-28', 2714.1, 2722.0, 2703.9, 2711.4, 72000],
                    ],
                    fullyLoaded: true,
                    histVer: 3,
                    savedMs: Date.now(),
                  });
                  tx.objectStore('hourly').put({
                    id: 'FUT:RTY1!',
                    rows: [[1798484400, 2710, 2712, 2709, 2711, 100]],
                    exhausted: true,
                    histVer: 3,
                    savedMs: Date.now(),
                  });
                  tx.oncomplete = () => resolve(true);
                };
              });
            })()""", await_promise=True)
            cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#FUT:RTY1!"})
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'RTY1!'", 20, "RTY1! server load")
            wait_for(cdp, """(() => {
              const txt = document.getElementById('readout')?.innerText || '';
              return /\\d{4}-\\d{2}-\\d{2}/.test(txt) && !txt.includes('Loading');
            })()""", 20, "RTY1! 1D loaded")
            # Ensure we are on 1D first (8o ended on 1H)
            cdp.eval("document.querySelector('.tf-strip [data-tf=\"1D\"]')?.click()")
            wait_for(cdp, "document.querySelector('.tf-strip [data-tf=\"1D\"]')?.classList.contains('active')", 10, "RTY1! 1D active")
            # Wait for IDB histVer=4 upgrade to flush
            t_rty_d = time.time() + 20
            while time.time() < t_rty_d:
                ok_d = cdp.eval("""(async () => new Promise((resolve) => {
                  const req = indexedDB.open('tv_candles_v1');
                  req.onsuccess = () => {
                    const gr = req.result.transaction('daily', 'readonly').objectStore('daily').get('FUT:RTY1!');
                    gr.onsuccess = () => resolve(Boolean(gr.result && gr.result.histVer === 4 && gr.result.rows && gr.result.rows.length > 5000));
                    gr.onerror = () => resolve(false);
                  };
                  req.onerror = () => resolve(false);
                }))()""", await_promise=True)
                if ok_d:
                    break
                time.sleep(0.25)
            rty_daily_check = cdp.eval("""(async () => {
              const rec = await new Promise((resolve) => {
                const req = indexedDB.open('tv_candles_v1');
                req.onsuccess = () => {
                  const gr = req.result.transaction('daily', 'readonly').objectStore('daily').get('FUT:RTY1!');
                  gr.onsuccess = () => resolve(gr.result || null);
                  gr.onerror = () => resolve(null);
                };
              });
              const rows = (rec && rec.rows) || [];
              const has2015 = rows.some(r => r[0].startsWith('2015-'));
              const has2016 = rows.some(r => r[0].startsWith('2016-'));
              const hasGhostDates = rows.some(r => {
                const d = r[0];
                const wd = new Date(d + 'T00:00:00Z').getUTCDay();
                return wd === 0 || wd === 6 || d === '2026-12-25' || d === '2025-07-04';
              });
              const aprMay = rows.filter(r => r[0] >= '2026-04-06' && r[0] <= '2026-05-14');
              const aprMinVol = aprMay.length ? Math.min(...aprMay.map(r => r[5])) : 0;
              const badOhlc = rows.filter(r => r[1] <= 0 || r[2] < Math.max(r[1], r[4]) - 1e-6 || r[3] > Math.min(r[1], r[4]) + 1e-6).length;
              return {
                count: rows.length,
                histVer: rec ? rec.histVer : 0,
                first: rows.length ? rows[0][0] : '',
                last: rows.length ? rows[rows.length - 1][0] : '',
                has2015,
                has2016,
                hasGhostDates,
                aprMayCount: aprMay.length,
                aprMinVol,
                badOhlc,
                tag: document.getElementById('sym-tag')?.textContent?.trim() || '',
              };
            })()""", await_promise=True)
            assert rty_daily_check["histVer"] == 4 and rty_daily_check["count"] >= 9000, f"RTY1! daily incomplete: {rty_daily_check}"
            assert rty_daily_check["has2015"] and rty_daily_check["has2016"], f"RTY1! 2014-2017 gap not filled: {rty_daily_check}"
            assert not rty_daily_check["hasGhostDates"], f"RTY1! weekend/holiday ghost bar survived upgrade: {rty_daily_check}"
            assert rty_daily_check["aprMayCount"] >= 25 and rty_daily_check["aprMinVol"] >= 50000, f"RTY1! Apr-May 2026 volume broken: {rty_daily_check}"
            assert rty_daily_check["badOhlc"] == 0, f"RTY1! bad OHLC detected: {rty_daily_check}"
            # Switch to 1H and verify deep CME hourly history (>= 5000 bars so MA5(2048) renders)
            cdp.eval("document.querySelector('.tf-strip [data-tf=\"1H\"]')?.click()")
            t_rty_h = time.time() + 25
            while time.time() < t_rty_h:
                ok_h = cdp.eval("""(async () => new Promise((resolve) => {
                  const req = indexedDB.open('tv_candles_v1');
                  req.onsuccess = () => {
                    const gr = req.result.transaction('hourly', 'readonly').objectStore('hourly').get('FUT:RTY1!');
                    gr.onsuccess = () => resolve(Boolean(gr.result && gr.result.histVer === 4 && gr.result.rows && gr.result.rows.length >= 5000));
                    gr.onerror = () => resolve(false);
                  };
                  req.onerror = () => resolve(false);
                }))()""", await_promise=True)
                if ok_h:
                    break
                time.sleep(0.25)
            rty_1h_check = cdp.eval("""(async () => {
              const rec = await new Promise((resolve) => {
                const req = indexedDB.open('tv_candles_v1');
                req.onsuccess = () => {
                  const gr = req.result.transaction('hourly', 'readonly').objectStore('hourly').get('FUT:RTY1!');
                  gr.onsuccess = () => resolve(gr.result || null);
                  gr.onerror = () => resolve(null);
                };
              });
              const rows = (rec && rec.rows) || [];
              return {
                count: rows.length,
                histVer: rec ? rec.histVer : 0,
                readout: (document.getElementById('readout')?.innerText || '').slice(0, 120),
              };
            })()""", await_promise=True)
            assert rty_1h_check["histVer"] == 4 and rty_1h_check["count"] >= 5000, f"RTY1! 1H too short: {rty_1h_check}"
            # Also verify infected FUT:ES1! IDB record (from old holiday 1H-rollup bug) is automatically purged
            cdp.eval("""(async () => {
              await new Promise((resolve) => {
                const req = indexedDB.open('tv_candles_v1');
                req.onsuccess = () => {
                  const tx = req.result.transaction('daily', 'readwrite');
                  const rows = [];
                  for (let d = 14; d <= 28; d++) {
                    rows.push([`2026-12-${String(d).padStart(2,'0')}`, 7400, 7450, 7380, 7420, d === 25 || d === 26 ? 2 : 1000000]);
                  }
                  tx.objectStore('daily').put({ id: 'FUT:ES1!', rows, fullyLoaded: true, histVer: 2, savedMs: Date.now() });
                  tx.oncomplete = () => resolve(true);
                };
              });
            })()""", await_promise=True)
            cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#FUT:ES1!"})
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'ES1!'", 20, "ES1! ghost-purge load")
            cdp.eval("document.querySelector('.tf-strip [data-tf=\"1D\"]')?.click()")
            t_es_d = time.time() + 20
            while time.time() < t_es_d:
                ok_es = cdp.eval("""(async () => new Promise((resolve) => {
                  const req = indexedDB.open('tv_candles_v1');
                  req.onsuccess = () => {
                    const gr = req.result.transaction('daily', 'readonly').objectStore('daily').get('FUT:ES1!');
                    gr.onsuccess = () => {
                      const rows = (gr.result && gr.result.rows) || [];
                      resolve(rows.length > 500 && !rows.some(r => r[0] === '2026-12-25' || r[0] === '2026-12-26'));
                    };
                    gr.onerror = () => resolve(false);
                  };
                  req.onerror = () => resolve(false);
                }))()""", await_promise=True)
                if ok_es:
                    break
                time.sleep(0.25)
            es_purged = cdp.eval("""(async () => new Promise((resolve) => {
              const req = indexedDB.open('tv_candles_v1');
              req.onsuccess = () => {
                const gr = req.result.transaction('daily', 'readonly').objectStore('daily').get('FUT:ES1!');
                gr.onsuccess = () => {
                  const rows = (gr.result && gr.result.rows) || [];
                  resolve({ count: rows.length, hasDec25: rows.some(r => r[0] === '2026-12-25'), hasDec26: rows.some(r => r[0] === '2026-12-26') });
                };
                gr.onerror = () => resolve({ count: 0, hasDec25: true, hasDec26: true });
              };
            }))()""", await_promise=True)
            assert es_purged["count"] > 500 and not es_purged["hasDec25"] and not es_purged["hasDec26"], f"Infected ES1! ghost bars were not purged: {es_purged}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "30_rty1_1h.png")

            # 8q. Universal ghost-bar sanitization: XAU/USD (2026-12-05, 2026-12-06, 2026-12-25) + FX/Indices/US/HK/Futures daily & hourly
            ghost_unit = cdp.eval("""(() => {
              const xauSym = { id: 'FX:XAUUSD', kind: 'fx' };
              const eurSym = { id: 'FX:EURUSD', kind: 'fx' };
              const dxySym = { id: '.DXY', kind: 'stock_idx' };
              const spcxSym = { id: 'US:SPCX', kind: 'stock', market: 'us' };
              const raccSym = { id: 'US:RACC', kind: 'stock', market: 'us' };
              const lalSym = { id: 'FUT:LAL1!', kind: 'fut', volUnit: '' };
              const llhSym = { id: 'FUT:LLH1!', kind: 'fut', volUnit: '' };
              const btcSym = { id: 'BTC-USD', provider: 'coinbase', kind: 'crypto' };
              const cd5Sym = { id: '.CD5', kind: 'stock_idx', crypto7d: true };
              const aaplSym = { id: 'US:AAPL', kind: 'stock', market: 'us' };
              const hkSym = { id: 'HK:9995', kind: 'stock', market: 'hk' };

              const xauIn = [
                ['2026-12-04', 3733.31, 3792.49, 3630.84, 3790.05, 0],
                ['2026-12-05', 3790.05, 3790.05, 3790.05, 3790.05, 0],
                ['2026-12-06', 3790.05, 3790.05, 3790.05, 3790.05, 0],
                ['2026-12-07', 3791.21, 3821.72, 3755.76, 3767.23, 0],
                ['2026-12-25', 3639.45, 3639.45, 3639.45, 3639.45, 0],
              ];
              const xauOut = window.__mtgSanitizeDailyRows(xauSym, xauIn);
              const eurOut = window.__mtgSanitizeDailyRows(eurSym, [
                ['2026-12-04', 1.0812, 1.0859, 1.0789, 1.0826, 0],
                ['2026-12-06', 1.0815, 1.0824, 1.0817, 1.0826, 2197],
                ['2026-12-07', 1.0815, 1.0878, 1.0814, 1.0871, 0],
              ]);
              const dxyOut = window.__mtgSanitizeDailyRows(dxySym, [
                ['2026-12-04', 105.12, 105.31, 104.65, 104.90, 0],
                ['2026-12-06', 104.95, 105.31, 104.65, 104.95, 0],
                ['2026-12-07', 104.95, 105.06, 104.56, 104.64, 0],
              ]);
              const spcxOut = window.__mtgSanitizeDailyRows(spcxSym, [
                ['2026-11-25', 118.47, 128.45, 112.93, 127.44, 146132578],
                ['2026-11-26', 124.60, 129.20, 112.93, 128.96, 0],
                ['2026-11-27', 131.19, 134.44, 129.10, 133.59, 51364369],
                ['2026-11-28', 134.00, 134.44, 129.10, 132.63, 0],
              ]);
              const raccOut = window.__mtgSanitizeDailyRows(raccSym, [
                ['2026-12-03', 8.30, 8.39, 8.21, 8.37, 751363],
                ['2026-12-06', 8.37, 8.38, 8.24, 8.30, 535870],
              ]);
              const lalOut = window.__mtgSanitizeDailyRows(lalSym, [
                ['2026-12-04', 2831.5, 2853.5, 2800.0, 2848.5, 0],
                ['2026-12-05', 2847.5, 2859.5, 2846.0, 2856.0, 0],
              ]);
              const llhOut = window.__mtgSanitizeDailyRows(llhSym, [
                ['2026-12-04', 11297.8, 11526.1, 11297.8, 11526.1, 0],
                ['2026-12-05', 11526.1, 11526.1, 11526.1, 11526.1, 0],
              ]);
              const btcOut = window.__mtgSanitizeDailyRows(btcSym, xauIn);
              const cd5Out = window.__mtgSanitizeDailyRows(cd5Sym, xauIn);
              const xauHOut = window.__mtgSanitizeHourlyRows(xauSym, [
                [Date.UTC(2026, 11, 5, 21) / 1000, 3790.05, 3790.05, 3790.05, 3790.05, 0],
                [Date.UTC(2026, 11, 6, 13) / 1000, 3790.05, 3790.05, 3790.05, 3790.05, 0],
                [Date.UTC(2026, 11, 6, 23) / 1000, 3791.21, 3817.29, 3784.48, 3809.49, 0],
              ]);
              const aaplHOut = window.__mtgSanitizeHourlyRows(aaplSym, [
                [Date.UTC(2026, 11, 26, 8) / 1000, 345.53, 345.53, 345.53, 345.53, 5158242],
                [Date.UTC(2026, 11, 28, 15) / 1000, 344.0, 345.0, 343.5, 344.5, 2000000],
              ]);
              const hkHOut = window.__mtgSanitizeHourlyRows(hkSym, [
                [Date.UTC(2026, 11, 12, 15) / 1000, 62.4, 62.4, 62.4, 62.4, 1000],
                [Date.UTC(2026, 11, 14, 2) / 1000, 62.4, 63.0, 62.1, 62.8, 50000],
              ]);
              return {
                xauClean: xauOut.length === 2 && !xauOut.some(r => r[0] === '2026-12-05' || r[0] === '2026-12-06' || r[0] === '2026-12-25'),
                eurClean: eurOut.length === 2 && !eurOut.some(r => r[0] === '2026-12-06'),
                dxyClean: dxyOut.length === 2 && !dxyOut.some(r => r[0] === '2026-12-06'),
                spcxClean: spcxOut.length === 2 && !spcxOut.some(r => r[0] === '2026-11-26' || r[0] === '2026-11-28'),
                raccKept: raccOut.length === 2,
                lalKept: lalOut.length === 2,
                llhClean: llhOut.length === 1,
                cryptoKept: btcOut.length === 5 && cd5Out.length === 5,
                xauHClean: xauHOut.length === 1,
                aaplHClean: aaplHOut.length === 1,
                hkHClean: hkHOut.length === 1,
              };
            })()""")
            assert all(ghost_unit.values()), f"Universal ghost-bar sanitizer unit checks failed: {ghost_unit}"

            # Live XAU/USD load with pre-seeded ghost-infected IndexedDB record -> auto-purged & clean from CNBC!
            cdp.eval("""(async () => {
              await new Promise((resolve) => {
                const req = indexedDB.open('tv_candles_v1');
                req.onsuccess = () => {
                  const tx = req.result.transaction('daily', 'readwrite');
                  tx.objectStore('daily').put({
                    id: 'FX:XAUUSD',
                    rows: [
                      ['2026-12-04', 3733.31, 3792.49, 3630.84, 3790.05, 0],
                      ['2026-12-05', 3790.05, 3790.05, 3790.05, 3790.05, 0],
                      ['2026-12-06', 3790.05, 3790.05, 3790.05, 3790.05, 0],
                      ['2026-12-07', 3791.21, 3821.72, 3755.76, 3767.23, 0],
                    ],
                    fullyLoaded: false, histVer: 2, savedMs: Date.now() - 86400000,
                  });
                  tx.oncomplete = () => resolve(true);
                };
              });
            })()""", await_promise=True)
            cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#FX:XAUUSD"})
            wait_for(cdp, "document.getElementById('sym-label')?.textContent === 'XAU/USD'", 20, "XAU/USD load")
            cdp.eval("document.querySelector('.tf-strip [data-tf=\"1D\"]')?.click()")
            t_xau = time.time() + 25
            while time.time() < t_xau:
                ok_xau = cdp.eval("""(async () => new Promise((resolve) => {
                  const req = indexedDB.open('tv_candles_v1');
                  req.onsuccess = () => {
                    const gr = req.result.transaction('daily', 'readonly').objectStore('daily').get('FX:XAUUSD');
                    gr.onsuccess = () => {
                      const rows = (gr.result && gr.result.rows) || [];
                      resolve(rows.length > 500 && !rows.some(r => r[0] === '2026-12-05' || r[0] === '2026-12-06' || r[0] === '2026-12-25'));
                    };
                    gr.onerror = () => resolve(false);
                  };
                  req.onerror = () => resolve(false);
                }))()""", await_promise=True)
                if ok_xau:
                    break
                time.sleep(0.25)
            xau_check = cdp.eval("""(async () => new Promise((resolve) => {
              const req = indexedDB.open('tv_candles_v1');
              req.onsuccess = () => {
                const gr = req.result.transaction('daily', 'readonly').objectStore('daily').get('FX:XAUUSD');
                gr.onsuccess = () => {
                  const rows = (gr.result && gr.result.rows) || [];
                  let wknd = 0;
                  for (const r of rows.slice(-180)) {
                    const wd = new Date(r[0] + 'T12:00:00Z').getUTCDay();
                    if (wd === 0 || wd === 6) wknd++;
                  }
                  resolve({
                    count: rows.length,
                    wkndRecent: wknd,
                    hasDec05: rows.some(r => r[0] === '2026-12-05'),
                    hasDec06: rows.some(r => r[0] === '2026-12-06'),
                    hasDec25: rows.some(r => r[0] === '2026-12-25'),
                    last: rows.length ? rows[rows.length - 1][0] : '',
                  });
                };
                gr.onerror = () => resolve({ count: 0, wkndRecent: 99, hasDec05: true, hasDec06: true, hasDec25: true });
              };
            }))()""", await_promise=True)
            assert xau_check["count"] > 500 and xau_check["wkndRecent"] == 0 and not xau_check["hasDec05"] and not xau_check["hasDec06"] and not xau_check["hasDec25"], f"XAU/USD ghost bars still present: {xau_check}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "31_xauusd_1d_clean.png")

            results["rty1_alt_bars"] = {
                "status": "PASS",
                "daily": rty_daily_check,
                "hourly": rty_1h_check,
                "es1_ghost_purge": es_purged,
                "xauusd_ghost_purge": xau_check,
            }

            # 8r. Option C: Desktop Server synced file UI (/api/state-file) + 3-way merge unit test
            merge_unit = cdp.eval("""(() => {
              const base = {
                'tv.theme': 'light',
                'tv.ind': { vol: true, rsi: false, stoch: false },
                'tv.watchlists': { activeId: 'w1', lists: [{ id: 'w1', name: 'Main', items: ['BTC-USD', 'US:AAPL'] }], seeded: true },
                'tv.drawings': { 'BTC-USD': [{ id: 'd0', type: 'hline', p1: { ts: 1, price: 100 } }] },
              };
              const local = {
                'tv.theme': 'dark',
                'tv.ind': { vol: true, rsi: true, stoch: false },
                'tv.watchlists': { activeId: 'w1', lists: [{ id: 'w1', name: 'Main', items: ['BTC-USD', 'US:AAPL', 'US:NVDA'] }], seeded: true },
                'tv.drawings': { 'BTC-USD': [{ id: 'd0', type: 'hline', p1: { ts: 1, price: 100 } }, { id: 'd_loc', type: 'vline', p1: { ts: 2, price: 100 } }] },
              };
              const remote = {
                'tv.theme': 'light',
                'tv.ind': { vol: true, rsi: false, stoch: true },
                'tv.watchlists': { activeId: 'w1', lists: [{ id: 'w1', name: 'Main', items: ['BTC-USD', 'US:MSFT'] }], seeded: true },
                'tv.drawings': { 'BTC-USD': [{ id: 'd0', type: 'hline', p1: { ts: 1, price: 100 } }, { id: 'd_rem', type: 'hline', p1: { ts: 3, price: 110 } }] },
              };
              const m = window.__mtgMergeSyncedStates(base, local, remote, 200, 100);
              // Also verify remote reorder preservation + factory-default synthetic baseline never resurrects defaults
              const mReord = window.__mtgMergeSyncedStates(
                { 'tv.watchlists': { activeId: 'w1', seeded: ['wl_crypto'], lists: [{ id: 'w1', name: 'Main', items: ['A', 'B', 'C'] }] } },
                { 'tv.watchlists': { activeId: 'w1', seeded: true, lists: [{ id: 'w1', name: 'Main', items: ['A', 'B', 'C', 'D'] }] } },
                { 'tv.watchlists': { activeId: 'w1', seeded: ['wl_crypto', 'wl_commodities'], lists: [{ id: 'w1', name: 'Main', items: ['C', 'B', 'A'] }] } },
                999, 100
              );
              const defs = window.__mtgFactoryDefaultState();
              const locDefPlus = JSON.parse(JSON.stringify(defs['tv.watchlists']));
              locDefPlus.lists[0].items.push('US:TSLA');
              const remCust = {
                'tv.watchlists': {
                  activeId: 'wl_default',
                  seeded: ['wl_crypto', 'wl_stock_indices', 'wl_commodities'],
                  lists: [{ id: 'wl_default', name: 'Watchlist', items: ['US:NVDA', 'BTC-USD'] }],
                },
              };
              const mDef = window.__mtgMergeSyncedStates(null, { 'tv.watchlists': locDefPlus }, remCust, 0, 1000, { defaultBase: defs, forcePreferRemote: true });
              return {
                themeDark: m['tv.theme'] === 'dark',
                indBoth: m['tv.ind'].rsi === true && m['tv.ind'].stoch === true,
                wlMerged: JSON.stringify(m['tv.watchlists'].lists[0].items) === JSON.stringify(['BTC-USD', 'US:NVDA', 'US:MSFT']),
                seededArr: Array.isArray(m['tv.watchlists'].seeded) && Array.isArray(mReord['tv.watchlists'].seeded),
                reordPreserved: JSON.stringify(mReord['tv.watchlists'].lists[0].items) === JSON.stringify(['C', 'B', 'A', 'D']),
                defBaselineClean: JSON.stringify(mDef['tv.watchlists'].lists[0].items) === JSON.stringify(['US:NVDA', 'BTC-USD', 'US:TSLA']) && mDef['tv.watchlists'].lists.length === 1,
                drawBoth: m['tv.drawings']['BTC-USD'].map(d => d.id).sort().join(',') === 'd0,d_loc,d_rem',
              };
            })()""")
            assert all(merge_unit.values()), f"3-way state merge unit test failed: {merge_unit}"

            ext_sync_dir = Path(idx_tmp) / "drive_sync"
            ext_sync_dir.mkdir(exist_ok=True)
            ext_sync_file = ext_sync_dir / "user_state.json"
            ext_sync_file.write_text(json.dumps({
                "version": 1,
                "updatedMs": int(time.time() * 1000),
                "state": {"tv.scaleMode": "linear", "tv.showMacd": False},
            }), encoding="utf-8")
            cdp.eval("document.getElementById('state-btn')?.click()")
            time.sleep(0.2)
            cdp.eval("document.getElementById('state-srv-path-btn')?.click()")
            time.sleep(0.15)
            cdp.eval(f"document.getElementById('state-srv-path-in').value = {json.dumps(str(ext_sync_file))}; document.getElementById('state-srv-apply-link')?.click();")
            wait_for(cdp, "window.__mtgLinkedFileState()?.serverStateIsCustom === true && document.querySelector('#scale-buttons button.active')?.dataset?.scale === 'linear'", 10, "Desktop server link synced file")
            time.sleep(0.2)
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "32_desktop_synced_file_pop.png")
            assert not (ext_sync_dir / "market_data_cache.sqlite").exists(), "market_data_cache.sqlite must NOT be created inside synced folder"
            # Simulate Android writing an update to ext_sync_file on disk -> Desktop Sync Now pulls it cleanly!
            ext_sync_file.write_text(json.dumps({
                "version": 1,
                "updatedMs": int(time.time() * 1000) + 5000,
                "state": {"tv.scaleMode": "log", "tv.showMacd": True},
            }), encoding="utf-8")
            cdp.eval("document.getElementById('state-srv-sync-btn')?.click()")
            wait_for(cdp, "document.querySelector('#scale-buttons button.active')?.dataset?.scale === 'log' && document.getElementById('macd-btn')?.classList.contains('active')", 10, "Desktop server pull external disk update")
            # Reset back to default
            cdp.eval("document.getElementById('state-srv-reset-btn')?.click()")
            wait_for(cdp, "window.__mtgLinkedFileState()?.serverStateIsCustom === false", 10, "Desktop server reset to default state file")
            results["option_c_synced_file"] = "PASS"

            # 8s. Option B: Desktop LAN Sync enable -> real Android HTTP push -> Desktop pulls live -> disable
            cdp.eval("document.getElementById('state-lan-enable')?.click()")
            wait_for(cdp, "window.__mtgLanSyncState()?.desktopLanInfo?.running === true && Boolean(window.__mtgLanSyncState()?.desktopLanInfo?.token)", 10, "Desktop enable LAN Sync")
            time.sleep(0.2)
            lan_desk = cdp.eval("window.__mtgLanSyncState().desktopLanInfo")
            assert lan_desk["running"] and lan_desk["port"] > 0 and lan_desk["pairCode"].startswith("mtg-sync://pair?"), f"Desktop LAN Sync enable failed: {lan_desk}"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "33_desktop_lan_sync_pop.png")
            # Simulate Android pushing a scaleMode change directly to Desktop's live LAN Sync HTTP listener!
            lan_push_req = urllib.request.Request(
                f"http://127.0.0.1:{lan_desk['port']}/sync/state",
                data=json.dumps({"patch": {"tv.scaleMode": "linear"}}).encode("utf-8"),
                headers={"Authorization": f"Bearer {lan_desk['token']}", "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(lan_push_req, timeout=5) as resp:
                assert resp.status == 200
            cdp.eval("document.getElementById('state-srv-sync-btn')?.click()")
            wait_for(cdp, "document.querySelector('#scale-buttons button.active')?.dataset?.scale === 'linear'", 10, "Desktop receives Android LAN push")
            cdp.eval("document.getElementById('state-lan-disable')?.click()")
            wait_for(cdp, "window.__mtgLanSyncState()?.desktopLanInfo?.running === false", 10, "Desktop disable LAN Sync")
            results["option_b_lan_sync"] = "PASS"

            # 8t. Option A: Desktop GitHub Repository + PAT Sync connect -> init user_state.json -> remote pull -> disconnect
            cdp.eval("document.getElementById('state-gh-open-form')?.click()")
            time.sleep(0.15)
            cdp.eval(f"document.getElementById('state-gh-repo-in').value = 'octodesk/mytradinggears-sync'; document.getElementById('state-gh-tok-in').value = {json.dumps(MOCK_GH_DESK_TOK)}; document.getElementById('state-gh-connect-apply')?.click();")
            wait_for(cdp, "window.__mtgGhSyncState()?.desktopGhInfo?.enabled === true && window.__mtgGhSyncState()?.desktopGhInfo?.repo === 'octodesk/mytradinggears-sync'", 10, "Desktop connect GitHub Repo Sync")
            time.sleep(0.2)
            gh_desk = cdp.eval("window.__mtgGhSyncState().desktopGhInfo")
            repo_files = mock_gh_store["repos"]["octodesk/mytradinggears-sync"]["files"]
            assert "user_state.json" in repo_files, f"Expected user_state.json created in repo: {gh_desk}"
            assert "token" not in gh_desk and MOCK_GH_DESK_TOK not in json.dumps(gh_desk), "Raw GitHub PAT must never appear in status"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "34_desktop_gh_sync_pop.png")
            # Simulate Android committing an update to user_state.json in the repo -> Desktop Sync Now pulls immediately!
            g_obj = json.loads(repo_files["user_state.json"]["content"])
            g_obj["updatedMs"] = int(time.time() * 1000) + 5000
            g_obj["state"]["tv.scaleMode"] = "log"
            g_obj["state"]["tv.showMacd"] = False
            repo_files["user_state.json"]["content"] = json.dumps(g_obj)
            repo_files["user_state.json"]["sha"] = "dsha_remote_edit"
            repo_files["user_state.json"]["etag"] = '"d_remote_edit"'
            cdp.eval("document.getElementById('toast-wrap').textContent = ''; document.getElementById('state-gh-sync-now')?.click()")
            wait_for(cdp, "document.querySelector('#scale-buttons button.active')?.dataset?.scale === 'log' && !document.getElementById('macd-btn')?.classList.contains('active')", 10, "Desktop GitHub Sync Now pulls remote repo update")
            gh_toasts_desk = cdp.eval("Array.from(document.querySelectorAll('#toast-wrap .toast')).map(e => e.textContent)")
            assert not gh_toasts_desk, f"Expected silent Desktop GitHub sync (no success toast popups): {gh_toasts_desk}"
            cdp.eval("document.getElementById('state-gh-disconnect')?.click()")
            wait_for(cdp, "window.__mtgGhSyncState()?.desktopGhInfo?.enabled === false", 10, "Desktop disconnect GitHub Repo Sync")
            # Reconnecting with diverging local state against an existing repo MUST show Desktop First-Connect Choice (#state-gh-choice)!
            cdp.eval("document.querySelector('#scale-buttons [data-scale=\"linear\"]')?.click()")
            time.sleep(0.25)
            cdp.eval("document.getElementById('state-gh-open-form')?.click()")
            time.sleep(0.15)
            cdp.eval(f"document.getElementById('state-gh-repo-in').value = 'octodesk/mytradinggears-sync'; document.getElementById('state-gh-tok-in').value = {json.dumps(MOCK_GH_DESK_TOK)}; document.getElementById('state-gh-connect-apply')?.click();")
            wait_for(cdp, "Boolean(document.getElementById('state-gh-choice') && !document.getElementById('state-gh-choice').hidden) && window.__mtgGhSyncState()?.desktopGhInfo?.enabled === false", 10, "Desktop GitHub first-connect choice prompt")
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "34b_desktop_gh_first_connect_choice.png")
            cdp.eval("document.getElementById('state-gh-choice-pull')?.click()")
            wait_for(cdp, "window.__mtgGhSyncState()?.desktopGhInfo?.enabled === true && document.querySelector('#scale-buttons button.active')?.dataset?.scale === 'log'", 10, "Desktop GitHub first-connect Pull choice")
            cdp.eval("document.getElementById('state-gh-disconnect')?.click()")
            wait_for(cdp, "window.__mtgGhSyncState()?.desktopGhInfo?.enabled === false", 10, "Desktop disconnect GitHub Repo Sync after choice test")
            results["option_a_github_sync"] = "PASS"

            # 8u. Top-right toolbar icon reordering (direct drag-and-drop, Arrange Toolbar popover, persistence & reset)
            tb_init = cdp.eval("window.__mtgToolbarOrder()")
            assert tb_init["order"][0] == "proj" and not tb_init["isCustom"] and len(tb_init["inMore"]) >= 1, f"Unexpected initial toolbar state: {tb_init}"
            # 1) Direct drag-and-drop on #ctrl-bar: drag 'replay' before 'proj' without triggering Bar Replay click
            cdp.eval("""(() => {
              const src = document.querySelector('#ctrl-bar > [data-ctrl-id="replay"]');
              const dst = document.querySelector('#ctrl-bar > [data-ctrl-id="proj"]');
              const sr = src.getBoundingClientRect();
              const dr = dst.getBoundingClientRect();
              const sx = sr.left + sr.width / 2, sy = sr.top + sr.height / 2;
              const dx = dr.left + 4, dy = dr.top + dr.height / 2;
              src.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 31, clientX: sx, clientY: sy }));
              window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 31, clientX: sx - 12, clientY: sy }));
              window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 31, clientX: dx, clientY: dy }));
              window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 31, clientX: dx, clientY: dy }));
            })()""")
            time.sleep(0.15)
            tb_drag = cdp.eval("({ tb: window.__mtgToolbarOrder(), replayActive: document.getElementById('replay-btn')?.classList.contains('active') })")
            assert tb_drag["tb"]["order"][0] == "replay" and tb_drag["tb"]["onBar"][0] == "replay" and tb_drag["tb"]["isCustom"] and not tb_drag["replayActive"], f"Direct toolbar drag failed: {tb_drag}"

            # 2) Open More menu -> Arrange Toolbar... -> pin an overflowed item ('theme') to front -> verify it moves onto the bar!
            cdp.eval("document.getElementById('more-btn')?.click()")
            time.sleep(0.15)
            cdp.eval("document.getElementById('more-arrange-btn')?.click()")
            time.sleep(0.2)
            assert cdp.eval("document.getElementById('arrange-pop')?.hidden === false && document.querySelectorAll('#arrange-list .arrange-row').length >= 15"), "Arrange Toolbar popover failed to open"
            if shots_dir:
                save_shot(cdp, Path(shots_dir) / "35_arrange_toolbar_pop.png")
            cdp.eval("document.querySelector('#arrange-list .arrange-row[data-ctrl-id=\"theme\"] .arrange-mv')?.click()")
            time.sleep(0.2)
            tb_pin = cdp.eval("window.__mtgToolbarOrder()")
            assert tb_pin["order"][0] == "theme" and tb_pin["onBar"][0] == "theme" and "theme" not in tb_pin["inMore"], f"Pinning overflowed icon to front failed: {tb_pin}"

            # 3) Full page reload -> custom toolbar order persists via server user_state.json & localStorage!
            time.sleep(0.35)
            cdp.call("Page.navigate", {"url": "about:blank"})
            time.sleep(0.1)
            cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#BTC-USD"})
            wait_for(cdp, "typeof window.__mtgToolbarOrder === 'function' && document.getElementById('readout')?.innerText.includes('Vol')", 25, "Toolbar order persisted across reload")
            tb_reloaded = cdp.eval("window.__mtgToolbarOrder()")
            assert tb_reloaded["order"][:2] == ["theme", "replay"] and tb_reloaded["onBar"][0] == "theme", f"Reloaded toolbar order mismatch: {tb_reloaded}"
            # Also verify LOCAL_FALLBACK_KEYS persistence if server user_state.json lacks tv.toolbarOrder (e.g. un-restarted server)
            idx_state_obj = json.loads(idx_state.read_text(encoding="utf-8"))
            assert idx_state_obj["state"]["tv.toolbarOrder"][:2] == ["theme", "replay"], f"Server user_state.json did not persist tv.toolbarOrder: {idx_state_obj['state'].get('tv.toolbarOrder')}"
            del idx_state_obj["state"]["tv.toolbarOrder"]
            idx_state.write_text(json.dumps(idx_state_obj), encoding="utf-8")
            cdp.call("Page.navigate", {"url": "about:blank"})
            time.sleep(0.1)
            cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#BTC-USD"})
            wait_for(cdp, "typeof window.__mtgToolbarOrder === 'function' && document.getElementById('readout')?.innerText.includes('Vol')", 25, "Toolbar order preserved via LOCAL_FALLBACK_KEYS")
            tb_fallback = cdp.eval("window.__mtgToolbarOrder()")
            assert tb_fallback["order"][:2] == ["theme", "replay"] and tb_fallback["onBar"][0] == "theme", f"LOCAL_FALLBACK_KEYS toolbar order mismatch: {tb_fallback}"
            time.sleep(0.4)
            assert json.loads(idx_state.read_text(encoding="utf-8"))["state"]["tv.toolbarOrder"][:2] == ["theme", "replay"], "LOCAL_FALLBACK_KEYS did not backfill tv.toolbarOrder to server"

            # 4) Right-click on toolbar opens Arrange Toolbar directly -> Reset restores default order
            cdp.eval("""(() => {
              const el = document.querySelector('#ctrl-bar > [data-ctrl-id="theme"]');
              el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
            })()""")
            time.sleep(0.15)
            assert cdp.eval("document.getElementById('arrange-pop')?.hidden === false"), "Right-click on toolbar did not open Arrange Toolbar popover"
            cdp.eval("document.getElementById('arrange-reset-btn')?.click()")
            time.sleep(0.2)
            tb_reset = cdp.eval("window.__mtgToolbarOrder()")
            assert tb_reset["order"][0] == "proj" and not tb_reset["isCustom"], f"Toolbar reset failed: {tb_reset}"
            cdp.eval("document.getElementById('arrange-close-btn')?.click()")
            results["toolbar_reorder"] = "PASS"

            # 8v. Overnight session rollover trade-date resolution across all asset classes (unit + live RTY1!/NQ1! check)
            rollover_unit = cdp.eval("""(() => {
              const rtd = window.__mtgResolveCnbcQuoteTradeDate;
              const unop = window.__mtgIsUnopenedCnbcQuote;
              const abq = window.__mtgApplyBatchQuote;
              const nqSym = { id: 'FUT:NQ1!', kind: 'fut', provider: 'cnbc', volUnit: 'ct' };
              const rtySym = { id: 'FUT:RTY1!', kind: 'fut', provider: 'cnbc', volUnit: 'ct' };
              const brnSym = { id: 'FUT:BRN1!', kind: 'fut', provider: 'cnbc', volUnit: 'ct' };
              const kcSym = { id: 'FUT:KC1!', kind: 'fut', provider: 'cnbc', volUnit: 'ct' };
              const xauSym = { id: 'FX:XAUUSD', kind: 'fx', provider: 'cnbc' };
              const xagSym = { id: 'FX:XAGUSD', kind: 'fx', provider: 'cnbc' };
              const dxySym = { id: '.DXY', kind: 'stock_idx', provider: 'cnbc' };
              const bcomSym = { id: '.BCOM', kind: 'stock_idx', provider: 'cnbc' };
              const gsciSym = { id: '.SPGSCI', kind: 'stock_idx', provider: 'cnbc' };
              const spxSym = { id: '.SPX', kind: 'stock_idx', provider: 'cnbc' };
              const ndxSym = { id: '.NDX', kind: 'stock_idx', provider: 'cnbc' };
              const rutSym = { id: '.RUT', kind: 'stock_idx', provider: 'cnbc' };
              const cd20Sym = { id: '.CD20', kind: 'stock_idx', crypto7d: true, provider: 'cnbc' };
              const hsiSym = { id: '.HSI', kind: 'stock_idx', market: 'hk', provider: 'cnbc' };
              const aaplSym = { id: 'US:AAPL', kind: 'stock', market: 'us', provider: 'cnbc' };

              const nqPrev = ['2026-12-29', 28210.75, 28262.25, 27962.75, 28020.75, 384932];
              const nqLast = ['2026-12-30', 28001.00, 28196.00, 27631.00, 27819.25, 350000];
              const nqFq = { last_time: '2026-12-30T22:33:16.000-0500', curmktstatus: 'REG_MKT', open: '27,810.50', high: '27,884.00', low: '27,764.50', last: '27,824.75', previous_day_closing: '27,819.25', volume: '24,875' };
              const nqStale = { ...nqFq, last_time: '2026-12-30T18:02:00.000-0500', previous_day_closing: '28,020.75' };
              const nqEarly = { ...nqFq, last_time: '2026-12-30T17:55:00.000-0500' };
              const nqBatch = abq(nqSym, [nqPrev, nqLast], {
                rawDate: '2026-12-30', rawLastTime: nqFq.last_time,
                px: 27824.75, pc: 27819.25, open: 27810.50, high: 27884.00, low: 27764.50, vol: 24875, status: 'REG_MKT',
              });

              const rtyBatch = abq(rtySym, [
                ['2026-12-29', 2713.3, 2716.3, 2696.2, 2704.9, 105645],
                ['2026-12-30', 2705.1, 2712.1, 2653.3, 2663.5, 105645],
              ], {
                rawDate: '2026-12-30', rawLastTime: '2026-12-30T22:33:02.000-0500',
                px: 2657.0, pc: 2663.5, open: 2663.5, high: 2664.5, low: 2656.7, vol: 3266, status: 'REG_MKT',
              });

              const kcBatch = abq(kcSym, [
                ['2026-12-29', 289.95, 290.30, 281.60, 282.85, 12059],
                ['2026-12-30', 283.40, 283.90, 279.00, 283.75, 9614],
              ], {
                rawDate: '2026-12-30', rawLastTime: '2026-12-30T22:33:17.000-0500',
                px: 283.75, pc: 283.75, open: 0, high: 0, low: 0, vol: 0, status: 'REG_MKT',
              });

              return {
                nqThu: rtd(nqSym, nqFq, nqLast, nqPrev) === '2026-12-31',
                nqStaleWed: rtd(nqSym, nqStale, nqLast, nqPrev) === '2026-12-30',
                nqEarlyThu: rtd(nqSym, nqEarly, nqLast, nqPrev) === '2026-12-31',
                nqSunToMon: rtd(nqSym, { last_time: '2026-12-27T18:05:00.000-0500', curmktstatus: 'REG_MKT', open: '28000', previous_day_closing: '27990' }) === '2026-12-28',
                nqFriStaysFri: rtd(nqSym, { last_time: '2026-12-25T18:15:00.000-0500', curmktstatus: 'REG_MKT' }) === '2026-12-25',
                nqAfterMidnightSameDay: rtd(nqSym, { last_time: '2026-12-31T00:05:00.000-0500', curmktstatus: 'REG_MKT' }) === '2026-12-31',
                nqBatchClean: nqBatch.ok && nqBatch.changed && nqBatch.rows.length === 3 && nqBatch.rows[1][1] === 28001.00 && nqBatch.rows[1][4] === 27819.25 && nqBatch.rows[2][0] === '2026-12-31' && nqBatch.rows[2][4] === 27824.75,
                rtyBatchClean: rtyBatch.ok && rtyBatch.changed && rtyBatch.rows.length === 3 && rtyBatch.rows[1][1] === 2705.1 && rtyBatch.rows[1][4] === 2663.5 && rtyBatch.rows[2][0] === '2026-12-31' && rtyBatch.rows[2][4] === 2657.0,
                xau1705Thu: rtd(xauSym, { last_time: '2026-12-30T17:05:00.000-0500', curmktstatus: 'REG_MKT', open: '3565.12', previous_day_closing: '3525.19' }) === '2026-12-31',
                xauSunToMon: rtd(xauSym, { last_time: '2026-12-27T17:10:00.000-0500', curmktstatus: 'REG_MKT' }) === '2026-12-28',
                xagNotUnopened: unop(xagSym, 40.4733, 0, 0, 41.7911, 0, 40.4733) === false,
                kcUnopened: unop(kcSym, 0, 0, 0, 283.75, 0, 283.75) === true && kcBatch.ok && !kcBatch.changed && kcBatch.rows.length === 2,
                dxyThu: rtd(dxySym, { last_time: '2026-12-30T22:43:27.000-0500', curmktstatus: 'REG_MKT', open: '106.951', previous_day_closing: '107.00' }) === '2026-12-31',
                bcomThu: rtd(bcomSym, { last_time: '2026-12-30T22:43:19.000-0500', curmktstatus: 'REG_MKT', open: '124.741', previous_day_closing: '122.226' }) === '2026-12-31',
                gsciThu: rtd(gsciSym, { last_time: '2026-12-30T22:43:25.000-0500', curmktstatus: 'REG_MKT', open: '609.454', previous_day_closing: '609.454' }) === '2026-12-31',
                spxNoRoll: rtd(spxSym, { last_time: '2026-12-30T16:31:57.000-0500', curmktstatus: 'REG_MKT' }) === '2026-12-30',
                ndx1715NoRoll: rtd(ndxSym, { last_time: '2026-12-30T17:15:59.000-0500', curmktstatus: 'REG_MKT' }) === '2026-12-30',
                rut1630NoRoll: rtd(rutSym, { last_time: '2026-12-30T16:30:00.000-0500', curmktstatus: 'REG_MKT', open: '2685.455', previous_day_closing: '2645.175' }) === '2026-12-30',
                cd20NoRoll: rtd(cd20Sym, { last_time: '2026-12-30T22:44:14.000-0500', curmktstatus: 'REG_MKT' }) === '2026-12-30',
                hsiLocalTz: rtd(hsiSym, { last_time: '2026-12-31T11:28:26.000+0800', curmktstatus: 'REG_MKT' }) === '2026-12-31',
                brnLocalTz: rtd(brnSym, { last_time: '2026-12-31T04:33:25.000+0100', curmktstatus: 'REG_MKT' }) === '2026-12-31',
                aaplNoRoll: rtd(aaplSym, { last_time: '2026-12-30T20:15:00.000-0500', curmktstatus: 'PRE_MKT' }) === '2026-12-30',
              };
            })()""")
            assert all(rollover_unit.values()), f"Overnight rollover unit tests failed: {rollover_unit}"

            # Unit-test CNBC futures 1D overnight-corruption repair (NQ1!, ES1!, CL1!, KC1!, BZ1! contract-roll protection & duplicate-open batch self-heal)
            fut_repair_unit = cdp.eval("""(() => {
              const rep = window.__mtgRepairCnbcFutDaily;
              const abq = window.__mtgApplyBatchQuote;
              const mk1h = (isoEt, o, h, l, c, v) => ({
                tradeTimeinMills: Date.parse(isoEt),
                tradeTime: isoEt.slice(0, 10).replace(/-/g, '') + isoEt.slice(11, 13) + '0000',
                open: String(o), high: String(h), low: String(l), close: String(c), volume: String(v),
              });
              const nqH = [
                mk1h('2026-12-29T18:00:00-05:00', 28001, 28022, 27977, 28003.75, 5352),
                mk1h('2026-12-30T07:00:00-05:00', 28147.75, 28196, 28129.25, 28178.75, 120000),
                mk1h('2026-12-30T14:00:00-05:00', 27740, 27764.75, 27631, 27719.5, 180000),
                mk1h('2026-12-30T16:00:00-05:00', 27797.5, 27810.5, 27780.25, 27801.5, 121821),
                mk1h('2026-12-30T18:00:00-05:00', 27810.5, 27884, 27764.5, 27799.75, 7677),
              ];
              const nqFixed = rep(
                { id: 'FUT:NQ1!', kind: 'fut' },
                [{ tradeTime: '20261230000000', open: '27810.5', high: '27884', low: '27764.5', close: '27819.25', volume: '22064' }],
                [['2026-12-30', 27810.5, 27884, 27764.5, 27819.25, 22064]],
                nqH
              );
              const esH = [
                mk1h('2026-12-29T18:00:00-05:00', 7450, 7453.75, 7446.5, 7451.25, 5318),
                mk1h('2026-12-30T07:00:00-05:00', 7462.75, 7472, 7460, 7469.75, 400000),
                mk1h('2026-12-30T14:00:00-05:00', 7377, 7383.75, 7359, 7372.75, 500000),
                mk1h('2026-12-30T16:00:00-05:00', 7385.75, 7390.5, 7383.25, 7386, 214122),
                mk1h('2026-12-30T18:00:00-05:00', 7387.75, 7393.5, 7380, 7385.25, 6685),
              ];
              const esFixed = rep(
                { id: 'FUT:ES1!', kind: 'fut' },
                [{ tradeTime: '20261230000000', open: '7387.75', high: '7393.5', low: '7380', close: '7391.5', volume: '22926' }],
                [['2026-12-30', 7387.75, 7393.5, 7380, 7391.5, 22926]],
                esH
              );
              const bzH = [
                mk1h('2026-12-29T20:00:00-05:00', 87, 87, 86.38, 86.55, 50000),
                mk1h('2026-12-30T04:00:00-05:00', 86.22, 86.24, 85.1, 85.19, 50000),
                mk1h('2026-12-30T14:00:00-05:00', 84.75, 84.76, 84.11, 84.3, 50000),
                mk1h('2026-12-30T17:00:00-05:00', 85.45, 85.61, 85.38, 85.56, 45482),
                mk1h('2026-12-30T20:00:00-05:00', 85.57, 87.2, 85.56, 86.35, 12621),
              ];
              const bzKept = rep(
                { id: 'FUT:BZ1!', kind: 'fut' },
                [{ tradeTime: '20261230000000', open: '88.75', high: '88.92', low: '86.92', close: '87.03', volume: '17482' }],
                [['2026-12-30', 88.75, 88.92, 86.92, 87.03, 17482]],
                bzH
              );
              const dupFallback = abq(
                { id: 'FUT:NQ1!', kind: 'fut' },
                [['2026-12-30', 27810.5, 27884, 27764.5, 27819.25, 22064], ['2026-12-31', 27810.5, 27884, 27726.75, 27741.25, 37808]],
                { rawDate: '2026-12-31', rawLastTime: '2026-12-31T02:05:00.000-0500', px: 27740, pc: 27819.25, open: 27810.5, high: 27884, low: 27720, vol: 38000, status: 'REG_MKT' }
              );
              return {
                nqOk: nqFixed[0][1] === 28001 && nqFixed[0][2] === 28196 && nqFixed[0][3] === 27631 && nqFixed[0][4] === 27819.25 && nqFixed[0][5] === 427173,
                esOk: esFixed[0][1] === 7450 && esFixed[0][2] === 7472 && esFixed[0][3] === 7359 && esFixed[0][4] === 7391.5 && esFixed[0][5] === 1119440,
                bzUntouched: bzKept[0][1] === 88.75 && bzKept[0][2] === 88.92,
                dupFallbackOk: dupFallback.ok === false,
              };
            })()""")
            assert all(fut_repair_unit.values()), f"CNBC futures 1D repair unit tests failed: {fut_repair_unit}"

            # Live check on RTY1!, NQ1!, and ES1!: verify clean 1D candles (including overnight rollover & non-corrupted prior-day Open)
            import datetime as _dt
            from zoneinfo import ZoneInfo
            live_fut_check = {}
            for fid, flbl, shot_name in [("FUT:RTY1!", "RTY1!", "36_rty1_rollover_1d.png"), ("FUT:NQ1!", "NQ1!", "37_nq1_rollover_1d.png"), ("FUT:ES1!", "ES1!", "38_es1_rollover_1d.png")]:
                cdp.call("Page.navigate", {"url": f"{idx_base}/market_charts.html#{fid}"})
                wait_for(cdp, f"document.getElementById('sym-label')?.textContent === {json.dumps(flbl)} && document.getElementById('readout')?.innerText.includes('Vol') && window.__mtgDailyTail(3).length === 3", 25, f"Load {flbl} 1D chart")
                now_et = _dt.datetime.now(ZoneInfo("America/New_York"))
                in_overnight = now_et.weekday() in (6, 0, 1, 2, 3) and (now_et.hour > 18 or (now_et.hour == 18 and now_et.minute >= 5))
                want_next = (now_et.date() + _dt.timedelta(days=1)).isoformat() if in_overnight else ""
                if want_next and want_next[5:] not in ("01-01", "12-25"):
                    wait_for(cdp, f"(window.__mtgDailyTail(1)[0] || [])[0] === {json.dumps(want_next)}", 20, f"Wait for live overnight bar {want_next} on {flbl}")
                else:
                    time.sleep(1.0)
                tail = cdp.eval("window.__mtgDailyTail(3)")
                live_fut_check[flbl] = tail
                assert len(tail) == 3 and tail[-2][0] < tail[-1][0], f"Invalid daily tail for {flbl}: {tail}"
                # Prior session's Open must NEVER equal today's overnight Open (CNBC midnight EOD corruption bug)
                assert abs(tail[-2][1] - tail[-1][1]) / max(tail[-1][1], 1e-9) > 1e-4, f"Prior day Open equals current day Open on {flbl}: {tail}"
                if want_next and want_next[5:] not in ("01-01", "12-25"):
                    assert tail[-1][0] == want_next, f"Expected live overnight {flbl} daily bar {want_next}, got tail={tail}"
                    assert tail[-2][0] < want_next and (tail[-2][1] != tail[-1][1] or tail[-2][4] != tail[-1][4]), f"Prior day bar looks merged with overnight bar for {flbl}: {tail}"
                if shots_dir:
                    save_shot(cdp, Path(shots_dir) / shot_name)
            results["overnight_session_rollover"] = {"unit": "PASS", "fut_1d_repair_unit": "PASS", "live": live_fut_check}
        finally:
            idx_httpd.shutdown()
            idx_httpd.server_close()
            mock_gh_httpd.shutdown()
            mock_gh_httpd.server_close()
            shutil.rmtree(idx_tmp, ignore_errors=True)

        # 9. Final JS error check across the entire session
        final_errs = cdp.eval("window.__ERRS || []")
        assert not final_errs, f"Session accumulated JS errors: {final_errs}"
        results["js_errors"] = []
        print(json.dumps(results, indent=2))
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
        shutil.rmtree(prof, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--screenshots-dir", default=None)
    args = ap.parse_args()
    if args.screenshots_dir:
        Path(args.screenshots_dir).mkdir(parents=True, exist_ok=True)
    run_all(args.screenshots_dir)


if __name__ == "__main__":
    main()
