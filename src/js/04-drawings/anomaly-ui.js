  const anomPillEl = document.getElementById("anom-pill");
  const anomToggleBtn = document.getElementById("anom-toggle-btn");
  const anomPillDot = document.getElementById("anom-pill-dot");
  const anomPillLbl = document.getElementById("anom-pill-lbl");
  const anomJumpBtn = document.getElementById("anom-jump-btn");
  const anomTipEl = document.getElementById("anom-tip");

  let _anomTipKey = "";
  function hideAnomTip() {
    _anomTipKey = "";
    if (anomTipEl) anomTipEl.hidden = true;
  }

  let _anomEventsCache = null;
  let _anomEventsSig = "";
  function groupActiveAnomEvents() {
    const sig = `${activeSymbol ? activeSymbol.id : ""}|${timeframe}|${REAL_N}|${anomalyStateSeq}|${activeAnomIndices.length}|${activeAnomIndices.length ? activeAnomIndices[0] + ":" + activeAnomIndices[activeAnomIndices.length - 1] : ""}`;
    if (_anomEventsCache && _anomEventsSig === sig) return _anomEventsCache;
    const events = [];
    const byRun = new Map();
    for (const bi of activeAnomIndices) {
      const info = activeAnomMap.get(bi);
      if (!info) continue;
      const sr = info.staleRun;
      if (sr && sr.runId) {
        let ev = byRun.get(sr.runId);
        if (!ev) {
          ev = {
            isRange: true,
            runId: sr.runId,
            staleRun: sr,
            barIndices: [],
            entries: [],
            startIdx: bi,
            endIdx: bi,
            midIdx: bi,
            allFixed: true,
            anyFixed: false,
            barIdx: bi,
          };
          byRun.set(sr.runId, ev);
          events.push(ev);
        }
        ev.barIndices.push(bi);
        if (bi < ev.startIdx) ev.startIdx = bi;
        if (bi > ev.endIdx) ev.endIdx = bi;
        ev.midIdx = Math.floor((ev.startIdx + ev.endIdx) * 0.5);
        ev.barIdx = ev.midIdx;
        if (!info.allFixed) ev.allFixed = false;
        if (info.anyFixed) ev.anyFixed = true;
        for (const en of info.entries) ev.entries.push(en);
      } else {
        events.push({ isRange: false, barIdx: bi, info, allFixed: info.allFixed, anyFixed: info.anyFixed });
      }
    }
    _anomEventsCache = events;
    _anomEventsSig = sig;
    return events;
  }

  function syncAnomPillUi() {
    if (!anomPillEl) return;
    if (!activeAnomIndices.length || replayLoading || N === 0 || (lastDrawCtx && lastDrawCtx.L && lastDrawCtx.L.priceH <= 0)) {
      anomPillEl.hidden = true;
      hideAnomTip();
      return;
    }
    const events = groupActiveAnomEvents();
    let fixedCnt = 0;
    for (const ev of events) {
      if (ev.allFixed) fixedCnt++;
    }
    const total = events.length;
    const onlyRange = total === 1 && events[0].isRange ? events[0] : null;
    const rangeTag = onlyRange
      ? `${onlyRange.staleRun.count}${onlyRange.entries[0] && onlyRange.entries[0].isHr ? "h" : "d"}`
      : "";
    anomPillEl.hidden = false;
    if (fixedCnt === total) {
      anomPillEl.className = "anom-pill is-fixed";
      if (anomPillDot) anomPillDot.textContent = "F";
      if (anomPillLbl) anomPillLbl.textContent = t(onlyRange
        ? `1 stale range fixed (${rangeTag})`
        : `${total} ${total === 1 ? "anomaly" : "anomalies"} fixed`);
      if (anomToggleBtn) anomToggleBtn.title = t("Anomaly repair is ON \u2014 click to show raw source data");
    } else if (fixedCnt === 0) {
      anomPillEl.className = "anom-pill is-raw";
      if (anomPillDot) anomPillDot.textContent = "!";
      if (anomPillLbl) anomPillLbl.textContent = t(onlyRange
        ? `1 stale range (${rangeTag}, raw)`
        : `${total} ${total === 1 ? "anomaly" : "anomalies"} (raw)`);
      if (anomToggleBtn) anomToggleBtn.title = t("Anomaly repair is OFF \u2014 click to fix detected data anomalies");
    } else {
      anomPillEl.className = "anom-pill is-fixed";
      if (anomPillDot) anomPillDot.textContent = "F";
      if (anomPillLbl) anomPillLbl.textContent = t(`${fixedCnt}/${total} fixed`);
      if (anomToggleBtn) anomToggleBtn.title = t("Some anomalies fixed \u2014 click to fix all");
    }
    if (anomJumpBtn) {
      anomJumpBtn.title = t(total === 1 ? "Jump to anomaly on chart" : `Jump to next anomaly (${total} detected)`);
    }
  }

  function toggleAllAnomalyFixes() {
    const events = groupActiveAnomEvents();
    let fixedCnt = 0;
    for (const ev of events) {
      if (ev.allFixed) fixedCnt++;
    }
    const allFixed = events.length > 0 && fixedCnt === events.length;
    anomalyFixEnabled = !allFixed;
    anomalyBarOverrides.clear();
    anomalyStateSeq++;
    lsSet("tv.fixAnomalies", anomalyFixEnabled);
    rebuildTimeframe();
    if (hoverAnomHit) {
      if (hoverAnomHit.kind === "range" && hoverAnomHit.runId) {
        const freshEv = groupActiveAnomEvents().find((e) => e.isRange && e.runId === hoverAnomHit.runId);
        if (freshEv) { hoverAnomHit = { ...hoverAnomHit, info: freshEv }; showAnomTip(hoverAnomHit); }
        else { hoverAnomHit = null; hideAnomTip(); }
      } else {
        const fresh = activeAnomMap.get(hoverAnomHit.barIdx);
        if (fresh) { hoverAnomHit = { ...hoverAnomHit, info: fresh }; showAnomTip(hoverAnomHit); }
        else { hoverAnomHit = null; hideAnomTip(); }
      }
    }
  }

  function toggleBarAnomalyFix(info) {
    if (!info || !activeSymbol) return;
    const symId = activeSymbol.id;
    const nextFixed = !info.allFixed;
    const targetEntries = info.entries || [];
    for (const en of targetEntries) {
      anomalyBarOverrides.set(anomOverrideKey(symId, en.isHr, en.key), nextFixed);
    }
    let allMatch = true;
    for (const bi of activeAnomIndices) {
      const b = activeAnomMap.get(bi);
      if (!b) continue;
      for (const en of b.entries) {
        if (isBaseAnomalyFixed(symId, en.isHr, en.key) !== nextFixed) { allMatch = false; break; }
      }
      if (!allMatch) break;
    }
    if (allMatch) {
      anomalyFixEnabled = nextFixed;
      anomalyBarOverrides.clear();
      lsSet("tv.fixAnomalies", anomalyFixEnabled);
    }
    anomalyStateSeq++;
    rebuildTimeframe();
    if (hoverAnomHit) {
      if (info.isRange && hoverAnomHit.kind === "range" && hoverAnomHit.runId === info.runId) {
        const freshEv = groupActiveAnomEvents().find((e) => e.isRange && e.runId === info.runId);
        if (freshEv) { hoverAnomHit = { ...hoverAnomHit, info: freshEv }; showAnomTip(hoverAnomHit); }
      } else if (hoverAnomHit.barIdx === info.barIdx) {
        const fresh = activeAnomMap.get(info.barIdx);
        if (fresh) { hoverAnomHit = { ...hoverAnomHit, info: fresh }; showAnomTip(hoverAnomHit); }
      }
    }
  }

  function jumpToNextAnomaly() {
    const events = groupActiveAnomEvents();
    if (!events.length || N === 0) return;
    anomJumpCursor = (anomJumpCursor + 1) % events.length;
    const ev = events[anomJumpCursor];
    const curSpan = viewEnd - viewStart || preferredBarsFor(timeframe);
    const minNeeded = ev.isRange ? Math.min(maxViewSpan(), Math.max(curSpan, (ev.endIdx - ev.startIdx + 1) * 1.35)) : curSpan;
    const span = Math.max(MIN_BARS, Math.min(maxViewSpan(), minNeeded));
    pendingZoomSpan = null;
    [viewStart, viewEnd] = clampView(ev.barIdx - span * 0.5, ev.barIdx + span * 0.5);
    scheduleDraw();
  }

  function drawAnomBadgeOn(targetCtx, cx, cy, fixed, isHov) {
    const r = 7;
    targetCtx.save();
    if (isHov) {
      targetCtx.beginPath();
      targetCtx.arc(cx, cy, r + 3.5, 0, Math.PI * 2);
      targetCtx.fillStyle = fixed ? "rgba(2, 132, 199, 0.22)" : "rgba(217, 119, 6, 0.25)";
      targetCtx.fill();
    }
    targetCtx.beginPath();
    targetCtx.arc(cx, cy, r, 0, Math.PI * 2);
    targetCtx.fillStyle = fixed ? "#0284c7" : "#d97706";
    targetCtx.fill();
    targetCtx.strokeStyle = "#ffffff";
    targetCtx.lineWidth = 1.6;
    targetCtx.stroke();
    targetCtx.fillStyle = "#ffffff";
    targetCtx.font = `700 9.5px ${COLORS.mono}`;
    targetCtx.textAlign = "center";
    targetCtx.textBaseline = "middle";
    targetCtx.fillText(fixed ? "F" : "!", cx, cy + 0.5);
    targetCtx.restore();
  }

  function drawAnomMarkers(dc, i0, i1, showVol, volPlotTop, volToY) {
    anomMarkerHits = [];
    if (!dc || !activeAnomIndices.length || REAL_N <= 0) return;
    const { L, priceToY, idxToX, barW } = dc;
    const drawBadge = (cx, cy, fixed, isHov, barIdx, kind, info, runId = "") => {
      drawAnomBadgeOn(ctx, cx, cy, fixed, false);
      anomMarkerHits.push({ x: cx, y: cy, r: 11, barIdx, kind, info, runId });
    };

    const events = groupActiveAnomEvents();
    let lastPriceX = -1e9;
    let lastVolX = -1e9;
    for (const ev of events) {
      if (ev.isRange) {
        if (L.priceH <= 0) continue;
        if (ev.endIdx < i0 || ev.startIdx > i1 || ev.startIdx >= REAL_N) continue;
        const halfW = Math.max(2, barW * 0.45);
        const x1 = Math.max(0, idxToX(Math.max(i0, ev.startIdx)) - halfW);
        const x2 = Math.min(L.plotW, idxToX(Math.min(i1, ev.endIdx, REAL_N - 1)) + halfW);
        if (x2 <= x1) continue;
        const isFixed = ev.allFixed;
        const isHov = Boolean(hoverAnomHit && hoverAnomHit.kind === "range" && hoverAnomHit.runId === ev.runId);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, L.priceTop, L.plotW, L.priceH);
        ctx.clip();
        ctx.fillStyle = isFixed ? "rgba(2, 132, 199, 0.045)" : "rgba(217, 119, 6, 0.065)";
        ctx.fillRect(x1, L.priceTop, x2 - x1, L.priceH);
        ctx.fillStyle = isFixed ? "rgba(2, 132, 199, 0.72)" : "rgba(217, 119, 6, 0.85)";
        ctx.fillRect(x1, L.priceTop + 2, x2 - x1, 2.5);
        ctx.restore();
        const bx = Math.max(12, Math.min(L.plotW - 12, (x1 + x2) * 0.5));
        const by = L.priceTop + 14;
        drawBadge(bx, by, isFixed, isHov, ev.barIdx, "range", ev, ev.runId);
        continue;
      }
      const bi = ev.barIdx;
      if (bi < i0 || bi > i1 || bi >= REAL_N) continue;
      const info = ev.info;
      if (!info) continue;
      const x = idxToX(bi);
      if (x < 8 || x > L.plotW - 8) continue;
      const isHovPrice = Boolean(hoverAnomHit && hoverAnomHit.barIdx === bi && hoverAnomHit.kind === "price");
      const isHovVol = Boolean(hoverAnomHit && hoverAnomHit.barIdx === bi && hoverAnomHit.kind === "vol");
      if (info.hasPrice && L.priceH > 0 && (isHovPrice || x - lastPriceX >= 13)) {
        const yHigh = priceToY(DATA[bi][2]);
        const cy = Math.max(L.priceTop + 12, Math.min(L.priceBottom - 12, yHigh - 14));
        drawBadge(x, cy, info.allFixed, isHovPrice, bi, "price", info);
        lastPriceX = x;
      }
      if (info.hasVol && L.volH > 0 && !L.volMin && showVol && (isHovVol || x - lastVolX >= 13)) {
        const yV = volToY(DATA[bi][5]);
        const cy = Math.max(volPlotTop + 10, Math.min(L.volBottom - 10, yV - 11));
        drawBadge(x, cy, info.allFixed, isHovVol, bi, "vol", info);
        lastVolX = x;
      }
    }
  }

  function hitTestAnomMarker(x, y) {
    let best = null, bestD2 = Infinity;
    for (let i = anomMarkerHits.length - 1; i >= 0; i--) {
      const m = anomMarkerHits[i];
      const dx = x - m.x, dy = y - m.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= m.r * m.r && d2 < bestD2) { best = m; bestD2 = d2; }
    }
    return best;
  }

  function showAnomTip(hit, force = false) {
    if (!anomTipEl || !hit || !hit.info || !DATA[hit.barIdx]) { hideAnomTip(); return; }
    const info = hit.info;
    const tipKey = `${hit.kind}|${hit.barIdx}|${hit.runId || ""}|${info.allFixed ? 1 : 0}|${Math.round(hit.x)}|${Math.round(hit.y)}|${anomalyStateSeq}`;
    if (!force && !anomTipEl.hidden && _anomTipKey === tipKey) return;
    _anomTipKey = tipKey;
    const isFixed = info.allFixed;
    anomTipEl.textContent = "";
    anomTipEl.className = `anom-tip ${isFixed ? "is-fixed" : "is-raw"}`;

    const hdr = document.createElement("div");
    hdr.className = "anom-tip-hdr";
    const stEl = document.createElement("span");
    stEl.className = `anom-tip-st ${isFixed ? "fixed" : "raw"}`;
    stEl.textContent = isFixed ? "Anomaly fixed" : "Raw anomaly (fix off)";
    const dtEl = document.createElement("span");
    dtEl.className = "anom-tip-dt";
    if (info.isRange && info.staleRun) {
      const sLbl = DATA[info.startIdx] ? formatBarLabel(DATA[info.startIdx], timeframe, true) : String(info.staleRun.startKey);
      const eLbl = DATA[info.endIdx] ? formatBarLabel(DATA[info.endIdx], timeframe, true) : String(info.staleRun.endKey);
      dtEl.textContent = sLbl === eLbl ? sLbl : `${sLbl} \u2013 ${eLbl}`;
    } else {
      dtEl.textContent = formatBarLabel(DATA[hit.barIdx], timeframe, true);
    }
    hdr.append(stEl, dtEl);
    anomTipEl.appendChild(hdr);

    if (info.isRange && info.staleRun) {
      const sr = info.staleRun;
      const isHrRun = Boolean(info.entries[0] && info.entries[0].isHr);
      const r1 = document.createElement("div");
      r1.className = "anom-tip-row";
      r1.textContent = `Frozen/halted flat data (${sr.count} ${isHrRun ? "hourly" : "daily"} bars)`;
      anomTipEl.appendChild(r1);
      const r2 = document.createElement("div");
      r2.className = "anom-tip-row";
      const rawPxDisp = replayBlind ? sr.rawPx * replayPriceScale : sr.rawPx;
      const srcTxt = sr.srcLabel
        ? (isFixed
          ? (replayBlind ? "Replaced via alt source" : `Replaced via ${sr.srcLabel}`)
          : (replayBlind ? "Alt source ready" : `Fix ready via ${sr.srcLabel}`))
        : (sr.pendingAlt ? "Fetching alternative source\u2026" : "Interpolated fallback");
      r2.textContent = `${srcTxt} \u00b7 raw ${fmtPrice(rawPxDisp)}, Vol 0`;
      anomTipEl.appendChild(r2);
      const hint = document.createElement("div");
      hint.className = "anom-tip-hint";
      hint.textContent = isFixed ? "Click marker to show raw flat data" : "Click marker to apply repaired data";
      anomTipEl.appendChild(hint);
    } else {
      const shown = info.entries.slice(0, 4);
      for (const en of shown) {
        const f = en.divFac || 1;
        const [ro, rh, rl, rc, rv] = en.raw;
        const [fo, fh, fl, fc, fv] = en.fixed;
        if (en.hasVol) {
          const rowEl = document.createElement("div");
          rowEl.className = "anom-tip-row";
          const rTxt = Number.isFinite(en.volRatio) && en.volRatio < 1e6
            ? ` (${en.volRatio >= 100 ? Math.round(en.volRatio) : en.volRatio.toFixed(1)}\u00d7 usual)`
            : "";
          rowEl.textContent = `Vol: ${fmtVol(rv, false)} \u2192 ${fmtVol(fv, false)}${rTxt}`;
          anomTipEl.appendChild(rowEl);
        }
        if (en.hasPrice) {
          if (Math.abs(rc - fc) > 1e-12) {
            const rowEl = document.createElement("div");
            rowEl.className = "anom-tip-row";
            rowEl.textContent = `Close: ${fmtPrice(rc * f)} \u2192 ${fmtPrice(fc * f)}`;
            anomTipEl.appendChild(rowEl);
          }
          if (Math.abs(ro - fo) > 1e-12) {
            const rowEl = document.createElement("div");
            rowEl.className = "anom-tip-row";
            rowEl.textContent = `Open: ${fmtPrice(ro * f)} \u2192 ${fmtPrice(fo * f)}`;
            anomTipEl.appendChild(rowEl);
          }
          if (Math.abs(rl - fl) > 1e-12) {
            const rowEl = document.createElement("div");
            rowEl.className = "anom-tip-row";
            rowEl.textContent = `Low: ${fmtPrice(rl * f)} \u2192 ${fmtPrice(fl * f)}`;
            anomTipEl.appendChild(rowEl);
          }
          if (Math.abs(rh - fh) > 1e-12) {
            const rowEl = document.createElement("div");
            rowEl.className = "anom-tip-row";
            rowEl.textContent = `High: ${fmtPrice(rh * f)} \u2192 ${fmtPrice(fh * f)}`;
            anomTipEl.appendChild(rowEl);
          }
        }
      }
      if (info.entries.length > shown.length) {
        const more = document.createElement("div");
        more.className = "anom-tip-row";
        more.textContent = `+${info.entries.length - shown.length} more bar${info.entries.length - shown.length === 1 ? "" : "s"} in bucket`;
        anomTipEl.appendChild(more);
      }
      const hint = document.createElement("div");
      hint.className = "anom-tip-hint";
      hint.textContent = isFixed ? "Click marker to show raw anomaly" : "Click marker to fix anomaly";
      anomTipEl.appendChild(hint);
    }

    anomTipEl.hidden = false;
    const tw = anomTipEl.offsetWidth || 220;
    const th = anomTipEl.offsetHeight || 68;
    const plotW = lastDrawCtx ? lastDrawCtx.L.plotW : width - 80;
    let left = hit.x + 14;
    if (left + tw > plotW - 6) left = Math.max(6, hit.x - tw - 14);
    let top = hit.y - th * 0.5;
    top = Math.max(6, Math.min(height - th - 28, top));
    anomTipEl.style.left = `${Math.round(left)}px`;
    anomTipEl.style.top = `${Math.round(top)}px`;
  }

  if (anomToggleBtn) anomToggleBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleAllAnomalyFixes(); });
  if (anomJumpBtn) anomJumpBtn.addEventListener("click", (e) => { e.stopPropagation(); jumpToNextAnomaly(); });
