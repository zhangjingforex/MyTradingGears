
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
  updateNoteTabCount();
  syncServerStatusUi();
  initLinkedFileOnBoot();
  snapshotLsKeys();
  resize();
