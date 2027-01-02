  // --- Persistent Full-History MA & MACD Indicator Cache (All 20 Timeframes: 1H–1Y) ---
  // Precomputes exact SMA (MA1..MA5) and SMA-seeded EMA MACD(12, 26, 9) over 100% of each
  // symbol's full historical OHLC series across all 13 daily+ timeframes and 7 hourly timeframes,
  // saving compact exact snapshots to IndexedDB ("indicators" store) & optional local SQLite.
  const IND_TAIL_LEN = 10;
  const DAILY_PLUS_TFS = ALL_TFS.filter((tf) => !isHourly(tf));
  const HOURLY_TFS = ALL_TFS.filter((tf) => isHourly(tf));
  const IND_MA_PAIR_INDEX = (() => {
    const map = {};
    let idx = 0;
    for (let a = 0; a < 5; a++) {
      for (let b = a + 1; b < 5; b++) map[`${a}_${b}`] = idx++;
    }
    return map;
  })();

  function indMaSigForGran(sym, isHr) {
    const tfs = isHr ? HOURLY_TFS : DAILY_PLUS_TFS;
    let hasCustom = false;
    for (let i = 0; i < tfs.length; i++) {
      if (Object.prototype.hasOwnProperty.call(MA_PERIOD_OVERRIDES, maStoreKey(tfs[i], sym))) {
        hasCustom = true;
        break;
      }
    }
    if (!hasCustom) {
      if (isHr) return "hr";
      return isFiveDaySymbol(sym) ? "5d" : "7d";
    }
    return tfs.map((tf) => (getMaPeriods(tf, sym) || []).join(",")).join(";");
  }

  function indDivSig(sym, divInfo) {
    if (!adjDiv || !sym || !needsDivAdjust(sym)) return "0";
    const divs = divInfo && Array.isArray(divInfo.dividends) ? divInfo.dividends : null;
    if (!divs || !divs.length) return "0";
    const last = divs[divs.length - 1];
    return `${divs.length}:${last[0]}:${Number(last[1] || 0).toFixed(6)}`;
  }

  function indAnomOverrideSig(symId) {
    if (!symId || !anomalyBarOverrides || anomalyBarOverrides.size === 0) return "";
    const pref = `${symId}|D|`;
    const parts = [];
    for (const [k, v] of anomalyBarOverrides) {
      if (k.startsWith(pref)) parts.push(`${k.slice(pref.length)}:${v ? 1 : 0}`);
    }
    if (!parts.length) return "";
    parts.sort();
    return parts.join(",");
  }

  function indDailyDataSig(rawRows, altFixesMap) {
    if (!Array.isArray(rawRows) || !rawRows.length) return "";
    const last = rawRows[rawRows.length - 1];
    const afSz = altFixesMap ? (altFixesMap instanceof Map ? altFixesMap.size : (Array.isArray(altFixesMap) ? altFixesMap.length : 0)) : 0;
    return `${rawRows.length}|${rawRows[0][0]}|${last[0]}|${last[4]}|${afSz}`;
  }

  function indHourlyDataSig(rawRows) {
    if (!Array.isArray(rawRows) || !rawRows.length) return "";
    const last = rawRows[rawRows.length - 1];
    return `${rawRows.length}|${rawRows[0][0]}|${last[0]}|${last[4]}`;
  }

  function resampleDailyCloses(cleanDailyRows, tf) {
    const len = cleanDailyRows ? cleanDailyRows.length : 0;
    const keys = [];
    const closes = [];
    if (!len) return { keys, closes, lastDay: "" };
    for (let i = 0; i < len; i++) {
      const r = cleanDailyRows[i];
      const d = r[0];
      const c = r[4];
      const key = tf === "1D" ? d : bucketKey(d, tf);
      const lastIdx = keys.length - 1;
      if (lastIdx >= 0 && keys[lastIdx] === key) {
        closes[lastIdx] = c;
      } else {
        keys.push(key);
        closes.push(c);
      }
    }
    return { keys, closes, lastDay: cleanDailyRows[len - 1][0] };
  }

  function resampleHourlyCloses(hourlyRows, tf, divTbl = null) {
    const len = hourlyRows ? hourlyRows.length : 0;
    const keys = [];
    const closes = [];
    if (!len) return { keys, closes };
    const tfSec = TF_META[tf].hours * HOUR_SEC;
    const stepTs = divTbl ? divTbl.stepTs : null;
    const stepFac = divTbl ? divTbl.stepFac : null;
    const stepLen = stepTs ? stepTs.length : 0;
    let si = 0;
    for (let i = 0; i < len; i++) {
      const r = hourlyRows[i];
      const ts = r[0];
      while (si < stepLen && ts >= stepTs[si]) si++;
      const f = si < stepLen ? stepFac[si] : 1;
      const c = r[4] * f;
      const bTs = ts - (ts % tfSec);
      const lastIdx = keys.length - 1;
      if (lastIdx >= 0 && keys[lastIdx] === bTs) {
        closes[lastIdx] = c;
      } else {
        keys.push(bTs);
        closes.push(c);
      }
    }
    return { keys, closes };
  }

  // Exact full-history MA(1..5) + MACD(12,26,9) snapshot for one resampled timeframe series.
  // Formulas match recomputeMas() / recomputeMacd() / recomputeMaCrosses() / recomputeMacdCrosses() bit-for-bit.
  function computeTfIndicatorSnapshot(keys, closes, maPeriods, lastDay = "") {
    const n = closes ? closes.length : 0;
    if (!n) return null;
    const periods = Array.isArray(maPeriods) && maPeriods.length === 5 ? maPeriods.slice() : [7, 30, 91, 182, 365];

    // 1. Prefix-sum SMA for all 5 chart MA periods (exact match to recomputeMas)
    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + closes[i];
    const maArrays = new Array(5);
    const maTailSums = new Array(5);
    for (let k = 0; k < 5; k++) {
      const p = periods[k];
      const arr = new Array(n).fill(null);
      if (p > 0 && n >= p) {
        for (let i = p - 1; i < n; i++) arr[i] = (prefix[i + 1] - prefix[i + 1 - p]) / p;
        maTailSums[k] = prefix[n - 1] - prefix[n - p];
      } else {
        maTailSums[k] = null;
      }
      maArrays[k] = arr;
    }

    // 2. SMA-seeded EMA MACD(12, 26, 9) (exact match to recomputeMacd)
    const ef = new Array(n).fill(null);
    const es = new Array(n).fill(null);
    const line = new Array(n).fill(null);
    const sig = new Array(n).fill(null);
    const hist = new Array(n).fill(null);
    if (n >= MACD_FAST) {
      let s = 0;
      for (let i = 0; i < MACD_FAST; i++) s += closes[i];
      ef[MACD_FAST - 1] = s / MACD_FAST;
      for (let i = MACD_FAST; i < n; i++) ef[i] = closes[i] * MACD_K_FAST + ef[i - 1] * (1 - MACD_K_FAST);
    }
    if (n >= MACD_SLOW) {
      let s = 0;
      for (let i = 0; i < MACD_SLOW; i++) s += closes[i];
      es[MACD_SLOW - 1] = s / MACD_SLOW;
      line[MACD_SLOW - 1] = ef[MACD_SLOW - 1] - es[MACD_SLOW - 1];
      for (let i = MACD_SLOW; i < n; i++) {
        es[i] = closes[i] * MACD_K_SLOW + es[i - 1] * (1 - MACD_K_SLOW);
        line[i] = ef[i] - es[i];
      }
    }
    const sigStart = MACD_SLOW + MACD_SIGNAL - 2;
    if (n > sigStart) {
      let s = 0;
      for (let i = MACD_SLOW - 1; i <= sigStart; i++) s += line[i];
      sig[sigStart] = s / MACD_SIGNAL;
      hist[sigStart] = line[sigStart] - sig[sigStart];
      for (let i = sigStart + 1; i < n; i++) {
        sig[i] = line[i] * MACD_K_SIG + sig[i - 1] * (1 - MACD_K_SIG);
        hist[i] = line[i] - sig[i];
      }
    }

    const tailStart = Math.max(0, n - IND_TAIL_LEN);

    // 3. Exact pre-tail cross signs & diffs so tail scanning is 100% bit-exact even across diff === 0 bars
    const macdStarts = [sigStart, MACD_SLOW - 1, sigStart];
    const macdPre = [0, 0, 0, null, null, null];
    for (let pair = 0; pair < 3; pair++) {
      let prevSign = 0;
      let prevDiff = null;
      const va = pair === 2 ? sig : line;
      const vb = pair === 0 ? sig : null;
      for (let i = macdStarts[pair]; i < tailStart; i++) {
        const fa = va[i];
        const fb = vb ? vb[i] : 0;
        if (fa === null || fb === null) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (sign !== 0) {
          prevSign = sign;
          prevDiff = d;
        }
      }
      macdPre[pair] = prevSign;
      macdPre[3 + pair] = prevDiff;
    }

    const maPre = new Array(10).fill(0);
    let pIdx = 0;
    for (let a = 0; a < 5; a++) {
      for (let b = a + 1; b < 5; b++) {
        if (periods[a] !== periods[b]) {
          const fast = periods[a] < periods[b] ? a : b;
          const slow = fast === a ? b : a;
          const vf = maArrays[fast];
          const vs = maArrays[slow];
          let prevSign = 0;
          const start = periods[slow] - 1;
          for (let i = start; i < tailStart; i++) {
            const fa = vf[i], fb = vs[i];
            if (fa === null || fb === null) continue;
            const d = fa - fb;
            const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
            if (sign !== 0) prevSign = sign;
          }
          maPre[pIdx] = prevSign;
        }
        pIdx++;
      }
    }

    // 4. Tail rows: [barKey, close, [ma1..ma5], macdLine, macdSig, macdHist]
    const tail = new Array(n - tailStart);
    for (let i = tailStart; i < n; i++) {
      tail[i - tailStart] = [
        keys[i],
        closes[i],
        [maArrays[0][i], maArrays[1][i], maArrays[2][i], maArrays[3][i], maArrays[4][i]],
        line[i],
        sig[i],
        hist[i],
      ];
    }

    // 5. O(1) forming-bar EMA state at index n - 2 (when strictly past signal seed bar)
    const emaPrev = (n > MACD_SLOW + MACD_SIGNAL - 1 && ef[n - 2] !== null && es[n - 2] !== null && sig[n - 2] !== null)
      ? [ef[n - 2], es[n - 2], sig[n - 2]]
      : null;

    const snap = {
      n,
      lastKey: keys[n - 1],
      lastClose: closes[n - 1],
      prevClose: n >= 2 ? closes[n - 2] : closes[n - 1],
      maP: periods,
      tail,
      macdPre,
      maPre,
      emaPrev,
      maTailSums,
    };
    if (lastDay) snap.lastDay = lastDay;
    return snap;
  }

  function computeMonthlyTradingValue(cleanDailyRows, sym) {
    const n = Array.isArray(cleanDailyRows) ? cleanDailyRows.length : 0;
    if (!n) return 0;
    const lastDate = String(cleanDailyRows[n - 1][0] || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDate)) return 0;
    const cutoff = addDaysIso(lastDate, -30);
    const volIsUsd = Boolean(sym && sym.kind === "mcap");
    const closeIsUsdVol = Boolean(sym && sym.id === "DEX.VOL");
    let sum = 0;
    for (let i = n - 1; i >= 0; i--) {
      const r = cleanDailyRows[i];
      if (!r || String(r[0] || "") <= cutoff) break;
      const c = Number(r[4]);
      const v = Number(r[5]);
      if (closeIsUsdVol) {
        if (Number.isFinite(c) && c > 0) sum += c;
      } else if (volIsUsd) {
        if (Number.isFinite(v) && v > 0) sum += v;
      } else if (Number.isFinite(c) && c > 0 && Number.isFinite(v) && v > 0) {
        sum += c * v;
      }
    }
    return sum;
  }

  function computeDailyIndicatorPartial(sym, rawDailyRows, altFixesMap = null, divInfo = null, preCleanedRows = null) {
    if (!sym || !Array.isArray(rawDailyRows) || !rawDailyRows.length) return null;
    const cleanRows = preCleanedRows && preCleanedRows.length === rawDailyRows.length
      ? preCleanedRows
      : corrApplyCleanDailyRows(sym, rawDailyRows, altFixesMap, null, divInfo);
    if (!cleanRows || !cleanRows.length) return null;
    const tfs = {};
    for (let i = 0; i < DAILY_PLUS_TFS.length; i++) {
      const tf = DAILY_PLUS_TFS[i];
      const { keys, closes, lastDay } = resampleDailyCloses(cleanRows, tf);
      const snap = computeTfIndicatorSnapshot(keys, closes, getMaPeriods(tf, sym), lastDay);
      if (snap) tfs[tf] = snap;
    }
    const maSig = indMaSigForGran(sym, false);
    const divSig = indDivSig(sym, divInfo);
    const ovSig = indAnomOverrideSig(sym.id);
    const savedMs = Date.now();
    const mtv = computeMonthlyTradingValue(cleanRows, sym);
    return {
      id: sym.id,
      v: IND_CACHE_VERSION,
      savedMs,
      dailySig: indDailyDataSig(rawDailyRows, altFixesMap),
      dMeta: { anom: Boolean(anomalyFixEnabled), ov: ovSig, div: divSig, ma: maSig, savedMs },
      mtv,
      tfs,
    };
  }

  async function computeDailyIndicatorPartialAsync(sym, rawDailyRows, altFixesMap = null, divInfo = null, preCleanedRows = null, yieldFn = null) {
    if (!sym || !Array.isArray(rawDailyRows) || !rawDailyRows.length) return null;
    const cleanRows = preCleanedRows && preCleanedRows.length === rawDailyRows.length
      ? preCleanedRows
      : corrApplyCleanDailyRows(sym, rawDailyRows, altFixesMap, null, divInfo);
    if (!cleanRows || !cleanRows.length) return null;
    const tfs = {};
    for (let i = 0; i < DAILY_PLUS_TFS.length; i++) {
      const tf = DAILY_PLUS_TFS[i];
      const { keys, closes, lastDay } = resampleDailyCloses(cleanRows, tf);
      const snap = computeTfIndicatorSnapshot(keys, closes, getMaPeriods(tf, sym), lastDay);
      if (snap) tfs[tf] = snap;
      if (yieldFn && cleanRows.length >= 1200 && (i % 3 === 2) && i < DAILY_PLUS_TFS.length - 1) {
        await yieldFn();
      }
    }
    const maSig = indMaSigForGran(sym, false);
    const divSig = indDivSig(sym, divInfo);
    const ovSig = indAnomOverrideSig(sym.id);
    const savedMs = Date.now();
    const mtv = computeMonthlyTradingValue(cleanRows, sym);
    return {
      id: sym.id,
      v: IND_CACHE_VERSION,
      savedMs,
      dailySig: indDailyDataSig(rawDailyRows, altFixesMap),
      dMeta: { anom: Boolean(anomalyFixEnabled), ov: ovSig, div: divSig, ma: maSig, savedMs },
      mtv,
      tfs,
    };
  }

  async function computeHourlyIndicatorPartialAsync(sym, rawHourlyRows, divTbl = null, divInfo = null, yieldFn = null) {
    if (!sym || !Array.isArray(rawHourlyRows) || !rawHourlyRows.length) return null;
    const tfs = {};
    for (let i = 0; i < HOURLY_TFS.length; i++) {
      const tf = HOURLY_TFS[i];
      const { keys, closes } = resampleHourlyCloses(rawHourlyRows, tf, divTbl);
      const snap = computeTfIndicatorSnapshot(keys, closes, getMaPeriods(tf, sym), "");
      if (snap) tfs[tf] = snap;
      if (yieldFn && rawHourlyRows.length >= 1200 && (i % 3 === 2) && i < HOURLY_TFS.length - 1) {
        await yieldFn();
      }
    }
    const maSig = indMaSigForGran(sym, true);
    const divSig = divTbl ? indDivSig(sym, divInfo) : "0";
    const savedMs = Date.now();
    return {
      id: sym.id,
      v: IND_CACHE_VERSION,
      savedMs,
      hourlySig: indHourlyDataSig(rawHourlyRows),
      hMeta: { div: divSig, ma: maSig, savedMs },
      tfs,
    };
  }

  function computeHourlyIndicatorPartial(sym, rawHourlyRows, divTbl = null, divInfo = null) {
    if (!sym || !Array.isArray(rawHourlyRows) || !rawHourlyRows.length) return null;
    const tfs = {};
    for (let i = 0; i < HOURLY_TFS.length; i++) {
      const tf = HOURLY_TFS[i];
      const { keys, closes } = resampleHourlyCloses(rawHourlyRows, tf, divTbl);
      const snap = computeTfIndicatorSnapshot(keys, closes, getMaPeriods(tf, sym), "");
      if (snap) tfs[tf] = snap;
    }
    const maSig = indMaSigForGran(sym, true);
    const divSig = divTbl ? indDivSig(sym, divInfo) : "0";
    const savedMs = Date.now();
    return {
      id: sym.id,
      v: IND_CACHE_VERSION,
      savedMs,
      hourlySig: indHourlyDataSig(rawHourlyRows),
      hMeta: { div: divSig, ma: maSig, savedMs },
      tfs,
    };
  }

  function isCachedIndicatorTfFresh(indRec, sym, tf, divInfo = null) {
    if (!indRec || indRec.v !== IND_CACHE_VERSION || !indRec.tfs || !indRec.tfs[tf]) return false;
    const hr = isHourly(tf);
    const tfObj = indRec.tfs[tf];
    if (!tfObj || !Array.isArray(tfObj.tail) || !tfObj.tail.length) return false;
    const wantPeriods = getMaPeriods(tf, sym);
    if (wantPeriods && Array.isArray(tfObj.maP)) {
      if (tfObj.maP.length !== wantPeriods.length) return false;
      for (let k = 0; k < wantPeriods.length; k++) {
        if (tfObj.maP[k] !== wantPeriods[k]) return false;
      }
    }
    if (hr) {
      const hm = indRec.hMeta;
      if (!hm || hm.ma !== indMaSigForGran(sym, true)) return false;
      if (adjDiv && needsDivAdjust(sym)) {
        const wantDiv = indDivSig(sym, divInfo);
        if ((hm.div || "0") !== wantDiv) return false;
      } else if (hm.div && hm.div !== "0") {
        return false;
      }
      return true;
    }
    const dm = indRec.dMeta;
    if (!dm) return false;
    if (Boolean(dm.anom) !== Boolean(anomalyFixEnabled)) return false;
    if ((dm.ov || "") !== indAnomOverrideSig(sym.id)) return false;
    if (dm.ma !== indMaSigForGran(sym, false)) return false;
    if (adjDiv && needsDivAdjust(sym)) {
      const wantDiv = indDivSig(sym, divInfo);
      if ((dm.div || "0") !== wantDiv) return false;
    } else if (dm.div && dm.div !== "0") {
      return false;
    }
    return true;
  }

  // O(1) bit-exact forming-bar live-price patch on a cached TF snapshot (no OHLC reload needed).
  function patchCachedTfWithLivePx(tfObj, livePx) {
    if (!tfObj || !Array.isArray(tfObj.tail) || !tfObj.tail.length) return tfObj;
    if (!Number.isFinite(livePx) || livePx <= 0) return tfObj;
    if (Math.abs(livePx - tfObj.lastClose) <= 1e-12 * Math.max(1, tfObj.lastClose)) return tfObj;
    const nextTail = tfObj.tail.slice();
    const lastIdx = nextTail.length - 1;
    const prevLast = nextTail[lastIdx];
    const nextMas = Array.isArray(prevLast[2]) ? prevLast[2].slice() : [null, null, null, null, null];
    if (Array.isArray(tfObj.maTailSums) && Array.isArray(tfObj.maP)) {
      for (let k = 0; k < nextMas.length; k++) {
        const tsSum = tfObj.maTailSums[k];
        const p = tfObj.maP[k];
        if (tsSum !== null && tsSum !== undefined && p > 0) {
          nextMas[k] = (tsSum + livePx) / p;
        }
      }
    }
    let mLine = prevLast[3], mSig = prevLast[4], mHist = prevLast[5];
    if (Array.isArray(tfObj.emaPrev) && tfObj.emaPrev.length === 3 && tfObj.emaPrev[0] !== null && tfObj.emaPrev[1] !== null && tfObj.emaPrev[2] !== null) {
      const ef = livePx * MACD_K_FAST + tfObj.emaPrev[0] * (1 - MACD_K_FAST);
      const es = livePx * MACD_K_SLOW + tfObj.emaPrev[1] * (1 - MACD_K_SLOW);
      mLine = ef - es;
      mSig = mLine * MACD_K_SIG + tfObj.emaPrev[2] * (1 - MACD_K_SIG);
      mHist = mLine - mSig;
    }
    nextTail[lastIdx] = [prevLast[0], livePx, nextMas, mLine, mSig, mHist];
    return { ...tfObj, lastClose: livePx, tail: nextTail };
  }

  function formatCachedBarLabel(barKey) {
    if (typeof barKey === "number" && Number.isFinite(barKey)) {
      return typeof formatLocalDateTime === "function" ? formatLocalDateTime(barKey) : String(barKey);
    }
    return String(barKey || "");
  }

  // Exact Screener MACD evaluation directly from cached full-history TF snapshot.
  function evalMacdFromCachedTf(tfObj, pairMode, dirMode, maxBarsAgo) {
    if (!tfObj || !Array.isArray(tfObj.tail) || !tfObj.tail.length || tfObj.n < MACD_SLOW + 2) return [];
    const tail = tfObj.tail;
    const tLen = tail.length;
    const pre = Array.isArray(tfObj.macdPre) ? tfObj.macdPre : [0, 0, 0, null, null, null];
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
      let prevSign = Number(pre[pair]) || 0;
      let prevDiff = pre[3 + pair] !== undefined ? pre[3 + pair] : null;
      let bestHit = null;
      for (let i = 0; i < tLen; i++) {
        const row = tail[i];
        const fa = pair === 2 ? row[4] : row[3];
        const fb = pair === 0 ? row[4] : 0;
        if (fa === null || fa === undefined || fb === null || fb === undefined) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          const barsAgo = (tLen - 1) - i;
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
                barIdx: (tfObj.n - tLen) + i,
                barLabel: formatCachedBarLabel(row[0]),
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

  // Exact Screener Chart-MA evaluation directly from cached full-history TF snapshot.
  function evalMaFromCachedTf(tfObj, sym, maPairMode, dirMode, maxBarsAgo) {
    if (!tfObj || !Array.isArray(tfObj.tail) || !tfObj.tail.length || tfObj.n < 4) return [];
    const periods = tfObj.maP;
    if (!Array.isArray(periods) || periods.length !== 5) return [];
    const tail = tfObj.tail;
    const tLen = tail.length;
    const maPre = Array.isArray(tfObj.maPre) ? tfObj.maPre : new Array(10).fill(0);

    const pairs = [];
    if (maPairMode === "any") {
      const enabledIdxs = [];
      for (let k = 0; k < periods.length; k++) {
        if (MAS[k] && MAS[k].enabled) enabledIdxs.push(k);
      }
      const useIdxs = enabledIdxs.length >= 2 ? enabledIdxs : [0, 1, 2, 3, 4];
      for (let i = 0; i < useIdxs.length; i++) {
        for (let j = i + 1; j < useIdxs.length; j++) {
          const a = useIdxs[i], b = useIdxs[j];
          if (periods[a] && periods[b] && periods[a] !== periods[b]) pairs.push([a, b]);
        }
      }
    } else if (/^\d_\d$/.test(maPairMode)) {
      const [a, b] = maPairMode.split("_").map(Number);
      if (a >= 0 && b > a && b < 5 && periods[a] && periods[b] && periods[a] !== periods[b]) {
        pairs.push([a, b]);
      }
    }
    if (!pairs.length) return [];

    const hits = [];
    for (let pi = 0; pi < pairs.length; pi++) {
      const [a, b] = pairs[pi];
      const fast = periods[a] < periods[b] ? a : b;
      const slow = fast === a ? b : a;
      const fastP = periods[fast], slowP = periods[slow];
      if (tfObj.n <= slowP) continue;
      let prevSign = Number(maPre[IND_MA_PAIR_INDEX[`${a}_${b}`]]) || 0;
      let bestHit = null;
      for (let i = 0; i < tLen; i++) {
        const row = tail[i];
        const mas = row[2];
        const fa = mas ? mas[fast] : null;
        const fb = mas ? mas[slow] : null;
        if (fa === null || fa === undefined || fb === null || fb === undefined) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          const barsAgo = (tLen - 1) - i;
          if (barsAgo <= maxBarsAgo) {
            const bull = sign > 0;
            if (dirMode === "both" || (dirMode === "bull" && bull) || (dirMode === "bear" && !bull)) {
              const detail = `MA${fastP} ${fmtSymFull(sym, fa)} / MA${slowP} ${fmtSymFull(sym, fb)}`;
              bestHit = {
                kind: "ma",
                fastP,
                slowP,
                pairLabel: `MA(${fastP}) \u00d7 MA(${slowP})`,
                bull,
                barsAgo,
                barIdx: (tfObj.n - tLen) + i,
                barLabel: formatCachedBarLabel(row[0]),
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

  // Exact Screener MA upward/downward slope evaluation directly from cached TF snapshot.
  // maSel: "0".."4" (MA1..MA5) | "all" (all enabled chart MAs)
  // slopeDir: "up" | "down"; steps: consecutive bars sloping in direction (1 = current > prev)
  function evalMaDirFromCachedTf(tfObj, sym, maSel, slopeDir, steps = 1) {
    if (!tfObj || !Array.isArray(tfObj.tail) || !tfObj.tail.length) return [];
    const periods = tfObj.maP;
    if (!Array.isArray(periods) || periods.length !== 5) return [];
    const tail = tfObj.tail;
    const tLen = tail.length;
    const reqSteps = Math.max(1, Math.min(IND_TAIL_LEN - 1, Number(steps) || 1));
    if (tLen < reqSteps + 1) return [];
    const wantUp = slopeDir !== "down";

    let targetIdxs = [];
    if (maSel === "all") {
      for (let k = 0; k < 5; k++) if (MAS[k] && MAS[k].enabled) targetIdxs.push(k);
      if (!targetIdxs.length) targetIdxs = [0, 1, 2, 3, 4];
    } else {
      const k = Number(maSel);
      if (Number.isInteger(k) && k >= 0 && k < 5) targetIdxs = [k];
    }
    if (!targetIdxs.length) return [];

    const lastRow = tail[tLen - 1];
    const prevRow = tail[tLen - 2];
    const matched = [];
    for (let ti = 0; ti < targetIdxs.length; ti++) {
      const k = targetIdxs[ti];
      let ok = true;
      for (let s = 0; s < reqSteps; s++) {
        const curV = tail[tLen - 1 - s][2]?.[k];
        const prvV = tail[tLen - 2 - s][2]?.[k];
        if (!Number.isFinite(curV) || !Number.isFinite(prvV)) { ok = false; break; }
        if (wantUp ? !(curV > prvV) : !(curV < prvV)) { ok = false; break; }
      }
      if (!ok) {
        if (maSel === "all") return [];
        continue;
      }
      const curV = lastRow[2][k];
      const prvV = prevRow[2][k];
      const pctDiff = prvV > 0 ? ((curV - prvV) / prvV) * 100 : NaN;
      const pctTxt = Number.isFinite(pctDiff) ? ` (${pctDiff >= 0 ? "+" : ""}${pctDiff.toFixed(2)}%)` : "";
      matched.push({ k, p: periods[k], curV, pctTxt });
    }
    if (!matched.length) return [];

    const first = matched[0];
    const dirWord = wantUp ? "Up" : "Down";
    const stepTag = reqSteps > 1 ? ` (${reqSteps}b)` : "";
    const pairLabel = maSel === "all"
      ? `All MAs ${dirWord}${stepTag}`
      : `MA${first.k + 1}(${first.p}) ${dirWord}${stepTag}`;
    const detail = maSel === "all"
      ? matched.slice(0, 3).map((m) => `MA${m.p} ${fmtSymFull(sym, m.curV)}${m.pctTxt}`).join(" / ")
      : `MA${first.p} ${fmtSymFull(sym, first.curV)}${first.pctTxt}`;
    return [{
      kind: "ma",
      subkind: "ma_dir",
      maIdx: first.k,
      period: first.p,
      pairLabel,
      bull: wantUp,
      barsAgo: 0,
      barIdx: tfObj.n - 1,
      barLabel: formatCachedBarLabel(lastRow[0]),
      detail,
    }];
  }

  // Exact Screener MACD / Signal / Histogram value range evaluation from cached TF snapshot.
  // lineMode: "macd" | "sig" | "both" | "hist"
  function evalMacdValFromCachedTf(tfObj, lineMode, minVal, maxVal) {
    if (!tfObj || !Array.isArray(tfObj.tail) || !tfObj.tail.length) return [];
    const hasMin = minVal !== null && minVal !== undefined && Number.isFinite(minVal);
    const hasMax = maxVal !== null && maxVal !== undefined && Number.isFinite(maxVal);
    if (!hasMin && !hasMax) return [];
    const lastRow = tfObj.tail[tfObj.tail.length - 1];
    const mLine = lastRow[3];
    const mSig = lastRow[4];
    const mHist = lastRow[5];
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
    return [{
      kind: "macd",
      subkind: "macd_val",
      pairLabel,
      bull: refVal >= 0,
      barsAgo: 0,
      barIdx: tfObj.n - 1,
      barLabel: formatCachedBarLabel(lastRow[0]),
      detail,
    }];
  }

  function evalMtvRange(mtvVal, sym, minRaw, maxRaw, lastDate = "") {
    if (!Number.isFinite(mtvVal) || mtvVal <= 0) return [];
    const hasMin = minRaw !== null && minRaw !== undefined && Number.isFinite(minRaw);
    const hasMax = maxRaw !== null && maxRaw !== undefined && Number.isFinite(maxRaw);
    if (!hasMin && !hasMax) return [];
    if (hasMin && mtvVal < minRaw) return [];
    if (hasMax && mtvVal > maxRaw) return [];
    const pfx = currencyPrefix(sym) || "$";
    const fmtVal = fmtCompact(mtvVal, false, pfx, "full");
    return [{
      kind: "mtv",
      subkind: "mtv",
      pairLabel: `1M Val ${fmtVal}`,
      bull: true,
      neutral: true,
      barsAgo: 0,
      barIdx: 0,
      barLabel: String(lastDate || ""),
      detail: `30D Val ${fmtVal}`,
      mtv: mtvVal,
    }];
  }

  async function saveDailyIndicatorsForSymbol(sym, rawDailyRows, altFixesMap = null, divInfo = undefined, preCleanedRows = null) {
    if (!sym || !Array.isArray(rawDailyRows) || !rawDailyRows.length) return null;
    const resolvedDiv = divInfo !== undefined ? divInfo : (typeof loadCachedDivInfoForSymbol === "function" ? await loadCachedDivInfoForSymbol(sym) : null);
    const yfn = typeof yieldSyncToUi === "function" ? () => yieldSyncToUi(false) : null;
    const partial = await computeDailyIndicatorPartialAsync(sym, rawDailyRows, altFixesMap, resolvedDiv, preCleanedRows, yfn);
    if (!partial) return null;
    await idbMergeIndicatorRecords([partial]);
    if (serverSyncEnabled) serverPutIndicatorRecord(partial);
    return partial;
  }

  async function saveHourlyIndicatorsForSymbol(sym, rawHourlyRows, divTbl = undefined, divInfo = undefined) {
    if (!sym || !Array.isArray(rawHourlyRows) || !rawHourlyRows.length) return null;
    let resolvedDivInfo = divInfo;
    let resolvedDivTbl = divTbl;
    if (resolvedDivTbl === undefined && adjDiv && needsDivAdjust(sym)) {
      const st = (activeSymbol && sym.id === activeSymbol.id) ? activeState : symbolCache.get(sym.id);
      if (st && st.daily && st.daily.length && Array.isArray(st.dividends) && st.dividends.length) {
        resolvedDivTbl = getDivFactorTable(st, sym);
        resolvedDivInfo = { dividends: st.dividends, tz: st.divTz || exchangeTzFor(sym) };
      } else if (typeof loadCachedDivInfoForSymbol === "function") {
        resolvedDivInfo = resolvedDivInfo !== undefined ? resolvedDivInfo : await loadCachedDivInfoForSymbol(sym);
        if (resolvedDivInfo && resolvedDivInfo.dividends && resolvedDivInfo.dividends.length) {
          const dRec = await idbGetRecord("daily", sym.id);
          if (dRec && Array.isArray(dRec.rows) && dRec.rows.length) {
            resolvedDivTbl = computeDivFactorTable(dRec.rows, sym, resolvedDivInfo.dividends, resolvedDivInfo.tz || "");
          }
        }
      }
    }
    const yfn = typeof yieldSyncToUi === "function" ? () => yieldSyncToUi(false) : null;
    const partial = await computeHourlyIndicatorPartialAsync(sym, rawHourlyRows, resolvedDivTbl || null, resolvedDivInfo || null, yfn);
    if (!partial) return null;
    await idbMergeIndicatorRecords([partial]);
    if (serverSyncEnabled) serverPutIndicatorRecord(partial);
    return partial;
  }

  // Debounced indicator persistence hook called whenever flushIdbSave persists daily/hourly OHLC.
  const _indSaveTimers = new Map();
  function scheduleSymbolIndicatorSave(symId, storeName, savedRec) {
    if (!symId || !savedRec || !Array.isArray(savedRec.rows) || !savedRec.rows.length) return;
    const key = `${storeName}:${symId}`;
    const prev = _indSaveTimers.get(key);
    if (prev) clearTimeout(prev);
    _indSaveTimers.set(key, setTimeout(() => {
      _indSaveTimers.delete(key);
      const sym = (activeSymbol && activeSymbol.id === symId) ? activeSymbol : SYMBOL_BY_ID.get(symId);
      if (!sym) return;
      if (storeName === "daily") {
        const afMap = Array.isArray(savedRec.altFixes) && savedRec.altFixes.length ? new Map(savedRec.altFixes) : null;
        saveDailyIndicatorsForSymbol(sym, savedRec.rows, afMap).catch(() => {});
      } else if (storeName === "hourly") {
        saveHourlyIndicatorsForSymbol(sym, savedRec.rows).catch(() => {});
      }
    }, 350));
  }

  // Automatic non-blocking backfill: computes & caches full-history MA & MACD across all timeframes
  // for any downloaded/cached OHLC symbols that don't yet have a fresh indicator record.
  let _indBackfillRunning = false;
  async function backfillCachedIndicators(opts = null) {
    if (_indBackfillRunning) return { updated: 0, total: 0 };
    if (typeof syncRunning !== "undefined" && syncRunning) return { updated: 0, total: 0 };
    const cfg = opts && typeof opts === "object" ? opts : {};
    const force = Boolean(cfg.force);
    const onProgress = typeof cfg.onProgress === "function" ? cfg.onProgress : null;
    const signal = cfg.signal;
    _indBackfillRunning = true;
    let updated = 0;
    try {
      ensureStocksParsed();
      const [dailyKeys, hourlyKeys, indKeys] = await Promise.all([
        idbGetAllKeys("daily"),
        idbGetAllKeys("hourly"),
        idbGetAllKeys("indicators"),
      ]);
      const dailySet = new Set(dailyKeys);
      const hourlySet = new Set(hourlyKeys);
      const allIdSet = new Set([...dailyKeys, ...hourlyKeys]);
      const indSet = new Set(indKeys);
      const allIds = Array.from(allIdSet);
      if (!allIds.length) return { updated: 0, total: 0 };

      // Identify symbols missing an indicator record or stale against current settings/OHLC
      const toCompute = [];
      if (force) {
        for (const id of allIds) toCompute.push(id);
      } else {
        for (let i = 0; i < allIds.length; i += 80) {
          if (signal && signal.aborted) break;
          const chunk = allIds.slice(i, i + 80);
          const missing = [];
          const present = [];
          for (const id of chunk) {
            if (!indSet.has(id)) missing.push(id);
            else present.push(id);
          }
          for (const id of missing) toCompute.push(id);
          if (present.length) {
            const presentDivIds = adjDiv
              ? present.filter((id) => {
                  const sym = SYMBOL_BY_ID.get(id) || resolveInitialSymbol(id);
                  return sym && needsDivAdjust(sym);
                })
              : [];
            const [indMap, pDivMap] = await Promise.all([
              idbGetMany("indicators", present),
              presentDivIds.length ? idbGetDivMany(presentDivIds) : Promise.resolve(new Map()),
            ]);
            for (const id of present) {
              const sym = SYMBOL_BY_ID.get(id) || resolveInitialSymbol(id);
              const rec = indMap.get(id);
              if (!sym || !rec) { toCompute.push(id); continue; }
              let divInfo = null;
              if (adjDiv && needsDivAdjust(sym)) {
                const dr = pDivMap.get(id);
                if (dr && Array.isArray(dr.dividends) && dr.dividends.length) {
                  const norm = typeof normalizeDividends === "function" ? normalizeDividends(dr.dividends) : dr.dividends;
                  if (norm.length) divInfo = { dividends: norm, tz: typeof dr.tz === "string" && dr.tz ? dr.tz : exchangeTzFor(sym) };
                }
              }
              const needD = dailySet.has(id) && (!isCachedIndicatorTfFresh(rec, sym, "1D", divInfo) || typeof rec.mtv !== "number");
              const needH = hourlySet.has(id) && !isCachedIndicatorTfFresh(rec, sym, "1H", divInfo);
              if (needD || needH) toCompute.push(id);
            }
          }
        }
      }

      const total = toCompute.length;
      if (!total) return { updated: 0, total: 0 };

      const BATCH = 12;
      for (let i = 0; i < total; i += BATCH) {
        if (signal && signal.aborted) break;
        if (typeof syncRunning !== "undefined" && syncRunning) break;
        if (typeof waitForServerUploadHeadroom === "function") await waitForServerUploadHeadroom(signal);
        const batchIds = toCompute.slice(i, i + BATCH);
        const wantD = batchIds.filter((id) => dailySet.has(id));
        const wantH = batchIds.filter((id) => hourlySet.has(id));
        const wantDiv = adjDiv
          ? batchIds.filter((id) => {
              const sym = SYMBOL_BY_ID.get(id) || resolveInitialSymbol(id);
              return sym && needsDivAdjust(sym);
            })
          : [];
        const [dMap, hMap, divMap] = await Promise.all([
          wantD.length ? idbGetMany("daily", wantD) : Promise.resolve(new Map()),
          wantH.length ? idbGetMany("hourly", wantH) : Promise.resolve(new Map()),
          wantDiv.length ? idbGetDivMany(wantDiv) : Promise.resolve(new Map()),
        ]);
        const partials = [];
        for (let j = 0; j < batchIds.length; j++) {
          const id = batchIds[j];
          const sym = SYMBOL_BY_ID.get(id) || resolveInitialSymbol(id);
          if (!sym) continue;
          const dRec = dMap.get(id);
          const hRec = hMap.get(id);
          let divInfo = null;
          if (adjDiv && needsDivAdjust(sym)) {
            const dr = divMap.get(id);
            if (dr && Array.isArray(dr.dividends) && dr.dividends.length) {
              const norm = typeof normalizeDividends === "function" ? normalizeDividends(dr.dividends) : dr.dividends;
              if (norm.length) divInfo = { dividends: norm, tz: typeof dr.tz === "string" && dr.tz ? dr.tz : exchangeTzFor(sym) };
            }
          }
          const combinedTfs = {};
          let dailySig = undefined, dMeta = undefined, mtvVal = undefined;
          let hourlySig = undefined, hMeta = undefined;
          let divTbl = null;
          if (dRec && Array.isArray(dRec.rows) && dRec.rows.length) {
            const afMap = Array.isArray(dRec.altFixes) && dRec.altFixes.length ? new Map(dRec.altFixes) : null;
            if (divInfo) divTbl = computeDivFactorTable(dRec.rows, sym, divInfo.dividends, divInfo.tz || "");
            const dp = computeDailyIndicatorPartial(sym, dRec.rows, afMap, divInfo);
            if (dp) {
              Object.assign(combinedTfs, dp.tfs);
              dailySig = dp.dailySig;
              dMeta = dp.dMeta;
              mtvVal = dp.mtv;
            }
          }
          if (hRec && Array.isArray(hRec.rows) && hRec.rows.length) {
            const hp = computeHourlyIndicatorPartial(sym, hRec.rows, divTbl, divInfo);
            if (hp) {
              Object.assign(combinedTfs, hp.tfs);
              hourlySig = hp.hourlySig;
              hMeta = hp.hMeta;
            }
          }
          if (Object.keys(combinedTfs).length > 0) {
            partials.push({
              id: sym.id,
              v: IND_CACHE_VERSION,
              savedMs: Date.now(),
              dailySig,
              hourlySig,
              dMeta,
              hMeta,
              mtv: mtvVal,
              tfs: combinedTfs,
            });
          }
        }
        if (partials.length) {
          await idbMergeIndicatorRecords(partials);
          if (serverSyncEnabled) serverPutIndicatorsBatch(partials);
          updated += partials.length;
        }
        if (onProgress) onProgress(Math.min(total, i + batchIds.length), total, updated);
        // Yield a paint frame to UI event loop so charts stay buttery smooth during large backfills
        if (typeof yieldSyncToUi === "function") await yieldSyncToUi(true);
        else await sleep(16);
      }
      return { updated, total };
    } finally {
      _indBackfillRunning = false;
    }
  }

  // Expose indicator cache helpers for automated testing & verification
  window.__mtgComputeDailyIndicators = computeDailyIndicatorPartial;
  window.__mtgComputeHourlyIndicators = computeHourlyIndicatorPartial;
  window.__mtgEvalMacdCached = evalMacdFromCachedTf;
  window.__mtgEvalMaCached = evalMaFromCachedTf;
  window.__mtgEvalMaDirCached = evalMaDirFromCachedTf;
  window.__mtgEvalMacdValCached = evalMacdValFromCachedTf;
  window.__mtgEvalMtvRange = evalMtvRange;
  window.__mtgComputeMtv = computeMonthlyTradingValue;
  window.__mtgPatchCachedTf = patchCachedTfWithLivePx;
  window.__mtgBackfillIndicators = backfillCachedIndicators;
  window.__mtgGetIndicatorRecord = (id) => idbGetRecord("indicators", id);
  window.__mtgChartIndicatorTail = () => {
    if (!REAL_N || !DATA.length) return null;
    const idx = REAL_N - 1;
    if (typeof indicatorsDirty !== "undefined" && indicatorsDirty && typeof patchTailIndicators === "function") {
      patchTailIndicators(DATA[idx][4]);
    }
    const hr = isHourly(timeframe);
    return {
      symId: activeSymbol ? activeSymbol.id : "",
      tf: timeframe,
      realN: REAL_N,
      lastKey: hr ? DATA[idx][8] : DATA[idx][0],
      lastClose: DATA[idx][4],
      maP: MAS.map((m) => m.period),
      mas: MAS.map((m) => (m.values && m.values.length > idx ? m.values[idx] : null)),
      macd: {
        line: macd && macd.line && macd.line.length > idx ? macd.line[idx] : null,
        sig: macd && macd.signal && macd.signal.length > idx ? macd.signal[idx] : null,
        hist: macd && macd.hist && macd.hist.length > idx ? macd.hist[idx] : null,
      },
    };
  };
