  // Real-time crypto market-cap & dominance index feed (TradingView scanner primary, Coinlore + DefiLlama fallback)
  let cryptoIdxTimer = null;
  let cryptoIdxBackoff = 0;
  let cryptoIdxInFlight = null;
  let cryptoIdxLastFetchMs = 0;
  let cryptoIdxLastMap = null;
  let cryptoIdxHistFetched = false;
  let defillamaStableUsd = NaN;
  let defillamaStableMs = 0;
  let _onCryptoIdxBatch = null;
  const indexDailySyncedMs = new Map();
  const indexDailyInFlight = new Map();
  const INDEX_DAILY_RECHECK_MS = 15 * 60 * 1000;

  async function fetchCryptoIndexApi(symId, gran = "daily", bars = 5000, signal = undefined) {
    if (!hasCryptoIndexApi() || !symId) return null;
    const url = `/api/crypto-indices?id=${encodeURIComponent(symId)}&gran=${encodeURIComponent(gran)}&bars=${encodeURIComponent(String(bars))}`;
    const resp = await fetchWithTimeout(url, { cache: "no-store", signal }, 18000);
    if (!resp.ok) throw new Error(`CryptoIndex API HTTP ${resp.status}`);
    const j = await resp.json();
    if (!j || !Array.isArray(j.rows)) return null;
    const rows = [];
    if (gran === "daily") {
      const todayIso = utcTodayIso();
      for (let i = 0; i < j.rows.length; i++) {
        const r = j.rows[i];
        if (!Array.isArray(r) || r.length < 5) continue;
        const d = String(r[0] || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > todayIso) continue;
        const o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), v = Number(r[5]);
        if (!Number.isFinite(c) || (symId === "ALTSEASON" ? c < 0 : c <= 0)) continue;
        const op = Number.isFinite(o) && (symId === "ALTSEASON" ? o >= 0 : o > 0) ? o : c;
        const hi = Math.max(op, c, Number.isFinite(h) ? h : c);
        const lo = Math.min(op, c, Number.isFinite(l) && (symId === "ALTSEASON" ? l >= 0 : l > 0) ? l : c);
        rows.push([d, op, hi, lo, c, Number.isFinite(v) && v >= 0 ? v : 0]);
      }
    } else {
      const maxTs = nowHourTs() + HOUR_SEC;
      for (let i = 0; i < j.rows.length; i++) {
        const r = j.rows[i];
        if (!Array.isArray(r) || r.length < 5) continue;
        const tsRaw = Number(r[0]);
        if (!Number.isFinite(tsRaw) || tsRaw <= 0) continue;
        const ts = Math.floor(tsRaw / HOUR_SEC) * HOUR_SEC;
        if (ts > maxTs) continue;
        const o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), v = Number(r[5]);
        if (!Number.isFinite(c) || c <= 0) continue;
        const op = Number.isFinite(o) && o > 0 ? o : c;
        const hi = Math.max(op, c, Number.isFinite(h) ? h : c);
        const lo = Math.min(op, c, Number.isFinite(l) && l > 0 ? l : c);
        rows.push([ts, op, hi, lo, c, Number.isFinite(v) && v >= 0 ? v : 0]);
      }
    }
    return {
      rows,
      exhausted: Boolean(j.exhausted),
      source: String(j.source || "TradingView"),
      fetchedMs: Number(j.fetchedMs) || Date.now(),
    };
  }

  async function fetchDefiLlamaDirectIndexDaily(symId, signal = undefined) {
    if (symId !== "STABLES" && symId !== "USDT.M" && symId !== "USDC.M") return [];
    const url = symId === "STABLES"
      ? DEFILLAMA_STABLES_API
      : `https://stablecoins.llama.fi/stablecoin/${symId === "USDT.M" ? 1 : 2}`;
    const resp = await fetchWithTimeout(url, { cache: "no-store", signal }, 12000);
    if (!resp.ok) return [];
    const j = await resp.json();
    const byDate = new Map();
    if (symId === "STABLES" && Array.isArray(j)) {
      for (let i = 0; i < j.length; i++) {
        const ts = Number(j[i] && j[i].date);
        const pegs = j[i] && j[i].totalCirculatingUSD;
        if (!Number.isFinite(ts) || ts <= 0 || !pegs || typeof pegs !== "object") continue;
        let sum = 0;
        for (const v of Object.values(pegs)) if (Number.isFinite(v) && v > 0) sum += v;
        if (sum > 0) byDate.set(isoFromTs(ts).slice(0, 10), sum);
      }
    } else if (j && Array.isArray(j.tokens)) {
      for (let i = 0; i < j.tokens.length; i++) {
        const ts = Number(j.tokens[i] && j.tokens[i].date);
        const val = Number(j.tokens[i] && j.tokens[i].circulating && j.tokens[i].circulating.peggedUSD);
        if (Number.isFinite(ts) && ts > 0 && Number.isFinite(val) && val > 0) {
          byDate.set(isoFromTs(ts).slice(0, 10), val);
        }
      }
    }
    const todayIso = utcTodayIso();
    const out = [];
    let prevC = null;
    for (const d of Array.from(byDate.keys()).sort()) {
      if (d > todayIso) continue;
      const c = byDate.get(d);
      const o = prevC !== null ? prevC : c;
      out.push([d, o, Math.max(o, c), Math.min(o, c), c, 0]);
      prevC = c;
    }
    return out;
  }

  function mergeIndexDailySeries(sym, baseRows, fetchedRows) {
    const isBench = Boolean(sym && sym.benchCol);
    const embLast = isBench
      ? (getBenchmarksRaw().length > 0 ? getBenchmarksRaw()[getBenchmarksRaw().length - 1][0] : "")
      : EMBEDDED_INDEX_LAST_DATE;
    const byDate = new Map();
    if (Array.isArray(baseRows)) {
      for (let i = 0; i < baseRows.length; i++) {
        const r = baseRows[i];
        if (Array.isArray(r) && r.length >= 5 && r[0]) byDate.set(r[0], r);
      }
    }
    if (Array.isArray(fetchedRows)) {
      for (let i = 0; i < fetchedRows.length; i++) {
        const r = fetchedRows[i];
        if (!Array.isArray(r) || r.length < 5 || !r[0]) continue;
        // Always prefer authoritative fetched rows after embedded CSV cutoff, and fill pre-CSV or missing gaps
        if (!byDate.has(r[0]) || !embLast || r[0] > embLast) {
          byDate.set(r[0], r);
        }
      }
    }
    return Array.from(byDate.values()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  function hasMissingRecentDailyGap(rows) {
    if (!Array.isArray(rows) || rows.length < 2) return true;
    const yest = addDaysIso(utcTodayIso(), -1);
    const lastD = rows[rows.length - 1][0];
    if (!lastD || lastD < yest) return true;
    // Check last 14 calendar days for any missing day (crypto indices trade 7 days/week)
    const startCheck = addDaysIso(yest, -13);
    const seen = new Set();
    for (let i = rows.length - 1; i >= 0 && rows[i][0] >= startCheck; i--) seen.add(rows[i][0]);
    for (let k = 0; k < 14; k++) {
      if (!seen.has(addDaysIso(startCheck, k))) return true;
    }
    return false;
  }

  async function ensureIndexDailyBackfill(symId, opts = null) {
    const sym = SYMBOL_BY_ID.get(symId);
    if (!sym || !isIndexSymbol(sym)) return false;
    const cfg = opts && typeof opts === "object" ? opts : {};
    const force = Boolean(cfg.force);
    const signal = cfg.signal;

    await hydrateDailyFromIdb(symId);
    if (signal && signal.aborted) return false;

    const st = getOrCreateSymbolState(sym);
    const curRows = activeSymbol && activeSymbol.id === symId ? DAILY : st.daily;
    const lastSync = indexDailySyncedMs.get(symId) || 0;
    const hasGap = hasMissingRecentDailyGap(curRows);
    if (!force && !hasGap && lastSync > 0 && Date.now() - lastSync < INDEX_DAILY_RECHECK_MS) {
      return true;
    }

    const canApi = hasCryptoIndexApi();
    const canDirectDl = !canApi && (symId === "STABLES" || symId === "USDT.M" || symId === "USDC.M");
    if (!canApi && !canDirectDl) return false;

    if (!force && indexDailyInFlight.has(symId)) return indexDailyInFlight.get(symId);

    const task = (async () => {
      try {
        let fetchedRows = [];
        if (canApi) {
          const res = await fetchCryptoIndexApi(symId, "daily", 5000, signal);
          if (res && Array.isArray(res.rows)) fetchedRows = res.rows;
        } else if (canDirectDl) {
          fetchedRows = await fetchDefiLlamaDirectIndexDaily(symId, signal);
        }
        if (signal && signal.aborted) return false;
        if (!fetchedRows.length) return false;

        indexDailySyncedMs.set(symId, Date.now());
        const isBench = Boolean(sym.benchCol);
        const embLast = isBench
          ? (getBenchmarksRaw().length > 0 ? getBenchmarksRaw()[getBenchmarksRaw().length - 1][0] : "")
          : EMBEDDED_INDEX_LAST_DATE;

        const postRows = [];
        const preOrGapRows = [];
        for (let i = 0; i < fetchedRows.length; i++) {
          const r = fetchedRows[i];
          if (!embLast || r[0] > embLast) postRows.push(r);
          else preOrGapRows.push(r);
        }
        // Keep recent post-CSV bars in localStorage seed for instant watchlist/boot display
        const recentPost = postRows.length > 60 ? postRows.slice(postRows.length - 60) : postRows;
        for (let i = 0; i < recentPost.length; i++) {
          recordIdxBar(symId, recentPost[i], i === recentPost.length - 1);
        }

        if (activeSymbol && activeSymbol.id === symId) {
          if (preOrGapRows.length) upsertDailyCandles(preOrGapRows, false, false, true);
          if (postRows.length) upsertDailyCandles(postRows, true, true, false);
          else if (preOrGapRows.length) {
            if (!isHourly(timeframe)) rebuildTimeframe();
            scheduleIdbSave("daily", symId, 300);
          }
          if (!isHourly(timeframe) && REAL_N > 0) refreshTitle(true);
        } else {
          const targetSt = getOrCreateSymbolState(sym);
          targetSt.daily = mergeIndexDailySeries(sym, targetSt.daily, fetchedRows);
          targetSt.dailyIndexDirty = true;
          targetSt.dailyVer++;
          targetSt.dailyFullyLoaded = true;
          scheduleIdbSave("daily", symId, 300);
        }
        return true;
      } catch (_) {
        return false;
      }
    })();

    indexDailyInFlight.set(symId, task);
    try {
      return await task;
    } finally {
      if (indexDailyInFlight.get(symId) === task) indexDailyInFlight.delete(symId);
    }
  }

  function lastEmbeddedStableUsd() {
    for (let i = getIndicesRaw().length - 1; i >= 0; i--) {
      const s = Number(getIndicesRaw()[i][7]);
      if (Number.isFinite(s) && s > 0) return s * 1e9;
    }
    return 0;
  }

  function prevClosedIndexClose(symId, todayIso) {
    const cached = symbolCache.get(symId);
    const rows = cached ? cached.daily : buildIndexRows(symId);
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i][0] < todayIso && Number.isFinite(rows[i][4]) && rows[i][4] > 0) return rows[i][4];
    }
    return NaN;
  }

  async function fetchCryptoIndexBatch(forceHist = false) {
    const now = Date.now();
    if (!forceHist && cryptoIdxLastMap && now - cryptoIdxLastFetchMs < 2000) return cryptoIdxLastMap;
    if (cryptoIdxInFlight) return cryptoIdxInFlight;
    const wantHist = forceHist || !cryptoIdxHistFetched;
    const task = (async () => {
      // 1. Primary: TradingView public global scanner (batch all CRYPTOCAP tickers with real daily + 1H OHLCV)
      try {
        const tickers = INDEX_DEFS.map((s) => s.tvSym).filter(Boolean);
        const cols = [
          "time", "open", "high", "low", "close", "volume", "change", "close[1]",
          "open|60", "high|60", "low|60", "close|60", "volume|60",
        ];
        if (wantHist) {
          cols.push("open[1]", "high[1]", "low[1]", "close[1]", "volume[1]", "open[2]", "high[2]", "low[2]", "close[2]", "volume[2]");
        }
        const resp = await fetchWithTimeout(TV_SCAN_API, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: JSON.stringify({ symbols: { tickers }, columns: cols }),
          cache: "no-store",
        }, 8000);
        if (!resp.ok) throw new Error(`TV HTTP ${resp.status}`);
        const json = await resp.json();
        const rows = Array.isArray(json && json.data) ? json.data : [];
        const map = new Map();
        const fallbackToday = utcTodayIso();
        for (const row of rows) {
          const sym = INDEX_BY_TV_SYM.get(String(row && row.s || "").toUpperCase());
          const d = row && Array.isArray(row.d) ? row.d : null;
          if (!sym || !d) continue;
          const c = Number(d[4]);
          if (!Number.isFinite(c) || c <= 0) continue;
          const tSec = Number(d[0]);
          const date = Number.isFinite(tSec) && tSec > 1e9 ? isoFromTs(tSec).slice(0, 10) : fallbackToday;
          const o = Number.isFinite(Number(d[1])) && Number(d[1]) > 0 ? Number(d[1]) : c;
          const h = Math.max(o, c, Number.isFinite(Number(d[2])) ? Number(d[2]) : c);
          const l = Math.min(o, c, Number.isFinite(Number(d[3])) && Number(d[3]) > 0 ? Number(d[3]) : c);
          const v = sym.volUnit && Number.isFinite(Number(d[5])) && Number(d[5]) >= 0 ? Number(d[5]) : 0;
          const pc = Number.isFinite(Number(d[7])) && Number(d[7]) > 0 ? Number(d[7]) : NaN;
          const rawChg = Number(d[6]);
          const chgPct = Number.isFinite(rawChg) ? rawChg : (Number.isFinite(pc) && pc > 0 ? ((c - pc) / pc) * 100 : NaN);
          let h60 = null;
          const c60 = Number(d[11]);
          if (Number.isFinite(c60) && c60 > 0) {
            const o60 = Number.isFinite(Number(d[8])) && Number(d[8]) > 0 ? Number(d[8]) : c60;
            const hi60 = Math.max(o60, c60, Number.isFinite(Number(d[9])) ? Number(d[9]) : c60);
            const lo60 = Math.min(o60, c60, Number.isFinite(Number(d[10])) && Number(d[10]) > 0 ? Number(d[10]) : c60);
            const v60 = sym.volUnit && Number.isFinite(Number(d[12])) && Number(d[12]) >= 0 ? Number(d[12]) : 0;
            h60 = [o60, hi60, lo60, c60, v60];
          }
          const histBars = [];
          if (wantHist) {
            for (const [k, off] of [[2, 18], [1, 13]]) {
              const hc = Number(d[off + 3]);
              if (!Number.isFinite(hc) || hc <= 0) continue;
              const ho = Number.isFinite(Number(d[off])) && Number(d[off]) > 0 ? Number(d[off]) : hc;
              const hh = Math.max(ho, hc, Number.isFinite(Number(d[off + 1])) ? Number(d[off + 1]) : hc);
              const hl = Math.min(ho, hc, Number.isFinite(Number(d[off + 2])) && Number(d[off + 2]) > 0 ? Number(d[off + 2]) : hc);
              const hv = sym.volUnit && Number.isFinite(Number(d[off + 4])) && Number(d[off + 4]) >= 0 ? Number(d[off + 4]) : 0;
              histBars.push([addDaysIso(date, -k), ho, hh, hl, hc, hv]);
            }
          }
          map.set(sym.id, { date, o, h, l, c, v, pc, chgPct, h60, histBars, src: "TradingView" });
        }
        if (map.size > 0) {
          cryptoIdxHistFetched = cryptoIdxHistFetched || wantHist;
          cryptoIdxBackoff = 0;
          cryptoIdxSourceLabel = "TradingView";
          cryptoIdxLastFetchMs = Date.now();
          cryptoIdxLastMap = map;
          applyCryptoIndexBatch(map);
          return map;
        }
      } catch (_) {}

      // 2. Fallback: Coinlore (or CoinGecko) global metrics + DefiLlama stablecoin supply
      const applyGlobalFallback = async (srcLabel, tot, btcD, ethD, vol, mChg) => {
        if (!Number.isFinite(tot) || tot <= 0) return null;
        if (!Number.isFinite(defillamaStableUsd) || Date.now() - defillamaStableMs > 15 * 60000) {
          try {
            const dr = await fetchWithTimeout(DEFILLAMA_STABLES_API, { cache: "no-store" }, 8000);
            if (dr.ok) {
              const dl = await dr.json();
              const last = Array.isArray(dl) && dl.length ? dl[dl.length - 1] : null;
              const sum = Object.values((last && last.totalCirculatingUSD) || {}).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
              if (sum > 0) { defillamaStableUsd = sum; defillamaStableMs = Date.now(); }
            }
          } catch (_) {}
        }
        const stable = Number.isFinite(defillamaStableUsd) && defillamaStableUsd > 0 ? defillamaStableUsd : lastEmbeddedStableUsd();
        const btcCap = Number.isFinite(btcD) ? tot * (btcD / 100) : 0;
        const ethCap = Number.isFinite(ethD) ? tot * (ethD / 100) : 0;
        const alt = Math.max(0, tot - btcCap);
        const t3 = Math.max(0, alt - ethCap);
        const today = utcTodayIso();
        const vals = {
          TOTAL:      [tot, vol],
          TOTALES:    [Math.max(0, tot - stable), vol],
          TOTAL2:     [alt, 0],
          TOTAL2ES:   [Math.max(0, alt - stable), 0],
          TOTAL3:     [t3, 0],
          TOTAL3ES:   [Math.max(0, t3 - stable), 0],
          "BTC.M":    [btcCap, 0],
          "ETH.M":    [ethCap, 0],
          STABLES:    [stable, 0],
          "STABLES.D":[tot > 0 && stable > 0 ? (stable / tot) * 100 : 0, 0],
          "TOTALES.D":[tot > 0 && stable > 0 ? Math.max(0, (tot - stable) / tot) * 100 : 0, 0],
          "BTC.D":    [btcD, 0],
          "ETH.D":    [ethD, 0],
        };
        const map = new Map();
        for (const [id, [c, v]] of Object.entries(vals)) {
          if (!Number.isFinite(c) || c <= 0) continue;
          let pc = prevClosedIndexClose(id, today);
          let chgPct = Number.isFinite(pc) && pc > 0 ? ((c - pc) / pc) * 100 : NaN;
          if (id === "TOTAL" && Number.isFinite(mChg) && (!Number.isFinite(pc) || pc <= 0)) {
            chgPct = mChg;
            pc = c / (1 + mChg / 100);
          }
          map.set(id, { date: today, o: NaN, h: c, l: c, c, v: Number.isFinite(v) && v >= 0 ? v : 0, pc, chgPct, histBars: [], src: srcLabel });
        }
        if (map.size > 0) {
          cryptoIdxBackoff = 0;
          cryptoIdxSourceLabel = srcLabel;
          cryptoIdxLastFetchMs = Date.now();
          cryptoIdxLastMap = map;
          applyCryptoIndexBatch(map);
          return map;
        }
        return null;
      };
      try {
        const r = await fetchWithTimeout(COINLORE_GLOBAL_API, { cache: "no-store" }, 8000);
        if (!r.ok) throw new Error(`Coinlore HTTP ${r.status}`);
        const arr = await r.json();
        const g = Array.isArray(arr) ? arr[0] : null;
        const map = await applyGlobalFallback(
          "Coinlore",
          Number(g && g.total_mcap),
          Number(g && g.btc_d),
          Number(g && g.eth_d),
          Number(g && g.total_volume),
          Number(g && g.mcap_change)
        );
        if (map) return map;
      } catch (_) {}

      // 3. Tertiary fallback: CoinGecko global metrics
      try {
        const r = await fetchWithTimeout(COINGECKO_GLOBAL_API, { cache: "no-store" }, 8000);
        if (!r.ok) throw new Error(`CoinGecko HTTP ${r.status}`);
        const j = await r.json();
        const g = j && j.data;
        const map = await applyGlobalFallback(
          "CoinGecko",
          Number(g && g.total_market_cap && g.total_market_cap.usd),
          Number(g && g.market_cap_percentage && g.market_cap_percentage.btc),
          Number(g && g.market_cap_percentage && g.market_cap_percentage.eth),
          Number(g && g.total_volume && g.total_volume.usd),
          Number(g && g.market_cap_change_percentage_24h_usd)
        );
        if (map) return map;
      } catch (_) {}

      cryptoIdxBackoff = Math.min(4, cryptoIdxBackoff + 1);
      return null;
    })();
    cryptoIdxInFlight = task;
    try { return await task; } finally { if (cryptoIdxInFlight === task) cryptoIdxInFlight = null; }
  }

  function mergeCachedIdxBar(st, bar, isOhlcAuthoritative) {
    const rows = st.daily;
    if (rows.length > 0 && rows[rows.length - 1][0] === bar[0]) {
      const cur = rows[rows.length - 1];
      if (isOhlcAuthoritative && Number.isFinite(bar[1]) && bar[1] > 0) cur[1] = bar[1];
      cur[2] = Math.max(cur[2], bar[2], bar[4]);
      cur[3] = Math.min(cur[3], bar[3], bar[4]);
      cur[4] = bar[4];
      if (Number.isFinite(bar[5]) && bar[5] >= 0) cur[5] = bar[5];
    } else if (rows.length === 0 || bar[0] > rows[rows.length - 1][0]) {
      const prevC = rows.length > 0 ? rows[rows.length - 1][4] : bar[4];
      const o = Number.isFinite(bar[1]) && bar[1] > 0 ? bar[1] : prevC;
      rows.push([bar[0], o, Math.max(o, bar[2], bar[4]), Math.min(o, bar[3], bar[4]), bar[4], Math.max(0, bar[5] || 0)]);
      st.dailyIndexDirty = true;
    } else {
      return;
    }
    st.dailyVer++;
  }

  function applyCryptoIndexBatch(qMap) {
    const nowLabel = formatLocalClock(new Date());
    for (const [symId, q] of qMap) {
      const auth = q.src === "TradingView";
      if (Array.isArray(q.histBars)) {
        for (const hb of q.histBars) {
          if (hb[0] < q.date && (!EMBEDDED_INDEX_LAST_DATE || hb[0] > EMBEDDED_INDEX_LAST_DATE)) {
            recordIdxBar(symId, hb);
          }
        }
      }
      if (!EMBEDDED_INDEX_LAST_DATE || q.date > EMBEDDED_INDEX_LAST_DATE) {
        const o = Number.isFinite(q.o) && q.o > 0 ? q.o : (Number.isFinite(q.pc) && q.pc > 0 ? q.pc : q.c);
        recordIdxBar(symId, [q.date, o, Math.max(o, q.h, q.c), Math.min(o, q.l, q.c), q.c, q.v]);
      }
      if (activeSymbol && activeSymbol.id === symId) {
        if (liveEnabled && !replayActive) applyActiveCryptoIdxQuote(q, symId);
      } else {
        const st = symbolCache.get(symId);
        if (st) {
          if (Array.isArray(q.histBars)) {
            for (const hb of q.histBars) {
              if (hb[0] < q.date && (!EMBEDDED_INDEX_LAST_DATE || hb[0] > EMBEDDED_INDEX_LAST_DATE)) {
                mergeCachedIdxBar(st, hb, true);
              }
            }
          }
          if (!EMBEDDED_INDEX_LAST_DATE || q.date > EMBEDDED_INDEX_LAST_DATE) {
            mergeCachedIdxBar(st, [q.date, q.o, q.h, q.l, q.c, q.v], auth);
          }
          st.lastSyncTime = nowLabel;
        }
      }
    }
    if (_onCryptoIdxBatch) _onCryptoIdxBatch(qMap);
  }

  function applyActiveCryptoIdxQuote(q, symId) {
    if (!q || !activeSymbol || activeSymbol.id !== symId) return false;
    const auth = q.src === "TradingView";
    if (Array.isArray(q.histBars) && q.histBars.length) {
      const toAdd = q.histBars.filter((hb) => hb[0] < q.date && (!EMBEDDED_INDEX_LAST_DATE || hb[0] > EMBEDDED_INDEX_LAST_DATE) && (DAILY.length === 0 || hb[0] > DAILY[DAILY.length - 1][0]));
      if (toAdd.length) upsertDailyCandles(toAdd, true, false);
    }
    if (DAILY.length === 0) {
      const o = Number.isFinite(q.o) && q.o > 0 ? q.o : q.c;
      upsertDailyCandles([[q.date, o, Math.max(o, q.h, q.c), Math.min(o, q.l, q.c), q.c, q.v]], true, false);
    } else {
      const lastDaily = DAILY[DAILY.length - 1];
      if (q.date === lastDaily[0]) {
        const prevO = lastDaily[1], prevH = lastDaily[2], prevL = lastDaily[3], prevC = lastDaily[4], prevV = lastDaily[5];
        if (auth && Number.isFinite(q.o) && q.o > 0) lastDaily[1] = q.o;
        lastDaily[2] = Math.max(lastDaily[2], q.h, q.c);
        lastDaily[3] = Math.min(lastDaily[3], q.l, q.c);
        lastDaily[4] = q.c;
        if (Number.isFinite(q.v) && q.v >= 0) lastDaily[5] = q.v;
        if (lastDaily[1] !== prevO || lastDaily[2] !== prevH || lastDaily[3] !== prevL || lastDaily[4] !== prevC || lastDaily[5] !== prevV) {
          if (reconcileLiveTailAnomaly(false)) {
            // Rebuilt cleanly with anomaly detection & repair
          } else if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(q.date, timeframe)) {
            const bar = DATA[REAL_N - 1];
            if (timeframe === "1D") {
              bar[1] = lastDaily[1]; bar[2] = lastDaily[2]; bar[3] = lastDaily[3]; bar[4] = lastDaily[4]; bar[5] = lastDaily[5];
            } else {
              bar[2] = Math.max(bar[2], lastDaily[2]);
              bar[3] = Math.min(bar[3], lastDaily[3]);
              bar[4] = lastDaily[4];
              bar[5] = Math.max(0, bar[5] + (lastDaily[5] - prevV));
            }
            bumpGranularityVer(false, true);
            patchTailIndicators(q.c);
          } else if (!isHourly(timeframe)) {
            bumpGranularityVer(false, false);
            rebuildTimeframe();
          }
        }
      } else if (q.date > lastDaily[0]) {
        const o = auth && Number.isFinite(q.o) && q.o > 0 ? q.o : lastDaily[4];
        upsertDailyCandles([[q.date, o, Math.max(o, q.h, q.c), Math.min(o, q.l, q.c), q.c, q.v]], true, false);
      }
    }
    // Live-update current UTC hour bar for hourly-capable crypto indices
    if (HOURLY.length > 0 && hasHourlyData(activeSymbol)) {
      const curHr = nowHourTs();
      const lastH = HOURLY[HOURLY.length - 1];
      const h60 = Array.isArray(q.h60) && q.h60.length >= 5 ? q.h60 : null;
      const hC = h60 ? h60[3] : q.c;
      const hO = h60 ? h60[0] : (lastH[0] === curHr ? lastH[1] : lastH[4]);
      const hH = h60 ? h60[1] : Math.max(hO, hC);
      const hL = h60 ? h60[2] : Math.min(hO, hC);
      const hV = h60 ? h60[4] : 0;
      if (Number.isFinite(hC) && hC > 0) {
        if (lastH[0] === curHr) {
          const prevO = lastH[1], prevH = lastH[2], prevL = lastH[3], prevC = lastH[4], prevV = lastH[5];
          if (h60 && hO > 0) lastH[1] = hO;
          lastH[2] = Math.max(lastH[2], hH, hC);
          lastH[3] = Math.min(lastH[3], hL, hC);
          lastH[4] = hC;
          if (h60 && hV >= 0) lastH[5] = hV;
          if (lastH[1] !== prevO || lastH[2] !== prevH || lastH[3] !== prevL || lastH[4] !== prevC || lastH[5] !== prevV) {
            if (isHourly(timeframe)) {
              const tfSec = TF_META[timeframe].hours * HOUR_SEC;
              const bTs = curHr - (curHr % tfSec);
              if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
                const bar = DATA[REAL_N - 1];
                if (timeframe === "1H") {
                  bar[1] = lastH[1]; bar[2] = lastH[2]; bar[3] = lastH[3]; bar[4] = lastH[4]; bar[5] = lastH[5];
                } else {
                  bar[2] = Math.max(bar[2], lastH[2]);
                  bar[3] = Math.min(bar[3], lastH[3]);
                  bar[4] = lastH[4];
                  bar[5] = Math.max(0, bar[5] + (lastH[5] - prevV));
                }
                bumpGranularityVer(true, true);
                patchTailIndicators(hC);
              } else {
                bumpGranularityVer(true, false);
                rebuildTimeframe();
              }
            } else {
              bumpGranularityVer(true, false);
            }
          }
        } else if (curHr > lastH[0]) {
          hourlyLatestTs = Math.max(hourlyLatestTs || 0, curHr);
          upsertHourlyCandles([[curHr, hO, Math.max(hO, hH, hC), Math.min(hO, hL, hC), hC, hV]], true, false);
        }
      }
    }
    lastSyncTime = formatLocalClock(new Date());
    const prevClose = Number.isFinite(q.pc) && q.pc > 0 ? q.pc : getActiveDailyPrevClose();
    publishActiveQuote(q.c, prevClose, { pctOverride: q.chgPct, ext: null, status: "REG_MKT", src: "api", force: true });
    if (_checkAlerts) _checkAlerts(symId, q.c);
    const pollLabel = activeSymbol.benchCol ? "30m" : `${CRYPTO_IDX_POLL_MS / 1000}s`;
    setLiveStatus("live", "Live", `${q.src} ${activeSymbol.benchCol ? "live index" : "real-time quote"} (${lastSyncTime}) \u00b7 polls every ${pollLabel} \u00b7 Click to pause`);
    updateTzMeta();
    return true;
  }

  function scheduleCryptoIdxPoll(delayMs = CRYPTO_IDX_POLL_MS) {
    bgClearTimeout(cryptoIdxTimer);
    cryptoIdxTimer = null;
    if (!liveEnabled || !isIndexSymbol()) return;
    cryptoIdxTimer = bgSetTimeout(() => {
      cryptoIdxTimer = null;
      if (!liveEnabled || !isIndexSymbol()) return;
      if (IS_EMBED && document.hidden) return;
      syncCryptoIdxQuote(false);
    }, delayMs);
  }

  const cmcBenchLastMs = new Map();
  async function syncCmcBenchQuote(sym) {
    if (!sym || !sym.benchCol || !liveEnabled || !activeSymbol || activeSymbol.id !== sym.id) return false;
    if (hasCryptoIndexApi()) ensureIndexDailyBackfill(sym.id).catch(() => {});
    const lastTry = cmcBenchLastMs.get(sym.id) || 0;
    const url = sym.id === "ALTSEASON" ? CMC_PUB_ALTSEASON_API : sym.id === "CMC100" ? CMC_PUB_CMC100_API : CMC_PUB_CMC20_API;
    if (Date.now() - lastTry >= 30 * 60000) {
      cmcBenchLastMs.set(sym.id, Date.now());
      try {
        const resp = await fetchWithTimeout(url, { cache: "no-store" }, 7000);
        if (resp.ok) {
          const j = await resp.json();
          const d = j && j.data;
          if (d && activeSymbol && activeSymbol.id === sym.id) {
            const c = sym.id === "ALTSEASON" ? Number(d.altcoin_index) : Number(d.value);
            const rawTs = d.snapshot_time || d.last_update || "";
            const date = /^\d{4}-\d{2}-\d{2}/.test(String(rawTs)) ? String(rawTs).slice(0, 10) : utcTodayIso();
            if (Number.isFinite(c) && (sym.id === "ALTSEASON" ? c >= 0 : c > 0)) {
              const pc = prevClosedIndexClose(sym.id, date);
              const apiChg = Number(d.value_24h_percentage_change);
              const chgPct = Number.isFinite(pc) && pc > 0
                ? ((c - pc) / pc) * 100
                : (Number.isFinite(apiChg) ? apiChg : NaN);
              if (!EMBEDDED_INDEX_LAST_DATE || date > EMBEDDED_INDEX_LAST_DATE) {
                recordIdxBar(sym.id, [date, c, c, c, c, 0]);
              }
              applyActiveCryptoIdxQuote({ date, o: NaN, h: c, l: c, c, v: 0, pc, chgPct, histBars: [], src: "CoinMarketCap" }, sym.id);
              scheduleCryptoIdxPoll(30 * 60000);
              return true;
            }
          }
        }
      } catch (_) {}
    }
    if (activeSymbol && activeSymbol.id === sym.id) {
      const lastDate = DAILY.length > 0 ? DAILY[DAILY.length - 1][0] : "none";
      setLiveStatus("snapshot", "Daily", `Embedded ${sym.source} history through ${lastDate} \u00b7 Run update_crypto_data.py to refresh`);
    }
    return false;
  }

  async function syncCryptoIdxQuote(showSyncing = false) {
    if (!liveEnabled || !isIndexSymbol()) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    if (sym.benchCol) return syncCmcBenchQuote(sym);
    // Backfill any missing recent daily candles via /api/crypto-indices (or DefiLlama for stablecoins)
    ensureIndexDailyBackfill(symId).catch(() => {});
    if (showSyncing && !cryptoIdxLastMap) {
      setLiveStatus("syncing", "Syncing", `Fetching live ${sym.label} quote...`);
    }
    const qMap = await fetchCryptoIndexBatch(false);
    if (!liveEnabled || activeSymbol.id !== symId) return false;
    const q = qMap && qMap.get(symId);
    if (q) {
      applyActiveCryptoIdxQuote(q, symId);
      // If viewing hourly and the hourly tip has fallen behind by 2+ hours, refresh hourly series
      if (isHourly(timeframe) && hasHourlyData(sym) && !hourlyAbort && (HOURLY.length === 0 || (hourlyLatestTs !== null && nowHourTs() - hourlyLatestTs >= 2 * HOUR_SEC))) {
        ensureIndexHourly(hourlyEarliestTs !== null ? hourlyEarliestTs : nowHourTs() - 500 * HOUR_SEC, true).catch(() => {});
      } else {
        scheduleIdleHourlyPrefetch();
      }
      scheduleCryptoIdxPoll(CRYPTO_IDX_POLL_MS);
      return true;
    }
    const last = lastSyncTime || "embedded CSV";
    const retryMs = Math.min(CNBC_POLL_IDLE_MS, CRYPTO_IDX_POLL_MS * Math.pow(2, Math.max(1, cryptoIdxBackoff)));
    setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `Live index quote error \u00b7 Last ${last} \u00b7 Click to pause`);
    scheduleCryptoIdxPoll(retryMs);
    return false;
  }

  async function backfillBitstampDaily(symId, signal) {
    const cfg = BITSTAMP_BACKFILL[symId];
    if (!cfg || !activeSymbol || activeSymbol.id !== symId || DAILY.length === 0) return true;
    const cutoffIso = DAILY[0][0];
    if (cutoffIso <= cfg.earliestIso) return true;
    const cutoffTs = tsFromDateIso(cutoffIso);
    const collected = [];
    let cursor = cfg.startTs;
    try {
      for (let step = 0; step < 8 && cursor < cutoffTs; step++) {
        if (signal && signal.aborted) return false;
        const url = `${BITSTAMP_OHLC_API}/${cfg.pair}/?step=86400&limit=1000&start=${cursor}`;
        const resp = await fetch(url, { signal });
        if (!resp.ok) return false;
        const j = await resp.json();
        const ohlc = j && j.data && Array.isArray(j.data.ohlc) ? j.data.ohlc : [];
        if (!ohlc.length) break;
        let maxTs = cursor - DAY_SEC;
        for (let i = 0; i < ohlc.length; i++) {
          const b = ohlc[i];
          const ts = Number(b && b.timestamp);
          if (!Number.isFinite(ts) || ts >= cutoffTs) continue;
          const o = Number(b.open), h = Number(b.high), l = Number(b.low), c = Number(b.close), v = Number(b.volume);
          if (![o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
          const dk = new Date(ts * 1000).toISOString().slice(0, 10);
          if (dk < cutoffIso) {
            collected.push([dk, o, Math.max(o, h, l, c), Math.min(o, h, l, c), c, Number.isFinite(v) && v >= 0 ? v : 0]);
          }
          if (ts > maxTs) maxTs = ts;
        }
        const lastRawTs = Number(ohlc[ohlc.length - 1] && ohlc[ohlc.length - 1].timestamp);
        if (!Number.isFinite(lastRawTs) || lastRawTs >= cutoffTs || ohlc.length < 1000) break;
        cursor = Math.max(maxTs, lastRawTs) + DAY_SEC;
      }
      if ((signal && signal.aborted) || !activeSymbol || activeSymbol.id !== symId) return false;
      if (collected.length) {
        collected.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        upsertDailyCandles(collected, true, false);
        return true;
      }
    } catch (_) {
    }
    // Fallback to Binance Vision / OKX when Bitstamp is blocked/unavailable (e.g. CORS/403)
    try {
      const alt = await fetchAltCryptoCandles(symId, DAY_SEC, cfg.startTs, cutoffTs - DAY_SEC, signal);
      if ((signal && signal.aborted) || !activeSymbol || activeSymbol.id !== symId) return false;
      if (alt && alt.rows && alt.rows.length) {
        const parsed = parseDailyPayload(alt.rows, cutoffIso).filter((r) => r[0] < cutoffIso);
        if (parsed.length) {
          upsertDailyCandles(parsed, true, false);
          return true;
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  const fngFetchCache = new Map(); // symId -> { ts, rows }
  const fngInFlight = new Map();   // symId -> Promise<Array>

  function parseCryptoFngRows(json) {
    const arr = json && Array.isArray(json.data) ? json.data : [];
    const byDate = new Map();
    for (const item of arr) {
      if (!item) continue;
      const ts = Number(item.timestamp);
      const val = Number(item.value);
      if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(val) || val < 0 || val > 100) continue;
      const iso = new Date(ts * 1000).toISOString().slice(0, 10);
      if (!byDate.has(iso)) byDate.set(iso, val);
    }
    const dates = Array.from(byDate.keys()).sort();
    const rows = [];
    let prev = null;
    for (const iso of dates) {
      const c = byDate.get(iso);
      const o = prev !== null ? prev : c;
      rows.push([iso, o, Math.max(o, c), Math.min(o, c), c, 0]);
      prev = c;
    }
    return rows;
  }

  function parseUsFngCsv(text) {
    const lines = String(text || "").split(/\r?\n/);
    const byDate = new Map();
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const parts = line.split(",");
      if (parts.length < 2) continue;
      const iso = parts[0].trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
      const raw = Number(parts[1].trim());
      if (!Number.isFinite(raw) || raw < 0 || raw > 100) continue;
      byDate.set(iso, Math.round(raw * 100) / 100);
    }
    const dates = Array.from(byDate.keys()).sort();
    const rows = [];
    let prev = null;
    for (const iso of dates) {
      const c = byDate.get(iso);
      const o = prev !== null ? prev : c;
      rows.push([iso, o, Math.max(o, c), Math.min(o, c), c, 0]);
      prev = c;
    }
    return rows;
  }

  function parseDefiLlamaTvlRows(arr) {
    if (!Array.isArray(arr)) return [];
    const byDate = new Map();
    for (const item of arr) {
      if (!item) continue;
      const ts = Number(item.date);
      const val = Number(item.tvl);
      if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(val) || val <= 0) continue;
      const iso = new Date(ts * 1000).toISOString().slice(0, 10);
      byDate.set(iso, val);
    }
    const dates = Array.from(byDate.keys()).sort();
    const rows = [];
    let prev = null;
    for (const iso of dates) {
      const c = byDate.get(iso);
      const o = prev !== null ? prev : c;
      rows.push([iso, o, Math.max(o, c), Math.min(o, c), c, 0]);
      prev = c;
    }
    return rows;
  }

  function parseDefiLlamaDexVolRows(json) {
    const arr = json && Array.isArray(json.totalDataChart) ? json.totalDataChart : [];
    const byDate = new Map();
    for (const item of arr) {
      if (!Array.isArray(item) || item.length < 2) continue;
      const ts = Number(item[0]);
      const val = Number(item[1]);
      if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(val) || val <= 0) continue;
      const iso = new Date(ts * 1000).toISOString().slice(0, 10);
      byDate.set(iso, val);
    }
    const dates = Array.from(byDate.keys()).sort();
    const rows = [];
    let prev = null;
    for (const iso of dates) {
      const c = byDate.get(iso);
      const o = prev !== null ? prev : c;
      rows.push([iso, o, Math.max(o, c), Math.min(o, c), c, 0]);
      prev = c;
    }
    return rows;
  }

  async function fetchFngRows(sym, signal = undefined, force = false) {
    if (!sym || sym.provider !== "fng") return [];
    const cached = fngFetchCache.get(sym.id);
    if (!force && cached && cached.rows.length > 0 && Date.now() - cached.ts < FNG_CACHE_TTL_MS) {
      return cached.rows;
    }
    if (!force && fngInFlight.has(sym.id)) {
      return fngInFlight.get(sym.id);
    }
    const run = (async () => {
      const src = sym.fngSrc;
      const url = src === "us" ? US_FNG_CSV_URL
        : src === "defi_tvl" ? DEFILLAMA_TVL_ALL_API
        : src === "eth_tvl" ? DEFILLAMA_TVL_ETH_API
        : src === "sol_tvl" ? DEFILLAMA_TVL_SOL_API
        : src === "dex_vol" ? DEFILLAMA_DEX_VOL_API
        : CRYPTO_FNG_API;
      const resp = await fetch(url, { signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      let rows;
      if (src === "us") rows = parseUsFngCsv(await resp.text());
      else if (src === "defi_tvl" || src === "eth_tvl" || src === "sol_tvl") rows = parseDefiLlamaTvlRows(await resp.json());
      else if (src === "dex_vol") rows = parseDefiLlamaDexVolRows(await resp.json());
      else rows = parseCryptoFngRows(await resp.json());
      if (rows.length > 0) {
        fngFetchCache.set(sym.id, { ts: Date.now(), rows });
      }
      return rows;
    })();
    if (!force) {
      fngInFlight.set(sym.id, run);
      run.finally(() => { if (fngInFlight.get(sym.id) === run) fngInFlight.delete(sym.id); });
    }
    return run;
  }

  function scheduleFngPoll(delayMs = FNG_POLL_MS) {
    bgClearTimeout(fngPollTimer);
    fngPollTimer = bgSetTimeout(() => {
      fngPollTimer = null;
      if (liveEnabled && isFngSymbol() && !isReplayBusy()) syncFngQuote(false);
    }, delayMs);
  }

  async function syncFngQuote(showSyncing = false) {
    if (!liveEnabled || !isFngSymbol() || isReplayBusy()) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    if (showSyncing) {
      setLiveStatus("syncing", "Syncing", `Refreshing ${sym.label} from ${sym.source}...`);
    }
    try {
      const rows = await fetchFngRows(sym, undefined, showSyncing);
      if (!liveEnabled || !activeSymbol || activeSymbol.id !== symId || isReplayBusy()) return false;
      if (rows.length > 0) {
        upsertDailyCandles(rows, true, true);
        dailyFullyLoaded = true;
        dailyError = "";
        lastDailyRestSyncMs = Date.now();
        lastSyncTime = formatLocalClock(new Date());
        const c = rows[rows.length - 1][4];
        const pc = rows.length >= 2 ? rows[rows.length - 2][4] : rows[rows.length - 1][1];
        publishActiveQuote(c, pc, { force: true, src: "api" });
        const rating = sym.kind === "fng" ? fngRating(c, sym) : "";
        const kindLabel = sym.kind === "fng" ? "Daily sentiment" : "Daily on-chain data";
        setLiveStatus("live", "Live", `${kindLabel} via ${sym.source}${rating ? ` \u00b7 ${rating}` : ""} \u00b7 Last synced ${lastSyncTime} \u00b7 Click to pause`);
        scheduleFngPoll(FNG_POLL_MS);
        return true;
      }
    } catch (_) {
      if (!liveEnabled || !activeSymbol || activeSymbol.id !== symId) return false;
      if (DAILY.length > 0) {
        const last = lastSyncTime || "cache";
        setLiveStatus("offline", "Offline", `Unable to refresh ${sym.label} (${sym.source}) \u00b7 Last synced ${last} \u00b7 Retrying`);
        scheduleFngPoll(60000);
        return false;
      }
    }
    return false;
  }

  async function ensureFngDaily(symId) {
    if (!isFngSymbol() || activeSymbol.id !== symId || dailyAbort) return;
    const sym = activeSymbol;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";
    try {
      await hydrateDailyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      if (DAILY.length === 0) {
        dailyProgress = `Loading ${sym.label} from ${sym.source}\u2026`;
        scheduleDraw();
      }
      const rows = await fetchFngRows(sym, controller.signal, false);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      if (!rows.length && DAILY.length === 0) {
        dailyError = `No daily data available for ${sym.label} from ${sym.source}.`;
        dailyProgress = "";
        scheduleDraw();
        return;
      }
      if (rows.length > 0) {
        upsertDailyCandles(rows, true, true);
        lastDailyRestSyncMs = Date.now();
        lastSyncTime = formatLocalClock(new Date());
      }
      dailyFullyLoaded = true;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length > 0) {
        const c = DAILY[DAILY.length - 1][4];
        const pc = DAILY.length >= 2 ? DAILY[DAILY.length - 2][4] : DAILY[DAILY.length - 1][1];
        publishActiveQuote(c, pc, { force: true, src: "api" });
        if (liveEnabled && !isReplayBusy()) {
          const rating = sym.kind === "fng" ? fngRating(c, sym) : "";
          const kindLabel = sym.kind === "fng" ? "Daily sentiment" : "Daily on-chain data";
          setLiveStatus("live", "Live", `${kindLabel} via ${sym.source}${rating ? ` \u00b7 ${rating}` : ""} \u00b7 Last synced ${lastSyncTime} \u00b7 Click to pause`);
          scheduleFngPoll(FNG_POLL_MS);
        }
      }
      scheduleDraw();
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${sym.label} from ${sym.source} \u2014 check network.`;
      } else if (liveEnabled && !isReplayBusy()) {
        setLiveStatus("offline", "Offline", `Showing cached ${sym.label} \u00b7 Unable to reach ${sym.source}`);
        scheduleFngPoll(60000);
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  function ensureDailyHistory(symId) {
    if (!isSpotSymbol() || activeSymbol.id !== symId || dailyFullyLoaded) return Promise.resolve();
    if (dailyAbort) return dailyLoadPromise || Promise.resolve();
    const p = isFngSymbol()
      ? ensureFngDaily(symId)
      : isHyperliquidSymbol()
        ? ensureHlDaily(symId)
        : isCnbcSymbol()
          ? ensureCnbcDaily(symId)
          : isQqSymbol()
            ? ensureQqDaily(symId)
            : ensureCoinbaseDaily(symId);
    dailyLoadPromise = p;
    p.finally(() => { if (dailyLoadPromise === p) dailyLoadPromise = null; });
    return p;
  }

  async function ensureCoinbaseDaily(symId) {
    if (!isSpotSymbol() || activeSymbol.id !== symId || dailyFullyLoaded || dailyAbort) return;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";

    try {
      await hydrateDailyFromIdb(symId);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      if (dailyFullyLoaded && DAILY.length > 0) {
        if (dailyAbort === controller) dailyAbort = null;
        if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
          const ok = await syncFromRest(false);
          if (ok && liveEnabled && activeSymbol.id === symId && !isReplayBusy()) ensureWsSubscribed();
          scheduleIdleHourlyPrefetch();
        }
        return;
      }

      const today = utcTodayIso();
      const earliestIso = "2015-07-20";
      const firstEnd = DAILY.length > 0 ? addDaysIso(DAILY[0][0], -1) : today;
      const fetchTip = DAILY.length === 0;
      const chunks = [];
      let cEnd = firstEnd;
      while (cEnd >= earliestIso) {
        const cStart = addDaysIso(cEnd, -(MAX_CANDLES_PER_REQ - 1));
        const clampedStart = cStart < earliestIso ? earliestIso : cStart;
        chunks.push([clampedStart, cEnd]);
        if (clampedStart <= earliestIso) break;
        cEnd = addDaysIso(clampedStart, -1);
      }

      if (!chunks.length) {
        const bfOk = await backfillBitstampDaily(symId, controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return;
        if (bfOk) {
          dailyFullyLoaded = true;
          scheduleIdbSave("daily", symId, 300);
        }
        scheduleIdleHourlyPrefetch();
        return;
      }

      let emptyStreak = 0;
      let seenAny = DAILY.length > 0;
      let doneCount = 0;
      let stopFlag = false;

      const fetchOne = async (idx) => {
        const [cStart, cEndItem] = chunks[idx];
        const startedMs = Date.now();
        const isTip = idx === 0 && cEndItem >= addDaysIso(today, -2);
        const payload = await fetchCoinbaseCandles(symId, DAY_SEC, tsFromDateIso(cStart), tsFromDateIso(cEndItem), controller.signal, { isTip, forActiveTip: isTip });
        return { idx, startedMs, rows: parseDailyPayload(payload, today) };
      };

      // Fetch newest chunk first for immediate first paint.
      dailyProgress = `Loading ${activeSymbol.label} history (1/${chunks.length})\u2026`;
      scheduleDraw();
      const first = await fetchOne(0);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      doneCount = 1;
      if (first.rows.length > 0) {
        seenAny = true;
        upsertDailyCandles(first.rows, true, true);
      } else {
        emptyStreak++;
      }
      if (fetchTip) {
        lastDailyRestSyncMs = first.startedMs;
        if (first.rows.length > 0) recordCbPrevCloseFromRows(symId, first.rows, first.startedMs);
        lastSyncTime = formatLocalClock(new Date());
        refreshTitle(true);
        if (liveEnabled && isSpotSymbol() && !isReplayBusy()) ensureWsSubscribed();
      } else if (liveEnabled && activeSymbol.id === symId && !syncAbort && !isReplayBusy()) {
        syncFromRest(false);
      }

      // Fetch remaining older chunks concurrently in batches of FETCH_CONCURRENCY, committing in order.
      if (chunks.length > 1) {
        const results = new Map();
        let nextDispatch = 1;
        let nextCommit = 1;
        const commitReady = () => {
          while (results.has(nextCommit)) {
            const res = results.get(nextCommit);
            results.delete(nextCommit);
            nextCommit++;
            if (res.rows.length > 0) {
              seenAny = true;
              emptyStreak = 0;
              upsertDailyCandles(res.rows, false, false);
            } else {
              emptyStreak++;
              if (emptyStreak >= 2) { stopFlag = true; break; }
            }
          }
        };
        const worker = async (slot) => {
          if (slot > 0) await sleep(slot * 40);
          while (!stopFlag && !controller.signal.aborted && activeSymbol.id === symId) {
            const idx = nextDispatch++;
            if (idx >= chunks.length) break;
            const res = await fetchOne(idx);
            if (controller.signal.aborted || activeSymbol.id !== symId) return;
            results.set(idx, res);
            doneCount++;
            dailyProgress = `Loading ${activeSymbol.label} history (${Math.min(doneCount, chunks.length)}/${chunks.length})\u2026`;
            scheduleDraw();
            commitReady();
          }
        };
        await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, chunks.length - 1) }, (_, s) => worker(s)));
        commitReady();
      }

      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      if (!seenAny) {
        dailyError = `No daily candles available for ${activeSymbol.label} on Coinbase.`;
        dailyProgress = "";
        scheduleDraw();
        return;
      }
      flushBatchedRebuild();
      const bfOk = await backfillBitstampDaily(symId, controller.signal);
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyFullyLoaded = bfOk;
      dailyProgress = "";
      pendingZoomSpan = null;
      scheduleIdbSave("daily", symId, 300);
      scheduleDraw();
      if (typeof ensureAltVolumeForActive === "function") {
        ensureAltVolumeForActive(symId, false);
      }
      scheduleIdleHourlyPrefetch();
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${activeSymbol.label} daily candles \u2014 check network.`;
        if (liveEnabled && isSpotSymbol() && !isReplayBusy()) {
          setLiveStatus("offline", "Offline", `Unable to load ${activeSymbol.label} \u00b7 Click Retry or check network`);
        }
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  function parseHourlyPayload(payload, maxTs) {
    const out = [];
    for (const item of payload) {
      if (!Array.isArray(item) || item.length < 6) continue;
      const [ts, low, high, open, close, volume] = item;
      if (!Number.isInteger(ts) || ts % HOUR_SEC !== 0 || ts > maxTs) continue;
      const o = Number(open), h = Number(high), l = Number(low), c = Number(close), v = Number(volume);
      if (![o, h, l, c, v].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      out.push([ts, o, h, l, c, Math.max(0, v)]);
    }
    return out;
  }

  function cancelHourlyFetch() {
    if (hourlyAbort) {
      hourlyAbort.abort();
      hourlyAbort = null;
    }
    hourlyTargetStart = null;
    hourlyProgress = "";
  }

  async function ensureIndexHourly(targetStartTs, forceTip = false) {
    if (!isIndexSymbol() || !hasHourlyData()) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    await hydrateHourlyFromIdb(symId);
    if (!activeSymbol || activeSymbol.id !== symId) return false;

    const curHour = nowHourTs();
    const wantStart = Math.max(EARLIEST_TS, Math.floor(targetStartTs / HOUR_SEC) * HOUR_SEC);
    const needTip = forceTip || hourlyLatestTs === null || (curHour - hourlyLatestTs) >= HOUR_SEC;
    const needOlder = !hourlyExhausted && (hourlyEarliestTs === null || (wantStart < hourlyEarliestTs && hourlyEarliestTs > EARLIEST_TS));
    if (!needTip && !needOlder) return true;

    const wantBars = (hourlyEarliestTs !== null && wantStart < hourlyEarliestTs && HOURLY.length >= 4500) ? 10000 : 5000;
    if (hourlyAbort && hourlyTargetStart !== null && hourlyTargetStart <= wantStart && !needTip) {
      return true;
    }
    cancelHourlyFetch();

    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = wantStart;
    hourlyError = "";
    hourlyProgress = `Loading ${sym.label} ${timeframe} candles\u2026`;
    scheduleDraw();

    try {
      const startedMs = Date.now();
      const res = await fetchCryptoIndexApi(symId, "hourly", wantBars, controller.signal);
      if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
      const rows = res && Array.isArray(res.rows) ? res.rows : [];
      if (!rows.length && HOURLY.length === 0) {
        hourlyProgress = "";
        pendingZoomSpan = null;
        hourlyError = `Unable to load ${sym.label} hourly candles \u2014 check network.`;
        scheduleDraw();
        return false;
      }
      if (rows.length > 0) {
        const minTs = rows[0][0];
        const maxTs = rows[rows.length - 1][0];
        const prevMin = hourlyEarliestTs;
        hourlyEarliestTs = hourlyEarliestTs === null ? minTs : Math.min(hourlyEarliestTs, minTs);
        hourlyLatestTs = hourlyLatestTs === null ? maxTs : Math.max(hourlyLatestTs, maxTs);
        if (res.exhausted || (wantBars >= 10000 && prevMin !== null && minTs >= prevMin)) {
          hourlyExhausted = true;
          pendingZoomSpan = null;
        }
        lastHourlyRestSyncMs = startedMs;
        if (!lastSyncTime) lastSyncTime = formatLocalClock(new Date());
        upsertHourlyCandles(rows, true, true);
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      }
      hourlyProgress = "";
      scheduleDraw();
      return true;
    } catch (_) {
      if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      pendingZoomSpan = null;
      if (HOURLY.length === 0) {
        hourlyError = `Unable to load ${sym.label} hourly candles \u2014 check network.`;
      }
      scheduleDraw();
      return false;
    } finally {
      if (hourlyAbort === controller) {
        hourlyAbort = null;
        hourlyTargetStart = null;
      }
    }
  }

  async function ensureHourlyRange(targetStartTs) {
    if (!hasHourlyData()) return false;
    if (isIndexSymbol()) return ensureIndexHourly(targetStartTs);
    if (isHyperliquidSymbol()) return ensureHlHourly(targetStartTs);
    if (isCnbcSymbol()) return ensureCnbcHourly(targetStartTs);
    if (isQqSymbol()) return ensureQqHourly(targetStartTs);
    const symId = activeSymbol.id;
    await hydrateHourlyFromIdb(symId);
    if (!activeSymbol || activeSymbol.id !== symId) return false;

    const curHour = nowHourTs();
    const wantStart = Math.max(EARLIEST_TS, Math.floor(targetStartTs / HOUR_SEC) * HOUR_SEC);
    const needRecent = hourlyLatestTs !== null && (curHour - hourlyLatestTs) >= HOUR_SEC;
    let fetchStart = null;
    let fetchEnd = null;
    const minSpanSec = (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC;

    if (hourlyEarliestTs === null) {
      fetchStart = Math.max(EARLIEST_TS, Math.min(wantStart, curHour - minSpanSec));
      fetchEnd = curHour;
    } else if (!hourlyExhausted && wantStart < hourlyEarliestTs && hourlyEarliestTs > EARLIEST_TS) {
      fetchEnd = hourlyEarliestTs - HOUR_SEC;
      fetchStart = Math.max(EARLIEST_TS, Math.min(wantStart, fetchEnd - minSpanSec));
    }

    if (fetchStart === null && !needRecent) return true;
    const effTarget = fetchStart !== null ? fetchStart : hourlyLatestTs;
    if (hourlyAbort && hourlyTargetStart !== null && hourlyTargetStart <= effTarget && !needRecent) {
      return true;
    }
    cancelHourlyFetch();

    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = effTarget;
    hourlyError = "";

    try {
      if (needRecent && hourlyLatestTs !== null) {
        await syncHourlyRecent(symId, controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      }

      if (fetchStart !== null) {
        const chunks = [];
        let cEnd = fetchEnd;
        while (cEnd >= fetchStart) {
          const cStart = Math.max(fetchStart, cEnd - minSpanSec);
          chunks.push([cStart, cEnd]);
          cEnd = cStart - HOUR_SEC;
        }

        let emptyStreak = 0;
        let doneCount = 0;
        let stopFlag = false;
        const fetchOne = async (idx) => {
          const [cStart, cEndItem] = chunks[idx];
          const startedMs = Date.now();
          const isTip = idx === 0 && cEndItem >= curHour - 2 * HOUR_SEC;
          const payload = await fetchCoinbaseCandles(symId, HOUR_SEC, cStart, cEndItem, controller.signal, { isTip, forActiveTip: isTip });
          return { idx, cStart, cEndItem, startedMs, rows: parseHourlyPayload(payload, nowHourTs()) };
        };
        const applyCommitted = (res, immediate) => {
          hourlyEarliestTs = hourlyEarliestTs === null ? res.cStart : Math.min(hourlyEarliestTs, res.cStart);
          hourlyLatestTs = hourlyLatestTs === null ? res.cEndItem : Math.max(hourlyLatestTs, res.cEndItem);
          if (res.cEndItem >= curHour) {
            lastHourlyRestSyncMs = res.startedMs;
            if (!lastSyncTime) lastSyncTime = formatLocalClock(new Date());
          }
          upsertHourlyCandles(res.rows, immediate, immediate);
          if (isHourly(timeframe) && N > 0 && immediate) refreshTitle(true);
          if (res.rows.length === 0) {
            emptyStreak++;
            if (emptyStreak >= 2) {
              hourlyExhausted = true;
              pendingZoomSpan = null;
              stopFlag = true;
            }
          } else {
            emptyStreak = 0;
          }
        };

        // Fetch newest chunk first so recent candles render in 1 RTT.
        hourlyProgress = chunks.length > 1
          ? `Loading ${activeSymbol.label} hourly (1/${chunks.length})\u2026`
          : `Loading ${activeSymbol.label} ${timeframe} candles\u2026`;
        scheduleDraw();
        const first = await fetchOne(0);
        if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        doneCount = 1;
        applyCommitted(first, true);

        if (chunks.length > 1 && !stopFlag) {
          const results = new Map();
          let nextDispatch = 1;
          let nextCommit = 1;
          const commitReady = () => {
            while (results.has(nextCommit)) {
              const res = results.get(nextCommit);
              results.delete(nextCommit);
              nextCommit++;
              applyCommitted(res, false);
              if (stopFlag) break;
            }
          };
          const worker = async (slot) => {
            if (slot > 0) await sleep(slot * 40);
            while (!stopFlag && !controller.signal.aborted && activeSymbol.id === symId) {
              const idx = nextDispatch++;
              if (idx >= chunks.length) break;
              const res = await fetchOne(idx);
              if (controller.signal.aborted || activeSymbol.id !== symId) return;
              results.set(idx, res);
              doneCount++;
              hourlyProgress = `Loading ${activeSymbol.label} hourly (${Math.min(doneCount, chunks.length)}/${chunks.length})\u2026`;
              scheduleDraw();
              commitReady();
            }
          };
          await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, chunks.length - 1) }, (_, s) => worker(s)));
          commitReady();
        }
      }

      if (controller.signal.aborted || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      flushBatchedRebuild();
      scheduleIdbSave("hourly", symId, 300);
      scheduleDraw();
      return true;
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return false;
      hourlyProgress = "";
      pendingZoomSpan = null;
      hourlyError = `Unable to load ${activeSymbol.label} hourly candles \u2014 check network.`;
      scheduleDraw();
      return false;
    } finally {
      if (hourlyAbort === controller) {
        hourlyAbort = null;
        hourlyTargetStart = null;
      }
    }
  }

  function maybeBackfillHourlyLeft() {
    if (!hasHourlyData() || !isHourly(timeframe) || N === 0 || hourlyAbort || hourlyError || hourlyExhausted) return;
    if (hourlyEarliestTs !== null && hourlyEarliestTs <= hourlyEarliestBound()) return;
    const span = viewEnd - viewStart;
    if (viewStart > Math.max(12, span * 0.2)) return;
    const lookbackHours = Math.max(MAX_CANDLES_PER_REQ, TF_META[timeframe].hours * Math.max(60, Math.ceil(span * 0.5)));
    const baseTs = hourlyEarliestTs !== null ? hourlyEarliestTs : DATA[0][8];
    ensureHourlyRange(baseTs - lookbackHours * HOUR_SEC);
  }

  async function syncHourlyRecent(symId, signal) {
    if (hourlyLatestTs === null || activeSymbol.id !== symId) return;
    const curHour = nowHourTs();
    const startTs = Math.max(EARLIEST_TS, hourlyLatestTs - HOUR_SEC);
    if (startTs > curHour) return;
    const minSpanSec = (MAX_CANDLES_PER_REQ - 1) * HOUR_SEC;
    const collected = [];
    let cStart = startTs;
    let reqCount = 0;
    const startedMs = Date.now();
    while (cStart <= curHour) {
      if (!liveEnabled || activeSymbol.id !== symId || (signal && signal.aborted)) return;
      const cEnd = Math.min(curHour, cStart + minSpanSec);
      if (reqCount > 0) await sleep(HOURLY_CHUNK_DELAY_MS);
      const payload = await fetchCoinbaseCandles(symId, HOUR_SEC, cStart, cEnd, signal, { isTip: true, forActiveTip: true });
      reqCount++;
      collected.push(...parseHourlyPayload(payload, curHour));
      cStart = cEnd + HOUR_SEC;
    }
    if (!liveEnabled || activeSymbol.id !== symId || (signal && signal.aborted)) return;
    hourlyLatestTs = Math.max(hourlyLatestTs, curHour);
    lastHourlyRestSyncMs = startedMs;
    upsertHourlyCandles(collected);
  }

  async function syncFromRest(showSyncing = false) {
    if (!liveEnabled || !isSpotSymbol() || syncAbort) return false;
    if (isFngSymbol()) return syncFngQuote(showSyncing);
    if (isCnbcSymbol()) return syncCnbcQuote(showSyncing);
    if (isQqSymbol()) return syncQqQuote(showSyncing);
    const symId = activeSymbol.id;
    const symLabel = activeSymbol.label;
    const controller = new AbortController();
    syncAbort = controller;
    if (showSyncing) {
      const srcName = isCoinbasePreferred(false) ? "Coinbase" : (SPOT_SOURCE_LABEL[activeSpotSource] || "fallback");
      setLiveStatus("syncing", "Syncing", `Fetching latest ${symLabel} candles from ${srcName}...`);
    }
    const syncStartedMs = Date.now();
    try {
      await probeCoinbaseHealth(false);
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const today = utcTodayIso();
      if (DAILY.length > 0) {
        let cur = addDaysIso(DAILY[DAILY.length - 1][0], -1);
        if (cur > today) cur = addDaysIso(today, -1);

        const collected = [];
        let reqCount = 0;
        while (cur <= today) {
          if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
          const maxEnd = addDaysIso(cur, MAX_CANDLES_PER_REQ - 1);
          const chunkEnd = maxEnd < today ? maxEnd : today;
          if (reqCount > 0) await sleep(CHUNK_DELAY_MS);
          if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;

          const payload = await fetchCoinbaseCandles(
            symId,
            DAY_SEC,
            tsFromDateIso(cur),
            tsFromDateIso(chunkEnd),
            controller.signal,
            { isTip: true, forActiveTip: true }
          );
          reqCount++;
          collected.push(...parseDailyPayload(payload, today));
          cur = addDaysIso(chunkEnd, 1);
        }

        if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
        upsertDailyCandles(collected);
        lastDailyRestSyncMs = syncStartedMs;
        recordCbPrevCloseFromRows(symId, collected, syncStartedMs);
      }

      if (hourlyLatestTs !== null) {
        await syncHourlyRecent(symId, controller.signal);
      }
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;

      if (DAILY.length > 0 || hourlyLatestTs !== null) {
        lastSyncTime = formatLocalClock(new Date());
      }
      if (REAL_N > 0 || DAILY.length > 0) refreshActiveQuoteFromBars(true, { syncStartedMs });
      if (ws && ws.readyState === WebSocket.OPEN && wsSubscribedId === symId) {
        setSpotLiveStatus(activeWsProvider || activeSpotSource);
      } else if (showSyncing) {
        setLiveStatus("syncing", "Syncing", `REST synced ${lastSyncTime || "just now"} \u00b7 Connecting WebSocket...`);
      }
      scheduleIdleHourlyPrefetch();
      return true;
    } catch (_) {
      return false;
    } finally {
      if (syncAbort === controller) syncAbort = null;
    }
  }
