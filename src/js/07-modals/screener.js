
  // --- Signal Screener: scan ticker symbols for MA or MACD intersections on any timeframe ---
  const scanBtn = document.getElementById("scan-btn");
  const scanModal = document.getElementById("scan-modal");
  const scanCloseBtn = document.getElementById("scan-close");
  const scanSyncBtn = document.getElementById("scan-sync-btn");
  const scanRunBtn = document.getElementById("scan-run-btn");
  const scanStopBtn = document.getElementById("scan-stop-btn");
  const scanMatchBadge = document.getElementById("scan-match-badge");
  const scanTypeSeg = document.getElementById("scan-type-seg");
  const scanMacdGrp = document.getElementById("scan-macd-grp");
  const scanMacdPairSel = document.getElementById("scan-macd-pair");
  const scanMaGrp = document.getElementById("scan-ma-grp");
  const scanMaPairSel = document.getElementById("scan-ma-pair");
  const scanMaCustomWrap = document.getElementById("scan-ma-custom");
  const scanMaFastIn = document.getElementById("scan-ma-fast");
  const scanMaSlowIn = document.getElementById("scan-ma-slow");
  const scanDirSeg = document.getElementById("scan-dir-seg");
  const scanTfSeg = document.getElementById("scan-tf-seg");
  const scanTfSel = document.getElementById("scan-tf-sel");
  const scanWinSeg = document.getElementById("scan-win-seg");
  const scanScopeSel = document.getElementById("scan-scope-sel");
  const scanCacheOnlyChk = document.getElementById("scan-cache-only");
  const scanProgTrack = document.getElementById("scan-prog-track");
  const scanProgFill = document.getElementById("scan-prog-fill");
  const scanChainBar = document.getElementById("scan-chain-bar");
  const scanChainTxt = document.getElementById("scan-chain-txt");
  const scanChainClearBtn = document.getElementById("scan-chain-clear-btn");
  const scanStatusTxt = document.getElementById("scan-status-txt");
  const scanRefineBtn = document.getElementById("scan-refine-btn");
  const scanWlOpenBtn = document.getElementById("scan-wl-open-btn");
  const scanFilterIn = document.getElementById("scan-filter-in");
  const scanWlBar = document.getElementById("scan-wl-bar");
  const scanWlTargetSel = document.getElementById("scan-wl-target");
  const scanWlNameIn = document.getElementById("scan-wl-name");
  const scanWlSaveBtn = document.getElementById("scan-wl-save-btn");
  const scanWlCancelBtn = document.getElementById("scan-wl-cancel-btn");
  const scanResultsEl = document.getElementById("scan-results");

  const SCAN_PREFS_KEY = "tv.screenerPrefs";
  const SCAN_NET_CONCURRENCY = 6;
  const SCAN_WORKER_COUNT = 8;
  const SCAN_RENDER_PAGE = 200;
  const SCAN_MA_PAIRS = [
    ["any", "Any Chart MA Cross"],
    ["0_1", "MA1 \u00d7 MA2"],
    ["0_2", "MA1 \u00d7 MA3"],
    ["1_2", "MA2 \u00d7 MA3"],
    ["1_3", "MA2 \u00d7 MA4"],
    ["2_3", "MA3 \u00d7 MA4"],
    ["2_4", "MA3 \u00d7 MA5"],
    ["3_4", "MA4 \u00d7 MA5"],
    ["custom", "Custom MA pair\u2026"],
  ];

  let scanState = (() => {
    const def = {
      type: "macd",         // "macd" | "ma"
      macdPair: "macd_zero",// "macd_zero" | "macd_sig" | "sig_zero" | "any"
      maPair: "any",        // "any" | "0_1" | ... | "custom"
      maFast: 20,
      maSlow: 50,
      dir: "both",          // "both" | "bull" | "bear"
      tf: "1W",
      barWin: 0,            // 0 = current bar, 1 = last 2 bars, etc.
      scope: "all_wl",
      cacheOnly: false,
    };
    try {
      const raw = window.localStorage.getItem(SCAN_PREFS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === "object") {
          if (p.type === "macd" || p.type === "ma") def.type = p.type;
          if (["macd_zero", "macd_sig", "sig_zero", "any"].includes(p.macdPair)) def.macdPair = p.macdPair;
          if (typeof p.maPair === "string" && SCAN_MA_PAIRS.some((x) => x[0] === p.maPair)) def.maPair = p.maPair;
          if (Number.isFinite(Number(p.maFast)) && Number(p.maFast) >= 2) def.maFast = Math.min(500, Math.round(Number(p.maFast)));
          if (Number.isFinite(Number(p.maSlow)) && Number(p.maSlow) >= 3) def.maSlow = Math.min(1000, Math.round(Number(p.maSlow)));
          if (["both", "bull", "bear"].includes(p.dir)) def.dir = p.dir;
          if (typeof p.tf === "string" && TF_META[p.tf]) def.tf = p.tf;
          if ([0, 1, 2, 4].includes(Number(p.barWin))) def.barWin = Number(p.barWin);
          if (typeof p.scope === "string" && p.scope) def.scope = p.scope;
          if (typeof p.cacheOnly === "boolean") def.cacheOnly = p.cacheOnly;
        }
      }
    } catch (_) {}
    return def;
  })();

  function saveScanPrefs() {
    try {
      const toSave = scanState.scope === "scan_matches"
        ? { ...scanState, scope: scanPrevScope || "all_wl" }
        : scanState;
      window.localStorage.setItem(SCAN_PREFS_KEY, JSON.stringify(toSave));
    } catch (_) {}
  }

  let scanGen = 0;
  let scanRunning = false;
  let scanAbortCtrl = null;
  let scanMatches = [];
  let scanMatchesVer = 0;
  let scanRenderedVer = -1;
  let scanRenderLimit = SCAN_RENDER_PAGE;
  let scanLastSummary = null; // { done, total, tf, skipped, cancelled, startMs }
  let scanPinnedSyms = [];
  let scanChainSteps = [];
  let scanPrevScope = scanState.scope !== "scan_matches" ? scanState.scope : "all_wl";
  let scanLastRunCriteria = "";
  let scanWlBarOpen = false;

  function describeScanCriteria(cfg = scanState) {
    const dirSym = cfg.dir === "bull" ? " \u2191" : cfg.dir === "bear" ? " \u2193" : "";
    let lbl = "";
    if (cfg.type === "macd") {
      const map = { macd_zero: "MACD \u00d7 0", macd_sig: "MACD \u00d7 Sig", sig_zero: "Sig \u00d7 0", any: "MACD" };
      lbl = map[cfg.macdPair] || "MACD";
    } else if (cfg.maPair === "custom") {
      lbl = `MA(${cfg.maFast})\u00d7MA(${cfg.maSlow})`;
    } else if (cfg.maPair === "any") {
      lbl = "MA Cross";
    } else if (/^\d_\d$/.test(cfg.maPair)) {
      const [a, b] = cfg.maPair.split("_").map(Number);
      lbl = `MA${a + 1}\u00d7MA${b + 1}`;
    } else {
      lbl = "MA";
    }
    return `${lbl}${dirSym} (${cfg.tf})`;
  }

  function suggestScanWlName() {
    const dt = utcTodayIso().slice(5); // MM-DD
    const base = (scanLastRunCriteria || describeScanCriteria(scanState)).replace(/\s+/g, " ").trim();
    return `${base} ${dt}`.slice(0, 40);
  }

  function getFilteredScanMatches() {
    const q = scanFilterIn ? scanFilterIn.value.trim().toLowerCase() : "";
    if (!q) return scanMatches;
    return scanMatches.filter((m) =>
      m.sym.label.toLowerCase().includes(q) ||
      (m.sym.desc && m.sym.desc.toLowerCase().includes(q)) ||
      m.pairLabel.toLowerCase().includes(q)
    );
  }

  function getUniqueMatchSyms(list) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const sym = list[i] && list[i].sym;
      if (!sym || !sym.id || seen.has(sym.id)) continue;
      seen.add(sym.id);
      out.push(sym);
    }
    return out;
  }

  function populateScanTfSelect() {
    if (!scanTfSel) return;
    scanTfSel.textContent = "";
    for (const tf of ALL_TFS) {
      const o = document.createElement("option");
      o.value = tf;
      o.textContent = tf;
      scanTfSel.appendChild(o);
    }
    scanTfSel.value = scanState.tf;
  }

  function populateScanMaPairs() {
    if (!scanMaPairSel) return;
    const refPeriods = getMaPeriods(scanState.tf, activeSymbol);
    scanMaPairSel.textContent = "";
    for (const [val, baseLbl] of SCAN_MA_PAIRS) {
      const o = document.createElement("option");
      o.value = val;
      if (refPeriods && /^\d_\d$/.test(val)) {
        const [a, b] = val.split("_").map(Number);
        const pa = refPeriods[a], pb = refPeriods[b];
        o.textContent = (pa && pb) ? `MA${a + 1}(${pa}) \u00d7 MA${b + 1}(${pb})` : t(baseLbl);
      } else {
        o.textContent = t(baseLbl);
      }
      scanMaPairSel.appendChild(o);
    }
    scanMaPairSel.value = scanState.maPair;
  }

  function getScannerUniverse(scope) {
    if (scope === "scan_matches") return scanPinnedSyms.slice();
    return getMarketUniverse(scope, { hourlyOnly: isHourly(scanState.tf) });
  }

  function populateScanScopes() {
    if (!scanScopeSel) return;
    scanScopeSel.textContent = "";
    const addOpt = (val, text) => {
      const o = document.createElement("option");
      o.value = val;
      o.textContent = text;
      scanScopeSel.appendChild(o);
    };
    if (scanPinnedSyms.length > 0) {
      addOpt("scan_matches", `${t("Matched Symbols")} (${scanPinnedSyms.length.toLocaleString()})`);
    }
    const hrOnly = isHourly(scanState.tf);
    const allWlCnt = getMarketUniverseCount("all_wl");
    addOpt("all_wl", `${t("All Watchlists")} (${allWlCnt.toLocaleString()})`);
    for (const wl of (watchlists || [])) {
      if (!wl || !wl.id) continue;
      const cnt = Array.isArray(wl.items) ? wl.items.length : 0;
      addOpt(`wl:${wl.id}`, `${t(wl.name)} (${cnt})`);
    }
    const groups = [
      ["all_avail", "All Available Symbols"],
      ["synced_cache", "Synced Local Cache"],
      ["all_curated", "All Curated Symbols"],
      ["us_all", "All US Stocks & ETFs"],
      ["us_stocks", "Popular US Stocks & ETFs"],
      ["hk_cn_all", "All HK & China Stocks"],
      ["hk_cn", "Popular HK & China Stocks"],
      ["crypto_all", "All Crypto & Indices"],
      ["crypto", "Crypto & Indices"],
      ["indices", "Global Stock Indices"],
      ["comm_fut", "Commodities & Futures"],
      ["fx_all", "All Forex Pairs"],
      ["fx", "Major Forex & Metals"],
    ];
    for (const [k, lbl] of groups) {
      const cnt = getMarketUniverseCount(k, { hourlyOnly: hrOnly });
      addOpt(k, `${t(lbl)} (${cnt.toLocaleString()})`);
    }
    const valid = Array.from(scanScopeSel.options).some((o) => o.value === scanState.scope);
    if (!valid) scanState.scope = scanPrevScope && Array.from(scanScopeSel.options).some((o) => o.value === scanPrevScope) ? scanPrevScope : "all_wl";
    scanScopeSel.value = scanState.scope;
    renderScanChainBar();
  }

  function renderScanChainBar() {
    if (!scanChainBar) return;
    const active = scanState.scope === "scan_matches" && scanPinnedSyms.length > 0;
    scanChainBar.hidden = !active;
    if (!active || !scanChainTxt) return;
    const n = scanPinnedSyms.length;
    const steps = scanChainSteps.length ? scanChainSteps.join(" \u2192 ") : "";
    scanChainTxt.textContent = isZh()
      ? `正在基于 ${n} 个已匹配标的继续筛选${steps ? `（${steps}）` : ""} — 修改上方条件后点击“开始筛选”`
      : `Refining ${n} matched symbol${n === 1 ? "" : "s"}${steps ? ` (${steps})` : ""} \u2014 set new criteria above and click Scan`;
  }

  function populateScanWlTarget() {
    if (!scanWlTargetSel) return;
    const prevVal = scanWlTargetSel.value;
    scanWlTargetSel.textContent = "";
    const newOpt = document.createElement("option");
    newOpt.value = "__new__";
    newOpt.textContent = t("+ New watchlist\u2026");
    scanWlTargetSel.appendChild(newOpt);
    for (const wl of (watchlists || [])) {
      if (!wl || !wl.id) continue;
      const o = document.createElement("option");
      o.value = wl.id;
      o.textContent = `${t(wl.name)} (${Array.isArray(wl.items) ? wl.items.length : 0})`;
      scanWlTargetSel.appendChild(o);
    }
    const hasPrev = prevVal && Array.from(scanWlTargetSel.options).some((o) => o.value === prevVal);
    if (hasPrev) {
      scanWlTargetSel.value = prevVal;
    } else if (activeWlId && Array.from(scanWlTargetSel.options).some((o) => o.value === activeWlId)) {
      scanWlTargetSel.value = activeWlId;
    } else {
      scanWlTargetSel.value = "__new__";
    }
  }

  function syncScanWlBarUi() {
    if (!scanWlBar) return;
    const targetSyms = getUniqueMatchSyms(getFilteredScanMatches());
    const n = targetSyms.length;
    if (!scanWlBarOpen || scanRunning || n === 0) {
      scanWlBarOpen = false;
      scanWlBar.hidden = true;
      if (scanWlOpenBtn) scanWlOpenBtn.classList.remove("active");
      return;
    }
    scanWlBar.hidden = false;
    if (scanWlOpenBtn) scanWlOpenBtn.classList.add("active");
    const isNew = scanWlTargetSel && scanWlTargetSel.value === "__new__";
    if (scanWlNameIn) {
      scanWlNameIn.hidden = !isNew;
      if (isNew && !scanWlNameIn.value.trim()) {
        scanWlNameIn.value = suggestScanWlName();
      }
    }
    if (scanWlSaveBtn) {
      scanWlSaveBtn.textContent = isNew
        ? (isZh() ? `新建并添加 (${n})` : `Create & Add (${n})`)
        : (isZh() ? `添加 (${n})` : `Add (${n})`);
    }
  }

  function openScanWlBar() {
    const targetSyms = getUniqueMatchSyms(getFilteredScanMatches());
    if (scanRunning || !targetSyms.length) return;
    if (scanWlBarOpen) {
      closeScanWlBar();
      return;
    }
    scanWlBarOpen = true;
    populateScanWlTarget();
    if (scanWlNameIn) scanWlNameIn.value = suggestScanWlName();
    syncScanWlBarUi();
    if (scanWlTargetSel && scanWlTargetSel.value === "__new__" && scanWlNameIn) {
      scanWlNameIn.focus();
      scanWlNameIn.select();
    } else if (scanWlTargetSel) {
      scanWlTargetSel.focus();
    }
  }

  function closeScanWlBar() {
    scanWlBarOpen = false;
    if (scanWlBar) scanWlBar.hidden = true;
    if (scanWlOpenBtn) scanWlOpenBtn.classList.remove("active");
  }

  function commitScanAddToWatchlist() {
    const targetSyms = getUniqueMatchSyms(getFilteredScanMatches());
    if (!targetSyms.length || typeof addSymbolsToWatchlist !== "function") return;
    const targetVal = scanWlTargetSel ? scanWlTargetSel.value : "__new__";
    const isNew = targetVal === "__new__";
    const newName = isNew && scanWlNameIn ? scanWlNameIn.value.trim() : "";
    if (isNew && !newName) {
      if (scanWlNameIn) scanWlNameIn.focus();
      showToast(isZh() ? "请输入新自选列表名称" : "Enter a name for the new watchlist");
      return;
    }
    const res = addSymbolsToWatchlist(targetVal, targetSyms.map((s) => s.id), { newName, switchToNew: true });
    if (!res || !res.ok) {
      showToast(isZh() ? "添加到自选列表失败" : "Could not add symbols to watchlist");
      return;
    }
    closeScanWlBar();
    if (res.created) {
      showToast(isZh()
        ? `已创建自选列表“${res.wlName}”并添加 ${res.added} 个标的`
        : `Created "${res.wlName}" with ${res.added} symbol${res.added === 1 ? "" : "s"}`);
    } else if (res.added === 0) {
      showToast(isZh()
        ? `全部 ${res.skipped} 个匹配标的已在“${t(res.wlName)}”中`
        : `All ${res.skipped} matching symbol${res.skipped === 1 ? " is" : "s are"} already in "${res.wlName}"`);
    } else {
      const skipPart = res.skipped > 0
        ? (isZh() ? `（${res.skipped} 个已存在）` : ` (${res.skipped} already present)`)
        : "";
      showToast(isZh()
        ? `已添加 ${res.added} 个标的到“${t(res.wlName)}”${skipPart}`
        : `Added ${res.added} symbol${res.added === 1 ? "" : "s"} to "${res.wlName}"${skipPart}`);
    }
  }

  function pinMatchesForRescan() {
    const targetSyms = getUniqueMatchSyms(getFilteredScanMatches());
    if (scanRunning || !targetSyms.length) return;
    const stepLbl = scanLastRunCriteria || describeScanCriteria(scanState);
    if (scanState.scope !== "scan_matches") {
      scanPrevScope = scanState.scope || "all_wl";
      scanChainSteps = [stepLbl];
    } else if (!scanChainSteps.length || scanChainSteps[scanChainSteps.length - 1] !== stepLbl) {
      scanChainSteps.push(stepLbl);
    }
    scanPinnedSyms = targetSyms;
    scanState.scope = "scan_matches";
    closeScanWlBar();
    populateScanScopes();
    syncScanControlsUi();
    showToast(isZh()
      ? `已将 ${targetSyms.length} 个匹配标的设为筛选范围 — 修改条件后点击“开始筛选”`
      : `Loaded ${targetSyms.length} matched symbol${targetSyms.length === 1 ? "" : "s"} \u2014 set new criteria and click Scan`);
  }

  function clearPinnedScanMatches() {
    scanPinnedSyms = [];
    scanChainSteps = [];
    if (scanState.scope === "scan_matches") {
      scanState.scope = scanPrevScope || "all_wl";
    }
    saveScanPrefs();
    populateScanScopes();
    syncScanControlsUi();
  }

  function syncScanActionBtns() {
    const targetSyms = getUniqueMatchSyms(getFilteredScanMatches());
    const show = !scanRunning && targetSyms.length > 0;
    const n = targetSyms.length;
    if (scanRefineBtn) {
      scanRefineBtn.hidden = !show;
      if (show) {
        scanRefineBtn.textContent = isZh() ? `继续筛选匹配 (${n})` : `Scan Matches (${n})`;
      }
    }
    if (scanWlOpenBtn) {
      scanWlOpenBtn.hidden = !show;
      if (show) {
        scanWlOpenBtn.textContent = isZh() ? `+ 添加到自选 (${n})` : `+ Watchlist (${n})`;
      }
    }
    syncScanWlBarUi();
  }

  function syncScreenerCacheCounts() {
    if (scanModal && !scanModal.hidden) populateScanScopes();
  }

  function syncScanControlsUi() {
    if (scanTypeSeg) {
      scanTypeSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.stype === scanState.type);
      });
    }
    if (scanMacdGrp) scanMacdGrp.hidden = scanState.type !== "macd";
    if (scanMaGrp) scanMaGrp.hidden = scanState.type !== "ma";
    if (scanMacdPairSel) scanMacdPairSel.value = scanState.macdPair;
    populateScanMaPairs();
    if (scanMaCustomWrap) scanMaCustomWrap.hidden = scanState.type !== "ma" || scanState.maPair !== "custom";
    if (scanMaFastIn) scanMaFastIn.value = String(scanState.maFast);
    if (scanMaSlowIn) scanMaSlowIn.value = String(scanState.maSlow);
    if (scanDirSeg) {
      scanDirSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.sdir === scanState.dir);
      });
    }
    if (scanTfSeg) {
      scanTfSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.stf === scanState.tf);
      });
    }
    if (scanTfSel) scanTfSel.value = scanState.tf;
    if (scanWinSeg) {
      scanWinSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.swin) === scanState.barWin);
      });
    }
    if (scanCacheOnlyChk) scanCacheOnlyChk.checked = Boolean(scanState.cacheOnly);
    if (scanRunBtn) scanRunBtn.hidden = scanRunning;
    if (scanStopBtn) scanStopBtn.hidden = !scanRunning;
    if (scanProgTrack) scanProgTrack.hidden = !scanRunning;
    renderScanChainBar();
    syncScanActionBtns();
  }

  // Pure evaluation functions (100% consistent with recomputeMacdCrosses / recomputeMaCrosses)
  function scanEvalMacd(bars, pairMode, dirMode, maxBarsAgo) {
    const n = bars.length;
    if (n < MACD_SLOW + 2) return [];
    const closes = new Array(n);
    for (let i = 0; i < n; i++) closes[i] = bars[i][4];
    const { line, sig } = computeMacdArrays(closes, MACD_FAST, MACD_SLOW, MACD_SIGNAL);
    const sigStart = MACD_SLOW + MACD_SIGNAL - 2;
    const starts = [sigStart, MACD_SLOW - 1, sigStart];
    const pairLabels = ["MACD \u00d7 Signal", "MACD \u00d7 0", "Signal \u00d7 0"];
    const pairs = pairMode === "macd_zero"
      ? [1]
      : pairMode === "macd_sig"
        ? [0]
        : pairMode === "sig_zero"
          ? [2]
          : [1, 0, 2];

    const hits = [];
    for (const pair of pairs) {
      let prevSign = 0;
      let prevDiff = null;
      const va = pair === 2 ? sig : line;
      const vb = pair === 0 ? sig : null;
      let bestHit = null;
      for (let i = starts[pair]; i < n; i++) {
        const fa = va[i];
        const fb = vb ? vb[i] : 0;
        if (fa === null || fb === null) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          const barsAgo = (n - 1) - i;
          if (barsAgo <= maxBarsAgo) {
            const bull = sign > 0;
            if (dirMode === "both" || (dirMode === "bull" && bull) || (dirMode === "bear" && !bull)) {
              const spanRef = Math.max(Math.abs(fa), Math.abs(fb), Math.abs(prevDiff || 0), 1e-6);
              const detail = pair === 0
                ? `MACD ${fmtMacd(fa, spanRef)} / Sig ${fmtMacd(fb, spanRef)}`
                : `${pair === 2 ? "Sig" : "MACD"} ${fmtMacd(fa, spanRef)} (prev ${fmtMacd(prevDiff !== null ? prevDiff : 0, spanRef)})`;
              bestHit = {
                kind: "macd",
                pair,
                pairLabel: pairLabels[pair],
                bull,
                barsAgo,
                barIdx: i,
                barLabel: bars[i][0] || (Number.isFinite(bars[i][8]) ? formatLocalDateTime(bars[i][8]) : ""),
                detail,
              };
            }
          }
        }
        if (sign !== 0) {
          prevSign = sign;
          prevDiff = d;
        }
      }
      if (bestHit) hits.push(bestHit);
    }
    hits.sort((a, b) => a.barsAgo - b.barsAgo);
    return hits;
  }

  function scanEvalMa(bars, sym, tf, maPairMode, customFast, customSlow, dirMode, maxBarsAgo) {
    const n = bars.length;
    if (n < 4) return [];
    const pairs = [];
    if (maPairMode === "custom") {
      const f = Math.max(2, Math.min(500, Math.round(Number(customFast) || 20)));
      const s = Math.max(2, Math.min(1000, Math.round(Number(customSlow) || 50)));
      if (f === s) return [];
      const fastP = Math.min(f, s), slowP = Math.max(f, s);
      pairs.push([fastP, slowP, `MA(${fastP}) \u00d7 MA(${slowP})`]);
    } else {
      const periods = getMaPeriods(tf, sym);
      if (!periods || !periods.length) return [];
      if (maPairMode === "any") {
        const enabledIdxs = [];
        for (let k = 0; k < periods.length; k++) {
          if (MAS[k] && MAS[k].enabled) enabledIdxs.push(k);
        }
        const useIdxs = enabledIdxs.length >= 2 ? enabledIdxs : periods.map((_, idx) => idx);
        for (let a = 0; a < useIdxs.length; a++) {
          for (let b = a + 1; b < useIdxs.length; b++) {
            const pa = periods[useIdxs[a]], pb = periods[useIdxs[b]];
            if (!pa || !pb || pa === pb) continue;
            const fp = Math.min(pa, pb), sp = Math.max(pa, pb);
            pairs.push([fp, sp, `MA(${fp}) \u00d7 MA(${sp})`]);
          }
        }
      } else if (/^\d_\d$/.test(maPairMode)) {
        const [ia, ib] = maPairMode.split("_").map(Number);
        const pa = periods[ia], pb = periods[ib];
        if (!pa || !pb || pa === pb) return [];
        const fp = Math.min(pa, pb), sp = Math.max(pa, pb);
        pairs.push([fp, sp, `MA(${fp}) \u00d7 MA(${sp})`]);
      }
    }
    if (!pairs.length) return [];

    // Compute prefix sums once for O(N) SMA per needed period
    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + bars[i][4];
    const smaCache = new Map();
    const getSma = (p) => {
      if (smaCache.has(p)) return smaCache.get(p);
      const arr = new Array(n).fill(null);
      if (n >= p) {
        for (let i = p - 1; i < n; i++) arr[i] = (prefix[i + 1] - prefix[i + 1 - p]) / p;
      }
      smaCache.set(p, arr);
      return arr;
    };

    const hits = [];
    for (const [fastP, slowP, pairLabel] of pairs) {
      if (n <= slowP) continue;
      const vf = getSma(fastP);
      const vs = getSma(slowP);
      let prevSign = 0;
      let bestHit = null;
      for (let i = slowP - 1; i < n; i++) {
        const fa = vf[i], fb = vs[i];
        if (fa === null || fb === null) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          const barsAgo = (n - 1) - i;
          if (barsAgo <= maxBarsAgo) {
            const bull = sign > 0;
            if (dirMode === "both" || (dirMode === "bull" && bull) || (dirMode === "bear" && !bull)) {
              const detail = `MA${fastP} ${fmtSymFull(sym, fa)} / MA${slowP} ${fmtSymFull(sym, fb)}`;
              bestHit = {
                kind: "ma",
                fastP,
                slowP,
                pairLabel,
                bull,
                barsAgo,
                barIdx: i,
                barLabel: bars[i][0] || (Number.isFinite(bars[i][8]) ? formatLocalDateTime(bars[i][8]) : ""),
                detail,
              };
            }
          }
        }
        if (sign !== 0) prevSign = sign;
      }
      if (bestHit) hits.push(bestHit);
    }
    hits.sort((a, b) => a.barsAgo - b.barsAgo);
    return hits;
  }

  async function fetchScanBarsForSymbol(sym, tf, opts = null) {
    if (!sym) return [];
    const hr = isHourly(tf);
    const deepOpts = opts && typeof opts === "object" ? { ...opts, deepHistory: true } : { deepHistory: true };
    // Use exact active chart series when scanning the currently displayed symbol so values match 100%
    if (activeSymbol && sym.id === activeSymbol.id) {
      if (hr && HOURLY.length >= 200) return resampleActive(tf);
      if (!hr && DAILY.length > 0 && dailyFullyLoaded) return resampleActive(tf);
    }
    if (hr) {
      if (!hasHourlyData(sym)) return [];
      const raw = await fetchVolHourlyRows(sym, deepOpts);
      if (!raw || !raw.length) return [];
      let divTbl = null;
      if (adjDiv && needsDivAdjust(sym)) {
        const cachedSt = symbolCache.get(sym.id);
        if (cachedSt && cachedSt.daily && cachedSt.daily.length && Array.isArray(cachedSt.dividends) && cachedSt.dividends.length) {
          divTbl = getDivFactorTable(cachedSt, sym);
        } else if (typeof loadCachedDivInfoForSymbol === "function") {
          const divInfo = await loadCachedDivInfoForSymbol(sym);
          if (divInfo && divInfo.dividends && divInfo.dividends.length) {
            const dRec = await idbGetRecord("daily", sym.id);
            if (dRec && Array.isArray(dRec.rows) && dRec.rows.length) {
              divTbl = computeDivFactorTable(dRec.rows, sym, divInfo.dividends, divInfo.tz || "");
            }
          }
        }
      }
      return resampleHourly(raw, tf, divTbl);
    }
    const raw = await fetchCorrDailyRows(sym, deepOpts);
    if (!raw || !raw.length) return [];
    // Patch today's close with live watchlist quote if fresher so current bar matches live price
    let src = raw;
    const liveQ = wlQuotes.get(sym.id);
    if (liveQ && Number.isFinite(liveQ.px) && liveQ.px > 0 && src.length > 0) {
      const last = src[src.length - 1];
      const todayIso = utcTodayIso();
      const liveDate = typeof liveQ.regDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(liveQ.regDate) ? liveQ.regDate : "";
      if (Math.abs(last[4] - liveQ.px) / Math.max(1e-9, last[4]) < 0.35) {
        if (liveDate && liveDate > last[0] && liveDate <= addDaysIso(last[0], 4)) {
          src = src.concat([[liveDate, last[4], Math.max(last[4], liveQ.px), Math.min(last[4], liveQ.px), liveQ.px, 0]]);
        } else if ((!liveDate || liveDate === last[0]) && last[0] >= addDaysIso(todayIso, -1)) {
          src = src.slice();
          src[src.length - 1] = [last[0], last[1], Math.max(last[2], liveQ.px), Math.min(last[3], liveQ.px), liveQ.px, last[5]];
        }
      }
    }
    return resampleDaily(src, tf);
  }

  function jumpToScanMatch(m) {
    if (!m || !m.sym) return;
    closeScanModal();
    if (replayActive || replayPicking) exitReplay();
    if (m.kind === "macd" && !showMacd) toggleMacd();
    if (m.kind === "ma" && !showMa) toggleMa();
    if (typeof isAndroidApp === "function" && isAndroidApp() && typeof setAndroidTab === "function") {
      setAndroidTab("chart");
    }
    setSymbol(m.sym.id, false);
    if (timeframe !== m.tf && TF_META[m.tf]) {
      setTimeframe(m.tf);
    }
    showToast(`${m.sym.label} (${m.tf}) \u00b7 ${m.pairLabel}`);
  }

  function renderScanResults() {
    if (!scanResultsEl) return;
    const filtered = getFilteredScanMatches();

    if (scanMatchBadge) {
      if (scanMatches.length > 0) {
        scanMatchBadge.hidden = false;
        scanMatchBadge.className = "corr-badge med-pos";
        scanMatchBadge.textContent = t(`${scanMatches.length} match${scanMatches.length === 1 ? "" : "es"}`);
      } else {
        scanMatchBadge.hidden = true;
      }
    }
    if (scanFilterIn) scanFilterIn.hidden = scanMatches.length === 0;
    syncScanActionBtns();

    scanResultsEl.textContent = "";
    if (!filtered.length) {
      const emp = document.createElement("div");
      emp.className = "scan-empty";
      emp.textContent = scanRunning
        ? t("Scanning… matching symbols will appear here as soon as they are found.")
        : (scanLastSummary
            ? t("No symbols matched the selected criteria.")
            : t("Choose criteria and click Scan to find matching ticker symbols."));
      scanResultsEl.appendChild(emp);
      return;
    }

    const frag = document.createDocumentFragment();
    const showAvatar = typeof isAndroidApp === "function" && isAndroidApp();
    const showLim = Math.min(filtered.length, scanRenderLimit);
    for (let i = 0; i < showLim; i++) {
      const m = filtered[i];
      const row = document.createElement("button");
      row.type = "button";
      row.className = "scan-row";
      row.dataset.scanSym = m.sym.id;

      const left = document.createElement("span");
      left.className = "scan-row-left";
      if (showAvatar && typeof tvSymbolAvatar === "function") {
        const av = tvSymbolAvatar(m.sym);
        const avEl = document.createElement("span");
        avEl.className = "wl-avatar";
        avEl.style.background = av.bg;
        avEl.textContent = av.txt;
        left.appendChild(avEl);
      }

      const symBlock = document.createElement("span");
      symBlock.className = "scan-sym-block";
      const symLine = document.createElement("span");
      symLine.className = "scan-sym-line";

      const symSpan = document.createElement("span");
      symSpan.className = "scan-sym";
      symSpan.textContent = m.sym.label;

      const dirPill = document.createElement("span");
      dirPill.className = "scan-pill " + (m.bull ? "bull" : "bear");
      dirPill.textContent = (m.bull ? "\u2191 " : "\u2193 ") + t(m.bull ? "Cross Above" : "Cross Below");

      const kindPill = document.createElement("span");
      kindPill.className = "scan-pill kind";
      kindPill.textContent = m.pairLabel;

      const barPill = document.createElement("span");
      barPill.className = "scan-pill" + (m.barsAgo === 0 ? " cur" : "");
      barPill.textContent = m.barsAgo === 0
        ? t("Current bar")
        : (m.barsAgo === 1 ? t("1 bar ago") : t(`${m.barsAgo} bars ago`));

      symLine.append(symSpan, dirPill, kindPill, barPill);
      symBlock.appendChild(symLine);

      const descTxt = m.sym.desc && m.sym.desc !== m.sym.label ? m.sym.desc : (m.sym.exchange || "");
      const sub = document.createElement("span");
      sub.className = "scan-desc";
      sub.textContent = descTxt ? `${descTxt} \u00b7 ${m.barLabel}` : m.barLabel;
      symBlock.appendChild(sub);
      left.appendChild(symBlock);

      const right = document.createElement("span");
      right.className = "scan-row-right";
      const pxLine = document.createElement("span");
      pxLine.className = "scan-px-line";
      const pxEl = document.createElement("span");
      pxEl.className = "scan-px";
      pxEl.textContent = fmtWlPrice(m.sym, m.price);
      const chgEl = document.createElement("span");
      const chgCls = pctChangeClass(m.chgPct);
      chgEl.className = chgCls ? `scan-chg ${chgCls}` : "scan-chg";
      chgEl.textContent = fmtPctChange(m.chgPct);
      pxLine.append(pxEl, chgEl);

      const det = document.createElement("span");
      det.className = "scan-detail";
      det.textContent = m.detail;

      right.append(pxLine, det);
      row.append(left, right);
      row.addEventListener("click", () => jumpToScanMatch(m));
      frag.appendChild(row);
    }
    if (filtered.length > showLim) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "scan-more-btn";
      const rem = filtered.length - showLim;
      moreBtn.textContent = isZh()
        ? `显示更多匹配（剩余 ${rem.toLocaleString()} 个）`
        : `Show more matches (${rem.toLocaleString()} remaining)`;
      moreBtn.addEventListener("click", () => {
        scanRenderLimit += SCAN_RENDER_PAGE;
        scanRenderedVer = -1;
        renderScanResults();
      });
      frag.appendChild(moreBtn);
    }
    scanResultsEl.appendChild(frag);
    scanRenderedVer = scanMatchesVer;
  }

  function updateScanStatusLine(done, total, tf, skipped, cancelled, startMs = 0) {
    if (!scanStatusTxt) return;
    if (scanRunning) {
      let etaPart = "";
      if (startMs > 0 && done >= 5 && total > done) {
        const rate = done / Math.max(0.1, (Date.now() - startMs) / 1000);
        if (rate > 0.05) {
          const eta = fmtDurationShort((total - done) / rate);
          etaPart = isZh() ? ` · 预计剩余 ${eta}` : ` \u00b7 ETA ${eta}`;
        }
      }
      scanStatusTxt.textContent = t(`Scanning ${done}/${total} (${tf}) \u00b7 ${scanMatches.length} match${scanMatches.length === 1 ? "" : "es"}\u2026`) + etaPart;
      if (scanProgFill) scanProgFill.style.width = `${total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0}%`;
    } else {
      const tailParts = [];
      if (skipped > 0) tailParts.push(isZh() ? `跳过 ${skipped}` : `${skipped} skipped`);
      if (cancelled) tailParts.push(isZh() ? "已停止" : "stopped");
      const tail = tailParts.length ? ` (${tailParts.join(", ")})` : "";
      scanStatusTxt.textContent = t(`Scanned ${done}/${total} in ${tf} \u00b7 ${scanMatches.length} match${scanMatches.length === 1 ? "" : "es"}${tail}`);
    }
  }

  async function runSignalScan() {
    const myGen = ++scanGen;
    const cfg = { ...scanState };
    if (cfg.type === "ma" && cfg.maPair === "custom") {
      const f = Math.max(2, Math.min(500, Math.round(Number(scanMaFastIn ? scanMaFastIn.value : cfg.maFast) || 20)));
      const s = Math.max(2, Math.min(1000, Math.round(Number(scanMaSlowIn ? scanMaSlowIn.value : cfg.maSlow) || 50)));
      if (f === s) {
        showToast("Fast and Slow MA periods must be different");
        return;
      }
      cfg.maFast = Math.min(f, s);
      cfg.maSlow = Math.max(f, s);
      scanState.maFast = cfg.maFast;
      scanState.maSlow = cfg.maSlow;
    }
    saveScanPrefs();
    closeScanWlBar();
    scanLastRunCriteria = describeScanCriteria(cfg);

    scanAbortCtrl = new AbortController();
    scanMatches = [];
    scanMatchesVer++;
    scanRenderedVer = -1;
    scanRenderLimit = SCAN_RENDER_PAGE;
    scanLastSummary = null;
    scanRunning = true;
    if (scanFilterIn) scanFilterIn.value = "";
    syncScanControlsUi();
    if (scanStatusTxt) scanStatusTxt.textContent = t("Preparing scan\u2026");
    if (scanProgFill) scanProgFill.style.width = "0%";
    renderScanResults();

    if ((cfg.scope === "all_avail" || cfg.scope === "crypto_all") && productsFetchState === "idle" && typeof loadCoinbaseProducts === "function") {
      try { await loadCoinbaseProducts(); } catch (_) {}
      if (myGen !== scanGen) return;
    }
    const storeStats = await refreshSyncCacheStats();
    if (myGen !== scanGen) return;

    const hrTf = isHourly(cfg.tf);
    const cachedKeySet = hrTf ? storeStats.hourlyKeys : storeStats.dailyKeys;
    const syms = cfg.scope === "scan_matches"
      ? scanPinnedSyms.slice()
      : getMarketUniverse(cfg.scope, { hourlyOnly: hrTf });

    const total = syms.length;
    if (!total) {
      scanRunning = false;
      scanAbortCtrl = null;
      scanLastSummary = { done: 0, total: 0, tf: cfg.tf, skipped: 0, cancelled: false };
      syncScanControlsUi();
      updateScanStatusLine(0, 0, cfg.tf, 0, false);
      renderScanResults();
      return;
    }

    const startMs = Date.now();
    let nextIdx = 0;
    let done = 0;
    let skipped = 0;
    let lastRenderMs = 0;
    updateScanStatusLine(0, total, cfg.tf, 0, false, startMs);

    // Semaphore caps live network fetches while allowing locally cached IDB reads to fly at full speed
    let netInFlight = 0;
    const netQueue = [];
    const acquireNet = () => {
      if (netInFlight < SCAN_NET_CONCURRENCY) {
        netInFlight++;
        return Promise.resolve();
      }
      return new Promise((resolve) => netQueue.push(resolve));
    };
    const releaseNet = () => {
      if (netQueue.length > 0) netQueue.shift()();
      else netInFlight = Math.max(0, netInFlight - 1);
    };

    const insertMatch = (m) => {
      scanMatches.push(m);
      scanMatches.sort((a, b) => {
        if (a.barsAgo !== b.barsAgo) return a.barsAgo - b.barsAgo;
        if (a.bull !== b.bull) return a.bull ? -1 : 1;
        return a.sym.label.localeCompare(b.sym.label);
      });
      scanMatchesVer++;
    };

    const isLocallyCachedSym = (sym) => {
      if (!hrTf && sym.provider === "index") return true;
      if (activeSymbol && sym.id === activeSymbol.id && (hrTf ? HOURLY.length >= 200 : (DAILY.length > 0 && dailyFullyLoaded))) return true;
      const st = symbolCache.get(sym.id);
      if (st && (hrTf ? (st.hourly && st.hourly.length >= 200) : (st.daily && st.daily.length > 0 && st.dailyFullyLoaded))) return true;
      return cachedKeySet.has(sym.id);
    };

    const effectiveCacheOnly = Boolean(cfg.cacheOnly || cfg.scope === "synced_cache");
    const maxAgeMs = hrTf ? 60 * 60 * 1000 : 12 * 3600 * 1000;
    const fetchOpts = {
      cacheOnly: effectiveCacheOnly,
      saveToIdb: true,
      deepHistory: true,
      maxAgeMs,
      signal: scanAbortCtrl.signal,
    };

    const canUseIndCache = (cfg.type === "macd" || cfg.maPair !== "custom") && typeof evalMacdFromCachedTf === "function";
    const indKeySet = storeStats.indicatorKeys || new Set();
    let indCacheHits = 0;
    let ohlcFallbacks = 0;
    const fallbackSyms = [];
    const nowMs = Date.now();
    const todayIso = utcTodayIso();
    const yestIso = addDaysIso(todayIso, -1);

    const pushScanHits = (sym, hits, price, prevClose) => {
      if (!hits || !hits.length) return;
      const chgPct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : NaN;
      const best = hits[0];
      insertMatch({
        sym,
        tf: cfg.tf,
        kind: best.kind,
        pairLabel: hits.length > 1 ? `${best.pairLabel} (+${hits.length - 1})` : best.pairLabel,
        bull: best.bull,
        barsAgo: best.barsAgo,
        barLabel: best.barLabel,
        detail: best.detail,
        price,
        chgPct,
      });
    };

    // --- Phase A: Fast Batched Precomputed Indicator Cache Scan (zero OHLC reads, 100% full-history exact) ---
    if (canUseIndCache && indKeySet.size > 0) {
      const BATCH = 64;
      for (let bi = 0; bi < total; bi += BATCH) {
        if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;
        const slice = syms.slice(bi, bi + BATCH);
        const candIds = [];
        const candDivIds = [];
        for (let i = 0; i < slice.length; i++) {
          const sym = slice[i];
          if (hrTf && !hasHourlyData(sym)) continue;
          if (activeSymbol && sym.id === activeSymbol.id) continue;
          if (symbolCache.has(sym.id)) continue;
          if (indKeySet.has(sym.id)) {
            candIds.push(sym.id);
            if (adjDiv && needsDivAdjust(sym)) candDivIds.push(sym.id);
          }
        }
        let indMap = new Map();
        let divMap = new Map();
        if (candIds.length > 0) {
          const [idbInd, idbDiv] = await Promise.all([
            idbGetMany("indicators", candIds),
            candDivIds.length ? idbGetDivMany(candDivIds) : Promise.resolve(new Map()),
          ]);
          indMap = idbInd;
          divMap = idbDiv;
          if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;
          if (serverSyncEnabled) {
            const missingIds = candIds.filter((id) => !indMap.has(id));
            if (missingIds.length > 0) {
              const srvInd = await serverGetIndicatorsBatch(missingIds, scanAbortCtrl.signal);
              if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;
              if (srvInd.size > 0) {
                const toCache = [];
                for (const [k, v] of srvInd) {
                  indMap.set(k, v);
                  toCache.push(v);
                }
                idbMergeIndicatorRecords(toCache).catch(() => {});
              }
            }
          }
        }

        for (let i = 0; i < slice.length; i++) {
          const sym = slice[i];
          if (hrTf && !hasHourlyData(sym)) {
            skipped++;
            done++;
            continue;
          }
          const isAct = Boolean(activeSymbol && sym.id === activeSymbol.id);
          const indRec = (!isAct && !symbolCache.has(sym.id)) ? indMap.get(sym.id) : null;
          let usedCache = false;
          if (indRec) {
            let divInfo = null;
            if (adjDiv && needsDivAdjust(sym)) {
              const dr = divMap.get(sym.id);
              if (dr && Array.isArray(dr.dividends) && dr.dividends.length) {
                const norm = typeof normalizeDividends === "function" ? normalizeDividends(dr.dividends) : dr.dividends;
                if (norm.length) divInfo = { dividends: norm, tz: typeof dr.tz === "string" && dr.tz ? dr.tz : exchangeTzFor(sym) };
              }
            }
            if (isCachedIndicatorTfFresh(indRec, sym, cfg.tf, divInfo)) {
              const metaSavedMs = hrTf
                ? Number((indRec.hMeta && indRec.hMeta.savedMs) || indRec.savedMs || 0)
                : Number((indRec.dMeta && indRec.dMeta.savedMs) || indRec.savedMs || 0);
              const ageOk = effectiveCacheOnly || (metaSavedMs > 0 && (nowMs - metaSavedMs) <= maxAgeMs);
              if (ageOk) {
                let tfObj = indRec.tfs[cfg.tf];
                let canEval = Boolean(tfObj && tfObj.n >= 4);
                // Exact O(1) live-quote forming-bar patch on daily+ TFs without touching OHLC
                if (canEval && !hrTf) {
                  const liveQ = wlQuotes.get(sym.id);
                  if (liveQ && Number.isFinite(liveQ.px) && liveQ.px > 0 && tfObj.lastDay) {
                    const liveDate = typeof liveQ.regDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(liveQ.regDate) ? liveQ.regDate : "";
                    if (Math.abs(tfObj.lastClose - liveQ.px) / Math.max(1e-9, tfObj.lastClose) < 0.35) {
                      if (liveDate && liveDate > tfObj.lastDay && bucketKey(liveDate, cfg.tf) > tfObj.lastKey) {
                        canEval = false;
                      } else if ((!liveDate || liveDate === tfObj.lastDay) && tfObj.lastDay >= yestIso) {
                        if (cfg.type === "macd" && !tfObj.emaPrev) canEval = false;
                        else tfObj = patchCachedTfWithLivePx(tfObj, liveQ.px);
                      }
                    }
                  }
                }
                if (canEval) {
                  const hits = cfg.type === "macd"
                    ? evalMacdFromCachedTf(tfObj, cfg.macdPair, cfg.dir, cfg.barWin)
                    : evalMaFromCachedTf(tfObj, sym, cfg.maPair, cfg.dir, cfg.barWin);
                  pushScanHits(sym, hits, tfObj.lastClose, tfObj.prevClose);
                  usedCache = true;
                  indCacheHits++;
                  done++;
                }
              }
            }
          }
          if (!usedCache) {
            if (effectiveCacheOnly && !isLocallyCachedSym(sym)) {
              skipped++;
              done++;
            } else {
              fallbackSyms.push(sym);
            }
          }
        }
        const now = performance.now();
        if (done === total || now - lastRenderMs > 150) {
          lastRenderMs = now;
          updateScanStatusLine(done, total, cfg.tf, skipped, false, startMs);
          if (scanRenderedVer !== scanMatchesVer) renderScanResults();
        }
        if (bi + BATCH < total) await sleep(0);
      }
    } else {
      for (let i = 0; i < total; i++) fallbackSyms.push(syms[i]);
    }

    // --- Phase B: Per-Symbol Full-History OHLC Workers (active chart, cache misses, stale symbols, custom MA) ---
    const fbTotal = fallbackSyms.length;
    const worker = async () => {
      while (myGen === scanGen) {
        const idx = nextIdx++;
        if (idx >= fbTotal) return;
        const sym = fallbackSyms[idx];
        const hasLocal = isLocallyCachedSym(sym);
        if (effectiveCacheOnly && !hasLocal) {
          skipped++;
          done++;
        } else if (hrTf && !hasHourlyData(sym)) {
          skipped++;
          done++;
        } else {
          let heldNet = false;
          try {
            if (!effectiveCacheOnly && !hasLocal) {
              await acquireNet();
              heldNet = true;
              if (myGen !== scanGen) { releaseNet(); heldNet = false; return; }
            }
            const bars = await fetchScanBarsForSymbol(sym, cfg.tf, fetchOpts);
            if (heldNet) { releaseNet(); heldNet = false; }
            if (myGen !== scanGen) return;
            ohlcFallbacks++;
            if (!bars || bars.length < 4) {
              skipped++;
            } else {
              const hits = cfg.type === "macd"
                ? scanEvalMacd(bars, cfg.macdPair, cfg.dir, cfg.barWin)
                : scanEvalMa(bars, sym, cfg.tf, cfg.maPair, cfg.maFast, cfg.maSlow, cfg.dir, cfg.barWin);
              if (hits.length) {
                const lastBar = bars[bars.length - 1];
                const prevBar = bars.length >= 2 ? bars[bars.length - 2] : lastBar;
                pushScanHits(sym, hits, lastBar[4], prevBar[4]);
              }
              if (canUseIndCache && hasLocal && isSpotSymbol(sym) && !(activeSymbol && sym.id === activeSymbol.id)) {
                const storeNm = hrTf ? "hourly" : "daily";
                idbGetRecord(storeNm, sym.id).then((rawRec) => {
                  if (!rawRec || !Array.isArray(rawRec.rows) || !rawRec.rows.length) return;
                  if (hrTf) saveHourlyIndicatorsForSymbol(sym, rawRec.rows).catch(() => {});
                  else {
                    const afMap = Array.isArray(rawRec.altFixes) && rawRec.altFixes.length ? new Map(rawRec.altFixes) : null;
                    saveDailyIndicatorsForSymbol(sym, rawRec.rows, afMap).catch(() => {});
                  }
                }).catch(() => {});
              }
            }
          } catch (_) {
            if (heldNet) { releaseNet(); heldNet = false; }
            if (myGen !== scanGen) return;
            skipped++;
          }
          done++;
        }
        const now = performance.now();
        if (done === total || now - lastRenderMs > 150) {
          lastRenderMs = now;
          updateScanStatusLine(done, total, cfg.tf, skipped, false, startMs);
          if (scanRenderedVer !== scanMatchesVer) renderScanResults();
        }
      }
    };

    if (fbTotal > 0) {
      const workers = [];
      const nWorkers = Math.min(SCAN_WORKER_COUNT, fbTotal);
      for (let w = 0; w < nWorkers; w++) workers.push(worker());
      await Promise.all(workers);
    }

    if (myGen !== scanGen) return;
    window.__mtgLastScanStats = { indCacheHits, ohlcFallbacks, total, matches: scanMatches.length, tf: cfg.tf };
    scanRunning = false;
    scanAbortCtrl = null;
    scanLastSummary = { done, total, tf: cfg.tf, skipped, cancelled: false };
    syncScanControlsUi();
    updateScanStatusLine(done, total, cfg.tf, skipped, false, startMs);
    scanRenderedVer = -1;
    renderScanResults();
    refreshSyncCacheStats();
  }

  function stopSignalScan() {
    if (!scanRunning) return;
    scanGen++;
    scanRunning = false;
    if (scanAbortCtrl) {
      try { scanAbortCtrl.abort(); } catch (_) {}
      scanAbortCtrl = null;
    }
    scanLastSummary = { done: 0, total: 0, tf: scanState.tf, skipped: 0, cancelled: true };
    syncScanControlsUi();
    if (scanStatusTxt) scanStatusTxt.textContent = t("Scan cancelled.");
    scanRenderedVer = -1;
    renderScanResults();
  }

  function openScanModal(autoScan = false) {
    if (!scanModal || IS_EMBED) return;
    closeAllPopovers();
    populateScanTfSelect();
    populateScanScopes();
    ensureCoinbaseProductsForUniverse(() => {
      if (scanModal && !scanModal.hidden) populateScanScopes();
    });
    syncScanControlsUi();
    scanModal.hidden = false;
    if (scanBtn) scanBtn.classList.add("active");
    refreshSyncCacheStats();
    if (autoScan && !scanRunning) runSignalScan();
    else renderScanResults();
  }

  function closeScanModal() {
    if (!scanModal || scanModal.hidden) return;
    if (scanRunning) stopSignalScan();
    closeScanWlBar();
    scanModal.hidden = true;
    if (scanBtn) scanBtn.classList.remove("active");
  }

  function syncScreenerLangUi() {
    if (!scanModal) return;
    populateScanScopes();
    populateScanMaPairs();
    if (scanWlBarOpen) populateScanWlTarget();
    syncScanActionBtns();
    if (!scanModal.hidden) {
      if (scanLastSummary) {
        updateScanStatusLine(scanLastSummary.done, scanLastSummary.total, scanLastSummary.tf, scanLastSummary.skipped, scanLastSummary.cancelled);
      }
      renderScanResults();
    }
  }

  // Expose pure evaluators for automated testing / verification
  window.__mtgScanEvalMacd = scanEvalMacd;
  window.__mtgScanEvalMa = scanEvalMa;
  window.__mtgOpenScreener = openScanModal;

  if (scanBtn) scanBtn.addEventListener("click", (e) => { e.stopPropagation(); openScanModal(false); });
  if (scanCloseBtn) scanCloseBtn.addEventListener("click", closeScanModal);
  if (scanSyncBtn) {
    scanSyncBtn.addEventListener("click", () => {
      const targetScope = (scanState.scope === "synced_cache" || scanState.scope === "scan_matches") ? "all_avail" : scanState.scope;
      closeScanModal();
      openSyncModal(targetScope);
    });
  }
  if (scanRefineBtn) scanRefineBtn.addEventListener("click", pinMatchesForRescan);
  if (scanChainClearBtn) scanChainClearBtn.addEventListener("click", clearPinnedScanMatches);
  if (scanWlOpenBtn) scanWlOpenBtn.addEventListener("click", openScanWlBar);
  if (scanWlCancelBtn) scanWlCancelBtn.addEventListener("click", closeScanWlBar);
  if (scanWlSaveBtn) scanWlSaveBtn.addEventListener("click", commitScanAddToWatchlist);
  if (scanWlTargetSel) {
    scanWlTargetSel.addEventListener("change", () => {
      syncScanWlBarUi();
      if (scanWlTargetSel.value === "__new__" && scanWlNameIn) {
        scanWlNameIn.focus();
        scanWlNameIn.select();
      }
    });
  }
  if (scanWlNameIn) {
    scanWlNameIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commitScanAddToWatchlist(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeScanWlBar(); }
    });
  }
  if (scanRunBtn) scanRunBtn.addEventListener("click", () => runSignalScan());
  if (scanStopBtn) scanStopBtn.addEventListener("click", stopSignalScan);
  if (scanModal) {
    scanModal.addEventListener("click", (e) => {
      if (e.target === scanModal) closeScanModal();
    });
  }
  if (scanTypeSeg) {
    scanTypeSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-stype]");
      if (!b) return;
      scanState.type = b.dataset.stype;
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanMacdPairSel) {
    scanMacdPairSel.addEventListener("change", () => {
      scanState.macdPair = scanMacdPairSel.value;
      saveScanPrefs();
    });
  }
  if (scanMaPairSel) {
    scanMaPairSel.addEventListener("change", () => {
      scanState.maPair = scanMaPairSel.value;
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanMaFastIn) {
    scanMaFastIn.addEventListener("change", () => {
      const v = Math.max(2, Math.min(500, Math.round(Number(scanMaFastIn.value) || 20)));
      scanState.maFast = v;
      scanMaFastIn.value = String(v);
      saveScanPrefs();
    });
  }
  if (scanMaSlowIn) {
    scanMaSlowIn.addEventListener("change", () => {
      const v = Math.max(3, Math.min(1000, Math.round(Number(scanMaSlowIn.value) || 50)));
      scanState.maSlow = v;
      scanMaSlowIn.value = String(v);
      saveScanPrefs();
    });
  }
  if (scanDirSeg) {
    scanDirSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-sdir]");
      if (!b) return;
      scanState.dir = b.dataset.sdir;
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanTfSeg) {
    scanTfSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-stf]");
      if (!b || !TF_META[b.dataset.stf]) return;
      const wasHr = isHourly(scanState.tf);
      scanState.tf = b.dataset.stf;
      saveScanPrefs();
      if (wasHr !== isHourly(scanState.tf)) populateScanScopes();
      syncScanControlsUi();
    });
  }
  if (scanTfSel) {
    scanTfSel.addEventListener("change", () => {
      if (!TF_META[scanTfSel.value]) return;
      const wasHr = isHourly(scanState.tf);
      scanState.tf = scanTfSel.value;
      saveScanPrefs();
      if (wasHr !== isHourly(scanState.tf)) populateScanScopes();
      syncScanControlsUi();
    });
  }
  if (scanWinSeg) {
    scanWinSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-swin]");
      if (!b) return;
      scanState.barWin = Number(b.dataset.swin);
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanScopeSel) {
    scanScopeSel.addEventListener("change", () => {
      scanState.scope = scanScopeSel.value;
      if (scanState.scope !== "scan_matches") scanPrevScope = scanState.scope;
      saveScanPrefs();
      renderScanChainBar();
    });
  }
  if (scanCacheOnlyChk) {
    scanCacheOnlyChk.addEventListener("change", () => {
      scanState.cacheOnly = Boolean(scanCacheOnlyChk.checked);
      saveScanPrefs();
    });
  }
  if (scanFilterIn) {
    scanFilterIn.addEventListener("input", () => {
      scanRenderLimit = SCAN_RENDER_PAGE;
      renderScanResults();
    });
  }
