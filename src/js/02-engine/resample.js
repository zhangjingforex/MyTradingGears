
  function resampleDaily(dailyRows, tf, divTbl = null, maxLen = dailyRows.length, partialDay = null, anomByIdx = null, isFixedFn = null, anomOut = null) {
    const lim = Math.min(dailyRows.length, Math.max(0, maxLen));
    if (!lim && !partialDay) return [];
    const facs = divTbl && divTbl.factors.length === dailyRows.length ? divTbl.factors : null;
    const skipIso = partialDay ? partialDay[0] : null;
    const out = [];
    const pushDay = (d, o, h, l, c, v) => {
      const key = bucketKey(d, tf);
      const prev = out.length ? out[out.length - 1] : null;
      if (prev && prev[0] === key) {
        if (h > prev[2]) prev[2] = h;
        if (l < prev[3]) prev[3] = l;
        prev[4] = c;
        prev[5] += v;
        prev[7] = d;
      } else {
        out.push([key, o, h, l, c, v, d, d, tsFromDateIso(key)]);
      }
      return out.length - 1;
    };
    for (let i = 0; i < lim; i++) {
      const row = dailyRows[i];
      const d = row[0];
      if (skipIso && d >= skipIso) break;
      const f = facs ? facs[i] : 1;
      const rec = anomByIdx ? anomByIdx.get(i) : null;
      let o = row[1], h = row[2], l = row[3], c = row[4], v = row[5];
      let fixed = false;
      if (rec) {
        fixed = isFixedFn ? isFixedFn(rec.key) : anomalyFixEnabled;
        if (fixed) { [o, h, l, c, v] = rec.fixed; }
      }
      const outIdx = pushDay(d, o * f, h * f, l * f, c * f, v);
      if (rec) recordBucketAnom(anomOut, outIdx, rec, fixed, f);
    }
    if (partialDay) {
      pushDay(partialDay[0], partialDay[1], partialDay[2], partialDay[3], partialDay[4], partialDay[5]);
    }
    return out;
  }

  function resampleHourly(hourlyRows, tf, divTbl = null, maxLen = hourlyRows.length, anomByIdx = null, isFixedFn = null, anomOut = null) {
    const lim = Math.min(hourlyRows.length, Math.max(0, maxLen));
    if (!lim) return [];
    const tfSec = TF_META[tf].hours * HOUR_SEC;
    const stepTs = divTbl ? divTbl.stepTs : null;
    const stepFac = divTbl ? divTbl.stepFac : null;
    const stepLen = stepTs ? stepTs.length : 0;
    let si = 0;
    const out = [];
    for (let i = 0; i < lim; i++) {
      const row = hourlyRows[i];
      const ts = row[0];
      while (si < stepLen && ts >= stepTs[si]) si++;
      const f = si < stepLen ? stepFac[si] : 1;
      const rec = anomByIdx ? anomByIdx.get(i) : null;
      let ro = row[1], rh = row[2], rl = row[3], rc = row[4], v = row[5];
      let fixed = false;
      if (rec) {
        fixed = isFixedFn ? isFixedFn(rec.key) : anomalyFixEnabled;
        if (fixed) { [ro, rh, rl, rc, v] = rec.fixed; }
      }
      const o = ro * f, h = rh * f, l = rl * f, c = rc * f;
      const bTs = ts - (ts % tfSec);
      const prev = out.length ? out[out.length - 1] : null;
      if (prev && prev[8] === bTs) {
        if (h > prev[2]) prev[2] = h;
        if (l < prev[3]) prev[3] = l;
        prev[4] = c;
        prev[5] += v;
        prev[7] = ts;
      } else {
        out.push(["", o, h, l, c, v, ts, ts, bTs]);
      }
      if (rec) recordBucketAnom(anomOut, out.length - 1, rec, fixed, f);
    }
    return out;
  }

  function dailyReplayLimit(cutoffTs) {
    if (!DAILY.length) return 0;
    const cutoffIso = isoFromTs(cutoffTs).slice(0, 10);
    let lo = 0, hi = DAILY.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (DAILY[mid][0] <= cutoffIso) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(1, lo);
  }

  function hourlyReplayLimit(cutoffTs, exactHour) {
    if (!HOURLY.length) return 0;
    const cutTs = exactHour ? cutoffTs : (cutoffTs + DAY_SEC - 1);
    let lo = 0, hi = HOURLY.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (HOURLY[mid][0] <= cutTs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function partialDayFromHourly(cutoffTs, divTbl = null) {
    if (!HOURLY.length) return null;
    const useExchTz = Boolean(activeSymbol && isPollSymbol(activeSymbol) && !activeSymbol.crypto7d);
    const exTz = useExchTz ? exchangeTzFor(activeSymbol) : "UTC";
    const cutoffIso = useExchTz
      ? new Intl.DateTimeFormat("en-CA", { timeZone: exTz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(cutoffTs * 1000))
      : isoFromTs(cutoffTs).slice(0, 10);
    const dayStart = useExchTz ? exchMidnightTs(cutoffIso, exTz) : tsFromDateIso(cutoffIso);
    const lim = hourlyReplayLimit(cutoffTs, true);
    if (!lim) return null;
    let lo = 0, hi = lim;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (HOURLY[mid][0] < dayStart) lo = mid + 1;
      else hi = mid;
    }
    if (lo >= lim) return null;
    const stepTs = divTbl ? divTbl.stepTs : null;
    const stepFac = divTbl ? divTbl.stepFac : null;
    const stepLen = stepTs ? stepTs.length : 0;
    const hAnom = getBaseAnomalyInfo(true);
    const hAnomByIdx = hAnom && hAnom.byIdx && hAnom.byIdx.size > 0 ? hAnom.byIdx : null;
    const symId = activeSymbol ? activeSymbol.id : "";
    let si = 0;
    let o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
    for (let i = lo; i < lim; i++) {
      const r = HOURLY[i];
      const ts = r[0];
      while (si < stepLen && ts >= stepTs[si]) si++;
      const f = si < stepLen ? stepFac[si] : 1;
      const rec = hAnomByIdx ? hAnomByIdx.get(i) : null;
      const useFix = rec && isBaseAnomalyFixed(symId, true, rec.key);
      const ro = (useFix ? rec.fixed[0] : r[1]) * f;
      const rh = (useFix ? rec.fixed[1] : r[2]) * f;
      const rl = (useFix ? rec.fixed[2] : r[3]) * f;
      const rc = (useFix ? rec.fixed[3] : r[4]) * f;
      const rv = useFix ? rec.fixed[4] : r[5];
      if (i === lo) o = ro;
      if (rh > h) h = rh;
      if (rl < l) l = rl;
      c = rc;
      v += rv;
    }
    return [cutoffIso, o, h, l, c, v];
  }

  function resampleActiveWithAnom(tf) {
    const hourly = isHourly(tf);
    const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
    const adjTag = divTbl ? divTbl.ver : 0;
    const anomTag = anomalyStateSeq;
    const symId = activeSymbol ? activeSymbol.id : "";
    const anomInfo = getBaseAnomalyInfo(hourly);
    const anomByIdx = anomInfo && anomInfo.byIdx && anomInfo.byIdx.size > 0 ? anomInfo.byIdx : null;
    const isFixedFn = anomByIdx ? (k) => isBaseAnomalyFixed(symId, hourly, k) : null;
    if (replayActive && replayCutoffTs !== null) {
      const anomOut = new Map();
      if (hourly) {
        const lim = hourlyReplayLimit(replayCutoffTs, replayCutoffHourly);
        const rows = resampleHourly(HOURLY, tf, divTbl, lim, anomByIdx, isFixedFn, anomOut);
        return { rows, anomMap: anomOut };
      }
      const lim = dailyReplayLimit(replayCutoffTs);
      const partialDay = replayCutoffHourly ? partialDayFromHourly(replayCutoffTs, divTbl) : null;
      const rows = resampleDaily(DAILY, tf, divTbl, lim, partialDay, anomByIdx, isFixedFn, anomOut);
      return { rows, anomMap: anomOut };
    }
    if (activeState) {
      const ver = hourly ? activeState.hourlyVer : activeState.dailyVer;
      const hit = activeState.tfCache.get(tf);
      if (hit && hit.ver === ver && hit.adj === adjTag && hit.anom === anomTag) {
        return { rows: hit.rows.slice(), anomMap: hit.anomMap || new Map() };
      }
      const anomOut = new Map();
      const rows = hourly
        ? resampleHourly(HOURLY, tf, divTbl, HOURLY.length, anomByIdx, isFixedFn, anomOut)
        : resampleDaily(DAILY, tf, divTbl, DAILY.length, null, anomByIdx, isFixedFn, anomOut);
      activeState.tfCache.set(tf, { ver, adj: adjTag, anom: anomTag, rows, anomMap: anomOut });
      return { rows: rows.slice(), anomMap: anomOut };
    }
    const anomOut = new Map();
    const rows = hourly
      ? resampleHourly(HOURLY, tf, divTbl, HOURLY.length, anomByIdx, isFixedFn, anomOut)
      : resampleDaily(DAILY, tf, divTbl, DAILY.length, null, anomByIdx, isFixedFn, anomOut);
    return { rows, anomMap: anomOut };
  }

  function resampleActive(tf) {
    return resampleActiveWithAnom(tf).rows;
  }

  function bumpGranularityVer(isHr, keepActiveTf = false) {
    if (!activeState) return;
    if (isHr) {
      activeState.hourlyVer++;
      if (keepActiveTf && isHourly(timeframe)) {
        const hit = activeState.tfCache.get(timeframe);
        if (hit) hit.ver = activeState.hourlyVer;
      }
    } else {
      activeState.dailyVer++;
      if (keepActiveTf && !isHourly(timeframe)) {
        const hit = activeState.tfCache.get(timeframe);
        if (hit) hit.ver = activeState.dailyVer;
      }
    }
  }

  function projLinearCloses(basePrice, n, rawCount, target, pct, pivots) {
    const out = new Float64Array(n + 1);
    out.fill(basePrice);
    if (n <= 0 || !Number.isFinite(basePrice) || basePrice <= 0) return out;
    if (target === null || !Number.isFinite(target) || target <= 0 || Math.abs(target - basePrice) <= 1e-12 || rawCount <= 0) {
      if (!pct) return out;
      const f = Math.max(1e-12, 1 + pct / 100);
      for (let k = 1; k <= n; k++) out[k] = out[k - 1] * f;
      return out;
    }
    const ratio = target / basePrice;
    if (!pivots) {
      const f = Math.pow(ratio, 1 / rawCount);
      for (let k = 1; k <= n; k++) out[k] = k === rawCount ? target : basePrice * Math.pow(f, k);
      return out;
    }
    const logRatio = Math.log(ratio);
    let pi = 0, prevK = 0, prevP = 0;
    for (let k = 1; k <= n; k++) {
      while (pi < pivots.length - 1 && k > pivots[pi].k) {
        prevK = pivots[pi].k;
        prevP = pivots[pi].p;
        pi++;
      }
      if (k === rawCount) {
        out[k] = target;
      } else {
        const cur = pivots[pi];
        const t = cur.k > prevK ? (k - prevK) / (cur.k - prevK) : 1;
        const p = prevP + (cur.p - prevP) * t;
        const v = basePrice * Math.exp(Math.max(-20, Math.min(20, logRatio * p)));
        out[k] = Number.isFinite(v) && v > 0 ? v : target;
      }
    }
    return out;
  }

  function projOhlcSeries(basePrice, eff) {
    const n = eff ? eff.count : 0;
    const out = new Array(n);
    if (n <= 0) return out;
    // Best-effort OHLC aggregation when a finer-TF Elliott wave has more legs than coarser-TF bars
    if (eff.waveResampled && eff.baseCount > n && Number.isFinite(basePrice) && basePrice > 0) {
      const m = eff.baseCount;
      const basePivots = projWavePivots(projWaveSpec(eff.wave), m, eff.wavePts);
      if (basePivots) {
        const baseCloses = projLinearCloses(basePrice, m, m, eff.target, 0, basePivots);
        let prev = 0;
        for (let k = 1; k <= n; k++) {
          const end = k === n ? m : Math.max(prev + 1, Math.min(m - (n - k), Math.round((k * m) / n)));
          const o = baseCloses[prev];
          const c = baseCloses[end];
          let h = Math.max(o, c), l = Math.min(o, c);
          for (let j = prev + 1; j < end; j++) {
            const v = baseCloses[j];
            if (v > h) h = v;
            if (v < l) l = v;
          }
          out[k - 1] = [o, h, l, c];
          prev = end;
        }
        return out;
      }
    }
    const closes = projLinearCloses(basePrice, n, eff.rawCount || n, eff.target, eff.pct, eff.pivots);
    for (let k = 1; k <= n; k++) {
      const o = closes[k - 1];
      const c = closes[k];
      out[k - 1] = [o, Math.max(o, c), Math.min(o, c), c];
    }
    return out;
  }

  function buildFutureBars(lastBar, tf, eff) {
    const meta = TF_META[tf];
    const count = eff ? eff.count : 0;
    const out = [];
    if (count <= 0) return out;
    const ohlc = projOhlcSeries(lastBar[4], eff);
    if (meta.unit === "hour") {
      const tfSec = meta.hours * HOUR_SEC;
      const baseTs = lastBar[8];
      for (let k = 1; k <= count; k++) {
        const ts = baseTs + k * tfSec;
        const endTs = ts + (meta.hours - 1) * HOUR_SEC;
        const [o, h, l, c] = ohlc[k - 1];
        out.push(["", o, h, l, c, 0, ts, endTs, ts]);
      }
    } else if (meta.unit === "day" || meta.unit === "week") {
      const spanDays = meta.unit === "week" ? meta.step * 7 : meta.step;
      let curIso = lastBar[0];
      const skipWeekends = meta.unit === "day" && meta.step === 1 && (isPollSymbol() || isFiveDaySymbol());
      for (let k = 1; k <= count; k++) {
        let startIso = addDaysIso(curIso, spanDays);
        if (skipWeekends) {
          let dow = new Date(tsFromDateIso(startIso) * 1000).getUTCDay();
          while (dow === 0 || dow === 6) {
            startIso = addDaysIso(startIso, 1);
            dow = new Date(tsFromDateIso(startIso) * 1000).getUTCDay();
          }
        }
        curIso = startIso;
        const endIso = addDaysIso(startIso, spanDays - 1);
        const [o, h, l, c] = ohlc[k - 1];
        out.push([startIso, o, h, l, c, 0, startIso, endIso, tsFromDateIso(startIso)]);
      }
    } else if (meta.unit === "month") {
      const [y0, m0] = parseDateParts(lastBar[0]);
      for (let k = 1; k <= count; k++) {
        const startDt = new Date(Date.UTC(y0, (m0 - 1) + k * meta.step, 1));
        const endDt = new Date(Date.UTC(y0, (m0 - 1) + (k + 1) * meta.step, 0));
        const startIso = startDt.toISOString().slice(0, 10);
        const endIso = endDt.toISOString().slice(0, 10);
        const [o, h, l, c] = ohlc[k - 1];
        out.push([startIso, o, h, l, c, 0, startIso, endIso, Math.floor(startDt.getTime() / 1000)]);
      }
    } else {
      const y0 = Number(lastBar[0].slice(0, 4));
      for (let k = 1; k <= count; k++) {
        const y = y0 + k;
        const startIso = `${y}-01-01`;
        const [o, h, l, c] = ohlc[k - 1];
        out.push([startIso, o, h, l, c, 0, startIso, `${y}-12-31`, tsFromDateIso(startIso)]);
      }
    }
    return out;
  }

  function setActiveData(tf) {
    const res = replayLoading ? { rows: [], anomMap: new Map() } : resampleActiveWithAnom(tf);
    let rows = res.rows;
    let aMap = res.anomMap || new Map();
    if (replayBlind && rows.length > 0) {
      const ps = replayPriceScale;
      const vs = replayVolScale;
      rows = rows.map((r) => [r[0], r[1] * ps, r[2] * ps, r[3] * ps, r[4] * ps, r[5] * vs, r[6], r[7], r[8]]);
      if (aMap.size > 0) {
        const scaled = new Map();
        for (const [bi, b] of aMap) {
          scaled.set(bi, {
            ...b,
            entries: b.entries.map((en) => ({
              ...en,
              raw: [en.raw[0] * ps, en.raw[1] * ps, en.raw[2] * ps, en.raw[3] * ps, en.raw[4] * vs],
              fixed: [en.fixed[0] * ps, en.fixed[1] * ps, en.fixed[2] * ps, en.fixed[3] * ps, en.fixed[4] * vs],
            })),
          });
        }
        aMap = scaled;
      }
    }
    activeAnomMap = aMap;
    activeAnomIndices = Array.from(aMap.keys()).sort((a, b) => a - b);
    if (anomJumpCursor >= activeAnomIndices.length) anomJumpCursor = -1;
    const nextCtxKey = `${activeSymbol ? activeSymbol.id : ""}|${tf}`;
    if (hoverAnomHit && hoverAnomHit.ctxKey !== nextCtxKey) {
      hoverAnomHit = null;
      if (typeof hideAnomTip === "function") hideAnomTip();
    }
    REAL_N = rows.length;
    activeDataHasVol = false;
    for (let i = REAL_N - 1; i >= 0; i--) {
      if (rows[i][5] > 0) { activeDataHasVol = true; break; }
    }
    const eff = projForTf(tf, REAL_N > 0 ? rows[REAL_N - 1][4] : NaN);
    const effProj = projEnabled ? eff.count : 0;
    if (REAL_N > 0 && effProj > 0 && !(replayActive && replayCutoffTs !== null)) {
      for (const fb of buildFutureBars(rows[REAL_N - 1], tf, eff)) rows.push(fb);
    }
    DATA = rows;
    N = DATA.length;
    updateReadoutMinWidth(tf);
    if (typeof syncAnomPillUi === "function") syncAnomPillUi();
  }

  function syncFutureBarsPrice(price) {
    const eff = projForTf(timeframe, price);
    const lim = Math.min(N - REAL_N, eff.count);
    if (lim <= 0) return;
    const ohlc = projOhlcSeries(price, eff);
    for (let k = 1; k <= lim; k++) {
      const fb = DATA[REAL_N - 1 + k];
      const [o, h, l, c] = ohlc[k - 1];
      fb[1] = o;
      fb[2] = h;
      fb[3] = l;
      fb[4] = c;
    }
  }

  function blindAnchorBarIdx() {
    if (!REAL_N || replayAnchorTs === null) return Math.max(0, REAL_N - 1);
    let a = 0;
    for (let i = 0; i < REAL_N; i++) {
      if (DATA[i][8] <= replayAnchorTs) a = i; else break;
    }
    return a;
  }

  function fmtBlindOffset(off, withPrefix = true) {
    const s = off > 0 ? `+${off}` : String(off);
    return withPrefix ? `Bar ${s}` : s;
  }

  function fmtBlindDayIso(dateIso) {
    if (!dateIso || typeof dateIso !== "string" || dateIso.length < 10) return "";
    const [y, m, d] = parseDateParts(dateIso);
    const dow = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    const mon = MONTHS[m - 1] || "";
    return `${dow} ${d}/${mon}`;
  }

  function fmtBlindHourTs(tsSec, withTime = true) {
    const dt = new Date(tsSec * 1000);
    const d = dt.getDate();
    const dow = WEEKDAYS[dt.getDay()];
    const mon = MONTHS[dt.getMonth()] || "";
    const base = `${dow} ${d}/${mon}`;
    return withTime ? `${base} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}` : base;
  }

  function formatBlindBarLabel(bar, tf, compact = false) {
    if (!bar) return "";
    const meta = TF_META[tf];
    if (meta.kind === "hourly") {
      return fmtBlindHourTs(bar[7] || bar[8], true);
    }
    const endIso = (typeof bar[7] === "string" && bar[7].length >= 10) ? bar[7] : bar[0];
    const startIso = (typeof bar[6] === "string" && bar[6].length >= 10) ? bar[6] : endIso;
    const endStr = fmtBlindDayIso(endIso);
    if (compact || (meta.unit === "day" && meta.step === 1) || !startIso || startIso === endIso) {
      return endStr;
    }
    return `${fmtBlindDayIso(startIso)} \u2013 ${endStr}`;
  }

  function formatBarLabel(bar, tf, compact = false) {
    if (replayBlind) return formatBlindBarLabel(bar, tf, compact);
    const [key, , , , , , startDate, endDate] = bar;
    const meta = TF_META[tf];
    if (meta.kind === "hourly") {
      return formatLocalDateTime(bar[8]);
    }
    if (meta.unit === "day" && meta.step === 1) return key;
    if (meta.unit === "day" || meta.unit === "week") {
      if (compact || !endDate || startDate === endDate) return key;
      if (startDate.slice(0, 4) === endDate.slice(0, 4)) {
        return `${startDate} \u2013 ${endDate.slice(5)}`;
      }
      return `${startDate} \u2013 ${endDate}`;
    }
    if (meta.unit === "month") {
      const startYm = startDate ? startDate.slice(0, 7) : key.slice(0, 7);
      if (meta.step === 1) return startYm;
      const s = startDate || key;
      const e = endDate || s;
      if (compact) {
        const sm = MONTHS[Number(s.slice(5, 7)) - 1];
        const em = MONTHS[Number(e.slice(5, 7)) - 1];
        const yr = s.slice(0, 4);
        return sm === em ? `${sm} ${yr}` : `${sm}\u2013${em} ${yr}`;
      }
      if (s === e) return s;
      return s.slice(0, 4) === e.slice(0, 4) ? `${s} \u2013 ${e.slice(5)}` : `${s} \u2013 ${e}`;
    }
    return key.slice(0, 4);
  }

  function formatPillLabel(bar, tf) {
    if (replayBlind) return formatBlindBarLabel(bar, tf, true);
    const base = formatBarLabel(bar, tf, true);
    const meta = TF_META[tf];
    if (meta.kind === "hourly") {
      return `${base} (${WEEKDAYS[new Date(bar[8] * 1000).getDay()]})`;
    }
    if (meta.unit === "day" || meta.unit === "week") {
      return `${base} (${WEEKDAYS[new Date(tsFromDateIso(bar[0]) * 1000).getUTCDay()]})`;
    }
    return base;
  }

  function maxViewSpan() {
    return N + Math.max(0.5, N * 0.015);
  }

  function findTsIndex(targetTs) {
    let lo = 0;
    let hi = N - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (DATA[mid][8] < targetTs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function preferredBarsFor(tf) {
    return userZoomBars !== null ? userZoomBars : TF_META[tf].defaultBars;
  }

  function barsFromView() {
    const span = viewEnd - viewStart;
    if (!(span > 0)) return null;
    const pad = viewEnd > N ? (viewEnd - N) : 0;
    return Math.max(1, span - pad);
  }

  function showLastBars(barCount) {
    if (N === 0) {
      viewStart = 0;
      viewEnd = 1;
    } else {
      const count = Math.max(MIN_BARS, Math.min(N, barCount));
      const rightPad = Math.max(0.5, count * 0.015);
      const projBars = N - REAL_N;
      const minReal = Math.min(REAL_N, Math.max(3, Math.ceil(count * 0.65)));
      if (REAL_N > 0 && projBars > 0 && N - count > REAL_N - minReal) {
        viewStart = Math.max(0, REAL_N - minReal);
        viewEnd = Math.min(N + rightPad, viewStart + count + rightPad);
      } else {
        viewStart = Math.max(0, N - count);
        viewEnd = N + rightPad;
      }
    }
    scheduleDraw();
  }

  function hourlyTargetTsForBars(barCount) {
    const anchorTs = REAL_N > 0
      ? DATA[REAL_N - 1][8]
      : (replayActive && replayCutoffTs !== null ? replayCutoffTs : nowHourTs());
    const mult = isPollSymbol() ? 2.5 : 1;
    return Math.max(hourlyEarliestBound(), anchorTs - Math.ceil(barCount * mult) * TF_META[timeframe].hours * HOUR_SEC);
  }
