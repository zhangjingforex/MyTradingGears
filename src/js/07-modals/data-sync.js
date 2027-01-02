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
  const syncIndStatEl = document.getElementById("sync-stat-ind");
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
  const SYNC_CNBC_BATCH_SIZE = 50;
  const SYNC_QQ_BATCH_SIZE = 60;
  const SYNC_DAILY_TTL_MS = 12 * 3600 * 1000;
  const SYNC_HOURLY_TTL_MS = 60 * 60 * 1000;
  const EMBEDDED_INDEX_COUNT = INDEX_DEFS.length + CRYPTO_BENCH_DEFS.length;

  let cachedStoreStats = {
    dailyCount: 0,
    hourlyCount: 0,
    indicatorCount: 0,
    idbDailyCount: 0,
    idbHourlyCount: 0,
    idbIndicatorCount: 0,
    dailyKeys: new Set(),
    hourlyKeys: new Set(),
    indicatorKeys: new Set(),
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
      HL_XYZ_POPULAR, allHlXyzSymbols,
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
  let syncDelegatedToServer = false;
  let syncServerSupported = serverSyncEnabled;
  let syncServerPollTimer = null;
  let syncServerPollInFlight = false;
  let syncAbortCtrl = null;
  let syncPauseResolvers = [];
  let syncBgResolvers = [];
  let syncLogEntries = [];
  let syncLogDirty = false;
  let syncFailedSyms = [];
  let syncProgressState = null; // { done, total, synced, fresh, failed, startMs, scope, tfMode, cancelled }
  let _syncFullStatsPromise = null;
  let _syncStatsInFlight = false;
  let _syncLastStatsMs = 0;
  const SYNC_BG_MAX_WORKERS = (typeof isAndroidApp === "function" && isAndroidApp()) ? 1 : 2;

  // User-input preemption & non-reentrant FIFO gate so browser-mode sync NEVER freezes UI interactions
  let _syncLastUserInputMs = 0;
  const _markSyncUserInput = () => { _syncLastUserInputMs = performance.now(); };
  window.addEventListener("pointerdown", _markSyncUserInput, { passive: true, capture: true });
  window.addEventListener("keydown", _markSyncUserInput, { passive: true, capture: true });
  window.addEventListener("wheel", _markSyncUserInput, { passive: true, capture: true });

  let _syncCpuTail = Promise.resolve();
  function withSyncCpuLock(signal, fn) {
    const run = async () => {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (!document.hidden) {
        const sinceInput = performance.now() - _syncLastUserInputMs;
        if (sinceInput >= 0 && sinceInput < 140) {
          await sleep(Math.min(140, Math.ceil(140 - sinceInput)));
        }
      }
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      return await fn();
    };
    const next = _syncCpuTail.then(run, run);
    _syncCpuTail = next.then(() => {}, () => {});
    return next;
  }

  function waitIfSyncPaused(myGen) {
    if (!syncPaused || myGen !== syncGen) return Promise.resolve();
    return new Promise((resolve) => { syncPauseResolvers.push(resolve); });
  }

  function releaseSyncPauseWaiters() {
    const list = syncPauseResolvers.splice(0, syncPauseResolvers.length);
    for (const fn of list) fn();
  }

  function waitIfSyncBgThrottled(workerIdx, myGen) {
    if (workerIdx < SYNC_BG_MAX_WORKERS || !document.hidden || myGen !== syncGen) return Promise.resolve();
    return new Promise((resolve) => { syncBgResolvers.push(resolve); });
  }

  function releaseSyncBgWaiters() {
    const list = syncBgResolvers.splice(0, syncBgResolvers.length);
    for (const fn of list) fn();
  }

  // Yields back to the browser event loop / compositor so charts & clicks stay responsive during heavy sync.
  function yieldSyncToUi(preferFrame = false) {
    if (document.hidden) {
      return new Promise((resolve) => {
        if (typeof bgSetTimeout === "function") bgSetTimeout(resolve, 25, false);
        else setTimeout(resolve, 25);
      });
    }
    const sinceInput = performance.now() - _syncLastUserInputMs;
    if (sinceInput >= 0 && sinceInput < 120) {
      return sleep(Math.min(120, Math.ceil(120 - sinceInput)));
    }
    if (preferFrame && typeof requestAnimationFrame === "function") {
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(tm);
          resolve();
        };
        const tm = setTimeout(finish, 48);
        requestAnimationFrame(finish);
      });
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  function stopServerSyncPoller() {
    if (syncServerPollTimer) {
      clearInterval(syncServerPollTimer);
      syncServerPollTimer = null;
    }
  }

  function applyServerSyncStatusSnapshot(st, opts = null) {
    if (!st || typeof st !== "object") return;
    const wasRunning = syncRunning && syncDelegatedToServer;
    const isRun = Boolean(st.running);
    syncDelegatedToServer = isRun;
    syncRunning = isRun;
    syncPaused = Boolean(st.paused);
    if (st.total > 0 || isRun || st.done > 0) {
      syncProgressState = {
        done: Number(st.done) || 0,
        total: Number(st.total) || 0,
        synced: Number(st.synced) || 0,
        fresh: Number(st.fresh) || 0,
        failed: Number(st.failed) || 0,
        anomalies: Number(st.anomalies) || 0,
        startMs: Number(st.startMs) || Date.now(),
        scope: String(st.scope || syncState.scope),
        tfMode: String(st.tfMode || syncState.tfMode),
        usedBatchPhase: Boolean(st.usedBatchPhase),
        cancelled: Boolean(st.cancelled),
      };
    }
    if (Array.isArray(st.recentLog)) {
      const nextEntries = [];
      for (let i = 0; i < st.recentLog.length && i < SYNC_LOG_MAX; i++) {
        const it = st.recentLog[i];
        if (!it || !it.id) continue;
        const sym = SYMBOL_BY_ID.get(it.id) || resolveInitialSymbol(it.id) || { id: it.id, label: it.label || it.id, desc: "", source: "" };
        nextEntries.push({ sym, status: it.status || "ok", detail: String(it.detail || "") });
      }
      syncLogEntries = nextEntries;
      syncLogDirty = true;
    }
    if (Array.isArray(st.failedIds)) {
      const fails = [];
      for (let i = 0; i < st.failedIds.length; i++) {
        const sym = SYMBOL_BY_ID.get(st.failedIds[i]) || resolveInitialSymbol(st.failedIds[i]);
        if (sym) fails.push(sym);
      }
      syncFailedSyms = fails;
    }
    if (st.stats && typeof st.stats === "object") {
      const prev = cachedStoreStats;
      cachedStoreStats = {
        ...prev,
        dailyCount: Math.max(prev.idbDailyCount || 0, Number(st.stats.countDaily) || 0),
        hourlyCount: Math.max(prev.idbHourlyCount || 0, Number(st.stats.countHourly) || 0),
        indicatorCount: Math.max(prev.idbIndicatorCount || 0, Number(st.stats.countIndicators) || 0),
        serverStats: st.stats,
      };
      _applySyncStatsDom();
    }
    if (isRun && !st.usedBatchPhase && st.done > 0 && st.total > 0 && st.done < st.total) {
      saveSyncCheckpoint({
        scope: String(st.scope || syncState.scope),
        tfMode: String(st.tfMode || syncState.tfMode),
        nextIdx: Number(st.done) || 0,
        total: Number(st.total) || 0,
        savedMs: Date.now(),
      });
    } else if (!isRun && wasRunning && !st.cancelled) {
      saveSyncCheckpoint(null);
    }
    syncDataControlsUi();
    if (st.preparing && isRun && syncStatusTxt) {
      syncStatusTxt.textContent = t("Preparing sync\u2026");
    } else {
      updateSyncStatusText();
    }
    if (!document.hidden && syncModal && !syncModal.hidden && syncLogDirty) {
      renderSyncLog();
    }
    if (!isRun) {
      stopServerSyncPoller();
      if (wasRunning) {
        refreshSyncCacheStats();
        if (syncModal && syncModal.hidden && !st.cancelled) {
          showToast(isZh()
            ? `数据同步完成：已更新 ${Number(st.synced) || 0}，已最新 ${Number(st.fresh) || 0}`
            : `Market data sync done: ${Number(st.synced) || 0} synced, ${Number(st.fresh) || 0} up-to-date`);
        }
      }
    } else if (!syncServerPollTimer && !(opts && opts.noStartPoller)) {
      startServerSyncPoller();
    }
  }

  async function pollServerSyncStatus(force = false) {
    if (!serverSyncEnabled || !syncServerSupported) return null;
    if (!force && document.hidden) return null;
    if (syncServerPollInFlight) return null;
    syncServerPollInFlight = true;
    try {
      const fetchFn = typeof fetchWithTimeout === "function" ? fetchWithTimeout : fetch;
      const resp = await fetchFn("/api/sync/status?stats=1", { cache: "no-store" }, 8000);
      if (resp.status === 404) {
        syncServerSupported = false;
        stopServerSyncPoller();
        return null;
      }
      if (!resp.ok) return null;
      const data = await resp.json();
      applyServerSyncStatusSnapshot(data);
      return data;
    } catch (_) {
      return null;
    } finally {
      syncServerPollInFlight = false;
    }
  }

  function startServerSyncPoller() {
    stopServerSyncPoller();
    syncServerPollTimer = setInterval(() => {
      if (!document.hidden && syncDelegatedToServer) pollServerSyncStatus(false);
    }, 1000);
  }

  function _applySyncStatsDom() {
    if (syncDailyStatEl) {
      let extraEmb = EMBEDDED_INDEX_COUNT;
      if (cachedStoreStats.dailyKeys && cachedStoreStats.dailyKeys.size > 0) {
        extraEmb = 0;
        for (const s of INDEX_DEFS) if (!cachedStoreStats.dailyKeys.has(s.id)) extraEmb++;
        for (const s of CRYPTO_BENCH_DEFS) if (!cachedStoreStats.dailyKeys.has(s.id)) extraEmb++;
      }
      const totalD = cachedStoreStats.dailyCount + extraEmb;
      syncDailyStatEl.textContent = isZh()
        ? `${totalD.toLocaleString()} 个标的（含 ${EMBEDDED_INDEX_COUNT} 个内置）`
        : `${totalD.toLocaleString()} symbols (${EMBEDDED_INDEX_COUNT} embedded)`;
    }
    if (syncHourlyStatEl) {
      syncHourlyStatEl.textContent = isZh()
        ? `${cachedStoreStats.hourlyCount.toLocaleString()} 个标的`
        : `${cachedStoreStats.hourlyCount.toLocaleString()} symbols`;
    }
    if (syncIndStatEl) {
      const indCnt = Number(cachedStoreStats.indicatorCount) || 0;
      syncIndStatEl.textContent = isZh()
        ? `${indCnt.toLocaleString()} 个标的`
        : `${indCnt.toLocaleString()} symbols`;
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
      const indCnt = Number(cachedStoreStats.indicatorCount) || 0;
      stateSyncMetaEl.textContent = isZh()
        ? `日线 ${cachedStoreStats.dailyCount.toLocaleString()} · 小时线 ${cachedStoreStats.hourlyCount.toLocaleString()} · 指标 ${indCnt.toLocaleString()}`
        : `${cachedStoreStats.dailyCount.toLocaleString()} daily \u00b7 ${cachedStoreStats.hourlyCount.toLocaleString()} hourly \u00b7 ${indCnt.toLocaleString()} ind cached`;
    }
    if (typeof syncScreenerCacheCounts === "function") syncScreenerCacheCounts();
  }

  async function refreshSyncCacheStats(opts = null) {
    const countsOnly = Boolean(opts && opts.countsOnly);
    const skipEstimate = Boolean(opts && opts.skipEstimate);
    if (countsOnly) {
      if (_syncStatsInFlight || _syncFullStatsPromise) return cachedStoreStats;
      _syncStatsInFlight = true;
      try {
        const fresh = await idbGetStoreStats({ countsOnly: true, skipEstimate });
        const prev = cachedStoreStats;
        cachedStoreStats = {
          ...fresh,
          dailyKeys: prev.dailyKeys || new Set(),
          hourlyKeys: prev.hourlyKeys || new Set(),
          indicatorKeys: prev.indicatorKeys || new Set(),
          storageUsageBytes: fresh.storageUsageBytes !== null ? fresh.storageUsageBytes : prev.storageUsageBytes,
          storageQuotaBytes: fresh.storageQuotaBytes !== null ? fresh.storageQuotaBytes : prev.storageQuotaBytes,
        };
        _syncLastStatsMs = Date.now();
        _applySyncStatsDom();
      } catch (_) {
      } finally {
        _syncStatsInFlight = false;
      }
      return cachedStoreStats;
    }
    if (_syncFullStatsPromise) return _syncFullStatsPromise;
    _syncFullStatsPromise = (async () => {
      _syncStatsInFlight = true;
      try {
        cachedStoreStats = await idbGetStoreStats({ countsOnly: false, skipEstimate });
        _syncLastStatsMs = Date.now();
        _applySyncStatsDom();
      } catch (_) {
      } finally {
        _syncStatsInFlight = false;
        _syncFullStatsPromise = null;
      }
      return cachedStoreStats;
    })();
    return _syncFullStatsPromise;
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
    syncLogDirty = false;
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

  // Lossless batch-quote daily delta applicator (CNBC 50/req & Tencent 60/req).
  // Returns { ok: true, rows, changed } only when continuity, split/dividend safety, and OHLC validity all hold;
  // otherwise returns { ok: false } so the caller falls back to full /bars delta sync cleanly.
  function applyBatchQuoteToDailyRows(sym, existingRows, q) {
    if (!sym || !Array.isArray(existingRows) || existingRows.length < 2 || !q) return { ok: false };
    const lastIdx = existingRows.length - 1;
    const lastRow = existingRows[lastIdx];
    const prevRow = existingRows[lastIdx - 1];
    const rawDate = (q.rawLastTime && typeof resolveCnbcQuoteTradeDate === "function")
      ? resolveCnbcQuoteTradeDate(sym, { last_time: q.rawLastTime, previous_day_closing: q.pc, open: q.open, volume: q.vol, curmktstatus: q.status }, lastRow, prevRow)
      : String(q.rawDate || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return { ok: false };
    const c = Number(q.px);
    if (!Number.isFinite(c) || c <= 0) return { ok: false };

    const lastDate = String(lastRow[0] || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDate) || rawDate < lastDate) return { ok: false };

    const pc = Number(q.pc);
    const o = Number(q.open);
    const h = Number(q.high);
    const l = Number(q.low);
    const vRaw = Number(q.vol);
    const v = Number.isFinite(vRaw) && vRaw >= 0 ? vRaw : 0;
    const hasOhlc = Number.isFinite(o) && o > 0 && Number.isFinite(h) && h > 0 && Number.isFinite(l) && l > 0;
    const isCloseOnly = Boolean(sym.closeOnly);
    const isReg = isRegularMktStatus(q.status);

    // Self-heal CNBC futures cached bars whose prior day was previously corrupted with next-session Open
    if (sym.kind === "fut" && !isCloseOnly) {
      if (prevRow && Number(prevRow[1]) > 0 && Number(lastRow[1]) > 0 && Math.abs(Number(prevRow[1]) - Number(lastRow[1])) / Number(lastRow[1]) <= 1e-4) {
        return { ok: false };
      }
      if (rawDate > lastDate && hasOhlc && Number(lastRow[1]) > 0 && Math.abs(o - Number(lastRow[1])) / o <= 1e-4) {
        return { ok: false };
      }
    }

    if (rawDate === lastDate) {
      // Overnight PRE_MKT / CLOSED quote where CNBC clears O/H/L to 0.00 and rolls `pc` to `lastDate`'s close.
      if (!isCloseOnly && !hasOhlc) {
        if (!isReg && Math.abs(c - lastRow[4]) / Math.max(lastRow[4], 1e-9) <= 1e-5) {
          const pcMatchesLast = !Number.isFinite(pc) || pc <= 0 || Math.abs(pc - lastRow[4]) / lastRow[4] <= 0.002;
          const pcMatchesPrev = prevRow && Number.isFinite(prevRow[4]) && prevRow[4] > 0 && Math.abs(pc - prevRow[4]) / prevRow[4] <= 0.002;
          if (pcMatchesLast || pcMatchesPrev) return { ok: true, rows: existingRows, changed: false };
        }
        return { ok: false };
      }
      // Split / Tencent qfq ex-dividend guard against prior cached close
      if (Number.isFinite(pc) && pc > 0 && prevRow && Number.isFinite(prevRow[4]) && prevRow[4] > 0) {
        if (Math.abs(pc - prevRow[4]) / prevRow[4] > 0.002) return { ok: false };
      }
      if (isCloseOnly) {
        const no = lastRow[1];
        const nh = Math.max(no, c, lastRow[2]);
        const nl = Math.min(no, c, lastRow[3]);
        const changed = nh !== lastRow[2] || nl !== lastRow[3] || c !== lastRow[4];
        const nextRows = changed ? existingRows.slice() : existingRows;
        if (changed) nextRows[lastIdx] = [rawDate, no, nh, nl, c, 0];
        return { ok: true, rows: nextRows, changed };
      }
      const nh = Math.max(h, o, c, lastRow[2]);
      const nl = Math.min(l, o, c, lastRow[3]);
      const nv = Math.max(v, Number(lastRow[5]) || 0);
      const changed = o !== lastRow[1] || nh !== lastRow[2] || nl !== lastRow[3] || c !== lastRow[4] || nv !== lastRow[5];
      const nextRows = changed ? existingRows.slice() : existingRows;
      if (changed) nextRows[lastIdx] = [rawDate, o, nh, nl, c, nv];
      return { ok: true, rows: nextRows, changed };
    }

    // New trading day (rawDate > lastDate): require <= 4 calendar days (handles 3–4 day long weekends)
    const dayDiff = Math.round((tsFromDateIso(rawDate) - tsFromDateIso(lastDate)) / DAY_SEC);
    if (!Number.isFinite(dayDiff) || dayDiff < 1 || dayDiff > 4) return { ok: false };
    // Continuity & split guard: previous_day_closing MUST match cached last close within 0.2%
    if (!Number.isFinite(pc) || pc <= 0 || !Number.isFinite(lastRow[4]) || lastRow[4] <= 0) return { ok: false };
    if (Math.abs(pc - lastRow[4]) / lastRow[4] > 0.002) return { ok: false };

    if (typeof isUnopenedCnbcQuote === "function" && isUnopenedCnbcQuote(sym, o, h, l, c, v, pc, lastRow)) {
      return { ok: true, rows: existingRows, changed: false };
    }

    if (isCloseOnly) {
      const no = lastRow[4];
      const candRow = [rawDate, no, Math.max(no, c), Math.min(no, c), c, 0];
      if (typeof isDailyGhostRow === "function" && isDailyGhostRow(sym, candRow)) {
        return { ok: true, rows: existingRows, changed: false };
      }
      const nextRows = existingRows.concat([candRow]);
      return { ok: true, rows: nextRows, changed: true };
    }
    if (!hasOhlc) return { ok: false };
    const candRow = [rawDate, o, Math.max(o, h, c), Math.min(o, l, c), c, v];
    if (typeof isDailyGhostRow === "function" && isDailyGhostRow(sym, candRow)) {
      return { ok: true, rows: existingRows, changed: false };
    }
    const nextRows = existingRows.concat([candRow]);
    return { ok: true, rows: nextRows, changed: true };
  }

  async function fetchCnbcBatchDailyQuotes(syms, signal) {
    const out = new Map();
    if (!syms.length) return out;
    const qs = syms.map((s) => s.cnbcSym || s.ticker).join("|");
    const url = `${CNBC_QUOTE_API}?symbols=${encodeURIComponent(qs)}&output=json&exthrs=0`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const resp = await fetchWithTimeout(url, { signal, cache: "no-store" }, 20000);
      if (resp.ok) {
        const d = await resp.json();
        const fqs = d && d.FormattedQuoteResult && d.FormattedQuoteResult.FormattedQuote;
        const arr = Array.isArray(fqs) ? fqs : fqs ? [fqs] : [];
        const byCnbc = new Map();
        for (let i = 0; i < syms.length; i++) {
          byCnbc.set(String(syms[i].cnbcSym || syms[i].ticker).toUpperCase(), syms[i]);
        }
        for (let i = 0; i < arr.length; i++) {
          const fq = arr[i];
          const parsed = parseCnbcQuote(fq);
          if (!parsed) continue;
          const sym = byCnbc.get(String(fq.symbol || "").toUpperCase());
          if (!sym) continue;
          const vRaw = parseCnbcNum(fq.volume);
          const vol = (sym.kind === "stock_idx" && sym.market === "kr" && Number.isFinite(vRaw) && vRaw > 0 && vRaw < 1e7)
            ? vRaw * 1000
            : vRaw;
          out.set(sym.id, {
            rawDate: parsed.regDate || String(fq.last_time || "").slice(0, 10),
            rawLastTime: String(fq.last_time || ""),
            px: parsed.px,
            pc: parsed.pc,
            open: parseCnbcNum(fq.open),
            high: parseCnbcNum(fq.high),
            low: parseCnbcNum(fq.low),
            vol,
            status: parsed.status,
          });
        }
        return out;
      }
      if ((resp.status !== 429 && resp.status < 500) || attempt === 2) break;
      await sleep(500 * attempt);
    }
    return out;
  }

  async function fetchQqBatchDailyQuotes(syms, signal) {
    const out = new Map();
    if (!syms.length) return out;
    const qs = syms.map((s) => encodeURIComponent(s.qqSym)).join(",");
    const url = `${QQ_QUOTE_API}${qs}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const resp = await fetchWithTimeout(url, { signal, cache: "no-store" }, 20000);
      if (resp.ok) {
        const text = await resp.text();
        const qMap = parseQqQuoteMap(text);
        const status = isCnMarketHours() ? "REG_MKT" : "CLOSED";
        for (let i = 0; i < syms.length; i++) {
          const sym = syms[i];
          const p = qMap.get(String(sym.qqSym || "").toLowerCase());
          if (!p) continue;
          const vm = typeof sym.volMult === "number" ? sym.volMult : 100;
          out.set(sym.id, {
            rawDate: p.rawDate,
            px: p.px,
            pc: p.pc,
            open: p.open,
            high: p.high,
            low: p.low,
            vol: Number.isFinite(p.vol) && p.vol >= 0 ? p.vol * vm : 0,
            status,
          });
        }
        return out;
      }
      if ((resp.status !== 429 && resp.status < 500) || attempt === 2) break;
      await sleep(500 * attempt);
    }
    return out;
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
      if (sym.provider === "index" && !hasCryptoIndexApi()) {
        const rawIdx = buildIndexRows(sym.id);
        const rows = corrApplyCleanDailyRows(sym, rawIdx, null, dailyMeta);
        dBars = rows.length;
        dailyMeta.fromCache = true;
        dOk = dBars > 0;
        if (dOk && typeof saveDailyIndicatorsForSymbol === "function") {
          await saveDailyIndicatorsForSymbol(sym, rawIdx, null, null, rows).catch(() => {});
        }
      } else {
        try {
          const rows = await fetchCorrDailyRows(sym, {
            forceRefresh,
            maxAgeMs: 12 * 3600 * 1000,
            saveToIdb: true,
            deepHistory: true,
            syncDividends: true,
            useSyncCpuLock: true,
            signal,
            metaOut: dailyMeta,
          });
          dBars = rows ? rows.length : 0;
          dOk = dBars > 0;
          // Ensure already-fresh cached symbols also have up-to-date precomputed indicators
          if (dOk && dailyMeta.fromCache && typeof isCachedIndicatorTfFresh === "function" && typeof saveDailyIndicatorsForSymbol === "function") {
            const [indRec, divInfo] = await Promise.all([
              idbGetRecord("indicators", sym.id),
              loadCachedDivInfoForSymbol(sym),
            ]);
            if (!isCachedIndicatorTfFresh(indRec, sym, "1D", divInfo)) {
              const dRec = await idbGetRecord("daily", sym.id);
              const rawDailyForInd = (dRec && Array.isArray(dRec.rows) && dRec.rows.length)
                ? dRec.rows
                : (sym.provider === "index" ? buildIndexRows(sym.id) : null);
              if (rawDailyForInd && rawDailyForInd.length) {
                const afMap = dRec && Array.isArray(dRec.altFixes) && dRec.altFixes.length ? new Map(dRec.altFixes) : null;
                await saveDailyIndicatorsForSymbol(sym, rawDailyForInd, afMap, divInfo, rows).catch(() => {});
              }
            }
          }
        } catch (e) {
          if (signal && signal.aborted) throw e;
          errMsg = String(e && e.message || "daily failed");
        }
      }
    }

    if (wantHourly) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (wantDaily) await yieldSyncToUi(false);
      try {
        const rows = await fetchVolHourlyRows(sym, {
          forceRefresh,
          maxAgeMs: 60 * 60 * 1000,
          saveToIdb: true,
          deepHistory: true,
          useSyncCpuLock: true,
          signal,
          metaOut: hourlyMeta,
        });
        hBars = rows ? rows.length : 0;
        hOk = hBars > 0;
        if (hOk && hourlyMeta.fromCache && typeof isCachedIndicatorTfFresh === "function" && typeof saveHourlyIndicatorsForSymbol === "function") {
          const [indRec, divInfo] = await Promise.all([
            idbGetRecord("indicators", sym.id),
            loadCachedDivInfoForSymbol(sym),
          ]);
          if (!isCachedIndicatorTfFresh(indRec, sym, "1H", divInfo)) {
            await saveHourlyIndicatorsForSymbol(sym, rows, undefined, divInfo).catch(() => {});
          }
        }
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
    const scope = cfg.scope || syncState.scope;
    const tfMode = cfg.tfMode || syncState.tfMode;
    const mode = cfg.mode || syncState.mode;
    const forceRefresh = mode === "full";
    const isAndroid = typeof isAndroidApp === "function" && isAndroidApp();
    const reqConc = Math.max(1, Math.min(12, Number(syncState.concurrency) || 6));
    const concurrency = isAndroid ? Math.min(reqConc, 3) : reqConc;

    saveSyncPrefs();

    // True OS multi-threaded delegation to local Python server (0% browser UI thread CPU/RAM!)
    if (serverSyncEnabled && syncServerSupported && !cfg.forceBrowser) {
      try {
        const body = {
          scope,
          tfMode,
          mode,
          concurrency: reqConc,
          startIdx: Math.max(0, Number(cfg.startIdx) || 0),
          keepLog: Boolean(cfg.keepLog),
        };
        if (Array.isArray(cfg.customSyms)) {
          body.symbolIds = cfg.customSyms.map((s) => s.id).filter(Boolean);
        } else if (scope.startsWith("wl:") || scope === "all_wl") {
          body.symbolIds = getMarketUniverse(scope).map((s) => s.id).filter(Boolean);
        }
        const fetchFn = typeof fetchWithTimeout === "function" ? fetchWithTimeout : fetch;
        const resp = await fetchFn("/api/sync/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          cache: "no-store",
        }, 10000);
        if (resp.status === 404) {
          syncServerSupported = false;
        } else if (resp.ok) {
          const data = await resp.json();
          if (data && data.status) {
            syncDelegatedToServer = true;
            applyServerSyncStatusSnapshot(data.status);
            startServerSyncPoller();
            return;
          }
        }
      } catch (_) {}
    }

    const myGen = ++syncGen;
    syncDelegatedToServer = false;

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

    let lastUiMs = 0;
    let lastLogUiMs = 0;
    let lastCpSaveMs = Date.now();
    let statsCounter = 0;

    const pushLog = (sym, res) => {
      syncLogEntries.unshift({ sym, status: res.status, detail: res.detail });
      if (syncLogEntries.length > SYNC_LOG_MAX) syncLogEntries.length = SYNC_LOG_MAX;
      syncLogDirty = true;
    };

    // --- Fast-path Phase 1: Batch-Quote Daily Delta (CNBC 50/req & Tencent 60/req) ---
    // For incremental syncs of already-cached CNBC/QQ symbols (<= 4 days since last bar),
    // batch quotes update 50–60 symbols per HTTP request (~25x faster than per-symbol /bars)!
    const wantDaily = tfMode === "all" || tfMode === "daily";
    const wantHourly = tfMode === "all" || tfMode === "hourly";
    const sliceSyms = allSyms.slice(startOffset);
    const workQueue = []; // { sym, tfMode, dailyPreUpdated?, dailyBatch?, dailyChanged? }
    let usedBatchPhase = false;

    if (!forceRefresh && wantDaily && sliceSyms.length >= 2) {
      const cachedDailyKeys = new Set(await idbGetAllKeys("daily"));
      if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;

      const cnbcBatchPool = [];
      const qqBatchPool = [];
      for (let i = 0; i < sliceSyms.length; i++) {
        const sym = sliceSyms[i];
        if (sym.provider === "cnbc" && !sym.cnbcDailyOnly && !usesAltBars(sym) && cachedDailyKeys.has(sym.id)) {
          cnbcBatchPool.push(sym);
        } else if (sym.provider === "qq" && sym.qqSym && cachedDailyKeys.has(sym.id)) {
          qqBatchPool.push(sym);
        } else {
          workQueue.push({ sym, tfMode });
        }
      }

      const batches = [];
      for (let i = 0; i < cnbcBatchPool.length; i += SYNC_CNBC_BATCH_SIZE) {
        batches.push({ kind: "cnbc", syms: cnbcBatchPool.slice(i, i + SYNC_CNBC_BATCH_SIZE) });
      }
      for (let i = 0; i < qqBatchPool.length; i += SYNC_QQ_BATCH_SIZE) {
        batches.push({ kind: "qq", syms: qqBatchPool.slice(i, i + SYNC_QQ_BATCH_SIZE) });
      }

      if (batches.length > 0) {
        usedBatchPhase = true;
        syncProgressState.usedBatchPhase = true;
        const cutoffIso = addDaysIso(utcTodayIso(), -5);
        let bNext = 0;

        const batchWorker = async (workerIdx) => {
          while (myGen === syncGen) {
            if (syncPaused) await waitIfSyncPaused(myGen);
            if (document.hidden && workerIdx >= SYNC_BG_MAX_WORKERS) await waitIfSyncBgThrottled(workerIdx, myGen);
            if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
            await waitForServerUploadHeadroom(syncAbortCtrl.signal);
            if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
            const bi = bNext++;
            if (bi >= batches.length) return;
            const batch = batches[bi];
            const idList = batch.syms.map((s) => s.id);
            const divIds = adjDiv ? batch.syms.filter((s) => needsDivAdjust(s)).map((s) => s.id) : [];
            const [recMap, indMap, divMap] = await Promise.all([
              idbGetMany("daily", idList),
              idbGetMany("indicators", idList),
              divIds.length ? idbGetDivMany(divIds) : Promise.resolve(new Map()),
            ]);
            if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;

            const getDivInfo = (sym) => {
              if (!adjDiv || !needsDivAdjust(sym)) return null;
              const dr = divMap.get(sym.id);
              if (dr && Array.isArray(dr.dividends) && dr.dividends.length) {
                const norm = typeof normalizeDividends === "function" ? normalizeDividends(dr.dividends) : dr.dividends;
                if (norm.length) return { dividends: norm, tz: typeof dr.tz === "string" && dr.tz ? dr.tz : exchangeTzFor(sym) };
              }
              return null;
            };

            // For smaller sync scopes (<= 200 symbols, e.g. Watchlists / Curated), backfill missing/stale
            // dividends in parallel during Phase 1 so indicator caches are immediately dividend-adjusted.
            if (sliceSyms.length <= 200 && adjDiv && typeof ensureDividendRecordCached === "function") {
              const missingDivSyms = batch.syms.filter((sym) => {
                if (!needsDivAdjust(sym)) return false;
                const rec = recMap.get(sym.id);
                if (!rec || !Array.isArray(rec.rows) || rec.rows.length < 2) return false;
                const dr = divMap.get(sym.id);
                if (!dr || !Array.isArray(dr.dividends)) return true;
                const cut = String(rec.rows[rec.rows.length - 1][0] || utcTodayIso());
                return !(typeof isDivRecordFresh === "function" && isDivRecordFresh(Number(dr.savedMs) || 0, String(dr.savedDate || ""), Number(dr.v) || 1, dr.dividends, String(dr.source || ""), cut));
              });
              if (missingDivSyms.length > 0) {
                let dIdx = 0;
                const dWorker = async () => {
                  while (dIdx < missingDivSyms.length) {
                    if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
                    const sym = missingDivSyms[dIdx++];
                    const rec = recMap.get(sym.id);
                    try {
                      const dRes = await ensureDividendRecordCached(sym, { dailyRows: rec ? rec.rows : [], signal: syncAbortCtrl.signal });
                      if (dRes) divMap.set(sym.id, { dividends: dRes.dividends, tz: dRes.tz, savedMs: Date.now(), savedDate: utcTodayIso(), v: DIV_CACHE_VERSION });
                    } catch (e) {
                      if (syncAbortCtrl.signal.aborted) return;
                    }
                  }
                };
                await Promise.all(Array.from({ length: Math.min(4, missingDivSyms.length) }, () => dWorker()));
                if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
              }
            }

            const indWrites = [];
            const quoteCandidates = [];
            for (let i = 0; i < batch.syms.length; i++) {
              const sym = batch.syms[i];
              const rec = recMap.get(sym.id);
              const rows = rec && Array.isArray(rec.rows) ? rec.rows : null;
              if (!rec || !rec.fullyLoaded || !rows || rows.length < 2) {
                workQueue.push({ sym, tfMode });
                continue;
              }
              const divInfo = getDivInfo(sym);
              const afMap = Array.isArray(rec.altFixes) && rec.altFixes.length ? new Map(rec.altFixes) : null;
              if (isDailyCacheRecordFresh(rec, SYNC_DAILY_TTL_MS)) {
                const curInd = indMap.get(sym.id);
                const needInd = typeof computeDailyIndicatorPartial === "function" && (
                  !isCachedIndicatorTfFresh(curInd, sym, "1D", divInfo) ||
                  curInd.dailySig !== indDailyDataSig(rows, afMap)
                );
                if (wantHourly && hasHourlyData(sym)) {
                  if (needInd) {
                    const part = computeDailyIndicatorPartial(sym, rows, afMap, divInfo);
                    if (part) indWrites.push(part);
                  }
                  workQueue.push({ sym, tfMode: "hourly", dailyPreUpdated: rows.length, dailyBatch: false, dailyChanged: false });
                } else {
                  const meta = { anomEvents: 0 };
                  const cleanRows = corrApplyCleanDailyRows(sym, rows, afMap, meta, divInfo);
                  if (needInd) {
                    const part = computeDailyIndicatorPartial(sym, rows, afMap, divInfo, cleanRows);
                    if (part) indWrites.push(part);
                  }
                  const an = anomalyFixEnabled ? (meta.anomEvents || 0) : 0;
                  if (an > 0) syncProgressState.anomalies += an;
                  syncProgressState.fresh++;
                  syncProgressState.done++;
                  pushLog(sym, {
                    status: "fresh",
                    detail: `1D:${rows.length}` + (tfMode !== "daily" ? " \u00b7 1H:n/a" : "") + (an > 0 ? (isZh() ? ` · ${an}处异常已修复` : ` \u00b7 ${an} anom fixed`) : ""),
                  });
                }
                continue;
              }
              const lastDate = String(rows[rows.length - 1][0] || "");
              if (lastDate >= cutoffIso) {
                quoteCandidates.push({ sym, rec, divInfo, afMap });
              } else {
                workQueue.push({ sym, tfMode });
              }
            }

            if (quoteCandidates.length > 0) {
              let qMap = new Map();
              try {
                qMap = batch.kind === "cnbc"
                  ? await fetchCnbcBatchDailyQuotes(quoteCandidates.map((x) => x.sym), syncAbortCtrl.signal)
                  : await fetchQqBatchDailyQuotes(quoteCandidates.map((x) => x.sym), syncAbortCtrl.signal);
              } catch (e) {
                if (myGen !== syncGen || (syncAbortCtrl && syncAbortCtrl.signal.aborted)) return;
              }
              if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;

              const toWrite = [];
              const nowMs = Date.now();
              const todayKey = utcTodayIso();
              for (let i = 0; i < quoteCandidates.length; i++) {
                const { sym, rec, divInfo, afMap } = quoteCandidates[i];
                const q = qMap.get(sym.id);
                const applied = q ? applyBatchQuoteToDailyRows(sym, rec.rows, q) : { ok: false };
                if (!applied.ok) {
                  workQueue.push({ sym, tfMode });
                  continue;
                }
                const nextRec = {
                  ...rec,
                  rows: applied.rows,
                  histVer: DAILY_HIST_VERSION,
                  savedMs: nowMs,
                };
                toWrite.push(nextRec);
                if (serverSyncEnabled && applied.changed) serverPutCandleRecord("daily", nextRec);
                // Keep in-memory correlation cache consistent if present
                const ck = `${sym.id}|${todayKey}`;
                if (corrDailyCache.has(ck)) corrDailyCache.set(ck, { rows: applied.rows, altFixes: afMap, fullyLoaded: true });

                const curInd = indMap.get(sym.id);
                const needInd = typeof computeDailyIndicatorPartial === "function" && (
                  applied.changed ||
                  !isCachedIndicatorTfFresh(curInd, sym, "1D", divInfo) ||
                  curInd.dailySig !== indDailyDataSig(applied.rows, afMap)
                );

                if (wantHourly && hasHourlyData(sym)) {
                  if (needInd) {
                    const part = computeDailyIndicatorPartial(sym, applied.rows, afMap, divInfo);
                    if (part) indWrites.push(part);
                  }
                  // Daily already updated via fast batch quote — only hourly remains!
                  workQueue.push({ sym, tfMode: "hourly", dailyPreUpdated: applied.rows.length, dailyBatch: true, dailyChanged: applied.changed });
                } else {
                  const meta = { anomEvents: 0 };
                  const cleanRows = corrApplyCleanDailyRows(sym, applied.rows, afMap, meta, divInfo);
                  if (needInd) {
                    const part = computeDailyIndicatorPartial(sym, applied.rows, afMap, divInfo, cleanRows);
                    if (part) indWrites.push(part);
                  }
                  const an = anomalyFixEnabled ? (meta.anomEvents || 0) : 0;
                  if (an > 0) syncProgressState.anomalies += an;
                  if (applied.changed) syncProgressState.synced++;
                  else syncProgressState.fresh++;
                  syncProgressState.done++;
                  const badge = applied.changed ? "ok" : "fresh";
                  pushLog(sym, {
                    status: badge,
                    detail: `1D:${applied.rows.length} (batch)` + (tfMode !== "daily" ? " \u00b7 1H:n/a" : "") + (an > 0 ? (isZh() ? ` · ${an}处异常已修复` : ` \u00b7 ${an} anom fixed`) : ""),
                  });
                }
              }
              if (toWrite.length > 0) {
                await idbPutMany("daily", toWrite);
              }
            }
            if (indWrites.length > 0) {
              await idbMergeIndicatorRecords(indWrites);
              if (serverSyncEnabled) serverPutIndicatorsBatch(indWrites);
            }

            const now = Date.now();
            if (!document.hidden && now - lastUiMs > 220) {
              lastUiMs = now;
              updateSyncStatusText();
              if (syncModal && !syncModal.hidden && syncLogDirty && now - lastLogUiMs > 320) {
                lastLogUiMs = now;
                renderSyncLog();
              }
            }
            await yieldSyncToUi(true);
          }
        };

        const nBatchWorkers = Math.min(concurrency, batches.length);
        await Promise.all(Array.from({ length: nBatchWorkers }, (_, wIdx) => batchWorker(wIdx)));
        if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
        if (!document.hidden) {
          updateSyncStatusText();
          if (syncModal && !syncModal.hidden && syncLogDirty) renderSyncLog();
        }
      }
    } else {
      for (let i = 0; i < sliceSyms.length; i++) {
        workQueue.push({ sym: sliceSyms[i], tfMode });
      }
    }

    // --- Phase 2: Per-Symbol Workers (uncached symbols, Coinbase, hourly, and batch fallbacks) ---
    let qIdx = 0;
    const worker = async (workerIdx) => {
      while (myGen === syncGen) {
        if (syncPaused) await waitIfSyncPaused(myGen);
        if (document.hidden && workerIdx >= SYNC_BG_MAX_WORKERS) await waitIfSyncBgThrottled(workerIdx, myGen);
        if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
        await waitForServerUploadHeadroom(syncAbortCtrl.signal);
        if (myGen !== syncGen || syncAbortCtrl.signal.aborted) return;
        const idx = qIdx++;
        if (idx >= workQueue.length) return;
        const item = workQueue[idx];
        const sym = item.sym;
        try {
          const res = await syncSingleSymbol(sym, item.tfMode, forceRefresh, syncAbortCtrl.signal);
          if (myGen !== syncGen) return;
          if (item.dailyPreUpdated) {
            if (res.status === "fail") res.status = item.dailyChanged ? "ok" : "fresh";
            else if (res.status === "fresh" && item.dailyChanged) res.status = "ok";
            const dTag = item.dailyBatch ? `1D:${item.dailyPreUpdated} (batch)` : `1D:${item.dailyPreUpdated}`;
            res.detail = `${dTag} \u00b7 ${res.detail}`;
          }
          if (res.status === "ok") syncProgressState.synced++;
          else if (res.status === "fresh") syncProgressState.fresh++;
          else {
            syncProgressState.failed++;
            syncFailedSyms.push(sym);
          }
          if (res.anomalies > 0) syncProgressState.anomalies += res.anomalies;
          if (res.dBars > 0 && supportsCandleCache(sym)) cachedStoreStats.dailyKeys.add(sym.id);
          if (res.hBars > 0 && supportsCandleCache(sym)) cachedStoreStats.hourlyKeys.add(sym.id);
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
        if (!cfg.customSyms && !usedBatchPhase && now - lastCpSaveMs > 2500) {
          lastCpSaveMs = now;
          saveSyncCheckpoint({ scope, tfMode, nextIdx: Math.min(total, syncProgressState.done), total, savedMs: now });
        }
        if (!document.hidden && (syncProgressState.done === total || now - lastUiMs > 220)) {
          lastUiMs = now;
          updateSyncStatusText();
          if (syncModal && !syncModal.hidden && syncLogDirty && (syncProgressState.done === total || now - lastLogUiMs > 320)) {
            lastLogUiMs = now;
            renderSyncLog();
          }
          if (statsCounter >= 25 && now - _syncLastStatsMs > 3000 && syncModal && !syncModal.hidden) {
            statsCounter = 0;
            refreshSyncCacheStats({ countsOnly: true, skipEstimate: true });
          }
        }
        await yieldSyncToUi(true);
      }
    };

    if (workQueue.length > 0) {
      const nWorkers = Math.min(concurrency, workQueue.length);
      const workers = [];
      for (let w = 0; w < nWorkers; w++) workers.push(worker(w));
      await Promise.all(workers);
    }

    if (myGen !== syncGen) return;
    syncRunning = false;
    syncPaused = false;
    syncAbortCtrl = null;
    releaseSyncBgWaiters();
    if (!cfg.customSyms) saveSyncCheckpoint(null);
    if (typeof flushServerCacheUploads === "function") await flushServerCacheUploads(4000);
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
    if (syncDelegatedToServer && serverSyncEnabled) {
      fetch("/api/sync/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (d && d.status) applyServerSyncStatusSnapshot(d.status); })
        .catch(() => {});
      return;
    }
    syncPaused = !syncPaused;
    if (!syncPaused) releaseSyncPauseWaiters();
    else if (syncProgressState && !syncProgressState.usedBatchPhase) {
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
    if (syncDelegatedToServer && serverSyncEnabled) {
      stopServerSyncPoller();
      if (syncProgressState && syncProgressState.done > 0 && syncProgressState.done < syncProgressState.total && !syncProgressState.usedBatchPhase) {
        saveSyncCheckpoint({
          scope: syncProgressState.scope,
          tfMode: syncProgressState.tfMode,
          nextIdx: syncProgressState.done,
          total: syncProgressState.total,
          savedMs: Date.now(),
        });
      }
      fetch("/api/sync/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && d.status) applyServerSyncStatusSnapshot(d.status, { noStartPoller: true });
          else {
            syncDelegatedToServer = false;
            syncRunning = false;
            syncPaused = false;
            syncDataControlsUi();
            updateSyncStatusText();
          }
          refreshSyncCacheStats();
        })
        .catch(() => {
          syncDelegatedToServer = false;
          syncRunning = false;
          syncPaused = false;
          syncDataControlsUi();
          updateSyncStatusText();
        });
      return;
    }
    if (syncProgressState && syncProgressState.done > 0 && syncProgressState.done < syncProgressState.total) {
      if (!syncProgressState.usedBatchPhase) {
        saveSyncCheckpoint({
          scope: syncProgressState.scope,
          tfMode: syncProgressState.tfMode,
          nextIdx: syncProgressState.done,
          total: syncProgressState.total,
          savedMs: Date.now(),
        });
      }
      syncProgressState.cancelled = true;
    }
    syncGen++;
    syncRunning = false;
    syncPaused = false;
    releaseSyncPauseWaiters();
    releaseSyncBgWaiters();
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
    const [daily, hourly, indicators] = await Promise.all([dumpStore("daily"), dumpStore("hourly"), dumpStore("indicators")]);
    if (!daily.length && !hourly.length) {
      showToast("No cached market data to export yet");
      return;
    }
    const payload = JSON.stringify({
      version: 2,
      kind: "mtg_market_candles",
      exportedMs: Date.now(),
      daily,
      hourly,
      indicators,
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
        if (Array.isArray(data.indicators) && data.indicators.length) {
          await idbMergeIndicatorRecords(data.indicators);
        }
        if (typeof backfillCachedIndicators === "function") {
          await backfillCachedIndicators().catch(() => {});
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
    if (syncDelegatedToServer && serverSyncEnabled) {
      pollServerSyncStatus(true);
    } else if (syncRunning) {
      refreshSyncCacheStats({ countsOnly: true, skipEstimate: true });
    } else {
      if (serverSyncEnabled && syncServerSupported) pollServerSyncStatus(true);
      refreshSyncCacheStats().then((st) => {
        if (!syncRunning && st && typeof backfillCachedIndicators === "function") {
          const missingInd = (st.idbDailyCount > 0 || st.idbHourlyCount > 0) && st.idbIndicatorCount < Math.max(st.idbDailyCount, st.idbHourlyCount);
          if (missingInd) {
            backfillCachedIndicators().then((res) => {
              if (res && res.updated > 0) refreshSyncCacheStats();
            }).catch(() => {});
          }
        }
      });
    }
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
  window.__mtgApplyBatchQuote = applyBatchQuoteToDailyRows;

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
  // Flush pending sync progress UI immediately when returning from background, and checkpoint when hidden
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (syncRunning && syncProgressState && !syncProgressState.usedBatchPhase && syncProgressState.done > 0 && syncProgressState.done < syncProgressState.total) {
        saveSyncCheckpoint({
          scope: syncProgressState.scope,
          tfMode: syncProgressState.tfMode,
          nextIdx: syncProgressState.done,
          total: syncProgressState.total,
          savedMs: Date.now(),
        });
      }
      return;
    }
    releaseSyncBgWaiters();
    if (syncDelegatedToServer && serverSyncEnabled) {
      pollServerSyncStatus(true);
    } else if (syncRunning || syncProgressState) {
      updateSyncStatusText();
      updateSyncMiniPill();
      if (syncModal && !syncModal.hidden) {
        if (syncLogDirty) renderSyncLog();
        refreshSyncCacheStats({ countsOnly: true, skipEstimate: true });
      }
    }
  });

  // Hydrate initial cache stats asynchronously without blocking startup (and reattach to any active server sync)
  if (!IS_EMBED) {
    setTimeout(() => {
      refreshSyncCacheStats();
      if (serverSyncEnabled && syncServerSupported) pollServerSyncStatus(false);
    }, 1500);
  }
