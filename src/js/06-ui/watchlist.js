
  // Watchlist & Alerts sidebar
  const DEFAULT_WATCHLIST = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "DOGE-USD", "US:AAPL", "US:NVDA", "US:SPY", "US:QQQ", ".SPX", "TOTALES", "TOTAL2ES", "BTC.D"];
  const CRYPTO_WL_ID = "wl_crypto";
  const STOCK_INDICES_WL_ID = "wl_stock_indices";
  const COMMODITIES_WL_ID = "wl_commodities";
  // All 54 crypto indices + 24 major cryptocurrencies ordered by market cap / coverage capacity (descending)
  const DEFAULT_CRYPTO_WATCHLIST = [
    // Market Cap & On-Chain TVL / Volume Indices ($ descending)
    "TOTAL", "TOTALES", "BTC.M", "TOTAL2", "TOTAL3", "TOTAL2ES", "TOTAL3ES",
    "STABLES", "ETH.M", "USDT.M", "OTHERS", "USDC.M",
    "DEFI.TVL", "ETH.TVL", "DEX.VOL", "SOL.TVL",
    // Broad & Institutional Benchmark Indices (coverage scope descending) + Breadth/Sentiment
    "CMC100", ".MVDA", ".MVDALC", ".MVDAMC", ".MVDASC", ".MVDA25",
    ".CD20", "CMC20", ".NCIS", ".CMBI10", ".CMBI10EX", ".MVDA10",
    ".CD5", ".SPCMC", ".SPCM", ".SPBTC", ".SPETH",
    "ALTSEASON", "CRYPTO_FNG",
    // Dominance Indices (% share descending)
    "TOTALES.D", "BTC.D", "STABLES.D", "ETH.D", "USDT.D", "OTHERS.D", "USDC.D",
    "BNB.D", "XRP.D", "SOL.D", "TRX.D", "DOGE.D", "LINK.D", "ADA.D",
    "BCH.D", "LTC.D", "AVAX.D", "SUI.D", "SHIB.D",
    // Major Cryptocurrencies (USD market cap descending)
    "BTC-USD", "ETH-USD", "BNB-USD", "XRP-USD", "SOL-USD", "HYPE-USD", "ZEC-USD",
    "DOGE-USD", "LINK-USD", "ADA-USD", "XLM-USD", "BCH-USD", "LTC-USD", "NEAR-USD",
    "UNI-USD", "AVAX-USD", "SUI-USD", "HBAR-USD", "TAO-USD", "SHIB-USD",
    "DOT-USD", "TON-USD", "AAVE-USD", "PEPE-USD",
  ];
  // Major stock market indices across US, China, Hong Kong, Japan, South Korea & Germany
  const DEFAULT_STOCK_INDICES_WATCHLIST = [
    // US
    ".SPX", ".NDX", ".IXIC", ".DJI", ".RUT", ".SOX", ".VIX", "US_FNG",
    // China
    "SH:000001.IDX", "SH:000300.IDX", "SZ:399001.IDX", "SZ:399006.IDX", "SH:000688.IDX",
    "SH:000016.IDX", "SH:000905.IDX", "SH:000852.IDX", "SH:000510.IDX", "BJ:899050.IDX", ".FTXIN9",
    // Hong Kong
    ".HSI", ".HSTECH", ".HSCE", ".HSCI", ".HSCC",
    // Japan
    ".N225", ".TOPX", ".JPXNK400", ".MTHR",
    // South Korea
    ".KS11", ".KS200", ".KQ11", ".KQ150", ".KRX300",
    // Germany
    ".GDAXI", ".MDAXI", ".SDAXI", ".TECDAX",
  ];
  // Major commodities & commodity indices (broad/sector indices, energy, metals, grains, softs & livestock)
  const DEFAULT_COMMODITIES_WATCHLIST = [
    // Broad & Sector Commodity Indices + Shipping/Gold/Oil Benchmarks (15)
    ".BCOM", ".SPGSCI", ".BCOMEN", ".BCOMPR", ".BCOMIN", ".BCOMAG", ".BCOMGR", ".BCOMSO", ".BCOMLI",
    ".BADI", ".HUI", ".XAU", ".GDM", ".XOI", ".OSX",
    // Energy (6)
    "FUT:CL1!", "FUT:BRN1!", "FUT:NG1!", "FUT:RB1!", "FUT:HO1!", "FUT:UX1!",
    // Precious Metals (8)
    "FUT:GC1!", "FX:XAUUSD", "FUT:SI1!", "FX:XAGUSD", "FUT:PL1!", "FX:XPTUSD", "FUT:PA1!", "FX:XPDUSD",
    // Industrial Metals (8)
    "FUT:HG1!", "FUT:ALI1!", "FUT:HRC1!", "FUT:TIO1!", "FUT:NI1!", "FUT:LZN1!", "FUT:LSN1!", "FUT:LLH1!",
    // Grains & Oilseeds (8)
    "FUT:ZC1!", "FUT:ZW1!", "FUT:KE1!", "FUT:ZS1!", "FUT:ZM1!", "FUT:ZL1!", "FUT:ZO1!", "FUT:ZR1!",
    // Softs & Livestock (10)
    "FUT:KC1!", "FUT:SB1!", "FUT:CC1!", "FUT:CT1!", "FUT:OJ1!", "FUT:LBR1!", "FUT:LE1!", "FUT:GF1!", "FUT:HE1!", "FUT:DC1!",
  ];
  const BUILTIN_EXTRA_WATCHLISTS = [
    { id: CRYPTO_WL_ID, name: "Crypto", items: DEFAULT_CRYPTO_WATCHLIST },
    { id: STOCK_INDICES_WL_ID, name: "Stock Indices", items: DEFAULT_STOCK_INDICES_WATCHLIST },
    { id: COMMODITIES_WL_ID, name: "Commodities", items: DEFAULT_COMMODITIES_WATCHLIST },
  ];
  const BUILTIN_WATCHLIST_IDS = BUILTIN_EXTRA_WATCHLISTS.map((d) => d.id);
  function buildFactoryDefaultWatchlistsState() {
    return {
      activeId: "wl_default",
      seeded: BUILTIN_WATCHLIST_IDS.slice(),
      lists: [
        { id: "wl_default", name: "Watchlist", items: DEFAULT_WATCHLIST.slice() },
        ...BUILTIN_EXTRA_WATCHLISTS.map((d) => ({ id: d.id, name: d.name, items: d.items.slice() })),
      ],
    };
  }
  function newWlId() {
    return "wl_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  }
  function loadWatchlistsState() {
    const saved = lsGet("tv.watchlists", null);
    if (saved && Array.isArray(saved.lists) && saved.lists.length) {
      const lists = [];
      const seen = new Set();
      for (const raw of saved.lists) {
        if (!raw || typeof raw !== "object") continue;
        const id = typeof raw.id === "string" && raw.id.trim() && !seen.has(raw.id.trim()) ? raw.id.trim() : newWlId();
        seen.add(id);
        const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 40) : "Watchlist";
        const items = Array.isArray(raw.items) ? raw.items.filter((x) => typeof x === "string" && x) : [];
        lists.push({ id, name, items });
      }
      if (lists.length) {
        // Guard against legacy/corrupted boolean `seeded: true` (treat as all built-ins already seeded
        // so deleted built-in watchlists are never silently resurrected).
        const seeded = saved.seeded === true
          ? BUILTIN_WATCHLIST_IDS.slice()
          : (Array.isArray(saved.seeded) ? saved.seeded.filter((x) => typeof x === "string" && x) : []);
        let didSeed = false;
        for (const def of BUILTIN_EXTRA_WATCHLISTS) {
          if (!seeded.includes(def.id)) {
            const exists = lists.some((l) => l.id === def.id || l.name.toLowerCase() === def.name.toLowerCase());
            if (!exists) {
              lists.push({ id: def.id, name: def.name, items: def.items.slice() });
            }
            seeded.push(def.id);
            didSeed = true;
          }
        }
        const activeId = lists.some((l) => l.id === saved.activeId) ? saved.activeId : lists[0].id;
        return { activeId, lists, seeded, didSeed };
      }
    }
    const legacy = lsGet("tv.watchlist", null);
    const items = Array.isArray(legacy) && legacy.length
      ? legacy.filter((x) => typeof x === "string" && x)
      : DEFAULT_WATCHLIST.slice();
    return {
      activeId: "wl_default",
      seeded: BUILTIN_EXTRA_WATCHLISTS.map((d) => d.id),
      didSeed: false,
      lists: [
        { id: "wl_default", name: "Watchlist", items: items.length ? items : DEFAULT_WATCHLIST.slice() },
        ...BUILTIN_EXTRA_WATCHLISTS.map((d) => ({ id: d.id, name: d.name, items: d.items.slice() })),
      ],
    };
  }
  const _wlInit = loadWatchlistsState();
  let watchlists = _wlInit.lists;
  let wlSeeded = _wlInit.seeded;
  let activeWlId = _wlInit.activeId;
  let watchlist = (watchlists.find((l) => l.id === activeWlId) || watchlists[0]).items;
  if (_wlInit.didSeed) {
    lsSet("tv.watchlists", { activeId: activeWlId, lists: watchlists, seeded: wlSeeded });
  }
  let wlMenuMode = null; // null | { type: "rename" | "delete", id } | { type: "create" }
  function activeWatchlist() {
    return watchlists.find((l) => l.id === activeWlId) || watchlists[0];
  }
  function wlItemMatches(id, symId) {
    if (id === symId) return true;
    return resolveInitialSymbol(id).id === symId;
  }
  function mutateWatchlists(mutator) {
    const latest = loadWatchlistsState();
    const lists = latest.lists;
    const seeded = Array.isArray(latest.seeded) ? latest.seeded.slice() : wlSeeded.slice();
    const targetId = lists.some((l) => l.id === activeWlId) ? activeWlId : latest.activeId;
    const res = mutator(lists, targetId);
    if (res === false || !lists.length) return false;
    const wantId = res && typeof res === "object" && typeof res.activeId === "string" ? res.activeId : targetId;
    activeWlId = lists.some((l) => l.id === wantId) ? wantId : lists[0].id;
    watchlists = lists;
    wlSeeded = seeded;
    watchlist = (watchlists.find((l) => l.id === activeWlId) || watchlists[0]).items;
    lsSet("tv.watchlists", { activeId: activeWlId, lists: watchlists, seeded: wlSeeded });
    return true;
  }
  function syncWatchlistsFromStorage() {
    if (wlDrag) { wlRenderPending = true; return; }
    const saved = loadWatchlistsState();
    const nextActiveId = saved.lists.some((l) => l.id === activeWlId) ? activeWlId : saved.activeId;
    const prevJson = JSON.stringify(watchlists);
    const nextJson = JSON.stringify(saved.lists);
    if (saved.didSeed) {
      wlSeeded = saved.seeded;
      lsSet("tv.watchlists", { activeId: nextActiveId, lists: saved.lists, seeded: wlSeeded }, { skipServer: true, skipFileSave: true });
    }
    if (prevJson === nextJson && nextActiveId === activeWlId) return;
    const prevIds = new Set(watchlist.map((id) => resolveInitialSymbol(id).id));
    watchlists = saved.lists;
    wlSeeded = saved.seeded;
    activeWlId = nextActiveId;
    watchlist = (watchlists.find((l) => l.id === activeWlId) || watchlists[0]).items;
    const hasNew = watchlist.some((id) => !prevIds.has(resolveInitialSymbol(id).id));
    syncWlSelectorLabel();
    renderWatchlist();
    if (isWatchlistVisible()) {
      syncWatchlistWs();
      restoreCnbcPollIfWatchdog();
      if (hasNew) refreshWatchlistQuotes(true);
    }
    if (wlPop && !wlPop.hidden && !wlMenuMode) renderWatchlistMenu();
  }
  function removeSymbolFromWatchlistDirect(symId) {
    if (!symId) return false;
    const wl = activeWatchlist();
    if (!wl || !wl.items.some((x) => wlItemMatches(x, symId))) return false;
    const sym = resolveInitialSymbol(symId);
    const label = sym ? sym.label : symId;
    const wlId = wl.id;
    const wlName = wl.name;
    let removed = false;
    mutateWatchlists((lists) => {
      const target = lists.find((l) => l.id === wlId);
      if (!target) return false;
      const next = target.items.filter((x) => !wlItemMatches(x, symId));
      if (next.length === target.items.length) return false;
      target.items = next;
      removed = true;
    });
    if (!removed) return false;
    const prevScroll = wlListEl ? wlListEl.scrollTop : 0;
    renderWatchlist();
    if (wlListEl) wlListEl.scrollTop = prevScroll;
    syncWatchlistWs();
    restoreCnbcPollIfWatchdog();
    showToast(isZh() ? `已从“${t(wlName)}”移除 ${label}` : `Removed ${label} from "${wlName}"`);
    return true;
  }
  function removeSymbolFromWatchlistConfirmed(symId, triggerEl = null) {
    if (!symId) return;
    const wl = activeWatchlist();
    if (!wl || !wl.items.some((x) => wlItemMatches(x, symId))) return;
    const sym = resolveInitialSymbol(symId);
    const label = sym ? sym.label : symId;
    const wlId = wl.id;
    const wlName = wl.name;
    requestConfirm({
      title: "Remove from watchlist?",
      message: `Remove ${label} from "${wlName}"?`,
      okLabel: "Remove",
      triggerEl,
      onConfirm: () => {
        mutateWatchlists((lists) => {
          const target = lists.find((l) => l.id === wlId);
          if (!target) return false;
          const next = target.items.filter((x) => !wlItemMatches(x, symId));
          if (next.length === target.items.length) return false;
          target.items = next;
        });
        renderWatchlist();
        syncWatchlistWs();
        restoreCnbcPollIfWatchdog();
      },
    });
  }
  function toggleSymbolInWatchlist(symId, triggerEl = null) {
    if (!symId) return;
    const curWl = activeWatchlist();
    if (curWl && curWl.items.some((x) => wlItemMatches(x, symId))) {
      removeSymbolFromWatchlistConfirmed(symId, triggerEl);
      return;
    }
    let added = false;
    mutateWatchlists((lists, tid) => {
      const wl = lists.find((l) => l.id === tid);
      if (!wl) return false;
      if (wl.items.some((x) => wlItemMatches(x, symId))) return false;
      wl.items.unshift(symId);
      added = true;
    });
    renderWatchlist();
    syncWatchlistWs();
    restoreCnbcPollIfWatchdog();
    if (added && isWatchlistVisible()) refreshWatchlistQuotes(true);
  }
  function syncWlSelectorLabel() {
    const cur = activeWatchlist();
    if (!cur) return;
    const dispName = t(cur.name);
    if (wlSelNameEl) wlSelNameEl.textContent = dispName;
    if (wlSelBtn) wlSelBtn.title = isZh()
      ? `${dispName} — 点击切换或管理自选列表`
      : `${cur.name} \u2014 click to switch or manage watchlists`;
  }
  let showAlertsTab = lsGet("tv.showAlerts", false) === true;
  let wlQuotes = new Map(); // symId -> { px, chgPct }
  let wlTimer = null;

  let alerts = lsGet("tv.alerts", []);
  if (!Array.isArray(alerts)) alerts = [];
  let alertMuted = lsGet("tv.alertMuted", false);
  const prevAlertPrice = new Map();

  let _sharedAlertAudioCtx = null;
  function playAlertBeep() {
    if (alertMuted) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!_sharedAlertAudioCtx || _sharedAlertAudioCtx.state === "closed") {
        _sharedAlertAudioCtx = new AC();
      }
      const ac = _sharedAlertAudioCtx;
      if (ac.state === "suspended") ac.resume().catch(() => {});
      const osc = ac.createOscillator(), g = ac.createGain();
      osc.type = "sine"; osc.frequency.value = 880;
      g.gain.setValueAtTime(0.08, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.35);
      osc.connect(g); g.connect(ac.destination);
      osc.start(); osc.stop(ac.currentTime + 0.36);
    } catch (_) {}
  }

  function syncMuteBtn() {
    if (alMuteBtn) {
      alMuteBtn.textContent = alertMuted ? "Muted" : "Sound";
      alMuteBtn.classList.toggle("active", !alertMuted);
    }
  }
  if (alMuteBtn) {
    alMuteBtn.addEventListener("click", () => { alertMuted = !alertMuted; lsSet("tv.alertMuted", alertMuted); syncMuteBtn(); });
    syncMuteBtn();
  }

  const WL_CNBC_POLL_MS = 1000;
  const WL_FALLBACK_CRYPTO_POLL_MS = 5000;
  let wlWs = null;
  let wlWsProvider = null;
  let wlWsGotFresh = false;
  let wlWsStaleTimer = null;
  let wlWsSubs = new Set();
  let wlWsReconnectTimer = null;
  let wlWsRetry = 0;
  let wlFbCryptoLastMs = 0;
  let wlFbCryptoInFlight = false;
  let wlCnbcBackoff = 0;
  let wlCnbcInFlight = false;
  let wlCnbcReqId = 0;
  let wlCbLastTradeId = new Map();
  let wlLastUtcDate = utcTodayIso();
  let wlMidnightTimer = null;
  let wlRowRefs = new Map();
  const wlHoverPopEl = document.getElementById("wl-hover-pop");
  const WL_HOVER_DELAY_MS = 1000;
  let wlHoverTimer = null;
  let wlHoverSymId = null;
  let wlHoverRowEl = null;
  let wlDirtyIds = new Set();
  let wlPatchTimer = null;

  function isWatchlistVisible() {
    const tabEl = document.getElementById("stab-wl");
    return Boolean(!IS_EMBED && sidePanel && !sidePanel.hidden && tabEl && !tabEl.hidden && !document.hidden);
  }

  function closeWatchlistWs() {
    clearTimeout(wlWsReconnectTimer); wlWsReconnectTimer = null;
    clearTimeout(wlWsStaleTimer); wlWsStaleTimer = null;
    wlWsSubs.clear();
    wlCbLastTradeId.clear();
    wlWsProvider = null;
    wlWsGotFresh = false;
    if (!wlWs) return;
    const s = wlWs; wlWs = null;
    s.onopen = s.onmessage = s.onerror = s.onclose = null;
    try { s.close(); } catch (_) {}
  }

  function resetWlWsStaleTimer(ms = WS_STALE_MS) {
    clearTimeout(wlWsStaleTimer);
    if (!wlWs || !isWatchlistVisible()) return;
    wlWsStaleTimer = setTimeout(() => {
      if (wlWs && isWatchlistVisible()) {
        if (wlWsProvider === "coinbase") probeCoinbaseHealth(true);
        try { wlWs.close(); } catch (_) {}
      }
    }, ms);
  }

  function syncWatchlistWs() {
    if (!isWatchlistVisible() || !navigator.onLine) {
      closeWatchlistWs();
      return;
    }
    const want = new Set();
    const skipActiveId = liveEnabled && !isReplayBusy() && activeSymbol && activeSymbol.provider === "coinbase" ? activeSymbol.id : null;
    for (const id of watchlist) {
      const sym = resolveInitialSymbol(id);
      if (sym && sym.provider === "coinbase" && sym.id !== skipActiveId) want.add(sym.id);
    }
    if (!want.size) {
      closeWatchlistWs();
      return;
    }
    if (cbHealth.state === "unknown" && !wlWs) {
      probeCoinbaseHealth(false).then(() => {
        if (isWatchlistVisible() && !wlWs) syncWatchlistWs();
      });
      return;
    }
    const wantProvider = isCoinbasePreferred(true) ? "coinbase" : "kraken";
    const wantFiltered = wantProvider === "kraken"
      ? new Set(Array.from(want).filter((id) => !krakenMissing.has(id)))
      : want;
    if (!wantFiltered.size) {
      closeWatchlistWs();
      return;
    }
    if (wlWs && wlWsProvider !== wantProvider) {
      closeWatchlistWs();
    }
    if (wlWs && wlWs.readyState === WebSocket.OPEN) {
      const toAdd = [], toRem = [];
      for (const id of wantFiltered) if (!wlWsSubs.has(id)) toAdd.push(id);
      for (const id of wlWsSubs) if (!wantFiltered.has(id)) toRem.push(id);
      try {
        if (wantProvider === "coinbase") {
          if (toRem.length) {
            wlWs.send(JSON.stringify({ type: "unsubscribe", product_ids: toRem, channels: ["ticker"] }));
            for (const id of toRem) { wlWsSubs.delete(id); wlCbLastTradeId.delete(id); }
          }
          if (toAdd.length) {
            wlWs.send(JSON.stringify({ type: "subscribe", product_ids: toAdd, channels: ["ticker"] }));
            for (const id of toAdd) wlWsSubs.add(id);
          }
        } else {
          if (toRem.length) {
            wlWs.send(JSON.stringify({ method: "unsubscribe", params: { channel: "ticker", symbol: toRem.map((id) => id.replace("-", "/")) } }));
            for (const id of toRem) wlWsSubs.delete(id);
          }
          if (toAdd.length) {
            wlWs.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: toAdd.map((id) => id.replace("-", "/")) } }));
            for (const id of toAdd) wlWsSubs.add(id);
          }
        }
      } catch (_) {
        closeWatchlistWs();
        syncWatchlistWs();
      }
      return;
    }
    if (wlWs && wlWs.readyState === WebSocket.CONNECTING) return;
    clearTimeout(wlWsReconnectTimer); wlWsReconnectTimer = null;
    let sock;
    try { sock = new WebSocket(wantProvider === "coinbase" ? WS_URL : KRAKEN_WS_URL); } catch (_) { return; }
    wlWs = sock;
    wlWsProvider = wantProvider;
    wlWsGotFresh = false;
    resetWlWsStaleTimer(WS_CONNECT_TIMEOUT_MS);
    sock.onopen = () => {
      if (wlWs !== sock || !isWatchlistVisible()) { try { sock.close(); } catch (_) {} return; }
      wlWsRetry = 0;
      const ids = [];
      for (const id of watchlist) {
        const sym = resolveInitialSymbol(id);
        if (sym && sym.provider === "coinbase" && (wantProvider === "coinbase" || !krakenMissing.has(sym.id))) ids.push(sym.id);
      }
      if (!ids.length) { closeWatchlistWs(); return; }
      wlWsSubs = new Set(ids);
      try {
        if (wantProvider === "coinbase") {
          sock.send(JSON.stringify({ type: "subscribe", product_ids: ids, channels: ["ticker"] }));
        } else {
          sock.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: ids.map((id) => id.replace("-", "/")) } }));
        }
      } catch (_) {}
      resetWlWsStaleTimer();
    };
    sock.onmessage = (ev) => {
      if (wlWs !== sock || !isWatchlistVisible()) return;
      resetWlWsStaleTimer();
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (wantProvider === "coinbase") {
        if (msg.type !== "ticker" || !msg.product_id) return;
        const pid = msg.product_id;
        const tMs = msg.time ? Date.parse(msg.time) : Date.now();
        if (Number.isFinite(tMs) && Date.now() - tMs > CB_STALE_TRADE_MS) {
          if (pid === "BTC-USD" || pid === "ETH-USD") probeCoinbaseHealth(true);
          return;
        }
        wlWsGotFresh = true;
        const tradeId = typeof msg.trade_id === "number" ? msg.trade_id : 0;
        if (tradeId > 0) {
          const prevTid = wlCbLastTradeId.get(pid) || 0;
          if (tradeId < prevTid) return;
          wlCbLastTradeId.set(pid, tradeId);
        }
        if (activeSymbol && pid === activeSymbol.id && isCoinbaseSymbol(activeSymbol)) return;
        const px = Number(msg.price);
        if (!Number.isFinite(px) || px <= 0) return;
        applyCbWatchlistQuote(pid, px, Number(msg.open_24h), "ws");
      } else {
        if (msg.method === "subscribe" && msg.success === false && msg.symbol) {
          const pid = String(msg.symbol).replace("/", "-");
          krakenMissing.add(pid);
          wlWsSubs.delete(pid);
          return;
        }
        if (msg.channel !== "ticker" || !Array.isArray(msg.data)) return;
        for (const d of msg.data) {
          if (!d || !d.symbol) continue;
          const pid = String(d.symbol).replace("/", "-");
          if (activeSymbol && pid === activeSymbol.id && isCoinbaseSymbol(activeSymbol)) continue;
          const px = Number(d.last);
          if (!Number.isFinite(px) || px <= 0) continue;
          wlWsGotFresh = true;
          const chg = Number(d.change);
          const op = Number.isFinite(chg) ? px - chg : NaN;
          applyCbWatchlistQuote(pid, px, op, "ws");
        }
      }
    };
    sock.onerror = () => { if (wlWs === sock) { try { sock.close(); } catch (_) {} } };
    sock.onclose = () => {
      if (wlWs !== sock) return;
      const closedProv = wlWsProvider;
      const hadFresh = wlWsGotFresh;
      clearTimeout(wlWsStaleTimer); wlWsStaleTimer = null;
      wlWs = null;
      wlWsProvider = null;
      wlWsGotFresh = false;
      wlWsSubs.clear();
      if (!isWatchlistVisible() || !navigator.onLine) return;
      if (closedProv === "coinbase" && !hadFresh) {
        probeCoinbaseHealth(true).then((up) => {
          if (!isWatchlistVisible() || wlWs) return;
          if (!up) { wlWsRetry = 0; syncWatchlistWs(); return; }
          const delay = Math.min(10000, 2000 * Math.pow(2, wlWsRetry++));
          wlWsReconnectTimer = setTimeout(() => { wlWsReconnectTimer = null; syncWatchlistWs(); }, delay);
        });
        return;
      }
      const delay = Math.min(10000, 2000 * Math.pow(2, wlWsRetry++));
      wlWsReconnectTimer = setTimeout(() => { wlWsReconnectTimer = null; syncWatchlistWs(); }, delay);
    };
  }

  async function refreshWatchlistFallbackCrypto() {
    if (wlFbCryptoInFlight || !isWatchlistVisible() || !navigator.onLine) return;
    if (Date.now() - wlFbCryptoLastMs < WL_FALLBACK_CRYPTO_POLL_MS) return;
    const missing = [];
    const wsOpen = Boolean(wlWs && wlWs.readyState === WebSocket.OPEN);
    for (const id of watchlist) {
      const sym = resolveInitialSymbol(id);
      if (!sym || sym.provider !== "coinbase") continue;
      if (activeSymbol && sym.id === activeSymbol.id) continue;
      if (wsOpen && wlWsSubs.has(sym.id) && (wlWsProvider !== "coinbase" || cbHealth.state !== "down")) continue;
      missing.push(sym.id);
    }
    if (!missing.length) return;
    wlFbCryptoInFlight = true;
    wlFbCryptoLastMs = Date.now();
    try {
      let i = 0;
      const worker = async () => {
        while (i < missing.length && isWatchlistVisible()) {
          const pid = missing[i++];
          const st = await fetchSpotTickerStats(pid);
          if (st && isWatchlistVisible() && (!activeSymbol || pid !== activeSymbol.id)) {
            applyCbWatchlistQuote(pid, st.px, st.op, "stats");
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, missing.length) }, worker));
    } finally {
      wlFbCryptoInFlight = false;
    }
  }

  function applyCbWatchlistQuote(pid, px, op, src) {
    const prevQ = wlQuotes.get(pid);
    const open24h = Number.isFinite(op) && op > 0 ? op : (prevQ && Number.isFinite(prevQ.open24h) ? prevQ.open24h : NaN);
    const dPc = getCoinbaseDailyPrevClose(pid, true);
    let base = NaN;
    let prevCloseSrc = "";
    if (Number.isFinite(dPc) && dPc > 0) {
      base = dPc;
      prevCloseSrc = "utc";
    } else if (cbPrevCloseFailed.has(pid) && Number.isFinite(open24h) && open24h > 0) {
      base = open24h;
      prevCloseSrc = "24h";
    } else if (!cbPrevCloseFailed.has(pid)) {
      ensureCbPrevClose(pid);
    }
    const chgPct = Number.isFinite(base) && base > 0 ? ((px - base) / base) * 100 : NaN;
    wlQuotes.set(pid, { px, prevClose: base, prevCloseSrc, open24h, chgPct, src, ts: Date.now() });
    scheduleWlPatch(pid);
  }

  function ensureWatchlistCbPrevCloses(force = false) {
    const ids = [];
    for (const id of watchlist) {
      const sym = resolveInitialSymbol(id);
      if (!sym || sym.provider !== "coinbase") continue;
      if (!force && activeSymbol && sym.id === activeSymbol.id) {
        if (Number.isFinite(getCoinbaseDailyPrevClose(sym.id, true))) continue;
        if ((syncAbort || dailyAbort) && !(isHourly(timeframe) && DAILY.length === 0)) continue;
      }
      ids.push(sym.id);
    }
    return fetchCbPrevClosesBatch(ids, force);
  }

  function scheduleWlPatch(symId) {
    wlDirtyIds.add(symId);
    if (wlPatchTimer) return;
    wlPatchTimer = setTimeout(flushWlPatches, 200);
  }

  const WL_LIVE_QUOTE_MAX_AGE_MS = 5 * 60 * 1000;

  function isFreshLiveWlQuote(q, maxAgeMs = WL_LIVE_QUOTE_MAX_AGE_MS) {
    if (!q || !Number.isFinite(q.px) || q.px <= 0) return false;
    if (q.src !== "api" && q.src !== "ws" && q.src !== "stats") return false;
    return !q.ts || (Date.now() - q.ts <= maxAgeMs);
  }

  function shouldUseActiveQuoteForWl(symId, storedQ) {
    if (!activeSymbol || symId !== activeSymbol.id || !displayedActiveQuote || displayedActiveQuote.symId !== symId) return false;
    if (displayedActiveQuote.src === "daily" && isFreshLiveWlQuote(storedQ)) return false;
    return true;
  }

  function patchWlRow(symId) {
    const ref = wlRowRefs.get(symId);
    if (!ref || !ref.pxEl || !ref.chgEl) return false;
    const storedQ = wlQuotes.get(symId);
    const isAct = shouldUseActiveQuoteForWl(symId, storedQ);
    const q = isAct
      ? {
          px: displayedActiveQuote.price,
          chgPct: displayedActiveQuote.pct,
          ext: displayedActiveQuote.ext !== undefined ? displayedActiveQuote.ext : (storedQ ? storedQ.ext : null),
          status: displayedActiveQuote.status !== undefined ? displayedActiveQuote.status : (storedQ ? storedQ.status : ""),
          regDate: displayedActiveQuote.regDate !== undefined ? displayedActiveQuote.regDate : (storedQ ? storedQ.regDate : ""),
        }
      : storedQ;
    if (!q) return false;
    const visExt = visibleWlExt(ref.sym, q);
    const hasExt = Boolean(visExt);
    if (hasExt !== ref.hasExt) return true;
    const pxTxt = fmtWlPrice(ref.sym, q.px);
    if (ref.pxEl.textContent !== pxTxt) ref.pxEl.textContent = pxTxt;
    const chgCls = pctChangeClass(q.chgPct);
    const chgTxt = fmtPctChange(q.chgPct);
    if (ref.chgEl.textContent !== chgTxt) ref.chgEl.textContent = chgTxt;
    if (ref.chgEl.className !== chgCls) ref.chgEl.className = chgCls;
    if (hasExt) {
      const ext = visExt;
      const isHl = ext.tag === "HL";
      const ePctCls = pctChangeClass(ext.chgPct);
      const eCls = ePctCls ? `wl-ext-val ${ePctCls}` : "wl-ext-val";
      const ePctTxt = fmtPctChange(ext.chgPct);
      const ePxTxt = fmtWlPrice(ref.sym, ext.px);
      const tip = isHl && typeof formatHlExtTooltip === "function"
        ? formatHlExtTooltip(ext, ePxTxt, ePctTxt)
        : `${ext.tag === "PM" ? "Pre-market" : "After-hours"}: ${ePxTxt}${ext.chg ? ` (${ext.chg}, ${ePctTxt})` : ` (${ePctTxt})`}${ext.when ? ` \u00b7 ${ext.when}` : ""}`;
      if (ref.extTagEl.textContent !== ext.tag) ref.extTagEl.textContent = ext.tag;
      ref.extTagEl.classList.toggle("hl", isHl);
      if (ref.extTagEl.title !== tip) { ref.extTagEl.title = ref.extPxEl.title = ref.extChgEl.title = tip; }
      if (ref.extPxEl.textContent !== ePxTxt) ref.extPxEl.textContent = ePxTxt;
      if (ref.extChgEl.textContent !== ePctTxt) ref.extChgEl.textContent = ePctTxt;
      if (ref.extChgEl.className !== eCls) ref.extChgEl.className = eCls;
    }
    if (wlHoverSymId === symId && wlHoverPopEl && !wlHoverPopEl.hidden) {
      renderWlHoverPop(ref.sym, wlHoverRowEl);
    }
    return false;
  }

  function flushWlPatches() {
    wlPatchTimer = null;
    if (!wlDirtyIds.size || !isWatchlistVisible()) { wlDirtyIds.clear(); return; }
    const ids = Array.from(wlDirtyIds);
    wlDirtyIds.clear();
    let needsFull = false;
    for (const symId of ids) {
      if (patchWlRow(symId)) { needsFull = true; break; }
    }
    if (needsFull) {
      if (wlDrag) {
        wlRenderPending = true;
      } else {
        renderWatchlist();
      }
    } else if (!wlDrag && !wlAndroidEditMode) {
      let needsFit = false;
      for (const symId of ids) {
        const ref = wlRowRefs.get(symId);
        if (!ref || !ref.pxEl || !ref.chgEl) continue;
        const pxLen = ref.pxEl.textContent.length;
        const chgLen = ref.chgEl.textContent.length;
        if (pxLen > (ref.maxPxLen || 0) || chgLen > (ref.maxChgLen || 0)) {
          ref.maxPxLen = Math.max(ref.maxPxLen || 0, pxLen);
          ref.maxChgLen = Math.max(ref.maxChgLen || 0, chgLen);
          if (ref.pxEl.offsetWidth > wlColPxW - 1 || ref.chgEl.offsetWidth > wlColChgW - 1) {
            needsFit = true;
            break;
          }
        }
      }
      if (needsFit) fitSidePanelWidth();
    }
  }

  _onActiveQuoteFlushed = (q) => {
    if (!q || !q.symId) return;
    const prevQ = wlQuotes.get(q.symId);
    // Never let a bar-derived fallback quote ("daily") overwrite a fresher live API/WS quote in the watchlist
    if (q.src === "daily" && isFreshLiveWlQuote(prevQ)) return;
    const ext = q.ext !== undefined ? q.ext : (prevQ ? prevQ.ext : null);
    const status = q.status !== undefined ? q.status : (prevQ ? prevQ.status : "");
    const regDate = q.regDate !== undefined ? q.regDate : (prevQ ? prevQ.regDate : "");
    const isCbAct = Boolean(activeSymbol && activeSymbol.id === q.symId && isCoinbaseSymbol(activeSymbol));
    const prevCloseSrc = isCbAct && Number.isFinite(q.prevClose) && q.prevClose > 0
      ? (q.src === "api" && cbPrevCloseFailed.has(q.symId) ? "24h" : "utc")
      : (prevQ && prevQ.prevCloseSrc ? prevQ.prevCloseSrc : "");
    wlQuotes.set(q.symId, {
      px: q.price,
      prevClose: q.prevClose,
      prevCloseSrc,
      open24h: prevQ && Number.isFinite(prevQ.open24h) ? prevQ.open24h : NaN,
      chgPct: q.pct,
      ext: ext || null,
      status: status || "",
      regDate: regDate || "",
      src: q.src || "api",
      ts: q.ts || Date.now(),
    });
    wlDirtyIds.delete(q.symId);
    if (!isWatchlistVisible()) return;
    const needsFull = patchWlRow(q.symId);
    if (needsFull) {
      if (wlDrag) {
        wlRenderPending = true;
      } else {
        renderWatchlist();
      }
    }
  };

  _onCbPrevCloseUpdated = (symId, pc) => {
    if (!symId) return;
    if (activeSymbol && activeSymbol.id === symId && displayedActiveQuote && displayedActiveQuote.symId === symId) return;
    const q = wlQuotes.get(symId);
    if (!q || !Number.isFinite(q.px) || q.px <= 0) return;
    let nextPc = NaN;
    let nextSrc = "";
    if (Number.isFinite(pc) && pc > 0) {
      nextPc = pc;
      nextSrc = "utc";
    } else if (cbPrevCloseFailed.has(symId) && Number.isFinite(q.open24h) && q.open24h > 0 && q.prevCloseSrc !== "utc") {
      nextPc = q.open24h;
      nextSrc = "24h";
    } else {
      return;
    }
    const nextChg = ((q.px - nextPc) / nextPc) * 100;
    if (q.prevClose === nextPc && q.prevCloseSrc === nextSrc && q.chgPct === nextChg) return;
    wlQuotes.set(symId, { ...q, prevClose: nextPc, prevCloseSrc: nextSrc, chgPct: nextChg });
    if (isWatchlistVisible()) scheduleWlPatch(symId);
  };

  let wlQqBackoff = 0;
  let wlQqInFlight = false;
  let wlQqReqId = 0;

  _isWatchlistOwnedCnbc = () => {
    if (!isWatchlistVisible() || !activeSymbol || !isPollSymbol(activeSymbol) || activeSymbol.cnbcDailyOnly) return false;
    if (isQqSymbol(activeSymbol) ? wlQqBackoff > 0 : wlCnbcBackoff > 0) return false;
    return watchlist.some((id) => resolveInitialSymbol(id).id === activeSymbol.id);
  };

  _getWlPrevClose = (symId) => {
    const q = wlQuotes.get(symId);
    if (!q || !Number.isFinite(q.prevClose) || q.prevClose <= 0 || q.prevCloseSrc === "24h") return NaN;
    return q.prevClose;
  };

  _getWlLiveQuote = (symId) => {
    const q = wlQuotes.get(symId);
    return isFreshLiveWlQuote(q) ? q : null;
  };

  function scheduleWlCnbcPoll() {
    clearTimeout(wlTimer); wlTimer = null;
    if (!isWatchlistVisible()) return;
    const bo = Math.max(wlCnbcBackoff, wlQqBackoff);
    const delay = bo > 0 ? Math.min(10000, 1000 * Math.pow(2, bo)) : WL_CNBC_POLL_MS;
    wlTimer = setTimeout(async () => {
      wlTimer = null;
      if (!isWatchlistVisible()) return;
      if (!wlDrag) {
        for (const [sid, ref] of wlRowRefs) {
          if (!ref.sym) continue;
          if (ref.sym.market !== "us" && !ref.hasExt && !(typeof hlXyzCoinForSym === "function" && hlXyzCoinForSym(ref.sym))) continue;
          const curQ = getWlDisplayQuote(sid);
          const vis = visibleWlExt(ref.sym, curQ);
          if (Boolean(vis) !== ref.hasExt || (vis && ref.extTagEl && ref.extTagEl.textContent !== vis.tag)) {
            renderWatchlist();
            break;
          }
        }
      }
      const curUtc = utcTodayIso();
      if (curUtc !== wlLastUtcDate) {
        wlLastUtcDate = curUtc;
        cbPrevCloseFailed.clear();
        clearTimeout(wlMidnightTimer);
        wlMidnightTimer = setTimeout(() => {
          wlMidnightTimer = null;
          if (isWatchlistVisible()) ensureWatchlistCbPrevCloses(true);
        }, 5500);
      } else if (cbPrevCloseFailed.size > 0) {
        const now = Date.now();
        for (const [, ts] of cbPrevCloseFailed) {
          if (now - ts >= CB_PREV_CLOSE_RETRY_MS) { ensureWatchlistCbPrevCloses(false); break; }
        }
      }
      const idxInterval = CRYPTO_IDX_POLL_MS * Math.pow(2, cryptoIdxBackoff);
      const wantIdx = Date.now() - cryptoIdxLastFetchMs >= idxInterval && watchlist.some((id) => { const s = resolveInitialSymbol(id); return isIndexSymbol(s) && !s.benchCol; });
      const jobs = [refreshWatchlistCnbc(false), refreshWatchlistQq(false), refreshWatchlistFallbackCrypto()];
      if (typeof refreshHyperliquidQuotes === "function") jobs.push(refreshHyperliquidQuotes(false));
      if (wantIdx) jobs.push(refreshWatchlistCryptoIdx(false));
      await Promise.all(jobs);
      if (isWatchlistVisible()) scheduleWlCnbcPoll();
    }, delay);
  }

  function startWatchlistLive() {
    if (!isWatchlistVisible()) return;
    syncWatchlistWs();
    scheduleWlCnbcPoll();
  }

  function stopWatchlistLive() {
    clearTimeout(wlTimer); wlTimer = null;
    clearTimeout(wlMidnightTimer); wlMidnightTimer = null;
    clearTimeout(wlPatchTimer); wlPatchTimer = null;
    wlDirtyIds.clear();
    closeWatchlistWs();
    restoreCnbcPollIfWatchdog();
  }

  const WL_FONT_MIN = 9;
  const WL_FONT_MAX = 20;
  const WL_FONT_DEFAULT = 12;
  let wlFontSize = (() => {
    const v = Number(lsGet("tv.wlFontSize", WL_FONT_DEFAULT));
    return Number.isFinite(v) ? Math.max(WL_FONT_MIN, Math.min(WL_FONT_MAX, Math.round(v))) : WL_FONT_DEFAULT;
  })();
  let wlColPxW = 72;
  let wlColChgW = 56;

  function syncWlFontUi() {
    const dec = document.getElementById("wl-fs-dec");
    const inc = document.getElementById("wl-fs-inc");
    const val = document.getElementById("wl-fs-val");
    if (dec) dec.disabled = wlFontSize <= WL_FONT_MIN;
    if (inc) inc.disabled = wlFontSize >= WL_FONT_MAX;
    if (val) {
      const isCustom = wlFontSize !== WL_FONT_DEFAULT;
      val.textContent = `${wlFontSize}px`;
      val.classList.toggle("custom", isCustom);
      val.disabled = !isCustom;
      val.title = isCustom ? `Reset to default (${WL_FONT_DEFAULT}px)` : `Default (${WL_FONT_DEFAULT}px)`;
    }
  }

  function applyWlFontSize(persist = false) {
    wlFontSize = Math.max(WL_FONT_MIN, Math.min(WL_FONT_MAX, Math.round(wlFontSize)));
    const tabEl = document.getElementById("stab-wl");
    const scale = wlFontSize / WL_FONT_DEFAULT;
    if (tabEl) {
      if (wlFontSize === WL_FONT_DEFAULT) {
        tabEl.style.removeProperty("--wl-scale");
      } else {
        tabEl.style.setProperty("--wl-scale", String(scale));
      }
      wlColPxW = Math.round(72 * scale);
      wlColChgW = Math.round(56 * scale);
      tabEl.style.setProperty("--wl-col-px", `${wlColPxW}px`);
      tabEl.style.setProperty("--wl-col-chg", `${wlColChgW}px`);
    }
    if (persist) lsSet("tv.wlFontSize", wlFontSize);
    syncWlFontUi();
    if (sidePanel && !sidePanel.hidden) fitSidePanelWidth();
    if (wlHoverSymId && wlHoverPopEl && !wlHoverPopEl.hidden) {
      const ref = wlRowRefs.get(wlHoverSymId);
      if (ref) renderWlHoverPop(ref.sym, ref.rowEl || wlHoverRowEl);
    }
  }

  function applyAlertsTabVis(persist = false) {
    if (persist) lsSet("tv.showAlerts", showAlertsTab);
    const alBody = document.getElementById("stab-al");
    const onAlerts = Boolean(sidePanel && !sidePanel.hidden && alBody && !alBody.hidden);
    if (sideTabAl) sideTabAl.hidden = !(showAlertsTab || onAlerts);
    if (panelBtn) panelBtn.title = showAlertsTab ? "Watchlist & Alerts (Alt+W / Alt+A)" : "Watchlist (Alt+W)";
    if (!showAlertsTab && onAlerts) openSidePanel("wl", false);
  }

  function switchWatchlist(id) {
    if (!id || id === activeWlId) return;
    if (wlDrag) finishWlDrag(false);
    if (wlAndroidEditMode) setWatchlistEditMode(false, false);
    const ok = mutateWatchlists((lists) => {
      if (!lists.some((w) => w.id === id)) return false;
      return { activeId: id };
    });
    if (!ok) return;
    syncWlSelectorLabel();
    renderWatchlist();
    syncWatchlistWs();
    restoreCnbcPollIfWatchdog();
    if (isWatchlistVisible()) refreshWatchlistQuotes(true);
  }

  function createWatchlist(rawName) {
    const name = String(rawName || "").trim().slice(0, 40);
    if (!name) return false;
    if (wlDrag) finishWlDrag(false);
    const wl = { id: newWlId(), name, items: [] };
    mutateWatchlists((lists) => {
      lists.push(wl);
      return { activeId: wl.id };
    });
    syncWlSelectorLabel();
    renderWatchlist();
    syncWatchlistWs();
    restoreCnbcPollIfWatchdog();
    if (isWatchlistVisible()) refreshWatchlistQuotes(true);
    return true;
  }

  function addSymbolsToWatchlist(targetWlId, rawSymIds, opts = null) {
    const cfg = opts && typeof opts === "object" ? opts : {};
    const uniqueIds = [];
    const seen = new Set();
    if (Array.isArray(rawSymIds)) {
      for (let i = 0; i < rawSymIds.length; i++) {
        const raw = rawSymIds[i];
        const sid = typeof raw === "string" ? raw.trim() : (raw && typeof raw.id === "string" ? raw.id.trim() : "");
        if (!sid || seen.has(sid)) continue;
        seen.add(sid);
        uniqueIds.push(sid);
      }
    }
    if (!uniqueIds.length) return { ok: false, reason: "empty_symbols", added: 0, skipped: 0, total: 0 };
    if (wlDrag) finishWlDrag(false);

    if (!targetWlId || targetWlId === "__new__") {
      const name = String(cfg.newName || "").trim().slice(0, 40);
      if (!name) return { ok: false, reason: "empty_name", added: 0, skipped: 0, total: 0 };
      const wl = { id: newWlId(), name, items: uniqueIds.slice() };
      const ok = mutateWatchlists((lists) => {
        lists.push(wl);
        return cfg.switchToNew !== false ? { activeId: wl.id } : undefined;
      });
      if (!ok) return { ok: false, reason: "mutate_failed", added: 0, skipped: 0, total: 0 };
      syncWlSelectorLabel();
      renderWatchlist();
      syncWatchlistWs();
      restoreCnbcPollIfWatchdog();
      if (isWatchlistVisible()) refreshWatchlistQuotes(true);
      if (typeof populateScanScopes === "function") populateScanScopes();
      if (typeof populateSyncScopes === "function") populateSyncScopes();
      return { ok: true, created: true, wlId: wl.id, wlName: wl.name, added: uniqueIds.length, skipped: 0, total: uniqueIds.length };
    }

    let wlName = "";
    let added = 0;
    let skipped = 0;
    let total = 0;
    let found = false;
    mutateWatchlists((lists) => {
      const wl = lists.find((w) => w.id === targetWlId);
      if (!wl) return false;
      found = true;
      wlName = wl.name;
      for (let i = 0; i < uniqueIds.length; i++) {
        const sid = uniqueIds[i];
        if (wl.items.some((x) => wlItemMatches(x, sid))) {
          skipped++;
        } else {
          if (cfg.prepend) wl.items.unshift(sid);
          else wl.items.push(sid);
          added++;
        }
      }
      total = wl.items.length;
      if (added === 0) return false;
    });
    if (!found) return { ok: false, reason: "not_found", added: 0, skipped: 0, total: 0 };
    if (added > 0) {
      if (targetWlId === activeWlId) {
        renderWatchlist();
        syncWatchlistWs();
        restoreCnbcPollIfWatchdog();
        if (isWatchlistVisible()) refreshWatchlistQuotes(true);
      }
      if (typeof populateScanScopes === "function") populateScanScopes();
      if (typeof populateSyncScopes === "function") populateSyncScopes();
    }
    return { ok: true, created: false, wlId: targetWlId, wlName, added, skipped, total };
  }

  function renameWatchlist(id, rawName) {
    const name = String(rawName || "").trim().slice(0, 40);
    if (!name) return false;
    const ok = mutateWatchlists((lists) => {
      const wl = lists.find((w) => w.id === id);
      if (!wl) return false;
      wl.name = name;
    });
    if (!ok) return false;
    syncWlSelectorLabel();
    renderWatchlist();
    return true;
  }

  function deleteWatchlist(id) {
    const prevActive = activeWlId;
    if (wlDrag) finishWlDrag(false);
    const ok = mutateWatchlists((lists) => {
      if (lists.length <= 1) return false;
      const idx = lists.findIndex((w) => w.id === id);
      if (idx < 0) return false;
      lists.splice(idx, 1);
      if (id === prevActive) {
        return { activeId: lists[Math.max(0, idx - 1)].id };
      }
    });
    if (!ok) return false;
    if (id === prevActive) {
      syncWlSelectorLabel();
      renderWatchlist();
      syncWatchlistWs();
      restoreCnbcPollIfWatchdog();
      if (isWatchlistVisible()) refreshWatchlistQuotes(true);
    }
    return true;
  }

  function renderWatchlistMenu() {
    if (!wlPop) return;
    wlPop.innerHTML = "";
    const hdr = document.createElement("div");
    hdr.className = "pop-hdr";
    hdr.textContent = "Watchlists";
    wlPop.appendChild(hdr);

    let focusEl = null;
    for (const wl of watchlists) {
      const isAct = wl.id === activeWlId;
      const row = document.createElement("div");
      row.className = "wl-pop-row" + (isAct ? " active" : "");

      if (wlMenuMode && wlMenuMode.type === "rename" && wlMenuMode.id === wl.id) {
        row.classList.add("editing");
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "wl-pop-in";
        inp.maxLength = 40;
        inp.value = wl.name;
        inp.setAttribute("aria-label", "Watchlist name");
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "db-btn active";
        saveBtn.textContent = "Save";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "db-btn";
        cancelBtn.title = "Cancel (Esc)";
        cancelBtn.setAttribute("aria-label", "Cancel rename");
        cancelBtn.textContent = "\u00d7";
        const commit = () => {
          if (!renameWatchlist(wl.id, inp.value)) { inp.focus(); return; }
          wlMenuMode = null;
          renderWatchlistMenu();
        };
        const cancel = () => { wlMenuMode = null; renderWatchlistMenu(); };
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
        });
        saveBtn.addEventListener("click", (e) => { e.stopPropagation(); commit(); });
        cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); cancel(); });
        row.appendChild(inp);
        row.appendChild(saveBtn);
        row.appendChild(cancelBtn);
        wlPop.appendChild(row);
        focusEl = inp;
        continue;
      }

      if (wlMenuMode && wlMenuMode.type === "delete" && wlMenuMode.id === wl.id) {
        row.classList.add("editing");
        const msg = document.createElement("span");
        msg.className = "wl-pop-confirm";
        msg.textContent = `Delete "${wl.name}"?`;
        const yesBtn = document.createElement("button");
        yesBtn.type = "button";
        yesBtn.className = "db-btn danger";
        yesBtn.textContent = "Delete";
        const noBtn = document.createElement("button");
        noBtn.type = "button";
        noBtn.className = "db-btn";
        noBtn.textContent = "Cancel";
        yesBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = null;
          deleteWatchlist(wl.id);
          renderWatchlistMenu();
        });
        noBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = null;
          renderWatchlistMenu();
        });
        row.appendChild(msg);
        row.appendChild(yesBtn);
        row.appendChild(noBtn);
        wlPop.appendChild(row);
        continue;
      }

      const chk = document.createElement("span");
      chk.className = "wl-pop-chkmark";
      chk.textContent = isAct ? "\u2713" : "";
      const nameEl = document.createElement("span");
      nameEl.className = "wl-pop-name";
      nameEl.textContent = wl.name;
      nameEl.title = wl.name;
      const cnt = document.createElement("span");
      cnt.className = "wl-pop-cnt";
      cnt.textContent = String(wl.items.length);
      const acts = document.createElement("span");
      acts.className = "wl-pop-acts";

      const renBtn = document.createElement("button");
      renBtn.type = "button";
      renBtn.className = "wl-pop-act";
      renBtn.title = "Rename watchlist";
      renBtn.setAttribute("aria-label", `Rename ${wl.name}`);
      renBtn.textContent = "Rename";
      renBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        wlMenuMode = { type: "rename", id: wl.id };
        renderWatchlistMenu();
      });
      acts.appendChild(renBtn);

      if (watchlists.length > 1) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "wl-pop-act danger";
        delBtn.title = "Delete watchlist";
        delBtn.setAttribute("aria-label", `Delete ${wl.name}`);
        delBtn.textContent = "\u00d7";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = { type: "delete", id: wl.id };
          renderWatchlistMenu();
        });
        acts.appendChild(delBtn);
      }

      row.addEventListener("click", () => {
        wlMenuMode = null;
        switchWatchlist(wl.id);
        closeAllPopovers();
      });
      row.appendChild(chk);
      row.appendChild(nameEl);
      row.appendChild(cnt);
      row.appendChild(acts);
      wlPop.appendChild(row);
    }

    const sep1 = document.createElement("div");
    sep1.className = "pop-sep";
    wlPop.appendChild(sep1);

    if (wlMenuMode && wlMenuMode.type === "create") {
      const form = document.createElement("div");
      form.className = "wl-pop-form";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "wl-pop-in";
      inp.maxLength = 40;
      inp.placeholder = "New watchlist name";
      inp.setAttribute("aria-label", "New watchlist name");
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "db-btn active";
      addBtn.textContent = "Create";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "db-btn";
      cancelBtn.title = "Cancel (Esc)";
      cancelBtn.setAttribute("aria-label", "Cancel create");
      cancelBtn.textContent = "\u00d7";
      const commit = () => {
        if (!createWatchlist(inp.value)) { inp.focus(); return; }
        wlMenuMode = null;
        closeAllPopovers();
      };
      const cancel = () => { wlMenuMode = null; renderWatchlistMenu(); };
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
      });
      addBtn.addEventListener("click", (e) => { e.stopPropagation(); commit(); });
      cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); cancel(); });
      form.appendChild(inp);
      form.appendChild(addBtn);
      form.appendChild(cancelBtn);
      wlPop.appendChild(form);
      focusEl = inp;
    } else {
      const newBtn = document.createElement("button");
      newBtn.type = "button";
      newBtn.className = "pop-item wl-pop-add";
      newBtn.id = "wl-new-btn";
      newBtn.textContent = "+ New watchlist\u2026";
      newBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        wlMenuMode = { type: "create" };
        renderWatchlistMenu();
      });
      wlPop.appendChild(newBtn);

      const curWl = activeWatchlist();
      if (curWl) {
        const renCurBtn = document.createElement("button");
        renCurBtn.type = "button";
        renCurBtn.className = "pop-item";
        renCurBtn.id = "wl-rename-cur-btn";
        const renCurTxt = document.createElement("span");
        renCurTxt.className = "wl-pop-name";
        renCurTxt.textContent = `Rename "${curWl.name}"\u2026`;
        renCurBtn.title = `Rename "${curWl.name}"`;
        renCurBtn.appendChild(renCurTxt);
        renCurBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          wlMenuMode = { type: "rename", id: curWl.id };
          renderWatchlistMenu();
        });
        wlPop.appendChild(renCurBtn);
      }
    }

    const sep2 = document.createElement("div");
    sep2.className = "pop-sep";
    wlPop.appendChild(sep2);

    const fsRow = document.createElement("div");
    fsRow.className = "wl-pop-fs";
    fsRow.addEventListener("click", (e) => e.stopPropagation());
    const fsLbl = document.createElement("span");
    fsLbl.textContent = "Font size";
    const fsCtrl = document.createElement("span");
    fsCtrl.className = "proj-ctrl";
    const fsDec = document.createElement("button");
    fsDec.type = "button";
    fsDec.className = "proj-step";
    fsDec.id = "wl-fs-dec";
    fsDec.textContent = "\u2212";
    fsDec.setAttribute("aria-label", "Decrease watchlist font size");
    fsDec.title = `Smaller (min ${WL_FONT_MIN}px)`;
    fsDec.addEventListener("click", () => {
      if (wlFontSize > WL_FONT_MIN) { wlFontSize--; applyWlFontSize(true); }
    });
    const fsVal = document.createElement("button");
    fsVal.type = "button";
    fsVal.className = "wl-fs-val";
    fsVal.id = "wl-fs-val";
    fsVal.setAttribute("aria-label", "Reset watchlist font size");
    fsVal.addEventListener("click", () => {
      if (wlFontSize !== WL_FONT_DEFAULT) { wlFontSize = WL_FONT_DEFAULT; applyWlFontSize(true); }
    });
    const fsInc = document.createElement("button");
    fsInc.type = "button";
    fsInc.className = "proj-step";
    fsInc.id = "wl-fs-inc";
    fsInc.textContent = "+";
    fsInc.setAttribute("aria-label", "Increase watchlist font size");
    fsInc.title = `Larger (max ${WL_FONT_MAX}px)`;
    fsInc.addEventListener("click", () => {
      if (wlFontSize < WL_FONT_MAX) { wlFontSize++; applyWlFontSize(true); }
    });
    fsCtrl.appendChild(fsDec);
    fsCtrl.appendChild(fsVal);
    fsCtrl.appendChild(fsInc);
    fsRow.appendChild(fsLbl);
    fsRow.appendChild(fsCtrl);
    wlPop.appendChild(fsRow);
    syncWlFontUi();

    const alLbl = document.createElement("label");
    alLbl.className = "pop-item";
    const alLeft = document.createElement("span");
    alLeft.className = "pop-left";
    const alChk = document.createElement("input");
    alChk.type = "checkbox";
    alChk.id = "wl-show-alerts-chk";
    alChk.checked = showAlertsTab;
    alChk.addEventListener("change", () => {
      showAlertsTab = alChk.checked;
      applyAlertsTabVis(true);
    });
    const alTxt = document.createElement("span");
    alTxt.textContent = "Show Alerts tab";
    alLeft.appendChild(alChk);
    alLeft.appendChild(alTxt);
    alLbl.appendChild(alLeft);
    wlPop.appendChild(alLbl);
    if (isZh()) applyI18nToDom(wlPop);

    if (focusEl) {
      focusEl.focus();
      if (focusEl.value) focusEl.select();
    }
  }

  function normalizeSideTab(tab) {
    if (tab === "nl") return "nl";
    if (tab === "th") return "th";
    if (tab === "al" && showAlertsTab) return "al";
    return "wl";
  }

  function closeSidePanel(persist = true) {
    const curTab = sideTabBtns.find((b) => b.classList.contains("active"))?.dataset.stab || "wl";
    sidePanel.hidden = true;
    panelBtn.classList.remove("active");
    if (notesPanelBtn) notesPanelBtn.classList.remove("active");
    if (tradesPanelBtn) tradesPanelBtn.classList.remove("active");
    if (rpPaperBtn) rpPaperBtn.classList.remove("active");
    if (typeof syncMoreBtnIndicator === "function") syncMoreBtnIndicator();
    if (wlPop) { wlPop.hidden = true; wlMenuMode = null; }
    if (wlSelBtn) wlSelBtn.setAttribute("aria-expanded", "false");
    hideWlHoverPop();
    if (typeof hideNlHoverPop === "function") hideNlHoverPop();
    stopWatchlistLive();
    if (persist) lsSet("tv.sidePanel", { open: false, tab: normalizeSideTab(curTab) });
    resize();
  }

  function openSidePanel(tab = "wl", toggle = false, persist = true) {
    if (IS_EMBED) return;
    if (tab === "pt" && (!replayActive || replayLoading)) tab = "wl";
    const isOpen = !sidePanel.hidden;
    const curTab = sideTabBtns.find((b) => b.classList.contains("active"))?.dataset.stab;
    if (toggle && isOpen && curTab === tab) {
      closeSidePanel(persist);
      return;
    }
    sidePanel.hidden = false;
    panelBtn.classList.toggle("active", tab === "wl" || tab === "al");
    if (notesPanelBtn) notesPanelBtn.classList.toggle("active", tab === "nl");
    if (tradesPanelBtn) tradesPanelBtn.classList.toggle("active", tab === "th");
    if (rpPaperBtn) rpPaperBtn.classList.toggle("active", tab === "pt");
    if (typeof syncMoreBtnIndicator === "function") syncMoreBtnIndicator();
    if (wlPop) { wlPop.hidden = true; wlMenuMode = null; }
    if (wlSelBtn) wlSelBtn.setAttribute("aria-expanded", "false");
    sideTabBtns.forEach((b) => b.classList.toggle("active", b.dataset.stab === tab));
    document.getElementById("stab-wl").hidden = tab !== "wl";
    if (tab !== "wl") hideWlHoverPop();
    if (tab !== "nl" && typeof hideNlHoverPop === "function") hideNlHoverPop();
    const nlBody = document.getElementById("stab-nl");
    if (nlBody) nlBody.hidden = tab !== "nl";
    const thBody = document.getElementById("stab-th");
    if (thBody) thBody.hidden = tab !== "th";
    const ptBody = document.getElementById("stab-pt");
    if (ptBody) ptBody.hidden = tab !== "pt";
    document.getElementById("stab-al").hidden = tab !== "al";
    if (sideTabAl) sideTabAl.hidden = !(showAlertsTab || tab === "al");
    if (sideTabPt) sideTabPt.hidden = !(replayActive && !replayLoading);
    if (persist && tab !== "pt") lsSet("tv.sidePanel", { open: true, tab: normalizeSideTab(tab) });
    if (tab === "wl") {
      recomputeExtraIndicators();
      syncWlSelectorLabel();
      renderWatchlist();
      updateStatsBox();
      refreshWatchlistQuotes(true);
      startWatchlistLive();
    } else if (tab === "nl") {
      stopWatchlistLive();
      const curW = parseInt(sidePanel.style.width, 10) || 256;
      if (curW < 284) sidePanel.style.width = `${Math.min(340, Math.max(284, Math.floor(window.innerWidth * 0.24)))}px`;
      renderNoteList();
    } else if (tab === "th") {
      stopWatchlistLive();
      const curW = parseInt(sidePanel.style.width, 10) || 256;
      if (curW < 306) sidePanel.style.width = `${Math.min(360, Math.max(306, Math.floor(window.innerWidth * 0.25)))}px`;
      if (typeof renderTradeHistoryPanel === "function") renderTradeHistoryPanel();
    } else if (tab === "pt") {
      stopWatchlistLive();
      const curW = parseInt(sidePanel.style.width, 10) || 256;
      if (curW < 296) sidePanel.style.width = `${Math.min(340, Math.max(296, Math.floor(window.innerWidth * 0.24)))}px`;
      renderPaperPanel(true);
    } else {
      stopWatchlistLive();
      if (REAL_N > 0 && !alPriceIn.value) alPriceIn.value = String(DATA[REAL_N - 1][4]);
      renderAlerts();
    }
    resize();
  }

  if (panelBtn) {
    panelBtn.addEventListener("click", () => openSidePanel("wl", true));
    if (notesPanelBtn) notesPanelBtn.addEventListener("click", () => openSidePanel("nl", true));
    if (tradesPanelBtn) tradesPanelBtn.addEventListener("click", () => openSidePanel("th", true));
    sideClose.addEventListener("click", () => closeSidePanel(true));
    if (wlSelBtn) {
      wlSelBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!wlSelBtn.classList.contains("active")) {
          openSidePanel("wl", false);
          return;
        }
        const open = wlPop.hidden;
        closeAllPopovers(wlPop);
        wlMenuMode = null;
        wlPop.hidden = !open;
        wlSelBtn.setAttribute("aria-expanded", String(!wlPop.hidden));
        if (!wlPop.hidden) renderWatchlistMenu();
      });
    }
    if (sideTabNl) {
      sideTabNl.addEventListener("click", () => {
        closeAllPopovers();
        openSidePanel("nl", false);
      });
    }
    if (sideTabTh) {
      sideTabTh.addEventListener("click", () => {
        closeAllPopovers();
        openSidePanel("th", false);
      });
    }
    if (sideTabPt) {
      sideTabPt.addEventListener("click", () => {
        closeAllPopovers();
        openSidePanel("pt", false, false);
        syncReplayBtns();
      });
    }
    if (sideTabAl) {
      sideTabAl.addEventListener("click", () => {
        closeAllPopovers();
        openSidePanel("al", false);
      });
    }
  }
  syncWlSelectorLabel();
  applyAlertsTabVis(false);
  applyWlFontSize(false);

  function fmtWlPrice(sym, v) {
    if (!Number.isFinite(v)) return "\u2014";
    if (sym.kind === "mcap") return fmtCompact(v, false, "$", "axis");
    if (sym.kind === "pct") return `${v.toFixed(2)}%`;
    const dec = priceDecimalsFor(sym, v);
    const pfx = currencyPrefix(sym);
    return pfx + formatNumWithDec(v, dec);
  }

  let wlDrag = null;
  let wlJustDragged = false;
  let wlRenderPending = false;
  let wlAndroidEditMode = false;
  let wlCtxOpenedAtMs = 0;
  let wlDragAutoScrollRaf = 0;
  let wlDragLastClientY = 0;

  function isWatchlistEditMode() {
    return wlAndroidEditMode;
  }

  function syncWatchlistEditBtn() {
    const btn = document.getElementById("wl-tv-edit-btn");
    const tabEl = document.getElementById("stab-wl");
    if (tabEl) tabEl.classList.toggle("wl-edit-mode", wlAndroidEditMode);
    if (btn) {
      btn.textContent = t(wlAndroidEditMode ? "Done" : "Edit");
      btn.classList.toggle("active", wlAndroidEditMode);
      btn.setAttribute("aria-pressed", String(wlAndroidEditMode));
      btn.title = t(wlAndroidEditMode ? "Done" : "Edit watchlist");
    }
  }

  function setWatchlistEditMode(on, rerender = true) {
    const next = Boolean(on) && typeof isAndroidApp === "function" && isAndroidApp();
    if (wlDrag) finishWlDrag(false);
    if (wlAndroidEditMode === next) {
      syncWatchlistEditBtn();
      return;
    }
    wlAndroidEditMode = next;
    if (ctxMenu && !ctxMenu.hidden) ctxMenu.hidden = true;
    syncWatchlistEditBtn();
    if (rerender) {
      const prevScroll = wlListEl ? wlListEl.scrollTop : 0;
      renderWatchlist();
      if (wlListEl) wlListEl.scrollTop = prevScroll;
    }
  }

  function moveWatchlistItem(itemId, dest) {
    if (!itemId || (dest !== "top" && dest !== "bottom" && dest !== "up" && dest !== "down")) return;
    if (wlDrag) finishWlDrag(false);
    let changed = false;
    mutateWatchlists((lists, tid) => {
      const wl = lists.find((l) => l.id === tid);
      if (!wl || wl.items.length < 2) return false;
      const idx = wl.items.indexOf(itemId);
      if (idx < 0) return false;
      if ((dest === "top" || dest === "up") && idx === 0) return false;
      if ((dest === "bottom" || dest === "down") && idx === wl.items.length - 1) return false;
      const next = wl.items.slice();
      if (dest === "up") {
        next[idx] = next[idx - 1];
        next[idx - 1] = itemId;
      } else if (dest === "down") {
        next[idx] = next[idx + 1];
        next[idx + 1] = itemId;
      } else {
        const filtered = next.filter((x) => x !== itemId);
        if (dest === "top") filtered.unshift(itemId);
        else filtered.push(itemId);
        wl.items = filtered;
        changed = true;
        return;
      }
      wl.items = next;
      changed = true;
    });
    if (!changed) return;
    const prevScroll = wlListEl ? wlListEl.scrollTop : 0;
    renderWatchlist();
    if (wlListEl) wlListEl.scrollTop = prevScroll;
  }

  function appendAddToWatchlistCtxItem(menuEl, sym) {
    if (!menuEl || !sym || !sym.id || !Array.isArray(watchlists) || !watchlists.length) return;
    const wrap = document.createElement("div");
    wrap.className = "ctx-sub-wrap";

    const trig = document.createElement("button");
    trig.type = "button";
    trig.className = "pop-item ctx-sub-trigger";
    trig.dataset.ctxAction = "add-to-any-wl";
    const lblSpan = document.createElement("span");
    lblSpan.textContent = t(`Add ${sym.label} to watchlist\u2026`);
    const arrow = document.createElement("span");
    arrow.className = "ctx-sub-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "\u25b8";
    trig.append(lblSpan, arrow);

    const sub = document.createElement("div");
    sub.className = "ctx-submenu";
    sub.hidden = true;
    sub.setAttribute("role", "menu");
    sub.setAttribute("aria-label", isZh() ? "选择目标自选列表" : "Select target watchlist");

    const hdr = document.createElement("div");
    hdr.className = "pop-hdr";
    hdr.textContent = t("Watchlists");
    sub.appendChild(hdr);

    for (let i = 0; i < watchlists.length; i++) {
      const wl = watchlists[i];
      if (!wl || !wl.id) continue;
      const alreadyIn = Array.isArray(wl.items) && wl.items.some((x) => wlItemMatches(x, sym.id));
      const itemBtn = document.createElement("button");
      itemBtn.type = "button";
      itemBtn.className = "ctx-sub-item";
      itemBtn.dataset.wlTargetId = wl.id;
      if (alreadyIn) {
        itemBtn.disabled = true;
        itemBtn.title = isZh()
          ? `${sym.label} 已在“${t(wl.name)}”中`
          : `${sym.label} is already in "${wl.name}"`;
      }
      const left = document.createElement("span");
      left.className = "ctx-sub-item-left";
      const chk = document.createElement("span");
      chk.className = "ctx-sub-chk";
      chk.textContent = alreadyIn ? "\u2713" : "";
      const nameEl = document.createElement("span");
      nameEl.className = "ctx-sub-name";
      nameEl.textContent = t(wl.name);
      left.append(chk, nameEl);

      const cntEl = document.createElement("span");
      cntEl.className = "ctx-sub-cnt";
      cntEl.textContent = String(Array.isArray(wl.items) ? wl.items.length : 0);

      itemBtn.append(left, cntEl);
      if (!alreadyIn) {
        itemBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          menuEl.hidden = true;
          const res = addSymbolsToWatchlist(wl.id, [sym.id], { prepend: true });
          if (res && res.ok && res.added > 0) {
            showToast(isZh()
              ? `已将 ${sym.label} 添加到“${t(res.wlName)}”`
              : `Added ${sym.label} to "${res.wlName}"`);
          } else {
            showToast(isZh()
              ? `${sym.label} 已在“${t(wl.name)}”中`
              : `${sym.label} is already in "${wl.name}"`);
          }
        });
      }
      sub.appendChild(itemBtn);
    }

    let closeTimer = null;
    const cancelClose = () => { if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; } };
    const hideSub = () => {
      cancelClose();
      sub.hidden = true;
      trig.classList.remove("open");
    };
    const showSub = () => {
      cancelClose();
      if (!sub.hidden) return;
      sub.hidden = false;
      trig.classList.add("open");
      const tr = trig.getBoundingClientRect();
      const sw = sub.offsetWidth || 200;
      const sh = sub.offsetHeight || 160;
      const spaceRight = window.innerWidth - tr.right - 6;
      const left = spaceRight >= sw
        ? tr.right + 2
        : Math.max(6, tr.left - sw - 2);
      const top = Math.max(6, Math.min(window.innerHeight - sh - 6, tr.top - 4));
      sub.style.left = `${Math.round(left)}px`;
      sub.style.top = `${Math.round(top)}px`;
    };
    const scheduleClose = () => {
      cancelClose();
      closeTimer = setTimeout(hideSub, 180);
    };

    trig.addEventListener("pointerenter", (ev) => {
      if (ev.pointerType !== "touch") showSub();
    });
    trig.addEventListener("pointerleave", (ev) => {
      if (ev.pointerType !== "touch") scheduleClose();
    });
    trig.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (sub.hidden) showSub();
      else hideSub();
    });
    sub.addEventListener("pointerenter", cancelClose);
    sub.addEventListener("pointerleave", (ev) => {
      if (ev.pointerType !== "touch") scheduleClose();
    });
    // Single delegated listener on menuEl hides any open submenu when hovering sibling items (no listener leak)
    if (!menuEl._ctxSubOverBound) {
      menuEl._ctxSubOverBound = true;
      menuEl.addEventListener("pointerover", (ev) => {
        if (ev.pointerType === "touch") return;
        menuEl.querySelectorAll(".ctx-sub-wrap").forEach((w) => {
          if (!w.contains(ev.target)) {
            const sm = w.querySelector(".ctx-submenu");
            const tg = w.querySelector(".ctx-sub-trigger");
            if (sm && !sm.hidden) sm.hidden = true;
            if (tg) tg.classList.remove("open");
          }
        });
      });
    }

    wrap.append(trig, sub);
    menuEl.appendChild(wrap);
  }

  function openWatchlistRowContextMenu(e, it, idx, total) {
    e.preventDefault();
    e.stopPropagation();
    closeAllPopovers();
    ctxMenu.innerHTML = "";
    const addItem = (label, fn, { danger = false, disabled = false } = {}) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pop-item";
      if (danger) b.style.color = "var(--down)";
      if (disabled) b.disabled = true;
      b.textContent = t(label);
      if (!disabled) b.addEventListener("click", () => { ctxMenu.hidden = true; fn(); });
      ctxMenu.appendChild(b);
    };
    const addSep = () => { const s = document.createElement("div"); s.className = "pop-sep"; ctxMenu.appendChild(s); };
    const atTop = total < 2 || idx === 0;
    const atBot = total < 2 || idx === total - 1;
    const isAnd = typeof isAndroidApp === "function" && isAndroidApp();
    if (isAnd) {
      addItem("Edit / Reorder watchlist", () => setWatchlistEditMode(true));
      addSep();
    }
    addItem("Move up", () => moveWatchlistItem(it.id, "up"), { disabled: atTop });
    addItem("Move down", () => moveWatchlistItem(it.id, "down"), { disabled: atBot });
    addItem("Move to top", () => moveWatchlistItem(it.id, "top"), { disabled: atTop });
    addItem("Move to bottom", () => moveWatchlistItem(it.id, "bottom"), { disabled: atBot });
    addSep();
    if (!isAnd) {
      addItem(`Open ${it.sym.label} in new tab`, () => {
        const base = window.location.href.split("#")[0].split("?")[0];
        window.open(`${base}#${encodeURIComponent(urlTokenForSymbol(it.sym)).replace(/%3A/gi, ":")}`, "_blank", "noopener,noreferrer");
      });
    }
    if (!replayBlind && activeSymbol && it.sym.id !== activeSymbol.id && typeof openCorrModal === "function") {
      addItem(`Correlate with ${activeSymbol.label}`, () => openCorrModal(activeSymbol, it.sym));
    }
    if (!replayBlind && typeof openVolModal === "function") {
      addItem(`Volatility chart (${it.sym.label})`, () => openVolModal(it.sym));
    }
    if (!replayBlind && typeof openSymbolInfoModal === "function") {
      addItem(`Symbol Info (${it.sym.label})\u2026`, () => openSymbolInfoModal(it.sym));
    }
    appendAddToWatchlistCtxItem(ctxMenu, it.sym);
    const wlName = activeWatchlist().name;
    addItem(`Remove ${it.sym.label} from "${wlName}"`, () => {
      removeSymbolFromWatchlistConfirmed(it.sym.id, null);
    }, { danger: true });
    ctxMenu.hidden = false;
    const mw = ctxMenu.offsetWidth || 210, mh = ctxMenu.offsetHeight || 220;
    const bottomPad = isAnd ? 64 : 6;
    ctxMenu.style.left = `${Math.max(6, Math.min(window.innerWidth - mw - 6, e.clientX))}px`;
    ctxMenu.style.top = `${Math.max(6, Math.min(window.innerHeight - mh - bottomPad, e.clientY))}px`;
  }

  function hideWlHoverPop() {
    if (wlHoverTimer) { clearTimeout(wlHoverTimer); wlHoverTimer = null; }
    wlHoverSymId = null;
    wlHoverRowEl = null;
    if (wlHoverPopEl) wlHoverPopEl.hidden = true;
  }

  function getWlDisplayQuote(symId) {
    const storedQ = wlQuotes.get(symId);
    const isAct = shouldUseActiveQuoteForWl(symId, storedQ);
    return isAct
      ? {
          px: displayedActiveQuote.price,
          chgPct: displayedActiveQuote.pct,
          ext: displayedActiveQuote.ext !== undefined ? displayedActiveQuote.ext : (storedQ ? storedQ.ext : null),
          status: displayedActiveQuote.status !== undefined ? displayedActiveQuote.status : (storedQ ? storedQ.status : ""),
          regDate: displayedActiveQuote.regDate !== undefined ? displayedActiveQuote.regDate : (storedQ ? storedQ.regDate : ""),
        }
      : storedQ;
  }

  function isSelectedChartSym(sym) {
    return Boolean(!replayBlind && sym && activeSymbol && sym.id === activeSymbol.id);
  }

  function renderWlHoverPop(sym, rowEl) {
    if (!wlHoverPopEl || !sym || !rowEl || !rowEl.isConnected || !isWatchlistVisible() || wlDrag || isSelectedChartSym(sym)) {
      hideWlHoverPop();
      return;
    }
    const scale = wlFontSize / WL_FONT_DEFAULT;
    wlHoverPopEl.style.setProperty("--wl-scale", String(scale));
    wlHoverPopEl.classList.toggle("active-sym", Boolean(!replayBlind && activeSymbol && sym.id === activeSymbol.id));

    const q = getWlDisplayQuote(sym.id);
    const chg = q ? q.chgPct : NaN;
    const chgCls = pctChangeClass(chg);
    const pxTxt = q ? fmtWlPrice(sym, q.px) : "\u2014";
    const chgTxt = fmtPctChange(chg);
    const ext = visibleWlExt(sym, q);

    wlHoverPopEl.textContent = "";

    const mainRow = document.createElement("div");
    mainRow.className = "wl-hover-main";
    const symEl = document.createElement("span");
    symEl.className = "wl-hover-sym";
    symEl.textContent = sym.label;
    const numsEl = document.createElement("span");
    numsEl.className = "wl-hover-nums";
    const pxEl = document.createElement("span");
    pxEl.className = "wl-hover-px";
    pxEl.textContent = pxTxt;
    const chgEl = document.createElement("span");
    chgEl.className = chgCls ? `wl-hover-chg ${chgCls}` : "wl-hover-chg";
    chgEl.textContent = chgTxt;
    numsEl.append(pxEl, chgEl);
    mainRow.append(symEl, numsEl);
    wlHoverPopEl.appendChild(mainRow);

    if (sym.desc && sym.desc !== sym.label) {
      const descEl = document.createElement("div");
      descEl.className = "wl-hover-desc";
      descEl.textContent = sym.desc;
      wlHoverPopEl.appendChild(descEl);
    }

    if (ext) {
      const isHl = ext.tag === "HL";
      const extRow = document.createElement("div");
      extRow.className = "wl-hover-ext";
      const tagEl = document.createElement("span");
      tagEl.className = isHl ? "wl-hover-ext-tag hl" : "wl-hover-ext-tag";
      tagEl.textContent = isHl ? "HL \u00b7 Hyperliquid 24/7" : (ext.tag === "PM" ? "PM \u00b7 Pre-market" : "AH \u00b7 After-hours");
      const valsEl = document.createElement("span");
      valsEl.className = "wl-hover-ext-vals";
      const ePxEl = document.createElement("span");
      ePxEl.textContent = fmtWlPrice(sym, ext.px);
      const eChgEl = document.createElement("span");
      const eCls = pctChangeClass(ext.chgPct);
      eChgEl.className = eCls ? `wl-hover-ext-chg ${eCls}` : "wl-hover-ext-chg";
      eChgEl.textContent = fmtPctChange(ext.chgPct);
      valsEl.append(ePxEl, eChgEl);
      extRow.append(tagEl, valsEl);
      wlHoverPopEl.appendChild(extRow);
    }

    wlHoverPopEl.hidden = false;
    const rowRect = rowEl.getBoundingClientRect();
    const panelRect = sidePanel ? sidePanel.getBoundingClientRect() : rowRect;
    const popRect = wlHoverPopEl.getBoundingClientRect();
    const anchorLeft = Math.min(rowRect.left, panelRect.left);
    const left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, anchorLeft - popRect.width - 10));
    const midY = rowRect.top + rowRect.height * 0.5;
    const top = Math.max(8, Math.min(window.innerHeight - popRect.height - 8, midY - popRect.height * 0.5));
    wlHoverPopEl.style.left = `${Math.round(left)}px`;
    wlHoverPopEl.style.top = `${Math.round(top)}px`;
  }

  function scheduleWlHoverPop(sym, rowEl) {
    if (!wlHoverPopEl || !sym || !rowEl || wlDrag || (ctxMenu && !ctxMenu.hidden)) return;
    if (isSelectedChartSym(sym)) { hideWlHoverPop(); return; }
    if (wlHoverSymId === sym.id && wlHoverRowEl === rowEl && (wlHoverTimer || !wlHoverPopEl.hidden)) return;
    if (wlHoverTimer) { clearTimeout(wlHoverTimer); wlHoverTimer = null; }
    if (!wlHoverPopEl.hidden) wlHoverPopEl.hidden = true;
    wlHoverSymId = sym.id;
    wlHoverRowEl = rowEl;
    wlHoverTimer = setTimeout(() => {
      wlHoverTimer = null;
      if (wlHoverSymId === sym.id && wlHoverRowEl === rowEl) renderWlHoverPop(sym, rowEl);
    }, WL_HOVER_DELAY_MS);
  }

  if (wlListEl) {
    wlListEl.addEventListener("pointerleave", hideWlHoverPop);
    wlListEl.addEventListener("scroll", hideWlHoverPop, { passive: true });
  }

  function renderWatchlist() {
    if (!wlListEl) return;
    if (wlDrag) { wlRenderPending = true; return; }
    wlRenderPending = false;
    wlListEl.innerHTML = "";
    wlRowRefs.clear();
    // Keep active symbol row locked to displayedActiveQuote (the single source of truth shared
    // with the browser tab title and chart headline), without letting a bar-derived fallback
    // downgrade a fresh live API/WS quote.
    const actPrevQ = activeSymbol ? wlQuotes.get(activeSymbol.id) : null;
    if (activeSymbol && shouldUseActiveQuoteForWl(activeSymbol.id, actPrevQ)) {
      const prevQ = actPrevQ;
      const isCbAct = isCoinbaseSymbol(activeSymbol);
      const prevCloseSrc = isCbAct && Number.isFinite(displayedActiveQuote.prevClose) && displayedActiveQuote.prevClose > 0
        ? (displayedActiveQuote.src === "api" && cbPrevCloseFailed.has(activeSymbol.id) ? "24h" : "utc")
        : (prevQ && prevQ.prevCloseSrc ? prevQ.prevCloseSrc : "");
      wlQuotes.set(activeSymbol.id, {
        px: displayedActiveQuote.price,
        prevClose: displayedActiveQuote.prevClose,
        prevCloseSrc,
        open24h: prevQ && Number.isFinite(prevQ.open24h) ? prevQ.open24h : NaN,
        chgPct: displayedActiveQuote.pct,
        ext: displayedActiveQuote.ext !== undefined ? displayedActiveQuote.ext : (prevQ ? prevQ.ext : null),
        status: displayedActiveQuote.status !== undefined ? displayedActiveQuote.status : (prevQ ? prevQ.status : ""),
        regDate: displayedActiveQuote.regDate !== undefined ? displayedActiveQuote.regDate : (prevQ ? prevQ.regDate : ""),
        src: displayedActiveQuote.src || "api",
        ts: displayedActiveQuote.ts || Date.now(),
      });
    }
    const items = watchlist.map((id) => {
      const sym = resolveInitialSymbol(id);
      return { id, sym, q: wlQuotes.get(sym.id) || wlQuotes.get(id) };
    });
    const displayedIds = items.map((it) => it.id);

    items.forEach((it, idx) => {
      const row = document.createElement("div");
      row.className = "wl-row" + (!replayBlind && it.sym.id === activeSymbol.id ? " active" : "");
      row.dataset.wlIdx = String(idx);
      const chg = it.q ? it.q.chgPct : NaN;
      const chgCls = pctChangeClass(chg);
      const chgTxt = fmtPctChange(chg);
      const ext = visibleWlExt(it.sym, it.q);
      let extTagHtml = "", extPxHtml = "", extChgHtml = "";
      if (ext) {
        const isHl = ext.tag === "HL";
        const eCls = pctChangeClass(ext.chgPct);
        const ePctTxt = fmtPctChange(ext.chgPct);
        const ePxTxt = fmtWlPrice(it.sym, ext.px);
        const tip = isHl && typeof formatHlExtTooltip === "function"
          ? formatHlExtTooltip(ext, ePxTxt, ePctTxt)
          : `${ext.tag === "PM" ? "Pre-market" : "After-hours"}: ${ePxTxt}${ext.chg ? ` (${ext.chg}, ${ePctTxt})` : ` (${ePctTxt})`}${ext.when ? ` \u00b7 ${ext.when}` : ""}`;
        const tipEsc = escHtml(tip);
        extTagHtml = `<span class="${isHl ? "wl-ext-tag hl" : "wl-ext-tag"}" title="${tipEsc}">${escHtml(ext.tag)}</span>`;
        extPxHtml = `<span class="wl-ext-val" title="${tipEsc}">${escHtml(ePxTxt)}</span>`;
        extChgHtml = `<span class="wl-ext-val ${eCls}" title="${tipEsc}">${escHtml(ePctTxt)}</span>`;
      }
      const pxTxt = it.q ? fmtWlPrice(it.sym, it.q.px) : "\u2014";
      const isAndroidRow = typeof isAndroidApp === "function" && isAndroidApp();
      const isEditRow = isAndroidRow && wlAndroidEditMode;
      if (isEditRow) {
        const av = typeof tvSymbolAvatar === "function" ? tvSymbolAvatar(it.sym) : { txt: it.sym.label.slice(0, 3), bg: "#0284c7" };
        const desc = it.sym.desc && it.sym.desc !== it.sym.label ? it.sym.desc : (it.sym.exchange || "");
        const descHtml = desc ? `<span class="wl-desc-sub">${escHtml(desc)}</span>` : "";
        const atTop = items.length < 2 || idx === 0;
        const atBot = items.length < 2 || idx === items.length - 1;
        row.innerHTML =
          `<button type="button" class="wl-edit-del" aria-label="Remove ${escHtml(it.sym.label)}" title="Remove ${escHtml(it.sym.label)}"><span class="wl-edit-del-ico" aria-hidden="true">\u2212</span></button>` +
          `<span class="wl-row-left">` +
            `<span class="wl-avatar" style="background:${escHtml(av.bg)}">${escHtml(av.txt)}</span>` +
            `<span class="wl-title-stack"><span class="wl-title-line"><span class="wl-sym">${escHtml(it.sym.label)}</span></span>${descHtml}</span>` +
          `</span>` +
          `<span class="wl-edit-acts">` +
            `<button type="button" class="wl-edit-move" data-dir="up" aria-label="Move ${escHtml(it.sym.label)} up" title="Move up"${atTop ? " disabled" : ""}>\u2191</button>` +
            `<button type="button" class="wl-edit-move" data-dir="down" aria-label="Move ${escHtml(it.sym.label)} down" title="Move down"${atBot ? " disabled" : ""}>\u2193</button>` +
            `<span class="wl-grip wl-edit-grip" role="button" aria-label="Drag to reorder ${escHtml(it.sym.label)}" title="Drag to reorder"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M4 10h12M4 14h12"/></svg></span>` +
          `</span>`;
        const delBtn = row.querySelector(".wl-edit-del");
        if (delBtn) delBtn.addEventListener("click", (ev) => { ev.stopPropagation(); removeSymbolFromWatchlistDirect(it.sym.id); });
        row.querySelectorAll(".wl-edit-move").forEach((mb) => {
          mb.addEventListener("click", (ev) => {
            ev.stopPropagation();
            moveWatchlistItem(it.id, mb.dataset.dir);
          });
        });
      } else if (isAndroidRow) {
        const av = typeof tvSymbolAvatar === "function" ? tvSymbolAvatar(it.sym) : { txt: it.sym.label.slice(0, 3), bg: "#0284c7" };
        const desc = it.sym.desc && it.sym.desc !== it.sym.label ? it.sym.desc : (it.sym.exchange || "");
        const descHtml = desc ? `<span class="wl-desc-sub">${escHtml(desc)}</span>` : "";
        row.innerHTML =
          `<span class="wl-row-left">` +
            `<span class="wl-avatar" style="background:${escHtml(av.bg)}">${escHtml(av.txt)}</span>` +
            `<span class="wl-title-stack"><span class="wl-title-line"><span class="wl-sym">${escHtml(it.sym.label)}</span>${extTagHtml}</span>${descHtml}</span>` +
          `</span>` +
          `<span class="wl-right-stack">` +
            `<span class="wl-px"><span>${escHtml(pxTxt)}</span>${extPxHtml}</span>` +
            `<span class="wl-chg"><span class="${chgCls}">${escHtml(chgTxt)}</span>${extChgHtml}</span>` +
          `</span>`;
      } else {
        row.innerHTML =
          `<span class="wl-sym-col"><span class="wl-lead"><span class="wl-grip" aria-hidden="true" title="Drag to reorder">\u22ee\u22ee</span><span class="wl-sym">${escHtml(it.sym.label)}</span></span>${extTagHtml}</span>` +
          `<span class="wl-px"><span>${escHtml(pxTxt)}</span>${extPxHtml}</span>` +
          `<span class="wl-chg"><span class="${chgCls}">${escHtml(chgTxt)}</span>${extChgHtml}</span>`;
      }
      row.addEventListener("pointerenter", (e) => { if (!isEditRow && e.pointerType !== "touch") scheduleWlHoverPop(it.sym, row); });
      row.addEventListener("pointermove", (e) => { if (!isEditRow && e.pointerType !== "touch" && wlHoverSymId !== it.sym.id) scheduleWlHoverPop(it.sym, row); });
      row.addEventListener("pointerleave", () => { if (wlHoverRowEl === row) hideWlHoverPop(); });
      let wlLpTimer = null;
      let wlLpFired = false;
      let wlLpStart = null;
      const clearWlLp = () => { if (wlLpTimer) { clearTimeout(wlLpTimer); wlLpTimer = null; } wlLpStart = null; };
      row.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || e.target.closest("button")) return;
        hideWlHoverPop();
        wlLpFired = false;
        const gripHit = e.target.closest(".wl-grip");
        if (e.pointerType === "touch") {
          if (gripHit) {
            e.preventDefault();
            try { gripHit.setPointerCapture(e.pointerId); } catch (_) {}
            try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
          } else {
            if (isAndroidRow && !isEditRow) {
              const cx = e.clientX, cy = e.clientY;
              wlLpStart = { x: cx, y: cy };
              wlLpTimer = setTimeout(() => {
                wlLpTimer = null;
                wlLpFired = true;
                wlCtxOpenedAtMs = Date.now();
                try { if (navigator.vibrate) navigator.vibrate(15); } catch (_) {}
                openWatchlistRowContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: cx, clientY: cy }, it, idx, items.length);
              }, 460);
            }
            return;
          }
        } else if (isEditRow && !gripHit) {
          return;
        }
        wlDragLastClientY = e.clientY;
        wlDrag = {
          fromIdx: idx,
          targetIdx: idx,
          startY: e.clientY,
          moved: false,
          row,
          captureEl: gripHit || null,
          order: displayedIds.slice(),
          pointerId: e.pointerId,
        };
      });
      if (isAndroidRow) {
        row.addEventListener("pointermove", (e) => {
          if (wlLpStart && Math.hypot(e.clientX - wlLpStart.x, e.clientY - wlLpStart.y) > 8) clearWlLp();
        });
        row.addEventListener("pointerup", clearWlLp);
        row.addEventListener("pointercancel", clearWlLp);
      }
      row.addEventListener("contextmenu", (e) => {
        if (isEditRow) { e.preventDefault(); e.stopPropagation(); return; }
        if (Date.now() - wlCtxOpenedAtMs < 650) { e.preventDefault(); e.stopPropagation(); return; }
        hideWlHoverPop();
        openWatchlistRowContextMenu(e, it, idx, items.length);
      });
      row.addEventListener("click", () => {
        if (isEditRow) return;
        if (wlJustDragged || wlLpFired || Date.now() - wlCtxOpenedAtMs < 650) { wlLpFired = false; return; }
        hideWlHoverPop();
        if (isAndroidRow && typeof shouldOpenAndroidOverview === "function" && shouldOpenAndroidOverview() && typeof openAndroidOverview === "function") {
          openAndroidOverview(it.sym);
          return;
        }
        setSymbol(it.sym.id);
        if (isAndroidRow && typeof setAndroidTab === "function") {
          if (typeof setAndroidChartFromOverview === "function") setAndroidChartFromOverview(false);
          setAndroidTab("chart");
        }
      });
      wlListEl.appendChild(row);
      const pxSpans = row.querySelectorAll(".wl-px span");
      const chgSpans = row.querySelectorAll(".wl-chg span");
      if (!isEditRow) {
        wlRowRefs.set(it.sym.id, {
          sym: it.sym,
          rowEl: row,
          hasExt: Boolean(ext),
          pxEl: pxSpans[0] || null,
          chgEl: chgSpans[0] || null,
          maxPxLen: pxTxt.length,
          maxChgLen: chgTxt.length,
          extTagEl: row.querySelector(".wl-ext-tag"),
          extPxEl: pxSpans[1] || null,
          extChgEl: chgSpans[1] || null,
        });
      }
    });
    if (items.length === 0) {
      const emp = document.createElement("div");
      emp.className = "wl-empty";
      emp.textContent = replayBlind
        ? "No symbols yet."
        : `No symbols yet. Click "+ Add current" to add ${activeSymbol ? activeSymbol.label : "a symbol"}.`;
      wlListEl.appendChild(emp);
    }
    if (wlAddBtn && activeSymbol) {
      if (replayBlind) {
        wlAddBtn.disabled = true;
        wlAddBtn.textContent = t("BLIND REPLAY");
        wlAddBtn.title = isZh() ? "盲测回放期间已隐藏标的" : "Symbol hidden during Blind Replay";
      } else {
        wlAddBtn.disabled = false;
        const inList = watchlist.some((x) => wlItemMatches(x, activeSymbol.id));
        const curName = activeWatchlist().name;
        wlAddBtn.textContent = t(inList ? "\u2713 In list" : "+ Add current");
        wlAddBtn.title = t(inList ? `Remove ${activeSymbol.label} from "${curName}"` : `Add ${activeSymbol.label} to "${curName}"`);
      }
    }
    fitSidePanelWidth();
    if (wlHoverSymId && wlHoverPopEl && !wlHoverPopEl.hidden) {
      const ref = wlRowRefs.get(wlHoverSymId);
      if (ref && ref.rowEl) {
        wlHoverRowEl = ref.rowEl;
        renderWlHoverPop(ref.sym, ref.rowEl);
      } else {
        hideWlHoverPop();
      }
    }
  }

  function fitSidePanelWidth() {
    const tabEl = document.getElementById("stab-wl");
    if (!sidePanel || sidePanel.hidden || !wlListEl || !tabEl || tabEl.hidden) return;
    const scale = wlFontSize / WL_FONT_DEFAULT;
    let maxSymW = 0;
    let maxPxW = 0;
    let maxChgW = 0;
    let gripW = Math.ceil(14 * scale);
    const rows = wlListEl.querySelectorAll(".wl-row");
    for (let i = 0; i < rows.length; i++) {
      const symEl = rows[i].querySelector(".wl-sym");
      if (symEl && symEl.scrollWidth > maxSymW) maxSymW = symEl.scrollWidth;
      const pxSpans = rows[i].querySelectorAll(".wl-px span");
      for (const sp of pxSpans) {
        const w = sp.offsetWidth;
        if (w > maxPxW) maxPxW = w;
      }
      const chgSpans = rows[i].querySelectorAll(".wl-chg span");
      for (const sp of chgSpans) {
        const w = sp.offsetWidth;
        if (w > maxChgW) maxChgW = w;
      }
      if (i === 0) {
        const g = rows[i].querySelector(".wl-grip");
        if (g) gripW = g.getBoundingClientRect().width + 3;
      }
    }
    const colsEl = tabEl.querySelector(".wl-cols");
    const colPx = Math.max(Math.round(72 * scale), Math.ceil(maxPxW + 2));
    const colChg = Math.max(Math.round(56 * scale), Math.ceil(maxChgW + 2));
    wlColPxW = colPx;
    wlColChgW = colChg;
    tabEl.style.setProperty("--wl-col-px", `${colPx}px`);
    tabEl.style.setProperty("--wl-col-chg", `${colChg}px`);
    const sbW = Math.max(0, wlListEl.offsetWidth - wlListEl.clientWidth);
    if (colsEl) colsEl.style.paddingRight = `${8 + sbW}px`;
    // Last + Chg% + gaps (8) + row padding (16) + border (1) + slack (8) = colSum + 33
    const needed = Math.ceil(maxSymW + gripW + colPx + colChg + 33 + sbW);
    const maxAllowed = Math.max(256, Math.min(560, Math.floor(window.innerWidth * 0.45)));
    const target = Math.max(256, Math.min(maxAllowed, needed));
    const cur = parseInt(sidePanel.style.width, 10) || 256;
    if (cur !== target) {
      sidePanel.style.width = `${target}px`;
    }
  }

  function clearWlDropMarks() {
    if (!wlListEl) return;
    wlListEl.querySelectorAll(".drop-before, .drop-after").forEach((el) => el.classList.remove("drop-before", "drop-after"));
  }

  function stopWlDragAutoScroll() {
    if (wlDragAutoScrollRaf) {
      cancelAnimationFrame(wlDragAutoScrollRaf);
      wlDragAutoScrollRaf = 0;
    }
  }

  function updateWlDragTarget(clientY) {
    const d = wlDrag;
    if (!d || !wlListEl) return;
    const rows = Array.from(wlListEl.querySelectorAll(".wl-row"));
    clearWlDropMarks();
    let target = rows.length;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (clientY < r.top + r.height * 0.5) {
        target = i;
        break;
      }
    }
    d.targetIdx = target;
    if (target !== d.fromIdx && target !== d.fromIdx + 1) {
      if (target < rows.length) rows[target].classList.add("drop-before");
      else if (rows.length) rows[rows.length - 1].classList.add("drop-after");
    }
  }

  function stepWlDragAutoScroll() {
    wlDragAutoScrollRaf = 0;
    if (!wlDrag || !wlDrag.moved || !wlListEl) return;
    const lr = wlListEl.getBoundingClientRect();
    const edge = 54;
    let delta = 0;
    if (wlDragLastClientY < lr.top + edge) {
      delta = -Math.ceil(((lr.top + edge - wlDragLastClientY) / edge) * 12);
    } else if (wlDragLastClientY > lr.bottom - edge) {
      delta = Math.ceil(((wlDragLastClientY - (lr.bottom - edge)) / edge) * 12);
    }
    if (delta !== 0) {
      const prev = wlListEl.scrollTop;
      wlListEl.scrollTop += delta;
      if (wlListEl.scrollTop !== prev) updateWlDragTarget(wlDragLastClientY);
      wlDragAutoScrollRaf = requestAnimationFrame(stepWlDragAutoScroll);
    }
  }

  function finishWlDrag(commit) {
    const d = wlDrag;
    if (!d) return;
    wlDrag = null;
    stopWlDragAutoScroll();
    clearWlDropMarks();
    if (d.captureEl && typeof d.captureEl.releasePointerCapture === "function") {
      try { d.captureEl.releasePointerCapture(d.pointerId); } catch (_) {}
    }
    if (wlListEl) wlListEl.classList.remove("is-dragging");
    d.row.classList.remove("dragging");
    if (d.moved) {
      wlJustDragged = true;
      setTimeout(() => { wlJustDragged = false; }, 0);
      if (commit && d.targetIdx !== d.fromIdx && d.targetIdx !== d.fromIdx + 1) {
        const movedId = d.order[d.fromIdx];
        const afterOrder = d.order.filter((_, idx) => idx !== d.fromIdx);
        const anchorIdx = d.targetIdx > d.fromIdx ? d.targetIdx - 1 : d.targetIdx;
        const anchorId = anchorIdx < afterOrder.length ? afterOrder[anchorIdx] : null;
        const prevScroll = wlListEl ? wlListEl.scrollTop : 0;
        mutateWatchlists((lists, tid) => {
          const wl = lists.find((l) => l.id === tid);
          if (!wl) return false;
          const without = wl.items.filter((x) => x !== movedId);
          if (without.length === wl.items.length) return false;
          let ins = without.length;
          if (anchorId !== null) {
            const pos = without.indexOf(anchorId);
            if (pos >= 0) ins = pos;
          }
          without.splice(ins, 0, movedId);
          wl.items = without;
        });
        renderWatchlist();
        if (wlListEl) wlListEl.scrollTop = prevScroll;
        return;
      }
      if (wlRenderPending) { syncWatchlistsFromStorage(); renderWatchlist(); }
    } else if (wlRenderPending) {
      setTimeout(() => { if (!wlDrag && wlRenderPending) { syncWatchlistsFromStorage(); renderWatchlist(); } }, 0);
    }
  }

  window.addEventListener("pointermove", (e) => {
    const d = wlDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.moved) {
      if (Math.abs(e.clientY - d.startY) < 4) return;
      d.moved = true;
      hideWlHoverPop();
      d.row.classList.add("dragging");
      if (wlListEl) wlListEl.classList.add("is-dragging");
    }
    e.preventDefault();
    wlDragLastClientY = e.clientY;
    updateWlDragTarget(e.clientY);
    if (!wlDragAutoScrollRaf && wlListEl) {
      const lr = wlListEl.getBoundingClientRect();
      if (e.clientY < lr.top + 54 || e.clientY > lr.bottom - 54) {
        wlDragAutoScrollRaf = requestAnimationFrame(stepWlDragAutoScroll);
      }
    }
  }, { passive: false });
  window.addEventListener("pointerup", (e) => {
    if (wlDrag && e.pointerId === wlDrag.pointerId) finishWlDrag(true);
  });
  window.addEventListener("pointercancel", (e) => {
    if (wlDrag && e.pointerId === wlDrag.pointerId) finishWlDrag(false);
  });

  let wlRefreshGen = 0;

  const wlCnbcDailyFetchMs = new Map();

  async function refreshWatchlistCnbc(fullRender = false, gen = wlRefreshGen) {
    if (wlCnbcInFlight && !fullRender) return;
    const quoteList = [];
    const dailyList = [];
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (!s || s.provider !== "cnbc") continue;
      if (s.cnbcDailyOnly) dailyList.push(s);
      else quoteList.push(s);
    }
    if (!quoteList.length && !dailyList.length) return;
    const reqId = ++wlCnbcReqId;
    wlCnbcInFlight = true;
    try {
      let anyUpdated = false;
      if (quoteList.length) {
        const CNBC_BATCH_MAX = 30;
        const chunks = [];
        for (let i = 0; i < quoteList.length; i += CNBC_BATCH_MAX) {
          chunks.push(quoteList.slice(i, i + CNBC_BATCH_MAX));
        }
        let sawBackoff = false;
        const results = await Promise.all(chunks.map(async (chunk) => {
          const qs = chunk.map((s) => s.cnbcSym || s.ticker).join("|");
          const r = await fetch(`${CNBC_QUOTE_API}?symbols=${encodeURIComponent(qs)}&output=json&exthrs=1`, { cache: "no-store" });
          if (r.status === 429 || r.status >= 500) { sawBackoff = true; return []; }
          if (!r.ok || gen !== wlRefreshGen || reqId !== wlCnbcReqId) return [];
          const d = await r.json();
          const fqs = d?.FormattedQuoteResult?.FormattedQuote;
          return Array.isArray(fqs) ? fqs : fqs ? [fqs] : [];
        }));
        if (sawBackoff) {
          wlCnbcBackoff = Math.min(4, wlCnbcBackoff + 1);
          return;
        }
        if (gen !== wlRefreshGen || reqId !== wlCnbcReqId) return;
        wlCnbcBackoff = 0;
        const prevPostSeen = typeof usMarketPostSeenTodayIso === "string" ? usMarketPostSeenTodayIso : "";
        const nowMs = Date.now();
        for (const arr of results) {
          for (const fq of arr) {
            const parsed = parseCnbcQuote(fq);
            if (!parsed) continue;
            const fqSym = String(fq.symbol || "").toUpperCase();
            const sym = quoteList.find((s) => (s.cnbcSym || s.ticker).toUpperCase() === fqSym);
            if (!sym) continue;
            if (activeSymbol && sym.id === activeSymbol.id) {
              if (liveEnabled && !replayActive) {
                cnbcQuoteBackoff = 0;
                applyActiveCnbcQuote(parsed, sym.id);
              }
              continue;
            }
            const prevQ = wlQuotes.get(sym.id);
            const resolvedExt = resolveWlExt(sym.id, parsed, prevQ);
            wlQuotes.set(sym.id, { px: parsed.px, prevClose: parsed.pc, chgPct: parsed.chgPct, ext: resolvedExt, status: parsed.status, regDate: parsed.regDate, src: "api", ts: nowMs });
            anyUpdated = true;
            if (!fullRender) scheduleWlPatch(sym.id);
          }
        }
        // If any US ticker just revealed an early close (POST_MKT), immediately sync sibling US rows (e.g. ETHD/YANG)
        if (!fullRender && typeof usMarketPostSeenTodayIso === "string" && usMarketPostSeenTodayIso && usMarketPostSeenTodayIso !== prevPostSeen) {
          for (const s of quoteList) {
            if (s.market === "us") scheduleWlPatch(s.id);
          }
        }
      }
      if (dailyList.length) {
        const nowMs = Date.now();
        const due = dailyList.filter((s) => {
          if (activeSymbol && s.id === activeSymbol.id && displayedActiveQuote && displayedActiveQuote.symId === s.id) return false;
          const lastMs = wlCnbcDailyFetchMs.get(s.id) || 0;
          return !wlQuotes.has(s.id) || nowMs - lastMs >= FNG_POLL_MS;
        });
        if (due.length) {
          const startStr = addDaysIso(utcTodayIso(), -14).replace(/-/g, "") + "000000";
          const endIso = addDaysIso(utcTodayIso(), 2).replace(/-/g, "") + "000000";
          await Promise.all(due.map(async (s) => {
            wlCnbcDailyFetchMs.set(s.id, nowMs);
            try {
              const { bars } = await fetchCnbcBars(s.cnbcSym || s.ticker, "1D", startStr, endIso, "EST5EDT");
              if (gen !== wlRefreshGen) return;
              const closes = [];
              for (const b of bars) {
                const c = parseCnbcNum(b && b.close);
                if (Number.isFinite(c) && c > 0) closes.push(c);
              }
              if (!closes.length) return;
              const c = closes[closes.length - 1];
              const pc = closes.length >= 2 ? closes[closes.length - 2] : c;
              wlQuotes.set(s.id, { px: c, prevClose: pc, chgPct: pc > 0 ? ((c - pc) / pc) * 100 : 0, ext: null, src: "api", ts: Date.now() });
              anyUpdated = true;
              if (!fullRender) scheduleWlPatch(s.id);
            } catch (_) {}
          }));
        }
      }
      if ((fullRender || anyUpdated) && fullRender && gen === wlRefreshGen) renderWatchlist();
    } catch (_) {
      wlCnbcBackoff = Math.min(4, wlCnbcBackoff + 1);
    } finally {
      if (wlCnbcReqId === reqId) wlCnbcInFlight = false;
    }
  }

  async function refreshWatchlistQq(fullRender = false, gen = wlRefreshGen) {
    if (wlQqInFlight && !fullRender) return;
    const qqList = [];
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (s && s.provider === "qq" && s.qqSym) qqList.push(s);
    }
    if (!qqList.length) return;
    const reqId = ++wlQqReqId;
    wlQqInFlight = true;
    try {
      const qs = qqList.map((s) => encodeURIComponent(s.qqSym)).join(",");
      const r = await fetch(`${QQ_QUOTE_API}${qs}`, { cache: "no-store" });
      if (r.status === 429 || r.status >= 500) {
        wlQqBackoff = Math.min(4, wlQqBackoff + 1);
        return;
      }
      if (!r.ok || gen !== wlRefreshGen || reqId !== wlQqReqId) return;
      wlQqBackoff = 0;
      const nowMs = Date.now();
      const text = await r.text();
      if (gen !== wlRefreshGen || reqId !== wlQqReqId) return;
      const qMap = parseQqQuoteMap(text);
      for (const sym of qqList) {
        const parsed = qMap.get(sym.qqSym.toLowerCase());
        if (!parsed) continue;
        if (activeSymbol && sym.id === activeSymbol.id) {
          if (liveEnabled && !replayActive) {
            cnbcQuoteBackoff = 0;
            applyActiveQqQuote(parsed, sym.id);
          }
          continue;
        }
        wlQuotes.set(sym.id, { px: parsed.px, prevClose: parsed.pc, chgPct: parsed.chgPct, ext: null, src: "api", ts: nowMs });
        if (!fullRender) scheduleWlPatch(sym.id);
      }
      if (fullRender && gen === wlRefreshGen) renderWatchlist();
    } catch (_) {
      wlQqBackoff = Math.min(4, wlQqBackoff + 1);
    } finally {
      if (wlQqReqId === reqId) wlQqInFlight = false;
    }
  }

  function applyCryptoIdxToWatchlist(qMap, deferPatch = false) {
    if (!qMap) return;
    const nowMs = Date.now();
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (!s || s.provider !== "index") continue;
      if (activeSymbol && s.id === activeSymbol.id && liveEnabled) continue;
      const q = qMap.get(s.id);
      if (!q) continue;
      wlQuotes.set(s.id, { px: q.c, prevClose: q.pc, chgPct: q.chgPct, ext: null, src: "api", ts: nowMs });
      if (deferPatch) scheduleWlPatch(s.id);
    }
  }
  _onCryptoIdxBatch = (qMap) => {
    if (isWatchlistVisible()) applyCryptoIdxToWatchlist(qMap, true);
  };

  _onHlQuotesUpdated = () => {
    const nowMs = Date.now();
    if (typeof hlXyzQuotes !== "undefined" && hlXyzQuotes && hlXyzQuotes.size) {
      for (const id of watchlist) {
        const s = resolveInitialSymbol(id);
        if (!s || s.provider !== "hyperliquid") continue;
        if (activeSymbol && s.id === activeSymbol.id && liveEnabled) continue;
        const ent = hlXyzQuotes.get(s.hlRaw);
        if (!ent) continue;
        const px = typeof hlPickLivePx === "function" ? hlPickLivePx(ent) : ent.markPx;
        if (!Number.isFinite(px) || px <= 0) continue;
        const pc = Number.isFinite(ent.prevDayPx) && ent.prevDayPx > 0 ? ent.prevDayPx : NaN;
        const chgPct = Number.isFinite(pc) ? ((px - pc) / pc) * 100 : NaN;
        wlQuotes.set(s.id, { px, prevClose: pc, chgPct, ext: null, status: "REG_MKT", src: "api", ts: ent.tsMs || nowMs });
        if (isWatchlistVisible()) scheduleWlPatch(s.id);
      }
    }
    if (isWatchlistVisible()) {
      for (const [sid, ref] of wlRowRefs) {
        if (!ref.sym) continue;
        if (ref.sym.provider === "hyperliquid" || (typeof hlXyzCoinForSym === "function" && hlXyzCoinForSym(ref.sym))) {
          scheduleWlPatch(sid);
        }
      }
    }
    if (!document.hidden && REAL_N > 0 && !replayActive && !replayBlind && (hoverIdx === null || hoverIdx === REAL_N - 1)) {
      if (activeSymbol && typeof hlXyzCoinForSym === "function" && hlXyzCoinForSym(activeSymbol)) {
        updateReadout(hoverIdx);
      }
    }
    if (typeof syncAndroidOverviewHlQuote === "function") syncAndroidOverviewHlQuote();
  };

  async function refreshWatchlistFng(fullRender = false, gen = wlRefreshGen) {
    const fngList = [];
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (s && s.provider === "fng") fngList.push(s);
    }
    if (!fngList.length) return;
    let any = false;
    await Promise.all(fngList.map(async (s) => {
      try {
        const rows = await fetchFngRows(s);
        if (gen !== wlRefreshGen || !rows.length) return;
        if (activeSymbol && s.id === activeSymbol.id && displayedActiveQuote && displayedActiveQuote.symId === s.id) return;
        const c = rows[rows.length - 1][4];
        const pc = rows.length >= 2 ? rows[rows.length - 2][4] : rows[rows.length - 1][1];
        wlQuotes.set(s.id, { px: c, prevClose: pc, chgPct: pc > 0 ? ((c - pc) / pc) * 100 : 0, ext: null, src: "api", ts: Date.now() });
        any = true;
        if (!fullRender) scheduleWlPatch(s.id);
      } catch (_) {}
    }));
    if (any && fullRender && gen === wlRefreshGen) renderWatchlist();
  }

  async function refreshWatchlistCryptoIdx(fullRender = false, gen = wlRefreshGen) {
    const hasIdx = watchlist.some((id) => { const s = resolveInitialSymbol(id); return isIndexSymbol(s) && !s.benchCol; });
    if (!hasIdx) return;
    const qMap = await fetchCryptoIndexBatch(false);
    if (!qMap || gen !== wlRefreshGen) return;
    applyCryptoIdxToWatchlist(qMap, !fullRender);
    if (fullRender && gen === wlRefreshGen) renderWatchlist();
  }

  async function refreshWatchlistQuotes(includeCoinbaseRest = true, forceCbPrev = false) {
    const gen = ++wlRefreshGen;
    const cbList = [];
    for (const id of watchlist) {
      const s = resolveInitialSymbol(id);
      if (s.provider === "index") {
        if (activeSymbol && s.id === activeSymbol.id && displayedActiveQuote && displayedActiveQuote.symId === s.id) continue;
        const liveQ = cryptoIdxLastMap && cryptoIdxLastMap.get(s.id);
        if (liveQ) {
          wlQuotes.set(s.id, { px: liveQ.c, prevClose: liveQ.pc, chgPct: liveQ.chgPct, ext: null, src: "api", ts: cryptoIdxLastFetchMs });
        } else {
          const iq = latestIndexQuote(s.id);
          if (iq) {
            wlQuotes.set(s.id, { px: iq.c, prevClose: iq.pc, chgPct: iq.chgPct, src: "daily", ts: Date.now() });
          }
        }
      } else if (s.provider === "hyperliquid") {
        if (activeSymbol && s.id === activeSymbol.id && displayedActiveQuote && displayedActiveQuote.symId === s.id) continue;
        const ent = typeof hlXyzQuotes !== "undefined" ? hlXyzQuotes.get(s.hlRaw) : null;
        if (ent) {
          const px = typeof hlPickLivePx === "function" ? hlPickLivePx(ent) : ent.markPx;
          if (Number.isFinite(px) && px > 0) {
            const pc = Number.isFinite(ent.prevDayPx) && ent.prevDayPx > 0 ? ent.prevDayPx : NaN;
            wlQuotes.set(s.id, { px, prevClose: pc, chgPct: Number.isFinite(pc) ? ((px - pc) / pc) * 100 : NaN, ext: null, status: "REG_MKT", src: "api", ts: ent.tsMs || Date.now() });
          }
        }
      } else if (s.provider === "coinbase") {
        cbList.push(s);
      }
    }
    renderWatchlist();
    const tasks = [refreshWatchlistCnbc(true, gen), refreshWatchlistQq(true, gen), refreshWatchlistCryptoIdx(true, gen), refreshWatchlistFng(true, gen)];
    if (typeof refreshHyperliquidQuotes === "function") tasks.push(refreshHyperliquidQuotes(false));
    if (cbList.length) {
      tasks.push(ensureWatchlistCbPrevCloses(forceCbPrev));
    }
    if (includeCoinbaseRest && cbList.length) {
      let sIdx = 0;
      const statsWorker = async () => {
        while (sIdx < cbList.length) {
          const s = cbList[sIdx++];
          if (activeSymbol && s.id === activeSymbol.id) continue;
          const wsOpen = Boolean(wlWs && wlWs.readyState === WebSocket.OPEN && wlWsSubs.has(s.id));
          const curQ = wlQuotes.get(s.id);
          if (curQ && curQ.src === "ws" && wsOpen) continue;
          try {
            const st = await fetchSpotTickerStats(s.id);
            if (st && gen === wlRefreshGen) {
              if (activeSymbol && s.id === activeSymbol.id) continue;
              const px = st.px, op = st.op;
              const prevQ = wlQuotes.get(s.id);
              const wsLive = Boolean(wlWs && wlWs.readyState === WebSocket.OPEN && wlWsSubs.has(s.id));
              if (prevQ && prevQ.src === "ws" && wsLive) {
                if (!Number.isFinite(prevQ.open24h) && Number.isFinite(op) && op > 0) {
                  wlQuotes.set(s.id, { ...prevQ, open24h: op });
                }
                continue;
              }
              if (Number.isFinite(px) && px > 0 && (!prevQ || (prevQ.src !== "api" && prevQ.src !== "ws") || Date.now() - prevQ.ts > 5000)) {
                applyCbWatchlistQuote(s.id, px, op, "stats");
              }
            }
          } catch (_) {}
        }
      };
      tasks.push(Promise.all(Array.from({ length: Math.min(CB_PREV_CLOSE_CONCURRENCY, cbList.length) }, statsWorker)));
    }
    await Promise.all(tasks);
  }

  function flushPendingEdits() {
    if (editingTextDraw) commitTextEditor(true);
    if (editingNoteDraw) commitNoteEditor(true);
    if (isDragging && (dragMode === "draw_handle" || dragMode === "draw_move")) saveDrawings();
    if (isDragging && dragMode === "divider") saveDraggedPaneFracs();
    if (wlDrag && wlDrag.moved) finishWlDrag(true);
    const ae = document.activeElement;
    if (ae && ae.tagName === "INPUT" && ae.value !== "") {
      if (ae.dataset && ae.dataset.maIdx !== undefined) {
        const v = Number(ae.value);
        if (Number.isFinite(v)) setMaPeriod(maEditTf, Number(ae.dataset.maIdx), v, false);
      } else if (ae === projCountIn) {
        const v = Number(ae.value);
        const cur = projForTf();
        if (Number.isFinite(v) && Math.abs(v - cur.count) > 1e-9) applyProjection(v, cur.target, false);
      } else if (ae === projTargetIn) {
        commitProjTargetInput(false);
      }
    }
    flushSavedIdxBars();
    flushSavedCbPrevClose();
    for (const key of Array.from(idbSaveTimers.keys())) {
      const idx = key.indexOf(":");
      if (idx > 0) flushIdbSave(key.slice(0, idx), key.slice(idx + 1));
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      flushPendingEdits();
      flushServerQueueBeacon();
      flushLinkedFileSave();
      if (typeof flushLanSyncSave === "function") flushLanSyncSave(false);
      if (typeof flushGhSyncSave === "function") flushGhSyncSave(false);
    } else {
      reconcileStorageKeys();
      pollServerStateIfChanged();
      if (typeof pollLinkedFileIfChanged === "function") pollLinkedFileIfChanged();
      if (typeof pollLanSyncIfChanged === "function") pollLanSyncIfChanged();
      if (typeof pollGhSyncIfChanged === "function") pollGhSyncIfChanged();
      if (!IS_EMBED && adjDiv && utcTodayIso() !== divLastSweepDate) {
        triggerDailyDividendRefresh();
      }
    }
    if (isWatchlistVisible()) {
      wlCnbcBackoff = 0;
      wlQqBackoff = 0;
      const curUtc = utcTodayIso();
      if (curUtc !== wlLastUtcDate) { wlLastUtcDate = curUtc; cbPrevCloseFailed.clear(); }
      refreshWatchlistCnbc(false);
      refreshWatchlistQq(false);
      if (typeof refreshHyperliquidQuotes === "function") refreshHyperliquidQuotes(false);
      ensureWatchlistCbPrevCloses(false);
      startWatchlistLive();
    } else {
      stopWatchlistLive();
    }
  });
  window.addEventListener("online", () => {
    if (typeof pollLanSyncIfChanged === "function") pollLanSyncIfChanged();
    if (typeof pollGhSyncIfChanged === "function") pollGhSyncIfChanged();
    if (isWatchlistVisible()) { wlCnbcBackoff = 0; wlQqBackoff = 0; cryptoIdxBackoff = 0; cryptoIdxLastFetchMs = 0; wlWsRetry = 0; cbPrevCloseFailed.clear(); refreshWatchlistQuotes(true, true); startWatchlistLive(); }
  });
  window.addEventListener("offline", stopWatchlistLive);
  window.addEventListener("pagehide", () => { flushPendingEdits(); flushServerQueueBeacon(); flushLinkedFileSave(); if (typeof flushLanSyncSave === "function") flushLanSyncSave(false); if (typeof flushGhSyncSave === "function") flushGhSyncSave(false); stopWatchlistLive(); });
  window.addEventListener("beforeunload", () => { flushPendingEdits(); flushServerQueueBeacon(); flushLinkedFileSave(); if (typeof flushLanSyncSave === "function") flushLanSyncSave(false); if (typeof flushGhSyncSave === "function") flushGhSyncSave(false); stopWatchlistLive(); });
  window.addEventListener("focus", () => {
    reconcileStorageKeys();
    pollServerStateIfChanged();
    if (typeof pollLinkedFileIfChanged === "function") pollLinkedFileIfChanged();
    if (typeof pollLanSyncIfChanged === "function") pollLanSyncIfChanged();
    if (typeof pollGhSyncIfChanged === "function") pollGhSyncIfChanged();
  });
  window.addEventListener("storage", (e) => {
    if (!e || e.key === null) reconcileStorageKeys();
    else {
      const raw = readLsRaw(e.key);
      if (lastSeenLsRaw.get(e.key) !== raw) {
        lastSeenLsRaw.set(e.key, raw);
        applyExternalStorageKey(e.key);
        if (SERVER_PERSISTED_KEYS.has(e.key)) scheduleLinkedFileSave(false);
      }
    }
  });
  window.addEventListener("resize", fitSidePanelWidth);

  if (wlAddBtn) {
    wlAddBtn.addEventListener("click", () => {
      if (activeSymbol) toggleSymbolInWatchlist(activeSymbol.id, wlAddBtn);
    });
    wlRefreshBtn.addEventListener("click", () => { wlCnbcBackoff = 0; wlQqBackoff = 0; cryptoIdxBackoff = 0; cryptoIdxLastFetchMs = 0; if (typeof hlBackoff !== "undefined") { hlBackoff = 0; hlLastFetchMs = 0; } cbPrevCloseFailed.clear(); refreshWatchlistQuotes(true, true); });
  }

  let showWlDetails = lsGet("tv.wlDetails", true) !== false;

  function applyWlDetailsVis(persist = false) {
    if (statsBoxEl) statsBoxEl.hidden = !showWlDetails;
    if (wlDetailsBtn) {
      wlDetailsBtn.classList.toggle("active", showWlDetails);
      wlDetailsBtn.setAttribute("aria-pressed", String(showWlDetails));
      wlDetailsBtn.title = showWlDetails ? "Hide symbol details" : "Show symbol details";
    }
    if (persist) lsSet("tv.wlDetails", showWlDetails);
    if (showWlDetails && sidePanel && !sidePanel.hidden) {
      recomputeExtraIndicators();
      updateStatsBox();
    }
    if (sidePanel && !sidePanel.hidden) fitSidePanelWidth();
  }
  if (wlDetailsBtn) {
    wlDetailsBtn.addEventListener("click", () => { showWlDetails = !showWlDetails; applyWlDetailsVis(true); });
  }
  if (statsHideBtn) {
    statsHideBtn.addEventListener("click", () => { if (showWlDetails) { showWlDetails = false; applyWlDetailsVis(true); } });
  }
  applyWlDetailsVis(false);

  function updateStatsBox() {
    if (!statsGridEl || sidePanel.hidden || !showWlDetails) return;
    if (replayBlind) {
      statsTitleEl.textContent = t("Blind Replay \u00b7 Details");
      statsGridEl.textContent = "";
      const msg = document.createElement("div");
      msg.style.cssText = "grid-column:1/-1;color:var(--muted);font-size:11px;";
      msg.textContent = isZh() ? "标的与真实价格已隐藏 — 点击“揭晓标的”显示。" : "Symbol & real prices hidden — click Reveal to show.";
      statsGridEl.appendChild(msg);
      return;
    }
    statsTitleEl.textContent = t(`${activeSymbol.label} \u00b7 Details`);
    if (REAL_N === 0) { statsGridEl.innerHTML = ""; return; }
    const look = isFiveDaySymbol() ? 252 : 365;
    let hi52 = -Infinity, lo52 = Infinity;
    const useDaily = DAILY.length > 0;
    const dSrc = useDaily ? DAILY : DATA.slice(0, REAL_N);
    const dLim = useDaily && replayActive && replayCutoffTs !== null ? dailyReplayLimit(replayCutoffTs) : dSrc.length;
    const dTbl = useDaily && isDivAdjustActive() ? getDivFactorTable() : null;
    const dFacs = dTbl && dTbl.factors.length === dSrc.length ? dTbl.factors : null;
    const anomMap = useDaily ? getBaseAnomalyInfo(false).byIdx : null;
    const symId = activeSymbol ? activeSymbol.id : "";
    for (let i = Math.max(0, dLim - look); i < dLim; i++) {
      const f = dFacs ? dFacs[i] : 1;
      const rec = anomMap ? anomMap.get(i) : null;
      const useFix = rec && isBaseAnomalyFixed(symId, false, rec.key);
      const hi = (useFix ? rec.fixed[1] : dSrc[i][2]) * f;
      const lo = (useFix ? rec.fixed[2] : dSrc[i][3]) * f;
      if (hi > hi52) hi52 = hi;
      if (lo < lo52) lo52 = lo;
    }
    const last = DATA[REAL_N - 1], prev = REAL_N > 1 ? DATA[REAL_N - 2] : last;
    let relVol = "\u2014";
    if (hasVolume() && REAL_N >= 20) {
      let vs = 0; for (let i = REAL_N - 20; i < REAL_N; i++) vs += DATA[i][5];
      if (vs > 0) relVol = `${(last[5] / (vs / 20)).toFixed(2)}\u00d7`;
    }
    const rsiV = rsiData[REAL_N - 1];
    const atrV = atrData[REAL_N - 1];
    const cells = [
      ["52W High", isFinite(hi52) ? fmtPriceFull(hi52) : "\u2014"],
      ["52W Low", isFinite(lo52) ? fmtPriceFull(lo52) : "\u2014"],
      ["Prev Close", fmtPriceFull(prev[4])],
      ["Rel Vol (20)", relVol],
      ["RSI (14)", rsiV != null ? rsiV.toFixed(1) : "\u2014"],
      ["ATR (14)", atrV != null ? fmtMacd(atrV, 0, atrV) : "\u2014"],
    ];
    statsGridEl.innerHTML = cells.map(([k, v]) => `<div><span class="sk">${t(k)}</span><span class="sv">${v}</span></div>`).join("");
  }
  _updateStats = updateStatsBox;
