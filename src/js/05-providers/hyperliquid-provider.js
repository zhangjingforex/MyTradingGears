  // --- Hyperliquid HIP-3 (xyz / TradeXYZ) 24/7 Weekend & Holiday Quotes ---
  // Shows live 24/7 perpetual price discovery during weekend/holiday market closures
  // for supported US stocks/ETFs, indices, commodities, and FX without touching official OHLC bars.
  const HL_INFO_API = "https://api.hyperliquid.xyz/info";
  const HL_DEX = "xyz";
  const HL_POLL_MS = 5000;
  const HL_MIN_VOL_USD = 10000;
  const HL_STALE_MS = 120000;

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

  function applyHyperliquidQuotesMap(qMap, nowMs = Date.now()) {
    if (!qMap || !qMap.size) return false;
    hlXyzQuotes.clear();
    for (const [k, v] of qMap) hlXyzQuotes.set(k, v);
    hlLastFetchMs = nowMs;
    if (_onHlQuotesUpdated) _onHlQuotesUpdated();
    return true;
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
        if (isMarketClosedForHl(symList[i], null, nowMs)) return true;
      }
      return false;
    }
    if (activeSymbol && isMarketClosedForHl(activeSymbol, displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id ? displayedActiveQuote : null, nowMs)) {
      return true;
    }
    if (Array.isArray(watchlist)) {
      for (let i = 0; i < watchlist.length; i++) {
        const s = resolveInitialSymbol(watchlist[i]);
        if (s && isMarketClosedForHl(s, null, nowMs)) return true;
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
