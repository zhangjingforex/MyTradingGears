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
      if (typeof data.file === "string" && data.file) serverStateFile = data.file;
      if (typeof data.path === "string" && data.path) serverStatePath = data.path;
      if (typeof data.isCustom === "boolean") serverStateIsCustom = data.isCustom;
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
      syncServerStatusUi();
    } catch (_) {
    } finally {
      serverPollInFlight = false;
    }
  }

  // Deterministic sorted-key JSON serialization so Python (sort_keys=True) and JS produce identical hashes.
  function stableStringify(val) {
    if (val === null || typeof val !== "object") return JSON.stringify(val);
    if (Array.isArray(val)) {
      let out = "[";
      for (let i = 0; i < val.length; i++) {
        if (i > 0) out += ",";
        const item = val[i];
        out += item === undefined ? "null" : stableStringify(item);
      }
      return out + "]";
    }
    const keys = Object.keys(val).sort();
    let out = "{";
    let first = true;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = val[k];
      if (v === undefined) continue;
      if (!first) out += ",";
      first = false;
      out += JSON.stringify(k) + ":" + stableStringify(v);
    }
    return out + "}";
  }

  function extractPersistedStateDict(rawObj) {
    if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return {};
    const src = rawObj.state && typeof rawObj.state === "object" && !Array.isArray(rawObj.state) ? rawObj.state : rawObj;
    const out = {};
    for (const [k, rawVal] of Object.entries(src)) {
      if (!SERVER_PERSISTED_KEYS.has(k)) continue;
      let val = rawVal;
      if (typeof val === "string") {
        try { val = JSON.parse(val); } catch (_) {}
      }
      out[k] = val;
    }
    return out;
  }

  const MERGEABLE_SYNC_DICT_KEYS = new Set([
    "tv.maPeriods", "tv.ind", "tv.paneFracs", "tv.paneMin", "tv.proj",
  ]);

  function mergeDrawingArrays3Way(baseArr, localArr, remoteArr, preferRemote) {
    const bList = Array.isArray(baseArr) ? baseArr : [];
    const lList = Array.isArray(localArr) ? localArr : [];
    const rList = Array.isArray(remoteArr) ? remoteArr : [];
    const bMap = new Map();
    const lMap = new Map();
    const rMap = new Map();
    const order = [];
    const seen = new Set();
    const addOrd = (id) => { if (id && !seen.has(id)) { seen.add(id); order.push(id); } };
    for (const d of bList) if (d && d.id) bMap.set(d.id, d);
    for (const d of lList) if (d && d.id) { lMap.set(d.id, d); addOrd(d.id); }
    for (const d of rList) if (d && d.id) { rMap.set(d.id, d); addOrd(d.id); }
    const out = [];
    for (const id of order) {
      const b = bMap.get(id);
      const l = lMap.get(id);
      const r = rMap.get(id);
      if (l && r) {
        const lJ = stableStringify(l), rJ = stableStringify(r);
        if (lJ === rJ) { out.push(l); continue; }
        const bJ = b ? stableStringify(b) : "";
        if (b && lJ === bJ) { out.push(r); continue; }
        if (b && rJ === bJ) { out.push(l); continue; }
        out.push(preferRemote ? r : l);
      } else if (l && !r) {
        // Keep if newly added locally or modified locally vs base; drop if deleted remotely without local edit
        if (!b || stableStringify(l) !== stableStringify(b)) out.push(l);
      } else if (!l && r) {
        // Keep if newly added remotely or modified remotely vs base; drop if deleted locally without remote edit
        if (!b || stableStringify(r) !== stableStringify(b)) out.push(r);
      }
    }
    return out;
  }

  function mergeFlatDict3Way(baseObj, localObj, remoteObj, preferRemote) {
    const b = baseObj && typeof baseObj === "object" && !Array.isArray(baseObj) ? baseObj : {};
    const l = localObj && typeof localObj === "object" && !Array.isArray(localObj) ? localObj : {};
    const r = remoteObj && typeof remoteObj === "object" && !Array.isArray(remoteObj) ? remoteObj : {};
    const allKeys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);
    const out = {};
    for (const k of allKeys) {
      const hasB = Object.prototype.hasOwnProperty.call(b, k);
      const hasL = Object.prototype.hasOwnProperty.call(l, k);
      const hasR = Object.prototype.hasOwnProperty.call(r, k);
      const lEqR = hasL === hasR && (!hasL || stableStringify(l[k]) === stableStringify(r[k]));
      if (lEqR) { if (hasL) out[k] = l[k]; continue; }
      const lEqB = hasL === hasB && (!hasL || stableStringify(l[k]) === stableStringify(b[k]));
      const rEqB = hasR === hasB && (!hasR || stableStringify(r[k]) === stableStringify(b[k]));
      if (lEqB) { if (hasR) out[k] = r[k]; continue; }
      if (rEqB) { if (hasL) out[k] = l[k]; continue; }
      if (preferRemote) { if (hasR) out[k] = r[k]; }
      else { if (hasL) out[k] = l[k]; }
    }
    return out;
  }

  function mergeWatchlistItems3Way(bItems, lItems, rItems) {
    const bSet = new Set(Array.isArray(bItems) ? bItems : []);
    const lArr = Array.isArray(lItems) ? lItems : [];
    const rArr = Array.isArray(rItems) ? rItems : [];
    const lSet = new Set(lArr);
    const rSet = new Set(rArr);
    const out = [];
    const seen = new Set();
    // Preserve local order, dropping items explicitly removed remotely (present in base, absent in remote)
    for (const sym of lArr) {
      if (seen.has(sym)) continue;
      if (bSet.has(sym) && !rSet.has(sym)) continue;
      seen.add(sym);
      out.push(sym);
    }
    // Append newly added remote items (not in base and not already present locally)
    for (const sym of rArr) {
      if (seen.has(sym)) continue;
      if (!bSet.has(sym) && !lSet.has(sym)) {
        seen.add(sym);
        out.push(sym);
      }
    }
    return out;
  }

  function mergeWatchlists3Way(baseWl, localWl, remoteWl, preferRemote) {
    const bLists = baseWl && Array.isArray(baseWl.lists) ? baseWl.lists : [];
    const lLists = localWl && Array.isArray(localWl.lists) ? localWl.lists : [];
    const rLists = remoteWl && Array.isArray(remoteWl.lists) ? remoteWl.lists : [];
    const bMap = new Map(bLists.filter((x) => x && x.id).map((x) => [x.id, x]));
    const lMap = new Map(lLists.filter((x) => x && x.id).map((x) => [x.id, x]));
    const rMap = new Map(rLists.filter((x) => x && x.id).map((x) => [x.id, x]));
    const order = [];
    const seen = new Set();
    const addOrd = (id) => { if (id && !seen.has(id)) { seen.add(id); order.push(id); } };
    for (const x of lLists) if (x && x.id) addOrd(x.id);
    for (const x of rLists) if (x && x.id) addOrd(x.id);
    const mergedLists = [];
    for (const id of order) {
      const b = bMap.get(id), l = lMap.get(id), r = rMap.get(id);
      if (l && r) {
        const lJ = stableStringify(l), rJ = stableStringify(r);
        if (lJ === rJ) { mergedLists.push(l); continue; }
        const bJ = b ? stableStringify(b) : "";
        if (b && lJ === bJ) { mergedLists.push(r); continue; }
        if (b && rJ === bJ) { mergedLists.push(l); continue; }
        const name = (b && l.name === b.name) ? r.name : (b && r.name === b.name) ? l.name : (preferRemote ? r.name : l.name);
        const items = mergeWatchlistItems3Way(b && b.items, l.items, r.items);
        mergedLists.push({ ...(preferRemote ? r : l), id, name, items });
      } else if (l && !r) {
        if (!b || stableStringify(l) !== stableStringify(b)) mergedLists.push(l);
      } else if (!l && r) {
        if (!b || stableStringify(r) !== stableStringify(b)) mergedLists.push(r);
      }
    }
    const basePref = preferRemote ? (remoteWl || localWl || {}) : (localWl || remoteWl || {});
    const validIds = new Set(mergedLists.map((x) => x.id));
    const activeId = validIds.has(basePref.activeId)
      ? basePref.activeId
      : (mergedLists[0] ? mergedLists[0].id : "");
    return {
      ...basePref,
      activeId,
      lists: mergedLists,
      seeded: Boolean((localWl && localWl.seeded) || (remoteWl && remoteWl.seeded)),
    };
  }

  function mergeSyncedStates(baseState, localState, remoteState, localMs = 0, remoteMs = 0) {
    const base = baseState && typeof baseState === "object" ? baseState : {};
    const local = localState && typeof localState === "object" ? localState : {};
    const remote = remoteState && typeof remoteState === "object" ? remoteState : {};
    const preferRemote = Number(remoteMs || 0) > Number(localMs || 0);
    const merged = {};
    for (const k of SERVER_PERSISTED_KEYS) {
      const hasB = Object.prototype.hasOwnProperty.call(base, k);
      const hasL = Object.prototype.hasOwnProperty.call(local, k);
      const hasR = Object.prototype.hasOwnProperty.call(remote, k);
      if (!hasL && !hasR) continue;
      const lEqR = hasL === hasR && (!hasL || stableStringify(local[k]) === stableStringify(remote[k]));
      if (lEqR) { if (hasL) merged[k] = local[k]; continue; }
      const lEqB = hasL === hasB && (!hasL || stableStringify(local[k]) === stableStringify(base[k]));
      const rEqB = hasR === hasB && (!hasR || stableStringify(remote[k]) === stableStringify(base[k]));
      if (lEqB) { if (hasR) merged[k] = remote[k]; continue; }
      if (rEqB) { if (hasL) merged[k] = local[k]; continue; }
      // Both local and remote modified key `k` since last sync
      if (k === "tv.drawings" && hasL && hasR) {
        const bObj = hasB && base[k] && typeof base[k] === "object" ? base[k] : {};
        const lObj = local[k] && typeof local[k] === "object" ? local[k] : {};
        const rObj = remote[k] && typeof remote[k] === "object" ? remote[k] : {};
        const syms = new Set([...Object.keys(bObj), ...Object.keys(lObj), ...Object.keys(rObj)]);
        const outDraw = {};
        for (const sid of syms) {
          const arr = mergeDrawingArrays3Way(bObj[sid], lObj[sid], rObj[sid], preferRemote);
          if (arr.length) outDraw[sid] = arr;
        }
        merged[k] = outDraw;
      } else if (k === "tv.watchlists" && hasL && hasR) {
        merged[k] = mergeWatchlists3Way(hasB ? base[k] : null, local[k], remote[k], preferRemote);
      } else if (MERGEABLE_SYNC_DICT_KEYS.has(k) && hasL && hasR) {
        merged[k] = mergeFlatDict3Way(hasB ? base[k] : null, local[k], remote[k], preferRemote);
      } else if (preferRemote) {
        if (hasR) merged[k] = remote[k];
      } else {
        if (hasL) merged[k] = local[k];
      }
    }
    return merged;
  }
  window.__mtgMergeSyncedStates = mergeSyncedStates;

  function loadSyncFileBaseState() {
    try {
      const raw = window.localStorage.getItem(SYNC_FILE_BASE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch (_) { return null; }
  }
  function saveSyncFileBaseState(stateObj, metaPatch = null) {
    try {
      if (!stateObj) {
        window.localStorage.removeItem(SYNC_FILE_BASE_KEY);
        window.localStorage.removeItem(SYNC_FILE_META_KEY);
        return;
      }
      window.localStorage.setItem(SYNC_FILE_BASE_KEY, stableStringify(stateObj));
      if (metaPatch && typeof metaPatch === "object") {
        const cur = loadSyncFileMeta();
        window.localStorage.setItem(SYNC_FILE_META_KEY, JSON.stringify({ ...cur, ...metaPatch }));
      }
    } catch (_) {}
  }
  function loadSyncFileMeta() {
    try {
      const raw = window.localStorage.getItem(SYNC_FILE_META_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) { return {}; }
  }

  // Android SAF async request bridge
  let _androidSafReqSeq = 0;
  const _androidSafWaiters = new Map();
  window.__mtgOnAndroidStateFileResult = (reqId, jsonStr) => {
    const entry = _androidSafWaiters.get(reqId);
    if (!entry) return;
    _androidSafWaiters.delete(reqId);
    if (entry.timer) clearTimeout(entry.timer);
    let parsed = { ok: false, error: "bad_response" };
    try { parsed = JSON.parse(String(jsonStr || "{}")); } catch (_) {}
    entry.resolve(parsed);
  };
  function androidSafRequest(methodName, args = [], timeoutMs = 20000) {
    return new Promise((resolve) => {
      const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : (window.MyTradingGearsAndroid || null);
      if (!br || typeof br[methodName] !== "function") {
        resolve({ ok: false, error: "bridge_unavailable" });
        return;
      }
      const reqId = `sf_${Date.now()}_${++_androidSafReqSeq}`;
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            if (_androidSafWaiters.delete(reqId)) resolve({ ok: false, error: "timeout" });
          }, timeoutMs)
        : null;
      _androidSafWaiters.set(reqId, { resolve, timer });
      try {
        br[methodName](reqId, ...args);
      } catch (err) {
        if (_androidSafWaiters.delete(reqId)) {
          if (timer) clearTimeout(timer);
          resolve({ ok: false, error: String(err && err.message || "invoke_failed") });
        }
      }
    });
  }
  function getAndroidLinkedInfoSync() {
    try {
      const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : (window.MyTradingGearsAndroid || null);
      if (!br || typeof br.getLinkedStateFileInfo !== "function") return null;
      const parsed = JSON.parse(String(br.getLinkedStateFileInfo() || "{}"));
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) { return null; }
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
    const imported = extractPersistedStateDict(rawObj);
    const keys = Object.keys(imported);
    if (!keys.length) return 0;
    const skipFileSave = Boolean(opts && opts.skipFileSave);
    const skipServer = Boolean(opts && opts.skipServer);
    const hadSidePanel = Object.prototype.hasOwnProperty.call(imported, "tv.sidePanel");
    const savedSidePanel = hadSidePanel ? imported["tv.sidePanel"] : null;
    const isAnd = typeof isAndroidApp === "function" && isAndroidApp();
    if (Object.prototype.hasOwnProperty.call(imported, "tv.watchlists")) activeWlId = "";
    for (const k of keys) {
      lsSet(k, imported[k], { skipServer: true, skipFileSave: true });
      if (k !== "tv.sidePanel") applyExternalStorageKey(k);
      if (serverSyncEnabled && !skipServer) {
        if (serverPendingMerge) delete serverPendingMerge[k];
        if (serverPendingUnset) delete serverPendingUnset[k];
        (serverPendingPatch ||= {})[k] = imported[k];
        serverDirtyKeys.add(k);
      }
    }
    if (hadSidePanel && !IS_EMBED && !isAnd && sidePanel && savedSidePanel && typeof savedSidePanel === "object") {
      if (savedSidePanel.open) openSidePanel(normalizeSideTab(savedSidePanel.tab), false);
      else closeSidePanel();
    }
    if (typeof syncAndroidNoteAlerts === "function") syncAndroidNoteAlerts();
    if (serverSyncEnabled && !skipServer) flushServerQueue();
    if (!skipFileSave) {
      scheduleLinkedFileSave(true);
      if (typeof scheduleLanSyncSave === "function") scheduleLanSyncSave(true);
    }
    return keys.length;
  }

  function hasActiveLinkedFile() {
    return (linkedFileMode === "android" && hasAndroidSafSync()) || (linkedFileMode === "fsa" && Boolean(linkedFileHandle));
  }

  function scheduleLinkedFileSave(immediate = false) {
    if (serverSyncEnabled || IS_EMBED) return;
    if (!hasActiveLinkedFile()) return;
    if (linkedFileStatus === "prompt" || linkedFileStatus === "err") {
      linkedFileDirtyBeforeReconnect = true;
      return;
    }
    if (linkedFileStatus !== "ok" || linkedFileReadOnly) return;
    linkedFilePending = true;
    clearTimeout(linkedFileTimer);
    const delay = immediate ? 0 : (linkedFileMode === "android" ? 450 : 180);
    linkedFileTimer = setTimeout(() => {
      linkedFileTimer = null;
      flushLinkedFileSave(false);
    }, delay);
  }

  async function readLinkedFileUnified() {
    if (linkedFileMode === "android") {
      return await androidSafRequest("readLinkedStateFile", [], 20000);
    }
    if (linkedFileMode === "fsa" && linkedFileHandle) {
      try {
        const file = await linkedFileHandle.getFile();
        const content = String(await file.text() || "");
        return {
          ok: true,
          name: linkedFileHandle.name || linkedFileName || "user_state.json",
          lastModified: Number(file.lastModified || 0),
          size: Number(file.size || content.length),
          hash: "",
          hasRead: true,
          hasWrite: true,
          content,
        };
      } catch (err) {
        return { ok: false, error: err && err.name === "NotAllowedError" ? "permission_denied" : "read_error" };
      }
    }
    return { ok: false, error: "not_linked" };
  }

  async function writeLinkedFileUnified(text) {
    if (linkedFileMode === "android") {
      return await androidSafRequest("writeLinkedStateFile", [text], 25000);
    }
    if (linkedFileMode === "fsa" && linkedFileHandle) {
      try {
        const writable = await linkedFileHandle.createWritable();
        await writable.write(text);
        await writable.close();
        return { ok: true, name: linkedFileHandle.name || linkedFileName || "user_state.json", hasWrite: true };
      } catch (err) {
        return { ok: false, error: err && err.name === "NotAllowedError" ? "permission_denied" : "write_error" };
      }
    }
    return { ok: false, error: "not_linked" };
  }

  async function syncLinkedFileBidirectional(opts = null) {
    const reason = (opts && opts.reason) || "poll";
    const silent = Boolean(opts && opts.silent);
    const forceWrite = Boolean(opts && opts.forceWrite);
    if (serverSyncEnabled || IS_EMBED || !hasActiveLinkedFile()) return { ok: false, action: "none" };
    if (linkedFileStatus !== "ok" && reason !== "boot" && reason !== "manual") return { ok: false, action: "paused" };
    if (linkedFileInFlight) {
      if (reason === "save" || forceWrite) linkedFilePending = true;
      return { ok: false, action: "busy" };
    }
    linkedFileInFlight = true;
    if (reason === "save" || forceWrite) linkedFilePending = false;
    try {
      const readRes = await readLinkedFileUnified();
      if (!readRes || !readRes.ok) {
        const errCode = (readRes && readRes.error) || "read_error";
        if (errCode === "permission_denied" || errCode === "not_found") {
          linkedFileStatus = errCode === "permission_denied" ? "prompt" : "err";
          if (reason === "save" || forceWrite) linkedFileDirtyBeforeReconnect = true;
          syncServerStatusUi();
        } else if (reason === "manual") {
          linkedFileStatus = "err";
          syncServerStatusUi();
          showToast(`Could not read ${linkedFileName || "synced file"}`, "alert");
        }
        return { ok: false, action: "read_err", error: errCode };
      }

      if (readRes.name) linkedFileName = readRes.name;
      linkedFileReadOnly = linkedFileMode === "android" && readRes.hasWrite === false;
      const rawText = String(readRes.content || "").trim();
      const { payload: localPayload } = buildPersistedStatePayload();
      const localState = localPayload.state;
      const localJson = stableStringify(localState);
      const baseState = loadSyncFileBaseState();
      const baseJson = baseState ? stableStringify(baseState) : linkedFileLastSavedStateJson;
      const prevMeta = loadSyncFileMeta();
      const localUpdatedMs = Number(prevMeta.localEditMs || Date.now());

      if (!rawText) {
        if (reason === "poll" && linkedFileLastSavedStateJson) {
          // Transient empty file during Syncthing/Drive sync — wait for next poll.
          return { ok: true, action: "transient_empty" };
        }
        if (linkedFileReadOnly) {
          linkedFileStatus = "ok";
          syncServerStatusUi();
          return { ok: true, action: "readonly_empty" };
        }
        const writeText = JSON.stringify(localPayload, null, 2) + "\n";
        const wRes = await writeLinkedFileUnified(writeText);
        if (!wRes || !wRes.ok) throw new Error((wRes && wRes.error) || "write_error");
        linkedFileLastSavedStateJson = localJson;
        linkedFileLastHash = String(wRes.hash || "");
        linkedFileLastSyncMs = Date.now();
        linkedFileDirtyBeforeReconnect = false;
        linkedFileStatus = "ok";
        saveSyncFileBaseState(localState, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
        syncServerStatusUi();
        return { ok: true, action: "pushed_init" };
      }

      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch (_) {
        if (reason === "poll") {
          // Ignore partial write while external sync client is writing.
          return { ok: true, action: "transient_partial" };
        }
        if (!silent) showToast(`Synced file ${linkedFileName} is not valid JSON`, "alert");
        return { ok: false, action: "invalid_json" };
      }

      const remoteState = extractPersistedStateDict(parsed);
      const remoteJson = stableStringify(remoteState);
      const remoteKeys = Object.keys(remoteState);
      const remoteUpdatedMs = Number(parsed && parsed.updatedMs) || Number(readRes.lastModified || 0);

      // Fast path: local and remote are already identical
      if (remoteJson === localJson) {
        linkedFileLastSavedStateJson = localJson;
        linkedFileLastHash = String(readRes.hash || "");
        linkedFileLastSyncMs = Date.now();
        linkedFileDirtyBeforeReconnect = false;
        linkedFileStatus = "ok";
        saveSyncFileBaseState(localState, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
        syncServerStatusUi();
        if (reason === "manual" && !silent) showToast(`Already up to date with ${linkedFileName}`);
        return { ok: true, action: "noop" };
      }

      // If remote file has zero persisted keys, seed it with local state
      if (!remoteKeys.length) {
        if (!linkedFileReadOnly) {
          const writeText = JSON.stringify(localPayload, null, 2) + "\n";
          const wRes = await writeLinkedFileUnified(writeText);
          if (!wRes || !wRes.ok) throw new Error((wRes && wRes.error) || "write_error");
          linkedFileLastHash = String(wRes.hash || "");
          linkedFileLastSavedStateJson = localJson;
          linkedFileLastSyncMs = Date.now();
          linkedFileDirtyBeforeReconnect = false;
          linkedFileStatus = "ok";
          saveSyncFileBaseState(localState, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
          syncServerStatusUi();
          return { ok: true, action: "pushed_seed" };
        }
        return { ok: true, action: "readonly_seed_skip" };
      }

      const localUnchanged = Boolean(baseJson && localJson === baseJson);
      const remoteUnchanged = Boolean(baseJson && remoteJson === baseJson);

      if (remoteUnchanged && !linkedFileReadOnly) {
        // Only local changed since last sync -> fast-forward push to synced file
        const writeText = JSON.stringify(localPayload, null, 2) + "\n";
        const wRes = await writeLinkedFileUnified(writeText);
        if (!wRes || !wRes.ok) throw new Error((wRes && wRes.error) || "write_error");
        linkedFileLastSavedStateJson = localJson;
        linkedFileLastHash = String(wRes.hash || "");
        linkedFileLastSyncMs = Date.now();
        linkedFileDirtyBeforeReconnect = false;
        linkedFileStatus = "ok";
        saveSyncFileBaseState(localState, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
        syncServerStatusUi();
        if (reason === "manual" && !silent) showToast(`Saved local changes to ${linkedFileName}`);
        return { ok: true, action: "pushed" };
      }

      if (localUnchanged || !baseState || linkedFileReadOnly) {
        // Remote changed (or first sync with no prior base, or read-only file) -> pull remote cleanly
        applyImportedSettingsObj({ state: remoteState }, { skipFileSave: true, skipServer: true });
        linkedFileLastSavedStateJson = remoteJson;
        linkedFileLastHash = String(readRes.hash || "");
        linkedFileLastSyncMs = Date.now();
        linkedFileDirtyBeforeReconnect = false;
        linkedFileStatus = "ok";
        saveSyncFileBaseState(remoteState, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
        syncServerStatusUi();
        if (!silent) showToast(`Synced updates from ${linkedFileName}`);
        return { ok: true, action: "pulled" };
      }

      // Both local and remote changed offline since last sync -> deterministic 3-way merge!
      const mergedState = mergeSyncedStates(baseState, localState, remoteState, localUpdatedMs, remoteUpdatedMs);
      const mergedJson = stableStringify(mergedState);
      if (mergedJson !== localJson) {
        applyImportedSettingsObj({ state: mergedState }, { skipFileSave: true, skipServer: true });
      }
      if (mergedJson !== remoteJson && !linkedFileReadOnly) {
        const mergedPayload = { version: 1, updatedMs: Date.now(), state: mergedState };
        const wRes = await writeLinkedFileUnified(JSON.stringify(mergedPayload, null, 2) + "\n");
        if (!wRes || !wRes.ok) throw new Error((wRes && wRes.error) || "write_error");
        linkedFileLastHash = String(wRes.hash || "");
      } else {
        linkedFileLastHash = String(readRes.hash || "");
      }
      linkedFileLastSavedStateJson = mergedJson;
      linkedFileLastSyncMs = Date.now();
      linkedFileDirtyBeforeReconnect = false;
      linkedFileStatus = "ok";
      saveSyncFileBaseState(mergedState, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
      syncServerStatusUi();
      if (!silent) showToast(`Merged updates with ${linkedFileName}`);
      return { ok: true, action: "merged" };
    } catch (_) {
      linkedFileDirtyBeforeReconnect = true;
      if (linkedFileStatus !== "err") {
        linkedFileStatus = "err";
        syncServerStatusUi();
      }
      const now = Date.now();
      if (!silent && now - linkedFileWarnedMs > 15000) {
        linkedFileWarnedMs = now;
        showToast(`Could not auto-sync with ${linkedFileName || "file"} \u2014 saved locally`, "alert");
      }
      return { ok: false, action: "error" };
    } finally {
      linkedFileInFlight = false;
      if (linkedFilePending && linkedFileStatus === "ok") {
        flushLinkedFileSave(false);
      }
    }
  }

  async function flushLinkedFileSave(force = false) {
    clearTimeout(linkedFileTimer);
    linkedFileTimer = null;
    if (serverSyncEnabled || IS_EMBED || !hasActiveLinkedFile()) return false;
    if (linkedFileReadOnly) return false;
    if (!force && (linkedFileStatus !== "ok" || !linkedFilePending)) return false;
    try {
      const curMeta = loadSyncFileMeta();
      window.localStorage.setItem(SYNC_FILE_META_KEY, JSON.stringify({ ...curMeta, localEditMs: Date.now() }));
    } catch (_) {}
    // Always run 3-way check before writing so remote Drive/Syncthing updates are merged instead of overwritten.
    const res = await syncLinkedFileBidirectional({ reason: "save", silent: true, forceWrite: force });
    return Boolean(res && res.ok);
  }
  window.__mtgFlushStateFile = () => {
    flushLinkedFileSave(false);
    if (typeof flushLanSyncSave === "function") flushLanSyncSave(false);
  };

  async function pollLinkedFileIfChanged() {
    if (serverSyncEnabled || IS_EMBED || !hasActiveLinkedFile() || linkedFileStatus !== "ok") return;
    if (linkedFileInFlight) return;
    await syncLinkedFileBidirectional({ reason: "poll", silent: false });
  }

  const FSA_PICKER_TYPES = [{ description: "JSON files", accept: { "application/json": [".json"] } }];

  async function linkExistingStateFile() {
    if (serverSyncEnabled || IS_EMBED) return;
    if (hasAndroidSafSync()) {
      const res = await androidSafRequest("pickLinkedStateFile", [], 0);
      if (!res || res.cancelled) return;
      if (!res.ok) {
        if (res.error === "invalid_json") showToast("Selected file is not valid JSON \u2014 not linked", "alert");
        else if (res.error === "permission_denied") showToast("Permission was not granted for that file", "alert");
        else showToast("Could not link synced file", "alert");
        return;
      }
      linkedFileMode = "android";
      linkedFileHandle = null;
      linkedFileName = res.name || "user_state.json";
      linkedFileReadOnly = res.hasWrite === false;
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      const rawText = String(res.content || "").trim();
      let loadedCount = 0;
      if (rawText) {
        try {
          const parsed = JSON.parse(rawText);
          const remoteState = extractPersistedStateDict(parsed);
          loadedCount = applyImportedSettingsObj({ state: remoteState }, { skipFileSave: true, skipServer: true });
          const nextState = buildPersistedStatePayload().payload.state;
          linkedFileLastSavedStateJson = stableStringify(loadedCount > 0 ? remoteState : nextState);
          linkedFileLastHash = String(res.hash || "");
          linkedFileLastSyncMs = Date.now();
          saveSyncFileBaseState(loadedCount > 0 ? remoteState : nextState, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
        } catch (_) {
          showToast("Selected file is not valid JSON \u2014 not linked", "alert");
          return;
        }
      }
      if (loadedCount === 0 && !linkedFileReadOnly) {
        const { payload } = buildPersistedStatePayload();
        const wRes = await writeLinkedFileUnified(JSON.stringify(payload, null, 2) + "\n");
        if (wRes && wRes.ok) {
          linkedFileLastSavedStateJson = stableStringify(payload.state);
          linkedFileLastHash = String(wRes.hash || "");
          linkedFileLastSyncMs = Date.now();
          saveSyncFileBaseState(payload.state, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
        }
      }
      syncServerStatusUi();
      showToast(loadedCount > 0
        ? `Loaded ${loadedCount} setting${loadedCount === 1 ? "" : "s"} & auto-syncing with ${linkedFileName}`
        : `Auto-syncing with ${linkedFileName}`);
      return;
    }
    if (!hasFsaSupport()) return;
    try {
      const picks = await window.showOpenFilePicker({ multiple: false, id: "market-charts-state", types: FSA_PICKER_TYPES });
      const handle = picks && picks[0];
      if (!handle) return;
      const perm = await handle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        showToast("Write permission was not granted for that file", "alert");
        return;
      }
      let remoteState = null;
      let loadedCount = 0;
      try {
        const file = await handle.getFile();
        const rawText = String(await file.text() || "").trim();
        if (rawText) {
          const parsed = JSON.parse(rawText);
          remoteState = extractPersistedStateDict(parsed);
          loadedCount = applyImportedSettingsObj({ state: remoteState }, { skipFileSave: true, skipServer: true });
        }
      } catch (_) {
        showToast("Selected file is not valid JSON \u2014 not linked", "alert");
        return;
      }
      linkedFileMode = "fsa";
      linkedFileHandle = handle;
      linkedFileName = handle.name || "user_state.json";
      linkedFileReadOnly = false;
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      linkedFileLastSyncMs = Date.now();
      await idbSaveFileHandle(handle);
      if (loadedCount > 0 && remoteState) {
        linkedFileLastSavedStateJson = stableStringify(remoteState);
        saveSyncFileBaseState(remoteState, { lastSyncMs: linkedFileLastSyncMs });
      } else {
        linkedFileLastSavedStateJson = "";
        saveSyncFileBaseState(null);
        await flushLinkedFileSave(true);
      }
      syncServerStatusUi();
      showToast(loadedCount === 0
        ? `Auto-syncing with ${linkedFileName}`
        : `Loaded ${loadedCount} setting${loadedCount === 1 ? "" : "s"} & auto-syncing with ${linkedFileName}`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast("Could not link auto-save file", "alert");
    }
  }

  async function linkNewStateFile() {
    if (serverSyncEnabled || IS_EMBED) return;
    if (hasAndroidSafSync()) {
      const { payload } = buildPersistedStatePayload();
      const text = JSON.stringify(payload, null, 2) + "\n";
      const res = await androidSafRequest("createLinkedStateFile", ["user_state.json", text], 0);
      if (!res || res.cancelled) return;
      if (!res.ok) {
        showToast("Could not create synced file", "alert");
        return;
      }
      linkedFileMode = "android";
      linkedFileHandle = null;
      linkedFileName = res.name || "user_state.json";
      linkedFileReadOnly = res.hasWrite === false;
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      linkedFileLastSavedStateJson = stableStringify(payload.state);
      linkedFileLastHash = String(res.hash || "");
      linkedFileLastSyncMs = Date.now();
      saveSyncFileBaseState(payload.state, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
      syncServerStatusUi();
      showToast(`Auto-syncing with ${linkedFileName}`);
      return;
    }
    if (!hasFsaSupport()) return;
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: "user_state.json", id: "market-charts-state", types: FSA_PICKER_TYPES });
      if (!handle) return;
      linkedFileMode = "fsa";
      linkedFileHandle = handle;
      linkedFileName = handle.name || "user_state.json";
      linkedFileReadOnly = false;
      linkedFileStatus = "ok";
      linkedFileDirtyBeforeReconnect = false;
      linkedFileLastSavedStateJson = "";
      const { payload } = buildPersistedStatePayload();
      const wRes = await writeLinkedFileUnified(JSON.stringify(payload, null, 2) + "\n");
      if (!wRes || !wRes.ok) {
        linkedFileMode = "none";
        linkedFileHandle = null;
        linkedFileName = "";
        linkedFileStatus = "none";
        syncServerStatusUi();
        return;
      }
      linkedFileLastSavedStateJson = stableStringify(payload.state);
      linkedFileLastSyncMs = Date.now();
      saveSyncFileBaseState(payload.state, { lastSyncMs: linkedFileLastSyncMs });
      await idbSaveFileHandle(handle);
      syncServerStatusUi();
      showToast(`Auto-syncing with ${linkedFileName}`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast("Could not create auto-save file", "alert");
    }
  }

  async function reconnectLinkedFile() {
    if (serverSyncEnabled || IS_EMBED) return;
    if (linkedFileMode === "android" || hasAndroidSafSync()) {
      await linkExistingStateFile();
      return;
    }
    if (!linkedFileHandle) return;
    try {
      const perm = await linkedFileHandle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        showToast("Write permission was not granted", "alert");
        return;
      }
      linkedFileStatus = "ok";
      await syncLinkedFileBidirectional({ reason: "manual", silent: false });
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
    if (linkedFileMode === "android" && hasAndroidSafSync()) {
      try {
        const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : window.MyTradingGearsAndroid;
        if (br && typeof br.unlinkLinkedStateFile === "function") br.unlinkLinkedStateFile();
      } catch (_) {}
    }
    linkedFileMode = "none";
    linkedFileHandle = null;
    linkedFileName = "";
    linkedFileReadOnly = false;
    linkedFileStatus = "none";
    linkedFilePending = false;
    linkedFileDirtyBeforeReconnect = false;
    linkedFileLastSavedStateJson = "";
    linkedFileLastHash = "";
    linkedFileLastSyncMs = 0;
    saveSyncFileBaseState(null);
    await idbClearFileHandle();
    syncServerStatusUi();
    showToast("Unlinked synced file (saving locally only)");
  }

  async function syncLinkedFileNow() {
    if (serverSyncEnabled) {
      await serverSyncNow();
      return;
    }
    if (!hasActiveLinkedFile()) return;
    if (linkedFileStatus !== "ok") {
      await reconnectLinkedFile();
      return;
    }
    await syncLinkedFileBidirectional({ reason: "manual", silent: false });
  }

  // Desktop server-mode synced file controls (/api/state-file)
  function applyServerRetargetResponse(res, fallbackMsg) {
    if (!res || !res.ok) {
      if (res && !res.cancelled) {
        showToast((res && res.error) || fallbackMsg || "Could not update synced state file", "alert");
      }
      return false;
    }
    if (typeof res.file === "string" && res.file) serverStateFile = res.file;
    if (typeof res.path === "string" && res.path) serverStatePath = res.path;
    if (typeof res.isCustom === "boolean") serverStateIsCustom = res.isCustom;
    const snap = res.snapshot;
    if (snap && typeof snap === "object") {
      if (Number.isFinite(Number(snap.rev))) serverStateRev = Number(snap.rev);
      if (snap.state && typeof snap.state === "object" && Object.keys(snap.state).length) {
        applyImportedSettingsObj({ state: snap.state }, { skipServer: true, skipFileSave: true });
      }
    }
    const editBox = document.getElementById("state-srv-edit");
    if (editBox) editBox.hidden = true;
    serverSyncStatus = "ok";
    syncServerStatusUi();
    if (res.wroteInitial) {
      showToast(`Auto-syncing state to ${serverStateFile}`);
    } else if (Number(res.loadedCount || 0) > 0) {
      showToast(`Loaded ${res.loadedCount} setting${res.loadedCount === 1 ? "" : "s"} & syncing with ${serverStateFile}`);
    } else {
      showToast(`Synced with ${serverStateFile}`);
    }
    return true;
  }

  async function serverPickSyncedFile(action = "pick") {
    if (!serverSyncEnabled || IS_EMBED) return;
    try {
      const resp = await fetch("/api/state-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      if (res && res.supported === false) {
        const editBox = document.getElementById("state-srv-edit");
        const inp = document.getElementById("state-srv-path-in");
        if (editBox) editBox.hidden = false;
        if (inp) { inp.value = serverStatePath || ""; inp.focus(); }
        return;
      }
      applyServerRetargetResponse(res, "Could not select synced file");
    } catch (_) {
      showToast("Could not contact local server", "alert");
    }
  }

  async function serverSetSyncedPath(rawPath, mode = "link") {
    if (!serverSyncEnabled || IS_EMBED) return;
    const p = String(rawPath || "").trim();
    if (!p) { showToast("Please enter a .json file path", "alert"); return; }
    try {
      const resp = await fetch("/api/state-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set", path: p, mode }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      applyServerRetargetResponse(res, "Could not link synced file");
    } catch (_) {
      showToast("Could not contact local server", "alert");
    }
  }

  async function serverResetSyncedFile() {
    if (!serverSyncEnabled || IS_EMBED) return;
    try {
      const resp = await fetch("/api/state-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      applyServerRetargetResponse(res, "Could not reset to default state file");
    } catch (_) {
      showToast("Could not contact local server", "alert");
    }
  }

  async function serverSyncNow() {
    if (!serverSyncEnabled || IS_EMBED) return;
    try {
      if (serverDirtyKeys.size || hasPendingServerWork()) {
        requeueDirtyKeysFromStorage();
        await flushServerQueue();
      }
      const resp = await fetch("/api/state-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_now" }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      if (!res || !res.ok || !res.snapshot) {
        showToast("Could not sync state file", "alert");
        return;
      }
      const snap = res.snapshot;
      if (typeof snap.file === "string" && snap.file) serverStateFile = snap.file;
      if (typeof snap.path === "string" && snap.path) serverStatePath = snap.path;
      if (typeof snap.isCustom === "boolean") serverStateIsCustom = snap.isCustom;
      const changed = Number(snap.rev) !== serverStateRev;
      if (Number.isFinite(Number(snap.rev))) serverStateRev = Number(snap.rev);
      if (changed && snap.exists && snap.state && typeof snap.state === "object") {
        applyImportedSettingsObj({ state: snap.state }, { skipServer: true, skipFileSave: true });
        showToast(`Synced updates from ${serverStateFile}`);
      } else {
        showToast(`Already up to date with ${serverStateFile}`);
      }
      syncServerStatusUi();
    } catch (_) {
      showToast("Could not contact local server", "alert");
    }
  }

  function syncServerFileUi() {
    const sec = document.getElementById("state-srv-sec");
    const pathEl = document.getElementById("state-srv-path");
    const row = document.getElementById("state-srv-row");
    if (!sec || !row) return;
    const show = serverSyncEnabled && !IS_EMBED;
    sec.hidden = !show;
    if (!show) return;
    if (pathEl) {
      const full = serverStatePath || serverStateFile;
      let disp = full;
      if (disp.length > 42) {
        const parts = disp.split(/[\\/]/).filter(Boolean);
        if (parts.length >= 3) disp = "\u2026/" + parts.slice(-3).join("/");
      }
      pathEl.textContent = disp;
      pathEl.title = full;
    }
    row.textContent = "";
    const mk = (id, text, title, onClick, extraCls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "db-btn" + (extraCls ? " " + extraCls : "");
      if (id) b.id = id;
      b.textContent = t(text);
      b.title = t(title);
      b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
      return b;
    };
    row.appendChild(mk("state-srv-pick-btn", "Link File\u2026", "Pick a user_state.json inside your Google Drive or Syncthing folder", () => serverPickSyncedFile("pick")));
    row.appendChild(mk("state-srv-sync-btn", "Sync Now", "Immediately check disk for changes from another device", serverSyncNow));
    const row2 = document.createElement("div");
    row2.className = "wl-pop-io";
    row2.style.paddingTop = "2px";
    row2.appendChild(mk("state-srv-new-btn", "New File\u2026", "Create a new user_state.json in your Google Drive or Syncthing folder", () => serverPickSyncedFile("pick_new")));
    row2.appendChild(mk("state-srv-path-btn", "Path\u2026", "Type or paste a synced user_state.json path", () => {
      const editBox = document.getElementById("state-srv-edit");
      const inp = document.getElementById("state-srv-path-in");
      if (!editBox) return;
      editBox.hidden = !editBox.hidden;
      if (!editBox.hidden && inp) { inp.value = serverStatePath || ""; inp.focus(); inp.select(); }
    }));
    if (serverStateIsCustom) {
      row2.appendChild(mk("state-srv-reset-btn", "Default", "Switch back to the default local user_state.json", serverResetSyncedFile));
    }
    const existingRow2 = document.getElementById("state-srv-row2");
    if (existingRow2) existingRow2.remove();
    row2.id = "state-srv-row2";
    row.insertAdjacentElement("afterend", row2);
  }

  const srvApplyLinkBtn = document.getElementById("state-srv-apply-link");
  const srvApplyNewBtn = document.getElementById("state-srv-apply-new");
  const srvCancelBtn = document.getElementById("state-srv-cancel");
  const srvPathIn = document.getElementById("state-srv-path-in");
  if (srvApplyLinkBtn) srvApplyLinkBtn.addEventListener("click", (e) => { e.stopPropagation(); serverSetSyncedPath(srvPathIn ? srvPathIn.value : "", "link"); });
  if (srvApplyNewBtn) srvApplyNewBtn.addEventListener("click", (e) => { e.stopPropagation(); serverSetSyncedPath(srvPathIn ? srvPathIn.value : "", "new"); });
  if (srvCancelBtn) srvCancelBtn.addEventListener("click", (e) => { e.stopPropagation(); const b = document.getElementById("state-srv-edit"); if (b) b.hidden = true; });
  if (srvPathIn) {
    srvPathIn.addEventListener("click", (e) => e.stopPropagation());
    srvPathIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); serverSetSyncedPath(srvPathIn.value, "link"); }
      else if (e.key === "Escape") { const b = document.getElementById("state-srv-edit"); if (b) b.hidden = true; }
    });
  }

  // --- Option B: Desktop LAN Sync listener UI (/api/lan-sync) & Android 3-way LAN Sync client ---
  let desktopLanTokenVisible = false;
  let desktopLanFetchInFlight = false;

  async function copyTextWithToast(text, okMsg) {
    if (!text) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        showToast(okMsg || "Copied");
        return;
      }
    } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(okMsg || "Copied");
    } catch (_) {
      showToast("Copy failed", "alert");
    }
  }

  async function fetchDesktopLanSyncStatus() {
    if (!serverSyncEnabled || IS_EMBED || desktopLanFetchInFlight) return desktopLanInfo;
    desktopLanFetchInFlight = true;
    try {
      const resp = await fetch("/api/lan-sync", { cache: "no-store" });
      if (resp.ok) {
        desktopLanInfo = await resp.json();
        syncDesktopLanUi();
      }
    } catch (_) {
    } finally {
      desktopLanFetchInFlight = false;
    }
    return desktopLanInfo;
  }

  async function desktopLanSyncAction(action, extra = null) {
    if (!serverSyncEnabled || IS_EMBED) return null;
    try {
      const body = Object.assign({ action }, extra || {});
      const resp = await fetch("/api/lan-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      if (!resp.ok || !res || !res.ok) {
        showToast((res && res.error) || "LAN Sync action failed", "alert");
        return null;
      }
      desktopLanInfo = res;
      syncDesktopLanUi();
      if (action === "enable") showToast(`LAN Sync enabled on port ${res.port}`);
      else if (action === "disable") showToast("LAN Sync disabled");
      else if (action === "rotate_token") showToast("Generated new LAN Sync token \u2014 re-pair Android");
      return res;
    } catch (_) {
      showToast("Could not contact local server", "alert");
      return null;
    }
  }

  function syncDesktopLanUi() {
    const sec = document.getElementById("state-lan-sec");
    const statusRow = document.getElementById("state-lan-status");
    const box = document.getElementById("state-lan-box");
    const row = document.getElementById("state-lan-row");
    if (!sec || !row) return;
    const show = serverSyncEnabled && !IS_EMBED;
    sec.hidden = !show;
    if (!show) return;

    const info = desktopLanInfo;
    const running = Boolean(info && info.running);
    const enabled = Boolean(info && info.enabled);

    if (statusRow) {
      statusRow.className = "wl-pop-sync" + (running ? " ok" : enabled ? " warn" : "");
      const txt = statusRow.querySelector(".wl-pop-sync-txt");
      if (txt) {
        if (running) {
          const syncTime = info.lastClientSyncMs
            ? ` \u00b7 Android ${new Date(info.lastClientSyncMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : "";
          txt.textContent = `LAN Sync: ON (port ${info.port})${syncTime}`;
        } else if (enabled) {
          txt.textContent = "LAN Sync: Starting\u2026";
        } else {
          txt.textContent = "LAN Sync: Off (loopback only)";
        }
      }
    }

    if (box) {
      box.textContent = "";
      box.hidden = !running;
      if (running && info) {
        const addKv = (label, valText, copyVal, copyMsg, extraBtn = null) => {
          const kv = document.createElement("div");
          kv.className = "state-lan-kv";
          const kEl = document.createElement("span");
          kEl.className = "state-lan-k";
          kEl.textContent = label;
          const vEl = document.createElement("span");
          vEl.className = "state-lan-v mono";
          vEl.textContent = valText;
          vEl.title = copyVal || valText;
          kv.append(kEl, vEl);
          if (extraBtn) kv.appendChild(extraBtn);
          if (copyVal) {
            const cb = document.createElement("button");
            cb.type = "button";
            cb.className = "state-lan-copy";
            cb.textContent = t("Copy");
            cb.addEventListener("click", (e) => { e.stopPropagation(); copyTextWithToast(copyVal, copyMsg); });
            kv.appendChild(cb);
          }
          box.appendChild(kv);
        };
        const primUrl = info.primaryUrl || info.adbUrl || "";
        addKv("URL", primUrl, primUrl, "Copied Desktop Sync URL");
        if (Array.isArray(info.urls) && info.urls.length > 1) {
          for (let i = 1; i < Math.min(info.urls.length, 3); i++) {
            addKv(`Alt ${i}`, info.urls[i], info.urls[i], "Copied alternate URL");
          }
        }
        const tok = String(info.token || "");
        const maskedTok = tok.length > 8 ? `${tok.slice(0, 4)}\u2022\u2022\u2022\u2022${tok.slice(-4)}` : "\u2022\u2022\u2022\u2022\u2022\u2022";
        const eyeBtn = document.createElement("button");
        eyeBtn.type = "button";
        eyeBtn.className = "state-lan-copy";
        eyeBtn.textContent = t(desktopLanTokenVisible ? "Hide" : "Show");
        eyeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          desktopLanTokenVisible = !desktopLanTokenVisible;
          syncDesktopLanUi();
        });
        addKv("Token", desktopLanTokenVisible ? tok : maskedTok, tok, "Copied LAN Sync token", eyeBtn);
        const note = document.createElement("div");
        note.className = "state-lan-note";
        note.textContent = "Syncs user_state.json only (no market candle data). Same Wi-Fi, Tailscale, or USB adb reverse.";
        box.appendChild(note);
      }
    }

    row.textContent = "";
    const mk = (id, text, title, onClick, extraCls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "db-btn" + (extraCls ? " " + extraCls : "");
      if (id) b.id = id;
      b.textContent = t(text);
      b.title = t(title);
      b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
      return b;
    };
    const existingLanRow2 = document.getElementById("state-lan-row2");
    if (existingLanRow2) existingLanRow2.remove();
    if (running && info) {
      row.appendChild(mk("state-lan-copy-pair", "Copy Pairing Code", "Copy 1-paste pairing code for Android app", () => copyTextWithToast(info.pairCode || "", "Copied Pairing Code \u2014 paste in Android Menu \u2192 LAN Sync"), "active"));
      const row2 = document.createElement("div");
      row2.id = "state-lan-row2";
      row2.className = "wl-pop-io";
      row2.style.paddingTop = "2px";
      row2.appendChild(mk("state-lan-rotate", "Rotate Token", "Generate a new pairing secret token", () => desktopLanSyncAction("rotate_token")));
      row2.appendChild(mk("state-lan-disable", "Disable", "Stop listening for Android LAN Sync connections", () => desktopLanSyncAction("disable")));
      row.insertAdjacentElement("afterend", row2);
    } else {
      row.appendChild(mk("state-lan-enable", "Enable LAN Sync", "Start token-authenticated sync listener for your Android app (port 8766)", () => desktopLanSyncAction("enable"), "active"));
    }
  }

  // Android LAN Sync async bridge
  let _androidLanReqSeq = 0;
  const _androidLanWaiters = new Map();
  window.__mtgOnAndroidLanSyncResult = (reqId, jsonStr) => {
    const entry = _androidLanWaiters.get(reqId);
    if (!entry) return;
    _androidLanWaiters.delete(reqId);
    if (entry.timer) clearTimeout(entry.timer);
    let parsed = { ok: false, error: "bad_response" };
    try { parsed = JSON.parse(String(jsonStr || "{}")); } catch (_) {}
    entry.resolve(parsed);
  };

  function androidLanRequest(methodName, args = [], timeoutMs = 18000) {
    return new Promise((resolve) => {
      const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : (window.MyTradingGearsAndroid || null);
      if (!br || typeof br[methodName] !== "function") {
        resolve({ ok: false, error: "bridge_unavailable" });
        return;
      }
      const reqId = `ls_${Date.now()}_${++_androidLanReqSeq}`;
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            if (_androidLanWaiters.delete(reqId)) resolve({ ok: false, error: "timeout" });
          }, timeoutMs)
        : null;
      _androidLanWaiters.set(reqId, { resolve, timer });
      try {
        br[methodName](reqId, ...args);
      } catch (err) {
        if (_androidLanWaiters.delete(reqId)) {
          if (timer) clearTimeout(timer);
          resolve({ ok: false, error: String(err && err.message || "invoke_failed") });
        }
      }
    });
  }

  function getAndroidLanConfigSync() {
    try {
      const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : (window.MyTradingGearsAndroid || null);
      if (!br || typeof br.getLanSyncConfig !== "function") return null;
      const parsed = JSON.parse(String(br.getLanSyncConfig() || "{}"));
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) { return null; }
  }

  function parseLanPairCode(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    try {
      if (s.startsWith("mtg-sync://")) {
        const u = new URL(s.replace(/^mtg-sync:\/\//, "https://"));
        const url = (u.searchParams.get("url") || "").trim();
        const token = (u.searchParams.get("token") || "").trim();
        if (url || token) return { url, token };
      }
    } catch (_) {}
    return null;
  }

  function loadLanSyncBaseState() {
    try {
      const raw = window.localStorage.getItem(LAN_SYNC_BASE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch (_) { return null; }
  }
  function saveLanSyncBaseState(stateObj, metaPatch = null) {
    try {
      if (!stateObj) {
        window.localStorage.removeItem(LAN_SYNC_BASE_KEY);
        window.localStorage.removeItem(LAN_SYNC_META_KEY);
        return;
      }
      window.localStorage.setItem(LAN_SYNC_BASE_KEY, stableStringify(stateObj));
      if (metaPatch && typeof metaPatch === "object") {
        const cur = loadLanSyncMeta();
        window.localStorage.setItem(LAN_SYNC_META_KEY, JSON.stringify({ ...cur, ...metaPatch }));
      }
    } catch (_) {}
  }
  function loadLanSyncMeta() {
    try {
      const raw = window.localStorage.getItem(LAN_SYNC_META_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) { return {}; }
  }

  function scheduleLanSyncSave(immediate = false) {
    if (serverSyncEnabled || IS_EMBED || !hasAndroidLanSync() || !lanSyncEnabled) return;
    lanSyncPending = true;
    try {
      const curMeta = loadLanSyncMeta();
      window.localStorage.setItem(LAN_SYNC_META_KEY, JSON.stringify({ ...curMeta, localEditMs: Date.now() }));
    } catch (_) {}
    clearTimeout(lanSyncTimer);
    lanSyncTimer = setTimeout(() => {
      lanSyncTimer = null;
      flushLanSyncSave(false);
    }, immediate ? 0 : 500);
  }

  async function syncLanBidirectional(opts = null) {
    const reason = (opts && opts.reason) || "poll";
    const silent = Boolean(opts && opts.silent);
    if (serverSyncEnabled || IS_EMBED || !hasAndroidLanSync() || !lanSyncEnabled) {
      return { ok: false, action: "disabled" };
    }
    if (lanSyncInFlight) {
      if (reason === "save") lanSyncPending = true;
      return { ok: false, action: "busy" };
    }
    lanSyncInFlight = true;
    if (reason === "save") lanSyncPending = false;
    try {
      const { payload: localPayload } = buildPersistedStatePayload();
      const localState = localPayload.state;
      const localJson = stableStringify(localState);
      const baseState = loadLanSyncBaseState();
      const baseJson = baseState ? stableStringify(baseState) : lanSyncLastSavedStateJson;
      const localHasChanges = !baseJson || localJson !== baseJson;
      const prevMeta = loadLanSyncMeta();
      const localUpdatedMs = Number(prevMeta.localEditMs || Date.now());

      // Use conditional `?since=rev` on idle polls; fetch full remote state when local has edits or on manual/boot.
      const sinceArg = (reason === "poll" && !localHasChanges && lanSyncLastRev >= 0) ? lanSyncLastRev : -1;
      const pullRes = await androidLanRequest("lanSyncPull", [sinceArg], 15000);
      if (!pullRes || !pullRes.ok) {
        const status = Number(pullRes && pullRes.status || 0);
        lanSyncLastError = (pullRes && pullRes.error) || "Desktop unreachable";
        lanSyncStatus = status === 401 ? "auth_err" : status === 0 ? "offline" : "err";
        syncServerStatusUi();
        if (!silent) showToast(lanSyncLastError, "alert");
        return { ok: false, action: "pull_err", error: lanSyncLastError };
      }

      lanSyncLastError = "";
      if (pullRes.notModified) {
        lanSyncStatus = "ok";
        lanSyncLastSyncMs = Date.now();
        syncServerStatusUi();
        if (reason === "manual" && !silent) showToast("Already up to date with Desktop");
        return { ok: true, action: "not_modified" };
      }

      const remoteRev = Number.isFinite(Number(pullRes.rev)) ? Number(pullRes.rev) : lanSyncLastRev;
      const remoteState = extractPersistedStateDict({ state: pullRes.state || {} });
      const remoteJson = stableStringify(remoteState);
      const remoteKeys = Object.keys(remoteState);
      const remoteUpdatedMs = Number(pullRes.updatedMs || 0);

      // Identical state -> update baseline & rev
      if (remoteJson === localJson) {
        lanSyncLastRev = remoteRev;
        lanSyncLastSavedStateJson = localJson;
        lanSyncLastSyncMs = Date.now();
        lanSyncStatus = "ok";
        saveLanSyncBaseState(localState, { lastSyncMs: lanSyncLastSyncMs, rev: lanSyncLastRev });
        syncServerStatusUi();
        if (reason === "manual" && !silent) showToast("Already up to date with Desktop");
        return { ok: true, action: "noop" };
      }

      // Desktop has no state yet -> seed Desktop with Android's local state
      if (!remoteKeys.length) {
        const pushRes = await androidLanRequest("lanSyncPush", [JSON.stringify({ replace: localState })], 18000);
        if (!pushRes || !pushRes.ok) {
          lanSyncLastError = (pushRes && pushRes.error) || "Push failed";
          lanSyncStatus = Number(pushRes && pushRes.status) === 401 ? "auth_err" : "offline";
          syncServerStatusUi();
          if (!silent) showToast(lanSyncLastError, "alert");
          return { ok: false, action: "push_err" };
        }
        lanSyncLastRev = Number.isFinite(Number(pushRes.rev)) ? Number(pushRes.rev) : remoteRev;
        lanSyncLastSavedStateJson = localJson;
        lanSyncLastSyncMs = Date.now();
        lanSyncStatus = "ok";
        saveLanSyncBaseState(localState, { lastSyncMs: lanSyncLastSyncMs, rev: lanSyncLastRev });
        syncServerStatusUi();
        if (!silent) showToast("Synced local data to Desktop");
        return { ok: true, action: "pushed_seed" };
      }

      const localUnchanged = Boolean(baseJson && localJson === baseJson);
      const remoteUnchanged = Boolean(baseJson && remoteJson === baseJson);

      if (remoteUnchanged) {
        // Only Android changed since last sync -> push to Desktop
        const pushRes = await androidLanRequest("lanSyncPush", [JSON.stringify({ replace: localState })], 18000);
        if (!pushRes || !pushRes.ok) {
          lanSyncLastError = (pushRes && pushRes.error) || "Push failed";
          lanSyncStatus = Number(pushRes && pushRes.status) === 401 ? "auth_err" : "offline";
          syncServerStatusUi();
          if (!silent) showToast(lanSyncLastError, "alert");
          return { ok: false, action: "push_err" };
        }
        lanSyncLastRev = Number.isFinite(Number(pushRes.rev)) ? Number(pushRes.rev) : remoteRev;
        lanSyncLastSavedStateJson = localJson;
        lanSyncLastSyncMs = Date.now();
        lanSyncStatus = "ok";
        saveLanSyncBaseState(localState, { lastSyncMs: lanSyncLastSyncMs, rev: lanSyncLastRev });
        syncServerStatusUi();
        if (reason === "manual" && !silent) showToast("Saved local changes to Desktop");
        return { ok: true, action: "pushed" };
      }

      if (localUnchanged || !baseState) {
        // Desktop changed (or first sync after pairing) -> pull cleanly into Android
        applyImportedSettingsObj({ state: remoteState }, { skipFileSave: true, skipServer: true });
        lanSyncLastRev = remoteRev;
        lanSyncLastSavedStateJson = remoteJson;
        lanSyncLastSyncMs = Date.now();
        lanSyncStatus = "ok";
        saveLanSyncBaseState(remoteState, { lastSyncMs: lanSyncLastSyncMs, rev: lanSyncLastRev });
        syncServerStatusUi();
        if (!silent) showToast("Synced updates from Desktop");
        return { ok: true, action: "pulled" };
      }

      // Both Desktop and Android changed offline -> deterministic 3-way merge!
      const mergedState = mergeSyncedStates(baseState, localState, remoteState, localUpdatedMs, remoteUpdatedMs);
      const mergedJson = stableStringify(mergedState);
      if (mergedJson !== localJson) {
        applyImportedSettingsObj({ state: mergedState }, { skipFileSave: true, skipServer: true });
      }
      let nextRev = remoteRev;
      if (mergedJson !== remoteJson) {
        const pushRes = await androidLanRequest("lanSyncPush", [JSON.stringify({ replace: mergedState })], 18000);
        if (!pushRes || !pushRes.ok) {
          lanSyncLastError = (pushRes && pushRes.error) || "Push merged state failed";
          lanSyncStatus = Number(pushRes && pushRes.status) === 401 ? "auth_err" : "offline";
          syncServerStatusUi();
          if (!silent) showToast(lanSyncLastError, "alert");
          return { ok: false, action: "push_merge_err" };
        }
        if (Number.isFinite(Number(pushRes.rev))) nextRev = Number(pushRes.rev);
      }
      lanSyncLastRev = nextRev;
      lanSyncLastSavedStateJson = mergedJson;
      lanSyncLastSyncMs = Date.now();
      lanSyncStatus = "ok";
      saveLanSyncBaseState(mergedState, { lastSyncMs: lanSyncLastSyncMs, rev: lanSyncLastRev });
      syncServerStatusUi();
      if (!silent) showToast("Merged updates with Desktop");
      return { ok: true, action: "merged" };
    } finally {
      lanSyncInFlight = false;
      if (lanSyncPending && lanSyncEnabled && lanSyncStatus === "ok") {
        flushLanSyncSave(false);
      }
    }
  }

  async function flushLanSyncSave(force = false) {
    clearTimeout(lanSyncTimer);
    lanSyncTimer = null;
    if (serverSyncEnabled || IS_EMBED || !hasAndroidLanSync() || !lanSyncEnabled) return false;
    if (!force && !lanSyncPending) return false;
    const res = await syncLanBidirectional({ reason: "save", silent: true });
    return Boolean(res && res.ok);
  }

  async function pollLanSyncIfChanged() {
    if (serverSyncEnabled || IS_EMBED || !hasAndroidLanSync() || !lanSyncEnabled || lanSyncInFlight) return;
    await syncLanBidirectional({ reason: "poll", silent: true });
  }

  async function connectAndroidLanSync(rawUrl, rawToken) {
    if (!hasAndroidLanSync()) return { ok: false, error: "Only available in Android app" };
    const u = String(rawUrl || "").trim();
    const tok = String(rawToken || "").trim();
    if (!u || !tok) return { ok: false, error: "Enter both Desktop Sync URL and Pairing Token" };
    const pingRes = await androidLanRequest("lanSyncPing", [u, tok], 10000);
    if (!pingRes || !pingRes.ok) {
      lanSyncLastError = (pingRes && pingRes.error) || "Could not connect to Desktop";
      return { ok: false, error: lanSyncLastError };
    }
    const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : window.MyTradingGearsAndroid;
    let saved = { ok: false, error: "save_failed" };
    try { saved = JSON.parse(String(br.saveLanSyncConfig(true, u, tok) || "{}")); } catch (_) {}
    if (!saved || !saved.ok) {
      lanSyncLastError = (saved && saved.error) || "Could not save LAN Sync settings";
      return { ok: false, error: lanSyncLastError };
    }
    const changedHost = lanSyncUrl && lanSyncUrl !== saved.url;
    lanSyncEnabled = true;
    lanSyncUrl = saved.url || u;
    lanSyncToken = tok;
    lanSyncLastError = "";
    lanSyncLastRev = -1;
    if (changedHost) saveLanSyncBaseState(null);
    lanSyncStatus = "ok";
    syncServerStatusUi();
    const syncRes = await syncLanBidirectional({ reason: "manual", silent: false });
    return { ok: Boolean(syncRes && syncRes.ok), error: lanSyncLastError, action: syncRes && syncRes.action };
  }

  function disconnectAndroidLanSync() {
    clearTimeout(lanSyncTimer);
    lanSyncTimer = null;
    if (hasAndroidLanSync()) {
      try {
        const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : window.MyTradingGearsAndroid;
        if (br && typeof br.clearLanSyncConfig === "function") br.clearLanSyncConfig();
      } catch (_) {}
    }
    lanSyncEnabled = false;
    lanSyncUrl = "";
    lanSyncToken = "";
    lanSyncStatus = "none";
    lanSyncLastRev = -1;
    lanSyncLastSyncMs = 0;
    lanSyncLastError = "";
    lanSyncPending = false;
    lanSyncLastSavedStateJson = "";
    saveLanSyncBaseState(null);
    syncServerStatusUi();
    showToast("Disconnected Desktop LAN Sync");
  }

  async function initLanSyncOnBoot() {
    if (IS_EMBED) return;
    if (serverSyncEnabled) {
      await fetchDesktopLanSyncStatus();
      return;
    }
    if (!hasAndroidLanSync()) return;
    const cfg = getAndroidLanConfigSync();
    if (!cfg || !cfg.enabled) return;
    lanSyncEnabled = true;
    lanSyncUrl = String(cfg.url || "");
    lanSyncToken = String(cfg.token || "");
    lanSyncLastSyncMs = Number(cfg.lastSyncMs || 0);
    lanSyncLastRev = Number.isFinite(Number(cfg.lastRev)) ? Number(cfg.lastRev) : -1;
    lanSyncStatus = "ok";
    syncServerStatusUi();
    await syncLanBidirectional({ reason: "boot", silent: true });
  }

  _onScheduleLanSyncSave = scheduleLanSyncSave;

  function syncFsaUi() {
    syncServerFileUi();
    syncDesktopLanUi();
    if (typeof refreshAndroidSyncFileUi === "function") refreshAndroidSyncFileUi();
    const sec = document.getElementById("state-fsa-sec");
    const row = document.getElementById("state-fsa-row");
    if (!row) return;
    row.textContent = "";
    const show = !serverSyncEnabled && !IS_EMBED && hasLinkedFileSupport();
    if (sec) sec.hidden = !show;
    if (!show) return;
    const mk = (id, text, title, onClick, extraCls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "db-btn" + (extraCls ? " " + extraCls : "");
      if (id) b.id = id;
      b.textContent = t(text);
      b.title = t(title);
      b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
      return b;
    };
    if (linkedFileStatus === "ok") {
      row.appendChild(mk("state-fsa-sync-btn", "Sync Now", "Immediately check and sync with the linked file", syncLinkedFileNow));
      row.appendChild(mk("state-fsa-open-btn", "Change file\u2026", "Switch to a different user_state.json file", linkExistingStateFile));
      row.appendChild(mk("state-fsa-unlink-btn", "Unlink", "Stop auto-syncing to this file", unlinkStateFile));
    } else if (hasActiveLinkedFile() && (linkedFileStatus === "prompt" || linkedFileStatus === "err")) {
      row.appendChild(mk("state-fsa-reconn-btn", "Reconnect", `Resume auto-syncing to ${linkedFileName || "user_state.json"}`, reconnectLinkedFile, "active"));
      row.appendChild(mk("state-fsa-unlink-btn", "Unlink", "Stop linking this file", unlinkStateFile));
    } else {
      row.appendChild(mk("state-fsa-open-btn", "Link file\u2026", "Open an existing user_state.json and auto-sync all watchlists, notes, drawings & settings", linkExistingStateFile));
      row.appendChild(mk("state-fsa-new-btn", "New file\u2026", "Create a new user_state.json to auto-sync all watchlists, notes, drawings & settings", linkNewStateFile));
    }
  }
  _onScheduleLinkedFileSave = scheduleLinkedFileSave;
  _onSyncFsaUi = syncFsaUi;

  async function initLinkedFileOnBoot() {
    if (serverSyncEnabled || IS_EMBED) {
      syncServerStatusUi();
      return;
    }
    if (hasAndroidSafSync()) {
      const info = getAndroidLinkedInfoSync();
      if (info && info.linked) {
        linkedFileMode = "android";
        linkedFileHandle = null;
        linkedFileName = info.name || "user_state.json";
        linkedFileReadOnly = info.hasWrite === false;
        if (info.hasRead) {
          linkedFileStatus = "ok";
          syncServerStatusUi();
          await syncLinkedFileBidirectional({ reason: "boot", silent: true });
        } else {
          linkedFileStatus = "prompt";
          syncServerStatusUi();
        }
        return;
      }
      syncServerStatusUi();
      return;
    }
    if (!hasFsaSupport()) {
      syncServerStatusUi();
      return;
    }
    const handle = await idbLoadFileHandle();
    if (!handle || typeof handle.queryPermission !== "function") {
      syncServerStatusUi();
      return;
    }
    linkedFileMode = "fsa";
    linkedFileHandle = handle;
    linkedFileName = handle.name || "user_state.json";
    linkedFileReadOnly = false;
    try {
      const perm = await handle.queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        linkedFileStatus = "ok";
        await syncLinkedFileBidirectional({ reason: "boot", silent: true });
      } else {
        linkedFileStatus = "prompt";
      }
    } catch (_) {
      linkedFileStatus = "prompt";
    }
    syncServerStatusUi();
  }

  // Lightweight background poll (every 15s while visible) so updates synced via Drive / Syncthing / LAN apply automatically.
  if (!IS_EMBED) {
    setInterval(() => {
      if (document.hidden) return;
      if (serverSyncEnabled) pollServerStateIfChanged();
      else {
        if (linkedFileStatus === "ok") pollLinkedFileIfChanged();
        if (lanSyncEnabled) pollLanSyncIfChanged();
      }
    }, 15000);
  }
  window.__mtgLinkedFileState = () => ({
    serverSyncEnabled,
    serverStateFile,
    serverStatePath,
    serverStateIsCustom,
    linkedFileMode,
    linkedFileName,
    linkedFileStatus,
    linkedFileReadOnly,
    linkedFileLastSyncMs,
  });
  window.__mtgLanSyncState = () => ({
    desktopLanInfo,
    lanSyncEnabled,
    lanSyncUrl,
    lanSyncStatus,
    lanSyncLastRev,
    lanSyncLastSyncMs,
    lanSyncLastError,
  });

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
