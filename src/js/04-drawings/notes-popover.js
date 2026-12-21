  function openTextEditor(d, x, y) {
    editingTextDraw = d;
    textEditor.value = d.text || "";
    textEditor.hidden = false;
    textEditor.style.left = `${Math.max(6, Math.min(width - 160, x))}px`;
    textEditor.style.top = `${Math.max(6, Math.min(height - 34, y - 14))}px`;
    textEditor.focus();
    textEditor.select();
  }

  function commitTextEditor(save) {
    if (!editingTextDraw) return;
    const d = editingTextDraw;
    editingTextDraw = null;
    textEditor.hidden = true;
    const txt = textEditor.value.trim();
    if (save && txt) {
      pushUndo();
      d.text = txt;
      if (!curDrawings().includes(d)) curDrawings().push(d);
      selectedDrawId = d.id;
      saveDrawings(); syncDrawBar();
    } else if (!curDrawings().includes(d) && save) {
      // ignore empty new note
    }
    scheduleDraw();
  }
  textEditor.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); commitTextEditor(true); }
    else if (e.key === "Escape") { e.preventDefault(); commitTextEditor(false); }
  });
  textEditor.addEventListener("blur", () => commitTextEditor(true));

  function activeNoteDraw() {
    if (editingNoteDraw) return editingNoteDraw;
    if (!openNoteId) return null;
    return curDrawings().find((x) => x.id === openNoteId && x.type === "note") || null;
  }

  let _notePopW = 0;
  let _notePopH = 0;

  function formatNoteMeta(d) {
    const pLbl = NOTE_PANE_LABELS[(d && d.pane) || "price"] || "Price";
    if (!d || !d.p1 || !Number.isFinite(d.p1.ts)) return pLbl;
    let dStr;
    if (replayBlind) {
      dStr = isHourly(timeframe)
        ? fmtBlindHourTs(d.p1.ts, true)
        : fmtBlindDayIso(isoFromTs(d.p1.ts).slice(0, 10));
    } else if (isHourly(timeframe) && typeof formatLocalDateTime === "function") {
      dStr = formatLocalDateTime(d.p1.ts);
    } else {
      dStr = isoFromTs(d.p1.ts).slice(0, 10);
    }
    return `${pLbl} \u00b7 ${dStr}`;
  }

  function refreshNotePopDims() {
    if (!notePop || notePop.hidden) return;
    const w = notePop.offsetWidth;
    const h = notePop.offsetHeight;
    if (w > 0) _notePopW = w;
    if (h > 0) _notePopH = h;
  }

  function syncNotePopoverStyle(d) {
    if (!notePop || !d) return;
    const fs = clampNoteFontSize(d.fontSize);
    const col = d.color || "#0284c7";
    notePop.style.borderLeftColor = col;
    if (notePopMeta) notePopMeta.textContent = formatNoteMeta(d);
    if (noteFsValBtn) noteFsValBtn.textContent = `${fs}px`;
    if (notePopBody) {
      notePopBody.style.fontSize = `${fs}px`;
      notePopBody.style.maxWidth = fs > 15 ? `min(${Math.round(340 + (fs - 15) * 18)}px, calc(100vw - 88px))` : "360px";
      notePopBody.textContent = d.text || "";
    }
    if (notePopTa) notePopTa.style.fontSize = `${fs}px`;
  }

  function positionNotePopover(dc = lastDrawCtx) {
    if (!notePop || notePop.hidden) return;
    const d = activeNoteDraw();
    if (!d || drawHidden || !isDrawingVisibleOn(d) || !dc) {
      if (!editingNoteDraw) closeNotePopover(false);
      else notePop.style.visibility = "hidden";
      return;
    }
    const g = noteMarkerGeom(d, dc);
    if (!g) {
      if (!editingNoteDraw) closeNotePopover(false);
      else notePop.style.visibility = "hidden";
      return;
    }
    const offscreen = g.x < -g.bw || g.x > dc.L.plotW + g.bw || g.y < g.pane.top - 10 || g.y > g.pane.bottom + 10;
    if (offscreen) {
      notePop.style.visibility = "hidden";
      return;
    }
    notePop.style.visibility = "visible";
    if (!_notePopW || !_notePopH) refreshNotePopDims();
    const pw = _notePopW || (editingNoteDraw ? 358 : 240);
    const ph = _notePopH || (editingNoteDraw ? 215 : 80);
    const maxL = Math.max(6, Math.min(dc.L.plotW - pw - 6, width - pw - 6));
    let left = g.x - pw * 0.5;
    left = Math.max(6, Math.min(maxL, left));
    const spaceAbove = (g.flip ? g.y : g.by) - 8;
    const spaceBelow = height - (g.flip ? g.by + g.bh : g.y) - 8;
    let top;
    if (spaceBelow >= ph || spaceBelow >= spaceAbove) {
      top = (g.flip ? g.by + g.bh : g.y) + 6;
    } else {
      top = (g.flip ? g.y : g.by) - ph - 6;
    }
    top = Math.max(6, Math.min(height - ph - 6, top));
    notePop.style.left = `${Math.round(left)}px`;
    notePop.style.top = `${Math.round(top)}px`;
  }

  function openNoteView(d) {
    if (!d || d.type !== "note" || !notePop) return;
    if (editingNoteDraw && editingNoteDraw.id !== d.id) commitNoteEditor(true);
    editingNoteDraw = null;
    openNoteId = d.id;
    selectedDrawId = d.id;
    syncNotePopoverStyle(d);
    notePopBody.hidden = false;
    notePopEdit.hidden = true;
    notePopEditBtn.hidden = false;
    notePop.hidden = false;
    notePop.style.visibility = "visible";
    refreshNotePopDims();
    syncDrawBar();
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  function openNoteEditor(d, isNew = false) {
    if (!d || d.type !== "note" || !notePop) return;
    if (editingNoteDraw && editingNoteDraw.id !== d.id) commitNoteEditor(true);
    editingNoteDraw = d;
    openNoteId = d.id;
    selectedDrawId = d.id;
    notePopTa.style.width = "";
    notePopTa.style.height = "";
    notePopTa.value = d.text || "";
    syncNotePopoverStyle(d);
    notePopBody.hidden = true;
    notePopEdit.hidden = false;
    notePopEditBtn.hidden = true;
    notePop.hidden = false;
    notePop.style.visibility = "visible";
    refreshNotePopDims();
    if (!isNew) syncDrawBar();
    else {
      // Allow tweaking color/font size in drawBar even while authoring a brand-new note
      syncDrawBar();
    }
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    requestAnimationFrame(() => {
      if (editingNoteDraw !== d) return;
      positionNotePopover(lastDrawCtx);
      notePopTa.focus();
      const len = notePopTa.value.length;
      notePopTa.setSelectionRange(len, len);
    });
  }

  function closeNotePopover(saveEdit = true) {
    if (editingNoteDraw) {
      commitNoteEditor(saveEdit);
      return;
    }
    if (openNoteId === null && (!notePop || notePop.hidden)) return;
    openNoteId = null;
    if (notePop) notePop.hidden = true;
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  function commitNoteEditor(save) {
    if (!editingNoteDraw) return;
    const d = editingNoteDraw;
    const isExisting = curDrawings().includes(d);
    const txt = notePopTa ? notePopTa.value.trim() : "";
    editingNoteDraw = null;
    openNoteId = null;
    if (notePop) notePop.hidden = true;
    if (save && txt) {
      if (!isExisting || d.text !== txt) {
        pushUndo();
        d.text = txt;
        if (!Number.isFinite(Number(d.createdMs)) || Number(d.createdMs) <= 0) d.createdMs = Date.now();
        if (!isExisting) curDrawings().push(d);
        saveDrawings();
      }
      if (isDrawingVisibleOn(d)) selectedDrawId = d.id;
    } else if (!isExisting) {
      if (selectedDrawId === d.id) selectedDrawId = null;
    }
    syncDrawBar();
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  function syncNoteAfterMutation() {
    if (!openNoteId) return;
    const d = curDrawings().find((x) => x.id === openNoteId && x.type === "note");
    if (!d) {
      editingNoteDraw = null;
      openNoteId = null;
      if (notePop) notePop.hidden = true;
    } else if (!editingNoteDraw) {
      syncNotePopoverStyle(d);
      positionNotePopover(lastDrawCtx);
    }
  }

  function setNoteFontSize(nextSize) {
    const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
    if (!d) return;
    const fs = clampNoteFontSize(nextSize);
    drawFontSize = fs;
    saveDrawPrefs();
    if (clampNoteFontSize(d.fontSize) !== fs) {
      const isExisting = curDrawings().includes(d);
      if (isExisting) pushUndo();
      d.fontSize = fs;
      if (isExisting) saveDrawings();
    }
    syncNotePopoverStyle(d);
    syncDrawBar();
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    if (_onNoteActiveChanged) _onNoteActiveChanged();
  }

  if (notePop) {
    notePop.addEventListener("pointerdown", (e) => e.stopPropagation());
    notePopTa.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); commitNoteEditor(false); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); commitNoteEditor(true); }
    });
    notePopSaveBtn.addEventListener("click", () => commitNoteEditor(true));
    notePopCancelBtn.addEventListener("click", () => commitNoteEditor(false));
    notePopCloseBtn.addEventListener("click", () => closeNotePopover(false));
    notePopEditBtn.addEventListener("click", () => {
      const d = activeNoteDraw();
      if (d) openNoteEditor(d, false);
    });
    noteFsDecBtn.addEventListener("click", () => {
      const d = activeNoteDraw();
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) - 1);
    });
    noteFsIncBtn.addEventListener("click", () => {
      const d = activeNoteDraw();
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) + 1);
    });
    noteFsValBtn.addEventListener("click", () => setNoteFontSize(NOTE_FONT_DEFAULT));
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        if (!notePop.hidden) {
          refreshNotePopDims();
          positionNotePopover(lastDrawCtx);
        }
      }).observe(notePop);
    }
  }
  if (dbFsDecBtn) {
    dbFsDecBtn.addEventListener("click", () => {
      const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) - 1);
    });
    dbFsIncBtn.addEventListener("click", () => {
      const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
      if (d) setNoteFontSize(clampNoteFontSize(d.fontSize) + 1);
    });
    dbFsValBtn.addEventListener("click", () => setNoteFontSize(NOTE_FONT_DEFAULT));
  }
  if (dbNoteEditBtn) {
    dbNoteEditBtn.addEventListener("click", () => {
      const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId && x.type === "note");
      if (d) openNoteEditor(d, !curDrawings().includes(d));
    });
  }

  function clonePt(p) { return { ts: p.ts, price: p.price }; }
  function cloneDraw(d) { return JSON.parse(JSON.stringify(d)); }

  function shiftDrawing(d, orig, dIdx, dPriceMul, dPriceAdd, logM) {
    const mv = (p) => ({
      ts: idxToTs(tsToIdx(p.ts) + dIdx),
      price: logM ? Math.max(1e-12, p.price * dPriceMul) : p.price + dPriceAdd,
    });
    if (d.p1) d.p1 = mv(orig.p1);
    if (d.p2) d.p2 = mv(orig.p2);
    if (d.p3 && orig.p3) d.p3 = mv(orig.p3);
    if (d.p4 && orig.p4) d.p4 = mv(orig.p4);
  }

  for (const b of toolBtns) b.addEventListener("click", () => setActiveTool(b.dataset.tool));
  function openMagnetPop() {
    if (!magnetPop || !magnetBtn) return;
    const willOpen = magnetPop.hidden;
    if (_closeAllPopovers) _closeAllPopovers();
    if (!willOpen) return;
    syncDrawPrefsUi();
    magnetPop.hidden = false;
    const r = magnetBtn.getBoundingClientRect();
    const pw = magnetPop.offsetWidth || 210;
    const ph = magnetPop.offsetHeight || 130;
    const left = Math.min(window.innerWidth - pw - 6, r.right + 8);
    const top = Math.max(6, Math.min(window.innerHeight - ph - 6, r.top - 4));
    magnetPop.style.left = `${Math.round(left)}px`;
    magnetPop.style.top = `${Math.round(top)}px`;
    if (magnetMenuBtn) magnetMenuBtn.setAttribute("aria-expanded", "true");
  }
  magnetBtn.addEventListener("click", () => {
    magnetOn = !magnetOn;
    if (magnetPop && !magnetPop.hidden && _closeAllPopovers) _closeAllPopovers();
    syncDrawPrefsUi();
    saveDrawPrefs();
  });
  magnetBtn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openMagnetPop();
  });
  if (magnetMenuBtn) {
    magnetMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openMagnetPop();
    });
  }
  if (magnetPop) {
    magnetPop.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mag]");
      if (!btn) return;
      const mode = btn.dataset.mag;
      if (mode === "off") {
        magnetOn = false;
      } else if (mode === "weak" || mode === "strong") {
        magnetOn = true;
        magnetStrength = mode;
      }
      if (_closeAllPopovers) _closeAllPopovers();
      syncDrawPrefsUi();
      saveDrawPrefs();
    });
  }
  lockDrawBtn.addEventListener("click", () => { drawLocked = !drawLocked; syncDrawPrefsUi(); saveDrawPrefs(); });
  hideDrawBtn.addEventListener("click", () => { drawHidden = !drawHidden; if (drawHidden) closeNotePopover(true); syncDrawPrefsUi(); saveDrawPrefs(); syncDrawBar(); scheduleDraw(); });
  syncDrawPrefsUi();
  undoBtn.addEventListener("click", undoDrawing);
  redoBtn.addEventListener("click", redoDrawing);
  const DRAW_TYPE_LABELS = {
    trend: "Trendline", ray: "Ray", channel: "Parallel Channel",
    hline: "Horizontal Line", hray: "Horizontal Ray", vline: "Vertical Line",
    text: "Text Label", note: "Note Marker", prange: "Price Range", ptarget: "Price Target",
  };
  function requestConfirm(opts) {
    if (typeof _openConfirmModal === "function") _openConfirmModal(opts);
    else if (opts && typeof opts.onConfirm === "function") opts.onConfirm();
  }
  function requestDeleteDrawing(d, triggerEl = null) {
    if (!d || !activeSymbol) return;
    const wasBlind = replayBlind;
    const symId = activeSymbol.id;
    const symLabel = wasBlind ? "Blind Replay" : (activeSymbol.label || symId);
    const drawId = d.id;
    const isNote = d.type === "note";
    const isText = d.type === "text";
    const paneLbl = NOTE_PANE_LABELS[d.pane || "price"] || "Price";
    const typeLbl = DRAW_TYPE_LABELS[d.type] || "drawing";
    const title = isNote ? "Delete note?" : isText ? "Delete text label?" : "Delete drawing?";
    const message = isNote
      ? `Remove this note from ${symLabel} (${noteTimeframe(d)} \u00b7 ${paneLbl})?`
      : `Remove this ${typeLbl} from ${symLabel}?`;
    const preview = isNote ? String(d.text || "").trim() : isText ? String(d.text || "Note") : "";
    requestConfirm({
      title,
      message,
      preview,
      previewColor: d.color || "#0284c7",
      okLabel: "Delete",
      triggerEl,
      onConfirm: () => {
        if (wasBlind && replayBlind) {
          const next = blindDrawings.filter((x) => x && x.id !== drawId);
          if (next.length === blindDrawings.length) return;
          pushUndo();
          blindDrawings = next;
          if (openNoteId === drawId) closeNotePopover(false);
          if (selectedDrawId === drawId) selectedDrawId = null;
          syncUndoBtns(); syncDrawBar(); scheduleDraw();
          return;
        }
        const arr = Array.isArray(drawingsBySym[symId]) ? drawingsBySym[symId] : [];
        const next = arr.filter((x) => x && x.id !== drawId);
        if (next.length === arr.length) return;
        if (activeSymbol && activeSymbol.id === symId) pushUndo();
        drawingsBySym[symId] = next;
        if (activeSymbol && activeSymbol.id === symId) {
          if (openNoteId === drawId) closeNotePopover(false);
          if (selectedDrawId === drawId) selectedDrawId = null;
          syncDrawBar();
          scheduleDraw();
        }
        saveDrawings(symId);
      },
    });
  }
  clearDrawBtn.addEventListener("click", () => {
    const list = curDrawings();
    if (!list.length || !activeSymbol) return;
    const wasBlind = replayBlind;
    const symId = activeSymbol.id;
    const symLabel = wasBlind ? "Blind Replay" : (activeSymbol.label || symId);
    const total = list.length;
    const noteCnt = list.filter((x) => x && x.type === "note").length;
    const noteSuffix = noteCnt > 0 ? ` (including ${noteCnt} note${noteCnt === 1 ? "" : "s"})` : "";
    requestConfirm({
      title: "Remove all drawings?",
      message: `Remove all ${total} drawing${total === 1 ? "" : "s"}${noteSuffix} from ${symLabel}?`,
      okLabel: "Remove all",
      triggerEl: clearDrawBtn,
      onConfirm: () => {
        if (wasBlind && replayBlind) {
          if (!blindDrawings.length) return;
          pushUndo();
          blindDrawings = [];
          closeNotePopover(false);
          selectedDrawId = null;
          syncUndoBtns(); syncDrawBar(); scheduleDraw();
          return;
        }
        const cur = Array.isArray(drawingsBySym[symId]) ? drawingsBySym[symId] : [];
        if (!cur.length) return;
        if (activeSymbol && activeSymbol.id === symId) pushUndo();
        drawingsBySym[symId] = [];
        if (activeSymbol && activeSymbol.id === symId) {
          selectedDrawId = null;
          closeNotePopover(false);
          syncDrawBar();
          scheduleDraw();
        }
        saveDrawings(symId);
      },
    });
  });
  drawBar.querySelectorAll(".swatch-btn").forEach((b) => b.addEventListener("click", () => {
    const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    const isExisting = curDrawings().includes(d);
    if (isExisting) pushUndo();
    d.color = drawColor = b.dataset.dcol;
    if (isExisting) saveDrawings();
    saveDrawPrefs();
    if (d.type === "note" && (openNoteId === d.id || editingNoteDraw === d)) syncNotePopoverStyle(d);
    syncDrawBar(); scheduleDraw();
  }));
  drawBar.querySelectorAll("[data-dw]").forEach((b) => b.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    pushUndo(); d.width = drawWidth = Number(b.dataset.dw); saveDrawings(); saveDrawPrefs(); syncDrawBar(); scheduleDraw();
  }));
  drawBar.querySelectorAll("[data-ds]").forEach((b) => b.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    pushUndo(); d.style = drawStyle = b.dataset.ds; saveDrawings(); saveDrawPrefs(); syncDrawBar(); scheduleDraw();
  }));
  dbExtBtn.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    pushUndo();
    if (d.type === "ray") { d.type = "trend"; d.extend = false; }
    else d.extend = !d.extend;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  });
  function toggleChannelExt(side) {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || d.type !== "channel") return;
    pushUndo();
    const cur = channelExtFlags(d);
    d.extendLeft = side === "left" ? !cur.left : cur.left;
    d.extendRight = side === "right" ? !cur.right : cur.right;
    d.extend = d.extendLeft || d.extendRight;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  }
  if (dbExtLBtn) dbExtLBtn.addEventListener("click", () => toggleChannelExt("left"));
  if (dbExtRBtn) dbExtRBtn.addEventListener("click", () => toggleChannelExt("right"));
  if (dbVisBtn && dbVisPop) {
    dbVisBtn.addEventListener("click", (e) => { e.stopPropagation(); openDrawVisPop(); });
    dbVisPop.querySelectorAll("[data-vp]").forEach((b) => b.addEventListener("click", () => {
      const vp = b.dataset.vp;
      const curIdx = ALL_TFS.indexOf(timeframe);
      if (vp === "all") applyDrawingTfs(ALL_TFS);
      else if (vp === "only") applyDrawingTfs([timeframe]);
      else if (vp === "below") applyDrawingTfs(ALL_TFS.slice(0, curIdx + 1));
      else if (vp === "above") applyDrawingTfs(ALL_TFS.slice(curIdx));
    }));
    dbVisGroups.addEventListener("change", (e) => {
      const chk = e.target.closest("[data-vgrp]");
      if (!chk) return;
      const grp = MA_TF_GROUPS.find((g) => g.key === chk.dataset.vgrp);
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (!grp || !d) return;
      const set = new Set(Array.isArray(d.tfs) ? d.tfs : ALL_TFS);
      if (chk.checked) { for (const tf of grp.tfs) set.add(tf); }
      else { for (const tf of grp.tfs) set.delete(tf); }
      if (set.size === 0) { syncDrawVisPop(d); return; }
      applyDrawingTfs(Array.from(set));
    });
    dbVisGroups.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-vtf]");
      if (!btn || btn.disabled) return;
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (!d) return;
      const set = new Set(Array.isArray(d.tfs) ? d.tfs : ALL_TFS);
      const tf = btn.dataset.vtf;
      if (set.has(tf)) { if (set.size <= 1) return; set.delete(tf); }
      else set.add(tf);
      applyDrawingTfs(Array.from(set));
    });
  }
  dbCloneBtn.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || !lastDrawCtx) return;
    pushUndo();
    const c = cloneDraw(d); c.id = newDrawId();
    if (c.type === "note") {
      c.tfs = [timeframe];
      c.createdMs = Date.now();
      const pane = paneForNote(c, lastDrawCtx);
      c.p1.ts = idxToTs(tsToIdx(d.p1.ts) + 3);
      if (pane && pane.h > 0) {
        const ny = Math.max(pane.top + 8, Math.min(pane.bottom - 8, pane.toY(d.p1.price) + Math.max(10, pane.h * 0.04)));
        c.p1.price = pane.fromY(ny);
      }
    } else {
      const spanP = lastDrawCtx.bounds.hi - lastDrawCtx.bounds.lo;
      shiftDrawing(c, d, 3, 1.015, spanP * 0.02, scaleMode === "log");
    }
    curDrawings().push(c); selectedDrawId = c.id;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  });
  dbDelBtn.addEventListener("click", () => {
    if (!selectedDrawId) return;
    if (editingNoteDraw && editingNoteDraw.id === selectedDrawId && !curDrawings().includes(editingNoteDraw)) {
      closeNotePopover(false);
      return;
    }
    const d = curDrawings().find((x) => x && x.id === selectedDrawId);
    if (!d) return;
    requestDeleteDrawing(d, dbDelBtn);
  });

  function hitDivider(y, L) {
    for (const d of L.dividers) {
      if (Math.abs(y - d.y) <= 5) return d;
    }
    return null;
  }

  let _onReplayPick = null;
  let _closeAllPopovers = null;
