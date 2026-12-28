  function normalizeDividends(raw) {
    if (!Array.isArray(raw)) return [];
    const byDate = new Map();
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!Array.isArray(item) || item.length < 2) continue;
      const d = String(item[0] || "").slice(0, 10);
      const amt = Number(item[1]);
      const sf = item.length >= 3 ? Number(item[2]) : 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const validSf = Number.isFinite(sf) && sf > 0 && sf < 1;
      const validAmt = Number.isFinite(amt) && amt > 0;
      if (!validAmt && !validSf) continue;
      const prev = byDate.get(d);
      if (!prev) {
        byDate.set(d, [d, validAmt ? amt : 0, validSf ? sf : 0]);
      } else {
        if (validAmt) prev[1] += amt;
        if (validSf) prev[2] = prev[2] > 0 && prev[2] < 1 ? prev[2] * sf : sf;
      }
    }
    return Array.from(byDate.values()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  function dividendsEqual(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const sfA = a[i].length >= 3 ? Number(a[i][2]) || 0 : 0;
      const sfB = b[i].length >= 3 ? Number(b[i][2]) || 0 : 0;
      if (a[i][0] !== b[i][0] || Math.abs(a[i][1] - b[i][1]) > 1e-8 || Math.abs(sfA - sfB) > 1e-9) return false;
    }
    return true;
  }

  function hasMaturedPendingDiv(divs, cutoffDate) {
    if (!Array.isArray(divs) || !divs.length || !cutoffDate) return false;
    for (let i = divs.length - 1; i >= 0; i--) {
      const d = divs[i][0];
      if (d > cutoffDate) continue;
      const sf = divs[i].length >= 3 ? Number(divs[i][2]) || 0 : 0;
      if (sf === 0) return true;
      break;
    }
    return false;
  }

  function isDivRecordFresh(savedMs, savedDate, cacheVer, divs, source, cutoffDate) {
    if (cacheVer !== DIV_CACHE_VERSION) return false;
    if (!savedMs || (Date.now() - savedMs) >= DIV_CACHE_TTL_MS) return false;
    if (savedDate !== utcTodayIso()) return false;
    if (source === "eastmoney" && hasMaturedPendingDiv(divs, cutoffDate)) return false;
    return true;
  }

  let _divFxCache = { ms: 0, usdHkd: 7.8, cnyHkd: 1.08 };
  let _divFxPromise = null;
  async function getDivFxRates() {
    if (Date.now() - _divFxCache.ms < DIV_CACHE_TTL_MS) return _divFxCache;
    if (_divFxPromise) return _divFxPromise;
    _divFxPromise = (async () => {
      try {
        const resp = await fetch(`${CNBC_QUOTE_API}?symbols=HKD=|CNY=&output=json`, { cache: "no-store" });
        if (resp.ok) {
          const j = await resp.json();
          const list = j && j.FormattedQuoteResult && j.FormattedQuoteResult.FormattedQuote;
          const arr = Array.isArray(list) ? list : (list ? [list] : []);
          let usdHkd = _divFxCache.usdHkd;
          let usdCny = NaN;
          for (const q of arr) {
            const sym = String(q && q.symbol || "").toUpperCase();
            const px = parseCnbcNum(q && q.last);
            if (sym === "HKD=" && Number.isFinite(px) && px > 5 && px < 10) usdHkd = px;
            if (sym === "CNY=" && Number.isFinite(px) && px > 4 && px < 12) usdCny = px;
          }
          const cnyHkd = Number.isFinite(usdCny) && usdCny > 0 ? usdHkd / usdCny : _divFxCache.cnyHkd;
          _divFxCache = { ms: Date.now(), usdHkd, cnyHkd };
        }
      } catch (_) {
        _divFxCache.ms = Date.now() - (DIV_CACHE_TTL_MS - 30 * 60 * 1000);
      } finally {
        _divFxPromise = null;
      }
      return _divFxCache;
    })();
    return _divFxPromise;
  }

  async function convertDivCurrency(amt, fromCur, toCur) {
    if (!Number.isFinite(amt) || amt <= 0) return null;
    const f = String(fromCur || "").toUpperCase();
    const t = String(toCur || "").toUpperCase();
    if (!f || !t || f === t) return amt;
    const fx = await getDivFxRates();
    if (f === "USD" && t === "HKD") return amt * fx.usdHkd;
    if (f === "CNY" && t === "HKD") return amt * fx.cnyHkd;
    if (f === "RMB" && t === "HKD") return amt * fx.cnyHkd;
    if (f === "HKD" && (t === "CNY" || t === "RMB")) return amt / fx.cnyHkd;
    if (f === "USD" && (t === "CNY" || t === "RMB")) return amt * (fx.usdHkd / fx.cnyHkd);
    if (f === "HKD" && t === "USD") return amt / fx.usdHkd;
    return null;
  }

  async function fetchEmReport(reportName, columns, filterExpr, sortCol, signal = undefined) {
    const all = [];
    for (let page = 1; page <= 5; page++) {
      const params = new URLSearchParams({
        reportName,
        columns,
        filter: filterExpr,
        pageSize: "500",
        pageNumber: String(page),
        sortColumns: sortCol,
        sortTypes: "-1",
        source: "SECURITIES",
        client: "PC",
      });
      const resp = await fetchWithTimeout(`${EM_DATACENTER_API}?${params.toString()}`, { cache: "no-store", signal }, 20000);
      if (!resp.ok) throw new Error(`EM HTTP ${resp.status}`);
      const j = await resp.json();
      if (!j || typeof j !== "object") throw new Error("EM bad JSON");
      if (j.code === 9201 || !j.result || !Array.isArray(j.result.data)) return all;
      for (const row of j.result.data) all.push(row);
      const pages = Number(j.result.pages) || 1;
      if (page >= pages || j.result.data.length < 500) break;
    }
    return all;
  }

  function parseEmUsPlan(plan) {
    const s = String(plan || "").replace(/[\uff08(][^\uff09)]*(?:\u76f8\u5f53\u4e8e|\u6298\u5408)[^\uff09)]*[\uff09)]/g, "");
    if (!s) return null;
    const dm = s.match(/\u6bcf\s*(\d+(?:\.\d+)?)\s*[\u80a1\u4efd]/);
    const denom = dm && parseFloat(dm[1]) > 0 ? parseFloat(dm[1]) : 1;
    const re = /\u6d3e(?:\u606f|\u53d1\u73b0\u91d1|\u53d1)?\s*(\d+(?:\.\d+)?)\s*(\u7f8e\u5143|\u6e2f\u5143|\u6e2f\u5e01|\u4eba\u6c11\u5e01|\u6b27\u5143|\u82f1\u9551|\u65e5\u5143)?/g;
    let totalUsd = 0, m;
    while ((m = re.exec(s)) !== null) {
      const num = parseFloat(m[1]);
      if (!(num > 0)) continue;
      const cur = m[2] || "\u7f8e\u5143";
      if (cur === "\u7f8e\u5143") totalUsd += num;
      else if (cur === "\u6e2f\u5143" || cur === "\u6e2f\u5e01") totalUsd += num / (_divFxCache.usdHkd || 7.8);
      else if (cur === "\u4eba\u6c11\u5e01") totalUsd += (num * (_divFxCache.cnyHkd || 1.08)) / (_divFxCache.usdHkd || 7.8);
    }
    return totalUsd > 0 ? totalUsd / denom : null;
  }

  async function parseEmHkPlan(plan, targetCur) {
    const raw = String(plan || "");
    if (!raw || raw.includes("\u7279\u6b8a\u8bf4\u660e") || raw.includes("\u4e0d\u6d3e") || raw.includes("\u4e0d\u5206\u914d") || !raw.includes("\u6d3e")) return null;
    // Strip parenthetical currency equivalents so we don't double-count restated payouts
    const s = raw.replace(/[\uff08(][^\uff09)]*(?:\u76f8\u5f53\u4e8e|\u6298\u5408|\u7ea6\u5408)[^\uff09)]*[\uff09)]/g, "");
    const dm = s.match(/\u6bcf\s*(\d+(?:\.\d+)?)\s*[\u80a1\u4efd]/);
    const denom = dm && parseFloat(dm[1]) > 0 ? parseFloat(dm[1]) : 1;
    const sumMatches = (re) => {
      let tot = 0, m;
      while ((m = re.exec(s)) !== null) {
        const v = parseFloat(m[1] || m[2]);
        if (Number.isFinite(v) && v > 0) tot += v;
      }
      return tot;
    };
    const hkd = sumMatches(/(?:(?:\u6e2f\u5e01|\u6e2f\u5143)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:\u6e2f\u5e01|\u6e2f\u5143))/g);
    const cny = sumMatches(/(?:\u4eba\u6c11\u5e01\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*\u4eba\u6c11\u5e01)/g);
    const usd = sumMatches(/(?:\u7f8e\u5143\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*\u7f8e\u5143)/g);
    const tc = (targetCur || "HKD").toUpperCase();
    if (tc === "HKD") {
      if (hkd > 0) return hkd / denom;
      if (usd > 0) return convertDivCurrency(usd / denom, "USD", "HKD");
      if (cny > 0) return convertDivCurrency(cny / denom, "CNY", "HKD");
      return null;
    }
    if (tc === "CNY") {
      if (cny > 0) return cny / denom;
      if (hkd > 0) return convertDivCurrency(hkd / denom, "HKD", "CNY");
      if (usd > 0) return convertDivCurrency(usd / denom, "USD", "CNY");
      return null;
    }
    if (tc === "USD") {
      if (usd > 0) return usd / denom;
      if (hkd > 0) return convertDivCurrency(hkd / denom, "HKD", "USD");
      return null;
    }
    return null;
  }

  async function fetchEastmoneyRawDividends(sym, signal = undefined) {
    const byDate = new Map();
    const add = (dd, amt) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dd) || !Number.isFinite(amt) || amt <= 0) return;
      byDate.set(dd, (byDate.get(dd) || 0) + amt);
    };
    if (sym.market === "us") {
      const emCode = String(sym.ticker || "").replace(/\./g, "_").replace(/"/g, "");
      if (!emCode) return [];
      const rows = await fetchEmReport(
        "RPT_USF10_INFO_DIVIDEND",
        "EX_DIVIDEND_DATE,ASSIGN_TYPE,PLAN_EXPLAIN",
        `(SECURITY_CODE="${emCode}")`,
        "EX_DIVIDEND_DATE",
        signal
      );
      for (const r of rows) {
        const dd = String(r && r.EX_DIVIDEND_DATE || "").slice(0, 10);
        const at = String(r && r.ASSIGN_TYPE || "").toLowerCase();
        if (at && !at.includes("cash")) continue;
        const amt = parseEmUsPlan(r && r.PLAN_EXPLAIN);
        if (amt !== null) add(dd, amt);
      }
    } else if (sym.market === "hk") {
      const code5 = String(sym.code || "").replace(/\D/g, "").padStart(5, "0");
      if (!code5 || code5 === "00000") return [];
      const cur = sym.currency || "HKD";
      const likelyEtf = /^(028|030|031|034|090|091|098|082|083)/.test(code5) || Boolean(sym.etf);
      const parseHkStockRows = async (rows) => {
        for (const r of rows) {
          if (String(r && r.IS_DIVIDEND || "") === "0") continue;
          const prog = String(r && r.ASSIGN_PROGRESS || "");
          if (prog.includes("\u4e0d\u5206\u914d") || prog.includes("\u53d6\u6d88") || prog.includes("\u672a\u901a\u8fc7") || prog.includes("\u5426\u51b3")) continue;
          const dd = String(r && r.EX_DIVIDEND_DATE || "").slice(0, 10);
          const amt = await parseEmHkPlan(r && r.PLAN_EXPLAIN, cur);
          if (amt !== null) add(dd, amt);
        }
      };
      const parseHkFundRows = async (rows) => {
        for (const r of rows) {
          const dd = String(r && r.EXCHANGE_EXDIVIDEND_DATE || "").slice(0, 10);
          const val = Number(r && r.DIVIDEND);
          if (!(val > 0)) continue;
          const amt = await convertDivCurrency(val, r && r.CURRENCY || cur, cur);
          if (amt !== null) add(dd, amt);
        }
      };
      if (likelyEtf) {
        const fRows = await fetchEmReport("RPT_HKF10_FUND_DIVIDEND", "EXCHANGE_EXDIVIDEND_DATE,DIVIDEND,CURRENCY", `(SECURITY_CODE="${code5}")`, "EXCHANGE_EXDIVIDEND_DATE", signal);
        if (fRows.length) await parseHkFundRows(fRows);
        else {
          const sRows = await fetchEmReport("RPT_HKF10_INFO_DIVIDEND", "EX_DIVIDEND_DATE,PLAN_EXPLAIN,ASSIGN_PROGRESS,IS_DIVIDEND", `(SECURITY_CODE="${code5}")`, "EX_DIVIDEND_DATE", signal);
          await parseHkStockRows(sRows);
        }
      } else {
        const sRows = await fetchEmReport("RPT_HKF10_INFO_DIVIDEND", "EX_DIVIDEND_DATE,PLAN_EXPLAIN,ASSIGN_PROGRESS,IS_DIVIDEND", `(SECURITY_CODE="${code5}")`, "EX_DIVIDEND_DATE", signal);
        if (sRows.length) await parseHkStockRows(sRows);
        else {
          const fRows = await fetchEmReport("RPT_HKF10_FUND_DIVIDEND", "EXCHANGE_EXDIVIDEND_DATE,DIVIDEND,CURRENCY", `(SECURITY_CODE="${code5}")`, "EXCHANGE_EXDIVIDEND_DATE", signal);
          await parseHkFundRows(fRows);
        }
      }
    }
    return Array.from(byDate.entries()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  async function fetchDirectDividends(sym, st, force = false, signal = undefined) {
    const rawRows = await fetchEastmoneyRawDividends(sym, signal);
    const rawSig = rawRows.length
      ? `${rawRows.length}|${rawRows.map((r) => `${r[0]}:${r[1].toFixed(6)}`).join(",")}`
      : "0";
    const cutoff = st.daily.length ? st.daily[st.daily.length - 1][0] : utcTodayIso();
    if (
      !force &&
      st.divSource === "eastmoney" &&
      st.divCacheVer === DIV_CACHE_VERSION &&
      st.divRawSig === rawSig &&
      Array.isArray(st.dividends) &&
      !hasMaturedPendingDiv(st.dividends, cutoff)
    ) {
      return { dividends: st.dividends, rawSig, source: "eastmoney", currency: sym.currency || "", tz: exchangeTzFor(sym), unchanged: true };
    }
    if (!rawRows.length) {
      return { dividends: [], rawSig: "0", source: "eastmoney", currency: sym.currency || "", tz: exchangeTzFor(sym) };
    }

    // Reuse already-solved historical stepFactors when only newer dividends were appended.
    const reuse = new Map();
    if (!force && st.divSource === "eastmoney" && st.divCacheVer === DIV_CACHE_VERSION && Array.isArray(st.dividends)) {
      const prevMap = new Map();
      for (const e of st.dividends) {
        if (e.length >= 3 && e[2] > 0 && e[2] < 1) prevMap.set(e[0], e);
      }
      // Only reuse entries strictly before the first unsolved/new dividend date.
      for (const [dd] of rawRows) {
        const hit = prevMap.get(dd);
        if (hit && dd <= cutoff) reuse.set(dd, hit);
        else break;
      }
    }

    const toSolve = rawRows.filter(([dd]) => !reuse.has(dd));
    const solved = new Map();
    const pending = [];
    const maxNeededDate = addDaysIso(utcTodayIso(), 2);
    if (toSolve.length) {
      const earliestNeeded = toSolve[0][0];
      if (earliestNeeded <= maxNeededDate) {
        const rawStart = addDaysIso(earliestNeeded, -14).replace(/-/g, "") + "000000";
        const startStr = rawStart < CNBC_DAILY_EARLIEST ? CNBC_DAILY_EARLIEST : rawStart;
        const endStr = maxNeededDate.replace(/-/g, "") + "000000";
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endStr, "EST5EDT", signal, "unadjusted");
        const rawDates = [];
        const rawCloses = [];
        let lastD = "";
        for (const b of bars) {
          const tt = String(b && b.tradeTime || "");
          if (tt.length < 8) continue;
          const ds = `${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`;
          const c = parseCnbcNum(b.close);
          if (!Number.isFinite(c) || c <= 0) continue;
          if (ds === lastD) {
            rawCloses[rawCloses.length - 1] = c;
          } else {
            rawDates.push(ds);
            rawCloses.push(c);
            lastD = ds;
          }
        }
        const rawLast = rawDates.length ? rawDates[rawDates.length - 1] : "";
        const adjByDate = new Map();
        for (let i = 0; i < st.daily.length; i++) adjByDate.set(st.daily[i][0], st.daily[i][4]);
        const groupByIdx = new Map();
        for (const [dd, rawAmt] of toSolve) {
          if (!rawLast || dd > rawLast) {
            pending.push([dd, Number(rawAmt.toFixed(8)), 0]);
            continue;
          }
          let lo = 0, hi = rawDates.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (rawDates[mid] < dd) lo = mid + 1;
            else hi = mid;
          }
          const idx = lo - 1;
          if (idx < 0) continue;
          let grp = groupByIdx.get(idx);
          if (!grp) { grp = { sum: 0, lastDd: dd, rawPrevC: rawCloses[idx], prevDate: rawDates[idx] }; groupByIdx.set(idx, grp); }
          grp.sum += rawAmt;
          if (dd > grp.lastDd) grp.lastDd = dd;
        }
        for (const grp of groupByIdx.values()) {
          const sf = grp.rawPrevC > grp.sum ? (grp.rawPrevC - grp.sum) / grp.rawPrevC : 0;
          const adjC = adjByDate.get(grp.prevDate);
          const dispAmt = (adjC > 0 && grp.rawPrevC > 0) ? grp.sum * (adjC / grp.rawPrevC) : grp.sum;
          solved.set(grp.lastDd, [grp.lastDd, Number(dispAmt.toFixed(8)), sf > 0 && sf < 1 ? Number(sf.toPrecision(12)) : 0]);
        }
      } else {
        for (const [dd, rawAmt] of toSolve) pending.push([dd, Number(rawAmt.toFixed(8)), 0]);
      }
    }

    const combined = Array.from(reuse.values()).concat(Array.from(solved.values()), pending);
    combined.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return { dividends: combined, rawSig, source: "eastmoney", currency: sym.currency || "", tz: exchangeTzFor(sym) };
  }

  function ensureDividends(symId, force = false) {
    const sym = (activeSymbol && activeSymbol.id === symId) ? activeSymbol : SYMBOL_BY_ID.get(symId);
    if (!sym || !needsDivAdjust(sym)) return Promise.resolve(false);
    const st = getOrCreateSymbolState(sym);
    const cutoff = st.daily.length ? st.daily[st.daily.length - 1][0] : utcTodayIso();
    if (!force && st.divStatus === "ready" && isDivRecordFresh(st.divSavedMs, st.divSavedDate, st.divCacheVer, st.dividends, st.divSource, cutoff)) {
      return Promise.resolve(true);
    }
    if (st.divPromise) return st.divPromise;
    st.divStatus = "loading";
    if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();

    st.divPromise = (async () => {
      try {
        if (!force && st.dividends === null) {
          const rec = await idbGetDivRecord(symId);
          if (rec && Array.isArray(rec.dividends)) {
            const norm = normalizeDividends(rec.dividends);
            const changed = !dividendsEqual(st.dividends, norm);
            st.dividends = norm;
            st.divCurrency = typeof rec.currency === "string" ? rec.currency : (sym.currency || "");
            st.divTz = typeof rec.tz === "string" ? rec.tz : exchangeTzFor(sym);
            st.divSavedMs = Number(rec.savedMs) || 0;
            st.divSavedDate = typeof rec.savedDate === "string" ? rec.savedDate : "";
            st.divRawSig = typeof rec.rawSig === "string" ? rec.rawSig : "";
            st.divSource = typeof rec.source === "string" ? rec.source : "";
            st.divCacheVer = Number(rec.v) || 1;
            if (changed) {
              st.divVer++;
              st.divTable = null;
              if (activeSymbol && activeSymbol.id === symId && adjDiv && (DAILY.length || HOURLY.length)) {
                rebuildTimeframe();
              }
            }
            if (isDivRecordFresh(st.divSavedMs, st.divSavedDate, st.divCacheVer, st.dividends, st.divSource, cutoff)) {
              st.divStatus = "ready";
              if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();
              return true;
            }
          }
        }

        let res = null;
        try {
          res = await fetchDirectDividends(sym, st, force);
        } catch (emErr) {
          if (serverSyncEnabled) {
            const ySym = yahooSymbolFor(sym);
            if (ySym) {
              const resp = await fetch(`/api/dividends?symbol=${encodeURIComponent(ySym)}`, { cache: "no-store" });
              if (!resp.ok) throw emErr;
              const payload = await resp.json();
              res = {
                dividends: normalizeDividends(payload && payload.dividends),
                rawSig: "",
                source: "yahoo",
                currency: (payload && typeof payload.currency === "string" && payload.currency) || sym.currency || "",
                tz: (payload && typeof payload.exchangeTimezoneName === "string" && payload.exchangeTimezoneName) || exchangeTzFor(sym),
              };
            } else throw emErr;
          } else throw emErr;
        }

        const norm = res.unchanged ? st.dividends : normalizeDividends(res.dividends);
        const cur = res.currency || sym.currency || "";
        const tz = res.tz || exchangeTzFor(sym);
        const changed = !res.unchanged && (!dividendsEqual(st.dividends, norm) || st.divTz !== tz);
        const today = utcTodayIso();
        st.dividends = norm;
        st.divCurrency = cur;
        st.divTz = tz;
        st.divSavedMs = Date.now();
        st.divSavedDate = today;
        st.divRawSig = res.rawSig || "";
        st.divSource = res.source || "eastmoney";
        st.divCacheVer = DIV_CACHE_VERSION;
        st.divStatus = "ready";
        idbPutDivRecord({
          id: symId,
          v: DIV_CACHE_VERSION,
          dividends: norm,
          currency: cur,
          tz,
          rawSig: st.divRawSig,
          source: st.divSource,
          savedMs: st.divSavedMs,
          savedDate: today,
        });
        if (changed) {
          st.divVer++;
          st.divTable = null;
          if (activeSymbol && activeSymbol.id === symId && adjDiv && (DAILY.length || HOURLY.length)) {
            rebuildTimeframe();
          }
          if (adjDiv && typeof scheduleSymbolIndicatorSave === "function") {
            if (st.daily && st.daily.length) {
              scheduleSymbolIndicatorSave(symId, "daily", {
                id: symId,
                rows: st.daily,
                altFixes: st.dailyAltFixes && st.dailyAltFixes.size ? Array.from(st.dailyAltFixes.entries()) : undefined,
              });
            }
            if (st.hourly && st.hourly.length) {
              scheduleSymbolIndicatorSave(symId, "hourly", { id: symId, rows: st.hourly });
            }
          }
        }
        if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();
        return true;
      } catch (_) {
        st.divStatus = st.dividends !== null ? "ready" : "error";
        if (activeSymbol && activeSymbol.id === symId) syncAdjBtn();
        return false;
      } finally {
        st.divPromise = null;
      }
    })();
    return st.divPromise;
  }

  // Non-LRU-thrashing dividend fetcher/cache helper for Market Data Sync & Signal Screener.
  // Returns { dividends, tz, fromCache, changed } (or null if symbol does not use dividend adjustment).
  const divCachedInFlight = new Map();
  async function ensureDividendRecordCached(sym, opts = null) {
    if (!adjDiv || !sym || !needsDivAdjust(sym)) return null;
    const cfg = opts && typeof opts === "object" ? opts : {};
    const force = Boolean(cfg.force);
    const cacheOnly = Boolean(cfg.cacheOnly);
    const signal = cfg.signal;
    const dailyRows = Array.isArray(cfg.dailyRows) ? cfg.dailyRows : [];
    const cutoff = dailyRows.length ? dailyRows[dailyRows.length - 1][0] : utcTodayIso();

    // 1. Check in-memory symbolCache without allocating/evicting LRU entries
    const memSt = (activeSymbol && sym.id === activeSymbol.id) ? activeState : symbolCache.get(sym.id);
    if (!force && memSt && Array.isArray(memSt.dividends)) {
      if (cacheOnly || (memSt.divStatus === "ready" && isDivRecordFresh(memSt.divSavedMs, memSt.divSavedDate, memSt.divCacheVer, memSt.dividends, memSt.divSource, cutoff))) {
        return { dividends: memSt.dividends, tz: memSt.divTz || exchangeTzFor(sym), fromCache: true, changed: false };
      }
    }

    // 2. Check persistent tv_dividends_v1 IndexedDB store
    let prevRec = null;
    try { prevRec = await idbGetDivRecord(sym.id); } catch (_) {}
    if (prevRec && Array.isArray(prevRec.dividends)) {
      const normPrev = normalizeDividends(prevRec.dividends);
      const prevTz = typeof prevRec.tz === "string" && prevRec.tz ? prevRec.tz : exchangeTzFor(sym);
      const fresh = isDivRecordFresh(Number(prevRec.savedMs) || 0, String(prevRec.savedDate || ""), Number(prevRec.v) || 1, normPrev, String(prevRec.source || ""), cutoff);
      if (cacheOnly || (!force && fresh)) {
        return { dividends: normPrev, tz: prevTz, fromCache: true, changed: false };
      }
    }
    if (cacheOnly || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      return null;
    }

    // 3. Deduplicate concurrent fetches for the same symbol
    if (!force && divCachedInFlight.has(sym.id)) {
      return divCachedInFlight.get(sym.id);
    }

    const task = (async () => {
      const prevDivs = prevRec && Array.isArray(prevRec.dividends) ? normalizeDividends(prevRec.dividends) : null;
      const tempSt = {
        daily: dailyRows.length ? dailyRows : (memSt && Array.isArray(memSt.daily) ? memSt.daily : []),
        dividends: prevDivs,
        divSource: prevRec ? String(prevRec.source || "") : "",
        divCacheVer: prevRec ? (Number(prevRec.v) || 1) : 0,
        divRawSig: prevRec ? String(prevRec.rawSig || "") : "",
      };
      let res = null;
      try {
        res = await fetchDirectDividends(sym, tempSt, force, signal);
      } catch (emErr) {
        if (signal && signal.aborted) throw emErr;
        if (serverSyncEnabled) {
          const ySym = yahooSymbolFor(sym);
          if (ySym) {
            const resp = await fetchWithTimeout(`/api/dividends?symbol=${encodeURIComponent(ySym)}`, { cache: "no-store", signal }, 20000);
            if (resp.ok) {
              const payload = await resp.json();
              res = {
                dividends: normalizeDividends(payload && payload.dividends),
                rawSig: "",
                source: "yahoo",
                currency: (payload && typeof payload.currency === "string" && payload.currency) || sym.currency || "",
                tz: (payload && typeof payload.exchangeTimezoneName === "string" && payload.exchangeTimezoneName) || exchangeTzFor(sym),
              };
            }
          }
        }
      }
      if (!res) {
        return prevDivs
          ? { dividends: prevDivs, tz: (prevRec && prevRec.tz) || exchangeTzFor(sym), fromCache: true, changed: false }
          : null;
      }

      const norm = res.unchanged ? (prevDivs || []) : normalizeDividends(res.dividends);
      const cur = res.currency || sym.currency || "";
      const tz = res.tz || exchangeTzFor(sym);
      const changed = !prevDivs || (!res.unchanged && !dividendsEqual(prevDivs, norm));
      const today = utcTodayIso();
      const nowMs = Date.now();
      await idbPutDivRecord({
        id: sym.id,
        v: DIV_CACHE_VERSION,
        dividends: norm,
        currency: cur,
        tz,
        rawSig: res.rawSig || "",
        source: res.source || "eastmoney",
        savedMs: nowMs,
        savedDate: today,
      });

      // Keep existing in-memory state consistent if the symbol is already loaded on chart / cache
      const liveSt = (activeSymbol && sym.id === activeSymbol.id) ? activeState : symbolCache.get(sym.id);
      if (liveSt) {
        const memChanged = !dividendsEqual(liveSt.dividends, norm) || liveSt.divTz !== tz;
        liveSt.dividends = norm;
        liveSt.divCurrency = cur;
        liveSt.divTz = tz;
        liveSt.divSavedMs = nowMs;
        liveSt.divSavedDate = today;
        liveSt.divRawSig = res.rawSig || "";
        liveSt.divSource = res.source || "eastmoney";
        liveSt.divCacheVer = DIV_CACHE_VERSION;
        liveSt.divStatus = "ready";
        if (memChanged) {
          liveSt.divVer++;
          liveSt.divTable = null;
          if (activeSymbol && activeSymbol.id === sym.id && adjDiv && (DAILY.length || HOURLY.length)) {
            rebuildTimeframe();
          }
        }
        if (activeSymbol && activeSymbol.id === sym.id) syncAdjBtn();
      }
      return { dividends: norm, tz, fromCache: false, changed };
    })();

    divCachedInFlight.set(sym.id, task);
    try {
      return await task;
    } finally {
      if (divCachedInFlight.get(sym.id) === task) divCachedInFlight.delete(sym.id);
    }
  }
  window.__mtgEnsureDivCached = ensureDividendRecordCached;

  let divBgInFlight = false;
  let divLastSweepDate = "";
  let divBgTimer = null;
  async function runDailyDividendRefresh(getWatchlistIds) {
    if (IS_EMBED || !adjDiv || divBgInFlight) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    divBgInFlight = true;
    try {
      const today = utcTodayIso();
      const now = Date.now();
      const metaList = await idbListDivMeta();
      const metaById = new Map();
      for (const m of metaList) metaById.set(m.id, m);
      const isFreshMeta = (id) => {
        const st = symbolCache.get(id);
        if (st && st.divStatus === "ready" && st.divCacheVer === DIV_CACHE_VERSION && st.divSavedDate === today && (now - st.divSavedMs) < DIV_CACHE_TTL_MS) return true;
        const m = metaById.get(id);
        return Boolean(m && m.v === DIV_CACHE_VERSION && m.savedDate === today && (now - m.savedMs) < DIV_CACHE_TTL_MS);
      };

      const seen = new Set();
      const queue = [];
      const enqueue = (rawId) => {
        if (!rawId || seen.has(rawId)) return;
        const sym = SYMBOL_BY_ID.get(rawId) || resolveInitialSymbol(rawId);
        if (!sym || seen.has(sym.id) || !needsDivAdjust(sym)) return;
        seen.add(rawId);
        seen.add(sym.id);
        if (!isFreshMeta(sym.id)) queue.push(sym.id);
      };

      if (activeSymbol) enqueue(activeSymbol.id);
      const wlIds = typeof getWatchlistIds === "function" ? getWatchlistIds() : [];
      for (const id of wlIds) enqueue(id);
      const staleCached = metaList
        .filter((m) => !seen.has(m.id) && !(m.v === DIV_CACHE_VERSION && m.savedDate === today && (now - m.savedMs) < DIV_CACHE_TTL_MS))
        .sort((a, b) => a.savedMs - b.savedMs);
      let extra = 0;
      for (const m of staleCached) {
        if (extra >= DIV_BG_EXTRA_CAP) break;
        const before = queue.length;
        enqueue(m.id);
        if (queue.length > before) extra++;
      }

      if (queue.length) {
        let idx = 0;
        const worker = async () => {
          while (idx < queue.length) {
            if (!adjDiv) return;
            const symId = queue[idx++];
            try { await ensureDividends(symId, false); } catch (_) {}
            if (idx < queue.length) await sleep(200);
          }
        };
        const workers = [];
        for (let w = 0; w < Math.min(DIV_BG_CONCURRENCY, queue.length); w++) workers.push(worker());
        await Promise.all(workers);
      }
      divLastSweepDate = today;
    } catch (_) {
    } finally {
      divBgInFlight = false;
    }
  }
