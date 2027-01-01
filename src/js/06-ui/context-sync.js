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
        const d = { id: newDrawId(), type: "hline", p1: { ts: idxToTs(Math.max(0, hoverIdx || 0)), price: p }, tfs: defaultDrawingTfsFor(timeframe), color: drawColor, width: drawWidth, style: drawStyle };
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
        if (typeof isPatternType === "function" && isPatternType(hitDraw.type)) {
          addItem(hitDraw.showTarget === false ? "Show target level" : "Hide target level", () => {
            selectedDrawId = hitDraw.id;
            togglePatternTarget(hitDraw);
          });
          if (hitDraw.type === "stri") {
            addItem("Flip target direction", () => {
              selectedDrawId = hitDraw.id;
              flipPatternDirection(hitDraw);
            });
          }
        }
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
    if (typeof cancelActiveChartDrag === "function") cancelActiveChartDrag(false);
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
    "tv.wlFontSize", "tv.wlDetails", "tv.showAlerts", "tv.adjDiv", "tv.noteList", "tv.fixAnomalies", "tv.tradeHistory", "tv.lang", "tv.theme", "tv.toolbarOrder",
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
        chartType = normalizeChartType(lsGet("tv.chartType", "hollow"));
        syncChartTypeUi();
        scheduleDraw(true);
        if (typeof syncAndroidChartBar === "function") syncAndroidChartBar();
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
      case "tv.toolbarOrder":
        if (typeof reloadToolbarOrderFromStorage === "function") reloadToolbarOrderFromStorage();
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
        nlSortDir = (saved && saved.sortVer === 2 && (saved.sort === "alert" || saved.sort === "desc" || saved.sort === "asc"))
          ? saved.sort
          : "alert";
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
          if (typeof syncAndroidChartBar === "function") syncAndroidChartBar();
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
            } else {
              window.localStorage.removeItem(k);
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
  const BUILTIN_WL_SEED_IDS = typeof BUILTIN_WATCHLIST_IDS !== "undefined" && Array.isArray(BUILTIN_WATCHLIST_IDS)
    ? BUILTIN_WATCHLIST_IDS
    : ["wl_crypto", "wl_stock_indices", "wl_commodities"];

  function normalizeWlSeeded(val) {
    if (val === true) return BUILTIN_WL_SEED_IDS.slice();
    if (!Array.isArray(val)) return [];
    const out = [];
    for (let i = 0; i < val.length; i++) {
      const x = val[i];
      if (typeof x === "string" && x && !out.includes(x)) out.push(x);
    }
    return out;
  }

  function normalizeWatchlistsForCmp(wl) {
    if (!wl || typeof wl !== "object" || !Array.isArray(wl.lists)) return null;
    const lists = [];
    for (let i = 0; i < wl.lists.length; i++) {
      const item = wl.lists[i];
      if (!item || typeof item !== "object" || !item.id) continue;
      lists.push({
        id: String(item.id),
        name: String(item.name || ""),
        items: Array.isArray(item.items) ? item.items.filter((s) => typeof s === "string" && s) : [],
      });
    }
    return {
      activeId: String(wl.activeId || (lists[0] ? lists[0].id : "")),
      lists,
    };
  }

  function buildFactoryDefaultState() {
    const defWl = typeof buildFactoryDefaultWatchlistsState === "function"
      ? buildFactoryDefaultWatchlistsState()
      : null;
    const defOrder = typeof DEFAULT_CTRL_ORDER !== "undefined" && Array.isArray(DEFAULT_CTRL_ORDER)
      ? DEFAULT_CTRL_ORDER.slice()
      : [];
    const out = {
      "tv.drawings": {},
      "tv.alerts": [],
      "tv.alertMuted": false,
      "tv.maPeriods": {},
      "tv.showMa": true,
      "tv.maEnabled": [true, true, true, true, true],
      "tv.showMacd": true,
      "tv.ind": { ...DEFAULT_IND },
      "tv.chartType": "hollow",
      "tv.proj": {},
      "tv.paneFracs": { ...DEFAULT_PANE_FRACS },
      "tv.paneMin": { ...DEFAULT_PANE_MIN },
      "tv.drawPrefs": {
        color: "#0284c7",
        width: 1.5,
        style: "solid",
        fontSize: 13,
        magnet: false,
        magnetStrength: "strong",
        locked: false,
        hidden: false,
      },
      "tv.scaleMode": "log",
      "tv.signalMode": "off",
      "tv.wlFontSize": typeof WL_FONT_DEFAULT === "number" ? WL_FONT_DEFAULT : 12,
      "tv.wlDetails": true,
      "tv.showAlerts": false,
      "tv.sidePanel": { open: false, tab: "wl" },
      "tv.splitPanes": [],
      "tv.adjDiv": true,
      "tv.noteList": { sym: "", tf: "", sort: "alert", sortVer: 2 },
      "tv.fixAnomalies": true,
      "tv.tradeHistory": { trades: [], meta: null },
      "tv.lang": "en",
      "tv.theme": "system",
      "tv.toolbarOrder": defOrder,
    };
    if (defWl) out["tv.watchlists"] = defWl;
    return out;
  }

  function isKeyAtFactoryDefault(key, val, defaults = null) {
    const defs = defaults || buildFactoryDefaultState();
    if (key === "tv.drawings") {
      if (!val || typeof val !== "object" || Array.isArray(val)) return true;
      for (const arr of Object.values(val)) {
        if (Array.isArray(arr) && arr.length > 0) return false;
      }
      return true;
    }
    if (key === "tv.alerts") return !(Array.isArray(val) && val.length > 0);
    if (key === "tv.tradeHistory") return !(val && typeof val === "object" && Array.isArray(val.trades) && val.trades.length > 0);
    if (key === "tv.maPeriods" || key === "tv.proj") {
      return !(val && typeof val === "object" && !Array.isArray(val) && Object.keys(val).length > 0);
    }
    if (key === "tv.splitPanes") return !(Array.isArray(val) && val.length > 0);
    if (key === "tv.watchlists") {
      if (!defs || !defs["tv.watchlists"]) return false;
      return stableStringify(normalizeWatchlistsForCmp(val)) === stableStringify(normalizeWatchlistsForCmp(defs["tv.watchlists"]));
    }
    if (defs && Object.prototype.hasOwnProperty.call(defs, key)) {
      return stableStringify(val) === stableStringify(defs[key]);
    }
    return false;
  }

  function getCustomLocalKeys(stateObj, defaults = null) {
    if (!stateObj || typeof stateObj !== "object") return [];
    const defs = defaults || buildFactoryDefaultState();
    const out = [];
    for (const [k, v] of Object.entries(stateObj)) {
      if (!SERVER_PERSISTED_KEYS.has(k)) continue;
      // Transient sidebar open/close is device-local UI state, not custom user data.
      if (k === "tv.sidePanel") continue;
      if (!isKeyAtFactoryDefault(k, v, defs)) out.push(k);
    }
    return out;
  }

  function isLocalStatePristine(stateObj, defaults = null) {
    return getCustomLocalKeys(stateObj, defaults).length === 0;
  }

  function summarizeStateBrief(stateObj, defaults = null) {
    const st = stateObj && typeof stateObj === "object" ? stateObj : {};
    const wl = st["tv.watchlists"];
    const wlLists = wl && Array.isArray(wl.lists) ? wl.lists : [];
    let wlSyms = 0;
    for (const l of wlLists) if (l && Array.isArray(l.items)) wlSyms += l.items.length;
    const dr = st["tv.drawings"];
    let drawCnt = 0;
    if (dr && typeof dr === "object") {
      for (const arr of Object.values(dr)) if (Array.isArray(arr)) drawCnt += arr.length;
    }
    const alCnt = Array.isArray(st["tv.alerts"]) ? st["tv.alerts"].length : 0;
    const th = st["tv.tradeHistory"];
    const trCnt = th && Array.isArray(th.trades) ? th.trades.length : 0;
    return {
      watchlists: wlLists.length,
      symbols: wlSyms,
      drawings: drawCnt,
      alerts: alCnt,
      trades: trCnt,
      customKeys: getCustomLocalKeys(st, defaults),
    };
  }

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

  function mergeWatchlistItems3Way(bItems, lItems, rItems, preferRemote = false) {
    const bArr = Array.isArray(bItems) ? bItems : [];
    const lArr = Array.isArray(lItems) ? lItems : [];
    const rArr = Array.isArray(rItems) ? rItems : [];
    const bSet = new Set(bArr);
    const lSet = new Set(lArr);
    const rSet = new Set(rArr);

    const bCommon = bArr.filter((s) => lSet.has(s) && rSet.has(s));
    const lCommon = lArr.filter((s) => bSet.has(s) && rSet.has(s));
    const rCommon = rArr.filter((s) => bSet.has(s) && lSet.has(s));
    const lReordered = lCommon.length === bCommon.length && lCommon.some((s, i) => s !== bCommon[i]);
    const rReordered = rCommon.length === bCommon.length && rCommon.some((s, i) => s !== bCommon[i]);

    const useRemoteOrder = (rReordered && !lReordered)
      ? true
      : (lReordered && !rReordered)
        ? false
        : Boolean(preferRemote);
    const primaryArr = useRemoteOrder ? rArr : lArr;
    const secondaryArr = useRemoteOrder ? lArr : rArr;
    const primarySet = useRemoteOrder ? rSet : lSet;
    const secondarySet = useRemoteOrder ? lSet : rSet;

    const out = [];
    const seen = new Set();
    // Preserve primary order, dropping items explicitly removed by secondary (present in base, absent in secondary)
    for (const sym of primaryArr) {
      if (seen.has(sym)) continue;
      if (bSet.has(sym) && !secondarySet.has(sym)) continue;
      seen.add(sym);
      out.push(sym);
    }
    // Append newly added secondary items (not in base and not already present in primary)
    for (const sym of secondaryArr) {
      if (seen.has(sym)) continue;
      if (!bSet.has(sym) && !primarySet.has(sym)) {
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

    const bIds = bLists.filter((x) => x && x.id).map((x) => x.id);
    const lIds = lLists.filter((x) => x && x.id).map((x) => x.id);
    const rIds = rLists.filter((x) => x && x.id).map((x) => x.id);
    const bIdSet = new Set(bIds), lIdSet = new Set(lIds), rIdSet = new Set(rIds);
    const bCommon = bIds.filter((i) => lIdSet.has(i) && rIdSet.has(i));
    const lCommon = lIds.filter((i) => bIdSet.has(i) && rIdSet.has(i));
    const rCommon = rIds.filter((i) => bIdSet.has(i) && lIdSet.has(i));
    const lReord = lCommon.length === bCommon.length && lCommon.some((id, i) => id !== bCommon[i]);
    const rReord = rCommon.length === bCommon.length && rCommon.some((id, i) => id !== bCommon[i]);
    const useRemoteListOrder = (rReord && !lReord) ? true : (lReord && !rReord) ? false : Boolean(preferRemote);

    const order = [];
    const seen = new Set();
    const addOrd = (id) => { if (id && !seen.has(id)) { seen.add(id); order.push(id); } };
    const firstSrc = useRemoteListOrder ? rLists : lLists;
    const secondSrc = useRemoteListOrder ? lLists : rLists;
    for (const x of firstSrc) if (x && x.id) addOrd(x.id);
    for (const x of secondSrc) if (x && x.id) addOrd(x.id);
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
        const items = mergeWatchlistItems3Way(b && b.items, l.items, r.items, preferRemote);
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
    const mergedSeeded = Array.from(new Set([
      ...normalizeWlSeeded(baseWl && baseWl.seeded),
      ...normalizeWlSeeded(localWl && localWl.seeded),
      ...normalizeWlSeeded(remoteWl && remoteWl.seeded),
    ]));
    return {
      ...basePref,
      activeId,
      lists: mergedLists,
      seeded: mergedSeeded,
    };
  }

  function mergeSyncedStates(baseState, localState, remoteState, localMs = 0, remoteMs = 0, opts = null) {
    const defaultBase = opts && opts.defaultBase && typeof opts.defaultBase === "object" ? opts.defaultBase : null;
    const useDefaultBase = !baseState && Boolean(defaultBase);
    const base = baseState && typeof baseState === "object" ? baseState : (useDefaultBase ? defaultBase : {});
    const local = localState && typeof localState === "object" ? localState : {};
    const remote = remoteState && typeof remoteState === "object" ? remoteState : {};
    const preferRemote = (opts && opts.forcePreferRemote) ? true : (Number(remoteMs || 0) > Number(localMs || 0));
    const merged = {};
    for (const k of SERVER_PERSISTED_KEYS) {
      const hasB = Object.prototype.hasOwnProperty.call(base, k);
      const hasL = Object.prototype.hasOwnProperty.call(local, k);
      const hasR = Object.prototype.hasOwnProperty.call(remote, k);
      if (!hasL && !hasR) continue;
      const lEqR = hasL === hasR && (!hasL || stableStringify(local[k]) === stableStringify(remote[k]));
      if (lEqR) { if (hasL) merged[k] = local[k]; continue; }
      const lEqB = useDefaultBase
        ? (!hasL || isKeyAtFactoryDefault(k, local[k], base))
        : (hasL === hasB && (!hasL || stableStringify(local[k]) === stableStringify(base[k])));
      const rEqB = useDefaultBase
        ? (!hasR || isKeyAtFactoryDefault(k, remote[k], base))
        : (hasR === hasB && (!hasR || stableStringify(remote[k]) === stableStringify(base[k])));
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
    if (merged["tv.watchlists"] && typeof merged["tv.watchlists"] === "object" && merged["tv.watchlists"].seeded === true) {
      merged["tv.watchlists"] = { ...merged["tv.watchlists"], seeded: normalizeWlSeeded(true) };
    }
    return merged;
  }
  window.__mtgMergeSyncedStates = mergeSyncedStates;
  window.__mtgFactoryDefaultState = buildFactoryDefaultState;
  window.__mtgIsLocalPristine = () => isLocalStatePristine(buildPersistedStatePayload({ includeDefaults: false }).payload.state);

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

  function buildPersistedStatePayload(opts = null) {
    const includeDefaults = !(opts && opts.includeDefaults === false);
    const state = {};
    let count = 0;
    for (const k of SERVER_PERSISTED_KEYS) {
      const raw = readLsRaw(k);
      if (raw !== null) {
        try { state[k] = JSON.parse(raw); count++; } catch (_) {}
      }
    }
    if (includeDefaults && !Object.prototype.hasOwnProperty.call(state, "tv.watchlists") && Array.isArray(watchlists) && watchlists.length) {
      state["tv.watchlists"] = { activeId: activeWlId, lists: watchlists, seeded: wlSeeded };
      count++;
    }
    return { payload: { version: 1, updatedMs: Date.now(), state }, count };
  }

  function exportSettingsJson() {
    const { payload, count } = buildPersistedStatePayload({ includeDefaults: true });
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
    const replaceAll = Boolean(opts && opts.replaceAll);
    if (!keys.length && !replaceAll) return 0;
    const skipFileSave = Boolean(opts && opts.skipFileSave);
    const skipServer = Boolean(opts && opts.skipServer);
    const hadSidePanel = Object.prototype.hasOwnProperty.call(imported, "tv.sidePanel");
    const savedSidePanel = hadSidePanel ? imported["tv.sidePanel"] : null;
    const isAnd = typeof isAndroidApp === "function" && isAndroidApp();
    if (Object.prototype.hasOwnProperty.call(imported, "tv.watchlists") || replaceAll) activeWlId = "";
    if (replaceAll) {
      // Remove stale local keys absent from the authoritative snapshot so they never leak back on next sync.
      for (const k of SERVER_PERSISTED_KEYS) {
        if (Object.prototype.hasOwnProperty.call(imported, k)) continue;
        const hadLocal = readLsRaw(k) !== null;
        try {
          window.localStorage.removeItem(k);
          lastSeenLsRaw.set(k, null);
        } catch (_) {}
        if (hadLocal && k !== "tv.sidePanel" && k !== "tv.splitPanes") {
          applyExternalStorageKey(k);
        }
      }
    }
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
      if (typeof scheduleGhSyncSave === "function") scheduleGhSyncSave(true);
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
      const { payload: localPayload } = buildPersistedStatePayload({ includeDefaults: false });
      const localState = localPayload.state;
      const localJson = stableStringify(localState);
      const baseState = loadSyncFileBaseState();
      const baseJson = baseState ? stableStringify(baseState) : linkedFileLastSavedStateJson;
      const prevMeta = loadSyncFileMeta();
      const localUpdatedMs = Number(prevMeta.localEditMs || 0);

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
        const { payload: seedPayload } = buildPersistedStatePayload({ includeDefaults: true });
        const writeText = JSON.stringify(seedPayload, null, 2) + "\n";
        const wRes = await writeLinkedFileUnified(writeText);
        if (!wRes || !wRes.ok) throw new Error((wRes && wRes.error) || "write_error");
        linkedFileLastSavedStateJson = stableStringify(seedPayload.state);
        linkedFileLastHash = String(wRes.hash || "");
        linkedFileLastSyncMs = Date.now();
        linkedFileDirtyBeforeReconnect = false;
        linkedFileStatus = "ok";
        saveSyncFileBaseState(seedPayload.state, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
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
          const { payload: seedPayload } = buildPersistedStatePayload({ includeDefaults: true });
          const writeText = JSON.stringify(seedPayload, null, 2) + "\n";
          const wRes = await writeLinkedFileUnified(writeText);
          if (!wRes || !wRes.ok) throw new Error((wRes && wRes.error) || "write_error");
          linkedFileLastHash = String(wRes.hash || "");
          linkedFileLastSavedStateJson = stableStringify(seedPayload.state);
          linkedFileLastSyncMs = Date.now();
          linkedFileDirtyBeforeReconnect = false;
          linkedFileStatus = "ok";
          saveSyncFileBaseState(seedPayload.state, { lastSyncMs: linkedFileLastSyncMs, hash: linkedFileLastHash });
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
        applyImportedSettingsObj({ state: remoteState }, { skipFileSave: true, skipServer: true, replaceAll: true });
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
        applyImportedSettingsObj({ state: mergedState }, { skipFileSave: true, skipServer: true, replaceAll: true });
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
    if (typeof flushGhSyncSave === "function") flushGhSyncSave(false);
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
      const { payload: localPayload } = buildPersistedStatePayload({ includeDefaults: false });
      const localState = localPayload.state;
      const localJson = stableStringify(localState);
      const baseState = loadLanSyncBaseState();
      const baseJson = baseState ? stableStringify(baseState) : lanSyncLastSavedStateJson;
      const localHasChanges = !baseJson || localJson !== baseJson;
      const prevMeta = loadLanSyncMeta();
      const localUpdatedMs = Number(prevMeta.localEditMs || 0);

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
        const { payload: seedPayload } = buildPersistedStatePayload({ includeDefaults: true });
        const pushRes = await androidLanRequest("lanSyncPush", [JSON.stringify({ replace: seedPayload.state })], 18000);
        if (!pushRes || !pushRes.ok) {
          lanSyncLastError = (pushRes && pushRes.error) || "Push failed";
          lanSyncStatus = Number(pushRes && pushRes.status) === 401 ? "auth_err" : "offline";
          syncServerStatusUi();
          if (!silent) showToast(lanSyncLastError, "alert");
          return { ok: false, action: "push_err" };
        }
        lanSyncLastRev = Number.isFinite(Number(pushRes.rev)) ? Number(pushRes.rev) : remoteRev;
        lanSyncLastSavedStateJson = stableStringify(seedPayload.state);
        lanSyncLastSyncMs = Date.now();
        lanSyncStatus = "ok";
        saveLanSyncBaseState(seedPayload.state, { lastSyncMs: lanSyncLastSyncMs, rev: lanSyncLastRev });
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
        applyImportedSettingsObj({ state: remoteState }, { skipFileSave: true, skipServer: true, replaceAll: true });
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
        applyImportedSettingsObj({ state: mergedState }, { skipFileSave: true, skipServer: true, replaceAll: true });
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

  // --- Option A: GitHub Repository Sync (Desktop server /api/github-sync + Android bridge + file:// HTTPS) ---
  const GH_API_BASE = "https://api.github.com";
  const GH_DEFAULT_PATH = "user_state.json";
  let desktopGhFetchInFlight = false;
  let desktopGhBusy = false;

  function parseGhPairCode(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    try {
      if (s.toLowerCase().startsWith("mtg-gh://")) {
        const u = new URL(s.replace(/^mtg-gh:\/\//i, "https://"));
        const token = (u.searchParams.get("token") || "").trim();
        const repo = (u.searchParams.get("repo") || "").trim();
        const path = (u.searchParams.get("path") || "").trim().replace(/^\/+/, "");
        if (token || repo) return { token, repo, path };
      }
    } catch (_) {}
    return null;
  }

  function parseGhRepoInput(rawRepo) {
    const s = String(rawRepo || "").trim();
    if (!s) return { owner: "", repo: "", error: "Please enter a GitHub repository name (e.g. owner/repo or repo-name)" };
    let owner = "";
    let repo = "";
    const m = s.match(/^(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:)([^/?#\s]+)\/([^/?#\s]+)/i);
    if (m) {
      owner = m[1].trim();
      repo = m[2].trim();
    } else {
      const parts = s.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
      if (parts.length === 1) {
        repo = parts[0];
      } else if (parts.length === 2) {
        owner = parts[0];
        repo = parts[1];
      } else {
        return { owner: "", repo: "", error: "Invalid repository format (use owner/repo or repo-name)" };
      }
    }
    if (repo.endsWith(".git")) repo = repo.slice(0, -4);
    if (owner && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) {
      return { owner: "", repo: "", error: "Invalid GitHub owner/username" };
    }
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === "." || repo === "..") {
      return { owner: "", repo: "", error: "Invalid GitHub repository name" };
    }
    return { owner, repo, error: "" };
  }

  function ghContentsApiPath(repoFull, filePath) {
    const [owner, repo] = String(repoFull || "").split("/", 2);
    const encPath = String(filePath || GH_DEFAULT_PATH).replace(/^\/+|\/+$/g, "").split("/").filter(Boolean).map(encodeURIComponent).join("/");
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encPath}`;
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(String(str || ""));
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToUtf8(b64) {
    const cleaned = String(b64 || "").replace(/\s+/g, "");
    if (!cleaned) return "";
    const bin = atob(cleaned);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function maskGhToken(tok) {
    const t0 = String(tok || "").trim();
    if (!t0) return "";
    if (t0.length <= 10) return "\u2022\u2022\u2022\u2022\u2022\u2022";
    return `${t0.slice(0, 4)}\u2022\u2022\u2022\u2022${t0.slice(-4)}`;
  }

  function applyServerGhSnapshot(snap) {
    if (!snap || typeof snap !== "object") return false;
    const nextRev = Number(snap.rev);
    const changed = Number.isFinite(nextRev) && nextRev !== serverStateRev;
    if (Number.isFinite(nextRev)) serverStateRev = nextRev;
    if (typeof snap.file === "string" && snap.file) serverStateFile = snap.file;
    if (typeof snap.path === "string" && snap.path) serverStatePath = snap.path;
    if (typeof snap.isCustom === "boolean") serverStateIsCustom = snap.isCustom;
    if (changed && snap.exists && snap.state && typeof snap.state === "object" && Object.keys(snap.state).length) {
      applyImportedSettingsObj({ state: snap.state }, { skipServer: true, skipFileSave: true, replaceAll: true });
      return true;
    }
    return false;
  }

  let pendingGhConnectChoice = null; // { token, repo, path, localSummary, remoteSummary }

  async function fetchDesktopGhSyncStatus() {
    if (!serverSyncEnabled || IS_EMBED || desktopGhFetchInFlight) return desktopGhInfo;
    desktopGhFetchInFlight = true;
    try {
      const resp = await fetch("/api/github-sync", { cache: "no-store" });
      if (resp.ok) {
        desktopGhInfo = await resp.json();
        syncDesktopGhUi();
      }
    } catch (_) {
    } finally {
      desktopGhFetchInFlight = false;
    }
    return desktopGhInfo;
  }

  async function desktopGhSyncConnect(rawToken, rawRepo = "", opts = null) {
    if (!serverSyncEnabled || IS_EMBED) return { ok: false, error: "Server mode unavailable" };
    if (serverDirtyKeys.size || hasPendingServerWork()) {
      requeueDirtyKeysFromStorage();
      await flushServerQueue();
    }
    const initialMode = (opts && opts.initialMode) || "auto";
    const interactive = Boolean(opts && opts.interactive);
    try {
      const resp = await fetch("/api/github-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect",
          token: String(rawToken || "").trim(),
          repo: String(rawRepo || "").trim(),
          initialMode,
          interactive,
          factoryDefaults: buildFactoryDefaultState(),
        }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      if (!resp.ok || !res || !res.ok) {
        const err = (res && res.error) || "Could not connect GitHub Sync";
        return { ok: false, error: err };
      }
      if (res.needsChoice || res.action === "needs_choice") {
        pendingGhConnectChoice = {
          token: String(rawToken || "").trim(),
          repo: String(res.repo || rawRepo || "").trim(),
          path: String(res.path || GH_DEFAULT_PATH),
          localSummary: res.localSummary || summarizeStateBrief(buildPersistedStatePayload({ includeDefaults: false }).payload.state),
          remoteSummary: res.remoteSummary || {},
        };
        syncServerStatusUi();
        return res;
      }
      pendingGhConnectChoice = null;
      if (res.status) desktopGhInfo = res.status;
      applyServerGhSnapshot(res.snapshot);
      syncServerStatusUi();
      const repoLbl = (res.status && res.status.repo) || "GitHub";
      if (res.action === "created") showToast(`Initialized user_state.json in ${repoLbl}`);
      else if (res.action === "pulled") showToast(`Connected & loaded updates from ${repoLbl}`);
      else if (res.action === "pushed") showToast("Pushed local data to GitHub");
      else if (res.action === "merged") showToast(`Connected & merged with ${repoLbl}`);
      else showToast(`Connected & synced with ${repoLbl}`);
      return res;
    } catch (_) {
      return { ok: false, error: "Could not contact local server" };
    }
  }

  async function desktopGhSyncNow() {
    if (!serverSyncEnabled || IS_EMBED) return { ok: false, error: "Server mode unavailable" };
    if (serverDirtyKeys.size || hasPendingServerWork()) {
      requeueDirtyKeysFromStorage();
      await flushServerQueue();
    }
    try {
      const resp = await fetch("/api/github-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_now" }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      if (res && res.status) desktopGhInfo = res.status;
      if (!resp.ok || !res || !res.ok) {
        syncServerStatusUi();
        const err = (res && res.error) || "GitHub sync failed";
        showToast(err, "alert");
        return { ok: false, error: err };
      }
      applyServerGhSnapshot(res.snapshot);
      syncServerStatusUi();
      if (res.action === "pulled") showToast("Synced updates from GitHub");
      else if (res.action === "pushed" || res.action === "created") showToast("Saved local changes to GitHub");
      else if (res.action === "merged") showToast("Merged updates with GitHub");
      else showToast("Already up to date with GitHub");
      return res;
    } catch (_) {
      showToast("Could not contact local server", "alert");
      return { ok: false, error: "Could not contact local server" };
    }
  }

  async function desktopGhSyncCopyPairCode() {
    if (!serverSyncEnabled || IS_EMBED) return;
    try {
      const resp = await fetch("/api/github-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pair_code" }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      if (!resp.ok || !res || !res.ok || !res.pairCode) {
        showToast((res && res.error) || "Could not get GitHub pairing code", "alert");
        return;
      }
      await copyTextWithToast(res.pairCode, "Copied GitHub Pairing Code \u2014 paste in Android Menu \u2192 GitHub Sync");
    } catch (_) {
      showToast("Could not contact local server", "alert");
    }
  }

  async function desktopGhSyncDisconnect() {
    if (!serverSyncEnabled || IS_EMBED) return;
    try {
      const resp = await fetch("/api/github-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
        cache: "no-store",
      });
      const res = await resp.json().catch(() => null);
      if (res && res.status) desktopGhInfo = res.status;
      else desktopGhInfo = { ok: true, enabled: false, status: "off", repo: "", path: GH_DEFAULT_PATH, login: "", tokenMask: "", lastSyncMs: 0, lastError: "" };
      syncServerStatusUi();
      showToast("Disconnected GitHub Sync");
    } catch (_) {
      showToast("Could not contact local server", "alert");
    }
  }

  // Android GitHub Sync async bridge
  let _androidGhReqSeq = 0;
  const _androidGhWaiters = new Map();
  window.__mtgOnAndroidGitHubSyncResult = (reqId, jsonStr) => {
    const entry = _androidGhWaiters.get(reqId);
    if (!entry) return;
    _androidGhWaiters.delete(reqId);
    if (entry.timer) clearTimeout(entry.timer);
    let parsed = { ok: false, error: "bad_response" };
    try { parsed = JSON.parse(String(jsonStr || "{}")); } catch (_) {}
    entry.resolve(parsed);
  };

  function androidGhRequest(methodName, args = [], timeoutMs = 22000) {
    return new Promise((resolve) => {
      const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : (window.MyTradingGearsAndroid || null);
      if (!br || typeof br[methodName] !== "function") {
        resolve({ ok: false, error: "bridge_unavailable" });
        return;
      }
      const reqId = `gh_${Date.now()}_${++_androidGhReqSeq}`;
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            if (_androidGhWaiters.delete(reqId)) resolve({ ok: false, error: "timeout" });
          }, timeoutMs)
        : null;
      _androidGhWaiters.set(reqId, { resolve, timer });
      try {
        br[methodName](reqId, ...args);
      } catch (err) {
        if (_androidGhWaiters.delete(reqId)) {
          if (timer) clearTimeout(timer);
          resolve({ ok: false, error: String(err && err.message || "invoke_failed") });
        }
      }
    });
  }

  function getAndroidGhConfigSync() {
    try {
      const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : (window.MyTradingGearsAndroid || null);
      if (!br || typeof br.getGitHubSyncConfig !== "function") return null;
      const parsed = JSON.parse(String(br.getGitHubSyncConfig() || "{}"));
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) { return null; }
  }

  // Standalone file:// direct GitHub HTTPS fallback (when not on Desktop server and not in Android app)
  function loadLocalGhCfg() {
    try {
      const raw = window.localStorage.getItem(GH_SYNC_LOCAL_CFG_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) { return null; }
  }
  function saveLocalGhCfg(cfg) {
    try {
      if (!cfg) window.localStorage.removeItem(GH_SYNC_LOCAL_CFG_KEY);
      else window.localStorage.setItem(GH_SYNC_LOCAL_CFG_KEY, JSON.stringify(cfg));
    } catch (_) {}
  }

  async function webGhRequest(method, pathOrUrl, token, bodyObj = null, etag = "") {
    const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${GH_API_BASE}${pathOrUrl}`;
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (etag) headers["If-None-Match"] = etag;
    const init = { method, headers, cache: "no-store" };
    if (bodyObj !== null) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(bodyObj);
    }
    try {
      const resp = await fetch(url, init);
      const respEtag = resp.headers.get("etag") || "";
      if (resp.status === 304 || resp.status === 204) return { status: resp.status, text: "", etag: respEtag, error: "" };
      const text = await resp.text();
      return { status: resp.status, text, etag: respEtag, error: "" };
    } catch (err) {
      return { status: 0, text: "", etag: "", error: String((err && err.message) || "Could not reach GitHub") };
    }
  }

  async function webDecodeContents(obj, token, repoFull) {
    const sha = String((obj && obj.sha) || "").trim();
    const enc = String((obj && obj.encoding) || "").trim().toLowerCase();
    const rawC = String((obj && obj.content) || "");
    if (rawC && enc === "base64") return { sha, content: base64ToUtf8(rawC) };
    const size = Number((obj && obj.size) || 0);
    if (size > 0 && sha) {
      const [owner, repo] = String(repoFull || "").split("/", 2);
      const br = await webGhRequest("GET", `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`, token);
      if (br.status === 200) {
        try {
          const bo = JSON.parse(br.text);
          if (bo && bo.content) return { sha, content: base64ToUtf8(bo.content) };
        } catch (_) {}
      }
    }
    return { sha, content: rawC };
  }

  async function webGhPutFile(token, repoFull, filePath, contentText, sha, message) {
    const body = { message, content: utf8ToBase64(contentText) };
    if (sha) body.sha = sha;
    const r = await webGhRequest("PUT", ghContentsApiPath(repoFull, filePath), token, body);
    if (r.status !== 200 && r.status !== 201) {
      const err = r.status === 401 ? "Invalid GitHub token"
        : r.status === 403 ? `GitHub token needs Contents (Read and write) permission for ${repoFull}`
        : r.status === 404 ? `Repository ${repoFull} not found or token lacks write permission`
        : r.status === 409 ? "Remote repository changed concurrently"
        : r.status === 0 ? r.error : `GitHub push failed (HTTP ${r.status})`;
      return { ok: false, status: r.status, conflict: r.status === 409, error: err };
    }
    let newSha = sha;
    try {
      const j = JSON.parse(r.text);
      if (j && j.content && j.content.sha) newSha = String(j.content.sha);
    } catch (_) {}
    return { ok: true, status: r.status, sha: newSha };
  }

  async function webGhConnect(rawToken, rawRepo, initialContent) {
    const parsedPair = parseGhPairCode(rawToken);
    const token = String((parsedPair && parsedPair.token) || rawToken || "").trim();
    const repoIn = String((parsedPair && parsedPair.repo) || rawRepo || "").trim();
    const filePath = String((parsedPair && parsedPair.path) || GH_DEFAULT_PATH).replace(/^\/+/, "") || GH_DEFAULT_PATH;
    if (token.length < 10) return { ok: false, error: "Please enter a valid GitHub Personal Access Token" };
    const pr = parseGhRepoInput(repoIn);
    if (pr.error) return { ok: false, error: pr.error };

    let login = "";
    const uRes = await webGhRequest("GET", "/user", token);
    if (uRes.status === 0) return { ok: false, error: uRes.error || "Could not reach GitHub" };
    if (uRes.status === 401) return { ok: false, error: "Invalid GitHub token" };
    if (uRes.status === 200) {
      try { login = String(JSON.parse(uRes.text).login || "").trim(); } catch (_) {}
    }

    const owner = pr.owner || login;
    if (!owner) {
      return { ok: false, error: "Enter repository as owner/repo (e.g. username/my-repo) when using a fine-grained token" };
    }
    let repoFull = `${owner}/${pr.repo}`;

    const rRes = await webGhRequest("GET", `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(pr.repo)}`, token);
    if (rRes.status === 0) return { ok: false, error: rRes.error || "Could not reach GitHub" };
    if (rRes.status === 401) return { ok: false, error: "Invalid GitHub token" };
    if (rRes.status === 404) {
      if (login && owner.toLowerCase() === login.toLowerCase()) {
        const cRes = await webGhRequest("POST", "/user/repos", token, {
          name: pr.repo,
          private: true,
          auto_init: false,
          description: "MyTradingGears Sync State (user_state.json)",
        });
        if (cRes.status !== 200 && cRes.status !== 201) {
          return { ok: false, status: cRes.status, error: `Repository ${repoFull} not found (create it on GitHub first or grant repo access)` };
        }
        try {
          const fn = String(JSON.parse(cRes.text).full_name || "").trim();
          if (fn) repoFull = fn;
        } catch (_) {}
      } else {
        return { ok: false, status: 404, error: `Repository ${repoFull} not found or token lacks access` };
      }
    } else if (rRes.status !== 200) {
      return { ok: false, status: rRes.status, error: rRes.status === 403 ? `Token lacks access to repository ${repoFull}` : `Could not access repository ${repoFull} (HTTP ${rRes.status})` };
    } else {
      try {
        const fn = String(JSON.parse(rRes.text).full_name || "").trim();
        if (fn) repoFull = fn;
      } catch (_) {}
    }

    const fRes = await webGhRequest("GET", ghContentsApiPath(repoFull, filePath), token);
    let sha = "";
    let etag = "";
    let content = "";
    let created = false;
    if (fRes.status === 200) {
      etag = fRes.etag;
      try {
        const dec = await webDecodeContents(JSON.parse(fRes.text), token, repoFull);
        sha = dec.sha;
        content = dec.content;
      } catch (_) {
        return { ok: false, error: `Could not decode ${filePath} from repository` };
      }
    } else if (fRes.status === 404 || fRes.status === 409) {
      const seedText = initialContent || '{"version":1,"state":{}}\n';
      const putRes = await webGhPutFile(token, repoFull, filePath, seedText, "", "Initialize user_state.json (Web)");
      if (!putRes.ok) return putRes;
      sha = putRes.sha;
      content = seedText;
      created = true;
    } else {
      const err = fRes.status === 401 ? "Invalid GitHub token"
        : fRes.status === 403 ? "GitHub token lacks repository Contents read permission"
        : fRes.status === 0 ? fRes.error : `Could not read ${filePath} from ${repoFull} (HTTP ${fRes.status})`;
      return { ok: false, status: fRes.status, error: err };
    }

    const nowMs = Date.now();
    const effectiveLogin = login || owner;
    saveLocalGhCfg({ enabled: true, token, repo: repoFull, path: filePath, login: effectiveLogin, sha, etag, lastSyncMs: nowMs });
    return { ok: true, created, repo: repoFull, path: filePath, login: effectiveLogin, tokenMask: maskGhToken(token), sha, etag, content, lastSyncMs: nowMs };
  }

  async function webGhPull(useEtag) {
    const cfg = loadLocalGhCfg();
    if (!cfg || !cfg.enabled || !cfg.token || !cfg.repo) return { ok: false, error: "not_enabled" };
    const fp = cfg.path || GH_DEFAULT_PATH;
    const r = await webGhRequest("GET", ghContentsApiPath(cfg.repo, fp), cfg.token, null, useEtag && cfg.etag ? cfg.etag : "");
    if (r.status === 304) {
      const nowMs = Date.now();
      saveLocalGhCfg({ ...cfg, lastSyncMs: nowMs });
      return { ok: true, status: 304, notModified: true, notFound: false, repo: cfg.repo, path: fp, sha: cfg.sha || "", etag: cfg.etag || "", lastSyncMs: nowMs };
    }
    if (r.status === 404 || r.status === 409) {
      const nowMs = Date.now();
      saveLocalGhCfg({ ...cfg, sha: "", etag: "", lastSyncMs: nowMs });
      return { ok: true, status: 404, notModified: false, notFound: true, repo: cfg.repo, path: fp, sha: "", etag: "", content: "", lastSyncMs: nowMs };
    }
    if (r.status !== 200) {
      const err = r.status === 401 ? "Invalid GitHub token"
        : r.status === 403 ? "GitHub token lacks repository Contents read permission"
        : r.status === 0 ? r.error : `GitHub sync error (HTTP ${r.status})`;
      return { ok: false, status: r.status, error: err };
    }
    try {
      const dec = await webDecodeContents(JSON.parse(r.text), cfg.token, cfg.repo);
      const newEtag = r.etag || cfg.etag || "";
      const nowMs = Date.now();
      saveLocalGhCfg({ ...cfg, sha: dec.sha, etag: newEtag, lastSyncMs: nowMs });
      return { ok: true, status: 200, notModified: false, notFound: false, repo: cfg.repo, path: fp, sha: dec.sha, content: dec.content, etag: newEtag, lastSyncMs: nowMs };
    } catch (_) {
      return { ok: false, status: r.status, error: "Invalid GitHub file payload" };
    }
  }

  async function webGhPush(content, shaOverride = "") {
    const cfg = loadLocalGhCfg();
    if (!cfg || !cfg.enabled || !cfg.token || !cfg.repo) return { ok: false, error: "not_enabled" };
    const fp = cfg.path || GH_DEFAULT_PATH;
    const sha = String(shaOverride || "").trim() || String(cfg.sha || "").trim();
    const putRes = await webGhPutFile(cfg.token, cfg.repo, fp, content, sha, "Sync user_state.json (Web)");
    if (!putRes.ok) return putRes;
    const nowMs = Date.now();
    saveLocalGhCfg({ ...cfg, sha: putRes.sha, etag: "", lastSyncMs: nowMs });
    return { ok: true, status: putRes.status, repo: cfg.repo, path: fp, sha: putRes.sha, lastSyncMs: nowMs };
  }

  async function ghClientConnect(token, repo, initialContent) {
    if (hasAndroidGitHubSync()) return await androidGhRequest("githubSyncConnect", [token, repo, initialContent], 25000);
    return await webGhConnect(token, repo, initialContent);
  }
  async function ghClientPull(useEtag) {
    if (hasAndroidGitHubSync()) return await androidGhRequest("githubSyncPull", [Boolean(useEtag)], 20000);
    return await webGhPull(Boolean(useEtag));
  }
  async function ghClientPush(content, sha = "") {
    if (hasAndroidGitHubSync()) return await androidGhRequest("githubSyncPush", [content, String(sha || "")], 22000);
    return await webGhPush(content, sha);
  }
  function ghClientGetPairCode() {
    if (hasAndroidGitHubSync()) {
      try {
        const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : window.MyTradingGearsAndroid;
        if (br && typeof br.getGitHubSyncPairCode === "function") {
          return JSON.parse(String(br.getGitHubSyncPairCode() || "{}"));
        }
      } catch (_) {}
      return { ok: false, error: "Unavailable" };
    }
    const cfg = loadLocalGhCfg();
    if (!cfg || !cfg.enabled || !cfg.token || !cfg.repo) return { ok: false, error: "GitHub Sync is not connected" };
    let pair = `mtg-gh://pair?token=${encodeURIComponent(cfg.token)}&repo=${encodeURIComponent(cfg.repo)}`;
    if (cfg.path && cfg.path !== GH_DEFAULT_PATH) pair += `&path=${encodeURIComponent(cfg.path)}`;
    return { ok: true, pairCode: pair, repo: cfg.repo, path: cfg.path || GH_DEFAULT_PATH };
  }
  function ghClientClear() {
    if (hasAndroidGitHubSync()) {
      try {
        const br = typeof getAndroidBridge === "function" ? getAndroidBridge() : window.MyTradingGearsAndroid;
        if (br && typeof br.clearGitHubSyncConfig === "function") br.clearGitHubSyncConfig();
      } catch (_) {}
    } else {
      saveLocalGhCfg(null);
    }
  }

  function loadGhSyncBaseState() {
    try {
      const raw = window.localStorage.getItem(GH_SYNC_BASE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch (_) { return null; }
  }
  function saveGhSyncBaseState(stateObj, metaPatch = null) {
    try {
      if (!stateObj) {
        window.localStorage.removeItem(GH_SYNC_BASE_KEY);
        window.localStorage.removeItem(GH_SYNC_META_KEY);
        return;
      }
      window.localStorage.setItem(GH_SYNC_BASE_KEY, stableStringify(stateObj));
      if (metaPatch && typeof metaPatch === "object") {
        const cur = loadGhSyncMeta();
        window.localStorage.setItem(GH_SYNC_META_KEY, JSON.stringify({ ...cur, ...metaPatch }));
      }
    } catch (_) {}
  }
  function loadGhSyncMeta() {
    try {
      const raw = window.localStorage.getItem(GH_SYNC_META_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) { return {}; }
  }

  function formatGhStateSummary(sum) {
    if (!sum || typeof sum !== "object") return "";
    const parts = [];
    if (sum.watchlists > 0) parts.push(isZh() ? `${sum.watchlists} 个自选(${sum.symbols || 0})` : `${sum.watchlists} watchlists (${sum.symbols || 0})`);
    if (sum.drawings > 0) parts.push(isZh() ? `${sum.drawings} 条画线` : `${sum.drawings} drawings`);
    if (sum.alerts > 0) parts.push(isZh() ? `${sum.alerts} 条预警` : `${sum.alerts} alerts`);
    if (sum.trades > 0) parts.push(isZh() ? `${sum.trades} 笔交易` : `${sum.trades} trades`);
    if (!parts.length && Array.isArray(sum.customKeys) && sum.customKeys.length) {
      parts.push(isZh() ? `${sum.customKeys.length} 项设置` : `${sum.customKeys.length} setting(s)`);
    }
    return parts.join(" \u00b7 ");
  }

  function cancelPendingGhConnect() {
    pendingGhConnectChoice = null;
    syncServerStatusUi();
    showToast("Cancelled GitHub Sync setup");
  }

  async function resolvePendingGhConnect(mode) {
    const pending = pendingGhConnectChoice;
    if (!pending) return { ok: false, error: "No pending GitHub Sync setup" };
    const useMode = (mode === "pull" || mode === "merge" || mode === "push") ? mode : "pull";
    const res = await connectGhSync(pending.token, pending.repo, { initialMode: useMode, interactive: false });
    if (res && res.ok) {
      pendingGhConnectChoice = null;
      const form = document.getElementById("state-gh-form");
      if (form) form.hidden = true;
      const repoIn = document.getElementById("state-gh-repo-in");
      const tokIn = document.getElementById("state-gh-tok-in");
      if (repoIn) repoIn.value = "";
      if (tokIn) tokIn.value = "";
      syncServerStatusUi();
    }
    return res;
  }

  function scheduleGhSyncSave(immediate = false) {
    if (serverSyncEnabled || IS_EMBED || !ghSyncEnabled) return;
    ghSyncPending = true;
    try {
      const curMeta = loadGhSyncMeta();
      window.localStorage.setItem(GH_SYNC_META_KEY, JSON.stringify({ ...curMeta, localEditMs: Date.now() }));
    } catch (_) {}
    clearTimeout(ghSyncTimer);
    ghSyncTimer = setTimeout(() => {
      ghSyncTimer = null;
      flushGhSyncSave(false);
    }, immediate ? 0 : 1200);
  }

  async function reconcileGhContent(remoteText, opts = null) {
    const reason = (opts && opts.reason) || "poll";
    const silent = Boolean(opts && opts.silent);
    const remoteSha = String((opts && opts.sha) || "");
    const notFound = Boolean(opts && opts.notFound);
    const initialMode = (opts && opts.initialMode) || "auto";
    const { payload: localPayload } = buildPersistedStatePayload({ includeDefaults: false });
    const localState = localPayload.state;
    const localJson = stableStringify(localState);
    const baseState = loadGhSyncBaseState();
    const baseJson = baseState ? stableStringify(baseState) : ghSyncLastSavedStateJson;
    const prevMeta = loadGhSyncMeta();
    const localUpdatedMs = Number(prevMeta.localEditMs || 0);

    let parsedRemote = {};
    const trimmed = String(remoteText || "").trim();
    if (!notFound && trimmed) {
      try {
        const p = JSON.parse(trimmed);
        if (p && typeof p === "object" && !Array.isArray(p)) parsedRemote = p;
      } catch (_) {}
    }
    const remoteState = extractPersistedStateDict(parsedRemote);
    const remoteJson = stableStringify(remoteState);
    const remoteKeys = Object.keys(remoteState);
    const remoteUpdatedMs = Number(parsedRemote && parsedRemote.updatedMs) || 0;

    if (!notFound && remoteJson === localJson) {
      ghSyncLastSavedStateJson = localJson;
      ghSyncLastSyncMs = Date.now();
      ghSyncStatus = "ok";
      ghSyncLastError = "";
      saveGhSyncBaseState(localState, { lastSyncMs: ghSyncLastSyncMs });
      syncServerStatusUi();
      if (reason === "manual" && !silent) showToast("Already up to date with GitHub");
      return { ok: true, action: "noop" };
    }

    if (notFound || !remoteKeys.length) {
      const { payload: seedPayload } = buildPersistedStatePayload({ includeDefaults: true });
      const seedJson = stableStringify(seedPayload.state);
      const pushText = JSON.stringify(seedPayload, null, 2) + "\n";
      const pushRes = await ghClientPush(pushText, notFound ? "" : remoteSha);
      if (!pushRes || !pushRes.ok) {
        if (pushRes && (pushRes.conflict || Number(pushRes.status) === 409)) {
          return { ok: false, conflict: true, action: "conflict" };
        }
        const st = Number(pushRes && pushRes.status || 0);
        ghSyncLastError = (pushRes && pushRes.error) || "Push failed";
        ghSyncStatus = (st === 401 || st === 403) ? "auth_err" : st === 0 ? "offline" : "err";
        syncServerStatusUi();
        if (!silent) showToast(ghSyncLastError, "alert");
        return { ok: false, action: "push_err", error: ghSyncLastError };
      }
      if (pushRes.sha) ghSyncSha = String(pushRes.sha);
      ghSyncEtag = "";
      ghSyncLastSavedStateJson = seedJson;
      ghSyncLastSyncMs = Date.now();
      ghSyncStatus = "ok";
      ghSyncLastError = "";
      saveGhSyncBaseState(seedPayload.state, { lastSyncMs: ghSyncLastSyncMs });
      syncServerStatusUi();
      if (!silent) showToast("Synced local data to GitHub");
      return { ok: true, action: notFound ? "created" : "pushed_seed" };
    }

    const localUnchanged = Boolean(baseJson && localJson === baseJson);
    const remoteUnchanged = Boolean(baseJson && remoteJson === baseJson);

    if ((!baseState && initialMode === "push") || remoteUnchanged) {
      const pushPayload = !baseState && initialMode === "push"
        ? buildPersistedStatePayload({ includeDefaults: true }).payload
        : localPayload;
      const pushState = pushPayload.state;
      const pushJson = stableStringify(pushState);
      const pushText = JSON.stringify(pushPayload, null, 2) + "\n";
      const pushRes = await ghClientPush(pushText, remoteSha);
      if (!pushRes || !pushRes.ok) {
        if (pushRes && (pushRes.conflict || Number(pushRes.status) === 409)) {
          return { ok: false, conflict: true, action: "conflict" };
        }
        const st = Number(pushRes && pushRes.status || 0);
        ghSyncLastError = (pushRes && pushRes.error) || "Push failed";
        ghSyncStatus = (st === 401 || st === 403) ? "auth_err" : st === 0 ? "offline" : "err";
        syncServerStatusUi();
        if (!silent) showToast(ghSyncLastError, "alert");
        return { ok: false, action: "push_err", error: ghSyncLastError };
      }
      if (pushRes.sha) ghSyncSha = String(pushRes.sha);
      ghSyncEtag = "";
      ghSyncLastSavedStateJson = pushJson;
      ghSyncLastSyncMs = Date.now();
      ghSyncStatus = "ok";
      ghSyncLastError = "";
      saveGhSyncBaseState(pushState, { lastSyncMs: ghSyncLastSyncMs });
      syncServerStatusUi();
      const pushToastMsg = (!baseState && initialMode === "push")
        ? "Pushed local data to GitHub"
        : (reason === "manual" ? "Saved local changes to GitHub" : "");
      if (!silent && pushToastMsg) showToast(pushToastMsg);
      return { ok: true, action: "pushed" };
    }

    if (
      (!baseState && initialMode === "pull")
      || localUnchanged
      || (!baseState && initialMode === "auto" && isLocalStatePristine(localState))
    ) {
      applyImportedSettingsObj({ state: remoteState }, { skipFileSave: true, skipServer: true, replaceAll: true });
      ghSyncLastSavedStateJson = remoteJson;
      ghSyncLastSyncMs = Date.now();
      ghSyncStatus = "ok";
      ghSyncLastError = "";
      saveGhSyncBaseState(remoteState, { lastSyncMs: ghSyncLastSyncMs });
      syncServerStatusUi();
      if (!silent) showToast("Synced updates from GitHub");
      return { ok: true, action: "pulled" };
    }

    // Both sides changed (or first-connect Merge) -> deterministic factory-default-aware 3-way merge!
    const mergedState = mergeSyncedStates(
      baseState,
      localState,
      remoteState,
      localUpdatedMs,
      remoteUpdatedMs,
      { defaultBase: !baseState ? buildFactoryDefaultState() : null, forcePreferRemote: !baseState }
    );
    const mergedJson = stableStringify(mergedState);
    if (mergedJson !== localJson) {
      applyImportedSettingsObj({ state: mergedState }, { skipFileSave: true, skipServer: true, replaceAll: true });
    }
    if (mergedJson !== remoteJson) {
      const mergedPayload = { version: 1, updatedMs: Date.now(), state: mergedState };
      const pushRes = await ghClientPush(JSON.stringify(mergedPayload, null, 2) + "\n", remoteSha);
      if (!pushRes || !pushRes.ok) {
        if (pushRes && (pushRes.conflict || Number(pushRes.status) === 409)) {
          return { ok: false, conflict: true, action: "conflict" };
        }
        const st = Number(pushRes && pushRes.status || 0);
        ghSyncLastError = (pushRes && pushRes.error) || "Push merged state failed";
        ghSyncStatus = (st === 401 || st === 403) ? "auth_err" : st === 0 ? "offline" : "err";
        syncServerStatusUi();
        if (!silent) showToast(ghSyncLastError, "alert");
        return { ok: false, action: "push_merge_err", error: ghSyncLastError };
      }
      if (pushRes.sha) ghSyncSha = String(pushRes.sha);
      ghSyncEtag = "";
    }
    ghSyncLastSavedStateJson = mergedJson;
    ghSyncLastSyncMs = Date.now();
    ghSyncStatus = "ok";
    ghSyncLastError = "";
    saveGhSyncBaseState(mergedState, { lastSyncMs: ghSyncLastSyncMs });
    syncServerStatusUi();
    const act = mergedJson === remoteJson ? "pulled" : "merged";
    if (!silent) showToast(act === "pulled" ? "Synced updates from GitHub" : "Merged updates with GitHub");
    return { ok: true, action: act };
  }

  async function syncGhBidirectional(opts = null) {
    const reason = (opts && opts.reason) || "poll";
    const silent = Boolean(opts && opts.silent);
    if (serverSyncEnabled || IS_EMBED || !ghSyncEnabled) return { ok: false, action: "disabled" };
    if (ghSyncInFlight) {
      if (reason === "save") ghSyncPending = true;
      return { ok: false, action: "busy" };
    }
    ghSyncInFlight = true;
    if (reason === "save") ghSyncPending = false;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { payload: localPayload } = buildPersistedStatePayload({ includeDefaults: false });
        const localJson = stableStringify(localPayload.state);
        const baseState = loadGhSyncBaseState();
        const baseJson = baseState ? stableStringify(baseState) : ghSyncLastSavedStateJson;
        const localUnchanged = Boolean(baseJson && localJson === baseJson);
        const useEtag = attempt === 0 && reason === "poll" && localUnchanged;

        const pullRes = await ghClientPull(useEtag);
        if (!pullRes || !pullRes.ok) {
          const st = Number(pullRes && pullRes.status || 0);
          ghSyncLastError = (pullRes && pullRes.error) || "GitHub unreachable";
          ghSyncStatus = (st === 401 || st === 403) ? "auth_err" : st === 0 ? "offline" : "err";
          syncServerStatusUi();
          if (!silent) showToast(ghSyncLastError, "alert");
          return { ok: false, action: "pull_err", error: ghSyncLastError };
        }
        if (pullRes.etag) ghSyncEtag = String(pullRes.etag);
        if (pullRes.sha !== undefined) ghSyncSha = String(pullRes.sha || "");
        if (pullRes.path) ghSyncPath = String(pullRes.path);
        if (pullRes.notModified) {
          ghSyncStatus = "ok";
          ghSyncLastError = "";
          ghSyncLastSyncMs = Number(pullRes.lastSyncMs || Date.now());
          syncServerStatusUi();
          if (reason === "manual" && !silent) showToast("Already up to date with GitHub");
          return { ok: true, action: "not_modified" };
        }
        const rec = await reconcileGhContent(String(pullRes.content || ""), {
          reason,
          silent,
          sha: String(pullRes.sha || ""),
          notFound: Boolean(pullRes.notFound),
        });
        if (rec && rec.conflict && attempt === 0) {
          ghSyncEtag = "";
          continue;
        }
        if (rec && rec.conflict) {
          ghSyncLastError = "Conflict while syncing with GitHub \u2014 tap Sync Now to retry";
          ghSyncStatus = "err";
          syncServerStatusUi();
          if (!silent) showToast(ghSyncLastError, "alert");
          return { ok: false, action: "conflict", error: ghSyncLastError };
        }
        return rec;
      }
      return { ok: false, action: "conflict" };
    } finally {
      ghSyncInFlight = false;
      if (ghSyncPending && ghSyncEnabled && ghSyncStatus === "ok") {
        flushGhSyncSave(false);
      }
    }
  }

  async function flushGhSyncSave(force = false) {
    clearTimeout(ghSyncTimer);
    ghSyncTimer = null;
    if (serverSyncEnabled || IS_EMBED || !ghSyncEnabled) return false;
    if (!force && !ghSyncPending) return false;
    const res = await syncGhBidirectional({ reason: "save", silent: true });
    return Boolean(res && res.ok);
  }

  async function pollGhSyncIfChanged() {
    if (serverSyncEnabled || IS_EMBED || !ghSyncEnabled || ghSyncInFlight) return;
    await syncGhBidirectional({ reason: "poll", silent: true });
  }

  async function connectGhSync(rawToken, rawRepo = "", opts = null) {
    if (serverSyncEnabled) return await desktopGhSyncConnect(rawToken, rawRepo, opts);
    const initialMode = (opts && opts.initialMode) || "auto";
    const interactive = Boolean(opts && opts.interactive);
    const { payload: seedPayload } = buildPersistedStatePayload({ includeDefaults: true });
    const initText = JSON.stringify(seedPayload, null, 2) + "\n";
    const res = await ghClientConnect(String(rawToken || "").trim(), String(rawRepo || "").trim(), initText);
    if (!res || !res.ok) {
      ghSyncLastError = (res && res.error) || "Could not connect GitHub Sync";
      return { ok: false, error: ghSyncLastError };
    }
    const changedTarget = ghSyncRepo && ghSyncRepo !== res.repo;
    const priorBase = changedTarget ? null : loadGhSyncBaseState();

    // First-time connect against an EXISTING remote user_state.json:
    // If local device has genuine non-default customizations and caller is interactive,
    // pause BEFORE enabling sync or writing anything so user chooses Pull / Merge / Push!
    if (!res.created && !priorBase && initialMode === "auto" && interactive) {
      let parsedRem = {};
      try {
        const p = JSON.parse(String(res.content || "").trim() || "{}");
        if (p && typeof p === "object" && !Array.isArray(p)) parsedRem = p;
      } catch (_) {}
      const remoteState = extractPersistedStateDict(parsedRem);
      const localState = buildPersistedStatePayload({ includeDefaults: false }).payload.state;
      if (
        Object.keys(remoteState).length > 0
        && stableStringify(localState) !== stableStringify(remoteState)
        && !isLocalStatePristine(localState)
      ) {
        // Immediately clear persisted credentials so closing the app never auto-merges silently!
        ghClientClear();
        ghSyncEnabled = false;
        pendingGhConnectChoice = {
          token: String(rawToken || "").trim(),
          repo: String(res.repo || rawRepo || "").trim(),
          path: String(res.path || GH_DEFAULT_PATH),
          localSummary: summarizeStateBrief(localState),
          remoteSummary: summarizeStateBrief(remoteState),
        };
        syncServerStatusUi();
        return {
          ok: true,
          action: "needs_choice",
          needsChoice: true,
          repo: pendingGhConnectChoice.repo,
          localSummary: pendingGhConnectChoice.localSummary,
          remoteSummary: pendingGhConnectChoice.remoteSummary,
        };
      }
    }

    pendingGhConnectChoice = null;
    ghSyncEnabled = true;
    ghSyncRepo = String(res.repo || "");
    ghSyncPath = String(res.path || GH_DEFAULT_PATH);
    ghSyncLogin = String(res.login || "");
    ghSyncTokenMask = String(res.tokenMask || "");
    ghSyncSha = String(res.sha || "");
    ghSyncEtag = String(res.etag || "");
    ghSyncLastError = "";
    ghSyncStatus = "ok";
    if (changedTarget) saveGhSyncBaseState(null);

    if (res.created) {
      ghSyncLastSavedStateJson = stableStringify(seedPayload.state);
      ghSyncLastSyncMs = Number(res.lastSyncMs || Date.now());
      saveGhSyncBaseState(seedPayload.state, { lastSyncMs: ghSyncLastSyncMs });
      syncServerStatusUi();
      showToast(`Initialized user_state.json in ${ghSyncRepo}`);
      return { ok: true, action: "created", repo: ghSyncRepo };
    }
    const rec = await reconcileGhContent(String(res.content || ""), { reason: "connect", silent: false, sha: ghSyncSha, initialMode });
    return { ok: Boolean(rec && rec.ok), action: rec && rec.action, error: ghSyncLastError, repo: ghSyncRepo };
  }

  async function copyGhPairCode() {
    if (serverSyncEnabled) { await desktopGhSyncCopyPairCode(); return; }
    const res = ghClientGetPairCode();
    if (!res || !res.ok || !res.pairCode) {
      showToast((res && res.error) || "GitHub Sync is not connected", "alert");
      return;
    }
    await copyTextWithToast(res.pairCode, "Copied GitHub Pairing Code \u2014 paste on your other device");
  }

  async function disconnectGhSync() {
    pendingGhConnectChoice = null;
    if (serverSyncEnabled) { await desktopGhSyncDisconnect(); return; }
    clearTimeout(ghSyncTimer);
    ghSyncTimer = null;
    ghClientClear();
    ghSyncEnabled = false;
    ghSyncRepo = "";
    ghSyncPath = GH_DEFAULT_PATH;
    ghSyncLogin = "";
    ghSyncTokenMask = "";
    ghSyncSha = "";
    ghSyncEtag = "";
    ghSyncStatus = "off";
    ghSyncLastSyncMs = 0;
    ghSyncLastError = "";
    ghSyncPending = false;
    ghSyncLastSavedStateJson = "";
    saveGhSyncBaseState(null);
    syncServerStatusUi();
    showToast("Disconnected GitHub Sync");
  }

  async function initGhSyncOnBoot() {
    if (IS_EMBED) return;
    if (serverSyncEnabled) {
      await fetchDesktopGhSyncStatus();
      return;
    }
    if (hasAndroidGitHubSync()) {
      const cfg = getAndroidGhConfigSync();
      if (!cfg || !cfg.enabled) return;
      ghSyncEnabled = true;
      ghSyncRepo = String(cfg.repo || "");
      ghSyncPath = String(cfg.path || GH_DEFAULT_PATH);
      ghSyncLogin = String(cfg.login || "");
      ghSyncTokenMask = String(cfg.tokenMask || "");
      ghSyncSha = String(cfg.sha || "");
      ghSyncEtag = String(cfg.etag || "");
      ghSyncLastSyncMs = Number(cfg.lastSyncMs || 0);
      ghSyncStatus = "ok";
      syncServerStatusUi();
      await syncGhBidirectional({ reason: "boot", silent: true });
      return;
    }
    const localCfg = loadLocalGhCfg();
    if (localCfg && localCfg.enabled && localCfg.token && localCfg.repo) {
      ghSyncEnabled = true;
      ghSyncRepo = String(localCfg.repo || "");
      ghSyncPath = String(localCfg.path || GH_DEFAULT_PATH);
      ghSyncLogin = String(localCfg.login || "");
      ghSyncTokenMask = maskGhToken(localCfg.token);
      ghSyncSha = String(localCfg.sha || "");
      ghSyncEtag = String(localCfg.etag || "");
      ghSyncLastSyncMs = Number(localCfg.lastSyncMs || 0);
      ghSyncStatus = "ok";
      syncServerStatusUi();
      await syncGhBidirectional({ reason: "boot", silent: true });
    }
  }

  function syncDesktopGhUi() {
    const sec = document.getElementById("state-gh-sec");
    const statusRow = document.getElementById("state-gh-status");
    const box = document.getElementById("state-gh-box");
    const row = document.getElementById("state-gh-row");
    const form = document.getElementById("state-gh-form");
    if (!sec || !row) return;
    const isAnd = typeof isAndroidApp === "function" && isAndroidApp();
    const show = !IS_EMBED && !isAnd;
    sec.hidden = !show;
    if (!show) return;

    const info = serverSyncEnabled ? desktopGhInfo : {
      enabled: ghSyncEnabled,
      status: ghSyncStatus,
      repo: ghSyncRepo,
      repoUrl: ghSyncRepo ? `https://github.com/${ghSyncRepo}` : "",
      path: ghSyncPath,
      login: ghSyncLogin,
      tokenMask: ghSyncTokenMask,
      lastSyncMs: ghSyncLastSyncMs,
      lastError: ghSyncLastError,
    };
    const enabled = Boolean(info && info.enabled);
    const st = (info && info.status) || (enabled ? "ok" : "off");

    if (statusRow) {
      statusRow.className = "wl-pop-sync" + (enabled ? (st === "ok" ? " ok" : st === "offline" ? " warn" : " err") : "");
      const txt = statusRow.querySelector(".wl-pop-sync-txt");
      if (txt) {
        if (enabled) {
          const tStr = info.lastSyncMs
            ? ` \u00b7 ${new Date(info.lastSyncMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : "";
          if (st === "ok") txt.textContent = `GitHub Sync: ON${tStr}`;
          else if (st === "auth_err") txt.textContent = `GitHub Sync: ${t("Token Error")}`;
          else if (st === "offline") txt.textContent = `GitHub Sync: ${t("Offline")}${tStr}`;
          else txt.textContent = `GitHub Sync: ${info.lastError || t("GitHub Sync error")}`;
        } else {
          txt.textContent = t("GitHub Sync: Off");
        }
      }
    }

    if (box) {
      box.textContent = "";
      box.hidden = !enabled;
      if (enabled && info) {
        const addKv = (label, valText, copyVal, copyMsg) => {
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
        const repoStr = String(info.repo || "");
        if (repoStr) addKv("Repo", repoStr, repoStr, "Copied GitHub repository");
        if (info.tokenMask) addKv("PAT", info.tokenMask, "", "");
        if (info.lastError && st !== "ok") {
          const er = document.createElement("div");
          er.className = "state-gh-err";
          er.textContent = String(info.lastError);
          box.appendChild(er);
        }
        const note = document.createElement("div");
        note.className = "state-lan-note";
        note.textContent = `Syncs ${info.path || GH_DEFAULT_PATH} only (no market candle data).`;
        box.appendChild(note);
      }
    }

    row.textContent = "";
    const choiceBox = document.getElementById("state-gh-choice");
    if (choiceBox) {
      choiceBox.textContent = "";
      const hasChoice = Boolean(!enabled && pendingGhConnectChoice);
      choiceBox.hidden = !hasChoice;
      if (hasChoice) {
        if (form) form.hidden = true;
        const p = pendingGhConnectChoice;
        const titleEl = document.createElement("div");
        titleEl.className = "state-gh-choice-title";
        titleEl.textContent = t("Existing data found on GitHub") + ` (${p.repo})`;
        const descEl = document.createElement("div");
        descEl.className = "state-gh-choice-desc";
        const rSum = formatGhStateSummary(p.remoteSummary);
        const lSum = formatGhStateSummary(p.localSummary);
        descEl.textContent = (isZh() ? "GitHub: " : "GitHub: ") + (rSum || "user_state.json")
          + (lSum ? (isZh() ? ` · 本机: ${lSum}` : ` \u00b7 Local: ${lSum}`) : "");
        const acts = document.createElement("div");
        acts.className = "state-gh-choice-acts";
        const mkChoiceBtn = (id, label, tip, mode, primary = false) => {
          const b = document.createElement("button");
          b.type = "button";
          b.id = id;
          b.className = "db-btn" + (primary ? " active" : "");
          b.textContent = t(label);
          b.title = t(tip);
          b.addEventListener("click", async (e) => {
            e.stopPropagation();
            if (desktopGhBusy) return;
            desktopGhBusy = true;
            try {
              const res = await resolvePendingGhConnect(mode);
              if (!res || !res.ok) {
                if (ghErrEl) { ghErrEl.textContent = (res && res.error) || "GitHub sync failed"; ghErrEl.hidden = false; }
              }
            } finally {
              desktopGhBusy = false;
            }
          });
          return b;
        };
        acts.appendChild(mkChoiceBtn(
          "state-gh-choice-pull",
          "Use GitHub State (Recommended)",
          "Replace local settings & watchlists with GitHub (does not modify GitHub)",
          "pull",
          true
        ));
        acts.appendChild(mkChoiceBtn(
          "state-gh-choice-merge",
          "Merge Both (Keep GitHub Order)",
          "Keep GitHub watchlist order & deletions, add local customizations",
          "merge"
        ));
        acts.appendChild(mkChoiceBtn(
          "state-gh-choice-push",
          "Overwrite GitHub with Local",
          "Replace GitHub user_state.json with this device's data",
          "push"
        ));
        const cancelB = document.createElement("button");
        cancelB.type = "button";
        cancelB.id = "state-gh-choice-cancel";
        cancelB.className = "db-btn";
        cancelB.textContent = t("Cancel");
        cancelB.addEventListener("click", (e) => { e.stopPropagation(); cancelPendingGhConnect(); });
        acts.appendChild(cancelB);
        choiceBox.append(titleEl, descEl, acts);
      }
    }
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
    const existingGhRow2 = document.getElementById("state-gh-row2");
    if (existingGhRow2) existingGhRow2.remove();
    if (enabled) {
      row.appendChild(mk("state-gh-copy-pair", "Copy Pairing Code", "Copy 1-paste pairing code for Android app or another device", () => copyGhPairCode(), "active"));
      const row2 = document.createElement("div");
      row2.id = "state-gh-row2";
      row2.className = "wl-pop-io";
      row2.style.paddingTop = "2px";
      row2.appendChild(mk("state-gh-sync-now", "Sync Now", "Immediately pull, 3-way merge, and push user_state.json with GitHub", () => {
        if (serverSyncEnabled) desktopGhSyncNow();
        else syncGhBidirectional({ reason: "manual", silent: false });
      }));
      if (st === "auth_err" || st === "err") {
        row2.appendChild(mk("state-gh-edit-btn", "Update Settings\u2026", "Update GitHub repository or PAT", () => {
          if (form) {
            form.hidden = !form.hidden;
            const repoIn = document.getElementById("state-gh-repo-in");
            const tokIn = document.getElementById("state-gh-tok-in");
            if (!form.hidden && repoIn) repoIn.value = info.repo || "";
            if (!form.hidden && tokIn) tokIn.focus();
          }
        }));
      }
      row2.appendChild(mk("state-gh-disconnect", "Disconnect", "Stop syncing with GitHub and remove saved PAT", () => {
        if (form) form.hidden = true;
        disconnectGhSync();
      }));
      row.insertAdjacentElement("afterend", row2);
    } else if (!pendingGhConnectChoice) {
      row.appendChild(mk("state-gh-open-form", "Connect GitHub\u2026", "Connect a GitHub repository + PAT to auto-sync user_state.json across Desktop and Android", () => {
        if (!form) return;
        form.hidden = !form.hidden;
        const errEl = document.getElementById("state-gh-err");
        if (errEl) errEl.hidden = true;
        const repoIn = document.getElementById("state-gh-repo-in");
        if (!form.hidden && repoIn) repoIn.focus();
      }, "active"));
    }
  }

  const ghRepoIn = document.getElementById("state-gh-repo-in");
  const ghTokIn = document.getElementById("state-gh-tok-in");
  const ghErrEl = document.getElementById("state-gh-err");
  const ghApplyBtn = document.getElementById("state-gh-connect-apply");
  const ghCancelBtn = document.getElementById("state-gh-connect-cancel");
  const applyDesktopPairPaste = (rawVal) => {
    const parsed = parseGhPairCode(rawVal);
    if (parsed && (parsed.token || parsed.repo)) {
      if (parsed.repo && ghRepoIn) ghRepoIn.value = parsed.repo;
      if (parsed.token && ghTokIn) ghTokIn.value = parsed.token;
      if (ghErrEl) ghErrEl.hidden = true;
      return true;
    }
    return false;
  };
  const submitDesktopGhForm = async () => {
    if (desktopGhBusy) return;
    if (ghErrEl) ghErrEl.hidden = true;
    const rawRepo = ghRepoIn ? ghRepoIn.value.trim() : "";
    const rawTok = ghTokIn ? ghTokIn.value.trim() : "";
    const parsed = parseGhPairCode(rawTok) || parseGhPairCode(rawRepo);
    const useRepo = (parsed && parsed.repo) || rawRepo;
    const useTok = (parsed && parsed.token) || rawTok;
    if (!useRepo) {
      if (ghErrEl) { ghErrEl.textContent = "Please enter a GitHub repository name (e.g. owner/repo)"; ghErrEl.hidden = false; }
      return;
    }
    if (!useTok) {
      if (ghErrEl) { ghErrEl.textContent = "Please enter a GitHub PAT or pairing code"; ghErrEl.hidden = false; }
      return;
    }
    desktopGhBusy = true;
    if (ghApplyBtn) { ghApplyBtn.disabled = true; ghApplyBtn.textContent = "Connecting\u2026"; }
    try {
      const res = await connectGhSync(useTok, useRepo, { interactive: true });
      if (!res || !res.ok) {
        if (ghErrEl) { ghErrEl.textContent = (res && res.error) || "Could not connect to GitHub"; ghErrEl.hidden = false; }
      } else if (res.needsChoice || res.action === "needs_choice") {
        // Choice box rendered inside syncDesktopGhUi()
      } else {
        const form = document.getElementById("state-gh-form");
        if (form) form.hidden = true;
        if (ghTokIn) ghTokIn.value = "";
        if (ghRepoIn) ghRepoIn.value = "";
      }
    } finally {
      desktopGhBusy = false;
      if (ghApplyBtn) { ghApplyBtn.disabled = false; ghApplyBtn.textContent = t("Connect & Sync"); }
    }
  };
  if (ghRepoIn) {
    ghRepoIn.addEventListener("click", (e) => e.stopPropagation());
    ghRepoIn.addEventListener("input", () => applyDesktopPairPaste(ghRepoIn.value));
    ghRepoIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); if (ghTokIn && !ghTokIn.value.trim()) ghTokIn.focus(); else submitDesktopGhForm(); }
      else if (e.key === "Escape") { const f = document.getElementById("state-gh-form"); if (f) f.hidden = true; }
    });
  }
  if (ghTokIn) {
    ghTokIn.addEventListener("click", (e) => e.stopPropagation());
    ghTokIn.addEventListener("input", () => applyDesktopPairPaste(ghTokIn.value));
    ghTokIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); submitDesktopGhForm(); }
      else if (e.key === "Escape") { const f = document.getElementById("state-gh-form"); if (f) f.hidden = true; }
    });
  }
  if (ghApplyBtn) ghApplyBtn.addEventListener("click", (e) => { e.stopPropagation(); submitDesktopGhForm(); });
  if (ghCancelBtn) ghCancelBtn.addEventListener("click", (e) => { e.stopPropagation(); const f = document.getElementById("state-gh-form"); if (f) f.hidden = true; if (ghErrEl) ghErrEl.hidden = true; });

  _onScheduleGhSyncSave = scheduleGhSyncSave;

  function syncFsaUi() {
    syncServerFileUi();
    syncDesktopLanUi();
    syncDesktopGhUi();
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

  // Lightweight background poll (every 15s while visible; GitHub repo every 30s with 0-cost ETag 304).
  if (!IS_EMBED) {
    let _bgSyncTick = 0;
    setInterval(() => {
      if (document.hidden) return;
      _bgSyncTick++;
      if (serverSyncEnabled) pollServerStateIfChanged();
      else {
        if (linkedFileStatus === "ok") pollLinkedFileIfChanged();
        if (lanSyncEnabled) pollLanSyncIfChanged();
        if (ghSyncEnabled && _bgSyncTick % 2 === 0) pollGhSyncIfChanged();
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
  window.__mtgGhSyncState = () => ({
    desktopGhInfo,
    ghSyncEnabled,
    ghSyncRepo,
    ghSyncPath,
    ghSyncLogin,
    ghSyncStatus,
    ghSyncLastSyncMs,
    ghSyncLastError,
    pendingGhConnectChoice: pendingGhConnectChoice ? {
      repo: pendingGhConnectChoice.repo,
      path: pendingGhConnectChoice.path,
      localSummary: pendingGhConnectChoice.localSummary,
      remoteSummary: pendingGhConnectChoice.remoteSummary,
    } : null,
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
