  // Lazy data-block loaders (<script type="application/json|text/plain"> avoid V8 boot AST/parse overhead)
  function readDataBlockText(id) {
    const el = document.getElementById(id);
    return el ? el.textContent : "";
  }
  let _indicesRawCache = null;
  function getIndicesRaw() {
    if (_indicesRawCache === null) {
      const txt = readDataBlockText("data-indices").trim();
      try { _indicesRawCache = txt ? JSON.parse(txt) : []; } catch (_) { _indicesRawCache = []; }
    }
    return _indicesRawCache;
  }
  let _benchmarksRawCache = null;
  function getBenchmarksRaw() {
    if (_benchmarksRawCache === null) {
      const txt = readDataBlockText("data-benchmarks").trim();
      try { _benchmarksRawCache = txt ? JSON.parse(txt) : []; } catch (_) { _benchmarksRawCache = []; }
    }
    return _benchmarksRawCache;
  }
  function getStocksRaw() { return readDataBlockText("data-stocks"); }
  function getHkcnStocksRaw() { return readDataBlockText("data-hkcn-stocks"); }
  // Backwards-compatible lazy getters via Proxy/getters where modules read INDICES_RAW/BENCHMARKS_RAW
  const EMBEDDED_DATA = {
    get indices() { return getIndicesRaw(); },
    get benchmarks() { return getBenchmarksRaw(); },
    get stocks() { return getStocksRaw(); },
    get hkcnStocks() { return getHkcnStocksRaw(); },
  };
  const DEFAULT_SYMBOL = __DEFAULT_SYMBOL_JSON__;
  // Active symbol's raw daily UTC candles & lazily fetched 1H UTC candles (swapped on setSymbol).
  let DAILY = [];
  let HOURLY = [];
  const DEFAULT_TIMEFRAME = __DEFAULT_TIMEFRAME_JSON__;
  const DEFAULT_SCALE = __DEFAULT_SCALE_JSON__;
  const DEFAULT_SIGNAL = __DEFAULT_SIGNAL_JSON__;

  const EARLIEST_TS = 1437350400; // 2015-07-20T00:00:00Z (Coinbase BTC-USD)
  const STOCK_HOURLY_EARLIEST_TS = 1262304000; // 2010-01-01T00:00:00Z (lazy-loaded; stops on empty)
  // First year after US Standard Time (1883-11-18); pre-1884 triggers a CNBC LMT +00:03:58 offset bug shifting dates back 1 day.
  const CNBC_DAILY_EARLIEST = "18840101000000";
  const QQ_DAILY_EARLIEST = "1900-01-01";
  const HOUR_SEC = 3600;
  const DAY_SEC = 86400;

  const TF_META = {
    "1H":  { name: "1-Hour",    kind: "hourly", unit: "hour",    step: 1,  hours: 1,       days: 1 / 24,   minBars: 10, defaultBars: 168 },
    "2H":  { name: "2-Hour",    kind: "hourly", unit: "hour",    step: 2,  hours: 2,       days: 2 / 24,   minBars: 10, defaultBars: 168 },
    "3H":  { name: "3-Hour",    kind: "hourly", unit: "hour",    step: 3,  hours: 3,       days: 3 / 24,   minBars: 10, defaultBars: 200 },
    "4H":  { name: "4-Hour",    kind: "hourly", unit: "hour",    step: 4,  hours: 4,       days: 4 / 24,   minBars: 10, defaultBars: 180 },
    "6H":  { name: "6-Hour",    kind: "hourly", unit: "hour",    step: 6,  hours: 6,       days: 6 / 24,   minBars: 10, defaultBars: 180 },
    "8H":  { name: "8-Hour",    kind: "hourly", unit: "hour",    step: 8,  hours: 8,       days: 8 / 24,   minBars: 10, defaultBars: 180 },
    "12H": { name: "12-Hour",   kind: "hourly", unit: "hour",    step: 12, hours: 12,      days: 12 / 24,  minBars: 10, defaultBars: 180 },
    "1D":  { name: "Daily",     kind: "daily",  unit: "day",     step: 1,  hours: 24,      days: 1,        minBars: 10, defaultBars: 365 },
    "2D":  { name: "2-Day",     kind: "daily",  unit: "day",     step: 2,  hours: 48,      days: 2,        minBars: 10, defaultBars: 200 },
    "3D":  { name: "3-Day",     kind: "daily",  unit: "day",     step: 3,  hours: 72,      days: 3,        minBars: 10, defaultBars: 240 },
    "4D":  { name: "4-Day",     kind: "daily",  unit: "day",     step: 4,  hours: 96,      days: 4,        minBars: 10, defaultBars: 240 },
    "1W":  { name: "Weekly",    kind: "daily",  unit: "week",    step: 1,  hours: 168,     days: 7,        minBars: 10, defaultBars: 160 },
    "2W":  { name: "2-Week",    kind: "daily",  unit: "week",    step: 2,  hours: 336,     days: 14,       minBars: 10, defaultBars: 140 },
    "3W":  { name: "3-Week",    kind: "daily",  unit: "week",    step: 3,  hours: 504,     days: 21,       minBars: 10, defaultBars: 220 },
    "1M":  { name: "Monthly",   kind: "daily",  unit: "month",   step: 1,  hours: 730.5,   days: 30.4375,  minBars: 10, defaultBars: 200 },
    "2M":  { name: "2-Month",   kind: "daily",  unit: "month",   step: 2,  hours: 1461,    days: 60.875,   minBars: 10, defaultBars: 200 },
    "3M":  { name: "3-Month",   kind: "daily",  unit: "month",   step: 3,  hours: 2191.5,  days: 91.3125,  minBars: 4,  defaultBars: 200 },
    "4M":  { name: "4-Month",   kind: "daily",  unit: "month",   step: 4,  hours: 2922,    days: 121.75,   minBars: 4,  defaultBars: 200 },
    "6M":  { name: "6-Month",   kind: "daily",  unit: "month",   step: 6,  hours: 4383,    days: 182.625,  minBars: 4,  defaultBars: 200 },
    "1Y":  { name: "Yearly",    kind: "daily",  unit: "year",    step: 1,  hours: 8766,    days: 365.25,   minBars: 3,  defaultBars: 200 },
  };
  const ALL_TFS = Object.keys(TF_META);

  // Active resampled candles: [keyIso, open, high, low, close, volume, startKey, endKey, tsSec]
  // DATA holds REAL_N actual candles followed by activeProjCount() projected candles.
  const DEFAULT_PROJ_ENABLED = true;
  const DEFAULT_PROJ_COUNT = 3;
  const DEFAULT_PROJ_TARGET = null;
  const DEFAULT_PROJ_WAVE = "line";
  const MAX_PROJ_BARS = 400;
  // Elliott wave forms: pts are [u, p, label] where u in (0, 1] is normalized bar fraction
  // and p is normalized log-price progress (0 = basePrice, 1 = target).
  const PROJ_WAVES = {
    line:     { id: "line",     label: "Straight",          short: "Straight", kind: "",                       minBars: 1, pts: null },
    impulse:  { id: "impulse",  label: "Impulse 1\u20135",  short: "Impulse",  kind: "Motive \u00b7 5 waves",     minBars: 5, pts: [
      [0.20, 1.000 / 2.382, "1"],
      [0.32, 0.382 / 2.382, "2"],
      [0.62, 2.000 / 2.382, "3"],
      [0.80, 1.382 / 2.382, "4"],
      [1.00, 1.0,           "5"],
    ] },
    diag:     { id: "diag",     label: "Diagonal 1\u20135", short: "Diagonal", kind: "Motive \u00b7 5 waves",     minBars: 5, pts: [
      [0.24, 1.00 / 1.18, "1"],
      [0.42, 0.34 / 1.18, "2"],
      [0.64, 1.12 / 1.18, "3"],
      [0.80, 0.60 / 1.18, "4"],
      [1.00, 1.0,         "5"],
    ] },
    zigzag:   { id: "zigzag",   label: "Zigzag A\u2013C",   short: "Zigzag",   kind: "Correction \u00b7 3 waves", minBars: 3, pts: [
      [0.38, 1.000 / 1.382, "A"],
      [0.62, 0.382 / 1.382, "B"],
      [1.00, 1.0,           "C"],
    ] },
    flat:     { id: "flat",     label: "Flat A\u2013C",     short: "Flat",     kind: "Correction \u00b7 3 waves", minBars: 3, pts: [
      [0.33, 0.90, "A"],
      [0.66, 0.08, "B"],
      [1.00, 1.0,  "C"],
    ] },
    triangle: { id: "triangle", label: "Triangle A\u2013E", short: "Triangle", kind: "Correction \u00b7 5 waves", minBars: 5, pts: [
      [0.24, 2.0 / 1.4, "A"],
      [0.46, 0.4 / 1.4, "B"],
      [0.66, 1.7 / 1.4, "C"],
      [0.84, 0.7 / 1.4, "D"],
      [1.00, 1.0,       "E"],
    ] },
  };
  const projWaveSpec = (id) => (typeof id === "string" && Object.prototype.hasOwnProperty.call(PROJ_WAVES, id) ? PROJ_WAVES[id] : PROJ_WAVES[DEFAULT_PROJ_WAVE]);
  function normalizeProjWavePts(waveId, rawPts) {
    const spec = projWaveSpec(waveId);
    if (!spec || !spec.pts || !Array.isArray(rawPts)) return null;
    const need = spec.pts.length - 1;
    if (rawPts.length !== need) return null;
    const out = new Array(need);
    let prevU = 0;
    for (let i = 0; i < need; i++) {
      const item = rawPts[i];
      if (!Array.isArray(item) || item.length < 2) return null;
      const u = Number(item[0]);
      const p = Number(item[1]);
      if (!Number.isFinite(u) || !Number.isFinite(p)) return null;
      const rem = need - i;
      const cu = Math.max(prevU + 0.0005, Math.min(1 - rem * 0.0005, Math.round(u * 10000) / 10000));
      const cp = Math.max(-50, Math.min(50, Math.round(p * 10000) / 10000));
      out[i] = [cu, cp];
      prevU = cu;
    }
    return out;
  }
  function projWavePtsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i][0] - b[i][0]) > 1e-6 || Math.abs(a[i][1] - b[i][1]) > 1e-6) return false;
    }
    return true;
  }
  function projWavePivots(spec, rawCount, customPts = null) {
    if (!spec || !spec.pts || rawCount < spec.pts.length) return null;
    const pts = spec.pts;
    const m = pts.length;
    const validCustom = customPts && customPts.length === m - 1 ? customPts : null;
    const out = new Array(m);
    let prev = 0;
    for (let i = 0; i < m; i++) {
      const rem = m - 1 - i;
      const u = i === m - 1 ? 1.0 : (validCustom ? validCustom[i][0] : pts[i][0]);
      const p = i === m - 1 ? 1.0 : (validCustom ? validCustom[i][1] : pts[i][1]);
      const ideal = Math.round(u * rawCount);
      const k = i === m - 1 ? rawCount : Math.max(prev + 1, Math.min(rawCount - rem, ideal));
      out[i] = { k, u, p, label: pts[i][2], isPeak: true };
      prev = k;
    }
    for (let i = 0; i < m; i++) {
      const prevP = i === 0 ? 0 : out[i - 1].p;
      const nextP = i === m - 1 ? out[i].p : out[i + 1].p;
      if (out[i].p >= prevP && out[i].p >= nextP) out[i].isPeak = true;
      else if (out[i].p <= prevP && out[i].p <= nextP) out[i].isPeak = false;
      else out[i].isPeak = out[i].p >= prevP;
    }
    return out;
  }
  let projEnabled = DEFAULT_PROJ_ENABLED;
  let projCount = DEFAULT_PROJ_COUNT;
  let projTarget = DEFAULT_PROJ_TARGET;
  let projLegacyPct = 0;
  let projWave = DEFAULT_PROJ_WAVE;
  let projWavePts = null;
  let projBaseTf = DEFAULT_TIMEFRAME;
  let projBySym = {};
  let projFallback = null;
  let projTargetTimer = null;
  let hoverProjPivotIdx = -1;
  let dragProjPivot = null;
  function currentProjBasePrice() {
    if (REAL_N > 0) {
      const c = DATA[REAL_N - 1][4];
      if (Number.isFinite(c) && c > 0) return c;
    }
    return NaN;
  }
  function resolveProjTarget(basePrice, nBase = projCount) {
    if (projTarget !== null && Number.isFinite(projTarget) && projTarget > 0) return projTarget;
    if (projLegacyPct && Number.isFinite(basePrice) && basePrice > 0 && nBase > 0) {
      return basePrice * Math.pow(Math.max(0.01, 1 + projLegacyPct / 100), nBase);
    }
    return null;
  }
  function projForTf(tf = timeframe, basePriceOverride = NaN) {
    const baseMeta = TF_META[projBaseTf] || TF_META[DEFAULT_TIMEFRAME];
    const tgtMeta = TF_META[tf] || baseMeta;
    const basePrice = Number.isFinite(basePriceOverride) && basePriceOverride > 0
      ? basePriceOverride
      : currentProjBasePrice();
    const target = resolveProjTarget(basePrice, projCount);
    const spec = projWaveSpec(projWave);
    if (!baseMeta || !tgtMeta || projCount === 0) {
      return { count: 0, rawCount: 0, baseCount: 0, pct: 0, target, wave: spec.id, wavePts: null, pivots: null, waveResampled: false, waveTooShort: false, scaled: false, coarser: false, approx: false, underOne: false, capped: false, ratio: 1 };
    }
    const scaled = baseMeta !== tgtMeta;
    const ratio = baseMeta.hours / tgtMeta.hours;
    const coarser = scaled && tgtMeta.hours > baseMeta.hours;
    const exactCount = scaled ? projCount * ratio : projCount;
    const underOne = coarser && exactCount < 0.5;
    const rawCount = scaled ? Math.max(1, Math.round(exactCount)) : projCount;
    const approx = coarser && !underOne && Math.abs(exactCount - rawCount) > 1e-6;
    const capped = rawCount > MAX_PROJ_BARS;
    const count = Math.max(1, Math.min(MAX_PROJ_BARS, rawCount));
    let pct = 0;
    if (rawCount > 0 && target !== null && Number.isFinite(basePrice) && basePrice > 0) {
      const factor = Math.pow(target / basePrice, 1 / rawCount);
      const rawPct = (factor - 1) * 100;
      pct = Math.abs(rawPct) < 1e-12 ? 0 : rawPct;
    } else if (projLegacyPct && !Number.isFinite(basePrice)) {
      pct = (Math.pow(Math.max(0.01, 1 + projLegacyPct / 100), projCount / rawCount) - 1) * 100;
    }
    const wavePts = spec.pts ? normalizeProjWavePts(spec.id, projWavePts) : null;
    const pivots = spec.pts ? projWavePivots(spec, rawCount, wavePts) : null;
    const waveResampled = Boolean(spec.pts && !pivots && coarser && projCount >= spec.minBars);
    const waveTooShort = Boolean(spec.pts && rawCount > 0 && !pivots && !waveResampled);
    return { count, rawCount, baseCount: projCount, pct, target, wave: spec.id, wavePts, pivots, waveResampled, waveTooShort, scaled, coarser, approx, underOne, capped, ratio };
  }
  const activeProjCount = (tf = timeframe) => (projEnabled ? projForTf(tf).count : 0);
  let timeframe = DEFAULT_TIMEFRAME;
  let DATA = [];
  let REAL_N = 0;
  let N = 0;
  let MIN_BARS = 1;
  const RIGHT_AXIS_W = 96;
  const CMP_AXIS_W = 86;
  const CB_API = "https://api.exchange.coinbase.com";
  const WS_URL = "wss://ws-feed.exchange.coinbase.com";
  const KRAKEN_API = "https://api.kraken.com/0/public";
  const KRAKEN_WS_URL = "wss://ws.kraken.com/v2";
  const BITSTAMP_OHLC_API = "https://www.bitstamp.net/api/v2/ohlc";
  const BITSTAMP_WS_URL = "wss://ws.bitstamp.net";
  const BINANCE_US_API = "https://api.binance.us/api/v3";
  const BINANCE_US_WS_URL = "wss://stream.binance.us:9443/ws";
  const BINANCE_VISION_API = "https://data-api.binance.vision/api/v3";
  const OKX_API = "https://www.okx.com/api/v5/market";
  const COINGECKO_GLOBAL_API = "https://api.coingecko.com/api/v3/global";
  const SPOT_SOURCE_LABEL = { coinbase: "Coinbase", kraken: "Kraken", bitstamp: "Bitstamp", binanceus: "Binance.US", binance: "Binance", okx: "OKX" };
  const CB_STALE_TRADE_MS = 90000;
  const CB_HEALTH_UP_TTL_MS = 20000;
  const CB_HEALTH_DOWN_TTL_MS = 10000;
  const CB_RECOVERY_PROBE_MS = 30000;
  const SPOT_FETCH_TIMEOUT_MS = 8000;
  let activeSpotSource = "coinbase";
  const cbHealth = { state: "unknown", checkedAt: 0, downSince: 0, reason: "", inFlight: null };
  let cbWsFailCount = 0;
  let cbWsDownUntil = 0;
  let cbRecoveryTimer = null;
  let activeWsProvider = null;
  let wsGotFreshTick = false;
  let _onCoinbaseStatusChange = null;
  const krakenMissing = new Set();
  const bitstampMissing = new Set();
  const binanceUsPairCache = new Map();
  const binanceVisionPairCache = new Map();
  const okxPairCache = new Map();
  const BITSTAMP_BACKFILL = {
    "BTC-USD": { pair: "btcusd", startTs: 1313625600, earliestIso: "2011-08-18" },
    "XRP-USD": { pair: "xrpusd", startTs: 1483228800, earliestIso: "2017-01-01" },
  };
  const CNBC_BARS_API = "https://ts-api.cnbc.com/harmony/app/bars";
  const CNBC_QUOTE_API = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol";
  const CNBC_SYMLOOKUP_API = "https://symlookup.cnbc.com/symlookup.do";
  const EM_DATACENTER_API = "https://datacenter.eastmoney.com/securities/api/data/v1/get";
  const QQ_QUOTE_API = "https://qt.gtimg.cn/q=";
  const QQ_DAILY_API = "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get";
  const QQ_HOURLY_API = "https://ifzq.gtimg.cn/appstock/app/kline/mkline";
  const TV_SCAN_API = "https://scanner.tradingview.com/global/scan";
  const CRYPTO_FNG_API = "https://api.alternative.me/fng/?limit=0";
  const US_FNG_CSV_URL = "https://raw.githubusercontent.com/whit3rabbit/fear-greed-data/main/fear-greed.csv";
  const DEFILLAMA_TVL_ALL_API = "https://api.llama.fi/v2/historicalChainTvl";
  const DEFILLAMA_TVL_ETH_API = "https://api.llama.fi/v2/historicalChainTvl/Ethereum";
  const DEFILLAMA_TVL_SOL_API = "https://api.llama.fi/v2/historicalChainTvl/Solana";
  const DEFILLAMA_DEX_VOL_API = "https://api.llama.fi/overview/dexs?excludeTotalDataChart=false&excludeTotalDataChartBreakdown=true";
  const CMC_PUB_ALTSEASON_API = "https://pro-api.coinmarketcap.com/public-api/v1/altcoin-season-index/latest";
  const CMC_PUB_CMC100_API = "https://pro-api.coinmarketcap.com/public-api/v3/index/cmc100-latest";
  const CMC_PUB_CMC20_API = "https://pro-api.coinmarketcap.com/public-api/v3/index/cmc20-latest";
  const FNG_POLL_MS = 15 * 60 * 1000;
  const FNG_CACHE_TTL_MS = 5 * 60 * 1000;
  const COINLORE_GLOBAL_API = "https://api.coinlore.net/api/global/";
  const DEFILLAMA_STABLES_API = "https://stablecoins.llama.fi/stablecoincharts/all";
  const CRYPTO_IDX_POLL_MS = 5000;
  let cryptoIdxSourceLabel = "";
  const CNBC_HOURLY_CHUNK_SEC = 75 * DAY_SEC;
  const cnbcHourlyChunkSec = (sym) => (sym && (sym.kind === "stock" || sym.kind === "stock_idx") ? 140 : 75) * DAY_SEC;
  const CNBC_POLL_REG_MS = 1000;
  const CNBC_POLL_IDLE_MS = 60000;
  const candlesUrl = (productId) => `${CB_API}/products/${encodeURIComponent(productId)}/candles`;
  const MAX_CANDLES_PER_REQ = 300;
  const CHUNK_DELAY_MS = 100;
  const HOURLY_CHUNK_DELAY_MS = 50;
  const FETCH_CONCURRENCY = 3;
  const REST_RECONCILE_MS = 60000;
  const WS_CONNECT_TIMEOUT_MS = 12000;
  const WS_STALE_MS = 35000;
  const BOTTOM_AXIS_H = 28;
  const TOP_PAD = 24;
  const PANE_GAP = 10;
  const VOL_FRAC = 0.21;
  const VOL_MA_PERIOD = 3;
  const MACD_FAST = 12;
  const MACD_SLOW = 26;
  const MACD_SIGNAL = 9;
  const MACD_K_FAST = 2 / (MACD_FAST + 1);
  const MACD_K_SLOW = 2 / (MACD_SLOW + 1);
  const MACD_K_SIG = 2 / (MACD_SIGNAL + 1);

  const COLORS = {
    bg: "#ffffff",
    grid: "#eef2f6",
    zero: "#cbd5e1",
    divider: "#e2e8f0",
    text: "#0f172a",
    muted: "#64748b",
    up: "#089981",
    upSoft: "rgba(8, 153, 129, 0.35)",
    upVol: "rgba(8, 153, 129, 0.28)",
    upLine: "rgba(8, 153, 129, 0.55)",
    down: "#d92d20",
    downFill: "#f8d4d1",
    downSoft: "rgba(217, 45, 32, 0.35)",
    downVol: "rgba(217, 45, 32, 0.26)",
    downLine: "rgba(217, 45, 32, 0.55)",
    macd: "#2563eb",
    signal: "#d97706",
    volMa: "#d97706",
    cross: "rgba(71, 85, 105, 0.45)",
    crossBull: "#047857",
    crossBear: "#b91c1c",
    crossCur: "#1d4ed8",
    estBg: "rgba(148, 163, 184, 0.07)",
    estDivider: "rgba(100, 116, 139, 0.35)",
    estBar: "#475569",
    pillBg: "#1e293b",
    pillText: "#f8fafc",
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  };
