  const touchPts = new Map();
  let pinchState = null;
  let touchLpTimer = null;
  let touchLpStart = null;
  function clearTouchLongPress() {
    if (touchLpTimer) { clearTimeout(touchLpTimer); touchLpTimer = null; }
    touchLpStart = null;
  }
  function scheduleTouchLongPress(e) {
    clearTouchLongPress();
    if (e.pointerType !== "touch" || touchPts.size !== 1) return;
    const cx = e.clientX, cy = e.clientY, pid = e.pointerId;
    touchLpStart = { id: pid, x: cx, y: cy };
    touchLpTimer = setTimeout(() => {
      touchLpTimer = null;
      if (!touchLpStart || touchLpStart.id !== pid || touchPts.size !== 1) return;
      touchLpStart = null;
      isDragging = false;
      dragMode = null;
      panClickCand = null;
      noteClickCand = null;
      dragDrawOrig = null;
      dragUndoPushed = false;
      canvas.classList.remove("dragging");
      try { canvas.releasePointerCapture(pid); } catch (_) {}
      canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
    }, 520);
  }

  let dragWasAutoScale = false;
  function cancelActiveChartDrag() {
    clearTouchLongPress();
    touchPts.clear();
    pinchState = null;
    if (!isDragging) return;
    const mode = dragMode;
    isDragging = false;
    dragMode = null;
    panClickCand = null;
    noteClickCand = null;
    dragDrawOrig = null;
    dragUndoPushed = false;
    canvas.classList.remove("dragging");
    if (mode === "yaxis" && dragWasAutoScale) {
      autoScale = true;
      manualLo = dragOrigLo;
      manualHi = dragOrigHi;
      syncButtons();
    } else if (mode === "pan") {
      [viewStart, viewEnd] = clampView(dragOrigStart, dragOrigEnd);
    }
    dragWasAutoScale = false;
    scheduleDraw(true);
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") {
      touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPts.size >= 2 && N > 0 && lastDrawCtx) {
        clearTouchLongPress();
        panClickCand = null;
        noteClickCand = null;
        dragDrawOrig = null;
        dragUndoPushed = false;
        const pts = Array.from(touchPts.values());
        const d0 = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX0 = (pts[0].x + pts[1].x) * 0.5;
        const r = getCanvasRect();
        pinchState = {
          d0,
          midX0,
          origStart: viewStart,
          origEnd: viewEnd,
          plotW: Math.max(40, lastDrawCtx.L.plotW),
          rectLeft: r.left,
        };
        dragMode = "pinch";
        isDragging = true;
        canvas.classList.add("dragging");
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }
    }
    hideDrawLabelPop();
    hideAnomTip();
    if (_closeAllPopovers) _closeAllPopovers();
    pendingFocusNote = null;
    if (editingNoteDraw) {
      commitNoteEditor(true);
      if (e.button === 0) return;
    }
    if (e.button !== 0 || N === 0 || !lastDrawCtx) return;
    _pendingHoverEv = null;
    if (_hoverRafId) { cancelAnimationFrame(_hoverRafId); _hoverRafId = 0; }
    const rect = getCanvasRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const dc = lastDrawCtx;
    const L = dc.L;

    if (replayPicking && x <= L.plotW && _onReplayPick) {
      const idx = xToIdx(x);
      if (idx !== null) _onReplayPick(Math.min(idx, REAL_N - 1));
      return;
    }

    if (paperPickTarget && replayActive && !replayLoading && L.priceH > 0 && x <= L.plotW && y >= L.priceTop && y <= L.priceBottom) {
      const picked = dc.yToPrice(y);
      if (Number.isFinite(picked) && picked > 0) applyPaperPickedPrice(picked);
      return;
    }

    // Pane divider resize
    const div = hitDivider(y, L);
    if (div) {
      dragMode = "divider";
      isDragging = true;
      dragStartY = e.clientY;
      dragDivInfo = { above: div.above, below: div.below, origFracs: { ...paneFracs }, avail: L.avail };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }

    // Right price axis vertical zoom (primary axis or secondary compare axis)
    if (L.priceH > 0 && L.cmpAxisW > 0 && x >= L.cmpAxisX && y >= L.priceTop && y <= L.priceBottom && dc.axisCompare) {
      const ac = dc.axisCompare;
      const cmp = ac.cmp;
      dragMode = "cmp_yaxis";
      isDragging = true;
      dragStartY = e.clientY;
      if (cmp.autoScale !== false) {
        cmp.manualLo = ac.bounds.lo;
        cmp.manualHi = ac.bounds.hi;
        cmp.autoScale = false;
      }
      dragCmpRef = { cmp, useLog: ac.useLog, origLo: cmp.manualLo, origHi: cmp.manualHi };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }
    if (L.priceH > 0 && x >= L.axisX && x < L.cmpAxisX && y >= L.priceTop && y <= L.priceBottom) {
      dragMode = "yaxis";
      isDragging = true;
      dragStartY = e.clientY;
      dragWasAutoScale = autoScale;
      if (autoScale) { manualLo = dc.bounds.lo; manualHi = dc.bounds.hi; autoScale = false; syncButtons(); }
      dragOrigLo = manualLo;
      dragOrigHi = manualHi;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }

    // Clear previous static measure box on click
    if (measureState && !measureState.dragging && !e.shiftKey && activeTool !== "measure") {
      measureState = null;
    }

    // Shift+drag or Measure tool
    if (L.priceH > 0 && x <= L.plotW && y >= L.priceTop && y <= L.priceBottom && (e.shiftKey || activeTool === "measure")) {
      const pt = snapPoint(x, y);
      measureState = { a: pt, b: pt, dragging: true };
      dragMode = "measure";
      isDragging = true;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      scheduleDraw();
      return;
    }

    // Active drawing creation
    const drawTopY = L.topY !== undefined ? L.topY : L.priceTop;
    if (activeTool !== "select" && x <= L.plotW && y >= drawTopY && y <= L.axisY) {
      if (L.priceH <= 0 && activeTool !== "note" && activeTool !== "vline") return;
      const pt = snapPoint(x, y);
      if (activeTool === "hline" || activeTool === "hray" || activeTool === "vline") {
        pushUndo();
        const d = { id: newDrawId(), type: activeTool, p1: clonePt(pt), color: drawColor, width: drawWidth, style: drawStyle };
        curDrawings().push(d); selectedDrawId = d.id;
        saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
        return;
      }
      if (activeTool === "note") {
        e.preventDefault();
        const snapped = snapNotePoint(x, y, dc);
        if (!snapped) { setActiveTool("select"); return; }
        const d = {
          id: newDrawId(),
          type: "note",
          pane: snapped.pane,
          tfs: [timeframe],
          createdMs: Date.now(),
          p1: snapped.p1,
          text: "",
          fontSize: drawFontSize,
          color: drawColor,
          width: 1.5,
          style: "solid",
        };
        setActiveTool("select");
        openNoteEditor(d, true);
        return;
      }
      if (activeTool === "text") {
        e.preventDefault();
        const d = { id: newDrawId(), type: "text", p1: clonePt(pt), text: "", color: drawColor, width: drawWidth, style: "solid" };
        setActiveTool("select");
        requestAnimationFrame(() => openTextEditor(d, x, y));
        return;
      }
      // 4-click tool: price target (top, left, right, break)
      if (activeTool === "ptarget") {
        if (!draftDraw) {
          draftDraw = { id: newDrawId(), type: "ptarget", p1: clonePt(pt), p2: clonePt(pt), p3: clonePt(pt), p4: clonePt(pt), step: 1, color: drawColor, width: drawWidth, style: drawStyle, extend: false };
          scheduleDraw();
        } else if (draftDraw.step === 1) {
          draftDraw.p2 = clonePt(pt);
          draftDraw.p3 = clonePt(pt);
          draftDraw.step = 2;
          scheduleDraw();
        } else if (draftDraw.step === 2) {
          draftDraw.p3 = clonePt(pt);
          draftDraw.p4 = clonePt(pt);
          draftDraw.step = 3;
          scheduleDraw();
        } else {
          draftDraw.p4 = projectBreakOntoNeck(draftDraw.p2, draftDraw.p3, pt, dc);
          delete draftDraw.step;
          pushUndo();
          curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
          saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
        }
        return;
      }
      // Classical chart patterns (3-click triangles & 4-click wedges/flags/pennants) with dotted target level
      if (typeof isPatternType === "function" && isPatternType(activeTool)) {
        const spec = patternSpec(activeTool);
        const isHorizTri = activeTool === "atri" || activeTool === "dtri";
        if (spec.clicks === 3) {
          if (!draftDraw) {
            draftDraw = {
              id: newDrawId(), type: activeTool,
              p1: clonePt(pt), p2: clonePt(pt), p3: clonePt(pt),
              step: 1, showTarget: true, extend: true,
              color: drawColor, width: drawWidth, style: drawStyle,
            };
            if (activeTool === "stri") draftDraw.breakDir = 1;
            scheduleDraw();
          } else if (draftDraw.step === 1) {
            draftDraw.p2 = clonePt(pt);
            draftDraw.p3 = isHorizTri ? { ts: pt.ts, price: draftDraw.p1.price } : clonePt(pt);
            draftDraw.step = 2;
            scheduleDraw();
          } else {
            draftDraw.p3 = isHorizTri ? { ts: pt.ts, price: draftDraw.p1.price } : clonePt(pt);
            delete draftDraw.step;
            pushUndo();
            curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
            saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
          }
        } else {
          if (!draftDraw) {
            draftDraw = {
              id: newDrawId(), type: activeTool,
              p1: clonePt(pt), p2: clonePt(pt), p3: clonePt(pt), p4: clonePt(pt),
              step: 1, showTarget: true, extend: true,
              color: drawColor, width: drawWidth, style: drawStyle,
            };
            scheduleDraw();
          } else if (draftDraw.step === 1) {
            draftDraw.p2 = clonePt(pt);
            draftDraw.p3 = clonePt(pt);
            draftDraw.p4 = clonePt(pt);
            draftDraw.step = 2;
            scheduleDraw();
          } else if (draftDraw.step === 2) {
            draftDraw.p3 = clonePt(pt);
            draftDraw.p4 = clonePt(pt);
            draftDraw.step = 3;
            scheduleDraw();
          } else {
            draftDraw.p4 = clonePt(pt);
            delete draftDraw.step;
            pushUndo();
            curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
            saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
          }
        }
        return;
      }
      // 3-click tool: parallel channel
      if (activeTool === "channel") {
        if (!draftDraw) {
          draftDraw = { id: newDrawId(), type: "channel", p1: clonePt(pt), p2: clonePt(pt), p3: clonePt(pt), step: 1, color: drawColor, width: drawWidth, style: drawStyle, extend: true, extendLeft: true, extendRight: true };
          scheduleDraw();
        } else if (draftDraw.step === 1) {
          draftDraw.p2 = clonePt(pt);
          draftDraw.p3 = clonePt(pt);
          draftDraw.step = 2;
          scheduleDraw();
        } else {
          draftDraw.p3 = clonePt(pt);
          delete draftDraw.step;
          pushUndo();
          curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
          saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
        }
        return;
      }
      // 2-click tools: trend, ray, prange
      if (!draftDraw) {
        draftDraw = { id: newDrawId(), type: activeTool, p1: clonePt(pt), p2: clonePt(pt), color: drawColor, width: drawWidth, style: drawStyle };
        scheduleDraw();
      } else {
        draftDraw.p2 = clonePt(pt);
        pushUndo();
        curDrawings().push(draftDraw); selectedDrawId = draftDraw.id; draftDraw = null;
        saveDrawings(); setActiveTool("select"); syncDrawBar(); scheduleDraw();
      }
      return;
    }

    // Drag projected Elliott wave interior turning point
    if (activeTool === "select" && x <= L.plotW) {
      const hitPi = hitTestProjWavePivot(x, y, dc);
      if (hitPi >= 0) {
        const g = getProjWavePivotGeom(dc);
        if (g && g.pts[hitPi] && g.pts[hitPi].adjustable) {
          const eff = g.eff;
          const m = eff.pivots.length;
          const minK = (hitPi === 0 ? 0 : eff.pivots[hitPi - 1].k) + 1;
          const rawMaxK = (hitPi === m - 2 ? eff.rawCount : eff.pivots[hitPi + 1].k) - 1;
          const maxK = Math.max(minK, Math.min(rawMaxK, eff.capped ? eff.count : eff.rawCount - 1));
          const curPts = eff.pivots.slice(0, m - 1).map((pv) => [pv.u, pv.p]);
          dragMode = "proj_pivot";
          isDragging = true;
          hoverProjPivotIdx = hitPi;
          dragProjPivot = {
            pi: hitPi,
            origK: eff.pivots[hitPi].k,
            origU: eff.pivots[hitPi].u,
            basePrice: g.basePrice,
            target: g.target,
            logRatio: g.logRatio,
            rawCount: eff.rawCount,
            minK,
            maxK,
            origPts: projWavePts ? projWavePts.map((a) => [a[0], a[1]]) : null,
            curPts,
            yToPrice: dc.yToPrice,
            xToFracIdx: dc.xToFracIdx,
            bounds: { ...dc.bounds },
          };
          canvas.style.cursor = "grabbing";
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          scheduleDraw();
          return;
        }
      }
    }

    // Anomaly marker click -> toggle fix on/off for this bar
    if (activeTool === "select" && x <= L.plotW) {
      const aHit = hitTestAnomMarker(x, y);
      if (aHit) {
        e.preventDefault();
        toggleBarAnomalyFix(aHit.info);
        return;
      }
    }

    // Select / drag existing drawing (front layer wins over behind layer)
    if (!drawHidden && x <= L.plotW) {
      const list = drawingsInHitOrder();
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!isDrawingVisibleOn(d)) continue;
        const hit = hitTestDrawing(d, x, y, dc);
        if (hit) {
          if (d.type === "note") {
            if (openNoteId && openNoteId !== d.id) closeNotePopover(true);
            selectedDrawId = d.id;
            syncDrawBar();
            noteClickCand = { id: d.id, moved: false };
            dragDrawOrig = cloneDraw(d);
            dragUndoPushed = false;
            dragStartX = x; dragStartY = y;
            dragMode = "draw_move";
            dragDrawHandle = -1;
            isDragging = true;
            try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
            scheduleDraw();
            return;
          }
          if (openNoteId) closeNotePopover(true);
          selectedDrawId = d.id;
          syncDrawBar();
          if (!isDrawingLocked(d)) {
            pushUndo();
            dragDrawOrig = cloneDraw(d);
            dragUndoPushed = true;
            dragStartX = x; dragStartY = y;
            dragMode = hit.kind === "handle" ? "draw_handle" : "draw_move";
            dragDrawHandle = hit.idx !== undefined ? hit.idx : -1;
            isDragging = true;
            try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          }
          scheduleDraw();
          return;
        }
      }
      if (openNoteId) closeNotePopover(true);
      if (selectedDrawId) { selectedDrawId = null; syncDrawBar(); }
    }

    // Default chart pan (horizontal + vertical when autoScale is off)
    panClickCand = activeTool === "select" ? { x, y, clientX: e.clientX, clientY: e.clientY, moved: false } : null;
    dragMode = "pan";
    isDragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragOrigStart = viewStart;
    dragOrigEnd = viewEnd;
    dragOrigLo = manualLo;
    dragOrigHi = manualHi;
    canvas.classList.add("dragging");
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    if (e.pointerType === "touch") scheduleTouchLongPress(e);
    scheduleDraw();
  });

  let _lastCanvasCursor = "";
  function setCanvasCursor(cur) {
    if (_lastCanvasCursor !== cur) {
      _lastCanvasCursor = cur;
      canvas.style.cursor = cur;
    }
  }

  let _pendingHoverEv = null;
  let _hoverRafId = 0;

  function processHoverMove(clientX, clientY) {
    const rect = getCanvasRect();
    mouseX = clientX - rect.left;
    mouseY = clientY - rect.top;
    const dc = lastDrawCtx;
    const L = dc ? dc.L : layout();
    hoverIdx = xToIdx(mouseX);
    let needBase = false;
    if (draftDraw && dc) {
      needBase = true;
      const pt = clonePt(snapPoint(mouseX, mouseY));
      if (draftDraw.type === "ptarget") {
        if (draftDraw.step === 1) draftDraw.p2 = pt;
        else if (draftDraw.step === 2) draftDraw.p3 = pt;
        else draftDraw.p4 = projectBreakOntoNeck(draftDraw.p2, draftDraw.p3, pt, dc);
      } else if (typeof isPatternType === "function" && isPatternType(draftDraw.type)) {
        const isHorizTri = draftDraw.type === "atri" || draftDraw.type === "dtri";
        if (draftDraw.step === 1) {
          draftDraw.p2 = pt;
          if (draftDraw.p3) draftDraw.p3 = isHorizTri ? { ts: pt.ts, price: draftDraw.p1.price } : clonePt(pt);
        } else if (draftDraw.step === 2) {
          draftDraw.p3 = isHorizTri ? { ts: pt.ts, price: draftDraw.p1.price } : pt;
          if (draftDraw.p4) draftDraw.p4 = clonePt(pt);
        } else {
          draftDraw.p4 = pt;
        }
      } else if (draftDraw.type === "channel" && draftDraw.step === 2) {
        draftDraw.p3 = pt;
      } else {
        draftDraw.p2 = pt;
        if (draftDraw.type === "channel") draftDraw.p3 = clonePt(pt);
      }
    }
    hoverProjPivotIdx = -1;
    const aHit = (activeTool === "select" && dc && mouseX <= L.plotW) ? hitTestAnomMarker(mouseX, mouseY) : null;
    if (aHit) {
      hoverAnomHit = { ...aHit, ctxKey: `${activeSymbol ? activeSymbol.id : ""}|${timeframe}` };
      showAnomTip(hoverAnomHit);
    } else if (hoverAnomHit) {
      hoverAnomHit = null;
      hideAnomTip();
    }
    if (hitDivider(mouseY, L)) setCanvasCursor("ns-resize");
    else if (L.priceH > 0 && mouseX >= L.axisX && mouseY >= L.priceTop && mouseY <= L.priceBottom) setCanvasCursor("ns-resize");
    else if (replayPicking) setCanvasCursor("col-resize");
    else if (paperPickTarget) setCanvasCursor("crosshair");
    else if (aHit) setCanvasCursor("pointer");
    else if (activeTool === "select" && dc && mouseX <= L.plotW) {
      const hitPi = hitTestProjWavePivot(mouseX, mouseY, dc);
      if (hitPi >= 0) {
        hoverProjPivotIdx = hitPi;
        setCanvasCursor("grab");
      } else if (!drawHidden) {
        const hovered = drawingsInHitOrder().find((d) => isDrawingVisibleOn(d) && hitTestDrawing(d, mouseX, mouseY, dc));
        if (hovered) setCanvasCursor((hovered.type === "note" || isDrawingLocked(hovered)) ? "pointer" : "move");
        else setCanvasCursor("crosshair");
      } else {
        setCanvasCursor("crosshair");
      }
    } else {
      setCanvasCursor((activeTool === "text" || activeTool === "note") ? "text" : "crosshair");
    }
    updateDrawLabelHover(mouseX, mouseY, dc);
    if (needBase) scheduleDraw(true);
    else scheduleOverlayDraw();
  }

  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" && touchPts.has(e.pointerId)) {
      touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchLpStart && touchLpStart.id === e.pointerId && Math.hypot(e.clientX - touchLpStart.x, e.clientY - touchLpStart.y) > 8) {
        clearTouchLongPress();
      }
      if (dragMode === "pinch" && pinchState && touchPts.size >= 2) {
        const pts = Array.from(touchPts.values());
        const d1 = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX1 = (pts[0].x + pts[1].x) * 0.5;
        const origSpan = pinchState.origEnd - pinchState.origStart;
        const loadedMax = maxViewSpan();
        const tfHours = TF_META[timeframe].hours;
        const totalBars = isHourly(timeframe)
          ? Math.max(N, Math.ceil((nowHourTs() - hourlyEarliestBound()) / (tfHours * HOUR_SEC)) + 1 + activeProjCount())
          : N;
        const maxPossible = totalBars + Math.max(0.5, totalBars * 0.015);
        const wanted = Math.max(MIN_BARS, Math.min(maxPossible, origSpan * (pinchState.d0 / d1)));
        const newSpan = Math.min(loadedMax, wanted);
        const anchor0 = Math.max(0, Math.min(1, (pinchState.midX0 - pinchState.rectLeft) / pinchState.plotW));
        const anchor1 = Math.max(0, Math.min(1, (midX1 - pinchState.rectLeft) / pinchState.plotW));
        const pivotIdx = pinchState.origStart + anchor0 * origSpan;
        [viewStart, viewEnd] = clampView(pivotIdx - anchor1 * newSpan, pivotIdx + (1 - anchor1) * newSpan);
        if (
          isHourly(timeframe) &&
          !hourlyExhausted &&
          wanted > loadedMax &&
          (hourlyEarliestTs === null || hourlyEarliestTs > hourlyEarliestBound())
        ) {
          const barsPerChunk = Math.ceil(MAX_CANDLES_PER_REQ / tfHours);
          const stepCap = N + Math.max(barsPerChunk * 2, Math.ceil(N * 1.5));
          pendingZoomSpan = Math.min(wanted, stepCap);
          userZoomBars = Math.max(1, pendingZoomSpan - Math.max(0.5, (pendingZoomSpan * 0.015) / 1.015));
          hourlyError = "";
          ensureHourlyRange(hourlyTargetTsForBars(pendingZoomSpan));
        } else {
          pendingZoomSpan = null;
          userZoomBars = barsFromView();
          maybeBackfillHourlyLeft();
        }
        if (typeof saveAndroidZoomBars === "function") saveAndroidZoomBars(userZoomBars);
        scheduleDraw(true);
        return;
      }
    }
    if (!isDragging) {
      _pendingHoverEv = { x: e.clientX, y: e.clientY };
      if (!_hoverRafId) {
        _hoverRafId = requestAnimationFrame(() => {
          _hoverRafId = 0;
          const ev = _pendingHoverEv;
          _pendingHoverEv = null;
          if (ev && !isDragging) processHoverMove(ev.x, ev.y);
        });
      }
      return;
    }
    const rect = getCanvasRect();
    mouseX = e.clientX - rect.left;
    mouseY = e.clientY - rect.top;
    const dc = lastDrawCtx;
    const L = dc ? dc.L : layout();

    if (dragMode === "divider" && dragDivInfo) {
      const dyFrac = (e.clientY - dragStartY) / Math.max(80, dragDivInfo.avail);
      const { above, below, origFracs } = dragDivInfo;
      if (above === "price") {
        paneFracs[below] = Math.max(0.06, Math.min(0.45, (origFracs[below] || 0.16) - dyFrac));
      } else {
        const tot = (origFracs[above] || 0.16) + (origFracs[below] || 0.16);
        const na = Math.max(0.06, Math.min(tot - 0.06, (origFracs[above] || 0.16) + dyFrac));
        paneFracs[above] = na; paneFracs[below] = tot - na;
      }
      scheduleDraw();
      return;
    }

    if (dragMode === "cmp_yaxis" && dragCmpRef) {
      const { cmp, useLog, origLo, origHi } = dragCmpRef;
      const factor = Math.exp((e.clientY - dragStartY) * 0.005);
      if (useLog) {
        const l0 = Math.log10(Math.max(origLo, 1e-12)), l1 = Math.log10(Math.max(origHi, 1e-11));
        const mid = (l0 + l1) / 2, half = Math.max(0.005, ((l1 - l0) / 2) * factor);
        cmp.manualLo = Math.pow(10, mid - half); cmp.manualHi = Math.pow(10, mid + half);
      } else {
        const mid = (origLo + origHi) / 2, half = Math.max(1e-10, ((origHi - origLo) / 2) * factor);
        cmp.manualLo = mid - half; cmp.manualHi = mid + half;
      }
      scheduleDraw();
      return;
    }

    if (dragMode === "yaxis") {
      const factor = Math.exp((e.clientY - dragStartY) * 0.005);
      if (scaleMode === "log") {
        const l0 = Math.log10(Math.max(dragOrigLo, 1e-12)), l1 = Math.log10(Math.max(dragOrigHi, 1e-11));
        const mid = (l0 + l1) / 2, half = Math.max(0.005, ((l1 - l0) / 2) * factor);
        manualLo = Math.pow(10, mid - half); manualHi = Math.pow(10, mid + half);
      } else {
        const mid = (dragOrigLo + dragOrigHi) / 2, half = Math.max(1e-10, ((dragOrigHi - dragOrigLo) / 2) * factor);
        manualLo = mid - half; manualHi = mid + half;
      }
      scheduleDraw();
      return;
    }

    if (dragMode === "measure" && measureState && dc) {
      measureState.b = snapPoint(mouseX, mouseY);
      hoverIdx = xToIdx(mouseX);
      scheduleOverlayDraw();
      return;
    }

    if (dragMode === "proj_pivot" && dragProjPivot) {
      const dp = dragProjPivot;
      const clampedY = Math.max(L.priceTop + 4, Math.min(L.priceBottom - 4, mouseY));
      const rawK = Math.round(dp.xToFracIdx(mouseX) - (REAL_N - 1));
      const k = Math.max(dp.minK, Math.min(dp.maxK, rawK));
      const dragPrice = dp.yToPrice(clampedY);
      if (Number.isFinite(dragPrice) && dragPrice > 0) {
        const nextU = k === dp.origK ? dp.origU : Math.round((k / dp.rawCount) * 10000) / 10000;
        const rawP = Math.log(dragPrice / dp.basePrice) / dp.logRatio;
        const nextP = Math.max(-50, Math.min(50, Math.round(rawP * 10000) / 10000));
        dp.curPts[dp.pi] = [nextU, nextP];
        projWavePts = normalizeProjWavePts(projWave, dp.curPts);
        if (REAL_N > 0) {
          syncFutureBarsPrice(DATA[REAL_N - 1][4]);
          recomputeMas();
          recomputeMacd();
        }
        if (projPop && !projPop.hidden) syncProjUi(false);
      }
      scheduleDraw(true);
      return;
    }

    if ((dragMode === "draw_handle" || dragMode === "draw_move") && dragDrawOrig && dc) {
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (d) {
        if (d.type === "note") {
          const dist = Math.hypot(mouseX - dragStartX, mouseY - dragStartY);
          if (dist > 4 && noteClickCand) noteClickCand.moved = true;
          if (!isDrawingLocked(d) && dist > 4) {
            if (!dragUndoPushed) { pushUndo(); dragUndoPushed = true; }
            const targetPane = paneAtY(mouseY, dc) || paneForNote(d, dc);
            if (targetPane) {
              const dIdx = dc.xToFracIdx(mouseX) - dc.xToFracIdx(dragStartX);
              d.p1.ts = idxToTs(tsToIdx(dragDrawOrig.p1.ts) + dIdx);
              if (targetPane.id === (dragDrawOrig.pane || "price")) {
                const origPane = paneForNote(dragDrawOrig, dc) || targetPane;
                const origY = origPane.toY(dragDrawOrig.p1.price);
                const ny = Math.max(targetPane.top + 3, Math.min(targetPane.bottom - 3, origY + (mouseY - dragStartY)));
                d.pane = targetPane.id;
                d.p1.price = targetPane.fromY(ny);
              } else {
                const ny = Math.max(targetPane.top + 3, Math.min(targetPane.bottom - 3, mouseY));
                d.pane = targetPane.id;
                d.p1.price = targetPane.fromY(ny);
              }
              if (openNoteId === d.id) {
                syncNotePopoverStyle(d);
                positionNotePopover(dc);
              }
              scheduleDraw();
            }
          }
          return;
        }
        if (isDrawingLocked(d)) return;
        if (dragMode === "draw_move") {
          const dIdx = dc.xToFracIdx(mouseX) - dc.xToFracIdx(dragStartX);
          const p0 = dc.yToPrice(dragStartY), p1 = dc.yToPrice(mouseY);
          const logM = scaleMode === "log" && p0 > 0 && p1 > 0;
          shiftDrawing(d, dragDrawOrig, dIdx, logM ? p1 / p0 : 1, p1 - p0, logM);
        } else {
          const pt = snapPoint(mouseX, mouseY);
          if (d.type === "hline") d.p1.price = pt.price;
          else if (d.type === "vline") d.p1.ts = pt.ts;
          else if (d.type === "hray" || d.type === "text") d.p1 = clonePt(pt);
          else if (d.type === "ptarget") {
            if (dragDrawHandle === 0) d.p1 = clonePt(pt);
            else if (dragDrawHandle === 1) {
              d.p2 = clonePt(pt);
              const refB = (dragDrawOrig && dragDrawOrig.p4) || d.p4;
              if (d.p3 && refB) d.p4 = projectBreakOntoNeck(d.p2, d.p3, refB, dc);
            } else if (dragDrawHandle === 2) {
              d.p3 = clonePt(pt);
              const refB = (dragDrawOrig && dragDrawOrig.p4) || d.p4;
              if (d.p2 && refB) d.p4 = projectBreakOntoNeck(d.p2, d.p3, refB, dc);
            } else if (dragDrawHandle === 3) {
              d.p4 = projectBreakOntoNeck(d.p2, d.p3, pt, dc);
            }
          } else if (typeof isPatternType === "function" && isPatternType(d.type)) {
            dragPatternHandle(d, dragDrawOrig, dragDrawHandle, pt, dc);
          } else if (d.type === "channel") {
            const origG = channelGeom(dragDrawOrig, dc.priceToY, dc.idxToX, dc.L.plotW);
            const clampP = (v) => (scaleMode === "log" ? Math.max(1e-12, v) : v);
            const ptX = dc.idxToX(tsToIdx(pt.ts));
            const ptY = dc.priceToY(pt.price);
            if (dragDrawHandle === 5) {
              // Line B midpoint: adjust range while keeping Line A fixed
              d.p1 = clonePt(dragDrawOrig.p1);
              d.p2 = clonePt(dragDrawOrig.p2);
              const dx = origG.x2 - origG.x1;
              const tPt = Math.abs(dx) > 1e-4 ? (ptX - origG.x1) / dx : 0.5;
              const nextOff = ptY - (origG.y1 + tPt * (origG.y2 - origG.y1));
              const midIdx = (tsToIdx(d.p1.ts) + tsToIdx(d.p2.ts)) * 0.5;
              d.p3 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice((origG.y1 + origG.y2) * 0.5 + nextOff)) };
            } else if (dragDrawHandle === 2) {
              // Line A midpoint: adjust range while keeping Line B fixed
              const dx = origG.x2 - origG.x1;
              const tPt = Math.abs(dx) > 1e-4 ? (ptX - origG.x1) / dx : 0.5;
              const deltaY = ptY - (origG.y1 + tPt * (origG.y2 - origG.y1));
              d.p1 = { ts: dragDrawOrig.p1.ts, price: clampP(dc.yToPrice(origG.y1 + deltaY)) };
              d.p2 = { ts: dragDrawOrig.p2.ts, price: clampP(dc.yToPrice(origG.y2 + deltaY)) };
              const midIdx = (tsToIdx(d.p1.ts) + tsToIdx(d.p2.ts)) * 0.5;
              d.p3 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice((origG.y1 + origG.y2) * 0.5 + origG.offY)) };
            } else {
              // Endpoints (0/1 on Line A, 3/4 on Line B): rotate/resize keeping parallel range fixed
              const onB = dragDrawHandle === 3 || dragDrawHandle === 4;
              const adjPt = onB ? { ts: pt.ts, price: clampP(dc.yToPrice(ptY - origG.offY)) } : clonePt(pt);
              const isStart = dragDrawHandle === 0 || dragDrawHandle === 3;
              d.p1 = isStart ? adjPt : clonePt(dragDrawOrig.p1);
              d.p2 = isStart ? clonePt(dragDrawOrig.p2) : adjPt;
              const midIdx = (tsToIdx(d.p1.ts) + tsToIdx(d.p2.ts)) * 0.5;
              const midY = (dc.priceToY(d.p1.price) + dc.priceToY(d.p2.price)) * 0.5 + origG.offY;
              d.p3 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice(midY)) };
            }
          } else {
            if (dragDrawHandle === 0) d.p1 = clonePt(pt);
            else d.p2 = clonePt(pt);
          }
        }
        scheduleDraw();
      }
      return;
    }

    if (dragMode === "pan") {
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      if (panClickCand && !panClickCand.moved) {
        if (Math.hypot(dx, dy) <= 4) return;
        panClickCand.moved = true;
      }
      const shift = -(dx / L.plotW) * (dragOrigEnd - dragOrigStart);
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(dragOrigStart + shift, dragOrigEnd + shift);
      if (!autoScale && dc) {
        const dyFrac = (e.clientY - dragStartY) / Math.max(40, L.priceH);
        if (scaleMode === "log") {
          const l0 = Math.log10(Math.max(dragOrigLo, 1e-12)), l1 = Math.log10(Math.max(dragOrigHi, 1e-11));
          const sh = (l1 - l0) * dyFrac;
          manualLo = Math.pow(10, l0 + sh); manualHi = Math.pow(10, l1 + sh);
        } else {
          const sh = (dragOrigHi - dragOrigLo) * dyFrac;
          manualLo = dragOrigLo + sh; manualHi = dragOrigHi + sh;
        }
      }
      maybeBackfillHourlyLeft();
    }
    scheduleDraw(true);
  });

  function saveDraggedPaneFracs() {
    if (dragDivInfo) {
      const patch = {};
      if (dragDivInfo.above && Object.prototype.hasOwnProperty.call(paneFracs, dragDivInfo.above)) patch[dragDivInfo.above] = paneFracs[dragDivInfo.above];
      if (dragDivInfo.below && Object.prototype.hasOwnProperty.call(paneFracs, dragDivInfo.below)) patch[dragDivInfo.below] = paneFracs[dragDivInfo.below];
      if (Object.keys(patch).length) {
        paneFracs = lsMergeObj("tv.paneFracs", patch, DEFAULT_PANE_FRACS);
        return;
      }
    }
    lsSet("tv.paneFracs", paneFracs);
  }

  function endDrag(e) {
    if (e.pointerType === "touch") {
      touchPts.delete(e.pointerId);
      if (touchLpStart && touchLpStart.id === e.pointerId) clearTouchLongPress();
      if (dragMode === "pinch") {
        try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
        if (touchPts.size < 2) {
          pinchState = null;
          isDragging = false;
          dragMode = null;
          canvas.classList.remove("dragging");
          scheduleDraw(true);
        }
        return;
      }
    }
    if (!isDragging) return;
    const mode = dragMode;
    isDragging = false;
    dragMode = null;
    canvas.classList.remove("dragging");
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    if (mode === "divider") { saveDraggedPaneFracs(); dragDivInfo = null; }
    if (mode === "cmp_yaxis") { dragCmpRef = null; }
    if (mode === "proj_pivot" && dragProjPivot) {
      const dp = dragProjPivot;
      dragProjPivot = null;
      setCanvasCursor("crosshair");
      if (e.type === "pointercancel") {
        projWavePts = dp.origPts;
        if (REAL_N > 0) {
          syncFutureBarsPrice(DATA[REAL_N - 1][4]);
          recomputeMas();
          recomputeMacd();
        }
        syncProjUi(true);
      } else {
        const finalPts = projWavePts;
        projWavePts = dp.origPts;
        applyProjection(projCount, projTarget, true, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, finalPts);
      }
    }
    if (mode === "measure" && measureState) {
      measureState.dragging = false;
      if (activeTool === "measure") setActiveTool("select");
    }
    if (mode === "draw_handle" || mode === "draw_move") {
      const cand = noteClickCand;
      noteClickCand = null;
      const moved = cand ? cand.moved : true;
      const dirty = cand ? (cand.moved && dragUndoPushed) : true;
      dragDrawOrig = null;
      dragUndoPushed = false;
      if (cand && !moved && e.type !== "pointercancel") {
        const d = curDrawings().find((x) => x.id === cand.id && x.type === "note");
        if (d) {
          if (openNoteId === d.id && !editingNoteDraw) closeNotePopover(false);
          else openNoteView(d);
        }
      } else if (dirty) {
        saveDrawings();
      }
    }
    if (mode === "pan") {
      const cand = panClickCand;
      panClickCand = null;
      if (cand && !cand.moved && e.type !== "pointercancel" && lastDrawCtx && typeof handleCandleClick === "function") {
        handleCandleClick(cand.x, cand.y, lastDrawCtx);
      }
    } else {
      panClickCand = null;
    }
    const rect = getCanvasRect();
    hoverIdx = xToIdx(e.clientX - rect.left);
    scheduleDraw(mode !== "measure");
  }

  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener("pointerleave", () => {
    _pendingHoverEv = null;
    if (_hoverRafId) { cancelAnimationFrame(_hoverRafId); _hoverRafId = 0; }
    hideDrawLabelPop();
    hoverAnomHit = null;
    hideAnomTip();
    if (!isDragging) {
      hoverIdx = null;
      hoverProjPivotIdx = -1;
      mouseX = null;
      mouseY = null;
      scheduleOverlayDraw();
    }
  });

  function zoomBy(factor, anchor, pinLatest = false) {
    if (N === 0) return;
    const span = viewEnd - viewStart;
    const loadedMax = maxViewSpan();

    const applySpan = (newSpan) => {
      const pivot = viewStart + anchor * span;
      let nextStart = pivot - anchor * newSpan;
      let nextEnd = pivot + (1 - anchor) * newSpan;
      if (pinLatest) {
        const barW = layout().plotW / newSpan;
        const minPad = (Math.min(56, Math.max(1, Math.floor(barW * 0.72))) / 2 + 6) / barW;
        const minEnd = N - 0.5 + minPad;
        if (nextEnd < minEnd) {
          const shift = minEnd - nextEnd;
          nextStart += shift;
          nextEnd += shift;
        }
      }
      [viewStart, viewEnd] = clampView(nextStart, nextEnd);
    };

    if (factor < 1) {
      pendingZoomSpan = null;
      applySpan(Math.max(MIN_BARS, span * factor));
      const nextSpan = viewEnd - viewStart;
      if (Math.abs(nextSpan - span) > 1e-6 || userZoomBars === null) {
        userZoomBars = barsFromView();
        if (typeof saveAndroidZoomBars === "function") saveAndroidZoomBars(userZoomBars);
      }
      return;
    }

    const baseSpan = isHourly(timeframe) ? Math.max(span, pendingZoomSpan || 0) : span;
    const tfHours = TF_META[timeframe].hours;
    const totalBars = isHourly(timeframe)
      ? Math.max(N, Math.ceil((nowHourTs() - hourlyEarliestBound()) / (tfHours * HOUR_SEC)) + 1 + activeProjCount())
      : N;
    const maxPossible = totalBars + Math.max(0.5, totalBars * 0.015);
    const wanted = Math.max(MIN_BARS, Math.min(maxPossible, baseSpan * factor));

    applySpan(Math.min(loadedMax, wanted));

    if (
      isHourly(timeframe) &&
      !hourlyExhausted &&
      wanted > loadedMax &&
      (hourlyEarliestTs === null || hourlyEarliestTs > hourlyEarliestBound())
    ) {
      // Expand progressively as the user keeps zooming out all the way back to 2015.
      const barsPerChunk = Math.ceil(MAX_CANDLES_PER_REQ / tfHours);
      const stepCap = N + Math.max(barsPerChunk * 2, Math.ceil(N * 1.5));
      pendingZoomSpan = Math.min(wanted, stepCap);
      userZoomBars = Math.max(1, pendingZoomSpan - Math.max(0.5, (pendingZoomSpan * 0.015) / 1.015));
      if (typeof saveAndroidZoomBars === "function") saveAndroidZoomBars(userZoomBars);
      hourlyError = "";
      ensureHourlyRange(hourlyTargetTsForBars(pendingZoomSpan));
    } else {
      const nextSpan = viewEnd - viewStart;
      if (Math.abs(nextSpan - span) > 1e-6 || userZoomBars === null) {
        userZoomBars = barsFromView();
        if (typeof saveAndroidZoomBars === "function") saveAndroidZoomBars(userZoomBars);
      }
      if (isHourly(timeframe)) maybeBackfillHourlyLeft();
    }
  }

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    hideDrawLabelPop();
    if (N === 0) return;
    const rect = getCanvasRect();
    const x = e.clientX - rect.left;
    const L = layout();
    const span = viewEnd - viewStart;

    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) {
      pendingZoomSpan = null;
      const shift = (e.deltaX / L.plotW) * span;
      [viewStart, viewEnd] = clampView(viewStart + shift, viewEnd + shift);
      maybeBackfillHourlyLeft();
    } else {
      const rawAnchor = Math.max(0, Math.min(1, x / L.plotW));
      // When zooming inside the right 50% of the plot and the latest candle is
      // visible, anchor on the latest candle instead of the cursor position.
      const pinLatest = rawAnchor >= 0.5 && viewEnd >= N - 0.5;
      const anchor = pinLatest
        ? Math.max(0, Math.min(1, (N - 0.5 - viewStart) / span))
        : rawAnchor;
      const factor = Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0022);
      zoomBy(factor, anchor, pinLatest);
    }
    hoverIdx = xToIdx(x);
    scheduleDraw();
  }, { passive: false });

  canvas.addEventListener("dblclick", (e) => {
    if (N === 0) return;
    if (typeof hideCandlePop === "function") hideCandlePop();
    const rect = getCanvasRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const L = lastDrawCtx ? lastDrawCtx.L : layout();
    if (hitDivider(y, L)) {
      paneFracs = { ...DEFAULT_PANE_FRACS }; lsSet("tv.paneFracs", paneFracs); resetPaneWindowStates(); scheduleDraw(); return;
    }
    if (L.priceH > 0 && L.cmpAxisW > 0 && x >= L.cmpAxisX && y >= L.priceTop && y <= L.priceBottom && lastDrawCtx && lastDrawCtx.axisCompare) {
      lastDrawCtx.axisCompare.cmp.autoScale = true; scheduleDraw(); return;
    }
    if (L.priceH > 0 && x >= L.axisX && y >= L.priceTop && y <= L.priceBottom) {
      autoScale = true; syncButtons(); scheduleDraw(); return;
    }
    if (!drawHidden && lastDrawCtx) {
      for (const d of drawingsInHitOrder()) {
        if (!isDrawingVisibleOn(d) || !hitTestDrawing(d, x, y, lastDrawCtx)) continue;
        if (d.type === "note") {
          if (isDrawingLocked(d)) { openNoteView(d); lockedReasonToast(d, "edit"); }
          else openNoteEditor(d, false);
          return;
        }
        if (d.type === "text") {
          selectedDrawId = d.id;
          syncDrawBar();
          scheduleDraw();
          if (isDrawingLocked(d)) lockedReasonToast(d, "edit");
          else openTextEditor(d, x, y);
          return;
        }
      }
    }
    pendingZoomSpan = null;
    autoScale = true;
    for (const cmp of compareList) cmp.autoScale = true;
    syncButtons();
    if (isHourly(timeframe)) {
      cancelHourlyFetch();
      userZoomBars = null;
      if (typeof saveAndroidZoomBars === "function") saveAndroidZoomBars(null);
      showLastBars(TF_META[timeframe].defaultBars);
      return;
    }
    const span = viewEnd - viewStart;
    if (span >= maxViewSpan() - 1) {
      userZoomBars = null;
      if (typeof saveAndroidZoomBars === "function") saveAndroidZoomBars(null);
      showLastBars(TF_META[timeframe].defaultBars);
    } else {
      viewStart = 0;
      viewEnd = maxViewSpan();
      scheduleDraw();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (nlConfirmModal && !nlConfirmModal.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof _closeNoteDeleteConfirm === "function") _closeNoteDeleteConfirm(true);
        return;
      }
      if (e.key === "Tab" && nlConfirmCancel && nlConfirmOk) {
        e.preventDefault();
        if (document.activeElement === nlConfirmCancel) nlConfirmOk.focus();
        else nlConfirmCancel.focus();
        return;
      }
      if (e.key !== "Enter" && e.key !== " ") e.stopPropagation();
      return;
    }
    const corrModEl = document.getElementById("corr-modal");
    if (corrModEl && !corrModEl.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof closeCorrModalOrPicker === "function") closeCorrModalOrPicker();
        return;
      }
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      return;
    }
    const volModEl = document.getElementById("vol-modal");
    if (volModEl && !volModEl.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof closeVolModalOrPicker === "function") closeVolModalOrPicker();
        return;
      }
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      return;
    }
    const scanModEl = document.getElementById("scan-modal");
    if (scanModEl && !scanModEl.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof closeScanModal === "function") closeScanModal();
        return;
      }
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
      return;
    }
    const syncModEl = document.getElementById("sync-modal");
    if (syncModEl && !syncModEl.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof closeSyncModal === "function") closeSyncModal();
        return;
      }
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
      return;
    }
    const symInfoModEl = document.getElementById("syminfo-modal");
    if (symInfoModEl && !symInfoModEl.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof closeSymbolInfoModal === "function") closeSymbolInfoModal();
        return;
      }
      return;
    }
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT")) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undoDrawing(); return; }
      if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redoDrawing(); return; }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const map = { t: "trend", e: "ray", c: "channel", h: "hline", j: "hray", v: "vline", n: "text", m: "note", p: "prange", r: "ptarget" };
      const k = e.key.toLowerCase();
      if (map[k]) { e.preventDefault(); setActiveTool(map[k]); return; }
      if (k === "g") { e.preventDefault(); gotoBtn.click(); return; }
      if (k === "w" && !IS_EMBED) { e.preventDefault(); openSidePanel("wl", true); return; }
      if (k === "l" && !IS_EMBED) { e.preventDefault(); openSidePanel("nl", true); return; }
      if (k === "a" && !IS_EMBED) { e.preventDefault(); openSidePanel("al", true); return; }
      if (k === "k" && !IS_EMBED) { e.preventDefault(); if (typeof openCorrModal === "function") openCorrModal(); return; }
      if (k === "u" && !IS_EMBED) { e.preventDefault(); if (typeof openVolModal === "function") openVolModal(); return; }
      if (k === "s" && !IS_EMBED) { e.preventDefault(); if (typeof openScanModal === "function") openScanModal(false); return; }
      if (k === "d" && !IS_EMBED) { e.preventDefault(); if (typeof openSyncModal === "function") openSyncModal(); return; }
      if (k === "i" && !IS_EMBED) { e.preventDefault(); if (typeof openSymbolInfoModal === "function") openSymbolInfoModal(activeSymbol); return; }
      if (k === "y" && !IS_EMBED) { e.preventDefault(); openSidePanel("th", true); return; }
      return;
    }
    if (e.key === "Escape") {
      if (dragMode === "proj_pivot" && dragProjPivot) {
        const dp = dragProjPivot;
        dragProjPivot = null;
        isDragging = false;
        dragMode = null;
        hoverProjPivotIdx = -1;
        setCanvasCursor("crosshair");
        projWavePts = dp.origPts;
        if (REAL_N > 0) {
          syncFutureBarsPrice(DATA[REAL_N - 1][4]);
          recomputeMas();
          recomputeMacd();
        }
        syncProjUi(true);
        scheduleDraw();
        return;
      }
      const visWasOpen = dbVisPop && !dbVisPop.hidden;
      const ctxWasOpen = ctxMenu && !ctxMenu.hidden;
      if (_closeAllPopovers) _closeAllPopovers();
      if (visWasOpen) { dbVisBtn.focus(); return; }
      if (ctxWasOpen) return;
      if (openNoteId) { closeNotePopover(false); return; }
      if (openCandleIdx !== null && typeof hideCandlePop === "function") { hideCandlePop(); scheduleDraw(); return; }
      if (activeReviewTradeId && typeof closeTradeReviewPop === "function") { closeTradeReviewPop(); return; }
      if (paperPickTarget) { setPaperPickTarget(null); return; }
      if (draftDraw) { draftDraw = null; scheduleDraw(); return; }
      if (measureState) { measureState = null; scheduleDraw(); return; }
      if (activeTool !== "select") { setActiveTool("select"); return; }
      if (selectedDrawId) { selectedDrawId = null; syncDrawBar(); scheduleDraw(); return; }
      if (maximizedPane) { maximizedPane = null; scheduleDraw(true); return; }
      if (replayActive || replayPicking) { exitReplay(); return; }
      return;
    }
    if (e.key === "F1" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!IS_EMBED && typeof openUserGuide === "function") {
        e.preventDefault();
        openUserGuide();
      }
      return;
    }
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openSymbolPicker();
      return;
    }
    if (e.key === "1") { setActiveTool("select"); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && selectedDrawId) {
      const selD = curDrawings().find((x) => x.id === selectedDrawId);
      if (selD && isDrawingVisibleOn(selD)) {
        e.preventDefault();
        if (isDrawingLocked(selD)) { lockedReasonToast(selD, "delete"); return; }
        dbDelBtn.click();
        return;
      }
    }
    if (N === 0) return;
    const span = viewEnd - viewStart;
    if (e.key === "ArrowLeft") {
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(viewStart - span * 0.15, viewEnd - span * 0.15);
      scheduleDraw();
      maybeBackfillHourlyLeft();
    } else if (e.key === "ArrowRight") {
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(viewStart + span * 0.15, viewEnd + span * 0.15);
      scheduleDraw();
    } else if (e.key === "+" || e.key === "=") {
      zoomBy(0.78, 1);
      scheduleDraw();
    } else if (e.key === "-") {
      zoomBy(1 / 0.78, 1);
      scheduleDraw();
    } else if (e.key === "l" || e.key === "L") {
      setScale(scaleMode === "log" ? "linear" : "log");
    } else if (e.key === "m" || e.key === "M") {
      toggleMacd();
    }
  });

  for (const b of tfBtns) b.addEventListener("click", () => setTimeframe(b.dataset.tf));
  maBtn.addEventListener("click", toggleMa);
  macdBtn.addEventListener("click", toggleMacd);
  sigSelect.addEventListener("change", () => {
    signalMode = sigSelect.value;
    lsSet("tv.signalMode", signalMode);
    sigSelect.blur();
    recomputeSignals();
    syncButtons();
    scheduleDraw();
  });
  for (const b of scaleBtns) b.addEventListener("click", () => setScale(b.dataset.scale));
  overlayRetryBtn.addEventListener("click", () => {
    if (!isSpotSymbol() && !(isIndexSymbol() && isHourly(timeframe) && hasHourlyData())) return;
    if (isHourly(timeframe)) {
      hourlyError = "";
      const targetBars = pendingZoomSpan || preferredBarsFor(timeframe);
      ensureHourlyRange(hourlyTargetTsForBars(targetBars));
    } else {
      dailyError = "";
      ensureDailyHistory(activeSymbol.id);
    }
  });
