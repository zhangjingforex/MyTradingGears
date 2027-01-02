  // --- Volatility Chart (single symbol across 1H / 4H / 1D / 1W / 1M timeframes) ---
  const volBtn = document.getElementById("vol-btn");
  const volModal = document.getElementById("vol-modal");
  const volCloseBtn = document.getElementById("vol-close");
  const volExportBtn = document.getElementById("vol-export");
  const volSymBtn = document.getElementById("vol-sym-btn");
  const volSymLbl = document.getElementById("vol-sym-lbl");
  const volBadgeEl = document.getElementById("vol-badge");
  const volTfSeg = document.getElementById("vol-tf-seg");
  const volMetSeg = document.getElementById("vol-met-seg");
  const volRngSeg = document.getElementById("vol-rng-seg");
  const volWinIn = document.getElementById("vol-win-in");
  const volMetaEl = document.getElementById("vol-meta");
  const volOverlayEl = document.getElementById("vol-overlay");
  const volMainCanvas = document.getElementById("vol-main-canvas");
  const volPxCanvas = document.getElementById("vol-px-canvas");
  const volSideCanvas = document.getElementById("vol-side-canvas");
  const volMainRo = document.getElementById("vol-main-ro");
  const volPxRo = document.getElementById("vol-px-ro");
  const volSideRo = document.getElementById("vol-side-ro");
  const volSideTabs = document.getElementById("vol-side-tabs");

  const volSt = {
    curK: document.getElementById("vol-st-cur-k"),
    curV: document.getElementById("vol-st-cur-v"),
    curS: document.getElementById("vol-st-cur-s"),
    pctV: document.getElementById("vol-st-pct-v"),
    pctS: document.getElementById("vol-st-pct-s"),
    sigK: document.getElementById("vol-st-sig-k"),
    sigV: document.getElementById("vol-st-sig-v"),
    sigS: document.getElementById("vol-st-sig-s"),
    rngV: document.getElementById("vol-st-rng-v"),
    rngS: document.getElementById("vol-st-rng-s"),
    altV: document.getElementById("vol-st-alt-v"),
    altS: document.getElementById("vol-st-alt-s"),
    maxV: document.getElementById("vol-st-max-v"),
    maxS: document.getElementById("vol-st-max-s"),
  };

  const VOL_TFS = ["1H", "4H", "1D", "1W", "1M"];
  const VOL_DEFAULT_WIN = { "1H": 20, "4H": 20, "1D": 20, "1W": 14, "1M": 10 };
  const VOL_TERM_WINDOWS = [10, 20, 30, 60, 90, 180];
  const VOL_CACHE_MAX = 12;
  const volHourlyCache = new Map();
  let volRafId = 0;
  let volStatsDirty = true;
  let volSym = null;
  let volDailyRows = [];
  let volHourlyRows = [];
  let volHourlyLoadedFor = null; // sym.id once hourly fetch completed or skipped
  let volHourlyLoading = false;
  let volTf = "1D";
  let volMetric = "hv";      // "hv" | "pk" | "atrp"
  let volWin = 20;
  let volWinCustom = false;
  let volRange = "1Y";       // "3M" | "6M" | "1Y" | "2Y" | "5Y" | "ALL" | "CUSTOM"
  let volSideMode = "mtf";   // "mtf" | "term" | "dist"
  let volLoadGen = 0;
  let volSeries = null;
  let volMtfItems = [];
  let volMtfHitRects = [];
  let volMtfHoverTf = null;
  let volViewStart = 0;
  let volViewEnd = 0;
  let volHoverIdx = -1;
  let volDrag = null;
  let volLastStats = null;

  function volFmtUtcHourKey(tsSec) {
    const d = new Date(tsSec * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:00`;
  }

  function volShortAxisKey(key, tf) {
    if (tf === "1H" || tf === "4H") return key.slice(5, 16); // "MM-DD HH:00"
    return key;
  }

  function volNiceStep(span, targetTicks = 4) {
    const raw = Math.max(1e-9, span) / Math.max(1, targetTicks);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  }

  function volMetricName(m) {
    if (m === "pk") return "Parkinson";
    if (m === "atrp") return "ATR%";
    return "HV";
  }

  function volMetricUnit(m) {
    return m === "atrp" ? "%/bar" : "Ann%";
  }

  function volRegimeInfo(pct) {
    if (!Number.isFinite(pct)) return null;
    if (pct >= 90) return { label: t("Extreme High"), cls: "strong-neg" };
    if (pct >= 70) return { label: t("High Volatility"), cls: "med-neg" };
    if (pct >= 30) return { label: t("Normal Volatility"), cls: "med-pos" };
    if (pct >= 10) return { label: t("Low Volatility"), cls: "weak-pos" };
    return { label: t("Compressed (Low)"), cls: "strong-pos" };
  }

  function volBarsPerYear(sym, tf, bars) {
    if (tf === "1M") return 12;
    if (tf === "1W") return 52;
    const daysYr = isFiveDaySymbol(sym) ? 252 : 365;
    if (tf === "1D") return daysYr;
    // Estimate intraday bars/year from elapsed calendar span (>= 14 days) so 23x5 FX/Futures
    // Sunday-wrap sessions aren't distorted by counting UTC calendar days.
    if (bars && bars.length >= 20) {
      const spanDays = (bars[bars.length - 1].ts - bars[0].ts) / DAY_SEC;
      if (spanDays >= 14) {
        const maxPerYr = (tf === "1H" ? 24 : 6) * 365;
        const est = Math.round(((bars.length - 1) / spanDays) * 365.25);
        return Math.max(daysYr, Math.min(maxPerYr, est));
      }
    }
    if (!isFiveDaySymbol(sym)) return tf === "1H" ? 8760 : 2190;
    if (sym && (sym.kind === "fx" || sym.kind === "fut")) return tf === "1H" ? 5796 : 1512;
    return tf === "1H" ? 1638 : 504;
  }

  function volApplyCleanHourlyRows(sym, rawRows) {
    // Anomaly fixes are disabled on timeframes < 1D (hourly)
    return Array.isArray(rawRows) ? rawRows : [];
  }

  function isHourlyCacheRecordFresh(rec, maxAgeMs = 60 * 60 * 1000) {
    if (!rec || !Array.isArray(rec.rows) || !rec.rows.length) return false;
    const age = Date.now() - (Number(rec.savedMs) || 0);
    return age >= 0 && age <= maxAgeMs;
  }

  async function fetchVolHourlyRows(sym, opts = null) {
    if (!sym || !hasHourlyData(sym)) return [];
    const cfg = opts && typeof opts === "object" ? opts : {};
    const cacheOnly = Boolean(cfg.cacheOnly);
    const forceRefresh = Boolean(cfg.forceRefresh);
    const deepHistory = Boolean(cfg.deepHistory);
    const saveToIdb = cfg.saveToIdb !== false;
    const signal = cfg.signal;
    const maxAgeMs = Number.isFinite(cfg.maxAgeMs) ? cfg.maxAgeMs : 60 * 60 * 1000;
    const deepMinBars = sym.provider === "qq" ? 120 : 2100;
    const deepTargetBars = sym.provider === "qq" ? 600 : 2400;

    if (!forceRefresh) {
      if (activeSymbol && sym.id === activeSymbol.id && HOURLY.length >= (deepHistory ? (hourlyExhausted ? 1 : deepMinBars) : 200)) {
        if (cfg.metaOut) cfg.metaOut.fromCache = true;
        return volApplyCleanHourlyRows(sym, HOURLY);
      }
      const cachedSt = symbolCache.get(sym.id);
      if (cachedSt && cachedSt.hourly && cachedSt.hourly.length >= (deepHistory ? (cachedSt.hourlyExhausted ? 1 : deepMinBars) : 200)) {
        if (cfg.metaOut) cfg.metaOut.fromCache = true;
        return volApplyCleanHourlyRows(sym, cachedSt.hourly);
      }
    }
    const cacheKey = `${sym.id}|${utcTodayIso()}`;
    if (!forceRefresh && volHourlyCache.has(cacheKey)) {
      const hit = volHourlyCache.get(cacheKey);
      const hitRows = Array.isArray(hit) ? hit : (hit && Array.isArray(hit.rows) ? hit.rows : []);
      const hitExh = Boolean(hit && hit.exhausted);
      if (hitRows.length >= (deepHistory ? (hitExh ? 1 : deepMinBars) : 120)) {
        volHourlyCache.delete(cacheKey);
        volHourlyCache.set(cacheKey, hit);
        if (cfg.metaOut) cfg.metaOut.fromCache = true;
        return volApplyCleanHourlyRows(sym, hitRows);
      }
    }

    // Check persistent IndexedDB (and optional local server cache) for ALL hourly-capable providers
    const wantHVer = hourlyHistVerFor(sym);
    const requireHVer = usesAltBars(sym);
    let idbRec = null;
    try {
      idbRec = await idbGetRecord("hourly", sym.id);
      if (requireHVer && idbRec && idbRec.histVer !== wantHVer) idbRec = null;
      if ((!idbRec || !Array.isArray(idbRec.rows) || !idbRec.rows.length) && serverSyncEnabled) {
        const srvRec = await serverGetCandleRecord("hourly", sym.id, signal);
        if (srvRec && Array.isArray(srvRec.rows) && srvRec.rows.length && (!requireHVer || srvRec.histVer === wantHVer)) {
          const cleanSrvH = sanitizeHourlyRows(sym, srvRec.rows);
          const strippedH = cleanSrvH.length < srvRec.rows.length;
          idbRec = strippedH ? { ...srvRec, rows: cleanSrvH } : srvRec;
          if (saveToIdb) idbPutRawRecord("hourly", idbRec, requireHVer || strippedH);
        }
      }
      if (idbRec && Array.isArray(idbRec.rows) && idbRec.rows.length) {
        const cleanIdbH = sanitizeHourlyRows(sym, idbRec.rows);
        if (cleanIdbH.length < idbRec.rows.length) {
          idbRec = { ...idbRec, rows: cleanIdbH };
          if (saveToIdb) {
            idbPutRawRecord("hourly", idbRec, true);
            if (serverSyncEnabled) serverPutCandleRecord("hourly", { ...idbRec, overwrite: true });
          }
        }
      }
    } catch (_) {}

    const idbRows = (idbRec && Array.isArray(idbRec.rows) && idbRec.rows.length) ? idbRec.rows : [];
    // Deep hourly history target (~2600 1H bars) guarantees MA5(2048) on 1H and ~220+ bars on 12H for converged MACD
    const minCachedBars = deepHistory
      ? (Boolean(idbRec && idbRec.exhausted) ? 1 : deepMinBars)
      : 120;
    if (cacheOnly) {
      if (idbRows.length > 0) return volApplyCleanHourlyRows(sym, idbRows);
      const cachedSt = symbolCache.get(sym.id);
      if (cachedSt && cachedSt.hourly && cachedSt.hourly.length) return volApplyCleanHourlyRows(sym, cachedSt.hourly);
      if (activeSymbol && sym.id === activeSymbol.id && HOURLY.length) return volApplyCleanHourlyRows(sym, HOURLY);
      return [];
    }
    if (!forceRefresh && idbRows.length >= minCachedBars && isHourlyCacheRecordFresh(idbRec, maxAgeMs)) {
      volHourlyCache.set(cacheKey, { rows: idbRows, exhausted: Boolean(idbRec && idbRec.exhausted) });
      if (volHourlyCache.size > VOL_CACHE_MAX) {
        const oldest = volHourlyCache.keys().next().value;
        volHourlyCache.delete(oldest);
      }
      if (cfg.metaOut) cfg.metaOut.fromCache = true;
      return volApplyCleanHourlyRows(sym, idbRows);
    }

    let rows = [];
    let reachedExhausted = Boolean(!forceRefresh && idbRec && idbRec.exhausted);
    const cur = nowHourTs();
    const byTs = new Map();
    if (!forceRefresh) {
      const seedFrom = (arr) => {
        if (!Array.isArray(arr)) return;
        for (const r of arr) {
          if (r && Number.isFinite(r[0]) && Number.isFinite(r[4]) && r[4] > 0) byTs.set(r[0], r);
        }
      };
      seedFrom(idbRows);
      const cachedSt = symbolCache.get(sym.id);
      if (cachedSt && cachedSt.hourly && cachedSt.hourly.length) seedFrom(cachedSt.hourly);
      if (activeSymbol && sym.id === activeSymbol.id && HOURLY.length) seedFrom(HOURLY);
    }
    let existingEarliest = null;
    let existingLatest = null;
    for (const ts of byTs.keys()) {
      if (existingEarliest === null || ts < existingEarliest) existingEarliest = ts;
      if (existingLatest === null || ts > existingLatest) existingLatest = ts;
    }

    if (sym.provider === "index") {
      try {
        const wantBars = deepHistory ? 5000 : 2500;
        const res = await fetchCryptoIndexApi(sym.id, "hourly", wantBars, signal);
        if (res && Array.isArray(res.rows)) {
          for (let i = 0; i < res.rows.length; i++) byTs.set(res.rows[i][0], res.rows[i]);
          if (res.exhausted) reachedExhausted = true;
        }
      } catch (e) {
        if (signal && signal.aborted) throw e;
      }
      rows = Array.from(byTs.keys()).sort((a, b) => a - b).map((k) => byTs.get(k));
    } else if (sym.provider === "cnbc") {
      let usedAlt = false;
      if (usesAltBars(sym)) {
        try {
          const altRes = await fetchAltBarsApi(sym.id, "hourly", signal);
          if (altRes && altRes.rows.length) {
            rows = altRes.rows;
            reachedExhausted = Boolean(altRes.exhausted);
            usedAlt = true;
          }
        } catch (e) {
          if (signal && signal.aborted) throw e;
        }
      }
      if (!usedAlt) {
        const chunkSec = cnbcHourlyChunkSec(sym);
        const isDeltaOnly = !forceRefresh && existingLatest !== null && (byTs.size >= (deepHistory ? 2100 : 150) || reachedExhausted);
        if (isDeltaOnly) {
          const sTs = Math.max(STOCK_HOURLY_EARLIEST_TS, existingLatest - 2 * HOUR_SEC);
          try {
            const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1H", formatCnbcTs(sTs, true), formatCnbcTs(cur + HOUR_SEC, true), "UTC", signal);
            const { rows: parsed } = parseCnbcHourlyBars(bars, cur + HOUR_SEC, sym);
            for (const r of parsed) byTs.set(r[0], r);
          } catch (e) {
            if (signal && signal.aborted) throw e;
          }
        } else {
          // First refresh tip if we already have older rows, then walk backward until deepTargetBars or exhaustion
          if (existingLatest !== null && cur - existingLatest >= HOUR_SEC) {
            try {
              const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1H", formatCnbcTs(Math.max(STOCK_HOURLY_EARLIEST_TS, existingLatest - 2 * HOUR_SEC), true), formatCnbcTs(cur + HOUR_SEC, true), "UTC", signal);
              const { rows: parsed } = parseCnbcHourlyBars(bars, cur + HOUR_SEC, sym);
              for (const r of parsed) byTs.set(r[0], r);
            } catch (e) {
              if (signal && signal.aborted) throw e;
            }
          }
          const maxChunks = deepHistory ? 10 : 2;
          const targetBars = deepHistory ? deepTargetBars : 900;
          let cEnd = existingEarliest !== null ? (existingEarliest - HOUR_SEC) : (cur + HOUR_SEC);
          let emptyStreak = 0;
          for (let ci = 0; ci < maxChunks && cEnd >= STOCK_HOURLY_EARLIEST_TS; ci++) {
            if (byTs.size >= targetBars) break;
            const cStart = Math.max(STOCK_HOURLY_EARLIEST_TS, cEnd - chunkSec);
            try {
              const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1H", formatCnbcTs(cStart, true), formatCnbcTs(cEnd, true), "UTC", signal);
              const { rows: parsed, minTs } = parseCnbcHourlyBars(bars, cur + HOUR_SEC, sym);
              for (const r of parsed) byTs.set(r[0], r);
              if (!parsed.length) {
                emptyStreak++;
                if (emptyStreak >= 2) { reachedExhausted = true; break; }
              } else {
                emptyStreak = 0;
              }
              const nextFloor = parsed.length >= 1000 && minTs > cStart ? minTs : cStart;
              if (nextFloor >= cEnd) break;
              cEnd = nextFloor - HOUR_SEC;
            } catch (e) {
              if (signal && signal.aborted) throw e;
              break;
            }
          }
        }
        rows = sanitizeHourlyRows(sym, Array.from(byTs.keys()).sort((a, b) => a - b).map((k) => byTs.get(k)));
      }
    } else if (sym.provider === "qq") {
      const vm = typeof sym.volMult === "number" ? sym.volMult : 100;
      const resp = await fetchWithTimeout(`${QQ_HOURLY_API}?param=${encodeURIComponent(sym.qqSym)},m60,,1000`, { cache: "no-store", signal }, 25000);
      if (resp.ok) {
        const j = await resp.json();
        const sd = j && j.data && typeof j.data === "object" ? j.data[sym.qqSym] : null;
        const arr = sd && typeof sd === "object" && Array.isArray(sd.m60) ? sd.m60 : [];
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (!Array.isArray(b) || b.length < 5) continue;
          const s = String(b[0] || "").replace(/\D/g, "");
          if (s.length < 12) continue;
          const ts = Math.round((Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12)) / 1000 - 9 * 3600) / HOUR_SEC) * HOUR_SEC;
          const o = Number(b[1]), c = Number(b[2]), h = Number(b[3]), l = Number(b[4]), v = Number(b[5]);
          if (!Number.isFinite(c) || c <= 0) continue;
          const op = Number.isFinite(o) && o > 0 ? o : c;
          const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
          const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
          byTs.set(ts, [ts, op, hi, lo, c, Number.isFinite(v) && v >= 0 ? v * vm : 0]);
        }
        rows = sanitizeHourlyRows(sym, Array.from(byTs.keys()).sort((a, b) => a - b).map((k) => byTs.get(k)));
        reachedExhausted = true;
      } else {
        rows = sanitizeHourlyRows(sym, Array.from(byTs.keys()).sort((a, b) => a - b).map((k) => byTs.get(k)));
      }
    } else if (sym.provider === "hyperliquid" && typeof fetchHlCandles === "function") {
      const wantBars = deepHistory ? 4500 : 1200;
      const startMs = Math.max(0, (cur - wantBars * HOUR_SEC) * 1000);
      try {
        const fetched = await fetchHlCandles(sym.hlCoin, "1h", startMs, (cur + HOUR_SEC) * 1000, signal);
        for (let i = 0; i < fetched.length; i++) byTs.set(fetched[i][0], fetched[i]);
        if (fetched.length < wantBars - 24) reachedExhausted = true;
      } catch (e) {
        if (signal && signal.aborted) throw e;
      }
      rows = Array.from(byTs.keys()).sort((a, b) => a - b).map((k) => byTs.get(k));
    } else {
      const targetBars = deepHistory ? 2600 : 850;
      const isDeltaOnly = !forceRefresh && existingLatest !== null && (byTs.size >= (deepHistory ? 2400 : 450) || reachedExhausted);
      // 1) Fetch recent delta tip if we already have cached history
      if (existingLatest !== null && existingLatest < cur - HOUR_SEC) {
        let tipEnd = cur;
        const tipChunks = isDeltaOnly ? 3 : 2;
        for (let i = 0; i < tipChunks && tipEnd > existingLatest; i++) {
          const tipStart = Math.max(existingLatest - HOUR_SEC, tipEnd - (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC);
          try {
            const payload = await fetchCoinbaseCandles(sym.id, HOUR_SEC, tipStart, tipEnd, signal || null, { healStale: true });
            const parsed = parseHourlyPayload(payload, cur);
            for (const r of parsed) byTs.set(r[0], r);
            tipEnd = tipStart - HOUR_SEC;
            if (tipEnd > existingLatest && i < tipChunks - 1) await sleep(50);
          } catch (e) {
            if (signal && signal.aborted) throw e;
            break;
          }
        }
      }
      // 2) Walk backwards to collect full deep hourly history (up to 10 chunks = ~3000 1H bars)
      if (!isDeltaOnly && byTs.size < targetBars) {
        let cEnd = existingEarliest !== null ? (existingEarliest - HOUR_SEC) : cur;
        const maxChunks = deepHistory ? 10 : 3;
        let emptyStreak = 0;
        for (let i = 0; i < maxChunks && byTs.size < targetBars && cEnd >= EARLIEST_TS; i++) {
          const cStart = Math.max(EARLIEST_TS, cEnd - (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC);
          try {
            const payload = await fetchCoinbaseCandles(sym.id, HOUR_SEC, cStart, cEnd, signal || null, { healStale: true });
            const parsed = parseHourlyPayload(payload, cur);
            if (!parsed.length) {
              emptyStreak++;
              if (emptyStreak >= 2) { reachedExhausted = true; break; }
            } else {
              emptyStreak = 0;
              for (const r of parsed) byTs.set(r[0], r);
            }
            cEnd = cStart - HOUR_SEC;
            if (i < maxChunks - 1 && byTs.size < targetBars) await sleep(50);
          } catch (e) {
            if (signal && signal.aborted) throw e;
            break;
          }
        }
      }
      rows = Array.from(byTs.keys()).sort((a, b) => a - b).map((k) => byTs.get(k));
    }

    if (rows.length > 0) {
      if (rows.length > IDB_MAX_HOURLY_ROWS) rows = rows.slice(rows.length - IDB_MAX_HOURLY_ROWS);
      if (saveToIdb && supportsCandleCache(sym)) {
        const runPostHourly = async () => {
          const rec = {
            id: sym.id,
            rows,
            altFixes: idbRec && Array.isArray(idbRec.altFixes) ? idbRec.altFixes : undefined,
            earliestTs: rows[0][0],
            latestTs: rows[rows.length - 1][0],
            exhausted: Boolean(reachedExhausted || sym.provider === "qq"),
            histVer: wantHVer,
            savedMs: Date.now(),
            overwrite: Boolean(forceRefresh || requireHVer),
          };
          await idbPutRawRecord("hourly", rec, Boolean(forceRefresh || requireHVer));
          if (serverSyncEnabled) serverPutCandleRecord("hourly", rec);
          if (typeof saveHourlyIndicatorsForSymbol === "function") {
            await saveHourlyIndicatorsForSymbol(sym, rows).catch(() => {});
          }
        };
        if (cfg.useSyncCpuLock && typeof withSyncCpuLock === "function") {
          await withSyncCpuLock(signal, runPostHourly);
        } else {
          await runPostHourly();
        }
      }
      volHourlyCache.set(cacheKey, { rows, exhausted: Boolean(reachedExhausted || sym.provider === "qq") });
      if (volHourlyCache.size > VOL_CACHE_MAX) {
        const oldest = volHourlyCache.keys().next().value;
        volHourlyCache.delete(oldest);
      }
    }
    return volApplyCleanHourlyRows(sym, rows);
  }

  function volBuildTfBars(tf, dailyRows, hourlyRows) {
    const out = [];
    if (tf === "1H" || tf === "4H") {
      if (!hourlyRows || !hourlyRows.length) return out;
      const stepSec = tf === "4H" ? 4 * HOUR_SEC : HOUR_SEC;
      let cur = null;
      for (let i = 0; i < hourlyRows.length; i++) {
        const r = hourlyRows[i];
        const ts = Number(r[0]), o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), v = Number(r[5]) || 0;
        if (!Number.isFinite(ts) || !Number.isFinite(c) || c <= 0) continue;
        const op = Number.isFinite(o) && o > 0 ? o : c;
        const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
        const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
        const bTs = Math.floor(ts / stepSec) * stepSec;
        if (cur && cur.ts === bTs) {
          if (hi > cur.h) cur.h = hi;
          if (lo < cur.l) cur.l = lo;
          cur.c = c;
          cur.v += v;
        } else {
          cur = { key: volFmtUtcHourKey(bTs), ts: bTs, o: op, h: hi, l: lo, c, v };
          out.push(cur);
        }
      }
      return out;
    }
    if (!dailyRows || !dailyRows.length) return out;
    let cur = null;
    for (let i = 0; i < dailyRows.length; i++) {
      const r = dailyRows[i];
      const dk = r[0];
      const o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), v = Number(r[5]) || 0;
      if (!dk || !Number.isFinite(c) || c <= 0) continue;
      const op = Number.isFinite(o) && o > 0 ? o : c;
      const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
      const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
      const key = tf === "1D" ? dk : tf === "1M" ? dk.slice(0, 7) : bucketKey(dk, "1W");
      if (cur && cur.key === key) {
        if (hi > cur.h) cur.h = hi;
        if (lo < cur.l) cur.l = lo;
        cur.c = c;
        cur.v += v;
      } else {
        const ts = tsFromDateIso(key.length === 7 ? `${key}-01` : key);
        cur = { key, ts, o: op, h: hi, l: lo, c, v };
        out.push(cur);
      }
    }
    return out;
  }

  function computeVolSeries(sym, tf, bars, winReq) {
    const n = bars.length;
    const w = Math.max(3, Math.min(365, Math.round(winReq) || 20));
    const bpy = volBarsPerYear(sym, tf, bars);
    const annScale = Math.sqrt(bpy) * 100;
    const keys = new Array(n);
    const close = new Array(n);
    const ret = new Array(n);
    const logRet = new Array(n);
    const pkSq = new Array(n);
    const tr = new Array(n);
    let rangeCnt = 0;
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      keys[i] = b.key;
      close[i] = b.c;
      if (b.h > b.l && (b.h - b.l) / Math.max(1e-12, b.c) > 1e-7) rangeCnt++;
      if (i > 0 && bars[i - 1].c > 0 && b.c > 0) {
        ret[i] = ((b.c - bars[i - 1].c) / bars[i - 1].c) * 100;
        logRet[i] = Math.log(b.c / bars[i - 1].c);
      } else {
        ret[i] = NaN;
        logRet[i] = NaN;
      }
      pkSq[i] = b.h >= b.l && b.l > 0 ? Math.pow(Math.log(b.h / b.l), 2) : NaN;
      const prevC = i > 0 ? bars[i - 1].c : b.o;
      tr[i] = Math.max(b.h - b.l, Math.abs(b.h - prevC), Math.abs(b.l - prevC));
    }
    const hasRange = !Boolean(sym && sym.closeOnly) && n > 0 && (rangeCnt / n) >= 0.25;
    const hv = new Array(n).fill(NaN);
    const pk = new Array(n).fill(NaN);
    const atrp = new Array(n).fill(NaN);
    const minValid = Math.max(3, Math.ceil(w * 0.75));
    const pkDenom = 4 * Math.LN2;
    let atrVal = NaN;
    for (let i = w - 1; i < n; i++) {
      // Wilder RMA for ATR% (matches main chart ATR indicator)
      if (i === w - 1) {
        let trSum = 0;
        for (let j = 0; j < w; j++) trSum += tr[j];
        atrVal = trSum / w;
      } else {
        atrVal = (atrVal * (w - 1) + tr[i]) / w;
      }
      if (bars[i].c > 0 && Number.isFinite(atrVal)) {
        atrp[i] = (atrVal / bars[i].c) * 100;
      }
      if (hasRange) {
        let pkSum = 0, pkCnt = 0;
        for (let j = i - w + 1; j <= i; j++) {
          if (Number.isFinite(pkSq[j])) { pkSum += pkSq[j]; pkCnt++; }
        }
        if (pkCnt >= minValid) {
          pk[i] = Math.sqrt((pkSum / pkCnt) / pkDenom) * annScale;
        }
      }
      // HV uses log-returns (logRet[0] is NaN), so first full w-observation window ends at i = w
      if (i >= w) {
        let s1 = 0, s2 = 0, cnt = 0;
        for (let j = i - w + 1; j <= i; j++) {
          const lr = logRet[j];
          if (Number.isFinite(lr)) { s1 += lr; s2 += lr * lr; cnt++; }
        }
        if (cnt >= minValid && cnt > 1) {
          const mean = s1 / cnt;
          const variance = Math.max(0, (s2 - cnt * mean * mean) / (cnt - 1));
          hv[i] = Math.sqrt(variance) * annScale;
        }
      }
    }
    return { sym, tf, w, bpy, hasRange, bars, keys, close, ret, hv, pk, atrp };
  }

  function volActiveArr(ser = volSeries) {
    if (!ser) return [];
    if (volMetric === "pk") return ser.pk;
    if (volMetric === "atrp") return ser.atrp;
    return ser.hv;
  }

  function computeVolMtfSummary() {
    if (!volSym) { volMtfItems = []; return; }
    const hourlyAvail = hasHourlyData(volSym);
    const items = [];
    for (const tf of VOL_TFS) {
      const isIntraday = tf === "1H" || tf === "4H";
      if (isIntraday && !hourlyAvail) {
        items.push({ tf, win: VOL_DEFAULT_WIN[tf], status: "na", cur: NaN, avg: NaN, pct: NaN, bars: 0 });
        continue;
      }
      if (isIntraday && volHourlyLoading && volHourlyRows.length === 0) {
        items.push({ tf, win: VOL_DEFAULT_WIN[tf], status: "loading", cur: NaN, avg: NaN, pct: NaN, bars: 0 });
        continue;
      }
      const bars = volBuildTfBars(tf, volDailyRows, volHourlyRows);
      const win = tf === volTf ? volWin : Math.min(VOL_DEFAULT_WIN[tf], Math.max(3, Math.floor(bars.length * 0.6)));
      if (bars.length < win + 2) {
        items.push({ tf, win, status: "short", cur: NaN, avg: NaN, pct: NaN, bars: bars.length });
        continue;
      }
      const ser = computeVolSeries(volSym, tf, bars, win);
      const arr = volActiveArr(ser);
      let cur = NaN, sum = 0, cnt = 0, le = 0;
      for (let i = 0; i < arr.length; i++) {
        if (Number.isFinite(arr[i])) { cur = arr[i]; sum += arr[i]; cnt++; }
      }
      if (cnt > 0 && Number.isFinite(cur)) {
        for (let i = 0; i < arr.length; i++) {
          if (Number.isFinite(arr[i]) && arr[i] <= cur) le++;
        }
      }
      items.push({
        tf,
        win,
        status: cnt > 0 ? "ok" : "short",
        cur,
        avg: cnt > 0 ? sum / cnt : NaN,
        pct: cnt > 0 ? (le / cnt) * 100 : NaN,
        bars: bars.length,
        bpy: ser.bpy,
      });
    }
    volMtfItems = items;
  }

  function syncVolTfButtons() {
    if (!volTfSeg) return;
    const allowHourly = Boolean(volSym && hasHourlyData(volSym));
    volTfSeg.querySelectorAll("[data-vtf]").forEach((b) => {
      const isH = b.dataset.vtf === "1H" || b.dataset.vtf === "4H";
      b.disabled = isH && !allowHourly;
      b.title = b.disabled ? "Hourly bars unavailable for this daily-only index" : `Show ${b.dataset.vtf} volatility`;
      b.classList.toggle("active", b.dataset.vtf === volTf);
    });
  }

  function syncVolWinUi() {
    if (volWinIn) volWinIn.value = String(volWin);
    if (volModal) volModal.querySelectorAll("[data-vwin]").forEach((b) => b.classList.toggle("active", Number(b.dataset.vwin) === volWin));
  }

  function recomputeVolSeries(resetRange = false) {
    if (!volSym) { volSeries = null; volMtfItems = []; return; }
    const bars = volBuildTfBars(volTf, volDailyRows, volHourlyRows);
    volSeries = computeVolSeries(volSym, volTf, bars, volWin);
    computeVolMtfSummary();
    volHoverIdx = -1;
    const n = volSeries.keys.length;
    if (resetRange || volRange !== "CUSTOM") applyVolRange(volRange, false);
    else {
      volViewEnd = Math.min(n, Math.max(12, volViewEnd));
      volViewStart = Math.max(0, Math.min(volViewStart, Math.max(0, volViewEnd - 12)));
    }
  }

  function applyVolRange(rng, doDraw = true) {
    volRange = rng;
    if (volRngSeg) {
      volRngSeg.querySelectorAll("[data-vrng]").forEach((b) => b.classList.toggle("active", b.dataset.vrng === rng));
    }
    if (!volSeries || !volSeries.bars.length) {
      volViewStart = 0; volViewEnd = 0;
      if (doDraw) drawAllVol();
      return;
    }
    const bars = volSeries.bars;
    const n = bars.length;
    volViewEnd = n;
    if (rng === "ALL" || rng === "CUSTOM") {
      volViewStart = 0;
    } else {
      const daysMap = { "3M": 92, "6M": 183, "1Y": 365, "2Y": 730, "5Y": 1826 };
      const cutTs = bars[n - 1].ts - (daysMap[rng] || 365) * DAY_SEC;
      let idx = 0;
      while (idx < n - 1 && bars[idx].ts < cutTs) idx++;
      volViewStart = Math.min(idx, Math.max(0, n - Math.min(n, 20)));
    }
    if (doDraw) drawAllVol();
  }

  function updateVolStats() {
    if (!volSeries || volViewEnd <= volViewStart) {
      volLastStats = null;
      for (const el of [volSt.curV, volSt.pctV, volSt.sigV, volSt.rngV, volSt.altV, volSt.maxV]) {
        if (el) { el.textContent = "\u2014"; el.className = "corr-stat-v"; }
      }
      if (volMetaEl) volMetaEl.textContent = "No bars";
      if (volBadgeEl) volBadgeEl.hidden = true;
      return;
    }
    const ser = volSeries;
    const arr = volActiveArr(ser);
    const s = volViewStart, e = volViewEnd;
    const visN = e - s;
    const vals = [];
    let cur = NaN, minV = Infinity, maxV = -Infinity, sumV = 0;
    let lastHv = NaN, lastPk = NaN, lastAtrp = NaN;
    let maxUp = -Infinity, maxDn = Infinity, maxUpKey = "", maxDnKey = "";
    for (let i = s; i < e; i++) {
      const v = arr[i];
      if (Number.isFinite(v)) {
        cur = v;
        vals.push(v);
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
        sumV += v;
      }
      if (Number.isFinite(ser.hv[i])) lastHv = ser.hv[i];
      if (Number.isFinite(ser.pk[i])) lastPk = ser.pk[i];
      if (Number.isFinite(ser.atrp[i])) lastAtrp = ser.atrp[i];
      const r = ser.ret[i];
      if (Number.isFinite(r)) {
        if (r > maxUp) { maxUp = r; maxUpKey = ser.keys[i]; }
        if (r < maxDn) { maxDn = r; maxDnKey = ser.keys[i]; }
      }
    }
    const cnt = vals.length;
    const avgV = cnt > 0 ? sumV / cnt : NaN;
    let p25 = NaN, p75 = NaN, pctile = NaN, rank = NaN;
    if (cnt > 0 && Number.isFinite(cur)) {
      const sorted = vals.slice().sort((a, b) => a - b);
      p25 = sorted[Math.floor((cnt - 1) * 0.25)];
      p75 = sorted[Math.floor((cnt - 1) * 0.75)];
      let le = 0;
      for (let i = 0; i < cnt; i++) if (vals[i] <= cur) le++;
      pctile = (le / cnt) * 100;
      rank = maxV > minV ? ((cur - minV) / (maxV - minV)) * 100 : 50;
    }
    const lastClose = ser.close[e - 1];
    const barSigPct = Number.isFinite(lastHv) ? lastHv / Math.sqrt(ser.bpy) : NaN;
    const barSigAbs = Number.isFinite(barSigPct) && Number.isFinite(lastClose) ? (lastClose * barSigPct) / 100 : NaN;
    const regime = volRegimeInfo(pctile);

    volLastStats = { cur, minV, maxV, avgV, p25, p75, pctile, rank, cnt, lastHv, lastPk, lastAtrp, barSigPct, barSigAbs, maxUp, maxDn, regime };

    const mName = volMetricName(volMetric);
    const mUnit = volMetricUnit(volMetric);
    if (volSt.curK) volSt.curK.textContent = `Current ${mName} (${ser.w})`;
    if (volSt.curV) {
      volSt.curV.textContent = Number.isFinite(cur) ? `${cur.toFixed(volMetric === "atrp" ? 2 : 1)}%` : "\u2014";
      volSt.curV.className = `corr-stat-v ${Number.isFinite(pctile) ? (pctile >= 80 ? "neg" : pctile <= 20 ? "pos" : "") : ""}`.trim();
    }
    if (volSt.curS) {
      const vsAvg = Number.isFinite(cur) && Number.isFinite(avgV) && avgV > 1e-9 ? ((cur - avgV) / avgV) * 100 : NaN;
      volSt.curS.textContent = Number.isFinite(vsAvg)
        ? `${mUnit} \u00b7 ${vsAvg >= 0 ? "+" : ""}${vsAvg.toFixed(0)}% vs avg`
        : mUnit;
    }

    if (volSt.pctV) {
      volSt.pctV.textContent = Number.isFinite(pctile) ? `${Math.round(pctile)}th / ${Math.round(rank)}%` : "\u2014";
      volSt.pctV.className = `corr-stat-v ${Number.isFinite(pctile) ? (pctile >= 80 ? "neg" : pctile <= 20 ? "pos" : "") : ""}`.trim();
    }
    if (volSt.pctS) volSt.pctS.textContent = regime ? `${regime.label} (${cnt} pts)` : "Lower window or expand range";

    if (volSt.sigK) volSt.sigK.textContent = `1\u03c3 ${volTf} Move`;
    if (volSt.sigV) {
      volSt.sigV.textContent = Number.isFinite(barSigPct) ? `\u00b1${barSigPct.toFixed(barSigPct >= 10 ? 1 : 2)}%` : "\u2014";
      volSt.sigV.className = "corr-stat-v";
    }
    if (volSt.sigS) {
      volSt.sigS.textContent = Number.isFinite(barSigAbs)
        ? `\u00b1${fmtSymFull(volSym, barSigAbs)} \u00b7 \u221a${ser.bpy}/yr`
        : `Implied 1\u03c3 ${volTf} swing`;
    }

    if (volSt.rngV) {
      const dec = volMetric === "atrp" ? 2 : 1;
      volSt.rngV.textContent = cnt > 0 ? `${minV.toFixed(dec)} / ${avgV.toFixed(dec)} / ${maxV.toFixed(dec)}%` : "\u2014";
      volSt.rngV.className = "corr-stat-v";
    }
    if (volSt.rngS) {
      const dec = volMetric === "atrp" ? 2 : 1;
      volSt.rngS.textContent = cnt > 0 ? `IQR ${p25.toFixed(dec)}% \u2013 ${p75.toFixed(dec)}%` : "Visible range";
    }

    if (volSt.altV) {
      const pkTxt = Number.isFinite(lastPk) ? `${lastPk.toFixed(1)}%` : "N/A";
      const atrTxt = Number.isFinite(lastAtrp) ? `${lastAtrp.toFixed(2)}%` : "\u2014";
      volSt.altV.textContent = `${pkTxt} / ${atrTxt}`;
      volSt.altV.className = "corr-stat-v";
    }
    if (volSt.altS) volSt.altS.textContent = ser.hasRange ? "Parkinson Ann% / ATR%" : "Close-only (no H/L) / ATR%";

    if (volSt.maxV) {
      const uTxt = Number.isFinite(maxUp) ? `+${maxUp.toFixed(1)}%` : "\u2014";
      const dTxt = Number.isFinite(maxDn) ? `${maxDn.toFixed(1)}%` : "\u2014";
      volSt.maxV.textContent = `${uTxt} / ${dTxt}`;
      volSt.maxV.className = "corr-stat-v";
    }
    if (volSt.maxS) {
      const shortK = (k) => (volTf === "1H" || volTf === "4H") ? k.slice(5, 13) + "h" : (k.length === 10 ? k.slice(2) : k);
      volSt.maxS.textContent = maxUpKey && maxDnKey
        ? `Up ${shortK(maxUpKey)} \u00b7 Dn ${shortK(maxDnKey)}`
        : "Largest bar swings";
    }

    if (volBadgeEl) {
      if (regime) {
        volBadgeEl.hidden = false;
        volBadgeEl.className = `corr-badge ${regime.cls}`;
        volBadgeEl.textContent = `${regime.label} (${Math.round(pctile)}th)`;
        volBadgeEl.title = `${mName}(${ser.w}) on ${volTf} is at the ${Math.round(pctile)}th percentile of the visible range (Rank ${Math.round(rank)}%)`;
      } else {
        volBadgeEl.hidden = true;
      }
    }
    if (volMetaEl) {
      const fK = volShortAxisKey(ser.keys[s], volTf);
      const lK = volShortAxisKey(ser.keys[e - 1], volTf);
      volMetaEl.textContent = `${visN.toLocaleString()} ${volTf} bars (${ser.keys.length.toLocaleString()} total) \u00b7 ${fK} \u2013 ${lK}`;
    }
  }

  function drawVolDateAxis(c, keys, s, e, plotL, plotW, yBot, tf) {
    const n = e - s;
    if (n <= 0) return;
    const tickW = (tf === "1H" || tf === "4H") ? 96 : 86;
    const maxTicks = Math.max(2, Math.floor(plotW / tickW));
    const step = Math.max(1, Math.ceil(n / maxTicks));
    c.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.fillStyle = "#64748b";
    c.textAlign = "center";
    c.textBaseline = "top";
    for (let i = s; i < e; i += step) {
      const x = corrIdxToX(i, plotL, plotW, s, e);
      if (x < plotL + 30 || x > plotL + plotW - 30) continue;
      c.strokeStyle = "#f1f5f9";
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, 22); c.lineTo(x, yBot); c.stroke();
      c.fillText(volShortAxisKey(keys[i], tf), x, yBot + 5);
    }
  }

  function drawVolMainTo(c, w, h) {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    if (!volSeries || volViewEnd <= volViewStart) return;
    const ser = volSeries;
    const arr = volActiveArr(ser);
    const s = volViewStart, e = volViewEnd;
    const L = 12, R = 64, T = 24, B = 22;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);
    const showPkOverlay = volMetric === "hv" && ser.hasRange;

    drawVolDateAxis(c, ser.keys, s, e, L, plotW, T + plotH, ser.tf);

    let minV = Infinity, maxV = -Infinity;
    for (let i = s; i < e; i++) {
      if (Number.isFinite(arr[i])) {
        if (arr[i] < minV) minV = arr[i];
        if (arr[i] > maxV) maxV = arr[i];
      }
      if (showPkOverlay && Number.isFinite(ser.pk[i])) {
        if (ser.pk[i] < minV) minV = ser.pk[i];
        if (ser.pk[i] > maxV) maxV = ser.pk[i];
      }
    }

    if (!Number.isFinite(maxV)) {
      c.strokeStyle = "#cbd5e1"; c.lineWidth = 1;
      c.beginPath();
      c.moveTo(L + plotW + 0.5, T); c.lineTo(L + plotW + 0.5, T + plotH);
      c.moveTo(L, T + plotH + 0.5); c.lineTo(L + plotW, T + plotH + 0.5);
      c.stroke();
      c.fillStyle = "#64748b";
      c.font = '12px system-ui, -apple-system, sans-serif';
      c.textAlign = "center"; c.textBaseline = "middle";
      const msg = volMetric === "pk" && !ser.hasRange
        ? `${volSym.label} is a close-only series without intraday High/Low range — switch to HV (Ann%) or ATR%`
        : `Not enough ${ser.tf} bars in this view for a ${ser.w}-bar window — lower Window or expand Range`;
      c.fillText(msg, L + plotW / 2, T + plotH / 2);
      if (volMainRo) volMainRo.textContent = `${volMetricName(volMetric)}(${ser.w}) \u00b7 ${ser.tf}`;
      return;
    }

    const loV = 0;
    const hiV = Math.max(maxV * 1.12, 1e-6);
    const yOf = (v) => T + ((hiV - v) / (hiV - loV)) * plotH;
    const dec = volMetric === "atrp" ? (hiV < 5 ? 2 : 1) : (hiV < 10 ? 1 : 0);

    // Subtle 25th–75th percentile (IQR) band
    if (volLastStats && Number.isFinite(volLastStats.p25) && Number.isFinite(volLastStats.p75)) {
      const yTop = yOf(volLastStats.p75), yBot = yOf(volLastStats.p25);
      c.fillStyle = "rgba(148, 163, 184, 0.11)";
      c.fillRect(L, yTop, plotW, Math.max(1, yBot - yTop));
    }

    // Horizontal gridlines
    const step = volNiceStep(hiV - loV, 5);
    c.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "left"; c.textBaseline = "middle";
    for (let lv = 0; lv <= hiV + step * 0.01; lv += step) {
      const y = Math.round(yOf(lv)) + 0.5;
      if (y < T - 2 || y > T + plotH + 2) continue;
      c.strokeStyle = "#e2e8f0"; c.lineWidth = 1;
      c.beginPath(); c.moveTo(L, y); c.lineTo(L + plotW, y); c.stroke();
      c.fillStyle = "#64748b";
      c.fillText(`${lv.toFixed(dec)}%`, L + plotW + 6, y);
    }

    // Plot axes
    c.strokeStyle = "#cbd5e1"; c.lineWidth = 1;
    c.beginPath();
    c.moveTo(L + plotW + 0.5, T); c.lineTo(L + plotW + 0.5, T + plotH);
    c.moveTo(L, T + plotH + 0.5); c.lineTo(L + plotW, T + plotH + 0.5);
    c.stroke();

    // Average line
    if (volLastStats && Number.isFinite(volLastStats.avgV)) {
      const ay = Math.round(yOf(volLastStats.avgV)) + 0.5;
      c.save();
      c.strokeStyle = "#0369a1";
      c.lineWidth = 1.1;
      c.setLineDash([5, 4]);
      c.beginPath(); c.moveTo(L, ay); c.lineTo(L + plotW, ay); c.stroke();
      c.restore();
      const lbl = `Avg ${volLastStats.avgV.toFixed(volMetric === "atrp" ? 2 : 1)}%`;
      c.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = c.measureText(lbl).width + 8;
      c.fillStyle = "rgba(255, 255, 255, 0.90)";
      c.fillRect(L + 4, ay - 7.5, tw, 15);
      c.fillStyle = "#0369a1";
      c.textAlign = "left"; c.textBaseline = "middle";
      c.fillText(lbl, L + 8, ay);
    }

    // Optional faint dashed Parkinson overlay when viewing HV
    if (showPkOverlay) {
      c.save();
      c.strokeStyle = "rgba(217, 119, 6, 0.58)";
      c.lineWidth = 1.25;
      c.setLineDash([3, 3]);
      let started = false;
      c.beginPath();
      for (let i = s; i < e; i++) {
        const pv = ser.pk[i];
        if (!Number.isFinite(pv)) { started = false; continue; }
        const x = corrIdxToX(i, L, plotW, s, e), y = yOf(pv);
        if (!started) { c.moveTo(x, y); started = true; } else c.lineTo(x, y);
      }
      c.stroke();
      c.restore();
    }

    // Primary volatility area + line (sky blue #0284c7)
    const segs = [];
    let curSeg = [];
    for (let i = s; i < e; i++) {
      if (Number.isFinite(arr[i])) {
        curSeg.push({ x: corrIdxToX(i, L, plotW, s, e), y: yOf(arr[i]), v: arr[i] });
      } else if (curSeg.length) {
        segs.push(curSeg); curSeg = [];
      }
    }
    if (curSeg.length) segs.push(curSeg);

    const yBase = T + plotH;
    const grad = c.createLinearGradient(0, T, 0, yBase);
    grad.addColorStop(0, "rgba(2, 132, 199, 0.24)");
    grad.addColorStop(1, "rgba(2, 132, 199, 0.02)");
    for (const seg of segs) {
      if (seg.length >= 2) {
        c.beginPath();
        c.moveTo(seg[0].x, yBase);
        for (const p of seg) c.lineTo(p.x, p.y);
        c.lineTo(seg[seg.length - 1].x, yBase);
        c.closePath();
        c.fillStyle = grad;
        c.fill();
      }
      c.beginPath();
      for (let k = 0; k < seg.length; k++) {
        if (k === 0) c.moveTo(seg[k].x, seg[k].y); else c.lineTo(seg[k].x, seg[k].y);
      }
      c.strokeStyle = "#0284c7";
      c.lineWidth = 2;
      c.stroke();
    }

    // Current right-axis pill
    if (volLastStats && Number.isFinite(volLastStats.cur)) {
      const py = Math.max(T + 9, Math.min(T + plotH - 9, yOf(volLastStats.cur)));
      c.fillStyle = "#0284c7";
      c.fillRect(L + plotW + 1, py - 8, R - 3, 16);
      c.fillStyle = "#ffffff";
      c.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.textAlign = "left"; c.textBaseline = "middle";
      c.fillText(`${volLastStats.cur.toFixed(volMetric === "atrp" ? 2 : 1)}%`, L + plotW + 5, py);
    }

    // Hover crosshair
    const hi = volHoverIdx >= s && volHoverIdx < e ? volHoverIdx : -1;
    if (hi >= 0) {
      const hx = corrIdxToX(hi, L, plotW, s, e);
      c.save();
      c.strokeStyle = "rgba(15, 23, 42, 0.35)";
      c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(hx, T); c.lineTo(hx, T + plotH); c.stroke();
      c.restore();
      if (Number.isFinite(arr[hi])) {
        const hy = yOf(arr[hi]);
        c.beginPath(); c.arc(hx, hy, 4, 0, Math.PI * 2);
        c.fillStyle = "#0284c7"; c.fill();
        c.strokeStyle = "#ffffff"; c.lineWidth = 1.6; c.stroke();
      }
    }

    if (volMainRo) {
      const idx = hi >= 0 ? hi : e - 1;
      const vTxt = Number.isFinite(arr[idx]) ? `${arr[idx].toFixed(volMetric === "atrp" ? 2 : 1)}%` : "\u2014";
      const pkPart = showPkOverlay && Number.isFinite(ser.pk[idx]) ? `  \u00b7  Parkinson (dashed) ${ser.pk[idx].toFixed(1)}%` : "";
      volMainRo.textContent = `${ser.tf} ${volMetricName(volMetric)}(${ser.w}) ${volMetricUnit(volMetric)} \u00b7 ${ser.keys[idx]}: ${vTxt}${pkPart}`;
    }
  }

  function drawVolPxTo(c, w, h) {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    if (!volSeries || volViewEnd <= volViewStart) return;
    const ser = volSeries;
    const s = volViewStart, e = volViewEnd;
    const L = 12, R = 64, T = 24, B = 22;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);
    const priceH = Math.round(plotH * 0.68);
    const retTop = T + priceH + 4;
    const retH = Math.max(12, plotH - priceH - 4);

    drawVolDateAxis(c, ser.keys, s, e, L, plotW, T + plotH, ser.tf);

    let minP = Infinity, maxP = -Infinity, maxAbsR = 0;
    for (let i = s; i < e; i++) {
      const p = ser.close[i];
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
      const r = ser.ret[i];
      if (Number.isFinite(r) && Math.abs(r) > maxAbsR) maxAbsR = Math.abs(r);
    }
    const spanP = Math.max(1e-9, maxP - minP);
    const loP = minP - spanP * 0.08, hiP = maxP + spanP * 0.08;
    const yP = (v) => T + ((hiP - v) / (hiP - loP)) * priceH;

    // Horizontal grid for price section
    const pStep = volNiceStep(hiP - loP, 4);
    const firstP = Math.ceil(loP / pStep) * pStep;
    c.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "left"; c.textBaseline = "middle";
    for (let lv = firstP; lv <= hiP; lv += pStep) {
      const y = Math.round(yP(lv)) + 0.5;
      if (y < T || y > T + priceH) continue;
      c.strokeStyle = "#e2e8f0"; c.lineWidth = 1;
      c.beginPath(); c.moveTo(L, y); c.lineTo(L + plotW, y); c.stroke();
      c.fillStyle = "#64748b";
      c.fillText(fmtSymAxis(volSym, lv, hiP - loP), L + plotW + 5, y);
    }

    // Divider + zero line for return impulses
    const retMid = retTop + retH * 0.5;
    c.strokeStyle = "#e2e8f0"; c.lineWidth = 1;
    c.beginPath();
    c.moveTo(L, Math.round(T + priceH + 2) + 0.5); c.lineTo(L + plotW, Math.round(T + priceH + 2) + 0.5);
    c.stroke();
    c.save();
    c.strokeStyle = "#cbd5e1"; c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(L, Math.round(retMid) + 0.5); c.lineTo(L + plotW, Math.round(retMid) + 0.5); c.stroke();
    c.restore();

    // Right & bottom axes
    c.strokeStyle = "#cbd5e1"; c.lineWidth = 1;
    c.beginPath();
    c.moveTo(L + plotW + 0.5, T); c.lineTo(L + plotW + 0.5, T + plotH);
    c.moveTo(L, T + plotH + 0.5); c.lineTo(L + plotW, T + plotH + 0.5);
    c.stroke();

    // Return bars in lower strip
    const visN = e - s;
    const barW = Math.max(1, Math.min(8, (plotW / Math.max(1, visN)) * 0.72));
    const rScale = maxAbsR > 1e-6 ? (retH * 0.46) / maxAbsR : 0;
    for (let i = s; i < e; i++) {
      const r = ser.ret[i];
      if (!Number.isFinite(r)) continue;
      const x = corrIdxToX(i, L, plotW, s, e);
      const bh = Math.max(1, Math.abs(r) * rScale);
      c.fillStyle = r >= 0 ? "rgba(8, 153, 129, 0.72)" : "rgba(217, 45, 32, 0.72)";
      c.fillRect(x - barW * 0.5, r >= 0 ? retMid - bh : retMid, barW, bh);
    }
    if (maxAbsR > 0) {
      c.fillStyle = "#94a3b8";
      c.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.textAlign = "left"; c.textBaseline = "middle";
      c.fillText(`\u00b1${maxAbsR.toFixed(maxAbsR >= 10 ? 0 : 1)}%`, L + plotW + 5, retMid);
    }

    // Price line
    c.beginPath();
    for (let i = s; i < e; i++) {
      const x = corrIdxToX(i, L, plotW, s, e), y = yP(ser.close[i]);
      if (i === s) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.strokeStyle = "#0f172a";
    c.lineWidth = 1.65;
    c.stroke();

    // Last price pill
    const lastP = ser.close[e - 1];
    const lpY = Math.max(T + 8, Math.min(T + priceH - 8, yP(lastP)));
    c.fillStyle = "#0f172a";
    c.fillRect(L + plotW + 1, lpY - 8, R - 3, 16);
    c.fillStyle = "#ffffff";
    c.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "left"; c.textBaseline = "middle";
    c.fillText(fmtSymAxis(volSym, lastP, hiP - loP), L + plotW + 4, lpY);

    // Synced hover crosshair
    const hi = volHoverIdx >= s && volHoverIdx < e ? volHoverIdx : -1;
    if (hi >= 0) {
      const hx = corrIdxToX(hi, L, plotW, s, e);
      c.save();
      c.strokeStyle = "rgba(15, 23, 42, 0.35)";
      c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(hx, T); c.lineTo(hx, T + plotH); c.stroke();
      c.restore();
      c.beginPath(); c.arc(hx, yP(ser.close[hi]), 3.5, 0, Math.PI * 2);
      c.fillStyle = "#0f172a"; c.fill();
      c.strokeStyle = "#ffffff"; c.lineWidth = 1.4; c.stroke();
    }

    if (volPxRo) {
      const idx = hi >= 0 ? hi : e - 1;
      const rVal = ser.ret[idx];
      const rTxt = Number.isFinite(rVal) ? ` (${rVal >= 0 ? "+" : ""}${rVal.toFixed(2)}%)` : "";
      volPxRo.textContent = `Price & ${ser.tf} Returns \u00b7 ${fmtSymFull(volSym, ser.close[idx])}${rTxt}`;
    }
  }

  function drawVolSideTo(c, w, h) {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    volMtfHitRects = [];
    if (!volSym) return;
    if (volSideMode === "mtf") {
      drawVolMtfTo(c, w, h);
    } else if (volSideMode === "term") {
      drawVolTermTo(c, w, h);
    } else {
      drawVolDistTo(c, w, h);
    }
  }

  function drawVolMtfTo(c, w, h) {
    const L = 44, R = 14, T = 36, B = 36;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);
    const items = volMtfItems;
    if (!items || !items.length) return;
    let maxV = 0;
    for (const it of items) {
      if (Number.isFinite(it.cur) && it.cur > maxV) maxV = it.cur;
      if (Number.isFinite(it.avg) && it.avg > maxV) maxV = it.avg;
    }
    const hiV = Math.max(maxV * 1.24, 1);
    const yOf = (v) => T + ((hiV - v) / hiV) * plotH;
    const dec = volMetric === "atrp" ? 2 : 1;

    // Horizontal gridlines
    const step = volNiceStep(hiV, 4);
    c.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "right"; c.textBaseline = "middle";
    for (let lv = 0; lv <= hiV + step * 0.01; lv += step) {
      const y = Math.round(yOf(lv)) + 0.5;
      if (y < T - 2 || y > T + plotH + 2) continue;
      c.strokeStyle = "#f1f5f9"; c.lineWidth = 1;
      c.beginPath(); c.moveTo(L, y); c.lineTo(L + plotW, y); c.stroke();
      c.fillStyle = "#64748b";
      c.fillText(`${lv.toFixed(volMetric === "atrp" && hiV < 5 ? 1 : 0)}%`, L - 5, y);
    }
    c.strokeStyle = "#cbd5e1"; c.lineWidth = 1;
    c.beginPath();
    c.moveTo(L + 0.5, T); c.lineTo(L + 0.5, T + plotH);
    c.moveTo(L, T + plotH + 0.5); c.lineTo(L + plotW, T + plotH + 0.5);
    c.stroke();

    const n = items.length || 5;
    const slotW = plotW / n;
    const barW = Math.max(18, Math.min(48, slotW * 0.54));
    for (let i = 0; i < n; i++) {
      const it = items[i];
      const cx = L + slotW * (i + 0.5);
      const bx = cx - barW * 0.5;
      const isActive = it.tf === volTf;
      const isHover = it.tf === volMtfHoverTf;
      const enabled = it.status !== "na";
      volMtfHitRects.push({ tf: it.tf, x: L + slotW * i + 2, y: T, w: slotW - 4, h: plotH + B - 4, enabled });

      if (it.status === "ok" && Number.isFinite(it.cur)) {
        const yTop = yOf(it.cur);
        const bh = Math.max(2, T + plotH - yTop);
        c.fillStyle = isActive ? "#0284c7" : (isHover ? "#38bdf8" : "#94a3b8");
        c.fillRect(bx, yTop, barW, bh);
        if (isActive || isHover) {
          c.strokeStyle = "#0369a1"; c.lineWidth = 1.5;
          c.strokeRect(bx + 0.5, yTop + 0.5, barW - 1, Math.max(1, bh - 1));
        }
        // Historical mean marker across bar
        let ay = NaN;
        if (Number.isFinite(it.avg)) {
          ay = yOf(it.avg);
          c.strokeStyle = "#0f172a"; c.lineWidth = 1.8;
          c.beginPath(); c.moveTo(bx - 4, ay); c.lineTo(bx + barW + 4, ay); c.stroke();
        }
        // Value label above bar (cleared above mean tick if mean sits just above bar top)
        const lblY = Number.isFinite(ay) && ay < yTop && (yTop - ay) < 16 ? ay - 4 : yTop - 4;
        c.fillStyle = isActive ? "#0369a1" : "#334155";
        c.font = `${isActive ? "700" : "600"} 10px ui-monospace, SFMono-Regular, Menlo, monospace`;
        c.textAlign = "center"; c.textBaseline = "bottom";
        c.fillText(`${it.cur.toFixed(dec)}%`, cx, Math.max(T + 10, lblY));
      } else {
        c.fillStyle = "#cbd5e1";
        c.fillRect(bx, T + plotH - 4, barW, 4);
        c.fillStyle = "#94a3b8";
        c.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        c.textAlign = "center"; c.textBaseline = "bottom";
        c.fillText(it.status === "loading" ? "\u2026" : "N/A", cx, T + plotH - 8);
      }

      // TF label + window sublabel
      c.fillStyle = isActive ? "#0284c7" : (enabled ? "#0f172a" : "#94a3b8");
      c.font = `${isActive ? "700" : "600"} 10.5px ui-monospace, SFMono-Regular, Menlo, monospace`;
      c.textAlign = "center"; c.textBaseline = "top";
      c.fillText(it.tf, cx, T + plotH + 5);
      c.fillStyle = "#64748b";
      c.font = '8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.fillText(it.status === "ok" ? `W${it.win}` : (it.status === "loading" ? "load" : "\u2014"), cx, T + plotH + 19);
    }

    if (volSideRo) {
      volSideRo.textContent = `Multi-TF ${volMetricName(volMetric)} (${volMetricUnit(volMetric)}) \u00b7 bar=now, tick=avg`;
    }
  }

  function drawVolTermTo(c, w, h) {
    const L = 44, R = 18, T = 36, B = 32;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);
    if (!volSeries || !volSeries.bars.length) return;
    const pts = [];
    for (const tw of VOL_TERM_WINDOWS) {
      if (volSeries.bars.length < tw + 2) continue;
      const tmp = computeVolSeries(volSym, volTf, volSeries.bars, tw);
      const arr = volActiveArr(tmp);
      let last = NaN;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (Number.isFinite(arr[i])) { last = arr[i]; break; }
      }
      if (Number.isFinite(last)) pts.push({ w: tw, v: last });
    }
    if (pts.length < 2) {
      c.fillStyle = "#64748b"; c.font = '11px system-ui, -apple-system, sans-serif';
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(`Need more ${volTf} history for multi-window term structure`, L + plotW / 2, T + plotH / 2);
      if (volSideRo) volSideRo.textContent = `${volTf} Term Structure`;
      return;
    }
    let minV = Infinity, maxV = -Infinity;
    for (const p of pts) { if (p.v < minV) minV = p.v; if (p.v > maxV) maxV = p.v; }
    const sp = Math.max(0.5, maxV - minV);
    const loV = Math.max(0, minV - sp * 0.25);
    const hiV = maxV + sp * 0.28;
    const yOf = (v) => T + ((hiV - v) / (hiV - loV)) * plotH;
    const padX = Math.min(24, plotW * 0.08);
    const xOf = (idx) => L + padX + (pts.length === 1 ? (plotW - 2 * padX) * 0.5 : (idx / (pts.length - 1)) * (plotW - 2 * padX));
    const dec = volMetric === "atrp" ? 2 : 1;

    // Grid
    c.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "right"; c.textBaseline = "middle";
    for (let k = 0; k <= 4; k++) {
      const lv = loV + (k / 4) * (hiV - loV);
      const y = Math.round(yOf(lv)) + 0.5;
      c.strokeStyle = "#f1f5f9"; c.lineWidth = 1;
      c.beginPath(); c.moveTo(L, y); c.lineTo(L + plotW, y); c.stroke();
      c.fillStyle = "#64748b";
      c.fillText(`${lv.toFixed(dec)}%`, L - 5, y);
    }
    c.strokeStyle = "#cbd5e1"; c.lineWidth = 1;
    c.strokeRect(L + 0.5, T + 0.5, plotW, plotH);

    // Fill & curve
    c.beginPath();
    c.moveTo(xOf(0), T + plotH);
    for (let i = 0; i < pts.length; i++) c.lineTo(xOf(i), yOf(pts[i].v));
    c.lineTo(xOf(pts.length - 1), T + plotH);
    c.closePath();
    c.fillStyle = "rgba(2, 132, 199, 0.14)";
    c.fill();

    c.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = xOf(i), y = yOf(pts[i].v);
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.strokeStyle = "#0284c7"; c.lineWidth = 2; c.stroke();

    for (let i = 0; i < pts.length; i++) {
      const x = xOf(i), y = yOf(pts[i].v);
      const isCur = pts[i].w === volWin;
      c.beginPath(); c.arc(x, y, isCur ? 5 : 3.5, 0, Math.PI * 2);
      c.fillStyle = isCur ? "#d97706" : "#0284c7"; c.fill();
      c.strokeStyle = "#ffffff"; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = isCur ? "#b45309" : "#334155";
      c.font = `${isCur ? "700" : "600"} 9.5px ui-monospace, SFMono-Regular, Menlo, monospace`;
      c.textAlign = "center"; c.textBaseline = "bottom";
      c.fillText(`${pts[i].v.toFixed(dec)}%`, x, Math.max(T + 11, y - 6));
      c.fillStyle = "#64748b"; c.textBaseline = "top";
      c.fillText(`${pts[i].w}`, x, T + plotH + 6);
    }
    c.fillStyle = "#64748b"; c.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "center"; c.textBaseline = "bottom";
    c.fillText(`Rolling window (${volTf} bars)`, L + plotW / 2, h - 2);

    const firstV = pts[0].v, lastV = pts[pts.length - 1].v;
    const slopeRatio = firstV > 1e-6 ? (lastV - firstV) / firstV : 0;
    const shape = slopeRatio > 0.10 ? "Contango" : slopeRatio < -0.10 ? "Backwardation" : "Flat";
    if (volSideRo) volSideRo.textContent = `${volTf} Term (${volMetricName(volMetric)}) \u00b7 ${shape}`;
  }

  function drawVolDistTo(c, w, h) {
    const L = 36, R = 14, T = 36, B = 32;
    const plotW = Math.max(10, w - L - R);
    const plotH = Math.max(10, h - T - B);
    if (!volSeries || volViewEnd <= volViewStart) return;
    const rets = [];
    for (let i = volViewStart; i < volViewEnd; i++) {
      const r = volSeries.ret[i];
      if (Number.isFinite(r)) rets.push(r);
    }
    if (rets.length < 5) {
      c.fillStyle = "#64748b"; c.font = '11px system-ui, -apple-system, sans-serif';
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText("Not enough return observations in range", L + plotW / 2, T + plotH / 2);
      if (volSideRo) volSideRo.textContent = `${volTf} Return Dist`;
      return;
    }
    let mean = 0;
    for (const r of rets) mean += r;
    mean /= rets.length;
    let varSum = 0, minR = Infinity, maxR = -Infinity;
    for (const r of rets) {
      varSum += (r - mean) * (r - mean);
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
    const sd = Math.sqrt(varSum / Math.max(1, rets.length - 1));
    const maxAbs = Math.max(Math.abs(minR), Math.abs(maxR), sd * 2.5, 0.25);
    const lo = -maxAbs, hi = maxAbs;
    const bins = 21;
    const counts = new Array(bins).fill(0);
    const bw = (hi - lo) / bins;
    for (const r of rets) {
      const bi = Math.max(0, Math.min(bins - 1, Math.floor((r - lo) / bw)));
      counts[bi]++;
    }
    const maxC = Math.max(1, ...counts);
    const xOf = (v) => L + ((v - lo) / (hi - lo)) * plotW;
    const yOf = (cnt) => T + ((maxC - cnt) / maxC) * plotH;

    // Grid
    c.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "right"; c.textBaseline = "middle";
    for (let k = 0; k <= 3; k++) {
      const v = Math.round((k / 3) * maxC);
      const y = Math.round(yOf(v)) + 0.5;
      c.strokeStyle = "#f1f5f9"; c.lineWidth = 1;
      c.beginPath(); c.moveTo(L, y); c.lineTo(L + plotW, y); c.stroke();
      c.fillStyle = "#64748b";
      c.fillText(String(v), L - 5, y);
    }

    // Highlight hovered return bin
    let hovBin = -1;
    if (volHoverIdx >= volViewStart && volHoverIdx < volViewEnd && Number.isFinite(volSeries.ret[volHoverIdx])) {
      hovBin = Math.max(0, Math.min(bins - 1, Math.floor((volSeries.ret[volHoverIdx] - lo) / bw)));
    }

    const pxBinW = plotW / bins;
    for (let b = 0; b < bins; b++) {
      const mid = lo + (b + 0.5) * bw;
      const bx = L + b * pxBinW;
      const by = yOf(counts[b]);
      const bh = T + plotH - by;
      if (bh <= 0) continue;
      const isHov = b === hovBin;
      c.fillStyle = isHov ? "#d97706" : (mid >= 0 ? "rgba(8, 153, 129, 0.68)" : "rgba(217, 45, 32, 0.68)");
      c.fillRect(bx + 1, by, Math.max(1, pxBinW - 2), bh);
    }

    // Reference lines: 0%, ±1σ, ±2σ
    const refs = [
      { v: 0, col: "#475569", lbl: "0" },
      { v: mean - sd, col: "#0284c7", lbl: "-1\u03c3" },
      { v: mean + sd, col: "#0284c7", lbl: "+1\u03c3" },
      { v: mean - 2 * sd, col: "#d97706", lbl: "-2\u03c3" },
      { v: mean + 2 * sd, col: "#d97706", lbl: "+2\u03c3" },
    ];
    for (const rf of refs) {
      if (rf.v < lo || rf.v > hi) continue;
      const rx = Math.round(xOf(rf.v)) + 0.5;
      c.save();
      c.strokeStyle = rf.col; c.lineWidth = rf.v === 0 ? 1.2 : 1;
      c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(rx, T); c.lineTo(rx, T + plotH); c.stroke();
      c.restore();
      c.fillStyle = rf.col;
      c.font = '600 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.textAlign = "center"; c.textBaseline = "top";
      c.fillText(rf.lbl, rx, T + 2);
    }

    c.strokeStyle = "#cbd5e1"; c.lineWidth = 1;
    c.strokeRect(L + 0.5, T + 0.5, plotW, plotH);

    // X-axis ticks
    c.fillStyle = "#64748b"; c.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    c.textAlign = "center"; c.textBaseline = "top";
    for (const v of [lo, lo / 2, 0, hi / 2, hi]) {
      const tx = xOf(v);
      const lbl = `${v > 0 ? "+" : ""}${Math.abs(v) >= 10 ? Math.round(v) : v.toFixed(1)}%`;
      c.fillText(lbl, tx, T + plotH + 5);
    }
    if (volSideRo) {
      volSideRo.textContent = `${volTf} Return Dist \u00b7 \u03c3=${sd.toFixed(2)}% (n=${rets.length})`;
    }
  }

  function drawAllVol(statsDirty = true) {
    if (!volModal || volModal.hidden) return;
    if (statsDirty || volStatsDirty || !volLastStats) {
      volStatsDirty = false;
      updateVolStats();
    }
    if (volMainCanvas) {
      const { c, w, h } = setupCorrCanvas(volMainCanvas);
      drawVolMainTo(c, w, h);
    }
    if (volPxCanvas) {
      const { c, w, h } = setupCorrCanvas(volPxCanvas);
      drawVolPxTo(c, w, h);
    }
    if (volSideCanvas) {
      const { c, w, h } = setupCorrCanvas(volSideCanvas);
      drawVolSideTo(c, w, h);
    }
  }

  function scheduleVolDraw(statsDirty = true) {
    if (statsDirty) volStatsDirty = true;
    if (volRafId) return;
    volRafId = requestAnimationFrame(() => {
      volRafId = 0;
      const dirty = volStatsDirty;
      drawAllVol(dirty);
    });
  }

  async function ensureVolHourlyLoaded(sym, gen) {
    if (!sym || !hasHourlyData(sym)) {
      volHourlyRows = [];
      volHourlyLoadedFor = sym ? sym.id : null;
      volHourlyLoading = false;
      return [];
    }
    if (volHourlyLoadedFor === sym.id && volHourlyRows.length > 0) return volHourlyRows;
    volHourlyLoading = true;
    try {
      const rows = await fetchVolHourlyRows(sym);
      if (gen !== volLoadGen) return [];
      volHourlyRows = rows;
      volHourlyLoadedFor = sym.id;
      volHourlyLoading = false;
      if (volTf === "1H" || volTf === "4H") {
        recomputeVolSeries(true);
      } else {
        computeVolMtfSummary();
      }
      if (volOverlayEl && (volTf === "1H" || volTf === "4H")) {
        if (!volSeries || volSeries.bars.length < 5) {
          volOverlayEl.textContent = `Insufficient ${volTf} hourly history for ${sym.label}.`;
          volOverlayEl.hidden = false;
        } else {
          volOverlayEl.hidden = true;
        }
      }
      drawAllVol();
      return rows;
    } catch (_) {
      if (gen !== volLoadGen) return [];
      volHourlyLoading = false;
      volHourlyLoadedFor = sym.id;
      computeVolMtfSummary();
      drawAllVol();
      return [];
    }
  }

  async function refreshVolData(resetRange = false) {
    if (!volSym) return;
    const gen = ++volLoadGen;
    if (volSymLbl) volSymLbl.textContent = volSym.label;
    const allowHourly = hasHourlyData(volSym);
    if (!allowHourly && (volTf === "1H" || volTf === "4H")) {
      volTf = "1D";
      if (!volWinCustom) { volWin = VOL_DEFAULT_WIN["1D"]; syncVolWinUi(); }
    }
    syncVolTfButtons();
    volHourlyRows = [];
    volHourlyLoadedFor = null;
    volHourlyLoading = allowHourly;

    if (volOverlayEl) {
      volOverlayEl.textContent = `Loading ${volSym.label} history\u2026`;
      volOverlayEl.hidden = false;
    }
    try {
      const daily = await fetchCorrDailyRows(volSym);
      if (gen !== volLoadGen) return;
      volDailyRows = daily;

      if (volTf === "1H" || volTf === "4H") {
        if (volOverlayEl) {
          volOverlayEl.textContent = `Loading ${volSym.label} hourly history\u2026`;
          volOverlayEl.hidden = false;
        }
        await ensureVolHourlyLoaded(volSym, gen);
        return;
      }

      recomputeVolSeries(resetRange);
      if (!volSeries || volSeries.bars.length < 5) {
        if (volOverlayEl) {
          volOverlayEl.textContent = `Insufficient historical data for ${volSym.label}.`;
          volOverlayEl.hidden = false;
        }
        drawAllVol();
        return;
      }
      if (volOverlayEl) volOverlayEl.hidden = true;
      drawAllVol();

      // Load hourly bars asynchronously in background to populate Multi-TF 1H & 4H comparison
      if (allowHourly) {
        ensureVolHourlyLoaded(volSym, gen);
      }
    } catch (_) {
      if (gen !== volLoadGen) return;
      if (volOverlayEl) {
        volOverlayEl.textContent = `Could not load historical data for ${volSym.label}.`;
        volOverlayEl.hidden = false;
      }
    }
  }

  function setVolTf(nextTf) {
    if (!VOL_TFS.includes(nextTf) || !volSym) return;
    if ((nextTf === "1H" || nextTf === "4H") && !hasHourlyData(volSym)) return;
    if (volTf === nextTf) return;
    volTf = nextTf;
    if (!volWinCustom) {
      volWin = VOL_DEFAULT_WIN[volTf] || 20;
      syncVolWinUi();
    }
    syncVolTfButtons();
    if ((volTf === "1H" || volTf === "4H") && volHourlyLoadedFor !== volSym.id) {
      const gen = volLoadGen;
      if (volOverlayEl) {
        volOverlayEl.textContent = `Loading ${volSym.label} hourly history\u2026`;
        volOverlayEl.hidden = false;
      }
      ensureVolHourlyLoaded(volSym, gen);
      return;
    }
    recomputeVolSeries(true);
    if (volOverlayEl) {
      if (!volSeries || volSeries.bars.length < 5) {
        volOverlayEl.textContent = `Insufficient ${volTf} history for ${volSym.label}.`;
        volOverlayEl.hidden = false;
      } else {
        volOverlayEl.hidden = true;
      }
    }
    drawAllVol();
  }

  function setVolWindow(val, isCustom = true) {
    const w = Math.max(3, Math.min(365, Math.round(Number(val)) || 20));
    volWin = w;
    volWinCustom = isCustom;
    syncVolWinUi();
    recomputeVolSeries(false);
    drawAllVol();
  }

  function closeVolModal() {
    closeCorrPicker();
    if (volModal) volModal.hidden = true;
    volDrag = null;
  }

  function closeVolModalOrPicker() {
    if (corrPickPop && !corrPickPop.hidden) { closeCorrPicker(); return; }
    closeVolModal();
  }

  function openVolModal(symOpt = null) {
    if (!volModal) return;
    closeAllPopovers();
    if (corrModal && !corrModal.hidden) closeCorrModal();
    if (symOpt) {
      volSym = symOpt;
    } else if (!replayBlind && activeSymbol) {
      volSym = activeSymbol;
    } else if (!volSym) {
      volSym = resolveInitialSymbol("BTC-USD");
    }
    volModal.hidden = false;
    refreshVolData(true);
  }

  function exportVolPng() {
    if (!volSeries || !volSym) return;
    const W = 1600, H = 960;
    const out = document.createElement("canvas");
    out.width = W; out.height = H;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, W, 68);
    ctx.strokeStyle = "#e2e8f0"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, 68.5); ctx.lineTo(W, 68.5); ctx.stroke();
    ctx.fillStyle = "#0f172a";
    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    const st = volLastStats;
    const regTxt = st && st.regime ? `  \u2014  ${st.regime.label} (${Math.round(st.pctile)}th pct)` : "";
    ctx.fillText(`Volatility: ${volSym.label} (${volTf})${regTxt}`, 22, 26);
    ctx.fillStyle = "#475569";
    ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, monospace';
    const dec = volMetric === "atrp" ? 2 : 1;
    const statLine = st
      ? `${volMetricName(volMetric)}(${volSeries.w})=${Number.isFinite(st.cur) ? st.cur.toFixed(dec) + "%" : "\u2014"} ${volMetricUnit(volMetric)} \u00b7 Avg=${Number.isFinite(st.avgV) ? st.avgV.toFixed(dec) + "%" : "\u2014"} \u00b7 1\u03c3 ${volTf}=${Number.isFinite(st.barSigPct) ? "\u00b1" + st.barSigPct.toFixed(2) + "%" : "\u2014"} \u00b7 ${volSeries.keys[volViewStart]} \u2013 ${volSeries.keys[volViewEnd - 1]}`
      : "";
    ctx.fillText(statLine, 22, 50);

    const topH = 470, botY = 68 + topH, botH = H - botY, leftW = Math.round(W * 0.58), rightW = W - leftW;
    const savedHover = volHoverIdx;
    volHoverIdx = -1;
    ctx.save(); ctx.translate(0, 68); drawVolMainTo(ctx, W, topH);
    ctx.fillStyle = "#334155"; ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`${volTf} ${volMetricName(volMetric)}(${volSeries.w}) ${volMetricUnit(volMetric)}`, 14, 6);
    ctx.restore();
    ctx.save(); ctx.translate(0, botY); drawVolPxTo(ctx, leftW, botH);
    ctx.fillStyle = "#334155"; ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`Price & ${volTf} Bar Returns`, 14, 6);
    ctx.restore();
    ctx.save(); ctx.translate(leftW, botY); drawVolSideTo(ctx, rightW, botH);
    ctx.fillStyle = "#334155"; ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = "left"; ctx.textBaseline = "top";
    const sLbl = volSideMode === "mtf" ? "Multi-TF Comparison" : volSideMode === "term" ? "Term Structure" : "Return Distribution";
    ctx.fillText(sLbl, 14, 6);
    ctx.restore();
    volHoverIdx = savedHover;

    ctx.strokeStyle = "#cbd5e1"; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, botY + 0.5); ctx.lineTo(W, botY + 0.5);
    ctx.moveTo(leftW + 0.5, botY); ctx.lineTo(leftW + 0.5, H);
    ctx.stroke();

    const clean = (s) => s.replace(/[^A-Za-z0-9._-]+/g, "_");
    const fname = `volatility_${clean(volSym.label)}_${volTf}_${volMetric}.png`;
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

  // Interactive events for Volatility Chart
  if (volBtn) volBtn.addEventListener("click", (e) => { e.stopPropagation(); openVolModal(); });
  if (volCloseBtn) volCloseBtn.addEventListener("click", closeVolModal);
  if (volExportBtn) volExportBtn.addEventListener("click", exportVolPng);
  if (volModal) {
    volModal.addEventListener("click", (e) => {
      if (e.target === volModal) closeVolModal();
      else if (corrPickPop && !corrPickPop.hidden && !e.target.closest("#corr-pick-pop") && !e.target.closest(".corr-sym-btn")) closeCorrPicker();
    });
  }
  if (volSymBtn) volSymBtn.addEventListener("click", (e) => { e.stopPropagation(); openCorrPicker("vol", volSymBtn); });
  if (volTfSeg) {
    volTfSeg.querySelectorAll("[data-vtf]").forEach((b) => b.addEventListener("click", () => setVolTf(b.dataset.vtf)));
  }
  if (volMetSeg) {
    volMetSeg.querySelectorAll("[data-vmet]").forEach((b) => b.addEventListener("click", () => {
      if (volMetric === b.dataset.vmet) return;
      volMetric = b.dataset.vmet;
      volMetSeg.querySelectorAll("[data-vmet]").forEach((x) => x.classList.toggle("active", x === b));
      computeVolMtfSummary();
      drawAllVol();
    }));
  }
  if (volModal) {
    volModal.querySelectorAll("[data-vwin]").forEach((b) => b.addEventListener("click", () => setVolWindow(b.dataset.vwin, true)));
  }
  if (volWinIn) {
    volWinIn.addEventListener("change", () => setVolWindow(volWinIn.value, true));
    volWinIn.addEventListener("keydown", (e) => { if (e.key === "Enter") setVolWindow(volWinIn.value, true); });
  }
  if (volRngSeg) {
    volRngSeg.querySelectorAll("[data-vrng]").forEach((b) => b.addEventListener("click", () => applyVolRange(b.dataset.vrng, true)));
  }
  if (volSideTabs) {
    volSideTabs.querySelectorAll("[data-vside]").forEach((b) => b.addEventListener("click", () => {
      if (volSideMode === b.dataset.vside) return;
      volSideMode = b.dataset.vside;
      volSideTabs.querySelectorAll("[data-vside]").forEach((x) => x.classList.toggle("active", x === b));
      drawAllVol();
    }));
  }

  // Synced hover, wheel-zoom, drag-pan & double-click reset on volatility & price canvases
  const bindVolTsCanvas = (cv) => {
    if (!cv) return;
    cv.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !volSeries) return;
      cv.setPointerCapture(e.pointerId);
      volDrag = { startX: e.clientX, origStart: volViewStart, origEnd: volViewEnd, w: Math.max(10, cv.clientWidth - 76) };
    });
    cv.addEventListener("pointermove", (e) => {
      if (!volSeries || volViewEnd <= volViewStart) return;
      const rect = cv.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const plotW = Math.max(10, rect.width - 76);
      if (volDrag) {
        const span = volDrag.origEnd - volDrag.origStart;
        const shift = Math.round(((volDrag.startX - e.clientX) / volDrag.w) * span);
        const n = volSeries.keys.length;
        const ns = Math.max(0, Math.min(n - span, volDrag.origStart + shift));
        volViewStart = ns;
        volViewEnd = ns + span;
        volRange = "CUSTOM";
        if (volRngSeg) volRngSeg.querySelectorAll("[data-vrng]").forEach((b) => b.classList.remove("active"));
        scheduleVolDraw(true);
        return;
      }
      const nextIdx = corrXToIdx(x, 12, plotW, volViewStart, volViewEnd);
      if (nextIdx !== volHoverIdx) { volHoverIdx = nextIdx; scheduleVolDraw(false); }
    });
    const endDrag = () => { volDrag = null; };
    cv.addEventListener("pointerup", endDrag);
    cv.addEventListener("pointercancel", endDrag);
    cv.addEventListener("pointerleave", () => {
      volDrag = null;
      if (volHoverIdx !== -1) { volHoverIdx = -1; scheduleVolDraw(false); }
    });
    cv.addEventListener("wheel", (e) => {
      if (!volSeries || volSeries.keys.length <= 12) return;
      e.preventDefault();
      const rect = cv.getBoundingClientRect();
      const plotW = Math.max(10, rect.width - 76);
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - 12) / plotW));
      const n = volSeries.keys.length;
      const span = volViewEnd - volViewStart;
      const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;
      const nextSpan = Math.max(12, Math.min(n, Math.round(span * factor)));
      if (nextSpan === span) return;
      const anchor = volViewStart + frac * span;
      let ns = Math.round(anchor - frac * nextSpan);
      ns = Math.max(0, Math.min(n - nextSpan, ns));
      volViewStart = ns;
      volViewEnd = ns + nextSpan;
      volRange = "CUSTOM";
      if (volRngSeg) volRngSeg.querySelectorAll("[data-vrng]").forEach((b) => b.classList.remove("active"));
      scheduleVolDraw(true);
    }, { passive: false });
    cv.addEventListener("dblclick", () => applyVolRange("ALL", true));
  };
  bindVolTsCanvas(volMainCanvas);
  bindVolTsCanvas(volPxCanvas);

  // Interactive Multi-TF bar hover & click-to-switch-timeframe
  if (volSideCanvas) {
    volSideCanvas.addEventListener("pointermove", (e) => {
      if (volSideMode !== "mtf" || !volMtfHitRects.length) {
        volSideCanvas.style.cursor = "default";
        if (volMtfHoverTf !== null) { volMtfHoverTf = null; scheduleVolDraw(false); }
        return;
      }
      const rect = volSideCanvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const hit = volMtfHitRects.find((r) => r.enabled && mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h);
      const nextTf = hit ? hit.tf : null;
      volSideCanvas.style.cursor = hit ? "pointer" : "default";
      if (nextTf !== volMtfHoverTf) { volMtfHoverTf = nextTf; scheduleVolDraw(false); }
    });
    volSideCanvas.addEventListener("pointerleave", () => {
      volSideCanvas.style.cursor = "default";
      if (volMtfHoverTf !== null) { volMtfHoverTf = null; scheduleVolDraw(false); }
    });
    volSideCanvas.addEventListener("click", (e) => {
      if (volSideMode !== "mtf" || !volMtfHitRects.length) return;
      const rect = volSideCanvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const hit = volMtfHitRects.find((r) => r.enabled && mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h);
      if (hit && hit.tf !== volTf) setVolTf(hit.tf);
    });
  }
  const volBodyEl = document.getElementById("vol-body");
  if (volBodyEl) new ResizeObserver(() => { if (volModal && !volModal.hidden) scheduleVolDraw(false); }).observe(volBodyEl);
