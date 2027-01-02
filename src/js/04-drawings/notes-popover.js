  function openTextEditor(d, x, y) {
    if (d && curDrawings().includes(d) && isDrawingLocked(d)) {
      lockedReasonToast(d, "edit");
      return;
    }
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
      const isExisting = curDrawings().includes(d);
      if (isExisting && isDrawingLocked(d)) { scheduleDraw(); return; }
      pushUndo();
      d.text = txt;
      if (!isExisting) curDrawings().push(d);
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
  let noteAlertsOpen = false;

  function resetNoteAlertInputs() {
    if (noteAlDateIn) noteAlDateIn.value = defaultNoteAlertDateIso();
    if (noteAlTimeIn) noteAlTimeIn.value = NOTE_ALERT_DEFAULT_TIME;
  }

  function renderNotePopAlerts(d) {
    if (!notePopAlertsEl || !d) return;
    const isExisting = curDrawings().includes(d);
    const locked = isExisting && isDrawingLocked(d);
    const sum = noteAlertSummary(d);
    const expanded = noteAlertsOpen;
    if (notePopAlertBtn) {
      notePopAlertBtn.classList.toggle("due", sum.hasDue);
      notePopAlertBtn.classList.toggle("active", !sum.hasDue && (expanded || sum.hasUpcoming));
      notePopAlertBtn.setAttribute("aria-expanded", String(expanded));
      if (notePopAlertLbl) {
        notePopAlertLbl.textContent = sum.total > 0 ? t(`Alert (${sum.total})`) : t("Alert");
      }
      notePopAlertBtn.title = t(locked
        ? "Note is locked \u2014 unlock to change alerts"
        : "Set note alerts (default 11:00 AM)");
    }
    if (noteAlTitleEl) {
      noteAlTitleEl.textContent = sum.total > 0 ? t(`Note Alerts (${sum.total})`) : t("Note Alerts");
    }
    notePopAlertsEl.hidden = !expanded;
    if (noteAlDateIn) noteAlDateIn.disabled = locked;
    if (noteAlTimeIn) noteAlTimeIn.disabled = locked;
    if (noteAlAddBtn) {
      noteAlAddBtn.disabled = locked;
      noteAlAddBtn.title = t(locked ? "Note is locked \u2014 unlock to change alerts" : "Add alert for this note");
    }
    if (!expanded || !noteAlListEl) return;
    if (noteAlDateIn && !noteAlDateIn.value) noteAlDateIn.value = defaultNoteAlertDateIso();
    if (noteAlTimeIn && !noteAlTimeIn.value) noteAlTimeIn.value = NOTE_ALERT_DEFAULT_TIME;

    noteAlListEl.textContent = "";
    if (!sum.list.length) {
      const emp = document.createElement("div");
      emp.className = "note-al-empty";
      emp.textContent = t("No alerts set");
      noteAlListEl.appendChild(emp);
      return;
    }
    const now = Date.now();
    for (let i = 0; i < sum.list.length; i++) {
      const a = sum.list[i];
      const at = Number(a.atMs);
      const isDue = at <= now && !a.dismissed;
      const isPast = at <= now && Boolean(a.dismissed);
      const row = document.createElement("div");
      row.className = "note-al-row " + (isDue ? "due" : isPast ? "past" : "upcoming");

      const left = document.createElement("span");
      left.className = "note-al-row-l";
      const tm = document.createElement("span");
      tm.textContent = fmtNoteAlertTime(at);
      const st = document.createElement("span");
      st.className = "note-al-st";
      st.textContent = t(isDue ? "Due" : isPast ? "Done" : "Upcoming");
      left.append(tm, st);

      const acts = document.createElement("span");
      acts.className = "note-al-row-acts";
      if (isDue) {
        const ack = document.createElement("button");
        ack.type = "button";
        ack.className = "note-al-mini ack";
        ack.textContent = t("Dismiss");
        ack.addEventListener("click", (e) => {
          e.stopPropagation();
          dismissNoteAlertOnDraw(d, a.id);
        });
        acts.appendChild(ack);
      }
      const del = document.createElement("button");
      del.type = "button";
      del.className = "note-al-mini del";
      del.textContent = "\u00d7";
      del.disabled = locked;
      del.title = t(locked ? "Note is locked \u2014 unlock to change alerts" : "Remove");
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        removeNoteAlertOnDraw(d, a.id);
      });
      acts.appendChild(del);

      row.append(left, acts);
      noteAlListEl.appendChild(row);
    }
  }

  function addNoteAlertOnDraw(d, dateIso, timeHm) {
    if (!d || d.type !== "note") return;
    const isExisting = curDrawings().includes(d);
    if (isExisting && isDrawingLocked(d)) {
      lockedReasonToast(d, "edit");
      return;
    }
    const atMs = parseLocalDateTimeMs(dateIso, timeHm || NOTE_ALERT_DEFAULT_TIME);
    if (!Number.isFinite(atMs) || atMs <= 0) {
      showToast("Please pick a valid alert date and time");
      return;
    }
    const curList = getNoteAlerts(d);
    if (curList.some((a) => Math.abs(Number(a.atMs) - atMs) < 60000)) {
      showToast("Alert already exists for that time");
      return;
    }
    if (isExisting) pushUndo();
    const entry = {
      id: newNoteAlertId(),
      atMs,
      triggered: false,
      triggeredMs: null,
      dismissed: false,
    };
    if (!Array.isArray(d.alerts)) d.alerts = [];
    d.alerts.push(entry);
    d.alerts.sort((a, b) => Number(a.atMs) - Number(b.atMs));
    noteAlertsOpen = true;
    if (isExisting) saveDrawings();
    if (noteAlTimeIn) noteAlTimeIn.value = NOTE_ALERT_DEFAULT_TIME;
    renderNotePopAlerts(d);
    refreshNotePopDims();
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    if (_onNotesChanged) _onNotesChanged();
    showToast("Note alert added");
    if (window.Notification && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    if (isExisting && atMs <= Date.now() && typeof _checkNoteAlerts === "function") {
      _checkNoteAlerts();
    }
  }

  function removeNoteAlertOnDraw(d, alertId) {
    if (!d || d.type !== "note" || !Array.isArray(d.alerts)) return;
    const isExisting = curDrawings().includes(d);
    if (isExisting && isDrawingLocked(d)) {
      lockedReasonToast(d, "edit");
      return;
    }
    const next = d.alerts.filter((a) => a && a.id !== alertId);
    if (next.length === d.alerts.length) return;
    if (isExisting) pushUndo();
    if (next.length) d.alerts = next;
    else delete d.alerts;
    if (isExisting) saveDrawings();
    renderNotePopAlerts(d);
    refreshNotePopDims();
    positionNotePopover(lastDrawCtx);
    scheduleDraw();
    if (_onNotesChanged) _onNotesChanged();
    showToast("Note alert removed");
  }

  function dismissNoteAlertOnDraw(d, alertId, symIdOverride = null) {
    if (!d || d.type !== "note" || !Array.isArray(d.alerts)) return;
    let changed = false;
    for (let i = 0; i < d.alerts.length; i++) {
      const a = d.alerts[i];
      if (a && a.id === alertId && !a.dismissed) {
        a.triggered = true;
        if (!a.triggeredMs) a.triggeredMs = Date.now();
        a.dismissed = true;
        changed = true;
      }
    }
    if (!changed) return;
    const sid = symIdOverride || (activeSymbol ? activeSymbol.id : null);
    if (sid) saveDrawings(sid);
    if (activeNoteDraw() === d) {
      renderNotePopAlerts(d);
      refreshNotePopDims();
      positionNotePopover(lastDrawCtx);
    }
    scheduleDraw();
    if (_onNotesChanged) _onNotesChanged();
    showToast("Note alert dismissed");
  }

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
    const isExisting = curDrawings().includes(d);
    const selfLocked = Boolean(d.locked);
    const locked = isExisting && isDrawingLocked(d);
    const isEditingThis = editingNoteDraw === d;
    notePop.style.borderLeftColor = col;
    if (notePopMeta) {
      const metaBase = formatNoteMeta(d);
      notePopMeta.textContent = locked ? `${metaBase} \u00b7 ${t("Locked")}` : metaBase;
    }
    if (noteFsValBtn) noteFsValBtn.textContent = `${fs}px`;
    if (noteFsDecBtn) noteFsDecBtn.disabled = locked;
    if (noteFsValBtn) noteFsValBtn.disabled = locked;
    if (noteFsIncBtn) noteFsIncBtn.disabled = locked;
    if (notePopEditBtn) {
      notePopEditBtn.disabled = locked;
      notePopEditBtn.title = t(locked ? "Note is locked \u2014 unlock to edit" : "Edit note");
    }
    if (notePopLockBtn) {
      notePopLockBtn.hidden = isEditingThis || !isExisting;
      notePopLockBtn.classList.toggle("active", selfLocked);
      notePopLockBtn.setAttribute("aria-pressed", String(selfLocked));
      if (notePopLockLbl) notePopLockLbl.textContent = t(selfLocked ? "Locked" : "Lock");
      notePopLockBtn.title = t(selfLocked
        ? (drawLocked ? "Unlock this note (global 'Lock all drawings' is also active)" : "Unlock note to allow changes")
        : (drawLocked ? "Lock this note individually (global 'Lock all drawings' is currently active)" : "Lock note (prevent changes)"));
    }
    if (notePopBody) {
      notePopBody.style.fontSize = `${fs}px`;
      notePopBody.style.maxWidth = fs > 15 ? `min(${Math.round(340 + (fs - 15) * 18)}px, calc(100vw - 88px))` : "360px";
      notePopBody.textContent = d.text || "";
    }
    if (notePopTa) notePopTa.style.fontSize = `${fs}px`;
    renderNotePopAlerts(d);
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

  function openNoteView(d, openAlerts = false) {
    if (!d || d.type !== "note" || !notePop) return;
    if (editingNoteDraw && editingNoteDraw.id !== d.id) commitNoteEditor(true);
    editingNoteDraw = null;
    openNoteId = d.id;
    selectedDrawId = d.id;
    noteAlertsOpen = Boolean(openAlerts || noteAlertSummary(d).total > 0);
    resetNoteAlertInputs();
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
    if (openAlerts && noteAlDateIn && !noteAlDateIn.disabled) {
      requestAnimationFrame(() => noteAlDateIn.focus());
    }
  }

  function openNoteEditor(d, isNew = false) {
    if (!d || d.type !== "note" || !notePop) return;
    if (!isNew && isDrawingLocked(d)) {
      lockedReasonToast(d, "edit");
      openNoteView(d);
      return;
    }
    if (editingNoteDraw && editingNoteDraw.id !== d.id) commitNoteEditor(true);
    editingNoteDraw = d;
    openNoteId = d.id;
    selectedDrawId = d.id;
    noteAlertsOpen = Boolean(noteAlertSummary(d).total > 0);
    resetNoteAlertInputs();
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
    noteAlertsOpen = false;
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
    noteAlertsOpen = false;
    if (notePop) notePop.hidden = true;
    if (save && txt) {
      if (!isExisting || d.text !== txt) {
        pushUndo();
        d.text = txt;
        if (!Number.isFinite(Number(d.createdMs)) || Number(d.createdMs) <= 0) d.createdMs = Date.now();
        if (!isExisting) curDrawings().push(d);
        saveDrawings();
        if (typeof _checkNoteAlerts === "function" && getNoteAlerts(d).some((a) => !a.triggered && Number(a.atMs) <= Date.now())) {
          _checkNoteAlerts();
        }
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
    const isExisting = curDrawings().includes(d);
    if (isExisting && isDrawingLocked(d)) { lockedReasonToast(d, "resize text"); return; }
    const fs = clampNoteFontSize(nextSize);
    drawFontSize = fs;
    saveDrawPrefs();
    if (clampNoteFontSize(d.fontSize) !== fs) {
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
    if (notePopAlertBtn) {
      notePopAlertBtn.addEventListener("click", () => {
        const d = activeNoteDraw();
        if (!d) return;
        noteAlertsOpen = !noteAlertsOpen;
        if (noteAlertsOpen) resetNoteAlertInputs();
        renderNotePopAlerts(d);
        refreshNotePopDims();
        positionNotePopover(lastDrawCtx);
        if (noteAlertsOpen && noteAlDateIn && !noteAlDateIn.disabled) noteAlDateIn.focus();
      });
    }
    const submitNoteAlert = () => {
      const d = activeNoteDraw();
      if (!d) return;
      addNoteAlertOnDraw(d, noteAlDateIn ? noteAlDateIn.value : "", noteAlTimeIn ? noteAlTimeIn.value : NOTE_ALERT_DEFAULT_TIME);
    };
    if (noteAlAddBtn) noteAlAddBtn.addEventListener("click", submitNoteAlert);
    if (noteAlDateIn) noteAlDateIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); submitNoteAlert(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeNotePopover(false); }
    });
    if (noteAlTimeIn) noteAlTimeIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); submitNoteAlert(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeNotePopover(false); }
    });
    if (notePopLockBtn) {
      notePopLockBtn.addEventListener("click", () => {
        const d = activeNoteDraw();
        if (d) toggleDrawingLock(d);
      });
    }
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
    const stepIdx = Math.round(dIdx);
    const mv = (p) => ({
      ts: stepIdx === 0 ? p.ts : idxToTs(tsToIdx(p.ts) + stepIdx),
      price: logM ? Math.max(1e-12, p.price * dPriceMul) : p.price + dPriceAdd,
    });
    if (d.p1) d.p1 = mv(orig.p1);
    if (d.p2) d.p2 = mv(orig.p2);
    if (d.p3 && orig.p3) d.p3 = mv(orig.p3);
    if (d.p4 && orig.p4) d.p4 = mv(orig.p4);
    if (d.p5 && orig.p5) d.p5 = mv(orig.p5);
  }

  for (const b of toolBtns) b.addEventListener("click", () => setActiveTool(b.dataset.tool));

  function syncPatternToolBtn() {
    if (!patternToolBtn || typeof patternSpec !== "function") return;
    const isPat = isPatternType(activeTool);
    const spec = patternSpec(isPat ? activeTool : lastPatternTool) || patternSpec("fwedge");
    patternToolBtn.classList.toggle("active", isPat);
    if (patternToolSvg && spec) populatePatternSvg(patternToolSvg, spec);
    if (spec) {
      patternToolBtn.title = `${t("Chart Patterns")} (${t(spec.name)})`;
    }
    if (patternPop && !patternPop.hidden) {
      patternPop.querySelectorAll("[data-pat-tool]").forEach((btn) => {
        const on = activeTool === btn.dataset.patTool;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-checked", String(on));
      });
    }
  }

  function renderPatternPop() {
    if (!patternPop || typeof PATTERN_GROUPS === "undefined") return;
    while (patternPop.firstChild) patternPop.removeChild(patternPop.firstChild);
    const ns = "http://www.w3.org/2000/svg";
    for (let gi = 0; gi < PATTERN_GROUPS.length; gi++) {
      const grp = PATTERN_GROUPS[gi];
      if (gi > 0) {
        const sep = document.createElement("div");
        sep.className = "pop-sep";
        patternPop.appendChild(sep);
      }
      const hdr = document.createElement("div");
      hdr.className = "pat-sec-hdr";
      hdr.textContent = t(grp.label);
      patternPop.appendChild(hdr);
      for (let i = 0; i < grp.ids.length; i++) {
        const spec = PATTERN_SPECS[grp.ids[i]];
        if (!spec) continue;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pat-item" + (activeTool === spec.id ? " active" : "");
        btn.setAttribute("role", "menuitemradio");
        btn.setAttribute("aria-checked", String(activeTool === spec.id));
        btn.dataset.patTool = spec.id;

        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("class", "pat-ico");
        svg.setAttribute("viewBox", "0 0 16 16");
        svg.setAttribute("aria-hidden", "true");
        populatePatternSvg(svg, spec);

        const txt = document.createElement("span");
        txt.className = "pat-txt";
        const nm = document.createElement("span");
        nm.className = "pat-name";
        nm.textContent = t(spec.name);
        const sub = document.createElement("span");
        sub.className = "pat-sub";
        sub.textContent = t(`${spec.clicks} clicks \u00b7 dotted target`);
        txt.append(nm, sub);

        const bias = document.createElement("span");
        bias.className = "pat-bias " + (spec.bias > 0 ? "bull" : spec.bias < 0 ? "bear" : "bi");
        bias.textContent = spec.bias > 0 ? "\u25b2" : spec.bias < 0 ? "\u25bc" : "\u25b2\u25bc";

        btn.append(svg, txt, bias);
        patternPop.appendChild(btn);
      }
    }
  }

  function openPatternPop() {
    if (!patternPop || !patternToolBtn) return;
    const willOpen = patternPop.hidden;
    if (_closeAllPopovers) _closeAllPopovers();
    if (!willOpen) return;
    renderPatternPop();
    patternPop.hidden = false;
    const r = patternToolBtn.getBoundingClientRect();
    const pw = patternPop.offsetWidth || 252;
    const ph = patternPop.offsetHeight || 360;
    const left = Math.min(window.innerWidth - pw - 6, r.right + 8);
    const top = Math.max(6, Math.min(window.innerHeight - ph - 6, r.top - 12));
    patternPop.style.left = `${Math.round(left)}px`;
    patternPop.style.top = `${Math.round(top)}px`;
    patternToolBtn.setAttribute("aria-expanded", "true");
    if (patternMenuBtn) patternMenuBtn.setAttribute("aria-expanded", "true");
  }

  if (patternToolBtn) {
    patternToolBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openPatternPop();
    });
    patternToolBtn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPatternPop();
    });
  }
  if (patternMenuBtn) {
    patternMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openPatternPop();
    });
  }
  if (patternPop) {
    patternPop.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pat-tool]");
      if (!btn) return;
      const tid = btn.dataset.patTool;
      if (_closeAllPopovers) _closeAllPopovers();
      setActiveTool(tid);
    });
  }
  syncPatternToolBtn();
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
  lockDrawBtn.addEventListener("click", () => {
    drawLocked = !drawLocked;
    if (drawLocked) {
      if (editingTextDraw && curDrawings().includes(editingTextDraw)) commitTextEditor(true);
      if (editingNoteDraw && curDrawings().includes(editingNoteDraw)) commitNoteEditor(true);
    }
    syncDrawPrefsUi();
    saveDrawPrefs();
    const openD = activeNoteDraw();
    if (openD && !editingNoteDraw) syncNotePopoverStyle(openD);
    syncDrawBar();
    if (_onNotesChanged) _onNotesChanged();
    scheduleDraw();
  });
  hideDrawBtn.addEventListener("click", () => { drawHidden = !drawHidden; if (drawHidden) closeNotePopover(true); syncDrawPrefsUi(); saveDrawPrefs(); syncDrawBar(); scheduleDraw(); });
  syncDrawPrefsUi();
  undoBtn.addEventListener("click", undoDrawing);
  redoBtn.addEventListener("click", redoDrawing);
  const DRAW_TYPE_LABELS = {
    trend: "Trendline", ray: "Ray", channel: "Parallel Channel",
    hline: "Horizontal Line", hray: "Horizontal Ray", vline: "Vertical Line",
    text: "Text Label", note: "Note Marker", prange: "Price Range", ptarget: "Price Target",
    fwedge: "Falling Wedge", rwedge: "Rising Wedge",
    bflag: "Bullish Flag", sflag: "Bearish Flag",
    bpennant: "Bullish Pennant", spennant: "Bearish Pennant",
    atri: "Ascending Triangle", dtri: "Descending Triangle", stri: "Symmetrical Triangle",
  };
  function toggleDrawingLayer(d) {
    if (!d) return;
    const isExisting = curDrawings().includes(d);
    if (isExisting && isDrawingLocked(d)) { lockedReasonToast(d, "change layer"); return; }
    if (isExisting) pushUndo();
    const nextBehind = drawingLayer(d) !== "behind";
    if (nextBehind) d.layer = "behind";
    else delete d.layer;
    if (isExisting) saveDrawings();
    syncDrawBar();
    scheduleDraw();
    const lbl = d.type === "note" ? "Note" : (DRAW_TYPE_LABELS[d.type] || "Drawing");
    showToast(nextBehind ? `${lbl} sent behind candle bars` : `${lbl} brought on top of candle bars`);
  }
  function toggleDrawingLock(d) {
    if (!d || !curDrawings().includes(d)) return;
    if (!d.locked && editingNoteDraw === d) {
      commitNoteEditor(true);
      selectedDrawId = d.id;
    }
    if (!d.locked && editingTextDraw === d) {
      commitTextEditor(true);
      selectedDrawId = d.id;
    }
    pushUndo();
    if (d.locked) delete d.locked;
    else d.locked = true;
    if (d.locked && dbVisPop && !dbVisPop.hidden) {
      dbVisPop.hidden = true;
      if (typeof syncDrawVisOpenState === "function") syncDrawVisOpenState();
      else if (dbVisBtn) dbVisBtn.setAttribute("aria-expanded", "false");
    }
    saveDrawings();
    if (d.type === "note" && openNoteId === d.id && !editingNoteDraw) syncNotePopoverStyle(d);
    syncDrawBar();
    scheduleDraw();
    const lbl = d.type === "note" ? "Note" : (DRAW_TYPE_LABELS[d.type] || "Drawing");
    if (d.locked) {
      showToast(`${lbl} locked \u2014 unlock to edit or delete`);
    } else if (drawLocked) {
      showToast(`${lbl} unlocked (global lock is still on)`);
    } else {
      showToast(`${lbl} unlocked`);
    }
  }
  function requestConfirm(opts) {
    if (typeof _openConfirmModal === "function") _openConfirmModal(opts);
    else if (opts && typeof opts.onConfirm === "function") opts.onConfirm();
  }
  function requestDeleteDrawing(d, triggerEl = null) {
    if (!d || !activeSymbol) return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "delete"); return; }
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
    const unlockedList = list.filter((x) => x && !isDrawingLocked(x));
    const lockedCnt = list.length - unlockedList.length;
    if (!unlockedList.length) {
      if (drawLocked && !list.some((x) => x && x.locked)) {
        showToast("All drawings are locked \u2014 unlock from the left rail to remove");
      } else {
        showToast("All drawings are locked \u2014 unlock them before removing");
      }
      return;
    }
    const wasBlind = replayBlind;
    const symId = activeSymbol.id;
    const symLabel = wasBlind ? "Blind Replay" : (activeSymbol.label || symId);
    const remCnt = unlockedList.length;
    const noteCnt = unlockedList.filter((x) => x && x.type === "note").length;
    const noteSuffix = noteCnt > 0 ? ` (including ${noteCnt} note${noteCnt === 1 ? "" : "s"})` : "";
    const keepSuffix = lockedCnt > 0 ? ` (${lockedCnt} locked drawing${lockedCnt === 1 ? "" : "s"} will be kept.)` : "";
    requestConfirm({
      title: lockedCnt > 0 ? "Remove unlocked drawings?" : "Remove all drawings?",
      message: `Remove ${lockedCnt > 0 ? "" : "all "}${remCnt} ${lockedCnt > 0 ? "unlocked " : ""}drawing${remCnt === 1 ? "" : "s"}${noteSuffix} from ${symLabel}?${keepSuffix}`,
      okLabel: lockedCnt > 0 ? "Remove unlocked" : "Remove all",
      triggerEl: clearDrawBtn,
      onConfirm: () => {
        if (wasBlind && replayBlind) {
          const kept = blindDrawings.filter((x) => x && isDrawingLocked(x));
          if (kept.length === blindDrawings.length) return;
          pushUndo();
          blindDrawings = kept;
          if (openNoteId && !kept.some((x) => x.id === openNoteId)) closeNotePopover(false);
          if (selectedDrawId && !kept.some((x) => x.id === selectedDrawId)) selectedDrawId = null;
          syncUndoBtns(); syncDrawBar(); scheduleDraw();
          return;
        }
        const cur = Array.isArray(drawingsBySym[symId]) ? drawingsBySym[symId] : [];
        const kept = cur.filter((x) => x && isDrawingLocked(x));
        if (kept.length === cur.length) return;
        if (activeSymbol && activeSymbol.id === symId) pushUndo();
        drawingsBySym[symId] = kept;
        if (activeSymbol && activeSymbol.id === symId) {
          if (selectedDrawId && !kept.some((x) => x.id === selectedDrawId)) selectedDrawId = null;
          if (openNoteId && !kept.some((x) => x.id === openNoteId)) closeNotePopover(false);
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
    if (isExisting && isDrawingLocked(d)) { lockedReasonToast(d, "change style"); return; }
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
    if (isDrawingLocked(d)) { lockedReasonToast(d, "change style"); return; }
    pushUndo(); d.width = drawWidth = Number(b.dataset.dw); saveDrawings(); saveDrawPrefs(); syncDrawBar(); scheduleDraw();
  }));
  drawBar.querySelectorAll("[data-ds]").forEach((b) => b.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "change style"); return; }
    pushUndo(); d.style = drawStyle = b.dataset.ds; saveDrawings(); saveDrawPrefs(); syncDrawBar(); scheduleDraw();
  }));
  dbExtBtn.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d) return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "edit"); return; }
    pushUndo();
    if (d.type === "ray") { d.type = "trend"; d.extend = false; }
    else if (typeof isPatternType === "function" && isPatternType(d.type)) d.extend = !(d.extend !== false);
    else d.extend = !d.extend;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  });
  function togglePatternTarget(d) {
    if (!d || typeof isPatternType !== "function" || !isPatternType(d.type)) return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "edit"); return; }
    pushUndo();
    d.showTarget = !(d.showTarget !== false);
    saveDrawings(); syncDrawBar(); scheduleDraw();
  }
  function flipPatternDirection(d) {
    if (!d || d.type !== "stri") return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "edit"); return; }
    pushUndo();
    d.breakDir = patternEffectiveDir(d) > 0 ? -1 : 1;
    delete d.p5;
    saveDrawings(); syncDrawBar(); scheduleDraw();
  }
  if (dbPatTgtBtn) {
    dbPatTgtBtn.addEventListener("click", () => {
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (d) togglePatternTarget(d);
    });
  }
  if (dbPatDirBtn) {
    dbPatDirBtn.addEventListener("click", () => {
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (d) flipPatternDirection(d);
    });
  }
  function toggleChannelExt(side) {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || d.type !== "channel") return;
    if (isDrawingLocked(d)) { lockedReasonToast(d, "edit"); return; }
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
    const dbVisCloseBtn = document.getElementById("db-vis-close");
    if (dbVisCloseBtn) {
      dbVisCloseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (_closeAllPopovers) _closeAllPopovers();
        else {
          dbVisPop.hidden = true;
          if (typeof syncDrawVisOpenState === "function") syncDrawVisOpenState();
          onDrawVisPopClosed();
        }
      });
    }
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
  if (dbLayerBtn) {
    dbLayerBtn.addEventListener("click", () => {
      const d = editingNoteDraw || curDrawings().find((x) => x.id === selectedDrawId);
      if (d) toggleDrawingLayer(d);
    });
  }
  if (dbLockBtn) {
    dbLockBtn.addEventListener("click", () => {
      const d = curDrawings().find((x) => x.id === selectedDrawId);
      if (d) toggleDrawingLock(d);
    });
  }
  dbCloneBtn.addEventListener("click", () => {
    const d = curDrawings().find((x) => x.id === selectedDrawId);
    if (!d || !lastDrawCtx) return;
    pushUndo();
    const c = cloneDraw(d); c.id = newDrawId(); delete c.locked; delete c.alerts;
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
      if (d.resizable === false) continue;
      if (Math.abs(y - d.y) <= 5) return d;
    }
    return null;
  }

  let _onReplayPick = null;
  let _closeAllPopovers = null;
