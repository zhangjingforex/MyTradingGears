
  // Bar Replay
  function setReplayBarVisible(vis) {
    const wantHidden = !vis;
    if (replayBar.hidden === wantHidden) return;
    replayBar.hidden = wantHidden;
    resize();
  }

  function syncReplayBtns() {
    const dis = !replayActive || replayLoading;
    rpBackBtn.disabled = dis;
    rpPlayBtn.disabled = dis;
    rpStepBtn.disabled = dis;
    if (rpRevealBtn) rpRevealBtn.hidden = !(replayBlind && replayActive && !replayLoading);
    const ptActive = !dis && sidePanel && !sidePanel.hidden && sideTabPt && sideTabPt.classList.contains("active");
    if (rpPaperBtn) {
      rpPaperBtn.hidden = dis;
      rpPaperBtn.classList.toggle("active", Boolean(ptActive));
    }
    if (sideTabPt) sideTabPt.hidden = dis;
  }

  function clearBlindReplayState(restoreChrome = true) {
    const wasBlind = replayBlind;
    replayBlind = false;
    replayPriceScale = 1;
    replayVolScale = 1;
    replayAnchorTs = null;
    replayAnchorDailyIdx = -1;
    blindDrawings = [];
    undoStacks.delete("__blind__");
    redoStacks.delete("__blind__");
    if (rpRevealBtn) rpRevealBtn.hidden = true;
    if (cmpPillsEl) cmpPillsEl.hidden = false;
    if (wasBlind && restoreChrome && activeSymbol) {
      symLabelEl.textContent = activeSymbol.label;
      symBtn.title = `${activeSymbol.label} \u2014 ${activeSymbol.desc || activeSymbol.source} (click or press / to switch)`;
      writeSymbolToUrl(activeSymbol);
      updateTzMeta();
      syncAdjBtn();
      syncUndoBtns();
      syncDrawBar();
      renderWatchlist();
      updateStatsBox();
    }
  }

  function revealBlindReplay() {
    if (!replayBlind || replayLoading) return;
    stopReplayTimer();
    setPaperPickTarget(null);
    const curCutoff = replayCutoffTs;
    const curHourly = replayCutoffHourly;
    clearBlindReplayState(true);
    autoScale = true;
    if (ptPriceIn) ptPriceIn.value = "";
    if (ptSlIn) ptSlIn.value = "";
    if (ptTpIn) ptTpIn.value = "";
    if (replayActive && curCutoff !== null) {
      applyReplayCutoff(curCutoff, curHourly);
      renderPaperPanel(true);
      resetTitle();
      if (REAL_N > 0) {
        const dtLbl = formatBarLabel(DATA[REAL_N - 1], timeframe, true);
        showToast(`Revealed \u00b7 ${activeSymbol.label}${activeSymbol.desc ? ` (${activeSymbol.desc})` : ""} \u00b7 ${dtLbl}`);
      }
    } else {
      rebuildTimeframe();
      refreshTitle(true);
    }
  }

  function stopReplayTimer() {
    clearInterval(replayTimer);
    replayTimer = null;
    rpPlayBtn.textContent = t("Play");
  }

  function fullResampledForReplay() {
    const saved = replayActive;
    const savedLoad = replayLoading;
    replayActive = false;
    replayLoading = false;
    const rows = resampleActive(timeframe);
    replayActive = saved;
    replayLoading = savedLoad;
    return rows;
  }

  function replayBarEndTs(row, tf = timeframe) {
    if (!row) return null;
    return isHourly(tf) ? row[7] : tsFromDateIso(row[7] || row[0]);
  }

  function applyReplayCutoff(ts, isHr = replayCutoffHourly) {
    replayLoading = false;
    replayCutoffTs = ts;
    replayCutoffHourly = Boolean(isHr);
    replayActive = true;
    replayPicking = false;
    rpBadgeEl.textContent = t(replayBlind ? "BLIND REPLAY" : "REPLAY");
    rpBadgeEl.hidden = false;
    const curSpan = viewEnd - viewStart;
    const prevSpan = curSpan >= 20 ? curSpan : preferredBarsFor(timeframe);
    setActiveData(timeframe);
    if (projPop && !projPop.hidden) syncProjUi(false);
    MIN_BARS = Math.max(1, Math.min(TF_META[timeframe].minBars, N || 1));
    recomputeMas(); recomputeVolMa(); recomputeMacd(); recomputeSignals();
    viewEnd = N + Math.max(1, prevSpan * 0.08);
    viewStart = Math.max(0, viewEnd - prevSpan);
    if (REAL_N > 0) {
      const lastLbl = formatBarLabel(DATA[REAL_N - 1], timeframe, true);
      rpDateEl.textContent = lastLbl;
      if (replayBlind) rpBadgeEl.textContent = t(`BLIND REPLAY \u00b7 ${lastLbl}`);
      updateReadout(null);
    }
    syncReplayBtns();
    scheduleDraw();
  }

  function stepReplay(delta) {
    if (!replayActive || replayLoading || replayCutoffTs === null) return;
    const rows = fullResampledForReplay();
    if (!rows.length) return;
    const hourlyTf = isHourly(timeframe);
    const prevCutoffTs = replayCutoffTs;
    const prevCutoffHourly = replayCutoffHourly;
    const effCutTs = hourlyTf
      ? (prevCutoffHourly ? prevCutoffTs : (prevCutoffTs + DAY_SEC - 1))
      : tsFromDateIso(isoFromTs(prevCutoffTs).slice(0, 10));
    if (rows[0][8] > effCutTs) {
      stopReplayTimer();
      return;
    }
    let curIdx = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i][8] <= effCutTs) curIdx = i; else break;
    }
    const curEndTs = replayBarEndTs(rows[curIdx], timeframe);
    const isPartial = hourlyTf
      ? (effCutTs < curEndTs)
      : (effCutTs < curEndTs || (effCutTs === curEndTs && prevCutoffHourly));
    const nxt = delta > 0
      ? (isPartial ? curIdx + delta - 1 : curIdx + delta)
      : (curIdx + delta);
    if (nxt < 0) return;
    const hitLatest = nxt >= rows.length - 1;
    const targetIdx = hitLatest ? rows.length - 1 : nxt;
    const targetTs = replayBarEndTs(rows[targetIdx], timeframe);
    const didAdvance = delta > 0 && (targetTs > prevCutoffTs || (targetTs === prevCutoffTs && prevCutoffHourly && !hourlyTf));
    if (hitLatest) stopReplayTimer();
    if (didAdvance) pushPaperUndo(prevCutoffTs, prevCutoffHourly);
    applyReplayCutoff(targetTs, hourlyTf);
    if (didAdvance) {
      processPaperAdvance(prevCutoffTs, prevCutoffHourly, targetTs, hourlyTf);
      renderPaperPanel();
      scheduleDraw();
    } else if (delta < 0) {
      rewindPaperTo(targetTs, hourlyTf);
      renderPaperPanel();
      scheduleDraw();
    }
    if (hitLatest) showToast("Replay reached latest bar");
  }

  function exitReplay() {
    if (!replayActive && !replayPicking && !replayLoading && !replayBlind) return;
    replayRandGen++;
    stopReplayTimer();
    replayActive = false;
    replayPicking = false;
    replayLoading = false;
    replaySwitchingSym = false;
    replayCutoffTs = null;
    replayCutoffHourly = false;
    setReplayBarVisible(false);
    rpBadgeEl.hidden = true;
    replayBtn.classList.remove("active");
    teardownPaperForExit();
    clearBlindReplayState(true);
    syncReplayBtns();
    autoScale = true;
    rebuildTimeframe();
    syncActiveQuoteDom();
    if (liveEnabled && hasLiveFeed()) startLive();
  }

  function getRandomReplayPool(scope = "curated") {
    const out = [];
    const seen = new Set();
    const add = (sym) => {
      if (!sym || !sym.id || sym.provider === "fng" || sym.kind === "fng" || seen.has(sym.id)) return;
      seen.add(sym.id);
      out.push(sym);
    };
    if (scope === "wl") {
      for (const id of watchlist) add(resolveInitialSymbol(id));
      if (out.length) return out;
    }
    if (scope === "us") {
      ensureStocksParsed();
      for (const s of POPULAR_STOCKS) add(s);
      for (const s of allUsStocks) add(s);
      return out;
    }
    if (scope === "hkcn") {
      ensureStocksParsed();
      for (const s of POPULAR_HK_STOCKS) add(s);
      for (const s of allHkStocks) add(s);
      for (const s of POPULAR_CN_STOCKS) add(s);
      for (const s of allCnStocks) add(s);
      return out;
    }
    if (scope === "crypto") {
      for (const s of POPULAR_COINS) add(s);
      for (const s of allCoinbaseProducts) add(s);
      for (const s of INDEX_DEFS) add(s);
      return out;
    }
    if (scope === "fxfut") {
      for (const s of FX_POPULAR) add(s);
      for (const s of allFx) add(s);
      for (const s of FUT_DEFS) add(s);
      return out;
    }
    if (scope === "index") {
      for (const s of US_INDEX_DEFS) add(s);
      for (const s of GLOBAL_INDEX_DEFS) add(s);
      for (const s of INDEX_DEFS) add(s);
      return out;
    }
    if (scope === "all") {
      ensureStocksParsed();
      for (const s of SYMBOL_BY_ID.values()) add(s);
      return out;
    }
    // Default "curated" (Mix): user's watchlists + liquid popular symbols across all markets
    for (const wl of watchlists) {
      for (const id of wl.items) add(resolveInitialSymbol(id));
    }
    for (const grp of [POPULAR_COINS, POPULAR_STOCKS, POPULAR_HK_STOCKS, POPULAR_CN_STOCKS, FX_POPULAR, FUT_DEFS, US_INDEX_DEFS, COMMODITY_INDEX_DEFS, GLOBAL_INDEX_DEFS, INDEX_DEFS]) {
      for (const s of grp) add(s);
    }
    return out;
  }

  function pickRandomDailyIndex(total) {
    if (total <= 2) return Math.max(0, total - 1);
    const lo = Math.max(1, Math.floor((total - 1) * 0.35));
    const hi = Math.max(lo, Math.min(total - 2, Math.floor((total - 1) * 0.50)));
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  async function startRandomReplay() {
    const gen = ++replayRandGen;
    stopReplayTimer();
    stopLiveTimersAndAbort();
    closeWs();
    replayActive = false;
    replayCutoffTs = null;
    replayCutoffHourly = false;
    replayPicking = true;
    replayLoading = true;
    replayBlind = true;
    replayPriceScale = 1;
    replayVolScale = 1;
    replayAnchorTs = null;
    replayAnchorDailyIdx = -1;
    blindDrawings = [];
    undoStacks.delete("__blind__");
    redoStacks.delete("__blind__");
    setReplayBarVisible(true);
    rpBadgeEl.textContent = t(replayBlind ? "BLIND REPLAY" : "REPLAY");
    rpBadgeEl.hidden = false;
    replayBtn.classList.add("active");
    if (cmpPillsEl) cmpPillsEl.hidden = true;
    symLabelEl.textContent = "HIDDEN";
    symBtn.title = "Hidden symbol (Blind Replay) \u2014 click Reveal or Exit to show";
    document.title = "Blind Replay";
    updateTzMeta();
    syncAdjBtn();
    setLiveStatus("paused", "Replay", "Blind Bar Replay active \u2014 live feed paused");
    syncReplayBtns();
    renderWatchlist();
    updateStatsBox();

    const scope = rpPoolSel ? rpPoolSel.value : "curated";
    const pool = getRandomReplayPool(scope);
    if (!pool.length) {
      replayLoading = false;
      clearBlindReplayState(true);
      rpDateEl.textContent = "Click a bar\u2026";
      syncReplayBtns();
      showToast("No symbols available for random replay");
      return;
    }

    const tried = new Set();
    if (pool.length > 1 && activeSymbol) tried.add(activeSymbol.id);
    const maxAttempts = Math.min(6, pool.length);

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (gen !== replayRandGen) return;
      const avail = pool.filter((s) => !tried.has(s.id));
      const pickPool = avail.length ? avail : pool;
      const sym = pickPool[Math.floor(Math.random() * pickPool.length)];
      tried.add(sym.id);

      rpDateEl.textContent = "Loading\u2026";
      replaySwitchingSym = true;
      try {
        setSymbol(sym.id);
        if (timeframe !== "1D") setTimeframe("1D");
      } finally {
        replaySwitchingSym = false;
      }
      if (gen !== replayRandGen) return;
      stopLiveTimersAndAbort();
      closeWs();
      scheduleDraw();

      if (isSpotSymbol(sym) && !dailyFullyLoaded) {
        const p = dailyLoadPromise || ensureDailyHistory(sym.id);
        await Promise.race([p, sleep(15000)]);
      }
      if (gen !== replayRandGen || !activeSymbol || activeSymbol.id !== sym.id) return;

      const minNeeded = attempt === maxAttempts - 1 ? 10 : 20;
      if (DAILY.length >= minNeeded) {
        // Ensure dividend adjustment factors are ready before locking blind replayPriceScale
        if (isDivAdjustActive() && needsDivAdjust(sym) && (!activeState || activeState.divStatus !== "ready")) {
          try { await Promise.race([ensureDividends(sym.id), sleep(2000)]); } catch (_) {}
          if (gen !== replayRandGen || !activeSymbol || activeSymbol.id !== sym.id) return;
        }
        const total = DAILY.length;
        const idx = pickRandomDailyIndex(total);
        const cutoffTs = tsFromDateIso(DAILY[idx][0]);
        const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
        const f0 = divTbl && divTbl.factors.length === total ? divTbl.factors[idx] : 1;
        const dAnom = getBaseAnomalyInfo(false);
        const aRec = dAnom && dAnom.byIdx ? dAnom.byIdx.get(idx) : null;
        const baseClose = aRec && isBaseAnomalyFixed(sym.id, false, aRec.key) ? aRec.fixed[3] : DAILY[idx][4];
        const rawClose = baseClose * f0;
        replayPriceScale = Number.isFinite(rawClose) && rawClose > 0 ? 100 / rawClose : 1;
        let vSum = 0, vCnt = 0;
        for (let j = Math.max(0, idx - 59); j <= idx; j++) {
          if (DAILY[j][5] > 0) { vSum += DAILY[j][5]; vCnt++; }
        }
        replayVolScale = vCnt > 0 && vSum > 0 ? 100 / (vSum / vCnt) : 1;
        replayAnchorTs = cutoffTs;
        replayAnchorDailyIdx = idx;
        stopLiveTimersAndAbort();
        closeWs();
        autoScale = true;
        applyReplayCutoff(cutoffTs, false);
        resetPaperSession(paperStartBalance, false);
        openPaperPanelForReplay(true);
        setLiveStatus("paused", "Replay", "Blind Bar Replay active \u2014 live feed paused");
        renderWatchlist();
        updateStatsBox();
        const startLbl = REAL_N > 0 ? formatBarLabel(DATA[REAL_N - 1], timeframe, true) : "";
        showToast(`Blind Replay ready${startLbl ? ` \u00b7 ${startLbl}` : ""} (click Reveal anytime to uncover)`);
        return;
      }
    }

    if (gen !== replayRandGen) return;
    replayLoading = false;
    clearBlindReplayState(true);
    replayPicking = true;
    rpBadgeEl.hidden = true;
    rpDateEl.textContent = "Click a bar\u2026";
    syncReplayBtns();
    rebuildTimeframe();
    showToast("Could not load enough daily history \u2014 try Random again");
  }

  _onReplayPick = (idx) => {
    if (!replayLoading && idx >= 0 && idx < REAL_N) {
      stopLiveTimersAndAbort(); closeWs();
      applyReplayCutoff(replayBarEndTs(DATA[idx], timeframe), isHourly(timeframe));
      resetPaperSession(paperStartBalance, false);
      renderPaperPanel(true);
    }
  };

  _drawReplayGuide = (L, idxToX, targetCtx = octx) => {
    if (!replayPicking || replayLoading || hoverIdx === null) return;
    const c = targetCtx || ctx;
    const x = Math.floor(idxToX(hoverIdx)) + 0.5;
    c.save();
    c.fillStyle = "rgba(15, 23, 42, 0.08)";
    c.fillRect(x, L.priceTop, Math.max(0, L.plotW - x), L.axisY - L.priceTop);
    c.strokeStyle = "#0284c7"; c.lineWidth = 1.5; c.setLineDash([4, 3]);
    c.beginPath(); c.moveTo(x, L.priceTop); c.lineTo(x, L.axisY); c.stroke();
    c.restore();
  };

  replayBtn.addEventListener("click", () => {
    if (replayActive || replayPicking || replayLoading) { exitReplay(); return; }
    replayPicking = true;
    setReplayBarVisible(true);
    rpDateEl.textContent = "Click a bar\u2026";
    replayBtn.classList.add("active");
    if (cmpPillsEl) cmpPillsEl.hidden = true;
    syncReplayBtns();
    showToast("Click any candle or press Random to start Bar Replay");
    scheduleDraw();
  });
  rpPickBtn.addEventListener("click", () => {
    replayRandGen++;
    stopReplayTimer();
    setPaperPickTarget(null);
    replayLoading = false; replaySwitchingSym = false;
    replayActive = false; replayCutoffTs = null; replayCutoffHourly = false; replayPicking = true;
    rpBadgeEl.hidden = true;
    clearBlindReplayState(true);
    rpDateEl.textContent = "Click a bar\u2026";
    syncReplayBtns();
    autoScale = true;
    rebuildTimeframe();
  });
  rpRandBtn.addEventListener("click", startRandomReplay);
  if (rpPaperBtn) {
    rpPaperBtn.addEventListener("click", () => {
      if (!replayActive || replayLoading) return;
      if (paperPrevSideState === null) capturePaperPrevSideState();
      openSidePanel("pt", true, false);
      syncReplayBtns();
    });
  }
  if (rpRevealBtn) rpRevealBtn.addEventListener("click", revealBlindReplay);
  rpStepBtn.addEventListener("click", () => stepReplay(1));
  rpBackBtn.addEventListener("click", () => stepReplay(-1));
  rpPlayBtn.addEventListener("click", () => {
    if (!replayActive || replayLoading) return;
    if (replayTimer) { stopReplayTimer(); return; }
    rpPlayBtn.textContent = t("Pause");
    replayTimer = setInterval(() => stepReplay(1), Number(rpSpeedSel.value) || 800);
  });
  rpSpeedSel.addEventListener("change", () => {
    if (replayTimer) {
      stopReplayTimer();
      rpPlayBtn.textContent = t("Pause");
      replayTimer = setInterval(() => stepReplay(1), Number(rpSpeedSel.value) || 800);
    }
  });
  rpExitBtn.addEventListener("click", exitReplay);
  syncReplayBtns();

  // Multi-chart split layout (1x1, 1x2, 2x1, 2x2)
  let currentLayout = "1x1";
  const DEFAULT_SPLIT_SYMS = ["BTC-USD", "ETH-USD", "US:AAPL", "US:SPY"];
  function setSplitLayout(mode) {
    currentLayout = mode;
    layoutPop.querySelectorAll("[data-layout]").forEach((b) => b.classList.toggle("active", b.dataset.layout === mode));
    layoutBtn.classList.toggle("active", mode !== "1x1");
    closeAllPopovers();
    if (mode === "1x1") {
      document.body.classList.remove("split-mode");
      splitGrid.hidden = true;
      splitGrid.innerHTML = "";
      scheduleHeaderOverflow(true);
      resize();
      if (liveEnabled && hasLiveFeed()) startLive();
      return;
    }
    document.body.classList.add("split-mode");
    scheduleHeaderOverflow(true);
    stopLiveTimersAndAbort(); closeWs();
    const count = mode === "2x2" ? 4 : 2;
    const saved = lsGet("tv.splitPanes", DEFAULT_SPLIT_SYMS);
    const syms = [activeSymbol.id];
    for (const s of [...saved, ...DEFAULT_SPLIT_SYMS]) {
      if (!syms.includes(s) && syms.length < count) syms.push(s);
    }
    lsSet("tv.splitPanes", syms);
    const baseHref = window.location.href.split("#")[0].split("?")[0];
    splitGrid.className = `g-${mode}`;
    splitGrid.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const sym = resolveInitialSymbol(syms[i]);
      const tok = encodeURIComponent(urlTokenForSymbol(sym)).replace(/%3A/gi, ":");
      const fr = document.createElement("iframe");
      fr.src = `${baseHref}?embed=1#${tok}`;
      fr.title = sym.label;
      splitGrid.appendChild(fr);
    }
    splitGrid.hidden = false;
  }
  if (layoutBtn) {
    layoutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = layoutPop.hidden;
      if (open) dockPopoverIfOverflowed(layoutPop);
      closeAllPopovers(open ? layoutPop : null);
      layoutPop.hidden = !open;
      layoutBtn.setAttribute("aria-expanded", String(open));
    });
    layoutPop.querySelectorAll("[data-layout]").forEach((b) => b.addEventListener("click", () => setSplitLayout(b.dataset.layout)));
  }
  if (stateBtn && statePop) {
    stateBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = statePop.hidden;
      if (open) dockPopoverIfOverflowed(statePop);
      closeAllPopovers(open ? statePop : null);
      statePop.hidden = !open;
      stateBtn.setAttribute("aria-expanded", String(open));
      if (open) {
        syncServerStatusUi();
        if (typeof fetchDesktopLanSyncStatus === "function") fetchDesktopLanSyncStatus();
        if (typeof fetchDesktopGhSyncStatus === "function") fetchDesktopGhSyncStatus();
      }
    });
    statePop.addEventListener("click", (e) => e.stopPropagation());
    if (stateExportBtn) stateExportBtn.addEventListener("click", () => exportSettingsJson());
    if (stateImportBtn) stateImportBtn.addEventListener("click", () => importSettingsJsonFile());
  }

  // Snapshot PNG
  snapBtn.addEventListener("click", () => {
    try {
      const off = document.createElement("canvas");
      off.width = canvas.width; off.height = canvas.height;
      const sctx = off.getContext("2d");
      sctx.fillStyle = "#ffffff"; sctx.fillRect(0, 0, off.width, off.height);
      sctx.drawImage(canvas, 0, 0);
      if (overlayCanvas && overlayCanvas !== canvas) sctx.drawImage(overlayCanvas, 0, 0);
      sctx.scale(dpr, dpr);
      const last = REAL_N > 0 ? DATA[REAL_N - 1] : null;
      const wmSym = replayBlind ? "Blind Replay" : activeSymbol.label;
      const wm = `${wmSym} \u00b7 ${timeframe}` + (last ? ` \u00b7 ${fmtPriceFull(last[4])} \u00b7 ${formatBarLabel(last, timeframe, true)}` : "");
      sctx.font = `600 12px ${COLORS.mono}`;
      sctx.fillStyle = "rgba(15, 23, 42, 0.45)";
      sctx.fillText(wm, 12, 18);
      const fname = replayBlind
        ? `blind-replay_${timeframe}.png`
        : `${activeSymbol.label.replace(/[^A-Z0-9._-]/gi, "-")}_${timeframe}_${utcTodayIso()}.png`;
      const dataUrl = off.toDataURL("image/png");
      if (typeof androidSaveDataUrl === "function" && androidSaveDataUrl(fname, dataUrl)) {
        showToast(`Saved ${fname}`);
        return;
      }
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = fname;
      a.click();
      showToast(`Saved ${a.download}`);
    } catch (_) {
      showToast("Could not export snapshot");
    }
  });

  // Fullscreen, User Guide, Language & Auto-scale
  function openUserGuide() {
    closeAllPopovers();
    const rel = isZh() ? "docs/user_guide_zh.html" : "docs/user_guide.html";
    if (typeof androidOpenUserGuide === "function" && androidOpenUserGuide(rel)) return;
    let url = rel;
    try {
      url = new URL(rel, window.location.href).href;
    } catch (_) {}
    window.open(url, "_blank", "noopener,noreferrer");
  }
  if (guideBtn) {
    guideBtn.addEventListener("click", () => openUserGuide());
  }
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      closeAllPopovers();
      cycleThemeMode();
    });
  }
  if (langBtn) {
    langBtn.addEventListener("click", () => {
      closeAllPopovers();
      setUiLang(isZh() ? "en" : "zh", true);
    });
  }
  if (fsBtn) {
    fsBtn.addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    });
  }
  if (adjBtn) adjBtn.addEventListener("click", () => toggleAdjDiv());
  autoBtn.addEventListener("click", () => { autoScale = true; syncButtons(); scheduleDraw(); });

  // Go to date
  gotoBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (replayBlind) { showToast("Go to date is hidden during Blind Replay"); return; }
    const open = gotoPop.hidden;
    closeAllPopovers();
    if (open) {
      gotoPop.hidden = false;
      gotoInput.value = REAL_N > 0 ? (isHourly(timeframe) ? isoFromTs(DATA[REAL_N - 1][8]) : DATA[REAL_N - 1][0]).slice(0, 10) : utcTodayIso();
      gotoInput.focus();
    }
  });
  function jumpToDate(iso) {
    if (!iso || REAL_N === 0) return;
    const targetTs = tsFromDateIso(iso);
    const idx = findTsIndex(targetTs);
    const span = viewEnd - viewStart;
    [viewStart, viewEnd] = clampView(idx - span * 0.5, idx + span * 0.5);
    closeAllPopovers();
    scheduleDraw();
  }
  gotoGoBtn.addEventListener("click", () => jumpToDate(gotoInput.value));
  gotoInput.addEventListener("keydown", (e) => { if (e.key === "Enter") jumpToDate(gotoInput.value); else if (e.key === "Escape") closeAllPopovers(); });

  // Live clock (paused while tab is hidden to avoid background timer churn)
  function tickClock() {
    if (document.hidden) return;
    if (sbClockEl) sbClockEl.textContent = formatLocalClock(new Date());
  }
  tickClock();
  setInterval(tickClock, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tickClock(); });
