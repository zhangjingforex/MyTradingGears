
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
  }
  if (!IS_EMBED && sidePanel) {
    const savedPanel = lsGet("tv.sidePanel", null);
    if (savedPanel && savedPanel.open) {
      openSidePanel(normalizeSideTab(savedPanel.tab), false);
    }
  }
  _onLangChanged = () => {
    if (liveLabelEl && liveLabelEl.dataset.rawLabel) {
      liveLabelEl.textContent = t(liveLabelEl.dataset.rawLabel);
    }
    syncDrawPrefsUi();
    syncDrawBar();
    syncButtons();
    syncFxUi();
    syncChartTypeUi();
    if (typeof syncProjUi === "function") syncProjUi(true);
    if (typeof syncAnomPillUi === "function") syncAnomPillUi();
    syncServerStatusUi();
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
    lastHintText = "";
    scheduleHeaderOverflow(true);
    scheduleDraw(true);
  };

  syncLangBtnUi();
  applyI18nToDom(document);
  updateNoteTabCount();
  syncServerStatusUi();
  initLinkedFileOnBoot();
  snapshotLsKeys();
  resize();
