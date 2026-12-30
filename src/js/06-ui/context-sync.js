  // Right-click context menu
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (N === 0 || !lastDrawCtx) return;
    closeAllPopovers();
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const p = lastDrawCtx.yToPrice(y);
    const inPrice = lastDrawCtx.L.priceH > 0 && y >= lastDrawCtx.L.priceTop && y <= lastDrawCtx.L.priceBottom;
    let hitDraw = null;
    if (!drawHidden && x <= lastDrawCtx.L.plotW) {
      for (const d of drawingsInHitOrder()) {
        if (isDrawingVisibleOn(d) && hitTestDrawing(d, x, y, lastDrawCtx)) { hitDraw = d; break; }
      }
    }
    ctxMenu.innerHTML = "";
    const addItem = (label, fn, opts = false) => {
      const cfg = typeof opts === "boolean" ? { danger: opts } : (opts || {});
      const b = document.createElement("button");
      b.type = "button"; b.className = "pop-item";
      if (cfg.danger) b.style.color = "var(--down)";
      if (cfg.disabled) b.disabled = true;
      const lblText = t(label);
      if (cfg.hint) {
        const lblEl = document.createElement("span");
        lblEl.textContent = lblText;
        const hintEl = document.createElement("span");
        hintEl.className = "pop-k";
        hintEl.textContent = cfg.hint;
        b.append(lblEl, hintEl);
      } else {
        b.textContent = lblText;
      }
      if (!cfg.disabled) b.addEventListener("click", () => { ctxMenu.hidden = true; fn(); });
      ctxMenu.appendChild(b);
    };
    const addSep = () => { const s = document.createElement("div"); s.className = "pop-sep"; ctxMenu.appendChild(s); };
    const availTfs = hasHourlyData() ? ALL_TFS : ALL_TFS.filter((tf) => !isHourly(tf));
    const curTfIdx = availTfs.indexOf(timeframe);
    const smallerTf = curTfIdx > 0 ? availTfs[curTfIdx - 1] : null;
    const largerTf = curTfIdx >= 0 && curTfIdx < availTfs.length - 1 ? availTfs[curTfIdx + 1] : null;
    const switchToTf = (nextTf) => {
      if (!nextTf) return;
      setTimeframe(nextTf);
      if (isHourly(timeframe)) {
        for (const cmp of compareList) loadCompareHourly(cmp);
      }
    };
    addItem("Smaller Timeframe", () => switchToTf(smallerTf), { disabled: !smallerTf, hint: smallerTf || "" });
    addItem("Larger Timeframe", () => switchToTf(largerTf), { disabled: !largerTf, hint: largerTf || "" });
    addSep();
    if (inPrice && Number.isFinite(p) && p > 0) {
      const pTxt = fmtPriceFull(p);
      addItem(`Add horizontal line at ${pTxt}`, () => {
        pushUndo();
        const d = { id: newDrawId(), type: "hline", p1: { ts: idxToTs(Math.max(0, hoverIdx || 0)), price: p }, color: drawColor, width: drawWidth, style: drawStyle };
        curDrawings().push(d); selectedDrawId = d.id; saveDrawings(); syncDrawBar(); scheduleDraw();
      });
      if (!IS_EMBED && !replayBlind) {
        addItem(`Add alert at ${pTxt}`, () => {
          openSidePanel("al", false);
          alPriceIn.value = String(Number(p.toPrecision(8)));
          alPriceIn.focus();
        });
      }
      if (!IS_EMBED && replayActive && !replayLoading) {
        const meta = paperCurrentBarMeta();
        if (meta) {
          const pRaw = paperRawFromDisp(p);
          const isBelow = pRaw < meta.rawMark;
          addItem(`Paper: ${isBelow ? "Buy Limit" : "Buy Stop"} at ${pTxt}`, () => {
            openPaperPanelForReplay(true);
            setPaperOrderType(isBelow ? "limit" : "stop");
            if (ptPriceIn) ptPriceIn.value = paperNumStr(p);
            renderPaperPanel();
            if (ptPriceIn) ptPriceIn.focus();
          });
          addItem(`Paper: ${isBelow ? "Sell Stop" : "Sell Limit"} at ${pTxt}`, () => {
            openPaperPanelForReplay(true);
            setPaperOrderType(isBelow ? "stop" : "limit");
            if (ptPriceIn) ptPriceIn.value = paperNumStr(p);
            renderPaperPanel();
            if (ptPriceIn) ptPriceIn.focus();
          });
          if (paper.pos) {
            const isSlDir = (paper.pos.side === 1 && pRaw < meta.rawMark) || (paper.pos.side === -1 && pRaw > meta.rawMark);
            addItem(`Paper: Set Position ${isSlDir ? "SL" : "TP"} at ${pTxt}`, () => {
              if (isSlDir) { if (ptPosSlIn) ptPosSlIn.value = paperNumStr(p); }
              else { if (ptPosTpIn) ptPosTpIn.value = paperNumStr(p); }
              applyPaperPositionSlTp();
            });
          }
        }
      }
      addItem(`Copy price (${pTxt})`, () => {
        if (navigator.clipboard) navigator.clipboard.writeText(pTxt).then(() => showToast(`Copied ${pTxt}`)).catch(() => {});
      });
      addSep();
    }
    if (hitDraw) {
      const locked = isDrawingLocked(hitDraw);
      const selfLocked = Boolean(hitDraw.locked);
      const kindLbl = hitDraw.type === "note" ? "note" : "drawing";
      addItem(selfLocked ? `Unlock ${kindLbl}` : `Lock ${kindLbl}`, () => {
        selectedDrawId = hitDraw.id;
        toggleDrawingLock(hitDraw);
      });
      if (!locked) {
        const isBehind = drawingLayer(hitDraw) === "behind";
        addItem(isBehind ? "Bring on top of bars" : "Send behind bars", () => {
          selectedDrawId = hitDraw.id;
          toggleDrawingLayer(hitDraw);
        });
      }
      if (hitDraw.type === "note") {
        if (locked) {
          addItem("View note", () => {
            openNoteView(hitDraw);
          });
        } else {
          addItem("Edit note\u2026", () => {
            openNoteEditor(hitDraw, false);
          });
          addItem("Set alert\u2026", () => {
            openNoteView(hitDraw, true);
          });
        }
      } else if (!locked) {
        addItem("Visibility on timeframes\u2026", () => {
          selectedDrawId = hitDraw.id;
          syncDrawBar();
          openDrawVisPop();
        });
      }
      if (!locked) {
        addItem(`Delete ${kindLbl}`, () => {
          requestDeleteDrawing(hitDraw);
        }, true);
      }
      addSep();
    }
    if (!IS_EMBED) {
      if (replayBlind) {
        addItem("Reveal hidden symbol", () => revealBlindReplay());
      } else {
        addItem(`Symbol Info (${activeSymbol.label})\u2026`, () => {
          if (typeof openSymbolInfoModal === "function") openSymbolInfoModal(activeSymbol);
        }, { hint: "Alt+I" });
        const inWl = watchlist.some((x) => wlItemMatches(x, activeSymbol.id));
        const wlTarget = watchlists.length > 1 ? `"${activeWatchlist().name}"` : "watchlist";
        addItem(inWl ? `Remove ${activeSymbol.label} from ${wlTarget}` : `Add ${activeSymbol.label} to ${wlTarget}`, () => {
          toggleSymbolInWatchlist(activeSymbol.id);
        });
        if (typeof appendAddToWatchlistCtxItem === "function") {
          appendAddToWatchlistCtxItem(ctxMenu, activeSymbol);
        }
        addItem(`Open ${activeSymbol.label} in new tab`, () => {
          const base = window.location.href.split("#")[0].split("?")[0];
          window.open(`${base}#${encodeURIComponent(urlTokenForSymbol(activeSymbol)).replace(/%3A/gi, ":")}`, "_blank", "noopener,noreferrer");
        });
      }
      addSep();
    }
    addItem("Reset price scale (Auto)", () => { autoScale = true; syncButtons(); scheduleDraw(); });
    addItem("Reset chart view", () => { userZoomBars = null; if (typeof saveAndroidZoomBars === "function") saveAndroidZoomBars(null); autoScale = true; syncButtons(); showLastBars(TF_META[timeframe].defaultBars); });
    if (!IS_EMBED) {
      addSep();
      addItem("Signal Screener\u2026", () => { if (typeof openScanModal === "function") openScanModal(false); }, { hint: "Alt+S" });
      addItem("Download / Sync Market Data\u2026", () => { if (typeof openSyncModal === "function") openSyncModal(); }, { hint: "Alt+D" });
      addItem("User Guide", () => { if (typeof openUserGuide === "function") openUserGuide(); }, { hint: "F1" });
      addItem(isZh() ? "Switch to English" : "\u5207\u6362\u5230\u7b80\u4f53\u4e2d\u6587", () => setUiLang(isZh() ? "en" : "zh", true));
    }
    ctxMenu.hidden = false;
    const mw = ctxMenu.offsetWidth || 200, mh = ctxMenu.offsetHeight || 200;
    ctxMenu.style.left = `${Math.max(6, Math.min(window.innerWidth - mw - 6, e.clientX))}px`;
    ctxMenu.style.top = `${Math.max(6, Math.min(window.innerHeight - mh - 6, e.clientY))}px`;
  });

  _onSymbolChangedTv = (sym, phase = "before") => {
    if (phase === "after") {
      if (!sidePanel.hidden) { renderWatchlist(); updateStatsBox(); renderNoteList(); }
      else updateNoteTabCount();
      return;
    }
    if (!replaySwitchingSym && (replayActive || replayPicking || replayLoading || replayBlind)) {
      replayRandGen++;
      stopReplayTimer(); replayActive = false; replayPicking = false; replayLoading = false; replayCutoffTs = null; replayCutoffHourly = false;
      setReplayBarVisible(false); rpBadgeEl.hidden = true; replayBtn.classList.remove("active");
      teardownPaperForExit();
      clearBlindReplayState(false);
      syncReplayBtns();
    }
    closeNotePopover(true);
    selectedDrawId = null; draftDraw = null; measureState = null;
    syncUndoBtns(); syncDrawBar();
    if (alPriceIn) alPriceIn.value = "";
  };

  const SYNCED_LS_KEYS = [
    "tv.watchlists", "tv.drawings", "tv.alerts", "tv.alertMuted",
    "tv.maPeriods", "tv.showMa", "tv.maEnabled", "tv.showMacd",
    "tv.ind", "tv.chartType", "tv.proj", "tv.paneFracs", "tv.paneMin",
    "tv.drawPrefs", "tv.scaleMode", "tv.signalMode",
    "tv.wlFontSize", "tv.wlDetails", "tv.showAlerts", "tv.adjDiv", "tv.noteList", "tv.fixAnomalies", "tv.tradeHistory", "tv.lang", "tv.theme",
  ];
  function snapshotLsKeys() {
    for (const k of SYNCED_LS_KEYS) lastSeenLsRaw.set(k, readLsRaw(k));
  }
  function applyExternalStorageKey(key) {
    switch (key) {
      case "tv.watchlists":
        syncWatchlistsFromStorage();
        break;
      case "tv.drawings":
        if (!editingTextDraw && !editingNoteDraw && dragMode !== "draw_handle" && dragMode !== "draw_move") {
          const raw = lsGet("tv.drawings", {});
          drawingsBySym = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
          if (selectedDrawId && !curDrawings().some((d) => d.id === selectedDrawId)) selectedDrawId = null;
          syncNoteAfterMutation();
          syncDrawBar();
          renderNoteList();
          scheduleDraw();
        }
        break;
      case "tv.alerts": {
        const raw = lsGet("tv.alerts", []);
        alerts = Array.isArray(raw) ? raw : [];
        renderAlerts();
        scheduleDraw();
        break;
      }
      case "tv.alertMuted":
        alertMuted = Boolean(lsGet("tv.alertMuted", false));
        syncMuteBtn();
        break;
      case "tv.maPeriods":
        reloadMaPeriodsFromStorage();
        recomputeMas();
        if (maRowsEl) { populateMaTfSelect(); syncMaPopUi(true); }
        syncButtons();
        scheduleDraw();
        break;
      case "tv.showMa":
        showMa = lsGet("tv.showMa", true) !== false;
        syncButtons();
        scheduleDraw();
        break;
      case "tv.maEnabled":
        loadMaEnabledFromStorage();
        syncButtons();
        scheduleDraw();
        break;
      case "tv.showMacd":
        showMacd = lsGet("tv.showMacd", true) !== false;
        syncButtons();
        scheduleDraw();
        break;
      case "tv.ind":
        Object.assign(ind, DEFAULT_IND, lsGet("tv.ind", {}));
        recomputeExtraIndicators();
        syncFxUi();
        scheduleDraw();
        break;
      case "tv.chartType": {
        const v = lsGet("tv.chartType", "hollow");
        chartType = ["hollow", "candles", "ha", "bars", "line", "area", "baseline"].includes(v) ? v : "hollow";
        syncChartTypeUi();
        recomputeExtraIndicators();
        scheduleDraw();
        break;
      }
      case "tv.proj": {
        const pEn = projEnabled, pCnt = projCount, pTgt = projTarget, pLeg = projLegacyPct, pWv = projWave, pWp = projWavePts, pTf = projBaseTf;
        loadProjFromStorage(activeSymbol ? activeSymbol.id : DEFAULT_SYMBOL);
        if (pEn !== projEnabled || pCnt !== projCount || pTgt !== projTarget || pLeg !== projLegacyPct || pWv !== projWave || !projWavePtsEqual(pWp, projWavePts) || pTf !== projBaseTf) {
          syncProjUi(true);
          if (REAL_N > 0) rebuildTimeframe();
          scheduleDraw();
        }
        break;
      }
      case "tv.paneFracs":
        if (dragMode !== "divider") {
          paneFracs = Object.assign({}, DEFAULT_PANE_FRACS, lsGet("tv.paneFracs", {}));
          scheduleDraw();
        }
        break;
      case "tv.paneMin":
        paneMinimized = normalizePaneMin(lsGet("tv.paneMin", DEFAULT_PANE_MIN));
        scheduleDraw();
        break;
      case "tv.drawPrefs":
        loadDrawPrefsFromStorage();
        syncDrawPrefsUi();
        syncNoteAfterMutation();
        syncDrawBar();
        renderNoteList();
        scheduleDraw();
        break;
      case "tv.lang":
        setUiLang(lsGet("tv.lang", "en"), false);
        break;
      case "tv.theme":
        setThemeMode(lsGet("tv.theme", "system"), false, false);
        break;
      case "tv.scaleMode":
        if (compareList.length === 0) setScale(loadSavedScaleMode(), false);
        break;
      case "tv.signalMode":
        signalMode = loadSavedSignalMode();
        recomputeSignals();
        syncButtons();
        scheduleDraw();
        break;
      case "tv.wlFontSize": {
        const v = Number(lsGet("tv.wlFontSize", WL_FONT_DEFAULT));
        wlFontSize = Number.isFinite(v) ? Math.max(WL_FONT_MIN, Math.min(WL_FONT_MAX, Math.round(v))) : WL_FONT_DEFAULT;
        applyWlFontSize(false);
        break;
      }
      case "tv.wlDetails":
        showWlDetails = lsGet("tv.wlDetails", true) !== false;
        applyWlDetailsVis(false);
        break;
      case "tv.showAlerts":
        showAlertsTab = lsGet("tv.showAlerts", false) === true;
        applyAlertsTabVis(false);
        if (wlPop && !wlPop.hidden && !wlMenuMode) {
          const chk = document.getElementById("wl-show-alerts-chk");
          if (chk) chk.checked = showAlertsTab;
        }
        break;
      case "tv.adjDiv": {
        const next = lsGet("tv.adjDiv", true) !== false;
        if (next !== adjDiv) {
          adjDiv = next;
          applyAdjDivState();
        } else {
          syncAdjBtn();
        }
        break;
      }
      case "tv.noteList": {
        const saved = lsGet("tv.noteList", null);
        nlSymFilter = saved && typeof saved.sym === "string" ? saved.sym : "";
        nlTfFilter = saved && typeof saved.tf === "string" ? saved.tf : "";
        nlSortDir = saved && saved.sort === "asc" ? "asc" : "desc";
        renderNoteList();
        break;
      }
      case "tv.fixAnomalies": {
        const next = lsGet("tv.fixAnomalies", true) !== false;
        if (next !== anomalyFixEnabled) {
          anomalyFixEnabled = next;
          anomalyBarOverrides.clear();
          anomalyStateSeq++;
          rebuildTimeframe();
        } else if (typeof syncAnomPillUi === "function") {
          syncAnomPillUi();
        }
        break;
      }
      case "tv.tradeHistory":
        if (typeof loadTradeHistoryFromStorage === "function") {
          loadTradeHistoryFromStorage();
          if (typeof renderTradeHistoryPanel === "function") renderTradeHistoryPanel();
        }
        break;
    }
  }
  let serverPollInFlight = false;
  async function pollServerStateIfChanged() {
    if (!serverSyncEnabled || IS_EMBED || serverPollInFlight) return;
    if (serverDirtyKeys.size) {
      requeueDirtyKeysFromStorage();
      await flushServerQueue();
      return;
    }
    if (serverFlushInFlight || hasPendingServerWork()) return;
    serverPollInFlight = true;
    try {
      const resp = await fetch(`/api/state?since=${serverStateRev}`, { cache: "no-store" });
      if (resp.status === 304) {
        if (serverSyncStatus !== "ok") { serverSyncStatus = "ok"; syncServerStatusUi(); }
        return;
      }
      if (!resp.ok) return;
      const data = await resp.json();
      if (serverSyncStatus !== "ok") { serverSyncStatus = "ok"; syncServerStatusUi(); }
      if (!data || !Number.isFinite(Number(data.rev)) || Number(data.rev) === serverStateRev) return;
      if (serverFlushInFlight || hasPendingServerWork() || serverDirtyKeys.size) return;
      serverStateRev = Number(data.rev);
      if (data.exists && data.state && typeof data.state === "object") {
        for (const k of SERVER_PERSISTED_KEYS) {
          try {
            if (Object.prototype.hasOwnProperty.call(data.state, k)) {
              window.localStorage.setItem(k, JSON.stringify(data.state[k]));
            }
          } catch (_) {}
        }
        reconcileStorageKeys();
      }
    } catch (_) {
    } finally {
      serverPollInFlight = false;
    }
  }

  function buildPersistedStatePayload() {
    const state = {};
    let count = 0;
    for (const k of SERVER_PERSISTED_KEYS) {
      const raw = readLsRaw(k);
      if (raw !== null) {
        try { state[k] = JSON.parse(raw); count++; } catch (_) {}
      }
    }
    if (!Object.prototype.hasOwnProperty.call(state, "tv.watchlists") && Array.isArray(watchlists) && watchlists.length) {
      state["tv.watchlists"] = { activeId: activeWlId, lists: watchlists, seeded: wlSeeded };
      count++;
    }
    return { payload: { version: 1, updatedMs: Date.now(), state }, count };
  }

  function exportSettingsJson() {
    const { payload, count } = buildPersistedStatePayload();
    const text = JSON.stringify(payload, null, 2) + "\n";
    if (typeof androidSaveTextFile === "function" && androidSaveTextFile("user_state.json", "application/json", text)) {
      showToast(`Exported ${count} setting${count === 1 ? "" : "s"} to user_state.json`);
      return;
    }
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "user_state.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${count} setting${count === 1 ? "" : "s"} to user_state.json`);
  }

  function applyImportedSettingsObj(rawObj, opts = null) {
    if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return 0;
    const src = rawObj.state && typeof rawObj.state === "object" && !Array.isArray(rawObj.state) ? rawObj.state : rawObj;
    const imported = {};
    for (const [k, rawVal] of Object.entries(src)) {
      if (!SERVER_PERSISTED_KEYS.has(k)) continue;
      let val = rawVal;
      if (typeof val === "string") {
        try { val = JSON.parse(val); } catch (_) {}
      }
      imported[k] = val;
    }
    const keys = Object.keys(imported);
    if (!keys.length) return 0;
    const skipFileSave = Boolean(opts && opts.skipFileSave);
    const hadSidePanel = Object.prototype.hasOwnProperty.call(imported, "tv.sidePanel");
    const savedSidePanel = hadSidePanel ? imported["tv.sidePanel"] : null;
    if (Object.prototype.hasOwnProperty.call(imported, "tv.watchlists")) activeWlId = "";
    for (const k of keys) {
      lsSet(k, imported[k], { skipServer: true, skipFileSave: true });
      if (k !== "tv.sidePanel") applyExternalStorageKey(k);
      if (serverSyncEnabled) {
        if (serverPendingMerge) delete serverPendingMerge[k];
        if (serverPendingUnset) delete serverPendingUnset[k];
        (serverPendingPatch ||= {})[k] = imported[k];
        serverDirtyKeys.add(k);
      }
    }
    if (hadSidePanel && !IS_EMBED && sidePanel && savedSidePanel && typeof savedSidePanel === "object") {
      if (savedSidePanel.open) openSidePanel(normalizeSideTab(savedSidePanel.tab), false);
      else closeSidePanel();
    }
    if (serverSyncEnabled) flushServerQueue();
    if (!skipFileSave) scheduleLinkedFileSave(true);
    return keys.length;
  }

  function scheduleLinkedFileSave(immediate = false) {
    if (serverSyncEnabled || IS_EMBED) return;
    if (linkedFileHandle && (linkedFileStatus === "prompt" || linkedFileStatus === "err")) {
      linkedFileDirtyBeforeReconnect = true;
      return;
    }
    if (!linkedFileHandle || linkedFileStatus !== "ok") return;
    linkedFilePending = true;
    clearTimeout(linkedFileTimer);
    linkedFileTimer = setTimeout(() => {
      linkedFileTimer = null;
      flushLinkedFileSave(false);
    }, immediate ? 0 : 120);
  }

  async function flushLinkedFileSave(force = false) {
    clearTimeout(linkedFileTimer);
    linkedFileTimer = null;
    if (serverSyncEnabled || IS_EMBED || !linkedFileHandle) return false;
    if (!force && (linkedFileStatus !== "ok" || !linkedFilePending)) return false;
    if (linkedFileInFlight) { linkedFilePending = true; return false; }
    linkedFilePending = false;
    linkedFileInFlight = true;
    try {
      const { payload } = buildPersistedStatePayload();
      const stateJson = JSON.stringify(payload.state);
      if (!force && stateJson === linkedFileLastSavedStateJson) {
        return true;
      }
      const text = JSON.stringify(payload, null, 2) + "\n";
      const writable = await linkedFileHandle.createWritable();
      await writable.write(text);
      await writable.close();
      linkedFileLastSavedStateJson = stateJson;
      linkedFileDirtyBeforeReconnect = false;
      if (linkedFileStatus !== "ok") {
        linkedFileStatus = "ok";
        syncServerStatusUi();
      }
      return true;
    } catch (_) {
      linkedFileDirtyBeforeReconnect = true;
      if (linkedFileStatus !== "err") {
        linkedFileStatus = "err";
        syncServerStatusUi();
      }
      const now = Date.now();
      if (now - linkedFileWarnedMs > 15000) {
        linkedFileWarnedMs = now;
        showToast(`Could not auto-save to ${linkedFileName || "file"} \u2014 saved in browser`, "alert");
      }
      return false;
    } finally {
      linkedFileInFlight = false;
      if (linkedFilePending && linkedFileStatus === "ok") flushLinkedFileSave(false);
    }
  }

  const FSA_PICKER_TYPES = [{ description: "JSON files", accept: { "application/json": [".json"] } }];

  async function loadFromLinkedFileHandle(handle) {
    const file = await handle.getFile();
    const rawText = String(await file.text() || "").trim();
    if (!rawText) return { empty: true, count: 0 };
    const parsed = JSON.parse(rawText);
    const count = applyImportedSettingsObj(parsed, { skipFileSave: true });
    return { empty: count === 0, count };
  }

  async function linkExistingStateFile() {
    if (serverSyncEnabled || IS_EMBED || !hasFsaSupport()) return;
    try {
      const picks = await window.showOpenFilePicker({ multiple: false, id: "market-charts-state", types: FSA_PICKER_TYPES });
      const handle = picks && picks[0];
      if (!handle) return;
      const perm = await handle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        showToast("Write permission was not granted for that file", "alert");
        return;
      }
      let res;
      try {
        res = await loadFromLinkedFileHandle(handle);
      } catch (_) {
        showToast("Selected file is not valid JSON \u2014 not linked", "alert");
        return;
      }
      linkedFileHandle = handle;
      linkedFileName = handle.name || "user_state.json";
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      linkedFileLastSavedStateJson = res.empty ? "" : JSON.stringify(buildPersistedStatePayload().payload.state);
      await idbSaveFileHandle(handle);
      if (res.empty) await flushLinkedFileSave(true);
      syncServerStatusUi();
      showToast(res.empty
        ? `Auto-saving to ${linkedFileName}`
        : `Loaded ${res.count} setting${res.count === 1 ? "" : "s"} & auto-saving to ${linkedFileName}`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast("Could not link auto-save file", "alert");
    }
  }

  async function linkNewStateFile() {
    if (serverSyncEnabled || IS_EMBED || !hasFsaSupport()) return;
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: "user_state.json", id: "market-charts-state", types: FSA_PICKER_TYPES });
      if (!handle) return;
      linkedFileHandle = handle;
      linkedFileName = handle.name || "user_state.json";
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      linkedFileLastSavedStateJson = "";
      const wrote = await flushLinkedFileSave(true);
      if (!wrote) {
        linkedFileHandle = null;
        linkedFileName = "";
        linkedFileStatus = "none";
        syncServerStatusUi();
        return;
      }
      await idbSaveFileHandle(handle);
      syncServerStatusUi();
      showToast(`Auto-saving to ${linkedFileName}`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast("Could not create auto-save file", "alert");
    }
  }

  async function reconnectLinkedFile() {
    if (serverSyncEnabled || IS_EMBED || !linkedFileHandle) return;
    try {
      const perm = await linkedFileHandle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        showToast("Write permission was not granted", "alert");
        return;
      }
      linkedFileStatus = "ok";
      if (linkedFileDirtyBeforeReconnect) {
        const wrote = await flushLinkedFileSave(true);
        syncServerStatusUi();
        if (wrote) showToast(`Reconnected & saved changes to ${linkedFileName}`);
      } else {
        try {
          const res = await loadFromLinkedFileHandle(linkedFileHandle);
          linkedFileLastSavedStateJson = res.empty ? "" : JSON.stringify(buildPersistedStatePayload().payload.state);
          if (res.empty) await flushLinkedFileSave(true);
        } catch (_) {
          await flushLinkedFileSave(true);
        }
        syncServerStatusUi();
        showToast(`Reconnected to ${linkedFileName}`);
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
      linkedFileStatus = "err";
      syncServerStatusUi();
      showToast(`Could not reconnect to ${linkedFileName || "file"}`, "alert");
    }
  }

  async function unlinkStateFile() {
    clearTimeout(linkedFileTimer);
    linkedFileTimer = null;
    linkedFileHandle = null;
    linkedFileName = "";
    linkedFileStatus = "none";
    linkedFilePending = false;
    linkedFileDirtyBeforeReconnect = false;
    linkedFileLastSavedStateJson = "";
    await idbClearFileHandle();
    syncServerStatusUi();
    showToast("Unlinked auto-save file (saving in browser only)");
  }

  function syncFsaUi() {
    const sec = document.getElementById("state-fsa-sec");
    const row = document.getElementById("state-fsa-row");
    if (!row) return;
    row.innerHTML = "";
    const show = !serverSyncEnabled && !IS_EMBED && hasFsaSupport();
    if (sec) sec.hidden = !show;
    if (!show) return;
    const mk = (id, text, title, onClick, extraCls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "db-btn" + (extraCls ? " " + extraCls : "");
      if (id) b.id = id;
      b.textContent = text;
      b.title = title;
      b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
      return b;
    };
    if (linkedFileStatus === "ok") {
      row.appendChild(mk("state-fsa-open-btn", "Change file\u2026", "Switch to a different user_state.json file", linkExistingStateFile));
      row.appendChild(mk("state-fsa-unlink-btn", "Unlink", "Stop auto-saving to this local file", unlinkStateFile));
    } else if (linkedFileHandle && (linkedFileStatus === "prompt" || linkedFileStatus === "err")) {
      row.appendChild(mk("state-fsa-reconn-btn", "Reconnect", `Resume auto-saving to ${linkedFileName || "user_state.json"}`, reconnectLinkedFile, "active"));
      row.appendChild(mk("state-fsa-unlink-btn", "Unlink", "Stop linking this local file", unlinkStateFile));
    } else {
      row.appendChild(mk("state-fsa-open-btn", "Link file\u2026", "Open an existing user_state.json and auto-save all watchlists, notes, drawings & settings to it", linkExistingStateFile));
      row.appendChild(mk("state-fsa-new-btn", "New file\u2026", "Create a new user_state.json to auto-save all watchlists, notes, drawings & settings", linkNewStateFile));
    }
  }
  _onScheduleLinkedFileSave = scheduleLinkedFileSave;
  _onSyncFsaUi = syncFsaUi;

  async function initLinkedFileOnBoot() {
    if (serverSyncEnabled || IS_EMBED || !hasFsaSupport()) {
      syncServerStatusUi();
      return;
    }
    const handle = await idbLoadFileHandle();
    if (!handle || typeof handle.queryPermission !== "function") {
      syncServerStatusUi();
      return;
    }
    linkedFileHandle = handle;
    linkedFileName = handle.name || "user_state.json";
    try {
      const perm = await handle.queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        linkedFileStatus = "ok";
        try {
          const res = await loadFromLinkedFileHandle(handle);
          linkedFileLastSavedStateJson = res.empty ? "" : JSON.stringify(buildPersistedStatePayload().payload.state);
          if (res.empty) await flushLinkedFileSave(true);
        } catch (_) {}
      } else {
        linkedFileStatus = "prompt";
      }
    } catch (_) {
      linkedFileStatus = "prompt";
    }
    syncServerStatusUi();
  }

  function importSettingsJsonFile() {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "application/json,.json";
    inp.addEventListener("change", () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || ""));
          const n = applyImportedSettingsObj(parsed);
          if (n > 0) {
            closeAllPopovers();
            showToast(`Imported ${n} setting${n === 1 ? "" : "s"}`);
          } else {
            showToast("No chart settings found in file", "alert");
          }
        } catch (_) {
          showToast("Invalid JSON settings file", "alert");
        }
      };
      reader.onerror = () => showToast("Could not read file", "alert");
      reader.readAsText(file);
    });
    inp.click();
  }

  function reconcileStorageKeys() {
    let anyPersisted = false;
    for (const k of SYNCED_LS_KEYS) {
      const raw = readLsRaw(k);
      if (lastSeenLsRaw.get(k) !== raw) {
        lastSeenLsRaw.set(k, raw);
        applyExternalStorageKey(k);
        if (SERVER_PERSISTED_KEYS.has(k)) anyPersisted = true;
      }
    }
    if (anyPersisted) scheduleLinkedFileSave(false);
  }

  function collectAllWatchlistIds() {
    const out = [];
    if (!Array.isArray(watchlists)) return out;
    for (const wl of watchlists) {
      if (wl && Array.isArray(wl.items)) {
        for (const id of wl.items) out.push(id);
      }
    }
    return out;
  }
  function triggerDailyDividendRefresh() {
    runDailyDividendRefresh(collectAllWatchlistIds);
  }
