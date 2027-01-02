
  function barBucketEndTs(bar, tf = timeframe) {
    const meta = TF_META[tf];
    if (!bar || !meta) return 0;
    const startTs = bar[8];
    if (meta.unit === "hour") return startTs + meta.hours * HOUR_SEC;
    if (meta.unit === "day") return startTs + meta.step * DAY_SEC;
    if (meta.unit === "week") return startTs + meta.step * 7 * DAY_SEC;
    const iso = bar[0];
    if (typeof iso === "string" && iso.length >= 10) {
      const y = (iso.charCodeAt(0) - 48) * 1000 + (iso.charCodeAt(1) - 48) * 100 + (iso.charCodeAt(2) - 48) * 10 + (iso.charCodeAt(3) - 48);
      if (meta.unit === "month") {
        const m0 = (iso.charCodeAt(5) - 48) * 10 + (iso.charCodeAt(6) - 48) - 1;
        const totM = m0 + meta.step;
        const ny = y + Math.floor(totM / 12);
        const nm = (totM % 12) + 1;
        return _ymdToDayNum(ny, nm, 1) * DAY_SEC;
      }
      return _ymdToDayNum(y + meta.step, 1, 1) * DAY_SEC;
    }
    return startTs + Math.round(meta.days * DAY_SEC);
  }

  function barAnchorTs(bar, tf = timeframe) {
    if (!bar) return 0;
    if (isHourly(tf)) {
      return Number.isFinite(bar[6]) ? bar[6] : bar[8];
    }
    if (typeof bar[6] === "string" && bar[6].length >= 10) {
      return tsFromDateIso(bar[6]);
    }
    return bar[8];
  }

  function tsToIdx(tsSec) {
    if (N === 0) return 0;
    const step = barStepSec();
    const t0 = DATA[0][8];
    if (tsSec < t0) return (tsSec - t0) / step;
    if (tsSec === t0) return 0;
    const lastEnd = barBucketEndTs(DATA[N - 1]);
    if (tsSec >= lastEnd) {
      return N + (tsSec - lastEnd) / step;
    }
    // Binary search for the last bar i0 with DATA[i0][8] <= tsSec
    let lo = 0, hi = N - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (DATA[mid][8] <= tsSec) lo = mid;
      else hi = mid - 1;
    }
    const i0 = lo;
    // Any timestamp inside bar i0's time bucket [start, end) anchors to bar i0's center
    // so drawings placed on finer timeframes stay attached to the containing bar on coarser TFs.
    if (tsSec < barBucketEndTs(DATA[i0])) return i0;
    // Otherwise tsSec lies in a closed-market gap (weekend/holiday/overnight) after bar i0 closed;
    // anchor to the next actual bar i0 + 1 that owns/opens that period.
    return Math.min(N - 1, i0 + 1);
  }

  function idxToTs(fracIdx) {
    if (N === 0) return 0;
    const step = barStepSec();
    if (fracIdx < 0) return Math.round(DATA[0][8] + fracIdx * step);
    if (fracIdx === 0) return REAL_N > 0 ? barAnchorTs(DATA[0]) : DATA[0][8];
    if (fracIdx >= N - 1) {
      if (fracIdx === N - 1) return (N - 1 < REAL_N) ? barAnchorTs(DATA[N - 1]) : DATA[N - 1][8];
      const lastEnd = barBucketEndTs(DATA[N - 1]);
      if (fracIdx >= N) return Math.round(lastEnd + (fracIdx - N) * step);
      return Math.round(DATA[N - 1][8] + (fracIdx - (N - 1)) * (lastEnd - DATA[N - 1][8]));
    }
    const i0 = Math.floor(fracIdx);
    if (fracIdx === i0) return i0 < REAL_N ? barAnchorTs(DATA[i0]) : DATA[i0][8];
    const i1 = Math.min(N - 1, i0 + 1);
    return Math.round(DATA[i0][8] + (fracIdx - i0) * (DATA[i1][8] - DATA[i0][8]));
  }

  function resolveMagnetBarTs(idx, fieldIdx) {
    if (idx < 0 || idx >= REAL_N || !DATA[idx]) return idxToTs(idx);
    const bar = DATA[idx];
    const hourly = isHourly(timeframe);
    if (hourly) {
      const startTs = bar[6];
      const endTs = bar[7];
      if (!Number.isFinite(startTs) || !Number.isFinite(endTs)) return bar[8];
      if (fieldIdx === 1) return startTs;
      if (fieldIdx === 4) return endTs;
      if (startTs === endTs || !HOURLY.length) return startTs;
      const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
      const stepTs = divTbl ? divTbl.stepTs : null;
      const stepFac = divTbl ? divTbl.stepFac : null;
      const stepLen = stepTs ? stepTs.length : 0;
      const anomInfo = getBaseAnomalyInfo(true);
      const anomByIdx = anomInfo && anomInfo.byIdx && anomInfo.byIdx.size > 0 ? anomInfo.byIdx : null;
      const symId = activeSymbol ? activeSymbol.id : "";
      let lo = 0, hi = HOURLY.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (HOURLY[mid][0] < startTs) lo = mid + 1;
        else hi = mid;
      }
      let si = 0;
      if (stepLen > 0 && lo < HOURLY.length) {
        let slo = 0, shi = stepLen;
        const t0 = HOURLY[lo][0];
        while (slo < shi) {
          const sm = (slo + shi) >> 1;
          if (stepTs[sm] <= t0) slo = sm + 1;
          else shi = sm;
        }
        si = slo;
      }
      const wantHigh = fieldIdx === 2;
      let bestVal = wantHigh ? -Infinity : Infinity;
      let bestTs = startTs;
      for (let i = lo; i < HOURLY.length; i++) {
        const r = HOURLY[i];
        const rts = r[0];
        if (rts > endTs) break;
        while (si < stepLen && rts >= stepTs[si]) si++;
        const f = si < stepLen ? stepFac[si] : 1;
        const rec = anomByIdx ? anomByIdx.get(i) : null;
        const useFix = rec && isBaseAnomalyFixed(symId, true, rec.key);
        const val = (useFix ? rec.fixed[fieldIdx - 1] : r[fieldIdx]) * f;
        if (wantHigh ? val > bestVal : val < bestVal) {
          bestVal = val;
          bestTs = rts;
        }
      }
      return bestTs;
    }

    const startIso = typeof bar[6] === "string" && bar[6].length >= 10 ? bar[6] : bar[0];
    const endIso = typeof bar[7] === "string" && bar[7].length >= 10 ? bar[7] : startIso;
    if (fieldIdx === 1) return tsFromDateIso(startIso);
    if (fieldIdx === 4) return tsFromDateIso(endIso);
    if (startIso === endIso || !DAILY.length) return tsFromDateIso(startIso);

    const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
    const facs = divTbl && divTbl.factors.length === DAILY.length ? divTbl.factors : null;
    const anomInfo = getBaseAnomalyInfo(false);
    const anomByIdx = anomInfo && anomInfo.byIdx && anomInfo.byIdx.size > 0 ? anomInfo.byIdx : null;
    const symId = activeSymbol ? activeSymbol.id : "";
    const partialDay = (replayActive && replayCutoffTs !== null && replayCutoffHourly)
      ? partialDayFromHourly(replayCutoffTs, divTbl)
      : null;
    const skipIso = partialDay ? partialDay[0] : null;

    let lo = 0, hi = DAILY.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (DAILY[mid][0] < startIso) lo = mid + 1;
      else hi = mid;
    }
    const wantHigh = fieldIdx === 2;
    let bestVal = wantHigh ? -Infinity : Infinity;
    let bestIso = startIso;
    for (let i = lo; i < DAILY.length; i++) {
      const r = DAILY[i];
      const d = r[0];
      if (d > endIso) break;
      if (skipIso && d >= skipIso) break;
      const f = facs ? facs[i] : 1;
      const rec = anomByIdx ? anomByIdx.get(i) : null;
      const useFix = rec && isBaseAnomalyFixed(symId, false, rec.key);
      const val = (useFix ? rec.fixed[fieldIdx - 1] : r[fieldIdx]) * f;
      if (wantHigh ? val > bestVal : val < bestVal) {
        bestVal = val;
        bestIso = d;
      }
    }
    if (partialDay && partialDay[0] >= startIso && partialDay[0] <= endIso) {
      const pVal = partialDay[fieldIdx];
      if (wantHigh ? pVal > bestVal : pVal < bestVal) {
        bestVal = pVal;
        bestIso = partialDay[0];
      }
    }
    return tsFromDateIso(bestIso);
  }

  function parallelOffsetPt(pA, pB, offY, dc) {
    const iA = tsToIdx(pA.ts), iB = tsToIdx(pB.ts);
    const midIdx = Math.round((iA + iB) * 0.5);
    const xA = dc.idxToX(iA), yA = dc.priceToY(pA.price);
    const xB = dc.idxToX(iB), yB = dc.priceToY(pB.price);
    const xM = dc.idxToX(midIdx);
    const dx = xB - xA;
    const tM = Math.abs(dx) > 1e-4 ? (xM - xA) / dx : 0.5;
    const yM = yA + tM * (yB - yA) + offY;
    const pr = scaleMode === "log" ? Math.max(1e-12, dc.yToPrice(yM)) : dc.yToPrice(yM);
    return { ts: idxToTs(midIdx), price: pr };
  }

  function snapPoint(x, y) {
    const dc = lastDrawCtx;
    if (!dc) return { ts: 0, price: 0, idx: 0 };
    const frac = dc.xToFracIdx(x);
    let idx = Math.round(frac);
    let ts = idxToTs(idx);
    let price = dc.yToPrice(y);
    if (magnetOn && idx >= 0 && idx < REAL_N) {
      const [, o, h, l, c] = DATA[idx];
      let bestP = price, bestD = magnetStrength === "strong" ? Infinity : 18;
      let bestField = 0;
      const cands = [o, h, l, c];
      for (let k = 0; k < 4; k++) {
        const p = cands[k];
        const d = Math.abs(dc.priceToY(p) - y);
        if (d < bestD) { bestD = d; bestP = p; bestField = k + 1; }
      }
      if (bestField > 0) {
        price = bestP;
        ts = resolveMagnetBarTs(idx, bestField);
      }
    }
    return { ts, price, idx };
  }

  function setActiveTool(t) {
    activeTool = t;
    draftDraw = null;
    if (typeof isPatternType === "function" && isPatternType(t)) lastPatternTool = t;
    if (t !== "select" && openNoteId) closeNotePopover(true);
    if (t !== "measure" && measureState && measureState.dragging) measureState = null;
    for (const b of toolBtns) b.classList.toggle("active", b.dataset.tool === t);
    if (typeof syncPatternToolBtn === "function") syncPatternToolBtn();
    canvas.style.cursor = t === "select" ? "crosshair" : (t === "text" || t === "note") ? "text" : "crosshair";
    if (typeof syncAndroidChartBar === "function") syncAndroidChartBar();
    scheduleDraw();
  }

  function noteTimeframe(d) {
    if (d && Array.isArray(d.tfs) && d.tfs.length > 0 && TF_META[d.tfs[0]]) return d.tfs[0];
    return DEFAULT_TIMEFRAME;
  }

  function defaultDrawingTfsFor(tf = timeframe) {
    const grp = typeof maGroupForTf === "function"
      ? maGroupForTf(tf)
      : (MA_TF_GROUPS.find((g) => g.tfs.includes(tf)) || MA_TF_GROUPS[1]);
    return grp && Array.isArray(grp.tfs) ? grp.tfs.slice() : ["1D", "2D", "3D", "4D"];
  }

  function isDrawingVisibleOn(d, tf = timeframe) {
    if (!d) return false;
    if (d.type === "note") return noteTimeframe(d) === tf;
    if (!Array.isArray(d.tfs)) return true;
    return d.tfs.includes(tf);
  }

  function normalizeDrawingTfs(list) {
    const set = new Set(list.filter((tf) => TF_META[tf]));
    if (set.size === 0) return null;
    const ordered = ALL_TFS.filter((tf) => set.has(tf));
    return ordered.length === ALL_TFS.length ? [] : ordered;
  }

  function fmtDrawingVis(d) {
    if (!d || !Array.isArray(d.tfs) || d.tfs.length === 0 || d.tfs.length >= ALL_TFS.length) {
      return { short: "All TF", tip: `Visible on all ${ALL_TFS.length} timeframes`, custom: false };
    }
    const list = ALL_TFS.filter((tf) => d.tfs.includes(tf));
    if (list.length === 0 || list.length === ALL_TFS.length) {
      return { short: "All TF", tip: `Visible on all ${ALL_TFS.length} timeframes`, custom: false };
    }
    if (list.length === 1) {
      return { short: list[0], tip: `Visible on ${list[0]} only`, custom: true };
    }
    const a = ALL_TFS.indexOf(list[0]);
    const b = ALL_TFS.indexOf(list[list.length - 1]);
    if (b - a + 1 === list.length) {
      if (a === 0) return { short: `\u2264${list[list.length - 1]}`, tip: `Visible on ${list[0]}\u2013${list[list.length - 1]} (${list.length})`, custom: true };
      if (b === ALL_TFS.length - 1) return { short: `\u2265${list[0]}`, tip: `Visible on ${list[0]}\u2013${list[list.length - 1]} (${list.length})`, custom: true };
      return { short: `${list[0]}\u2013${list[list.length - 1]}`, tip: `Visible on ${list.join(", ")}`, custom: true };
    }
    return { short: `${list.length} TF`, tip: `Visible on ${list.join(", ")}`, custom: true };
  }

  function buildDrawVisGroups() {
    if (!dbVisGroups || dbVisGroups.childElementCount) return;
    for (const grp of MA_TF_GROUPS) {
      const wrap = document.createElement("div");
      wrap.className = "vis-grp";
      const lbl = document.createElement("label");
      lbl.className = "vis-grp-toggle";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.dataset.vgrp = grp.key;
      const span = document.createElement("span");
      span.textContent = `${grp.label} (${grp.short})`;
      lbl.append(chk, span);
      const grid = document.createElement("div");
      grid.className = "vis-tf-grid";
      for (const tf of grp.tfs) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "proj-chip vis-tf-chip";
        b.dataset.vtf = tf;
        b.textContent = tf;
        grid.appendChild(b);
      }
      wrap.append(lbl, grid);
      dbVisGroups.appendChild(wrap);
    }
  }

  function syncDrawVisPop(d) {
    if (!dbVisPop || !d) return;
    buildDrawVisGroups();
    const isAll = !Array.isArray(d.tfs) || d.tfs.length === ALL_TFS.length;
    const visSet = new Set(isAll ? ALL_TFS : d.tfs.filter((tf) => TF_META[tf]));
    if (visSet.size === 0) { for (const tf of ALL_TFS) visSet.add(tf); }
    const curIdx = ALL_TFS.indexOf(timeframe);
    const sameSet = (arr) => arr.length === visSet.size && arr.every((tf) => visSet.has(tf));
    dbVpOnly.textContent = `Only ${timeframe}`;
    dbVpBelow.textContent = `\u2264 ${timeframe}`;
    dbVpAbove.textContent = `\u2265 ${timeframe}`;
    dbVisPop.querySelector('[data-vp="all"]').classList.toggle("active", visSet.size === ALL_TFS.length);
    dbVpOnly.classList.toggle("active", sameSet([timeframe]));
    dbVpBelow.classList.toggle("active", curIdx > 0 && sameSet(ALL_TFS.slice(0, curIdx + 1)));
    dbVpAbove.classList.toggle("active", curIdx < ALL_TFS.length - 1 && sameSet(ALL_TFS.slice(curIdx)));
    for (const grp of MA_TF_GROUPS) {
      const chk = dbVisGroups.querySelector(`[data-vgrp="${grp.key}"]`);
      if (!chk) continue;
      const inGrp = grp.tfs.filter((tf) => visSet.has(tf)).length;
      chk.checked = inGrp === grp.tfs.length;
      chk.indeterminate = inGrp > 0 && inGrp < grp.tfs.length;
      const wouldEmpty = inGrp === grp.tfs.length && visSet.size === inGrp;
      chk.disabled = wouldEmpty;
      chk.title = wouldEmpty ? "At least one timeframe must stay visible" : `Toggle all ${grp.label.toLowerCase()} timeframes`;
    }
    dbVisGroups.querySelectorAll("[data-vtf]").forEach((b) => {
      const tf = b.dataset.vtf;
      const on = visSet.has(tf);
      b.classList.toggle("active", on);
      b.classList.toggle("cur", tf === timeframe);
      b.disabled = on && visSet.size === 1;
      b.title = b.disabled ? "At least one timeframe must stay visible" : (tf === timeframe ? `${tf} (current)` : tf);
    });
    const info = fmtDrawingVis(d);
    dbVisMeta.textContent = !visSet.has(timeframe)
      ? `${info.tip} (hidden here)`
      : info.tip;
  }

  function applyDrawingTfs(nextList) {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || d.type === "note") return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "change visibility"); return; }
    const norm = normalizeDrawingTfs(nextList);
    if (norm === null) return;
    const prevKey = Array.isArray(d.tfs) ? d.tfs.join(",") : "";
    const nextKey = norm.length === 0 ? "" : norm.join(",");
    if (prevKey === nextKey) return;
    pushUndo();
    if (norm.length === 0) delete d.tfs;
    else d.tfs = norm;
    saveDrawings();
    syncDrawBar();
    scheduleDraw();
  }

  function syncDrawVisOpenState() {
    const isOpen = Boolean(dbVisPop && !dbVisPop.hidden);
    if (dbVisBtn) dbVisBtn.setAttribute("aria-expanded", String(isOpen));
    if (drawBar) drawBar.classList.toggle("vis-open", isOpen);
  }

  function openDrawVisPop() {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || d.type === "note" || drawHidden || !dbVisPop) return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "change visibility"); return; }
    const wasHidden = dbVisPop.hidden;
    if (_closeAllPopovers) _closeAllPopovers(wasHidden ? dbVisPop : null);
    if (!wasHidden) return;
    syncDrawVisPop(d);
    dbVisPop.hidden = false;
    const r = dbVisBtn.getBoundingClientRect();
    dbVisPop.classList.toggle("right", r.right >= 272 && (r.left > window.innerWidth - 272 || r.right > window.innerWidth * 0.55));
    syncDrawVisOpenState();
  }

  function onDrawVisPopClosed() {
    syncDrawVisOpenState();
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (d && !isDrawingVisibleOn(d)) {
      const tip = fmtDrawingVis(d).tip;
      if (openNoteId === d.id) closeNotePopover(true);
      selectedDrawId = null;
      syncDrawBar();
      showToast(`Hidden on ${timeframe} \u00b7 ${tip.charAt(0).toLowerCase()}${tip.slice(1)}`);
    }
  }

  function syncDrawBar() {
    const d = (editingNoteDraw && editingNoteDraw.id === selectedDrawId)
      ? editingNoteDraw
      : curDrawings().find((x) => x.id === selectedDrawId);
    const keepForVis = dbVisPop && !dbVisPop.hidden;
    if (!d || drawHidden || (!isDrawingVisibleOn(d) && !keepForVis)) {
      drawBar.hidden = true;
      if (dbVisPop && !dbVisPop.hidden) {
        dbVisPop.hidden = true;
      }
      syncDrawVisOpenState();
      return;
    }
    const isNote = d.type === "note";
    const isExisting = curDrawings().includes(d);
    const selfLocked = Boolean(d.locked);
    const locked = isExisting && isDrawingLocked(d);
    drawBar.hidden = false;
    drawBar.classList.toggle("is-locked", locked);
    drawBar.querySelectorAll(".swatch-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.dcol === d.color);
      b.disabled = locked;
    });
    if (dbLineGrp) dbLineGrp.hidden = isNote;
    if (dbNoteGrp) dbNoteGrp.hidden = !isNote;
    if (isNote) {
      const fs = clampNoteFontSize(d.fontSize);
      if (dbFsValBtn) dbFsValBtn.textContent = `${fs}px`;
      if (dbFsDecBtn) dbFsDecBtn.disabled = locked;
      if (dbFsValBtn) dbFsValBtn.disabled = locked;
      if (dbFsIncBtn) dbFsIncBtn.disabled = locked;
      if (dbNoteEditBtn) {
        dbNoteEditBtn.disabled = locked;
        dbNoteEditBtn.title = t(locked ? "Note is locked \u2014 unlock to edit" : "Edit note text");
      }
    } else {
      drawBar.querySelectorAll("[data-dw]").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.dw) === (d.width || 1.5));
        b.disabled = locked;
      });
      drawBar.querySelectorAll("[data-ds]").forEach((b) => {
        b.classList.toggle("active", b.dataset.ds === (d.style || "solid"));
        b.disabled = locked;
      });
    }
    const isChan = d.type === "channel";
    const isPat = typeof isPatternType === "function" && isPatternType(d.type);
    if (dbPatTgtBtn) {
      dbPatTgtBtn.hidden = !isPat;
      if (isPat) {
        const showTgt = d.showTarget !== false;
        dbPatTgtBtn.classList.toggle("active", showTgt);
        dbPatTgtBtn.disabled = locked;
        dbPatTgtBtn.textContent = t("Target");
        dbPatTgtBtn.title = t(showTgt ? "Hide measured-move target level" : "Show measured-move target level (dotted line)");
      }
    }
    if (dbPatDirBtn) {
      const isSym = d.type === "stri";
      dbPatDirBtn.hidden = !isSym;
      if (isSym) {
        const dir = patternEffectiveDir(d);
        dbPatDirBtn.textContent = dir > 0 ? `\u25b2 ${t("Up")}` : `\u25bc ${t("Down")}`;
        dbPatDirBtn.classList.toggle("active", dir < 0);
        dbPatDirBtn.disabled = locked;
        dbPatDirBtn.title = t("Flip breakout target direction (Up / Down)");
      }
    }
    const canExt = d.type === "trend" || d.type === "ray" || d.type === "ptarget" || isPat;
    dbExtBtn.hidden = !canExt;
    if (canExt) {
      const extOn = d.type === "ray" || (isPat ? d.extend !== false : Boolean(d.extend));
      dbExtBtn.classList.toggle("active", extOn);
      dbExtBtn.disabled = locked;
      dbExtBtn.title = t(
        d.type === "ptarget" ? "Extend neck right & target level left/right"
          : isPat ? "Extend pattern lines right & dotted target level left/right"
          : "Extend line right"
      );
    }
    if (dbExtLBtn && dbExtRBtn) {
      dbExtLBtn.hidden = !isChan;
      dbExtRBtn.hidden = !isChan;
      if (isChan) {
        const ef = channelExtFlags(d);
        dbExtLBtn.classList.toggle("active", ef.left);
        dbExtRBtn.classList.toggle("active", ef.right);
        dbExtLBtn.disabled = locked;
        dbExtRBtn.disabled = locked;
      }
    }
    if (dbVisBtn) {
      if (isNote) {
        const ntf = noteTimeframe(d);
        if (dbVisPop && !dbVisPop.hidden) {
          dbVisPop.hidden = true;
          syncDrawVisOpenState();
        }
        dbVisBtn.textContent = ntf;
        dbVisBtn.title = `Notes are only visible on the timeframe where they were added (${ntf})`;
        dbVisBtn.classList.remove("active");
        dbVisBtn.classList.add("db-locked");
        dbVisBtn.disabled = true;
        dbVisBtn.setAttribute("aria-disabled", "true");
      } else {
        const vis = fmtDrawingVis(d);
        dbVisBtn.textContent = t(vis.short);
        dbVisBtn.classList.toggle("active", vis.custom);
        dbVisBtn.classList.toggle("db-locked", locked);
        dbVisBtn.disabled = locked;
        if (locked) {
          if (dbVisPop && !dbVisPop.hidden) {
            dbVisPop.hidden = true;
            syncDrawVisOpenState();
          }
          dbVisBtn.title = `${t(vis.tip)} \u00b7 ${t("Unlock to change")}`;
          dbVisBtn.setAttribute("aria-disabled", "true");
        } else {
          dbVisBtn.title = `${t(vis.tip)} \u00b7 ${t("Click to change")}`;
          dbVisBtn.removeAttribute("aria-disabled");
          if (keepForVis) syncDrawVisPop(d);
        }
      }
    }
    if (dbLayerBtn) {
      const isBehind = drawingLayer(d) === "behind";
      dbLayerBtn.disabled = locked;
      dbLayerBtn.classList.toggle("active", isBehind);
      dbLayerBtn.setAttribute("aria-pressed", String(isBehind));
      if (dbLayerLbl) dbLayerLbl.textContent = t(isBehind ? "Behind" : "Front");
      if (locked) {
        dbLayerBtn.title = t(`Layer: ${isBehind ? "Behind" : "On top of"} candle bars \u00b7 Unlock to change`);
      } else {
        dbLayerBtn.title = t(isBehind
          ? "Layer: Behind candle bars \u2014 click to bring on top of bars"
          : "Layer: On top of candle bars \u2014 click to send behind bars");
      }
    }
    if (dbLockBtn) {
      dbLockBtn.disabled = !isExisting;
      dbLockBtn.classList.toggle("active", selfLocked);
      dbLockBtn.setAttribute("aria-pressed", String(selfLocked));
      if (dbLockLbl) dbLockLbl.textContent = t(selfLocked ? "Locked" : "Lock");
      if (!isExisting) {
        dbLockBtn.title = t("Save note first to lock");
      } else if (selfLocked && drawLocked) {
        dbLockBtn.title = t("Unlock this drawing (global 'Lock all drawings' is also active)");
      } else if (selfLocked) {
        dbLockBtn.title = t("Unlock drawing to allow changes");
      } else if (drawLocked) {
        dbLockBtn.title = t("Lock this drawing individually (global 'Lock all drawings' is currently active)");
      } else {
        dbLockBtn.title = t("Lock drawing (prevent changes until unlocked)");
      }
    }
    if (dbCloneBtn) dbCloneBtn.disabled = !isExisting;
    if (dbDelBtn) {
      dbDelBtn.disabled = locked;
      dbDelBtn.title = t(locked ? "Drawing is locked \u2014 unlock to delete" : "Delete (Del)");
    }
  }

  function applyDash(style, w) {
    if (style === "dashed") ctx.setLineDash([6 + w, 4]);
    else if (style === "dotted") ctx.setLineDash([Math.max(1.5, w), 3]);
    else ctx.setLineDash([]);
  }

  function distToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-6) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function channelExtFlags(d) {
    if (typeof d.extendLeft === "boolean" || typeof d.extendRight === "boolean") {
      return { left: Boolean(d.extendLeft), right: Boolean(d.extendRight) };
    }
    return { left: false, right: Boolean(d.extend) };
  }

  function channelGeom(d, priceToY, idxToX, plotW) {
    const x1 = idxToX(tsToIdx(d.p1.ts)), y1 = priceToY(d.p1.price);
    const x2 = idxToX(tsToIdx(d.p2.ts)), y2 = priceToY(d.p2.price);
    const p3 = d.p3 || d.p2;
    const x3 = idxToX(tsToIdx(p3.ts)), y3 = priceToY(p3.price);
    const dx = x2 - x1;
    const t3 = Math.abs(dx) > 1e-4 ? (x3 - x1) / dx : 0.5;
    const offY = y3 - (y1 + t3 * (y2 - y1));
    const x1Less = x1 <= x2;
    const lx = x1Less ? x1 : x2, ly = x1Less ? y1 : y2;
    const rx = x1Less ? x2 : x1, ry = x1Less ? y2 : y1;
    let sx = lx, sy = ly, ex = rx, ey = ry;
    if (Math.abs(dx) > 1e-4 && plotW > 0) {
      const ef = channelExtFlags(d);
      if (ef.left && lx > -20) {
        sx = -20;
        sy = y1 + ((sx - x1) / dx) * (y2 - y1);
      }
      if (ef.right && rx < plotW + 20) {
        ex = plotW + 20;
        ey = y1 + ((ex - x1) / dx) * (y2 - y1);
      }
    }
    return { x1, y1, x2, y2, sx, sy, ex, ey, offY };
  }

  const PTARGET_PT_NAMES = ["top", "left", "right", "break"];

  function projectBreakOntoNeck(pL, pR, pt, dc) {
    if (!pt || !pL || !pR || !dc) return pt ? clonePt(pt) : { ts: 0, price: 0 };
    const xL = dc.idxToX(tsToIdx(pL.ts)), yL = dc.priceToY(pL.price);
    const xR = dc.idxToX(tsToIdx(pR.ts)), yR = dc.priceToY(pR.price);
    const dx = xR - xL;
    if (Math.abs(dx) <= 1e-4) return { ts: pL.ts, price: pt.price };
    const xB = dc.idxToX(tsToIdx(pt.ts));
    const yB = yL + ((xB - xL) / dx) * (yR - yL);
    let price = pt.price;
    if (typeof dc.yToPrice === "function" && Number.isFinite(yB)) {
      price = scaleMode === "log" ? Math.max(1e-12, dc.yToPrice(yB)) : dc.yToPrice(yB);
    }
    return { ts: pt.ts, price };
  }

  function priceTargetGeom(d, priceToY, idxToX, yToPrice, plotW) {
    if (!d || !d.p1) return null;
    const step = Number.isInteger(d.step) ? d.step : 4;
    const pT = d.p1;
    const pL = d.p2 || pT;
    const pR = d.p3 || pL;
    const pB = d.p4 || pR;
    const xT = idxToX(tsToIdx(pT.ts)), yT = priceToY(pT.price);
    const xL = idxToX(tsToIdx(pL.ts)), yL = priceToY(pL.price);
    const xR = idxToX(tsToIdx(pR.ts)), yR = priceToY(pR.price);
    const dx = xR - xL;
    const isVert = Math.abs(dx) <= 1e-4;
    const yNeckAt = (x) => (!isVert ? yL + ((x - xL) / dx) * (yR - yL) : (yL + yR) * 0.5);
    // Always constrain "break" onto the "neck" line or its extension.
    const rawXB = idxToX(tsToIdx(pB.ts)), rawYB = priceToY(pB.price);
    const xB = isVert ? xL : rawXB;
    const yB = isVert ? rawYB : yNeckAt(xB);
    let breakPrice = pB.price;
    if (!isVert && typeof yToPrice === "function" && Number.isFinite(yB)) {
      breakPrice = scaleMode === "log" ? Math.max(1e-12, yToPrice(yB)) : yToPrice(yB);
    }
    const yNeckT = yNeckAt(xT);
    const hY = yNeckT - yT;
    const yTarget = yB + hY;
    let ex = xR, ey = yR;
    if (d.extend && !isVert && plotW > 0) {
      ex = dx >= 0 ? plotW + 20 : -20;
      ey = yNeckAt(ex);
    }
    const minNx = Math.min(xL, ex), maxNx = Math.max(xL, ex);
    let breakGuideX = null, breakGuideY = null;
    if (step >= 3) {
      if (!isVert && (xB < minNx - 0.5 || xB > maxNx + 0.5)) {
        if (Math.abs(xB - xL) <= Math.abs(xB - ex)) { breakGuideX = xL; breakGuideY = yL; }
        else { breakGuideX = ex; breakGuideY = ey; }
      } else if (isVert) {
        const minNy = Math.min(yL, yR), maxNy = Math.max(yL, yR);
        if (yB < minNy - 0.5) { breakGuideX = xL; breakGuideY = minNy; }
        else if (yB > maxNy + 0.5) { breakGuideX = xL; breakGuideY = maxNy; }
      }
    }
    let guideX = null, guideY = null;
    if (step >= 2 && !isVert && (xT < minNx - 0.5 || xT > maxNx + 0.5)) {
      const gx = Math.abs(xT - xL) <= Math.abs(xT - ex) ? xL : ex;
      const gy = gx === xL ? yL : ey;
      // Skip duplicate faint guide if break's dotted extension already covers xT on the same side.
      const coveredByBreak = breakGuideX !== null && breakGuideX === gx && (
        (gx === minNx && xB <= xT + 0.5) || (gx === maxNx && xB >= xT - 0.5)
      );
      if (!coveredByBreak) { guideX = gx; guideY = gy; }
    }
    let targetPrice = breakPrice;
    if (typeof yToPrice === "function" && Number.isFinite(yTarget)) {
      targetPrice = yToPrice(yTarget);
    }
    const targetSx = d.extend && plotW > 0 ? Math.min(xB - 10, -20) : xB - 10;
    const targetEx = d.extend && plotW > 0 ? Math.max(xB + 10, plotW + 20) : xB + 10;
    return {
      step, pT, pL, pR, pB, breakPrice, extRight: Boolean(d.extend),
      xT, yT, xL, yL, xR, yR, xB, yB,
      ex, ey, yNeckT, hY, yTarget, targetSx, targetEx,
      guideX, guideY, breakGuideX, breakGuideY, targetPrice,
    };
  }

  function buildTargetLabelBox(g, L, allowEdgeFallback = false) {
    if (!g || !Number.isFinite(g.xB) || !Number.isFinite(g.yB) || !Number.isFinite(g.yTarget) || !Number.isFinite(g.targetPrice)) return null;
    const minY = Math.min(g.yB, g.yTarget), maxY = Math.max(g.yB, g.yTarget);
    const inX = g.xB >= -40 && g.xB <= L.plotW + 40;
    const arrowYVis = maxY >= L.priceTop && minY <= L.priceBottom;
    const targetYVis = g.yTarget >= L.priceTop && g.yTarget <= L.priceBottom;
    const anchorAtBreak = inX && arrowYVis;
    const anchorAtEdge = !anchorAtBreak && Boolean(allowEdgeFallback) && (g.xB < -40 || g.xB > L.plotW + 40) && targetYVis;
    if (!anchorAtBreak && !anchorAtEdge) return null;
    const bp = g.breakPrice;
    const tp = g.targetPrice;
    const diff = tp - bp;
    const pct = bp > 0 ? (diff / bp) * 100 : 0;
    const refP = Math.max(Math.abs(bp), Math.abs(tp));
    const tpStr = tp < 0 ? `-${fmtPriceFull(-tp)}` : fmtPriceFull(tp);
    const chgStr = `${fmtPriceSigned(diff, refP)} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
    const line1 = `${tpStr} \u00b7 ${chgStr}`;
    const curPrice = typeof currentProjBasePrice === "function"
      ? currentProjBasePrice()
      : (REAL_N > 0 && DATA[REAL_N - 1] ? DATA[REAL_N - 1][4] : NaN);
    let line2 = "";
    let curDiff = NaN;
    let curPct = NaN;
    let curChgStr = "";
    if (Number.isFinite(curPrice) && curPrice > 0) {
      curDiff = tp - curPrice;
      curPct = (curDiff / curPrice) * 100;
      const curRefP = Math.max(Math.abs(curPrice), Math.abs(tp));
      curChgStr = `${fmtPriceSigned(curDiff, curRefP)} (${curDiff >= 0 ? "+" : ""}${curPct.toFixed(2)}%)`;
      const prefix = typeof isZh === "function" && isZh() ? "\u8ddd\u73b0\u4ef7" : "From now";
      line2 = `${prefix}: ${curChgStr}`;
    }
    ctx.save();
    ctx.font = `600 11px ${COLORS.mono}`;
    const pw = Math.ceil(ctx.measureText(line1).width) + 6;
    ctx.restore();
    const ph = 18;
    const down = g.yTarget >= g.yB;
    const rawPx = anchorAtBreak ? (g.xB - pw * 0.5) : (L.plotW - pw - 6);
    const px = Math.max(4, Math.min(L.plotW - pw - 4, rawPx));
    const pyBox = Math.max(L.priceTop + 4, Math.min(L.priceBottom - ph - 4, down ? g.yTarget + 5 : g.yTarget - ph - 5));
    const lbl = line1;
    const hoverLbl = line2 ? `${line1}\n${line2}` : line1;
    return { lbl, hoverLbl, line1, line2, tpStr, chgStr, curChgStr, curPrice, curDiff, curPct, diff, pct, px, py: pyBox, pw, ph };
  }

  function drawTargetLabelBox(box, col) {
    if (!box) return;
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = `600 11px ${COLORS.mono}`;
    ctx.fillStyle = col;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(box.lbl, box.px + box.pw * 0.5, box.py + box.ph * 0.5 + 0.5);
    ctx.restore();
  }

  function priceTargetLabelBox(g, L) {
    return buildTargetLabelBox(g, L, Boolean(g && g.extRight));
  }

  function drawSmallDrawTag(text, cx, cy, col, L) {
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    if (cx < 0 || cx > L.plotW || cy < L.priceTop || cy > L.priceBottom) return;
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = `600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const tw = Math.ceil(ctx.measureText(text).width) + 4;
    const th = 14;
    const x = Math.max(2, Math.min(L.plotW - tw - 2, Math.round(cx - tw * 0.5)));
    const y = Math.max(L.priceTop + 2, Math.min(L.priceBottom - th - 2, Math.round(cy - th * 0.5)));
    ctx.fillStyle = col;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + tw * 0.5, y + th * 0.5 + 0.5);
    ctx.restore();
  }

  function paneForNote(d, dc) {
    if (!dc || !dc.panes) return null;
    const pid = d && typeof d.pane === "string" && d.pane ? d.pane : "price";
    return dc.panes[pid] || null;
  }

  function paneAtY(y, dc) {
    if (!dc || !dc.panes) return null;
    for (const pid of Object.keys(dc.panes)) {
      const p = dc.panes[pid];
      if (p && p.h > 0 && y >= p.top && y <= p.bottom) return p;
    }
    return null;
  }

  function noteMarkerGeom(d, dc) {
    const pane = paneForNote(d, dc);
    if (!pane || !d || !d.p1) return null;
    const x = dc.idxToX(tsToIdx(d.p1.ts));
    const y = pane.toY(d.p1.price);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const bw = 20, bh = 16, tail = 4;
    const flip = (y - pane.top) < (bh + tail + 4) && (pane.bottom - y) >= (bh + tail + 2);
    const bx = Math.round(x - bw * 0.5);
    const by = Math.round(flip ? y + tail : y - bh - tail);
    return { x, y, bx, by, bw, bh, tail, flip, pane };
  }

  function snapNotePoint(x, y, dc, fallbackPane = null) {
    const pane = paneAtY(y, dc) || fallbackPane;
    if (!pane) return null;
    const clampedY = Math.max(pane.top + 3, Math.min(pane.bottom - 3, y));
    if (pane.id === "price") {
      const pt = snapPoint(x, clampedY);
      return { pane: "price", p1: { ts: pt.ts, price: pt.price } };
    }
    const idx = Math.round(dc.xToFracIdx(x));
    const ts = idxToTs(idx);
    const val = pane.fromY(clampedY);
    if (!Number.isFinite(val)) return null;
    return { pane: pane.id, p1: { ts, price: val } };
  }

  function drawingHandles(d, dc) {
    if (d.type === "note") return [];
    const tx = (ts) => dc.idxToX(tsToIdx(ts));
    const py = (p) => dc.priceToY(p);
    if (d.type === "hline") return [{ x: dc.L.plotW * 0.5, y: py(d.p1.price) }];
    if (d.type === "hray" || d.type === "text") return [{ x: tx(d.p1.ts), y: py(d.p1.price) }];
    if (d.type === "vline") {
      const topY = dc.L.topY !== undefined ? dc.L.topY : dc.L.priceTop;
      const midY = dc.L.priceH > 0 ? (dc.L.priceTop + dc.L.priceBottom) * 0.5 : (topY + dc.L.axisY) * 0.5;
      return [{ x: tx(d.p1.ts), y: midY }];
    }
    if (d.type === "trend" || d.type === "ray" || d.type === "prange") {
      return [{ x: tx(d.p1.ts), y: py(d.p1.price) }, { x: tx(d.p2.ts), y: py(d.p2.price) }];
    }
    if (d.type === "channel") {
      const g = channelGeom(d, dc.priceToY, dc.idxToX, dc.L.plotW);
      if (d.step === 1) return [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }];
      const mx = (g.x1 + g.x2) * 0.5, my = (g.y1 + g.y2) * 0.5;
      if (d.step === 2) return [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }, { x: mx, y: my + g.offY }];
      return [
        { x: g.x1, y: g.y1 },
        { x: g.x2, y: g.y2 },
        { x: mx, y: my },
        { x: g.x1, y: g.y1 + g.offY },
        { x: g.x2, y: g.y2 + g.offY },
        { x: mx, y: my + g.offY },
      ];
    }
    if (d.type === "ptarget") {
      const g = priceTargetGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
      if (!g) return [];
      const hs = [{ x: g.xT, y: g.yT }];
      if (d.p2) hs.push({ x: g.xL, y: g.yL });
      if (g.step >= 2 && d.p3) hs.push({ x: g.xR, y: g.yR });
      if (g.step >= 3 && d.p4) hs.push({ x: g.xB, y: g.yB });
      return hs;
    }
    if (typeof isPatternType === "function" && isPatternType(d.type)) {
      return patternHandles(d, dc);
    }
    return [];
  }

  function prangeLabelBox(d, lx, rx, ty, by, L) {
    const up = d.p2.price >= d.p1.price;
    const midX = Math.floor((lx + rx) * 0.5) + 0.5;
    if (!Number.isFinite(midX) || !Number.isFinite(ty) || !Number.isFinite(by)) return null;
    if (rx < 0 || lx > L.plotW || midX < -10 || midX > L.plotW + 10 || by < L.priceTop || ty > L.priceBottom) return null;
    const diff = d.p2.price - d.p1.price;
    const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0;
    const lbl = `${fmtPriceSigned(diff, Math.max(d.p1.price, d.p2.price))} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
    ctx.save();
    ctx.font = `600 11px ${COLORS.mono}`;
    const pw = Math.ceil(ctx.measureText(lbl).width) + 6;
    ctx.restore();
    const ph = 18;
    const px = Math.max(4, Math.min(L.plotW - pw - 4, midX - pw * 0.5));
    const pyBox = Math.max(L.priceTop + 4, Math.min(L.priceBottom - ph - 4, up ? ty - ph - 4 : by + 4));
    return { lbl, px, py: pyBox, pw, ph, midX };
  }

  function hitTestDrawing(d, mx, my, dc) {
    const tx = (ts) => dc.idxToX(tsToIdx(ts));
    const py = (p) => dc.priceToY(p);
    const L = dc.L;
    if (mx < 0 || mx > L.plotW) return null;
    if (d.type === "note") {
      const g = noteMarkerGeom(d, dc);
      if (!g) return null;
      if (my < g.pane.top || my > g.pane.bottom) return null;
      if (mx >= g.bx - 3 && mx <= g.bx + g.bw + 3 && my >= g.by - 3 && my <= g.by + g.bh + 3) {
        return { kind: "body" };
      }
      if (Math.hypot(mx - g.x, my - g.y) <= 9) return { kind: "body" };
      return null;
    }
    if (d.type === "vline") {
      const topY = L.topY !== undefined ? L.topY : L.priceTop;
      if (my < topY || my > L.axisY) return null;
    } else if (L.priceH <= 0 || my < L.priceTop || my > L.priceTop + L.priceH) {
      return null;
    }
    if (!isDrawingLocked(d)) {
      const handles = drawingHandles(d, dc);
      for (let i = handles.length - 1; i >= 0; i--) {
        if (Math.hypot(mx - handles[i].x, my - handles[i].y) <= 8) return { kind: "handle", idx: i };
      }
    } else if (d.locked || d.id === selectedDrawId) {
      const anch = drawingLockAnchor(d, L, dc.priceToY, dc.idxToX);
      if (anch && Math.hypot(mx - anch.x, my - anch.y) <= 10) return { kind: "body" };
    }
    const tol = 7;
    if (d.type === "hline") return Math.abs(my - py(d.p1.price)) <= tol ? { kind: "body" } : null;
    if (d.type === "hray") return mx >= tx(d.p1.ts) - tol && Math.abs(my - py(d.p1.price)) <= tol ? { kind: "body" } : null;
    if (d.type === "vline") return Math.abs(mx - tx(d.p1.ts)) <= tol ? { kind: "body" } : null;
    if (d.type === "trend" || d.type === "ray") {
      const x1 = tx(d.p1.ts), y1 = py(d.p1.price), x2 = tx(d.p2.ts), y2 = py(d.p2.price);
      let ex = x2, ey = y2;
      if ((d.type === "ray" || d.extend) && Math.abs(x2 - x1) > 1e-4) {
        const dir = x2 >= x1 ? 1 : -1;
        ex = dir > 0 ? L.plotW + 20 : -20;
        ey = y1 + ((ex - x1) / (x2 - x1)) * (y2 - y1);
      }
      return distToSeg(mx, my, x1, y1, ex, ey) <= tol ? { kind: "body" } : null;
    }
    if (d.type === "prange") {
      const x1 = tx(d.p1.ts), x2 = tx(d.p2.ts), y1 = py(d.p1.price), y2 = py(d.p2.price);
      const lx = Math.min(x1, x2), rx = Math.max(x1, x2), ty = Math.min(y1, y2), by = Math.max(y1, y2);
      const midX = Math.floor((lx + rx) * 0.5) + 0.5;
      if (
        distToSeg(mx, my, lx, y1, rx, y1) <= tol ||
        distToSeg(mx, my, lx, y2, rx, y2) <= tol ||
        (by - ty >= 6 && distToSeg(mx, my, midX, y1, midX, y2) <= tol)
      ) return { kind: "body" };
      const box = prangeLabelBox(d, lx, rx, ty, by, L);
      if (box && mx >= box.px - 2 && mx <= box.px + box.pw + 2 && my >= box.py - 2 && my <= box.py + box.ph + 2) {
        return { kind: "body" };
      }
      return null;
    }
    if (d.type === "channel") {
      const g = channelGeom(d, dc.priceToY, dc.idxToX, L.plotW);
      if (
        distToSeg(mx, my, g.sx, g.sy, g.ex, g.ey) <= tol ||
        (Math.abs(g.offY) > 0.5 && distToSeg(mx, my, g.sx, g.sy + g.offY, g.ex, g.ey + g.offY) <= tol) ||
        (Math.abs(g.offY) > 4 && distToSeg(mx, my, g.sx, g.sy + g.offY * 0.5, g.ex, g.ey + g.offY * 0.5) <= tol)
      ) return { kind: "body" };
      return null;
    }
    if (d.type === "ptarget") {
      const g = priceTargetGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, L.plotW);
      if (!g) return null;
      if (
        (g.step >= 2 && distToSeg(mx, my, g.xL, g.yL, g.ex, g.ey) <= tol) ||
        (g.breakGuideX !== null && distToSeg(mx, my, g.breakGuideX, g.breakGuideY, g.xB, g.yB) <= tol) ||
        (g.guideX !== null && distToSeg(mx, my, g.guideX, g.guideY, g.xT, g.yNeckT) <= tol) ||
        (g.step >= 2 && distToSeg(mx, my, g.xT, g.yT, g.xT, g.yNeckT) <= tol) ||
        (g.step >= 3 && distToSeg(mx, my, g.xB, g.yB, g.xB, g.yTarget) <= tol) ||
        (g.step >= 3 && distToSeg(mx, my, g.targetSx, g.yTarget, g.targetEx, g.yTarget) <= tol)
      ) return { kind: "body" };
      if (g.step >= 3) {
        const box = priceTargetLabelBox(g, L);
        if (box && mx >= box.px - 2 && mx <= box.px + box.pw + 2 && my >= box.py - 2 && my <= box.py + box.ph + 2) {
          return { kind: "body" };
        }
      }
      return null;
    }
    if (typeof isPatternType === "function" && isPatternType(d.type)) {
      return hitTestPattern(d, mx, my, dc);
    }
    if (d.type === "text") {
      const x = tx(d.p1.ts), y = py(d.p1.price);
      ctx.save();
      ctx.font = `500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const tw = ctx.measureText(d.text || "Note").width + 8;
      ctx.restore();
      return mx >= x - 2 && mx <= x + tw + 2 && my >= y - 18 && my <= y + 6 ? { kind: "body" } : null;
    }
    return null;
  }

  function drawCanvasLockBadge(cx, cy, selected) {
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const sz = selected ? 16 : 13;
    const half = sz * 0.5;
    const x = Math.round(cx - half) + 0.5;
    const y = Math.round(cy - half) + 0.5;
    const r = selected ? 4 : 3.5;
    ctx.save();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + sz - r, y);
    ctx.quadraticCurveTo(x + sz, y, x + sz, y + r);
    ctx.lineTo(x + sz, y + sz - r);
    ctx.quadraticCurveTo(x + sz, y + sz, x + sz - r, y + sz);
    ctx.lineTo(x + r, y + sz);
    ctx.quadraticCurveTo(x, y + sz, x, y + sz - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fillStyle = selected ? "#e0f2fe" : "rgba(255, 255, 255, 0.94)";
    ctx.fill();
    ctx.strokeStyle = selected ? "#0284c7" : "#94a3b8";
    ctx.lineWidth = selected ? 1.25 : 1;
    ctx.stroke();

    const s = selected ? 1 : 0.8;
    ctx.strokeStyle = selected ? "#0369a1" : "#475569";
    ctx.fillStyle = selected ? "#0369a1" : "#475569";
    ctx.lineWidth = selected ? 1.3 : 1.1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.arc(cx, cy - 1.2 * s, 2.2 * s, Math.PI, 0, false);
    ctx.stroke();
    const bw = 6.6 * s, bh = 4.6 * s;
    ctx.fillRect(cx - bw * 0.5, cy - 0.8 * s, bw, bh);
    ctx.restore();
  }

  function drawingLockAnchor(d, L, priceToY, idxToX) {
    const tx = (ts) => idxToX(tsToIdx(ts));
    const py = (p) => priceToY(p);
    if (d.type === "hline") return { x: Math.max(18, L.plotW - 22), y: py(d.p1.price) };
    if (d.type === "hray") return { x: Math.max(14, Math.min(L.plotW - 18, tx(d.p1.ts) + 14)), y: py(d.p1.price) };
    if (d.type === "vline") return { x: tx(d.p1.ts), y: (L.topY !== undefined ? L.topY : L.priceTop) + 16 };
    if (d.type === "trend" || d.type === "ray") {
      return { x: (tx(d.p1.ts) + tx(d.p2.ts)) * 0.5, y: (py(d.p1.price) + py(d.p2.price)) * 0.5 };
    }
    if (d.type === "channel") {
      const g = channelGeom(d, priceToY, idxToX, L.plotW);
      return { x: (g.x1 + g.x2) * 0.5, y: (g.y1 + g.y2) * 0.5 };
    }
    if (d.type === "prange") {
      return { x: (tx(d.p1.ts) + tx(d.p2.ts)) * 0.5, y: Math.min(py(d.p1.price), py(d.p2.price)) };
    }
    if (d.type === "ptarget") {
      const g = priceTargetGeom(d, priceToY, idxToX, lastDrawCtx && lastDrawCtx.yToPrice, L.plotW);
      if (!g) return null;
      return { x: (g.xL + g.xR) * 0.5, y: (g.yL + g.yR) * 0.5 };
    }
    if (typeof isPatternType === "function" && isPatternType(d.type)) {
      const g = patternGeom(d, priceToY, idxToX, lastDrawCtx && lastDrawCtx.yToPrice, L.plotW);
      return g ? g.lockAnchor : null;
    }
    if (d.type === "text") return { x: tx(d.p1.ts) - 8, y: py(d.p1.price) - 6 };
    return null;
  }

  function hexAlpha(hex, a) {
    if (!hex || hex[0] !== "#" || hex.length !== 7) return `rgba(2,132,199,${a})`;
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${a})`;
  }

  function renderOneDrawing(d, L, priceToY, idxToX, isSel, drawSelChrome = true) {
    const tx = (ts) => idxToX(tsToIdx(ts));
    const py = (p) => priceToY(p);
    const col = d.color || "#0284c7";
    const lw = d.width || 1.5;
    let ptGeom = null;
    let patGeom = null;

    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    applyDash(d.style || "solid", lw);

    if (d.type === "vline") {
      const topY = L.topY !== undefined ? L.topY : L.priceTop;
      const x = Math.floor(tx(d.p1.ts)) + 0.5;
      if (x >= 0 && x <= L.plotW) {
        ctx.beginPath(); ctx.moveTo(x, topY); ctx.lineTo(x, L.axisY); ctx.stroke();
      }
      ctx.restore();
    } else {
      if (L.priceH <= 0) { ctx.restore(); return; }
      ctx.beginPath(); ctx.rect(0, L.priceTop, L.plotW, L.priceH); ctx.clip();
      if (d.type === "hline" || d.type === "hray") {
        const y = Math.floor(py(d.p1.price)) + 0.5;
        const x0 = d.type === "hray" ? tx(d.p1.ts) : 0;
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(L.plotW, y); ctx.stroke();
      } else if (d.type === "trend" || d.type === "ray") {
        const x1 = tx(d.p1.ts), y1 = py(d.p1.price), x2 = tx(d.p2.ts), y2 = py(d.p2.price);
        let ex = x2, ey = y2;
        if ((d.type === "ray" || d.extend) && Math.abs(x2 - x1) > 1e-4) {
          ex = x2 >= x1 ? L.plotW + 20 : -20;
          ey = y1 + ((ex - x1) / (x2 - x1)) * (y2 - y1);
        }
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(ex, ey); ctx.stroke();
      } else if (d.type === "channel") {
        const g = channelGeom(d, priceToY, idxToX, L.plotW);
        ctx.beginPath();
        ctx.moveTo(g.sx, g.sy); ctx.lineTo(g.ex, g.ey);
        if (Math.abs(g.offY) > 0.5) {
          ctx.moveTo(g.sx, g.sy + g.offY); ctx.lineTo(g.ex, g.ey + g.offY);
        }
        ctx.stroke();
        if (Math.abs(g.offY) > 4) {
          ctx.save();
          ctx.strokeStyle = hexAlpha(col, 0.6);
          ctx.lineWidth = Math.max(1, lw * 0.75);
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(g.sx, g.sy + g.offY * 0.5);
          ctx.lineTo(g.ex, g.ey + g.offY * 0.5);
          ctx.stroke();
          ctx.restore();
        }
      } else if (d.type === "prange") {
        const x1 = tx(d.p1.ts), x2 = tx(d.p2.ts), y1 = py(d.p1.price), y2 = py(d.p2.price);
        const lx = Math.min(x1, x2), rx = Math.max(x1, x2);
        const ty = Math.min(y1, y2), by = Math.max(y1, y2), rh = by - ty;
        const up = d.p2.price >= d.p1.price;
        ctx.beginPath();
        ctx.moveTo(lx, Math.floor(y1) + 0.5); ctx.lineTo(rx, Math.floor(y1) + 0.5);
        ctx.moveTo(lx, Math.floor(y2) + 0.5); ctx.lineTo(rx, Math.floor(y2) + 0.5);
        ctx.stroke();
        const midX = Math.floor((lx + rx) * 0.5) + 0.5;
        if (rh >= 6) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.lineWidth = Math.max(1, lw);
          ctx.beginPath();
          ctx.moveTo(midX, y1); ctx.lineTo(midX, y2);
          if (rh >= 12) {
            const dir = y2 < y1 ? -1 : 1;
            ctx.moveTo(midX - 4, y2 - dir * 5);
            ctx.lineTo(midX, y2);
            ctx.lineTo(midX + 4, y2 - dir * 5);
          }
          ctx.stroke();
          ctx.restore();
        }
        const box = prangeLabelBox(d, lx, rx, ty, by, L);
        if (box) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.font = `600 11px ${COLORS.mono}`;
          ctx.fillStyle = col;
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(box.lbl, box.px + box.pw * 0.5, box.py + box.ph * 0.5 + 0.5);
          ctx.restore();
        }
      } else if (d.type === "ptarget") {
        const g = priceTargetGeom(d, priceToY, idxToX, lastDrawCtx && lastDrawCtx.yToPrice, L.plotW);
        ptGeom = g;
        if (g) {
          if (g.step === 1) {
            ctx.save();
            ctx.strokeStyle = hexAlpha(col, 0.45);
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(g.xT, g.yT);
            ctx.lineTo(g.xL, g.yL);
            ctx.stroke();
            ctx.restore();
          }
          if (g.step >= 2) {
            // Optional faint dotted guide when top is outside the left..right neck span
            if (g.guideX !== null) {
              ctx.save();
              ctx.strokeStyle = hexAlpha(col, 0.4);
              ctx.lineWidth = Math.max(1, lw * 0.8);
              ctx.setLineDash([2.5, 3]);
              ctx.beginPath();
              ctx.moveTo(g.guideX, g.guideY);
              ctx.lineTo(g.xT, g.yNeckT);
              ctx.stroke();
              ctx.restore();
            }
            // "neck" line between left and right (extended if d.extend)
            ctx.beginPath();
            ctx.moveTo(g.xL, g.yL);
            ctx.lineTo(g.ex, g.ey);
            ctx.stroke();
            // Dotted extension of "neck" to "break" when "break" lies beyond the neck segment
            if (g.breakGuideX !== null) {
              ctx.save();
              ctx.strokeStyle = hexAlpha(col, 0.85);
              ctx.lineWidth = Math.max(1, lw);
              ctx.setLineDash([Math.max(1.5, lw), 3]);
              ctx.beginPath();
              ctx.moveTo(g.breakGuideX, g.breakGuideY);
              ctx.lineTo(g.xB, g.yB);
              ctx.stroke();
              ctx.restore();
            }
            // "height" vertical line from top to neck
            const hx = Math.floor(g.xT) + 0.5;
            ctx.save();
            ctx.strokeStyle = hexAlpha(col, 0.85);
            ctx.lineWidth = Math.max(1, lw);
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(hx, g.yT);
            ctx.lineTo(hx, g.yNeckT);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(g.xT, g.yNeckT, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          if (g.step >= 3) {
            // "target" vertical line from break with same height as "height"
            const bx = Math.floor(g.xB) + 0.5;
            const ty = Math.floor(g.yTarget) + 0.5;
            const absH = Math.abs(g.yTarget - g.yB);
            ctx.save();
            ctx.setLineDash([]);
            ctx.strokeStyle = col;
            ctx.lineWidth = Math.max(1, lw);
            ctx.beginPath();
            ctx.moveTo(bx, g.yB);
            ctx.lineTo(bx, g.yTarget);
            if (absH >= 12) {
              const dir = g.yTarget >= g.yB ? 1 : -1;
              ctx.moveTo(bx - 4, g.yTarget - dir * 5);
              ctx.lineTo(bx, g.yTarget);
              ctx.lineTo(bx + 4, g.yTarget - dir * 5);
            }
            ctx.moveTo(bx - 10, ty);
            ctx.lineTo(bx + 10, ty);
            ctx.stroke();
            if (d.extend) {
              const leftStart = Math.max(-20, g.targetSx);
              const leftEnd = Math.min(L.plotW + 20, bx - 10);
              const rightStart = Math.max(-20, bx + 10);
              const rightEnd = Math.min(L.plotW + 20, g.targetEx);
              const hasLeft = g.targetSx < bx - 10 && leftEnd > leftStart;
              const hasRight = g.targetEx > bx + 10 && rightEnd > rightStart;
              if (hasLeft || hasRight) {
                applyDash("dotted", lw);
                ctx.beginPath();
                if (hasLeft) {
                  ctx.moveTo(leftEnd, ty);
                  ctx.lineTo(leftStart, ty);
                }
                if (hasRight) {
                  ctx.moveTo(rightStart, ty);
                  ctx.lineTo(rightEnd, ty);
                }
                ctx.stroke();
                ctx.setLineDash([]);
              }
            }
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(g.xB, g.yB, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            // Target price, breakout move & current-price change label at end of "target" line
            const box = priceTargetLabelBox(g, L);
            if (box) drawTargetLabelBox(box, col);
          }
          if (isSel && drawSelChrome) {
            const topAbove = g.yT <= g.yNeckT;
            const targetDown = g.yTarget >= g.yB;
            drawSmallDrawTag("top", g.xT, g.yT + (g.step >= 2 ? (topAbove ? -13 : 13) : -13), col, L);
            drawSmallDrawTag("left", g.xL, g.yL + (g.step >= 2 ? (topAbove ? 13 : -13) : 13), col, L);
            if (g.step >= 2) {
              drawSmallDrawTag("right", g.xR, g.yR + (topAbove ? 13 : -13), col, L);
              if (Math.hypot(g.xR - g.xL, g.yR - g.yL) >= 44) {
                drawSmallDrawTag("neck", (g.xL + g.xR) * 0.5, (g.yL + g.yR) * 0.5 + (topAbove ? 11 : -11), col, L);
              }
              if (Math.abs(g.hY) >= 28) {
                drawSmallDrawTag("height", g.xT + 22, (g.yT + g.yNeckT) * 0.5, col, L);
              }
            }
            if (g.step >= 3) {
              drawSmallDrawTag("break", g.xB, g.yB + (targetDown ? -13 : 13), col, L);
              if (Math.abs(g.hY) >= 28) {
                drawSmallDrawTag("target", g.xB - 22, (g.yB + g.yTarget) * 0.5, col, L);
              }
            }
          }
        }
      } else if (typeof isPatternType === "function" && isPatternType(d.type)) {
        patGeom = renderPatternDrawing(d, L, priceToY, idxToX, isSel, drawSelChrome);
      } else if (d.type === "text") {
        const x = tx(d.p1.ts), y = py(d.p1.price);
        const txt = d.text || "Note";
        ctx.font = `500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.fillStyle = col; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(txt, x + 4, y - 6);
      }
      ctx.restore();

      // Right-axis price tag for hline / hray / extended ptarget / extended pattern target
      if (d.type === "hline" || d.type === "hray") {
        const y = py(d.p1.price);
        if ((d.type === "hline" || tx(d.p1.ts) <= L.plotW) && y >= L.priceTop && y <= L.priceBottom) {
          ctx.font = `10.5px ${COLORS.mono}`; ctx.textAlign = "center";
          drawPill(L.axisX + 2, y - 8, RIGHT_AXIS_W - 4, 16, fmtPriceFull(d.p1.price), col, "#ffffff");
        }
      } else if (d.type === "ptarget" && d.extend && ptGeom && ptGeom.step >= 3) {
        if (Number.isFinite(ptGeom.xB) && Number.isFinite(ptGeom.yTarget) && ptGeom.yTarget >= L.priceTop && ptGeom.yTarget <= L.priceBottom && Number.isFinite(ptGeom.targetPrice)) {
          const tpStr = ptGeom.targetPrice < 0 ? `-${fmtPriceFull(-ptGeom.targetPrice)}` : fmtPriceFull(ptGeom.targetPrice);
          ctx.save();
          ctx.font = `10.5px ${COLORS.mono}`; ctx.textAlign = "center";
          drawPill(L.axisX + 2, ptGeom.yTarget - 8, RIGHT_AXIS_W - 4, 16, tpStr, col, "#ffffff");
          ctx.restore();
        }
      } else if (patGeom) {
        renderPatternRightAxisPill(d, patGeom, L);
      }
    }

    const locked = isDrawingLocked(d);
    if (drawSelChrome) {
      if (isSel && lastDrawCtx) {
        renderDrawingSelectionChrome(d, L, priceToY, idxToX);
      } else if (d.locked) {
        const anch = drawingLockAnchor(d, L, priceToY, idxToX);
        const maxBY = d.type === "vline" ? L.axisY - 6 : L.priceBottom - 6;
        if (anch && anch.x >= 6 && anch.x <= L.plotW - 6 && anch.y >= L.priceTop + 6 && anch.y <= maxBY) {
          drawCanvasLockBadge(anch.x, anch.y, false);
        }
      }
    } else if (!isSel && d.locked) {
      const anch = drawingLockAnchor(d, L, priceToY, idxToX);
      const maxBY = d.type === "vline" ? L.axisY - 6 : L.priceBottom - 6;
      if (anch && anch.x >= 6 && anch.x <= L.plotW - 6 && anch.y >= L.priceTop + 6 && anch.y <= maxBY) {
        drawCanvasLockBadge(anch.x, anch.y, false);
      }
    }
  }

  function renderDrawingSelectionChrome(d, L, priceToY, idxToX) {
    if (!d || !lastDrawCtx) return;
    if (d.type === "ptarget") {
      const g = priceTargetGeom(d, priceToY, idxToX, lastDrawCtx.yToPrice, L.plotW);
      if (g) {
        const col = d.color || "#0284c7";
        const topAbove = g.yT <= g.yNeckT;
        const targetDown = g.yTarget >= g.yB;
        ctx.save();
        ctx.beginPath(); ctx.rect(0, L.priceTop, L.plotW, L.priceH); ctx.clip();
        drawSmallDrawTag("top", g.xT, g.yT + (g.step >= 2 ? (topAbove ? -13 : 13) : -13), col, L);
        drawSmallDrawTag("left", g.xL, g.yL + (g.step >= 2 ? (topAbove ? 13 : -13) : 13), col, L);
        if (g.step >= 2) {
          drawSmallDrawTag("right", g.xR, g.yR + (topAbove ? 13 : -13), col, L);
          if (Math.hypot(g.xR - g.xL, g.yR - g.yL) >= 44) {
            drawSmallDrawTag("neck", (g.xL + g.xR) * 0.5, (g.yL + g.yR) * 0.5 + (topAbove ? 11 : -11), col, L);
          }
          if (Math.abs(g.hY) >= 28) {
            drawSmallDrawTag("height", g.xT + 22, (g.yT + g.yNeckT) * 0.5, col, L);
          }
        }
        if (g.step >= 3) {
          drawSmallDrawTag("break", g.xB, g.yB + (targetDown ? -13 : 13), col, L);
          if (Math.abs(g.hY) >= 28) {
            drawSmallDrawTag("target", g.xB - 22, (g.yB + g.yTarget) * 0.5, col, L);
          }
        }
        ctx.restore();
      }
    } else if (typeof isPatternType === "function" && isPatternType(d.type)) {
      const g = patternGeom(d, priceToY, idxToX, lastDrawCtx.yToPrice, L.plotW);
      if (g) {
        ctx.save();
        ctx.beginPath(); ctx.rect(0, L.priceTop, L.plotW, L.priceH); ctx.clip();
        renderPatternSelTags(d, g, L);
        ctx.restore();
      }
    }
    const locked = isDrawingLocked(d);
    const hs = drawingHandles(d, lastDrawCtx);
    const maxHY = (d.type === "vline" ? L.axisY : L.priceBottom) + 8;
    ctx.save();
    for (const h of hs) {
      if (h.x < -8 || h.x > L.plotW + 8 || h.y < L.priceTop - 8 || h.y > maxHY) continue;
      if (locked) {
        ctx.beginPath(); ctx.arc(h.x, h.y, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = "#64748b"; ctx.fill();
        ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.2; ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(h.x, h.y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff"; ctx.fill();
        ctx.strokeStyle = "#0284c7"; ctx.lineWidth = 1.6; ctx.stroke();
      }
    }
    ctx.restore();
    if (d.locked || locked) {
      const anch = drawingLockAnchor(d, L, priceToY, idxToX);
      const maxBY = d.type === "vline" ? L.axisY - 6 : L.priceBottom - 6;
      if (anch && anch.x >= 6 && anch.x <= L.plotW - 6 && anch.y >= L.priceTop + 6 && anch.y <= maxBY) {
        drawCanvasLockBadge(anch.x, anch.y, true);
      }
    }
  }

  function renderNoteMarker(d, dc, isSel) {
    const g = noteMarkerGeom(d, dc);
    if (!g) return;
    const { x, y, bx, by, bw, bh, flip, pane } = g;
    if (x < -bw || x > dc.L.plotW + bw || y < pane.top - bh - 8 || y > pane.bottom + bh + 8) return;
    const col = d.color || "#0284c7";
    const isOpen = openNoteId === d.id || (editingNoteDraw && editingNoteDraw.id === d.id);
    const r = 4;
    const tipX = Math.max(bx + r + 3, Math.min(bx + bw - r - 3, x));

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(bx + r, by);
      if (flip) {
        ctx.lineTo(tipX - 3.5, by);
        ctx.lineTo(x, y);
        ctx.lineTo(tipX + 3.5, by);
      }
      ctx.lineTo(bx + bw - r, by);
      ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
      ctx.lineTo(bx + bw, by + bh - r);
      ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
      if (!flip) {
        ctx.lineTo(tipX + 3.5, by + bh);
        ctx.lineTo(x, y);
        ctx.lineTo(tipX - 3.5, by + bh);
      }
      ctx.lineTo(bx + r, by + bh);
      ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
      ctx.lineTo(bx, by + r);
      ctx.quadraticCurveTo(bx, by, bx + r, by);
      ctx.closePath();
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, dc.L.plotW, pane.h);
    ctx.clip();
    ctx.setLineDash([]);
    ctx.lineJoin = "round";

    if (isSel || isOpen) {
      tracePath();
      ctx.strokeStyle = hexAlpha(col, 0.35);
      ctx.lineWidth = 6;
      ctx.stroke();
    }
    tracePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = isSel || isOpen ? 1.8 : 1.25;
    ctx.stroke();

    // Three subtle crisp horizontal lines representing note text inside the marker
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";
    const lx0 = bx + 4.5;
    const ly1 = by + 5.2, ly2 = by + 8.3, ly3 = by + 11.4;
    ctx.beginPath();
    ctx.moveTo(lx0, ly1); ctx.lineTo(bx + bw - 4.5, ly1);
    ctx.moveTo(lx0, ly2); ctx.lineTo(bx + bw - 4.5, ly2);
    ctx.moveTo(lx0, ly3); ctx.lineTo(bx + bw - 8, ly3);
    ctx.stroke();
    const alSum = noteAlertSummary(d);
    if (alSum.hasDue || alSum.hasUpcoming) {
      const acx = Math.max(6, Math.min(dc.L.plotW - 6, bx + 1));
      const acy = Math.max(pane.top + 6, Math.min(pane.bottom - 6, by + 1));
      ctx.save();
      ctx.beginPath();
      ctx.arc(acx, acy, alSum.hasDue ? 4.8 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = alSum.hasDue ? "#f59e0b" : "#0284c7";
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.3;
      ctx.stroke();
      if (alSum.hasDue) {
        ctx.fillStyle = "#ffffff";
        ctx.font = `700 7.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("!", acx, acy + 0.5);
      }
      ctx.restore();
    }
    if (d.locked || (isSel && isDrawingLocked(d))) {
      const lcx = Math.max(8, Math.min(dc.L.plotW - 8, bx + bw));
      const lcy = Math.max(pane.top + 8, Math.min(pane.bottom - 8, by + 1));
      drawCanvasLockBadge(lcx, lcy, isSel);
    }
    ctx.restore();
  }

  _drawBehindBars = (L, priceToY, idxToX) => {
    if (drawHidden) return;
    for (const d of curDrawings()) {
      if (drawingLayer(d) !== "behind" || !isDrawingVisibleOn(d)) continue;
      if (d.type === "note") {
        const pid = d.pane || "price";
        if ((pid === "price" || pid === "vol") && lastDrawCtx) {
          renderNoteMarker(d, lastDrawCtx, d.id === selectedDrawId);
        }
        continue;
      }
      if (L.priceH <= 0 && d.type !== "vline") continue;
      renderOneDrawing(d, L, priceToY, idxToX, d.id === selectedDrawId, false);
    }
  };

  _drawBehindPaneNotes = (dc, paneId) => {
    if (drawHidden || !dc || !paneId) return;
    for (const d of curDrawings()) {
      if (d.type !== "note" || drawingLayer(d) !== "behind") continue;
      if ((d.pane || "price") !== paneId || !isDrawingVisibleOn(d)) continue;
      renderNoteMarker(d, dc, d.id === selectedDrawId);
    }
  };

  _drawUnderCross = (L, priceToY, idxToX) => {
    if (drawHidden) return;
    for (const d of curDrawings()) {
      if (d.type === "note" || !isDrawingVisibleOn(d)) continue;
      if (L.priceH <= 0 && d.type !== "vline") continue;
      if (drawingLayer(d) === "behind") {
        if (d.id === selectedDrawId) renderDrawingSelectionChrome(d, L, priceToY, idxToX);
        continue;
      }
      renderOneDrawing(d, L, priceToY, idxToX, d.id === selectedDrawId, true);
    }
    if (draftDraw && draftDraw.type !== "note" && (L.priceH > 0 || draftDraw.type === "vline")) renderOneDrawing(draftDraw, L, priceToY, idxToX, true, true);
    const isPatActive = typeof isPatternType === "function" && isPatternType(activeTool);
    if ((activeTool === "ptarget" || isPatActive) && L.priceH > 0) {
      let hint = "";
      if (activeTool === "ptarget") {
        const idx = draftDraw && draftDraw.type === "ptarget" ? Math.min(3, draftDraw.step || 0) : 0;
        hint = t(`Price Target \u00b7 ${idx + 1}/4: Click "${PTARGET_PT_NAMES[idx]}"`);
      } else {
        hint = patternStepHintText();
      }
      ctx.save();
      ctx.font = `500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const pw = Math.ceil(ctx.measureText(hint).width) + 16;
      const ph = 22;
      const px = Math.max(6, L.plotW - pw - 10);
      const py = L.priceTop + 8;
      ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(hint, px + pw * 0.5, py + ph * 0.5 + 0.5);
      ctx.restore();
    }
  };

  const DRAW_LBL_HOVER_MS = 220;
  let hoverLblTimer = null;
  let hoverLblKey = null;

  function hideDrawLabelPop() {
    if (hoverLblTimer) { clearTimeout(hoverLblTimer); hoverLblTimer = null; }
    hoverLblKey = null;
    if (drawLblPop && !drawLblPop.hidden) drawLblPop.hidden = true;
  }

  function showDrawLabelPop(hit, dc) {
    if (!drawLblPop || !hit || !dc) return;
    drawLblPop.textContent = hit.text;
    drawLblPop.style.color = hit.color || "#0284c7";
    drawLblPop.style.fontFamily = hit.mono ? "var(--mono)" : "var(--sans)";
    drawLblPop.style.fontWeight = String(hit.weight || 600);
    drawLblPop.style.fontSize = `${hit.size || 22}px`;
    drawLblPop.style.textAlign = hit.align || "center";
    drawLblPop.hidden = false;
    const L = dc.L;
    const pw = drawLblPop.offsetWidth || 120;
    const ph = drawLblPop.offsetHeight || 36;
    const rawL = hit.align === "left" ? hit.x : (hit.x + hit.w * 0.5 - pw * 0.5);
    const maxL = Math.max(6, Math.min(L.plotW - pw - 6, width - pw - 6));
    const left = Math.max(6, Math.min(maxL, rawL));
    const above = hit.y - ph - 8;
    const below = hit.y + hit.h + 8;
    let top = above >= L.priceTop + 4 ? above : below;
    top = Math.max(6, Math.min(height - ph - 6, top));
    drawLblPop.style.left = `${Math.round(left)}px`;
    drawLblPop.style.top = `${Math.round(top)}px`;
  }

  function measureLabelBox(m, L, priceToY, idxToX) {
    if (!m || !m.a || !m.b) return null;
    const { a, b } = m;
    const x1 = idxToX(tsToIdx(a.ts)), x2 = idxToX(tsToIdx(b.ts));
    const y1 = priceToY(a.price), y2 = priceToY(b.price);
    const mLx = Math.min(x1, x2), mRx = Math.max(x1, x2), mTy = Math.min(y1, y2), mBy = Math.max(y1, y2);
    if (mRx < 0 || mLx > L.plotW || mBy < L.priceTop || mTy > L.priceBottom) return null;
    const up = b.price >= a.price;
    const col = up ? "#0284c7" : "#d92d20";
    const diff = b.price - a.price;
    const pct = a.price > 0 ? (diff / a.price) * 100 : 0;
    const iA = Math.max(0, Math.min(REAL_N - 1, Math.round(tsToIdx(a.ts))));
    const iB = Math.max(0, Math.min(REAL_N - 1, Math.round(tsToIdx(b.ts))));
    const bars = Math.abs(iB - iA);
    let volSum = 0;
    for (let i = Math.min(iA, iB); i <= Math.max(iA, iB); i++) volSum += DATA[i][5];
    const dtSec = Math.abs(b.ts - a.ts);
    const dur = dtSec >= 86400 * 365 ? `${(dtSec / (86400 * 365.25)).toFixed(1)}y`
      : dtSec >= 86400 ? `${Math.round(dtSec / 86400)}d`
      : `${Math.round(dtSec / 3600)}h`;
    const line1 = `${fmtPriceSigned(diff, Math.max(a.price, b.price))} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
    const line2 = `${bars} bars, ${dur}` + (hasVolume() ? ` \u00b7 Vol ${fmtVol(volSum, false)}` : "");
    ctx.save();
    ctx.font = `600 11px ${COLORS.mono}`;
    const bw = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 8;
    ctx.restore();
    const bh = 32;
    const bx = Math.max(6, Math.min(L.plotW - bw - 6, (x1 + x2) / 2 - bw / 2));
    const by = Math.max(L.priceTop + 6, Math.min(L.priceBottom - bh - 6, up ? mTy - bh - 4 : mBy + 4));
    return { line1, line2, bx, by, bw, bh, col };
  }

  function hoveredDrawLabelAt(mx, my, dc) {
    if (!dc || mx === null || my === null) return null;
    const L = dc.L;
    if (mx < 0 || mx > L.plotW || my < L.priceTop || my > L.priceBottom) return null;
    if (measureState && !measureState.dragging && REAL_N > 0) {
      const mb = measureLabelBox(measureState, L, dc.priceToY, dc.idxToX);
      if (mb && mx >= mb.bx - 3 && mx <= mb.bx + mb.bw + 3 && my >= mb.by - 3 && my <= mb.by + mb.bh + 3) {
        return {
          key: "measure",
          text: `${mb.line1}\n${mb.line2}`,
          color: mb.col,
          mono: true,
          weight: 600,
          size: 22,
          align: "center",
          x: mb.bx, y: mb.by, w: mb.bw, h: mb.bh,
        };
      }
    }
    if (drawHidden) return null;
    const tx = (ts) => dc.idxToX(tsToIdx(ts));
    const py = (p) => dc.priceToY(p);
    const list = drawingsInHitOrder();
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (!isDrawingVisibleOn(d)) continue;
      if (d.type === "prange") {
        const x1 = tx(d.p1.ts), x2 = tx(d.p2.ts), y1 = py(d.p1.price), y2 = py(d.p2.price);
        const box = prangeLabelBox(d, Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2), L);
        if (box && mx >= box.px - 3 && mx <= box.px + box.pw + 3 && my >= box.py - 3 && my <= box.py + box.ph + 3) {
          return {
            key: `prange:${d.id}`, text: box.lbl, color: d.color || "#0284c7",
            mono: true, weight: 600, size: 22, align: "center",
            x: box.px, y: box.py, w: box.pw, h: box.ph,
          };
        }
      } else if (d.type === "ptarget") {
        const g = priceTargetGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, L.plotW);
        if (g && g.step >= 3) {
          const box = priceTargetLabelBox(g, L);
          if (box && mx >= box.px - 3 && mx <= box.px + box.pw + 3 && my >= box.py - 3 && my <= box.py + box.ph + 3) {
            return {
              key: `ptarget:${d.id}`, text: box.hoverLbl || box.lbl, color: d.color || "#0284c7",
              mono: true, weight: 600, size: 22, align: "center",
              x: box.px, y: box.py, w: box.pw, h: box.ph,
            };
          }
        }
      } else if (typeof isPatternType === "function" && isPatternType(d.type)) {
        const g = patternGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, L.plotW);
        const box = patternTargetLabelBox(g, L);
        if (box && mx >= box.px - 3 && mx <= box.px + box.pw + 3 && my >= box.py - 3 && my <= box.py + box.ph + 3) {
          return {
            key: `pat:${d.id}`, text: box.hoverLbl || box.lbl, color: d.color || "#0284c7",
            mono: true, weight: 600, size: 22, align: "center",
            x: box.px, y: box.py, w: box.pw, h: box.ph,
          };
        }
      } else if (d.type === "text") {
        const x = tx(d.p1.ts), y = py(d.p1.price);
        const txt = d.text || "Note";
        ctx.save();
        ctx.font = `500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        const tw = Math.ceil(ctx.measureText(txt).width) + 8;
        ctx.restore();
        if (x + tw >= 0 && x <= L.plotW && y + 4 >= L.priceTop && y - 16 <= L.priceBottom) {
          if (mx >= x - 2 && mx <= x + tw + 2 && my >= y - 18 && my <= y + 6) {
            return {
              key: `text:${d.id}`, text: txt, color: d.color || "#0284c7",
              mono: false, weight: 500, size: 24, align: "left",
              x, y: y - 16, w: tw, h: 20,
            };
          }
        }
      }
    }
    return null;
  }

  function updateDrawLabelHover(mx, my, dc) {
    if (!drawLblPop || isDragging || draftDraw || replayPicking || editingTextDraw || openNoteId || !dc) {
      hideDrawLabelPop();
      return;
    }
    const hit = hoveredDrawLabelAt(mx, my, dc);
    if (!hit) {
      hideDrawLabelPop();
      return;
    }
    if (hit.key === hoverLblKey) {
      if (!drawLblPop.hidden) showDrawLabelPop(hit, dc);
      return;
    }
    hideDrawLabelPop();
    hoverLblKey = hit.key;
    const expectedKey = hit.key;
    hoverLblTimer = setTimeout(() => {
      hoverLblTimer = null;
      if (hoverLblKey !== expectedKey || isDragging || draftDraw || replayPicking || editingTextDraw || openNoteId || !lastDrawCtx) return;
      const fresh = hoveredDrawLabelAt(mouseX, mouseY, lastDrawCtx);
      if (fresh && fresh.key === expectedKey) showDrawLabelPop(fresh, lastDrawCtx);
      else hideDrawLabelPop();
    }, DRAW_LBL_HOVER_MS);
  }

  _drawNotes = (dc) => {
    if (!drawHidden && dc) {
      for (const d of curDrawings()) {
        if (d.type !== "note" || drawingLayer(d) === "behind") continue;
        if (isDrawingVisibleOn(d)) renderNoteMarker(d, dc, d.id === selectedDrawId);
      }
      if (editingNoteDraw && !curDrawings().includes(editingNoteDraw)) {
        renderNoteMarker(editingNoteDraw, dc, true);
      }
    }
    positionNotePopover(dc);
    if (drawLblPop && !drawLblPop.hidden) {
      const fresh = dc && !isDragging && !draftDraw && !replayPicking && !editingTextDraw && !openNoteId
        ? hoveredDrawLabelAt(mouseX, mouseY, dc) : null;
      if (fresh && fresh.key === hoverLblKey) showDrawLabelPop(fresh, dc);
      else hideDrawLabelPop();
    }
  };

  _drawMeasure = (L, priceToY, idxToX, targetCtx = octx) => {
    if (!measureState) return;
    const c = targetCtx || ctx;
    const { a, b } = measureState;
    const x1 = idxToX(tsToIdx(a.ts)), x2 = idxToX(tsToIdx(b.ts));
    const y1 = priceToY(a.price), y2 = priceToY(b.price);
    const up = b.price >= a.price;
    const col = up ? "#0284c7" : "#d92d20";
    c.save();
    c.beginPath(); c.rect(0, L.priceTop, L.plotW, L.priceH); c.clip();
    c.strokeStyle = col; c.lineWidth = 1;
    c.strokeRect(Math.min(x1, x2) + 0.5, Math.min(y1, y2) + 0.5, Math.abs(x2 - x1), Math.abs(y2 - y1));
    const mb = measureLabelBox(measureState, L, priceToY, idxToX);
    if (mb) {
      c.font = `600 11px ${COLORS.mono}`;
      c.fillStyle = mb.col; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(mb.line1, mb.bx + mb.bw / 2, mb.by + 10);
      c.fillText(mb.line2, mb.bx + mb.bw / 2, mb.by + 23);
    }
    c.restore();
  };

  window.__mtgDrawingDiag = () => {
    const dc = lastDrawCtx;
    return {
      tf: timeframe,
      sym: activeSymbol ? activeSymbol.id : "",
      N,
      REAL_N,
      viewStart,
      viewEnd,
      magnetOn,
      magnetStrength,
      tsToIdx: (ts) => tsToIdx(ts),
      idxToTs: (i) => idxToTs(i),
      barBucketEndTs: (i) => (DATA[i] ? barBucketEndTs(DATA[i]) : null),
      barAt: (i) => (DATA[i] ? DATA[i].slice() : null),
      barScreen: (i) => {
        if (!dc || !DATA[i]) return null;
        const r = canvas.getBoundingClientRect();
        return {
          idx: i,
          key: DATA[i][0],
          o: DATA[i][1], h: DATA[i][2], l: DATA[i][3], c: DATA[i][4],
          s: DATA[i][6], e: DATA[i][7], ts: DATA[i][8],
          x: dc.idxToX(i),
          cx: r.left + dc.idxToX(i),
          yO: dc.priceToY(DATA[i][1]), cyO: r.top + dc.priceToY(DATA[i][1]),
          yH: dc.priceToY(DATA[i][2]), cyH: r.top + dc.priceToY(DATA[i][2]),
          yL: dc.priceToY(DATA[i][3]), cyL: r.top + dc.priceToY(DATA[i][3]),
          yC: dc.priceToY(DATA[i][4]), cyC: r.top + dc.priceToY(DATA[i][4]),
        };
      },
      handles: (drawId) => {
        if (!dc) return null;
        const d = curDrawings().find((x) => x.id === drawId);
        return d ? drawingHandles(d, dc) : null;
      },
      channelOffY: (drawId) => {
        if (!dc) return null;
        const d = curDrawings().find((x) => x.id === drawId && x.type === "channel");
        return d ? channelGeom(d, dc.priceToY, dc.idxToX, dc.L.plotW).offY : null;
      },
      findDailyFor: (iso) => DAILY.find((r) => r[0] === iso) || null,
      bucketKey: (iso, tf) => bucketKey(iso, tf),
    };
  };
