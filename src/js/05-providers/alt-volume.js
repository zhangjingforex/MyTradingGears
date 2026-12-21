  // --- Alternative Volume Data Source Fallback ---
  // When a symbol's primary source returns OHLC without volume (all v <= 0 or missing recent volume),
  // transparently enrich ONLY bar volume (row[5]) from alternative CORS-enabled sources
  // (Tencent Finance <-> CNBC <-> Alt Crypto Exchanges, plus optional local-server Yahoo proxy).
  // OHLC prices from the primary source are never modified. If no source has volume, volume stays hidden.

  const ALT_VOL_CNBC_TO_QQ = {
    ".SPX":    { qqSym: "us.INX",   volMult: 1, unit: "sh",  quoteLive: true },
    ".NDX":    { qqSym: "usNDX",    volMult: 1, unit: "sh",  quoteLive: true },
    ".IXIC":   { qqSym: "us.IXIC",  volMult: 1, unit: "sh",  quoteLive: true },
    ".DJI":    { qqSym: "us.DJI",   volMult: 1, unit: "sh",  quoteLive: true },
    ".HSI":    { qqSym: "hkHSI",    volMult: 1, unit: "HKD", quoteLive: false },
    ".HSTECH": { qqSym: "hkHSTECH", volMult: 1, unit: "HKD", quoteLive: false },
    ".HSCE":   { qqSym: "hkHSCEI",  volMult: 1, unit: "HKD", quoteLive: false },
    ".HSCC":   { qqSym: "hkHSCCI",  volMult: 1, unit: "HKD", quoteLive: false },
  };

  const ALT_VOL_QQ_TO_CNBC = {
    "SH:000001.IDX": { cnbcSym: ".SSEC",   unit: "sh" },
    "SH:000300.IDX": { cnbcSym: ".CSI300", unit: "sh" },
    "SZ:399001.IDX": { cnbcSym: ".SZI",    unit: "sh" },
    "SH:000016.IDX": { cnbcSym: ".SSE50",  unit: "sh" },
  };

  const ALT_VOL_YAHOO_IDX = {
    ".SPX":          "^GSPC",
    ".RUT":          "^RUT",
    ".SOX":          "^SOX",
    ".NDX":          "^NDX",
    ".IXIC":         "^IXIC",
    ".DJI":          "^DJI",
    ".HSI":          "^HSI",
    ".N225":         "^N225",
    ".KS11":         "^KS11",
    ".KQ11":         "^KQ11",
    ".GDAXI":        "^GDAXI",
    ".MDAXI":        "^MDAXI",
    ".SDAXI":        "^SDAXI",
    ".TECDAX":       "^TECDAX",
    "SH:000001.IDX": "000001.SS",
    "SH:000300.IDX": "000300.SS",
    "SZ:399001.IDX": "399001.SZ",
    "SZ:399006.IDX": "399006.SZ",
  };

  let altVolAbort = null;

  function cancelAltVolFetch() {
    if (altVolAbort) {
      altVolAbort.abort();
      altVolAbort = null;
    }
  }

  function altVolYahooSymFor(sym) {
    if (!sym) return "";
    if (ALT_VOL_YAHOO_IDX[sym.id]) return ALT_VOL_YAHOO_IDX[sym.id];
    const ys = yahooSymbolFor(sym);
    if (ys) return ys;
    if (sym.kind === "fut" && Array.isArray(sym.aliases)) {
      const fAlias = sym.aliases.find((a) => /^[A-Z0-9]+=F$/i.test(a));
      if (fAlias) return fAlias.toUpperCase();
    }
    return "";
  }

  function getAltVolumeCandidates(sym) {
    if (!sym) return [];
    // Skip non-volume instrument categories (spot FX, sentiment, dominance %, market-cap indices, VIX/DXY)
    if (sym.kind === "fx" || sym.kind === "fng" || sym.kind === "pct" || sym.kind === "mcap") return [];
    if (sym.id === ".VIX" || sym.id === ".DXY") return [];
    const out = [];
    if (sym.provider === "cnbc") {
      const mapped = ALT_VOL_CNBC_TO_QQ[sym.id];
      if (mapped) {
        out.push({ kind: "qq", label: "Tencent", ...mapped });
      } else if (sym.kind === "stock" && sym.market === "us" && sym.ticker) {
        out.push({ kind: "qq", label: "Tencent", qqSym: `us${sym.ticker.replace(/\./g, "-")}`, volMult: 1, unit: "sh", quoteLive: true });
      } else if (sym.kind === "stock" && sym.market === "hk" && sym.code) {
        out.push({ kind: "qq", label: "Tencent", qqSym: `hk${String(sym.code).padStart(5, "0")}`, volMult: 1, unit: "sh", quoteLive: true });
      }
    } else if (sym.provider === "qq") {
      const mapped = ALT_VOL_QQ_TO_CNBC[sym.id];
      if (mapped) {
        out.push({ kind: "cnbc", label: "CNBC", ...mapped });
      } else if (sym.kind === "stock" && sym.market === "cn" && sym.code) {
        out.push({ kind: "cnbc", label: "CNBC", cnbcSym: `${sym.code}-CN`, unit: "sh" });
      }
    } else if (sym.provider === "coinbase") {
      out.push({ kind: "alt_crypto", label: "Alt Crypto", unit: sym.volUnit || sym.base || "" });
    }
    if (serverSyncEnabled) {
      const ySym = altVolYahooSymFor(sym);
      if (ySym) {
        out.push({
          kind: "server_yahoo",
          label: "Yahoo",
          yahooSym: ySym,
          unit: sym.kind === "fut" ? "ct" : "sh",
        });
      }
    }
    return out;
  }

  function countPositiveVol(rows) {
    let cnt = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i][5] > 0) cnt++;
    }
    return cnt;
  }

  function mergeAltVolumesIntoRows(rows, volByKey, replaceExisting = false) {
    if (!rows.length || !volByKey || volByKey.size === 0) return 0;
    let updated = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const v = volByKey.get(r[0]);
      if (!Number.isFinite(v) || v <= 0) continue;
      if (replaceExisting ? r[5] !== v : !(r[5] > 0)) {
        r[5] = v;
        updated++;
      }
    }
    return updated;
  }

  function scrubSparseCorruptPrimaryVol(rows, coveredDates, altMedian) {
    // When replacing a broken/sparse primary volume feed (e.g. CNBC .SPX reporting occasional 1000x
    // spikes alongside 88% zero days), clear any uncovered legacy spike > 25x the alt-source median
    // so mixed-unit stragglers never distort the volume Y-axis.
    if (!rows.length || !(altMedian > 0)) return 0;
    let scrubbed = 0;
    const hiCap = altMedian * 25;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!coveredDates.has(r[0]) && r[5] > hiCap) {
        r[5] = 0;
        scrubbed++;
      }
    }
    return scrubbed;
  }

  function commitAltVolumeUpdate(symId, st, isHr, srcLabel, unit, liveQq) {
    if (srcLabel) st.altVolSource = srcLabel;
    if (unit && (!activeSymbol || !activeSymbol.volUnit || unit === "HKD")) {
      st.altVolUnit = unit;
    }
    if (liveQq) st.altVolLiveQq = liveQq;
    if (activeSymbol && activeSymbol.id === symId) {
      bumpGranularityVer(isHr, false);
      rebuildTimeframe();
      recomputeVolMa();
      scheduleIdbSave(isHr ? "hourly" : "daily", symId, 300);
      scheduleDraw();
    } else {
      if (isHr) st.hourlyVer++;
      else st.dailyVer++;
      st.tfCache.clear();
      scheduleIdbSave(isHr ? "hourly" : "daily", symId, 300);
    }
  }

  async function ensureAltVolumeForActive(symId, isHr = false) {
    if (!activeSymbol || activeSymbol.id !== symId) return false;
    const sym = activeSymbol;
    const st = activeState;
    const rows = isHr ? HOURLY : DAILY;
    if (!st || !rows.length) return false;

    const cands = getAltVolumeCandidates(sym);
    if (!cands.length) return false;

    // Inspect recent 1-year window (up to 250 bars): if >= 50% of recent bars have zero volume,
    // primary volume is missing or broken (e.g. CNBC .SPX has 88% zeros + sparse 1000x glitches).
    const recentWin = Math.min(rows.length, 250);
    let recentPosCnt = 0;
    for (let i = rows.length - recentWin; i < rows.length; i++) {
      if (rows[i][5] > 0) recentPosCnt++;
    }
    const tailCheck = Math.min(rows.length, 5);
    let tailMissing = 0;
    for (let i = rows.length - tailCheck; i < rows.length; i++) {
      if (!(rows[i][5] > 0)) tailMissing++;
    }

    const needFull = recentWin > 0 && (recentPosCnt / recentWin) < 0.5;
    const replacePrimaryVol = needFull;
    const nowMs = Date.now();
    const needTipOnly = !needFull && tailMissing > 0 && (nowMs - (st.altVolTipTriedMs || 0) > 60000);
    if (!needFull && !needTipOnly) return false;
    if (needFull && st.altVolFullTried) return false;
    if (isHr && sym.provider !== "coinbase") return false; // QQ/CNBC/Yahoo alt sources are daily-only

    cancelAltVolFetch();
    const controller = new AbortController();
    altVolAbort = controller;
    if (needFull) st.altVolFullTried = true;
    else st.altVolTipTriedMs = nowMs;

    try {
      for (const cand of cands) {
        if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;

        if (cand.kind === "qq" && !isHr) {
          const volMap = new Map();
          const firstRows = await fetchQqDailyChunk(cand.qqSym, "", cand.volMult, controller.signal);
          if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
          for (const r of firstRows) {
            if (r[5] > 0) volMap.set(r[0], r[5]);
          }
          // Also check live quote for today's in-progress volume if missing
          if (cand.quoteLive && rows.length > 0) {
            const lastDate = rows[rows.length - 1][0];
            if (!volMap.has(lastDate) && (replacePrimaryVol || !(rows[rows.length - 1][5] > 0))) {
              try {
                const qr = await fetch(`${QQ_QUOTE_API}${encodeURIComponent(cand.qqSym)}`, { signal: controller.signal, cache: "no-store" });
                if (qr.ok) {
                  const qm = parseQqQuoteMap(await qr.text());
                  const qp = qm.get(cand.qqSym.toLowerCase());
                  if (qp && Number.isFinite(qp.vol) && qp.vol > 0 && qp.rawDate === lastDate) {
                    volMap.set(lastDate, qp.vol * cand.volMult);
                  }
                }
              } catch (_) {}
            }
          }
          if (volMap.size === 0) continue;

          const coveredDates = new Set(volMap.keys());
          const sampleVals = Array.from(volMap.values());
          const altMed = sampleVals.length ? medianOfNums(sampleVals) : 0;
          let firstAdded = mergeAltVolumesIntoRows(rows, volMap, replacePrimaryVol);
          if (replacePrimaryVol) firstAdded += scrubSparseCorruptPrimaryVol(rows, coveredDates, altMed);
          const liveQq = cand.quoteLive ? { qqSym: cand.qqSym, volMult: cand.volMult } : null;
          if (firstAdded > 0) {
            commitAltVolumeUpdate(symId, st, false, cand.label, cand.unit, liveQq);
          } else if (liveQq) {
            st.altVolLiveQq = liveQq;
            st.altVolSource = cand.label;
          }

          // Paginate backwards if doing full backfill so multi-year daily/weekly/monthly charts have volume
          if (needFull && firstRows.length >= 600) {
            const earliestTarget = rows[0][0];
            let earliest = firstRows[0][0];
            let extraAdded = 0;
            for (let step = 0; step < 15; step++) {
              if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
              if (earliest <= earliestTarget) break;
              const endIso = addDaysIso(earliest, -1);
              if (endIso < QQ_DAILY_EARLIEST) break;
              let older = [];
              try {
                older = await fetchQqDailyChunk(cand.qqSym, endIso, cand.volMult, controller.signal);
              } catch (_) {
                break;
              }
              if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
              if (!older.length || older[0][0] >= earliest) break;
              earliest = older[0][0];
              const pageMap = new Map();
              for (const r of older) {
                if (r[5] > 0) { pageMap.set(r[0], r[5]); coveredDates.add(r[0]); }
              }
              extraAdded += mergeAltVolumesIntoRows(rows, pageMap, replacePrimaryVol);
              if (older.length < 600) break;
            }
            if (replacePrimaryVol) extraAdded += scrubSparseCorruptPrimaryVol(rows, coveredDates, altMed);
            if (extraAdded > 0) {
              commitAltVolumeUpdate(symId, st, false, cand.label, cand.unit, liveQq);
            }
          }
          return firstAdded > 0 || volMap.size > 0;
        }

        if (cand.kind === "cnbc" && !isHr) {
          try {
            const startStr = needTipOnly
              ? addDaysIso(rows[rows.length - 1][0], -10).replace(/-/g, "") + "000000"
              : rows[0][0].replace(/-/g, "") + "000000";
            const endStr = addDaysIso(utcTodayIso(), 2).replace(/-/g, "") + "000000";
            const { bars } = await fetchCnbcBars(cand.cnbcSym, "1D", startStr, endStr, "EST5EDT", controller.signal);
            if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
            const volMap = new Map();
            for (const b of bars) {
              const tt = String(b && b.tradeTime || "");
              if (tt.length < 8) continue;
              const v = parseCnbcNum(b.volume);
              if (Number.isFinite(v) && v > 0) {
                volMap.set(`${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`, v);
              }
            }
            if (volMap.size === 0) continue;
            let added = mergeAltVolumesIntoRows(rows, volMap, replacePrimaryVol);
            if (replacePrimaryVol) added += scrubSparseCorruptPrimaryVol(rows, new Set(volMap.keys()), medianOfNums(Array.from(volMap.values())));
            if (added > 0) {
              commitAltVolumeUpdate(symId, st, false, cand.label, cand.unit, null);
              return true;
            }
          } catch (_) {}
        }

        if (cand.kind === "server_yahoo" && !isHr && serverSyncEnabled) {
          try {
            const resp = await fetch(`/api/volume?symbol=${encodeURIComponent(cand.yahooSym)}`, {
              signal: controller.signal,
              cache: "no-store",
            });
            if (!resp.ok) continue;
            const payload = await resp.json();
            if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
            const vols = payload && Array.isArray(payload.volumes) ? payload.volumes : [];
            const volMap = new Map();
            for (let i = 0; i < vols.length; i++) {
              const item = vols[i];
              if (Array.isArray(item) && item.length >= 2 && item[1] > 0) {
                volMap.set(String(item[0]), Number(item[1]));
              }
            }
            if (volMap.size === 0) continue;
            let added = mergeAltVolumesIntoRows(rows, volMap, replacePrimaryVol);
            if (replacePrimaryVol) added += scrubSparseCorruptPrimaryVol(rows, new Set(volMap.keys()), medianOfNums(Array.from(volMap.values())));
            if (added > 0) {
              commitAltVolumeUpdate(symId, st, false, cand.label, cand.unit, null);
              return true;
            }
          } catch (_) {}
        }

        if (cand.kind === "alt_crypto") {
          try {
            const gran = isHr ? HOUR_SEC : DAY_SEC;
            const sTs = isHr ? rows[0][0] : tsFromDateIso(rows[0][0]);
            const eTs = isHr ? rows[rows.length - 1][0] : tsFromDateIso(rows[rows.length - 1][0]);
            const res = await fetchAltCryptoCandles(symId, gran, sTs, eTs, controller.signal);
            if (controller.signal.aborted || !activeSymbol || activeSymbol.id !== symId) return false;
            if (!res || !res.rows || !res.rows.length) continue;
            const volMap = new Map();
            for (const item of res.rows) {
              const ts = item[0], v = Number(item[5]);
              if (!Number.isFinite(v) || v <= 0) continue;
              const k = isHr ? ts : new Date(ts * 1000).toISOString().slice(0, 10);
              volMap.set(k, v);
            }
            if (volMap.size === 0) continue;
            const added = mergeAltVolumesIntoRows(rows, volMap, replacePrimaryVol);
            if (added > 0) {
              const lbl = SPOT_SOURCE_LABEL[res.source] || res.source || cand.label;
              commitAltVolumeUpdate(symId, st, isHr, lbl, cand.unit, null);
              return true;
            }
          } catch (_) {}
        }
      }
      return false;
    } catch (_) {
      return false;
    } finally {
      if (altVolAbort === controller) altVolAbort = null;
    }
  }

  async function syncAltLiveVolumeIfNeeded(symId, isRegMkt) {
    if (isReplayBusy() || !activeSymbol || activeSymbol.id !== symId || !activeState) return;
    const liveQq = activeState.altVolLiveQq;
    if (!liveQq || !DAILY.length) return;
    const now = Date.now();
    const minInterval = isRegMkt ? 15000 : 120000;
    if (now - (activeState.altVolLastLiveMs || 0) < minInterval) return;
    activeState.altVolLastLiveMs = now;
    try {
      const resp = await fetch(`${QQ_QUOTE_API}${encodeURIComponent(liveQq.qqSym)}`, { cache: "no-store" });
      if (!resp.ok || !activeSymbol || activeSymbol.id !== symId) return;
      const parsed = parseQqQuoteMap(await resp.text()).get(liveQq.qqSym.toLowerCase());
      if (!parsed || !Number.isFinite(parsed.vol) || parsed.vol <= 0) return;
      const v = parsed.vol * (liveQq.volMult || 1);
      const lastDaily = DAILY[DAILY.length - 1];
      if (!lastDaily || (parsed.rawDate && parsed.rawDate !== lastDaily[0])) return;
      if (v > lastDaily[5]) {
        const prevV = lastDaily[5];
        lastDaily[5] = v;
        if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(lastDaily[0], timeframe)) {
          const bar = DATA[REAL_N - 1];
          bar[5] = timeframe === "1D" ? v : (bar[5] + Math.max(0, v - prevV));
          if (!activeDataHasVol) {
            activeDataHasVol = true;
            rebuildTimeframe();
          } else {
            bumpGranularityVer(false, true);
            recomputeVolMa();
            updateReadout(hoverIdx);
            scheduleDraw();
          }
        } else {
          bumpGranularityVer(false, false);
        }
      }
    } catch (_) {}
  }
