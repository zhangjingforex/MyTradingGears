  // --- Tencent Finance (gtimg.cn) provider for China A/B/STAR/ChiNext/BSE stocks, ETFs & indices ---
  function isCnMarketHours() {
    const nowCst = new Date(Date.now() + 8 * 3600 * 1000);
    const wd = nowCst.getUTCDay();
    if (wd === 0 || wd === 6) return false;
    const mins = nowCst.getUTCHours() * 60 + nowCst.getUTCMinutes();
    return (mins >= 9 * 60 + 15 && mins <= 11 * 60 + 35) || (mins >= 12 * 60 + 55 && mins <= 15 * 60 + 5);
  }

  function parseQqQuoteMap(text) {
    const out = new Map();
    if (!text) return out;
    const lines = String(text).split(";");
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].trim();
      if (!ln.startsWith("v_")) continue;
      const eq = ln.indexOf("=");
      if (eq < 3) continue;
      const key = ln.slice(2, eq).trim().toLowerCase();
      const body = ln.slice(eq + 1).trim().replace(/^"|"$/g, "");
      const p = body.split("~");
      if (p.length < 35) continue;
      const px = Number(p[3]);
      if (!Number.isFinite(px) || px <= 0) continue;
      const pc = Number(p[4]);
      const open = Number(p[5]);
      const vol = Number(p[6]);
      const chgPctRaw = Number(p[32]);
      const chgPct = Number.isFinite(chgPctRaw)
        ? chgPctRaw
        : (Number.isFinite(pc) && pc > 0 ? ((px - pc) / pc) * 100 : NaN);
      const high = Number(p[33]);
      const low = Number(p[34]);
      const tRaw = String(p[30] || "").replace(/\D/g, "");
      let rawDate = "";
      let when = "";
      let tsMs = NaN;
      if (tRaw.length >= 14) {
        const y = Number(tRaw.slice(0, 4)), mo = Number(tRaw.slice(4, 6)), d = Number(tRaw.slice(6, 8));
        const H = Number(tRaw.slice(8, 10)), M = Number(tRaw.slice(10, 12)), S = Number(tRaw.slice(12, 14));
        rawDate = `${tRaw.slice(0, 4)}-${tRaw.slice(4, 6)}-${tRaw.slice(6, 8)}`;
        when = `${rawDate} ${tRaw.slice(8, 10)}:${tRaw.slice(10, 12)}:${tRaw.slice(12, 14)} CST`;
        tsMs = Date.UTC(y, mo - 1, d, H, M, S) - 8 * 3600 * 1000;
      }
      out.set(key, {
        px,
        pc: Number.isFinite(pc) && pc > 0 ? pc : NaN,
        open: Number.isFinite(open) && open > 0 ? open : NaN,
        high: Number.isFinite(high) && high > 0 ? high : NaN,
        low: Number.isFinite(low) && low > 0 ? low : NaN,
        vol: Number.isFinite(vol) && vol >= 0 ? vol : NaN,
        chgPct,
        rawDate,
        when,
        tsMs,
      });
    }
    return out;
  }

  async function fetchQqDailyChunk(qqSym, endDateIso, volMult = 100, signal = undefined) {
    const startPart = endDateIso ? QQ_DAILY_EARLIEST : "";
    const endPart = endDateIso || "";
    const url = `${QQ_DAILY_API}?param=${encodeURIComponent(qqSym)},day,${startPart},${endPart},640,qfq`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const resp = await fetchWithTimeout(url, { signal, cache: endDateIso ? "default" : "no-store" }, 25000);
      if (resp.ok) {
        const j = await resp.json();
        const sd = j && j.data && typeof j.data === "object" ? j.data[qqSym] : null;
        const arr = sd && typeof sd === "object" ? (sd.qfqday || sd.day || []) : [];
        const rows = [];
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (!Array.isArray(b) || b.length < 5) continue;
          const dk = String(b[0] || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
          // Tencent kline order: [date, open, close, high, low, volume]
          const o = Number(b[1]), c = Number(b[2]), h = Number(b[3]), l = Number(b[4]);
          const v = Number(b[5]);
          if (!Number.isFinite(c) || c <= 0) continue;
          const op = Number.isFinite(o) && o > 0 ? o : c;
          const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
          const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
          const vol = Number.isFinite(v) && v >= 0 ? v * volMult : 0;
          rows.push([dk, op, hi, lo, c, vol]);
        }
        return rows;
      }
      if ((resp.status !== 429 && resp.status < 500) || attempt === 3) throw new Error(`HTTP ${resp.status}`);
      await sleep(400 * attempt);
    }
    return [];
  }

  async function ensureQqDaily(symId) {
    const sym = activeSymbol;
    const qqSym = sym.qqSym;
    const volMult = typeof sym.volMult === "number" ? sym.volMult : 100;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";
    dailyProgress = `Loading ${sym.label} history from Tencent\u2026`;
    scheduleDraw();

    try {
      await hydrateDailyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      let isDelta = DAILY.length > 0 && dailyFullyLoaded;
      if (isDelta) {
        dailyProgress = "";
        scheduleDraw();
      }
      const startedMs = Date.now();
      const firstRows = await fetchQqDailyChunk(qqSym, "", volMult, controller.signal);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;

      if (!firstRows.length && DAILY.length === 0) {
        dailyProgress = "";
        dailyError = `No daily data returned for ${sym.label}.`;
        if (liveEnabled) setLiveStatus("offline", "Unavailable", dailyError);
        scheduleDraw();
        return;
      }

      // Detect qfq forward-adjustment shift (e.g. ex-dividend) against the LATEST overlapping cached date.
      if (firstRows.length >= 2 && DAILY.length >= 2) {
        const cachedByD = new Map();
        for (let k = Math.max(0, DAILY.length - 700); k < DAILY.length; k++) cachedByD.set(DAILY[k][0], DAILY[k][4]);
        let refNew = null, refOld = null;
        for (let k = firstRows.length - 2; k >= 0; k--) {
          const prevC = cachedByD.get(firstRows[k][0]);
          if (prevC !== undefined && prevC > 0) { refNew = firstRows[k][4]; refOld = prevC; break; }
        }
        if (refNew !== null && refOld !== null && Math.abs(refNew - refOld) / refOld > 0.001) {
          DAILY.length = 0;
          activeState.dailyIndexDirty = true;
          bumpGranularityVer(false, false);
          isDelta = false;
        }
      }
      const contiguousCached = !isDelta && DAILY.length > 0 && firstRows.length > 0 && DAILY[DAILY.length - 1][0] >= firstRows[0][0];

      if (firstRows.length) upsertDailyCandles(firstRows, true, true);
      lastDailyRestSyncMs = startedMs;
      lastSyncTime = formatLocalClock(new Date());
      pendingZoomSpan = null;
      refreshTitle(true);

      if (!isDelta && (firstRows.length >= 600 || contiguousCached)) {
        let earliest = contiguousCached && DAILY[0][0] < firstRows[0][0] ? DAILY[0][0] : firstRows[0][0];
        for (let step = 0; step < 40; step++) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
          const endIso = addDaysIso(earliest, -1);
          if (endIso < QQ_DAILY_EARLIEST) break;
          dailyProgress = `Loading ${sym.label} history (before ${earliest})\u2026`;
          scheduleDraw();
          const older = await fetchQqDailyChunk(qqSym, endIso, volMult, controller.signal);
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
          if (!older.length || older[0][0] >= earliest) break;
          earliest = older[0][0];
          upsertDailyCandles(older, false, false);
          if (older.length < 600) break;
        }
      }

      dailyFullyLoaded = true;
      dailyProgress = "";
      scheduleIdbSave("daily", symId, 300);
      refreshTitle(true);
      scheduleDraw();
      if (typeof ensureAltVolumeForActive === "function") {
        ensureAltVolumeForActive(symId, false);
      }
      if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
        syncQqQuote(false);
        scheduleIdleHourlyPrefetch();
      }
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${sym.label} from Tencent \u2014 check network.`;
        if (liveEnabled && !isReplayBusy()) setLiveStatus("offline", "Offline", `Unable to load ${sym.label} \u00b7 Check network`);
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  async function ensureQqHourly(targetStartTs) {
    const sym = activeSymbol;
    const symId = sym.id;
    if (hourlyExhausted || hourlyAbort) return;
    if (hourlyEarliestTs !== null && hourlyEarliestTs <= targetStartTs) return;
    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = targetStartTs;
    hourlyError = "";
    hourlyProgress = `Loading ${sym.label} hourly bars\u2026`;
    scheduleDraw();
    try {
      await hydrateHourlyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      const volMult = typeof sym.volMult === "number" ? sym.volMult : 100;
      const url = `${QQ_HOURLY_API}?param=${encodeURIComponent(sym.qqSym)},m60,,1000`;
      const resp = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const j = await resp.json();
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      const sd = j && j.data && typeof j.data === "object" ? j.data[sym.qqSym] : null;
      const arr = sd && typeof sd === "object" ? (sd.m60 || []) : [];
      const rows = [];
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (!Array.isArray(b) || b.length < 5) continue;
        const tsStr = String(b[0] || "").replace(/\D/g, "");
        if (tsStr.length < 12) continue;
        const y = Number(tsStr.slice(0, 4)), mo = Number(tsStr.slice(4, 6)), d = Number(tsStr.slice(6, 8));
        const H = Number(tsStr.slice(8, 10)), M = Number(tsStr.slice(10, 12));
        // Convert CST (UTC+8) bar-end to UTC bar-open rounded to whole hour (matches 1H bucketing).
        const ts = Math.round((Date.UTC(y, mo - 1, d, H, M) / 1000 - 9 * 3600) / HOUR_SEC) * HOUR_SEC;
        const o = Number(b[1]), c = Number(b[2]), h = Number(b[3]), l = Number(b[4]);
        const v = Number(b[5]);
        if (!Number.isFinite(c) || c <= 0) continue;
        const op = Number.isFinite(o) && o > 0 ? o : c;
        const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
        const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
        const vol = Number.isFinite(v) && v >= 0 ? v * volMult : 0;
        rows.push([ts, op, hi, lo, c, vol]);
      }
      rows.sort((a, b) => a[0] - b[0]);
      if (rows.length) {
        hourlyEarliestTs = hourlyEarliestTs === null ? rows[0][0] : Math.min(hourlyEarliestTs, rows[0][0]);
        hourlyLatestTs = hourlyLatestTs === null ? rows[rows.length - 1][0] : Math.max(hourlyLatestTs, rows[rows.length - 1][0]);
        lastHourlyRestSyncMs = Date.now();
        upsertHourlyCandles(rows, true, true);
        scheduleIdbSave("hourly", symId, 300);
      } else if (HOURLY.length === 0) {
        hourlyError = `No hourly bars available for ${sym.label}.`;
      }
      hourlyExhausted = true;
      hourlyProgress = "";
      if (isHourly(timeframe) && N > 0) refreshTitle(true);
      scheduleDraw();
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      hourlyProgress = "";
      if (HOURLY.length === 0) hourlyError = `Unable to load ${sym.label} hourly bars.`;
      scheduleDraw();
    } finally {
      if (hourlyAbort === controller) { hourlyAbort = null; hourlyTargetStart = null; }
    }
  }

  function applyActiveQqQuote(parsed, symId) {
    if (isReplayBusy()) return false;
    if (!parsed || !activeSymbol || activeSymbol.id !== symId) return false;
    const { px: last, pc, open: qOpen, high: qHigh, low: qLow, vol: qVolRaw, chgPct, rawDate, when, tsMs } = parsed;
    if (Number.isFinite(tsMs) && lastCnbcQuoteTsMs > 0 && tsMs < lastCnbcQuoteTsMs - 500) return false;
    if (Number.isFinite(tsMs) && tsMs > lastCnbcQuoteTsMs) lastCnbcQuoteTsMs = tsMs;
    const volMult = typeof activeSymbol.volMult === "number" ? activeSymbol.volMult : 100;
    const qVol = Number.isFinite(qVolRaw) ? qVolRaw * volMult : NaN;
    const status = isCnMarketHours() ? "REG_MKT" : "CLOSED";

    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate) && DAILY.length > 0) {
      const lastDaily = DAILY[DAILY.length - 1];
      if (rawDate === lastDaily[0]) {
        const prevO = lastDaily[1], prevH = lastDaily[2], prevL = lastDaily[3], prevC = lastDaily[4], prevV = lastDaily[5];
        if (Number.isFinite(qOpen)) lastDaily[1] = qOpen;
        lastDaily[2] = Number.isFinite(qHigh) ? Math.max(qHigh, last, lastDaily[2]) : Math.max(lastDaily[2], last);
        lastDaily[3] = Number.isFinite(qLow) ? Math.min(qLow, last, lastDaily[3]) : Math.min(lastDaily[3], last);
        lastDaily[4] = last;
        if (Number.isFinite(qVol) && qVol >= lastDaily[5]) lastDaily[5] = qVol;
        if (lastDaily[1] !== prevO || lastDaily[2] !== prevH || lastDaily[3] !== prevL || lastDaily[4] !== prevC || lastDaily[5] !== prevV) {
          if (reconcileLiveTailAnomaly(false)) {
            // Rebuilt cleanly with anomaly detection & repair
          } else if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(rawDate, timeframe)) {
            const bar = DATA[REAL_N - 1];
            if (timeframe === "1D") {
              bar[1] = lastDaily[1]; bar[2] = lastDaily[2]; bar[3] = lastDaily[3]; bar[4] = lastDaily[4]; bar[5] = lastDaily[5];
            } else {
              bar[2] = Math.max(bar[2], lastDaily[2]);
              bar[3] = Math.min(bar[3], lastDaily[3]);
              bar[4] = lastDaily[4];
              bar[5] += Math.max(0, lastDaily[5] - prevV);
            }
            bumpGranularityVer(false, true);
            if (bar[5] > 0 && !activeDataHasVol) {
              activeDataHasVol = true;
              rebuildTimeframe();
            } else {
              patchTailIndicators(last);
            }
          } else if (!isHourly(timeframe)) {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          } else {
            bumpGranularityVer(false, false);
          }
        }
      } else if (rawDate > lastDaily[0] && (status === "REG_MKT" || Number.isFinite(qOpen))) {
        const o = Number.isFinite(qOpen) ? qOpen : last;
        const h = Math.max(o, last, Number.isFinite(qHigh) ? qHigh : last);
        const l = Math.min(o, last, Number.isFinite(qLow) ? qLow : last);
        upsertDailyCandles([[rawDate, o, h, l, last, Number.isFinite(qVol) ? qVol : 0]]);
      }
    }

    if (isHourly(timeframe) && HOURLY.length > 0 && status === "REG_MKT") {
      const lh = HOURLY[HOURLY.length - 1];
      const curH = nowHourTs();
      if (curH === lh[0] && last !== lh[4]) {
        lh[2] = Math.max(lh[2], last);
        lh[3] = Math.min(lh[3], last);
        lh[4] = last;
        const tfSec = TF_META[timeframe].hours * HOUR_SEC;
        const bTs = lh[0] - (lh[0] % tfSec);
        if (reconcileLiveTailAnomaly(true)) {
          // Rebuilt cleanly with anomaly detection & repair
        } else if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
          const bar = DATA[REAL_N - 1];
          bar[2] = Math.max(bar[2], last);
          bar[3] = Math.min(bar[3], last);
          bar[4] = last;
          bumpGranularityVer(true, true);
          patchTailIndicators(last);
        } else {
          bumpGranularityVer(true, false);
          rebuildTimeframe();
        }
      } else if (curH > lh[0] && curH - lh[0] <= 2 * HOUR_SEC) {
        hourlyLatestTs = Math.max(hourlyLatestTs || 0, curH);
        upsertHourlyCandles([[curH, last, last, last, last, 0]], true, false);
      }
    }

    lastSyncTime = formatLocalClock(new Date());
    const prevClose = Number.isFinite(pc) ? pc : getActiveDailyPrevClose();
    publishActiveQuote(last, prevClose, { pctOverride: chgPct, ext: null, status, src: "api", force: true });
    if (_checkAlerts) _checkAlerts(symId, last);
    const labelWhen = when || lastSyncTime;
    if (status === "REG_MKT") {
      setLiveStatus("live", "Live", `Tencent real-time quote (${labelWhen}) \u00b7 polls every ${CNBC_POLL_REG_MS / 1000}s \u00b7 Click to pause`);
    } else {
      setLiveStatus("paused", "Closed", `Market closed \u00b7 Last ${labelWhen} \u00b7 Tencent quote \u00b7 Click to pause`);
    }
    scheduleCnbcPoll(status === "REG_MKT" ? CNBC_POLL_REG_MS : CNBC_POLL_IDLE_MS);
    return true;
  }

  async function syncQqQuote(showSyncing = false) {
    if (!liveEnabled || !isQqSymbol() || syncAbort) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    const controller = new AbortController();
    syncAbort = controller;
    if (showSyncing) {
      setLiveStatus("syncing", "Syncing", `Fetching latest ${sym.label} quote from Tencent...`);
    }
    try {
      const resp = await fetch(`${QQ_QUOTE_API}${encodeURIComponent(sym.qqSym)}`, { signal: controller.signal, cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      cnbcQuoteBackoff = 0;
      const text = await resp.text();
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const parsed = parseQqQuoteMap(text).get(sym.qqSym.toLowerCase());
      if (!parsed) {
        scheduleCnbcPoll(CNBC_POLL_IDLE_MS);
        return false;
      }
      return applyActiveQqQuote(parsed, symId);
    } catch (_) {
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const last = lastSyncTime || "cache";
      cnbcQuoteBackoff = Math.min(4, cnbcQuoteBackoff + 1);
      const retryMs = Math.min(CNBC_POLL_IDLE_MS, 2000 * Math.pow(2, cnbcQuoteBackoff - 1));
      setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `Tencent quote error \u00b7 Last ${last} \u00b7 Click to pause`);
      scheduleCnbcPoll(retryMs);
      return false;
    } finally {
      if (syncAbort === controller) syncAbort = null;
    }
  }
