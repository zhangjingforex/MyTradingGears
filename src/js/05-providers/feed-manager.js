  const wsFallbackSkip = new Set();
  let wsLastTargetId = null;

  function setSpotLiveStatus(provider) {
    const src = SPOT_SOURCE_LABEL[provider] ? provider : "coinbase";
    setActiveSpotSource(src);
    const srcLabel = SPOT_SOURCE_LABEL[src] || "Coinbase";
    const last = lastSyncTime || "just now";
    const detail = src === "coinbase"
      ? `Streaming ${activeSymbol.label} live from Coinbase \u00b7 REST synced ${last} \u00b7 Click to pause`
      : `Streaming ${activeSymbol.label} live from ${srcLabel} (fallback \u00b7 auto-returning to Coinbase) \u00b7 REST synced ${last} \u00b7 Click to pause`;
    setLiveStatus("live", "Live", detail);
  }

  function pickActiveWsProvider(symId) {
    if (isCoinbasePreferred(true)) return "coinbase";
    if (!krakenMissing.has(symId) && !wsFallbackSkip.has("kraken")) return "kraken";
    if (!bitstampMissing.has(symId) && !wsFallbackSkip.has("bitstamp")) return "bitstamp";
    if (binanceUsPairCache.get(symId) !== null && !wsFallbackSkip.has("binanceus")) return "binanceus";
    return null;
  }

  function applySpotLiveTick(symId, { price, volDelta = 0, tickMs = Date.now(), open24h = NaN, tradeId = 0, source = "coinbase" }) {
    if (isReplayBusy()) return;
    if (!liveEnabled || !isCoinbaseSymbol() || !activeSymbol || activeSymbol.id !== symId) return;
    if (!Number.isFinite(price) || price <= 0) return;

    if (tradeId > 0 && tradeId <= lastTradeId) return;

    const ms = Number.isFinite(tickMs) ? tickMs : Date.now();
    // Allow 10s clock-skew grace on price updates so slightly fast local clocks don't drop all WS ticks
    const applyDaily = lastDailyRestSyncMs > 0 && ms >= lastDailyRestSyncMs - 10000;
    const applyHourly = hourlyLatestTs !== null && lastHourlyRestSyncMs > 0 && ms >= lastHourlyRestSyncMs - 10000;
    if (!applyDaily && !applyHourly) return;
    const addDailyVol = lastDailyRestSyncMs > 0 && ms >= lastDailyRestSyncMs;
    const addHourlyVol = lastHourlyRestSyncMs > 0 && ms >= lastHourlyRestSyncMs;
    if (tradeId > 0) lastTradeId = tradeId;

    if ((liveLabelEl.dataset.rawLabel || liveLabelEl.textContent) !== "Live" || activeSpotSource !== source) {
      reconnectAttempt = 0;
      setSpotLiveStatus(source);
    }

    const vDelta = Number.isFinite(volDelta) && volDelta > 0 ? volDelta : 0;
    const tickDate = new Date(ms).toISOString().slice(0, 10);
    let updatedActive = false;

    if (applyDaily) {
      const lastDaily = DAILY.length > 0 ? DAILY[DAILY.length - 1] : null;
      if (lastDaily && tickDate === lastDaily[0]) {
        if (price > lastDaily[2]) lastDaily[2] = price;
        if (price < lastDaily[3]) lastDaily[3] = price;
        lastDaily[4] = price;
        if (addDailyVol) lastDaily[5] += vDelta;
        if (reconcileLiveTailAnomaly(false)) {
          if (!isHourly(timeframe)) updatedActive = true;
        } else if (!isHourly(timeframe)) {
          const key = bucketKey(tickDate, timeframe);
          if (REAL_N > 0 && DATA[REAL_N - 1][0] === key) {
            const bar = DATA[REAL_N - 1];
            if (price > bar[2]) bar[2] = price;
            if (price < bar[3]) bar[3] = price;
            bar[4] = price;
            if (addDailyVol) bar[5] += vDelta;
            bumpGranularityVer(false, true);
            patchTailIndicators(price);
          } else {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          }
          updatedActive = true;
        } else {
          bumpGranularityVer(false, false);
        }
      } else if (!lastDaily || tickDate > lastDaily[0]) {
        upsertDailyCandles([[tickDate, price, price, price, price, addDailyVol ? vDelta : 0]]);
        if (!isHourly(timeframe)) updatedActive = true;
        clearTimeout(rolloverTimer);
        rolloverTimer = setTimeout(() => {
          rolloverTimer = null;
          if (liveEnabled) syncFromRest(false);
        }, 1500);
      }
    }

    if (applyHourly) {
      const tickHourTs = Math.floor(ms / (HOUR_SEC * 1000)) * HOUR_SEC;
      const lastH = HOURLY.length > 0 ? HOURLY[HOURLY.length - 1] : null;
      if (lastH && tickHourTs === lastH[0]) {
        if (price > lastH[2]) lastH[2] = price;
        if (price < lastH[3]) lastH[3] = price;
        lastH[4] = price;
        if (addHourlyVol) lastH[5] += vDelta;
        if (reconcileLiveTailAnomaly(true)) {
          if (isHourly(timeframe)) updatedActive = true;
        } else if (isHourly(timeframe)) {
          const tfSec = TF_META[timeframe].hours * HOUR_SEC;
          const bTs = tickHourTs - (tickHourTs % tfSec);
          if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
            const bar = DATA[REAL_N - 1];
            if (price > bar[2]) bar[2] = price;
            if (price < bar[3]) bar[3] = price;
            bar[4] = price;
            if (addHourlyVol) bar[5] += vDelta;
            bumpGranularityVer(true, true);
            patchTailIndicators(price);
          } else {
            bumpGranularityVer(true, false);
            rebuildTimeframe();
          }
          updatedActive = true;
        } else {
          bumpGranularityVer(true, false);
        }
      } else if (!lastH || tickHourTs > lastH[0]) {
        hourlyLatestTs = Math.max(hourlyLatestTs, tickHourTs);
        upsertHourlyCandles([[tickHourTs, price, price, price, price, addHourlyVol ? vDelta : 0]]);
        if (isHourly(timeframe)) updatedActive = true;
        clearTimeout(hourlyRolloverTimer);
        hourlyRolloverTimer = setTimeout(() => {
          hourlyRolloverTimer = null;
          if (liveEnabled) syncFromRest(false);
        }, 1500);
      }
    }

    if (updatedActive || applyDaily) publishActiveQuote(price, getActiveDailyPrevClose(open24h, true), { src: "api" });
    if (_checkAlerts) _checkAlerts(activeSymbol.id, price);
  }

  function resetStaleTimer(timeoutMs = WS_STALE_MS) {
    clearTimeout(staleTimer);
    if (!liveEnabled) return;
    staleTimer = setTimeout(() => {
      if (ws && liveEnabled) {
        if (activeWsProvider === "coinbase") probeCoinbaseHealth(true);
        try { ws.close(); } catch (_) {}
      }
    }, timeoutMs);
  }

  function closeWs() {
    clearTimeout(staleTimer);
    staleTimer = null;
    wsSubscribedId = null;
    activeWsProvider = null;
    wsGotFreshTick = false;
    if (!ws) return;
    const sock = ws;
    ws = null;
    sock.onopen = sock.onmessage = sock.onerror = sock.onclose = null;
    try { sock.close(); } catch (_) {}
  }

  function ensureWsSubscribed() {
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    const targetId = activeSymbol.id;
    if (targetId !== wsLastTargetId) {
      wsLastTargetId = targetId;
      wsFallbackSkip.clear();
    }
    const wantProvider = pickActiveWsProvider(targetId);
    if (ws && ws.readyState === WebSocket.OPEN && activeWsProvider === wantProvider) {
      if (wsSubscribedId === targetId) return;
      try {
        if (activeWsProvider === "coinbase") {
          if (wsSubscribedId) {
            ws.send(JSON.stringify({ type: "unsubscribe", product_ids: [wsSubscribedId], channels: ["ticker"] }));
          }
          ws.send(JSON.stringify({ type: "subscribe", product_ids: [targetId], channels: ["ticker"] }));
          wsSubscribedId = targetId;
          wsGotFreshTick = false;
          resetStaleTimer();
          return;
        }
        if (activeWsProvider === "kraken") {
          if (wsSubscribedId) {
            const oldKr = wsSubscribedId.replace("-", "/");
            ws.send(JSON.stringify({ method: "unsubscribe", params: { channel: "ticker", symbol: [oldKr] } }));
            ws.send(JSON.stringify({ method: "unsubscribe", params: { channel: "trade", symbol: [oldKr] } }));
          }
          const newKr = targetId.replace("-", "/");
          ws.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: [newKr] } }));
          ws.send(JSON.stringify({ method: "subscribe", params: { channel: "trade", symbol: [newKr], snapshot: false } }));
          wsSubscribedId = targetId;
          wsGotFreshTick = false;
          lastTradeId = 0;
          resetStaleTimer();
          return;
        }
      } catch (_) {
        connectWs();
        return;
      }
      connectWs();
      return;
    }
    if (!ws || (ws.readyState === WebSocket.OPEN && activeWsProvider !== wantProvider)) connectWs();
  }

  function scheduleReconnect() {
    bgClearTimeout(reconnectTimer);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    const delay = Math.min(30000, 1000 * Math.pow(2, reconnectAttempt));
    reconnectAttempt++;
    const secs = Math.max(1, Math.round(delay / 1000));
    const label = navigator.onLine ? "Reconnecting" : "Offline";
    const last = lastSyncTime || "embedded CSV";
    setLiveStatus("offline", label, `Retrying in ${secs}s \u00b7 Last synced ${last} \u00b7 Click to pause`);
    reconnectTimer = bgSetTimeout(async () => {
      reconnectTimer = null;
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      wsFallbackSkip.clear();
      const ok = await syncFromRest(true);
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      if (ok) connectWs();
      else scheduleReconnect();
    }, delay);
  }

  function connectWs() {
    closeWs();
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    const targetId = activeSymbol.id;
    if (targetId !== wsLastTargetId) {
      wsLastTargetId = targetId;
      wsFallbackSkip.clear();
    }
    const provider = pickActiveWsProvider(targetId);
    if (!provider) {
      // No WS provider supports this symbol right now; keep REST polling active
      const last = lastSyncTime || "just now";
      const srcLabel = SPOT_SOURCE_LABEL[activeSpotSource] || "fallback";
      setLiveStatus("live", "Live", `${activeSymbol.label} REST polling via ${srcLabel} \u00b7 Last synced ${last} \u00b7 Click to pause`);
      return;
    }
    const wsUrl = provider === "coinbase"
      ? WS_URL
      : provider === "kraken"
        ? KRAKEN_WS_URL
        : provider === "bitstamp"
          ? BITSTAMP_WS_URL
          : BINANCE_US_WS_URL;
    let sock;
    try {
      sock = new WebSocket(wsUrl);
    } catch (_) {
      if (provider !== "coinbase") {
        wsFallbackSkip.add(provider);
        connectWs();
      } else {
        cbWsFailCount++;
        if (cbWsFailCount >= 2) {
          cbWsDownUntil = Date.now() + CB_RECOVERY_PROBE_MS;
          scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
          connectWs();
        } else {
          scheduleReconnect();
        }
      }
      return;
    }
    ws = sock;
    if (activeWsProvider !== provider) lastTradeId = 0;
    activeWsProvider = provider;
    wsGotFreshTick = false;
    resetStaleTimer(WS_CONNECT_TIMEOUT_MS);

    const krSym = targetId.replace("-", "/");
    const bsPair = targetId.replace("-", "").toLowerCase();
    const buPair = (binanceUsPairCache.get(targetId) || `${targetId.split("-")[0]}USD`).toLowerCase();

    sock.onopen = () => {
      if (ws !== sock || !liveEnabled || !isCoinbaseSymbol() || activeSymbol.id !== targetId) {
        try { sock.close(); } catch (_) {}
        return;
      }
      wsSubscribedId = targetId;
      lastWsMsgMs = Date.now();
      try {
        if (provider === "coinbase") {
          sock.send(JSON.stringify({ type: "subscribe", product_ids: [targetId], channels: ["ticker"] }));
        } else if (provider === "kraken") {
          sock.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: [krSym] } }));
          sock.send(JSON.stringify({ method: "subscribe", params: { channel: "trade", symbol: [krSym], snapshot: false } }));
        } else if (provider === "bitstamp") {
          sock.send(JSON.stringify({ event: "bts:subscribe", data: { channel: `live_trades_${bsPair}` } }));
        } else {
          sock.send(JSON.stringify({ method: "SUBSCRIBE", params: [`${buPair}@miniTicker`], id: 1 }));
          reconnectAttempt = 0;
          setSpotLiveStatus("binanceus");
        }
      } catch (_) {
        try { sock.close(); } catch (_) {}
        return;
      }
      resetStaleTimer();
    };

    sock.onmessage = (ev) => {
      if (ws !== sock || !liveEnabled || !isCoinbaseSymbol()) return;
      lastWsMsgMs = Date.now();
      resetStaleTimer();
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }

      if (provider === "coinbase") {
        if (msg.type === "subscriptions") {
          reconnectAttempt = 0;
          if (cbHealth.state === "up") setSpotLiveStatus("coinbase");
          return;
        }
        if (msg.type !== "ticker" || msg.product_id !== activeSymbol.id) return;
        const price = Number(msg.price);
        if (!Number.isFinite(price) || price <= 0) return;
        const parsedMs = msg.time ? Date.parse(msg.time) : Date.now();
        const tickMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
        const ageMs = Date.now() - tickMs;
        if (ageMs > CB_STALE_TRADE_MS) {
          if (msg.product_id === "BTC-USD") {
            const mins = Math.max(1, Math.round(ageMs / 60000));
            markCoinbaseDown(`feed stale ${mins}m`);
          } else {
            probeCoinbaseHealth(true);
          }
          return;
        }
        wsGotFreshTick = true;
        cbWsFailCount = 0;
        cbWsDownUntil = 0;
        if (msg.product_id === "BTC-USD") {
          cbHealth.state = "up";
          cbHealth.checkedAt = Date.now();
        }
        if ((liveLabelEl.dataset.rawLabel || liveLabelEl.textContent) !== "Live" || activeSpotSource !== "coinbase") {
          reconnectAttempt = 0;
          setSpotLiveStatus("coinbase");
        }
        applySpotLiveTick(msg.product_id, {
          price,
          volDelta: Number(msg.last_size),
          tickMs,
          open24h: Number(msg.open_24h),
          tradeId: typeof msg.trade_id === "number" ? msg.trade_id : 0,
          source: "coinbase",
        });
        return;
      }

      if (provider === "kraken") {
        if (msg.channel === "heartbeat" || msg.channel === "status") return;
        if (msg.method === "subscribe") {
          if (msg.success === false && msg.symbol === activeSymbol.id.replace("-", "/")) {
            krakenMissing.add(activeSymbol.id);
            wsFallbackSkip.add("kraken");
            connectWs();
          } else if (msg.success === true && msg.result && msg.result.channel === "ticker") {
            reconnectAttempt = 0;
            setSpotLiveStatus("kraken");
          }
          return;
        }
        const curKr = activeSymbol.id.replace("-", "/");
        if (msg.channel === "ticker" && Array.isArray(msg.data)) {
          for (const d of msg.data) {
            if (!d || d.symbol !== curKr) continue;
            const px = Number(d.last);
            if (!Number.isFinite(px) || px <= 0) continue;
            wsGotFreshTick = true;
            const chg = Number(d.change);
            const op = Number.isFinite(chg) ? px - chg : NaN;
            const tMs = d.timestamp ? Date.parse(d.timestamp) : Date.now();
            applySpotLiveTick(activeSymbol.id, { price: px, volDelta: 0, tickMs: tMs, open24h: op, tradeId: 0, source: "kraken" });
          }
        } else if (msg.channel === "trade" && Array.isArray(msg.data)) {
          for (const d of msg.data) {
            if (!d || d.symbol !== curKr) continue;
            const px = Number(d.price);
            if (!Number.isFinite(px) || px <= 0) continue;
            wsGotFreshTick = true;
            const tMs = d.timestamp ? Date.parse(d.timestamp) : Date.now();
            applySpotLiveTick(activeSymbol.id, {
              price: px,
              volDelta: Number(d.qty),
              tickMs: tMs,
              open24h: NaN,
              tradeId: Number(d.trade_id) || 0,
              source: "kraken",
            });
          }
        }
        return;
      }

      if (provider === "bitstamp") {
        if (msg.event === "bts:subscription_succeeded") {
          reconnectAttempt = 0;
          setSpotLiveStatus("bitstamp");
          return;
        }
        if (msg.event === "trade" && msg.data) {
          const px = Number(msg.data.price);
          if (!Number.isFinite(px) || px <= 0) return;
          wsGotFreshTick = true;
          const tSec = Number(msg.data.timestamp);
          const tMs = Number.isFinite(tSec) && tSec > 1e9 ? tSec * 1000 : Date.now();
          applySpotLiveTick(activeSymbol.id, {
            price: px,
            volDelta: Number(msg.data.amount),
            tickMs: tMs,
            open24h: NaN,
            tradeId: Number(msg.data.id) || 0,
            source: "bitstamp",
          });
        }
        return;
      }

      if (provider === "binanceus" && msg.e === "24hrMiniTicker") {
        const px = Number(msg.c);
        if (!Number.isFinite(px) || px <= 0) return;
        wsGotFreshTick = true;
        applySpotLiveTick(activeSymbol.id, {
          price: px,
          volDelta: 0,
          tickMs: Number(msg.E) || Date.now(),
          open24h: Number(msg.o),
          tradeId: 0,
          source: "binanceus",
        });
      }
    };

    sock.onerror = () => {
      if (ws === sock) {
        try { sock.close(); } catch (_) {}
      }
    };

    sock.onclose = () => {
      if (ws !== sock) return;
      const hadFresh = wsGotFreshTick;
      const closedProvider = activeWsProvider;
      ws = null;
      wsSubscribedId = null;
      activeWsProvider = null;
      wsGotFreshTick = false;
      clearTimeout(staleTimer);
      staleTimer = null;
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      if (closedProvider === "coinbase") {
        if (!hadFresh) {
          cbWsFailCount++;
          probeCoinbaseHealth(true).then((up) => {
            if (!liveEnabled || !isCoinbaseSymbol() || ws) return;
            if (!up) {
              connectWs();
            } else if (cbWsFailCount >= 2) {
              cbWsDownUntil = Date.now() + CB_RECOVERY_PROBE_MS;
              scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
              connectWs();
            } else {
              scheduleReconnect();
            }
          });
          return;
        }
        scheduleReconnect();
        return;
      }
      if (!hadFresh) {
        wsFallbackSkip.add(closedProvider);
        const nextProv = pickActiveWsProvider(activeSymbol.id);
        if (nextProv) { connectWs(); return; }
      }
      scheduleReconnect();
    };
  }

  _onCoinbaseStatusChange = (status) => {
    if (isReplayBusy()) return;
    if (status === "down") {
      if (liveEnabled && isCoinbaseSymbol()) {
        if (activeWsProvider === "coinbase") closeWs();
        wsFallbackSkip.clear();
        lastTradeId = 0;
        if (!syncAbort && !dailyAbort) {
          syncFromRest(false).then((ok) => {
            if (!liveEnabled || !isCoinbaseSymbol()) return;
            if (ok && (!ws || activeWsProvider === "coinbase")) connectWs();
            else if (!ws && !reconnectTimer) connectWs();
          });
        } else if (!ws) {
          connectWs();
        }
      }
      if (typeof isWatchlistVisible === "function" && isWatchlistVisible() && wlWsProvider === "coinbase") {
        closeWatchlistWs();
        wlWsRetry = 0;
        syncWatchlistWs();
        ensureWatchlistCbPrevCloses(false);
      }
    } else if (status === "up") {
      wsFallbackSkip.clear();
      cbPrevCloseFailed.clear();
      if (liveEnabled && isCoinbaseSymbol()) {
        const wasOnFallback = activeWsProvider && activeWsProvider !== "coinbase";
        const wasRestFallback = activeSpotSource !== "coinbase";
        if (wasOnFallback || wasRestFallback || !ws) {
          if (syncAbort) { syncAbort.abort(); syncAbort = null; }
          closeWs();
          lastTradeId = 0;
          reconnectAttempt = 0;
          setActiveSpotSource("coinbase");
          syncFromRest(false).then((ok) => {
            if (!liveEnabled || !isCoinbaseSymbol()) return;
            if (ok && !ws) connectWs();
            else if (!ws && !reconnectTimer) scheduleReconnect();
          });
        }
      } else if (isCoinbaseSymbol()) {
        setActiveSpotSource("coinbase");
      }
      if (typeof isWatchlistVisible === "function" && isWatchlistVisible() && wlWsProvider !== "coinbase") {
        closeWatchlistWs();
        wlWsRetry = 0;
        syncWatchlistWs();
        ensureWatchlistCbPrevCloses(true);
      }
    }
  };

  function ensureReconcileTimer() {
    bgClearTimeout(reconcileTimer);
    reconcileTimer = bgSetTimeout(async () => {
      if (!liveEnabled || !isCoinbaseSymbol()) return;
      if (IS_EMBED && document.hidden) return;
      if (cbHealth.state === "down" || cbWsDownUntil > 0) {
        if (!cbRecoveryTimer) scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
      }
      const wsOpen = ws && ws.readyState === WebSocket.OPEN;
      if (wsOpen && lastWsMsgMs > 0 && Date.now() - lastWsMsgMs > WS_STALE_MS) {
        if (activeWsProvider === "coinbase") probeCoinbaseHealth(true);
        try { ws.close(); } catch (_) {}
        return;
      }
      if (!document.hidden || !wsOpen) {
        const ok = await syncFromRest(false);
        if (ok && liveEnabled && isCoinbaseSymbol() && !ws && !reconnectTimer) connectWs();
      }
    }, REST_RECONCILE_MS, true);
  }

  function stopLiveTimersAndAbort() {
    if (syncAbort) {
      syncAbort.abort();
      syncAbort = null;
    }
    bgClearTimeout(reconnectTimer);
    bgClearTimeout(reconcileTimer);
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    bgClearTimeout(fngPollTimer);
    if (typeof stopHlPoll === "function") stopHlPoll();
    clearTimeout(rolloverTimer);
    clearTimeout(hourlyRolloverTimer);
    reconnectTimer = reconcileTimer = cnbcPollTimer = cryptoIdxTimer = fngPollTimer = rolloverTimer = hourlyRolloverTimer = null;
  }

  async function startLive() {
    if (!hasLiveFeed()) return;
    liveEnabled = true;
    liveBtn.disabled = false;
    if (displayedActiveQuote && activeSymbol && displayedActiveQuote.symId === activeSymbol.id) {
      syncActiveQuoteDom();
    }
    reconnectAttempt = 0;
    bgClearTimeout(reconnectTimer);
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    bgClearTimeout(fngPollTimer);
    reconnectTimer = cnbcPollTimer = cryptoIdxTimer = fngPollTimer = null;

    if (isFngSymbol()) {
      bgClearTimeout(reconcileTimer);
      reconcileTimer = null;
      closeWs();
      if (DAILY.length === 0 && !dailyFullyLoaded) {
        setLiveStatus("syncing", "Syncing", `Loading ${activeSymbol.label} from ${activeSymbol.source}...`);
        if (!dailyAbort) ensureDailyHistory(activeSymbol.id);
        return;
      }
      await syncFngQuote(true);
      return;
    }

    if (isIndexSymbol()) {
      bgClearTimeout(reconcileTimer);
      reconcileTimer = null;
      closeWs();
      await syncCryptoIdxQuote(true);
      return;
    }

    if (isHyperliquidSymbol()) {
      bgClearTimeout(reconcileTimer);
      reconcileTimer = null;
      closeWs();
      if (DAILY.length === 0 && !isHourly(timeframe) && !dailyFullyLoaded) {
        setLiveStatus("syncing", "Syncing", `Loading ${activeSymbol.label} from Hyperliquid...`);
        if (!dailyAbort) ensureDailyHistory(activeSymbol.id);
        return;
      }
      await syncHlActiveQuote(true);
      return;
    }

    if (isPollSymbol()) {
      bgClearTimeout(reconcileTimer);
      reconcileTimer = null;
      closeWs();
      if (DAILY.length === 0 && !isHourly(timeframe) && !dailyFullyLoaded) {
        setLiveStatus("syncing", "Syncing", `Loading ${activeSymbol.label} from ${activeSymbol.source}...`);
        if (!dailyAbort) ensureDailyHistory(activeSymbol.id);
        return;
      }
      if (isQqSymbol()) await syncQqQuote(true);
      else await syncCnbcQuote(true);
      return;
    }

    ensureReconcileTimer();
    if (DAILY.length === 0 && !isHourly(timeframe) && !dailyFullyLoaded) {
      setLiveStatus("syncing", "Syncing", `Loading ${activeSymbol.label} from Coinbase...`);
      if (!dailyAbort) ensureDailyHistory(activeSymbol.id);
      return;
    }
    if (isCoinbaseSymbol() && DAILY.length === 0 && isHourly(timeframe)) {
      ensureCbPrevClose(activeSymbol.id);
    }
    const ok = await syncFromRest(true);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    if (ok) ensureWsSubscribed();
    else scheduleReconnect();
  }

  function stopLive() {
    liveEnabled = false;
    stopLiveTimersAndAbort();
    closeWs();
    if (hasLiveFeed()) {
      const last = lastSyncTime || (isIndexSymbol() ? "embedded CSV" : "cache");
      setLiveStatus("paused", "Paused", `Live sync paused \u00b7 Last synced ${last} \u00b7 Click to resume`);
    }
    resetTitle();
  }

  function suspendLiveForIndex() {
    stopLiveTimersAndAbort();
    closeWs();
    liveBtn.disabled = true;
    const lastDate = DAILY.length > 0 ? DAILY[DAILY.length - 1][0] : "none";
    setLiveStatus(
      "snapshot",
      "Snapshot",
      `Embedded daily index (${activeSymbol.source} \u00b7 through ${lastDate}) \u00b7 Run update_crypto_data.py && build_market_charts.py to refresh`
    );
  }

  liveBtn.addEventListener("click", () => {
    if (!hasLiveFeed() || isReplayBusy()) return;
    liveEnabled ? stopLive() : startLive();
  });

  window.addEventListener("online", async () => {
    if (!liveEnabled || !hasLiveFeed() || isReplayBusy()) return;
    if (isFngSymbol()) {
      bgClearTimeout(fngPollTimer);
      fngPollTimer = null;
      await syncFngQuote(true);
      return;
    }
    if (isIndexSymbol()) {
      cryptoIdxBackoff = 0;
      cryptoIdxLastFetchMs = 0;
      bgClearTimeout(cryptoIdxTimer);
      cryptoIdxTimer = null;
      await syncCryptoIdxQuote(true);
      return;
    }
    if (isHyperliquidSymbol()) {
      if (typeof stopHlPoll === "function") stopHlPoll();
      await syncHlActiveQuote(true);
      return;
    }
    if (isPollSymbol()) {
      bgClearTimeout(cnbcPollTimer);
      cnbcPollTimer = null;
      if (isQqSymbol()) await syncQqQuote(true);
      else await syncCnbcQuote(true);
      return;
    }
    reconnectAttempt = 0;
    wsFallbackSkip.clear();
    bgClearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (cbHealth.state === "down") await probeCoinbaseHealth(true);
    const ok = await syncFromRest(!ws);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    if (ok && !ws) connectWs();
    else if (!ok && !ws && !reconnectTimer) scheduleReconnect();
  });

  window.addEventListener("offline", () => {
    if (!liveEnabled || !hasLiveFeed()) return;
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    bgClearTimeout(fngPollTimer);
    if (typeof stopHlPoll === "function") stopHlPoll();
    bgClearTimeout(cbRecoveryTimer);
    cnbcPollTimer = cryptoIdxTimer = fngPollTimer = cbRecoveryTimer = null;
    closeWs();
    const last = lastSyncTime || (isIndexSymbol() ? "embedded CSV" : "cache");
    setLiveStatus("offline", "Offline", `Waiting for network \u00b7 Last synced ${last} \u00b7 Click to pause`);
  });

  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) return;
    if (indicatorsDirty && REAL_N > 0) {
      patchTailIndicators(DATA[REAL_N - 1][4]);
      recomputeExtraIndicators();
      scheduleDraw();
    }
    syncActiveQuoteDom();
    if (cbHealth.state === "down" && navigator.onLine && Date.now() - cbHealth.checkedAt >= CB_RECOVERY_PROBE_MS) {
      probeCoinbaseHealth(true);
    }
    if (!liveEnabled || !hasLiveFeed() || isReplayBusy()) return;
    if (isFngSymbol()) {
      if (Date.now() - lastDailyRestSyncMs >= FNG_POLL_MS) {
        bgClearTimeout(fngPollTimer);
        fngPollTimer = null;
        await syncFngQuote(false);
      } else if (!fngPollTimer) {
        scheduleFngPoll(Math.max(1000, FNG_POLL_MS - (Date.now() - lastDailyRestSyncMs)));
      }
      return;
    }
    if (isIndexSymbol()) {
      if (Date.now() - cryptoIdxLastFetchMs >= CRYPTO_IDX_POLL_MS) {
        bgClearTimeout(cryptoIdxTimer);
        cryptoIdxTimer = null;
        await syncCryptoIdxQuote(false);
      } else if (!cryptoIdxTimer) {
        scheduleCryptoIdxPoll(Math.max(500, CRYPTO_IDX_POLL_MS - (Date.now() - cryptoIdxLastFetchMs)));
      }
      return;
    }
    if (isHyperliquidSymbol()) {
      if (typeof stopHlPoll === "function") stopHlPoll();
      await syncHlActiveQuote(false);
      return;
    }
    if (isPollSymbol()) {
      bgClearTimeout(cnbcPollTimer);
      cnbcPollTimer = null;
      cnbcPollIsWatchdog = false;
      if (_isWatchlistOwnedCnbc && _isWatchlistOwnedCnbc()) {
        scheduleCnbcPoll(CNBC_POLL_REG_MS);
        return;
      }
      if (isQqSymbol()) await syncQqQuote(false);
      else await syncCnbcQuote(false);
      return;
    }
    const ok = await syncFromRest(false);
    if (!liveEnabled || !isCoinbaseSymbol()) return;
    if (ok && !ws && !reconnectTimer) connectWs();
    else if (!ok && !ws && !reconnectTimer) scheduleReconnect();
  });

  window.addEventListener("beforeunload", () => {
    for (const key of Array.from(idbSaveTimers.keys())) {
      const idx = key.indexOf(":");
      if (idx > 0) flushIdbSave(key.slice(0, idx), key.slice(idx + 1));
    }
    cancelDailyFetch();
    cancelHourlyFetch();
    bgClearTimeout(quoteFlushTimer);
    quoteFlushTimer = null;
    closeWs();
    if (bgWorker) { try { bgWorker.terminate(); } catch (_) {} bgWorker = null; }
  });
