
  // --- Non-destructive Price & Volume Anomaly Detection & Repair ---
  let anomalyFixEnabled = lsGet("tv.fixAnomalies", true) !== false;
  const anomalyBarOverrides = new Map(); // `${symId}|${isHr ? "H" : "D"}|${baseKey}` -> boolean
  let anomalyStateSeq = 0;
  let activeAnomMap = new Map();     // barIdx in DATA -> { barIdx, entries, hasPrice, hasVol, allFixed, anyFixed }
  let activeAnomIndices = [];        // sorted barIdx list with anomalies
  let anomJumpCursor = -1;
  let anomMarkerHits = [];
  let hoverAnomHit = null;

  function anomOverrideKey(symId, isHr, baseKey) {
    return `${symId}|${isHr ? "H" : "D"}|${baseKey}`;
  }

  function isBaseAnomalyFixed(symId, isHr, baseKey) {
    if (isHr) return false;
    const k = anomOverrideKey(symId, isHr, baseKey);
    if (anomalyBarOverrides.has(k)) return anomalyBarOverrides.get(k);
    return anomalyFixEnabled;
  }

  function medianOfNums(arr) {
    if (!arr.length) return NaN;
    arr.sort((a, b) => a - b);
    const mid = arr.length >> 1;
    return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) * 0.5;
  }

  function isStaleFlatRow(row) {
    if (!row) return false;
    const o = row[1], h = row[2], l = row[3], c = row[4], v = row[5];
    if (!Number.isFinite(c) || c <= 0) return false;
    if (Number.isFinite(v) && v > 0) return false;
    const tol = 1e-12 * Math.max(1, Math.abs(c));
    return Math.abs(h - l) <= tol && Math.abs(o - c) <= tol;
  }

  function findStaleFlatRuns(rows, isHr) {
    const runs = [];
    const n = rows ? rows.length : 0;
    const minLen = isHr ? 12 : 3;
    let i = 0;
    while (i < n) {
      if (!isStaleFlatRow(rows[i])) { i++; continue; }
      const px = rows[i][4];
      const tol = 1e-9 * Math.max(1, Math.abs(px));
      let j = i + 1;
      while (j < n && isStaleFlatRow(rows[j]) && Math.abs(rows[j][4] - px) <= tol) j++;
      if (j - i >= minLen) {
        runs.push({ start: i, end: j - 1, startKey: rows[i][0], endKey: rows[j - 1][0], px, len: j - i });
      }
      i = j;
    }
    return runs;
  }

  function detectBaseAnomalies(rows, sym, isHr, altFixes = null, allowBgRepair = true) {
    const byIdx = new Map();
    const n = rows ? rows.length : 0;
    const tailMeta = { medVol: 0, prevVol: 0, prevClose: 0, tailMedClose: 0, hasVol: false, hadTailAnom: false };
    // Never detect or apply price/volume anomaly fixes on timeframes < 1D (hourly)
    if (isHr || n < 5) return { byIdx, tailMeta };

    const skipPrice = Boolean(sym && (sym.kind === "fng" || sym.id === "DEX.VOL"));
    let posVolTotal = 0;
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(rows[i][5]) && rows[i][5] > 0) posVolTotal++;
    }
    const checkVol = posVolTotal >= 10;
    tailMeta.hasVol = checkVol;

    // 0. Frozen / suspended / halted flat zero-volume run detection & alternative-source repair
    // Only synthesize/replace flat zero-vol runs on Coinbase crypto feeds (exchange suspension/outage),
    // never fabricating candles/volume for genuinely halted equities or quiet after-hours stock sessions.
    const staleIdxSet = new Set();
    if (checkVol && !skipPrice && sym && isCoinbaseSymbol(sym)) {
      const runs = findStaleFlatRuns(rows, isHr);
      const missingRuns = [];
      for (const run of runs) {
        // Check if alternative-source data also shows partial suspension/relisting truncation on boundary bars
        let effStart = run.start;
        let effEnd = run.end;
        if (altFixes && altFixes.size > 0) {
          if (run.start > 0) {
            const bPrev = rows[run.start - 1];
            const altPrev = altFixes.get(bPrev[0]);
            if (altPrev && (Math.abs(altPrev[3] - bPrev[4]) / Math.max(altPrev[3], 1e-9) > 0.05 || altPrev[2] < bPrev[3] * 0.92 || altPrev[1] > bPrev[2] * 1.08)) {
              effStart = run.start - 1;
            }
          }
          if (run.end < n - 1) {
            const bNext = rows[run.end + 1];
            const altNext = altFixes.get(bNext[0]);
            if (altNext && (Math.abs(altNext[0] - bNext[1]) / Math.max(altNext[0], 1e-9) > 0.08 || altNext[2] < bNext[3] * 0.90 || altNext[1] > bNext[2] * 1.10)) {
              effEnd = run.end + 1;
            }
          }
        }

        // Compute surrounding baseline for fallback geometric interpolation if alt source is still loading or unavailable
        const leftRef = effStart > 0 && Number.isFinite(rows[effStart - 1][4]) && rows[effStart - 1][4] > 0 ? rows[effStart - 1][4] : run.px;
        const rightRef = effEnd < n - 1 && Number.isFinite(rows[effEnd + 1][4]) && rows[effEnd + 1][4] > 0 ? rows[effEnd + 1][4] : leftRef;
        const surVols = [];
        for (let k = Math.max(0, effStart - 15); k < effStart; k++) { if (rows[k][5] > 0) surVols.push(rows[k][5]); }
        for (let k = effEnd + 1; k <= Math.min(n - 1, effEnd + 15); k++) { if (rows[k][5] > 0) surVols.push(rows[k][5]); }
        const fallbackVol = surVols.length ? medianOfNums(surVols) : 0;

        let coveredByAlt = 0;
        let altSrcLabel = "";
        for (let i = effStart; i <= effEnd; i++) {
          const alt = altFixes ? altFixes.get(rows[i][0]) : null;
          if (alt) { coveredByAlt++; if (!altSrcLabel && alt[5]) altSrcLabel = alt[5]; }
        }
        const runCount = effEnd - effStart + 1;
        const needPrevBoundary = run.start > 0 && (!altFixes || !altFixes.has(rows[run.start - 1][0]));
        const needNextBoundary = run.end < n - 1 && (!altFixes || !altFixes.has(rows[run.end + 1][0]));
        if (sym && isCoinbaseSymbol(sym) && (coveredByAlt < runCount || needPrevBoundary || needNextBoundary)) {
          missingRuns.push({
            startKey: rows[Math.max(0, run.start - 1)][0],
            endKey: rows[Math.min(n - 1, run.end + 1)][0],
            len: run.len,
          });
        }

        const staleRunMeta = {
          runId: `stale:${isHr ? "h" : "d"}:${rows[effStart][0]}:${rows[effEnd][0]}`,
          startKey: rows[effStart][0],
          endKey: rows[effEnd][0],
          count: runCount,
          rawPx: run.px,
          srcLabel: altSrcLabel || "",
          pendingAlt: missingRuns.length > 0 && !altSrcLabel,
        };

        for (let i = effStart; i <= effEnd; i++) {
          staleIdxSet.add(i);
          const r = rows[i];
          const o = r[1], h = r[2], l = r[3], c = r[4], v = r[5];
          const alt = altFixes ? altFixes.get(r[0]) : null;
          let fixO, fixH, fixL, fixC, fixV;
          if (alt) {
            [fixO, fixH, fixL, fixC, fixV] = alt;
          } else {
            const t0 = (i - effStart) / (runCount + 1);
            const t1 = (i - effStart + 1) / (runCount + 1);
            fixO = leftRef > 0 && rightRef > 0 ? leftRef * Math.pow(rightRef / leftRef, t0) : run.px;
            fixC = leftRef > 0 && rightRef > 0 ? leftRef * Math.pow(rightRef / leftRef, t1) : run.px;
            fixH = Math.max(fixO, fixC);
            fixL = Math.min(fixO, fixC);
            fixV = fallbackVol;
          }
          byIdx.set(i, {
            baseIdx: i,
            isHr,
            key: r[0],
            hasPrice: true,
            hasVol: true,
            reasons: [alt ? `Frozen/halted flat data \u2192 replaced from ${alt[5] || "alt source"}` : "Frozen/halted flat data"],
            volRatio: NaN,
            staleRun: staleRunMeta,
            raw: [o, h, l, c, v],
            fixed: [fixO, fixH, fixL, fixC, fixV],
          });
        }
      }
      if (allowBgRepair && missingRuns.length && sym && isCoinbaseSymbol(sym) && typeof scheduleStaleRunAltRepair === "function") {
        scheduleStaleRunAltRepair(sym.id, isHr, missingRuns);
      }
    }

    // Precompute O(1) sliding log-volume window for fast volume spike candidate filtering
    const W = 15;
    let logSum = 0;
    let logCnt = 0;
    if (checkVol) {
      for (let j = 0; j < Math.min(n, W + 1); j++) {
        const vj = rows[j][5];
        if (Number.isFinite(vj) && vj > 0) { logSum += Math.log(vj); logCnt++; }
      }
    }

    const volWinTmp = [];
    for (let i = 0; i < n; i++) {
      // Slide log-volume window right/left
      if (checkVol && i > 0) {
        const addIdx = i + W;
        if (addIdx < n) {
          const va = rows[addIdx][5];
          if (Number.isFinite(va) && va > 0) { logSum += Math.log(va); logCnt++; }
        }
        const remIdx = i - W - 1;
        if (remIdx >= 0) {
          const vr = rows[remIdx][5];
          if (Number.isFinite(vr) && vr > 0) { logSum -= Math.log(vr); logCnt--; }
        }
      }
      if (staleIdxSet.has(i)) continue;

      const r = rows[i];
      const o = r[1], h = r[2], l = r[3], c = r[4], v = r[5];
      let fixO = o, fixH = h, fixL = l, fixC = c, fixV = v;
      let hasPrice = false;
      let hasVol = false;
      let volRatio = NaN;
      const reasons = [];

      // 1. Volume anomaly detection
      if (checkVol) {
        const invalidV = !Number.isFinite(v) || v < 0;
        let isCand = invalidV;
        let roughGeo = 0;
        if (!invalidV && v > 0 && logCnt >= 7) {
          roughGeo = Math.exp((logSum - Math.log(v)) / (logCnt - 1));
          if (v >= roughGeo * 6) isCand = true;
        }
        if (isCand) {
          volWinTmp.length = 0;
          const lo = Math.max(0, i - W), hi = Math.min(n - 1, i + W);
          for (let j = lo; j <= hi; j++) {
            if (j === i) continue;
            const vj = rows[j][5];
            if (Number.isFinite(vj) && vj > 0 && (!roughGeo || vj < roughGeo * 20)) volWinTmp.push(vj);
          }
          const medVol = volWinTmp.length >= 6 ? medianOfNums(volWinTmp) : 0;
          if (medVol > 0) {
            const cleanAdj = (idx) => {
              if (idx < 0 || idx >= n) return 0;
              const va = rows[idx][5];
              return Number.isFinite(va) && va > 0 && va < medVol * 15 ? va : 0;
            };
            const prevV = cleanAdj(i - 1) || cleanAdj(i - 2);
            const nextV = cleanAdj(i + 1) || cleanAdj(i + 2);
            const adjMax = Math.max(prevV, nextV);
            const ratio = invalidV ? Infinity : v / medVol;
            const isSpike = invalidV
              || ratio >= 40
              || (ratio >= 15 && adjMax > 0 && v >= adjMax * 8);
            if (isSpike) {
              hasVol = true;
              volRatio = ratio;
              if (prevV > 0 && nextV > 0) fixV = Math.min((prevV + nextV) * 0.5, medVol * 4);
              else if (i < n - 1 && (prevV > 0 || nextV > 0)) fixV = Math.min(prevV || nextV, medVol * 4);
              else fixV = medVol;
              reasons.push(invalidV ? "Invalid volume" : `Volume ${ratio >= 100 ? Math.round(ratio) : ratio.toFixed(1)}\u00d7 usual`);
            }
          }
        }
      }

      // 2. Price & Wick anomaly detection
      if (!skipPrice) {
        const effCloseAt = (j) => {
          if (j < 0 || j >= n) return NaN;
          const prevRec = byIdx.get(j);
          const cv = prevRec ? prevRec.fixed[3] : rows[j][4];
          return Number.isFinite(cv) && cv > 0 ? cv : NaN;
        };
        const prevC = effCloseAt(i - 1);
        const nextC = effCloseAt(i + 1);
        let closeAnom = false;

        if (!Number.isFinite(c) || c <= 0) {
          closeAnom = true;
          const ref = Number.isFinite(prevC) && Number.isFinite(nextC) ? Math.sqrt(prevC * nextC) : (prevC || nextC || 0);
          if (ref > 0) {
            fixO = Number.isFinite(prevC) ? prevC : ref;
            fixC = ref;
            fixH = Math.max(fixO, fixC);
            fixL = Math.min(fixO, fixC);
            hasPrice = true;
            reasons.push("Invalid close price");
          }
        } else if (Number.isFinite(prevC) && Number.isFinite(nextC)) {
          let refNext = nextC;
          let adjSpread = Math.max(prevC, refNext) / Math.min(prevC, refNext);
          // Handle 2-bar consecutive close glitch by checking bar i+2 if i+1 looks far from i-1
          if (adjSpread > 2.2) {
            const next2C = effCloseAt(i + 2);
            if (Number.isFinite(next2C)) {
              const s2 = Math.max(prevC, next2C) / Math.min(prevC, next2C);
              if (s2 <= 2.2) { refNext = next2C; adjSpread = s2; }
            }
          }
          if (adjSpread <= 2.2) {
            const refC = Math.sqrt(prevC * refNext);
            if (c > refC * 2.5 || c < refC * 0.40) {
              closeAnom = true;
              const ratio = c / refC;
              fixO = Number.isFinite(o) && o > refC * 0.5 && o < refC * 2.0 ? o : prevC;
              fixC = refC;
              fixH = Math.max(fixO, fixC);
              fixL = Math.min(fixO, fixC);
              hasPrice = true;
              reasons.push(`Close spike (${ratio >= 1 ? ratio.toFixed(1) + "\u00d7" : (1 / ratio).toFixed(1) + "\u00d7 drop"})`);
            }
          }
        } else if (i === n - 1 && Number.isFinite(prevC)) {
          const tCloses = [];
          for (let j = Math.max(0, n - 11); j < n - 1; j++) {
            const cj = rows[j][4];
            if (Number.isFinite(cj) && cj > 0) tCloses.push(cj);
          }
          const tMed = tCloses.length >= 4 ? medianOfNums(tCloses) : prevC;
          if (tMed > 0 && Math.max(prevC, tMed) / Math.min(prevC, tMed) <= 2.2) {
            if (c > prevC * 3.5 || c < prevC * 0.25) {
              closeAnom = true;
              const ratio = c / prevC;
              fixO = prevC;
              fixC = prevC;
              fixH = prevC;
              fixL = prevC;
              hasPrice = true;
              reasons.push(`Close spike (${ratio >= 1 ? ratio.toFixed(1) + "\u00d7" : (1 / ratio).toFixed(1) + "\u00d7 drop"})`);
            }
          }
        }

        // Open glitch when close itself is valid
        if (!closeAnom) {
          const badOpen = !Number.isFinite(o) || o <= 0
            || (Number.isFinite(prevC) && Math.max(c, prevC) / Math.min(c, prevC) <= 1.8
              && (o > Math.max(c, prevC) * 2.2 || o < Math.min(c, prevC) * 0.45));
          if (badOpen) {
            fixO = Number.isFinite(prevC) ? prevC : c;
            if (Number.isFinite(fixH) && fixH > Math.max(fixO, fixC) * 2.0) fixH = Math.max(fixO, fixC);
            if (Number.isFinite(fixL) && fixL < Math.min(fixO, fixC) * 0.5) fixL = Math.min(fixO, fixC);
            hasPrice = true;
            reasons.push("Open price glitch");
          }
        }

        // Extreme low / high wick glitch
        const bodyLo = Math.min(fixO, fixC);
        const bodyHi = Math.max(fixO, fixC);
        if (bodyLo > 0 && (!Number.isFinite(fixL) || fixL <= 0 || fixL < bodyLo * 0.35)) {
          fixL = bodyLo;
          hasPrice = true;
          reasons.push("Low wick glitch");
        }
        if (bodyHi > 0 && (!Number.isFinite(fixH) || (fixH > bodyHi * 2.8 && (!Number.isFinite(prevC) || fixH > prevC * 2.8)))) {
          fixH = bodyHi;
          hasPrice = true;
          reasons.push("High wick glitch");
        }

        // Enforce OHLC invariants if any field was repaired
        if (hasPrice) {
          fixH = Math.max(fixH, fixO, fixC);
          fixL = Math.min(fixL, fixO, fixC);
        }
      }

      if (hasPrice || hasVol) {
        byIdx.set(i, {
          baseIdx: i,
          isHr,
          key: r[0],
          hasPrice,
          hasVol,
          reasons,
          volRatio,
          raw: [o, h, l, c, v],
          fixed: [fixO, fixH, fixL, fixC, fixV],
        });
      }
    }

    // Store trailing baseline stats for O(1) live incoming tail anomaly detection
    if (checkVol && n >= 8) {
      volWinTmp.length = 0;
      for (let j = Math.max(0, n - 1 - W); j < n - 1; j++) {
        const vj = rows[j][5];
        if (Number.isFinite(vj) && vj > 0 && !byIdx.has(j)) volWinTmp.push(vj);
      }
      tailMeta.medVol = volWinTmp.length >= 6 ? medianOfNums(volWinTmp) : 0;
      for (let j = n - 2; j >= Math.max(0, n - 4); j--) {
        const vj = rows[j][5];
        if (Number.isFinite(vj) && vj > 0 && !byIdx.has(j)) { tailMeta.prevVol = vj; break; }
      }
    }
    if (!skipPrice && n >= 5) {
      const pc = rows[n - 2][4];
      if (Number.isFinite(pc) && pc > 0) tailMeta.prevClose = pc;
      const tCloses = [];
      for (let j = Math.max(0, n - 11); j < n - 1; j++) {
        const cj = rows[j][4];
        if (Number.isFinite(cj) && cj > 0) tCloses.push(cj);
      }
      tailMeta.tailMedClose = tCloses.length >= 4 ? medianOfNums(tCloses) : tailMeta.prevClose;
    }
    tailMeta.hadTailAnom = byIdx.has(n - 1);
    return { byIdx, tailMeta };
  }

  function getBaseAnomalyInfo(isHr) {
    if (isHr) return { byIdx: new Map(), tailMeta: null };
    const rows = DAILY;
    if (!rows || !rows.length || !activeSymbol) return { byIdx: new Map(), tailMeta: null };
    const altFixes = activeState ? activeState.dailyAltFixes : null;
    if (activeState) {
      const ver = activeState.dailyVer;
      const hit = activeState.dailyAnomCache;
      const altSz = altFixes ? altFixes.size : 0;
      if (hit && hit.ver === ver && hit.symId === activeSymbol.id && hit.altSz === altSz) return hit.data;
      const data = detectBaseAnomalies(rows, activeSymbol, false, altFixes);
      activeState.dailyAnomCache = { ver, symId: activeSymbol.id, altSz, data };
      return data;
    }
    return detectBaseAnomalies(rows, activeSymbol, false, altFixes);
  }

  function tailRowLooksAnomalous(row, tailMeta, sym) {
    if (!row || !tailMeta) return false;
    const [, o, h, l, c, v] = row;
    if (tailMeta.hasVol && tailMeta.medVol > 0) {
      if (!Number.isFinite(v) || v < 0) return true;
      const ratio = v / tailMeta.medVol;
      if (ratio >= 40 || (ratio >= 15 && tailMeta.prevVol > 0 && v >= tailMeta.prevVol * 8)) return true;
    }
    if (!(sym && sym.kind === "fng")) {
      const pc = tailMeta.prevClose;
      if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(o) || o <= 0) return true;
      if (pc > 0 && tailMeta.tailMedClose > 0 && Math.max(pc, tailMeta.tailMedClose) / Math.min(pc, tailMeta.tailMedClose) <= 2.2) {
        if (c > pc * 3.5 || c < pc * 0.25) return true;
      }
      if (pc > 0 && Math.max(c, pc) / Math.min(c, pc) <= 1.8 && (o > Math.max(c, pc) * 2.2 || o < Math.min(c, pc) * 0.45)) return true;
      const bodyLo = Math.min(o, c), bodyHi = Math.max(o, c);
      if (bodyLo > 0 && (!Number.isFinite(l) || l <= 0 || l < bodyLo * 0.35)) return true;
      if (bodyHi > 0 && (!Number.isFinite(h) || (h > bodyHi * 2.8 && (!(pc > 0) || h > pc * 2.8)))) return true;
    }
    return false;
  }

  function reconcileLiveTailAnomaly(isHr) {
    if (isHr || !activeState || !activeSymbol) return false;
    const rows = DAILY;
    if (!rows.length) return false;
    const hit = activeState.dailyAnomCache;
    const tm = hit && hit.data ? hit.data.tailMeta : null;
    if (!tm) return false;
    const nowAnom = tailRowLooksAnomalous(rows[rows.length - 1], tm, activeSymbol);
    if (nowAnom || tm.hadTailAnom) {
      bumpGranularityVer(false, false);
      if (!isHourly(timeframe)) rebuildTimeframe();
      return true;
    }
    return false;
  }

  function recordBucketAnom(anomOut, outIdx, rec, isFixed, divFac) {
    if (!anomOut) return;
    let bucket = anomOut.get(outIdx);
    if (!bucket) {
      bucket = { barIdx: outIdx, entries: [], hasPrice: false, hasVol: false, allFixed: true, anyFixed: false };
      anomOut.set(outIdx, bucket);
    }
    bucket.entries.push({ ...rec, isFixed, divFac });
    if (rec.hasPrice) bucket.hasPrice = true;
    if (rec.hasVol) bucket.hasVol = true;
    if (rec.staleRun) bucket.staleRun = rec.staleRun;
    if (!isFixed) bucket.allFixed = false;
    if (isFixed) bucket.anyFixed = true;
  }
