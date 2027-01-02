  // --- Hyperliquid HIP-3 (xyz / TradeXYZ) 24/7 Weekend & Holiday Quotes ---
  // Shows live 24/7 perpetual price discovery during weekend/holiday market closures
  // for supported US stocks/ETFs, indices, commodities, and FX without touching official OHLC bars.
  const HL_INFO_API = "https://api.hyperliquid.xyz/info";
  const HL_DEX = "xyz";
  const HL_POLL_MS = 5000;
  const HL_ACTIVE_POLL_MS = 3000;
  const HL_MIN_VOL_USD = 10000;
  const HL_STALE_MS = 120000;
  const HL_HOURLY_CHUNK_BARS = 5000;

  // Verified scale-matched mappings from MyTradingGears symbol IDs to Hyperliquid xyz coins
  const HL_XYZ_BY_SYM_ID = {
    // Equity & Macro Indices
    ".SPX": "SP500",
    ".NDX": "XYZ100",
    ".N225": "JP225",
    ".KS200": "KR200",
    ".VIX": "VIX",
    ".DXY": "DXY",
    // Futures (CME / NYMEX / COMEX / ICE / LME)
    "FUT:ES1!": "SP500",
    "FUT:NQ1!": "XYZ100",
    "FUT:N2251!": "JP225",
    "FUT:NKD1!": "JP225",
    "FUT:CL1!": "CL",
    "FUT:BRN1!": "BRENTOIL",
    "FUT:NG1!": "NATGAS",
    "FUT:HO1!": "HO",
    "FUT:GC1!": "GOLD",
    "FUT:SI1!": "SILVER",
    "FUT:HG1!": "COPPER",
    "FUT:PL1!": "PLATINUM",
    "FUT:PA1!": "PALLADIUM",
    "FUT:LAL1!": "ALUMINIUM",
    "FUT:UX1!": "URANIUM",
    "FUT:VX1!": "VIX",
    "FUT:DX1!": "DXY",
    // Spot Metals & FX
    "FX:XAUUSD": "GOLD",
    "FX:XAGUSD": "SILVER",
    "FX:XPTUSD": "PLATINUM",
    "FX:XPDUSD": "PALLADIUM",
    "FX:EURUSD": "EUR",
    "FX:USDJPY": "JPY",
    "FX:GBPUSD": "GBP",
    "FX:USDKRW": "KRW",
  };

  // Hyperliquid xyz coins that represent commodities, FX, indices, foreign stocks, or pre-IPO venues
  // and must NEVER auto-match a US equity ticker (e.g., xyz:CL is WTI Oil, not Colgate-Palmolive US:CL).
  const HL_XYZ_NON_US_STOCK_COINS = new Set([
    "CL", "BRENTOIL", "NATGAS", "HO", "GOLD", "SILVER", "COPPER", "PLATINUM", "PALLADIUM",
    "ALUMINIUM", "CORN", "WHEAT", "URANIUM", "TTF",
    "EUR", "JPY", "GBP", "KRW", "DXY", "VIX", "US10Y",
    "SP500", "XYZ100", "JP225", "KR200", "IBOV", "NIFTY",
    "CATL", "SKHX", "SMSN", "TENCENT", "SOFTBANK", "ADVANTEST", "HYUNDAI", "IBIDEN",
    "INNOLIGHT", "KIOXIA", "RELIANCE", "CAMBRICON", "AMEC", "CXMT", "GIGADEV", "MINIMAX",
    "UNITREE", "YMTC", "ZHIPU", "DEEPSEEK", "OPENAI", "ANDURIL", "STRIPE", "REVOLUT",
    "KRAKEN", "KALSHI", "OURA", "SHEIN", "COGNITION", "CRUSOE", "ETCHED", "JIO",
    "H100", "PERP", "POLY", "PURRDAT", "SSI", "THINK", "VOL",
  ]);

  const hlXyzQuotes = new Map(); // coin (uppercase, no "xyz:" prefix) -> { markPx, midPx, oraclePx, prevDayPx, dayNtlVlm, tsMs }
  let hlLastFetchMs = 0;
  let hlInFlight = false;
  let hlBackoff = 0;
  let hlPollTimer = null;
  let hlActiveBackoff = 0;
  let _onHlQuotesUpdated = null;

  function hlXyzCoinForSym(sym) {
    if (!sym || isCrypto7dSym(sym) || sym.kind === "fng" || sym.kind === "mcap") return null;
    if (sym.id && Object.prototype.hasOwnProperty.call(HL_XYZ_BY_SYM_ID, sym.id)) {
      return HL_XYZ_BY_SYM_ID[sym.id];
    }
    if (isUsStockSym(sym)) {
      const tk = String(sym.ticker || (sym.id && sym.id.startsWith("US:") ? sym.id.slice(3) : "")).toUpperCase();
      if (tk && !HL_XYZ_NON_US_STOCK_COINS.has(tk)) return tk;
    }
    return null;
  }

  function isMarketClosedForHl(sym, q = null, nowMs = Date.now()) {
    if (!sym || !hlXyzCoinForSym(sym)) return false;
    const et = getUsEtClock(nowMs);
    if (!et) return false;
    const todayClose = usNyseRegCloseMins(et.dateIso);
    const tomorrowIso = addDaysIso(et.dateIso, 1);
    const tomorrowClose = usNyseRegCloseMins(tomorrowIso);

    if (isUsStockSym(sym)) {
      if (q && isUsRegularMarketOpen(q, nowMs)) return false;
      if (et.wd === 6) return true; // Saturday all day
      if (et.wd === 0) {
        // Sunday until 20:00 ET overnight reopen (or all day if Monday is also a full US holiday)
        return et.mins < 20 * 60 || tomorrowClose === 0;
      }
      if (et.wd === 5) {
        if (todayClose === 0) return true; // Good Friday or Friday full holiday
        const ahEnd = Math.min(20 * 60, todayClose + 4 * 60);
        return et.mins >= ahEnd;
      }
      // Mon-Thu: only on full NYSE/NASDAQ holidays
      if (todayClose === 0) {
        return tomorrowClose === 0 || et.mins < 20 * 60;
      }
      return false;
    }

    if (sym.kind === "stock_idx") {
      if (sym.market === "jp" || sym.market === "kr") {
        if (et.wd === 6) return true;
        if (et.wd === 5 && et.mins >= 17 * 60) return true;
        if (et.wd === 0 && et.mins < 19 * 60) return true;
        return false;
      }
      // US cash indices (.SPX, .NDX, .VIX, .DXY)
      if (et.wd === 6 || et.wd === 0) return true;
      if (todayClose === 0) return true;
      if (et.wd === 5 && et.mins >= 17 * 60) return true;
      return false;
    }

    if (sym.kind === "fut" || sym.kind === "fx") {
      if (et.wd === 6) return true;
      if (et.wd === 5) {
        if (todayClose === 0) return true; // Good Friday / Friday Dec 25 / Friday Jan 1
        return et.mins >= 17 * 60;
      }
      if (et.wd === 0) {
        if (et.mins < 18 * 60) return true;
        if (tomorrowIso.endsWith("-12-25") || tomorrowIso.endsWith("-01-01")) return true;
        return false;
      }
      // Mon-Thu full CME/FX major holidays (Christmas Day, New Year's Day) until 18:00 ET Globex reopen
      if (et.dateIso.endsWith("-12-25") || et.dateIso.endsWith("-01-01")) {
        return et.mins < 18 * 60;
      }
      return false;
    }

    return false;
  }

  function parseHyperliquidMetaAndCtxs(payload, nowMs = Date.now()) {
    const out = new Map();
    if (!Array.isArray(payload) || payload.length < 2) return out;
    const meta = payload[0];
    const ctxs = payload[1];
    const universe = meta && Array.isArray(meta.universe) ? meta.universe : null;
    if (!universe || !Array.isArray(ctxs)) return out;
    const n = Math.min(universe.length, ctxs.length);
    for (let i = 0; i < n; i++) {
      const u = universe[i];
      const c = ctxs[i];
      if (!u || !c || typeof u.name !== "string") continue;
      const rawName = u.name;
      const colonIdx = rawName.indexOf(":");
      const coin = (colonIdx >= 0 ? rawName.slice(colonIdx + 1) : rawName).toUpperCase();
      if (!coin) continue;
      const markPx = Number(c.markPx);
      const midPx = Number(c.midPx);
      const oraclePx = Number(c.oraclePx);
      const prevDayPx = Number(c.prevDayPx);
      const dayNtlVlm = Number(c.dayNtlVlm);
      if (!(Number.isFinite(markPx) && markPx > 0) && !(Number.isFinite(midPx) && midPx > 0)) continue;
      out.set(coin, {
        markPx: Number.isFinite(markPx) && markPx > 0 ? markPx : midPx,
        midPx: Number.isFinite(midPx) && midPx > 0 ? midPx : markPx,
        oraclePx: Number.isFinite(oraclePx) && oraclePx > 0 ? oraclePx : NaN,
        prevDayPx: Number.isFinite(prevDayPx) && prevDayPx > 0 ? prevDayPx : NaN,
        dayNtlVlm: Number.isFinite(dayNtlVlm) && dayNtlVlm >= 0 ? dayNtlVlm : 0,
        tsMs: nowMs,
      });
    }
    return out;
  }

  function hlPickLivePx(entry) {
    if (!entry) return NaN;
    return (
      Number.isFinite(entry.midPx) && entry.midPx > 0 &&
      Number.isFinite(entry.markPx) && entry.markPx > 0 &&
      Math.abs(entry.midPx - entry.markPx) / entry.markPx <= 0.02
    ) ? entry.midPx : entry.markPx;
  }

  function syncHlCatalogFromMap(qMap) {
    if (!qMap || !qMap.size) return;
    const popSet = new Set(HL_XYZ_POPULAR_COINS);
    const extras = [];
    for (const [coin, v] of qMap) {
      const sym = registerHlXyzSym(coin);
      if (!sym) continue;
      if (!popSet.has(coin)) extras.push({ sym, vol: v.dayNtlVlm || 0 });
    }
    extras.sort((a, b) => (b.vol - a.vol) || (a.sym.hlRaw < b.sym.hlRaw ? -1 : 1));
    allHlXyzSymbols = extras.map((x) => x.sym);
    hlProductsFetchState = "loaded";
    if (typeof pickerOpen !== "undefined" && pickerOpen && typeof renderSymbolList === "function") {
      renderSymbolList(true);
    }
  }

  function applyHyperliquidQuotesMap(qMap, nowMs = Date.now()) {
    if (!qMap || !qMap.size) return false;
    hlXyzQuotes.clear();
    for (const [k, v] of qMap) hlXyzQuotes.set(k, v);
    hlLastFetchMs = nowMs;
    syncHlCatalogFromMap(qMap);
    if (liveEnabled && !isReplayBusy() && activeSymbol && isHyperliquidSymbol(activeSymbol)) {
      const ent = hlXyzQuotes.get(activeSymbol.hlRaw);
      if (ent) applyActiveHlQuote(ent, activeSymbol.id, false);
    }
    if (_onHlQuotesUpdated) _onHlQuotesUpdated();
    return true;
  }

  async function loadHlXyzProducts() {
    if (hlProductsFetchState === "loading" || hlProductsFetchState === "loaded") return;
    hlProductsFetchState = "loading";
    if (typeof pickerOpen !== "undefined" && pickerOpen && typeof renderSymbolList === "function") {
      renderSymbolList(false);
    }
    const ok = await refreshHyperliquidQuotes(true);
    if (!ok && hlProductsFetchState === "loading") {
      hlProductsFetchState = "error";
      if (typeof pickerOpen !== "undefined" && pickerOpen && typeof renderSymbolList === "function") {
        renderSymbolList(false);
      }
    }
  }

  async function fetchHlCandles(hlCoin, interval, startMs, endMs, signal = undefined) {
    if (!hlCoin || !interval) return [];
    const body = JSON.stringify({
      type: "candleSnapshot",
      req: {
        coin: hlCoin,
        interval,
        startTime: Math.max(0, Math.floor(startMs)),
        endTime: Math.floor(endMs),
      },
    });
    for (let attempt = 1; attempt <= 3; attempt++) {
      const resp = await fetchWithTimeout(HL_INFO_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal,
        cache: "no-store",
      }, 20000);
      if (resp.ok) {
        const arr = await resp.json();
        if (!Array.isArray(arr)) return [];
        if (interval === "1d") {
          const byDate = new Map();
          for (let i = 0; i < arr.length; i++) {
            const b = arr[i];
            if (!b) continue;
            const tMs = Number(b.t);
            const o = Number(b.o), h = Number(b.h), l = Number(b.l), c = Number(b.c);
            const vRaw = Number(b.v);
            if (!Number.isFinite(tMs) || !Number.isFinite(c) || c <= 0) continue;
            const op = Number.isFinite(o) && o > 0 ? o : c;
            const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
            const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
            const v = Number.isFinite(vRaw) && vRaw >= 0 ? vRaw : 0;
            const dk = new Date(tMs).toISOString().slice(0, 10);
            byDate.set(dk, [dk, op, hi, lo, c, v]);
          }
          return Array.from(byDate.keys()).sort().map((k) => byDate.get(k));
        }
        if (interval === "1h") {
          const byTs = new Map();
          for (let i = 0; i < arr.length; i++) {
            const b = arr[i];
            if (!b) continue;
            const tMs = Number(b.t);
            const o = Number(b.o), h = Number(b.h), l = Number(b.l), c = Number(b.c);
            const vRaw = Number(b.v);
            if (!Number.isFinite(tMs) || !Number.isFinite(c) || c <= 0) continue;
            const ts = Math.floor(tMs / (HOUR_SEC * 1000)) * HOUR_SEC;
            const op = Number.isFinite(o) && o > 0 ? o : c;
            const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
            const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
            const v = Number.isFinite(vRaw) && vRaw >= 0 ? vRaw : 0;
            byTs.set(ts, [ts, op, hi, lo, c, v]);
          }
          return Array.from(byTs.keys()).sort((a, b) => a - b).map((k) => byTs.get(k));
        }
        // Intraday sub-hour candles (5m / 15m) for Android Overview
        const pts = [];
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (!b) continue;
          const tMs = Number(b.t);
          const o = Number(b.o), h = Number(b.h), l = Number(b.l), c = Number(b.c);
          const vRaw = Number(b.v);
          if (!Number.isFinite(tMs) || !Number.isFinite(c) || c <= 0) continue;
          const op = Number.isFinite(o) && o > 0 ? o : c;
          const hi = Number.isFinite(h) && h > 0 ? Math.max(h, op, c) : Math.max(op, c);
          const lo = Number.isFinite(l) && l > 0 ? Math.min(l, op, c) : Math.min(op, c);
          pts.push({
            ts: Math.floor(tMs / 1000),
            o: op,
            h: hi,
            l: lo,
            px: c,
            vol: Number.isFinite(vRaw) && vRaw >= 0 ? vRaw : 0,
          });
        }
        pts.sort((a, b) => a.ts - b.ts);
        return pts;
      }
      if ((resp.status !== 429 && resp.status < 500) || attempt === 3) throw new Error(`HTTP ${resp.status}`);
      await sleep(400 * attempt);
    }
    return [];
  }

  async function ensureHlDaily(symId) {
    const sym = activeSymbol;
    if (!sym || !isHyperliquidSymbol(sym) || sym.id !== symId) return;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";
    dailyProgress = `Loading ${sym.label} history from Hyperliquid\u2026`;
    scheduleDraw();

    try {
      await hydrateDailyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      const isDelta = DAILY.length > 0 && dailyFullyLoaded;
      if (isDelta) {
        dailyProgress = "";
        scheduleDraw();
      }
      const startedMs = Date.now();
      const startMs = isDelta ? tsFromDateIso(addDaysIso(DAILY[DAILY.length - 1][0], -3)) * 1000 : 0;
      const rows = await fetchHlCandles(sym.hlCoin, "1d", startMs, startedMs + DAY_SEC * 1000, controller.signal);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;

      if (!rows.length && DAILY.length === 0) {
        dailyProgress = "";
        dailyError = `No daily data returned for ${sym.label} on Hyperliquid.`;
        if (liveEnabled) setLiveStatus("offline", "Unavailable", dailyError);
        scheduleDraw();
        return;
      }
      if (rows.length) upsertDailyCandles(rows, true, true);
      lastDailyRestSyncMs = startedMs;
      lastSyncTime = formatLocalClock(new Date());
      dailyFullyLoaded = true;
      dailyProgress = "";
      pendingZoomSpan = null;
      scheduleIdbSave("daily", symId, 300);
      refreshTitle(true);
      scheduleDraw();
      if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
        syncHlActiveQuote(false);
        scheduleIdleHourlyPrefetch();
      }
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${sym.label} from Hyperliquid \u2014 check network.`;
        if (liveEnabled && !isReplayBusy()) setLiveStatus("offline", "Offline", `Unable to load ${sym.label} \u00b7 Check network`);
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  async function ensureHlHourly(targetStartTs) {
    const sym = activeSymbol;
    if (!sym || !isHyperliquidSymbol(sym)) return false;
    const symId = sym.id;
    await hydrateHourlyFromIdb(symId);
    if (!activeSymbol || activeSymbol.id !== symId) return false;

    const curHour = nowHourTs();
    const wantStart = Math.max(EARLIEST_TS, Math.floor(targetStartTs / HOUR_SEC) * HOUR_SEC);
    const needRecent = hourlyLatestTs !== null && (curHour - hourlyLatestTs) >= HOUR_SEC;
    const needOlder = !hourlyExhausted && (hourlyEarliestTs === null || wantStart < hourlyEarliestTs);
    if (!needRecent && !needOlder) return true;
    if (hourlyAbort && hourlyTargetStart !== null && hourlyTargetStart <= wantStart && !needRecent) return true;
    cancelHourlyFetch();

    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = wantStart;
    hourlyError = "";
    hourlyProgress = `Loading ${sym.label} hourly bars\u2026`;
    scheduleDraw();

    try {
      const nowMs = Date.now();
      if (needRecent && hourlyLatestTs !== null) {
        const recRows = await fetchHlCandles(sym.hlCoin, "1h", (hourlyLatestTs - HOUR_SEC) * 1000, nowMs + HOUR_SEC * 1000, controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        if (recRows.length) {
          hourlyLatestTs = Math.max(hourlyLatestTs, recRows[recRows.length - 1][0]);
          hourlyEarliestTs = hourlyEarliestTs === null ? recRows[0][0] : Math.min(hourlyEarliestTs, recRows[0][0]);
          lastHourlyRestSyncMs = Date.now();
          upsertHourlyCandles(recRows, true, true);
        }
      }
      if (needOlder) {
        let endMs = hourlyEarliestTs !== null ? (hourlyEarliestTs * 1000 - 1) : (nowMs + HOUR_SEC * 1000);
        for (let step = 0; step < 6; step++) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;
          const chunkStartMs = Math.max(0, endMs - HL_HOURLY_CHUNK_BARS * HOUR_SEC * 1000);
          const rows = await fetchHlCandles(sym.hlCoin, "1h", chunkStartMs, endMs, controller.signal);
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;
          if (!rows.length) {
            hourlyExhausted = true;
            break;
          }
          const prevEarliest = hourlyEarliestTs;
          hourlyEarliestTs = hourlyEarliestTs === null ? rows[0][0] : Math.min(hourlyEarliestTs, rows[0][0]);
          hourlyLatestTs = hourlyLatestTs === null ? rows[rows.length - 1][0] : Math.max(hourlyLatestTs, rows[rows.length - 1][0]);
          lastHourlyRestSyncMs = Date.now();
          upsertHourlyCandles(rows, step === 0, step === 0);
          if (rows.length < HL_HOURLY_CHUNK_BARS - 100 || (prevEarliest !== null && rows[0][0] >= prevEarliest)) {
            hourlyExhausted = true;
            break;
          }
          if (hourlyEarliestTs <= wantStart) break;
          endMs = hourlyEarliestTs * 1000 - 1;
        }
      }
      hourlyProgress = "";
      if (HOURLY.length > 0) {
        scheduleIdbSave("hourly", symId, 300);
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      } else {
        hourlyError = `No hourly bars available for ${sym.label}.`;
      }
      scheduleDraw();
      return true;
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      if (HOURLY.length === 0) hourlyError = `Unable to load ${sym.label} hourly bars.`;
      scheduleDraw();
      return false;
    } finally {
      if (hourlyAbort === controller) { hourlyAbort = null; hourlyTargetStart = null; }
    }
  }

  function stopHlPoll() {
    bgClearTimeout(hlPollTimer);
    hlPollTimer = null;
  }

  function scheduleHlPoll(delayMs = HL_ACTIVE_POLL_MS) {
    bgClearTimeout(hlPollTimer);
    hlPollTimer = null;
    if (!liveEnabled || !activeSymbol || !isHyperliquidSymbol(activeSymbol)) return;
    hlPollTimer = bgSetTimeout(() => {
      hlPollTimer = null;
      if (!liveEnabled || !activeSymbol || !isHyperliquidSymbol(activeSymbol)) return;
      if (IS_EMBED && document.hidden) return;
      syncHlActiveQuote(false);
    }, delayMs);
  }

  function applyActiveHlQuote(entry, symId, reschedule = true) {
    if (isReplayBusy()) return false;
    if (!entry || !activeSymbol || activeSymbol.id !== symId || !isHyperliquidSymbol(activeSymbol)) return false;
    const last = hlPickLivePx(entry);
    if (!Number.isFinite(last) || last <= 0) return false;
    const nowDate = utcTodayIso();

    if (DAILY.length > 0) {
      const lastDaily = DAILY[DAILY.length - 1];
      if (nowDate === lastDaily[0]) {
        const prevH = lastDaily[2], prevL = lastDaily[3], prevC = lastDaily[4];
        if (last > lastDaily[2]) lastDaily[2] = last;
        if (last < lastDaily[3]) lastDaily[3] = last;
        lastDaily[4] = last;
        if (lastDaily[2] !== prevH || lastDaily[3] !== prevL || lastDaily[4] !== prevC) {
          if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(nowDate, timeframe)) {
            const bar = DATA[REAL_N - 1];
            if (last > bar[2]) bar[2] = last;
            if (last < bar[3]) bar[3] = last;
            bar[4] = last;
            bumpGranularityVer(false, true);
            patchTailIndicators(last);
          } else if (!isHourly(timeframe)) {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          } else {
            bumpGranularityVer(false, false);
          }
        }
      } else if (nowDate > lastDaily[0]) {
        upsertDailyCandles([[nowDate, last, last, last, last, 0]]);
      }
    }

    if (HOURLY.length > 0) {
      const lh = HOURLY[HOURLY.length - 1];
      const curH = nowHourTs();
      if (curH === lh[0]) {
        if (last !== lh[4] || last > lh[2] || last < lh[3]) {
          if (last > lh[2]) lh[2] = last;
          if (last < lh[3]) lh[3] = last;
          lh[4] = last;
          if (isHourly(timeframe)) {
            const tfSec = TF_META[timeframe].hours * HOUR_SEC;
            const bTs = lh[0] - (lh[0] % tfSec);
            if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
              const bar = DATA[REAL_N - 1];
              if (last > bar[2]) bar[2] = last;
              if (last < bar[3]) bar[3] = last;
              bar[4] = last;
              bumpGranularityVer(true, true);
              patchTailIndicators(last);
            } else {
              bumpGranularityVer(true, false);
              rebuildTimeframe();
            }
          } else {
            bumpGranularityVer(true, false);
          }
        }
      } else if (curH > lh[0] && curH - lh[0] <= 2 * HOUR_SEC) {
        hourlyLatestTs = Math.max(hourlyLatestTs || 0, curH);
        upsertHourlyCandles([[curH, last, last, last, last, 0]], true, false);
      }
    }

    lastSyncTime = formatLocalClock(new Date());
    const dailyPc = getActiveDailyPrevClose();
    const prevClose = Number.isFinite(dailyPc) && dailyPc > 0
      ? dailyPc
      : (Number.isFinite(entry.prevDayPx) && entry.prevDayPx > 0 ? entry.prevDayPx : NaN);
    publishActiveQuote(last, prevClose, { ext: null, status: "REG_MKT", regDate: nowDate, src: "api", force: true });
    if (_checkAlerts) _checkAlerts(symId, last);
    const volTxt = entry.dayNtlVlm > 0 ? ` \u00b7 24h Vol ${formatHlVolCompact(entry.dayNtlVlm)}` : "";
    setLiveStatus("live", "Live", `Hyperliquid 24/7 (${activeSymbol.hlCoin})${volTxt} \u00b7 polls every ${HL_ACTIVE_POLL_MS / 1000}s \u00b7 Click to pause`);
    if (reschedule) scheduleHlPoll(HL_ACTIVE_POLL_MS);
    return true;
  }

  async function syncHlActiveQuote(showSyncing = false) {
    if (!liveEnabled || !activeSymbol || !isHyperliquidSymbol(activeSymbol)) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    if (showSyncing) {
      setLiveStatus("syncing", "Syncing", `Fetching live ${sym.label} quote from Hyperliquid...`);
    }
    const ok = await refreshHyperliquidQuotes(true);
    if (!liveEnabled || !activeSymbol || activeSymbol.id !== symId) return false;
    const ent = hlXyzQuotes.get(sym.hlRaw);
    if (ent) {
      hlActiveBackoff = 0;
      return applyActiveHlQuote(ent, symId, true);
    }
    if (!ok) {
      hlActiveBackoff = Math.min(4, hlActiveBackoff + 1);
      const retryMs = Math.min(30000, HL_ACTIVE_POLL_MS * Math.pow(2, hlActiveBackoff));
      setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `Hyperliquid quote error \u00b7 Last ${lastSyncTime || "cache"} \u00b7 Click to pause`);
      scheduleHlPoll(retryMs);
    } else {
      scheduleHlPoll(HL_ACTIVE_POLL_MS * 2);
    }
    return false;
  }

  function formatHlVolCompact(volUsd) {
    if (!Number.isFinite(volUsd) || volUsd <= 0) return "";
    if (volUsd >= 1e9) return `$${(volUsd / 1e9).toFixed(2)}B`;
    if (volUsd >= 1e6) return `$${(volUsd / 1e6).toFixed(1)}M`;
    if (volUsd >= 1e3) return `$${Math.round(volUsd / 1e3)}K`;
    return `$${Math.round(volUsd)}`;
  }

  function formatHlExtTooltip(ext, pxTxt, pctTxt) {
    if (!ext) return "";
    const coinLbl = ext.coin ? ` (${ext.coin})` : "";
    const chgPart = ext.chg
      ? ` (${ext.chg}, ${pctTxt}${ext.vsClose ? " vs close" : ""})`
      : ` (${pctTxt}${ext.vsClose ? " vs close" : ""})`;
    const volPart = ext.dayNtlVlm >= HL_MIN_VOL_USD ? ` \u00b7 24h Vol ${formatHlVolCompact(ext.dayNtlVlm)}` : "";
    return `Hyperliquid 24/7${coinLbl}: ${pxTxt}${chgPart}${volPart}`;
  }

  function getHyperliquidExtQuote(sym, q = null, nowMs = Date.now()) {
    if (!isMarketClosedForHl(sym, q, nowMs)) return null;
    const coin = hlXyzCoinForSym(sym);
    if (!coin) return null;
    const entry = hlXyzQuotes.get(coin);
    if (!entry || !Number.isFinite(entry.tsMs) || nowMs - entry.tsMs > HL_STALE_MS) return null;
    if (!(entry.dayNtlVlm >= HL_MIN_VOL_USD)) return null;
    const hlPx = (
      Number.isFinite(entry.midPx) && entry.midPx > 0 &&
      Number.isFinite(entry.markPx) && entry.markPx > 0 &&
      Math.abs(entry.midPx - entry.markPx) / entry.markPx <= 0.02
    ) ? entry.midPx : entry.markPx;
    if (!Number.isFinite(hlPx) || hlPx <= 0) return null;

    const refPx = q && Number.isFinite(q.px) && q.px > 0 ? q.px : NaN;
    // Price-ratio guard prevents wrong-contract or unadjusted-split collisions
    if (Number.isFinite(refPx) && (hlPx < refPx * 0.5 || hlPx > refPx * 2.0)) return null;

    const basePx = Number.isFinite(refPx)
      ? refPx
      : (Number.isFinite(entry.prevDayPx) && entry.prevDayPx > 0 ? entry.prevDayPx : NaN);
    const diff = Number.isFinite(basePx) ? (hlPx - basePx) : NaN;
    const chgPct = Number.isFinite(basePx) && basePx > 0 ? ((hlPx - basePx) / basePx) * 100 : NaN;
    const chg = Number.isFinite(diff) && typeof fmtPriceSigned === "function"
      ? fmtPriceSigned(diff, Math.max(hlPx, basePx))
      : "";
    return {
      tag: "HL",
      type: "HYPERLIQUID_247",
      provider: "hyperliquid",
      coin: `${HL_DEX}:${coin}`,
      px: hlPx,
      markPx: entry.markPx,
      oraclePx: entry.oraclePx,
      dayNtlVlm: entry.dayNtlVlm,
      chgPct,
      chg,
      when: "24/7",
      tsMs: entry.tsMs,
      vsClose: Number.isFinite(refPx),
    };
  }

  function hasAnyClosedHlEligibleSym(symList = null, nowMs = Date.now()) {
    if (Array.isArray(symList)) {
      for (let i = 0; i < symList.length; i++) {
        const s = symList[i];
        if (isHyperliquidSymbol(s) || isMarketClosedForHl(s, null, nowMs)) return true;
      }
      return false;
    }
    if (activeSymbol && (isHyperliquidSymbol(activeSymbol) || isMarketClosedForHl(activeSymbol, displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null, nowMs))) {
      return true;
    }
    if (Array.isArray(watchlist)) {
      for (let i = 0; i < watchlist.length; i++) {
        const s = resolveInitialSymbol(watchlist[i]);
        if (s && (isHyperliquidSymbol(s) || isMarketClosedForHl(s, null, nowMs))) return true;
      }
    }
    return false;
  }

  async function refreshHyperliquidQuotes(force = false, symList = null) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
    if (hlInFlight) return false;
    const nowMs = Date.now();
    if (!force && !hasAnyClosedHlEligibleSym(symList, nowMs)) return false;
    const minGap = hlBackoff > 0 ? Math.min(60000, HL_POLL_MS * Math.pow(2, hlBackoff)) : (HL_POLL_MS - 300);
    if (!force && hlLastFetchMs > 0 && nowMs - hlLastFetchMs < minGap) return false;
    hlInFlight = true;
    try {
      const resp = await fetchWithTimeout(HL_INFO_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "metaAndAssetCtxs", dex: HL_DEX }),
        cache: "no-store",
      }, 10000);
      if (resp.status === 429 || resp.status >= 500) {
        hlBackoff = Math.min(4, hlBackoff + 1);
        return false;
      }
      if (!resp.ok) {
        hlBackoff = Math.min(4, hlBackoff + 1);
        return false;
      }
      const payload = await resp.json();
      const parsed = parseHyperliquidMetaAndCtxs(payload, Date.now());
      if (!parsed.size) return false;
      hlBackoff = 0;
      return applyHyperliquidQuotesMap(parsed, Date.now());
    } catch (_) {
      hlBackoff = Math.min(4, hlBackoff + 1);
      return false;
    } finally {
      hlInFlight = false;
    }
  }

  window.__mtgHlXyzCoinForSym = hlXyzCoinForSym;
  window.__mtgIsMarketClosedForHl = isMarketClosedForHl;
  window.__mtgGetHlExtQuote = getHyperliquidExtQuote;
  window.__mtgParseHlXyz = parseHyperliquidMetaAndCtxs;
  window.__mtgApplyHlXyz = (payload, nowMs) => applyHyperliquidQuotesMap(parseHyperliquidMetaAndCtxs(payload, nowMs || Date.now()), nowMs || Date.now());
  window.__mtgHlState = () => ({
    count: hlXyzQuotes.size,
    lastFetchMs: hlLastFetchMs,
    backoff: hlBackoff,
    sample: Array.from(hlXyzQuotes.entries()).slice(0, 8).map(([coin, v]) => ({ coin, px: v.midPx, vol: v.dayNtlVlm })),
  });
