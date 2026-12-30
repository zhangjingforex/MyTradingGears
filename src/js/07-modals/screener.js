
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
  const scanMaDirGrp = document.getElementById("scan-madir-grp");
  const scanMaDirLineSel = document.getElementById("scan-madir-line");
  const scanMaDirCustomWrap = document.getElementById("scan-madir-custom");
  const scanMaDirPIn = document.getElementById("scan-madir-p");
  const scanMaDirSeg = document.getElementById("scan-madir-seg");
  const scanMacdValGrp = document.getElementById("scan-macdval-grp");
  const scanMacdValLineSel = document.getElementById("scan-macdval-line");
  const scanMacdValMinIn = document.getElementById("scan-macdval-min");
  const scanMacdValMaxIn = document.getElementById("scan-macdval-max");
  const scanMtvGrp = document.getElementById("scan-mtv-grp");
  const scanMtvMinIn = document.getElementById("scan-mtv-min");
  const scanMtvMaxIn = document.getElementById("scan-mtv-max");
  const scanMtvUnitSel = document.getElementById("scan-mtv-unit");
  const scanDirGrp = document.getElementById("scan-dir-grp");
  const scanDirSeg = document.getElementById("scan-dir-seg");
  const scanTfGrp = document.getElementById("scan-tf-grp");
  const scanTfSeg = document.getElementById("scan-tf-seg");
  const scanTfSel = document.getElementById("scan-tf-sel");
  const scanWinGrp = document.getElementById("scan-win-grp");
  const scanWinLblEl = document.getElementById("scan-win-lbl");
  const scanWinSeg = document.getElementById("scan-win-seg");
  const scanAddCritBtn = document.getElementById("scan-add-crit-btn");
  const scanC1IdxEl = document.getElementById("scan-c1-idx");
  const scanC1RmBtn = document.getElementById("scan-c1-rm");
  const scanExtraCritsEl = document.getElementById("scan-extra-crits");
  const scanLogicBarEl = document.getElementById("scan-logic-bar");
  const scanExprPillEl = document.getElementById("scan-expr-pill");
  const scanLogicQuickEl = document.getElementById("scan-logic-quick");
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
  const SCAN_MAX_CRITERIA = 8;
  const SCAN_CRIT_TYPES = [
    ["macd", "MACD Cross"],
    ["ma", "MA Cross"],
    ["ma_dir", "MA Trend"],
    ["macd_val", "MACD Value"],
    ["mtv", "Monthly Value"],
  ];
  const SCAN_CRIT_TYPE_SET = new Set(SCAN_CRIT_TYPES.map((x) => x[0]));
  const SCAN_MACD_PAIRS = [
    ["macd_zero", "MACD \u00d7 Zero (0)"],
    ["macd_sig", "MACD \u00d7 Signal"],
    ["sig_zero", "Signal \u00d7 Zero (0)"],
    ["any", "Any MACD Cross"],
  ];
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
  const SCAN_MA_DIR_LINES = [
    ["0", "MA1"],
    ["1", "MA2"],
    ["2", "MA3"],
    ["3", "MA4"],
    ["4", "MA5"],
    ["all", "All Enabled MAs"],
    ["custom", "Custom MA\u2026"],
  ];
  const SCAN_MACD_VAL_LINES = [
    ["macd", "MACD Line"],
    ["sig", "Signal Line"],
    ["both", "MACD & Signal"],
    ["hist", "Histogram"],
  ];
  const SCAN_MTV_UNITS = { K: 1e3, M: 1e6, B: 1e9 };

  function parseOptNum(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim();
    if (!s) return null;
    const v = Number(s);
    return Number.isFinite(v) ? v : NaN;
  }

  function normOptNumStr(raw, defStr = "") {
    if (raw === undefined) return defStr;
    if (raw === null) return "";
    const s = String(raw).trim();
    if (!s) return "";
    return Number.isFinite(Number(s)) ? s : defStr;
  }

  function isCritHourly(c) {
    return Boolean(c && c.type !== "mtv" && isHourly(c.tf));
  }

  function isCritCacheable(c) {
    if (!c) return false;
    if (c.type === "macd" || c.type === "macd_val" || c.type === "mtv") return true;
    if (c.type === "ma") return c.maPair !== "custom";
    if (c.type === "ma_dir") return c.maDirLine !== "custom";
    return false;
  }

  function maDirStepsFromWin(barWin) {
    return Math.max(1, (Number(barWin) || 0) + 1);
  }

  function normalizeScanCriterion(raw, fallbackOp = "and") {
    const p = raw && typeof raw === "object" ? raw : {};
    const hasOwn = (k) => Object.prototype.hasOwnProperty.call(p, k);
    const c = {
      op: p.op === "or" ? "or" : (p.op === "and" ? "and" : fallbackOp),
      type: typeof p.type === "string" && SCAN_CRIT_TYPE_SET.has(p.type) ? p.type : "macd",
      macdPair: ["macd_zero", "macd_sig", "sig_zero", "any"].includes(p.macdPair) ? p.macdPair : "macd_zero",
      maPair: typeof p.maPair === "string" && SCAN_MA_PAIRS.some((x) => x[0] === p.maPair) ? p.maPair : "any",
      maFast: Number.isFinite(Number(p.maFast)) && Number(p.maFast) >= 2 ? Math.min(500, Math.round(Number(p.maFast))) : 20,
      maSlow: Number.isFinite(Number(p.maSlow)) && Number(p.maSlow) >= 3 ? Math.min(1000, Math.round(Number(p.maSlow))) : 50,
      maDirLine: typeof p.maDirLine === "string" && SCAN_MA_DIR_LINES.some((x) => x[0] === p.maDirLine) ? p.maDirLine : "0",
      maDirPeriod: Number.isFinite(Number(p.maDirPeriod)) && Number(p.maDirPeriod) >= 2 ? Math.min(1000, Math.round(Number(p.maDirPeriod))) : 20,
      maDirSlope: p.maDirSlope === "down" ? "down" : "up",
      macdValLine: typeof p.macdValLine === "string" && SCAN_MACD_VAL_LINES.some((x) => x[0] === p.macdValLine) ? p.macdValLine : "macd",
      macdValMin: hasOwn("macdValMin") ? normOptNumStr(p.macdValMin, "") : "0",
      macdValMax: hasOwn("macdValMax") ? normOptNumStr(p.macdValMax, "") : "",
      mtvMin: hasOwn("mtvMin") ? normOptNumStr(p.mtvMin, "") : "100",
      mtvMax: hasOwn("mtvMax") ? normOptNumStr(p.mtvMax, "") : "",
      mtvUnit: typeof p.mtvUnit === "string" && Object.prototype.hasOwnProperty.call(SCAN_MTV_UNITS, p.mtvUnit) ? p.mtvUnit : "M",
      dir: ["both", "bull", "bear"].includes(p.dir) ? p.dir : "both",
      tf: typeof p.tf === "string" && TF_META[p.tf] ? p.tf : "1W",
      barWin: [0, 1, 2, 4].includes(Number(p.barWin)) ? Number(p.barWin) : 0,
    };
    return c;
  }

  let scanState = (() => {
    const def = {
      criteria: [normalizeScanCriterion({})],
      scope: "all_wl",
      cacheOnly: false,
    };
    try {
      const raw = window.localStorage.getItem(SCAN_PREFS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === "object") {
          if (Array.isArray(p.criteria) && p.criteria.length > 0) {
            def.criteria = p.criteria.slice(0, SCAN_MAX_CRITERIA).map((item, idx) => normalizeScanCriterion(item, idx === 0 ? "and" : "and"));
            def.criteria[0].op = "and";
          } else {
            def.criteria = [normalizeScanCriterion(p, "and")];
          }
          if (typeof p.scope === "string" && p.scope) def.scope = p.scope;
          if (typeof p.cacheOnly === "boolean") def.cacheOnly = p.cacheOnly;
        }
      }
    } catch (_) {}
    return def;
  })();

  function primaryScanCrit() {
    if (!Array.isArray(scanState.criteria) || !scanState.criteria.length) {
      scanState.criteria = [normalizeScanCriterion({})];
    }
    return scanState.criteria[0];
  }

  function saveScanPrefs() {
    try {
      const c0 = primaryScanCrit();
      const toSave = {
        ...c0,
        criteria: scanState.criteria.map((c, idx) => ({ ...c, op: idx === 0 ? "and" : (c.op === "or" ? "or" : "and") })),
        scope: scanState.scope === "scan_matches" ? (scanPrevScope || "all_wl") : scanState.scope,
        cacheOnly: Boolean(scanState.cacheOnly),
      };
      window.localStorage.setItem(SCAN_PREFS_KEY, JSON.stringify(toSave));
    } catch (_) {}
  }

  // Standard Boolean precedence: AND binds tighter than OR -> OR-of-AND clauses
  function buildCriteriaClauses(criteria) {
    const clauses = [];
    let cur = [];
    for (let i = 0; i < criteria.length; i++) {
      if (i > 0 && criteria[i].op === "or") {
        if (cur.length) clauses.push(cur);
        cur = [i];
      } else {
        cur.push(i);
      }
    }
    if (cur.length) clauses.push(cur);
    return clauses;
  }

  function formatCriteriaExpr(criteria) {
    if (!Array.isArray(criteria) || criteria.length < 2) return "";
    const clauses = buildCriteriaClauses(criteria);
    const multiClause = clauses.length > 1;
    return clauses.map((cl) => {
      const inner = cl.map((idx) => `#${idx + 1}`).join(" AND ");
      return multiClause && cl.length > 1 ? `(${inner})` : inner;
    }).join(" OR ");
  }

  // 3-valued Boolean evaluator:
  // hitsByIdx[i]: null/undefined = unresolved, [] = false (no hit), [hit, ...] = true
  function evaluateCriteriaLogic(criteria, hitsByIdx) {
    const clauses = buildCriteriaClauses(criteria);
    let anyTrue = false;
    let anyUnknown = false;
    const matchedIdxSet = new Set();
    for (let ci = 0; ci < clauses.length; ci++) {
      const cl = clauses[ci];
      let clFalse = false;
      let clUnknown = false;
      for (let j = 0; j < cl.length; j++) {
        const res = hitsByIdx[cl[j]];
        if (!Array.isArray(res)) {
          clUnknown = true;
        } else if (res.length === 0) {
          clFalse = true;
          break;
        }
      }
      if (clFalse) continue;
      if (clUnknown) {
        anyUnknown = true;
      } else {
        anyTrue = true;
        for (let j = 0; j < cl.length; j++) matchedIdxSet.add(cl[j]);
      }
    }
    let allResolved = true;
    for (let i = 0; i < criteria.length; i++) {
      if (!Array.isArray(hitsByIdx[i])) { allResolved = false; break; }
    }
    const state = anyTrue ? "true" : (anyUnknown ? "unknown" : "false");
    const matchedIdx = Array.from(matchedIdxSet).sort((a, b) => a - b);
    return { state, allResolved, matchedIdx, clauses };
  }

  function isUniverseHourlyOnly(criteria) {
    const clauses = buildCriteriaClauses(criteria);
    if (!clauses.length) return false;
    return clauses.every((cl) => cl.some((idx) => isCritHourly(criteria[idx])));
  }

  function formatRangeShort(minStr, maxStr, suffix = "") {
    const lo = String(minStr || "").trim();
    const hi = String(maxStr || "").trim();
    if (lo && hi) return `${lo}\u2013${hi}${suffix}`;
    if (lo) return `\u2265${lo}${suffix}`;
    if (hi) return `\u2264${hi}${suffix}`;
    return "";
  }

  function describeSingleCriterion(c) {
    if (c.type === "mtv") {
      const rng = formatRangeShort(c.mtvMin, c.mtvMax, c.mtvUnit || "M");
      return `1M Val ${rng || "range"}`;
    }
    if (c.type === "ma_dir") {
      const arrow = c.maDirSlope === "down" ? "\u2193" : "\u2191";
      const steps = maDirStepsFromWin(c.barWin);
      const stepTxt = steps > 1 ? ` ${steps}b` : "";
      let lbl = "MA";
      if (c.maDirLine === "all") lbl = "All MAs";
      else if (c.maDirLine === "custom") lbl = `MA(${c.maDirPeriod})`;
      else if (/^[0-4]$/.test(c.maDirLine)) lbl = `MA${Number(c.maDirLine) + 1}`;
      return `${lbl} ${arrow}${stepTxt} (${c.tf})`;
    }
    if (c.type === "macd_val") {
      const map = { macd: "MACD", sig: "Sig", both: "MACD&Sig", hist: "Hist" };
      const rng = formatRangeShort(c.macdValMin, c.macdValMax);
      return `${map[c.macdValLine] || "MACD"} ${rng || "range"} (${c.tf})`;
    }
    const dirSym = c.dir === "bull" ? " \u2191" : c.dir === "bear" ? " \u2193" : "";
    let lbl = "";
    if (c.type === "macd") {
      const map = { macd_zero: "MACD \u00d7 0", macd_sig: "MACD \u00d7 Sig", sig_zero: "Sig \u00d7 0", any: "MACD" };
      lbl = map[c.macdPair] || "MACD";
    } else if (c.maPair === "custom") {
      lbl = `MA(${c.maFast})\u00d7MA(${c.maSlow})`;
    } else if (c.maPair === "any") {
      lbl = "MA Cross";
    } else if (/^\d_\d$/.test(c.maPair)) {
      const [a, b] = c.maPair.split("_").map(Number);
      lbl = `MA${a + 1}\u00d7MA${b + 1}`;
    } else {
      lbl = "MA";
    }
    return `${lbl}${dirSym} (${c.tf})`;
  }

  function describeScanCriteria(critsOrState = scanState) {
    const crits = Array.isArray(critsOrState)
      ? critsOrState
      : (critsOrState && Array.isArray(critsOrState.criteria) ? critsOrState.criteria : [primaryScanCrit()]);
    if (crits.length === 1) return describeSingleCriterion(crits[0]);
    const clauses = buildCriteriaClauses(crits);
    const multiClause = clauses.length > 1;
    return clauses.map((cl) => {
      const inner = cl.map((idx) => describeSingleCriterion(crits[idx])).join(" AND ");
      return multiClause && cl.length > 1 ? `(${inner})` : inner;
    }).join(" OR ");
  }

  function summarizeScanTfs(crits) {
    const list = Array.isArray(crits) && crits.length ? crits : [primaryScanCrit()];
    const tfOf = (c) => (c.type === "mtv" ? "30D" : c.tf);
    if (list.length === 1) return tfOf(list[0]);
    const uniq = [];
    for (let i = 0; i < list.length; i++) {
      const tag = tfOf(list[i]);
      if (!uniq.includes(tag)) uniq.push(tag);
    }
    return uniq.length === 1 ? `${uniq[0]} \u00b7 ${list.length}` : uniq.join("/");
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
      m.pairLabel.toLowerCase().includes(q) ||
      (Array.isArray(m.critHits) && m.critHits.some((ch) =>
        ch.pairLabel.toLowerCase().includes(q) || ch.tf.toLowerCase().includes(q)
      ))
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
    scanTfSel.value = primaryScanCrit().tf;
  }

  function populateMaPairOptions(selEl, tf, curVal) {
    if (!selEl) return;
    const refPeriods = getMaPeriods(tf, activeSymbol);
    selEl.textContent = "";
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
      selEl.appendChild(o);
    }
    selEl.value = curVal;
  }

  function populateMaDirLineOptions(selEl, tf, curVal) {
    if (!selEl) return;
    const refPeriods = getMaPeriods(tf, activeSymbol);
    selEl.textContent = "";
    for (const [val, baseLbl] of SCAN_MA_DIR_LINES) {
      const o = document.createElement("option");
      o.value = val;
      if (refPeriods && /^[0-4]$/.test(val)) {
        const p = refPeriods[Number(val)];
        o.textContent = p ? `${baseLbl}(${p})` : baseLbl;
      } else {
        o.textContent = t(baseLbl);
      }
      selEl.appendChild(o);
    }
    selEl.value = curVal;
  }

  function populateScanMaPairs() {
    const c0 = primaryScanCrit();
    populateMaPairOptions(scanMaPairSel, c0.tf, c0.maPair);
    populateMaDirLineOptions(scanMaDirLineSel, c0.tf, c0.maDirLine);
  }

  function getScannerUniverse(scope) {
    if (scope === "scan_matches") return scanPinnedSyms.slice();
    return getMarketUniverse(scope, { hourlyOnly: isUniverseHourlyOnly(scanState.criteria) });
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
    const hrOnly = isUniverseHourlyOnly(scanState.criteria);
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

  function addScanCriterion() {
    if (scanState.criteria.length >= SCAN_MAX_CRITERIA) {
      showToast(isZh() ? `最多支持 ${SCAN_MAX_CRITERIA} 个筛选条件` : `Up to ${SCAN_MAX_CRITERIA} criteria supported`);
      return;
    }
    const prev = scanState.criteria[scanState.criteria.length - 1] || primaryScanCrit();
    const nextOp = scanState.criteria.length >= 2 ? prev.op : "and";
    const nextType = prev.type === "macd" ? "ma" : "macd";
    const wasHrOnly = isUniverseHourlyOnly(scanState.criteria);
    scanState.criteria.push(normalizeScanCriterion({
      op: nextOp,
      type: nextType,
      macdPair: "macd_zero",
      maPair: "any",
      maFast: 20,
      maSlow: 50,
      dir: prev.dir,
      tf: prev.tf,
      barWin: prev.barWin,
    }, nextOp));
    saveScanPrefs();
    if (wasHrOnly !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
    syncScanControlsUi();
  }

  function removeScanCriterion(idx) {
    if (scanState.criteria.length <= 1 || idx < 0 || idx >= scanState.criteria.length) return;
    const wasHrOnly = isUniverseHourlyOnly(scanState.criteria);
    scanState.criteria.splice(idx, 1);
    scanState.criteria[0].op = "and";
    saveScanPrefs();
    if (wasHrOnly !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
    syncScanControlsUi();
  }

  function setAllCriteriaLogic(op) {
    const val = op === "or" ? "or" : "and";
    const wasHrOnly = isUniverseHourlyOnly(scanState.criteria);
    for (let i = 1; i < scanState.criteria.length; i++) scanState.criteria[i].op = val;
    saveScanPrefs();
    if (wasHrOnly !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
    syncScanControlsUi();
  }

  function renderExtraCriteriaRows() {
    if (!scanExtraCritsEl) return;
    const crits = scanState.criteria;
    const multi = crits.length > 1;
    scanExtraCritsEl.hidden = !multi;
    scanExtraCritsEl.textContent = "";
    if (!multi) return;

    const frag = document.createDocumentFragment();
    for (let i = 1; i < crits.length; i++) {
      const c = crits[i];
      const row = document.createElement("div");
      row.className = "scan-crit-row";
      row.dataset.critIdx = String(i);

      // Logical connector [AND | OR]
      const opSeg = document.createElement("div");
      opSeg.className = "scan-op-seg";
      const andBtn = document.createElement("button");
      andBtn.type = "button";
      andBtn.dataset.cop = "and";
      andBtn.className = "op-and" + (c.op !== "or" ? " active" : "");
      andBtn.textContent = "AND";
      andBtn.title = isZh() ? "逻辑与：同时满足前后条件" : "Logical AND (must match both)";
      const orBtn = document.createElement("button");
      orBtn.type = "button";
      orBtn.dataset.cop = "or";
      orBtn.className = "op-or" + (c.op === "or" ? " active" : "");
      orBtn.textContent = "OR";
      orBtn.title = isZh() ? "逻辑或：满足任一条件即可" : "Logical OR (matches either)";
      opSeg.append(andBtn, orBtn);
      opSeg.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-cop]");
        if (!b) return;
        const wasHrOnly = isUniverseHourlyOnly(scanState.criteria);
        c.op = b.dataset.cop === "or" ? "or" : "and";
        saveScanPrefs();
        if (wasHrOnly !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
        syncScanControlsUi();
      });

      const idxBadge = document.createElement("span");
      idxBadge.className = "scan-crit-idx";
      idxBadge.textContent = `#${i + 1}`;

      // Type select (all 5 constraint types)
      const typeSel = document.createElement("select");
      typeSel.className = "scan-sel scan-c-type";
      typeSel.setAttribute("aria-label", `Criteria #${i + 1} type`);
      for (const [val, lbl] of SCAN_CRIT_TYPES) {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = t(lbl);
        typeSel.appendChild(o);
      }
      typeSel.value = c.type;
      typeSel.addEventListener("change", () => {
        const wasHrOnly = isUniverseHourlyOnly(scanState.criteria);
        c.type = SCAN_CRIT_TYPE_SET.has(typeSel.value) ? typeSel.value : "macd";
        saveScanPrefs();
        if (wasHrOnly !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
        syncScanControlsUi();
      });

      row.append(opSeg, idxBadge, typeSel);

      const makeTfSel = () => {
        const tfSel = document.createElement("select");
        tfSel.className = "scan-sel mono scan-c-tf";
        tfSel.setAttribute("aria-label", `Criteria #${i + 1} timeframe`);
        for (const tf of ALL_TFS) {
          const o = document.createElement("option");
          o.value = tf;
          o.textContent = tf;
          tfSel.appendChild(o);
        }
        tfSel.value = c.tf;
        tfSel.addEventListener("change", () => {
          if (!TF_META[tfSel.value]) return;
          const wasHrOnly = isUniverseHourlyOnly(scanState.criteria);
          c.tf = tfSel.value;
          saveScanPrefs();
          if (wasHrOnly !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
          syncScanControlsUi();
        });
        return tfSel;
      };

      if (c.type === "macd" || c.type === "ma") {
        // Pair select (MACD cross pair or MA pair)
        const pairSel = document.createElement("select");
        pairSel.className = "scan-sel scan-c-pair";
        pairSel.setAttribute("aria-label", `Criteria #${i + 1} pair`);
        if (c.type === "macd") {
          for (const [val, lbl] of SCAN_MACD_PAIRS) {
            const o = document.createElement("option");
            o.value = val;
            o.textContent = t(lbl);
            pairSel.appendChild(o);
          }
          pairSel.value = c.macdPair;
        } else {
          populateMaPairOptions(pairSel, c.tf, c.maPair);
        }
        pairSel.addEventListener("change", () => {
          if (c.type === "macd") c.macdPair = pairSel.value;
          else c.maPair = pairSel.value;
          saveScanPrefs();
          syncScanControlsUi();
        });
        row.appendChild(pairSel);

        if (c.type === "ma" && c.maPair === "custom") {
          const custWrap = document.createElement("span");
          custWrap.className = "scan-ma-custom";
          const fIn = document.createElement("input");
          fIn.type = "number";
          fIn.className = "corr-win-in scan-c-fast";
          fIn.min = "2";
          fIn.max = "500";
          fIn.step = "1";
          fIn.value = String(c.maFast);
          fIn.setAttribute("aria-label", `Criteria #${i + 1} fast MA`);
          const xSpan = document.createElement("span");
          xSpan.className = "corr-vs";
          xSpan.textContent = "\u00d7";
          const sIn = document.createElement("input");
          sIn.type = "number";
          sIn.className = "corr-win-in scan-c-slow";
          sIn.min = "3";
          sIn.max = "1000";
          sIn.step = "1";
          sIn.value = String(c.maSlow);
          sIn.setAttribute("aria-label", `Criteria #${i + 1} slow MA`);
          fIn.addEventListener("change", () => {
            const v = Math.max(2, Math.min(500, Math.round(Number(fIn.value) || 20)));
            c.maFast = v;
            fIn.value = String(v);
            saveScanPrefs();
          });
          sIn.addEventListener("change", () => {
            const v = Math.max(3, Math.min(1000, Math.round(Number(sIn.value) || 50)));
            c.maSlow = v;
            sIn.value = String(v);
            saveScanPrefs();
          });
          custWrap.append(fIn, xSpan, sIn);
          row.appendChild(custWrap);
        }

        const dirSel = document.createElement("select");
        dirSel.className = "scan-sel scan-c-dir";
        dirSel.setAttribute("aria-label", `Criteria #${i + 1} direction`);
        for (const [val, lbl] of [["both", t("Both")], ["bull", t("Bull \u2191")], ["bear", t("Bear \u2193")]]) {
          const o = document.createElement("option");
          o.value = val;
          o.textContent = lbl;
          dirSel.appendChild(o);
        }
        dirSel.value = c.dir;
        dirSel.addEventListener("change", () => {
          c.dir = dirSel.value;
          saveScanPrefs();
        });

        const tfSel = makeTfSel();

        const winSel = document.createElement("select");
        winSel.className = "scan-sel scan-c-win";
        winSel.setAttribute("aria-label", `Criteria #${i + 1} bar window`);
        for (const [val, lbl] of [["0", t("Current bar")], ["1", t("\u2264 2 bars")], ["2", t("\u2264 3 bars")], ["4", t("\u2264 5 bars")]]) {
          const o = document.createElement("option");
          o.value = val;
          o.textContent = lbl;
          winSel.appendChild(o);
        }
        winSel.value = String(c.barWin);
        winSel.addEventListener("change", () => {
          c.barWin = Number(winSel.value) || 0;
          saveScanPrefs();
        });

        row.append(dirSel, tfSel, winSel);
      } else if (c.type === "ma_dir") {
        const lineSel = document.createElement("select");
        lineSel.className = "scan-sel scan-c-pair";
        lineSel.setAttribute("aria-label", `Criteria #${i + 1} MA line`);
        populateMaDirLineOptions(lineSel, c.tf, c.maDirLine);
        lineSel.addEventListener("change", () => {
          c.maDirLine = lineSel.value;
          saveScanPrefs();
          syncScanControlsUi();
        });
        row.appendChild(lineSel);

        if (c.maDirLine === "custom") {
          const pIn = document.createElement("input");
          pIn.type = "number";
          pIn.className = "corr-win-in scan-c-madir-p";
          pIn.min = "2";
          pIn.max = "1000";
          pIn.step = "1";
          pIn.value = String(c.maDirPeriod);
          pIn.setAttribute("aria-label", `Criteria #${i + 1} custom MA period`);
          pIn.addEventListener("change", () => {
            const v = Math.max(2, Math.min(1000, Math.round(Number(pIn.value) || 20)));
            c.maDirPeriod = v;
            pIn.value = String(v);
            saveScanPrefs();
          });
          row.appendChild(pIn);
        }

        const slopeSel = document.createElement("select");
        slopeSel.className = "scan-sel scan-c-dir";
        slopeSel.setAttribute("aria-label", `Criteria #${i + 1} MA slope direction`);
        for (const [val, lbl] of [["up", t("Upward \u2191")], ["down", t("Downward \u2193")]]) {
          const o = document.createElement("option");
          o.value = val;
          o.textContent = lbl;
          slopeSel.appendChild(o);
        }
        slopeSel.value = c.maDirSlope;
        slopeSel.addEventListener("change", () => {
          c.maDirSlope = slopeSel.value === "down" ? "down" : "up";
          saveScanPrefs();
        });

        const tfSel = makeTfSel();

        const stepsSel = document.createElement("select");
        stepsSel.className = "scan-sel scan-c-win";
        stepsSel.setAttribute("aria-label", `Criteria #${i + 1} consecutive bars`);
        for (const [val, lbl] of [["0", t("1 bar")], ["1", t("2 bars")], ["2", t("3 bars")], ["4", t("5 bars")]]) {
          const o = document.createElement("option");
          o.value = val;
          o.textContent = lbl;
          stepsSel.appendChild(o);
        }
        stepsSel.value = String(c.barWin);
        stepsSel.addEventListener("change", () => {
          c.barWin = Number(stepsSel.value) || 0;
          saveScanPrefs();
        });

        row.append(slopeSel, tfSel, stepsSel);
      } else if (c.type === "macd_val") {
        const lineSel = document.createElement("select");
        lineSel.className = "scan-sel scan-c-pair";
        lineSel.setAttribute("aria-label", `Criteria #${i + 1} MACD line`);
        for (const [val, lbl] of SCAN_MACD_VAL_LINES) {
          const o = document.createElement("option");
          o.value = val;
          o.textContent = t(lbl);
          lineSel.appendChild(o);
        }
        lineSel.value = c.macdValLine;
        lineSel.addEventListener("change", () => {
          c.macdValLine = lineSel.value;
          saveScanPrefs();
        });

        const minIn = document.createElement("input");
        minIn.type = "number";
        minIn.step = "any";
        minIn.className = "scan-num-in scan-c-min";
        minIn.placeholder = t("Min");
        minIn.value = c.macdValMin;
        minIn.setAttribute("aria-label", `Criteria #${i + 1} MACD min`);
        minIn.addEventListener("input", () => { c.macdValMin = minIn.value.trim(); });
        minIn.addEventListener("change", () => {
          c.macdValMin = minIn.value.trim();
          saveScanPrefs();
        });

        const dash = document.createElement("span");
        dash.className = "corr-vs";
        dash.textContent = "\u2013";

        const maxIn = document.createElement("input");
        maxIn.type = "number";
        maxIn.step = "any";
        maxIn.className = "scan-num-in scan-c-max";
        maxIn.placeholder = t("Max");
        maxIn.value = c.macdValMax;
        maxIn.setAttribute("aria-label", `Criteria #${i + 1} MACD max`);
        maxIn.addEventListener("input", () => { c.macdValMax = maxIn.value.trim(); });
        maxIn.addEventListener("change", () => {
          c.macdValMax = maxIn.value.trim();
          saveScanPrefs();
        });

        const tfSel = makeTfSel();
        row.append(lineSel, minIn, dash, maxIn, tfSel);
      } else if (c.type === "mtv") {
        const minIn = document.createElement("input");
        minIn.type = "number";
        minIn.min = "0";
        minIn.step = "any";
        minIn.className = "scan-num-in scan-c-min";
        minIn.placeholder = t("Min");
        minIn.value = c.mtvMin;
        minIn.setAttribute("aria-label", `Criteria #${i + 1} min monthly value`);
        minIn.addEventListener("input", () => { c.mtvMin = minIn.value.trim(); });
        minIn.addEventListener("change", () => {
          c.mtvMin = minIn.value.trim();
          saveScanPrefs();
        });

        const dash = document.createElement("span");
        dash.className = "corr-vs";
        dash.textContent = "\u2013";

        const maxIn = document.createElement("input");
        maxIn.type = "number";
        maxIn.min = "0";
        maxIn.step = "any";
        maxIn.className = "scan-num-in scan-c-max";
        maxIn.placeholder = t("Max");
        maxIn.value = c.mtvMax;
        maxIn.setAttribute("aria-label", `Criteria #${i + 1} max monthly value`);
        maxIn.addEventListener("input", () => { c.mtvMax = maxIn.value.trim(); });
        maxIn.addEventListener("change", () => {
          c.mtvMax = maxIn.value.trim();
          saveScanPrefs();
        });

        const unitSel = document.createElement("select");
        unitSel.className = "scan-sel mono scan-c-unit";
        unitSel.setAttribute("aria-label", `Criteria #${i + 1} monthly value unit`);
        for (const u of ["K", "M", "B"]) {
          const o = document.createElement("option");
          o.value = u;
          o.textContent = u;
          unitSel.appendChild(o);
        }
        unitSel.value = c.mtvUnit;
        unitSel.addEventListener("change", () => {
          c.mtvUnit = Object.prototype.hasOwnProperty.call(SCAN_MTV_UNITS, unitSel.value) ? unitSel.value : "M";
          saveScanPrefs();
        });

        row.append(minIn, dash, maxIn, unitSel);
      }

      // Remove button
      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "scan-crit-rm";
      rmBtn.textContent = "\u00d7";
      rmBtn.title = isZh() ? `移除条件 #${i + 1}` : `Remove criteria #${i + 1}`;
      rmBtn.setAttribute("aria-label", rmBtn.title);
      rmBtn.addEventListener("click", () => removeScanCriterion(i));

      row.appendChild(rmBtn);
      frag.appendChild(row);
    }
    scanExtraCritsEl.appendChild(frag);
  }

  function syncScanControlsUi() {
    const c0 = primaryScanCrit();
    const multi = scanState.criteria.length > 1;
    const isCross = c0.type === "macd" || c0.type === "ma";
    if (scanC1IdxEl) scanC1IdxEl.hidden = !multi;
    if (scanC1RmBtn) scanC1RmBtn.hidden = !multi;
    if (scanTypeSeg) {
      scanTypeSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.stype === c0.type);
      });
    }
    if (scanMacdGrp) scanMacdGrp.hidden = c0.type !== "macd";
    if (scanMaGrp) scanMaGrp.hidden = c0.type !== "ma";
    if (scanMaDirGrp) scanMaDirGrp.hidden = c0.type !== "ma_dir";
    if (scanMacdValGrp) scanMacdValGrp.hidden = c0.type !== "macd_val";
    if (scanMtvGrp) scanMtvGrp.hidden = c0.type !== "mtv";
    if (scanDirGrp) scanDirGrp.hidden = !isCross;
    if (scanTfGrp) scanTfGrp.hidden = c0.type === "mtv";
    if (scanWinGrp) scanWinGrp.hidden = !(isCross || c0.type === "ma_dir");
    if (scanMacdPairSel) scanMacdPairSel.value = c0.macdPair;
    populateScanMaPairs();
    if (scanMaCustomWrap) scanMaCustomWrap.hidden = c0.type !== "ma" || c0.maPair !== "custom";
    if (scanMaFastIn && document.activeElement !== scanMaFastIn) scanMaFastIn.value = String(c0.maFast);
    if (scanMaSlowIn && document.activeElement !== scanMaSlowIn) scanMaSlowIn.value = String(c0.maSlow);
    if (scanMaDirCustomWrap) scanMaDirCustomWrap.hidden = c0.type !== "ma_dir" || c0.maDirLine !== "custom";
    if (scanMaDirPIn && document.activeElement !== scanMaDirPIn) scanMaDirPIn.value = String(c0.maDirPeriod);
    if (scanMaDirSeg) {
      scanMaDirSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.smd === c0.maDirSlope);
      });
    }
    if (scanMacdValLineSel) scanMacdValLineSel.value = c0.macdValLine;
    if (scanMacdValMinIn && document.activeElement !== scanMacdValMinIn) scanMacdValMinIn.value = c0.macdValMin;
    if (scanMacdValMaxIn && document.activeElement !== scanMacdValMaxIn) scanMacdValMaxIn.value = c0.macdValMax;
    if (scanMtvMinIn && document.activeElement !== scanMtvMinIn) scanMtvMinIn.value = c0.mtvMin;
    if (scanMtvMaxIn && document.activeElement !== scanMtvMaxIn) scanMtvMaxIn.value = c0.mtvMax;
    if (scanMtvUnitSel) scanMtvUnitSel.value = c0.mtvUnit;
    if (scanDirSeg) {
      scanDirSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.sdir === c0.dir);
      });
    }
    if (scanTfSeg) {
      scanTfSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.stf === c0.tf);
      });
    }
    if (scanTfSel) scanTfSel.value = c0.tf;
    if (scanWinLblEl) {
      scanWinLblEl.textContent = c0.type === "ma_dir" ? t("Bars") : t("Bar");
    }
    if (scanWinSeg) {
      const winLabels = c0.type === "ma_dir"
        ? { 0: t("1 bar"), 1: t("2 bars"), 2: t("3 bars"), 4: t("5 bars") }
        : { 0: t("Current bar"), 1: t("\u2264 2 bars"), 2: t("\u2264 3 bars"), 4: t("\u2264 5 bars") };
      scanWinSeg.querySelectorAll("button").forEach((b) => {
        const w = Number(b.dataset.swin);
        b.classList.toggle("active", w === c0.barWin);
        if (winLabels[w]) b.textContent = winLabels[w];
      });
    }
    if (scanAddCritBtn) {
      scanAddCritBtn.disabled = scanState.criteria.length >= SCAN_MAX_CRITERIA;
      scanAddCritBtn.textContent = t("+ Add Criteria");
    }
    renderExtraCriteriaRows();
    if (scanLogicBarEl) {
      scanLogicBarEl.hidden = !multi;
      if (multi) {
        if (scanExprPillEl) scanExprPillEl.textContent = formatCriteriaExpr(scanState.criteria);
        if (scanLogicQuickEl) {
          const ops = scanState.criteria.slice(1).map((c) => c.op);
          const allAnd = ops.every((o) => o === "and");
          const allOr = ops.every((o) => o === "or");
          scanLogicQuickEl.querySelectorAll("button").forEach((b) => {
            b.classList.toggle("active", (b.dataset.slogic === "and" && allAnd) || (b.dataset.slogic === "or" && allOr));
          });
        }
      }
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

  function scanEvalMaDir(bars, sym, tf, maSel, customPeriod, slopeDir, steps = 1) {
    const n = Array.isArray(bars) ? bars.length : 0;
    const reqSteps = Math.max(1, Math.min(20, Number(steps) || 1));
    if (n < reqSteps + 2) return [];
    const wantUp = slopeDir !== "down";

    const targets = []; // [maIdxOrNull, period]
    if (maSel === "custom") {
      const p = Math.max(2, Math.min(1000, Math.round(Number(customPeriod) || 20)));
      targets.push([null, p]);
    } else {
      const periods = getMaPeriods(tf, sym);
      if (!periods || !periods.length) return [];
      if (maSel === "all") {
        let idxs = [];
        for (let k = 0; k < periods.length; k++) {
          if (MAS[k] && MAS[k].enabled) idxs.push(k);
        }
        if (!idxs.length) idxs = periods.map((_, idx) => idx);
        for (const k of idxs) if (periods[k] > 0) targets.push([k, periods[k]]);
      } else {
        const k = Number(maSel);
        if (Number.isInteger(k) && k >= 0 && k < periods.length && periods[k] > 0) {
          targets.push([k, periods[k]]);
        }
      }
    }
    if (!targets.length) return [];

    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + bars[i][4];

    const matched = [];
    for (let ti = 0; ti < targets.length; ti++) {
      const [maIdx, p] = targets[ti];
      if (n < p + reqSteps) {
        if (maSel === "all") return [];
        continue;
      }
      let ok = true;
      for (let s = 0; s < reqSteps; s++) {
        const iCur = n - 1 - s;
        const iPrv = n - 2 - s;
        const curV = (prefix[iCur + 1] - prefix[iCur + 1 - p]) / p;
        const prvV = (prefix[iPrv + 1] - prefix[iPrv + 1 - p]) / p;
        if (!Number.isFinite(curV) || !Number.isFinite(prvV)) { ok = false; break; }
        if (wantUp ? !(curV > prvV) : !(curV < prvV)) { ok = false; break; }
      }
      if (!ok) {
        if (maSel === "all") return [];
        continue;
      }
      const curV = (prefix[n] - prefix[n - p]) / p;
      const prvV = (prefix[n - 1] - prefix[n - 1 - p]) / p;
      const pctDiff = prvV > 0 ? ((curV - prvV) / prvV) * 100 : NaN;
      const pctTxt = Number.isFinite(pctDiff) ? ` (${pctDiff >= 0 ? "+" : ""}${pctDiff.toFixed(2)}%)` : "";
      matched.push({ k: maIdx, p, curV, pctTxt });
    }
    if (!matched.length) return [];

    const first = matched[0];
    const dirWord = wantUp ? "Up" : "Down";
    const stepTag = reqSteps > 1 ? ` (${reqSteps}b)` : "";
    const pairLabel = maSel === "all"
      ? `All MAs ${dirWord}${stepTag}`
      : (first.k !== null ? `MA${first.k + 1}(${first.p}) ${dirWord}${stepTag}` : `MA(${first.p}) ${dirWord}${stepTag}`);
    const detail = maSel === "all"
      ? matched.slice(0, 3).map((m) => `MA${m.p} ${fmtSymFull(sym, m.curV)}${m.pctTxt}`).join(" / ")
      : `MA${first.p} ${fmtSymFull(sym, first.curV)}${first.pctTxt}`;
    const lastBar = bars[n - 1];
    return [{
      kind: "ma",
      subkind: "ma_dir",
      maIdx: first.k,
      period: first.p,
      pairLabel,
      bull: wantUp,
      barsAgo: 0,
      barIdx: n - 1,
      barLabel: lastBar[0] || (Number.isFinite(lastBar[8]) ? formatLocalDateTime(lastBar[8]) : ""),
      detail,
    }];
  }

  function scanEvalMacdVal(bars, lineMode, minVal, maxVal) {
    const n = Array.isArray(bars) ? bars.length : 0;
    if (n < MACD_SLOW) return [];
    const hasMin = minVal !== null && minVal !== undefined && Number.isFinite(minVal);
    const hasMax = maxVal !== null && maxVal !== undefined && Number.isFinite(maxVal);
    if (!hasMin && !hasMax) return [];
    const closes = new Array(n);
    for (let i = 0; i < n; i++) closes[i] = bars[i][4];
    const { line, sig } = computeMacdArrays(closes, MACD_FAST, MACD_SLOW, MACD_SIGNAL);
    const mLine = line[n - 1];
    const mSig = sig[n - 1];
    const mHist = (mLine !== null && mSig !== null) ? (mLine - mSig) : null;
    const inRng = (v) => Number.isFinite(v) && (!hasMin || v >= minVal) && (!hasMax || v <= maxVal);

    let ok = false;
    let refVal = 0;
    let pairLabel = "";
    if (lineMode === "sig") {
      ok = mSig !== null && inRng(mSig);
      refVal = mSig || 0;
      pairLabel = `Sig ${fmtMacd(mSig, Math.max(Math.abs(mSig || 0), 1e-6))}`;
    } else if (lineMode === "both") {
      ok = mLine !== null && mSig !== null && inRng(mLine) && inRng(mSig);
      refVal = mLine || 0;
      const sp = Math.max(Math.abs(mLine || 0), Math.abs(mSig || 0), 1e-6);
      pairLabel = `MACD ${fmtMacd(mLine, sp)} / Sig ${fmtMacd(mSig, sp)}`;
    } else if (lineMode === "hist") {
      ok = mHist !== null && inRng(mHist);
      refVal = mHist || 0;
      pairLabel = `Hist ${fmtMacd(mHist, Math.max(Math.abs(mHist || 0), 1e-6))}`;
    } else {
      ok = mLine !== null && inRng(mLine);
      refVal = mLine || 0;
      pairLabel = `MACD ${fmtMacd(mLine, Math.max(Math.abs(mLine || 0), 1e-6))}`;
    }
    if (!ok) return [];
    const spanRef = Math.max(Math.abs(mLine || 0), Math.abs(mSig || 0), 1e-6);
    const detail = mSig !== null
      ? `MACD ${fmtMacd(mLine, spanRef)} / Sig ${fmtMacd(mSig, spanRef)}`
      : `MACD ${fmtMacd(mLine, spanRef)}`;
    const lastBar = bars[n - 1];
    return [{
      kind: "macd",
      subkind: "macd_val",
      pairLabel,
      bull: refVal >= 0,
      barsAgo: 0,
      barIdx: n - 1,
      barLabel: lastBar[0] || (Number.isFinite(lastBar[8]) ? formatLocalDateTime(lastBar[8]) : ""),
      detail,
    }];
  }

  function scanEvalMtv(dailyBars, sym, minRaw, maxRaw) {
    if (!Array.isArray(dailyBars) || !dailyBars.length) return [];
    const mtvVal = computeMonthlyTradingValue(dailyBars, sym);
    const lastDate = String(dailyBars[dailyBars.length - 1][0] || "");
    return evalMtvRange(mtvVal, sym, minRaw, maxRaw, lastDate);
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
    const list = Array.isArray(m.critHits) && m.critHits.length ? m.critHits : [m];
    if (maximizedPane) maximizedPane = null;
    if (list.some((x) => x.kind === "macd")) {
      if (!showMacd) toggleMacd();
      else if (paneMinimized.macd) { paneMinimized.macd = false; savePaneMinimized({ macd: false }); }
    }
    if (list.some((x) => x.kind === "ma") && !showMa) toggleMa();
    if (typeof isAndroidApp === "function" && isAndroidApp() && typeof setAndroidTab === "function") {
      setAndroidTab("chart");
    }
    setSymbol(m.sym.id, false);
    const targetTf = m.chartTf || (TF_META[m.tf] ? m.tf : "1D");
    if (timeframe !== targetTf && TF_META[targetTf]) {
      setTimeframe(targetTf);
    }
    const toastSummary = list.length > 1
      ? list.map((x) => (x.subkind === "mtv" ? x.pairLabel : `${x.tf} ${x.pairLabel}`)).join(" + ")
      : (m.subkind === "mtv" ? m.pairLabel : `${m.tf} \u00b7 ${m.pairLabel}`);
    showToast(`${m.sym.label} (${toastSummary})`);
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
      symLine.appendChild(symSpan);

      const critList = Array.isArray(m.critHits) && m.critHits.length ? m.critHits : [m];
      const showTfTag = Boolean(m.multiTf || critList.length > 1);
      if (critList.length === 1) {
        const subk = m.subkind || m.kind;
        if (showTfTag) {
          const tfPill = document.createElement("span");
          tfPill.className = "scan-pill tf-tag";
          tfPill.textContent = m.tf;
          symLine.appendChild(tfPill);
        }
        if (subk === "mtv") {
          const valPill = document.createElement("span");
          valPill.className = "scan-pill kind";
          valPill.textContent = m.pairLabel;
          const tagPill = document.createElement("span");
          tagPill.className = "scan-pill cur";
          tagPill.textContent = "30D";
          symLine.append(valPill, tagPill);
        } else if (subk === "ma_dir") {
          const dirPill = document.createElement("span");
          dirPill.className = "scan-pill " + (m.bull ? "bull" : "bear");
          dirPill.textContent = t(m.bull ? "Upward \u2191" : "Downward \u2193");
          const kindPill = document.createElement("span");
          kindPill.className = "scan-pill kind";
          kindPill.textContent = m.pairLabel;
          symLine.append(dirPill, kindPill);
        } else if (subk === "macd_val") {
          const valPill = document.createElement("span");
          valPill.className = "scan-pill " + (m.bull ? "bull" : "bear");
          valPill.textContent = m.pairLabel;
          const barPill = document.createElement("span");
          barPill.className = "scan-pill cur";
          barPill.textContent = t("Current bar");
          symLine.append(valPill, barPill);
        } else {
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

          symLine.append(dirPill, kindPill, barPill);
        }
      } else {
        for (let ci = 0; ci < critList.length; ci++) {
          const ch = critList[ci];
          const subk = ch.subkind || ch.kind;
          const pill = document.createElement("span");
          if (subk === "mtv") {
            pill.className = "scan-pill kind";
            pill.textContent = ch.pairLabel;
            pill.title = `${ch.detail}${ch.barLabel ? ` (${ch.barLabel})` : ""}`;
          } else if (subk === "ma_dir") {
            pill.className = "scan-pill " + (ch.bull ? "bull" : "bear");
            pill.textContent = `${ch.tf} ${ch.bull ? "\u2191" : "\u2193"} ${ch.pairLabel}`;
            pill.title = `${ch.tf} \u00b7 ${ch.detail} (${ch.barLabel})`;
          } else if (subk === "macd_val") {
            pill.className = "scan-pill " + (ch.bull ? "bull" : "bear");
            pill.textContent = `${ch.tf} ${ch.pairLabel}`;
            pill.title = `${ch.tf} \u00b7 ${ch.detail} (${ch.barLabel})`;
          } else {
            pill.className = "scan-pill " + (ch.bull ? "bull" : "bear");
            const barTag = ch.barsAgo === 0 ? t("Cur") : `${ch.barsAgo}b`;
            pill.textContent = `${ch.tf} ${ch.bull ? "\u2191" : "\u2193"} ${ch.pairLabel} \u00b7 ${barTag}`;
            pill.title = `${ch.tf} \u00b7 ${ch.detail} (${ch.barLabel})`;
          }
          symLine.appendChild(pill);
        }
      }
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

  function updateScanStatusLine(done, total, tf, skipped, cancelled, startMs = 0, filtered = 0) {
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
      if (filtered > 0) tailParts.push(isZh() ? `校验过滤 ${filtered}` : `${filtered} filtered`);
      if (cancelled) tailParts.push(isZh() ? "已停止" : "stopped");
      const tail = tailParts.length ? ` (${tailParts.join(", ")})` : "";
      scanStatusTxt.textContent = t(`Scanned ${done}/${total} in ${tf} \u00b7 ${scanMatches.length} match${scanMatches.length === 1 ? "" : "es"}${tail}`);
    }
  }

  async function runSignalScan() {
    const myGen = ++scanGen;
    const c0 = primaryScanCrit();
    // Sync primary numeric inputs before snapshotting
    if (c0.type === "ma" && c0.maPair === "custom") {
      if (scanMaFastIn) c0.maFast = Math.max(2, Math.min(500, Math.round(Number(scanMaFastIn.value) || 20)));
      if (scanMaSlowIn) c0.maSlow = Math.max(3, Math.min(1000, Math.round(Number(scanMaSlowIn.value) || 50)));
    } else if (c0.type === "ma_dir" && c0.maDirLine === "custom") {
      if (scanMaDirPIn) c0.maDirPeriod = Math.max(2, Math.min(1000, Math.round(Number(scanMaDirPIn.value) || 20)));
    } else if (c0.type === "macd_val") {
      if (scanMacdValMinIn) c0.macdValMin = scanMacdValMinIn.value.trim();
      if (scanMacdValMaxIn) c0.macdValMax = scanMacdValMaxIn.value.trim();
    } else if (c0.type === "mtv") {
      if (scanMtvMinIn) c0.mtvMin = scanMtvMinIn.value.trim();
      if (scanMtvMaxIn) c0.mtvMax = scanMtvMaxIn.value.trim();
    }
    const crits = scanState.criteria.map((c, idx) => {
      const copy = { ...c, op: idx === 0 ? "and" : (c.op === "or" ? "or" : "and") };
      if (copy.type === "ma" && copy.maPair === "custom") {
        const f = Math.max(2, Math.min(500, Math.round(Number(copy.maFast) || 20)));
        const s = Math.max(2, Math.min(1000, Math.round(Number(copy.maSlow) || 50)));
        copy.maFast = Math.min(f, s);
        copy.maSlow = Math.max(f, s);
      } else if (copy.type === "ma_dir" && copy.maDirLine === "custom") {
        copy.maDirPeriod = Math.max(2, Math.min(1000, Math.round(Number(copy.maDirPeriod) || 20)));
      }
      return copy;
    });
    for (let i = 0; i < crits.length; i++) {
      const c = crits[i];
      if (c.type === "ma" && c.maPair === "custom" && c.maFast === c.maSlow) {
        showToast(isZh() ? `条件 #${i + 1} 的快慢均线周期必须不同` : `Criteria #${i + 1}: Fast and Slow MA periods must be different`);
        return;
      }
      if (c.type === "macd_val") {
        const lo = parseOptNum(c.macdValMin);
        const hi = parseOptNum(c.macdValMax);
        if (Number.isNaN(lo) || Number.isNaN(hi) || (lo === null && hi === null)) {
          showToast(isZh() ? `条件 #${i + 1}：请填写有效的 MACD 最小值或最大值` : `Criteria #${i + 1}: Enter a valid Min and/or Max MACD value`);
          return;
        }
        if (lo !== null && hi !== null && lo > hi) {
          showToast(isZh() ? `条件 #${i + 1}：最小值不能大于最大值` : `Criteria #${i + 1}: Min value must be \u2264 Max value`);
          return;
        }
      }
      if (c.type === "mtv") {
        const lo = parseOptNum(c.mtvMin);
        const hi = parseOptNum(c.mtvMax);
        if (Number.isNaN(lo) || Number.isNaN(hi) || (lo === null && hi === null)) {
          showToast(isZh() ? `条件 #${i + 1}：请填写有效的月成交额范围` : `Criteria #${i + 1}: Enter a valid Min and/or Max monthly value`);
          return;
        }
        if ((lo !== null && lo < 0) || (hi !== null && hi < 0)) {
          showToast(isZh() ? `条件 #${i + 1}：月成交额不能为负数` : `Criteria #${i + 1}: Monthly value cannot be negative`);
          return;
        }
        if (lo !== null && hi !== null && lo > hi) {
          showToast(isZh() ? `条件 #${i + 1}：最小值不能大于最大值` : `Criteria #${i + 1}: Min value must be \u2264 Max value`);
          return;
        }
      }
    }
    for (let i = 0; i < crits.length; i++) {
      if (crits[i].type === "ma" && crits[i].maPair === "custom") {
        scanState.criteria[i].maFast = crits[i].maFast;
        scanState.criteria[i].maSlow = crits[i].maSlow;
      }
    }
    const scope = scanState.scope;
    const cacheOnlyPref = Boolean(scanState.cacheOnly);
    const tfSummary = summarizeScanTfs(crits);
    const distinctTfs = [];
    for (let i = 0; i < crits.length; i++) {
      const tag = crits[i].type === "mtv" ? "30D" : crits[i].tf;
      if (!distinctTfs.includes(tag)) distinctTfs.push(tag);
    }
    const multiTf = distinctTfs.length > 1;
    const allClausesHourlyOnly = isUniverseHourlyOnly(crits);

    saveScanPrefs();
    closeScanWlBar();
    scanLastRunCriteria = describeScanCriteria(crits);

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

    if ((scope === "all_avail" || scope === "crypto_all") && productsFetchState === "idle" && typeof loadCoinbaseProducts === "function") {
      try { await loadCoinbaseProducts(); } catch (_) {}
      if (myGen !== scanGen) return;
    }
    const storeStats = await refreshSyncCacheStats();
    if (myGen !== scanGen) return;

    const syms = scope === "scan_matches"
      ? scanPinnedSyms.slice()
      : getMarketUniverse(scope, { hourlyOnly: allClausesHourlyOnly });

    const total = syms.length;
    if (!total) {
      scanRunning = false;
      scanAbortCtrl = null;
      scanLastSummary = { done: 0, total: 0, tf: tfSummary, skipped: 0, cancelled: false };
      syncScanControlsUi();
      updateScanStatusLine(0, 0, tfSummary, 0, false);
      renderScanResults();
      return;
    }

    const startMs = Date.now();
    let nextIdx = 0;
    let done = 0;
    let skipped = 0;
    let lastRenderMs = 0;
    updateScanStatusLine(0, total, tfSummary, 0, false, startMs);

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

    const isGranCachedForSym = (sym, hr) => {
      if (!hr && sym.provider === "index") return true;
      if (hr && !hasHourlyData(sym)) return false;
      if (activeSymbol && sym.id === activeSymbol.id && (hr ? HOURLY.length >= 200 : (DAILY.length > 0 && dailyFullyLoaded))) return true;
      const st = symbolCache.get(sym.id);
      if (st && (hr ? (st.hourly && st.hourly.length >= 200) : (st.daily && st.daily.length > 0 && st.dailyFullyLoaded))) return true;
      return hr ? storeStats.hourlyKeys.has(sym.id) : storeStats.dailyKeys.has(sym.id);
    };

    const effectiveCacheOnly = Boolean(cacheOnlyPref || scope === "synced_cache");
    const indKeySet = storeStats.indicatorKeys || new Set();
    const hasAnyCacheableCrit = typeof evalMacdFromCachedTf === "function" && crits.some(isCritCacheable);
    let indCacheHits = 0;
    let ohlcFallbacks = 0;
    const fallbackItems = []; // { sym, preHits, preMeta }
    const nowMs = Date.now();
    const todayIso = utcTodayIso();
    const yestIso = addDaysIso(todayIso, -1);

    const evalSingleCritOnOhlc = (c, sym, bars) => {
      const minBars = c.type === "mtv" ? 1 : 4;
      if (!Array.isArray(bars) || bars.length < minBars) return [];
      if (c.type === "macd") return scanEvalMacd(bars, c.macdPair, c.dir, c.barWin);
      if (c.type === "ma") return scanEvalMa(bars, sym, c.tf, c.maPair, c.maFast, c.maSlow, c.dir, c.barWin);
      if (c.type === "ma_dir") return scanEvalMaDir(bars, sym, c.tf, c.maDirLine, c.maDirPeriod, c.maDirSlope, maDirStepsFromWin(c.barWin));
      if (c.type === "macd_val") return scanEvalMacdVal(bars, c.macdValLine, parseOptNum(c.macdValMin), parseOptNum(c.macdValMax));
      if (c.type === "mtv") {
        const mult = SCAN_MTV_UNITS[c.mtvUnit] || 1e6;
        const lo = parseOptNum(c.mtvMin);
        const hi = parseOptNum(c.mtvMax);
        return scanEvalMtv(bars, sym, lo !== null ? lo * mult : null, hi !== null ? hi * mult : null);
      }
      return [];
    };

    const buildMultiMatchObj = (sym, matchedIdx, hitsByIdx, metaByIdx) => {
      if (!matchedIdx || !matchedIdx.length) return null;
      const critHits = [];
      let bestPrice = NaN;
      let bestPrev = NaN;
      for (let i = 0; i < matchedIdx.length; i++) {
        const idx = matchedIdx[i];
        const hits = hitsByIdx[idx];
        if (!Array.isArray(hits) || !hits.length) continue;
        const c = crits[idx];
        const best = hits[0];
        const meta = metaByIdx[idx];
        if (!Number.isFinite(bestPrice) && meta && Number.isFinite(meta.price)) {
          bestPrice = meta.price;
          bestPrev = meta.prevClose;
        }
        critHits.push({
          critIdx: idx,
          tf: c.type === "mtv" ? "30D" : c.tf,
          chartTf: c.type === "mtv" ? "1D" : c.tf,
          kind: best.kind,
          subkind: best.subkind || best.kind,
          neutral: Boolean(best.neutral),
          pairLabel: hits.length > 1 ? `${best.pairLabel} (+${hits.length - 1})` : best.pairLabel,
          bull: best.bull,
          barsAgo: best.barsAgo,
          barLabel: best.barLabel,
          detail: best.detail,
        });
      }
      if (!critHits.length) return null;
      // Pick primary hit: prefer chart-TF non-mtv hit if available, then lowest barsAgo, then criterion order
      let primary = critHits[0];
      for (let i = 1; i < critHits.length; i++) {
        const aMtv = primary.subkind === "mtv";
        const bMtv = critHits[i].subkind === "mtv";
        if (aMtv && !bMtv) primary = critHits[i];
        else if (aMtv === bMtv && critHits[i].barsAgo < primary.barsAgo) primary = critHits[i];
      }
      const chgPct = Number.isFinite(bestPrice) && Number.isFinite(bestPrev) && bestPrev > 0
        ? ((bestPrice - bestPrev) / bestPrev) * 100
        : NaN;
      const detText = critHits.length === 1
        ? primary.detail
        : critHits.map((ch) => (ch.subkind === "mtv" ? ch.detail : `${ch.tf}: ${ch.detail}`)).join(" \u00b7 ");
      return {
        sym,
        tf: primary.tf,
        chartTf: primary.chartTf,
        kind: primary.kind,
        subkind: primary.subkind,
        neutral: primary.neutral,
        pairLabel: primary.pairLabel,
        bull: primary.bull,
        barsAgo: primary.barsAgo,
        barLabel: primary.barLabel,
        detail: detText,
        price: bestPrice,
        chgPct,
        critHits,
        multiTf,
      };
    };

    const buildAndInsertMultiMatch = (sym, matchedIdx, hitsByIdx, metaByIdx) => {
      const m = buildMultiMatchObj(sym, matchedIdx, hitsByIdx, metaByIdx);
      if (m) insertMatch(m);
    };

    const evalOneCritFromIndRec = (crit, indRec, sym, divInfo) => {
      if (crit.type === "mtv") {
        if (!indRec || typeof indRec.mtv !== "number" || !Number.isFinite(indRec.mtv)) return { resolved: false };
        if (!isCachedIndicatorTfFresh(indRec, sym, "1D", divInfo)) return { resolved: false };
        const metaSavedMs = Number((indRec.dMeta && indRec.dMeta.savedMs) || indRec.savedMs || 0);
        if (!effectiveCacheOnly && !(metaSavedMs > 0 && (nowMs - metaSavedMs) <= 12 * 3600 * 1000)) {
          return { resolved: false };
        }
        const mult = SCAN_MTV_UNITS[crit.mtvUnit] || 1e6;
        const lo = parseOptNum(crit.mtvMin);
        const hi = parseOptNum(crit.mtvMax);
        const minRaw = lo !== null ? lo * mult : null;
        const maxRaw = hi !== null ? hi * mult : null;
        const d1 = indRec.tfs && indRec.tfs["1D"];
        const hits = evalMtvRange(indRec.mtv, sym, minRaw, maxRaw, d1 ? d1.lastDay : "");
        let px = d1 ? d1.lastClose : NaN;
        const prevClose = d1 ? d1.prevClose : NaN;
        const liveQ = wlQuotes.get(sym.id);
        if (liveQ && Number.isFinite(liveQ.px) && liveQ.px > 0 && Number.isFinite(px) && Math.abs(px - liveQ.px) / Math.max(1e-9, px) < 0.35) {
          px = liveQ.px;
        }
        return { resolved: true, hits, price: px, prevClose };
      }

      const hr = isHourly(crit.tf);
      if (hr && !hasHourlyData(sym)) return { resolved: true, hits: [] };
      if (!isCritCacheable(crit)) return { resolved: false };
      if (!indRec || !isCachedIndicatorTfFresh(indRec, sym, crit.tf, divInfo)) return { resolved: false };
      const maxAgeMs = hr ? 60 * 60 * 1000 : 12 * 3600 * 1000;
      const metaSavedMs = hr
        ? Number((indRec.hMeta && indRec.hMeta.savedMs) || indRec.savedMs || 0)
        : Number((indRec.dMeta && indRec.dMeta.savedMs) || indRec.savedMs || 0);
      if (!effectiveCacheOnly && !(metaSavedMs > 0 && (nowMs - metaSavedMs) <= maxAgeMs)) {
        return { resolved: false };
      }
      let tfObj = indRec.tfs[crit.tf];
      if (!tfObj || tfObj.n < 4) return { resolved: true, hits: [] };
      const needsMacdEma = crit.type === "macd" || crit.type === "macd_val";
      if (!hr) {
        const liveQ = wlQuotes.get(sym.id);
        if (liveQ && Number.isFinite(liveQ.px) && liveQ.px > 0 && tfObj.lastDay) {
          const liveDate = typeof liveQ.regDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(liveQ.regDate) ? liveQ.regDate : "";
          if (Math.abs(tfObj.lastClose - liveQ.px) / Math.max(1e-9, tfObj.lastClose) < 0.35) {
            if (liveDate && liveDate > tfObj.lastDay && bucketKey(liveDate, crit.tf) > tfObj.lastKey) {
              return { resolved: false };
            }
            if ((!liveDate || liveDate === tfObj.lastDay) && tfObj.lastDay >= yestIso) {
              if (needsMacdEma && !tfObj.emaPrev) return { resolved: false };
              tfObj = patchCachedTfWithLivePx(tfObj, liveQ.px);
            }
          }
        }
      }
      let hits;
      if (crit.type === "macd") {
        hits = evalMacdFromCachedTf(tfObj, crit.macdPair, crit.dir, crit.barWin);
      } else if (crit.type === "ma") {
        hits = evalMaFromCachedTf(tfObj, sym, crit.maPair, crit.dir, crit.barWin);
      } else if (crit.type === "ma_dir") {
        hits = evalMaDirFromCachedTf(tfObj, sym, crit.maDirLine, crit.maDirSlope, maDirStepsFromWin(crit.barWin));
      } else if (crit.type === "macd_val") {
        hits = evalMacdValFromCachedTf(tfObj, crit.macdValLine, parseOptNum(crit.macdValMin), parseOptNum(crit.macdValMax));
      } else {
        hits = [];
      }
      return { resolved: true, hits, price: tfObj.lastClose, prevClose: tfObj.prevClose };
    };

    // --- Phase A: Fast Batched Precomputed Indicator Cache Scan (1 IDB read covers ALL 20 TFs!) ---
    if (hasAnyCacheableCrit && indKeySet.size > 0) {
      const BATCH = 64;
      for (let bi = 0; bi < total; bi += BATCH) {
        if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;
        const slice = syms.slice(bi, bi + BATCH);
        const candIds = [];
        const candDivIds = [];
        for (let i = 0; i < slice.length; i++) {
          const sym = slice[i];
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
          const isAct = Boolean(activeSymbol && sym.id === activeSymbol.id);
          const indRec = (!isAct && !symbolCache.has(sym.id)) ? indMap.get(sym.id) : null;
          const hitsByIdx = new Array(crits.length).fill(null);
          const metaByIdx = new Array(crits.length).fill(null);

          let divInfo = null;
          if (indRec && adjDiv && needsDivAdjust(sym)) {
            const dr = divMap.get(sym.id);
            if (dr && Array.isArray(dr.dividends) && dr.dividends.length) {
              const norm = typeof normalizeDividends === "function" ? normalizeDividends(dr.dividends) : dr.dividends;
              if (norm.length) divInfo = { dividends: norm, tz: typeof dr.tz === "string" && dr.tz ? dr.tz : exchangeTzFor(sym) };
            }
          }

          let anyFromInd = false;
          for (let ci = 0; ci < crits.length; ci++) {
            const c = crits[ci];
            const hr = isCritHourly(c);
            if (hr && !hasHourlyData(sym)) {
              hitsByIdx[ci] = [];
              continue;
            }
            if (indRec) {
              const r = evalOneCritFromIndRec(c, indRec, sym, divInfo);
              if (r.resolved) {
                hitsByIdx[ci] = r.hits;
                metaByIdx[ci] = { price: r.price, prevClose: r.prevClose };
                anyFromInd = true;
              }
            }
          }

          // In cacheOnly mode, mark any unresolved criteria whose OHLC is also uncached as impossible ([])
          let anyUnresolvedLocal = false;
          if (effectiveCacheOnly) {
            for (let ci = 0; ci < crits.length; ci++) {
              if (hitsByIdx[ci] !== null) continue;
              if (isGranCachedForSym(sym, isCritHourly(crits[ci]))) anyUnresolvedLocal = true;
              else hitsByIdx[ci] = [];
            }
          }

          const ev = evaluateCriteriaLogic(crits, hitsByIdx);
          if (ev.state === "false") {
            if (anyFromInd) indCacheHits++;
            else skipped++;
            done++;
          } else if (ev.state === "true" && (ev.allResolved || (effectiveCacheOnly && !anyUnresolvedLocal))) {
            buildAndInsertMultiMatch(sym, ev.matchedIdx, hitsByIdx, metaByIdx);
            if (anyFromInd) indCacheHits++;
            done++;
          } else {
            fallbackItems.push({ sym, preHits: hitsByIdx, preMeta: metaByIdx });
          }
        }

        const now = performance.now();
        if (done === total || now - lastRenderMs > 150) {
          lastRenderMs = now;
          updateScanStatusLine(done, total, tfSummary, skipped, false, startMs);
          if (scanRenderedVer !== scanMatchesVer) renderScanResults();
        }
        if (bi + BATCH < total) await sleep(0);
      }
    } else {
      for (let i = 0; i < total; i++) {
        fallbackItems.push({
          sym: syms[i],
          preHits: new Array(crits.length).fill(null),
          preMeta: new Array(crits.length).fill(null),
        });
      }
    }

    // --- Phase B: Per-Symbol Full-History OHLC Workers (with AND/OR short-circuiting & per-symbol memoization) ---
    const fbTotal = fallbackItems.length;
    const worker = async () => {
      while (myGen === scanGen) {
        const idx = nextIdx++;
        if (idx >= fbTotal) return;
        const item = fallbackItems[idx];
        const sym = item.sym;
        const hitsByIdx = item.preHits.slice();
        const metaByIdx = item.preMeta.slice();
        const barsByTf = new Map();
        let symRawDaily = undefined;
        let symRawHourly = undefined;
        let loadedAnyOhlc = false;
        let hadError = false;

        const getBarsForTf = async (tf) => {
          if (barsByTf.has(tf)) return barsByTf.get(tf);
          const hr = isHourly(tf);
          if (hr && !hasHourlyData(sym)) { barsByTf.set(tf, []); return []; }
          const hasLocal = isGranCachedForSym(sym, hr);
          if (effectiveCacheOnly && !hasLocal) { barsByTf.set(tf, []); return []; }

          let heldNet = false;
          try {
            if (activeSymbol && sym.id === activeSymbol.id && ((hr && HOURLY.length >= 200) || (!hr && DAILY.length > 0 && dailyFullyLoaded))) {
              const b = resampleActive(tf);
              barsByTf.set(tf, b);
              loadedAnyOhlc = true;
              return b;
            }
            if (hr) {
              if (symRawHourly === undefined) {
                if (!effectiveCacheOnly && !hasLocal) {
                  await acquireNet();
                  heldNet = true;
                  if (myGen !== scanGen) { releaseNet(); heldNet = false; return null; }
                }
                const fOpts = { cacheOnly: effectiveCacheOnly, saveToIdb: true, deepHistory: true, maxAgeMs: 60 * 60 * 1000, signal: scanAbortCtrl.signal };
                const raw = await fetchVolHourlyRows(sym, fOpts);
                if (heldNet) { releaseNet(); heldNet = false; }
                if (myGen !== scanGen) return null;
                let divTbl = null;
                if (raw && raw.length && adjDiv && needsDivAdjust(sym)) {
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
                symRawHourly = { rows: raw || [], divTbl };
              }
              const b = symRawHourly.rows.length ? resampleHourly(symRawHourly.rows, tf, symRawHourly.divTbl) : [];
              barsByTf.set(tf, b);
              if (b.length) loadedAnyOhlc = true;
              return b;
            } else {
              if (symRawDaily === undefined) {
                if (!effectiveCacheOnly && !hasLocal) {
                  await acquireNet();
                  heldNet = true;
                  if (myGen !== scanGen) { releaseNet(); heldNet = false; return null; }
                }
                const fOpts = { cacheOnly: effectiveCacheOnly, saveToIdb: true, deepHistory: true, maxAgeMs: 12 * 3600 * 1000, signal: scanAbortCtrl.signal };
                let src = await fetchCorrDailyRows(sym, fOpts);
                if (heldNet) { releaseNet(); heldNet = false; }
                if (myGen !== scanGen) return null;
                if (src && src.length) {
                  const liveQ = wlQuotes.get(sym.id);
                  if (liveQ && Number.isFinite(liveQ.px) && liveQ.px > 0) {
                    const last = src[src.length - 1];
                    const liveDate = typeof liveQ.regDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(liveQ.regDate) ? liveQ.regDate : "";
                    if (Math.abs(last[4] - liveQ.px) / Math.max(1e-9, last[4]) < 0.35) {
                      if (liveDate && liveDate > last[0] && liveDate <= addDaysIso(last[0], 4)) {
                        src = src.concat([[liveDate, last[4], Math.max(last[4], liveQ.px), Math.min(last[4], liveQ.px), liveQ.px, 0]]);
                      } else if ((!liveDate || liveDate === last[0]) && last[0] >= yestIso) {
                        src = src.slice();
                        src[src.length - 1] = [last[0], last[1], Math.max(last[2], liveQ.px), Math.min(last[3], liveQ.px), liveQ.px, last[5]];
                      }
                    }
                  }
                }
                symRawDaily = src || [];
              }
              const b = symRawDaily.length ? resampleDaily(symRawDaily, tf) : [];
              barsByTf.set(tf, b);
              if (b.length) loadedAnyOhlc = true;
              return b;
            }
          } catch (_) {
            if (heldNet) { releaseNet(); heldNet = false; }
            if (myGen !== scanGen) return null;
            hadError = true;
            barsByTf.set(tf, []);
            return [];
          }
        };

        try {
          const clauses = buildCriteriaClauses(crits);
          for (let clIdx = 0; clIdx < clauses.length; clIdx++) {
            if (myGen !== scanGen) return;
            const cl = clauses[clIdx];
            // Check if this AND-clause is already dead (false)
            let clDead = false;
            for (let j = 0; j < cl.length; j++) {
              const r = hitsByIdx[cl[j]];
              if (Array.isArray(r) && r.length === 0) { clDead = true; break; }
            }
            if (clDead) continue;

            for (let j = 0; j < cl.length; j++) {
              const ci = cl[j];
              if (hitsByIdx[ci] !== null) continue;
              const c = crits[ci];
              const reqTf = c.type === "mtv" ? "1D" : c.tf;
              const bars = await getBarsForTf(reqTf);
              if (myGen !== scanGen || bars === null) return;
              const minBars = c.type === "mtv" ? 1 : 4;
              if (!bars.length || bars.length < minBars) {
                hitsByIdx[ci] = [];
                clDead = true;
                break; // short-circuit AND clause immediately!
              }
              const hits = evalSingleCritOnOhlc(c, sym, bars);
              hitsByIdx[ci] = hits;
              const lastBar = bars[bars.length - 1];
              const prevBar = bars.length >= 2 ? bars[bars.length - 2] : lastBar;
              metaByIdx[ci] = { price: lastBar[4], prevClose: prevBar[4] };
              if (!hits.length) {
                clDead = true;
                break; // short-circuit AND clause immediately!
              }
            }
          }

          if (myGen !== scanGen) return;
          if (loadedAnyOhlc) ohlcFallbacks++;
          const anyEval = loadedAnyOhlc || item.preHits.some((h) => Array.isArray(h));
          const ev = evaluateCriteriaLogic(crits, hitsByIdx);
          if (ev.state === "true") {
            buildAndInsertMultiMatch(sym, ev.matchedIdx, hitsByIdx, metaByIdx);
          } else if (!anyEval || hadError) {
            skipped++;
          }

          // Background-populate indicator cache for locally cached OHLC symbols that missed Phase A
          if (hasAnyCacheableCrit && loadedAnyOhlc && supportsCandleCache(sym) && !(activeSymbol && sym.id === activeSymbol.id)) {
            if (symRawDaily !== undefined && isGranCachedForSym(sym, false)) {
              idbGetRecord("daily", sym.id).then((rawRec) => {
                if (!rawRec || !Array.isArray(rawRec.rows) || !rawRec.rows.length) return;
                const afMap = Array.isArray(rawRec.altFixes) && rawRec.altFixes.length ? new Map(rawRec.altFixes) : null;
                saveDailyIndicatorsForSymbol(sym, rawRec.rows, afMap).catch(() => {});
              }).catch(() => {});
            }
            if (symRawHourly !== undefined && isGranCachedForSym(sym, true)) {
              idbGetRecord("hourly", sym.id).then((rawRec) => {
                if (!rawRec || !Array.isArray(rawRec.rows) || !rawRec.rows.length) return;
                saveHourlyIndicatorsForSymbol(sym, rawRec.rows).catch(() => {});
              }).catch(() => {});
            }
          }
        } catch (_) {
          if (myGen !== scanGen) return;
          skipped++;
        }

        done++;
        const now = performance.now();
        if (done === total || now - lastRenderMs > 150) {
          lastRenderMs = now;
          updateScanStatusLine(done, total, tfSummary, skipped, false, startMs);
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

    // --- Phase C: Post-Scan Candidate Verification (Live Quotes + Missing Dividends + Hourly Tip) ---
    // Ensures matched symbols reflect the exact dividend-adjusted & live OHLC values the chart will display
    // when opened, filtering out stale or unadjusted false positives without slowing down the full-universe scan.
    let verifyChecked = 0;
    let verifyDropped = 0;
    const SCAN_VERIFY_MAX = 250;
    const SCAN_VERIFY_DAILY_FRESH_MS = 60 * 1000;
    const SCAN_VERIFY_HOURLY_FRESH_MS = 5 * 60 * 1000;
    if (scanMatches.length > 0 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      const cands = scanMatches.slice(0, SCAN_VERIFY_MAX);
      const restMatches = scanMatches.slice(SCAN_VERIFY_MAX);
      const hasAnyIndicatorCrit = crits.some((c) => c.type !== "mtv");
      const hasAnyDailyCrit = crits.some((c) => !isCritHourly(c));
      const hasAnyHourlyCrit = crits.some((c) => isCritHourly(c));
      const candIds = cands.map((m) => m.sym.id);
      const divCandIds = (adjDiv && hasAnyIndicatorCrit)
        ? cands.filter((m) => needsDivAdjust(m.sym)).map((m) => m.sym.id)
        : [];
      const [dRecMap, hRecMap, divRecMap] = await Promise.all([
        (hasAnyDailyCrit || divCandIds.length) ? idbGetMany("daily", candIds) : Promise.resolve(new Map()),
        hasAnyHourlyCrit ? idbGetMany("hourly", candIds) : Promise.resolve(new Map()),
        divCandIds.length ? idbGetDivMany(divCandIds) : Promise.resolve(new Map()),
      ]);
      if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;

      const vNowMs = Date.now();
      const vCurHour = nowHourTs();
      const workItems = [];
      const cnbcBatchSyms = [];
      const qqBatchSyms = [];
      let wantIdxBatch = false;

      for (let i = 0; i < cands.length; i++) {
        const m = cands[i];
        const sym = m.sym;
        const isAct = Boolean(activeSymbol && sym.id === activeSymbol.id);
        const dRec = dRecMap.get(sym.id) || null;
        const hRec = hRecMap.get(sym.id) || null;
        const divRec = divRecMap.get(sym.id) || null;

        let needDiv = false;
        if (!isAct && adjDiv && hasAnyIndicatorCrit && needsDivAdjust(sym) && typeof ensureDividendRecordCached === "function") {
          const cut = dRec && Array.isArray(dRec.rows) && dRec.rows.length ? String(dRec.rows[dRec.rows.length - 1][0] || todayIso) : todayIso;
          if (!divRec || !Array.isArray(divRec.dividends)) {
            needDiv = true;
          } else if (typeof isDivRecordFresh === "function" && !isDivRecordFresh(Number(divRec.savedMs) || 0, String(divRec.savedDate || ""), Number(divRec.v) || 1, divRec.dividends, String(divRec.source || ""), cut)) {
            needDiv = true;
          }
        }

        let needDailyQuote = false;
        let needDailyFull = false;
        if (!isAct && hasAnyDailyCrit && sym.provider !== "fng") {
          if (sym.provider === "index") {
            const idxStale = hasCryptoIndexApi() && (!dRec || !Array.isArray(dRec.rows) || hasMissingRecentDailyGap(dRec.rows) || !dRec.savedMs || (vNowMs - dRec.savedMs) > SCAN_VERIFY_DAILY_FRESH_MS);
            if (idxStale) {
              needDailyFull = true;
            } else if (!sym.benchCol && (!cryptoIdxLastFetchMs || (vNowMs - cryptoIdxLastFetchMs) > SCAN_VERIFY_DAILY_FRESH_MS)) {
              needDailyQuote = true;
              wantIdxBatch = true;
            }
          } else {
            const wantDVer = dailyHistVerFor(sym);
            const verStale = usesAltBars(sym) && (!dRec || dRec.histVer !== wantDVer);
            const stale = verStale || !dRec || !Array.isArray(dRec.rows) || dRec.rows.length < 2 || !dRec.savedMs || (vNowMs - dRec.savedMs) > SCAN_VERIFY_DAILY_FRESH_MS;
            if (stale) {
              if (sym.provider === "cnbc" && !sym.cnbcDailyOnly && !usesAltBars(sym) && dRec && Array.isArray(dRec.rows) && dRec.rows.length >= 2) {
                needDailyQuote = true;
                cnbcBatchSyms.push(sym);
              } else if (sym.provider === "qq" && sym.qqSym && dRec && Array.isArray(dRec.rows) && dRec.rows.length >= 2) {
                needDailyQuote = true;
                qqBatchSyms.push(sym);
              } else {
                needDailyFull = true;
              }
            }
          }
        }

        let needHourly = false;
        if (!isAct && hasAnyHourlyCrit && hasHourlyData(sym)) {
          const wantHVer = hourlyHistVerFor(sym);
          const hVerStale = usesAltBars(sym) && (!hRec || hRec.histVer !== wantHVer);
          const hStale = hVerStale || !hRec || !Array.isArray(hRec.rows) || !hRec.rows.length || !hRec.savedMs || (vNowMs - hRec.savedMs) > SCAN_VERIFY_HOURLY_FRESH_MS || (Number.isFinite(hRec.latestTs) && hRec.latestTs < vCurHour);
          if (hStale) needHourly = true;
        }

        if (needDiv || needDailyQuote || needDailyFull || needHourly) {
          workItems.push({
            candIdx: i,
            match: m,
            sym,
            dRec,
            hRec,
            divRec,
            needDiv,
            needDailyQuote,
            needDailyFull,
            needHourly,
            dailyDirty: false,
            divDirty: false,
            hourlyDirty: false,
          });
        }
      }

      if (workItems.length > 0) {
        verifyChecked = workItems.length;
        const vTotal = workItems.length;
        let vDone = 0;
        const setVerifyStatus = () => {
          if (scanStatusTxt) {
            scanStatusTxt.textContent = isZh()
              ? `正在校验 ${vDone}/${vTotal} 个匹配标的（实时行情与复权分红）…`
              : `Verifying ${vDone}/${vTotal} match${vTotal === 1 ? "" : "es"} (live data & dividends)\u2026`;
          }
          if (scanProgFill) scanProgFill.style.width = `${Math.min(100, Math.round((vDone / Math.max(1, vTotal)) * 100))}%`;
        };
        setVerifyStatus();

        // Stage C1: Fast batch live quotes (CNBC 50/req, Tencent 60/req, TradingView crypto indices)
        const cnbcQMap = new Map();
        const qqQMap = new Map();
        const batchJobs = [];
        if (wantIdxBatch && typeof fetchCryptoIndexBatch === "function") {
          batchJobs.push(fetchCryptoIndexBatch(false).catch(() => {}));
        }
        if (cnbcBatchSyms.length && typeof fetchCnbcBatchDailyQuotes === "function") {
          for (let bi = 0; bi < cnbcBatchSyms.length; bi += 50) {
            const chunk = cnbcBatchSyms.slice(bi, bi + 50);
            batchJobs.push(
              fetchCnbcBatchDailyQuotes(chunk, scanAbortCtrl.signal).then((qm) => {
                for (const [k, v] of qm) cnbcQMap.set(k, v);
              }).catch(() => {})
            );
          }
        }
        if (qqBatchSyms.length && typeof fetchQqBatchDailyQuotes === "function") {
          for (let bi = 0; bi < qqBatchSyms.length; bi += 60) {
            const chunk = qqBatchSyms.slice(bi, bi + 60);
            batchJobs.push(
              fetchQqBatchDailyQuotes(chunk, scanAbortCtrl.signal).then((qm) => {
                for (const [k, v] of qm) qqQMap.set(k, v);
              }).catch(() => {})
            );
          }
        }
        if (batchJobs.length) await Promise.all(batchJobs);
        if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;

        // Apply batch daily quotes
        const dailyIdbWrites = [];
        const batchNowMs = Date.now();
        for (let i = 0; i < workItems.length; i++) {
          const w = workItems[i];
          if (!w.needDailyQuote) continue;
          if (w.sym.provider === "index") {
            w.dailyDirty = true;
            continue;
          }
          const q = w.sym.provider === "cnbc" ? cnbcQMap.get(w.sym.id) : qqQMap.get(w.sym.id);
          const applied = (q && w.dRec && Array.isArray(w.dRec.rows) && typeof applyBatchQuoteToDailyRows === "function")
            ? applyBatchQuoteToDailyRows(w.sym, w.dRec.rows, q)
            : { ok: false };
          if (applied.ok) {
            const nextRec = { ...w.dRec, rows: applied.rows, histVer: DAILY_HIST_VERSION, savedMs: batchNowMs };
            w.dRec = nextRec;
            dailyIdbWrites.push(nextRec);
            if (applied.changed) {
              w.dailyDirty = true;
              if (serverSyncEnabled) serverPutCandleRecord("daily", nextRec);
              const ck = `${w.sym.id}|${todayIso}`;
              if (corrDailyCache.has(ck)) {
                const afM = Array.isArray(nextRec.altFixes) && nextRec.altFixes.length ? new Map(nextRec.altFixes) : null;
                corrDailyCache.set(ck, { rows: nextRec.rows, altFixes: afM, fullyLoaded: Boolean(nextRec.fullyLoaded) });
              }
            }
          } else {
            w.needDailyFull = true;
          }
        }
        if (dailyIdbWrites.length) {
          await idbPutMany("daily", dailyIdbWrites).catch(() => {});
        }

        // Stage C2: Concurrent dividend, fallback-daily, hourly-tip & re-evaluation workers
        const verifiedOut = new Array(cands.length);
        for (let i = 0; i < cands.length; i++) verifiedOut[i] = cands[i];
        let wNext = 0;
        const vWorker = async () => {
          while (myGen === scanGen) {
            if (scanAbortCtrl && scanAbortCtrl.signal.aborted) return;
            const wi = wNext++;
            if (wi >= workItems.length) return;
            const w = workItems[wi];
            const sym = w.sym;
            try {
              // 1) Daily full/delta fallback (Coinbase, >4d stale gap, or split/qfq shift)
              if (w.needDailyFull) {
                const fetched = await fetchCorrDailyRows(sym, {
                  maxAgeMs: SCAN_VERIFY_DAILY_FRESH_MS,
                  saveToIdb: true,
                  deepHistory: true,
                  syncDividends: false,
                  signal: scanAbortCtrl.signal,
                });
                if (myGen !== scanGen || scanAbortCtrl.signal.aborted) return;
                if (fetched && fetched.length) {
                  w.dRec = await idbGetRecord("daily", sym.id);
                  w.dailyDirty = true;
                }
              }

              // 2) Missing or stale dividends when ADJ is ON
              let divInfo = null;
              if (w.divRec && Array.isArray(w.divRec.dividends) && w.divRec.dividends.length) {
                const normPrev = typeof normalizeDividends === "function" ? normalizeDividends(w.divRec.dividends) : w.divRec.dividends;
                if (normPrev.length) divInfo = { dividends: normPrev, tz: typeof w.divRec.tz === "string" && w.divRec.tz ? w.divRec.tz : exchangeTzFor(sym) };
              }
              if (w.needDiv && typeof ensureDividendRecordCached === "function") {
                const dRes = await ensureDividendRecordCached(sym, {
                  dailyRows: w.dRec && Array.isArray(w.dRec.rows) ? w.dRec.rows : [],
                  signal: scanAbortCtrl.signal,
                });
                if (myGen !== scanGen || scanAbortCtrl.signal.aborted) return;
                if (dRes) {
                  divInfo = dRes.dividends && dRes.dividends.length ? { dividends: dRes.dividends, tz: dRes.tz } : null;
                  if (dRes.changed || (dRes.dividends && dRes.dividends.length > 0)) w.divDirty = true;
                }
              }

              // 3) Hourly tip refresh when hourly criteria are present
              let rawHourlyRows = w.hRec && Array.isArray(w.hRec.rows) ? w.hRec.rows : [];
              if (w.needHourly) {
                const hFresh = await fetchVolHourlyRows(sym, {
                  maxAgeMs: SCAN_VERIFY_HOURLY_FRESH_MS,
                  saveToIdb: true,
                  deepHistory: true,
                  signal: scanAbortCtrl.signal,
                });
                if (myGen !== scanGen || scanAbortCtrl.signal.aborted) return;
                if (hFresh && hFresh.length) {
                  rawHourlyRows = hFresh;
                  w.hourlyDirty = true;
                }
              }

              // 4) Re-evaluate & update cached indicators whenever OHLC or dividends changed
              if (w.dailyDirty || w.divDirty || w.hourlyDirty) {
                const rawDailyRows = sym.provider === "index"
                  ? ((w.dRec && Array.isArray(w.dRec.rows) && w.dRec.rows.length) ? mergeIndexDailySeries(sym, buildIndexRows(sym.id), w.dRec.rows) : buildIndexRows(sym.id))
                  : (w.dRec && Array.isArray(w.dRec.rows) ? w.dRec.rows : []);
                const afMap = w.dRec && Array.isArray(w.dRec.altFixes) && w.dRec.altFixes.length ? new Map(w.dRec.altFixes) : null;
                const cleanDailyRows = rawDailyRows.length
                  ? corrApplyCleanDailyRows(sym, rawDailyRows, afMap, null, divInfo)
                  : [];

                // Persist refreshed dividend-adjusted & live indicators to IDB/SQLite
                if (rawDailyRows.length && typeof saveDailyIndicatorsForSymbol === "function") {
                  await saveDailyIndicatorsForSymbol(sym, rawDailyRows, afMap, divInfo, cleanDailyRows).catch(() => {});
                }
                let divTbl = null;
                if (adjDiv && needsDivAdjust(sym) && divInfo && divInfo.dividends && divInfo.dividends.length && rawDailyRows.length) {
                  divTbl = computeDivFactorTable(rawDailyRows, sym, divInfo.dividends, divInfo.tz || "");
                }
                if (rawHourlyRows.length && (w.hourlyDirty || w.divDirty) && typeof saveHourlyIndicatorsForSymbol === "function") {
                  await saveHourlyIndicatorsForSymbol(sym, rawHourlyRows, divTbl, divInfo).catch(() => {});
                }

                // Keep any inactive symbolCache entry in sync with refreshed daily bars
                const memSt = symbolCache.get(sym.id);
                if (memSt && (!activeSymbol || activeSymbol.id !== sym.id) && w.dailyDirty && rawDailyRows.length) {
                  memSt.daily = rawDailyRows;
                  memSt.dailyIndexDirty = true;
                  memSt.dailyVer++;
                  memSt.dailyAnomCache = null;
                }

                // Re-evaluate all criteria on the verified bars
                const barsCache = new Map();
                const getVerifiedBars = (tf) => {
                  if (barsCache.has(tf)) return barsCache.get(tf);
                  let b;
                  if (isHourly(tf)) {
                    b = rawHourlyRows.length ? resampleHourly(rawHourlyRows, tf, divTbl) : [];
                  } else {
                    b = cleanDailyRows.length ? resampleDaily(cleanDailyRows, tf) : [];
                  }
                  barsCache.set(tf, b);
                  return b;
                };
                const vHits = new Array(crits.length).fill(null);
                const vMeta = new Array(crits.length).fill(null);
                for (let ci = 0; ci < crits.length; ci++) {
                  const c = crits[ci];
                  const reqTf = c.type === "mtv" ? "1D" : c.tf;
                  const bars = getVerifiedBars(reqTf);
                  const hits = evalSingleCritOnOhlc(c, sym, bars);
                  vHits[ci] = hits;
                  if (bars.length) {
                    const lb = bars[bars.length - 1];
                    const pb = bars.length >= 2 ? bars[bars.length - 2] : lb;
                    vMeta[ci] = { price: lb[4], prevClose: pb[4] };
                  }
                }
                const ev = evaluateCriteriaLogic(crits, vHits);
                if (ev.state === "true") {
                  const updated = buildMultiMatchObj(sym, ev.matchedIdx, vHits, vMeta);
                  if (updated) verifiedOut[w.candIdx] = updated;
                } else {
                  verifiedOut[w.candIdx] = null;
                  verifyDropped++;
                }
              }
            } catch (e) {
              if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;
            }
            vDone++;
            setVerifyStatus();
          }
        };

        const nVWorkers = Math.min(SCAN_NET_CONCURRENCY, workItems.length);
        await Promise.all(Array.from({ length: nVWorkers }, () => vWorker()));
        if (myGen !== scanGen || (scanAbortCtrl && scanAbortCtrl.signal.aborted)) return;

        const nextMatches = verifiedOut.filter(Boolean).concat(restMatches);
        nextMatches.sort((a, b) => {
          if (a.barsAgo !== b.barsAgo) return a.barsAgo - b.barsAgo;
          if (a.bull !== b.bull) return a.bull ? -1 : 1;
          return a.sym.label.localeCompare(b.sym.label);
        });
        scanMatches = nextMatches;
        scanMatchesVer++;
      }
    }

    if (myGen !== scanGen) return;
    window.__mtgLastScanStats = {
      indCacheHits,
      ohlcFallbacks,
      verified: verifyChecked,
      droppedAfterVerify: verifyDropped,
      total,
      matches: scanMatches.length,
      tf: tfSummary,
      criteriaCount: crits.length,
      expr: formatCriteriaExpr(crits),
    };
    scanRunning = false;
    scanAbortCtrl = null;
    scanLastSummary = { done, total, tf: tfSummary, skipped, cancelled: false, filtered: verifyDropped };
    syncScanControlsUi();
    updateScanStatusLine(done, total, tfSummary, skipped, false, startMs, verifyDropped);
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
    scanLastSummary = { done: 0, total: 0, tf: summarizeScanTfs(scanState.criteria), skipped: 0, cancelled: true };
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
    syncScanControlsUi();
    if (scanWlBarOpen) populateScanWlTarget();
    syncScanActionBtns();
    if (!scanModal.hidden) {
      if (scanLastSummary) {
        updateScanStatusLine(scanLastSummary.done, scanLastSummary.total, scanLastSummary.tf, scanLastSummary.skipped, scanLastSummary.cancelled, 0, scanLastSummary.filtered || 0);
      }
      renderScanResults();
    }
  }

  // Expose pure evaluators for automated testing / verification
  window.__mtgScanEvalMacd = scanEvalMacd;
  window.__mtgScanEvalMa = scanEvalMa;
  window.__mtgScanEvalMaDir = scanEvalMaDir;
  window.__mtgScanEvalMacdVal = scanEvalMacdVal;
  window.__mtgScanEvalMtv = scanEvalMtv;
  window.__mtgEvalCriteriaLogic = evaluateCriteriaLogic;
  window.__mtgFormatCriteriaExpr = formatCriteriaExpr;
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
  if (scanAddCritBtn) scanAddCritBtn.addEventListener("click", addScanCriterion);
  if (scanC1RmBtn) scanC1RmBtn.addEventListener("click", () => removeScanCriterion(0));
  if (scanLogicQuickEl) {
    scanLogicQuickEl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-slogic]");
      if (!b) return;
      setAllCriteriaLogic(b.dataset.slogic);
    });
  }
  if (scanTypeSeg) {
    scanTypeSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-stype]");
      if (!b || !SCAN_CRIT_TYPE_SET.has(b.dataset.stype)) return;
      const wasHr = isUniverseHourlyOnly(scanState.criteria);
      primaryScanCrit().type = b.dataset.stype;
      saveScanPrefs();
      if (wasHr !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
      syncScanControlsUi();
    });
  }
  if (scanMacdPairSel) {
    scanMacdPairSel.addEventListener("change", () => {
      primaryScanCrit().macdPair = scanMacdPairSel.value;
      saveScanPrefs();
    });
  }
  if (scanMaPairSel) {
    scanMaPairSel.addEventListener("change", () => {
      primaryScanCrit().maPair = scanMaPairSel.value;
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanMaFastIn) {
    scanMaFastIn.addEventListener("change", () => {
      const v = Math.max(2, Math.min(500, Math.round(Number(scanMaFastIn.value) || 20)));
      primaryScanCrit().maFast = v;
      scanMaFastIn.value = String(v);
      saveScanPrefs();
    });
  }
  if (scanMaSlowIn) {
    scanMaSlowIn.addEventListener("change", () => {
      const v = Math.max(3, Math.min(1000, Math.round(Number(scanMaSlowIn.value) || 50)));
      primaryScanCrit().maSlow = v;
      scanMaSlowIn.value = String(v);
      saveScanPrefs();
    });
  }
  if (scanMaDirLineSel) {
    scanMaDirLineSel.addEventListener("change", () => {
      primaryScanCrit().maDirLine = scanMaDirLineSel.value;
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanMaDirPIn) {
    scanMaDirPIn.addEventListener("change", () => {
      const v = Math.max(2, Math.min(1000, Math.round(Number(scanMaDirPIn.value) || 20)));
      primaryScanCrit().maDirPeriod = v;
      scanMaDirPIn.value = String(v);
      saveScanPrefs();
    });
  }
  if (scanMaDirSeg) {
    scanMaDirSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-smd]");
      if (!b) return;
      primaryScanCrit().maDirSlope = b.dataset.smd === "down" ? "down" : "up";
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanMacdValLineSel) {
    scanMacdValLineSel.addEventListener("change", () => {
      primaryScanCrit().macdValLine = scanMacdValLineSel.value;
      saveScanPrefs();
    });
  }
  if (scanMacdValMinIn) {
    scanMacdValMinIn.addEventListener("change", () => {
      primaryScanCrit().macdValMin = scanMacdValMinIn.value.trim();
      saveScanPrefs();
    });
  }
  if (scanMacdValMaxIn) {
    scanMacdValMaxIn.addEventListener("change", () => {
      primaryScanCrit().macdValMax = scanMacdValMaxIn.value.trim();
      saveScanPrefs();
    });
  }
  if (scanMtvMinIn) {
    scanMtvMinIn.addEventListener("change", () => {
      primaryScanCrit().mtvMin = scanMtvMinIn.value.trim();
      saveScanPrefs();
    });
  }
  if (scanMtvMaxIn) {
    scanMtvMaxIn.addEventListener("change", () => {
      primaryScanCrit().mtvMax = scanMtvMaxIn.value.trim();
      saveScanPrefs();
    });
  }
  if (scanMtvUnitSel) {
    scanMtvUnitSel.addEventListener("change", () => {
      primaryScanCrit().mtvUnit = Object.prototype.hasOwnProperty.call(SCAN_MTV_UNITS, scanMtvUnitSel.value) ? scanMtvUnitSel.value : "M";
      saveScanPrefs();
    });
  }
  if (scanDirSeg) {
    scanDirSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-sdir]");
      if (!b) return;
      primaryScanCrit().dir = b.dataset.sdir;
      saveScanPrefs();
      syncScanControlsUi();
    });
  }
  if (scanTfSeg) {
    scanTfSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-stf]");
      if (!b || !TF_META[b.dataset.stf]) return;
      const wasHr = isUniverseHourlyOnly(scanState.criteria);
      primaryScanCrit().tf = b.dataset.stf;
      saveScanPrefs();
      if (wasHr !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
      syncScanControlsUi();
    });
  }
  if (scanTfSel) {
    scanTfSel.addEventListener("change", () => {
      if (!TF_META[scanTfSel.value]) return;
      const wasHr = isUniverseHourlyOnly(scanState.criteria);
      primaryScanCrit().tf = scanTfSel.value;
      saveScanPrefs();
      if (wasHr !== isUniverseHourlyOnly(scanState.criteria)) populateScanScopes();
      syncScanControlsUi();
    });
  }
  if (scanWinSeg) {
    scanWinSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-swin]");
      if (!b) return;
      primaryScanCrit().barWin = Number(b.dataset.swin);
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
