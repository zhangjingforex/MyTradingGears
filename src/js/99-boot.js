
  initMaLegend();
  syncFxUi();
  let _stageResizeRaf = 0;
  new ResizeObserver(() => {
    if (_stageResizeRaf) return;
    _stageResizeRaf = requestAnimationFrame(() => {
      _stageResizeRaf = 0;
      resize();
    });
  }).observe(stage);
  scaleMode = loadSavedScaleMode();
  timeframe = DEFAULT_TIMEFRAME;
  setSymbol(readSymbolFromUrl() || DEFAULT_SYMBOL, true);
  if (!IS_EMBED) {
    setTimeout(triggerDailyDividendRefresh, 2500);
    divBgTimer = setInterval(triggerDailyDividendRefresh, DIV_BG_POLL_MS);
    setTimeout(() => {
      if (typeof backfillCachedIndicators === "function" && !(typeof syncRunning !== "undefined" && syncRunning)) {
        backfillCachedIndicators().then((res) => {
          if (res && res.updated > 0 && typeof refreshSyncCacheStats === "function") refreshSyncCacheStats();
        }).catch(() => {});
      }
    }, 6000);
  }
  if (!IS_EMBED && sidePanel) {
    if (typeof initAndroidAppUi === "function" && typeof isAndroidApp === "function" && isAndroidApp()) {
      initAndroidAppUi();
    } else {
      const savedPanel = lsGet("tv.sidePanel", null);
      if (savedPanel && savedPanel.open) {
        openSidePanel(normalizeSideTab(savedPanel.tab), false);
      }
    }
  }
  _onLangChanged = () => {
    if (liveLabelEl && liveLabelEl.dataset.rawLabel) {
      liveLabelEl.textContent = t(liveLabelEl.dataset.rawLabel);
    }
    syncDrawPrefsUi();
    if (typeof syncPatternToolBtn === "function") syncPatternToolBtn();
    syncDrawBar();
    syncButtons();
    syncFxUi();
    syncChartTypeUi();
    if (typeof syncProjUi === "function") syncProjUi(true);
    if (typeof syncAnomPillUi === "function") syncAnomPillUi();
    syncServerStatusUi();
    if (typeof syncThemeBtnUi === "function") syncThemeBtnUi();
    syncWlSelectorLabel();
    renderWatchlist();
    updateStatsBox();
    renderNoteList();
    renderAlerts();
    if (typeof renderTradeHistoryList === "function") renderTradeHistoryList();
    if (typeof renderPaperPanel === "function") renderPaperPanel();
    const openD = activeNoteDraw();
    if (openD && !editingNoteDraw) syncNotePopoverStyle(openD);
    if (corrModal && !corrModal.hidden && typeof renderCorrCharts === "function") renderCorrCharts();
    if (volModal && !volModal.hidden && typeof renderVolCharts === "function") renderVolCharts();
    if (typeof syncScreenerLangUi === "function") syncScreenerLangUi();
    if (typeof syncDataSyncLangUi === "function") syncDataSyncLangUi();
    if (typeof syncSymbolInfoLangUi === "function") syncSymbolInfoLangUi();
    lastHintText = "";
    if (typeof syncAndroidLangUi === "function") syncAndroidLangUi();
    if (typeof arrangePop !== "undefined" && arrangePop && !arrangePop.hidden && typeof renderArrangeToolbarList === "function") renderArrangeToolbarList();
    scheduleHeaderOverflow(true);
    scheduleDraw(true);
  };

  syncLangBtnUi();
  applyI18nToDom(document);
  updateNoteTabCount();
  if (!IS_EMBED && typeof _checkNoteAlerts === "function") {
    _checkNoteAlerts();
    setInterval(_checkNoteAlerts, 10000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) _checkNoteAlerts();
    });
  }
  if (!IS_EMBED && typeof syncAndroidNoteAlerts === "function") {
    syncAndroidNoteAlerts();
  }
  syncServerStatusUi();
  initLinkedFileOnBoot();
  if (typeof initLanSyncOnBoot === "function") initLanSyncOnBoot();
  if (typeof initGhSyncOnBoot === "function") initGhSyncOnBoot();
  snapshotLsKeys();
  resize();
