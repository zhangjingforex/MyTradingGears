
  // Note List sidebar tab (all Note Marker drawings across symbols & timeframes)
  const _nlSaved = lsGet("tv.noteList", null);
  let nlSymFilter = _nlSaved && typeof _nlSaved.sym === "string" ? _nlSaved.sym : "";
  let nlTfFilter = _nlSaved && typeof _nlSaved.tf === "string" ? _nlSaved.tf : "";
  let nlSortDir = (_nlSaved && _nlSaved.sortVer === 2 && (_nlSaved.sort === "alert" || _nlSaved.sort === "desc" || _nlSaved.sort === "asc"))
    ? _nlSaved.sort
    : "alert";
  function saveNoteListPrefs() {
    lsSet("tv.noteList", { sym: nlSymFilter, tf: nlTfFilter, sort: nlSortDir, sortVer: 2 });
  }
  function noteCreatedMs(d) {
    const c = Number(d && d.createdMs);
    if (Number.isFinite(c) && c > 0) return c;
    // Recover creation timestamp from newDrawId() format: "d" + Date.now().toString(36) + 4-char rand
    const id = String((d && d.id) || "");
    if (/^d[0-9a-z]{11,13}$/i.test(id)) {
      const parsed = parseInt(id.slice(1, -4), 36);
      if (Number.isFinite(parsed) && parsed > 1577836800000 && parsed < 4102444800000) return parsed;
    }
    return d && d.p1 && Number.isFinite(d.p1.ts) ? d.p1.ts * 1000 : 0;
  }
  function fmtNoteAddedTime(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const dt = new Date(ms);
    const p2 = (n) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())} ${p2(dt.getHours())}:${p2(dt.getMinutes())}`;
  }
  function noteAlertOrderTuple(it, now) {
    const s = it.alSum || noteAlertSummary(it.d, now);
    if (s.hasDue) return [0, -s.latestDueMs];
    if (s.hasUpcoming) return [1, s.nextUpcomingMs];
    if (s.latestPastMs !== null) return [2, -s.latestPastMs];
    return [3, -it.createdMs];
  }
  function collectAllNotes(now = Date.now()) {
    const out = [];
    const src = drawingsBySym && typeof drawingsBySym === "object" ? drawingsBySym : {};
    for (const [symId, list] of Object.entries(src)) {
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!d || d.type !== "note") continue;
        const txt = String(d.text || "").trim();
        if (!txt) continue;
        const tf = noteTimeframe(d);
        const sym = SYMBOL_BY_ID.get(symId) || resolveInitialSymbol(symId);
        const label = sym ? sym.label : symId;
        out.push({
          symId,
          label,
          d,
          tf,
          pane: d.pane || "price",
          createdMs: noteCreatedMs(d),
          alSum: noteAlertSummary(d, now),
          txt,
        });
      }
    }
    out.sort((a, b) => {
      if (nlSortDir === "alert") {
        const ta = noteAlertOrderTuple(a, now);
        const tb = noteAlertOrderTuple(b, now);
        if (ta[0] !== tb[0]) return ta[0] - tb[0];
        if (ta[1] !== tb[1]) return ta[1] - tb[1];
        if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs;
        return String(b.d.id).localeCompare(String(a.d.id));
      }
      const diff = nlSortDir === "asc" ? (a.createdMs - b.createdMs) : (b.createdMs - a.createdMs);
      if (diff !== 0) return diff;
      return nlSortDir === "asc" ? String(a.d.id).localeCompare(String(b.d.id)) : String(b.d.id).localeCompare(String(a.d.id));
    });
    return out;
  }
  function updateNoteTabCount(allNotes = null) {
    let cnt = 0;
    let dueCnt = 0;
    const now = Date.now();
    if (Array.isArray(allNotes)) {
      cnt = allNotes.length;
      for (let i = 0; i < allNotes.length; i++) {
        const s = allNotes[i].alSum || noteAlertSummary(allNotes[i].d, now);
        if (s.hasDue) dueCnt += s.dueList.length;
      }
    } else {
      const src = drawingsBySym && typeof drawingsBySym === "object" ? drawingsBySym : {};
      for (const list of Object.values(src)) {
        if (!Array.isArray(list)) continue;
        for (let i = 0; i < list.length; i++) {
          const d = list[i];
          if (d && d.type === "note" && String(d.text || "").trim()) {
            cnt++;
            const s = noteAlertSummary(d, now);
            if (s.hasDue) dueCnt += s.dueList.length;
          }
        }
      }
    }
    if (nlTabCntEl) {
      nlTabCntEl.textContent = String(cnt);
      nlTabCntEl.hidden = cnt === 0;
      nlTabCntEl.classList.toggle("due", dueCnt > 0);
    }
    if (notesPanelBtn) {
      notesPanelBtn.classList.toggle("has-note-alert", dueCnt > 0);
    }
    if (typeof syncAndroidNavBadges === "function") syncAndroidNavBadges(cnt, dueCnt);
  }
  function focusPendingNote() {
    const pf = pendingFocusNote;
    if (!pf || !activeSymbol || activeSymbol.id !== pf.symId || timeframe !== pf.tf) return;
    if (REAL_N === 0) return;
    const d = curDrawings().find((x) => x.id === pf.id && x.type === "note");
    if (!d) { pendingFocusNote = null; return; }
    const ts = d.p1 && Number.isFinite(d.p1.ts) ? d.p1.ts : pf.ts;
    const earliestLoaded = DATA[0][8];
    const step = barStepSec();
    const stillFetchingOlder = ts < earliestLoaded - step && (
      isHourly(timeframe)
        ? (!hourlyExhausted && !hourlyError && (hourlyEarliestTs === null || hourlyEarliestTs > hourlyEarliestBound()))
        : (isSpotSymbol() && !dailyFullyLoaded && !dailyError)
    );
    if (stillFetchingOlder) return;
    const idx = tsToIdx(ts);
    const span = viewEnd - viewStart;
    [viewStart, viewEnd] = clampView(idx - span * 0.5, idx + span * 0.5);
    pendingZoomSpan = null;
    selectedDrawId = d.id;
    pendingFocusNote = null;
    syncDrawBar();
    scheduleDraw();
    if (drawHidden) {
      showToast("Drawings are currently hidden");
    } else {
      requestAnimationFrame(() => {
        if (activeSymbol && activeSymbol.id === pf.symId && timeframe === pf.tf && !drawHidden) {
          const cur = curDrawings().find((x) => x.id === pf.id && x.type === "note");
          if (cur) openNoteView(cur);
        }
      });
    }
    if (isNoteListVisible()) renderNoteList();
  }
  function jumpToNote(item) {
    if (!item || !item.d) return;
    if (typeof isAndroidApp === "function" && isAndroidApp() && typeof setAndroidTab === "function") {
      setAndroidTab("chart");
    }
    const targetSymId = item.symId;
    const targetTf = item.tf;
    const pane = item.pane || "price";
    const ts = item.d.p1 && Number.isFinite(item.d.p1.ts) ? item.d.p1.ts : 0;
    // Ensure the note's indicator pane is visible if it was toggled off, minimized, or hidden by another maximized pane.
    if (maximizedPane && maximizedPane !== pane) maximizedPane = null;
    if ((pane === "macd" || pane === "vol") && paneMinimized[pane]) {
      paneMinimized[pane] = false;
      savePaneMinimized({ [pane]: false });
    }
    if (pane === "macd" && !showMacd) toggleMacd();
    else if (pane === "vol" && !ind.vol) { ind.vol = true; lsMergeObj("tv.ind", { vol: true }, DEFAULT_IND); syncFxUi(); }
    else if (pane === "rsi" && !ind.rsi) { ind.rsi = true; lsMergeObj("tv.ind", { rsi: true }, DEFAULT_IND); recomputeExtraIndicators(); syncFxUi(); }
    else if (pane === "stoch" && !ind.stoch) { ind.stoch = true; lsMergeObj("tv.ind", { stoch: true }, DEFAULT_IND); recomputeExtraIndicators(); syncFxUi(); }
    else if (pane === "atr" && !ind.atr) { ind.atr = true; lsMergeObj("tv.ind", { atr: true }, DEFAULT_IND); recomputeExtraIndicators(); syncFxUi(); }
    pendingFocusNote = { symId: targetSymId, id: item.d.id, tf: targetTf, ts, pane };
    jumpingToNote = true;
    try {
      if (!activeSymbol || activeSymbol.id !== targetSymId) {
        setSymbol(targetSymId, false);
      }
      if (timeframe !== targetTf && TF_META[targetTf]) {
        setTimeframe(targetTf);
      }
      if (isHourly(timeframe) && ts > 0 && hasHourlyData()) {
        const wantTs = ts - 12 * TF_META[timeframe].hours * HOUR_SEC;
        if (hourlyEarliestTs === null || wantTs < hourlyEarliestTs) {
          ensureHourlyRange(Math.max(hourlyEarliestBound(), wantTs));
        }
      }
    } finally {
      jumpingToNote = false;
    }
    focusPendingNote();
  }
  function isNoteListVisible() {
    const body = document.getElementById("stab-nl");
    return Boolean(!IS_EMBED && sidePanel && !sidePanel.hidden && body && !body.hidden);
  }

  const nlHoverPopEl = document.getElementById("nl-hover-pop");
  const NL_HOVER_DELAY_MS = 180;
  let nlHoverTimer = null;
  let nlHoverKey = null;
  let nlHoverRowEl = null;

  function hideNlHoverPop() {
    if (nlHoverTimer) { clearTimeout(nlHoverTimer); nlHoverTimer = null; }
    nlHoverKey = null;
    nlHoverRowEl = null;
    if (nlHoverPopEl) nlHoverPopEl.hidden = true;
  }

  function renderNlHoverPop(it, itemEl) {
    if (!nlHoverPopEl || !it || !it.d || !itemEl || !itemEl.isConnected || !isNoteListVisible() || (nlConfirmModal && !nlConfirmModal.hidden)) {
      hideNlHoverPop();
      return;
    }
    const nowMs = Date.now();
    const alSum = noteAlertSummary(it.d, nowMs);
    nlHoverPopEl.classList.toggle("has-due", alSum.hasDue);
    nlHoverPopEl.style.borderLeftColor = it.d.color || "#0284c7";
    nlHoverPopEl.textContent = "";

    const top = document.createElement("div");
    top.className = "nl-hover-top";
    const symEl = document.createElement("span");
    symEl.className = "nl-hover-sym";
    symEl.textContent = it.label;
    const tfEl = document.createElement("span");
    tfEl.className = "nl-hover-badge";
    tfEl.textContent = it.tf;
    const paneEl = document.createElement("span");
    paneEl.className = "nl-hover-badge pane";
    paneEl.textContent = t(NOTE_PANE_LABELS[it.pane] || "Price");
    top.append(symEl, tfEl, paneEl);
    if (alSum.hasDue) {
      const dueEl = document.createElement("span");
      dueEl.className = "nl-hover-badge alert-due";
      dueEl.textContent = alSum.dueList.length > 1 ? `${t("Due")} (${alSum.dueList.length})` : t("Due");
      top.appendChild(dueEl);
    } else if (alSum.hasUpcoming) {
      const upEl = document.createElement("span");
      upEl.className = "nl-hover-badge alert-up";
      upEl.textContent = alSum.upcomingList.length > 1 ? `${t("Alert")} (${alSum.upcomingList.length})` : t("Alert");
      top.appendChild(upEl);
    }
    if (it.d.locked) {
      const lockEl = document.createElement("span");
      lockEl.className = "nl-hover-badge locked";
      lockEl.textContent = t("Locked");
      top.appendChild(lockEl);
    }
    nlHoverPopEl.appendChild(top);

    const txtEl = document.createElement("div");
    txtEl.className = "nl-hover-txt";
    txtEl.textContent = it.txt;
    nlHoverPopEl.appendChild(txtEl);

    if (alSum.total > 0) {
      const alRow = document.createElement("div");
      alRow.className = "nl-hover-alerts";
      for (let k = 0; k < alSum.list.length; k++) {
        const a = alSum.list[k];
        const at = Number(a.atMs);
        const isDue = at <= nowMs && !a.dismissed;
        const isPast = at <= nowMs && Boolean(a.dismissed);
        const chip = document.createElement("span");
        chip.className = "nl-hover-al-chip " + (isDue ? "due" : isPast ? "past" : "upcoming");
        chip.textContent = `\u23f0 ${fmtNoteAlertTime(at)}`;
        alRow.appendChild(chip);
      }
      nlHoverPopEl.appendChild(alRow);
    }

    const addedStr = fmtNoteAddedTime(it.createdMs);
    if (addedStr) {
      const timeEl = document.createElement("div");
      timeEl.className = "nl-hover-time";
      timeEl.textContent = t(`Added ${addedStr}`);
      nlHoverPopEl.appendChild(timeEl);
    }

    nlHoverPopEl.hidden = false;
    const rowRect = itemEl.getBoundingClientRect();
    const panelRect = sidePanel ? sidePanel.getBoundingClientRect() : rowRect;
    const popRect = nlHoverPopEl.getBoundingClientRect();
    const anchorLeft = Math.min(rowRect.left, panelRect.left);
    const left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, anchorLeft - popRect.width - 10));
    const midY = rowRect.top + rowRect.height * 0.5;
    const topPos = Math.max(8, Math.min(window.innerHeight - popRect.height - 8, midY - popRect.height * 0.5));
    nlHoverPopEl.style.left = `${Math.round(left)}px`;
    nlHoverPopEl.style.top = `${Math.round(topPos)}px`;
  }

  function scheduleNlHoverPop(it, itemEl) {
    if (!nlHoverPopEl || !it || !it.d || !itemEl || (ctxMenu && !ctxMenu.hidden) || (nlConfirmModal && !nlConfirmModal.hidden)) return;
    const key = `${it.symId}:${it.d.id}`;
    if (nlHoverKey === key && nlHoverRowEl === itemEl && !nlHoverPopEl.hidden) return;
    if (nlHoverTimer) { clearTimeout(nlHoverTimer); nlHoverTimer = null; }
    const alreadyOpen = !nlHoverPopEl.hidden;
    nlHoverKey = key;
    nlHoverRowEl = itemEl;
    if (alreadyOpen) {
      renderNlHoverPop(it, itemEl);
    } else {
      nlHoverTimer = setTimeout(() => {
        nlHoverTimer = null;
        if (nlHoverKey === key && nlHoverRowEl === itemEl) renderNlHoverPop(it, itemEl);
      }, NL_HOVER_DELAY_MS);
    }
  }

  if (nlListEl) {
    nlListEl.addEventListener("pointerleave", hideNlHoverPop);
    nlListEl.addEventListener("scroll", hideNlHoverPop, { passive: true });
  }

  function renderNoteList() {
    if (!nlListEl) return;
    const all = collectAllNotes();
    updateNoteTabCount(all);
    if (!isNoteListVisible()) { hideNlHoverPop(); return; }
    hideNlHoverPop();

    // Populate symbol filter dropdown
    const symCounts = new Map();
    const symLabels = new Map();
    const tfCounts = new Map();
    for (const it of all) {
      symCounts.set(it.symId, (symCounts.get(it.symId) || 0) + 1);
      if (!symLabels.has(it.symId)) symLabels.set(it.symId, it.label);
      tfCounts.set(it.tf, (tfCounts.get(it.tf) || 0) + 1);
    }
    if (nlSymFilter && nlSymFilter !== "__cur__" && !symCounts.has(nlSymFilter)) {
      nlSymFilter = "";
      saveNoteListPrefs();
    }
    if (nlSymSel) {
      nlSymSel.innerHTML = "";
      const addOpt = (val, text) => {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = text;
        nlSymSel.appendChild(o);
      };
      addOpt("", t(`All symbols (${symCounts.size})`));
      if (activeSymbol) {
        addOpt("__cur__", t(replayBlind ? "Current: HIDDEN" : `Current: ${activeSymbol.label}`));
      }
      const sortedSyms = Array.from(symCounts.keys()).sort((a, b) => symLabels.get(a).localeCompare(symLabels.get(b)));
      for (const sid of sortedSyms) {
        addOpt(sid, `${symLabels.get(sid)} (${symCounts.get(sid)})`);
      }
      nlSymSel.value = nlSymFilter;
    }
    if (nlTfSel) {
      nlTfSel.innerHTML = "";
      const addOpt = (val, text) => {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = text;
        nlTfSel.appendChild(o);
      };
      addOpt("", t("All timeframes"));
      addOpt("__cur__", t(`Current: ${timeframe}`));
      for (const tf of ALL_TFS) {
        const c = tfCounts.get(tf) || 0;
        addOpt(tf, c > 0 ? `${tf} (${c})` : tf);
      }
      nlTfSel.value = nlTfFilter;
    }

    const effSym = nlSymFilter === "__cur__" ? (replayBlind ? "__BLIND_NONE__" : (activeSymbol ? activeSymbol.id : "")) : nlSymFilter;
    const effTf = nlTfFilter === "__cur__" ? timeframe : nlTfFilter;
    const filtered = effSym === "__BLIND_NONE__"
      ? []
      : all.filter((it) => (!effSym || it.symId === effSym) && (!effTf || it.tf === effTf));
    const hasFilter = Boolean(nlSymFilter || nlTfFilter);
    if (nlCountEl) {
      nlCountEl.textContent = t(hasFilter
        ? `${filtered.length} of ${all.length} note${all.length === 1 ? "" : "s"}`
        : `${all.length} note${all.length === 1 ? "" : "s"}`);
    }
    if (nlClearBtn) nlClearBtn.hidden = !hasFilter;
    if (nlSortBtn) {
      nlSortBtn.textContent = t(nlSortDir === "alert" ? "Alert \u2191" : nlSortDir === "asc" ? "Oldest \u2191" : "Newest \u2193");
    }

    nlListEl.innerHTML = "";
    if (!filtered.length) {
      const emp = document.createElement("div");
      emp.className = "sym-empty";
      emp.textContent = t(all.length === 0
        ? "No notes yet. Click \"+ Add\" or press Alt+M to place a note marker on any chart panel."
        : "No notes match the current filter.");
      nlListEl.appendChild(emp);
      return;
    }
    const nowMs = Date.now();
    for (const it of filtered) {
      const alSum = it.alSum || noteAlertSummary(it.d, nowMs);
      const el = document.createElement("div");
      const isAct = Boolean(activeSymbol && it.symId === activeSymbol.id && (it.d.id === openNoteId || it.d.id === selectedDrawId));
      el.className = "nl-item" + (isAct ? " active" : "") + (alSum.hasDue ? " has-due" : "");
      el.dataset.noteId = it.d.id;
      el.dataset.noteSym = it.symId;
      el.dataset.noteTf = it.tf;
      el.style.borderLeftColor = it.d.color || "#0284c7";

      const top = document.createElement("div");
      top.className = "nl-item-top";
      const tags = document.createElement("span");
      tags.className = "nl-item-tags";
      const symEl = document.createElement("span");
      symEl.className = "nl-sym";
      symEl.textContent = it.label;
      const tfEl = document.createElement("span");
      tfEl.className = "nl-badge";
      tfEl.textContent = it.tf;
      const paneEl = document.createElement("span");
      paneEl.className = "nl-badge pane";
      paneEl.textContent = t(NOTE_PANE_LABELS[it.pane] || "Price");
      tags.append(symEl, tfEl, paneEl);
      if (alSum.hasDue) {
        const dueEl = document.createElement("span");
        dueEl.className = "nl-badge alert-due";
        dueEl.textContent = alSum.dueList.length > 1 ? `${t("Due")} (${alSum.dueList.length})` : t("Due");
        tags.append(dueEl);
      } else if (alSum.hasUpcoming) {
        const upEl = document.createElement("span");
        upEl.className = "nl-badge alert-up";
        upEl.textContent = alSum.upcomingList.length > 1 ? `${t("Alert")} (${alSum.upcomingList.length})` : t("Alert");
        tags.append(upEl);
      }
      if (it.d.locked) {
        const lockEl = document.createElement("span");
        lockEl.className = "nl-badge locked";
        lockEl.textContent = t("Locked");
        lockEl.title = t("Note is locked \u2014 unlock to edit");
        tags.append(lockEl);
      }

      const noteLocked = isDrawingLocked(it.d);
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "nl-rm";
      rm.disabled = noteLocked;
      rm.title = t(noteLocked ? "Note is locked \u2014 unlock to edit" : "Delete note");
      rm.setAttribute("aria-label", noteLocked ? "Locked note" : "Delete note");
      rm.textContent = "\u00d7";
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        hideNlHoverPop();
        if (isDrawingLocked(it.d)) { lockedReasonToast(it.d, "delete"); return; }
        openNoteDeleteConfirm(it, rm);
      });
      top.append(tags, rm);

      const body = document.createElement("div");
      body.className = "nl-txt";
      body.textContent = it.txt;

      const alertsRow = alSum.total > 0 ? document.createElement("div") : null;
      if (alertsRow) {
        alertsRow.className = "nl-alerts-row";
        for (let k = 0; k < alSum.list.length; k++) {
          const a = alSum.list[k];
          const at = Number(a.atMs);
          const isDue = at <= nowMs && !a.dismissed;
          const isPast = at <= nowMs && Boolean(a.dismissed);
          const chip = document.createElement("span");
          chip.className = "nl-al-chip " + (isDue ? "due" : isPast ? "past" : "upcoming");
          chip.textContent = `\u23f0 ${fmtNoteAlertTime(at)}`;
          if (isDue) {
            const ackBtn = document.createElement("button");
            ackBtn.type = "button";
            ackBtn.className = "nl-al-ack";
            ackBtn.title = t("Dismiss");
            ackBtn.textContent = "\u2713";
            ackBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              hideNlHoverPop();
              dismissNoteAlertOnDraw(it.d, a.id, it.symId);
            });
            chip.appendChild(ackBtn);
          }
          alertsRow.appendChild(chip);
        }
      }

      const meta = document.createElement("div");
      meta.className = "nl-time";
      const addedStr = fmtNoteAddedTime(it.createdMs);
      meta.textContent = addedStr ? t(`Added ${addedStr}`) : "";

      if (alertsRow) el.append(top, body, alertsRow, meta);
      else el.append(top, body, meta);
      const hoverKey = `${it.symId}:${it.d.id}`;
      el.addEventListener("pointerenter", () => scheduleNlHoverPop(it, el));
      el.addEventListener("pointermove", () => { if (nlHoverKey !== hoverKey) scheduleNlHoverPop(it, el); });
      el.addEventListener("click", () => { hideNlHoverPop(); jumpToNote(it); });
      nlListEl.appendChild(el);
    }
  }
  function updateNoteListActive() {
    if (!nlListEl || !isNoteListVisible()) return;
    const actSym = activeSymbol ? activeSymbol.id : "";
    const cards = nlListEl.querySelectorAll(".nl-item");
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      const on = Boolean(actSym && c.dataset.noteSym === actSym && (c.dataset.noteId === openNoteId || c.dataset.noteId === selectedDrawId));
      c.classList.toggle("active", on);
    }
  }
  let pendingConfirmCb = null;
  let pendingDeleteTrigger = null;
  function performNoteDelete(it) {
    if (!it || !it.d) return;
    if (isDrawingLocked(it.d)) { lockedReasonToast(it.d, "delete"); return; }
    const arr = Array.isArray(drawingsBySym[it.symId]) ? drawingsBySym[it.symId] : [];
    const next = arr.filter((x) => x && x.id !== it.d.id);
    if (next.length === arr.length) return;
    if (activeSymbol && it.symId === activeSymbol.id) pushUndo();
    drawingsBySym[it.symId] = next;
    if (activeSymbol && it.symId === activeSymbol.id) {
      if (openNoteId === it.d.id) closeNotePopover(false);
      if (selectedDrawId === it.d.id) selectedDrawId = null;
      syncDrawBar();
      scheduleDraw();
    }
    saveDrawings(it.symId);
  }
  function closeNoteDeleteConfirm(restoreFocus = true) {
    const trig = pendingDeleteTrigger;
    pendingConfirmCb = null;
    pendingDeleteTrigger = null;
    if (nlConfirmModal) nlConfirmModal.hidden = true;
    if (restoreFocus && trig && trig.isConnected) trig.focus();
  }
  function openConfirmModal(opts) {
    if (!opts || typeof opts.onConfirm !== "function") return;
    if (!nlConfirmModal) { opts.onConfirm(); return; }
    pendingConfirmCb = opts.onConfirm;
    pendingDeleteTrigger = opts.triggerEl || null;
    if (nlConfirmTitle) nlConfirmTitle.textContent = t(opts.title || "Confirm removal");
    if (nlConfirmMsg) nlConfirmMsg.textContent = t(opts.message || "");
    if (nlConfirmPreview) {
      const prev = typeof opts.preview === "string" ? opts.preview : "";
      nlConfirmPreview.textContent = prev;
      nlConfirmPreview.hidden = !prev;
      nlConfirmPreview.style.borderLeftColor = opts.previewColor || "#0284c7";
    }
    if (nlConfirmOk) nlConfirmOk.textContent = t(opts.okLabel || "Delete");
    nlConfirmModal.hidden = false;
    if (nlConfirmCancel) nlConfirmCancel.focus();
  }
  function openNoteDeleteConfirm(it, triggerEl = null) {
    if (!it || !it.d) return;
    if (isDrawingLocked(it.d)) { lockedReasonToast(it.d, "delete"); return; }
    const paneLbl = NOTE_PANE_LABELS[it.pane] || "Price";
    openConfirmModal({
      title: "Delete note?",
      message: `Remove this note from ${it.label} (${it.tf} \u00b7 ${paneLbl})?`,
      preview: it.txt,
      previewColor: it.d.color || "#0284c7",
      okLabel: "Delete",
      triggerEl,
      onConfirm: () => performNoteDelete(it),
    });
  }
  _openConfirmModal = openConfirmModal;
  _closeNoteDeleteConfirm = closeNoteDeleteConfirm;
  if (nlConfirmModal) {
    nlConfirmModal.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (e.target === nlConfirmModal) closeNoteDeleteConfirm(true);
    });
    if (nlConfirmCancel) nlConfirmCancel.addEventListener("click", () => closeNoteDeleteConfirm(true));
    if (nlConfirmOk) nlConfirmOk.addEventListener("click", () => {
      const cb = pendingConfirmCb;
      closeNoteDeleteConfirm(false);
      if (typeof cb === "function") cb();
    });
  }
  _onNotesChanged = () => renderNoteList();
  _onNoteActiveChanged = () => updateNoteListActive();
  function checkNoteAlerts() {
    if (IS_EMBED) return;
    const now = Date.now();
    const src = drawingsBySym && typeof drawingsBySym === "object" ? drawingsBySym : {};
    const fired = [];
    const dirtySyms = new Set();
    for (const [symId, list] of Object.entries(src)) {
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!d || d.type !== "note" || !Array.isArray(d.alerts) || !d.alerts.length) continue;
        for (let k = 0; k < d.alerts.length; k++) {
          const a = d.alerts[k];
          if (!a || a.triggered) continue;
          const at = Number(a.atMs);
          if (!Number.isFinite(at) || at <= 0 || at > now) continue;
          a.triggered = true;
          a.triggeredMs = now;
          a.dismissed = false;
          dirtySyms.add(symId);
          const sym = SYMBOL_BY_ID.get(symId) || resolveInitialSymbol(symId);
          fired.push({
            symId,
            label: sym ? sym.label : symId,
            tf: noteTimeframe(d),
            d,
            a,
          });
        }
      }
    }
    if (!fired.length) {
      updateNoteTabCount();
      return;
    }
    for (const sid of dirtySyms) saveDrawings(sid);
    playAlertBeep();
    for (let i = 0; i < fired.length; i++) {
      const f = fired[i];
      const preview = String(f.d.text || "").trim().replace(/\s+/g, " ").slice(0, 72);
      const whenStr = fmtNoteAlertTime(Number(f.a.atMs));
      const msg = `Note Alert: ${f.label} (${f.tf} \u00b7 ${whenStr}) \u2014 ${preview}`;
      showToast(msg, "alert");
      if (window.Notification && Notification.permission === "granted") {
        try { new Notification(t(msg)); } catch (_) {}
      }
    }
    const openD = activeNoteDraw();
    if (openD && !editingNoteDraw) syncNotePopoverStyle(openD);
    renderNoteList();
    updateNoteTabCount();
    scheduleDraw();
  }
  _checkNoteAlerts = checkNoteAlerts;

  if (nlSymSel) nlSymSel.addEventListener("change", () => { nlSymFilter = nlSymSel.value; saveNoteListPrefs(); renderNoteList(); });
  if (nlTfSel) nlTfSel.addEventListener("change", () => { nlTfFilter = nlTfSel.value; saveNoteListPrefs(); renderNoteList(); });
  if (nlClearBtn) nlClearBtn.addEventListener("click", () => { nlSymFilter = ""; nlTfFilter = ""; saveNoteListPrefs(); renderNoteList(); });
  if (nlSortBtn) nlSortBtn.addEventListener("click", () => {
    nlSortDir = nlSortDir === "alert" ? "desc" : nlSortDir === "desc" ? "asc" : "alert";
    saveNoteListPrefs();
    renderNoteList();
  });
  if (nlAddBtn) nlAddBtn.addEventListener("click", () => setActiveTool("note"));

  // Alerts
  function mutateAlerts(mutator) {
    const raw = lsGet("tv.alerts", []);
    const list = Array.isArray(raw) ? raw.slice() : [];
    const res = mutator(list);
    if (res === false) return false;
    alerts = list;
    lsSet("tv.alerts", alerts);
    return true;
  }
  function renderAlerts() {
    if (!alListEl) return;
    alListEl.textContent = "";
    if (!alerts.length) {
      const empty = document.createElement("div");
      empty.className = "sym-empty";
      empty.textContent = t("No alerts yet. Create one above or right-click the chart.");
      alListEl.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const a of alerts) {
      const sym = resolveInitialSymbol(a.symId);
      const condTxt = a.cond === "up" ? (isZh() ? "\u2191 \u7a81\u7834" : "\u2191 above") : a.cond === "down" ? (isZh() ? "\u2193 \u8dcc\u7834" : "\u2193 below") : (isZh() ? "\u00d7 \u7a7f\u8d8a" : "\u00d7 crossing");
      const el = document.createElement("div");
      el.className = "al-item" + (a.active ? "" : " trig");
      const infoDiv = document.createElement("div");
      const symDiv = document.createElement("div");
      symDiv.className = "wl-sym";
      symDiv.textContent = `${sym.label} ${condTxt} ${fmtWlPrice(sym, a.price)}`;
      const metaDiv = document.createElement("div");
      metaDiv.className = "al-meta";
      metaDiv.textContent = a.active ? (a.note || t("Active (tab open)")) : t(`Triggered ${a.triggeredAt || ""}`);
      infoDiv.append(symDiv, metaDiv);
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "side-close";
      delBtn.title = "Delete";
      delBtn.textContent = "\u00d7";
      el.append(infoDiv, delBtn);
      el.addEventListener("click", () => setSymbol(sym.id));
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        requestConfirm({
          title: "Delete alert?",
          message: `Remove alert: ${sym.label} ${condTxt} ${fmtWlPrice(sym, a.price)}?`,
          preview: a.note ? String(a.note) : "",
          okLabel: "Delete",
          triggerEl: e.currentTarget,
          onConfirm: () => {
            mutateAlerts((list) => {
              const idx = list.findIndex((x) => x && x.id === a.id);
              if (idx < 0) return false;
              list.splice(idx, 1);
            });
            renderAlerts(); scheduleDraw();
          },
        });
      });
      frag.appendChild(el);
    }
    alListEl.appendChild(frag);
  }

  function createAlert(symId, cond, price, note = "") {
    if (!Number.isFinite(price) || price <= 0) return;
    const sym = resolveInitialSymbol(symId);
    const entry = { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), symId: sym.id, cond, price, note, active: true, triggeredAt: null };
    mutateAlerts((list) => { list.unshift(entry); });
    renderAlerts(); scheduleDraw();
    showToast(`Alert set: ${sym.label} ${cond} ${fmtWlPrice(sym, price)}`, "alert");
    if (window.Notification && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  }

  if (alForm) {
    alForm.addEventListener("submit", (e) => {
      e.preventDefault();
      createAlert(activeSymbol.id, alCondSel.value, Number(alPriceIn.value), alNoteIn.value.trim());
      alNoteIn.value = "";
    });
  }

  _checkAlerts = (symId, price) => {
    const prev = prevAlertPrice.get(symId);
    prevAlertPrice.set(symId, price);
    if (prev === undefined || prev === price) return;
    const triggered = [];
    for (const a of alerts) {
      if (!a.active || a.symId !== symId) continue;
      const hitUp = prev < a.price && price >= a.price;
      const hitDn = prev > a.price && price <= a.price;
      if ((a.cond === "up" && hitUp) || (a.cond === "down" && hitDn) || (a.cond === "cross" && (hitUp || hitDn))) {
        triggered.push(a);
      }
    }
    if (triggered.length) {
      const when = formatLocalClock(new Date());
      const ids = new Set(triggered.map((a) => a.id));
      const actuallyHit = [];
      mutateAlerts((list) => {
        let any = false;
        for (const a of list) {
          if (a && a.active && ids.has(a.id)) {
            a.active = false;
            a.triggeredAt = when;
            any = true;
            actuallyHit.push(a);
          }
        }
        return any;
      });
      for (const a of actuallyHit) {
        const sym = resolveInitialSymbol(symId);
        const msg = `Alert: ${sym.label} hit ${fmtWlPrice(sym, price)}` + (a.note ? ` \u2014 ${a.note}` : "");
        showToast(msg, "alert");
        playAlertBeep();
        if (window.Notification && Notification.permission === "granted") {
          try { new Notification(msg); } catch (_) {}
        }
      }
      if (actuallyHit.length) { renderAlerts(); scheduleDraw(); }
    }
  };

  _drawAlerts = (L, priceToY) => {
    const list = alerts.filter((a) => a.active && a.symId === activeSymbol.id);
    if (!list.length) return;
    ctx.save();
    for (const a of list) {
      const y = Math.floor(priceToY(a.price)) + 0.5;
      if (y < L.priceTop || y > L.priceBottom) continue;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(217, 119, 6, 0.8)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(L.plotW, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `10px ${COLORS.mono}`; ctx.textAlign = "center";
      drawPill(L.axisX + 2, y - 8, RIGHT_AXIS_W - 4, 16, `AL ${fmtPrice(a.price)}`, "#d97706", "#ffffff");
    }
    ctx.restore();
  };
