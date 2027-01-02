
  function setTimeframe(tf) {
    if (!TF_META[tf]) return;
    if (!hasHourlyData() && isHourly(tf)) tf = "1D";
    const prevKind = TF_META[timeframe].kind;
    const nextKind = TF_META[tf].kind;

    if (prevKind === "hourly" && nextKind !== "hourly") {
      cancelHourlyFetch();
    }

    timeframe = tf;
    indicatorsDirty = false;
    setActiveData(tf);
    MIN_BARS = Math.max(1, Math.min(TF_META[tf].minBars, N || 1));
    recomputeMas();
    recomputeVolMa();
    recomputeMacd();
    recomputeSignals();
    hoverIdx = null;
    pendingZoomSpan = null;
    autoScale = true;

    const targetBars = preferredBarsFor(tf);
    const reviewTr = (!replayActive && !replayPicking && activeReviewTradeId && typeof getActiveReviewTrade === "function" && thPopEl && !thPopEl.hidden)
      ? getActiveReviewTrade()
      : null;
    const keepOnTrade = Boolean(reviewTr && typeof isActiveSymbolForTrade === "function" && isActiveSymbolForTrade(reviewTr));
    if (keepOnTrade) {
      pendingFocusTrade = { tradeId: reviewTr.id, symId: activeSymbol.id, tf };
    } else if (pendingFocusTrade && pendingFocusTrade.tf && pendingFocusTrade.tf !== tf) {
      pendingFocusTrade = null;
    }
    if (nextKind === "hourly") {
      if (idlePrefetchTimer) { clearTimeout(idlePrefetchTimer); idlePrefetchTimer = null; }
      hourlyError = "";
      const replayHourlyOob = replayActive && replayCutoffTs !== null &&
        (replayCutoffHourly ? replayCutoffTs : (replayCutoffTs + DAY_SEC - 1)) < hourlyEarliestBound();
      if (!replayHourlyOob) {
        let wantTs = hourlyTargetTsForBars(targetBars);
        if (keepOnTrade) {
          const anchorIso = reviewTr.openDate || reviewTr.closeDate;
          if (anchorIso) {
            const ctxSec = Math.max(10 * DAY_SEC, 120 * TF_META[tf].hours * HOUR_SEC);
            const tradeWantTs = Math.max(hourlyEarliestBound(), tsFromDateIso(anchorIso) - ctxSec);
            wantTs = Math.min(wantTs, tradeWantTs);
          }
        }
        if (!keepOnTrade && N < targetBars && !hourlyExhausted && (hourlyEarliestTs === null || hourlyEarliestTs > hourlyEarliestBound())) {
          pendingZoomSpan = targetBars;
        }
        showLastBars(targetBars);
        const hrSymId = activeSymbol.id;
        const hrPromise = ensureHourlyRange(wantTs);
        if (keepOnTrade && hrPromise && typeof hrPromise.then === "function") {
          hrPromise.then(() => {
            if (
              pendingFocusTrade &&
              pendingFocusTrade.tf === tf &&
              activeSymbol &&
              activeSymbol.id === hrSymId &&
              timeframe === tf &&
              typeof focusPendingTrade === "function"
            ) {
              focusPendingTrade(true);
            }
          });
        }
      } else {
        showLastBars(targetBars);
      }
    } else {
      if (!keepOnTrade && isSpotSymbol() && !dailyFullyLoaded && N < targetBars) {
        pendingZoomSpan = targetBars;
      }
      showLastBars(targetBars);
      if (isSpotSymbol() && !dailyFullyLoaded && !dailyAbort) {
        ensureDailyHistory(activeSymbol.id);
      } else if (isIndexSymbol()) {
        ensureIndexDailyBackfill(activeSymbol.id).catch(() => {});
      }
    }
    if (keepOnTrade && typeof focusPendingTrade === "function") {
      focusPendingTrade();
    }

    if (dbVisPop && !dbVisPop.hidden) {
      dbVisPop.hidden = true;
      if (typeof syncDrawVisOpenState === "function") syncDrawVisOpenState();
      else dbVisBtn.setAttribute("aria-expanded", "false");
    }
    if (openNoteId) {
      const nd = activeNoteDraw();
      if (!nd || !isDrawingVisibleOn(nd, tf)) closeNotePopover(true);
    }
    if (!jumpingToNote && pendingFocusNote && pendingFocusNote.tf !== tf) {
      pendingFocusNote = null;
    }
    if (_onNotesChanged) _onNotesChanged();
    if (selectedDrawId) {
      const selD = curDrawings().find((x) => x.id === selectedDrawId);
      if (!selD || !isDrawingVisibleOn(selD, tf)) selectedDrawId = null;
    }
    if (typeof hideCandlePop === "function") hideCandlePop();
    syncDrawBar();
    syncButtons();
    syncProjUi(true);
    refreshTitle(true);
    if (REAL_N === 0) {
      lastReadoutHtml = "";
      const emptyMsg = replayLoading
        ? "Loading blind replay\u2026"
        : (replayActive && replayCutoffTs !== null && isHourly(tf) && !hourlyAbort)
          ? "No hourly data for this replay date"
          : replayBlind
            ? "Loading hourly blind replay\u2026"
            : (!isSpotSymbol() && !(isHourly(tf) && hasHourlyData()) ? "Unavailable" : `Loading ${activeSymbol.label} ${tf}\u2026`);
      readoutEl.innerHTML = `<span class="date">${escHtml(emptyMsg)}</span>`;
    } else {
      updateReadout(null);
      if (replayActive) {
        const lastLbl = formatBarLabel(DATA[REAL_N - 1], tf, true);
        if (rpDateEl) rpDateEl.textContent = lastLbl;
        if (rpBadgeEl && replayBlind) rpBadgeEl.textContent = `BLIND REPLAY \u00b7 ${lastLbl}`;
      }
      if (replayActive && !replayLoading) renderPaperPanel();
    }
  }

  function setScale(mode, persist = true) {
    scaleMode = mode;
    autoScale = true;
    for (const cmp of compareList) cmp.autoScale = true;
    if (persist) lsSet("tv.scaleMode", scaleMode);
    if (typeof syncCompareScaleUi === "function") syncCompareScaleUi();
    if (compareList.length > 0 && typeof renderComparePills === "function") renderComparePills();
    syncButtons();
    scheduleDraw();
  }

  function toggleMa() {
    if (!supportsMa()) return;
    let enabledChanged = false;
    if (showMa && MAS.some((m) => m.enabled)) {
      showMa = false;
    } else {
      showMa = true;
      if (MAS.every((m) => !m.enabled)) {
        for (const ma of MAS) ma.enabled = true;
        enabledChanged = true;
      }
    }
    lsSet("tv.showMa", showMa);
    if (enabledChanged) saveMaEnabled();
    if (_closeAllPopovers && maPop && !maPop.hidden) _closeAllPopovers();
    syncButtons();
    scheduleDraw();
  }

  function savePaneMinimized(patch) {
    paneMinimized = normalizePaneMin(lsMergeObj("tv.paneMin", patch, DEFAULT_PANE_MIN));
  }

  function togglePaneMinimized(paneId) {
    if (paneId !== "macd" && paneId !== "vol") return;
    if (maximizedPane === paneId) {
      maximizedPane = null;
      paneMinimized[paneId] = true;
    } else {
      paneMinimized[paneId] = !paneMinimized[paneId];
    }
    savePaneMinimized({ [paneId]: paneMinimized[paneId] });
    if (typeof hideCandlePop === "function") hideCandlePop();
    scheduleDraw(true);
  }

  function togglePaneMaximized(paneId) {
    if (paneId !== "macd" && paneId !== "vol") return;
    if (maximizedPane === paneId) {
      maximizedPane = null;
    } else {
      maximizedPane = paneId;
      if (paneMinimized[paneId]) {
        paneMinimized[paneId] = false;
        savePaneMinimized({ [paneId]: false });
      }
      if (typeof hideCandlePop === "function") hideCandlePop();
    }
    scheduleDraw(true);
  }

  function resetPaneWindowStates() {
    maximizedPane = null;
    paneMinimized = { ...DEFAULT_PANE_MIN };
    lsSet("tv.paneMin", paneMinimized);
  }

  let _lastPricePaneHidden = false;
  function syncPaneWinCtrls(L) {
    const priceHidden = Boolean(L && L.priceH <= 0);
    if (priceHidden !== _lastPricePaneHidden) {
      _lastPricePaneHidden = priceHidden;
      if (typeof syncAnomPillUi === "function") syncAnomPillUi();
    }
    const isMob = typeof isAndroidApp === "function" && isAndroidApp();
    const ctrlH = isMob ? 24 : 20;
    const langTag = typeof uiLang === "string" ? uiLang : "en";
    for (const paneId of ["macd", "vol"]) {
      const el = paneCtrlEls[paneId];
      if (!el) continue;
      const h = L ? (paneId === "macd" ? L.macdH : L.volH) : 0;
      const top = L ? (paneId === "macd" ? L.macdTop : L.volTop) : 0;
      if (!L || N === 0 || !(h > 0)) {
        el.hidden = true;
        el._paneCtrlKey = "";
        continue;
      }
      const isMin = paneId === "macd" ? Boolean(L.macdMin) : Boolean(L.volMin);
      const isMax = paneId === "macd" ? Boolean(L.macdMax) : Boolean(L.volMax);
      const rightPx = Math.max(4, Math.round(width - L.plotW) + 6);
      const topPx = isMin ? Math.max(0, Math.round(top + (h - ctrlH) / 2)) : Math.max(2, Math.round(top + 2));
      const key = `${topPx}|${rightPx}|${isMin ? 1 : 0}|${isMax ? 1 : 0}|${langTag}`;
      el.hidden = false;
      if (el._paneCtrlKey === key) continue;
      el._paneCtrlKey = key;
      el.style.top = `${topPx}px`;
      el.style.right = `${rightPx}px`;
      el.classList.toggle("is-min", isMin);
      el.classList.toggle("is-max", isMax);
      const name = paneId === "macd" ? "MACD" : "Volume";
      const minBtn = el.querySelector('button[data-pane-act="min"]');
      const maxBtn = el.querySelector('button[data-pane-act="max"]');
      if (minBtn) {
        const lbl = t(isMin ? `Restore ${name} panel` : `Minimize ${name} panel`);
        minBtn.classList.toggle("is-active", isMin);
        minBtn.setAttribute("aria-pressed", String(isMin));
        minBtn.title = lbl;
        minBtn.setAttribute("aria-label", lbl);
      }
      if (maxBtn) {
        const lbl = t(isMax ? `Restore ${name} panel` : `Maximize ${name} panel`);
        maxBtn.classList.toggle("is-active", isMax);
        maxBtn.setAttribute("aria-pressed", String(isMax));
        maxBtn.title = lbl;
        maxBtn.setAttribute("aria-label", lbl);
      }
    }
  }

  for (const paneId of ["macd", "vol"]) {
    const el = paneCtrlEls[paneId];
    if (!el) continue;
    el.addEventListener("pointerdown", (e) => { e.stopPropagation(); });
    el.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-pane-act]");
      if (!btn) return;
      e.stopPropagation();
      if (_closeAllPopovers) _closeAllPopovers();
      if (btn.dataset.paneAct === "min") togglePaneMinimized(paneId);
      else if (btn.dataset.paneAct === "max") togglePaneMaximized(paneId);
    });
  }
  window.__mtgPaneLayout = () => {
    const L = lastDrawCtx ? lastDrawCtx.L : null;
    if (!L) return null;
    return {
      priceH: L.priceH,
      macdH: L.macdH,
      macdTop: L.macdTop,
      macdMin: Boolean(L.macdMin),
      macdMax: Boolean(L.macdMax),
      volH: L.volH,
      volTop: L.volTop,
      volMin: Boolean(L.volMin),
      volMax: Boolean(L.volMax),
      maximizedPane: L.maximizedPane || null,
      paneMinimized: { ...paneMinimized },
      plotW: L.plotW,
    };
  };

  function toggleMacd() {
    showMacd = !showMacd;
    lsSet("tv.showMacd", showMacd);
    if (!showMacd && maximizedPane === "macd") maximizedPane = null;
    else if (showMacd && paneMinimized.macd) {
      paneMinimized.macd = false;
      savePaneMinimized({ macd: false });
    }
    if (_closeAllPopovers && maPop && !maPop.hidden) _closeAllPopovers();
    syncButtons();
    scheduleDraw();
  }

  function fmtDivAmt(amt, cur) {
    if (!Number.isFinite(amt)) return "";
    const pref = cur === "HKD" ? "HK$" : cur === "CNY" ? "\u00a5" : cur === "USD" ? "$" : (cur ? `${cur} ` : "");
    return `${pref}${Number(amt.toFixed(4))}`;
  }

  function syncAdjBtn() {
    if (!adjBtn) return;
    const sym = activeSymbol;
    if (replayBlind || !isDividendStock(sym)) {
      adjBtn.hidden = true;
      return;
    }
    adjBtn.hidden = false;
    adjBtn.classList.remove("active", "sb-locked", "sb-muted");
    adjBtn.removeAttribute("aria-disabled");
    if (isQqSymbol(sym)) {
      adjBtn.classList.add("active", "sb-locked");
      adjBtn.setAttribute("aria-pressed", "true");
      adjBtn.setAttribute("aria-disabled", "true");
      adjBtn.title = "Daily prices are already dividend-adjusted by Tencent (qfq)";
      return;
    }
    const st = activeState;
    const divs = st && Array.isArray(st.dividends) ? st.dividends : null;
    const status = st ? st.divStatus : "idle";
    const cur = (st && st.divCurrency) || sym.currency || "";
    const on = Boolean(adjDiv);
    adjBtn.classList.toggle("active", on && status !== "error");
    adjBtn.setAttribute("aria-pressed", String(on));
    if (status === "error" && (!divs || !divs.length)) {
      adjBtn.classList.add("sb-muted");
      adjBtn.title = "Dividend history unavailable \u00b7 Click to retry";
    } else if (status === "loading" && !divs) {
      adjBtn.title = on ? "Dividend-adjusted prices \u00b7 Loading dividend history\u2026" : "Unadjusted prices \u00b7 Click to adjust for dividends";
    } else if (divs && divs.length > 0) {
      const cutoff = DAILY.length ? DAILY[DAILY.length - 1][0] : utcTodayIso();
      let appliedCnt = 0;
      let lastApplied = null;
      let nextPending = null;
      for (let i = 0; i < divs.length; i++) {
        if (divs[i][0] <= cutoff) { appliedCnt++; lastApplied = divs[i]; }
        else if (!nextPending) nextPending = divs[i];
      }
      const parts = [];
      if (lastApplied) parts.push(`${appliedCnt} dividend${appliedCnt === 1 ? "" : "s"} \u00b7 last ${lastApplied[0]}: ${fmtDivAmt(lastApplied[1], cur)}`);
      else parts.push("no past dividends");
      if (nextPending) parts.push(`next ${nextPending[0]}: ${fmtDivAmt(nextPending[1], cur)}`);
      const note = parts.join(" \u00b7 ");
      adjBtn.title = on
        ? `Dividend-adjusted prices (${note}) \u00b7 Refreshed daily \u00b7 Click for unadjusted`
        : `Unadjusted prices (${note}) \u00b7 Click to adjust for dividends`;
    } else if (divs && divs.length === 0) {
      adjBtn.title = on ? "Dividend-adjusted (no cash dividends on record) \u00b7 Click to toggle" : "Unadjusted prices (no cash dividends on record) \u00b7 Click to toggle";
    } else {
      adjBtn.title = on ? "Dividend-adjusted prices \u00b7 Click for unadjusted" : "Unadjusted prices \u00b7 Click to adjust for dividends";
    }
  }

  function applyAdjDivState() {
    autoScale = true;
    if (adjDiv && activeSymbol && needsDivAdjust(activeSymbol)) {
      ensureDividends(activeSymbol.id);
      if (isHourly(timeframe) && !dailyFullyLoaded && !dailyAbort) {
        ensureDailyHistory(activeSymbol.id);
      }
    }
    if (REAL_N > 0 || DAILY.length > 0 || HOURLY.length > 0) {
      rebuildTimeframe();
    }
    syncButtons();
    scheduleDraw();
  }

  function toggleAdjDiv() {
    const sym = activeSymbol;
    if (!isDividendStock(sym)) return;
    if (isQqSymbol(sym)) {
      if (typeof showToast === "function") showToast("CN daily prices are already dividend-adjusted (Tencent qfq)");
      return;
    }
    if (adjDiv && activeState && activeState.divStatus === "error" && (!activeState.dividends || !activeState.dividends.length)) {
      ensureDividends(sym.id, true);
      syncAdjBtn();
      return;
    }
    adjDiv = !adjDiv;
    lsSet("tv.adjDiv", adjDiv);
    applyAdjDivState();
  }

  function syncButtons() {
    const canHr = hasHourlyData();
    for (const b of tfBtns) {
      b.classList.toggle("active", b.dataset.tf === timeframe);
      const dis = !canHr && isHourly(b.dataset.tf);
      b.disabled = dis;
      b.title = dis
        ? (isFngSymbol()
            ? (activeSymbol.kind === "fng" ? "Hourly history is unavailable for daily sentiment indices" : "Hourly history is unavailable for daily on-chain indices")
            : activeSymbol.noHourly
              ? "Hourly history is unavailable for daily-fixing indices"
              : "Hourly history is unavailable for crypto market-cap indices")
        : (b.dataset.baseTitle || b.title);
    }
    for (const b of scaleBtns) b.classList.toggle("active", b.dataset.scale === scaleMode);
    if (typeof syncAndroidChartBar === "function") syncAndroidChartBar();
    const periods = getMaPeriods(timeframe);
    const maAvail = Boolean(periods);
    const maActive = maAvail && showMa && MAS.some((m) => m.enabled);
    maBtn.disabled = !maAvail;
    maBtn.classList.toggle("active", maActive);
    maBtn.setAttribute("aria-pressed", String(maActive));
    if (maCfgBtn) {
      const maCust = maAvail && isMaTfCustom(timeframe);
      maCfgBtn.disabled = !maAvail;
      maCfgBtn.classList.toggle("active", maActive);
      maCfgBtn.classList.toggle("custom", maCust);
      maCfgBtn.title = maCust ? `Configure MA periods (${timeframe} customized)` : "Configure MA periods";
    }
    if (maAvail) {
      const meta = TF_META[timeframe];
      const periodList = periods.join(", ");
      const unitLabel = meta.step === 1 ? `-${meta.unit}` : ` ${timeframe}-bar`;
      maBtn.title = `${maActive ? "Hide" : "Show"} all moving averages (${periodList}${unitLabel} SMA)`;
      for (let k = 0; k < MAS.length; k++) {
        const ma = MAS[k];
        const p = periods[k];
        ma.period = p;
        if (ma.lblEl) ma.lblEl.textContent = `${ma.name}(${p})`;
        if (!ma.btn) continue;
        ma.btn.title = meta.step === 1
          ? `Toggle ${ma.name} (${p}-${meta.unit} SMA)`
          : `Toggle ${ma.name} (${p}-bar SMA \u00b7 ${fmtUsd0.format(p * meta.step)} ${meta.unit}s)`;
      }
    } else {
      maBtn.title = "Moving averages unavailable";
    }
    macdBtn.classList.toggle("active", showMacd);
    macdBtn.setAttribute("aria-pressed", String(showMacd));
    if (autoBtn) autoBtn.classList.toggle("active", autoScale);
    syncAdjBtn();
    if (fxBtn) {
      const anyExtra = ind.bb || ind.ema || ind.vwap || ind.st || ind.rsi || ind.stoch || ind.atr;
      fxBtn.classList.toggle("active", anyExtra);
    }
    const sigAvail = timeframe === "1D";
    sigSelect.disabled = !sigAvail;
    sigSelect.value = signalMode;
    sigSelect.classList.toggle("active", sigAvail && signalMode !== "off");
    sigSelect.title = !sigAvail
      ? "Strategy signal markers (1D timeframe only)"
      : signalMode === "off"
        ? "Show daily-close strategy buy/sell markers"
        : strategyStatus || "Strategy signal markers";
    if (typeof syncMoreBtnIndicator === "function") syncMoreBtnIndicator();
  }

  function clampView(start, end) {
    let span = end - start;
    const maxSpan = maxViewSpan();
    if (span < MIN_BARS) {
      const mid = (start + end) / 2;
      start = mid - MIN_BARS / 2;
      end = mid + MIN_BARS / 2;
      span = MIN_BARS;
    }
    if (span >= maxSpan) {
      return [0, maxSpan];
    }
    const maxEnd = N + Math.max(0.5, span * 0.015);
    if (start < 0) {
      end -= start;
      start = 0;
    }
    if (end > maxEnd) {
      start -= (end - maxEnd);
      end = maxEnd;
    }
    return [Math.max(0, start), Math.min(maxEnd, end)];
  }

  let lastReadoutHtml = "";
  let readoutProbeEl = null;
  let readoutMinKey = "";
  let readoutMinRealN = -1;
  let readoutMinPx = 0;
  let readoutProbeChars = 0;

  function buildReadoutHtml(label, oStr, hStr, lStr, cStr, cls, chgCls, diffStr, pctStr, volText, extraHtml = "", tailHtml = "") {
    return (
      `<span class="date">${escHtml(label)}</span>` +
      `<span class="kv"><span class="k">O</span><span class="${cls}">${escHtml(oStr)}</span></span>` +
      `<span class="kv"><span class="k">H</span><span class="${cls}">${escHtml(hStr)}</span></span>` +
      `<span class="kv"><span class="k">L</span><span class="${cls}">${escHtml(lStr)}</span></span>` +
      `<span class="kv"><span class="k">C</span><span class="${cls}">${escHtml(cStr)}</span></span>` +
      `<span class="kv ${chgCls}">${escHtml(diffStr)} (${escHtml(pctStr)})</span>` +
      (extraHtml || `<span class="kv"><span class="k">Vol</span><span>${escHtml(volText)}</span></span>`) +
      tailHtml
    );
  }

  function measureReadoutHtml(html) {
    if (!readoutProbeEl) {
      readoutProbeEl = document.createElement("div");
      readoutProbeEl.className = "readout";
      readoutProbeEl.setAttribute("aria-hidden", "true");
      readoutProbeEl.style.cssText = "position:fixed;top:-9999px;left:0;visibility:hidden;pointer-events:none;flex-wrap:nowrap;white-space:nowrap;min-width:0;width:max-content;";
      document.body.appendChild(readoutProbeEl);
    }
    readoutProbeEl.innerHTML = html;
    return Math.ceil(readoutProbeEl.getBoundingClientRect().width);
  }

  function updateReadoutMinWidth(tf = timeframe) {
    const key = `${activeSymbol.id}|${tf}|${replayBlind ? 1 : 0}`;
    if (key !== readoutMinKey) {
      readoutMinKey = key;
      readoutMinRealN = -1;
      readoutMinPx = 0;
      readoutProbeChars = 0;
    }
    if (REAL_N === 0) {
      readoutEl.style.minWidth = "";
      readoutMinRealN = 0;
      return;
    }
    if (REAL_N === readoutMinRealN) return;
    // During Bar Replay step-by-step playback, avoid full O(N) scan + forced DOM reflow on every 120ms step;
    // updateReadout() already expands readoutMinPx if a wider string appears.
    if (replayActive && readoutMinPx > 0) {
      readoutMinRealN = REAL_N;
      return;
    }
    readoutMinRealN = REAL_N;
    const meta = TF_META[tf];
    const checkCrossYear = meta.kind !== "hourly" && ((meta.unit === "day" && meta.step > 1) || meta.unit === "week" || (meta.unit === "month" && meta.step > 1));
    let maxP = 0, minP = Infinity, maxD = 0, maxPct = 10, maxV = 0, maxSubMilV = 0, hasCrossYear = false;
    for (let i = 0; i < REAL_N; i++) {
      const b = DATA[i];
      if (b[2] > maxP) maxP = b[2];
      if (b[3] > 0 && b[3] < minP) minP = b[3];
      const prev = i > 0 ? DATA[i - 1][4] : b[1];
      const d = Math.abs(b[4] - prev);
      if (d > maxD) maxD = d;
      if (prev > 0) {
        const pc = (d / prev) * 100;
        if (pc > maxPct) maxPct = pc;
      }
      const v = b[5];
      if (v > maxV) maxV = v;
      if (v < 1e6 && v > maxSubMilV) maxSubMilV = v;
      if (checkCrossYear && !hasCrossYear && typeof b[6] === "string" && typeof b[7] === "string" && b[6].slice(0, 4) !== b[7].slice(0, 4)) hasCrossYear = true;
    }
    let sampleLbl = formatBarLabel(DATA[REAL_N - 1], tf, false);
    if (replayBlind) {
      if (meta.kind === "hourly") sampleLbl = "Thu 28/Dec 23:59";
      else if (meta.unit === "day" && meta.step === 1) sampleLbl = "Thu 28/Dec";
      else sampleLbl = "Thu 28/Dec \u2013 Thu 28/Dec";
    } else if (meta.kind === "hourly") sampleLbl = "2026-12-18 23:59";
    else if (meta.unit === "day" && meta.step === 1) sampleLbl = "2026-12-18";
    else if (meta.unit === "day" || meta.unit === "week") sampleLbl = hasCrossYear ? "2026-12-28 \u2013 2027-01-03" : "2026-12-14 \u2013 12-20";
    else if (meta.unit === "month") sampleLbl = meta.step === 1 ? "2026-12" : hasCrossYear ? "2026-10-01 \u2013 2027-03-31" : "2026-01-01 \u2013 06-30";
    else sampleLbl = "2026";
    const pickLongest = (a, b) => (b.length > a.length ? b : a);
    let pStr = fmtPrice(maxP, maxP);
    let diffStr = fmtPriceSigned(-maxD, maxP);
    if (Number.isFinite(minP) && minP < maxP) {
      pStr = pickLongest(pStr, fmtPrice(minP, minP));
      diffStr = pickLongest(diffStr, fmtPriceSigned(-minP, minP));
      if (activeSymbol.kind === "mcap" && minP < 1e12 && maxP >= 1e12) {
        pStr = pickLongest(pStr, fmtPrice(999.99e9, 999.99e9));
        diffStr = pickLongest(diffStr, fmtPriceSigned(-999.99e9, 999.99e9));
      }
      if (minP < 1 && maxP >= 1) {
        pStr = pickLongest(pStr, fmtPrice(0.9999, 0.9999));
      }
    }
    const pctStr = fmtPctChange(-maxPct);
    const volText = hasVolume()
      ? pickLongest(fmtVol(maxV, true), fmtVol(maxSubMilV, true))
      : "\u2014";
    const html = buildReadoutHtml(sampleLbl, pStr, pStr, pStr, pStr, "down", "down", diffStr, pctStr, volText);
    const measured = measureReadoutHtml(html);
    if (measured > readoutMinPx) {
      readoutMinPx = measured;
      readoutProbeChars = sampleLbl.length + pStr.length * 4 + diffStr.length + pctStr.length + volText.length;
      readoutEl.style.minWidth = `min(${readoutMinPx}px, 100%)`;
    }
  }

  function updateReadout(idx) {
    if (REAL_N === 0) return;
    const i = idx == null ? REAL_N - 1 : Math.max(0, Math.min(N - 1, idx));
    const isEst = i >= REAL_N;
    const bar = DATA[i];
    let [, o, h, l, c, v] = bar;
    const label = formatBarLabel(bar, timeframe, false);
    // displayedActiveQuote tracks the 1D daily quote (shared with tab title & watchlist),
    // so only apply it to the 1D last bar; other timeframes show their own bar's OHLC and change.
    const q = timeframe === "1D" && !replayActive && !isEst && i === REAL_N - 1 && displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id
      ? displayedActiveQuote
      : null;
    let prevClose, diff, pct;
    if (q) {
      if (Number.isFinite(q.price) && q.price > 0) {
        c = q.price;
        if (c > h) h = c;
        if (c < l) l = c;
      }
      prevClose = q.prevClose;
      diff = q.diff;
      pct = q.pct;
    } else {
      prevClose = i > 0 ? DATA[i - 1][4] : o;
      diff = c - prevClose;
      pct = prevClose > 0 ? (diff / prevClose) * 100 : 0;
    }
    const cls = isEst ? (Math.abs(c - o) < 1e-14 ? "" : c > o ? "up" : "down") : c >= o ? "up" : "down";
    const chgCls = isEst ? pctChangeClass(pct, "est-muted") : pctChangeClass(pct);
    const pctStr = fmtPctChange(pct);
    const ref = Math.max(Math.abs(o), Math.abs(h), Math.abs(l), Math.abs(c), Math.abs(Number.isFinite(prevClose) ? prevClose : 0));
    const oStr = fmtPrice(o, ref);
    const hStr = fmtPrice(h, ref);
    const lStr = fmtPrice(l, ref);
    const cStr = fmtPrice(c, ref);
    const volText = isEst ? "\u2014" : fmtVol(v, true);
    const diffStr = fmtPriceSigned(diff, ref);
    let extraHtml = "";
    let tailHtml = "";
    if (!replayBlind && activeSymbol.kind === "fng") {
      const rTxt = fngRating(c);
      const rCls = fngRatingClass(c);
      if (rTxt) extraHtml = `<span class="kv"><span class="k">Zone</span><span class="${rCls}">${rTxt}</span></span>`;
    } else if (!replayBlind && !replayActive && !isEst && (idx == null || i === REAL_N - 1) && typeof visibleWlExt === "function") {
      const refQ = q
        ? { px: q.price, status: q.status || "", regDate: q.regDate || "" }
        : { px: c, status: "", regDate: "" };
      const hlExt = visibleWlExt(activeSymbol, refQ);
      if (hlExt && hlExt.tag === "HL") {
        const hlPxTxt = fmtPrice(hlExt.px, Math.max(hlExt.px, c));
        const hlPctTxt = fmtPctChange(hlExt.chgPct);
        const hlCls = pctChangeClass(hlExt.chgPct);
        const hlTip = typeof formatHlExtTooltip === "function" ? formatHlExtTooltip(hlExt, hlPxTxt, hlPctTxt) : `Hyperliquid 24/7: ${hlPxTxt} (${hlPctTxt})`;
        tailHtml = `<span class="kv ro-hl" title="${escHtml(hlTip)}"><span class="ro-hl-tag">HL</span><span>${escHtml(hlPxTxt)}</span><span class="${hlCls}">(${escHtml(hlPctTxt)})</span></span>`;
      }
    }
    const html = buildReadoutHtml(label, oStr, hStr, lStr, cStr, cls, chgCls, diffStr, pctStr, volText, extraHtml, tailHtml);
    if (html !== lastReadoutHtml) {
      lastReadoutHtml = html;
      readoutEl.innerHTML = html;
      const chars = label.length + oStr.length + hStr.length + lStr.length + cStr.length + diffStr.length + pctStr.length + volText.length;
      if (chars > readoutProbeChars) {
        const measured = measureReadoutHtml(html);
        if (measured > readoutMinPx) {
          readoutMinPx = measured;
          readoutProbeChars = chars;
          readoutEl.style.minWidth = `min(${readoutMinPx}px, 100%)`;
        }
      }
    }
  }

  function layout() {
    const showVolPane = canShowVolumePane();
    const showMacdPane = Boolean(showMacd);
    let activeMax = null;
    if (maximizedPane === "macd" && showMacdPane) activeMax = "macd";
    else if (maximizedPane === "vol" && showVolPane) activeMax = "vol";

    const hasDualAxis = !activeMax && !replayBlind && compareList.length > 0 && scaleMode !== "pct";
    const cmpAxisW = hasDualAxis ? CMP_AXIS_W : 0;
    const plotW = Math.max(40, width - RIGHT_AXIS_W - cmpAxisW);

    if (activeMax) {
      const topY = 4;
      const maxH = Math.max(100, height - topY - BOTTOM_AXIS_H);
      const maxBottom = topY + maxH;
      const zeroBox = { top: topY, h: 0, bottom: topY };
      const box = {
        vol: { ...zeroBox },
        macd: { ...zeroBox },
        rsi: { ...zeroBox },
        stoch: { ...zeroBox },
        atr: { ...zeroBox },
      };
      box[activeMax] = { top: topY, h: maxH, bottom: maxBottom };
      return {
        plotX: 0,
        plotW,
        avail: maxH,
        topY,
        priceTop: topY,
        priceH: 0,
        priceBottom: topY,
        volTop: box.vol.top,
        volH: box.vol.h,
        volBottom: box.vol.bottom,
        macdTop: box.macd.top,
        macdH: box.macd.h,
        macdBottom: box.macd.bottom,
        rsiTop: box.rsi.top,
        rsiH: box.rsi.h,
        rsiBottom: box.rsi.bottom,
        stochTop: box.stoch.top,
        stochH: box.stoch.h,
        stochBottom: box.stoch.bottom,
        atrTop: box.atr.top,
        atrH: box.atr.h,
        atrBottom: box.atr.bottom,
        dividers: [],
        subPanes: [{ id: activeMax, top: topY, h: maxH, bottom: maxBottom, minimized: false, maximized: true }],
        axisX: plotW,
        cmpAxisX: width,
        cmpAxisW: 0,
        axisY: maxBottom,
        maximizedPane: activeMax,
        macdMin: false,
        volMin: false,
        macdMax: activeMax === "macd",
        volMax: activeMax === "vol",
      };
    }

    const totalH = Math.max(140, height - TOP_PAD - BOTTOM_AXIS_H);
    const minStripH = (typeof isAndroidApp === "function" && isAndroidApp()) ? 28 : 24;
    const defs = [];
    const onlyVol = showVolPane && !showMacdPane && !ind.rsi && !ind.stoch && !ind.atr;
    if (showMacdPane) defs.push({ id: "macd", frac: paneFracs.macd, min: 48, minimized: Boolean(paneMinimized.macd) });
    if (showVolPane) defs.push({ id: "vol", frac: onlyVol ? Math.max(paneFracs.vol, VOL_FRAC) : paneFracs.vol, min: 32, minimized: Boolean(paneMinimized.vol) });
    if (ind.rsi) defs.push({ id: "rsi", frac: paneFracs.rsi, min: 44, minimized: false });
    if (ind.stoch) defs.push({ id: "stoch", frac: paneFracs.stoch, min: 44, minimized: false });
    if (ind.atr) defs.push({ id: "atr", frac: paneFracs.atr, min: 44, minimized: false });

    const gaps = defs.length * PANE_GAP;
    const avail = Math.max(80, totalH - gaps);
    let fixedMinH = 0;
    for (const d of defs) if (d.minimized) fixedMinH += minStripH;
    const flexAvail = Math.max(60, avail - fixedMinH);
    const minPriceH = Math.max(70, Math.round(flexAvail * 0.30));
    const subSum = defs.reduce((a, d) => a + (d.minimized ? 0 : d.frac), 0);
    const maxSubFrac = Math.max(0, 1 - minPriceH / flexAvail);
    const scale = subSum > maxSubFrac && subSum > 0 ? maxSubFrac / subSum : 1;

    let usedSub = 0;
    const subHeights = {};
    for (const d of defs) {
      const h = d.minimized ? minStripH : Math.max(d.min, Math.round(flexAvail * d.frac * scale));
      subHeights[d.id] = h;
      usedSub += h;
    }
    const priceH = Math.max(60, avail - usedSub);
    const priceTop = TOP_PAD;
    const priceBottom = priceTop + priceH;

    let curY = priceBottom;
    let prevFlexId = "price";
    const dividers = [];
    const subPanes = [];
    const box = {
      vol: { top: priceBottom, h: 0, bottom: priceBottom },
      macd: { top: priceBottom, h: 0, bottom: priceBottom },
      rsi: { top: priceBottom, h: 0, bottom: priceBottom },
      stoch: { top: priceBottom, h: 0, bottom: priceBottom },
      atr: { top: priceBottom, h: 0, bottom: priceBottom },
    };
    for (const d of defs) {
      const h = subHeights[d.id];
      dividers.push({ y: curY + PANE_GAP / 2, above: prevFlexId, below: d.id, resizable: !d.minimized });
      const top = curY + PANE_GAP;
      const bottom = top + h;
      box[d.id] = { top, h, bottom };
      subPanes.push({ id: d.id, top, h, bottom, minimized: d.minimized, maximized: false });
      curY = bottom;
      if (!d.minimized) prevFlexId = d.id;
    }
    return {
      plotX: 0,
      plotW,
      avail: flexAvail,
      topY: priceTop,
      priceTop,
      priceH,
      priceBottom,
      volTop: box.vol.top,
      volH: box.vol.h,
      volBottom: box.vol.bottom,
      macdTop: box.macd.top,
      macdH: box.macd.h,
      macdBottom: box.macd.bottom,
      rsiTop: box.rsi.top,
      rsiH: box.rsi.h,
      rsiBottom: box.rsi.bottom,
      stochTop: box.stoch.top,
      stochH: box.stoch.h,
      stochBottom: box.stoch.bottom,
      atrTop: box.atr.top,
      atrH: box.atr.h,
      atrBottom: box.atr.bottom,
      dividers,
      subPanes,
      axisX: plotW,
      cmpAxisX: hasDualAxis ? plotW + RIGHT_AXIS_W : width,
      cmpAxisW,
      axisY: curY,
      maximizedPane: null,
      macdMin: Boolean(showMacdPane && paneMinimized.macd),
      volMin: Boolean(showVolPane && paneMinimized.vol),
      macdMax: false,
      volMax: false,
    };
  }

  function niceLinearTicks(minVal, maxVal, targetCount) {
    const span = maxVal - minVal;
    if (!(span > 0)) return [minVal];
    const rough = span / Math.max(2, targetCount);
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / mag;
    let step;
    if (norm <= 1.2) step = 1 * mag;
    else if (norm <= 2.2) step = 2 * mag;
    else if (norm <= 2.8) step = 2.5 * mag;
    else if (norm <= 5.5) step = 5 * mag;
    else step = 10 * mag;

    const first = Math.ceil(minVal / step) * step;
    const ticks = [];
    for (let t = first; t <= maxVal + step * 1e-6; t += step) {
      ticks.push(Number(t.toPrecision(10)));
    }
    return ticks;
  }

  function niceLogTicks(minVal, maxVal, priceH) {
    const loExp = Math.floor(Math.log10(minVal));
    const hiExp = Math.ceil(Math.log10(maxVal));
    const decades = Math.log10(maxVal / minVal);
    let mults;
    if (decades > 2.2) mults = [1, 2, 5];
    else if (decades > 1.0) mults = [1, 1.5, 2, 3, 5, 7];
    else return niceLinearTicks(minVal, maxVal, Math.floor(priceH / 52));

    const ticks = [];
    for (let e = loExp; e <= hiExp; e++) {
      const base = Math.pow(10, e);
      for (const m of mults) {
        const v = m * base;
        if (v >= minVal && v <= maxVal) ticks.push(Number(v.toPrecision(6)));
      }
    }
    // Filter out ticks that would sit too close vertically.
    const logMin = Math.log10(minVal);
    const logMax = Math.log10(maxVal);
    const kept = [];
    let lastY = Infinity;
    for (const v of ticks) {
      const y = priceH - ((Math.log10(v) - logMin) / (logMax - logMin)) * priceH;
      if (lastY - y >= 26) {
        kept.push(v);
        lastY = y;
      }
    }
    return kept;
  }

  function computePriceBounds(i0, i1) {
    if (!replayBlind && activeSymbol && activeSymbol.kind === "fng" && scaleMode === "linear") {
      return { lo: 0, hi: 100, hasClippedOutlier: false };
    }
    let lo = Infinity;
    let hi = -Infinity;
    let hasClippedOutlier = false;
    const skipOutlier = Boolean(activeSymbol && activeSymbol.kind === "fng");

    for (let i = i0; i <= i1; i++) {
      const [, o, h, l, c] = DATA[i];
      const bodyLo = Math.min(o, c);
      const bodyHi = Math.max(o, c);
      const aInfo = activeAnomMap.get(i);
      const showRawOutlier = Boolean(aInfo && aInfo.hasPrice && !aInfo.allFixed);
      // Ignore extreme single-day glitch wicks (e.g. Coinbase's 2017-04-15 $0.06 low)
      // when auto-scaling the Y axis unless the user explicitly toggled anomaly fix OFF.
      const lowOutlier = !skipOutlier && !showRawOutlier && l < bodyLo * 0.2;
      const highOutlier = !skipOutlier && !showRawOutlier && h > bodyHi * 5.0;
      const effLo = lowOutlier ? bodyLo : l;
      const effHi = highOutlier ? bodyHi : h;
      if (lowOutlier || highOutlier) hasClippedOutlier = true;
      if (effLo < lo) lo = effLo;
      if (effHi > hi) hi = effHi;
    }

    if (!isFinite(lo) || !isFinite(hi)) return { lo: 0, hi: 1, hasClippedOutlier: false };

    if (scaleMode === "log") {
      const safeLo = Math.max(lo, skipOutlier ? 1 : 1e-12);
      const safeHi = Math.max(hi, safeLo * 1.01);
      const logLo = Math.log10(safeLo);
      const logHi = Math.log10(safeHi);
      const pad = Math.max(0.02, (logHi - logLo) * 0.08);
      return {
        lo: Math.pow(10, logLo - pad),
        hi: Math.pow(10, logHi + pad),
        hasClippedOutlier,
      };
    }

    const span = hi - lo || hi * 0.05 || 1;
    const pad = span * 0.07;
    return { lo: Math.max(0, lo - pad), hi: hi + pad, hasClippedOutlier };
  }

  function drawPill(x, y, w, h, text, bg, fg, targetCtx = ctx) {
    targetCtx.fillStyle = bg;
    targetCtx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    targetCtx.fillStyle = fg;
    targetCtx.textBaseline = "middle";
    targetCtx.fillText(text, Math.round(x + w / 2), Math.round(y + h / 2) + 0.5, Math.max(12, Math.round(w) - 4));
  }

  function activeLoadState() {
    if (isHourly(timeframe)) return { err: hourlyError, prog: hourlyProgress };
    return { err: dailyError, prog: dailyProgress };
  }

  function updateOverlay() {
    if (replayLoading) {
      overlayEl.classList.add("visible");
      overlayTextEl.textContent = replayBlind ? "Loading blind replay\u2026" : `Loading random replay (${activeSymbol.label})\u2026`;
      overlayRetryBtn.hidden = true;
      return;
    }
    if (N > 0) {
      overlayEl.classList.remove("visible");
      return;
    }
    overlayEl.classList.add("visible");
    if (replayActive && replayCutoffTs !== null && isHourly(timeframe)) {
      overlayTextEl.textContent = hourlyAbort
        ? (replayBlind ? "Loading hourly blind replay\u2026" : (hourlyProgress || `Loading ${activeSymbol.label} ${timeframe} candles\u2026`))
        : "Hourly data unavailable for this replay date \u2014 switch to 1D or higher";
      overlayRetryBtn.hidden = true;
      return;
    }
    if (replayBlind) {
      overlayTextEl.textContent = "Loading blind replay\u2026";
      overlayRetryBtn.hidden = true;
      return;
    }
    if (!isSpotSymbol() && !(isHourly(timeframe) && hasHourlyData())) {
      overlayTextEl.textContent = `No embedded data for ${activeSymbol.label} \u2014 run update_crypto_data.py and build_market_charts.py.`;
      overlayRetryBtn.hidden = true;
      return;
    }
    const { err, prog } = activeLoadState();
    if (err) {
      overlayTextEl.textContent = err;
      overlayRetryBtn.hidden = false;
    } else {
      overlayTextEl.textContent = prog || `Loading ${activeSymbol.label} ${timeframe} candles from ${activeSymbol.source}\u2026`;
      overlayRetryBtn.hidden = true;
    }
  }

  function getProjWavePivotGeom(dc) {
    if (!dc || REAL_N <= 0 || REAL_N >= N || !projEnabled || projWave === DEFAULT_PROJ_WAVE) return null;
    if (replayActive && replayCutoffTs !== null) return null;
    const eff = projForTf(timeframe);
    if (!eff.pivots || Math.abs(eff.pct) < 1e-12 || eff.target === null) return null;
    const basePrice = DATA[REAL_N - 1][4];
    if (!Number.isFinite(basePrice) || basePrice <= 0 || !Number.isFinite(eff.target) || eff.target <= 0) return null;
    const logRatio = Math.log(eff.target / basePrice);
    if (!Number.isFinite(logRatio) || Math.abs(logRatio) < 1e-12) return null;
    const dir = eff.pct > 0 ? 1 : -1;
    const L = dc.L;
    const m = eff.pivots.length;
    const pts = [];
    for (let i = 0; i < m; i++) {
      const pv = eff.pivots[i];
      const idx = REAL_N - 1 + pv.k;
      const inData = idx >= REAL_N && idx < N;
      const price = inData ? DATA[idx][4] : basePrice * Math.exp(Math.max(-20, Math.min(20, logRatio * pv.p)));
      const x = dc.idxToX(idx);
      const y = dc.priceToY(price);
      const above = dir > 0 ? pv.isPeak : !pv.isPeak;
      const lblY = Math.max(L.priceTop + 10, Math.min(L.priceBottom - 10, y + (above ? -13 : 13)));
      const adjustable = i < m - 1 && inData;
      pts.push({ pi: i, pv, idx, k: pv.k, u: pv.u, p: pv.p, label: pv.label, isPeak: pv.isPeak, above, inData, price, x, y, lblY, adjustable });
    }
    return { eff, basePrice, target: eff.target, logRatio, dir, pts };
  }

  function hitTestProjWavePivot(x, y, dc) {
    if (!dc || activeTool !== "select") return -1;
    const L = dc.L;
    if (L.priceH <= 0 || x < 0 || x > L.plotW || y < L.priceTop - 8 || y > L.priceBottom + 8) return -1;
    const g = getProjWavePivotGeom(dc);
    if (!g) return -1;
    let bestPi = -1;
    let bestD = 13;
    for (const pt of g.pts) {
      if (!pt.adjustable) continue;
      if (pt.x < -12 || pt.x > L.plotW + 12) continue;
      const dHandle = Math.hypot(x - pt.x, y - pt.y);
      const dLabel = Math.hypot(x - pt.x, y - pt.lblY);
      const d = Math.min(dHandle, dLabel);
      if (d <= bestD) {
        bestD = d;
        bestPi = pt.pi;
      }
    }
    return bestPi;
  }
