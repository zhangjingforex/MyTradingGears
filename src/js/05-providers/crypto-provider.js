
  async function fetchWithTimeout(url, opts = {}, timeoutMs = SPOT_FETCH_TIMEOUT_MS) {
    const ctrl = new AbortController();
    const extSig = opts && opts.signal;
    if (extSig && extSig.aborted) {
      ctrl.abort();
      return fetch(url, { ...opts, signal: ctrl.signal });
    }
    const onExtAbort = () => ctrl.abort();
    if (extSig) extSig.addEventListener("abort", onExtAbort, { once: true });
    const tm = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...opts, signal: ctrl.signal });
    } finally {
      clearTimeout(tm);
      if (extSig) extSig.removeEventListener("abort", onExtAbort);
    }
  }

  function setActiveSpotSource(src) {
    const next = SPOT_SOURCE_LABEL[src] ? src : "coinbase";
    if (activeSpotSource === next) return;
    activeSpotSource = next;
    if (isCoinbaseSymbol()) updateTzMeta();
  }

  function isCoinbasePreferred(forWs = false) {
    if (cbHealth.state === "down") return false;
    if (forWs && cbWsDownUntil > Date.now()) return false;
    return true;
  }

  function scheduleCbRecoveryProbe(delayMs = CB_RECOVERY_PROBE_MS) {
    bgClearTimeout(cbRecoveryTimer);
    cbRecoveryTimer = null;
    if (cbHealth.state !== "down" && cbWsDownUntil <= Date.now()) return;
    if (!navigator.onLine) return;
    cbRecoveryTimer = bgSetTimeout(async () => {
      cbRecoveryTimer = null;
      if (!navigator.onLine) return;
      if (cbHealth.state === "down") {
        const up = await probeCoinbaseHealth(true);
        if (!up && cbHealth.state === "down") scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
      } else if (cbWsDownUntil > 0 && Date.now() >= cbWsDownUntil) {
        cbWsDownUntil = 0;
        cbWsFailCount = 0;
        if (_onCoinbaseStatusChange) _onCoinbaseStatusChange("up");
      } else if (cbWsDownUntil > Date.now()) {
        scheduleCbRecoveryProbe(Math.max(2000, cbWsDownUntil - Date.now() + 200));
      }
    }, Math.max(2000, delayMs));
  }

  function markCoinbaseDown(reason = "unavailable") {
    const wasDown = cbHealth.state === "down";
    cbHealth.state = "down";
    cbHealth.checkedAt = Date.now();
    if (!cbHealth.downSince) cbHealth.downSince = cbHealth.checkedAt;
    cbHealth.reason = reason;
    scheduleCbRecoveryProbe(CB_RECOVERY_PROBE_MS);
    if (isCoinbaseSymbol()) updateTzMeta();
    if (!wasDown && _onCoinbaseStatusChange) _onCoinbaseStatusChange("down", reason);
  }

  function markCoinbaseUp() {
    const wasDown = cbHealth.state === "down";
    cbHealth.state = "up";
    cbHealth.checkedAt = Date.now();
    cbHealth.downSince = 0;
    cbHealth.reason = "";
    if (cbWsDownUntil <= Date.now()) {
      bgClearTimeout(cbRecoveryTimer);
      cbRecoveryTimer = null;
    }
    if (wasDown) {
      cbWsFailCount = 0;
      cbWsDownUntil = 0;
      if (_onCoinbaseStatusChange) _onCoinbaseStatusChange("up");
    }
  }

  function probeCoinbaseHealth(force = false) {
    if (!navigator.onLine) return Promise.resolve(false);
    const now = Date.now();
    if (!force && cbHealth.state !== "unknown") {
      const ttl = cbHealth.state === "up" ? CB_HEALTH_UP_TTL_MS : CB_HEALTH_DOWN_TTL_MS;
      if (now - cbHealth.checkedAt < ttl) return Promise.resolve(cbHealth.state === "up");
    }
    if (cbHealth.inFlight) return cbHealth.inFlight;
    const task = (async () => {
      try {
        const resp = await fetchWithTimeout(`${CB_API}/products/BTC-USD/ticker`, { cache: "no-store" }, 6000);
        if (!resp.ok) {
          markCoinbaseDown(`HTTP ${resp.status}`);
          return false;
        }
        const d = await resp.json();
        const px = Number(d && d.price);
        const tMs = d && d.time ? Date.parse(d.time) : NaN;
        if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(tMs)) {
          markCoinbaseDown("invalid ticker");
          return false;
        }
        const ageMs = Date.now() - tMs;
        if (ageMs > CB_STALE_TRADE_MS) {
          const mins = Math.max(1, Math.round(ageMs / 60000));
          markCoinbaseDown(`feed stale ${mins}m`);
          return false;
        }
        markCoinbaseUp();
        return true;
      } catch (_) {
        markCoinbaseDown("unreachable");
        return false;
      }
    })();
    cbHealth.inFlight = task;
    task.finally(() => { if (cbHealth.inFlight === task) cbHealth.inFlight = null; });
    return task;
  }

  async function fetchCoinbaseCandlesRaw(productId, granularity, startTs, endTs, signal) {
    const url =
      `${candlesUrl(productId)}?granularity=${granularity}` +
      `&start=${encodeURIComponent(isoFromTs(startTs))}` +
      `&end=${encodeURIComponent(isoFromTs(endTs))}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const resp = await fetchWithTimeout(url, { signal }, SPOT_FETCH_TIMEOUT_MS);
      if (resp.ok) {
        const payload = await resp.json();
        if (!Array.isArray(payload)) throw new Error("Unexpected candle payload");
        return payload;
      }
      const retryable = resp.status === 429 || resp.status >= 500;
      if (!retryable || attempt === 2) {
        const err = new Error(`HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      const retryAfter = Number(resp.headers.get("Retry-After"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(3000, retryAfter * 1000) : 400);
    }
    return [];
  }

  async function fetchKrakenCandles(productId, granularity, startTs, endTs, signal) {
    if (krakenMissing.has(productId)) return null;
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (endTs < nowSec - 700 * granularity) return null;
    const pair = productId.replace("-", "");
    const interval = granularity === DAY_SEC ? 1440 : 60;
    const since = Math.max(0, startTs - granularity);
    try {
      const resp = await fetchWithTimeout(
        `${KRAKEN_API}/OHLC?pair=${encodeURIComponent(pair)}&interval=${interval}&since=${since}`,
        { signal },
        SPOT_FETCH_TIMEOUT_MS
      );
      if (!resp.ok) return null;
      const json = await resp.json();
      if (Array.isArray(json && json.error) && json.error.length > 0) {
        if (json.error.some((e) => /Unknown asset pair/i.test(String(e)))) krakenMissing.add(productId);
        return null;
      }
      const res = json && json.result;
      const rk = res ? Object.keys(res).find((k) => k !== "last") : null;
      const list = rk && Array.isArray(res[rk]) ? res[rk] : null;
      if (!list) return null;
      const rows = [];
      for (const item of list) {
        if (!Array.isArray(item) || item.length < 7) continue;
        const ts = Number(item[0]);
        if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
        rows.push([ts, Number(item[3]), Number(item[2]), Number(item[1]), Number(item[4]), Number(item[6])]);
      }
      return { rows, source: "kraken" };
    } catch (e) {
      if (signal && signal.aborted) throw e;
      return null;
    }
  }

  async function fetchBitstampCandles(productId, granularity, startTs, endTs, signal) {
    if (bitstampMissing.has(productId)) return null;
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const pair = productId.replace("-", "").toLowerCase();
    const limit = Math.min(1000, Math.max(2, Math.ceil((endTs - startTs) / granularity) + 2));
    const endParam = endTs + granularity;
    try {
      const resp = await fetchWithTimeout(
        `${BITSTAMP_OHLC_API}/${encodeURIComponent(pair)}/?step=${granularity}&limit=${limit}&start=${startTs}&end=${endParam}`,
        { signal },
        SPOT_FETCH_TIMEOUT_MS
      );
      if (resp.status === 404 || resp.status === 400) {
        bitstampMissing.add(productId);
        return null;
      }
      if (!resp.ok) return null;
      const json = await resp.json();
      const ohlc = json && json.data && Array.isArray(json.data.ohlc) ? json.data.ohlc : null;
      if (!ohlc) return null;
      const rows = [];
      for (const item of ohlc) {
        const ts = Number(item && item.timestamp);
        if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
        rows.push([ts, Number(item.low), Number(item.high), Number(item.open), Number(item.close), Number(item.volume)]);
      }
      return { rows, source: "bitstamp" };
    } catch (e) {
      if (signal && signal.aborted) throw e;
      return null;
    }
  }

  async function fetchBinanceUsCandles(productId, granularity, startTs, endTs, signal) {
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const cached = binanceUsPairCache.get(productId);
    if (cached === null) return null;
    const base = productId.split("-")[0];
    const candidates = cached ? [cached] : [`${base}USD`, `${base}USDT`];
    const interval = granularity === DAY_SEC ? "1d" : "1h";
    const startMs = startTs * 1000;
    const endMs = (endTs + granularity - 1) * 1000;
    let invalidCount = 0;
    for (const sym of candidates) {
      try {
        const resp = await fetchWithTimeout(
          `${BINANCE_US_API}/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&startTime=${startMs}&endTime=${endMs}&limit=1000`,
          { signal },
          SPOT_FETCH_TIMEOUT_MS
        );
        if (resp.status === 400) {
          invalidCount++;
          continue;
        }
        if (!resp.ok) return null;
        const list = await resp.json();
        if (!Array.isArray(list)) return null;
        binanceUsPairCache.set(productId, sym);
        const rows = [];
        for (const item of list) {
          if (!Array.isArray(item) || item.length < 6) continue;
          const ts = Math.floor(Number(item[0]) / 1000);
          if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
          rows.push([ts, Number(item[3]), Number(item[2]), Number(item[1]), Number(item[4]), Number(item[5])]);
        }
        return { rows, source: "binanceus" };
      } catch (e) {
        if (signal && signal.aborted) throw e;
        return null;
      }
    }
    if (!cached && invalidCount === candidates.length) binanceUsPairCache.set(productId, null);
    return null;
  }

  async function fetchBinanceVisionCandles(productId, granularity, startTs, endTs, signal) {
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const cached = binanceVisionPairCache.get(productId);
    if (cached === null) return null;
    const base = productId.split("-")[0];
    const candidates = cached ? [cached] : [`${base}USDT`, `${base}FDUSD`, `${base}USD`];
    const interval = granularity === DAY_SEC ? "1d" : "1h";
    const endMs = (endTs + granularity - 1) * 1000;
    let invalidCount = 0;
    for (const sym of candidates) {
      try {
        const rows = [];
        let curStartMs = startTs * 1000;
        let okSym = false;
        for (let page = 0; page < 12 && curStartMs <= endMs; page++) {
          const resp = await fetchWithTimeout(
            `${BINANCE_VISION_API}/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&startTime=${curStartMs}&endTime=${endMs}&limit=1000`,
            { signal },
            SPOT_FETCH_TIMEOUT_MS
          );
          if (resp.status === 400) {
            if (!okSym) invalidCount++;
            break;
          }
          if (!resp.ok) return rows.length ? { rows, source: "binance" } : null;
          const list = await resp.json();
          if (!Array.isArray(list)) return rows.length ? { rows, source: "binance" } : null;
          okSym = true;
          binanceVisionPairCache.set(productId, sym);
          if (!list.length) break;
          let lastMs = curStartMs;
          for (const item of list) {
            if (!Array.isArray(item) || item.length < 6) continue;
            const openMs = Number(item[0]);
            const ts = Math.floor(openMs / 1000);
            if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
            rows.push([ts, Number(item[3]), Number(item[2]), Number(item[1]), Number(item[4]), Number(item[5])]);
            if (openMs > lastMs) lastMs = openMs;
          }
          if (list.length < 1000 || lastMs + granularity * 1000 <= curStartMs) break;
          curStartMs = lastMs + granularity * 1000;
        }
        if (okSym) return { rows, source: "binance" };
      } catch (e) {
        if (signal && signal.aborted) throw e;
        return null;
      }
    }
    if (!cached && invalidCount === candidates.length) binanceVisionPairCache.set(productId, null);
    return null;
  }

  async function fetchOkxCandles(productId, granularity, startTs, endTs, signal) {
    if (granularity !== DAY_SEC && granularity !== HOUR_SEC) return null;
    const cached = okxPairCache.get(productId);
    if (cached === null) return null;
    const base = productId.split("-")[0];
    const candidates = cached ? [cached] : [`${base}-USDT`, `${base}-USD`];
    const bar = granularity === DAY_SEC ? "1Dutc" : "1H";
    let invalidCount = 0;
    const nowSec = Math.floor(Date.now() / 1000);
    const wantRecent = endTs >= nowSec - 5 * granularity;
    for (const instId of candidates) {
      try {
        const byTs = new Map();
        const startMs = startTs * 1000;
        let okInst = false;
        // OKX /candles serves the latest forming & recent bars; /history-candles omits the newest tip
        if (wantRecent) {
          try {
            const rResp = await fetchWithTimeout(
              `${OKX_API}/candles?instId=${encodeURIComponent(instId)}&bar=${bar}&limit=100`,
              { signal },
              SPOT_FETCH_TIMEOUT_MS
            );
            if (rResp.ok) {
              const rj = await rResp.json();
              if (rj && (!rj.code || rj.code === "0") && Array.isArray(rj.data)) {
                okInst = true;
                okxPairCache.set(productId, instId);
                for (const item of rj.data) {
                  if (!Array.isArray(item) || item.length < 6) continue;
                  const ts = Math.floor(Number(item[0]) / 1000);
                  if (Number.isInteger(ts) && ts >= startTs && ts <= endTs) {
                    byTs.set(ts, [ts, Number(item[3]), Number(item[2]), Number(item[1]), Number(item[4]), Number(item[5])]);
                  }
                }
              }
            }
          } catch (e) { if (signal && signal.aborted) throw e; }
        }
        let afterMs = (endTs + granularity) * 1000;
        for (let page = 0; page < 25 && afterMs > startMs; page++) {
          const resp = await fetchWithTimeout(
            `${OKX_API}/history-candles?instId=${encodeURIComponent(instId)}&bar=${bar}&after=${afterMs}&limit=100`,
            { signal },
            SPOT_FETCH_TIMEOUT_MS
          );
          if (!resp.ok) return byTs.size ? { rows: Array.from(byTs.values()), source: "okx" } : null;
          const json = await resp.json();
          if (json && json.code && json.code !== "0") {
            if (!okInst) invalidCount++;
            break;
          }
          const list = json && Array.isArray(json.data) ? json.data : null;
          if (!list) break;
          okInst = true;
          okxPairCache.set(productId, instId);
          if (!list.length) break;
          let minMs = afterMs;
          for (const item of list) {
            if (!Array.isArray(item) || item.length < 6) continue;
            const ms = Number(item[0]);
            const ts = Math.floor(ms / 1000);
            if (ms < minMs) minMs = ms;
            if (!Number.isInteger(ts) || ts < startTs || ts > endTs) continue;
            if (!byTs.has(ts)) byTs.set(ts, [ts, Number(item[3]), Number(item[2]), Number(item[1]), Number(item[4]), Number(item[5])]);
          }
          if (list.length < 100 || minMs >= afterMs || minMs <= startMs) break;
          afterMs = minMs;
        }
        if (okInst) return { rows: Array.from(byTs.values()), source: "okx" };
      } catch (e) {
        if (signal && signal.aborted) throw e;
        return null;
      }
    }
    if (!cached && invalidCount === candidates.length) okxPairCache.set(productId, null);
    return null;
  }

  async function fetchAltCryptoCandles(productId, granularity, startTs, endTs, signal) {
    for (const fn of [fetchBinanceVisionCandles, fetchOkxCandles, fetchKrakenCandles, fetchBitstampCandles, fetchBinanceUsCandles]) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      const res = await fn(productId, granularity, startTs, endTs, signal);
      if (res && res.rows && res.rows.length > 0) return res;
    }
    return null;
  }

  async function healCoinbasePayloadStaleRuns(productId, granularity, payload, signal) {
    if (!Array.isArray(payload) || payload.length < 3) return payload;
    const isHr = granularity === HOUR_SEC;
    const sorted = payload.slice().sort((a, b) => a[0] - b[0]);
    const norm = sorted.map((r) => [r[0], r[3], r[2], r[1], r[4], r[5]]);
    let posVol = 0;
    for (let i = 0; i < norm.length; i++) if (norm[i][5] > 0) posVol++;
    if (posVol === 0 && norm.length < (isHr ? 12 : 3)) return payload;
    const runs = findStaleFlatRuns(norm, isHr);
    if (!runs.length) return payload;
    const byTs = new Map();
    for (const r of sorted) byTs.set(r[0], r);
    for (const run of runs) {
      const sTs = sorted[Math.max(0, run.start - 1)][0];
      const eTs = sorted[Math.min(sorted.length - 1, run.end + 1)][0];
      const alt = await fetchAltCryptoCandles(productId, granularity, sTs, eTs, signal);
      if (!alt || !alt.rows.length) continue;
      for (const ar of alt.rows) {
        const ts = ar[0];
        const orig = byTs.get(ts);
        if (!orig || (orig[1] === orig[2] && orig[2] === orig[3] && orig[3] === orig[4] && (!orig[5] || orig[5] <= 0))) {
          byTs.set(ts, ar);
        } else if (ts === sTs) {
          // Only replace start boundary if truncated/divergent (>5% close or >8% range gap)
          if (Math.abs(ar[4] - orig[4]) / Math.max(ar[4], 1e-9) > 0.05 || ar[1] < orig[1] * 0.92 || ar[2] > orig[2] * 1.08) byTs.set(ts, ar);
        } else if (ts === eTs) {
          // Only replace end relisting boundary if open/range truncated
          if (Math.abs(ar[3] - orig[3]) / Math.max(ar[3], 1e-9) > 0.08 || ar[1] < orig[1] * 0.90 || ar[2] > orig[2] * 1.10) byTs.set(ts, ar);
        }
      }
    }
    return Array.from(byTs.values());
  }

  const staleRepairInFlight = new Set();
  const staleRepairRecheck = new Set();
  function scheduleStaleRunAltRepair(symId, isHr, missingRuns) {
    if (isHr || !symId || !missingRuns || !missingRuns.length) return;
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !isCoinbaseSymbol(sym)) return;
    const st = getOrCreateSymbolState(sym);
    const jobKey = `${symId}:${isHr ? "h" : "d"}`;
    const pending = [];
    for (const r of missingRuns) {
      const rk = `${isHr ? "h" : "d"}:${r.startKey}:${r.endKey}`;
      if (st.altRepairTried.has(rk)) continue;
      pending.push({ r, rk });
    }
    if (!pending.length) return;
    if (staleRepairInFlight.has(jobKey)) {
      staleRepairRecheck.add(jobKey);
      return;
    }
    for (const item of pending) st.altRepairTried.add(item.rk);
    staleRepairInFlight.add(jobKey);
    setTimeout(async () => {
      let added = 0;
      const targetMap = isHr ? st.hourlyAltFixes : st.dailyAltFixes;
      try {
        const gran = isHr ? HOUR_SEC : DAY_SEC;
        for (const { r } of pending) {
          const sTs = isHr ? Number(r.startKey) : tsFromDateIso(r.startKey);
          const eTs = isHr ? Number(r.endKey) : tsFromDateIso(r.endKey);
          if (!Number.isFinite(sTs) || !Number.isFinite(eTs) || eTs < sTs) continue;
          // Chunk long hourly runs into 10,000-hour windows so multi-year halts repair completely
          const chunkSpan = isHr ? 10000 * HOUR_SEC : (eTs - sTs + DAY_SEC);
          for (let cs = sTs; cs <= eTs; cs += chunkSpan) {
            const ce = Math.min(eTs, cs + chunkSpan - gran);
            const res = await fetchAltCryptoCandles(symId, gran, cs, ce, null);
            if (!res || !res.rows || !res.rows.length) continue;
            const srcLabel = SPOT_SOURCE_LABEL[res.source] || res.source;
            for (const row of res.rows) {
              const [ts, lo, hi, op, cl, vol] = row;
              if (![op, hi, lo, cl].every(Number.isFinite) || op <= 0 || hi <= 0 || lo <= 0 || cl <= 0) continue;
              const key = isHr ? ts : new Date(ts * 1000).toISOString().slice(0, 10);
              const o = op, h = Math.max(op, hi, lo, cl), l = Math.min(op, hi, lo, cl), c = cl;
              const v = Number.isFinite(vol) && vol >= 0 ? vol : 0;
              targetMap.set(key, [o, h, l, c, v, srcLabel]);
              added++;
            }
          }
        }
      } catch (_) {
      } finally {
        staleRepairInFlight.delete(jobKey);
        const wantRecheck = staleRepairRecheck.delete(jobKey);
        if (added > 0) {
          if (isHr) {
            st.hourlyAnomCache = null;
            st.hourlyVer++;
          } else {
            st.dailyAnomCache = null;
            st.dailyVer++;
          }
          scheduleIdbSave(isHr ? "hourly" : "daily", symId, 300);
          if (activeSymbol && activeSymbol.id === symId && isHr === isHourly(timeframe)) {
            rebuildTimeframe();
          } else {
            const rows = (activeSymbol && activeSymbol.id === symId) ? (isHr ? HOURLY : DAILY) : (isHr ? st.hourly : st.daily);
            if (rows && rows.length) detectBaseAnomalies(rows, sym, isHr, targetMap);
          }
        } else if (wantRecheck) {
          if (isHr) st.hourlyAnomCache = null;
          else st.dailyAnomCache = null;
          if (activeSymbol && activeSymbol.id === symId && isHr === isHourly(timeframe)) {
            rebuildTimeframe();
          } else {
            const rows = (activeSymbol && activeSymbol.id === symId) ? (isHr ? HOURLY : DAILY) : (isHr ? st.hourly : st.daily);
            if (rows && rows.length) detectBaseAnomalies(rows, sym, isHr, targetMap);
          }
        }
      }
    }, 0);
  }

  async function fetchCoinbaseCandles(productId, granularity, startTs, endTs, signal, opts = null) {
    const nowSec = Math.floor(Date.now() / 1000);
    const isRecent = opts && opts.isTip !== undefined ? opts.isTip : (endTs >= nowSec - 2 * DAY_SEC);
    const forActiveTip = Boolean(opts && opts.forActiveTip);
    const healStale = Boolean(opts && opts.healStale);
    if (isRecent && cbHealth.state === "unknown") {
      await probeCoinbaseHealth(false);
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
    const skipCbPrimary = isRecent && cbHealth.state === "down";
    let cbErr = null;
    if (!skipCbPrimary) {
      try {
        let payload = await fetchCoinbaseCandlesRaw(productId, granularity, startTs, endTs, signal);
        if (healStale && granularity >= DAY_SEC && payload.length >= 3) {
          payload = await healCoinbasePayloadStaleRuns(productId, granularity, payload, signal);
        }
        if (forActiveTip) setActiveSpotSource("coinbase");
        return payload;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        cbErr = e;
        if (!e || e.status !== 404) probeCoinbaseHealth(true);
      }
    }

    let emptyResult = null;
    for (const fn of [fetchKrakenCandles, fetchBinanceVisionCandles, fetchOkxCandles, fetchBitstampCandles, fetchBinanceUsCandles]) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      const res = await fn(productId, granularity, startTs, endTs, signal);
      if (!res) continue;
      if (res.rows.length > 0) {
        if (forActiveTip) setActiveSpotSource(res.source);
        return res.rows;
      }
      if (!emptyResult) emptyResult = res;
    }

    if (emptyResult) {
      if (forActiveTip && !skipCbPrimary) setActiveSpotSource(emptyResult.source);
      return [];
    }

    // Rare Coinbase-only token while Coinbase live feed is stale: try Coinbase raw as last resort
    if (skipCbPrimary) {
      try {
        const payload = await fetchCoinbaseCandlesRaw(productId, granularity, startTs, endTs, signal);
        if (forActiveTip) setActiveSpotSource("coinbase");
        return payload;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        cbErr = e;
      }
    }
    throw cbErr || new Error("All crypto candle providers unavailable");
  }

  async function fetchSpotTickerStats(productId) {
    if (isCoinbasePreferred(false)) {
      try {
        const r = await fetchWithTimeout(`${CB_API}/products/${encodeURIComponent(productId)}/stats`, {}, 5000);
        if (r.ok) {
          const d = await r.json();
          const px = Number(d.last), op = Number(d.open);
          if (Number.isFinite(px) && px > 0) return { px, op, source: "coinbase" };
        } else if (r.status === 429 || r.status >= 500) {
          probeCoinbaseHealth(true);
        }
      } catch (_) {
        probeCoinbaseHealth(true);
      }
    }
    if (!krakenMissing.has(productId)) {
      try {
        const pair = productId.replace("-", "");
        const r = await fetchWithTimeout(`${KRAKEN_API}/Ticker?pair=${encodeURIComponent(pair)}`, {}, 5000);
        if (r.ok) {
          const j = await r.json();
          if (Array.isArray(j && j.error) && j.error.some((e) => /Unknown asset pair/i.test(String(e)))) {
            krakenMissing.add(productId);
          } else {
            const rk = j && j.result ? Object.keys(j.result)[0] : null;
            const t = rk ? j.result[rk] : null;
            const px = Number(t && t.c && t.c[0]), op = Number(t && t.o);
            if (Number.isFinite(px) && px > 0) return { px, op, source: "kraken" };
          }
        }
      } catch (_) {}
    }
    const cachedBu = binanceUsPairCache.get(productId);
    if (cachedBu !== null) {
      const base = productId.split("-")[0];
      const cands = cachedBu ? [cachedBu] : [`${base}USD`, `${base}USDT`];
      let inv = 0;
      for (const sym of cands) {
        try {
          const r = await fetchWithTimeout(`${BINANCE_US_API}/ticker/24hr?symbol=${encodeURIComponent(sym)}`, {}, 5000);
          if (r.status === 400) { inv++; continue; }
          if (r.ok) {
            const d = await r.json();
            const px = Number(d && d.lastPrice), op = Number(d && d.openPrice);
            if (Number.isFinite(px) && px > 0) {
              binanceUsPairCache.set(productId, sym);
              return { px, op, source: "binanceus" };
            }
          }
        } catch (_) { break; }
      }
      if (!cachedBu && inv === cands.length) binanceUsPairCache.set(productId, null);
    }
    if (!bitstampMissing.has(productId)) {
      const res = await fetchBitstampCandles(productId, DAY_SEC, tsFromDateIso(addDaysIso(utcTodayIso(), -1)), tsFromDateIso(utcTodayIso()));
      if (res && res.rows.length) {
        const last = res.rows[res.rows.length - 1];
        if (Number.isFinite(last[4]) && last[4] > 0) return { px: last[4], op: last[3], source: "bitstamp" };
      }
    }
    return null;
  }

  function parseDailyPayload(payload, today) {
    const out = [];
    for (const item of payload) {
      if (!Array.isArray(item) || item.length < 6) continue;
      const [ts, low, high, open, close, volume] = item;
      if (!Number.isInteger(ts) || ts % DAY_SEC !== 0) continue;
      const dateIso = new Date(ts * 1000).toISOString().slice(0, 10);
      if (dateIso > today) continue;
      const o = Number(open), h = Number(high), l = Number(low), c = Number(close), v = Number(volume);
      if (![o, h, l, c, v].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      out.push([dateIso, o, h, l, c, Math.max(0, v)]);
    }
    return out;
  }

  function cancelDailyFetch() {
    if (dailyAbort) {
      dailyAbort.abort();
      dailyAbort = null;
    }
    if (typeof cancelAltVolFetch === "function") cancelAltVolFetch();
    dailyLoadPromise = null;
    dailyProgress = "";
  }
