  async function fetchAltBarsApi(symId, gran = "daily", signal = undefined) {
    if (!hasAltBarsApi() || !symId) return null;
    const url = `/api/alt-bars?id=${encodeURIComponent(symId)}&gran=${encodeURIComponent(gran)}`;
    const resp = await fetchWithTimeout(url, { cache: "no-store", signal }, 20000);
    if (!resp.ok) throw new Error(`AltBars API HTTP ${resp.status}`);
    const j = await resp.json();
    if (!j || !Array.isArray(j.rows)) return null;
    const rows = [];
    if (gran === "daily") {
      const maxDate = addDaysIso(utcTodayIso(), 1);
      for (let i = 0; i < j.rows.length; i++) {
        const r = j.rows[i];
        if (!Array.isArray(r) || r.length < 5) continue;
        const d = String(r[0] || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > maxDate) continue;
        const o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), v = Number(r[5]);
        if (![o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
        rows.push([d, o, Math.max(o, h, l, c), Math.min(o, h, l, c), c, Number.isFinite(v) && v >= 0 ? v : 0]);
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
        if (![o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
        rows.push([ts, o, Math.max(o, h, l, c), Math.min(o, h, l, c), c, Number.isFinite(v) && v >= 0 ? v : 0]);
      }
    }
    return {
      rows,
      exhausted: Boolean(j.exhausted),
      source: String(j.source || "Yahoo"),
      histVer: Number(j.histVer) || 3,
      fetchedMs: Number(j.fetchedMs) || Date.now(),
    };
  }

  function isGhostDailyQuoteBar(sym, rawDate, o, h, l, last, qVol, lastDaily) {
    if (!sym || isCrypto7dSym(sym) || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return false;
    const v = Number.isFinite(qVol) && qVol > 0 ? qVol : 0;
    if (isDailyGhostRow(sym, [rawDate, o, h, l, last, v])) return true;
    if (sym.kind === "fut") {
      // Only reject low-volume flat futures ticks on US holidays/weekends (normal Globex opens start with small volume)
      const isClosedDay = typeof usNyseRegCloseMins === "function" && usNyseRegCloseMins(rawDate) === 0;
      if (isClosedDay && lastDaily && lastDaily[5] >= 5000 && v <= 50) {
        if (lastDaily[4] > 0 && Math.abs(last - lastDaily[4]) / lastDaily[4] < 0.001) return true;
      }
    }
    return false;
  }

  async function fetchCnbcBars(cnbcSym, interval, startStr, endStr, tz, signal, adjMode = "adjusted") {
    const url =
      `${CNBC_BARS_API}/${encodeURIComponent(cnbcSym)}/${interval}/` +
      `${startStr}/${endStr}/${adjMode}/${tz}.json`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const resp = await fetchWithTimeout(url, { signal }, 25000);
      if (resp.ok) {
        const payload = await resp.json();
        const bars = payload && payload.barData && Array.isArray(payload.barData.priceBars)
          ? payload.barData.priceBars
          : [];
        return { bars, status: payload && payload.status };
      }
      const retryable = resp.status === 429 || resp.status >= 500;
      if (!retryable || attempt === 3) throw new Error(`HTTP ${resp.status}`);
      await sleep(500 * attempt);
    }
    return { bars: [], status: "EMPTY" };
  }

  async function ensureCnbcDaily(symId) {
    const sym = activeSymbol;
    const controller = new AbortController();
    dailyAbort = controller;
    dailyError = "";
    const altMode = usesAltBars(sym);
    dailyProgress = altMode ? `Loading ${sym.label} history\u2026` : `Loading ${sym.label} history from CNBC\u2026`;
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
      let rows = [];
      let usedAlt = false;
      if (altMode) {
        try {
          const altRes = await fetchAltBarsApi(symId, "daily", controller.signal);
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
          if (altRes && altRes.rows.length) {
            rows = altRes.rows;
            usedAlt = true;
          }
        } catch (e) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return;
        }
      }

      if (!usedAlt && !(altMode && DAILY.length > 0)) {
        const startStr = isDelta
          ? addDaysIso(DAILY[DAILY.length - 1][0], -7).replace(/-/g, "") + "000000"
          : CNBC_DAILY_EARLIEST;
        const endIso = addDaysIso(utcTodayIso(), 2).replace(/-/g, "") + "000000";
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endIso, "EST5EDT", controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return;

        const parseCnbcDailyBars = (srcBars) => {
          const out = [];
          let prevClose = null;
          for (const b of srcBars) {
            const tt = String(b && b.tradeTime || "");
            if (tt.length < 8) continue;
            const dateIso = `${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`;
            const c = parseCnbcNum(b.close);
            if (!Number.isFinite(c) || c <= 0) continue;
            const oRaw = parseCnbcNum(b.open);
            const hRaw = parseCnbcNum(b.high);
            const lRaw = parseCnbcNum(b.low);
            // Historical pre-1992 NASDAQ / pre-1962 index bars often report 0 (or -999301 / flat settlement) for missing OHLC.
            const flatOnly = Boolean(sym.closeOnly);
            const o = !flatOnly && Number.isFinite(oRaw) && oRaw > 0 ? oRaw : (prevClose !== null ? prevClose : c);
            const h = !flatOnly && Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
            const l = !flatOnly && Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
            const vRaw = parseCnbcNum(b.volume);
            const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
            out.push([dateIso, o, h, l, c, v]);
            prevClose = c;
          }
          return sanitizeDailyRows(sym, out);
        };
        rows = parseCnbcDailyBars(bars);

        // Some load-balanced CNBC CDN origin nodes truncate responses at signed 32-bit time_t min (1901-12-13).
        // If a full index fetch lands right after that boundary (e.g. .DJI at 1902-05-26), probe tiny pre-1930 windows.
        if (!isDelta && sym.kind === "stock_idx" && rows.length > 0 && rows[0][0] >= "1901-12-13" && rows[0][0] <= "1905-01-01") {
          const cutoff = rows[0][0];
          const probes = [
            [CNBC_DAILY_EARLIEST, "19291231000000"],
            ["18950101000000", "19291231000000"],
            ["18960101000000", "19291231000000"],
            [CNBC_DAILY_EARLIEST, "19250101000000"],
            ["18950101000000", "19250101000000"],
          ];
          for (const [ps, pe] of probes) {
            if (controller.signal.aborted || activeSymbol.id !== symId) return;
            try {
              const { bars: pBars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", ps, pe, "EST5EDT", controller.signal);
              if (controller.signal.aborted || activeSymbol.id !== symId) return;
              const older = parseCnbcDailyBars(pBars).filter((r) => r[0] < cutoff);
              if (older.length) {
                rows.unshift(...older);
                break;
              }
            } catch (_) {}
          }
        }

        if (!isDelta && DAILY.length === 0 && !rows.length && sym.kind === "fut") {
          // Back-month & some micro futures on CNBC only publish 1H bars (no 1D series); roll up recent 1H bars.
          // Never run this on delta refreshes (holiday weekends return 0 daily bars) and filter weekend/holiday flat ticks.
          const hEnd = formatCnbcTs(nowHourTs() + HOUR_SEC, true);
          const hStart = formatCnbcTs(Math.max(STOCK_HOURLY_EARLIEST_TS, nowHourTs() - CNBC_HOURLY_CHUNK_SEC), true);
          try {
            const { bars: hBars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1H", hStart, hEnd, "UTC", controller.signal);
            if (controller.signal.aborted || activeSymbol.id !== symId) return;
            const byDay = new Map();
            for (const b of hBars) {
              const tt = String(b && b.tradeTime || "");
              if (tt.length < 8) continue;
              const c = parseCnbcNum(b.close);
              if (!Number.isFinite(c) || c <= 0) continue;
              const oRaw = parseCnbcNum(b.open), hRaw = parseCnbcNum(b.high), lRaw = parseCnbcNum(b.low), vRaw = parseCnbcNum(b.volume);
              const o = Number.isFinite(oRaw) && oRaw > 0 ? oRaw : c;
              const h = Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
              const l = Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
              const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
              if (h === l && v <= 5) continue;
              let dk = `${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`;
              const barMs = Number(b && b.tradeTimeinMills);
              if (Number.isFinite(barMs) && barMs > 0) {
                const et = getUsEtClock(barMs);
                if (et) {
                  dk = (et.wd >= 0 && et.wd <= 4 && et.mins >= 18 * 60) ? addDaysIso(et.dateIso, 1) : et.dateIso;
                }
              }
              const wd = new Date(Date.UTC(Number(dk.slice(0, 4)), Number(dk.slice(5, 7)) - 1, Number(dk.slice(8, 10)))).getUTCDay();
              if (wd === 0 || wd === 6 || dk.endsWith("-12-25") || dk.endsWith("-01-01")) continue;
              const cur = byDay.get(dk);
              if (!cur) byDay.set(dk, [dk, o, h, l, c, v]);
              else {
                cur[2] = Math.max(cur[2], h);
                cur[3] = Math.min(cur[3], l);
                cur[4] = c;
                cur[5] += v;
              }
            }
            if (byDay.size) {
              for (const k of Array.from(byDay.keys()).sort()) rows.push(byDay.get(k));
              rows = sanitizeDailyRows(sym, rows);
            }
          } catch (_) {}
        }
      }

      if (!rows.length && DAILY.length === 0) {
        dailyProgress = "";
        dailyError = `No daily data returned for ${sym.label} from CNBC.`;
        if (liveEnabled) setLiveStatus("offline", "Unavailable", dailyError);
        scheduleDraw();
        return;
      }

      if (rows.length) {
        if (usedAlt) {
          replaceDailyCandles(rows, true, false);
          lastCnbcQuoteTsMs = 0; // Ensure immediate live quote sync re-attaches active session bar after alt-bars replace
        } else {
          upsertDailyCandles(rows, true, false);
        }
      }
      dailyFullyLoaded = true;
      if (needsDivAdjust(sym)) syncAdjBtn();
      dailyProgress = "";
      pendingZoomSpan = null;
      lastDailyRestSyncMs = startedMs;
      lastSyncTime = formatLocalClock(new Date());
      scheduleIdbSave("daily", symId, 300);
      refreshTitle(true);
      scheduleDraw();
      if (typeof ensureAltVolumeForActive === "function") {
        ensureAltVolumeForActive(symId, false);
      }
      if (sym.cnbcDailyOnly && DAILY.length > 0) {
        const c = DAILY[DAILY.length - 1][4];
        const pc = DAILY.length >= 2 ? DAILY[DAILY.length - 2][4] : DAILY[DAILY.length - 1][1];
        publishActiveQuote(c, pc, { force: true, src: "api" });
        if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
          setLiveStatus("live", "Daily", `Daily fixing via CNBC \u00b7 Last synced ${lastSyncTime} \u00b7 Click to pause`);
          scheduleCnbcPoll(FNG_POLL_MS);
        }
      } else if (liveEnabled && activeSymbol.id === symId && !isReplayBusy()) {
        syncCnbcQuote(false);
        scheduleIdleHourlyPrefetch();
      }
    } catch (_) {
      if (controller.signal.aborted || activeSymbol.id !== symId) return;
      dailyProgress = "";
      pendingZoomSpan = null;
      if (DAILY.length === 0) {
        dailyError = `Unable to load ${sym.label} from CNBC \u2014 check network.`;
        if (liveEnabled && !isReplayBusy()) setLiveStatus("offline", "Offline", `Unable to load ${sym.label} \u00b7 Click Retry or check network`);
      }
      scheduleDraw();
    } finally {
      if (dailyAbort === controller) dailyAbort = null;
    }
  }

  function parseCnbcHourlyBars(bars, maxTs, sym = null) {
    // Floor to containing UTC hour and merge sub-hour bars (:30 regular-open bars + :00 bars)
    // instead of Math.round() which shifts :30 bars forward and overwrites :00 bars on collision.
    const byTs = new Map();
    let minTs = Infinity;
    for (const b of bars) {
      const ms = Number(b && b.tradeTimeinMills);
      if (!Number.isFinite(ms)) continue;
      const tsSec = Math.floor(ms / (HOUR_SEC * 1000)) * HOUR_SEC;
      if (tsSec > maxTs) continue;
      const o = parseCnbcNum(b.open);
      const h = parseCnbcNum(b.high);
      const l = parseCnbcNum(b.low);
      const c = parseCnbcNum(b.close);
      const vRaw = parseCnbcNum(b.volume);
      const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
      if (![o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      const hi = Math.max(o, h, l, c), lo = Math.min(o, h, l, c);
      const prev = byTs.get(tsSec);
      if (prev) {
        if (hi > prev[2]) prev[2] = hi;
        if (lo < prev[3]) prev[3] = lo;
        prev[4] = c;
        prev[5] += v;
      } else {
        byTs.set(tsSec, [tsSec, o, hi, lo, c, v]);
      }
      if (tsSec < minTs) minTs = tsSec;
    }
    const sorted = Array.from(byTs.values()).sort((a, b) => a[0] - b[0]);
    return { rows: sym ? sanitizeHourlyRows(sym, sorted) : sorted, minTs };
  }

  async function ensureCnbcHourly(targetStartTs) {
    const sym = activeSymbol;
    const symId = sym.id;
    await hydrateHourlyFromIdb(symId);
    if (!activeSymbol || activeSymbol.id !== symId) return false;

    const earliest = STOCK_HOURLY_EARLIEST_TS;
    const chunkSec = cnbcHourlyChunkSec(sym);
    const curHour = nowHourTs();
    const wantStart = Math.max(earliest, Math.floor(targetStartTs / HOUR_SEC) * HOUR_SEC);
    const needRecent = hourlyLatestTs !== null && (curHour - hourlyLatestTs) >= HOUR_SEC;
    let fetchStart = null;
    let fetchEnd = null;

    if (hourlyEarliestTs === null) {
      fetchEnd = curHour + HOUR_SEC;
      fetchStart = Math.max(earliest, Math.min(wantStart, curHour - chunkSec));
    } else if (wantStart < hourlyEarliestTs && hourlyEarliestTs > earliest && !hourlyExhausted) {
      fetchEnd = hourlyEarliestTs - HOUR_SEC;
      fetchStart = Math.max(earliest, Math.min(wantStart, fetchEnd - chunkSec));
    }

    if (fetchStart === null && !needRecent) return true;
    const effTarget = fetchStart !== null ? fetchStart : hourlyLatestTs;
    if (hourlyAbort && hourlyTargetStart !== null && hourlyTargetStart <= effTarget && !needRecent) return true;
    cancelHourlyFetch();

    const controller = new AbortController();
    hourlyAbort = controller;
    hourlyTargetStart = effTarget;
    hourlyError = "";

    let chunkIdx = 0;
    let emptyStreak = 0;
    try {
      if (usesAltBars(sym)) {
        try {
          hourlyProgress = `Loading ${sym.label} hourly\u2026`;
          scheduleDraw();
          const startedMs = Date.now();
          const altRes = await fetchAltBarsApi(symId, "hourly", controller.signal);
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;
          if (altRes && altRes.rows.length) {
            const rows = altRes.rows;
            hourlyEarliestTs = rows[0][0];
            hourlyLatestTs = Math.max(curHour, rows[rows.length - 1][0]);
            hourlyExhausted = Boolean(altRes.exhausted);
            lastHourlyRestSyncMs = startedMs;
            if (!lastSyncTime) lastSyncTime = formatLocalClock(new Date());
            replaceHourlyCandles(rows, true, false);
            if (isHourly(timeframe) && N > 0) refreshTitle(true);
            hourlyProgress = "";
            pendingZoomSpan = null;
            flushBatchedRebuild();
            scheduleIdbSave("hourly", symId, 300);
            scheduleDraw();
            return true;
          }
        } catch (_) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        }
        if (HOURLY.length > 0) {
          hourlyProgress = "";
          scheduleDraw();
          return true;
        }
      }

      if (needRecent && hourlyLatestTs !== null) {
        const rStart = Math.max(earliest, hourlyLatestTs - HOUR_SEC);
        const rEnd = curHour + HOUR_SEC;
        const startedMs = Date.now();
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1H", formatCnbcTs(rStart, true), formatCnbcTs(rEnd, true), "UTC", controller.signal);
        if (controller.signal.aborted || activeSymbol.id !== symId) return false;
        const { rows } = parseCnbcHourlyBars(bars, rEnd, sym);
        hourlyLatestTs = Math.max(hourlyLatestTs, curHour);
        lastHourlyRestSyncMs = startedMs;
        if (rows.length) upsertHourlyCandles(rows, true, true);
        if (isHourly(timeframe) && N > 0) refreshTitle(true);
      }

      if (fetchStart !== null) {
        let cEnd = fetchEnd;
        while (cEnd >= fetchStart) {
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;
          const cStart = Math.max(fetchStart, cEnd - chunkSec);
          chunkIdx++;
          hourlyProgress = `Loading ${sym.label} hourly from CNBC (${chunkIdx})\u2026`;
          scheduleDraw();
          if (chunkIdx > 1) await sleep(HOURLY_CHUNK_DELAY_MS);
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;

          const startedMs = Date.now();
          const { bars } = await fetchCnbcBars(
            sym.cnbcSym || sym.ticker,
            "1H",
            formatCnbcTs(cStart, true),
            formatCnbcTs(cEnd, true),
            "UTC",
            controller.signal
          );
          if (controller.signal.aborted || activeSymbol.id !== symId) return false;

          const { rows, minTs } = parseCnbcHourlyBars(bars, curHour + HOUR_SEC, sym);

          // CNBC caps 1H at ~1,100-1,200 bars; if capped, continue from minTs to avoid gaps.
          const nextFloor = rows.length >= 1000 && minTs > cStart ? minTs : cStart;
          hourlyEarliestTs = hourlyEarliestTs === null ? nextFloor : Math.min(hourlyEarliestTs, nextFloor);
          hourlyLatestTs = hourlyLatestTs === null ? curHour : Math.max(hourlyLatestTs, curHour);
          if (chunkIdx === 1 && fetchEnd >= curHour) {
            lastHourlyRestSyncMs = startedMs;
            if (!lastSyncTime) lastSyncTime = formatLocalClock(new Date());
          }
          upsertHourlyCandles(rows, chunkIdx === 1, true);
          if (isHourly(timeframe) && N > 0) refreshTitle(chunkIdx === 1);

          if (rows.length === 0) {
            emptyStreak++;
            if (emptyStreak >= 2) {
              hourlyExhausted = true;
              pendingZoomSpan = null;
              break;
            }
          } else {
            emptyStreak = 0;
          }
          if (nextFloor <= fetchStart || nextFloor >= cEnd) break;
          cEnd = nextFloor - HOUR_SEC;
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
      if (HOURLY.length === 0) {
        hourlyError = `Unable to load ${sym.label} hourly candles from CNBC \u2014 check network.`;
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

  function scheduleCnbcPoll(delayMs = CNBC_POLL_REG_MS) {
    bgClearTimeout(cnbcPollTimer);
    cnbcPollTimer = null;
    cnbcPollIsWatchdog = false;
    if (!liveEnabled || !isPollSymbol()) return;
    let waitMs = delayMs;
    if (_isWatchlistOwnedCnbc && _isWatchlistOwnedCnbc() && waitMs < 4000) {
      waitMs = 4000;
      cnbcPollIsWatchdog = true;
    }
    cnbcPollTimer = bgSetTimeout(() => {
      cnbcPollTimer = null;
      cnbcPollIsWatchdog = false;
      if (!liveEnabled || !isPollSymbol()) return;
      if (IS_EMBED && document.hidden) return;
      if (isQqSymbol()) syncQqQuote(false);
      else syncCnbcQuote(false);
    }, waitMs);
  }

  function restoreCnbcPollIfWatchdog() {
    if (cnbcPollIsWatchdog && liveEnabled && isPollSymbol() && !(_isWatchlistOwnedCnbc && _isWatchlistOwnedCnbc())) {
      scheduleCnbcPoll(CNBC_POLL_REG_MS);
    }
  }

  function applyActiveCnbcQuote(parsed, symId) {
    if (isReplayBusy()) return false;
    if (!parsed || !activeSymbol || activeSymbol.id !== symId) return false;
    const { fq, px: last, pc, chgPct, status, ext } = parsed;
    const rawTimeMs = Date.parse(fq.last_time || "");
    if (Number.isFinite(rawTimeMs) && lastCnbcQuoteTsMs > 0 && rawTimeMs < lastCnbcQuoteTsMs - 500) {
      return false;
    }
    if (Number.isFinite(rawTimeMs) && rawTimeMs > lastCnbcQuoteTsMs) lastCnbcQuoteTsMs = rawTimeMs;

    const qOpen = parseCnbcNum(fq.open);
    const qHigh = parseCnbcNum(fq.high);
    const qLow = parseCnbcNum(fq.low);
    const qVolRaw = parseCnbcNum(fq.volume);
    // KRX quote API reports Korean index volume in thousands while CNBC historical bars report shares
    const qVol = (activeSymbol.kind === "stock_idx" && activeSymbol.market === "kr" && Number.isFinite(qVolRaw) && qVolRaw > 0 && qVolRaw < 1e7)
      ? qVolRaw * 1000
      : qVolRaw;
    const lastDaily = DAILY.length > 0 ? DAILY[DAILY.length - 1] : null;
    const prevDaily = DAILY.length >= 2 ? DAILY[DAILY.length - 2] : null;
    const tradeDate = resolveCnbcQuoteTradeDate(activeSymbol, fq, lastDaily, prevDaily);
    const unopened = isUnopenedCnbcQuote(activeSymbol, qOpen, qHigh, qLow, last, qVol, pc, lastDaily);
    if (/^\d{4}-\d{2}-\d{2}$/.test(tradeDate) && lastDaily) {
      if (tradeDate === lastDaily[0]) {
        if (!unopened) {
          const prevO = lastDaily[1], prevH = lastDaily[2], prevL = lastDaily[3], prevC = lastDaily[4], prevV = lastDaily[5];
          if (!activeSymbol.closeOnly && Number.isFinite(qOpen) && qOpen > 0) lastDaily[1] = qOpen;
          if (!activeSymbol.closeOnly && Number.isFinite(qHigh) && qHigh > 0) lastDaily[2] = Math.max(qHigh, last, lastDaily[2]);
          else lastDaily[2] = Math.max(lastDaily[1], lastDaily[2], last);
          if (!activeSymbol.closeOnly && Number.isFinite(qLow) && qLow > 0) lastDaily[3] = Math.min(qLow, last, lastDaily[3]);
          else lastDaily[3] = Math.min(lastDaily[1], lastDaily[3], last);
          lastDaily[4] = last;
          if (Number.isFinite(qVol) && qVol > 0 && qVol >= lastDaily[5]) lastDaily[5] = qVol;
          const dChanged = lastDaily[1] !== prevO || lastDaily[2] !== prevH || lastDaily[3] !== prevL || lastDaily[4] !== prevC || lastDaily[5] !== prevV;
          if (dChanged) {
            if (reconcileLiveTailAnomaly(false)) {
              // Rebuilt cleanly with anomaly detection & repair
            } else if (!isHourly(timeframe) && REAL_N > 0 && DATA[REAL_N - 1][0] === bucketKey(tradeDate, timeframe)) {
              const bar = DATA[REAL_N - 1];
              if (timeframe === "1D") {
                bar[1] = lastDaily[1]; bar[2] = lastDaily[2]; bar[3] = lastDaily[3]; bar[4] = lastDaily[4]; bar[5] = lastDaily[5];
              } else {
                bar[2] = Math.max(bar[2], lastDaily[2]);
                bar[3] = Math.min(bar[3], lastDaily[3]);
                bar[4] = lastDaily[4];
                bar[5] += Math.max(0, lastDaily[5] - prevV);
              }
              bumpGranularityVer(false, true);
              if (bar[5] > 0 && !activeDataHasVol) {
                activeDataHasVol = true;
                rebuildTimeframe();
              } else {
                patchTailIndicators(last);
              }
            } else if (!isHourly(timeframe)) {
              bumpGranularityVer(false, false);
              rebuildTimeframe();
            } else {
              bumpGranularityVer(false, false);
            }
          }
        }
      } else if (tradeDate > lastDaily[0] && isRegularMktStatus(status) && !unopened) {
        const o = activeSymbol.closeOnly ? lastDaily[4] : (Number.isFinite(qOpen) && qOpen > 0 ? qOpen : last);
        const h = activeSymbol.closeOnly ? Math.max(o, last) : Math.max(o, last, Number.isFinite(qHigh) && qHigh > 0 ? qHigh : last);
        const l = activeSymbol.closeOnly ? Math.min(o, last) : Math.min(o, last, Number.isFinite(qLow) && qLow > 0 ? qLow : last);
        const v = Number.isFinite(qVol) && qVol > 0 ? qVol : 0;
        if (!isGhostDailyQuoteBar(activeSymbol, tradeDate, o, h, l, last, v, lastDaily)) {
          upsertDailyCandles([[tradeDate, o, h, l, last, v]]);
        }
      }
      if (!(Number.isFinite(qVol) && qVol > 0) && typeof syncAltLiveVolumeIfNeeded === "function") {
        syncAltLiveVolumeIfNeeded(symId, isRegularMktStatus(status));
      }
    }

    // Only patch the current UTC hour's 1H bar during live regular trading hours
    const effStatus = effectiveUsMktStatus(activeSymbol, { status, regDate: parsed.regDate, ext: parsed.ext });
    if (isHourly(timeframe) && HOURLY.length > 0 && effStatus === "REG_MKT") {
      const lh = HOURLY[HOURLY.length - 1];
      const curH = nowHourTs();
      if (curH === lh[0] && last !== lh[4]) {
        lh[2] = Math.max(lh[2], last);
        lh[3] = Math.min(lh[3], last);
        lh[4] = last;
        const tfSec = TF_META[timeframe].hours * HOUR_SEC;
        const bTs = lh[0] - (lh[0] % tfSec);
        if (reconcileLiveTailAnomaly(true)) {
          // Rebuilt cleanly with anomaly detection & repair
        } else if (REAL_N > 0 && DATA[REAL_N - 1][8] === bTs) {
          const bar = DATA[REAL_N - 1];
          bar[2] = Math.max(bar[2], last);
          bar[3] = Math.min(bar[3], last);
          bar[4] = last;
          bumpGranularityVer(true, true);
          patchTailIndicators(last);
        } else {
          bumpGranularityVer(true, false);
          rebuildTimeframe();
        }
      } else if (curH > lh[0] && curH - lh[0] <= 2 * HOUR_SEC) {
        hourlyLatestTs = Math.max(hourlyLatestTs || 0, curH);
        upsertHourlyCandles([[curH, last, last, last, last, 0]], true, false);
      }
    }

    lastSyncTime = formatLocalClock(new Date());
    const prevClose = Number.isFinite(pc) && pc > 0 ? pc : getActiveDailyPrevClose();
    const resolvedExt = resolveWlExt(symId, parsed, displayedActiveQuote && displayedActiveQuote.symId === symId ? displayedActiveQuote : null);
    publishActiveQuote(last, prevClose, { pctOverride: chgPct, ext: resolvedExt, status, regDate: parsed.regDate, src: "api", force: true });
    if (_checkAlerts) _checkAlerts(symId, last);
    const when = fq.last_timedate || lastSyncTime;
    const pollSec = effStatus === "REG_MKT" ? CNBC_POLL_REG_MS / 1000 : CNBC_POLL_IDLE_MS / 1000;
    if (effStatus === "REG_MKT") {
      setLiveStatus("live", "Live", `CNBC quote (${when}) \u00b7 polls every ${pollSec}s \u00b7 Click to pause`);
    } else if (effStatus === "PRE_MKT") {
      setLiveStatus("syncing", "Pre-Mkt", `Pre-market \u00b7 Last ${when} \u00b7 CNBC quote \u00b7 Click to pause`);
    } else if (effStatus === "POST_MKT") {
      setLiveStatus("snapshot", "After-Hrs", `After-hours \u00b7 Last ${when} \u00b7 CNBC quote \u00b7 Click to pause`);
    } else {
      setLiveStatus("paused", "Closed", `Market closed \u00b7 Last ${when} \u00b7 CNBC quote \u00b7 Click to pause`);
    }
    scheduleCnbcPoll(effStatus === "REG_MKT" ? CNBC_POLL_REG_MS : CNBC_POLL_IDLE_MS);
    return true;
  }

  async function syncCnbcQuote(showSyncing = false) {
    if (!liveEnabled || !isCnbcSymbol() || syncAbort) return false;
    const sym = activeSymbol;
    const symId = sym.id;
    const controller = new AbortController();
    syncAbort = controller;
    if (showSyncing) {
      setLiveStatus("syncing", "Syncing", `Fetching latest ${sym.label} quote from CNBC...`);
    }
    if (sym.cnbcDailyOnly) {
      try {
        const startStr = addDaysIso(utcTodayIso(), -14).replace(/-/g, "") + "000000";
        const endIso = addDaysIso(utcTodayIso(), 2).replace(/-/g, "") + "000000";
        const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endIso, "EST5EDT", controller.signal);
        if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
        const rows = [];
        let prevClose = DAILY.length >= 2 ? DAILY[DAILY.length - 2][4] : null;
        for (const b of bars) {
          const tt = String(b && b.tradeTime || "");
          if (tt.length < 8) continue;
          const c = parseCnbcNum(b.close);
          if (!Number.isFinite(c) || c <= 0) continue;
          const oRaw = parseCnbcNum(b.open), hRaw = parseCnbcNum(b.high), lRaw = parseCnbcNum(b.low), vRaw = parseCnbcNum(b.volume);
          const o = Number.isFinite(oRaw) && oRaw > 0 ? oRaw : (prevClose !== null ? prevClose : c);
          const h = Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
          const l = Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
          rows.push([`${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`, o, h, l, c, Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0]);
          prevClose = c;
        }
        if (rows.length) {
          upsertDailyCandles(rows, true, false);
          scheduleIdbSave("daily", symId, 300);
        }
        if (DAILY.length > 0) {
          cnbcQuoteBackoff = 0;
          lastSyncTime = formatLocalClock(new Date());
          const c = DAILY[DAILY.length - 1][4];
          const pc = DAILY.length >= 2 ? DAILY[DAILY.length - 2][4] : DAILY[DAILY.length - 1][1];
          publishActiveQuote(c, pc, { force: true, src: "api" });
          setLiveStatus("live", "Daily", `Daily fixing via CNBC \u00b7 Last synced ${lastSyncTime} \u00b7 Click to pause`);
          scheduleCnbcPoll(FNG_POLL_MS);
          return true;
        }
      } catch (_) {
        if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
        const last = lastSyncTime || "cache";
        cnbcQuoteBackoff = Math.min(4, cnbcQuoteBackoff + 1);
        setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `CNBC daily sync error \u00b7 Last ${last} \u00b7 Click to pause`);
        scheduleCnbcPoll(CNBC_POLL_IDLE_MS);
        return false;
      } finally {
        if (syncAbort === controller) syncAbort = null;
      }
      return false;
    }
    try {
      const url = `${CNBC_QUOTE_API}?symbols=${encodeURIComponent(sym.cnbcSym || sym.ticker)}&output=json&exthrs=1`;
      const resp = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      cnbcQuoteBackoff = 0;
      const payload = await resp.json();
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;

      const list = payload && payload.FormattedQuoteResult && payload.FormattedQuoteResult.FormattedQuote;
      const fq = Array.isArray(list) ? list[0] : list;
      const parsed = parseCnbcQuote(fq);
      if (!parsed) {
        scheduleCnbcPoll(CNBC_POLL_IDLE_MS);
        return false;
      }
      return applyActiveCnbcQuote(parsed, symId);
    } catch (_) {
      if (!liveEnabled || activeSymbol.id !== symId || controller.signal.aborted) return false;
      const last = lastSyncTime || "cache";
      cnbcQuoteBackoff = Math.min(4, cnbcQuoteBackoff + 1);
      const retryMs = Math.min(CNBC_POLL_IDLE_MS, 2000 * Math.pow(2, cnbcQuoteBackoff - 1));
      setLiveStatus("offline", navigator.onLine ? "Retrying" : "Offline", `CNBC quote error \u00b7 Last ${last} \u00b7 Click to pause`);
      scheduleCnbcPoll(retryMs);
      return false;
    } finally {
      if (syncAbort === controller) syncAbort = null;
    }
  }
