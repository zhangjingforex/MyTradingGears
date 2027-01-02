  // --- Correlation Chart (any two symbols: rolling Pearson r, normalized overlay, scatter + OLS) ---
  const corrBtn = document.getElementById("corr-btn");
  const corrModal = document.getElementById("corr-modal");
  const corrCloseBtn = document.getElementById("corr-close");
  const corrExportBtn = document.getElementById("corr-export");
  const corrSymABtn = document.getElementById("corr-sym-a");
  const corrSymALbl = document.getElementById("corr-sym-a-lbl");
  const corrSymBBtn = document.getElementById("corr-sym-b");
  const corrSymBLbl = document.getElementById("corr-sym-b-lbl");
  const corrSwapBtn = document.getElementById("corr-swap");
  const corrBadgeEl = document.getElementById("corr-badge");
  const corrTfSeg = document.getElementById("corr-tf-seg");
  const corrModeSeg = document.getElementById("corr-mode-seg");
  const corrRngSeg = document.getElementById("corr-rng-seg");
  const corrWinIn = document.getElementById("corr-win-in");
  const corrMetaEl = document.getElementById("corr-meta");
  const corrOverlayEl = document.getElementById("corr-overlay");
  const corrRollCanvas = document.getElementById("corr-roll-canvas");
  const corrNormCanvas = document.getElementById("corr-norm-canvas");
  const corrScatCanvas = document.getElementById("corr-scat-canvas");
  const corrRollRo = document.getElementById("corr-roll-ro");
  const corrNormRo = document.getElementById("corr-norm-ro");
  const corrScatRo = document.getElementById("corr-scat-ro");
  const corrPickPop = document.getElementById("corr-pick-pop");
  const corrPickSearch = document.getElementById("corr-pick-search");
  const corrPickList = document.getElementById("corr-pick-list");

  const corrSt = {
    rollK: document.getElementById("corr-st-roll-k"),
    rollV: document.getElementById("corr-st-roll-v"),
    rollS: document.getElementById("corr-st-roll-s"),
    allV: document.getElementById("corr-st-all-v"),
    allS: document.getElementById("corr-st-all-s"),
    r2V: document.getElementById("corr-st-r2-v"),
    r2S: document.getElementById("corr-st-r2-s"),
    betaK: document.getElementById("corr-st-beta-k"),
    betaV: document.getElementById("corr-st-beta-v"),
    betaS: document.getElementById("corr-st-beta-s"),
    rngV: document.getElementById("corr-st-rng-v"),
    rngS: document.getElementById("corr-st-rng-s"),
    agrK: document.getElementById("corr-st-agr-k"),
    agrV: document.getElementById("corr-st-agr-v"),
    agrS: document.getElementById("corr-st-agr-s"),
  };

  const CORR_CACHE_MAX = 12;
  const corrDailyCache = new Map();
  let corrRafId = 0;
  let corrStatsDirty = true;
  let corrSymA = null;
  let corrSymB = null;
  let corrRawA = [];
  let corrRawB = [];
  let corrTf = "1D";
  let corrWin = 60;
  let corrMode = "returns"; // "returns" | "price"
  let corrRange = "1Y";     // "3M" | "6M" | "1Y" | "2Y" | "5Y" | "ALL" | "CUSTOM"
  let corrLoadGen = 0;
  let corrSeries = null;    // { keys, closeA, closeB, retA, retB, valA, valB, rollR }
  let corrViewStart = 0;
  let corrViewEnd = 0;
  let corrHoverIdx = -1;
  let corrDrag = null;
  let corrPickSide = null;  // "a" | "b" | null
  let corrLastStats = null;
  let corrScatPts = [];     // [{ idx, px, py }] for bidirectional scatter hover

  function corrTierInfo(r) {
    if (!Number.isFinite(r)) return null;
    const mk = (lbl, sh, fl, cls) => ({ label: t(lbl), short: t(sh), full: t(fl), cls });
    if (Math.abs(r) < 1e-9) return mk("Neutral (0.00)", "Neutral", "Neutral (0.00)", "");
    if (r >= 0.70) return mk("Strong Positive", "Strong Positive", "Strong Positive", "strong-pos");
    if (r >= 0.30) return mk("Medium Positive", "Medium Positive", "Medium Positive", "med-pos");
    if (r > 0)     return mk("Weak Positive",   "Weak Positive",   "Weak Positive",   "weak-pos");
    if (r > -0.30) return mk("Weak Negative",   "Weak Negative",   "Weak Negative",   "weak-neg");
    if (r > -0.70) return mk("Medium Negative", "Medium Negative", "Medium Negative", "med-neg");
    return mk("Strong Negative", "Strong Negative", "Strong Negative", "strong-neg");
  }

  function corrStrengthLabel(r) {
    const info = corrTierInfo(r);
    return info ? info.short : t("Insufficient data");
  }

  function corrValClass(r) {
    if (!Number.isFinite(r)) return "";
    if (r >= 0.25) return "pos";
    if (r <= -0.25) return "neg";
    return "";
  }

  function fmtCorrSigned(v, dec = 2) {
    if (!Number.isFinite(v)) return "\u2014";
    return (v > 0 ? "+" : "") + v.toFixed(dec);
  }

  function corrPearsonOls(xs, ys, startIdx, endIdx) {
    const px = [], py = [];
    for (let i = startIdx; i < endIdx; i++) {
      const x = xs[i], y = ys[i];
      if (Number.isFinite(x) && Number.isFinite(y)) { px.push(x); py.push(y); }
    }
    const n = px.length;
    if (n < 3) return { n, r: NaN, r2: NaN, beta: NaN, alpha: NaN };
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += px[i]; my += py[i]; }
    mx /= n; my /= n;
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const dx = px[i] - mx, dy = py[i] - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    const denom = Math.sqrt(sxx) * Math.sqrt(syy);
    const r = denom > 1e-18 ? Math.max(-1, Math.min(1, sxy / denom)) : NaN;
    const r2 = Number.isFinite(r) ? r * r : NaN;
    const beta = sxx > 1e-18 ? sxy / sxx : NaN;
    const alpha = Number.isFinite(beta) ? my - beta * mx : NaN;
    return { n, r, r2, beta, alpha };
  }

  async function loadCachedDivInfoForSymbol(sym) {
    if (!adjDiv || !sym || !needsDivAdjust(sym)) return null;
    const st = (activeSymbol && sym.id === activeSymbol.id) ? activeState : symbolCache.get(sym.id);
    if (st && Array.isArray(st.dividends)) {
      return st.dividends.length ? { dividends: st.dividends, tz: st.divTz || exchangeTzFor(sym) } : null;
    }
    try {
      const rec = await idbGetDivRecord(sym.id);
      if (rec && Array.isArray(rec.dividends) && rec.dividends.length) {
        const norm = typeof normalizeDividends === "function" ? normalizeDividends(rec.dividends) : rec.dividends;
        if (norm.length) return { dividends: norm, tz: typeof rec.tz === "string" && rec.tz ? rec.tz : exchangeTzFor(sym) };
      }
    } catch (_) {}
    return null;
  }

  function corrApplyCleanDailyRows(sym, rawRows, extraAltFixes = null, metaOut = null, preloadedDivInfo = null) {
    if (!sym || !Array.isArray(rawRows) || !rawRows.length) return [];
    const wantAnom = Boolean(anomalyFixEnabled);
    const cachedSt = symbolCache.get(sym.id);
    let altFixes = null;
    if (extraAltFixes && extraAltFixes.size) {
      altFixes = extraAltFixes;
    }
    if (cachedSt && cachedSt.dailyAltFixes && cachedSt.dailyAltFixes.size) {
      if (!altFixes) altFixes = cachedSt.dailyAltFixes;
      else {
        const merged = new Map(altFixes);
        for (const [k, v] of cachedSt.dailyAltFixes) merged.set(k, v);
        altFixes = merged;
      }
    }
    const allowBg = Boolean(activeSymbol && sym.id === activeSymbol.id);
    const anomInfo = (wantAnom || metaOut) ? detectBaseAnomalies(rawRows, sym, false, altFixes, allowBg) : null;
    const anomByIdx = anomInfo && anomInfo.byIdx && anomInfo.byIdx.size > 0 ? anomInfo.byIdx : null;
    if (metaOut && anomByIdx) {
      const staleRuns = new Set();
      let pointAnoms = 0;
      for (const rec of anomByIdx.values()) {
        if (rec.staleRun && rec.staleRun.runId) staleRuns.add(rec.staleRun.runId);
        else pointAnoms++;
      }
      metaOut.anomEvents = pointAnoms + staleRuns.size;
      metaOut.anomBars = anomByIdx.size;
      metaOut.staleRuns = staleRuns.size;
    }
    let facs = null;
    if (adjDiv && needsDivAdjust(sym)) {
      const targetSt = (activeSymbol && sym.id === activeSymbol.id) ? activeState : cachedSt;
      if (targetSt && targetSt.daily && targetSt.daily.length === rawRows.length && Array.isArray(targetSt.dividends) && targetSt.dividends.length) {
        const dt = getDivFactorTable(targetSt, sym);
        if (dt && dt.factors && dt.factors.length === rawRows.length) facs = dt.factors;
      } else if (preloadedDivInfo && Array.isArray(preloadedDivInfo.dividends) && preloadedDivInfo.dividends.length) {
        const dt = computeDivFactorTable(rawRows, sym, preloadedDivInfo.dividends, preloadedDivInfo.tz || "");
        if (dt && dt.factors && dt.factors.length === rawRows.length) facs = dt.factors;
      }
    }
    if (!wantAnom && !facs) return rawRows;
    if (!anomByIdx && !facs) return rawRows;
    const out = new Array(rawRows.length);
    for (let i = 0; i < rawRows.length; i++) {
      const r = rawRows[i];
      const rec = wantAnom && anomByIdx ? anomByIdx.get(i) : null;
      const useFix = rec && isBaseAnomalyFixed(sym.id, false, rec.key);
      const f = facs ? facs[i] : 1;
      if (useFix) {
        out[i] = [r[0], rec.fixed[0] * f, rec.fixed[1] * f, rec.fixed[2] * f, rec.fixed[3] * f, rec.fixed[4]];
      } else if (f !== 1) {
        out[i] = [r[0], r[1] * f, r[2] * f, r[3] * f, r[4] * f, r[5]];
      } else {
        out[i] = r;
      }
    }
    return out;
  }

  async function ensureCoinbaseStaleAltFixes(sym, rows, altFixesMap, forceRefresh, signal) {
    if (!sym || !isCoinbaseSymbol(sym) || !Array.isArray(rows) || rows.length < 5) return false;
    const staleRuns = findStaleFlatRuns(rows, false);
    if (!staleRuns.length) return false;
    const today = utcTodayIso();
    let changed = false;
    for (const run of staleRuns) {
      const loIdx = Math.max(0, run.start - 1);
      const hiIdx = Math.min(rows.length - 1, run.end + 1);
      let needAlt = forceRefresh;
      if (!needAlt) {
        for (let k = loIdx; k <= hiIdx; k++) {
          if (!altFixesMap.has(rows[k][0])) { needAlt = true; break; }
        }
      }
      if (!needAlt) continue;
      const alt = await fetchAltCryptoCandles(sym.id, DAY_SEC, tsFromDateIso(rows[loIdx][0]), tsFromDateIso(rows[hiIdx][0]), signal || null);
      if (alt && alt.rows && alt.rows.length) {
        const srcLabel = SPOT_SOURCE_LABEL[alt.source] || alt.source || "alt source";
        for (const ar of parseDailyPayload(alt.rows, today)) {
          altFixesMap.set(ar[0], [ar[1], ar[2], ar[3], ar[4], ar[5], srcLabel]);
          changed = true;
        }
      }
    }
    return changed;
  }

  function isDailyCacheRecordFresh(rec, maxAgeMs = 12 * 3600 * 1000) {
    if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return false;
    const age = Date.now() - (Number(rec.savedMs) || 0);
    if (age >= 0 && age <= maxAgeMs) return true;
    return false;
  }

  async function fetchCorrDailyRows(sym, opts = null) {
    if (!sym) return [];
    const cfg = opts && typeof opts === "object" ? opts : {};
    const cacheOnly = Boolean(cfg.cacheOnly);
    const forceRefresh = Boolean(cfg.forceRefresh);
    const syncDividends = Boolean(cfg.syncDividends);
    const saveToIdb = cfg.saveToIdb !== false;
    const signal = cfg.signal;
    const maxAgeMs = Number.isFinite(cfg.maxAgeMs) ? cfg.maxAgeMs : 12 * 3600 * 1000;

    let divInfo = await loadCachedDivInfoForSymbol(sym);

    if (sym.provider === "index") {
      const baseRows = buildIndexRows(sym.id);
      let idxRec = null;
      try {
        idxRec = await idbGetRecord("daily", sym.id);
        if ((!idxRec || !Array.isArray(idxRec.rows) || !idxRec.rows.length) && serverSyncEnabled) {
          const srvRec = await serverGetCandleRecord("daily", sym.id, signal);
          if (srvRec && Array.isArray(srvRec.rows) && srvRec.rows.length) {
            idxRec = srvRec;
            if (saveToIdb) idbPutRawRecord("daily", srvRec);
          }
        }
      } catch (_) {}
      let merged = (idxRec && Array.isArray(idxRec.rows) && idxRec.rows.length)
        ? mergeIndexDailySeries(sym, baseRows, idxRec.rows)
        : baseRows;
      const freshLocal = !forceRefresh && !hasMissingRecentDailyGap(merged) && idxRec && isDailyCacheRecordFresh(idxRec, maxAgeMs);
      if (cacheOnly || freshLocal || (!hasCryptoIndexApi() && sym.id !== "STABLES" && sym.id !== "USDT.M" && sym.id !== "USDC.M")) {
        if (cfg.metaOut) cfg.metaOut.fromCache = true;
        return corrApplyCleanDailyRows(sym, merged, null, cfg.metaOut, divInfo);
      }
      try {
        let fetched = [];
        if (hasCryptoIndexApi()) {
          const res = await fetchCryptoIndexApi(sym.id, "daily", 5000, signal);
          if (res && Array.isArray(res.rows)) fetched = res.rows;
        } else {
          fetched = await fetchDefiLlamaDirectIndexDaily(sym.id, signal);
        }
        if (fetched.length > 0) {
          merged = mergeIndexDailySeries(sym, merged, fetched);
          const cleanIdx = corrApplyCleanDailyRows(sym, merged, null, cfg.metaOut, divInfo);
          if (saveToIdb) {
            const runPostIdx = async () => {
              const rec = {
                id: sym.id,
                rows: merged,
                fullyLoaded: true,
                histVer: DAILY_HIST_VERSION,
                savedMs: Date.now(),
              };
              await idbPutRawRecord("daily", rec, forceRefresh);
              if (serverSyncEnabled) serverPutCandleRecord("daily", rec);
              if (typeof saveDailyIndicatorsForSymbol === "function") {
                await saveDailyIndicatorsForSymbol(sym, merged, null, null, cleanIdx).catch(() => {});
              }
            };
            if (cfg.useSyncCpuLock && typeof withSyncCpuLock === "function") {
              await withSyncCpuLock(signal, runPostIdx);
            } else {
              await runPostIdx();
            }
          }
          return cleanIdx;
        }
      } catch (e) {
        if (signal && signal.aborted) throw e;
      }
      if (cfg.metaOut) cfg.metaOut.fromCache = true;
      return corrApplyCleanDailyRows(sym, merged, null, cfg.metaOut, divInfo);
    }
    if (!forceRefresh) {
      if (activeSymbol && sym.id === activeSymbol.id && DAILY.length > 0 && dailyFullyLoaded) {
        if (syncDividends && !cacheOnly && adjDiv && needsDivAdjust(sym) && typeof ensureDividendRecordCached === "function") {
          try {
            const dRes = await ensureDividendRecordCached(sym, { dailyRows: DAILY, signal });
            if (dRes) divInfo = dRes.dividends && dRes.dividends.length ? dRes : null;
          } catch (e) { if (signal && signal.aborted) throw e; }
        }
        if (cfg.metaOut) cfg.metaOut.fromCache = true;
        return corrApplyCleanDailyRows(sym, DAILY, null, cfg.metaOut, divInfo);
      }
      const cachedSt = symbolCache.get(sym.id);
      if (cachedSt && cachedSt.daily.length > 0 && cachedSt.dailyFullyLoaded) {
        if (syncDividends && !cacheOnly && adjDiv && needsDivAdjust(sym) && typeof ensureDividendRecordCached === "function") {
          try {
            const dRes = await ensureDividendRecordCached(sym, { dailyRows: cachedSt.daily, signal });
            if (dRes) divInfo = dRes.dividends && dRes.dividends.length ? dRes : null;
          } catch (e) { if (signal && signal.aborted) throw e; }
        }
        if (cfg.metaOut) cfg.metaOut.fromCache = true;
        return corrApplyCleanDailyRows(sym, cachedSt.daily, cachedSt.dailyAltFixes, cfg.metaOut, divInfo);
      }
    }
    const today = utcTodayIso();
    const cacheKey = `${sym.id}|${today}`;
    if (!forceRefresh && !syncDividends && corrDailyCache.has(cacheKey)) {
      const hit = corrDailyCache.get(cacheKey);
      if (!cfg.deepHistory || hit.fullyLoaded) {
        corrDailyCache.delete(cacheKey);
        corrDailyCache.set(cacheKey, hit);
        if (cfg.metaOut) cfg.metaOut.fromCache = true;
        return corrApplyCleanDailyRows(sym, hit.rows || hit, hit.altFixes || null, cfg.metaOut, divInfo);
      }
    }

    // Check persistent IndexedDB (and optional local server cache) for ALL providers
    const wantDVer = dailyHistVerFor(sym);
    const requireDVer = usesAltBars(sym);
    let forceReplaceIdb = Boolean(forceRefresh || requireDVer);
    let idbRec = null;
    try {
      idbRec = await idbGetRecord("daily", sym.id);
      if (idbRec && hasFuturesDailyGhostInfection(sym, idbRec.rows)) {
        idbRec = null;
        forceReplaceIdb = true;
      }
      if (requireDVer && idbRec && idbRec.histVer !== wantDVer) idbRec = null;
      if ((!idbRec || !Array.isArray(idbRec.rows) || !idbRec.rows.length) && serverSyncEnabled) {
        const srvRec = await serverGetCandleRecord("daily", sym.id, signal);
        if (
          srvRec &&
          Array.isArray(srvRec.rows) &&
          srvRec.rows.length &&
          (!requireDVer || srvRec.histVer === wantDVer) &&
          !hasFuturesDailyGhostInfection(sym, srvRec.rows)
        ) {
          const cleanSrv = sanitizeDailyRows(sym, srvRec.rows);
          const stripped = cleanSrv.length < srvRec.rows.length;
          idbRec = stripped ? { ...srvRec, rows: cleanSrv } : srvRec;
          if (saveToIdb) idbPutRawRecord("daily", idbRec, forceReplaceIdb || stripped);
        }
      }
      if (idbRec && Array.isArray(idbRec.rows) && idbRec.rows.length) {
        const cleanIdb = sanitizeDailyRows(sym, idbRec.rows);
        if (cleanIdb.length < idbRec.rows.length) {
          idbRec = { ...idbRec, rows: cleanIdb };
          forceReplaceIdb = true;
          if (saveToIdb) {
            idbPutRawRecord("daily", idbRec, true);
            if (serverSyncEnabled) serverPutCandleRecord("daily", { ...idbRec, overwrite: true });
          }
        }
      }
    } catch (_) {}

    const idbRows = (idbRec && Array.isArray(idbRec.rows) && idbRec.rows.length) ? idbRec.rows : [];
    const altFixesMap = new Map(
      idbRec && Array.isArray(idbRec.altFixes) && idbRec.altFixes.length ? idbRec.altFixes : []
    );
    const idbFull = Boolean(idbRec && idbRows.length > 0 && (sym.provider === "fng" || (idbRec.fullyLoaded && idbRec.histVer === wantDVer)));
    if (cacheOnly) {
      return idbRows.length > 0 ? corrApplyCleanDailyRows(sym, idbRows, altFixesMap, cfg.metaOut, divInfo) : [];
    }
    if (!forceRefresh && idbFull && isDailyCacheRecordFresh(idbRec, maxAgeMs)) {
      let indNeedsUpdate = false;
      if (syncDividends && adjDiv && needsDivAdjust(sym) && typeof ensureDividendRecordCached === "function") {
        try {
          const dRes = await ensureDividendRecordCached(sym, { dailyRows: idbRows, signal });
          if (dRes) {
            divInfo = dRes.dividends && dRes.dividends.length ? dRes : null;
            if (dRes.changed) indNeedsUpdate = true;
          }
        } catch (e) { if (signal && signal.aborted) throw e; }
      }
      if (isCoinbaseSymbol(sym)) {
        const addedAlt = await ensureCoinbaseStaleAltFixes(sym, idbRows, altFixesMap, false, signal);
        if (addedAlt && saveToIdb) {
          const updatedRec = { ...idbRec, altFixes: Array.from(altFixesMap.entries()), savedMs: Date.now() };
          await idbPutRawRecord("daily", updatedRec, false);
          if (serverSyncEnabled) serverPutCandleRecord("daily", updatedRec);
          indNeedsUpdate = true;
        }
      }
      const cleanIdbRows = corrApplyCleanDailyRows(sym, idbRows, altFixesMap, cfg.metaOut, divInfo);
      if (indNeedsUpdate && saveToIdb && typeof saveDailyIndicatorsForSymbol === "function") {
        await saveDailyIndicatorsForSymbol(sym, idbRows, altFixesMap, divInfo, cleanIdbRows).catch(() => {});
      }
      corrDailyCache.set(cacheKey, { rows: idbRows, altFixes: altFixesMap.size ? altFixesMap : null, fullyLoaded: idbFull });
      if (corrDailyCache.size > CORR_CACHE_MAX) {
        const oldest = corrDailyCache.keys().next().value;
        corrDailyCache.delete(oldest);
      }
      if (cfg.metaOut) cfg.metaOut.fromCache = true;
      return cleanIdbRows;
    }

    let rows = [];
    let didFull = false;
    if (sym.provider === "fng") {
      rows = await fetchFngRows(sym);
      didFull = rows.length > 0;
    } else if (sym.provider === "hyperliquid" && typeof fetchHlCandles === "function") {
      const isDelta = !forceRefresh && idbFull && idbRows.length > 0;
      const startMs = isDelta ? tsFromDateIso(addDaysIso(idbRows[idbRows.length - 1][0], -3)) * 1000 : 0;
      const fetched = await fetchHlCandles(sym.hlCoin, "1d", startMs, Date.now() + DAY_SEC * 1000, signal);
      if (isDelta) {
        const byDate = new Map();
        for (const r of idbRows) byDate.set(r[0], r);
        for (const r of fetched) byDate.set(r[0], r);
        rows = Array.from(byDate.keys()).sort().map((k) => byDate.get(k));
      } else {
        rows = fetched;
      }
      didFull = rows.length > 0;
    } else if (sym.provider === "cnbc") {
      let usedAlt = false;
      if (usesAltBars(sym)) {
        try {
          const altRes = await fetchAltBarsApi(sym.id, "daily", signal);
          if (altRes && altRes.rows.length) {
            rows = altRes.rows;
            didFull = true;
            usedAlt = true;
          }
        } catch (e) {
          if (signal && signal.aborted) throw e;
        }
      }
      if (!usedAlt) {
        const isDelta = !forceRefresh && idbFull && idbRows.length > 0;
        const startStr = isDelta
          ? addDaysIso(idbRows[idbRows.length - 1][0], -7).replace(/-/g, "") + "000000"
          : CNBC_DAILY_EARLIEST;
        const endIso = addDaysIso(today, 2).replace(/-/g, "") + "000000";
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endIso, "EST5EDT", signal);
        const parsed = [];
        let pc = isDelta && idbRows.length > 0 ? idbRows[idbRows.length - 1][4] : null;
        const flatOnly = Boolean(sym.closeOnly);
        for (const b of bars) {
          const tt = String(b && b.tradeTime || "");
          if (tt.length < 8) continue;
          const c = parseCnbcNum(b.close);
          if (!Number.isFinite(c) || c <= 0) continue;
          const oRaw = parseCnbcNum(b.open);
          const hRaw = parseCnbcNum(b.high);
          const lRaw = parseCnbcNum(b.low);
          const vRaw = parseCnbcNum(b.volume);
          const o = !flatOnly && Number.isFinite(oRaw) && oRaw > 0 ? oRaw : (pc !== null ? pc : c);
          const h = !flatOnly && Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
          const l = !flatOnly && Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
          const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
          parsed.push([`${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`, o, h, l, c, v]);
          pc = c;
        }
        let cleanParsed = sanitizeDailyRows(sym, parsed);
        if (sym.kind === "fut" && cleanParsed.length && typeof maybeRepairCnbcFuturesDaily === "function") {
          cleanParsed = await maybeRepairCnbcFuturesDaily(sym, bars, cleanParsed, signal);
        }
        if (isDelta) {
          const byDate = new Map();
          for (const r of idbRows) byDate.set(r[0], r);
          for (const r of cleanParsed) byDate.set(r[0], r);
          rows = sanitizeDailyRows(sym, Array.from(byDate.keys()).sort().map((k) => byDate.get(k)));
          didFull = true;
        } else {
          rows = cleanParsed;
          didFull = rows.length > 0;
        }
      }
    } else if (sym.provider === "qq") {
      const vm = typeof sym.volMult === "number" ? sym.volMult : 100;
      const firstChunk = await fetchQqDailyChunk(sym.qqSym, "", vm, signal);
      let useDelta = !forceRefresh && idbFull && idbRows.length > 0 && firstChunk.length > 0;
      // Check qfq forward-adjustment shift on overlapping bar
      if (useDelta && firstChunk.length >= 2 && idbRows.length >= 2) {
        const cachedByD = new Map();
        for (let k = Math.max(0, idbRows.length - 700); k < idbRows.length; k++) cachedByD.set(idbRows[k][0], idbRows[k][4]);
        for (let k = firstChunk.length - 2; k >= 0; k--) {
          const prevC = cachedByD.get(firstChunk[k][0]);
          if (prevC !== undefined && prevC > 0) {
            if (Math.abs(firstChunk[k][4] - prevC) / prevC > 0.001) useDelta = false;
            break;
          }
        }
      }
      const byDate = new Map();
      if (useDelta) {
        for (const r of idbRows) byDate.set(r[0], r);
        for (const r of firstChunk) byDate.set(r[0], r);
        rows = Array.from(byDate.keys()).sort().map((k) => byDate.get(k));
        didFull = true;
      } else {
        for (const r of firstChunk) byDate.set(r[0], r);
        let endDate = firstChunk.length >= 600 ? addDaysIso(firstChunk[0][0], -1) : "";
        const maxSteps = cfg.deepHistory ? 15 : 3;
        for (let step = 1; step < maxSteps && endDate; step++) {
          const chunk = await fetchQqDailyChunk(sym.qqSym, endDate, vm, signal);
          if (!chunk.length) break;
          let added = 0;
          for (const r of chunk) {
            if (!byDate.has(r[0])) { byDate.set(r[0], r); added++; }
          }
          if (added === 0 || chunk.length < 600) break;
          endDate = addDaysIso(chunk[0][0], -1);
        }
        rows = Array.from(byDate.keys()).sort().map((k) => byDate.get(k));
        didFull = rows.length > 0;
      }
    } else {
      const byDate = new Map();
      if (!forceRefresh) {
        for (const r of idbRows) byDate.set(r[0], r);
      }
      const idbLatest = !forceRefresh && idbRows.length ? idbRows[idbRows.length - 1][0] : "";
      const idbSpanDays = !forceRefresh && idbRows.length >= 2 ? (tsFromDateIso(idbLatest) - tsFromDateIso(idbRows[0][0])) / DAY_SEC : 0;
      const isDelta = !forceRefresh && (idbFull || idbSpanDays >= 1800) && idbLatest >= addDaysIso(today, -30);
      const earliestIso = "2015-07-20";
      const maxChunks = isDelta ? 1 : (cfg.deepHistory ? 16 : 8);
      let cEnd = today;
      let emptyStreak = 0;
      let reachedStart = isDelta;
      for (let i = 0; i < maxChunks; i++) {
        if (cEnd < earliestIso) { reachedStart = true; break; }
        const cStartRaw = addDaysIso(cEnd, -(MAX_CANDLES_PER_REQ - 1));
        const cStart = cStartRaw < earliestIso ? earliestIso : cStartRaw;
        const payload = await fetchCoinbaseCandles(sym.id, DAY_SEC, tsFromDateIso(cStart), tsFromDateIso(cEnd), signal || null, { healStale: false });
        const parsed = parseDailyPayload(payload, today);
        if (parsed.length > 0) {
          emptyStreak = 0;
          for (const r of parsed) byDate.set(r[0], r);
        } else {
          emptyStreak++;
          if (emptyStreak >= 2) { reachedStart = true; break; }
        }
        cEnd = addDaysIso(cStart, -1);
        if (cEnd < earliestIso) { reachedStart = true; break; }
        if (isDelta && cEnd <= idbLatest) break;
        if (i < maxChunks - 1) await sleep(60);
      }
      // Pre-Coinbase / suspended history backfill (e.g. BTC-USD -> 2011-08-18, XRP-USD -> 2017-01-01)
      const bfCfg = BITSTAMP_BACKFILL[sym.id];
      let bfDone = !bfCfg;
      if (bfCfg && byDate.size > 0 && (cfg.deepHistory || reachedStart)) {
        let curEarliest = Array.from(byDate.keys()).sort()[0];
        if (curEarliest <= bfCfg.earliestIso) {
          bfDone = true;
        } else {
          const cutoffTs = tsFromDateIso(curEarliest);
          // 1) Try Bitstamp first (deepest USD history: BTC 2011-08-18, XRP 2017-01-01)
          let cursor = bfCfg.startTs;
          try {
            for (let step = 0; step < 8 && cursor < cutoffTs; step++) {
              if (signal && signal.aborted) break;
              const resp = await fetchWithTimeout(`${BITSTAMP_OHLC_API}/${bfCfg.pair}/?step=86400&limit=1000&start=${cursor}`, { signal }, SPOT_FETCH_TIMEOUT_MS);
              if (!resp.ok) break;
              const j = await resp.json();
              const ohlc = j && j.data && Array.isArray(j.data.ohlc) ? j.data.ohlc : [];
              if (!ohlc.length) break;
              let maxTs = cursor - DAY_SEC;
              for (let k = 0; k < ohlc.length; k++) {
                const b = ohlc[k];
                const ts = Number(b && b.timestamp);
                if (!Number.isFinite(ts) || ts >= cutoffTs) continue;
                const o = Number(b.open), h = Number(b.high), l = Number(b.low), c = Number(b.close), v = Number(b.volume);
                if (![o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
                const dk = new Date(ts * 1000).toISOString().slice(0, 10);
                if (dk < curEarliest && !byDate.has(dk)) {
                  byDate.set(dk, [dk, o, Math.max(o, h, l, c), Math.min(o, h, l, c), c, Number.isFinite(v) && v >= 0 ? v : 0]);
                }
                if (ts > maxTs) maxTs = ts;
              }
              const lastRawTs = Number(ohlc[ohlc.length - 1] && ohlc[ohlc.length - 1].timestamp);
              if (!Number.isFinite(lastRawTs) || lastRawTs >= cutoffTs || ohlc.length < 1000) break;
              cursor = Math.max(maxTs, lastRawTs) + DAY_SEC;
            }
          } catch (_) {}
          curEarliest = Array.from(byDate.keys()).sort()[0];
          if (curEarliest <= bfCfg.earliestIso) {
            bfDone = true;
          } else {
            // 2) Fallback to Binance Vision / OKX / Kraken if Bitstamp blocked or incomplete
            try {
              const alt = await fetchAltCryptoCandles(sym.id, DAY_SEC, bfCfg.startTs, tsFromDateIso(curEarliest) - DAY_SEC, signal || null);
              if (alt && alt.rows && alt.rows.length) {
                for (const ar of parseDailyPayload(alt.rows, curEarliest)) {
                  if (ar[0] < curEarliest && !byDate.has(ar[0])) byDate.set(ar[0], ar);
                }
                bfDone = true;
              }
            } catch (_) {}
          }
        }
      }
      // Fill internal multi-day exchange-suspension gaps (e.g. XRP-USD 2021-01-20..2023-07-12)
      if (byDate.size >= 2) {
        const sortedDs = Array.from(byDate.keys()).sort();
        for (let gi = 1; gi < sortedDs.length; gi++) {
          const ts0 = tsFromDateIso(sortedDs[gi - 1]);
          const ts1 = tsFromDateIso(sortedDs[gi]);
          if ((ts1 - ts0) / DAY_SEC > 3) {
            try {
              const alt = await fetchAltCryptoCandles(sym.id, DAY_SEC, ts0 + DAY_SEC, ts1 - DAY_SEC, signal || null);
              if (alt && alt.rows && alt.rows.length) {
                for (const ar of parseDailyPayload(alt.rows, today)) {
                  if (!byDate.has(ar[0])) byDate.set(ar[0], ar);
                }
              }
            } catch (_) {}
          }
        }
      }
      rows = Array.from(byDate.keys()).sort().map((k) => byDate.get(k));
      // Keep raw Coinbase rows intact and store authentic alt-source repairs non-destructively in altFixesMap
      await ensureCoinbaseStaleAltFixes(sym, rows, altFixesMap, forceRefresh, signal);
      didFull = rows.length > 0 && (isDelta || (reachedStart && bfDone));
    }

    if (rows.length > 0) {
      if (syncDividends && adjDiv && needsDivAdjust(sym) && typeof ensureDividendRecordCached === "function") {
        try {
          const dRes = await ensureDividendRecordCached(sym, { dailyRows: rows, force: forceRefresh, signal });
          if (dRes) divInfo = dRes.dividends && dRes.dividends.length ? dRes : null;
        } catch (e) { if (signal && signal.aborted) throw e; }
      }
      const runPostDaily = async () => {
        const cleanRows = corrApplyCleanDailyRows(sym, rows, altFixesMap, cfg.metaOut, divInfo);
        if (saveToIdb && supportsCandleCache(sym)) {
          const rec = {
            id: sym.id,
            rows,
            altFixes: altFixesMap.size ? Array.from(altFixesMap.entries()) : undefined,
            fullyLoaded: Boolean(didFull || (idbRec && idbRec.fullyLoaded)),
            histVer: wantDVer,
            savedMs: Date.now(),
            overwrite: forceReplaceIdb,
          };
          await idbPutRawRecord("daily", rec, forceReplaceIdb);
          if (serverSyncEnabled) serverPutCandleRecord("daily", rec);
          if (typeof saveDailyIndicatorsForSymbol === "function") {
            await saveDailyIndicatorsForSymbol(sym, rows, altFixesMap, divInfo, cleanRows).catch(() => {});
          }
        }
        return cleanRows;
      };
      const cleanRows = (cfg.useSyncCpuLock && typeof withSyncCpuLock === "function")
        ? await withSyncCpuLock(signal, runPostDaily)
        : await runPostDaily();
      corrDailyCache.set(cacheKey, { rows, altFixes: altFixesMap.size ? altFixesMap : null, fullyLoaded: Boolean(didFull || (idbRec && idbRec.fullyLoaded)) });
      if (corrDailyCache.size > CORR_CACHE_MAX) {
        const oldest = corrDailyCache.keys().next().value;
        corrDailyCache.delete(oldest);
      }
      return cleanRows;
    }
    return [];
  }

  function corrCollapseToTf(rows, tf) {
    const map = new Map();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const c = Number(r[4]);
      if (!Number.isFinite(c) || c < 0) continue;
      const key = tf === "1D" ? r[0] : tf === "1M" ? r[0].slice(0, 7) : bucketKey(r[0], "1W");
      map.set(key, c);
    }
    return map;
  }

  function recomputeCorrSeries(resetRange = false) {
    if (!corrSymA || !corrSymB) { corrSeries = null; return; }
    const mapA = corrCollapseToTf(corrRawA, corrTf);
    const mapB = corrCollapseToTf(corrRawB, corrTf);
    const keys = [];
    for (const k of mapA.keys()) {
      if (mapB.has(k)) keys.push(k);
    }
    keys.sort();
    const n = keys.length;
    const closeA = new Array(n);
    const closeB = new Array(n);
    const retA = new Array(n);
    const retB = new Array(n);
    const valA = new Array(n);
    const valB = new Array(n);
    const rollR = new Array(n);
    for (let i = 0; i < n; i++) {
      const ca = mapA.get(keys[i]);
      const cb = mapB.get(keys[i]);
      closeA[i] = ca;
      closeB[i] = cb;
      if (i > 0 && closeA[i - 1] > 0 && closeB[i - 1] > 0) {
        retA[i] = ((ca - closeA[i - 1]) / closeA[i - 1]) * 100;
        retB[i] = ((cb - closeB[i - 1]) / closeB[i - 1]) * 100;
      } else {
        retA[i] = NaN;
        retB[i] = NaN;
      }
      valA[i] = corrMode === "returns" ? retA[i] : ca;
      valB[i] = corrMode === "returns" ? retB[i] : cb;
      rollR[i] = NaN;
    }
    const w = Math.max(5, Math.min(500, Math.round(corrWin) || 60));
    const minValid = Math.max(4, Math.ceil(w * 0.75));
    // Returns mode has NaN at index 0, so the first full w-observation window ends at i = w
    const startI = corrMode === "returns" ? w : (w - 1);
    for (let i = startI; i < n; i++) {
      const st = corrPearsonOls(valB, valA, i - w + 1, i + 1);
      if (st.n >= minValid && Number.isFinite(st.r)) rollR[i] = st.r;
    }
    corrSeries = { keys, closeA, closeB, retA, retB, valA, valB, rollR, w };
    corrHoverIdx = -1;
    if (resetRange || corrRange !== "CUSTOM") applyCorrRange(corrRange, false);
    else {
      corrViewEnd = Math.min(n, Math.max(12, corrViewEnd));
      corrViewStart = Math.max(0, Math.min(corrViewStart, Math.max(0, corrViewEnd - 12)));
    }
  }

  function applyCorrRange(rng, doDraw = true) {
    corrRange = rng;
    if (corrRngSeg) {
      corrRngSeg.querySelectorAll("[data-crng]").forEach((b) => b.classList.toggle("active", b.dataset.crng === rng));
    }
    if (!corrSeries || !corrSeries.keys.length) {
      corrViewStart = 0; corrViewEnd = 0;
      if (doDraw) drawAllCorr();
      return;
    }
    const keys = corrSeries.keys;
    const n = keys.length;
    corrViewEnd = n;
    if (rng === "ALL" || rng === "CUSTOM") {
      corrViewStart = 0;
    } else {
      const daysMap = { "3M": 92, "6M": 183, "1Y": 365, "2Y": 730, "5Y": 1826 };
      const lastKey = keys[n - 1];
      const lastIso = lastKey.length === 7 ? `${lastKey}-28` : lastKey;
      const cutIso = addDaysIso(lastIso, -(daysMap[rng] || 365));
      const cutKey = corrTf === "1M" ? cutIso.slice(0, 7) : cutIso;
      let idx = 0;
      while (idx < n - 1 && keys[idx] < cutKey) idx++;
      corrViewStart = Math.min(idx, Math.max(0, n - Math.min(n, 12)));
    }
    if (doDraw) drawAllCorr();
  }

  function updateCorrStats() {
    if (!corrSeries || corrViewEnd <= corrViewStart) {
      corrLastStats = null;
      for (const el of [corrSt.rollV, corrSt.allV, corrSt.r2V, corrSt.betaV, corrSt.rngV, corrSt.agrV]) {
        if (el) { el.textContent = "\u2014"; el.className = "corr-stat-v"; }
      }
      if (corrMetaEl) corrMetaEl.textContent = "No overlapping bars";
      if (corrBadgeEl) corrBadgeEl.hidden = true;
      return;
    }
    const { keys, retA, retB, valA, valB, rollR, w } = corrSeries;
    const s = corrViewStart, e = corrViewEnd;
    const visN = e - s;
    const ols = corrPearsonOls(valB, valA, s, e);

    let lastRoll = NaN, minR = Infinity, maxR = -Infinity, sumR = 0, cntR = 0, posR = 0;
    for (let i = s; i < e; i++) {
      const r = rollR[i];
      if (Number.isFinite(r)) {
        lastRoll = r;
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        sumR += r;
        cntR++;
        if (r > 0) posR++;
      }
    }
    const avgR = cntR > 0 ? sumR / cntR : NaN;

    let sameDir = 0, dirTot = 0;
    for (let i = s; i < e; i++) {
      const a = retA[i], b = retB[i];
      if (Number.isFinite(a) && Number.isFinite(b) && (a !== 0 || b !== 0)) {
        dirTot++;
        if ((a > 0 && b > 0) || (a < 0 && b < 0) || (a === 0 && b === 0)) sameDir++;
      }
    }
    const agrPct = corrMode === "returns"
      ? (dirTot > 0 ? (sameDir / dirTot) * 100 : NaN)
      : (cntR > 0 ? (posR / cntR) * 100 : NaN);

    corrLastStats = { ols, lastRoll, minR: cntR ? minR : NaN, avgR, maxR: cntR ? maxR : NaN, cntR, agrPct, visN, w };

    if (corrSt.rollK) corrSt.rollK.textContent = `Rolling r (${w})`;
    if (corrSt.rollV) {
      corrSt.rollV.textContent = fmtCorrSigned(lastRoll, 2);
      corrSt.rollV.className = `corr-stat-v ${corrValClass(lastRoll)}`.trim();
    }
    if (corrSt.rollS) corrSt.rollS.textContent = Number.isFinite(lastRoll) ? corrStrengthLabel(lastRoll) : `Need \u2265${w} aligned bars`;

    if (corrSt.allV) {
      corrSt.allV.textContent = fmtCorrSigned(ols.r, 2);
      corrSt.allV.className = `corr-stat-v ${corrValClass(ols.r)}`.trim();
    }
    if (corrSt.allS) corrSt.allS.textContent = Number.isFinite(ols.r) ? corrStrengthLabel(ols.r) : "Insufficient data";

    if (corrSt.r2V) {
      corrSt.r2V.textContent = Number.isFinite(ols.r2) ? `${(ols.r2 * 100).toFixed(1)}%` : "\u2014";
      corrSt.r2V.className = "corr-stat-v";
    }
    if (corrSt.r2S) corrSt.r2S.textContent = `${ols.n} pairs (${corrMode})`;

    if (corrSt.betaK) corrSt.betaK.textContent = `Beta (${corrSymA.label} / ${corrSymB.label})`;
    if (corrSt.betaV) {
      corrSt.betaV.textContent = Number.isFinite(ols.beta)
        ? (corrMode === "returns" ? `${ols.beta.toFixed(2)}\u00d7` : ols.beta.toPrecision(3))
        : "\u2014";
      corrSt.betaV.className = `corr-stat-v ${corrValClass(ols.r)}`.trim();
    }
    if (corrSt.betaS) corrSt.betaS.textContent = corrMode === "returns" ? `1% ${corrSymB.label} \u2192 ${Number.isFinite(ols.beta) ? ols.beta.toFixed(2) : "\u2014"}% ${corrSymA.label}` : "Linear price slope";

    if (corrSt.rngV) {
      corrSt.rngV.textContent = cntR > 0 ? `${fmtCorrSigned(minR, 2)} / ${fmtCorrSigned(avgR, 2)} / ${fmtCorrSigned(maxR, 2)}` : "\u2014";
      corrSt.rngV.className = "corr-stat-v";
    }
    if (corrSt.rngS) corrSt.rngS.textContent = cntR > 0 ? `${cntR} rolling points` : "Lower window to compute";

    if (corrSt.agrK) corrSt.agrK.textContent = corrMode === "returns" ? "Same-Dir Bars" : "Positive Rolling";
    if (corrSt.agrV) {
      corrSt.agrV.textContent = Number.isFinite(agrPct) ? `${agrPct.toFixed(1)}%` : "\u2014";
      corrSt.agrV.className = `corr-stat-v ${Number.isFinite(agrPct) ? (agrPct >= 55 ? "pos" : agrPct <= 45 ? "neg" : "") : ""}`.trim();
    }
    if (corrSt.agrS) corrSt.agrS.textContent = corrMode === "returns" ? `${sameDir} of ${dirTot} bars` : `${posR} of ${cntR} bars > 0`;

    if (corrBadgeEl) {
      const tier = corrTierInfo(ols.r);
      if (tier) {
        corrBadgeEl.hidden = false;
        corrBadgeEl.className = `corr-badge ${tier.cls}`;
        corrBadgeEl.textContent = tier.full;
        corrBadgeEl.title = `Overall r = ${fmtCorrSigned(ols.r, 2)} \u00b7 Strong: \u22650.70 / \u2264\u22120.70 \u00b7 Medium: 0.30\u20130.69 / \u22120.69\u2013\u22120.30 \u00b7 Weak: 0\u20130.29 / \u22120.29\u20130`;
      } else {
        corrBadgeEl.hidden = true;
      }
    }
    if (corrMetaEl) {
      corrMetaEl.textContent = `${visN.toLocaleString()} ${corrTf} bars (${keys.length.toLocaleString()} total) \u00b7 ${keys[s]} \u2013 ${keys[e - 1]}`;
    }
  }

  function setupCorrCanvas(cv) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(10, Math.floor(cv.clientWidth));
    const h = Math.max(10, Math.floor(cv.clientHeight));
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
    const c = cv.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { c, w, h };
  }

  function corrXToIdx(x, plotL, plotW, s, e) {
    const n = e - s;
    if (n <= 1) return s;
    const t = Math.max(0, Math.min(1, (x - plotL) / Math.max(1, plotW)));
    return s + Math.round(t * (n - 1));
  }

  function corrIdxToX(i, plotL, plotW, s, e) {
    const n = e - s;
    if (n <= 1) return plotL + plotW * 0.5;
    return plotL + ((i - s) / (n - 1)) * plotW;
  }

  function drawCorrDateAxis(c, keys, s, e, plotL, plotW, yBot) {
    const n = e - s;
    if (n <= 0) return;
    const maxTicks = Math.max(2, Math.floor(plotW / 92));
    const step = Math.max(1, Math.ceil(n / maxTicks));
    c.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.fillStyle = "#64748b";
    c.textAlign = "center";
    c.textBaseline = "top";
    for (let i = s; i < e; i += step) {
      const x = corrIdxToX(i, plotL, plotW, s, e);
      if (x < plotL + 26 || x > plotL + plotW - 26) continue;
      c.strokeStyle = "#f1f5f9";
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, 22); c.lineTo(x, yBot); c.stroke();
      c.fillText(keys[i], x, yBot + 5);
    }
  }

  function drawCorrRollTo(c, w, h) {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    if (!corrSeries || corrViewEnd <= corrViewStart) return;
    const { keys, closeA, closeB, retA, retB, rollR, w: win } = corrSeries;
    const s = corrViewStart, e = corrViewEnd;
    const L = 12, R = 60, T = 24, B = 22;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);
    const yOf = (r) => T + ((1.06 - r) / 2.12) * plotH;

    drawCorrDateAxis(c, keys, s, e, L, plotW, T + plotH);

    // Horizontal reference gridlines at +1, +0.5, 0, -0.5, -1
    c.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "left";
    c.textBaseline = "middle";
    for (const lv of [1, 0.5, 0, -0.5, -1]) {
      const y = Math.round(yOf(lv)) + 0.5;
      c.save();
      c.strokeStyle = lv === 0 ? "#94a3b8" : "#e2e8f0";
      c.lineWidth = lv === 0 ? 1.2 : 1;
      if (lv === 0) c.setLineDash([4, 3]);
      c.beginPath(); c.moveTo(L, y); c.lineTo(L + plotW, y); c.stroke();
      c.restore();
      c.fillStyle = lv === 0 ? "#334155" : "#64748b";
      c.fillText(lv > 0 ? `+${lv.toFixed(1)}` : lv.toFixed(1), L + plotW + 6, y);
    }

    // Plot box right & bottom axes
    c.strokeStyle = "#cbd5e1";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(L + plotW + 0.5, T); c.lineTo(L + plotW + 0.5, T + plotH);
    c.moveTo(L, T + plotH + 0.5); c.lineTo(L + plotW, T + plotH + 0.5);
    c.stroke();

    const y0 = yOf(0);

    // Split rolling series into continuous finite segments and render sign-colored fill + stroke
    const segs = [];
    let cur = [];
    for (let i = s; i < e; i++) {
      const r = rollR[i];
      if (Number.isFinite(r)) {
        cur.push({ x: corrIdxToX(i, L, plotW, s, e), y: yOf(r), r });
      } else if (cur.length) {
        segs.push(cur); cur = [];
      }
    }
    if (cur.length) segs.push(cur);

    if (segs.length === 0) {
      c.fillStyle = "#64748b";
      c.font = '12px system-ui, -apple-system, sans-serif';
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(`Not enough overlapping bars in this view for a ${win}-bar rolling window — lower Window or expand Range`, L + plotW / 2, T + plotH / 2);
    } else {
      // Expand segments with exact zero-crossing vertices for clean green/red shading
      for (const seg of segs) {
        const subSegs = [];
        let run = [seg[0]];
        for (let k = 1; k < seg.length; k++) {
          const p0 = seg[k - 1], p1 = seg[k];
          if ((p0.r >= 0 && p1.r < 0) || (p0.r < 0 && p1.r >= 0)) {
            const t = p0.r / (p0.r - p1.r);
            const cross = { x: p0.x + t * (p1.x - p0.x), y: y0, r: 0 };
            run.push(cross);
            subSegs.push({ pos: p0.r >= 0, pts: run });
            run = [cross, p1];
          } else {
            run.push(p1);
          }
        }
        if (run.length) subSegs.push({ pos: run[run.length - 1].r >= 0 && run[0].r >= 0, pts: run });

        for (const sub of subSegs) {
          if (sub.pts.length < 2) continue;
          c.beginPath();
          c.moveTo(sub.pts[0].x, y0);
          for (const pt of sub.pts) c.lineTo(pt.x, pt.y);
          c.lineTo(sub.pts[sub.pts.length - 1].x, y0);
          c.closePath();
          c.fillStyle = sub.pos ? "rgba(8, 153, 129, 0.14)" : "rgba(217, 45, 32, 0.14)";
          c.fill();

          c.beginPath();
          c.moveTo(sub.pts[0].x, sub.pts[0].y);
          for (let k = 1; k < sub.pts.length; k++) c.lineTo(sub.pts[k].x, sub.pts[k].y);
          c.strokeStyle = sub.pos ? "#089981" : "#d92d20";
          c.lineWidth = 1.85;
          c.stroke();
        }
      }

      // Dashed visible-window mean rolling r line
      if (corrLastStats && Number.isFinite(corrLastStats.avgR)) {
        const ym = yOf(corrLastStats.avgR);
        c.save();
        c.strokeStyle = "rgba(15, 23, 42, 0.45)";
        c.lineWidth = 1;
        c.setLineDash([3, 3]);
        c.beginPath(); c.moveTo(L, ym); c.lineTo(L + plotW, ym); c.stroke();
        c.restore();
        c.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const avgLbl = `Avg ${fmtCorrSigned(corrLastStats.avgR, 2)}`;
        const tw = c.measureText(avgLbl).width;
        c.fillStyle = "rgba(255, 255, 255, 0.86)";
        c.fillRect(L + plotW - tw - 8, ym - 13, tw + 6, 12);
        c.fillStyle = "#475569";
        c.textAlign = "right";
        c.textBaseline = "bottom";
        c.fillText(avgLbl, L + plotW - 5, ym - 2);
      }

      // Right-axis pill for latest rolling r
      if (corrLastStats && Number.isFinite(corrLastStats.lastRoll)) {
        const yr = yOf(corrLastStats.lastRoll);
        const col = corrLastStats.lastRoll >= 0 ? "#089981" : "#d92d20";
        c.fillStyle = col;
        c.fillRect(L + plotW + 1, yr - 9, R - 3, 18);
        c.fillStyle = "#ffffff";
        c.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        c.textAlign = "left";
        c.textBaseline = "middle";
        c.fillText(fmtCorrSigned(corrLastStats.lastRoll, 2), L + plotW + 6, yr);
      }
    }

    // Hover crosshair
    const hi = corrHoverIdx >= s && corrHoverIdx < e ? corrHoverIdx : -1;
    if (hi >= 0) {
      const hx = corrIdxToX(hi, L, plotW, s, e);
      c.save();
      c.strokeStyle = "rgba(15, 23, 42, 0.35)";
      c.lineWidth = 1;
      c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(hx, T); c.lineTo(hx, T + plotH); c.stroke();
      c.restore();
      const hr = rollR[hi];
      if (Number.isFinite(hr)) {
        const hy = yOf(hr);
        c.beginPath(); c.arc(hx, hy, 4, 0, Math.PI * 2);
        c.fillStyle = hr >= 0 ? "#089981" : "#d92d20";
        c.fill();
        c.strokeStyle = "#ffffff"; c.lineWidth = 1.5; c.stroke();
      }
    }

    // Top-left readout bar
    if (corrRollRo) {
      const idx = hi >= 0 ? hi : e - 1;
      const rTxt = Number.isFinite(rollR[idx]) ? fmtCorrSigned(rollR[idx], 3) : "\u2014";
      const raTxt = Number.isFinite(retA[idx]) ? ` (${fmtPctChange(retA[idx])})` : "";
      const rbTxt = Number.isFinite(retB[idx]) ? ` (${fmtPctChange(retB[idx])})` : "";
      corrRollRo.textContent = `Rolling ${win}-bar r (${corrMode}) \u00b7 ${keys[idx]}  r=${rTxt}  \u00b7  ${corrSymA.label} ${fmtSymFull(corrSymA, closeA[idx])}${raTxt}  \u00b7  ${corrSymB.label} ${fmtSymFull(corrSymB, closeB[idx])}${rbTxt}`;
    }
  }

  function drawCorrNormTo(c, w, h) {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    if (!corrSeries || corrViewEnd <= corrViewStart) return;
    const { keys, closeA, closeB } = corrSeries;
    const s = corrViewStart, e = corrViewEnd;
    const L = 12, R = 60, T = 24, B = 22;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);

    let baseA = NaN, baseB = NaN;
    for (let i = s; i < e; i++) {
      if (!Number.isFinite(baseA) && closeA[i] > 0) baseA = closeA[i];
      if (!Number.isFinite(baseB) && closeB[i] > 0) baseB = closeB[i];
      if (Number.isFinite(baseA) && Number.isFinite(baseB)) break;
    }
    if (!Number.isFinite(baseA) || !Number.isFinite(baseB)) return;

    const pctA = new Array(e - s);
    const pctB = new Array(e - s);
    let lo = 0, hiV = 0;
    for (let i = s; i < e; i++) {
      const pa = ((closeA[i] / baseA) - 1) * 100;
      const pb = ((closeB[i] / baseB) - 1) * 100;
      pctA[i - s] = pa;
      pctB[i - s] = pb;
      if (pa < lo) lo = pa;
      if (pb < lo) lo = pb;
      if (pa > hiV) hiV = pa;
      if (pb > hiV) hiV = pb;
    }
    const span = Math.max(1e-6, hiV - lo);
    lo -= span * 0.08;
    hiV += span * 0.08;
    const yOf = (v) => T + ((hiV - v) / (hiV - lo)) * plotH;

    drawCorrDateAxis(c, keys, s, e, L, plotW, T + plotH);

    // Nice horizontal ticks
    const tickCount = Math.max(3, Math.floor(plotH / 40));
    const rawStep = (hiV - lo) / tickCount;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    const firstTick = Math.ceil(lo / step) * step;
    c.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "left";
    c.textBaseline = "middle";
    for (let lv = firstTick; lv <= hiV; lv += step) {
      const y = Math.round(yOf(lv)) + 0.5;
      c.save();
      c.strokeStyle = Math.abs(lv) < step * 0.01 ? "#94a3b8" : "#e2e8f0";
      if (Math.abs(lv) < step * 0.01) c.setLineDash([4, 3]);
      c.beginPath(); c.moveTo(L, y); c.lineTo(L + plotW, y); c.stroke();
      c.restore();
      c.fillStyle = "#64748b";
      c.fillText(`${lv > 0 ? "+" : ""}${Math.abs(step) < 1 ? lv.toFixed(1) : Math.round(lv)}%`, L + plotW + 6, y);
    }

    c.strokeStyle = "#cbd5e1";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(L + plotW + 0.5, T); c.lineTo(L + plotW + 0.5, T + plotH);
    c.moveTo(L, T + plotH + 0.5); c.lineTo(L + plotW, T + plotH + 0.5);
    c.stroke();

    const drawLine = (arr, col) => {
      c.beginPath();
      for (let k = 0; k < arr.length; k++) {
        const x = corrIdxToX(s + k, L, plotW, s, e);
        const y = yOf(arr[k]);
        if (k === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.strokeStyle = col;
      c.lineWidth = 1.85;
      c.stroke();
    };
    drawLine(pctB, "#d97706");
    drawLine(pctA, "#0284c7");

    // End-of-line pills with anti-overlap separation
    const lastA = pctA[pctA.length - 1], lastB = pctB[pctB.length - 1];
    let yA = yOf(lastA), yB = yOf(lastB);
    if (Math.abs(yA - yB) < 18) {
      const mid = (yA + yB) / 2;
      if (yA <= yB) { yA = mid - 9; yB = mid + 9; } else { yB = mid - 9; yA = mid + 9; }
    }
    const clampPill = (y) => Math.max(T + 9, Math.min(T + plotH - 9, y));
    for (const [val, y, col] of [[lastB, clampPill(yB), "#d97706"], [lastA, clampPill(yA), "#0284c7"]]) {
      c.fillStyle = col;
      c.fillRect(L + plotW + 1, y - 8, R - 3, 16);
      c.fillStyle = "#ffffff";
      c.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.textAlign = "left";
      c.textBaseline = "middle";
      c.fillText(`${val > 0 ? "+" : ""}${val.toFixed(1)}%`, L + plotW + 4, y);
    }

    const hi = corrHoverIdx >= s && corrHoverIdx < e ? corrHoverIdx : -1;
    if (hi >= 0) {
      const hx = corrIdxToX(hi, L, plotW, s, e);
      c.save();
      c.strokeStyle = "rgba(15, 23, 42, 0.35)";
      c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(hx, T); c.lineTo(hx, T + plotH); c.stroke();
      c.restore();
      for (const [arr, col] of [[pctB, "#d97706"], [pctA, "#0284c7"]]) {
        c.beginPath(); c.arc(hx, yOf(arr[hi - s]), 3.5, 0, Math.PI * 2);
        c.fillStyle = col; c.fill();
        c.strokeStyle = "#ffffff"; c.lineWidth = 1.4; c.stroke();
      }
    }

    if (corrNormRo) {
      const k = (hi >= 0 ? hi : e - 1) - s;
      const pA = pctA[k], pB = pctB[k];
      corrNormRo.textContent = `Rebased % \u00b7 ${corrSymA.label} ${pA >= 0 ? "+" : ""}${pA.toFixed(1)}%  vs  ${corrSymB.label} ${pB >= 0 ? "+" : ""}${pB.toFixed(1)}%`;
    }
  }

  function drawCorrScatTo(c, w, h) {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    corrScatPts = [];
    if (!corrSeries || corrViewEnd <= corrViewStart) return;
    const { keys, valA, valB } = corrSeries;
    const s = corrViewStart, e = corrViewEnd;
    const L = 52, R = 16, T = 26, B = 32;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);

    const pts = [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = s; i < e; i++) {
      const x = valB[i], y = valA[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      pts.push({ idx: i, x, y });
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (pts.length < 3) return;
    const spX = Math.max(1e-9, maxX - minX);
    const spY = Math.max(1e-9, maxY - minY);
    minX -= spX * 0.08; maxX += spX * 0.08;
    minY -= spY * 0.08; maxY += spY * 0.08;
    const xOf = (v) => L + ((v - minX) / (maxX - minX)) * plotW;
    const yOf = (v) => T + ((maxY - v) / (maxY - minY)) * plotH;

    // Grid & zero axes
    const fmtScatTick = (v, isA) => {
      if (corrMode === "returns") return `${v > 0 ? "+" : ""}${Math.abs(v) >= 10 ? Math.round(v) : v.toFixed(1)}%`;
      return fmtSymAxis(isA ? corrSymA : corrSymB, v, isA ? spY : spX);
    };
    c.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.strokeStyle = "#f1f5f9"; c.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      const vx = minX + (k / 4) * (maxX - minX);
      const px = xOf(vx);
      c.beginPath(); c.moveTo(px, T); c.lineTo(px, T + plotH); c.stroke();
      c.fillStyle = "#64748b"; c.textAlign = "center"; c.textBaseline = "top";
      c.fillText(fmtScatTick(vx, false), px, T + plotH + 4);
      const vy = minY + (k / 4) * (maxY - minY);
      const py = yOf(vy);
      c.beginPath(); c.moveTo(L, py); c.lineTo(L + plotW, py); c.stroke();
      c.textAlign = "right"; c.textBaseline = "middle";
      c.fillText(fmtScatTick(vy, true), L - 5, py);
    }
    if (corrMode === "returns") {
      c.save();
      c.strokeStyle = "#94a3b8"; c.setLineDash([3, 3]);
      if (minX < 0 && maxX > 0) { const zx = xOf(0); c.beginPath(); c.moveTo(zx, T); c.lineTo(zx, T + plotH); c.stroke(); }
      if (minY < 0 && maxY > 0) { const zy = yOf(0); c.beginPath(); c.moveTo(L, zy); c.lineTo(L + plotW, zy); c.stroke(); }
      c.restore();
    }
    c.strokeStyle = "#cbd5e1";
    c.strokeRect(L + 0.5, T + 0.5, plotW, plotH);

    // Axis titles
    c.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.fillStyle = "#b45309"; c.textAlign = "center"; c.textBaseline = "bottom";
    c.fillText(`${corrSymB.label} (${corrMode === "returns" ? "%" : "Price"}) \u2192`, L + plotW / 2, h - 2);
    c.fillStyle = "#0369a1"; c.textAlign = "left"; c.textBaseline = "top";
    c.fillText(`\u2191 ${corrSymA.label}`, L + 5, T + 4);

    // Scatter points (older translucent sky blue, most recent 20 slightly richer)
    const recentCut = Math.max(0, pts.length - 20);
    for (let k = 0; k < pts.length; k++) {
      const pt = pts[k];
      const px = xOf(pt.x), py = yOf(pt.y);
      corrScatPts.push({ idx: pt.idx, px, py });
      c.beginPath();
      c.arc(px, py, k >= recentCut ? 2.9 : 2.3, 0, Math.PI * 2);
      c.fillStyle = k >= recentCut ? "rgba(2, 132, 199, 0.72)" : "rgba(2, 132, 199, 0.30)";
      c.fill();
    }

    // OLS regression line clipped to plot box
    const ols = corrLastStats && corrLastStats.ols;
    if (ols && Number.isFinite(ols.beta) && Number.isFinite(ols.alpha)) {
      c.save();
      c.beginPath(); c.rect(L, T, plotW, plotH); c.clip();
      const x1 = minX, y1 = ols.alpha + ols.beta * x1;
      const x2 = maxX, y2 = ols.alpha + ols.beta * x2;
      c.beginPath(); c.moveTo(xOf(x1), yOf(y1)); c.lineTo(xOf(x2), yOf(y2));
      c.strokeStyle = "#0f172a"; c.lineWidth = 1.75; c.stroke();
      c.restore();
    }

    // Highlight hovered bar's dot
    if (corrHoverIdx >= s && corrHoverIdx < e) {
      const hit = corrScatPts.find((p) => p.idx === corrHoverIdx);
      if (hit) {
        c.beginPath(); c.arc(hit.px, hit.py, 5.5, 0, Math.PI * 2);
        c.fillStyle = "#d97706"; c.fill();
        c.strokeStyle = "#ffffff"; c.lineWidth = 2; c.stroke();
      }
    }

    if (corrScatRo) {
      const rTxt = ols && Number.isFinite(ols.r) ? fmtCorrSigned(ols.r, 2) : "\u2014";
      const r2Txt = ols && Number.isFinite(ols.r2) ? `${(ols.r2 * 100).toFixed(0)}%` : "\u2014";
      const bTxt = ols && Number.isFinite(ols.beta) ? ols.beta.toFixed(2) : "\u2014";
      const hTxt = corrHoverIdx >= s && corrHoverIdx < e ? ` \u00b7 ${keys[corrHoverIdx]}` : "";
      corrScatRo.textContent = `Scatter & OLS \u00b7 r=${rTxt}  R\u00b2=${r2Txt}  \u03b2=${bTxt}${hTxt}`;
    }
  }

  function drawAllCorr(statsDirty = true) {
    if (!corrModal || corrModal.hidden) return;
    if (statsDirty || corrStatsDirty || !corrLastStats) {
      corrStatsDirty = false;
      updateCorrStats();
    }
    if (corrRollCanvas) {
      const { c, w, h } = setupCorrCanvas(corrRollCanvas);
      drawCorrRollTo(c, w, h);
    }
    if (corrNormCanvas) {
      const { c, w, h } = setupCorrCanvas(corrNormCanvas);
      drawCorrNormTo(c, w, h);
    }
    if (corrScatCanvas) {
      const { c, w, h } = setupCorrCanvas(corrScatCanvas);
      drawCorrScatTo(c, w, h);
    }
  }

  function scheduleCorrDraw(statsDirty = true) {
    if (statsDirty) corrStatsDirty = true;
    if (corrRafId) return;
    corrRafId = requestAnimationFrame(() => {
      corrRafId = 0;
      const dirty = corrStatsDirty;
      drawAllCorr(dirty);
    });
  }

  async function refreshCorrData(resetRange = false) {
    if (!corrSymA || !corrSymB) return;
    const gen = ++corrLoadGen;
    if (corrSymALbl) corrSymALbl.textContent = corrSymA.label;
    if (corrSymBLbl) corrSymBLbl.textContent = corrSymB.label;
    if (corrOverlayEl) {
      corrOverlayEl.textContent = `Loading ${corrSymA.label} & ${corrSymB.label} history\u2026`;
      corrOverlayEl.hidden = false;
    }
    try {
      const [rowsA, rowsB] = await Promise.all([fetchCorrDailyRows(corrSymA), fetchCorrDailyRows(corrSymB)]);
      if (gen !== corrLoadGen) return;
      corrRawA = rowsA;
      corrRawB = rowsB;
      recomputeCorrSeries(resetRange);
      if (!corrSeries || corrSeries.keys.length < 3) {
        if (corrOverlayEl) {
          corrOverlayEl.textContent = `Insufficient overlapping daily history between ${corrSymA.label} and ${corrSymB.label}.`;
          corrOverlayEl.hidden = false;
        }
        drawAllCorr();
        return;
      }
      if (corrOverlayEl) corrOverlayEl.hidden = true;
      drawAllCorr();
    } catch (_) {
      if (gen !== corrLoadGen) return;
      if (corrOverlayEl) {
        corrOverlayEl.textContent = `Could not load historical data for ${corrSymA.label} / ${corrSymB.label}.`;
        corrOverlayEl.hidden = false;
      }
    }
  }

  function closeCorrPicker() {
    corrPickSide = null;
    if (corrPickPop) corrPickPop.hidden = true;
  }

  function closeCorrModal() {
    closeCorrPicker();
    if (corrModal) corrModal.hidden = true;
    corrDrag = null;
  }

  function closeCorrModalOrPicker() {
    if (corrPickPop && !corrPickPop.hidden) { closeCorrPicker(); return; }
    closeCorrModal();
  }

  function renderCorrPickerList() {
    if (!corrPickList || !corrPickSearch) return;
    ensureStocksParsed();
    const raw = corrPickSearch.value.trim();
    corrPickList.innerHTML = "";
    let pool = [];
    if (!raw) {
      pool = [
        ...POPULAR_COINS.slice(0, 6),
        ...US_INDEX_DEFS.slice(0, 4),
        US_INDEX_DEFS[US_INDEX_DEFS.length - 1],
        ...POPULAR_STOCKS.slice(0, 5),
        ...FX_POPULAR.slice(0, 3),
        ...FUT_POPULAR.slice(0, 4),
        COMMODITY_INDEX_DEFS[0], COMMODITY_INDEX_DEFS[3],
        ...SENTIMENT_INDEX_DEFS,
        ...INDEX_DEFS.slice(0, 3),
        INDEX_DEFS[12], INDEX_DEFS[17],
        CRYPTO_INST_INDEX_DEFS[0], CRYPTO_INST_INDEX_DEFS[2],
      ];
    } else {
      const u = raw.toUpperCase();
      const q = normNoDot(u), qDot = normQuery(u.replace(/[-$]/g, ".")), qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q, qL = raw.toLowerCase();
      const seen = new Set();
      const scored = [];
      for (const arr of [SENTIMENT_INDEX_DEFS, CRYPTO_BENCH_DEFS, CRYPTO_INST_INDEX_DEFS, DEFI_INDEX_DEFS, INDEX_DEFS, US_INDEX_DEFS, COMMODITY_INDEX_DEFS, GLOBAL_INDEX_DEFS, POPULAR_COINS, HL_XYZ_POPULAR, POPULAR_STOCKS, POPULAR_HK_STOCKS, POPULAR_CN_STOCKS, FX_POPULAR, FUT_DEFS, allCoinbaseProducts, allHlXyzSymbols, allFx, allUsStocks, allHkStocks, allCnStocks]) {
        for (const s of arr) {
          if (seen.has(s.id)) continue;
          const sc = matchScore(s, q, qDot, qBase, qL, false);
          if (sc >= 0) { seen.add(s.id); scored.push({ s, sc, len: s.label.length }); }
        }
      }
      if ((u.startsWith("XYZ:") || u.startsWith("HL:")) && typeof getOrCreateDynamicHlXyz === "function") {
        const dynHl = getOrCreateDynamicHlXyz(u);
        if (dynHl && !seen.has(dynHl.id)) { seen.add(dynHl.id); scored.unshift({ s: dynHl, sc: -1, len: dynHl.label.length }); }
      }
      scored.sort((a, b) => a.sc - b.sc || a.len - b.len);
      pool = scored.slice(0, 45).map((x) => x.s);
    }
    const curId = corrPickSide === "a" ? (corrSymA && corrSymA.id) : corrPickSide === "b" ? (corrSymB && corrSymB.id) : (volSym && volSym.id);
    for (const s of pool) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pop-item" + (s.id === curId ? " active" : "");
      const spId = document.createElement("span");
      spId.className = "sym-id"; spId.textContent = s.label;
      const spDesc = document.createElement("span");
      spDesc.className = "sym-desc"; spDesc.style.maxWidth = "165px"; spDesc.textContent = s.desc || s.source;
      b.append(spId, spDesc);
      b.addEventListener("click", () => {
        const side = corrPickSide;
        closeCorrPicker();
        if (side === "vol") {
          volSym = s;
          refreshVolData(true);
          return;
        }
        if (side === "a") corrSymA = s;
        else corrSymB = s;
        refreshCorrData(true);
      });
      corrPickList.appendChild(b);
    }
  }

  function openCorrPicker(side, anchorEl) {
    if (!corrPickPop || !anchorEl) return;
    if (corrPickSide === side && !corrPickPop.hidden) { closeCorrPicker(); return; }
    corrPickSide = side;
    if (productsFetchState === "idle") loadCoinbaseProducts();
    if (hlProductsFetchState === "idle" && typeof loadHlXyzProducts === "function") loadHlXyzProducts();
    const r = anchorEl.getBoundingClientRect();
    corrPickPop.hidden = false;
    corrPickPop.style.left = `${Math.max(8, Math.min(window.innerWidth - 288, r.left))}px`;
    corrPickPop.style.top = `${Math.min(window.innerHeight - 320, r.bottom + 4)}px`;
    if (corrPickSearch) { corrPickSearch.value = ""; renderCorrPickerList(); corrPickSearch.focus(); }
  }

  function openCorrModal(symAOpt = null, symBOpt = null) {
    if (!corrModal) return;
    closeAllPopovers();
    if (symAOpt) {
      corrSymA = symAOpt;
    } else if (!corrSymA) {
      corrSymA = !replayBlind && activeSymbol ? activeSymbol : resolveInitialSymbol("BTC-USD");
    } else if (!symBOpt && !replayBlind && activeSymbol && corrSymA.id !== activeSymbol.id && (!corrSymB || corrSymB.id !== activeSymbol.id)) {
      corrSymA = activeSymbol;
    }
    if (symBOpt) {
      corrSymB = symBOpt;
    } else if (!corrSymB || corrSymB.id === corrSymA.id) {
      if (compareList.length > 0 && compareList[0].sym.id !== corrSymA.id) {
        corrSymB = compareList[0].sym;
      } else {
        corrSymB = resolveInitialSymbol(corrSymA.id === ".SPX" ? "BTC-USD" : ".SPX");
      }
    }
    corrModal.hidden = false;
    refreshCorrData(true);
  }

  function exportCorrPng() {
    if (!corrSeries || !corrSymA || !corrSymB) return;
    const W = 1600, H = 960;
    const out = document.createElement("canvas");
    out.width = W; out.height = H;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    // Header bar
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, W, 68);
    ctx.strokeStyle = "#e2e8f0"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, 68.5); ctx.lineTo(W, 68.5); ctx.stroke();
    ctx.fillStyle = "#0f172a";
    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    const st = corrLastStats;
    const pngTier = st ? corrTierInfo(st.ols.r) : null;
    ctx.fillText(`Correlation: ${corrSymA.label} vs ${corrSymB.label}${pngTier ? `  \u2014  ${pngTier.full}` : ""}`, 22, 26);
    ctx.fillStyle = "#475569";
    ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, monospace';
    const statLine = st
      ? `${corrTf} \u00b7 W=${corrSeries.w} \u00b7 ${corrMode} \u00b7 Rolling r=${fmtCorrSigned(st.lastRoll, 2)} \u00b7 Overall r=${fmtCorrSigned(st.ols.r, 2)} \u00b7 R\u00b2=${Number.isFinite(st.ols.r2) ? (st.ols.r2 * 100).toFixed(1) + "%" : "\u2014"} \u00b7 \u03b2=${Number.isFinite(st.ols.beta) ? st.ols.beta.toFixed(2) : "\u2014"} \u00b7 ${corrSeries.keys[corrViewStart]} \u2013 ${corrSeries.keys[corrViewEnd - 1]}`
      : "";
    ctx.fillText(statLine, 22, 50);

    // Render sub-charts cleanly onto composite canvas
    const topH = 470, botY = 68 + topH, botH = H - botY, leftW = Math.round(W * 0.58), rightW = W - leftW;
    const savedHover = corrHoverIdx;
    corrHoverIdx = -1;
    ctx.save(); ctx.translate(0, 68); drawCorrRollTo(ctx, W, topH);
    ctx.fillStyle = "#334155"; ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`Rolling ${corrSeries.w}-bar Correlation (${corrMode})`, 14, 6);
    ctx.restore();
    ctx.save(); ctx.translate(0, botY); drawCorrNormTo(ctx, leftW, botH);
    ctx.fillStyle = "#334155"; ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`Rebased % Performance \u00b7 ${corrSymA.label} (blue) vs ${corrSymB.label} (amber)`, 14, 6);
    ctx.restore();
    ctx.save(); ctx.translate(leftW, botY); drawCorrScatTo(ctx, rightW, botH);
    ctx.fillStyle = "#334155"; ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`Scatter & OLS Regression`, 14, 6);
    ctx.restore();
    corrHoverIdx = savedHover;

    ctx.strokeStyle = "#cbd5e1"; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, botY + 0.5); ctx.lineTo(W, botY + 0.5);
    ctx.moveTo(leftW + 0.5, botY); ctx.lineTo(leftW + 0.5, H);
    ctx.stroke();

    const clean = (s) => s.replace(/[^A-Za-z0-9._-]+/g, "_");
    const fname = `correlation_${clean(corrSymA.label)}_vs_${clean(corrSymB.label)}_${corrTf}.png`;
    const dataUrl = out.toDataURL("image/png");
    if (typeof androidSaveDataUrl === "function" && androidSaveDataUrl(fname, dataUrl)) {
      showToast(`Exported ${fname}`);
      return;
    }
    const a = document.createElement("a");
    a.download = fname;
    a.href = dataUrl;
    a.click();
    showToast(`Exported ${a.download}`);
  }

  // Interactive events for Correlation Chart
  if (corrBtn) corrBtn.addEventListener("click", (e) => { e.stopPropagation(); openCorrModal(); });
  if (corrCloseBtn) corrCloseBtn.addEventListener("click", closeCorrModal);
  if (corrExportBtn) corrExportBtn.addEventListener("click", exportCorrPng);
  if (corrModal) {
    corrModal.addEventListener("click", (e) => {
      if (e.target === corrModal) closeCorrModal();
      else if (corrPickPop && !corrPickPop.hidden && !e.target.closest("#corr-pick-pop") && !e.target.closest(".corr-sym-btn")) closeCorrPicker();
    });
  }
  if (corrSymABtn) corrSymABtn.addEventListener("click", (e) => { e.stopPropagation(); openCorrPicker("a", corrSymABtn); });
  if (corrSymBBtn) corrSymBBtn.addEventListener("click", (e) => { e.stopPropagation(); openCorrPicker("b", corrSymBBtn); });
  if (corrSwapBtn) {
    corrSwapBtn.addEventListener("click", () => {
      const tmp = corrSymA; corrSymA = corrSymB; corrSymB = tmp;
      const tmpR = corrRawA; corrRawA = corrRawB; corrRawB = tmpR;
      if (corrSymALbl && corrSymA) corrSymALbl.textContent = corrSymA.label;
      if (corrSymBLbl && corrSymB) corrSymBLbl.textContent = corrSymB.label;
      recomputeCorrSeries(false);
      drawAllCorr();
    });
  }
  if (corrPickSearch) {
    corrPickSearch.addEventListener("input", renderCorrPickerList);
    corrPickSearch.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); closeCorrPicker(); }
      else if (e.key === "Enter") {
        const first = corrPickList && corrPickList.querySelector(".pop-item");
        if (first) first.click();
      }
    });
  }
  if (corrTfSeg) {
    corrTfSeg.querySelectorAll("[data-ctf]").forEach((b) => b.addEventListener("click", () => {
      if (corrTf === b.dataset.ctf) return;
      corrTf = b.dataset.ctf;
      corrTfSeg.querySelectorAll("[data-ctf]").forEach((x) => x.classList.toggle("active", x === b));
      // Adjust default window gently for 1M if user hadn't manually lowered it below 24
      if (corrTf === "1M" && corrWin > 36) setCorrWindow(12, false);
      else if (corrTf === "1W" && corrWin > 52) setCorrWindow(26, false);
      else if (corrTf === "1D" && corrWin < 20) setCorrWindow(60, false);
      recomputeCorrSeries(true);
      drawAllCorr();
    }));
  }
  function setCorrWindow(val, redraw = true) {
    const w = Math.max(5, Math.min(500, Math.round(Number(val)) || 60));
    corrWin = w;
    if (corrWinIn) corrWinIn.value = String(w);
    if (corrModal) corrModal.querySelectorAll("[data-cwin]").forEach((b) => b.classList.toggle("active", Number(b.dataset.cwin) === w));
    if (redraw) { recomputeCorrSeries(false); drawAllCorr(); }
  }
  if (corrModal) {
    corrModal.querySelectorAll("[data-cwin]").forEach((b) => b.addEventListener("click", () => setCorrWindow(b.dataset.cwin, true)));
  }
  if (corrWinIn) {
    corrWinIn.addEventListener("change", () => setCorrWindow(corrWinIn.value, true));
    corrWinIn.addEventListener("keydown", (e) => { if (e.key === "Enter") setCorrWindow(corrWinIn.value, true); });
  }
  if (corrModeSeg) {
    corrModeSeg.querySelectorAll("[data-cmode]").forEach((b) => b.addEventListener("click", () => {
      if (corrMode === b.dataset.cmode) return;
      corrMode = b.dataset.cmode;
      corrModeSeg.querySelectorAll("[data-cmode]").forEach((x) => x.classList.toggle("active", x === b));
      recomputeCorrSeries(false);
      drawAllCorr();
    }));
  }
  if (corrRngSeg) {
    corrRngSeg.querySelectorAll("[data-crng]").forEach((b) => b.addEventListener("click", () => applyCorrRange(b.dataset.crng, true)));
  }

  // Synced hover, wheel-zoom, drag-pan & double-click reset on both time-series canvases
  const bindCorrTsCanvas = (cv) => {
    if (!cv) return;
    cv.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !corrSeries) return;
      cv.setPointerCapture(e.pointerId);
      corrDrag = { startX: e.clientX, origStart: corrViewStart, origEnd: corrViewEnd, w: Math.max(10, cv.clientWidth - 72) };
    });
    cv.addEventListener("pointermove", (e) => {
      if (!corrSeries || corrViewEnd <= corrViewStart) return;
      const rect = cv.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const plotW = Math.max(10, rect.width - 72);
      if (corrDrag) {
        const span = corrDrag.origEnd - corrDrag.origStart;
        const shift = Math.round(((corrDrag.startX - e.clientX) / corrDrag.w) * span);
        const n = corrSeries.keys.length;
        const ns = Math.max(0, Math.min(n - span, corrDrag.origStart + shift));
        corrViewStart = ns;
        corrViewEnd = ns + span;
        corrRange = "CUSTOM";
        if (corrRngSeg) corrRngSeg.querySelectorAll("[data-crng]").forEach((b) => b.classList.remove("active"));
        scheduleCorrDraw(true);
        return;
      }
      const nextIdx = corrXToIdx(x, 12, plotW, corrViewStart, corrViewEnd);
      if (nextIdx !== corrHoverIdx) { corrHoverIdx = nextIdx; scheduleCorrDraw(false); }
    });
    const endDrag = () => { corrDrag = null; };
    cv.addEventListener("pointerup", endDrag);
    cv.addEventListener("pointercancel", endDrag);
    cv.addEventListener("pointerleave", () => {
      corrDrag = null;
      if (corrHoverIdx !== -1) { corrHoverIdx = -1; scheduleCorrDraw(false); }
    });
    cv.addEventListener("wheel", (e) => {
      if (!corrSeries || corrSeries.keys.length <= 12) return;
      e.preventDefault();
      const rect = cv.getBoundingClientRect();
      const plotW = Math.max(10, rect.width - 72);
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - 12) / plotW));
      const n = corrSeries.keys.length;
      const span = corrViewEnd - corrViewStart;
      const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;
      const nextSpan = Math.max(12, Math.min(n, Math.round(span * factor)));
      if (nextSpan === span) return;
      const anchor = corrViewStart + frac * span;
      let ns = Math.round(anchor - frac * nextSpan);
      ns = Math.max(0, Math.min(n - nextSpan, ns));
      corrViewStart = ns;
      corrViewEnd = ns + nextSpan;
      corrRange = "CUSTOM";
      if (corrRngSeg) corrRngSeg.querySelectorAll("[data-crng]").forEach((b) => b.classList.remove("active"));
      scheduleCorrDraw(true);
    }, { passive: false });
    cv.addEventListener("dblclick", () => applyCorrRange("ALL", true));
  };
  bindCorrTsCanvas(corrRollCanvas);
  bindCorrTsCanvas(corrNormCanvas);

  // Bidirectional hover on Scatter canvas -> highlights matching date on time-series charts
  if (corrScatCanvas) {
    corrScatCanvas.addEventListener("pointermove", (e) => {
      if (!corrScatPts.length) return;
      const rect = corrScatCanvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      let best = -1, bestD2 = 18 * 18;
      for (let i = 0; i < corrScatPts.length; i++) {
        const dx = corrScatPts[i].px - mx, dy = corrScatPts[i].py - my;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; best = corrScatPts[i].idx; }
      }
      if (best !== corrHoverIdx) { corrHoverIdx = best; scheduleCorrDraw(false); }
    });
    corrScatCanvas.addEventListener("pointerleave", () => {
      if (corrHoverIdx !== -1) { corrHoverIdx = -1; scheduleCorrDraw(false); }
    });
  }
  const corrBodyEl = document.getElementById("corr-body");
  if (corrBodyEl) new ResizeObserver(() => { if (corrModal && !corrModal.hidden) scheduleCorrDraw(false); }).observe(corrBodyEl);
