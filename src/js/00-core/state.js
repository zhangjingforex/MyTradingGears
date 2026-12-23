  let autoScale = true;
  let manualLo = 0;
  let manualHi = 1;

  const COMPARE_COLORS = ["#0284c7", "#d97706", "#db2777", "#0d9488"];
  let compareList = [];
  let activeCompareAxisId = null;
  let prevScaleBeforeCompare = null;
  let dragCmpRef = null;

  let replayActive = false;
  let replayPicking = false;
  let replayLoading = false;
  let replaySwitchingSym = false;
  let replayBlind = false;
  let replayPriceScale = 1;
  let replayVolScale = 1;
  let replayAnchorTs = null;
  let replayAnchorDailyIdx = -1;
  let blindDrawings = [];
  let replayRandGen = 0;
  let replayCutoffTs = null;
  let replayCutoffHourly = false;
  let replayTimer = null;
  const isReplayBusy = () => replayActive || replayPicking || replaySwitchingSym || replayLoading;

  const EMA_SPECS = [
    { p: 9, color: "#0d9488" },
    { p: 21, color: "#2563eb" },
    { p: 50, color: "#d97706" },
    { p: 200, color: "#be123c" },
  ];
  let haData = [];
  let bbData = { upper: [], mid: [], lower: [] };
  let emaData = [[], [], [], []];
  let vwapData = [];
  let stData = { val: [], dir: [] };
  let rsiData = [];
  let stochData = { k: [], d: [] };
  let atrData = [];
  let lastDrawCtx = null;
  let activeDataHasVol = false;
  let openCandleIdx = null;
  let panClickCand = null;

  // Placeholder hooks populated by drawing/alert/replay sections below
  let _drawBehindBars = null;
  let _drawBehindPaneNotes = null;
  let _drawUnderCross = null;
  let _drawNotes = null;
  let _drawAlerts = null;
  let _drawPaperOverlay = null;
  let _drawMeasure = null;
  let _drawReplayGuide = null;
  const PAPER_DEFAULT_BALANCE = 100000;
  let paperStartBalance = PAPER_DEFAULT_BALANCE;
  let paperOrderType = "market";
  let paperPickTarget = null;
  let paperPrevSideState = null;
  let paper = {
    startBalance: PAPER_DEFAULT_BALANCE,
    realizedPnl: 0,
    peakEquity: PAPER_DEFAULT_BALANCE,
    maxDdPct: 0,
    nextId: 1,
    pos: null,
    orders: [],
    trades: [],
    fills: [],
    undoStack: [],
  };
  let _checkAlerts = null;
  let _updateStats = null;
  let _onSymbolChangedTv = null;
  let _onActiveQuoteFlushed = null;
  let _isWatchlistOwnedCnbc = null;
  let _getWlPrevClose = null;
  let _getWlLiveQuote = null;
  let _onCbPrevCloseUpdated = null;
  let _onNotesChanged = null;
  let _onNoteActiveChanged = null;
  let _openConfirmModal = null;
  let _closeNoteDeleteConfirm = null;
  let pendingFocusNote = null; // { symId, id, tf, ts, pane }
  let jumpingToNote = false;

  let width = 0;
  let height = 0;
  let dpr = window.devicePixelRatio || 1;

  // Visible index window [viewStart, viewEnd), in bar-index units (can be fractional).
  let viewStart = 0;
  let viewEnd = N;
  let pendingZoomSpan = null;
  let userZoomBars = null;
  let scaleMode = DEFAULT_SCALE;
  const MA_MIN_PERIOD = 1;
  const MA_MAX_PERIOD = 10000;
  const HOURLY_MA_PERIODS = [8, 32, 128, 512, 2048];
  const DAILY_MA_PERIODS = [7, 30, 91, 182, 365];
  const DAILY_5D_MA_PERIODS = [5, 21, 63, 126, 252];
  const WEEKLY_MA_PERIODS = [4, 13, 26, 52, 208];
  const MONTHLY_MA_PERIODS = [6, 24, 48, 96, 192];
  const MA_TF_GROUPS = [
    { key: "hourly",  label: "Hourly",    short: "1H\u201312H", tfs: ["1H", "2H", "3H", "4H", "6H", "8H", "12H"], defaults: HOURLY_MA_PERIODS },
    { key: "daily",   label: "Daily",     short: "1D\u20134D",  tfs: ["1D", "2D", "3D", "4D"],                    defaults: DAILY_MA_PERIODS },
    { key: "weekly",  label: "Weekly",    short: "1W\u20133W",  tfs: ["1W", "2W", "3W"],                          defaults: WEEKLY_MA_PERIODS },
    { key: "monthly", label: "Monthly+",  short: "1M\u20131Y",  tfs: ["1M", "2M", "3M", "4M", "6M", "1Y"],        defaults: MONTHLY_MA_PERIODS },
  ];
  const DAILY_MA_TF_SET = new Set(["1D", "2D", "3D", "4D"]);
  const DEFAULT_MA_PERIODS_BY_TF = {};
  for (const grp of MA_TF_GROUPS) {
    for (const tf of grp.tfs) {
      DEFAULT_MA_PERIODS_BY_TF[tf] = grp.defaults.slice();
    }
  }
  const MA_PERIOD_OVERRIDES = {};
  function clampMaPeriod(v, fallback) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(MA_MIN_PERIOD, Math.min(MA_MAX_PERIOD, n));
  }
  function isFiveDaySymbol(sym = activeSymbol) {
    if (!sym || sym.crypto7d) return false;
    return Boolean(sym.kind === "stock" || sym.kind === "stock_idx" || sym.kind === "fx" || sym.kind === "fut" || sym.id === "US_FNG");
  }
  function isDailyMaTf(tf) {
    return DAILY_MA_TF_SET.has(tf);
  }
  function maStoreKey(tf, sym = activeSymbol) {
    return isDailyMaTf(tf) && isFiveDaySymbol(sym) ? `${tf}:5` : tf;
  }
  function defaultMaPeriodsFor(tf, sym = activeSymbol) {
    if (isDailyMaTf(tf) && isFiveDaySymbol(sym)) return DAILY_5D_MA_PERIODS;
    return DEFAULT_MA_PERIODS_BY_TF[tf] || null;
  }
  function getMaPeriods(tf, sym = activeSymbol) {
    const ov = MA_PERIOD_OVERRIDES[maStoreKey(tf, sym)];
    if (ov) return ov;
    return defaultMaPeriodsFor(tf, sym);
  }
  function setMaPeriodsFor(tf, arr, sym = activeSymbol) {
    const def = defaultMaPeriodsFor(tf, sym);
    if (!def) return;
    const key = maStoreKey(tf, sym);
    if (!arr || arr.every((p, k) => p === def[k])) delete MA_PERIOD_OVERRIDES[key];
    else MA_PERIOD_OVERRIDES[key] = arr.slice();
  }
  function reloadMaPeriodsFromStorage() {
    for (const k of Object.keys(MA_PERIOD_OVERRIDES)) delete MA_PERIOD_OVERRIDES[k];
    const savedMaPeriods = lsGet("tv.maPeriods", null);
    if (savedMaPeriods && typeof savedMaPeriods === "object") {
      for (const [key, arr] of Object.entries(savedMaPeriods)) {
        if (!Array.isArray(arr)) continue;
        const is5d = key.endsWith(":5");
        const tf = is5d ? key.slice(0, -2) : key;
        if (is5d && !isDailyMaTf(tf)) continue;
        const def = is5d ? DAILY_5D_MA_PERIODS : DEFAULT_MA_PERIODS_BY_TF[tf];
        if (!def) continue;
        const cleaned = def.map((defP, k) => clampMaPeriod(arr[k], defP));
        if (cleaned.some((p, k) => p !== def[k])) MA_PERIOD_OVERRIDES[key] = cleaned;
      }
    }
  }
  reloadMaPeriodsFromStorage();
  function maGroupForTf(tf) {
    return MA_TF_GROUPS.find((g) => g.tfs.includes(tf)) || MA_TF_GROUPS[1];
  }
  function isMaTfCustom(tf, sym = activeSymbol) {
    return Object.prototype.hasOwnProperty.call(MA_PERIOD_OVERRIDES, maStoreKey(tf, sym));
  }
  function countCustomMaTfs(sym = activeSymbol) {
    let n = 0;
    for (const tf of Object.keys(DEFAULT_MA_PERIODS_BY_TF)) if (isMaTfCustom(tf, sym)) n++;
    return n;
  }
  function saveMaPeriods(changedKeys = null) {
    if (Array.isArray(changedKeys) && changedKeys.length) {
      const stored = lsGet("tv.maPeriods", {});
      const next = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
      const mergeSub = {};
      const unsetKeys = [];
      for (const k of changedKeys) {
        if (Object.prototype.hasOwnProperty.call(MA_PERIOD_OVERRIDES, k)) {
          const copy = MA_PERIOD_OVERRIDES[k].slice();
          next[k] = copy;
          mergeSub[k] = copy;
        } else {
          delete next[k];
          unsetKeys.push(k);
        }
      }
      for (const k of Object.keys(MA_PERIOD_OVERRIDES)) delete MA_PERIOD_OVERRIDES[k];
      Object.assign(MA_PERIOD_OVERRIDES, next);
      if (lsSet("tv.maPeriods", next, { skipServer: true })) {
        if (Object.keys(mergeSub).length) queueServerMerge("tv.maPeriods", mergeSub);
        if (unsetKeys.length) queueServerUnset("tv.maPeriods", unsetKeys);
      }
      return;
    }
    lsSet("tv.maPeriods", { ...MA_PERIOD_OVERRIDES });
  }
  let showMa = lsGet("tv.showMa", true) !== false;
  const MAS = [
    { name: "MA1", period: 7,   color: "#ca8a04", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA2", period: 30,  color: "#0284c7", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA3", period: 91,  color: "#ea580c", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA4", period: 182, color: "#db2777", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
    { name: "MA5", period: 365, color: "#1e293b", enabled: true, values: [], btn: null, lblEl: null, valEl: null },
  ];
  function loadMaEnabledFromStorage() {
    const saved = lsGet("tv.maEnabled", null);
    for (let i = 0; i < MAS.length; i++) {
      MAS[i].enabled = Array.isArray(saved) && typeof saved[i] === "boolean" ? saved[i] : true;
    }
  }
  function saveMaEnabled() {
    lsSet("tv.maEnabled", MAS.map((m) => Boolean(m.enabled)));
  }
  loadMaEnabledFromStorage();
  // Crosses: { idx, fast, slow, bull } for all pairs (filtered by enabled at draw time).
  let maCrosses = [];
  let maPairPrevSign = [];
  let volMa = [];
  let showMacd = lsGet("tv.showMacd", true) !== false;
  let adjDiv = lsGet("tv.adjDiv", true) !== false;
  let macd = { emaFast: [], emaSlow: [], line: [], signal: [], hist: [] };
  // MACD cross pairs: 0 = MACD × Signal, 1 = MACD × 0, 2 = Signal × 0
  const MACD_CROSS_META = [
    { aName: "MACD",   aColor: COLORS.macd,   bName: "Signal", bColor: COLORS.signal },
    { aName: "MACD",   aColor: COLORS.macd,   bName: "0",      bColor: COLORS.muted },
    { aName: "Signal", aColor: COLORS.signal, bName: "0",      bColor: COLORS.muted },
  ];
  let macdCrosses = [];
  let macdPairPrevSign = [0, 0, 0];
  function loadSavedSignalMode() {
    const v = lsGet("tv.signalMode", DEFAULT_SIGNAL);
    if (typeof v !== "string") return DEFAULT_SIGNAL;
    if (sigSelect && Array.from(sigSelect.options).some((o) => o.value === v)) return v;
    return DEFAULT_SIGNAL;
  }
  function loadSavedScaleMode() {
    const v = lsGet("tv.scaleMode", DEFAULT_SCALE);
    return v === "log" || v === "linear" || v === "pct" ? v : DEFAULT_SCALE;
  }
  let signalMode = loadSavedSignalMode();
  let strategySignals = [];
  let strategyStatus = "";

  let hoverIdx = null;
  let mouseX = null;
  let mouseY = null;
  let isDragging = false;
  let dragStartX = 0;
  let dragOrigStart = 0;
  let dragOrigEnd = 0;
  let rafId = 0;
