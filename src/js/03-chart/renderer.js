
  let baseDirty = true;
  let overlayDirty = true;
  let lastBaseSnap = null;
  let lastHintText = "";
  let lastAnomPillRight = "";

  function drawCrossXOn(targetCtx, cx, cy, r, haloW, strokeW, bull, alpha, isCur = false) {
    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.lineCap = "round";
    targetCtx.beginPath();
    targetCtx.moveTo(cx - r, cy - r);
    targetCtx.lineTo(cx + r, cy + r);
    targetCtx.moveTo(cx - r, cy + r);
    targetCtx.lineTo(cx + r, cy - r);
    targetCtx.strokeStyle = COLORS.bg;
    targetCtx.lineWidth = haloW;
    targetCtx.stroke();
    targetCtx.strokeStyle = isCur ? COLORS.crossCur : (bull ? COLORS.crossBull : COLORS.crossBear);
    targetCtx.lineWidth = strokeW;
    targetCtx.stroke();
    targetCtx.restore();
  }

  function drawBatchedCrosses(targetCtx, items, r, haloW, strokeW, alpha) {
    if (!items.length) return;
    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.lineCap = "round";
    // Pass 1: all halos in 1 stroke
    targetCtx.beginPath();
    for (let k = 0; k < items.length; k++) {
      const { cx, cy } = items[k];
      targetCtx.moveTo(cx - r, cy - r); targetCtx.lineTo(cx + r, cy + r);
      targetCtx.moveTo(cx - r, cy + r); targetCtx.lineTo(cx + r, cy - r);
    }
    targetCtx.strokeStyle = COLORS.bg;
    targetCtx.lineWidth = haloW;
    targetCtx.stroke();
    // Pass 2: bull crosses in 1 stroke
    targetCtx.beginPath();
    let hasBull = false, hasBear = false;
    for (let k = 0; k < items.length; k++) {
      if (!items[k].c.bull) { hasBear = true; continue; }
      hasBull = true;
      const { cx, cy } = items[k];
      targetCtx.moveTo(cx - r, cy - r); targetCtx.lineTo(cx + r, cy + r);
      targetCtx.moveTo(cx - r, cy + r); targetCtx.lineTo(cx + r, cy - r);
    }
    if (hasBull) {
      targetCtx.strokeStyle = COLORS.crossBull;
      targetCtx.lineWidth = strokeW;
      targetCtx.stroke();
    }
    // Pass 3: bear crosses in 1 stroke
    if (hasBear) {
      targetCtx.beginPath();
      for (let k = 0; k < items.length; k++) {
        if (items[k].c.bull) continue;
        const { cx, cy } = items[k];
        targetCtx.moveTo(cx - r, cy - r); targetCtx.lineTo(cx + r, cy + r);
        targetCtx.moveTo(cx - r, cy + r); targetCtx.lineTo(cx + r, cy - r);
      }
      targetCtx.strokeStyle = COLORS.crossBear;
      targetCtx.lineWidth = strokeW;
      targetCtx.stroke();
    }
    targetCtx.restore();
  }

  function drawTriOn(targetCtx, cx, cy, r, isUp, kind, alpha) {
    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.lineJoin = "round";
    targetCtx.beginPath();
    if (isUp) {
      targetCtx.moveTo(cx, cy - r);
      targetCtx.lineTo(cx - r * 0.88, cy + r * 0.72);
      targetCtx.lineTo(cx + r * 0.88, cy + r * 0.72);
    } else {
      targetCtx.moveTo(cx, cy + r);
      targetCtx.lineTo(cx - r * 0.88, cy - r * 0.72);
      targetCtx.lineTo(cx + r * 0.88, cy - r * 0.72);
    }
    targetCtx.closePath();
    targetCtx.strokeStyle = COLORS.bg;
    targetCtx.lineWidth = 2.6;
    targetCtx.stroke();
    if (kind === "exit") {
      targetCtx.fillStyle = COLORS.bg;
      targetCtx.fill();
      targetCtx.strokeStyle = COLORS.estBar;
      targetCtx.lineWidth = 1.4;
      targetCtx.stroke();
    } else {
      targetCtx.fillStyle = kind === "long" ? COLORS.up : kind === "short" ? COLORS.down : COLORS.signal;
      targetCtx.fill();
    }
    targetCtx.restore();
  }

  function drawBase() {
    updateOverlay();
    if (N === 0) {
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, width, height);
      if (octx && octx !== ctx) octx.clearRect(0, 0, width, height);
      lastBaseSnap = null;
      const { err } = activeLoadState();
      lastReadoutHtml = "";
      const emptyMsg = replayLoading
        ? "Loading blind replay\u2026"
        : (replayActive && replayCutoffTs !== null && isHourly(timeframe) && !hourlyAbort)
          ? "No hourly data for this replay date"
          : replayBlind
            ? "Loading hourly blind replay\u2026"
            : ((!isSpotSymbol() && !(isHourly(timeframe) && hasHourlyData())) || err ? "Unavailable" : `Loading ${activeSymbol.label} ${timeframe}\u2026`);
      readoutEl.textContent = "";
      const sp = document.createElement("span");
      sp.className = "date";
      sp.textContent = emptyMsg;
      readoutEl.appendChild(sp);
      updateMaLegend(null);
      syncPaneWinCtrls(null);
      return;
    }

    const L = layout();
    const hasPrice = L.priceH > 0;
    const span = viewEnd - viewStart;
    const barW = L.plotW / span;
    const i0 = Math.max(0, Math.floor(viewStart) - 1);
    const i1 = Math.min(N - 1, Math.ceil(viewEnd));

    const vis0 = Math.max(0, Math.floor(viewStart));
    const vis1 = Math.min(N - 1, Math.ceil(viewEnd) - 1);
    const pctBase = DATA[Math.min(vis0, REAL_N - 1)][4] || 1;
    let bounds = (dragMode === "proj_pivot" && dragProjPivot && dragProjPivot.bounds)
      ? dragProjPivot.bounds
      : computePriceBounds(vis0, vis1);

    // Resolve aligned compare series values:
    // - In Lin/Log (default): each overlaid symbol gets its own independent Y-scale so symbols
    //   with vastly different price magnitudes (e.g. 0-10 vs 1,000-100,000) are never squeezed.
    // - In % mode: all series share one % change baseline relative to vis0.
    const alignedCompares = [];
    const dualCompareMode = !replayBlind && compareList.length > 0 && scaleMode !== "pct";
    if (!replayBlind && compareList.length > 0) {
      const hourlyTf = isHourly(timeframe);
      for (const cmp of compareList) {
        const src = hourlyTf ? cmp.hourly : cmp.daily;
        if (!src || !src.length) continue;
        const map = cmp._mapTf === timeframe && cmp._mapLen === src.length ? cmp._map : null;
        let lookup = map;
        let resampled = cmp._res;
        if (!lookup) {
          resampled = hourlyTf ? resampleHourly(src, timeframe) : resampleDaily(src, timeframe);
          lookup = new Map();
          for (let k = 0; k < resampled.length; k++) lookup.set(hourlyTf ? resampled[k][8] : resampled[k][0], resampled[k][4]);
          cmp._map = lookup; cmp._res = resampled; cmp._mapTf = timeframe; cmp._mapLen = src.length;
        }
        // Binary search helper for forward-fill (capped at maxGapSec so delisted/stale symbols don't flatline forever)
        const maxGapSec = hourlyTf ? 48 * HOUR_SEC : 7 * DAY_SEC;
        const findVal = (key, ts) => {
          const exact = lookup.get(key);
          if (exact !== undefined) return exact;
          let lo = 0, hi = resampled.length - 1, ansIdx = -1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (resampled[mid][8] <= ts) { ansIdx = mid; lo = mid + 1; }
            else hi = mid - 1;
          }
          if (ansIdx < 0) return null;
          if (ts - resampled[ansIdx][8] > maxGapSec) return null;
          return resampled[ansIdx][4];
        };
        const allowZero = cmp.sym.kind === "fng";
        const validVal = (v) => v !== null && Number.isFinite(v) && (allowZero ? v >= 0 : v > 0);
        if (dualCompareMode) {
          const rawPts = new Array(i1 - i0 + 1).fill(null);
          let cLo = Infinity, cHi = -Infinity, lastVal = null;
          for (let i = i0; i <= i1 && i < REAL_N; i++) {
            const v = findVal(hourlyTf ? DATA[i][8] : DATA[i][0], DATA[i][8]);
            if (validVal(v)) {
              rawPts[i - i0] = v;
              if (i >= vis0 && i <= vis1) {
                if (v < cLo) cLo = v;
                if (v > cHi) cHi = v;
              }
              lastVal = v;
            }
          }
          if (isFinite(cLo) && isFinite(cHi)) {
            const useLog = scaleMode === "log" && cmp.sym.kind !== "fng";
            let cBounds;
            if (cmp.autoScale === false && Number.isFinite(cmp.manualLo) && Number.isFinite(cmp.manualHi) && cmp.manualHi > cmp.manualLo) {
              cBounds = { lo: useLog ? Math.max(cmp.manualLo, 1e-12) : cmp.manualLo, hi: cmp.manualHi };
            } else if (cmp.sym.kind === "fng") {
              cBounds = { lo: 0, hi: 100 };
            } else if (useLog) {
              const sLo = Math.max(cLo, 1e-12);
              const sHi = Math.max(cHi, sLo * 1.01);
              const l0 = Math.log10(sLo), l1 = Math.log10(sHi);
              const pad = Math.max(0.02, (l1 - l0) * 0.08);
              cBounds = { lo: Math.pow(10, l0 - pad), hi: Math.pow(10, l1 + pad) };
            } else {
              const sp = cHi - cLo || Math.abs(cHi) * 0.05 || 1;
              const pad = sp * 0.07;
              cBounds = { lo: Math.max(0, cLo - pad), hi: cHi + pad };
            }
            const cLogLo = useLog ? Math.log10(Math.max(cBounds.lo, 1e-12)) : 0;
            const cLogSpan = useLog ? Math.max(1e-6, Math.log10(Math.max(cBounds.hi, 1e-11)) - cLogLo) : 1;
            const toY = (v) => useLog
              ? L.priceBottom - ((Math.log10(Math.max(v, 1e-12)) - cLogLo) / cLogSpan) * L.priceH
              : L.priceBottom - ((v - cBounds.lo) / (cBounds.hi - cBounds.lo)) * L.priceH;
            const fromY = (y) => {
              const frac = (L.priceBottom - y) / L.priceH;
              return useLog ? Math.pow(10, cLogLo + frac * cLogSpan) : cBounds.lo + frac * (cBounds.hi - cBounds.lo);
            };
            alignedCompares.push({ cmp, dual: true, rawPts, i0, lastVal, bounds: cBounds, useLog, toY, fromY });
          }
        } else {
          let cBase = null;
          for (let i = vis0; i <= vis1 && i < REAL_N; i++) {
            const v = findVal(hourlyTf ? DATA[i][8] : DATA[i][0], DATA[i][8]);
            if (v !== null && v > 0) { cBase = v; break; }
          }
          if (!cBase) continue;
          const pts = new Array(i1 - i0 + 1).fill(null);
          let cLo = Infinity, cHi = -Infinity, lastRatio = null;
          for (let i = i0; i <= i1 && i < REAL_N; i++) {
            const v = findVal(hourlyTf ? DATA[i][8] : DATA[i][0], DATA[i][8]);
            if (validVal(v)) {
              const r = v / cBase;
              pts[i - i0] = r;
              if (i >= vis0 && i <= vis1) {
                if (r < cLo) cLo = r;
                if (r > cHi) cHi = r;
              }
              lastRatio = r;
            }
          }
          if (isFinite(cLo) && isFinite(cHi)) {
            const pLo = pctBase * cLo;
            const pHi = pctBase * cHi;
            const pad = (pHi - pLo || pctBase * 0.02) * 0.07;
            if (pLo - pad < bounds.lo) bounds.lo = pLo - pad;
            if (pHi + pad > bounds.hi) bounds.hi = pHi + pad;
            alignedCompares.push({ cmp, dual: false, pts, i0, lastRatio });
          }
        }
      }
    }
    const axisCompare = dualCompareMode && alignedCompares.length > 0
      ? (alignedCompares.find((ac) => ac.cmp.sym.id === activeCompareAxisId) || alignedCompares[0])
      : null;

    if (!autoScale && isFinite(manualLo) && isFinite(manualHi) && manualHi > manualLo) {
      bounds = { lo: scaleMode === "log" ? Math.max(manualLo, 1e-12) : manualLo, hi: manualHi, hasClippedOutlier: false };
    }
    const logLo = scaleMode === "log" ? Math.log10(Math.max(bounds.lo, 1e-12)) : 0;
    const logSpan = scaleMode === "log" ? Math.max(1e-6, Math.log10(Math.max(bounds.hi, 1e-11)) - logLo) : 1;

    const priceToY = (p) => {
      if (scaleMode === "log") {
        const clamped = Math.max(p, 1e-12);
        return L.priceBottom - ((Math.log10(clamped) - logLo) / logSpan) * L.priceH;
      }
      return L.priceBottom - ((p - bounds.lo) / (bounds.hi - bounds.lo)) * L.priceH;
    };

    const yToPrice = (y) => {
      const frac = (L.priceBottom - y) / L.priceH;
      if (scaleMode === "log") return Math.pow(10, logLo + frac * logSpan);
      return bounds.lo + frac * (bounds.hi - bounds.lo);
    };

    const volLegendH = 18;
    const volPlotTop = L.volTop + volLegendH;
    const volPlotH = Math.max(18, L.volBottom - volPlotTop);
    const hasVolPlot = L.volH > 0 && !L.volMin;
    let maxVol = 0;
    if (hasVolPlot) {
      for (let i = i0; i <= i1; i++) {
        if (DATA[i][5] > maxVol) maxVol = DATA[i][5];
        if (volMa[i] !== null && volMa[i] > maxVol) maxVol = volMa[i];
      }
    }
    maxVol = maxVol > 0 ? maxVol * 1.1 : 1;
    const volToY = (v) => L.volBottom - (v / maxVol) * volPlotH;
    const yToVol = (y) => ((L.volBottom - y) / volPlotH) * maxVol;
    const idxToX = (idx) => (idx + 0.5 - viewStart) * barW;
    const xToFracIdx = (x) => viewStart + (x / L.plotW) * span - 0.5;
    const panes = {};
    if (hasPrice) {
      panes.price = { id: "price", top: L.priceTop, bottom: L.priceBottom, h: L.priceH, toY: priceToY, fromY: yToPrice };
    }
    if (hasVolPlot) {
      panes.vol = { id: "vol", top: L.volTop, bottom: L.volBottom, h: L.volH, plotTop: volPlotTop, toY: volToY, fromY: yToVol };
    }
    lastDrawCtx = { L, bounds, pctBase, logLo, logSpan, priceToY, yToPrice, idxToX, xToFracIdx, barW, span, panes, axisCompare };
    syncPaneWinCtrls(L);

    // Clear canvas
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle header tint for minimized sub-panes
    for (const sp of L.subPanes) {
      if (!sp.minimized) continue;
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, sp.top - PANE_GAP / 2 + 1, width, sp.h + PANE_GAP / 2 - 1);
    }

    // Subtle shaded region & dashed divider for estimated future candles
    if (REAL_N > 0 && N > REAL_N) {
      const fx = (REAL_N - viewStart) * barW;
      const fx0 = Math.max(0, fx);
      const fx1 = Math.min(L.plotW, (N - viewStart) * barW);
      if (fx1 > fx0) {
        ctx.fillStyle = COLORS.estBg;
        if (hasPrice) ctx.fillRect(fx0, L.priceTop, fx1 - fx0, L.priceH);
        for (const sp of L.subPanes) if (!sp.minimized) ctx.fillRect(fx0, sp.top, fx1 - fx0, sp.h);
      }
      if (fx >= 0 && fx <= L.plotW) {
        const px = Math.floor(fx) + 0.5;
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = COLORS.estDivider;
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (hasPrice) {
          ctx.moveTo(px, L.priceTop);
          ctx.lineTo(px, L.priceBottom);
        }
        for (const sp of L.subPanes) {
          if (sp.minimized) continue;
          ctx.moveTo(px, sp.top);
          ctx.lineTo(px, sp.bottom);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Subtle dividers between panes
    ctx.strokeStyle = COLORS.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const d of L.dividers) {
      const dy = Math.floor(d.y) + 0.5;
      ctx.moveTo(0, dy);
      ctx.lineTo(width, dy);
    }
    ctx.stroke();

    // Right axis border, secondary compare axis border & bottom axis border
    ctx.beginPath();
    ctx.moveTo(Math.floor(L.axisX) + 0.5, 0);
    ctx.lineTo(Math.floor(L.axisX) + 0.5, L.axisY);
    if (L.cmpAxisW > 0) {
      ctx.moveTo(Math.floor(L.cmpAxisX) + 0.5, 0);
      ctx.lineTo(Math.floor(L.cmpAxisX) + 0.5, L.axisY);
    }
    ctx.moveTo(0, Math.floor(L.axisY) + 0.5);
    ctx.lineTo(width, Math.floor(L.axisY) + 0.5);
    ctx.stroke();

    // Horizontal price grid + labels
    const priceSpan = bounds.hi - bounds.lo;
    const isPct = scaleMode === "pct";
    const fmtPctTick = (pct) => {
      const clean = Math.abs(pct) < 1e-6 ? 0 : pct;
      const sign = clean > 0 ? "+" : "";
      const abs = Math.abs(clean);
      return `${sign}${clean.toFixed(abs >= 100 ? 0 : abs >= 10 ? 1 : 2)}%`;
    };
    const priceTicks = !hasPrice
      ? []
      : isPct
        ? niceLinearTicks((bounds.lo / pctBase - 1) * 100, (bounds.hi / pctBase - 1) * 100, Math.floor(L.priceH / 56))
        : scaleMode === "log"
          ? niceLogTicks(bounds.lo, bounds.hi, L.priceH)
          : (!replayBlind && activeSymbol.kind === "fng" && bounds.lo <= 0.1 && bounds.hi >= 99.9)
            ? [0, 25, 50, 75, 100]
            : niceLinearTicks(bounds.lo, bounds.hi, Math.floor(L.priceH / 56));

    // Sentiment zone bands & reference levels (Extreme Greed >=75, Neutral 50, Extreme Fear <=25)
    if (hasPrice && !replayBlind && !isPct && activeSymbol.kind === "fng") {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, L.priceTop, L.plotW, L.priceH);
      ctx.clip();
      const y100 = Math.max(L.priceTop, Math.min(L.priceBottom, priceToY(100)));
      const y75 = Math.max(L.priceTop, Math.min(L.priceBottom, priceToY(75)));
      const y25 = Math.max(L.priceTop, Math.min(L.priceBottom, priceToY(25)));
      const y0 = Math.max(L.priceTop, Math.min(L.priceBottom, priceToY(0)));
      if (y75 > y100) {
        ctx.fillStyle = "rgba(8, 153, 129, 0.05)";
        ctx.fillRect(0, y100, L.plotW, y75 - y100);
      }
      if (y0 > y25) {
        ctx.fillStyle = "rgba(217, 45, 32, 0.05)";
        ctx.fillRect(0, y25, L.plotW, y0 - y25);
      }
      const drawFngRef = (lvl, color, text, above) => {
        const y = priceToY(lvl);
        if (y < L.priceTop + 2 || y > L.priceBottom - 2) return;
        const py = Math.floor(y) + 0.5;
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(L.plotW, py);
        ctx.stroke();
        ctx.restore();
        if (text) {
          ctx.font = `10px ${COLORS.mono}`;
          ctx.textAlign = "left";
          ctx.textBaseline = above ? "bottom" : "top";
          ctx.fillStyle = color;
          ctx.fillText(text, 8, py + (above ? -3 : 3));
        }
      };
      const isAlt = activeSymbol.fngBandMode === "altseason";
      drawFngRef(75, "rgba(8, 153, 129, 0.55)", isAlt ? "Altcoin Season 75" : "Extreme Greed 75", true);
      drawFngRef(50, "rgba(100, 116, 139, 0.42)", "Neutral 50", true);
      drawFngRef(25, "rgba(217, 45, 32, 0.55)", isAlt ? "Bitcoin Season 25" : "Extreme Fear 25", false);
      ctx.restore();
    }

    const compactAxis = RIGHT_AXIS_W <= 56;
    const axisFont = compactAxis ? `9.5px ${COLORS.mono}` : `11px ${COLORS.mono}`;
    const axisLabelMaxW = Math.max(20, RIGHT_AXIS_W - (compactAxis ? 5 : 10));
    const fmtCompactAxisLbl = (s) => (compactAxis && typeof s === "string" && /^[$¥€£]/.test(s)) ? s.slice(1) : s;

    ctx.font = axisFont;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 1;

    const last = DATA[REAL_N - 1];
    const lastUp = last[4] >= last[1];
    const lastY = priceToY(last[4]);
    const showLastBadge = hasPrice && lastY >= L.priceTop && lastY <= L.priceBottom;

    const primaryAxisRight = L.axisX + RIGHT_AXIS_W - (compactAxis ? 3 : 8);
    if (hasPrice) {
      // Batch all regular horizontal price grid lines into 1 stroke call
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      let zeroGridY = null;
      for (const t of priceTicks) {
        const y = priceToY(isPct ? pctBase * (1 + t / 100) : t);
        if (y < L.priceTop + 2 || y > L.priceBottom - 2) continue;
        const py = Math.floor(y) + 0.5;
        if (isPct && Math.abs(t) < 1e-6) zeroGridY = py;
        else { ctx.moveTo(0, py); ctx.lineTo(L.plotW, py); }
      }
      ctx.stroke();
      if (zeroGridY !== null) {
        ctx.strokeStyle = COLORS.zero;
        ctx.beginPath(); ctx.moveTo(0, zeroGridY); ctx.lineTo(L.plotW, zeroGridY); ctx.stroke();
      }
      ctx.fillStyle = COLORS.muted;
      for (const t of priceTicks) {
        const y = priceToY(isPct ? pctBase * (1 + t / 100) : t);
        if (y < L.priceTop + 2 || y > L.priceBottom - 2) continue;
        const py = Math.floor(y) + 0.5;
        if (showLastBadge && Math.abs(py - lastY) < 15) continue;
        const lbl = isPct ? fmtPctTick(t) : fmtCompactAxisLbl(fmtPriceAxis(t, priceSpan));
        ctx.fillText(lbl, primaryAxisRight, py, axisLabelMaxW);
      }
    }

    // Volume axis label & grid lines
    const showVol = hasVolPlot && hasVolume();
    const volMid = maxVol / 1.1;
    if (hasVolPlot) {
      ctx.fillStyle = COLORS.muted;
      ctx.textAlign = "right";
      if (showVol && volPlotH >= 140) {
        const vTicks = niceLinearTicks(0, maxVol, Math.max(3, Math.floor(volPlotH / 52)));
        ctx.strokeStyle = COLORS.grid;
        ctx.beginPath();
        const drawnYs = [];
        for (const t of vTicks) {
          if (t <= 0) continue;
          const y = volToY(t);
          if (y < volPlotTop + 4 || y > L.volBottom - 16) continue;
          const py = Math.floor(y) + 0.5;
          ctx.moveTo(0, py);
          ctx.lineTo(L.plotW, py);
          drawnYs.push([t, py]);
        }
        ctx.stroke();
        let lastVY = Infinity;
        for (const [t, py] of drawnYs) {
          if (lastVY - py < 16) continue;
          ctx.fillText(fmtVolAxis(t), primaryAxisRight, py, axisLabelMaxW);
          lastVY = py;
        }
      } else {
        const volMidY = Math.floor(volToY(volMid)) + 0.5;
        if (showVol) {
          ctx.strokeStyle = COLORS.grid;
          ctx.beginPath();
          ctx.moveTo(0, volMidY);
          ctx.lineTo(L.plotW, volMidY);
          ctx.stroke();
        }
        ctx.fillText(showVol ? fmtVolAxis(volMid) : "\u2014", primaryAxisRight, volMidY, axisLabelMaxW);
      }
      ctx.fillText("Vol", primaryAxisRight, L.volBottom - 8, axisLabelMaxW);
    }

    // Time ticks (vertical grid + bottom labels)
    const minLabelPx = 88;
    const approxLabels = Math.max(2, Math.floor(L.plotW / minLabelPx));
    const tfDays = TF_META[timeframe].days;
    const stepDays = (span * tfDays) / approxLabels;
    const hourlyTf = isHourly(timeframe);
    const timeTicks = [];

    if (replayBlind) {
      const unit = TF_META[timeframe].unit;
      if (hourlyTf && stepDays * 24 < 24) {
        const tfHours = TF_META[timeframe].hours;
        const stepHours = stepDays * 24;
        const candidates = [1, 2, 3, 4, 6, 8, 12];
        const hStep = candidates.find((h) => h >= stepHours && h >= tfHours) || 12;
        let prevDayKey = "";
        let prevBucket = -1;
        for (let i = i0; i <= i1; i++) {
          const { y, m, d, hr, min } = barDateParts(DATA[i], true);
          const dayKey = `${y}-${m}-${d}`;
          const bucket = Math.floor(hr / hStep);
          if (dayKey !== prevDayKey) {
            if (prevDayKey !== "") timeTicks.push([i, fmtBlindHourTs(DATA[i][8], false)]);
            prevDayKey = dayKey;
            prevBucket = bucket;
          } else if (bucket !== prevBucket) {
            timeTicks.push([i, `${pad2(hr)}:${pad2(min)}`]);
            prevBucket = bucket;
          }
        }
      } else {
        const anchorIdx = blindAnchorBarIdx();
        const rawStep = Math.max(1, span / approxLabels);
        const pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
        const norm = rawStep / pow;
        const barStep = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * pow;
        const firstOff = Math.ceil((i0 - anchorIdx) / barStep) * barStep;
        for (let off = firstOff; anchorIdx + off <= i1; off += barStep) {
          const idx = anchorIdx + off;
          if (idx >= i0 && idx <= i1) {
            const tickLbl = (unit === "month" || unit === "year")
              ? fmtBlindOffset(off, false)
              : hourlyTf
                ? fmtBlindHourTs(DATA[idx][7] || DATA[idx][8], false)
                : formatBlindBarLabel(DATA[idx], timeframe, true);
            timeTicks.push([idx, tickLbl]);
          }
        }
      }
    } else if (timeframe === "1Y") {
      const yearStep = stepDays >= 6500 ? 20 : stepDays >= 3200 ? 10 : stepDays >= 1500 ? 5 : stepDays >= 650 ? 2 : 1;
      for (let i = i0; i <= i1; i++) {
        const y = Number(DATA[i][0].slice(0, 4));
        if (y % yearStep === 0) timeTicks.push([i, String(y)]);
      }
    } else if (stepDays >= 300) {
      const yearStep = stepDays >= 6500 ? 20 : stepDays >= 3200 ? 10 : stepDays >= 1500 ? 5 : stepDays >= 650 ? 2 : 1;
      const yStep = barW < 0.25 ? Math.max(1, Math.floor(0.25 / barW)) : (hourlyTf && barW < 0.5 ? Math.max(1, Math.floor(1 / barW)) : 1);
      let prevYear = -1;
      for (let i = i0; i <= i1; i += yStep) {
        const { y } = barDateParts(DATA[i], hourlyTf);
        if (y !== prevYear) {
          if (prevYear !== -1 && y % yearStep === 0) timeTicks.push([i, String(y)]);
          prevYear = y;
        }
      }
    } else if (stepDays >= 18 || TF_META[timeframe].unit === "month") {
      let monthStep = stepDays >= 160 ? 6 : stepDays >= 80 ? 3 : stepDays >= 50 ? 2 : 1;
      if (TF_META[timeframe].unit === "month") {
        const s = TF_META[timeframe].step;
        monthStep = Math.max(s, Math.ceil(monthStep / s) * s);
        if (monthStep > 6) monthStep = 12;
      }
      const mStep = hourlyTf && barW < 0.5 ? Math.max(1, Math.floor(1 / barW)) : 1;
      let prevYm = "";
      for (let i = i0; i <= i1; i += mStep) {
        const { y, m } = barDateParts(DATA[i], hourlyTf);
        const ym = `${y}-${m}`;
        if (ym !== prevYm) {
          if (prevYm !== "") {
            if (m === 1 || (m - 1) % monthStep === 0) {
              const label = m === 1 ? String(y) : `${MONTHS[m - 1]} ${String(y).slice(2)}`;
              timeTicks.push([i, label]);
            }
          }
          prevYm = ym;
        }
      }
    } else if (hourlyTf) {
      const tfHours = TF_META[timeframe].hours;
      const stepHours = stepDays * 24;
      if (stepHours < 24) {
        const candidates = [1, 2, 3, 4, 6, 8, 12];
        const hStep = candidates.find((h) => h >= stepHours && h >= tfHours) || 12;
        let prevDayKey = "";
        let prevBucket = -1;
        for (let i = i0; i <= i1; i++) {
          const { y, m, d, hr, min } = barDateParts(DATA[i], true);
          const dayKey = `${y}-${m}-${d}`;
          const bucket = Math.floor(hr / hStep);
          if (dayKey !== prevDayKey) {
            if (prevDayKey !== "") timeTicks.push([i, `${MONTHS[m - 1]} ${d}`]);
            prevDayKey = dayKey;
            prevBucket = bucket;
          } else if (bucket !== prevBucket) {
            timeTicks.push([i, `${pad2(hr)}:${pad2(min)}`]);
            prevBucket = bucket;
          }
        }
      } else {
        const dayStride = stepDays >= 12 ? 14 : stepDays >= 6 ? 7 : stepDays >= 2.5 ? 3 : stepDays >= 1.4 ? 2 : 1;
        const dStep = barW < 0.5 ? Math.max(1, Math.floor(1 / barW)) : 1;
        let prevDay = "";
        let dayCount = 0;
        for (let i = i0; i <= i1; i += dStep) {
          const { y, m, d } = barDateParts(DATA[i], true);
          const day = `${y}-${m}-${d}`;
          if (day !== prevDay) {
            if (prevDay !== "" && dayCount % dayStride === 0) {
              timeTicks.push([i, `${MONTHS[m - 1]} ${d}`]);
            }
            prevDay = day;
            dayCount++;
          }
        }
      }
    } else {
      const dayStride = stepDays >= 12 ? 14 : stepDays >= 6 ? 7 : stepDays >= 3 ? 3 : 1;
      const barStride = Math.max(1, Math.round(dayStride / tfDays));
      for (let i = Math.ceil(i0 / barStride) * barStride; i <= i1; i += barStride) {
        const s = DATA[i][0];
        const m = Number(s.slice(5, 7));
        const d = Number(s.slice(8, 10));
        timeTicks.push([i, `${MONTHS[m - 1]} ${d}`]);
      }
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let blindLastPill = null;
    if (replayBlind && REAL_N > 0) {
      const lastX = idxToX(REAL_N - 1);
      if (lastX >= -barW && lastX <= L.plotW + barW) {
        const lbl = formatBlindBarLabel(DATA[REAL_N - 1], timeframe, true);
        if (lbl) {
          const pw = Math.max(54, Math.ceil(ctx.measureText(lbl).width) + 14);
          const px = Math.max(2, Math.min(L.plotW - pw - 2, lastX - pw / 2));
          blindLastPill = { x: px, w: pw, label: lbl, gridX: Math.floor(lastX) + 0.5 };
        }
      }
    }
    let lastLabelRight = -Infinity;
    const keptTimeTicks = [];
    for (const [idx, label] of timeTicks) {
      const x = idxToX(idx);
      if (x < 24 || x > L.plotW - 24) continue;
      const halfW = ctx.measureText(label).width / 2 + 8;
      if (x - halfW < lastLabelRight) continue;
      if (blindLastPill && x + halfW > blindLastPill.x - 4 && x - halfW < blindLastPill.x + blindLastPill.w + 4) continue;
      keptTimeTicks.push([Math.floor(x) + 0.5, label]);
      lastLabelRight = x + halfW;
    }
    // Batch all vertical time grid lines into 1 stroke call
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    for (let k = 0; k < keptTimeTicks.length; k++) {
      const px = keptTimeTicks[k][0];
      if (hasPrice) { ctx.moveTo(px, L.priceTop); ctx.lineTo(px, L.priceBottom); }
      for (const sp of L.subPanes) { if (!sp.minimized) { ctx.moveTo(px, sp.top); ctx.lineTo(px, sp.bottom); } }
    }
    if (blindLastPill && blindLastPill.gridX >= 0 && blindLastPill.gridX <= L.plotW) {
      if (hasPrice) { ctx.moveTo(blindLastPill.gridX, L.priceTop); ctx.lineTo(blindLastPill.gridX, L.priceBottom); }
      for (const sp of L.subPanes) { if (!sp.minimized) { ctx.moveTo(blindLastPill.gridX, sp.top); ctx.lineTo(blindLastPill.gridX, sp.bottom); } }
    }
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    for (let k = 0; k < keptTimeTicks.length; k++) {
      ctx.fillText(keptTimeTicks[k][1], keptTimeTicks[k][0], L.axisY + BOTTOM_AXIS_H / 2 + 0.5);
    }
    if (blindLastPill) {
      drawPill(blindLastPill.x, L.axisY + 4, blindLastPill.w, 20, blindLastPill.label, "#0284c7", "#ffffff");
    }

    // Drawings placed behind candle bars / volume bars (rendered after grid, before bars & indicators)
    if (_drawBehindBars) _drawBehindBars(L, priceToY, idxToX);

    // Volume bars & 3-period MA (batched into 2 fills; inline legend rendered on overlay canvas)
    const realEnd = Math.min(i1, REAL_N - 1);
    if (hasVolPlot) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, volPlotTop, L.plotW, volPlotH);
    ctx.clip();
    if (showVol && barW >= 1.2) {
      const w = Math.max(1, Math.min(56, Math.floor(barW * 0.72)));
      const halfW = w * 0.5;
      // Pass 1: up volume bars
      ctx.fillStyle = COLORS.upVol;
      ctx.beginPath();
      for (let i = i0; i <= realEnd; i++) {
        const b = DATA[i];
        if (b[4] < b[1]) continue;
        const y = volToY(b[5]);
        ctx.rect(Math.floor(idxToX(i) - halfW), y, w, L.volBottom - y);
      }
      ctx.fill();
      // Pass 2: down volume bars
      ctx.fillStyle = COLORS.downVol;
      ctx.beginPath();
      for (let i = i0; i <= realEnd; i++) {
        const b = DATA[i];
        if (b[4] >= b[1]) continue;
        const y = volToY(b[5]);
        ctx.rect(Math.floor(idxToX(i) - halfW), y, w, L.volBottom - y);
      }
      ctx.fill();
    } else if (showVol) {
      // Bucket by pixel column and batch into 2 fills
      const upVolCols = [], dnVolCols = [];
      let curPx = null, bVol = 0, bOpen = 0, bClose = 0;
      const flushVol = () => {
        if (curPx === null) return;
        const y = volToY(bVol);
        (bClose >= bOpen ? upVolCols : dnVolCols).push(curPx, y);
      };
      for (let i = i0; i <= realEnd; i++) {
        const px = Math.floor(idxToX(i));
        const b = DATA[i];
        if (px !== curPx) {
          flushVol();
          curPx = px; bVol = b[5]; bOpen = b[1]; bClose = b[4];
        } else {
          if (b[5] > bVol) bVol = b[5];
          bClose = b[4];
        }
      }
      flushVol();
      if (upVolCols.length) {
        ctx.fillStyle = COLORS.upVol;
        ctx.beginPath();
        for (let k = 0; k < upVolCols.length; k += 2) ctx.rect(upVolCols[k], upVolCols[k + 1], 1, L.volBottom - upVolCols[k + 1]);
        ctx.fill();
      }
      if (dnVolCols.length) {
        ctx.fillStyle = COLORS.downVol;
        ctx.beginPath();
        for (let k = 0; k < dnVolCols.length; k += 2) ctx.rect(dnVolCols[k], dnVolCols[k + 1], 1, L.volBottom - dnVolCols[k + 1]);
        ctx.fill();
      }
    }

    if (showVol && volMa.length) {
      ctx.strokeStyle = COLORS.volMa;
      ctx.lineWidth = 1.25;
      ctx.lineJoin = "round";
      ctx.beginPath();
      let started = false;
      for (let i = i0; i <= i1; i++) {
        const v = volMa[i];
        if (v === null) { started = false; continue; }
        const x = idxToX(i);
        const y = volToY(v);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
    } // end if (hasVolPlot)

    const crossR = barW >= 2.5 ? 4.2 : barW >= 1.0 ? 3.2 : 2.5;
    const crossHalo = barW >= 2.5 ? 3.8 : barW >= 1.0 ? 3.0 : 2.4;
    const crossStroke = barW >= 2.5 ? 1.75 : barW >= 1.0 ? 1.5 : 1.25;
    const crossCurR = crossR + 1.3;
    const crossCurStroke = barW >= 2.5 ? 3.2 : barW >= 1.0 ? 2.6 : 2.1;
    const crossCurHalo = crossCurStroke + 2.4;
    const curCrossIdx = REAL_N - 1;
    const crossAlpha = barW < 1.0 ? 0.85 : 1.0;
    const sR = barW >= 14 ? 6.2 : barW >= 6 ? 5.2 : barW >= 2.2 ? 4.2 : 3.2;
    const visibleCrosses = [];
    const visibleSigs = [];
    let pwGeom = null;

    // Price candlesticks / chart styles (clipped to price pane so outlier wicks never spill)
    if (hasPrice) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, L.priceTop, L.plotW, L.priceH);
    ctx.clip();

    const strokePriceLine = (arr, color, lw = 1.2, dash = null, from = i0, to = realEnd) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let i = from; i <= to; i++) {
        const v = arr[i];
        if (v === null || v === undefined) { started = false; continue; }
        const x = idxToX(i), y = priceToY(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    // Bollinger Bands (20, 2) background fill + lines
    if (ind.bb && bbData.upper.length) {
      ctx.save();
      ctx.beginPath();
      let started = false;
      for (let i = i0; i <= i1; i++) {
        const v = bbData.upper[i];
        if (v === null) continue;
        const x = idxToX(i), y = priceToY(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      for (let i = i1; i >= i0; i--) {
        const v = bbData.lower[i];
        if (v === null) continue;
        ctx.lineTo(idxToX(i), priceToY(v));
      }
      if (started) {
        ctx.closePath();
        ctx.fillStyle = "rgba(2, 132, 199, 0.06)";
        ctx.fill();
      }
      ctx.restore();
      strokePriceLine(bbData.upper, "rgba(2, 132, 199, 0.55)", 1, null, i0, i1);
      strokePriceLine(bbData.mid, "rgba(217, 119, 6, 0.55)", 1, [3, 2], i0, i1);
      strokePriceLine(bbData.lower, "rgba(2, 132, 199, 0.55)", 1, null, i0, i1);
    }

    // Supertrend (10, 3)
    if (ind.st && stData.val.length) {
      let curDir = 0;
      ctx.save();
      ctx.lineWidth = 1.4;
      for (let i = i0; i <= realEnd; i++) {
        const v = stData.val[i], d = stData.dir[i];
        if (v === null) { if (curDir) { ctx.stroke(); curDir = 0; } continue; }
        const x = idxToX(i), y = priceToY(v);
        if (d !== curDir) {
          if (curDir) ctx.stroke();
          ctx.beginPath();
          ctx.strokeStyle = d === 1 ? "#089981" : "#d92d20";
          ctx.moveTo(x, y);
          curDir = d;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (curDir) ctx.stroke();
      ctx.restore();
    }

    // VWAP
    if (ind.vwap && vwapData.length) {
      strokePriceLine(vwapData, "#0369a1", 1.35, null, i0, realEnd);
    }

    // EMA Ribbon (9, 21, 50, 200)
    if (ind.ema) {
      for (let s = 0; s < EMA_SPECS.length; s++) {
        if (emaData[s] && emaData[s].length) {
          strokePriceLine(emaData[s], EMA_SPECS[s].color, 1.05, [2, 2], i0, i1);
        }
      }
    }

    const useHa = chartType === "ha";

    if (chartType === "line" || chartType === "area" || chartType === "baseline") {
      if (chartType === "area") {
        const grad = ctx.createLinearGradient(0, L.priceTop, 0, L.priceBottom);
        grad.addColorStop(0, "rgba(2, 132, 199, 0.22)");
        grad.addColorStop(1, "rgba(2, 132, 199, 0.0)");
        ctx.beginPath();
        let firstX = null, lastX = null;
        for (let i = i0; i <= realEnd; i++) {
          const x = idxToX(i), y = priceToY(DATA[i][4]);
          if (firstX === null) { ctx.moveTo(x, y); firstX = x; } else ctx.lineTo(x, y);
          lastX = x;
        }
        if (firstX !== null) {
          ctx.lineTo(lastX, L.priceBottom);
          ctx.lineTo(firstX, L.priceBottom);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();
        }
      }
      if (chartType === "baseline") {
        const baseP = pctBase;
        const baseY = priceToY(baseP);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = COLORS.zero;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, Math.floor(baseY) + 0.5);
        ctx.lineTo(L.plotW, Math.floor(baseY) + 0.5);
        ctx.stroke();
        ctx.restore();
        const drawHalf = (clipTop, clipH, strokeCol, fillCol) => {
          ctx.save();
          ctx.beginPath(); ctx.rect(0, clipTop, L.plotW, clipH); ctx.clip();
          ctx.beginPath();
          let fx = null, lx = null;
          for (let i = i0; i <= realEnd; i++) {
            const x = idxToX(i), y = priceToY(DATA[i][4]);
            if (fx === null) { ctx.moveTo(x, y); fx = x; } else ctx.lineTo(x, y);
            lx = x;
          }
          if (fx !== null) {
            ctx.strokeStyle = strokeCol; ctx.lineWidth = 1.6; ctx.stroke();
            ctx.lineTo(lx, baseY); ctx.lineTo(fx, baseY); ctx.closePath();
            ctx.fillStyle = fillCol; ctx.fill();
          }
          ctx.restore();
        };
        drawHalf(L.priceTop, Math.max(0, baseY - L.priceTop), COLORS.up, "rgba(8, 153, 129, 0.14)");
        drawHalf(baseY, Math.max(0, L.priceBottom - baseY), COLORS.down, "rgba(217, 45, 32, 0.14)");
      } else {
        ctx.beginPath();
        for (let i = i0; i <= realEnd; i++) {
          const x = idxToX(i), y = priceToY(DATA[i][4]);
          if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = "#0284c7";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (i1 >= REAL_N && REAL_N > 0) {
        const ep = projForTf(timeframe).pct;
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = ep > 0 ? COLORS.up : ep < 0 ? COLORS.down : COLORS.estBar;
        ctx.globalAlpha = ep === 0 ? 1 : 0.72;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(idxToX(REAL_N - 1), priceToY(DATA[REAL_N - 1][4]));
        for (let i = REAL_N; i <= i1; i++) {
          ctx.lineTo(idxToX(i), priceToY(DATA[i][4]));
        }
        ctx.stroke();
        ctx.restore();
      }
    } else if (barW >= 1.2) {
      let bodyW = Math.max(1, Math.min(56, Math.round(barW * 0.72)));
      if (bodyW >= 3 && bodyW <= 9 && bodyW % 2 === 0 && bodyW + 1 < barW) bodyW += 1;
      const borderW = bodyW >= 16 ? 0.75 : 0.5;
      const wickW = chartType === "bars" ? Math.max(1, borderW * 1.4) : 0.5;
      const inset = borderW / 2;
      const solidMode = chartType === "candles" || chartType === "ha";
      const halfBodyW = bodyW * 0.5;

      // Batched real candles (i0..realEnd): 2 wick strokes + up to 4 body fill/stroke calls total!
      if (chartType === "bars") {
        const tick = Math.max(1.5, bodyW * 0.5);
        ctx.lineWidth = wickW;
        for (let pass = 0; pass < 2; pass++) {
          const wantUp = pass === 0;
          ctx.strokeStyle = wantUp ? COLORS.up : COLORS.down;
          ctx.beginPath();
          for (let i = i0; i <= realEnd; i++) {
            const ha = useHa && haData[i];
            const b = DATA[i];
            const o = ha ? ha[0] : b[1], h = ha ? ha[1] : b[2], l = ha ? ha[2] : b[3], c = ha ? ha[3] : b[4];
            if ((c >= o) !== wantUp) continue;
            const cx = Math.floor(idxToX(i)) + 0.5;
            const yO = priceToY(o), yC = priceToY(c);
            ctx.moveTo(cx, priceToY(h)); ctx.lineTo(cx, priceToY(l));
            ctx.moveTo(cx - tick, yO); ctx.lineTo(cx, yO);
            ctx.moveTo(cx, yC); ctx.lineTo(cx + tick, yC);
          }
          ctx.stroke();
        }
      } else {
        // Wicks: 2 batched strokes (up, down)
        ctx.lineWidth = wickW;
        for (let pass = 0; pass < 2; pass++) {
          const wantUp = pass === 0;
          ctx.strokeStyle = wantUp ? COLORS.up : COLORS.down;
          ctx.beginPath();
          for (let i = i0; i <= realEnd; i++) {
            const ha = useHa && haData[i];
            const b = DATA[i];
            const o = ha ? ha[0] : b[1], h = ha ? ha[1] : b[2], l = ha ? ha[2] : b[3], c = ha ? ha[3] : b[4];
            if ((c >= o) !== wantUp) continue;
            const cx = Math.floor(idxToX(i)) + 0.5;
            ctx.moveTo(cx, priceToY(h));
            ctx.lineTo(cx, priceToY(l));
          }
          ctx.stroke();
        }
        // Bodies: batched fills + batched hollow borders
        for (let pass = 0; pass < 2; pass++) {
          const wantUp = pass === 0;
          const color = wantUp ? COLORS.up : COLORS.down;
          const fillCol = solidMode ? color : (wantUp ? COLORS.bg : COLORS.downFill);
          // Normal bodies (bodyW >= 3 && hPx >= 2)
          if (bodyW >= 3) {
            ctx.fillStyle = fillCol;
            ctx.beginPath();
            let hasBox = false, hasThin = false;
            for (let i = i0; i <= realEnd; i++) {
              const ha = useHa && haData[i];
              const b = DATA[i];
              const o = ha ? ha[0] : b[1], c = ha ? ha[3] : b[4];
              if ((c >= o) !== wantUp) continue;
              const yO = priceToY(o), yC = priceToY(c);
              const top = Math.round(Math.min(yO, yC));
              const bottom = Math.round(Math.max(yO, yC));
              const hPx = Math.max(1, bottom - top);
              if (hPx >= 2) {
                hasBox = true;
                const cx = Math.floor(idxToX(i)) + 0.5;
                ctx.rect(Math.floor(cx - halfBodyW), top, bodyW, hPx);
              } else {
                hasThin = true;
              }
            }
            if (hasBox) {
              ctx.fill();
              if (!solidMode || borderW > 0) {
                ctx.strokeStyle = color;
                ctx.lineWidth = borderW;
                ctx.beginPath();
                const bwIn = bodyW - borderW;
                for (let i = i0; i <= realEnd; i++) {
                  const ha = useHa && haData[i];
                  const b = DATA[i];
                  const o = ha ? ha[0] : b[1], c = ha ? ha[3] : b[4];
                  if ((c >= o) !== wantUp) continue;
                  const yO = priceToY(o), yC = priceToY(c);
                  const top = Math.round(Math.min(yO, yC));
                  const bottom = Math.round(Math.max(yO, yC));
                  const hPx = Math.max(1, bottom - top);
                  if (hPx >= 2) {
                    const cx = Math.floor(idxToX(i)) + 0.5;
                    ctx.rect(Math.floor(cx - halfBodyW) + inset, top + inset, bwIn, hPx - borderW);
                  }
                }
                ctx.stroke();
              }
            }
            if (hasThin) {
              ctx.fillStyle = color;
              ctx.beginPath();
              for (let i = i0; i <= realEnd; i++) {
                const ha = useHa && haData[i];
                const b = DATA[i];
                const o = ha ? ha[0] : b[1], c = ha ? ha[3] : b[4];
                if ((c >= o) !== wantUp) continue;
                const yO = priceToY(o), yC = priceToY(c);
                const top = Math.round(Math.min(yO, yC));
                const bottom = Math.round(Math.max(yO, yC));
                if (bottom - top < 2) {
                  const cx = Math.floor(idxToX(i)) + 0.5;
                  ctx.rect(Math.floor(cx - halfBodyW), (top + bottom - borderW) * 0.5, bodyW, borderW);
                }
              }
              ctx.fill();
            }
          } else {
            ctx.fillStyle = color;
            ctx.beginPath();
            const nw = bodyW * 0.5, nOff = bodyW * 0.25;
            for (let i = i0; i <= realEnd; i++) {
              const ha = useHa && haData[i];
              const b = DATA[i];
              const o = ha ? ha[0] : b[1], c = ha ? ha[3] : b[4];
              if ((c >= o) !== wantUp) continue;
              const cx = Math.floor(idxToX(i)) + 0.5;
              const yO = priceToY(o), yC = priceToY(c);
              const top = Math.round(Math.min(yO, yC));
              const hPx = Math.max(borderW, Math.round(Math.max(yO, yC)) - top);
              ctx.rect(cx - nOff, top, nw, hPx);
            }
            ctx.fill();
          }
        }
      }

      // Projected candles (REAL_N..i1): hoisted ctx.save/globalAlpha outside loop
      if (i1 >= REAL_N) {
        ctx.save();
        const projStart = Math.max(i0, REAL_N);
        for (let i = projStart; i <= i1; i++) {
          const b = DATA[i];
          const o = b[1], h = b[2], l = b[3], c = b[4];
          const cx = Math.floor(idxToX(i)) + 0.5;
          const bx = Math.floor(cx - halfBodyW);
          const yC = priceToY(c);
          const hasWick = h > Math.max(o, c) + 1e-12 || l < Math.min(o, c) - 1e-12;
          if (Math.abs(c - o) <= 1e-12 && !hasWick) {
            ctx.globalAlpha = 1;
            const ew = bodyW >= 3 ? bodyW : Math.max(1.2, bodyW);
            const eh = bodyW >= 8 ? 2 : 1.5;
            const ex = bodyW >= 3 ? bx : cx - ew / 2;
            ctx.fillStyle = COLORS.estBar;
            ctx.fillRect(ex, yC - eh / 2, ew, eh);
            continue;
          }
          const pUp = c >= o;
          const pCol = pUp ? COLORS.up : COLORS.down;
          const yO = priceToY(o), yH = priceToY(h), yL = priceToY(l);
          ctx.globalAlpha = 0.58;
          ctx.strokeStyle = pCol;
          ctx.setLineDash([]);
          if (chartType === "bars") {
            const tick = Math.max(1.5, bodyW * 0.5);
            ctx.lineWidth = wickW;
            ctx.beginPath();
            ctx.moveTo(cx, yH); ctx.lineTo(cx, yL);
            ctx.moveTo(cx - tick, yO); ctx.lineTo(cx, yO);
            ctx.moveTo(cx, yC); ctx.lineTo(cx + tick, yC);
            ctx.stroke();
          } else {
            if (hasWick) {
              ctx.lineWidth = Math.max(wickW, 0.75);
              ctx.beginPath(); ctx.moveTo(cx, yH); ctx.lineTo(cx, yL); ctx.stroke();
            }
            const top = Math.round(Math.min(yO, yC));
            const bottom = Math.round(Math.max(yO, yC));
            const hPx = Math.max(1.5, bottom - top);
            if (bodyW >= 3 && hPx >= 2) {
              ctx.fillStyle = solidMode ? pCol : (pUp ? COLORS.bg : COLORS.downFill);
              ctx.fillRect(bx, top, bodyW, hPx);
              ctx.lineWidth = Math.max(borderW, 0.75);
              if (bodyW >= 5 && hPx >= 6) ctx.setLineDash([2, 1.5]);
              ctx.strokeRect(bx + inset, top + inset, bodyW - borderW, hPx - borderW);
            } else if (bodyW >= 3) {
              ctx.fillStyle = pCol;
              ctx.fillRect(bx, (top + bottom - borderW) / 2, bodyW, Math.max(1, borderW));
            } else {
              ctx.fillStyle = pCol;
              ctx.fillRect(cx - bodyW / 4, top, Math.max(1, bodyW / 2), hPx);
            }
          }
        }
        ctx.restore();
      }
    } else {
      // Pixel-bucketed OHLC batched into 2 stroke calls (up, down) instead of 1,200+ strokes!
      const upCols = [], dnCols = [];
      let curPx = null;
      let bO = 0, bH = -Infinity, bL = Infinity, bC = 0;
      const flushBar = () => {
        if (curPx === null) return;
        const arr = bC >= bO ? upCols : dnCols;
        arr.push(curPx + 0.5, priceToY(bH), priceToY(bL));
      };
      for (let i = i0; i <= realEnd; i++) {
        const px = Math.floor(idxToX(i));
        const b = DATA[i];
        if (px !== curPx) {
          flushBar();
          curPx = px;
          bO = b[1]; bH = b[2]; bL = b[3]; bC = b[4];
        } else {
          if (b[2] > bH) bH = b[2];
          if (b[3] < bL) bL = b[3];
          bC = b[4];
        }
      }
      flushBar();
      ctx.lineWidth = 0.5;
      if (upCols.length) {
        ctx.strokeStyle = COLORS.up;
        ctx.beginPath();
        for (let k = 0; k < upCols.length; k += 3) { ctx.moveTo(upCols[k], upCols[k + 1]); ctx.lineTo(upCols[k], upCols[k + 2]); }
        ctx.stroke();
      }
      if (dnCols.length) {
        ctx.strokeStyle = COLORS.down;
        ctx.beginPath();
        for (let k = 0; k < dnCols.length; k += 3) { ctx.moveTo(dnCols[k], dnCols[k + 1]); ctx.lineTo(dnCols[k], dnCols[k + 2]); }
        ctx.stroke();
      }
      if (i1 >= REAL_N && REAL_N < N) {
        const ep = projForTf(timeframe).pct;
        ctx.save();
        ctx.globalAlpha = ep === 0 ? 1 : 0.65;
        ctx.strokeStyle = ep > 0 ? COLORS.up : ep < 0 ? COLORS.down : COLORS.estBar;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = REAL_N; i <= i1; i++) {
          const x = idxToX(i), y = priceToY(DATA[i][4]);
          if (i === REAL_N) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        if (i1 === REAL_N) ctx.lineTo(idxToX(REAL_N) + 2, priceToY(DATA[REAL_N][4]));
        ctx.stroke();
        ctx.restore();
      }
    }

    // Moving averages & batched crossing symbols (hover highlight rendered on overlay canvas)
    if (supportsMa() && showMa) {
      ctx.lineWidth = 1.35;
      ctx.lineJoin = "round";
      const maStep = barW < 0.5 ? Math.max(1, Math.floor(0.5 / barW)) : 1;
      const strokeMaRange = (vals, from, to, dashed) => {
        if (from > to) return;
        if (dashed) {
          ctx.save();
          ctx.setLineDash([3, 2.5]);
        }
        ctx.beginPath();
        let started = false;
        const step = dashed ? 1 : maStep;
        for (let i = from; i <= to; i += step) {
          const v = vals[i];
          if (v === null) { started = false; continue; }
          const x = idxToX(i);
          const y = priceToY(v);
          if (!started) { ctx.moveTo(x, y); started = true; }
          else ctx.lineTo(x, y);
        }
        if (step > 1 && vals[to] !== null) {
          const x = idxToX(to), y = priceToY(vals[to]);
          if (started) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.stroke();
        if (dashed) ctx.restore();
      };
      for (const ma of MAS) {
        if (!ma.enabled || !ma.values.length) continue;
        ctx.strokeStyle = ma.color;
        strokeMaRange(ma.values, i0, realEnd, false);
        if (i1 >= REAL_N) strokeMaRange(ma.values, Math.max(i0, REAL_N - 1), i1, true);
      }

      if (maCrosses.length) {
        let loC = 0, hiC = maCrosses.length;
        while (loC < hiC) {
          const mid = (loC + hiC) >> 1;
          if (maCrosses[mid].idx < i0) loC = mid + 1; else hiC = mid;
        }
        const realCrossItems = [], estCrossItems = [], curCrossItems = [];
        for (let k = loC; k < maCrosses.length; k++) {
          const c = maCrosses[k];
          if (c.idx > i1) break;
          const mFast = MAS[c.fast];
          const mSlow = MAS[c.slow];
          if (!mFast.enabled || !mSlow.enabled) continue;
          const i = c.idx;
          const f0 = mFast.values[i - 1], f1 = mFast.values[i];
          const s0 = mSlow.values[i - 1], s1 = mSlow.values[i];
          if (f0 === null || f1 === null || s0 === null || s1 === null) continue;
          const yf0 = priceToY(f0), yf1 = priceToY(f1);
          const ys0 = priceToY(s0), ys1 = priceToY(s1);
          const dy0 = yf0 - ys0, dy1 = yf1 - ys1;
          const t = dy0 === 0 ? 0 : dy1 === dy0 ? 1 : Math.max(0, Math.min(1, -dy0 / (dy1 - dy0)));
          const cx = Math.floor(idxToX(i)) + 0.5;
          const cy = yf0 + t * (yf1 - yf0);
          if (cx < -10 || cx > L.plotW + 10 || cy < L.priceTop - 10 || cy > L.priceBottom + 10) continue;
          const dp0 = f0 - s0, dp1 = f1 - s1;
          const tp = dp0 === 0 ? 0 : dp1 === dp0 ? 1 : Math.max(0, Math.min(1, -dp0 / (dp1 - dp0)));
          const price = f0 + tp * (f1 - f0);
          const item = { c, cx, cy, price };
          visibleCrosses.push(item);
          if (i === curCrossIdx) curCrossItems.push(item);
          else if (i >= REAL_N) estCrossItems.push(item);
          else realCrossItems.push(item);
        }
        drawBatchedCrosses(ctx, realCrossItems, crossR, crossHalo, crossStroke, crossAlpha);
        drawBatchedCrosses(ctx, estCrossItems, crossR, crossHalo, crossStroke, crossAlpha * 0.65);
        for (const item of curCrossItems) {
          drawCrossXOn(ctx, item.cx, item.cy, crossCurR, crossCurHalo, crossCurStroke, item.c.bull, 1, true);
        }
      }
    }

    // Strategy buy/sell/exit/dip-watch markers (1D only; hover highlight on overlay canvas)
    if (timeframe === "1D" && !replayBlind && strategySignals.length) {
      const gap = sR + 5;
      for (let k = 0; k < strategySignals.length; k++) {
        const s = strategySignals[k];
        if (s.idx > i1) break;
        if (s.idx < i0) continue;
        const bar = DATA[s.idx];
        const o = bar[1], h = bar[2], l = bar[3], c = bar[4];
        const bodyLo = Math.min(o, c), bodyHi = Math.max(o, c);
        const effLo = l < bodyLo * 0.2 ? bodyLo : l;
        const effHi = h > bodyHi * 5.0 ? bodyHi : h;
        const cx = Math.floor(idxToX(s.idx)) + 0.5;
        if (cx < -10 || cx > L.plotW + 10) continue;
        const isUp = s.kind === "long" || s.kind === "dip";
        const anchorY = isUp ? priceToY(effLo) : priceToY(effHi);
        if (anchorY < L.priceTop - 24 || anchorY > L.priceBottom + 24) continue;
        const cy = isUp
          ? Math.min(L.priceBottom - sR - 3, anchorY + gap)
          : Math.max(L.priceTop + sR + 22, anchorY - gap);
        const item = { s, cx, cy, isUp };
        visibleSigs.push(item);
        drawTriOn(ctx, cx, cy, sR, isUp, s.kind, s.live ? 0.65 : 0.95);
      }
    }

    // Compare overlay curves (hover dot rendered on overlay canvas)
    for (const ac of alignedCompares) {
      ctx.save();
      ctx.strokeStyle = ac.cmp.color;
      ctx.lineWidth = ac === axisCompare ? 1.85 : 1.5;
      ctx.beginPath();
      let started = false;
      if (ac.dual) {
        for (let k = 0; k < ac.rawPts.length; k++) {
          const v = ac.rawPts[k];
          if (v === null) { started = false; continue; }
          const x = idxToX(ac.i0 + k), y = ac.toY(v);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
      } else {
        for (let k = 0; k < ac.pts.length; k++) {
          const r = ac.pts[k];
          if (r === null) { started = false; continue; }
          const x = idxToX(ac.i0 + k), y = priceToY(pctBase * r);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Latest close reference line (when within vertical bounds)
    if (showLastBadge) {
      const ly = Math.floor(lastY) + 0.5;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = lastUp ? COLORS.upLine : COLORS.downLine;
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(L.plotW, ly);
      ctx.stroke();
      ctx.restore();
    }

    // Elliott wave guide line, draggable interior turning-point handles & pivot labels
    pwGeom = i1 >= REAL_N ? getProjWavePivotGeom(lastDrawCtx) : null;
    if (pwGeom && pwGeom.pts.length) {
      const visPts = pwGeom.pts.filter((pt) => pt.inData);
      if (visPts.length) {
        const isInteracting = dragMode === "proj_pivot" || (!isDragging && hoverProjPivotIdx >= 0);
        const activePi = dragMode === "proj_pivot" && dragProjPivot
          ? dragProjPivot.pi
          : (!isDragging ? hoverProjPivotIdx : -1);
        ctx.save();
        if (isInteracting || (chartType !== "line" && chartType !== "area" && chartType !== "baseline" && barW >= 1.2)) {
          ctx.strokeStyle = "#0284c7";
          ctx.globalAlpha = isInteracting ? 0.62 : 0.38;
          ctx.lineWidth = isInteracting ? 1.25 : 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(idxToX(REAL_N - 1), priceToY(pwGeom.basePrice));
          for (const pt of visPts) ctx.lineTo(pt.x, pt.y);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        for (const pt of visPts) {
          if (pt.idx < i0 || pt.idx > i1 || pt.x < -8 || pt.x > L.plotW + 8) continue;
          const isAct = pt.pi === activePi;
          if (pt.adjustable) {
            if (isAct) {
              ctx.globalAlpha = 1;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
              ctx.fillStyle = "rgba(2, 132, 199, 0.22)";
              ctx.fill();
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 5.2, 0, Math.PI * 2);
              ctx.fillStyle = "#0284c7";
              ctx.fill();
              ctx.lineWidth = 1.8;
              ctx.strokeStyle = "#ffffff";
              ctx.stroke();
            } else if (barW >= 1.4) {
              ctx.globalAlpha = 0.92;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 4.2, 0, Math.PI * 2);
              ctx.fillStyle = COLORS.bg;
              ctx.fill();
              ctx.lineWidth = 1.75;
              ctx.strokeStyle = "#0284c7";
              ctx.stroke();
            }
          } else if (barW >= 1.4) {
            // Fixed end pivot (non-draggable anchor)
            ctx.globalAlpha = 0.65;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 2.6, 0, Math.PI * 2);
            ctx.fillStyle = "#0284c7";
            ctx.fill();
          }
        }
        if (barW >= 2.0 || activePi >= 0) {
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          let lastLblX = -Infinity;
          for (const pt of visPts) {
            if (pt.idx < i0 || pt.idx > i1) continue;
            const isAct = pt.pi === activePi;
            if (pt.x < 8 || pt.x > L.plotW - 8) continue;
            if (!isAct && (barW < 2.0 || pt.x - lastLblX < 11)) continue;
            ctx.globalAlpha = isAct ? 1 : 0.92;
            ctx.font = isAct ? `700 11.5px ${COLORS.mono}` : `600 10.5px ${COLORS.mono}`;
            ctx.lineWidth = 3.2;
            ctx.strokeStyle = COLORS.bg;
            ctx.strokeText(pt.label, pt.x, pt.lblY);
            ctx.fillStyle = isAct ? "#0284c7" : "#0369a1";
            ctx.fillText(pt.label, pt.x, pt.lblY);
            if (!isAct) lastLblX = pt.x;
          }
        }
        ctx.restore();
      }
    }
    ctx.restore();

    if (_drawAlerts && !replayBlind) _drawAlerts(L, priceToY);
    if (_drawPaperOverlay && replayActive && !replayLoading) _drawPaperOverlay(L, idxToX, priceToY, i0, i1);
    if (_drawUnderCross) _drawUnderCross(L, priceToY, idxToX);

    if (showLastBadge) {
      ctx.font = compactAxis ? `600 9.5px ${COLORS.mono}` : `11px ${COLORS.mono}`;
      ctx.textAlign = "center";
      const pillH = compactAxis ? 17 : 18;
      const pillY = Math.max(L.priceTop, Math.min(L.priceBottom - pillH, lastY - pillH / 2));
      const badgeTxt = isPct ? fmtPctTick((last[4] / pctBase - 1) * 100) : fmtCompactAxisLbl(fmtPriceFull(last[4]));
      drawPill(
        L.axisX + (compactAxis ? 1 : 2),
        pillY,
        RIGHT_AXIS_W - (compactAxis ? 2 : 4),
        pillH,
        badgeTxt,
        lastUp ? COLORS.up : COLORS.down,
        "#ffffff"
      );
    }

    // Compare axis ticks & latest pills
    if (dualCompareMode && L.cmpAxisW > 0 && axisCompare) {
      const ac = axisCompare;
      const cSpan = ac.bounds.hi - ac.bounds.lo;
      const cTicks = ac.useLog
        ? niceLogTicks(ac.bounds.lo, ac.bounds.hi, L.priceH)
        : (ac.cmp.sym.kind === "fng" && ac.bounds.lo <= 0.1 && ac.bounds.hi >= 99.9)
          ? [0, 25, 50, 75, 100]
          : niceLinearTicks(ac.bounds.lo, ac.bounds.hi, Math.floor(L.priceH / 56));
      const cLastY = ac.lastVal !== null ? ac.toY(ac.lastVal) : NaN;
      const showCmpLast = Number.isFinite(cLastY) && cLastY >= L.priceTop && cLastY <= L.priceBottom;

      // Subtle axis header showing which overlay owns this scale
      ctx.save();
      ctx.font = `600 9.5px ${COLORS.mono}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = ac.cmp.color;
      let hdrLbl = ac.cmp.sym.label;
      while (hdrLbl.length > 3 && ctx.measureText(hdrLbl).width > L.cmpAxisW - 8) hdrLbl = hdrLbl.slice(0, -1);
      ctx.fillText(hdrLbl, L.cmpAxisX + L.cmpAxisW / 2, L.priceTop + 6);

      ctx.font = compactAxis ? `9px ${COLORS.mono}` : `10.5px ${COLORS.mono}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = 0.88;
      for (const t of cTicks) {
        const y = ac.toY(t);
        if (y < L.priceTop + 17 || y > L.priceBottom - 4) continue;
        if (showCmpLast && Math.abs(y - cLastY) < 15) continue;
        ctx.fillText(fmtCompactAxisLbl(fmtSymAxis(ac.cmp.sym, t, cSpan)), width - (compactAxis ? 3 : 7), Math.floor(y) + 0.5, Math.max(18, L.cmpAxisW - 5));
      }
      ctx.restore();

      if (showCmpLast) {
        ctx.font = compactAxis ? `600 9px ${COLORS.mono}` : `10.5px ${COLORS.mono}`;
        ctx.textAlign = "center";
        const py = Math.max(L.priceTop + 14, Math.min(L.priceBottom - 18, cLastY - 9));
        drawPill(L.cmpAxisX + 1, py, L.cmpAxisW - 2, 18, fmtCompactAxisLbl(fmtSymFull(ac.cmp.sym, ac.lastVal)), ac.cmp.color, "#ffffff");
      }
    } else if (!dualCompareMode) {
      // Shared % mode right-axis pills
      for (const ac of alignedCompares) {
        if (ac.lastRatio === null) continue;
        const cy = priceToY(pctBase * ac.lastRatio);
        if (cy < L.priceTop || cy > L.priceBottom) continue;
        ctx.font = `10.5px ${COLORS.mono}`;
        ctx.textAlign = "center";
        const py = Math.max(L.priceTop, Math.min(L.priceBottom - 16, cy - 8));
        drawPill(L.axisX + 2, py, RIGHT_AXIS_W - 4, 16, fmtPctTick((ac.lastRatio - 1) * 100), ac.cmp.color, "#ffffff");
      }
    }
    } else {
      // Price pane hidden (sub-pane maximized): still render cross-pane vertical line drawings
      if (_drawUnderCross) _drawUnderCross(L, priceToY, idxToX);
    } // end if (hasPrice)

    // MACD (12, 26, 9) pane (batched histogram & crosses; inline legend on overlay canvas)
    let macdState = null;
    const visibleMc = [];
    if (L.macdH > 0 && !L.macdMin) {
      const legendH = 18;
      const mPlotTop = L.macdTop + legendH;
      const mPlotH = Math.max(20, L.macdBottom - mPlotTop);
      const vis0 = Math.max(0, Math.floor(viewStart));
      const vis1 = Math.min(N - 1, Math.ceil(viewEnd) - 1);

      let mLo = 0;
      let mHi = 0;
      let hasMacd = false;
      for (let i = vis0; i <= vis1; i++) {
        const mv = macd.line[i];
        const sv = macd.signal[i];
        const hv = macd.hist[i];
        if (mv !== null) { if (mv < mLo) mLo = mv; if (mv > mHi) mHi = mv; hasMacd = true; }
        if (sv !== null) { if (sv < mLo) mLo = sv; if (sv > mHi) mHi = sv; hasMacd = true; }
        if (hv !== null) { if (hv < mLo) mLo = hv; if (hv > mHi) mHi = hv; hasMacd = true; }
      }

      if (!hasMacd) {
        ctx.font = `11.5px ${COLORS.mono}`;
        ctx.fillStyle = COLORS.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const msg =
          N < MACD_SLOW
            ? `Needs ${MACD_SLOW} candles for MACD (${MACD_FAST}, ${MACD_SLOW}, ${MACD_SIGNAL}) \u2014 ${N} available`
            : `MACD starts at candle ${MACD_SLOW} (pan right)`;
        ctx.fillText(msg, L.plotW / 2, mPlotTop + mPlotH / 2);
      } else {
        const rawSpan = mHi - mLo || Math.abs(mHi) || 1;
        const pad = rawSpan * 0.12;
        mLo -= pad;
        mHi += pad;
        const mSpan = mHi - mLo;
        const macdToY = (v) => L.macdBottom - ((v - mLo) / mSpan) * mPlotH;
        const yToMacd = (y) => mLo + ((L.macdBottom - y) / mPlotH) * mSpan;
        macdState = { mPlotTop, mPlotH, mSpan, macdToY, yToMacd };
        panes.macd = { id: "macd", top: L.macdTop, bottom: L.macdBottom, h: L.macdH, plotTop: mPlotTop, toY: macdToY, fromY: yToMacd };

        // Horizontal grid & right-axis ticks
        const mTicks = niceLinearTicks(mLo, mHi, Math.max(3, Math.floor(mPlotH / 28)));
        ctx.font = `11px ${COLORS.mono}`;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 1;
        let lastTY = Infinity;
        for (const t of mTicks) {
          const y = macdToY(t);
          if (y < mPlotTop + 2 || y > L.macdBottom - 2) continue;
          const py = Math.floor(y) + 0.5;
          ctx.strokeStyle = Math.abs(t) < 1e-14 ? COLORS.zero : COLORS.grid;
          ctx.beginPath();
          ctx.moveTo(0, py);
          ctx.lineTo(L.plotW, py);
          ctx.stroke();
          if (lastTY - py >= 16) {
            ctx.font = axisFont;
            ctx.fillStyle = COLORS.muted;
            ctx.fillText(fmtMacd(t, mSpan), primaryAxisRight, py, axisLabelMaxW);
            lastTY = py;
          }
        }

        // Emphasize zero line even if not emitted as a tick
        const zeroY = macdToY(0);
        if (zeroY >= mPlotTop && zeroY <= L.macdBottom) {
          const zy = Math.floor(zeroY) + 0.5;
          ctx.strokeStyle = COLORS.zero;
          ctx.beginPath();
          ctx.moveTo(0, zy);
          ctx.lineTo(L.plotW, zy);
          ctx.stroke();
        }

        if (_drawBehindPaneNotes) _drawBehindPaneNotes(lastDrawCtx, "macd");

        // Clipped histogram + MACD & signal lines
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, mPlotTop, L.plotW, mPlotH);
        ctx.clip();

        // Batched MACD histogram (4 color buckets instead of 1,000+ fillStyle switches)
        if (barW >= 1.2) {
          const hw = Math.max(1, Math.min(56, Math.floor(barW * 0.72)));
          const halfHw = hw * 0.5;
          const colors = [COLORS.up, COLORS.upSoft, COLORS.down, COLORS.downSoft];
          const drawHistRange = (from, to, alpha) => {
            if (from > to) return;
            ctx.globalAlpha = alpha;
            const buckets = [[], [], [], []];
            for (let i = from; i <= to; i++) {
              const hv = macd.hist[i];
              if (hv === null) continue;
              const prevH = i > 0 && macd.hist[i - 1] !== null ? macd.hist[i - 1] : hv;
              const bIdx = hv >= 0 ? (hv >= prevH ? 0 : 1) : (hv <= prevH ? 2 : 3);
              const y = macdToY(hv);
              buckets[bIdx].push(Math.floor(idxToX(i) - halfHw), Math.min(zeroY, y), Math.max(1, Math.abs(y - zeroY)));
            }
            for (let b = 0; b < 4; b++) {
              const arr = buckets[b];
              if (!arr.length) continue;
              ctx.fillStyle = colors[b];
              ctx.beginPath();
              for (let k = 0; k < arr.length; k += 3) ctx.rect(arr[k], arr[k + 1], hw, arr[k + 2]);
              ctx.fill();
            }
          };
          drawHistRange(i0, realEnd, 1);
          if (i1 >= REAL_N) drawHistRange(Math.max(i0, REAL_N), i1, 0.42);
          ctx.globalAlpha = 1;
        } else {
          const colors = [COLORS.up, COLORS.upSoft, COLORS.down, COLORS.downSoft];
          const buckets = [[], [], [], []];
          let curPx = null, bVal = 0, bHas = false, prevBucket = null;
          const flushHist = () => {
            if (curPx === null || !bHas) return;
            const ref = prevBucket === null ? bVal : prevBucket;
            const bIdx = bVal >= 0 ? (bVal >= ref ? 0 : 1) : (bVal <= ref ? 2 : 3);
            const y = macdToY(bVal);
            buckets[bIdx].push(curPx, Math.min(zeroY, y), Math.max(1, Math.abs(y - zeroY)));
            prevBucket = bVal;
          };
          for (let i = i0; i <= i1; i++) {
            const px = Math.floor(idxToX(i));
            const hv = macd.hist[i];
            if (px !== curPx) {
              flushHist();
              curPx = px; bHas = hv !== null; bVal = hv !== null ? hv : 0;
            } else if (hv !== null && (!bHas || Math.abs(hv) > Math.abs(bVal))) {
              bHas = true; bVal = hv;
            }
          }
          flushHist();
          for (let b = 0; b < 4; b++) {
            const arr = buckets[b];
            if (!arr.length) continue;
            ctx.fillStyle = colors[b];
            ctx.beginPath();
            for (let k = 0; k < arr.length; k += 3) ctx.rect(arr[k], arr[k + 1], 1, arr[k + 2]);
            ctx.fill();
          }
        }

        const drawSeries = (arr, color) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.lineJoin = "round";
          const strokeRange = (from, to, dashed) => {
            if (from > to) return;
            if (dashed) {
              ctx.save();
              ctx.setLineDash([3, 2.5]);
            }
            ctx.beginPath();
            let started = false;
            const step = (!dashed && barW < 0.5) ? Math.max(1, Math.floor(0.5 / barW)) : 1;
            for (let i = from; i <= to; i += step) {
              const v = arr[i];
              if (v === null) { started = false; continue; }
              const x = idxToX(i);
              const y = macdToY(v);
              if (!started) { ctx.moveTo(x, y); started = true; }
              else ctx.lineTo(x, y);
            }
            if (step > 1 && arr[to] !== null) {
              const x = idxToX(to), y = macdToY(arr[to]);
              if (started) ctx.lineTo(x, y); else ctx.moveTo(x, y);
            }
            ctx.stroke();
            if (dashed) ctx.restore();
          };
          strokeRange(i0, realEnd, false);
          if (i1 >= REAL_N) strokeRange(Math.max(i0, REAL_N - 1), i1, true);
        };
        drawSeries(macd.line, COLORS.macd);
        drawSeries(macd.signal, COLORS.signal);

        if (macdCrosses.length) {
          let loM = 0, hiM = macdCrosses.length;
          while (loM < hiM) {
            const mid = (loM + hiM) >> 1;
            if (macdCrosses[mid].idx < i0) loM = mid + 1; else hiM = mid;
          }
          const realMcItems = [], estMcItems = [], curMcItems = [];
          for (let k = loM; k < macdCrosses.length; k++) {
            const c = macdCrosses[k];
            if (c.idx > i1) break;
            const i = c.idx;
            const va = c.pair === 2 ? macd.signal : macd.line;
            const vb = c.pair === 0 ? macd.signal : null;
            const f0 = va[i - 1], f1 = va[i];
            const s0 = vb ? vb[i - 1] : 0, s1 = vb ? vb[i] : 0;
            if (f0 === null || f1 === null || s0 === null || s1 === null) continue;
            const yf0 = macdToY(f0), yf1 = macdToY(f1);
            const ys0 = vb ? macdToY(s0) : zeroY, ys1 = vb ? macdToY(s1) : zeroY;
            const dy0 = yf0 - ys0, dy1 = yf1 - ys1;
            const t = dy0 === 0 ? 0 : dy1 === dy0 ? 1 : Math.max(0, Math.min(1, -dy0 / (dy1 - dy0)));
            const cx = Math.floor(idxToX(i)) + 0.5;
            const cy = yf0 + t * (yf1 - yf0);
            if (cx < -10 || cx > L.plotW + 10 || cy < mPlotTop - 10 || cy > L.macdBottom + 10) continue;
            const val = vb ? f0 + t * (f1 - f0) : 0;
            const item = { c, cx, cy, val };
            visibleMc.push(item);
            if (i === curCrossIdx) curMcItems.push(item);
            else if (i >= REAL_N) estMcItems.push(item);
            else realMcItems.push(item);
          }
          drawBatchedCrosses(ctx, realMcItems, crossR, crossHalo, crossStroke, crossAlpha);
          drawBatchedCrosses(ctx, estMcItems, crossR, crossHalo, crossStroke, crossAlpha * 0.65);
          for (const item of curMcItems) {
            drawCrossXOn(ctx, item.cx, item.cy, crossCurR, crossCurHalo, crossCurStroke, item.c.bull, 1, true);
          }
        }
        ctx.restore();
      }
    }

    // Extra oscillator sub-panes: RSI (14), Stochastic (14, 3, 3), ATR (14) (legends rendered on overlay canvas)
    let rsiState = null, stochState = null, atrState = null;
    const drawOscPane = (paneId, top, h, bottom, lo, hi, ticks, bands, seriesList, fmtFn) => {
      const legH = 16;
      const pTop = top + legH;
      const pH = Math.max(16, bottom - pTop);
      const sp = hi - lo || 1;
      const toY = (v) => bottom - ((v - lo) / sp) * pH;
      const fromY = (y) => lo + ((bottom - y) / pH) * sp;
      panes[paneId] = { id: paneId, top, bottom, h, plotTop: pTop, toY, fromY };
      if (bands) {
        const yHi = toY(bands[1]), yLo = toY(bands[0]);
        ctx.fillStyle = "rgba(2, 132, 199, 0.05)";
        ctx.fillRect(0, yHi, L.plotW, yLo - yHi);
      }
      ctx.font = `10.5px ${COLORS.mono}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const t of ticks) {
        const y = toY(t);
        if (y < pTop + 1 || y > bottom - 1) continue;
        const py = Math.floor(y) + 0.5;
        ctx.save();
        ctx.strokeStyle = bands && (t === bands[0] || t === bands[1]) ? "#cbd5e1" : COLORS.grid;
        if (bands && (t === bands[0] || t === bands[1] || t === 50)) ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(L.plotW, py); ctx.stroke();
        ctx.restore();
        ctx.font = axisFont;
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(fmtFn(t), primaryAxisRight, py, axisLabelMaxW);
      }
      if (_drawBehindPaneNotes) _drawBehindPaneNotes(lastDrawCtx, paneId);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, pTop, L.plotW, pH); ctx.clip();
      for (const ser of seriesList) {
        ctx.strokeStyle = ser.color;
        ctx.lineWidth = ser.lw || 1.35;
        ctx.beginPath();
        let started = false;
        const lim = ser.includeEst ? i1 : realEnd;
        for (let i = i0; i <= lim; i++) {
          const v = ser.arr[i];
          if (v === null || v === undefined) { started = false; continue; }
          const x = idxToX(i), y = toY(v);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
      return { top: pTop, bottom, toY, fromY, fmtFn };
    };

    if (L.rsiH > 0) {
      rsiState = drawOscPane(
        "rsi", L.rsiTop, L.rsiH, L.rsiBottom, 0, 100, [30, 50, 70], [30, 70],
        [{ arr: rsiData, color: "#0284c7", includeEst: true }],
        (t) => String(Math.round(t))
      );
    }
    if (L.stochH > 0) {
      stochState = drawOscPane(
        "stoch", L.stochTop, L.stochH, L.stochBottom, 0, 100, [20, 50, 80], [20, 80],
        [{ arr: stochData.k, color: "#0284c7" }, { arr: stochData.d, color: "#d97706" }],
        (t) => String(Math.round(t))
      );
    }
    if (L.atrH > 0) {
      let aLo = Infinity, aHi = -Infinity;
      for (let i = vis0; i <= vis1; i++) {
        const v = atrData[i];
        if (v !== null && v !== undefined) { if (v < aLo) aLo = v; if (v > aHi) aHi = v; }
      }
      if (!isFinite(aLo)) { aLo = 0; aHi = 1; }
      const pad = (aHi - aLo || aHi || 1) * 0.12;
      aLo = Math.max(0, aLo - pad); aHi += pad;
      const aSpan = aHi - aLo;
      atrState = drawOscPane(
        "atr", L.atrTop, L.atrH, L.atrBottom, aLo, aHi, niceLinearTicks(aLo, aHi, 3), null,
        [{ arr: atrData, color: "#0d9488" }],
        (t) => fmtMacd(t, aSpan)
      );
    }

    if (L.rsiH > 0 && rsiState) {
      panes.rsi = { id: "rsi", top: L.rsiTop, bottom: L.rsiBottom, h: L.rsiH, plotTop: rsiState.top, toY: rsiState.toY, fromY: rsiState.fromY };
    }
    if (L.stochH > 0 && stochState) {
      panes.stoch = { id: "stoch", top: L.stochTop, bottom: L.stochBottom, h: L.stochH, plotTop: stochState.top, toY: stochState.toY, fromY: stochState.fromY };
    }
    if (L.atrH > 0 && atrState) {
      panes.atr = { id: "atr", top: L.atrTop, bottom: L.atrBottom, h: L.atrH, plotTop: atrState.top, toY: atrState.toY, fromY: atrState.fromY };
    }

    if (typeof drawSelectedCandleHighlight === "function") drawSelectedCandleHighlight(lastDrawCtx, i0, i1);
    if (typeof drawActiveTradeReview === "function") drawActiveTradeReview(lastDrawCtx, i0, i1);
    drawAnomMarkers(lastDrawCtx, i0, i1, showVol, volPlotTop, volToY);
    if (anomPillEl && !anomPillEl.hidden) {
      const nextR = `${Math.max(88, Math.round(width - L.plotW + 8))}px`;
      if (nextR !== lastAnomPillRight) { lastAnomPillRight = nextR; anomPillEl.style.right = nextR; }
    }
    if (_drawNotes) _drawNotes(lastDrawCtx);
    if (typeof syncCandlePopOnDraw === "function") syncCandlePopOnDraw(lastDrawCtx);

    // Subtle hint update (guarded so textContent is only written on change)
    const hintParts = [
      "Shift+drag measure",
      "Right-click menu",
      "Double-click to reset",
      "/ symbol",
      "L log",
      "M MACD",
    ];
    if (bounds.hasClippedOutlier) hintParts.push("Extreme outlier wick clipped");
    if (!replayLoading && !replayBlind) {
      const { err: loadErr, prog: loadProg } = activeLoadState();
      if (loadProg) hintParts.push(loadProg);
      else if (loadErr) hintParts.push(loadErr);
    }
    const nextHint = hintParts.map((p) => t(p)).join(" \u00b7 ");
    if (nextHint !== lastHintText) { lastHintText = nextHint; hintEl.textContent = nextHint; }

    lastBaseSnap = {
      L, i0, i1, barW, realEnd, pctBase, isPct, priceSpan, fmtPctTick,
      priceToY, yToPrice, idxToX, showVol, volPlotTop, volPlotH, maxVol,
      alignedCompares, dualCompareMode, axisCompare, macdState, rsiState, stochState, atrState,
      visibleCrosses, visibleMc, visibleSigs, pwGeom,
      crossR, crossHalo, crossStroke, crossCurR, crossCurHalo, crossCurStroke, curCrossIdx, sR,
    };
  }

  function drawOverlay(snap) {
    if (!snap || N === 0) return;
    const oc = octx || ctx;
    if (oc !== ctx) oc.clearRect(0, 0, width, height);

    const {
      L, pctBase, isPct, priceSpan, fmtPctTick,
      priceToY, yToPrice, idxToX, showVol, volPlotTop, volPlotH, maxVol,
      alignedCompares, dualCompareMode, axisCompare, macdState, rsiState, stochState, atrState,
      visibleCrosses, visibleMc, visibleSigs, pwGeom,
      crossR, crossHalo, crossStroke, crossCurR, crossCurHalo, crossCurStroke, curCrossIdx, sR,
    } = snap;

    const lIdx = hoverIdx !== null ? Math.min(N - 1, hoverIdx) : REAL_N - 1;

    // 1. Dynamic inline pane legends (Vol, MACD, RSI, Stoch, ATR) on overlay canvas
    oc.font = `11px ${COLORS.mono}`;
    oc.textAlign = "left";
    oc.textBaseline = "middle";
    const paneCtrlReserveW = (typeof isAndroidApp === "function" && isAndroidApp()) ? 68 : 58;
    if (L.volH > 0) {
      const isEst = lIdx >= REAL_N;
      const lBar = DATA[lIdx];
      const vVal = lBar[5], vUp = lBar[4] >= lBar[1], vm = volMa[lIdx];
      const volHasData = hasVolume();
      const vy = L.volMin ? Math.round(L.volTop + L.volH / 2) + 0.5 : L.volTop + 9.5;
      let vx = 12;
      oc.save();
      oc.beginPath();
      oc.rect(0, L.volTop - 2, Math.max(20, L.plotW - paneCtrlReserveW), L.volH + 4);
      oc.clip();
      const putV = (text, color) => { oc.fillStyle = color; oc.fillText(text, vx, vy); vx += oc.measureText(text).width; };
      putV("Vol ", COLORS.muted);
      putV(isEst || !volHasData ? "\u2014" : fmtVol(vVal, true), isEst || !volHasData ? COLORS.muted : vUp ? COLORS.up : COLORS.down);
      const vAnom = !isEst && volHasData ? activeAnomMap.get(lIdx) : null;
      if (vAnom && vAnom.hasVol) {
        putV(vAnom.allFixed ? " [fixed]" : " [raw anomaly]", vAnom.allFixed ? "#0284c7" : "#d97706");
      }
      putV(`   MA(${VOL_MA_PERIOD}) `, COLORS.muted);
      putV(isEst || !volHasData || vm === null || vm === undefined ? "\u2014" : fmtVol(vm, false), isEst || !volHasData || vm === null || vm === undefined ? COLORS.muted : COLORS.volMa);
      oc.restore();
    }
    if (L.macdH > 0) {
      const mv = macd.line[lIdx], sv = macd.signal[lIdx], hv = macd.hist[lIdx];
      const ly = L.macdMin ? Math.round(L.macdTop + L.macdH / 2) + 0.5 : L.macdTop + 9.5;
      let lx = 12;
      oc.save();
      oc.beginPath();
      oc.rect(0, L.macdTop - 2, Math.max(20, L.plotW - paneCtrlReserveW), L.macdH + 4);
      oc.clip();
      const putM = (text, color) => { oc.fillStyle = color; oc.fillText(text, lx, ly); lx += oc.measureText(text).width; };
      const mRef = Math.max(Math.abs(mv || 0), Math.abs(sv || 0), Math.abs(hv || 0));
      putM(`MACD (${MACD_FAST}, ${MACD_SLOW}, ${MACD_SIGNAL})`, COLORS.muted);
      putM("   MACD ", COLORS.muted); putM(fmtMacd(mv, 0, mRef), COLORS.macd);
      putM("   Signal ", COLORS.muted); putM(fmtMacd(sv, 0, mRef), COLORS.signal);
      putM("   Hist ", COLORS.muted); putM(fmtMacd(hv, 0, mRef), hv === null ? COLORS.muted : hv >= 0 ? COLORS.up : COLORS.down);
      if (lIdx >= REAL_N) putM("   (Est.)", COLORS.muted);
      if (N >= MACD_SLOW && N < MACD_SLOW + MACD_SIGNAL - 1) putM(`   \u00b7 Signal starts at ${MACD_SLOW + MACD_SIGNAL - 1} bars`, COLORS.muted);
      oc.restore();
    }
    if (L.rsiH > 0) {
      let lx = 12; const ly = L.rsiTop + 8.5;
      const put = (t, c) => { oc.fillStyle = c; oc.fillText(t, lx, ly); lx += oc.measureText(t).width; };
      const v = rsiData[lIdx];
      put("RSI (14)  ", COLORS.muted);
      put(v === null || v === undefined ? "\u2014" : v.toFixed(2), "#0284c7");
    }
    if (L.stochH > 0) {
      let lx = 12; const ly = L.stochTop + 8.5;
      const put = (t, c) => { oc.fillStyle = c; oc.fillText(t, lx, ly); lx += oc.measureText(t).width; };
      const ci = Math.min(lIdx, REAL_N - 1);
      const kv = stochData.k[ci], dv = stochData.d[ci];
      put("Stoch (14, 3, 3)  %K ", COLORS.muted);
      put(kv === null || kv === undefined ? "\u2014" : kv.toFixed(2), "#0284c7");
      put("  %D ", COLORS.muted);
      put(dv === null || dv === undefined ? "\u2014" : dv.toFixed(2), "#d97706");
    }
    if (L.atrH > 0) {
      let lx = 12; const ly = L.atrTop + 8.5;
      const put = (t, c) => { oc.fillStyle = c; oc.fillText(t, lx, ly); lx += oc.measureText(t).width; };
      const v = atrData[Math.min(lIdx, REAL_N - 1)];
      put("ATR (14)  ", COLORS.muted);
      put(v === null || v === undefined ? "\u2014" : fmtMacd(v, 0, v), "#0d9488");
    }

    // 2. Compare hover dots & header pill values (shows '—' on hover before compare symbol starts)
    if (alignedCompares.length > 0) {
      const isHovering = hoverIdx !== null && !isDragging;
      const cIdx = isHovering ? Math.min(hoverIdx, REAL_N - 1) : REAL_N - 1;
      for (const ac of alignedCompares) {
        const ki = cIdx - ac.i0;
        const inRange = ki >= 0 && ki < (ac.dual ? ac.rawPts.length : ac.pts.length);
        const rawV = inRange ? (ac.dual ? ac.rawPts[ki] : ac.pts[ki]) : null;
        if (L.priceH > 0 && isHovering && hoverIdx < REAL_N && rawV !== null && rawV !== undefined) {
          const hx = idxToX(hoverIdx);
          const hy = ac.dual ? ac.toY(rawV) : priceToY(pctBase * rawV);
          if (hx >= 0 && hx <= L.plotW && hy >= L.priceTop && hy <= L.priceBottom) {
            oc.beginPath();
            oc.arc(hx, hy, 3.2, 0, Math.PI * 2);
            oc.fillStyle = ac.cmp.color;
            oc.fill();
            oc.lineWidth = 1.4;
            oc.strokeStyle = COLORS.bg;
            oc.stroke();
          }
        }
        const sp = cmpValSpans.get(ac.cmp.sym.id);
        if (sp) {
          let txt = "\u2014";
          const val = isHovering ? rawV : (rawV !== null ? rawV : (ac.dual ? ac.lastVal : ac.lastRatio));
          if (val !== null && val !== undefined && Number.isFinite(val)) {
            txt = ac.dual ? fmtSymFull(ac.cmp.sym, val) : fmtPctTick((val - 1) * 100);
          }
          if (sp.textContent !== txt) sp.textContent = txt;
        }
      }
    }

    // 3. Hovered anomaly badge halo
    if (hoverAnomHit && typeof drawAnomBadgeOn === "function") {
      const fixed = hoverAnomHit.info ? Boolean(hoverAnomHit.info.allFixed) : true;
      drawAnomBadgeOn(oc, hoverAnomHit.x, hoverAnomHit.y, fixed, true);
    }

    // 4. Interactive measure ruler & replay pick guide
    if (_drawMeasure) _drawMeasure(L, priceToY, idxToX, oc);
    if (_drawReplayGuide) _drawReplayGuide(L, idxToX, oc);

    // 5. Hit-test & highlight hovered MA cross / MACD cross / Strategy signal
    const checkHover = !isDragging && mouseX !== null && mouseY !== null;
    let hoveredSignal = null, hoveredCross = null, hoveredMacdCross = null;
    if (checkHover) {
      let bestSigD2 = 13 * 13;
      for (let k = 0; k < visibleSigs.length; k++) {
        const it = visibleSigs[k];
        const dx = mouseX - it.cx, dy = mouseY - it.cy;
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestSigD2) { bestSigD2 = d2; hoveredSignal = it; }
      }
      if (!hoveredSignal) {
        let bestCD2 = 12 * 12;
        for (let k = 0; k < visibleCrosses.length; k++) {
          const it = visibleCrosses[k];
          const dx = mouseX - it.cx, dy = mouseY - it.cy;
          const d2 = dx * dx + dy * dy;
          if (d2 <= bestCD2) { bestCD2 = d2; hoveredCross = it; }
        }
      }
      if (!hoveredSignal && !hoveredCross && macdState) {
        let bestMD2 = 12 * 12;
        for (let k = 0; k < visibleMc.length; k++) {
          const it = visibleMc[k];
          const dx = mouseX - it.cx, dy = mouseY - it.cy;
          const d2 = dx * dx + dy * dy;
          if (d2 <= bestMD2) { bestMD2 = d2; hoveredMacdCross = it; }
        }
      }
    }
    if (hoveredSignal) {
      drawTriOn(oc, hoveredSignal.cx, hoveredSignal.cy, sR + 1.5, hoveredSignal.isUp, hoveredSignal.s.kind, 1);
    } else if (hoveredCross) {
      const isCur = hoveredCross.c.idx === curCrossIdx;
      drawCrossXOn(oc, hoveredCross.cx, hoveredCross.cy, (isCur ? crossCurR : crossR) + 1.4, (isCur ? crossCurHalo : crossHalo) + 1.2, (isCur ? crossCurStroke : crossStroke) + 0.4, hoveredCross.c.bull, 1, isCur);
    } else if (hoveredMacdCross) {
      const isCur = hoveredMacdCross.c.idx === curCrossIdx;
      drawCrossXOn(oc, hoveredMacdCross.cx, hoveredMacdCross.cy, (isCur ? crossCurR : crossR) + 1.4, (isCur ? crossCurHalo : crossHalo) + 1.2, (isCur ? crossCurStroke : crossStroke) + 0.4, hoveredMacdCross.c.bull, 1, isCur);
    }

    // 6. Hovered Elliott wave pivot highlight
    if (pwGeom && !isDragging && hoverProjPivotIdx >= 0) {
      const pt = pwGeom.pts[hoverProjPivotIdx];
      if (pt && pt.inData && pt.adjustable) {
        oc.save();
        oc.beginPath(); oc.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
        oc.fillStyle = "rgba(2, 132, 199, 0.22)"; oc.fill();
        oc.beginPath(); oc.arc(pt.x, pt.y, 5.2, 0, Math.PI * 2);
        oc.fillStyle = "#0284c7"; oc.fill();
        oc.lineWidth = 1.8; oc.strokeStyle = "#ffffff"; oc.stroke();
        oc.restore();
      }
    }

    // 7. Crosshair + axis pills
    if (hoverIdx !== null && mouseX !== null && mouseY !== null && !isDragging) {
      const cx = Math.floor(idxToX(hoverIdx)) + 0.5;
      const inPrice = L.priceH > 0 && mouseY >= L.priceTop && mouseY <= L.priceBottom;
      const inVol = L.volH > 0 && !L.volMin && mouseY >= volPlotTop && mouseY <= L.volBottom;
      const inMacd = macdState !== null && !L.macdMin && mouseY >= macdState.mPlotTop && mouseY <= L.macdBottom;
      const inRsi = rsiState !== null && mouseY >= rsiState.top && mouseY <= rsiState.bottom;
      const inStoch = stochState !== null && mouseY >= stochState.top && mouseY <= stochState.bottom;
      const inAtr = atrState !== null && mouseY >= atrState.top && mouseY <= atrState.bottom;

      oc.save();
      oc.setLineDash([4, 4]);
      oc.strokeStyle = COLORS.cross;
      oc.lineWidth = 1;
      oc.beginPath();
      if (cx >= 0 && cx <= L.plotW) {
        oc.moveTo(cx, L.topY); oc.lineTo(cx, L.axisY);
      }
      if (inPrice || inVol || inMacd || inRsi || inStoch || inAtr) {
        const cy = Math.floor(mouseY) + 0.5;
        oc.moveTo(0, cy); oc.lineTo(L.plotW, cy);
      }
      oc.stroke();
      oc.restore();

      oc.font = `11px ${COLORS.mono}`;
      oc.textAlign = "center";

      if (cx >= 0 && cx <= L.plotW) {
        const pillStr = formatPillLabel(DATA[hoverIdx], timeframe);
        const pw = Math.max(54, Math.ceil(oc.measureText(pillStr).width) + 16);
        const px = Math.max(0, Math.min(L.plotW - pw, cx - pw / 2));
        drawPill(px, L.axisY + 4, pw, 20, pillStr, COLORS.pillBg, COLORS.pillText, oc);
      }

      const drawCursorRightPill = (cy, text, bg, fg, axX = L.axisX, axW = RIGHT_AXIS_W) => {
        oc.save();
        oc.font = `16.5px ${COLORS.mono}`;
        oc.textAlign = "center";
        const ph = 26;
        const pw = Math.max(axW - 4, Math.ceil(oc.measureText(text).width) + 14);
        const px = Math.max(2, axX + axW - 2 - pw);
        const py = Math.max(2, Math.min(L.axisY - ph - 2, cy - ph / 2));
        drawPill(px, py, pw, ph, text, bg, fg, oc);
        oc.restore();
      };

      if (inPrice) {
        const p = yToPrice(mouseY);
        const label = isPct
          ? fmtPctTick((p / pctBase - 1) * 100)
          : replayBlind
            ? fmtPrice(p)
            : (activeSymbol.kind === "fx" || typeof activeSymbol.dec === "number")
              ? fmtPrice(p, Math.max(Math.abs(p), priceSpan))
              : (activeSymbol.kind === "spot" || activeSymbol.kind === "stock" || activeSymbol.kind === "stock_idx" || activeSymbol.kind === "fut") && p >= 1000
                ? currencyPrefix(activeSymbol) + fmtUsd2.format(p)
                : fmtPriceAxis(p, priceSpan);
        drawCursorRightPill(mouseY, label, COLORS.pillBg, COLORS.pillText, L.axisX, RIGHT_AXIS_W);
        if (dualCompareMode && L.cmpAxisW > 0 && axisCompare) {
          const cp = axisCompare.fromY(mouseY);
          const cLbl = fmtSymAxis(axisCompare.cmp.sym, cp, axisCompare.bounds.hi - axisCompare.bounds.lo);
          drawCursorRightPill(mouseY, cLbl, axisCompare.cmp.color, "#ffffff", L.cmpAxisX, L.cmpAxisW);
        }
      } else if (inVol) {
        const v = Math.max(0, ((L.volBottom - mouseY) / volPlotH) * maxVol);
        drawCursorRightPill(mouseY, fmtVolAxis(v), COLORS.pillBg, COLORS.pillText);
      } else if (inMacd) {
        const mv = macdState.yToMacd(mouseY);
        drawCursorRightPill(mouseY, fmtMacd(mv, macdState.mSpan), COLORS.pillBg, COLORS.pillText);
      } else if (inRsi) {
        drawCursorRightPill(mouseY, rsiState.fromY(mouseY).toFixed(2), COLORS.pillBg, COLORS.pillText);
      } else if (inStoch) {
        drawCursorRightPill(mouseY, stochState.fromY(mouseY).toFixed(2), COLORS.pillBg, COLORS.pillText);
      } else if (inAtr) {
        drawCursorRightPill(mouseY, atrState.fmtFn(atrState.fromY(mouseY)), COLORS.pillBg, COLORS.pillText);
      }
    }

    // 8. Live overlay while dragging an Elliott wave turning point
    if (dragMode === "proj_pivot" && dragProjPivot && pwGeom) {
      const activePt = pwGeom.pts[dragProjPivot.pi];
      if (activePt && activePt.inData) {
        const px = Math.floor(activePt.x) + 0.5;
        const py = Math.floor(Math.max(L.priceTop, Math.min(L.priceBottom, activePt.y))) + 0.5;
        oc.save();
        oc.setLineDash([4, 3]);
        oc.strokeStyle = "rgba(2, 132, 199, 0.55)";
        oc.lineWidth = 1;
        oc.beginPath();
        if (px >= 0 && px <= L.plotW) { oc.moveTo(px, L.priceTop); oc.lineTo(px, L.axisY); }
        oc.moveTo(0, py); oc.lineTo(L.plotW, py);
        oc.stroke();
        oc.restore();

        oc.font = `11px ${COLORS.mono}`;
        oc.textAlign = "center";
        if (px >= 0 && px <= L.plotW) {
          const dStr = formatPillLabel(DATA[activePt.idx], timeframe);
          const dW = Math.max(54, Math.ceil(oc.measureText(dStr).width) + 16);
          const dX = Math.max(0, Math.min(L.plotW - dW, px - dW / 2));
          drawPill(dX, L.axisY + 4, dW, 20, dStr, "#0284c7", "#ffffff", oc);
        }
        const pLabel = isPct
          ? fmtPctTick((activePt.price / pctBase - 1) * 100)
          : fmtPrice(activePt.price, Math.max(Math.abs(activePt.price), priceSpan));
        oc.save();
        oc.font = `16.5px ${COLORS.mono}`;
        oc.textAlign = "center";
        const pH = 26;
        const pW = Math.max(RIGHT_AXIS_W - 4, Math.ceil(oc.measureText(pLabel).width) + 14);
        const pX = Math.max(2, L.axisX + RIGHT_AXIS_W - 2 - pW);
        drawPill(pX, Math.max(L.priceTop, Math.min(L.priceBottom - pH, py - pH / 2)), pW, pH, pLabel, "#0284c7", "#ffffff", oc);
        oc.restore();

        const pctFromBase = ((activePt.price / pwGeom.basePrice) - 1) * 100;
        const pctStr = (pctFromBase >= 0 ? "+" : "") + pctFromBase.toFixed(Math.abs(pctFromBase) >= 100 ? 0 : 1) + "%";
        const tipText = `Wave ${activePt.label} \u00b7 Bar +${activePt.k}/${pwGeom.eff.rawCount} \u00b7 ${pLabel} (${pctStr})`;
        oc.font = `600 11px ${COLORS.mono}`;
        const tw = Math.ceil(oc.measureText(tipText).width) + 16;
        const th = 22;
        let tx = activePt.x + 12;
        if (tx + tw > L.plotW - 6) tx = activePt.x - tw - 12;
        tx = Math.max(6, Math.min(L.plotW - tw - 6, tx));
        let ty = activePt.y - th - 12;
        if (ty < L.priceTop + 6) ty = activePt.y + 14;
        ty = Math.max(L.priceTop + 6, Math.min(L.priceBottom - th - 6, ty));
        oc.save();
        oc.fillStyle = "rgba(255, 255, 255, 0.96)";
        oc.strokeStyle = "#0284c7";
        oc.lineWidth = 1;
        oc.shadowColor = "rgba(15, 23, 42, 0.14)";
        oc.shadowBlur = 8;
        oc.shadowOffsetY = 2;
        oc.fillRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
        oc.shadowColor = "transparent";
        oc.strokeRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
        oc.fillStyle = "#0f172a";
        oc.textAlign = "left";
        oc.textBaseline = "middle";
        oc.fillText(tipText, tx + 8, ty + th / 2 + 0.5);
        oc.restore();
      }
    }

    // 9. Cross & signal tooltips on overlay canvas
    const drawCrossTooltip = (cx, cy, topBound, bottomBound, aName, aColor, bName, bColor, bull, idx, valText) => {
      const arrow = bull ? "\u2191" : "\u2193";
      const baseCrossDate = formatBarLabel(DATA[idx], timeframe, false);
      const crossDate = idx >= REAL_N ? `${baseCrossDate} (Est.)` : baseCrossDate;
      const suffix = valText ? `  ${valText}` : "";
      const label = `${aName} \u00d7 ${bName} ${arrow}  ${crossDate}${suffix}`;
      oc.font = `11px ${COLORS.mono}`;
      const padX = 8;
      const tw = Math.ceil(oc.measureText(label).width) + padX * 2;
      const th = 22;
      let tx = cx + 10;
      if (tx + tw > L.plotW - 6) tx = cx - tw - 10;
      tx = Math.max(6, Math.min(L.plotW - tw - 6, tx));
      let ty = cy - th - 8;
      if (ty < topBound + 4) ty = cy + 10;
      ty = Math.max(topBound + 4, Math.min(bottomBound - th - 4, ty));

      oc.save();
      oc.fillStyle = "rgba(255, 255, 255, 0.96)";
      oc.strokeStyle = COLORS.zero;
      oc.lineWidth = 1;
      oc.shadowColor = "rgba(15, 23, 42, 0.12)";
      oc.shadowBlur = 8;
      oc.shadowOffsetY = 2;
      oc.fillRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      oc.shadowColor = "transparent";
      oc.strokeRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      oc.textAlign = "left";
      oc.textBaseline = "middle";
      let lx = Math.round(tx) + padX;
      const ly = Math.round(ty + th / 2) + 0.5;
      const put = (text, color) => { oc.fillStyle = color; oc.fillText(text, lx, ly); lx += oc.measureText(text).width; };
      put(aName, aColor);
      put(" \u00d7 ", COLORS.muted);
      put(bName, bColor);
      put(` ${arrow}`, bull ? COLORS.crossBull : COLORS.crossBear);
      put(`  ${crossDate}`, COLORS.muted);
      if (suffix) put(suffix, COLORS.text);
      oc.restore();
    };

    if (hoveredSignal) {
      const { s, cx, cy } = hoveredSignal;
      const sigColor = s.kind === "long" ? COLORS.crossBull : s.kind === "short" ? COLORS.crossBear : s.kind === "dip" ? COLORS.signal : COLORS.estBar;
      const dateStr = DATA[s.idx][0] + (s.live ? " (live)" : "");
      let pnlPart = "";
      if (s.pnlPct !== null) {
        const psign = s.pnlPct >= 0 ? "+" : "";
        pnlPart = `  (${psign}${s.pnlPct.toFixed(1)}%, ${s.holdDays}d)`;
      }
      const pricePart = `  ${fmtPriceFull(s.price)}`;
      const full = `${s.label}  ${dateStr}${pricePart}${pnlPart}`;
      oc.font = `11px ${COLORS.mono}`;
      const padX = 8;
      const tw = Math.ceil(oc.measureText(full).width) + padX * 2;
      const th = 22;
      let tx = cx + 10;
      if (tx + tw > L.plotW - 6) tx = cx - tw - 10;
      tx = Math.max(6, Math.min(L.plotW - tw - 6, tx));
      let ty = cy - th - 8;
      if (ty < L.priceTop + 4) ty = cy + 12;
      ty = Math.max(L.priceTop + 4, Math.min(L.priceBottom - th - 4, ty));
      oc.save();
      oc.fillStyle = "rgba(255, 255, 255, 0.96)";
      oc.strokeStyle = COLORS.zero;
      oc.lineWidth = 1;
      oc.shadowColor = "rgba(15, 23, 42, 0.12)";
      oc.shadowBlur = 8;
      oc.shadowOffsetY = 2;
      oc.fillRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      oc.shadowColor = "transparent";
      oc.strokeRect(Math.round(tx) + 0.5, Math.round(ty) + 0.5, tw, th);
      oc.textAlign = "left";
      oc.textBaseline = "middle";
      let lx = Math.round(tx) + padX;
      const ly = Math.round(ty + th / 2) + 0.5;
      const put = (text, color) => { oc.fillStyle = color; oc.fillText(text, lx, ly); lx += oc.measureText(text).width; };
      put(s.label, sigColor);
      put(`  ${dateStr}`, COLORS.muted);
      put(pricePart, COLORS.text);
      if (pnlPart) put(pnlPart, s.pnlPct >= 0 ? COLORS.crossBull : COLORS.crossBear);
      oc.restore();
    } else if (hoveredCross) {
      const { c, cx, cy, price } = hoveredCross;
      const mFast = MAS[c.fast], mSlow = MAS[c.slow];
      drawCrossTooltip(cx, cy, L.priceTop, L.priceBottom, mFast.name, mFast.color, mSlow.name, mSlow.color, c.bull, c.idx, fmtPriceFull(price));
    } else if (hoveredMacdCross && macdState) {
      const { c, cx, cy, val } = hoveredMacdCross;
      const meta = MACD_CROSS_META[c.pair];
      const valText = c.pair === 0 ? fmtMacd(val, 0, macdState.mSpan) : "";
      drawCrossTooltip(cx, cy, macdState.mPlotTop, L.macdBottom, meta.aName, meta.aColor, meta.bName, meta.bColor, c.bull, c.idx, valText);
    }

    updateReadout(hoverIdx);
    updateMaLegend(hoverIdx);
  }

  function draw() {
    rafId = 0;
    if (width <= 0 || height <= 0) return;
    if (baseDirty || !lastBaseSnap || N === 0) {
      baseDirty = false;
      drawBase();
    }
    if (overlayDirty && N > 0 && lastBaseSnap) {
      overlayDirty = false;
      drawOverlay(lastBaseSnap);
    }
  }

  function scheduleDraw(dirtyBase = true) {
    overlayDirty = true;
    if (dirtyBase !== false) baseDirty = true;
    if (!rafId) rafId = requestAnimationFrame(draw);
  }

  function scheduleOverlayDraw() {
    overlayDirty = true;
    if (!rafId) rafId = requestAnimationFrame(draw);
  }

  function resize() {
    const rect = stage.getBoundingClientRect();
    const nextW = Math.floor(rect.width);
    const nextH = Math.floor(rect.height);
    if (nextW <= 0 || nextH <= 0) {
      // Never wipe canvas backing buffers to 1x1 while hidden/minimized; mark dirty for resume repaint.
      baseDirty = true;
      overlayDirty = true;
      return;
    }
    width = nextW;
    height = nextH;
    dpr = window.devicePixelRatio || 1;
    const pw = Math.max(1, Math.floor(width * dpr));
    const ph = Math.max(1, Math.floor(height * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (overlayCanvas && overlayCanvas !== canvas) {
      if (overlayCanvas.width !== pw || overlayCanvas.height !== ph) {
        overlayCanvas.width = pw;
        overlayCanvas.height = ph;
      }
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    canvasRectCache = canvas.getBoundingClientRect();
    scheduleDraw(true);
  }

  // Recover from GPU 2D canvas eviction, zero-size minimize, or paused background rAF on foreground return.
  function recoverCanvasOnResume() {
    if (document.hidden) return;
    if (rafId) {
      try { cancelAnimationFrame(rafId); } catch (_) {}
      rafId = 0;
    }
    baseDirty = true;
    overlayDirty = true;
    lastBaseSnap = null;
    resize();
    if (typeof scheduleAndroidOverviewDraw === "function") scheduleAndroidOverviewDraw();
    if (typeof pollLinkedFileIfChanged === "function") pollLinkedFileIfChanged();
    if (typeof pollLanSyncIfChanged === "function") pollLanSyncIfChanged();
    if (typeof pollGhSyncIfChanged === "function") pollGhSyncIfChanged();
    if (typeof pollServerStateIfChanged === "function") pollServerStateIfChanged();
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (!document.hidden && (baseDirty || !lastBaseSnap || width <= 0 || height <= 0)) resize();
      });
    }
  }
  window.__mtgOnAppResume = recoverCanvasOnResume;

  for (const cv of [canvas, overlayCanvas]) {
    if (!cv) continue;
    cv.addEventListener("contextlost", (e) => {
      if (e && typeof e.preventDefault === "function") e.preventDefault();
      baseDirty = true;
      overlayDirty = true;
      lastBaseSnap = null;
    });
    cv.addEventListener("contextrestored", () => recoverCanvasOnResume());
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) recoverCanvasOnResume();
  });
  window.addEventListener("pageshow", () => recoverCanvasOnResume());
  window.addEventListener("focus", () => {
    if (!document.hidden) recoverCanvasOnResume();
  });
  window.addEventListener("scroll", invalidateCanvasRect, { passive: true });
  window.addEventListener("resize", invalidateCanvasRect, { passive: true });

  function xToIdx(x) {
    if (N === 0) return null;
    const L = layout();
    if (x < 0 || x > L.plotW) return null;
    const raw = Math.floor(viewStart + (x / L.plotW) * (viewEnd - viewStart));
    return Math.max(0, Math.min(N - 1, raw));
  }
