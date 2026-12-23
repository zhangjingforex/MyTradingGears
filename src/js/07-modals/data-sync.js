  // --- Market Data Sync Manager & Shared Symbol Universes (All Timeframes 1H–1Y across All Available Symbols) ---
  const syncModal = document.getElementById("sync-modal");
  const syncCloseBtn = document.getElementById("sync-close");
  const syncStartBtn = document.getElementById("sync-start-btn");
  const syncPauseBtn = document.getElementById("sync-pause-btn");
  const syncStopBtn = document.getElementById("sync-stop-btn");
  const syncRetryBtn = document.getElementById("sync-retry-btn");
  const syncBadgeEl = document.getElementById("sync-badge");
  const syncScopeSel = document.getElementById("sync-scope-sel");
  const syncTfSeg = document.getElementById("sync-tf-seg");
  const syncModeSeg = document.getElementById("sync-mode-seg");
  const syncConcSel = document.getElementById("sync-conc-sel");
  const syncDailyStatEl = document.getElementById("sync-stat-daily");
  const syncHourlyStatEl = document.getElementById("sync-stat-hourly");
  const syncStorageStatEl = document.getElementById("sync-stat-storage");
  const syncProgTrack = document.getElementById("sync-prog-track");
  const syncProgFill = document.getElementById("sync-prog-fill");
  const syncStatusTxt = document.getElementById("sync-status-txt");
  const syncLogEl = document.getElementById("sync-log");
  const syncResumeBar = document.getElementById("sync-resume-bar");
  const syncResumeTxt = document.getElementById("sync-resume-txt");
  const syncResumeBtn = document.getElementById("sync-resume-btn");
  const syncDiscardResumeBtn = document.getElementById("sync-discard-resume-btn");
  const syncExportBtn = document.getElementById("sync-export-btn");
  const syncImportBtn = document.getElementById("sync-import-btn");
  const syncClearBtn = document.getElementById("sync-clear-btn");
  const syncMiniPill = document.getElementById("sync-mini-pill");
  const stateSyncDataBtn = document.getElementById("state-sync-data-btn");
  const stateSyncMetaEl = document.getElementById("state-sync-meta");

  const SYNC_PREFS_KEY = "tv.dataSyncPrefs";
  const SYNC_CHECKPOINT_KEY = "tv.dataSyncCheckpoint";
  const SYNC_LOG_MAX = 120;
  const EMBEDDED_INDEX_COUNT = INDEX_DEFS.length + CRYPTO_BENCH_DEFS.length;

  let cachedStoreStats = {
    dailyCount: 0,
    hourlyCount: 0,
    idbDailyCount: 0,
    idbHourlyCount: 0,
    dailyKeys: new Set(),
    hourlyKeys: new Set(),
    storageUsageBytes: null,
    storageQuotaBytes: null,
    serverStats: null,
  };

  function collectUniqueMarketSyms(list) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const sym = typeof item === "string" ? resolveInitialSymbol(item) : item;
      if (!sym || !sym.id || seen.has(sym.id)) continue;
      seen.add(sym.id);
      out.push(sym);
    }
    return out;
  }

  function getAllAvailableSymbols() {
    ensureStocksParsed();
    const out = [];
    const seen = new Set();
    const add = (item) => {
      const sym = typeof item === "string" ? resolveInitialSymbol(item) : item;
      if (!sym || !sym.id || seen.has(sym.id)) return;
      seen.add(sym.id);
      out.push(sym);
    };
    for (const wl of (watchlists || [])) {
      if (wl && Array.isArray(wl.items)) {
        for (let i = 0; i < wl.items.length; i++) add(wl.items[i]);
      }
    }
    const groups = [
      POPULAR_COINS, allCoinbaseProducts,
      INDEX_DEFS, CRYPTO_BENCH_DEFS, CRYPTO_INST_INDEX_DEFS, DEFI_INDEX_DEFS, SENTIMENT_INDEX_DEFS,
      US_INDEX_DEFS, GLOBAL_INDEX_DEFS, COMMODITY_INDEX_DEFS, FUT_DEFS,
      FX_POPULAR, allFx,
      POPULAR_STOCKS, POPULAR_HK_STOCKS, POPULAR_CN_STOCKS,
      allUsStocks, allHkStocks, allCnStocks,
    ];
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (!Array.isArray(grp)) continue;
      for (let i = 0; i < grp.length; i++) add(grp[i]);
    }
    for (const sym of SYMBOL_BY_ID.values()) add(sym);
    return out;
  }

  function getMarketUniverse(scope, opts = null) {
    const cfg = opts && typeof opts === "object" ? opts : {};
    if (scope === "all_avail") return getAllAvailableSymbols();
    if (scope === "synced_cache") {
      const wantHourly = Boolean(cfg.hourlyOnly);
      const keys = wantHourly ? cachedStoreStats.hourlyKeys : cachedStoreStats.dailyKeys;
      ensureStocksParsed();
      const out = [];
      const seen = new Set();
      const add = (sym) => {
        if (!sym || !sym.id || seen.has(sym.id)) return;
        seen.add(sym.id);
        out.push(sym);
      };
      if (!wantHourly) {
        for (const s of INDEX_DEFS) add(s);
        for (const s of CRYPTO_BENCH_DEFS) add(s);
      }
      if (keys && keys.size) {
        for (const id of keys) {
          const sym = SYMBOL_BY_ID.get(id) || resolveInitialSymbol(id);
          if (sym && (!wantHourly || hasHourlyData(sym))) add(sym);
        }
      }
      return out;
    }
    if (scope === "all_wl") {
      const ids = [];
      for (const wl of (watchlists || [])) {
        if (wl && Array.isArray(wl.items)) ids.push(...wl.items);
      }
      return collectUniqueMarketSyms(ids);
    }
    if (scope && scope.startsWith("wl:")) {
      const wid = scope.slice(3);
      const wl = (watchlists || []).find((w) => w && w.id === wid);
      return wl ? collectUniqueMarketSyms(wl.items || []) : [];
    }
    if (scope === "us_all") {
      ensureStocksParsed();
      return collectUniqueMarketSyms([...POPULAR_STOCKS, ...allUsStocks]);
    }
    if (scope === "us_stocks") return collectUniqueMarketSyms(POPULAR_STOCKS);
    if (scope === "hk_cn_all") {
      ensureStocksParsed();
      return collectUniqueMarketSyms([...POPULAR_HK_STOCKS, ...allHkStocks, ...POPULAR_CN_STOCKS, ...allCnStocks]);
    }
    if (scope === "hk_cn") return collectUniqueMarketSyms([...POPULAR_HK_STOCKS, ...POPULAR_CN_STOCKS]);
    if (scope === "crypto_all") {
      return collectUniqueMarketSyms([
        ...POPULAR_COINS, ...allCoinbaseProducts,
        ...INDEX_DEFS, ...CRYPTO_BENCH_DEFS, ...CRYPTO_INST_INDEX_DEFS, ...DEFI_INDEX_DEFS, ...SENTIMENT_INDEX_DEFS,
      ]);
    }
    if (scope === "crypto") return collectUniqueMarketSyms([...POPULAR_COINS, ...INDEX_DEFS, ...CRYPTO_BENCH_DEFS]);
    if (scope === "indices") {
      return collectUniqueMarketSyms([
        ...US_INDEX_DEFS, ...CN_INDEX_DEFS, ...HK_INDEX_DEFS,
        ...KR_INDEX_DEFS, ...JP_INDEX_DEFS, ...DE_INDEX_DEFS, ...GLOBAL_INDEX_DEFS,
      ]);
    }
    if (scope === "comm_fut") return collectUniqueMarketSyms([...COMMODITY_INDEX_DEFS, ...FUT_DEFS]);
    if (scope === "fx_all") return collectUniqueMarketSyms([...FX_POPULAR, ...allFx]);
    if (scope === "fx") return collectUniqueMarketSyms(FX_POPULAR);
    // "all_curated"
    return collectUniqueMarketSyms([
      ...POPULAR_COINS, ...POPULAR_STOCKS, ...POPULAR_HK_STOCKS, ...POPULAR_CN_STOCKS,
      ...US_INDEX_DEFS, ...GLOBAL_INDEX_DEFS,
      ...COMMODITY_INDEX_DEFS, ...FUT_DEFS, ...FX_POPULAR, ...allFx,
      ...INDEX_DEFS, ...CRYPTO_BENCH_DEFS, ...CRYPTO_INST_INDEX_DEFS, ...DEFI_INDEX_DEFS, ...SENTIMENT_INDEX_DEFS,
    ]);
  }

  function getMarketUniverseCount(scope, opts = null) {
    const cfg = opts && typeof opts === "object" ? opts : {};
    if (scope === "all_avail") {
      ensureStocksParsed();
      return SYMBOL_BY_ID.size;
    }
    if (scope === "us_all") return totalStockCount();
    if (scope === "hk_cn_all") return totalHkCount() + totalCnCount();
    if (scope === "synced_cache") {
      const wantHourly = Boolean(cfg.hourlyOnly);
      if (wantHourly) return cachedStoreStats.hourlyCount;
      let extra = 0;
      for (const s of INDEX_DEFS) if (!cachedStoreStats.dailyKeys.has(s.id)) extra++;
      for (const s of CRYPTO_BENCH_DEFS) if (!cachedStoreStats.dailyKeys.has(s.id)) extra++;
      return cachedStoreStats.dailyCount + extra;
    }
    return getMarketUniverse(scope, cfg).length;
  }

  function ensureCoinbaseProductsForUniverse(onLoaded) {
    if (productsFetchState === "idle" && typeof loadCoinbaseProducts === "function") {
      Promise.resolve(loadCoinbaseProducts()).then(() => {
        if (typeof onLoaded === "function") onLoaded();
      }).catch(() => {});
    }
  }

  function fmtByteSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "\u2014";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function fmtDurationShort(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "<1s";
    const s = Math.round(sec);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rs = s % 60;
    if (m < 60) return `${m}m ${String(rs).padStart(2, "0")}s`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return `${h}h ${String(rm).padStart(2, "0")}m`;
  }

  let syncState = (() => {
    const def = {
      scope: "all_avail",
      tfMode: "all",       // "all" (1H–1Y: daily + hourly) | "daily" (1D–1Y) | "hourly" (1H–12H)
      mode: "incremental", // "incremental" | "full"
      concurrency: 6,
    };
    try {
      const raw = window.localStorage.getItem(SYNC_PREFS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === "object") {
          if (typeof p.scope === "string" && p.scope) def.scope = p.scope;
          if (["all", "daily", "hourly"].includes(p.tfMode)) def.tfMode = p.tfMode;
          if (["incremental", "full"].includes(p.mode)) def.mode = p.mode;
          if ([3, 6, 10].includes(Number(p.concurrency))) def.concurrency = Number(p.concurrency);
        }
      }
    } catch (_) {}
    return def;
  })();

  function saveSyncPrefs() {
    try { window.localStorage.setItem(SYNC_PREFS_KEY, JSON.stringify(syncState)); } catch (_) {}
  }

  function loadSyncCheckpoint() {
    try {
      const raw = window.localStorage.getItem(SYNC_CHECKPOINT_KEY);
      if (!raw) return null;
      const cp = JSON.parse(raw);
      if (!cp || typeof cp !== "object" || !cp.scope || !Number.isFinite(cp.nextIdx) || cp.nextIdx <= 0) return null;
      return cp;
    } catch (_) { return null; }
  }

  function saveSyncCheckpoint(cp) {
    try {
      if (!cp) window.localStorage.removeItem(SYNC_CHECKPOINT_KEY);
      else window.localStorage.setItem(SYNC_CHECKPOINT_KEY, JSON.stringify(cp));
    } catch (_) {}
  }

  let syncGen = 0;
  let syncRunning = false;
  let syncPaused = false;
  let syncAbortCtrl = null;
  let syncPauseResolvers = [];
  let syncLogEntries = [];
  let syncFailedSyms = [];
  let syncProgressState = null; // { done, total, synced, fresh, failed, startMs, scope, tfMode, cancelled }

  function waitIfSyncPaused(myGen) {
    if (!syncPaused || myGen !== syncGen) return Promise.resolve();
    return new Promise((resolve) => { syncPauseResolvers.push(resolve); });
  }

  function releaseSyncPauseWaiters() {
    const list = syncPauseResolvers.splice(0, syncPauseResolvers.length);
    for (const fn of list) fn();
  }

  async function refreshSyncCacheStats() {
    cachedStoreStats = await idbGetStoreStats();
    if (syncDailyStatEl) {
      const totalD = cachedStoreStats.dailyCount + EMBEDDED_INDEX_COUNT;
      syncDailyStatEl.textContent = isZh()
        ? `${totalD.toLocaleString()} 个标的（含 ${EMBEDDED_INDEX_COUNT} 个内置）`
        : `${totalD.toLocaleString()} symbols (${EMBEDDED_INDEX_COUNT} embedded)`;
    }
    if (syncHourlyStatEl) {
      syncHourlyStatEl.textContent = isZh()
        ? `${cachedStoreStats.hourlyCount.toLocaleString()} 个标的`
        : `${cachedStoreStats.hourlyCount.toLocaleString()} symbols`;
    }
    if (syncStorageStatEl) {
      const parts = [];
      if (cachedStoreStats.storageUsageBytes !== null) {
        parts.push(fmtByteSize(cachedStoreStats.storageUsageBytes));
      }
      if (cachedStoreStats.serverStats && Number.isFinite(cachedStoreStats.serverStats.dbSizeBytes)) {
        parts.push(`SQLite ${fmtByteSize(cachedStoreStats.serverStats.dbSizeBytes)}`);
      }
      syncStorageStatEl.textContent = parts.length ? parts.join(" \u00b7 ") : "\u2014";
    }
    if (stateSyncMetaEl) {
      stateSyncMetaEl.textContent = isZh()
        ? `日线 ${cachedStoreStats.dailyCount.toLocaleString()} · 小时线 ${cachedStoreStats.hourlyCount.toLocaleString()}`
        : `${cachedStoreStats.dailyCount.toLocaleString()} daily \u00b7 ${cachedStoreStats.hourlyCount.toLocaleString()} hourly cached`;
    }
    if (typeof syncScreenerCacheCounts === "function") syncScreenerCacheCounts();
    return cachedStoreStats;
  }

  function populateSyncScopes() {
    if (!syncScopeSel) return;
    syncScopeSel.textContent = "";
    const addOpt = (val, text) => {
      const o = document.createElement("option");
      o.value = val;
      o.textContent = text;
      syncScopeSel.appendChild(o);
    };
    addOpt("all_avail", `${t("All Available Symbols")} (${getMarketUniverseCount("all_avail").toLocaleString()})`);
    addOpt("all_wl", `${t("All Watchlists")} (${getMarketUniverseCount("all_wl").toLocaleString()})`);
    for (const wl of (watchlists || [])) {
      if (!wl || !wl.id) continue;
      const cnt = Array.isArray(wl.items) ? wl.items.length : 0;
      addOpt(`wl:${wl.id}`, `${t(wl.name)} (${cnt})`);
    }
    const groups = [
      ["all_curated", "All Curated Symbols"],
      ["us_all", "All US Stocks & ETFs"],
      ["us_stocks", "Popular US Stocks & ETFs"],
      ["hk_cn_all", "All HK & China Stocks"],
      ["hk_cn", "Popular HK & China Stocks"],
      ["crypto_all", "All Crypto & Indices"],
      ["indices", "Global Stock Indices"],
      ["comm_fut", "Commodities & Futures"],
      ["fx_all", "All Forex Pairs"],
    ];
    for (const [k, lbl] of groups) {
      addOpt(k, `${t(lbl)} (${getMarketUniverseCount(k).toLocaleString()})`);
    }
    const valid = Array.from(syncScopeSel.options).some((o) => o.value === syncState.scope);
    if (!valid) syncState.scope = "all_avail";
    syncScopeSel.value = syncState.scope;
  }

  function renderSyncCheckpointBanner() {
    if (!syncResumeBar) return;
    const cp = !syncRunning ? loadSyncCheckpoint() : null;
    if (!cp) {
      syncResumeBar.hidden = true;
      return;
    }
    syncResumeBar.hidden = false;
    if (syncResumeTxt) {
      const pct = cp.total > 0 ? Math.round((cp.nextIdx / cp.total) * 100) : 0;
      syncResumeTxt.textContent = isZh()
        ? `上次同步暂停于 ${cp.nextIdx.toLocaleString()}/${cp.total.toLocaleString()} (${pct}%)`
        : `Saved checkpoint at ${cp.nextIdx.toLocaleString()}/${cp.total.toLocaleString()} (${pct}%)`;
    }
  }

  function updateSyncMiniPill() {
    if (!syncMiniPill) return;
    if (!syncRunning || !syncProgressState) {
      syncMiniPill.hidden = true;
      return;
    }
    const st = syncProgressState;
    const pct = st.total > 0 ? Math.round((st.done / st.total) * 100) : 0;
    syncMiniPill.hidden = false;
    syncMiniPill.classList.toggle("paused", syncPaused);
    syncMiniPill.textContent = syncPaused
      ? (isZh() ? `同步已暂停 ${st.done}/${st.total} (${pct}%)` : `Sync paused ${st.done}/${st.total} (${pct}%)`)
      : (isZh() ? `同步中 ${st.done}/${st.total} (${pct}%)` : `Sync ${st.done}/${st.total} (${pct}%)`);
  }

  function syncDataControlsUi() {
    if (syncTfSeg) {
      syncTfSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.synctf === syncState.tfMode);
        b.disabled = syncRunning;
      });
    }
    if (syncModeSeg) {
      syncModeSeg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.syncmode === syncState.mode);
        b.disabled = syncRunning;
      });
    }
    if (syncScopeSel) syncScopeSel.disabled = syncRunning;
    if (syncConcSel) {
      syncConcSel.value = String(syncState.concurrency);
      syncConcSel.disabled = syncRunning;
    }
    if (syncStartBtn) syncStartBtn.hidden = syncRunning;
    if (syncPauseBtn) {
      syncPauseBtn.hidden = !syncRunning;
      syncPauseBtn.textContent = t(syncPaused ? "Resume" : "Pause");
    }
    if (syncStopBtn) syncStopBtn.hidden = !syncRunning;
    if (syncRetryBtn) {
      syncRetryBtn.hidden = syncRunning || syncFailedSyms.length === 0;
      if (!syncRetryBtn.hidden) {
        syncRetryBtn.textContent = isZh()
          ? `重试失败 (${syncFailedSyms.length})`
          : `Retry Failed (${syncFailedSyms.length})`;
      }
    }
    if (syncProgTrack) syncProgTrack.hidden = !syncRunning;
    if (syncBadgeEl) {
      if (syncRunning) {
        syncBadgeEl.hidden = false;
        syncBadgeEl.className = syncPaused ? "corr-badge med-neg" : "corr-badge med-pos";
        syncBadgeEl.textContent = t(syncPaused ? "Paused" : "Syncing");
      } else if (syncProgressState && syncProgressState.done > 0) {
        syncBadgeEl.hidden = false;
        syncBadgeEl.className = syncProgressState.failed > 0 ? "corr-badge med-neg" : "corr-badge strong-pos";
        syncBadgeEl.textContent = t(syncProgressState.cancelled ? "Stopped" : "Synced");
      } else {
        syncBadgeEl.hidden = true;
      }
    }
    renderSyncCheckpointBanner();
    updateSyncMiniPill();
  }

  function updateSyncStatusText() {
    if (!syncStatusTxt) return;
    const st = syncProgressState;
    if (!st) {
      syncStatusTxt.textContent = t("Select a symbol universe and timeframe coverage, then click Start Sync.");
      return;
    }
    const pct = st.total > 0 ? Math.min(100, Math.round((st.done / st.total) * 100)) : 0;
    if (syncProgFill) syncProgFill.style.width = `${pct}%`;
    const elapsedSec = Math.max(0.1, (Date.now() - st.startMs) / 1000);
    const rate = st.done / elapsedSec;
    const rem = Math.max(0, st.total - st.done);
    const etaStr = rate > 0.05 && rem > 0 ? fmtDurationShort(rem / rate) : "";
    const anomPart = st.anomalies > 0
      ? (isZh() ? ` · 修复 ${st.anomalies} 处异常` : ` \u00b7 ${st.anomalies} anom fixed`)
      : "";
    if (syncRunning) {
      const stateLbl = syncPaused ? (isZh() ? "已暂停" : "Paused") : (isZh() ? "正在同步" : "Syncing");
      const ratePart = rate >= 0.1 ? ` \u00b7 ${rate.toFixed(1)}/s` : "";
      const etaPart = etaStr ? (isZh() ? ` · 预计剩余 ${etaStr}` : ` \u00b7 ETA ${etaStr}`) : "";
      syncStatusTxt.textContent = isZh()
        ? `${stateLbl} ${st.done.toLocaleString()}/${st.total.toLocaleString()} (${pct}%) · 已更新 ${st.synced} · 已最新 ${st.fresh}${anomPart} · 失败 ${st.failed}${ratePart}${etaPart}`
        : `${stateLbl} ${st.done.toLocaleString()}/${st.total.toLocaleString()} (${pct}%) \u00b7 Synced ${st.synced} \u00b7 Up-to-date ${st.fresh}${anomPart} \u00b7 Failed ${st.failed}${ratePart}${etaPart}`;
    } else {
      const verb = st.cancelled ? (isZh() ? "已停止" : "Stopped") : (isZh() ? "同步完成" : "Completed");
      syncStatusTxt.textContent = isZh()
        ? `${verb} ${st.done.toLocaleString()}/${st.total.toLocaleString()} · 已更新 ${st.synced} · 已最新 ${st.fresh}${anomPart} · 失败 ${st.failed} · 用时 ${fmtDurationShort(elapsedSec)}`
        : `${verb} ${st.done.toLocaleString()}/${st.total.toLocaleString()} \u00b7 Synced ${st.synced} \u00b7 Up-to-date ${st.fresh}${anomPart} \u00b7 Failed ${st.failed} \u00b7 ${fmtDurationShort(elapsedSec)}`;
    }
    updateSyncMiniPill();
  }

  function renderSyncLog() {
    if (!syncLogEl) return;
    syncLogEl.textContent = "";
    if (!syncLogEntries.length) {
      const emp = document.createElement("div");
      emp.className = "scan-empty";
      emp.textContent = t("All 20 chart timeframes (1H–1Y) are derived locally from synced Daily (1D) and Hourly (1H) candle data cached in your browser.");
      syncLogEl.appendChild(emp);
      return;
    }
    const frag = document.createDocumentFragment();
    for (let i = 0; i < syncLogEntries.length; i++) {
      const it = syncLogEntries[i];
      const row = document.createElement("button");
      row.type = "button";
      row.className = "scan-row sync-log-row";

      const left = document.createElement("span");
      left.className = "scan-row-left";
      const symSpan = document.createElement("span");
      symSpan.className = "scan-sym";
      symSpan.textContent = it.sym.label;

      const statusPill = document.createElement("span");
      statusPill.className = "scan-pill " + (it.status === "ok" ? "bull" : it.status === "fresh" ? "cur" : "bear");
      statusPill.textContent = t(it.status === "ok" ? "Synced" : it.status === "fresh" ? "Up-to-date" : "Failed");

      const descSpan = document.createElement("span");
      descSpan.className = "scan-desc";
      descSpan.textContent = it.sym.desc && it.sym.desc !== it.sym.label ? it.sym.desc : (it.sym.source || "");

      left.append(symSpan, statusPill, descSpan);

      const right = document.createElement("span");
      right.className = "scan-detail mono";
      right.textContent = it.detail;

      row.append(left, right);
      row.addEventListener("click", () => {
        closeSyncModal();
        if (typeof isAndroidApp === "function" && isAndroidApp() && typeof setAndroidTab === "function") {
          setAndroidTab("chart");
        }
        setSymbol(it.sym.id, false);
      });
      frag.appendChild(row);
    }
    syncLogEl.appendChild(frag);
  }

  async function syncSingleSymbol(sym, tfMode, forceRefresh, signal) {
    const wantDaily = tfMode === "all" || tfMode === "daily";
    const wantHourly = (tfMode === "all" || tfMode === "hourly") && hasHourlyData(sym);
    const dailyMeta = { fromCache: false, anomEvents: 0, anomBars: 0, staleRuns: 0 };
    const hourlyMeta = { fromCache: false };
    let dBars = 0;
    let hBars = 0;
    let dOk = !wantDaily;
    let hOk = !wantHourly;
    let errMsg = "";

    if (wantDaily) {
      if (sym.provider === "index") {
        const rows = corrApplyCleanDailyRows(sym, buildIndexRows(sym.id), null, dailyMeta);
        dBars = rows.length;
        dailyMeta.fromCache = true;
        dOk = dBars > 0;
      } else {
        try {
          const rows = await fetchCorrDailyRows(sym, {
            forceRefresh,
            maxAgeMs: 12 * 3600 * 1000,
            saveToIdb: true,
            deepHistory: true,
            signal,
            metaOut: dailyMeta,
          });
          dBars = rows ? rows.length : 0;
          dOk = dBars > 0;
        } catch (e) {
          if (signal && signal.aborted) throw e;
          errMsg = String(e && e.message || "daily failed");
        }
      }
    }

    if (wantHourly) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        const rows = await fetchVolHourlyRows(sym, {
          forceRefresh,
          maxAgeMs: 60 * 60 * 1000,
          saveToIdb: true,
          signal,
          metaOut: hourlyMeta,
        });
        hBars = rows ? rows.length : 0;
        hOk = hBars > 0;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        if (!errMsg) errMsg = String(e && e.message || "hourly failed");
      }
    }

    const ok = wantDaily && wantHourly ? (dOk || hOk) : (wantDaily ? dOk : hOk);
    const allFresh = ok && (!wantDaily || dailyMeta.fromCache) && (!wantHourly || hourlyMeta.fromCache);
    const anomEvents = Number(dailyMeta.anomEvents) || 0;
    const parts = [];
    if (wantDaily) parts.push(`1D:${dBars}`);
    if (wantHourly) parts.push(`1H:${hBars}`);
    else if (tfMode !== "daily") parts.push("1H:n/a");
    if (anomEvents > 0 && anomalyFixEnabled) {
      parts.push(isZh() ? `${anomEvents}处异常已修复` : `${anomEvents} anom fixed`);
    }
    if (!ok && errMsg) parts.push(errMsg);
    return {
      status: !ok ? "fail" : (allFresh ? "fresh" : "ok"),
      detail: parts.join(" \u00b7 "),
      dBars,
      hBars,
      anomalies: anomalyFixEnabled ? anomEvents : 0,
    };
  }

  async function runMarketDataSync(opts = null) {
    if (syncRunning) return;
    const cfg = opts && typeof opts === "object" ? opts : {};
    const myGen = ++syncGen;
    const scope = cfg.scope || syncState.scope;
    const tfMode = cfg.tfMode || syncState.tfMode;
    const forceRefresh = (cfg.mode || syncState.mode) === "full";
    const concurrency = Math.max(1, Math.min(12, Number(syncState.concurrency) || 6));

    saveSyncPrefs();

    syncAbortCtrl = new AbortController();
    syncRunning = true;
    syncPaused = false;
    syncFailedSyms = [];
    if (!cfg.keepLog) syncLogEntries = [];
    syncProgressState = {
      done: 0,
      total: 0,
      synced: 0,
      fresh: 0,
      failed: 0,
      anomalies: 0,
      startMs: Date.now(),
      scope,
      tfMode,
      cancelled: false,
    };
    syncDataControlsUi();
    if (syncStatusTxt) syncStatusTxt.textContent = t("Preparing sync\u2026");
    if (syncProgFill) syncProgFill.style.width = "0%";
    renderSyncLog();

    // Ensure Coinbase product list is loaded before materializing full crypto/all_avail universe
    if ((scope === "all_avail" || scope === "crypto_all") && productsFetchState === "idle" && typeof loadCoinbaseProducts === "function") {
      try { await loadCoinbaseProducts(); } catch (_) {}
      if (myGen !== syncGen) return;
    }

    const allSyms = Array.isArray(cfg.customSyms) ? cfg.customSyms : getMarketUniverse(scope);
    const startOffset = Math.max(0, Math.min(allSyms.length, Number(cfg.startIdx) || 0));
    const total = allSyms.length;
    syncProgressState.done = startOffset;
    syncProgressState.total = total;
    syncProgressState.startMs = Date.now();
    syncDataControlsUi();
    updateSyncStatusText();

    if (total === 0 || startOffset >= total) {
      syncRunning = false;
      saveSyncCheckpoint(null);
      syncDataControlsUi();
      updateSyncStatusText();
      await refreshSyncCacheStats();
      return;
    }

    let nextIdx = startOffset;
    let lastUiMs = 0;
    let lastCpSaveMs = Date.now();
    let statsCounter = 0;

    const pushLog = (sym, res) => {
      syncLogEntries.unshift({ sym, status: res.status, detail: res.detail });
      if (syncLogEntries.length > SYNC_LOG_MAX) syncLogEntries.length = SYNC_LOG_MAX;
    };

    const worker = async () => {
      while (myGen === syncGen) {
        if (syncPaused) await waitIfSyncPaused(myGen);
        if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
        const idx = nextIdx++;
        if (idx >= total) return;
        const sym = allSyms[idx];
        try {
          const res = await syncSingleSymbol(sym, tfMode, forceRefresh, syncAbortCtrl.signal);
          if (myGen !== syncGen) return;
          if (res.status === "ok") syncProgressState.synced++;
          else if (res.status === "fresh") syncProgressState.fresh++;
          else {
            syncProgressState.failed++;
            syncFailedSyms.push(sym);
          }
          if (res.anomalies > 0) syncProgressState.anomalies += res.anomalies;
          if (res.dBars > 0 && isSpotSymbol(sym)) cachedStoreStats.dailyKeys.add(sym.id);
          if (res.hBars > 0 && isSpotSymbol(sym)) cachedStoreStats.hourlyKeys.add(sym.id);
          pushLog(sym, res);
        } catch (e) {
          if (myGen !== syncGen || (syncAbortCtrl && syncAbortCtrl.signal.aborted)) return;
          syncProgressState.failed++;
          syncFailedSyms.push(sym);
          pushLog(sym, { status: "fail", detail: String(e && e.message || "error") });
        }
        syncProgressState.done++;
        statsCounter++;
        const now = Date.now();
        if (!cfg.customSyms && now - lastCpSaveMs > 2500) {
          lastCpSaveMs = now;
          saveSyncCheckpoint({ scope, tfMode, nextIdx: Math.min(total, syncProgressState.done), total, savedMs: now });
        }
        if (syncProgressState.done === total || now - lastUiMs > 180) {
          lastUiMs = now;
          updateSyncStatusText();
          if (syncModal && !syncModal.hidden) renderSyncLog();
          if (statsCounter >= 20) {
            statsCounter = 0;
            refreshSyncCacheStats();
          }
        }
      }
    };

    const nWorkers = Math.min(concurrency, total - startOffset);
    const workers = [];
    for (let w = 0; w < nWorkers; w++) workers.push(worker());
    await Promise.all(workers);

    if (myGen !== syncGen) return;
    syncRunning = false;
    syncPaused = false;
    syncAbortCtrl = null;
    if (!cfg.customSyms) saveSyncCheckpoint(null);
    await refreshSyncCacheStats();
    syncDataControlsUi();
    updateSyncStatusText();
    renderSyncLog();
    if (syncModal && syncModal.hidden) {
      showToast(isZh()
        ? `数据同步完成：已更新 ${syncProgressState.synced}，已最新 ${syncProgressState.fresh}`
        : `Market data sync done: ${syncProgressState.synced} synced, ${syncProgressState.fresh} up-to-date`);
    }
  }

  function togglePauseMarketSync() {
    if (!syncRunning) return;
    syncPaused = !syncPaused;
    if (!syncPaused) releaseSyncPauseWaiters();
    else if (syncProgressState) {
      saveSyncCheckpoint({
        scope: syncProgressState.scope,
        tfMode: syncProgressState.tfMode,
        nextIdx: syncProgressState.done,
        total: syncProgressState.total,
        savedMs: Date.now(),
      });
    }
    syncDataControlsUi();
    updateSyncStatusText();
  }

  function stopMarketSync() {
    if (!syncRunning) return;
    if (syncProgressState && syncProgressState.done > 0 && syncProgressState.done < syncProgressState.total) {
      saveSyncCheckpoint({
        scope: syncProgressState.scope,
        tfMode: syncProgressState.tfMode,
        nextIdx: syncProgressState.done,
        total: syncProgressState.total,
        savedMs: Date.now(),
      });
      syncProgressState.cancelled = true;
    }
    syncGen++;
    syncRunning = false;
    syncPaused = false;
    releaseSyncPauseWaiters();
    if (syncAbortCtrl) {
      try { syncAbortCtrl.abort(); } catch (_) {}
      syncAbortCtrl = null;
    }
    syncDataControlsUi();
    updateSyncStatusText();
    refreshSyncCacheStats();
  }

  async function exportMarketDataCache() {
    const db = await openCandleDb();
    if (!db) { showToast("IndexedDB cache unavailable"); return; }
    const dumpStore = (name) => new Promise((resolve) => {
      const out = [];
      try {
        const tx = db.transaction(name, "readonly");
        const cur = tx.objectStore(name).openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (c) { out.push(c.value); c.continue(); }
          else resolve(out);
        };
        cur.onerror = () => resolve(out);
      } catch (_) { resolve(out); }
    });
    const [daily, hourly] = await Promise.all([dumpStore("daily"), dumpStore("hourly")]);
    if (!daily.length && !hourly.length) {
      showToast("No cached market data to export yet");
      return;
    }
    const payload = JSON.stringify({
      version: 1,
      kind: "mtg_market_candles",
      exportedMs: Date.now(),
      daily,
      hourly,
    });
    const fname = `market_data_cache_${utcTodayIso()}.json`;
    if (typeof androidSaveTextFile === "function" && androidSaveTextFile(fname, "application/json", payload)) {
      showToast(`Exported ${daily.length} daily & ${hourly.length} hourly series`);
      return;
    }
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fname;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${daily.length} daily & ${hourly.length} hourly series`);
  }

  function importMarketDataCacheFile() {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".json,application/json";
    inp.addEventListener("change", async () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (!data || typeof data !== "object" || (!Array.isArray(data.daily) && !Array.isArray(data.hourly))) {
          showToast("Invalid market data cache file", "alert");
          return;
        }
        let dCnt = 0, hCnt = 0;
        if (Array.isArray(data.daily)) {
          for (const rec of data.daily) {
            if (rec && rec.id && Array.isArray(rec.rows) && rec.rows.length) {
              if (await idbPutRawRecord("daily", rec, false)) dCnt++;
            }
          }
        }
        if (Array.isArray(data.hourly)) {
          for (const rec of data.hourly) {
            if (rec && rec.id && Array.isArray(rec.rows) && rec.rows.length) {
              if (await idbPutRawRecord("hourly", rec, false)) hCnt++;
            }
          }
        }
        await refreshSyncCacheStats();
        showToast(`Imported ${dCnt} daily & ${hCnt} hourly series`);
      } catch (_) {
        showToast("Failed to import market data cache", "alert");
      }
    });
    inp.click();
  }

  function openSyncModal(defaultScope = null) {
    if (!syncModal || IS_EMBED) return;
    closeAllPopovers();
    if (defaultScope && typeof defaultScope === "string") {
      syncState.scope = defaultScope;
      saveSyncPrefs();
    }
    populateSyncScopes();
    ensureCoinbaseProductsForUniverse(() => {
      if (syncModal && !syncModal.hidden) populateSyncScopes();
    });
    syncDataControlsUi();
    updateSyncStatusText();
    renderSyncLog();
    syncModal.hidden = false;
    refreshSyncCacheStats();
  }

  function closeSyncModal() {
    if (!syncModal || syncModal.hidden) return;
    syncModal.hidden = true;
    if (syncRunning) {
      updateSyncMiniPill();
      showToast(isZh() ? "数据同步正在后台继续运行" : "Market data sync continues in background");
    }
  }

  function syncDataSyncLangUi() {
    if (!syncModal) return;
    populateSyncScopes();
    syncDataControlsUi();
    updateSyncStatusText();
    if (!syncModal.hidden) {
      refreshSyncCacheStats();
      renderSyncLog();
    }
  }

  window.__mtgOpenDataSync = openSyncModal;
  window.__mtgSyncCacheStats = idbGetStoreStats;
  window.__mtgGetMarketUniverse = getMarketUniverse;

  if (stateSyncDataBtn) stateSyncDataBtn.addEventListener("click", () => openSyncModal());
  if (syncMiniPill) syncMiniPill.addEventListener("click", () => openSyncModal());
  if (syncCloseBtn) syncCloseBtn.addEventListener("click", closeSyncModal);
  if (syncModal) {
    syncModal.addEventListener("click", (e) => {
      if (e.target === syncModal) closeSyncModal();
    });
  }
  if (syncStartBtn) syncStartBtn.addEventListener("click", () => runMarketDataSync());
  if (syncPauseBtn) syncPauseBtn.addEventListener("click", togglePauseMarketSync);
  if (syncStopBtn) syncStopBtn.addEventListener("click", stopMarketSync);
  if (syncRetryBtn) {
    syncRetryBtn.addEventListener("click", () => {
      if (!syncFailedSyms.length) return;
      runMarketDataSync({ customSyms: syncFailedSyms.slice(), keepLog: true });
    });
  }
  if (syncResumeBtn) {
    syncResumeBtn.addEventListener("click", () => {
      const cp = loadSyncCheckpoint();
      if (!cp) return;
      syncState.scope = cp.scope;
      if (["all", "daily", "hourly"].includes(cp.tfMode)) syncState.tfMode = cp.tfMode;
      saveSyncPrefs();
      populateSyncScopes();
      runMarketDataSync({ scope: cp.scope, tfMode: syncState.tfMode, startIdx: cp.nextIdx });
    });
  }
  if (syncDiscardResumeBtn) {
    syncDiscardResumeBtn.addEventListener("click", () => {
      saveSyncCheckpoint(null);
      renderSyncCheckpointBanner();
    });
  }
  if (syncScopeSel) {
    syncScopeSel.addEventListener("change", () => {
      syncState.scope = syncScopeSel.value;
      saveSyncPrefs();
    });
  }
  if (syncTfSeg) {
    syncTfSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-synctf]");
      if (!b || syncRunning) return;
      syncState.tfMode = b.dataset.synctf;
      saveSyncPrefs();
      syncDataControlsUi();
    });
  }
  if (syncModeSeg) {
    syncModeSeg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-syncmode]");
      if (!b || syncRunning) return;
      syncState.mode = b.dataset.syncmode;
      saveSyncPrefs();
      syncDataControlsUi();
    });
  }
  if (syncConcSel) {
    syncConcSel.addEventListener("change", () => {
      syncState.concurrency = Number(syncConcSel.value) || 6;
      saveSyncPrefs();
    });
  }
  if (syncExportBtn) syncExportBtn.addEventListener("click", exportMarketDataCache);
  if (syncImportBtn) syncImportBtn.addEventListener("click", importMarketDataCacheFile);
  if (syncClearBtn) {
    syncClearBtn.addEventListener("click", () => {
      if (syncRunning) {
        showToast("Stop active sync before clearing cache");
        return;
      }
      requestConfirm({
        title: "Clear cached market data?",
        message: "Remove all downloaded daily and hourly candle series from browser cache? Your watchlists, drawings, and notes will not be affected.",
        okLabel: "Clear Cache",
        triggerEl: syncClearBtn,
        onConfirm: async () => {
          await idbClearCandleStore("both");
          corrDailyCache.clear();
          volHourlyCache.clear();
          saveSyncCheckpoint(null);
          syncLogEntries = [];
          syncFailedSyms = [];
          syncProgressState = null;
          await refreshSyncCacheStats();
          syncDataControlsUi();
          updateSyncStatusText();
          renderSyncLog();
          showToast("Cleared cached market data");
        },
      });
    });
  }
  // Hydrate initial cache stats asynchronously without blocking startup
  if (!IS_EMBED) setTimeout(() => { refreshSyncCacheStats(); }, 1500);
