
  const SERVER_PERSISTED_KEYS = new Set(__PERSISTED_KEYS_JSON__);
  const _srvInit = window.__SERVER_STATE__ && typeof window.__SERVER_STATE__ === "object" ? window.__SERVER_STATE__ : null;
  try { delete window.__SERVER_STATE__; } catch (_) {}
  const serverSyncEnabled = Boolean(_srvInit);
  let serverStateFile = (_srvInit && typeof _srvInit.file === "string" && _srvInit.file) || "user_state.json";
  let serverStatePath = (_srvInit && typeof _srvInit.path === "string" && _srvInit.path) || "";
  let serverStateIsCustom = Boolean(_srvInit && _srvInit.isCustom);
  let serverStateRev = _srvInit && Number.isFinite(Number(_srvInit.rev)) ? Number(_srvInit.rev) : 0;
  let serverSyncStatus = serverSyncEnabled ? "ok" : "local";
  let serverPendingPatch = null;
  let serverPendingMerge = null;
  let serverPendingUnset = null;
  const serverDirtyKeys = new Set();
  let serverFlushInFlight = false;
  let serverWarnedMs = 0;

  // Optional auto-save & cross-device synced file via Chrome File System Access API (Desktop file://)
  // or Android Storage Access Framework persistent URI (Google Drive / Syncthing / local folder).
  const FSA_IDB_NAME = "tv_file_sync_v1";
  const FSA_IDB_STORE = "handles";
  const FSA_IDB_KEY = "stateFile";
  const SYNC_FILE_BASE_KEY = "tv.syncFileBase";
  const SYNC_FILE_META_KEY = "tv.syncFileMeta";
  const LAN_SYNC_BASE_KEY = "tv.lanSyncBase";
  const LAN_SYNC_META_KEY = "tv.lanSyncMeta";
  const GH_SYNC_BASE_KEY = "tv.ghSyncBase";
  const GH_SYNC_META_KEY = "tv.ghSyncMeta";
  const GH_SYNC_LOCAL_CFG_KEY = "tv.ghSyncCfg";
  const hasFsaSupport = () => typeof window.showOpenFilePicker === "function" && typeof window.showSaveFilePicker === "function";
  const hasAndroidSafSync = () => {
    try {
      const br = window.MyTradingGearsAndroid;
      return Boolean(br && typeof br.pickLinkedStateFile === "function" && typeof br.readLinkedStateFile === "function" && typeof br.writeLinkedStateFile === "function");
    } catch (_) {
      return false;
    }
  };
  const hasAndroidLanSync = () => {
    try {
      const br = window.MyTradingGearsAndroid;
      return Boolean(br && typeof br.getLanSyncConfig === "function" && typeof br.lanSyncPull === "function" && typeof br.lanSyncPush === "function");
    } catch (_) {
      return false;
    }
  };
  const hasAndroidGitHubSync = () => {
    try {
      const br = window.MyTradingGearsAndroid;
      return Boolean(br && typeof br.getGitHubSyncConfig === "function" && typeof br.githubSyncConnect === "function" && typeof br.githubSyncPull === "function" && typeof br.githubSyncPush === "function");
    } catch (_) {
      return false;
    }
  };
  const hasLinkedFileSupport = () => hasAndroidSafSync() || hasFsaSupport();
  let linkedFileMode = "none"; // "none" | "fsa" | "android"
  let linkedFileHandle = null;
  let linkedFileName = "";
  let linkedFileStatus = "none"; // "none" | "ok" | "prompt" | "err"
  let linkedFileReadOnly = false;
  let linkedFileTimer = null;
  let linkedFileInFlight = false;
  let linkedFilePending = false;
  let linkedFileDirtyBeforeReconnect = false;
  let linkedFileLastSavedStateJson = "";
  let linkedFileLastHash = "";
  let linkedFileLastSyncMs = 0;
  let linkedFileWarnedMs = 0;
  let _onScheduleLinkedFileSave = null;
  let _onSyncFsaUi = null;

  // Option B: Direct LAN / Tailscale Desktop Sync state (Android client + Desktop listener status)
  let lanSyncEnabled = false;
  let lanSyncUrl = "";
  let lanSyncToken = "";
  let lanSyncStatus = "none"; // "none" | "ok" | "offline" | "auth_err" | "err"
  let lanSyncLastRev = -1;
  let lanSyncLastSyncMs = 0;
  let lanSyncLastError = "";
  let lanSyncTimer = null;
  let lanSyncInFlight = false;
  let lanSyncPending = false;
  let lanSyncLastSavedStateJson = "";
  let desktopLanInfo = null; // { enabled, running, port, token, urls, primaryUrl, adbUrl, pairCode, lastClientSyncMs }
  let _onScheduleLanSyncSave = null;

  // Option A: Private GitHub Repository Sync state (Desktop server status + Android / standalone file:// client)
  let ghSyncEnabled = false;
  let ghSyncRepo = "";
  let ghSyncPath = "user_state.json";
  let ghSyncLogin = "";
  let ghSyncTokenMask = "";
  let ghSyncSha = "";
  let ghSyncEtag = "";
  let ghSyncStatus = "off"; // "off" | "ok" | "offline" | "auth_err" | "err"
  let ghSyncLastSyncMs = 0;
  let ghSyncLastError = "";
  let ghSyncTimer = null;
  let ghSyncInFlight = false;
  let ghSyncPending = false;
  let ghSyncLastSavedStateJson = "";
  let desktopGhInfo = null; // { enabled, status, repo, repoUrl, path, login, tokenMask, lastSyncMs, lastAction, lastError }
  let _onScheduleGhSyncSave = null;

  function openFsaDb() {
    return new Promise((resolve) => {
      try {
        if (!window.indexedDB) { resolve(null); return; }
        const req = window.indexedDB.open(FSA_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(FSA_IDB_STORE)) db.createObjectStore(FSA_IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }
  async function idbLoadFileHandle() {
    const db = await openFsaDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FSA_IDB_STORE, "readonly");
        const r = tx.objectStore(FSA_IDB_STORE).get(FSA_IDB_KEY);
        r.onsuccess = () => { db.close(); resolve(r.result || null); };
        r.onerror = () => { db.close(); resolve(null); };
      } catch (_) { try { db.close(); } catch (__) {} resolve(null); }
    });
  }
  async function idbSaveFileHandle(handle) {
    const db = await openFsaDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FSA_IDB_STORE, "readwrite");
        tx.objectStore(FSA_IDB_STORE).put(handle, FSA_IDB_KEY);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      } catch (_) { try { db.close(); } catch (__) {} resolve(); }
    });
  }
  async function idbClearFileHandle() {
    const db = await openFsaDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FSA_IDB_STORE, "readwrite");
        tx.objectStore(FSA_IDB_STORE).delete(FSA_IDB_KEY);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      } catch (_) { try { db.close(); } catch (__) {} resolve(); }
    });
  }

  const lastSeenLsRaw = new Map();
  let lsWarnedMs = 0;
  function readLsRaw(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }
  function lsGet(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return fallback;
      return JSON.parse(raw);
    } catch (_) { return fallback; }
  }
  function getSyncStatusMeta() {
    if (serverSyncEnabled) {
      if (serverSyncStatus === "ok") {
        return {
          cls: "ok",
          text: serverStateIsCustom ? `Synced file: ${serverStateFile}` : `Auto-saved to ${serverStateFile}`,
        };
      }
      if (serverSyncStatus === "err") return { cls: "err", text: "Server disconnected (browser only)" };
      return { cls: "", text: "Saved in browser only" };
    }
    if (linkedFileStatus === "ok" && linkedFileName) {
      return {
        cls: linkedFileReadOnly ? "warn" : "ok",
        text: linkedFileReadOnly ? `Synced (read-only): ${linkedFileName}` : `Auto-synced to ${linkedFileName}`,
      };
    }
    if (linkedFileStatus === "prompt" && linkedFileName) return { cls: "warn", text: `Reconnect ${linkedFileName}` };
    if (linkedFileStatus === "err") return { cls: "err", text: "Auto-sync paused (local only)" };
    if (ghSyncEnabled) {
      if (ghSyncStatus === "ok") return { cls: "ok", text: "GitHub synced" };
      if (ghSyncStatus === "auth_err" || ghSyncStatus === "err") return { cls: "err", text: "GitHub Sync error" };
      return { cls: "warn", text: "GitHub Sync offline" };
    }
    return { cls: "", text: "Saved in browser only" };
  }
  function syncServerStatusUi() {
    const meta = getSyncStatusMeta();
    const row = document.getElementById("state-sync-row");
    const dispTxt = typeof t === "function" ? t(meta.text) : meta.text;
    if (row) {
      row.className = "wl-pop-sync" + (meta.cls ? " " + meta.cls : "");
      const txt = row.querySelector(".wl-pop-sync-txt");
      if (txt) { txt.textContent = dispTxt; txt.title = dispTxt; }
    }
    const dot = document.getElementById("state-btn-dot");
    if (dot) dot.className = "state-btn-dot" + (meta.cls ? " " + meta.cls : "");
    const btn = document.getElementById("state-btn");
    if (btn) {
      const rawTitle = `Data & backup (user_state.json) \u00b7 ${meta.text}`;
      btn.title = typeof t === "function" ? t(rawTitle) : rawTitle;
    }
    if (_onSyncFsaUi) _onSyncFsaUi();
  }
  function queueServerPatch(key, val) {
    if (!serverSyncEnabled || !SERVER_PERSISTED_KEYS.has(key)) return;
    if (serverPendingMerge) delete serverPendingMerge[key];
    if (serverPendingUnset) delete serverPendingUnset[key];
    (serverPendingPatch ||= {})[key] = val;
    serverDirtyKeys.add(key);
    flushServerQueue();
  }
  function queueServerMerge(key, sub) {
    if (!serverSyncEnabled || !SERVER_PERSISTED_KEYS.has(key) || !sub || typeof sub !== "object") return;
    const entries = Object.entries(sub);
    if (!entries.length) return;
    if (serverPendingPatch && Object.prototype.hasOwnProperty.call(serverPendingPatch, key)) {
      const cur = serverPendingPatch[key];
      const base = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur } : {};
      for (const [sk, sv] of entries) base[sk] = sv;
      serverPendingPatch[key] = base;
    } else {
      const target = ((serverPendingMerge ||= {})[key] ||= {});
      for (const [sk, sv] of entries) {
        target[sk] = sv;
        if (serverPendingUnset && serverPendingUnset[key]) serverPendingUnset[key].delete(sk);
      }
    }
    serverDirtyKeys.add(key);
    flushServerQueue();
  }
  function queueServerUnset(key, subKeys) {
    if (!serverSyncEnabled || !SERVER_PERSISTED_KEYS.has(key) || !Array.isArray(subKeys) || !subKeys.length) return;
    if (serverPendingPatch && Object.prototype.hasOwnProperty.call(serverPendingPatch, key)) {
      const cur = serverPendingPatch[key];
      if (cur && typeof cur === "object" && !Array.isArray(cur)) {
        const base = { ...cur };
        for (const sk of subKeys) delete base[sk];
        serverPendingPatch[key] = base;
      }
    } else {
      const set = ((serverPendingUnset ||= {})[key] ||= new Set());
      for (const sk of subKeys) {
        set.add(sk);
        if (serverPendingMerge && serverPendingMerge[key]) delete serverPendingMerge[key][sk];
      }
    }
    serverDirtyKeys.add(key);
    flushServerQueue();
  }
  function takeServerPayload() {
    const body = {};
    let any = false;
    if (serverPendingPatch && Object.keys(serverPendingPatch).length) {
      body.patch = serverPendingPatch;
      any = true;
    }
    if (serverPendingMerge) {
      const m = {};
      for (const [k, v] of Object.entries(serverPendingMerge)) {
        if (v && Object.keys(v).length) m[k] = v;
      }
      if (Object.keys(m).length) { body.merge = m; any = true; }
    }
    if (serverPendingUnset) {
      const u = {};
      for (const [k, set] of Object.entries(serverPendingUnset)) {
        if (set && set.size) u[k] = Array.from(set);
      }
      if (Object.keys(u).length) { body.unset = u; any = true; }
    }
    serverPendingPatch = null;
    serverPendingMerge = null;
    serverPendingUnset = null;
    return any ? body : null;
  }
  function hasPendingServerWork() {
    return Boolean(
      (serverPendingPatch && Object.keys(serverPendingPatch).length) ||
      (serverPendingMerge && Object.keys(serverPendingMerge).length) ||
      (serverPendingUnset && Object.keys(serverPendingUnset).length)
    );
  }
  function requeueDirtyKeysFromStorage() {
    if (!serverDirtyKeys.size) return;
    for (const k of serverDirtyKeys) {
      const raw = readLsRaw(k);
      if (raw === null) continue;
      try { (serverPendingPatch ||= {})[k] = JSON.parse(raw); } catch (_) {}
    }
  }
  async function flushServerQueue() {
    if (!serverSyncEnabled || serverFlushInFlight) return;
    if (serverSyncStatus === "err" && serverDirtyKeys.size) requeueDirtyKeysFromStorage();
    const payload = takeServerPayload();
    if (!payload) return;
    serverFlushInFlight = true;
    const sentKeys = new Set([
      ...Object.keys(payload.patch || {}),
      ...Object.keys(payload.merge || {}),
      ...Object.keys(payload.unset || {}),
    ]);
    try {
      const raw = JSON.stringify(payload);
      const resp = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw,
        cache: "no-store",
        keepalive: raw.length < 60000,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const res = await resp.json().catch(() => null);
      if (res && Number.isFinite(Number(res.rev)) && Number(res.rev) > serverStateRev) {
        serverStateRev = Number(res.rev);
      }
      if (serverSyncStatus !== "ok") {
        serverSyncStatus = "ok";
        syncServerStatusUi();
      }
      for (const k of sentKeys) {
        const stillQueued = Boolean(
          (serverPendingPatch && Object.prototype.hasOwnProperty.call(serverPendingPatch, k)) ||
          (serverPendingMerge && serverPendingMerge[k] && Object.keys(serverPendingMerge[k]).length) ||
          (serverPendingUnset && serverPendingUnset[k] && serverPendingUnset[k].size)
        );
        if (!stillQueued) serverDirtyKeys.delete(k);
      }
    } catch (_) {
      if (serverSyncStatus !== "err") {
        serverSyncStatus = "err";
        syncServerStatusUi();
      }
      const now = Date.now();
      if (typeof showToast === "function" && now - serverWarnedMs > 15000) {
        serverWarnedMs = now;
        showToast("Auto-save server disconnected \u2014 changes saved in browser until reconnected", "alert");
      }
    } finally {
      serverFlushInFlight = false;
      if (serverSyncStatus === "ok" && hasPendingServerWork()) {
        flushServerQueue();
      }
    }
  }
  const LOCAL_FALLBACK_KEYS = new Set(["tv.theme", "tv.lang", "tv.toolbarOrder"]);

  function flushServerQueueBeacon() {
    if (!serverSyncEnabled) return;
    if ((serverSyncStatus === "err" || serverFlushInFlight) && serverDirtyKeys.size) {
      requeueDirtyKeysFromStorage();
    }
    const payload = takeServerPayload();
    if (!payload) return;
    const raw = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon("/api/state", new Blob([raw], { type: "text/plain" }))) {
        return;
      }
      fetch("/api/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: raw, keepalive: raw.length < 60000 }).catch(() => {});
    } catch (_) {}
  }
  if (serverSyncEnabled && !IS_EMBED) {
    if (_srvInit.exists) {
      const st = _srvInit.state && typeof _srvInit.state === "object" ? _srvInit.state : {};
      let anyBackfill = false;
      for (const k of SERVER_PERSISTED_KEYS) {
        try {
          if (Object.prototype.hasOwnProperty.call(st, k)) {
            const raw = JSON.stringify(st[k]);
            window.localStorage.setItem(k, raw);
            lastSeenLsRaw.set(k, raw);
          } else if (LOCAL_FALLBACK_KEYS.has(k)) {
            const localRaw = readLsRaw(k);
            if (localRaw !== null) {
              lastSeenLsRaw.set(k, localRaw);
              try {
                (serverPendingPatch ||= {})[k] = JSON.parse(localRaw);
                serverDirtyKeys.add(k);
                anyBackfill = true;
              } catch (_) {}
            } else {
              lastSeenLsRaw.set(k, null);
            }
          } else {
            window.localStorage.removeItem(k);
            lastSeenLsRaw.set(k, null);
          }
        } catch (_) {}
      }
      if (anyBackfill) flushServerQueue();
    } else {
      let anyLocal = false;
      for (const k of SERVER_PERSISTED_KEYS) {
        const raw = readLsRaw(k);
        if (raw !== null) {
          try { (serverPendingPatch ||= {})[k] = JSON.parse(raw); serverDirtyKeys.add(k); anyLocal = true; } catch (_) {}
        }
      }
      if (anyLocal) flushServerQueue();
    }
  }

  function lsSet(key, val, opts = null) {
    const raw = JSON.stringify(val);
    let ok = false;
    try {
      window.localStorage.setItem(key, raw);
      lastSeenLsRaw.set(key, raw);
      ok = true;
    } catch (_) {
      if (key !== "tv.idxBars" && key !== "tv.cbPrevClose") {
        try {
          window.localStorage.removeItem("tv.idxBars");
          window.localStorage.removeItem("tv.cbPrevClose");
          window.localStorage.setItem(key, raw);
          lastSeenLsRaw.set(key, raw);
          ok = true;
        } catch (_) {}
      }
      if (!ok) {
        const now = Date.now();
        if (typeof showToast === "function" && now - lsWarnedMs > 10000 && key !== "tv.idxBars" && key !== "tv.cbPrevClose") {
          lsWarnedMs = now;
          showToast("Could not save changes \u2014 browser storage is full or unavailable", "alert");
        }
      }
    }
    if (ok && !(opts && opts.skipServer)) queueServerPatch(key, val);
    if (ok && !(opts && opts.skipFileSave) && SERVER_PERSISTED_KEYS.has(key)) {
      if (_onScheduleLinkedFileSave) _onScheduleLinkedFileSave(false);
      if (_onScheduleLanSyncSave) _onScheduleLanSyncSave(false);
      if (_onScheduleGhSyncSave) _onScheduleGhSyncSave(false);
    }
    return ok;
  }
  function lsMergeObj(key, patch, fallback = {}) {
    const cur = lsGet(key, fallback);
    const base = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...fallback, ...cur } : { ...fallback };
    const mergeSub = {};
    const unsetKeys = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) { delete base[k]; unsetKeys.push(k); }
      else { base[k] = v; mergeSub[k] = v; }
    }
    const ok = lsSet(key, base, { skipServer: true });
    if (ok) {
      if (Object.keys(mergeSub).length) queueServerMerge(key, mergeSub);
      if (unsetKeys.length) queueServerUnset(key, unsetKeys);
    }
    return base;
  }

  function normalizeChartType(v) {
    return (v === "line" || v === "area" || v === "baseline") ? "line" : "hollow";
  }
  let chartType = normalizeChartType(lsGet("tv.chartType", "hollow"));
  const DEFAULT_IND = { bb: false, ema: false, vwap: false, st: false, vol: true, rsi: false, stoch: false, atr: false };
  const ind = Object.assign({}, DEFAULT_IND, lsGet("tv.ind", {}));
  const DEFAULT_PANE_FRACS = { vol: 0.14, macd: 0.22, rsi: 0.16, stoch: 0.16, atr: 0.14 };
  let paneFracs = Object.assign({}, DEFAULT_PANE_FRACS, lsGet("tv.paneFracs", {}));
  const DEFAULT_PANE_MIN = { macd: false, vol: false };
  function normalizePaneMin(raw) {
    return {
      macd: Boolean(raw && typeof raw === "object" && raw.macd),
      vol: Boolean(raw && typeof raw === "object" && raw.vol),
    };
  }
  let paneMinimized = normalizePaneMin(lsGet("tv.paneMin", DEFAULT_PANE_MIN));
  let maximizedPane = null; // null | "macd" | "vol" (session-only)
  function parseProjEntry(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const has = (k) => Object.prototype.hasOwnProperty.call(obj, k);
    if (!has("count") && !has("target") && !has("pct") && !has("enabled") && !has("wave")) return null;
    let count = DEFAULT_PROJ_COUNT;
    let target = DEFAULT_PROJ_TARGET;
    let legacyPct = 0;
    let wave = DEFAULT_PROJ_WAVE;
    let wavePts = null;
    let tf = DEFAULT_TIMEFRAME;
    let enabled = DEFAULT_PROJ_ENABLED;
    const sc = Math.round(Number(obj.count));
    if (obj.count !== undefined && Number.isFinite(sc)) count = Math.max(0, Math.min(MAX_PROJ_BARS, sc));
    if (has("target")) {
      const st = obj.target === null || obj.target === "" ? null : Number(obj.target);
      target = st !== null && Number.isFinite(st) && st > 0 ? st : null;
    } else if (has("pct") && obj.pct !== undefined && obj.pct !== null) {
      const sp = Number(obj.pct);
      if (Number.isFinite(sp) && Math.abs(sp) >= 1e-9) {
        legacyPct = Math.max(-99, Math.min(1000, Math.round(sp * 10000) / 10000));
      }
    }
    if (has("wave")) wave = projWaveSpec(obj.wave).id;
    if (has("wavePts")) wavePts = normalizeProjWavePts(wave, obj.wavePts);
    if (typeof obj.tf === "string" && TF_META[obj.tf]) tf = obj.tf;
    if (typeof obj.enabled === "boolean") enabled = obj.enabled;
    else if (count === 0) enabled = false;
    return { enabled, count, target, legacyPct, wave, wavePts, tf };
  }
  function loadProjForActiveSymbol(symId) {
    hoverProjPivotIdx = -1;
    const id = symId || DEFAULT_SYMBOL;
    const entry = (id && Object.prototype.hasOwnProperty.call(projBySym, id))
      ? projBySym[id]
      : projFallback;
    if (entry) {
      projEnabled = entry.enabled;
      projCount = entry.count;
      projTarget = entry.target;
      projLegacyPct = entry.legacyPct || 0;
      projWave = projWaveSpec(entry.wave).id;
      projWavePts = normalizeProjWavePts(projWave, entry.wavePts);
      projBaseTf = entry.tf;
    } else {
      projEnabled = DEFAULT_PROJ_ENABLED;
      projCount = DEFAULT_PROJ_COUNT;
      projTarget = DEFAULT_PROJ_TARGET;
      projLegacyPct = 0;
      projWave = DEFAULT_PROJ_WAVE;
      projWavePts = null;
      projBaseTf = DEFAULT_TIMEFRAME;
    }
  }
  function loadProjFromStorage(symId) {
    const savedProj = lsGet("tv.proj", null);
    projBySym = {};
    projFallback = null;
    if (savedProj && typeof savedProj === "object" && !Array.isArray(savedProj)) {
      projFallback = parseProjEntry(savedProj);
      for (const [k, v] of Object.entries(savedProj)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          const parsed = parseProjEntry(v);
          if (parsed) projBySym[k] = parsed;
        }
      }
    }
    loadProjForActiveSymbol(symId);
  }
  loadProjFromStorage(DEFAULT_SYMBOL);
