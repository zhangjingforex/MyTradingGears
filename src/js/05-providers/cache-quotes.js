  // --- Real-time sync, per-symbol cache & multi-symbol picker ---
  const symbolCache = new Map();
  let activeState = null;
  let dailyIndex = new Map();
  let hourlyIndex = new Map();

  let liveEnabled = true;
  let ws = null;
  let wsSubscribedId = null;
  let reconnectTimer = null;
  let reconcileTimer = null;
  let cnbcPollTimer = null;
  let fngPollTimer = null;
  let rolloverTimer = null;
  let hourlyRolloverTimer = null;
  let staleTimer = null;
  let lastWsMsgMs = 0;
  let reconnectAttempt = 0;

  // Dedicated Worker-backed timers avoid Chrome's main-thread background-tab
  // throttling so tab titles stay current while the tab is hidden.
  let bgWorker = null;
  let bgWorkerFailed = IS_EMBED || typeof Worker === "undefined";
  let bgTimerSeq = 1;
  const bgTimers = new Map();

  function fireBgTimer(id) {
    const entry = bgTimers.get(id);
    if (!entry) return;
    if (entry.repeat) {
      scheduleBgEntry(id, entry);
    } else {
      bgTimers.delete(id);
    }
    entry.fn();
  }

  function fallbackBgTimersToNative() {
    bgWorkerFailed = true;
    if (bgWorker) {
      try { bgWorker.terminate(); } catch (_) {}
      bgWorker = null;
    }
    const now = Date.now();
    for (const [id, entry] of bgTimers) {
      if (entry.nativeId === null) {
        entry.nativeId = window.setTimeout(() => { entry.nativeId = null; fireBgTimer(id); }, Math.max(0, entry.due - now));
      }
    }
  }

  function ensureBgWorker() {
    if (bgWorkerFailed) return null;
    if (bgWorker) return bgWorker;
    try {
      const code = "const m=new Map();onmessage=e=>{const d=e.data;if(d.op==='s'){clearTimeout(m.get(d.id));m.set(d.id,setTimeout(()=>{m.delete(d.id);postMessage(d.id);},d.ms));}else if(d.op==='c'){clearTimeout(m.get(d.id));m.delete(d.id);}};";
      const blobUrl = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
      const w = new Worker(blobUrl);
      URL.revokeObjectURL(blobUrl);
      w.onmessage = (e) => fireBgTimer(e.data);
      w.onerror = () => fallbackBgTimersToNative();
      bgWorker = w;
      return w;
    } catch (_) {
      bgWorkerFailed = true;
      return null;
    }
  }

  function scheduleBgEntry(id, entry) {
    entry.due = Date.now() + entry.ms;
    const w = ensureBgWorker();
    if (w) {
      entry.nativeId = null;
      w.postMessage({ op: "s", id, ms: entry.ms });
    } else {
      entry.nativeId = window.setTimeout(() => { entry.nativeId = null; fireBgTimer(id); }, entry.ms);
    }
  }

  function bgSetTimeout(fn, ms, repeat = false) {
    const id = bgTimerSeq++;
    const entry = { fn, ms: Math.max(0, ms || 0), due: 0, nativeId: null, repeat };
    bgTimers.set(id, entry);
    scheduleBgEntry(id, entry);
    return id;
  }

  function bgClearTimeout(id) {
    if (id === null || id === undefined) return;
    const entry = bgTimers.get(id);
    if (!entry) return;
    bgTimers.delete(id);
    if (entry.nativeId !== null) window.clearTimeout(entry.nativeId);
    else if (bgWorker) bgWorker.postMessage({ op: "c", id });
  }
  let syncAbort = null;
  let dailyAbort = null;
  let hourlyAbort = null;
  let hourlyTargetStart = null;
  let indicatorsDirty = false;
  let idlePrefetchTimer = null;
  let batchRebuildTimer = null;

  // --- Persistent IndexedDB candle & indicator cache (shared across tabs & reloads; safe no-op if unavailable) ---
  const IDB_NAME = "tv_candles_v1";
  const IDB_VERSION = 2;
  const DAILY_HIST_VERSION = 2;
  const HOURLY_HIST_VERSION = 2;
  const IND_CACHE_VERSION = 1;
  const IDB_MAX_HOURLY_ROWS = 60000;
  const IDB_MAX_SYMBOLS = 35000;
  const DIV_IDB_NAME = "tv_dividends_v1";
  const DIV_CACHE_VERSION = 2;
  const DIV_CACHE_TTL_MS = 24 * 3600 * 1000;
  const DIV_IDB_MAX_SYMBOLS = 35000;
  const DIV_BG_CONCURRENCY = 2;
  const DIV_BG_EXTRA_CAP = 40;
  const DIV_BG_POLL_MS = 60 * 60 * 1000;
  let idbPromise = null;
  let divIdbPromise = null;
  const idbSaveTimers = new Map();
  let idbDailyWriteCount = 0;
  let idbHourlyWriteCount = 0;
  let divIdbWriteCount = 0;
  const SYMBOL_CACHE_MAX = 16;

  function evictSymbolCacheLru() {
    if (symbolCache.size <= SYMBOL_CACHE_MAX) return;
    const pinned = new Set();
    if (activeSymbol) pinned.add(activeSymbol.id);
    if (Array.isArray(compareList)) {
      for (const c of compareList) if (c && c.sym) pinned.add(c.sym.id);
    }
    for (const k of symbolCache.keys()) {
      if (symbolCache.size <= SYMBOL_CACHE_MAX) break;
      if (pinned.has(k)) continue;
      symbolCache.delete(k);
    }
  }

  function openCandleDb() {
    if (idbPromise) return idbPromise;
    if (typeof indexedDB === "undefined") {
      idbPromise = Promise.resolve(null);
      return idbPromise;
    }
    idbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("daily")) db.createObjectStore("daily", { keyPath: "id" });
          if (!db.objectStoreNames.contains("hourly")) db.createObjectStore("hourly", { keyPath: "id" });
          if (!db.objectStoreNames.contains("indicators")) db.createObjectStore("indicators", { keyPath: "id" });
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { try { db.close(); } catch (_) {} idbPromise = null; };
          resolve(db);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return idbPromise;
  }

  async function idbGetRecord(storeName, id) {
    const db = await openCandleDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbGetMany(storeName, ids) {
    const out = new Map();
    if (!Array.isArray(ids) || !ids.length) return out;
    const db = await openCandleDb();
    if (!db) return out;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const store = tx.objectStore(storeName);
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          const req = store.get(id);
          req.onsuccess = () => { if (req.result) out.set(id, req.result); };
        }
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => resolve(out);
        tx.onabort = () => resolve(out);
      } catch (_) {
        resolve(out);
      }
    });
  }

  async function idbPutMany(storeName, recs) {
    if (!Array.isArray(recs) || !recs.length) return 0;
    const db = await openCandleDb();
    if (!db) return 0;
    return new Promise((resolve) => {
      let wrote = 0;
      try {
        const tx = db.transaction(storeName, "readwrite");
        const store = tx.objectStore(storeName);
        for (let i = 0; i < recs.length; i++) {
          const rec = recs[i];
          if (rec && rec.id && Array.isArray(rec.rows) && rec.rows.length) {
            store.put(rec);
            wrote++;
          }
        }
        tx.oncomplete = () => resolve(wrote);
        tx.onerror = () => resolve(0);
        tx.onabort = () => resolve(0);
      } catch (_) {
        resolve(0);
      }
    });
  }

  const _idbPruningStores = new Set();
  async function idbCountStore(storeName) {
    const db = await openCandleDb();
    if (!db || !db.objectStoreNames.contains(storeName)) return 0;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).count();
        req.onsuccess = () => resolve(Number(req.result) || 0);
        req.onerror = () => resolve(0);
      } catch (_) {
        resolve(0);
      }
    });
  }

  async function idbPruneStore(db, storeName) {
    if (_idbPruningStores.has(storeName)) return;
    _idbPruningStores.add(storeName);
    try {
      const cnt = await new Promise((resolve) => {
        try {
          const tx = db.transaction(storeName, "readonly");
          const req = tx.objectStore(storeName).count();
          req.onsuccess = () => resolve(Number(req.result) || 0);
          req.onerror = () => resolve(0);
        } catch (_) { resolve(0); }
      });
      if (cnt <= IDB_MAX_SYMBOLS) return;
      const entries = await new Promise((resolve) => {
        const out = [];
        const tx = db.transaction(storeName, "readonly");
        const cur = tx.objectStore(storeName).openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (c) { out.push([c.key, (c.value && c.value.savedMs) || 0]); c.continue(); }
          else resolve(out);
        };
        cur.onerror = () => resolve([]);
      });
      if (entries.length <= IDB_MAX_SYMBOLS) return;
      entries.sort((a, b) => a[1] - b[1]);
      const drop = entries.slice(0, entries.length - IDB_MAX_SYMBOLS);
      const tx = db.transaction(storeName, "readwrite");
      const st = tx.objectStore(storeName);
      for (const [k] of drop) st.delete(k);
    } catch (_) {
    } finally {
      _idbPruningStores.delete(storeName);
    }
  }

  async function idbGetAllKeys(storeName) {
    const db = await openCandleDb();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const st = tx.objectStore(storeName);
        if (typeof st.getAllKeys === "function") {
          const req = st.getAllKeys();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result.map(String) : []);
          req.onerror = () => resolve([]);
        } else {
          const out = [];
          const cur = st.openKeyCursor ? st.openKeyCursor() : st.openCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (c) { out.push(String(c.key)); c.continue(); }
            else resolve(out);
          };
          cur.onerror = () => resolve([]);
        }
      } catch (_) {
        resolve([]);
      }
    });
  }

  async function idbPutRawRecord(storeName, rec, overwrite = false) {
    if (!rec || !rec.id || !Array.isArray(rec.rows) || !rec.rows.length) return false;
    const db = await openCandleDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, "readwrite");
        const store = tx.objectStore(storeName);
        if (overwrite) {
          store.put(rec);
        } else {
          const sym = SYMBOL_BY_ID.get(rec.id);
          const getReq = store.get(rec.id);
          getReq.onsuccess = () => {
            const existing = getReq.result;
            let finalRec = rec;
            let existingRows = existing && Array.isArray(existing.rows) ? existing.rows : null;
            if (existingRows && sym) {
              existingRows = storeName === "daily" ? sanitizeDailyRows(sym, existingRows) : sanitizeHourlyRows(sym, existingRows);
            }
            if (existing && existingRows && existingRows.length && existing.histVer === rec.histVer) {
              if (existingRows.length > rec.rows.length && !rec.fullyLoaded && !rec.exhausted) {
                const merged = new Map();
                for (const r of existingRows) merged.set(r[0], r);
                for (const r of rec.rows) merged.set(r[0], r);
                const rowsOut = Array.from(merged.values()).sort(
                  storeName === "daily"
                    ? (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
                    : (a, b) => a[0] - b[0]
                );
                finalRec = {
                  ...existing,
                  ...rec,
                  rows: storeName === "hourly" && rowsOut.length > IDB_MAX_HOURLY_ROWS ? rowsOut.slice(rowsOut.length - IDB_MAX_HOURLY_ROWS) : rowsOut,
                  fullyLoaded: Boolean(existing.fullyLoaded || rec.fullyLoaded),
                  exhausted: Boolean(existing.exhausted || rec.exhausted),
                };
              }
              if (Array.isArray(existing.altFixes) && existing.altFixes.length) {
                const afMap = new Map(existing.altFixes);
                if (Array.isArray(finalRec.altFixes)) for (const [k, v] of finalRec.altFixes) afMap.set(k, v);
                finalRec.altFixes = Array.from(afMap.entries());
              }
            }
            try { store.put(finalRec); } catch (_) {}
          };
          getReq.onerror = () => { try { store.put(rec); } catch (_) {} };
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function idbMergeIndicatorRecords(partials) {
    if (!Array.isArray(partials) || !partials.length) return 0;
    const db = await openCandleDb();
    if (!db || !db.objectStoreNames.contains("indicators")) return 0;
    return new Promise((resolve) => {
      let wrote = 0;
      try {
        const tx = db.transaction("indicators", "readwrite");
        const store = tx.objectStore("indicators");
        for (let i = 0; i < partials.length; i++) {
          const p = partials[i];
          if (!p || !p.id || !p.tfs || typeof p.tfs !== "object") continue;
          const getReq = store.get(p.id);
          getReq.onsuccess = () => {
            const existing = getReq.result;
            const mergedTfs = existing && existing.tfs && typeof existing.tfs === "object"
              ? { ...existing.tfs, ...p.tfs }
              : { ...p.tfs };
            const finalRec = {
              id: p.id,
              v: IND_CACHE_VERSION,
              savedMs: p.savedMs || Date.now(),
              dailySig: p.dailySig !== undefined ? p.dailySig : (existing ? existing.dailySig : ""),
              hourlySig: p.hourlySig !== undefined ? p.hourlySig : (existing ? existing.hourlySig : ""),
              dMeta: p.dMeta !== undefined ? p.dMeta : (existing ? existing.dMeta : null),
              hMeta: p.hMeta !== undefined ? p.hMeta : (existing ? existing.hMeta : null),
              mtv: p.mtv !== undefined ? p.mtv : (existing && typeof existing.mtv === "number" ? existing.mtv : undefined),
              tfs: mergedTfs,
            };
            try { store.put(finalRec); wrote++; } catch (_) {}
          };
          getReq.onerror = () => {
            try {
              store.put({
                id: p.id,
                v: IND_CACHE_VERSION,
                savedMs: p.savedMs || Date.now(),
                dailySig: p.dailySig || "",
                hourlySig: p.hourlySig || "",
                dMeta: p.dMeta || null,
                hMeta: p.hMeta || null,
                mtv: p.mtv !== undefined ? p.mtv : undefined,
                tfs: { ...p.tfs },
              });
              wrote++;
            } catch (_) {}
          };
        }
        tx.oncomplete = () => resolve(wrote);
        tx.onerror = () => resolve(0);
        tx.onabort = () => resolve(0);
      } catch (_) {
        resolve(0);
      }
    });
  }

  async function idbClearCandleStore(which = "both") {
    const db = await openCandleDb();
    const targets = which === "daily"
      ? ["daily"]
      : which === "hourly"
        ? ["hourly"]
        : which === "indicators"
          ? ["indicators"]
          : ["daily", "hourly", "indicators"];
    if (db) {
      await Promise.all(targets.filter((name) => db.objectStoreNames.contains(name)).map((name) => new Promise((resolve) => {
        try {
          const tx = db.transaction(name, "readwrite");
          tx.objectStore(name).clear();
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (_) { resolve(false); }
      })));
    }
    for (const st of symbolCache.values()) {
      if (targets.includes("daily")) st.idbDailyPromise = null;
      if (targets.includes("hourly")) st.idbHourlyPromise = null;
    }
  }

  async function serverGetIndicatorRecord(id, signal = undefined) {
    if (!serverSyncEnabled || !id) return null;
    try {
      const resp = await fetch(`/api/indicators?id=${encodeURIComponent(id)}`, { cache: "no-store", signal });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data || !data.id || !data.tfs || typeof data.tfs !== "object") return null;
      return data;
    } catch (_) {
      return null;
    }
  }

  async function serverGetIndicatorsBatch(ids, signal = undefined) {
    const out = new Map();
    if (!serverSyncEnabled || !Array.isArray(ids) || !ids.length) return out;
    try {
      for (let i = 0; i < ids.length; i += 80) {
        const chunk = ids.slice(i, i + 80);
        const resp = await fetch(`/api/indicators?ids=${encodeURIComponent(chunk.join(","))}`, { cache: "no-store", signal });
        if (!resp.ok) continue;
        const data = await resp.json();
        const items = data && data.items && typeof data.items === "object" ? data.items : null;
        if (items) {
          for (const [k, v] of Object.entries(items)) {
            if (v && v.id && v.tfs) out.set(k, v);
          }
        }
      }
    } catch (_) {}
    return out;
  }

  // Bounded, coalescing, batched upload queue for /api/candles and /api/indicators.
  // Keeps <= 2 local server POSTs in flight at any time (1 candle batch + 1 indicator batch)
  // so bulk sync never saturates Chrome's 6-socket per-origin pool or spikes renderer RAM.
  const SERVER_CANDLE_Q_SOFT_BYTES = 6 * 1024 * 1024;
  const SERVER_CANDLE_Q_HARD_BYTES = 18 * 1024 * 1024;
  const SERVER_CANDLE_BATCH_MAX = 8;
  const SERVER_CANDLE_BATCH_BYTES = 3 * 1024 * 1024;
  const SERVER_IND_Q_SOFT_BYTES = 3 * 1024 * 1024;
  const SERVER_IND_Q_HARD_BYTES = 10 * 1024 * 1024;
  const SERVER_IND_BATCH_MAX = 25;
  const SERVER_IND_BATCH_BYTES = 2 * 1024 * 1024;
  const serverCandleQueue = new Map(); // `${gran}:${id}` -> { payload, bytes }
  let serverCandleQueueBytes = 0;
  let serverCandlePumpRunning = false;
  let serverCandleBatchSupported = true;
  const serverIndQueue = new Map(); // id -> { rec, bytes }
  let serverIndQueueBytes = 0;
  let serverIndPumpRunning = false;
  let serverUploadDrainWaiters = [];

  function _notifyServerUploadWaiters() {
    if (!serverUploadDrainWaiters.length) return;
    const list = serverUploadDrainWaiters.splice(0, serverUploadDrainWaiters.length);
    for (let i = 0; i < list.length; i++) {
      try { list[i](); } catch (_) {}
    }
  }

  function _isServerUploadBackpressured() {
    return (
      serverCandleQueueBytes >= SERVER_CANDLE_Q_SOFT_BYTES ||
      serverIndQueueBytes >= SERVER_IND_Q_SOFT_BYTES ||
      serverCandleQueue.size >= 40 ||
      serverIndQueue.size >= 120
    );
  }

  function waitForServerUploadHeadroom(signal = undefined) {
    if (!serverSyncEnabled || !_isServerUploadBackpressured()) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(tm);
        if (signal) signal.removeEventListener("abort", finish);
        resolve();
      };
      const check = () => {
        if (!_isServerUploadBackpressured() || (signal && signal.aborted)) finish();
        else serverUploadDrainWaiters.push(check);
      };
      const tm = setTimeout(finish, 4000);
      if (signal) {
        if (signal.aborted) { finish(); return; }
        signal.addEventListener("abort", finish, { once: true });
      }
      serverUploadDrainWaiters.push(check);
    });
  }

  function flushServerCacheUploads(timeoutMs = 8000) {
    if (!serverSyncEnabled) return Promise.resolve();
    if (!serverCandleQueue.size && !serverIndQueue.size && !serverCandlePumpRunning && !serverIndPumpRunning) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(tm);
        resolve();
      };
      const check = () => {
        if (!serverCandleQueue.size && !serverIndQueue.size && !serverCandlePumpRunning && !serverIndPumpRunning) {
          finish();
        } else {
          serverUploadDrainWaiters.push(check);
        }
      };
      const tm = setTimeout(finish, Math.max(200, timeoutMs));
      serverUploadDrainWaiters.push(check);
    });
  }

  async function _postServerJson(url, payload, timeoutMs = 25000) {
    const body = JSON.stringify(payload);
    if (body.length > 9 * 1024 * 1024) return { ok: false, status: 413 };
    const fetchFn = typeof fetchWithTimeout === "function" ? fetchWithTimeout : fetch;
    const resp = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      cache: "no-store",
    }, timeoutMs);
    // Always drain body so HTTP/1.1 keep-alive connections return cleanly to Chrome's pool
    try { await resp.text(); } catch (_) {}
    return { ok: resp.ok, status: resp.status };
  }

  async function _pumpServerCandleQueue() {
    if (serverCandlePumpRunning || !serverSyncEnabled) return;
    serverCandlePumpRunning = true;
    try {
      while (serverCandleQueue.size > 0) {
        if (serverCandleQueue.size < SERVER_CANDLE_BATCH_MAX) {
          await sleep(120);
        }
        const batch = [];
        let batchBytes = 0;
        for (const [key, entry] of serverCandleQueue) {
          if (batch.length > 0 && (batch.length >= SERVER_CANDLE_BATCH_MAX || batchBytes + entry.bytes > SERVER_CANDLE_BATCH_BYTES)) {
            break;
          }
          serverCandleQueue.delete(key);
          serverCandleQueueBytes = Math.max(0, serverCandleQueueBytes - entry.bytes);
          batch.push(entry.payload);
          batchBytes += entry.bytes;
        }
        if (!batch.length) continue;
        try {
          if (batch.length > 1 && serverCandleBatchSupported) {
            const res = await _postServerJson("/api/candles", { items: batch }, 25000);
            if (!res.ok && res.status === 400) {
              serverCandleBatchSupported = false;
              for (let i = 0; i < batch.length; i++) {
                await _postServerJson("/api/candles", batch[i], 20000).catch(() => {});
              }
            }
          } else {
            for (let i = 0; i < batch.length; i++) {
              await _postServerJson("/api/candles", batch[i], 20000).catch(() => {});
            }
          }
        } catch (_) {}
        _notifyServerUploadWaiters();
      }
    } finally {
      serverCandlePumpRunning = false;
      _notifyServerUploadWaiters();
      if (serverCandleQueue.size > 0) _pumpServerCandleQueue();
    }
  }

  async function _pumpServerIndQueue() {
    if (serverIndPumpRunning || !serverSyncEnabled) return;
    serverIndPumpRunning = true;
    try {
      while (serverIndQueue.size > 0) {
        if (serverIndQueue.size < SERVER_IND_BATCH_MAX) {
          await sleep(140);
        }
        const batch = [];
        let batchBytes = 0;
        for (const [id, entry] of serverIndQueue) {
          if (batch.length > 0 && (batch.length >= SERVER_IND_BATCH_MAX || batchBytes + entry.bytes > SERVER_IND_BATCH_BYTES)) {
            break;
          }
          serverIndQueue.delete(id);
          serverIndQueueBytes = Math.max(0, serverIndQueueBytes - entry.bytes);
          batch.push(entry.rec);
          batchBytes += entry.bytes;
        }
        if (!batch.length) continue;
        try {
          await _postServerJson("/api/indicators", { items: batch }, 25000);
        } catch (_) {}
        _notifyServerUploadWaiters();
      }
    } finally {
      serverIndPumpRunning = false;
      _notifyServerUploadWaiters();
      if (serverIndQueue.size > 0) _pumpServerIndQueue();
    }
  }

  function _enqueueServerIndicator(rec) {
    if (!serverSyncEnabled || !rec || !rec.id || !rec.tfs || typeof rec.tfs !== "object") return;
    const prev = serverIndQueue.get(rec.id);
    let merged = rec;
    if (prev && prev.rec) {
      serverIndQueueBytes = Math.max(0, serverIndQueueBytes - prev.bytes);
      const p = prev.rec;
      merged = {
        ...p,
        ...rec,
        dailySig: rec.dailySig !== undefined ? rec.dailySig : p.dailySig,
        hourlySig: rec.hourlySig !== undefined ? rec.hourlySig : p.hourlySig,
        dMeta: rec.dMeta !== undefined ? rec.dMeta : p.dMeta,
        hMeta: rec.hMeta !== undefined ? rec.hMeta : p.hMeta,
        mtv: rec.mtv !== undefined ? rec.mtv : p.mtv,
        tfs: { ...(p.tfs || {}), ...(rec.tfs || {}) },
      };
    }
    const tfCnt = Object.keys(merged.tfs || {}).length;
    const estBytes = Math.max(512, tfCnt * 1400);
    serverIndQueue.delete(rec.id);
    serverIndQueue.set(rec.id, { rec: merged, bytes: estBytes });
    serverIndQueueBytes += estBytes;
    while (serverIndQueueBytes > SERVER_IND_Q_HARD_BYTES && serverIndQueue.size > 1) {
      const oldestKey = serverIndQueue.keys().next().value;
      const old = serverIndQueue.get(oldestKey);
      serverIndQueue.delete(oldestKey);
      if (old) serverIndQueueBytes = Math.max(0, serverIndQueueBytes - old.bytes);
    }
  }

  function serverPutIndicatorRecord(rec) {
    if (!serverSyncEnabled || !rec || !rec.id || !rec.tfs || typeof rec.tfs !== "object") return;
    _enqueueServerIndicator(rec);
    _pumpServerIndQueue();
  }

  function serverPutIndicatorsBatch(recs) {
    if (!serverSyncEnabled || !Array.isArray(recs) || !recs.length) return;
    for (let i = 0; i < recs.length; i++) _enqueueServerIndicator(recs[i]);
    _pumpServerIndQueue();
  }

  async function serverGetCandleRecord(storeName, id, signal = undefined) {
    if (!serverSyncEnabled || !id) return null;
    try {
      const fetchFn = typeof fetchWithTimeout === "function" ? fetchWithTimeout : fetch;
      const resp = await fetchFn(`/api/candles?id=${encodeURIComponent(id)}&gran=${encodeURIComponent(storeName)}`, { cache: "no-store", signal }, 15000);
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data || !Array.isArray(data.rows) || !data.rows.length) return null;
      return data;
    } catch (_) {
      return null;
    }
  }

  function serverPutCandleRecord(storeName, rec) {
    if (!serverSyncEnabled || !rec || !rec.id || !Array.isArray(rec.rows) || !rec.rows.length) return;
    const estBytes = rec.rows.length * 64 + (Array.isArray(rec.altFixes) ? rec.altFixes.length * 80 : 0) + 256;
    if (estBytes > 9 * 1024 * 1024) return;
    const payload = {
      id: rec.id,
      gran: storeName,
      rows: rec.rows,
      altFixes: Array.isArray(rec.altFixes) && rec.altFixes.length ? rec.altFixes : undefined,
      fullyLoaded: Boolean(rec.fullyLoaded),
      exhausted: Boolean(rec.exhausted),
      earliestTs: rec.earliestTs,
      latestTs: rec.latestTs,
      histVer: rec.histVer,
      savedMs: rec.savedMs || Date.now(),
      overwrite: Boolean(rec.overwrite),
    };
    const key = `${storeName}:${rec.id}`;
    const prev = serverCandleQueue.get(key);
    if (prev) serverCandleQueueBytes = Math.max(0, serverCandleQueueBytes - prev.bytes);
    serverCandleQueue.delete(key);
    serverCandleQueue.set(key, { payload, bytes: estBytes });
    serverCandleQueueBytes += estBytes;
    while (serverCandleQueueBytes > SERVER_CANDLE_Q_HARD_BYTES && serverCandleQueue.size > 1) {
      const oldestKey = serverCandleQueue.keys().next().value;
      const old = serverCandleQueue.get(oldestKey);
      serverCandleQueue.delete(oldestKey);
      if (old) serverCandleQueueBytes = Math.max(0, serverCandleQueueBytes - old.bytes);
    }
    _pumpServerCandleQueue();
  }

  async function serverGetCandleStats(countsOnly = false) {
    if (!serverSyncEnabled) return null;
    try {
      const url = countsOnly ? "/api/candles/stats?counts_only=1" : "/api/candles/stats";
      const fetchFn = typeof fetchWithTimeout === "function" ? fetchWithTimeout : fetch;
      const resp = await fetchFn(url, { cache: "no-store" }, 10000);
      if (!resp.ok) return null;
      return await resp.json();
    } catch (_) {
      return null;
    }
  }

  async function idbGetStoreStats(opts = null) {
    const countsOnly = Boolean(opts && opts.countsOnly);
    const skipEstimate = Boolean(opts && opts.skipEstimate);
    let dailyCount = 0;
    let hourlyCount = 0;
    let indicatorCount = 0;
    let idbDailyCount = 0;
    let idbHourlyCount = 0;
    let idbIndicatorCount = 0;
    let dailyKeys = null;
    let hourlyKeys = null;
    let indicatorKeys = null;
    let srvStats = null;
    if (countsOnly) {
      const [dCnt, hCnt, iCnt, srv] = await Promise.all([
        idbCountStore("daily"),
        idbCountStore("hourly"),
        idbCountStore("indicators"),
        serverGetCandleStats(true),
      ]);
      srvStats = srv;
      idbDailyCount = dCnt;
      idbHourlyCount = hCnt;
      idbIndicatorCount = iCnt;
      dailyCount = Math.max(dCnt, Number(srv && srv.countDaily) || 0);
      hourlyCount = Math.max(hCnt, Number(srv && srv.countHourly) || 0);
      indicatorCount = Math.max(iCnt, Number(srv && srv.countIndicators) || 0);
    } else {
      const [dailyArr, hourlyArr, indArr, srv] = await Promise.all([
        idbGetAllKeys("daily"),
        idbGetAllKeys("hourly"),
        idbGetAllKeys("indicators"),
        serverGetCandleStats(false),
      ]);
      srvStats = srv;
      dailyKeys = new Set(dailyArr);
      hourlyKeys = new Set(hourlyArr);
      indicatorKeys = new Set(indArr);
      if (srv && Array.isArray(srv.dailyIds)) {
        for (const k of srv.dailyIds) dailyKeys.add(String(k));
      }
      if (srv && Array.isArray(srv.hourlyIds)) {
        for (const k of srv.hourlyIds) hourlyKeys.add(String(k));
      }
      if (srv && Array.isArray(srv.indicatorIds)) {
        for (const k of srv.indicatorIds) indicatorKeys.add(String(k));
      }
      dailyCount = dailyKeys.size;
      hourlyCount = hourlyKeys.size;
      indicatorCount = indicatorKeys.size;
      idbDailyCount = dailyArr.length;
      idbHourlyCount = hourlyArr.length;
      idbIndicatorCount = indArr.length;
    }
    let storageUsageBytes = null;
    let storageQuotaBytes = null;
    if (!skipEstimate) {
      try {
        if (navigator.storage && typeof navigator.storage.estimate === "function") {
          const est = await navigator.storage.estimate();
          if (est && Number.isFinite(est.usage)) storageUsageBytes = est.usage;
          if (est && Number.isFinite(est.quota)) storageQuotaBytes = est.quota;
        }
      } catch (_) {}
    }
    return {
      dailyCount,
      hourlyCount,
      indicatorCount,
      idbDailyCount,
      idbHourlyCount,
      idbIndicatorCount,
      dailyKeys,
      hourlyKeys,
      indicatorKeys,
      storageUsageBytes,
      storageQuotaBytes,
      serverStats: srvStats,
    };
  }

  const _DOW_SAKAMOTO = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  function dowFromIso(d) {
    if (!d || d.length < 10) return -1;
    const y = (d.charCodeAt(0) - 48) * 1000 + (d.charCodeAt(1) - 48) * 100 + (d.charCodeAt(2) - 48) * 10 + (d.charCodeAt(3) - 48);
    const m = (d.charCodeAt(5) - 48) * 10 + (d.charCodeAt(6) - 48);
    const day = (d.charCodeAt(8) - 48) * 10 + (d.charCodeAt(9) - 48);
    if (m < 1 || m > 12 || day < 1 || day > 31) return -1;
    const yy = m < 3 ? y - 1 : y;
    return (yy + (yy >> 2) - Math.floor(yy / 100) + Math.floor(yy / 400) + _DOW_SAKAMOTO[m - 1] + day) % 7; // 0=Sun..6=Sat
  }

  const _US_DST_BOUNDS = new Map(); // year -> [startUtcSec, endUtcSec]
  function _usDstBoundsForYear(y) {
    let b = _US_DST_BOUNDS.get(y);
    if (b) return b;
    // US DST since 2007: 2nd Sunday of March 02:00 EST (07:00 UTC) -> 1st Sunday of November 02:00 EDT (06:00 UTC)
    const mar1Wd = dowFromIso(`${y}-03-01`);
    const mar2ndSun = 1 + ((7 - mar1Wd) % 7) + 7;
    const nov1Wd = dowFromIso(`${y}-11-01`);
    const nov1stSun = 1 + ((7 - nov1Wd) % 7);
    const startSec = Math.floor(Date.UTC(y, 2, mar2ndSun, 7, 0, 0) / 1000);
    const endSec = Math.floor(Date.UTC(y, 10, nov1stSun, 6, 0, 0) / 1000);
    b = [startSec, endSec];
    _US_DST_BOUNDS.set(y, b);
    return b;
  }

  function usEtDowAndHour(tsSec) {
    const approxY = 1970 + Math.floor(tsSec / 31556952);
    let y = approxY;
    const yrStart = Math.floor(Date.UTC(y, 0, 1) / 1000);
    if (tsSec < yrStart) y--;
    else if (tsSec >= Math.floor(Date.UTC(y + 1, 0, 1) / 1000)) y++;
    const [dstStart, dstEnd] = _usDstBoundsForYear(y);
    const offSec = (tsSec >= dstStart && tsSec < dstEnd) ? -4 * 3600 : -5 * 3600;
    const localHr = Math.floor((tsSec + offSec) / 3600);
    const hr = ((localHr % 24) + 24) % 24;
    const dayNum = Math.floor(localHr / 24);
    const wd = (((dayNum + 4) % 7) + 7) % 7; // 1970-01-01 was Thu (4); 0=Sun..6=Sat
    return { wd, hr };
  }

  function isCrypto7dSym(sym) {
    if (!sym) return false;
    if (sym.crypto7d || sym.provider === "coinbase" || sym.provider === "hyperliquid" || sym.provider === "index" || sym.id === "CRYPTO_FNG") return true;
    const id = String(sym.id || "");
    if (id.endsWith("-USD") || id.endsWith(".D") || id.startsWith("XYZ:")) return true;
    return false;
  }

  function isDailyGhostRow(sym, row) {
    if (!sym || isCrypto7dSym(sym) || !row) return false;
    const d = String(row[0] || "");
    if (d.length !== 10 || d.charCodeAt(4) !== 45 || d.charCodeAt(7) !== 45) return false;
    const wd = dowFromIso(d);
    if (wd < 0) return false;
    const isWknd = wd === 0 || wd === 6;
    const o = Number(row[1]), h = Number(row[2]), l = Number(row[3]), c = Number(row[4]);
    const v = Number.isFinite(row[5]) ? Number(row[5]) : 0;
    const tol = 1e-12 * Math.max(1, Math.abs(c));
    const isFlat = Math.abs(h - l) <= tol && Math.abs(o - c) <= tol;
    const m = (d.charCodeAt(5) - 48) * 10 + (d.charCodeAt(6) - 48);
    const day = (d.charCodeAt(8) - 48) * 10 + (d.charCodeAt(9) - 48);
    const isMajHol = (m === 12 && day === 25) || (m === 1 && day === 1);

    // D1: Weekend flat zero-volume bars are always ghost bars on non-crypto symbols
    if (isWknd && isFlat && v === 0) return true;
    // D2: FX & Spot Metals (e.g. XAU/USD, EUR/USD) are strictly Mon-Fri (drop Sat/Sun duplicates & Dec 25 / Jan 1 flat V=0)
    if (sym.kind === "fx") {
      if (isWknd) return true;
      if (isMajHol && isFlat && v === 0) return true;
      return false;
    }
    // D3: Non-crypto Indices (e.g. .DXY, .GDM, .SPX) never trade on Sat/Sun
    if (sym.kind === "stock_idx") {
      if (isWknd) return true;
      if (isMajHol && isFlat && v === 0) return true;
      return false;
    }
    // D4: US Stocks/ETFs never trade on Sat/Sun or NYSE full holidays with V=0 (preserves Sun-Thu foreign collisions with real volume)
    if (sym.kind === "stock" && sym.market === "us") {
      if (v === 0 && (isWknd || (typeof usNyseRegCloseMins === "function" && usNyseRegCloseMins(d) === 0))) return true;
      return false;
    }
    // D5: HK stocks never trade on weekends; CN stocks never traded on weekends since 1995 (1991-1993 SZ had real Sat sessions)
    if (sym.kind === "stock" && sym.market === "hk") {
      return isWknd;
    }
    if (sym.kind === "stock" && sym.market === "cn") {
      return isWknd && (d >= "1995-01-01" || v === 0);
    }
    // D6: Futures — US CME/ICE (volUnit="ct") never trade on Sat/Sun or Dec 25 / Jan 1; non-US (LME/ASX/OSE) keep non-flat Fri-shift Sat
    if (sym.kind === "fut") {
      if (sym.volUnit === "ct") {
        if (isWknd || isMajHol) return true;
      } else if (isMajHol && isFlat && v === 0) {
        return true;
      }
    }
    return false;
  }

  function sanitizeDailyRows(sym, rows) {
    if (!sym || isCrypto7dSym(sym) || !Array.isArray(rows) || !rows.length) return rows;
    let firstBad = -1;
    for (let i = 0; i < rows.length; i++) {
      if (isDailyGhostRow(sym, rows[i])) { firstBad = i; break; }
    }
    if (firstBad < 0) return rows;
    const out = rows.slice(0, firstBad);
    for (let i = firstBad + 1; i < rows.length; i++) {
      if (!isDailyGhostRow(sym, rows[i])) out.push(rows[i]);
    }
    return out.length ? out : rows;
  }

  function isHourlyGhostRow(sym, row) {
    if (!sym || isCrypto7dSym(sym) || !row) return false;
    const tsSec = Number(row[0]);
    if (!Number.isFinite(tsSec) || tsSec <= 0) return false;
    const o = Number(row[1]), h = Number(row[2]), l = Number(row[3]), c = Number(row[4]);
    const v = Number.isFinite(row[5]) ? Number(row[5]) : 0;
    const tol = 1e-12 * Math.max(1, Math.abs(c));
    const isFlat = Math.abs(h - l) <= tol && Math.abs(o - c) <= tol;
    if (!isFlat) return false;

    // H2: HK & CN stocks in Asia/Shanghai (fixed UTC+8) — never open on Saturday or Sunday
    if (sym.kind === "stock" && (sym.market === "hk" || sym.market === "cn")) {
      const cstDay = Math.floor((tsSec + 8 * 3600) / 86400);
      const cstWd = (((cstDay + 4) % 7) + 7) % 7;
      return cstWd === 0 || cstWd === 6;
    }

    const { wd: etWd, hr: etHr } = usEtDowAndHour(tsSec);
    // H1: US stocks/ETFs closed Fri 20:00 ET -> Sun 20:00 ET (drop flat Sat & Sun < 20:00 ET)
    if (sym.kind === "stock" && sym.market === "us") {
      return etWd === 6 || (etWd === 0 && etHr < 20);
    }
    // H3: FX & Spot Metals closed Fri 17:00 ET -> Sun 17:00 ET
    if (sym.kind === "fx") {
      return etWd === 6 || (etWd === 0 && etHr < 17) || (etWd === 5 && etHr >= 17 && v === 0);
    }
    // H4: Futures closed Fri 17:00 ET -> Sun 17:00 ET (+ CME 17:00 ET daily maintenance flat tiny-vol ticks)
    if (sym.kind === "fut") {
      if (v <= 10 && (etWd === 6 || (etWd === 0 && etHr < 17) || (etWd === 5 && etHr >= 17))) return true;
      if (sym.volUnit === "ct" && etHr === 17 && v <= 10) return true;
      return false;
    }
    // H5: Non-crypto indices flat V=0 on Sat & Sun < 18:00 ET
    if (sym.kind === "stock_idx") {
      return v === 0 && (etWd === 6 || (etWd === 0 && etHr < 18));
    }
    return false;
  }

  function sanitizeHourlyRows(sym, rows) {
    if (!sym || isCrypto7dSym(sym) || !Array.isArray(rows) || !rows.length) return rows;
    let firstBad = -1;
    for (let i = 0; i < rows.length; i++) {
      if (isHourlyGhostRow(sym, rows[i])) { firstBad = i; break; }
    }
    if (firstBad < 0) return rows;
    const out = rows.slice(0, firstBad);
    for (let i = firstBad + 1; i < rows.length; i++) {
      if (!isHourlyGhostRow(sym, rows[i])) out.push(rows[i]);
    }
    return out.length ? out : rows;
  }

  function hasFuturesDailyGhostInfection(sym, rows) {
    if (!sym || sym.kind !== "fut" || sym.crypto7d || sym.volUnit !== "ct" || !Array.isArray(rows) || rows.length < 10) return false;
    const start = Math.max(0, rows.length - 120);
    let ghostHits = 0;
    for (let i = start; i < rows.length; i++) {
      const d = String(rows[i] && rows[i][0] || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const wd = dowFromIso(d);
      const m = Number(d.slice(5, 7)), day = Number(d.slice(8, 10));
      if (wd === 0 || wd === 6 || (m === 12 && day === 25) || (m === 1 && day === 1)) {
        ghostHits++;
        if (ghostHits >= 2) return true;
      }
    }
    return false;
  }
  window.__mtgSanitizeDailyRows = sanitizeDailyRows;
  window.__mtgSanitizeHourlyRows = sanitizeHourlyRows;
  window.__mtgDailyTail = (n = 5) => DAILY.slice(-Math.max(1, Number(n) || 5));

  function flushIdbSave(storeName, symId) {
    const key = `${storeName}:${symId}`;
    const prev = idbSaveTimers.get(key);
    if (prev) { clearTimeout(prev); idbSaveTimers.delete(key); }
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !supportsCandleCache(sym)) return;
    if (activeSymbol && activeSymbol.id === symId) saveActiveState();
    const st = symbolCache.get(symId);
    if (!st) return;
    let rec = null;
    if (storeName === "daily") {
      if (!st.daily.length) return;
      const cleanDaily = sanitizeDailyRows(sym, st.daily);
      rec = {
        id: symId,
        rows: cleanDaily,
        altFixes: st.dailyAltFixes && st.dailyAltFixes.size ? Array.from(st.dailyAltFixes.entries()) : undefined,
        fullyLoaded: st.dailyFullyLoaded,
        histVer: dailyHistVerFor(sym),
        savedMs: Date.now(),
        overwrite: cleanDaily.length < st.daily.length || undefined,
      };
    } else {
      if (!st.hourly.length) return;
      const cleanHourly = sanitizeHourlyRows(sym, st.hourly);
      const rows = cleanHourly.length > IDB_MAX_HOURLY_ROWS ? cleanHourly.slice(cleanHourly.length - IDB_MAX_HOURLY_ROWS) : cleanHourly;
      const trimmed = rows.length < cleanHourly.length;
      rec = {
        id: symId,
        rows,
        altFixes: st.hourlyAltFixes && st.hourlyAltFixes.size ? Array.from(st.hourlyAltFixes.entries()) : undefined,
        earliestTs: trimmed ? rows[0][0] : st.hourlyEarliestTs,
        latestTs: st.hourlyLatestTs,
        exhausted: trimmed ? false : st.hourlyExhausted,
        histVer: hourlyHistVerFor(sym),
        savedMs: Date.now(),
        overwrite: cleanHourly.length < st.hourly.length || undefined,
      };
    }
    openCandleDb().then((db) => {
      if (!db) return;
      try {
        // Merge with existing IDB record in one transaction so a partial tab never clobbers fuller history/altFixes
        const tx = db.transaction(storeName, "readwrite");
        const store = tx.objectStore(storeName);
        const getReq = store.get(symId);
        getReq.onsuccess = () => {
          const existing = getReq.result;
          let finalRec = rec;
          const existingInfected = storeName === "daily" && existing && hasFuturesDailyGhostInfection(sym, existing.rows);
          let existingRows = existing && Array.isArray(existing.rows) ? existing.rows : null;
          if (existingRows && !existingInfected) {
            existingRows = storeName === "daily" ? sanitizeDailyRows(sym, existingRows) : sanitizeHourlyRows(sym, existingRows);
          }
          if (!existingInfected && existing && existingRows && existingRows.length && existing.histVer === rec.histVer) {
            if (existingRows.length > rec.rows.length && !rec.fullyLoaded && !rec.exhausted) {
              const merged = new Map();
              for (const r of existingRows) merged.set(r[0], r);
              for (const r of rec.rows) merged.set(r[0], r);
              const rowsOut = Array.from(merged.values()).sort(storeName === "daily" ? (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) : (a, b) => a[0] - b[0]);
              finalRec = {
                ...existing,
                ...rec,
                rows: storeName === "hourly" && rowsOut.length > IDB_MAX_HOURLY_ROWS ? rowsOut.slice(rowsOut.length - IDB_MAX_HOURLY_ROWS) : rowsOut,
                fullyLoaded: Boolean(existing.fullyLoaded || rec.fullyLoaded),
                exhausted: Boolean(existing.exhausted || rec.exhausted),
              };
            }
            if (Array.isArray(existing.altFixes) && existing.altFixes.length) {
              const afMap = new Map(existing.altFixes);
              if (Array.isArray(finalRec.altFixes)) for (const [k, v] of finalRec.altFixes) afMap.set(k, v);
              finalRec.altFixes = Array.from(afMap.entries());
            }
          }
          try { store.put(finalRec); } catch (_) {}
          if (typeof scheduleSymbolIndicatorSave === "function") {
            scheduleSymbolIndicatorSave(symId, storeName, finalRec);
          }
        };
        getReq.onerror = () => {
          try { store.put(rec); } catch (_) {}
          if (typeof scheduleSymbolIndicatorSave === "function") {
            scheduleSymbolIndicatorSave(symId, storeName, rec);
          }
        };
        if (storeName === "daily") {
          idbDailyWriteCount++;
          if (idbDailyWriteCount % 250 === 0) idbPruneStore(db, storeName);
        } else {
          idbHourlyWriteCount++;
          if (idbHourlyWriteCount % 250 === 0) idbPruneStore(db, storeName);
        }
      } catch (_) {}
    });
    if (serverSyncEnabled) serverPutCandleRecord(storeName, rec);
  }

  function scheduleIdbSave(storeName, symId, delayMs = 700) {
    const key = `${storeName}:${symId}`;
    const prev = idbSaveTimers.get(key);
    if (prev) clearTimeout(prev);
    idbSaveTimers.set(key, setTimeout(() => flushIdbSave(storeName, symId), delayMs));
  }

  function hydrateDailyFromIdb(symId) {
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !supportsCandleCache(sym)) return Promise.resolve(false);
    const st = getOrCreateSymbolState(sym);
    if (st.idbDailyPromise) return st.idbDailyPromise;
    st.idbDailyPromise = (async () => {
      const wantPreDiv = Boolean(adjDiv && needsDivAdjust(sym) && st.dividends === null);
      let [rec, divRec] = await Promise.all([
        idbGetRecord("daily", symId),
        wantPreDiv ? idbGetDivRecord(symId) : Promise.resolve(null),
      ]);
      if (divRec && Array.isArray(divRec.dividends) && st.dividends === null) {
        const norm = typeof normalizeDividends === "function" ? normalizeDividends(divRec.dividends) : divRec.dividends;
        st.dividends = norm;
        st.divCurrency = typeof divRec.currency === "string" ? divRec.currency : (sym.currency || "");
        st.divTz = typeof divRec.tz === "string" ? divRec.tz : exchangeTzFor(sym);
        st.divSavedMs = Number(divRec.savedMs) || 0;
        st.divSavedDate = typeof divRec.savedDate === "string" ? divRec.savedDate : "";
        st.divRawSig = typeof divRec.rawSig === "string" ? divRec.rawSig : "";
        st.divSource = typeof divRec.source === "string" ? divRec.source : "";
        st.divCacheVer = Number(divRec.v) || 1;
        st.divVer++;
        st.divTable = null;
        const cut = rec && Array.isArray(rec.rows) && rec.rows.length ? rec.rows[rec.rows.length - 1][0] : utcTodayIso();
        if (typeof isDivRecordFresh === "function" && isDivRecordFresh(st.divSavedMs, st.divSavedDate, st.divCacheVer, st.dividends, st.divSource, cut)) {
          st.divStatus = "ready";
        }
      }
      const wantVer = dailyHistVerFor(sym);
      const requireVer = usesAltBars(sym);
      let forceReplaceIdb = requireVer;
      if (rec && hasFuturesDailyGhostInfection(sym, rec.rows)) {
        rec = null;
        forceReplaceIdb = true;
      }
      if (requireVer && rec && rec.histVer !== wantVer) rec = null;
      if ((!rec || !Array.isArray(rec.rows) || !rec.rows.length) && serverSyncEnabled) {
        const srvRec = await serverGetCandleRecord("daily", symId);
        if (
          srvRec &&
          Array.isArray(srvRec.rows) &&
          srvRec.rows.length &&
          (!requireVer || srvRec.histVer === wantVer) &&
          !hasFuturesDailyGhostInfection(sym, srvRec.rows)
        ) {
          const cleanSrv = sanitizeDailyRows(sym, srvRec.rows);
          const srvStripped = cleanSrv.length < srvRec.rows.length;
          rec = srvStripped ? { ...srvRec, rows: cleanSrv } : srvRec;
          idbPutRawRecord("daily", rec, forceReplaceIdb || srvStripped);
        }
      }
      if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return false;
      const sanitizedDaily = sanitizeDailyRows(sym, rec.rows);
      if (sanitizedDaily.length < rec.rows.length) {
        rec = { ...rec, rows: sanitizedDaily };
        idbPutRawRecord("daily", rec, true);
        if (serverSyncEnabled) serverPutCandleRecord("daily", { ...rec, overwrite: true });
        if (typeof scheduleSymbolIndicatorSave === "function") scheduleSymbolIndicatorSave(symId, "daily", rec);
      }
      const isAct = activeSymbol && activeSymbol.id === symId;
      const recFull = Boolean(rec.fullyLoaded) && rec.histVer === wantVer;
      let addedAlt = 0;
      if (Array.isArray(rec.altFixes) && rec.altFixes.length) {
        if (!st.dailyAltFixes) st.dailyAltFixes = new Map();
        for (const [k, v] of rec.altFixes) {
          if (!st.dailyAltFixes.has(k)) { st.dailyAltFixes.set(k, v); addedAlt++; }
        }
      }
      if (isAct) {
        if (DAILY.length === 0 || rec.rows.length > DAILY.length || rec.rows[0][0] < DAILY[0][0] || rec.rows[rec.rows.length - 1][0] > DAILY[DAILY.length - 1][0]) {
          // preferExisting=true so stale IDB rows never overwrite fresher live/REST candles
          upsertDailyCandles(rec.rows, true, false, true);
        } else if (addedAlt > 0) {
          st.dailyAnomCache = null;
          st.dailyVer++;
          if (!isHourly(timeframe)) rebuildTimeframe();
        }
        if (recFull) dailyFullyLoaded = true;
        if (rec.savedMs && !lastDailyRestSyncMs) lastDailyRestSyncMs = rec.savedMs;
        activeState.dailySavedMs = rec.savedMs || 0;
        if (!isHourly(timeframe) && N > 0) refreshTitle(true);
      } else if (
        st.daily.length === 0 ||
        rec.rows.length > st.daily.length ||
        rec.rows[0][0] < st.daily[0][0] ||
        rec.rows[rec.rows.length - 1][0] > st.daily[st.daily.length - 1][0]
      ) {
        if (st.daily.length === 0) {
          st.daily = rec.rows;
        } else {
          const byDate = new Map();
          for (const r of rec.rows) byDate.set(r[0], r);
          for (const r of st.daily) {
            if (!byDate.has(r[0]) || (isIndexSymbol(sym) && EMBEDDED_INDEX_LAST_DATE && r[0] <= EMBEDDED_INDEX_LAST_DATE)) {
              byDate.set(r[0], r);
            }
          }
          st.daily = Array.from(byDate.values()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        }
        st.dailyIndexDirty = true;
        st.dailyVer++;
        st.dailyFullyLoaded = st.dailyFullyLoaded || recFull;
        st.dailySavedMs = rec.savedMs || 0;
      }
      return true;
    })();
    return st.idbDailyPromise;
  }

  function hydrateHourlyFromIdb(symId) {
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !supportsCandleCache(sym)) return Promise.resolve(false);
    const st = getOrCreateSymbolState(sym);
    if (st.idbHourlyPromise) return st.idbHourlyPromise;
    st.idbHourlyPromise = (async () => {
      const wantHVer = hourlyHistVerFor(sym);
      const requireHVer = usesAltBars(sym);
      let rec = await idbGetRecord("hourly", symId);
      if (requireHVer && rec && rec.histVer !== wantHVer) rec = null;
      if ((!rec || !Array.isArray(rec.rows) || !rec.rows.length) && serverSyncEnabled) {
        const srvRec = await serverGetCandleRecord("hourly", symId);
        if (srvRec && Array.isArray(srvRec.rows) && srvRec.rows.length && (!requireHVer || srvRec.histVer === wantHVer)) {
          const cleanSrvH = sanitizeHourlyRows(sym, srvRec.rows);
          const srvHStripped = cleanSrvH.length < srvRec.rows.length;
          rec = srvHStripped ? { ...srvRec, rows: cleanSrvH } : srvRec;
          idbPutRawRecord("hourly", rec, requireHVer || srvHStripped);
        }
      }
      if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return false;
      const sanitizedHourly = sanitizeHourlyRows(sym, rec.rows);
      if (sanitizedHourly.length < rec.rows.length) {
        rec = { ...rec, rows: sanitizedHourly };
        idbPutRawRecord("hourly", rec, true);
        if (serverSyncEnabled) serverPutCandleRecord("hourly", { ...rec, overwrite: true });
        if (typeof scheduleSymbolIndicatorSave === "function") scheduleSymbolIndicatorSave(symId, "hourly", rec);
      }
      const isAct = activeSymbol && activeSymbol.id === symId;
      const recEarliest = Number.isFinite(rec.earliestTs) ? rec.earliestTs : rec.rows[0][0];
      const recLatest = Number.isFinite(rec.latestTs) ? rec.latestTs : rec.rows[rec.rows.length - 1][0];
      const recExh = Boolean(rec.exhausted) && (!isPollSymbol(sym) || rec.histVer === wantHVer);
      let addedAlt = 0;
      if (Array.isArray(rec.altFixes) && rec.altFixes.length) {
        if (!st.hourlyAltFixes) st.hourlyAltFixes = new Map();
        for (const [k, v] of rec.altFixes) {
          if (!st.hourlyAltFixes.has(k)) { st.hourlyAltFixes.set(k, v); addedAlt++; }
        }
      }
      if (isAct) {
        if (HOURLY.length === 0 || rec.rows.length > HOURLY.length || recEarliest < (hourlyEarliestTs === null ? Infinity : hourlyEarliestTs)) {
          hourlyEarliestTs = hourlyEarliestTs === null ? recEarliest : Math.min(hourlyEarliestTs, recEarliest);
          hourlyLatestTs = hourlyLatestTs === null ? recLatest : Math.max(hourlyLatestTs, recLatest);
          if (recExh) hourlyExhausted = true;
          upsertHourlyCandles(rec.rows, true, false, true);
        } else if (addedAlt > 0) {
          st.hourlyAnomCache = null;
          st.hourlyVer++;
          if (isHourly(timeframe)) rebuildTimeframe();
        }
        activeState.hourlySavedMs = rec.savedMs || 0;
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      } else if (st.hourly.length === 0) {
        st.hourly = rec.rows;
        st.hourlyIndexDirty = true;
        st.hourlyVer++;
        st.hourlyEarliestTs = recEarliest;
        st.hourlyLatestTs = recLatest;
        st.hourlyExhausted = recExh;
        st.hourlySavedMs = rec.savedMs || 0;
      }
      return true;
    })();
    return st.idbHourlyPromise;
  }

  function openDivDb() {
    if (divIdbPromise) return divIdbPromise;
    if (typeof indexedDB === "undefined") {
      divIdbPromise = Promise.resolve(null);
      return divIdbPromise;
    }
    divIdbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DIV_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("dividends")) db.createObjectStore("dividends", { keyPath: "id" });
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { try { db.close(); } catch (_) {} divIdbPromise = null; };
          resolve(db);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return divIdbPromise;
  }

  async function idbGetDivRecord(id) {
    const db = await openDivDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction("dividends", "readonly");
        const req = tx.objectStore("dividends").get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbGetDivMany(ids) {
    const out = new Map();
    if (!Array.isArray(ids) || !ids.length) return out;
    const db = await openDivDb();
    if (!db) return out;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction("dividends", "readonly");
        const store = tx.objectStore("dividends");
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          const req = store.get(id);
          req.onsuccess = () => { if (req.result) out.set(id, req.result); };
        }
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => resolve(out);
        tx.onabort = () => resolve(out);
      } catch (_) {
        resolve(out);
      }
    });
  }

  async function idbListDivMeta() {
    const db = await openDivDb();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const out = [];
        const tx = db.transaction("dividends", "readonly");
        const cur = tx.objectStore("dividends").openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (c) {
            const v = c.value || {};
            out.push({ id: String(c.key), savedMs: Number(v.savedMs) || 0, savedDate: String(v.savedDate || ""), v: Number(v.v) || 0 });
            c.continue();
          } else resolve(out);
        };
        cur.onerror = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
  }

  let _divPruneInFlight = false;
  function _maybePruneDivStore(db) {
    if (_divPruneInFlight) return;
    _divPruneInFlight = true;
    try {
      const ctx = db.transaction("dividends", "readonly");
      const cntReq = ctx.objectStore("dividends").count();
      cntReq.onsuccess = () => {
        if ((Number(cntReq.result) || 0) <= DIV_IDB_MAX_SYMBOLS) {
          _divPruneInFlight = false;
          return;
        }
        try {
          const entries = [];
          const rtx = db.transaction("dividends", "readonly");
          const cur = rtx.objectStore("dividends").openCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (c) {
              entries.push([c.key, (c.value && c.value.savedMs) || 0]);
              c.continue();
            } else {
              try {
                if (entries.length > DIV_IDB_MAX_SYMBOLS) {
                  entries.sort((a, b) => a[1] - b[1]);
                  const dtx = db.transaction("dividends", "readwrite");
                  const st = dtx.objectStore("dividends");
                  for (const [k] of entries.slice(0, entries.length - DIV_IDB_MAX_SYMBOLS)) st.delete(k);
                }
              } catch (_) {}
              _divPruneInFlight = false;
            }
          };
          cur.onerror = () => { _divPruneInFlight = false; };
        } catch (_) {
          _divPruneInFlight = false;
        }
      };
      cntReq.onerror = () => { _divPruneInFlight = false; };
    } catch (_) {
      _divPruneInFlight = false;
    }
  }

  function idbPutDivRecord(rec) {
    return openDivDb().then((db) => {
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction("dividends", "readwrite");
          tx.objectStore("dividends").put(rec);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
          divIdbWriteCount++;
          if (divIdbWriteCount % 250 === 0) _maybePruneDivStore(db);
        } catch (_) {
          resolve(false);
        }
      });
    });
  }

  function scheduleBatchedRebuild() {
    if (batchRebuildTimer) return;
    batchRebuildTimer = setTimeout(() => {
      batchRebuildTimer = null;
      rebuildTimeframe();
    }, 220);
  }

  function flushBatchedRebuild() {
    if (batchRebuildTimer) {
      clearTimeout(batchRebuildTimer);
      batchRebuildTimer = null;
      rebuildTimeframe();
    }
  }

  function patchTailIndicators(price) {
    if (document.hidden) {
      indicatorsDirty = true;
      return;
    }
    indicatorsDirty = false;
    syncFutureBarsPrice(price);
    if (supportsMa()) updateMaLast();
    updateVolMaLast();
    updateMacdLast();
    if (timeframe === "1D" && signalMode !== "off") recomputeSignals();
    scheduleDraw();
  }

  function scheduleIdleHourlyPrefetch() {
    if (idlePrefetchTimer) { clearTimeout(idlePrefetchTimer); idlePrefetchTimer = null; }
    if (IS_EMBED || document.hidden || !liveEnabled || !hasHourlyData() || isHourly(timeframe)) return;
    if (hourlyEarliestTs !== null || hourlyExhausted || hourlyAbort) return;
    const symId = activeSymbol.id;
    idlePrefetchTimer = setTimeout(async () => {
      idlePrefetchTimer = null;
      if (IS_EMBED || document.hidden || !liveEnabled || !activeSymbol || activeSymbol.id !== symId) return;
      if (hourlyEarliestTs !== null || hourlyExhausted || hourlyAbort) return;
      const had = await hydrateHourlyFromIdb(symId);
      if (had || !activeSymbol || activeSymbol.id !== symId) return;
      if (hourlyEarliestTs !== null || hourlyExhausted || hourlyAbort) return;
      const curHour = nowHourTs();
      const oneSpan = isPollSymbol() ? cnbcHourlyChunkSec(activeSymbol) : (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC;
      ensureHourlyRange(curHour - oneSpan);
    }, 1200);
  }

  let dailyLoadPromise = null;
  let dailyFullyLoaded = false;
  let dailyProgress = "";
  let dailyError = "";
  let hourlyEarliestTs = null;
  let hourlyLatestTs = null;
  let hourlyExhausted = false;
  let hourlyProgress = "";
  let hourlyError = "";
  let lastDailyRestSyncMs = 0;
  let lastHourlyRestSyncMs = 0;
  let lastSyncTime = "";
  let lastTradeId = 0;
  const TITLE_UPDATE_MS = 200;
  let lastQuoteFlushMs = 0;
  let quoteFlushTimer = null;
  let pendingActiveQuote = null;
  let displayedActiveQuote = null;
  let lastCnbcQuoteTsMs = 0;
  let cnbcQuoteBackoff = 0;
  let cnbcPollIsWatchdog = false;
  let symbolInitialized = false;

  const EMBEDDED_INDEX_LAST_DATE = getIndicesRaw().length > 0 ? getIndicesRaw()[getIndicesRaw().length - 1][0] : "";
  const INDEX_BY_TV_SYM = new Map(INDEX_DEFS.filter((s) => s.tvSym).map((s) => [s.tvSym.toUpperCase(), s]));
  const savedIdxBars = (() => {
    const raw = lsGet("tv.idxBars", null);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  })();
  let idxBarsSaveTimer = null;
  let idxBarsDirty = false;

  function flushSavedIdxBars() {
    if (idxBarsSaveTimer) { clearTimeout(idxBarsSaveTimer); idxBarsSaveTimer = null; }
    if (!idxBarsDirty) return;
    idxBarsDirty = false;
    const stored = lsGet("tv.idxBars", null);
    const merged = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
    for (const [symId, list] of Object.entries(savedIdxBars)) {
      if (!Array.isArray(list)) continue;
      const byDate = new Map();
      const prev = Array.isArray(merged[symId]) ? merged[symId] : [];
      for (const r of prev) if (Array.isArray(r) && r[0]) byDate.set(r[0], r);
      for (const r of list) if (Array.isArray(r) && r[0]) byDate.set(r[0], r);
      let arr = Array.from(byDate.values()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      if (EMBEDDED_INDEX_LAST_DATE) arr = arr.filter((r) => r[0] > EMBEDDED_INDEX_LAST_DATE);
      if (arr.length > 90) arr = arr.slice(arr.length - 90);
      merged[symId] = arr;
      savedIdxBars[symId] = arr;
    }
    lsSet("tv.idxBars", merged);
  }

  function recordIdxBar(symId, bar, immediate = false) {
    if (!bar || !/^\d{4}-\d{2}-\d{2}$/.test(bar[0])) return;
    if (EMBEDDED_INDEX_LAST_DATE && bar[0] <= EMBEDDED_INDEX_LAST_DATE) return;
    let list = Array.isArray(savedIdxBars[symId]) ? savedIdxBars[symId] : [];
    const copy = [bar[0], bar[1], bar[2], bar[3], bar[4], Math.max(0, Number.isFinite(bar[5]) ? bar[5] : 0)];
    let isNewDate = false;
    if (list.length > 0 && list[list.length - 1][0] === copy[0]) {
      list[list.length - 1] = copy;
    } else if (list.length === 0 || copy[0] > list[list.length - 1][0]) {
      list.push(copy);
      isNewDate = true;
    } else {
      const idx = list.findIndex((r) => r[0] === copy[0]);
      if (idx >= 0) list[idx] = copy;
      else { list.push(copy); list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); isNewDate = true; }
    }
    if (EMBEDDED_INDEX_LAST_DATE) list = list.filter((r) => r && r[0] > EMBEDDED_INDEX_LAST_DATE);
    if (list.length > 90) list = list.slice(list.length - 90);
    savedIdxBars[symId] = list;
    idxBarsDirty = true;
    if (immediate || isNewDate) flushSavedIdxBars();
    else if (!idxBarsSaveTimer) idxBarsSaveTimer = setTimeout(flushSavedIdxBars, 15000);
  }

  const ALT_DOM_IDX_MAP = {
    "SOL.D": 27, "BNB.D": 28, "XRP.D": 29, "DOGE.D": 30,
    "TRX.D": 31, "ADA.D": 32, "LINK.D": 33, "AVAX.D": 34,
    "LTC.D": 35, "BCH.D": 36, "SUI.D": 37, "SHIB.D": 38,
  };
  const BENCH_COL_MAP = { ALTSEASON: 1, CMC100: 2, CMC20: 3 };

  function buildIndexRows(symId) {
    const out = [];
    let prev = null;
    if (Object.prototype.hasOwnProperty.call(BENCH_COL_MAP, symId)) {
      const col = BENCH_COL_MAP[symId];
      const allowZero = symId === "ALTSEASON";
      for (const r of getBenchmarksRaw()) {
        const date = r[0];
        const c = Number(r[col]);
        if (r[col] === null || r[col] === undefined || !Number.isFinite(c) || (allowZero ? c < 0 : c <= 0)) continue;
        const o = prev !== null ? prev : c;
        out.push([date, o, Math.max(o, c), Math.min(o, c), c, 0]);
        prev = c;
      }
      const extraB = savedIdxBars[symId];
      if (Array.isArray(extraB) && extraB.length) {
        let lastD = out.length > 0 ? out[out.length - 1][0] : "";
        for (const r of extraB) {
          if (!Array.isArray(r) || r.length < 5 || !/^\d{4}-\d{2}-\d{2}$/.test(r[0]) || r[0] <= lastD) continue;
          const c = Number(r[4]);
          if (!Number.isFinite(c) || (allowZero ? c < 0 : c <= 0)) continue;
          const o = prev !== null ? prev : c;
          out.push([r[0], o, Math.max(o, c), Math.min(o, c), c, 0]);
          lastD = r[0];
          prev = c;
        }
      }
      return out;
    }
    let prevStB = null;
    for (const r of getIndicesRaw()) {
      const [date, totB, altB, btcDom, ethDom, tvolB, avolB, stableB] = r;
      const hasOhlc = r.length >= 24;
      const hasExtra = r.length >= 39;
      const stO = prevStB !== null ? prevStB : stableB;
      const stMid = 0.5 * (stO + stableB);
      let o = 0, h = 0, l = 0, c = 0, vol = 0;
      let ohlcSet = false;
      const setScaled = (bo, bh, bl, bc, subO, subMid, subC, v) => {
        c = Math.max(0, bc - subC) * 1e9;
        o = Math.max(0, bo - subO) * 1e9;
        h = Math.max(o, c, Math.max(0, bh - subMid) * 1e9);
        l = Math.min(o, c, Math.max(0, bl - subMid) * 1e9);
        vol = v * 1e9;
        ohlcSet = true;
      };
      const t3Def = Math.max(0, altB - totB * (ethDom / 100));
      if (symId === "TOTAL") {
        if (hasOhlc) setScaled(r[8], r[9], r[10], totB, 0, 0, 0, tvolB);
        else { c = totB * 1e9; vol = tvolB * 1e9; }
      } else if (symId === "TOTALES") {
        if (hasOhlc) setScaled(r[8], r[9], r[10], totB, stO, stMid, stableB, tvolB);
        else { c = Math.max(0, totB - stableB) * 1e9; vol = tvolB * 1e9; }
      } else if (symId === "TOTAL2") {
        if (hasOhlc) setScaled(r[11], r[12], r[13], altB, 0, 0, 0, avolB);
        else { c = altB * 1e9; vol = avolB * 1e9; }
      } else if (symId === "TOTAL2ES") {
        if (hasOhlc) setScaled(r[11], r[12], r[13], altB, stO, stMid, stableB, avolB);
        else { c = Math.max(0, altB - stableB) * 1e9; vol = avolB * 1e9; }
      } else if (symId === "TOTAL3") {
        if (hasOhlc) setScaled(r[14], r[15], r[16], r[17], 0, 0, 0, avolB);
        else { c = t3Def * 1e9; vol = avolB * 1e9; }
      } else if (symId === "TOTAL3ES") {
        if (hasOhlc) setScaled(r[14], r[15], r[16], r[17], stO, stMid, stableB, avolB);
        else { c = Math.max(0, t3Def - stableB) * 1e9; vol = avolB * 1e9; }
      } else if (symId === "OTHERS") {
        if (hasExtra) c = r[26] * 1e9;
      } else if (symId === "OTHERS.D") {
        if (hasExtra && totB > 0 && r[26] > 0) c = (r[26] / totB) * 100;
      } else if (symId === "BTC.M") {
        // Avoid impossible phantom wicks from multiplying non-simultaneous daily total_h * dom_h
        c = totB * (btcDom / 100) * 1e9;
      } else if (symId === "ETH.M") {
        c = totB * (ethDom / 100) * 1e9;
      } else if (symId === "STABLES") {
        c = stableB * 1e9;
      } else if (symId === "STABLES.D") {
        if (totB > 0 && stableB > 0) c = (stableB / totB) * 100;
      } else if (symId === "TOTALES.D") {
        if (totB > 0 && stableB > 0) c = Math.max(0, (totB - stableB) / totB) * 100;
      } else if (symId === "USDT.M") {
        if (hasExtra) c = r[24] * 1e9;
      } else if (symId === "USDC.M") {
        if (hasExtra) c = r[25] * 1e9;
      } else if (symId === "USDT.D") {
        if (hasExtra && totB > 0 && r[24] > 0) c = (r[24] / totB) * 100;
      } else if (symId === "USDC.D") {
        if (hasExtra && totB > 0 && r[25] > 0) c = (r[25] / totB) * 100;
      } else if (symId === "BTC.D") {
        c = btcDom;
        if (hasOhlc) { o = r[18]; h = Math.max(o, c, r[19]); l = Math.min(o, c, r[20]); ohlcSet = true; }
      } else if (symId === "ETH.D") {
        c = ethDom;
        if (hasOhlc) { o = r[21]; h = Math.max(o, c, r[22]); l = Math.min(o, c, r[23]); ohlcSet = true; }
      } else if (hasExtra && Object.prototype.hasOwnProperty.call(ALT_DOM_IDX_MAP, symId)) {
        c = r[ALT_DOM_IDX_MAP[symId]];
      }
      prevStB = stableB;
      if (!Number.isFinite(c) || c <= 0) continue;
      if (!ohlcSet) {
        o = prev !== null ? prev : c;
        h = Math.max(o, c);
        l = Math.min(o, c);
      }
      out.push([date, o, h, l, c, Math.max(0, Number.isFinite(vol) ? vol : 0)]);
      prev = c;
    }
    const extra = savedIdxBars[symId];
    if (Array.isArray(extra) && extra.length) {
      let lastD = out.length > 0 ? out[out.length - 1][0] : "";
      for (const r of extra) {
        if (!Array.isArray(r) || r.length < 5 || !/^\d{4}-\d{2}-\d{2}$/.test(r[0]) || r[0] <= lastD) continue;
        const c = Number(r[4]);
        if (!Number.isFinite(c) || c <= 0) continue;
        const o = Number.isFinite(Number(r[1])) && Number(r[1]) > 0 ? Number(r[1]) : (prev !== null ? prev : c);
        const h = Math.max(o, c, Number.isFinite(Number(r[2])) ? Number(r[2]) : c);
        const l = Math.min(o, c, Number.isFinite(Number(r[3])) && Number(r[3]) > 0 ? Number(r[3]) : c);
        const v = Number.isFinite(Number(r[5])) && Number(r[5]) >= 0 ? Number(r[5]) : 0;
        out.push([r[0], o, h, l, c, v]);
        lastD = r[0];
        prev = c;
      }
    }
    return out;
  }

  function extractIndexCloseFromRawRow(symId, r) {
    if (!r) return NaN;
    const [, totB, altB, btcDom, ethDom, , , stableB] = r;
    const hasOhlc = r.length >= 24;
    const hasExtra = r.length >= 39;
    const t3Def = Math.max(0, altB - totB * (ethDom / 100));
    if (symId === "TOTAL") return totB * 1e9;
    if (symId === "TOTALES") return Math.max(0, totB - stableB) * 1e9;
    if (symId === "TOTAL2") return altB * 1e9;
    if (symId === "TOTAL2ES") return Math.max(0, altB - stableB) * 1e9;
    if (symId === "TOTAL3") return (hasOhlc ? r[17] : t3Def) * 1e9;
    if (symId === "TOTAL3ES") return Math.max(0, (hasOhlc ? r[17] : t3Def) - stableB) * 1e9;
    if (symId === "OTHERS") return hasExtra ? r[26] * 1e9 : NaN;
    if (symId === "OTHERS.D") return hasExtra && totB > 0 && r[26] > 0 ? (r[26] / totB) * 100 : NaN;
    if (symId === "BTC.M") return totB * (btcDom / 100) * 1e9;
    if (symId === "ETH.M") return totB * (ethDom / 100) * 1e9;
    if (symId === "STABLES") return stableB * 1e9;
    if (symId === "STABLES.D") return totB > 0 && stableB > 0 ? (stableB / totB) * 100 : NaN;
    if (symId === "TOTALES.D") return totB > 0 && stableB > 0 ? Math.max(0, (totB - stableB) / totB) * 100 : NaN;
    if (symId === "USDT.M") return hasExtra ? r[24] * 1e9 : NaN;
    if (symId === "USDC.M") return hasExtra ? r[25] * 1e9 : NaN;
    if (symId === "USDT.D") return hasExtra && totB > 0 && r[24] > 0 ? (r[24] / totB) * 100 : NaN;
    if (symId === "USDC.D") return hasExtra && totB > 0 && r[25] > 0 ? (r[25] / totB) * 100 : NaN;
    if (symId === "BTC.D") return btcDom;
    if (symId === "ETH.D") return ethDom;
    if (hasExtra && Object.prototype.hasOwnProperty.call(ALT_DOM_IDX_MAP, symId)) return r[ALT_DOM_IDX_MAP[symId]];
    return NaN;
  }

  // O(1) tail lookup for watchlist seeding — avoids building 4,000+ rows per index symbol.
  function latestIndexQuote(symId) {
    const cached = symbolCache.get(symId);
    if (cached && cached.daily && cached.daily.length >= 2) {
      const n = cached.daily.length;
      const c = cached.daily[n - 1][4], pc = cached.daily[n - 2][4];
      return { c, pc, chgPct: pc > 0 ? ((c - pc) / pc) * 100 : 0 };
    }
    const isBench = Object.prototype.hasOwnProperty.call(BENCH_COL_MAP, symId);
    const allowZero = symId === "ALTSEASON";
    const okVal = (v) => Number.isFinite(v) && (allowZero ? v >= 0 : v > 0);
    const tail = []; // newest first, up to 2 entries: [date, close]
    const extra = savedIdxBars[symId];
    if (Array.isArray(extra) && extra.length) {
      for (let i = extra.length - 1; i >= 0 && tail.length < 2; i--) {
        const r = extra[i];
        if (!Array.isArray(r) || r.length < 5 || !/^\d{4}-\d{2}-\d{2}$/.test(r[0])) continue;
        const c = Number(r[4]);
        if (okVal(c)) tail.push([r[0], c]);
      }
    }
    const earliestExtra = tail.length ? tail[tail.length - 1][0] : "";
    if (tail.length < 2) {
      const raw = isBench ? getBenchmarksRaw() : getIndicesRaw();
      const col = isBench ? BENCH_COL_MAP[symId] : -1;
      for (let i = raw.length - 1; i >= 0 && tail.length < 2; i--) {
        const r = raw[i];
        if (!r || !r[0]) continue;
        if (earliestExtra && r[0] >= earliestExtra) continue;
        const c = isBench ? (r[col] == null ? NaN : Number(r[col])) : extractIndexCloseFromRawRow(symId, r);
        if (okVal(c)) tail.push([r[0], c]);
      }
    }
    if (tail.length < 2) return null;
    const c = tail[0][1], pc = tail[1][1];
    return { c, pc, chgPct: pc > 0 ? ((c - pc) / pc) * 100 : 0 };
  }

  function getOrCreateSymbolState(sym) {
    let st = symbolCache.get(sym.id);
    if (st) {
      // Refresh LRU recency order
      symbolCache.delete(sym.id);
      symbolCache.set(sym.id, st);
      return st;
    }
    let daily = [];
    let loaded = false;
    if (!isSpotSymbol(sym)) {
      daily = buildIndexRows(sym.id);
      loaded = true;
    }
    const dIdx = new Map();
    for (let i = 0; i < daily.length; i++) dIdx.set(daily[i][0], i);
    st = {
      daily,
      hourly: [],
      dailyIndex: dIdx,
      hourlyIndex: new Map(),
      dailyIndexDirty: false,
      hourlyIndexDirty: false,
      dailyVer: 0,
      hourlyVer: 0,
      tfCache: new Map(),
      dailyAnomCache: null,
      hourlyAnomCache: null,
      dailyAltFixes: new Map(),
      hourlyAltFixes: new Map(),
      altRepairTried: new Set(),
      altVolFullTried: false,
      altVolSource: "",
      altVolUnit: "",
      altVolLiveQq: null,
      altVolLastLiveMs: 0,
      dailyFullyLoaded: loaded,
      hourlyEarliestTs: null,
      hourlyLatestTs: null,
      hourlyExhausted: false,
      lastDailyRestSyncMs: 0,
      lastHourlyRestSyncMs: 0,
      lastSyncTime: "",
      lastTradeId: 0,
      dailySavedMs: 0,
      hourlySavedMs: 0,
      idbDailyPromise: null,
      idbHourlyPromise: null,
      dividends: null,
      divStatus: "idle",
      divSavedMs: 0,
      divSavedDate: "",
      divRawSig: "",
      divSource: "",
      divCacheVer: 0,
      divVer: 0,
      divCurrency: "",
      divTz: "",
      divTable: null,
      divTableKey: "",
      divPromise: null,
    };
    symbolCache.set(sym.id, st);
    evictSymbolCacheLru();
    return st;
  }

  function saveActiveState() {
    if (!activeState) return;
    activeState.daily = DAILY;
    activeState.hourly = HOURLY;
    activeState.dailyIndex = dailyIndex;
    activeState.hourlyIndex = hourlyIndex;
    activeState.dailyFullyLoaded = dailyFullyLoaded;
    activeState.hourlyEarliestTs = hourlyEarliestTs;
    activeState.hourlyLatestTs = hourlyLatestTs;
    activeState.hourlyExhausted = hourlyExhausted;
    activeState.lastDailyRestSyncMs = lastDailyRestSyncMs;
    activeState.lastHourlyRestSyncMs = lastHourlyRestSyncMs;
    activeState.lastSyncTime = lastSyncTime;
    activeState.lastTradeId = lastTradeId;
  }

  function utcTodayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function setLiveStatus(state, label, detail) {
    liveBtn.className = `live-btn ${state}`;
    liveLabelEl.dataset.rawLabel = label;
    liveLabelEl.textContent = t(label);
    liveBtn.setAttribute("aria-pressed", String(hasLiveFeed() && liveEnabled));
    liveBtn.title = t(detail);
  }

  function shortTitleLabel(sym) {
    if (!sym) return "";
    if (sym.kind === "spot" && sym.base) return sym.base;
    if (sym.kind === "fx" && sym.pair) return sym.pair;
    return sym.label;
  }

  function fmtTitlePrice(price, sym) {
    if (!Number.isFinite(price)) return "";
    const kind = sym.kind;
    if (kind === "mcap") return fmtCompact(price, false, "", "full");
    if (kind === "pct") return `${price.toFixed(2)}%`;
    return price.toFixed(priceDecimalsFor(sym, price));
  }

  const CB_PREV_CLOSE_RETRY_MS = 15000;
  const CB_PREV_CLOSE_CONCURRENCY = 4;
  const cbDailyPrevClose = new Map(); // symId -> { d: "YYYY-MM-DD", pc, o }
  const cbPrevCloseInFlight = new Map(); // symId -> Promise<number>
  const cbPrevCloseFailed = new Map(); // symId -> failTsMs
  let cbPrevCloseSaveTimer = null;
  let cbPrevCloseDirty = false;

  function flushSavedCbPrevClose() {
    if (cbPrevCloseSaveTimer) { clearTimeout(cbPrevCloseSaveTimer); cbPrevCloseSaveTimer = null; }
    if (!cbPrevCloseDirty) return;
    cbPrevCloseDirty = false;
    const today = utcTodayIso();
    const stored = lsGet("tv.cbPrevClose", null);
    const obj = {};
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      for (const [k, v] of Object.entries(stored)) {
        if (v && v.d === today && Number.isFinite(v.pc) && v.pc > 0) obj[k] = v;
      }
    }
    for (const [k, v] of cbDailyPrevClose) {
      if (v && v.d === today && Number.isFinite(v.pc) && v.pc > 0) {
        obj[k] = Number.isFinite(v.o) && v.o > 0 ? { d: v.d, pc: v.pc, o: v.o } : { d: v.d, pc: v.pc };
      } else {
        cbDailyPrevClose.delete(k);
      }
    }
    lsSet("tv.cbPrevClose", obj);
  }

  (() => {
    const raw = lsGet("tv.cbPrevClose", null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const today = utcTodayIso();
    let pruned = false;
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.d === today && Number.isFinite(v.pc) && v.pc > 0) {
        cbDailyPrevClose.set(k, { d: today, pc: v.pc, o: Number.isFinite(v.o) && v.o > 0 ? v.o : NaN });
      } else {
        pruned = true;
      }
    }
    if (pruned) { cbPrevCloseDirty = true; flushSavedCbPrevClose(); }
  })();

  function recordCbPrevClose(symId, utcDate, pc, openUtc = NaN) {
    if (!symId || !utcDate || !Number.isFinite(pc) || pc <= 0) return false;
    const today = utcTodayIso();
    if (utcDate !== today) return false;
    cbPrevCloseFailed.delete(symId);
    const o = Number.isFinite(openUtc) && openUtc > 0 ? openUtc : NaN;
    const prev = cbDailyPrevClose.get(symId);
    if (prev && prev.d === today && prev.pc === pc && (Number.isNaN(prev.o) ? Number.isNaN(o) : prev.o === o)) {
      return false;
    }
    cbDailyPrevClose.set(symId, { d: today, pc, o });
    cbPrevCloseDirty = true;
    if (!cbPrevCloseSaveTimer) cbPrevCloseSaveTimer = setTimeout(flushSavedCbPrevClose, 500);
    return true;
  }

  function recordCbPrevCloseFromRows(symId, rows, syncedMs = Date.now()) {
    if (!symId || !Array.isArray(rows) || !rows.length) return NaN;
    const today = utcTodayIso();
    const yest = addDaysIso(today, -1);
    let todayRow = null;
    let yestRow = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (!r) continue;
      if (r[0] === today) todayRow = r;
      else if (r[0] === yest) yestRow = r;
    }
    let pc = NaN;
    const openUtc = todayRow && Number.isFinite(todayRow[1]) && todayRow[1] > 0 ? todayRow[1] : NaN;
    if (todayRow) {
      if (yestRow && Number.isFinite(yestRow[4]) && yestRow[4] > 0) pc = yestRow[4];
      else if (Number.isFinite(openUtc)) pc = openUtc;
    } else if (yestRow && syncedMs >= tsFromDateIso(today) * 1000 + 5000) {
      if (Number.isFinite(yestRow[4]) && yestRow[4] > 0) pc = yestRow[4];
    }
    if (!Number.isFinite(pc) || pc <= 0) return NaN;
    recordCbPrevClose(symId, today, pc, openUtc);
    return pc;
  }

  function ensureCbPrevClose(symId, force = false) {
    if (!symId || !navigator.onLine) return Promise.resolve(NaN);
    const today = utcTodayIso();
    if (!force) {
      const cached = cbDailyPrevClose.get(symId);
      if (cached && cached.d === today && Number.isFinite(cached.pc) && cached.pc > 0) {
        return Promise.resolve(cached.pc);
      }
      const failTs = cbPrevCloseFailed.get(symId);
      if (failTs && Date.now() - failTs < CB_PREV_CLOSE_RETRY_MS) {
        return Promise.resolve(NaN);
      }
    }
    const existing = cbPrevCloseInFlight.get(symId);
    if (existing) return existing;
    const task = (async () => {
      try {
        const reqToday = utcTodayIso();
        const startedMs = Date.now();
        const payload = await fetchCoinbaseCandles(
          symId,
          DAY_SEC,
          tsFromDateIso(addDaysIso(reqToday, -3)),
          tsFromDateIso(reqToday)
        );
        const rows = parseDailyPayload(payload, utcTodayIso());
        const pc = recordCbPrevCloseFromRows(symId, rows, startedMs);
        if (Number.isFinite(pc) && pc > 0) {
          if (activeSymbol && activeSymbol.id === symId) {
            refreshActiveQuoteFromBars(true);
          }
          if (_onCbPrevCloseUpdated) _onCbPrevCloseUpdated(symId, pc);
          return pc;
        }
        cbPrevCloseFailed.set(symId, Date.now());
        if (_onCbPrevCloseUpdated) _onCbPrevCloseUpdated(symId, NaN);
        return NaN;
      } catch (_) {
        cbPrevCloseFailed.set(symId, Date.now());
        if (_onCbPrevCloseUpdated) _onCbPrevCloseUpdated(symId, NaN);
        return NaN;
      }
    })();
    cbPrevCloseInFlight.set(symId, task);
    task.finally(() => {
      if (cbPrevCloseInFlight.get(symId) === task) cbPrevCloseInFlight.delete(symId);
    });
    return task;
  }

  async function fetchCbPrevClosesBatch(symIds, force = false) {
    if (!navigator.onLine || !Array.isArray(symIds) || !symIds.length) return;
    const today = utcTodayIso();
    const queue = [];
    const seen = new Set();
    for (const id of symIds) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!force) {
        const cached = cbDailyPrevClose.get(id);
        if (cached && cached.d === today && Number.isFinite(cached.pc) && cached.pc > 0) continue;
        const failTs = cbPrevCloseFailed.get(id);
        if (failTs && Date.now() - failTs < CB_PREV_CLOSE_RETRY_MS) continue;
      }
      queue.push(id);
    }
    if (!queue.length) return;
    let idx = 0;
    const worker = async () => {
      while (idx < queue.length) {
        const id = queue[idx++];
        await ensureCbPrevClose(id, force);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CB_PREV_CLOSE_CONCURRENCY, queue.length) }, worker));
  }

  function getCoinbaseDailyPrevClose(symId, forLiveTick = false) {
    const isAct = Boolean(activeSymbol && activeSymbol.id === symId);
    const st = isAct ? null : symbolCache.get(symId);
    const rows = isAct ? DAILY : (st?.daily || null);
    if (!forLiveTick) {
      if (!rows || rows.length < 2) return NaN;
      return rows[rows.length - 2][4];
    }
    const today = utcTodayIso();
    const cached = cbDailyPrevClose.get(symId);
    if (cached && cached.d === today && Number.isFinite(cached.pc) && cached.pc > 0) {
      return cached.pc;
    }
    if (!rows || rows.length === 0) return NaN;
    const last = rows[rows.length - 1];
    const yest = addDaysIso(today, -1);
    if (last[0] === today) {
      if (rows.length >= 2 && rows[rows.length - 2][0] === yest) return rows[rows.length - 2][4];
      return Number.isFinite(last[1]) && last[1] > 0 ? last[1] : NaN;
    }
    const stLastSyncMs = isAct ? lastDailyRestSyncMs : (st?.lastDailyRestSyncMs || 0);
    if (last[0] === yest && stLastSyncMs >= tsFromDateIso(today) * 1000 + 5000) {
      return last[4];
    }
    return NaN;
  }

  function getActiveDailyPrevClose(fallbackPrevClose = NaN, forLiveTick = false) {
    if (!activeSymbol) return NaN;
    if (isCoinbaseSymbol()) {
      const cbPc = getCoinbaseDailyPrevClose(activeSymbol.id, forLiveTick);
      if (Number.isFinite(cbPc) && cbPc > 0) return cbPc;
      if (forLiveTick) {
        if (cbPrevCloseFailed.has(activeSymbol.id)) {
          return Number.isFinite(fallbackPrevClose) && fallbackPrevClose > 0 ? fallbackPrevClose : NaN;
        }
        ensureCbPrevClose(activeSymbol.id);
        return NaN;
      }
    }
    if (!forLiveTick) {
      if (DAILY.length >= 2) return DAILY[DAILY.length - 2][4];
      if (DAILY.length === 1) return DAILY[0][1];
    }
    if (Number.isFinite(fallbackPrevClose) && fallbackPrevClose > 0) return fallbackPrevClose;
    const q = (pendingActiveQuote && pendingActiveQuote.symId === activeSymbol.id)
      ? pendingActiveQuote
      : (displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null);
    if (q && Number.isFinite(q.prevClose) && q.prevClose > 0) return q.prevClose;
    if (DAILY.length >= 2) return DAILY[DAILY.length - 2][4];
    if (DAILY.length === 1) return DAILY[0][1];
    if (timeframe === "1D") {
      if (REAL_N >= 2) return DATA[REAL_N - 2][4];
      if (REAL_N === 1) return DATA[0][1];
    }
    return NaN;
  }

  function buildActiveQuote(price, prevClose, opts = {}) {
    if (!activeSymbol || !Number.isFinite(price) || (activeSymbol.kind === "fng" ? price < 0 : price <= 0)) return null;
    const pc = Number.isFinite(prevClose) && (activeSymbol.kind === "fng" ? prevClose >= 0 : prevClose > 0) ? prevClose : NaN;
    const diff = Number.isFinite(pc) ? price - pc : NaN;
    const pct = Number.isFinite(opts.pctOverride)
      ? opts.pctOverride
      : (Number.isFinite(pc) && pc > 0 ? (diff / pc) * 100 : NaN);
    return {
      symId: activeSymbol.id,
      price,
      prevClose: pc,
      diff,
      pct,
      ext: opts.ext,
      status: opts.status,
      regDate: opts.regDate,
      src: opts.src || "api",
      ts: opts.ts || Date.now(),
    };
  }

  function syncActiveQuoteDom() {
    if (!activeSymbol) return;
    if (replayBlind) {
      if (document.title !== "Blind Replay") document.title = "Blind Replay";
      return;
    }
    const q = displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null;
    if ((hasLiveFeed() && !liveEnabled) || !q) {
      const idleTitle = `${shortTitleLabel(activeSymbol)} ${timeframe}`;
      if (document.title !== idleTitle) document.title = idleTitle;
    } else {
      const pctStr = fmtPctChange(q.pct);
      const nextTitle = pctStr === "\u2014"
        ? `${shortTitleLabel(activeSymbol)} ${fmtTitlePrice(q.price, activeSymbol)}`
        : `${shortTitleLabel(activeSymbol)} ${fmtTitlePrice(q.price, activeSymbol)} ${pctStr}`;
      if (document.title !== nextTitle) document.title = nextTitle;
    }
    if (!q) return;
    if (!document.hidden && REAL_N > 0 && !replayActive && (hoverIdx === null || hoverIdx === REAL_N - 1)) {
      updateReadout(hoverIdx);
    }
    if (!document.hidden && projPop && !projPop.hidden && (projTarget !== null || projLegacyPct)) {
      syncProjUi(false);
    }
    if (_onActiveQuoteFlushed) _onActiveQuoteFlushed(q);
    if (typeof syncAndroidOverviewLiveQuote === "function") syncAndroidOverviewLiveQuote(q);
  }

  function flushActiveQuoteDisplay() {
    bgClearTimeout(quoteFlushTimer);
    quoteFlushTimer = null;
    const q = pendingActiveQuote;
    pendingActiveQuote = null;
    if (q && activeSymbol && q.symId === activeSymbol.id) {
      displayedActiveQuote = q;
      lastQuoteFlushMs = Date.now();
    }
    syncActiveQuoteDom();
  }

  function publishActiveQuote(price, prevClose, opts = {}) {
    const q = buildActiveQuote(price, prevClose, opts);
    if (!q) return;
    if (q.ext === undefined && pendingActiveQuote && pendingActiveQuote.symId === q.symId && pendingActiveQuote.ext !== undefined) {
      q.ext = pendingActiveQuote.ext;
    }
    if (q.status === undefined && pendingActiveQuote && pendingActiveQuote.symId === q.symId && pendingActiveQuote.status !== undefined) {
      q.status = pendingActiveQuote.status;
    }
    if (q.regDate === undefined && pendingActiveQuote && pendingActiveQuote.symId === q.symId && pendingActiveQuote.regDate !== undefined) {
      q.regDate = pendingActiveQuote.regDate;
    }
    const now = Date.now();
    const wait = TITLE_UPDATE_MS - (now - lastQuoteFlushMs);
    pendingActiveQuote = q;
    if (opts.force || !displayedActiveQuote || displayedActiveQuote.symId !== q.symId || wait <= 0) {
      flushActiveQuoteDisplay();
      return;
    }
    if (!quoteFlushTimer) {
      const symId = q.symId;
      quoteFlushTimer = bgSetTimeout(() => {
        quoteFlushTimer = null;
        if (activeSymbol && activeSymbol.id === symId && pendingActiveQuote && pendingActiveQuote.symId === symId) {
          flushActiveQuoteDisplay();
        }
      }, wait);
    }
  }

  function resetTitle() {
    bgClearTimeout(quoteFlushTimer);
    quoteFlushTimer = null;
    pendingActiveQuote = null;
    const idleTitle = replayBlind ? "Blind Replay" : `${shortTitleLabel(activeSymbol)} ${timeframe}`;
    if (document.title !== idleTitle) document.title = idleTitle;
  }

  function refreshActiveQuoteFromBars(force = false, opts = {}) {
    if (!activeSymbol) return;
    const existing = (pendingActiveQuote && pendingActiveQuote.symId === activeSymbol.id)
      ? pendingActiveQuote
      : (displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null);

    if (!opts.allowReplaceApi && existing && existing.src === "api") {
      if (isPollSymbol() || isHyperliquidSymbol() || isIndexSymbol() || isFngSymbol()) {
        if (force) flushActiveQuoteDisplay();
        else syncActiveQuoteDom();
        return;
      }
      if (isCoinbaseSymbol() && (!opts.syncStartedMs || existing.ts >= opts.syncStartedMs - 15000)) {
        const freshPc = getActiveDailyPrevClose(existing.prevClose, true);
        if (Number.isFinite(freshPc) && freshPc > 0 && freshPc !== existing.prevClose) {
          publishActiveQuote(existing.price, freshPc, { src: "api", ts: existing.ts, force: true });
        } else if (force) {
          flushActiveQuoteDisplay();
        } else {
          syncActiveQuoteDom();
        }
        return;
      }
    }

    if (REAL_N === 0 && DAILY.length === 0) {
      resetTitle();
      return;
    }

    let price = NaN;
    let prevClose = NaN;
    const cleanRowClose = (rows, idx, isHr) => {
      const r = rows[idx];
      if (!r) return NaN;
      const aInfo = getBaseAnomalyInfo(isHr);
      const rec = aInfo && aInfo.byIdx ? aInfo.byIdx.get(idx) : null;
      return rec && isBaseAnomalyFixed(activeSymbol.id, isHr, rec.key) ? rec.fixed[3] : r[4];
    };
    const cleanRowOpen = (rows, idx, isHr) => {
      const r = rows[idx];
      if (!r) return NaN;
      const aInfo = getBaseAnomalyInfo(isHr);
      const rec = aInfo && aInfo.byIdx ? aInfo.byIdx.get(idx) : null;
      return rec && isBaseAnomalyFixed(activeSymbol.id, isHr, rec.key) ? rec.fixed[0] : r[1];
    };
    if (isHourly(timeframe) && HOURLY.length > 0 && (DAILY.length === 0 || (isCoinbaseSymbol() && lastHourlyRestSyncMs > lastDailyRestSyncMs))) {
      const lh = HOURLY[HOURLY.length - 1];
      price = cleanRowClose(HOURLY, HOURLY.length - 1, true);
      const wlPrev = _getWlPrevClose ? _getWlPrevClose(activeSymbol.id) : NaN;
      const lhDate = new Date(lh[0] * 1000).toISOString().slice(0, 10);
      prevClose = getActiveDailyPrevClose(wlPrev, lhDate === utcTodayIso());
    } else if (DAILY.length > 0) {
      price = cleanRowClose(DAILY, DAILY.length - 1, false);
      prevClose = DAILY.length >= 2 ? cleanRowClose(DAILY, DAILY.length - 2, false) : cleanRowOpen(DAILY, DAILY.length - 1, false);
    } else if (REAL_N > 0) {
      price = DATA[REAL_N - 1][4];
      prevClose = timeframe === "1D"
        ? (REAL_N >= 2 ? DATA[REAL_N - 2][4] : DATA[0][1])
        : (_getWlPrevClose ? _getWlPrevClose(activeSymbol.id) : NaN);
    }

    if (!Number.isFinite(price) || price <= 0) {
      resetTitle();
      return;
    }
    publishActiveQuote(price, prevClose, { src: "daily", force });
  }

  function refreshTitle(force = false) {
    refreshActiveQuoteFromBars(force);
  }

  function rebuildTimeframe() {
    if (batchRebuildTimer) { clearTimeout(batchRebuildTimer); batchRebuildTimer = null; }
    indicatorsDirty = false;
    const prevN = N;
    const prevFirstTs = prevN > 0 ? DATA[0][8] : null;
    const wasPinnedRight = prevN > 0 && viewEnd >= prevN - 0.5;

    setActiveData(timeframe);
    if (projPop && !projPop.hidden) syncProjUi(false);
    MIN_BARS = Math.max(1, Math.min(TF_META[timeframe].minBars, N || 1));
    recomputeMas();
    recomputeVolMa();
    recomputeMacd();
    recomputeSignals();
    if (timeframe === "1D" && signalMode !== "off") syncButtons();

    if (N === 0) {
      hoverIdx = null;
      scheduleDraw();
      return;
    }

    if (prevN === 0) {
      const target = pendingZoomSpan || preferredBarsFor(timeframe);
      showLastBars(target);
      if (
        N >= target ||
        (isHourly(timeframe)
          ? (hourlyExhausted || (hourlyEarliestTs !== null && hourlyEarliestTs <= hourlyEarliestBound()))
          : dailyFullyLoaded)
      ) {
        pendingZoomSpan = null;
      }
      if (pendingFocusNote && typeof focusPendingNote === "function") focusPendingNote();
      if (pendingFocusTrade && typeof focusPendingTrade === "function") focusPendingTrade();
      return;
    }

    let prepended = 0;
    if (prevFirstTs !== null) {
      const idx = findTsIndex(prevFirstTs);
      prepended = DATA[idx][8] >= prevFirstTs ? idx : N;
    }
    const appended = N - prevN - prepended;

    if (pendingZoomSpan !== null) {
      const targetSpan = Math.min(maxViewSpan(), pendingZoomSpan);
      if (wasPinnedRight) {
        const count = Math.max(MIN_BARS, Math.min(N, pendingZoomSpan));
        viewStart = Math.max(0, N - count);
        viewEnd = N + Math.max(0.5, count * 0.015);
      } else {
        const shiftedEnd = viewEnd + prepended + Math.max(0, appended);
        [viewStart, viewEnd] = clampView(shiftedEnd - targetSpan, shiftedEnd);
      }
      if (
        N >= pendingZoomSpan ||
        (isHourly(timeframe)
          ? (hourlyExhausted || (hourlyEarliestTs !== null && hourlyEarliestTs <= hourlyEarliestBound()))
          : dailyFullyLoaded)
      ) {
        pendingZoomSpan = null;
      }
    } else {
      if (prepended !== 0) {
        viewStart += prepended;
        viewEnd += prepended;
        if (isDragging) {
          dragOrigStart += prepended;
          dragOrigEnd += prepended;
        }
        if (hoverIdx !== null) hoverIdx += prepended;
        if (openCandleIdx !== null) openCandleIdx += prepended;
      }
      if (appended > 0 && wasPinnedRight) {
        viewStart += appended;
        viewEnd += appended;
      }
      [viewStart, viewEnd] = clampView(viewStart, viewEnd);
    }

    if (hoverIdx !== null && hoverIdx >= N) hoverIdx = N - 1;
    if (openCandleIdx !== null && (openCandleIdx < 0 || openCandleIdx >= N) && typeof hideCandlePop === "function") hideCandlePop();
    if (pendingFocusNote && typeof focusPendingNote === "function") focusPendingNote();
    if (pendingFocusTrade && typeof focusPendingTrade === "function") focusPendingTrade();
    if (activeReviewTradeId && typeof syncActiveTradePopLive === "function") syncActiveTradePopLive();
    if (typeof renderAndroidOverviewStats === "function" && typeof isAndroidApp === "function" && isAndroidApp()) {
      const ovEl = document.getElementById("tv-ov-view");
      if (ovEl && !ovEl.hidden) renderAndroidOverviewStats();
    }
    scheduleDraw();
  }

  function ensureDailyIndex() {
    if (!activeState || !activeState.dailyIndexDirty) return;
    dailyIndex.clear();
    for (let i = 0; i < DAILY.length; i++) dailyIndex.set(DAILY[i][0], i);
    activeState.dailyIndexDirty = false;
  }

  function ensureHourlyIndex() {
    if (!activeState || !activeState.hourlyIndexDirty) return;
    hourlyIndex.clear();
    for (let i = 0; i < HOURLY.length; i++) hourlyIndex.set(HOURLY[i][0], i);
    activeState.hourlyIndexDirty = false;
  }

  function dedupSortedByKey(rows, cmp) {
    if (rows.length <= 1) return rows.slice();
    const sorted = rows.slice().sort(cmp);
    const out = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i][0] === out[out.length - 1][0]) out[out.length - 1] = sorted[i];
      else out.push(sorted[i]);
    }
    return out;
  }

  function replaceDailyCandles(newRows, rebuild = true, persist = true) {
    if (!Array.isArray(newRows) || !newRows.length) return 0;
    const cmp = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    DAILY = dedupSortedByKey(newRows, cmp);
    if (activeState) {
      activeState.daily = DAILY;
      activeState.dailyIndexDirty = true;
      activeState.dailyAnomCache = null;
      activeState.dailyVer++;
      if (persist && supportsCandleCache(activeSymbol)) scheduleIdbSave("daily", activeSymbol.id);
    }
    if (!isHourly(timeframe)) {
      if (rebuild) rebuildTimeframe();
      else scheduleBatchedRebuild();
    } else if (isDivAdjustActive() && HOURLY.length > 0 && activeState) {
      const prevTblVer = activeState.divTable ? activeState.divTable.ver : 0;
      const nextTbl = getDivFactorTable();
      if (nextTbl && nextTbl.ver !== prevTblVer) {
        if (rebuild) rebuildTimeframe();
        else scheduleBatchedRebuild();
      }
    }
    return DAILY.length;
  }

  function replaceHourlyCandles(newRows, rebuild = true, persist = true) {
    if (!Array.isArray(newRows) || !newRows.length) return 0;
    const cmp = (a, b) => a[0] - b[0];
    HOURLY = dedupSortedByKey(newRows, cmp);
    if (activeState) {
      activeState.hourly = HOURLY;
      activeState.hourlyIndexDirty = true;
      activeState.hourlyAnomCache = null;
      activeState.hourlyVer++;
      if (persist && supportsCandleCache(activeSymbol)) scheduleIdbSave("hourly", activeSymbol.id);
    }
    if (isHourly(timeframe)) {
      if (rebuild) rebuildTimeframe();
      else scheduleBatchedRebuild();
    }
    return HOURLY.length;
  }

  function upsertDailyCandles(newRows, rebuild = true, persist = true, preferExisting = false) {
    if (!newRows.length) return 0;
    const cmp = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    let added = 0;
    if (DAILY.length === 0) {
      DAILY = dedupSortedByKey(newRows, cmp);
      if (activeState) { activeState.daily = DAILY; activeState.dailyIndexDirty = true; }
      added = DAILY.length;
    } else {
      let minK = newRows[0][0], maxK = newRows[0][0];
      for (let i = 1; i < newRows.length; i++) {
        const k = newRows[i][0];
        if (k < minK) minK = k;
        if (k > maxK) maxK = k;
      }
      if (maxK < DAILY[0][0]) {
        const prep = dedupSortedByKey(newRows, cmp);
        DAILY = prep.concat(DAILY);
        if (activeState) { activeState.daily = DAILY; activeState.dailyIndexDirty = true; }
        added = prep.length;
      } else if (minK > DAILY[DAILY.length - 1][0]) {
        const app = dedupSortedByKey(newRows, cmp);
        const startI = DAILY.length;
        for (let i = 0; i < app.length; i++) {
          DAILY.push(app[i]);
          if (activeState && !activeState.dailyIndexDirty) dailyIndex.set(app[i][0], startI + i);
        }
        added = app.length;
      } else {
        ensureDailyIndex();
        let needsSort = false;
        for (const row of newRows) {
          const idx = dailyIndex.get(row[0]);
          if (idx !== undefined) {
            if (!preferExisting) DAILY[idx] = row;
          } else {
            if (DAILY.length > 0 && row[0] < DAILY[DAILY.length - 1][0]) needsSort = true;
            dailyIndex.set(row[0], DAILY.length);
            DAILY.push(row);
            added++;
          }
        }
        if (needsSort) {
          DAILY.sort(cmp);
          if (activeState) activeState.dailyIndexDirty = true;
        }
      }
    }

    if (activeState) {
      activeState.daily = DAILY;
      activeState.dailyVer++;
      if (persist && supportsCandleCache(activeSymbol)) scheduleIdbSave("daily", activeSymbol.id);
    }
    if (!isHourly(timeframe)) {
      if (rebuild) rebuildTimeframe();
      else scheduleBatchedRebuild();
    } else if (isDivAdjustActive() && HOURLY.length > 0 && activeState) {
      const prevTblVer = activeState.divTable ? activeState.divTable.ver : 0;
      const nextTbl = getDivFactorTable();
      if (nextTbl && nextTbl.ver !== prevTblVer) {
        if (rebuild) rebuildTimeframe();
        else scheduleBatchedRebuild();
      }
    }
    return added;
  }

  function upsertHourlyCandles(newRows, rebuild = true, persist = true, preferExisting = false) {
    if (!newRows.length) {
      if (isHourly(timeframe) && rebuild) scheduleDraw();
      return 0;
    }
    const cmp = (a, b) => a[0] - b[0];
    let added = 0;
    if (HOURLY.length === 0) {
      HOURLY = dedupSortedByKey(newRows, cmp);
      if (activeState) { activeState.hourly = HOURLY; activeState.hourlyIndexDirty = true; }
      added = HOURLY.length;
    } else {
      let minK = newRows[0][0], maxK = newRows[0][0];
      for (let i = 1; i < newRows.length; i++) {
        const k = newRows[i][0];
        if (k < minK) minK = k;
        if (k > maxK) maxK = k;
      }
      if (maxK < HOURLY[0][0]) {
        const prep = dedupSortedByKey(newRows, cmp);
        HOURLY = prep.concat(HOURLY);
        if (activeState) { activeState.hourly = HOURLY; activeState.hourlyIndexDirty = true; }
        added = prep.length;
      } else if (minK > HOURLY[HOURLY.length - 1][0]) {
        const app = dedupSortedByKey(newRows, cmp);
        const startI = HOURLY.length;
        for (let i = 0; i < app.length; i++) {
          HOURLY.push(app[i]);
          if (activeState && !activeState.hourlyIndexDirty) hourlyIndex.set(app[i][0], startI + i);
        }
        added = app.length;
      } else {
        ensureHourlyIndex();
        let needsSort = false;
        for (const row of newRows) {
          const idx = hourlyIndex.get(row[0]);
          if (idx !== undefined) {
            if (!preferExisting) HOURLY[idx] = row;
          } else {
            if (HOURLY.length > 0 && row[0] < HOURLY[HOURLY.length - 1][0]) needsSort = true;
            hourlyIndex.set(row[0], HOURLY.length);
            HOURLY.push(row);
            added++;
          }
        }
        if (needsSort) {
          HOURLY.sort(cmp);
          if (activeState) activeState.hourlyIndexDirty = true;
        }
      }
    }

    if (activeState) {
      activeState.hourly = HOURLY;
      activeState.hourlyVer++;
      if (persist && supportsCandleCache(activeSymbol)) scheduleIdbSave("hourly", activeSymbol.id);
    }
    if (isHourly(timeframe)) {
      if (rebuild) rebuildTimeframe();
      else scheduleBatchedRebuild();
    }
    return added;
  }
