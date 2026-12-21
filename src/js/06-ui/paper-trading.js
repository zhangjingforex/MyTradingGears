
  // Paper Trading (Bar Replay simulator — fresh per Random Replay session)
  function createFreshPaperState(bal = paperStartBalance) {
    const start = Number.isFinite(bal) && bal >= 100 ? bal : PAPER_DEFAULT_BALANCE;
    return {
      startBalance: start,
      realizedPnl: 0,
      peakEquity: start,
      maxDdPct: 0,
      nextId: 1,
      pos: null,
      orders: [],
      trades: [],
      fills: [],
      undoStack: [],
    };
  }

  function paperDispScale() {
    return replayBlind && Number.isFinite(replayPriceScale) && replayPriceScale > 0 ? replayPriceScale : 1;
  }

  function paperDispPrice(rawP) {
    return rawP * paperDispScale();
  }

  function paperRawFromDisp(dispP) {
    return dispP / paperDispScale();
  }

  function paperDispQty(rawQty) {
    return rawQty / paperDispScale();
  }

  function paperNumStr(dispP) {
    if (!Number.isFinite(dispP) || dispP <= 0) return "";
    const dec = replayBlind ? 2 : priceDecimalsFor(activeSymbol, dispP);
    return dispP.toFixed(dec);
  }

  function fmtPaperUsd(v, signed = false) {
    if (!Number.isFinite(v)) return "$0.00";
    const s = signed ? (v > 1e-6 ? "+" : v < -1e-6 ? "\u2212" : "") : (v < -1e-6 ? "\u2212" : "");
    return s + "$" + fmtUsd2.format(Math.abs(v));
  }

  function fmtPaperUsdShort(v, signed = false) {
    if (!Number.isFinite(v)) return "$0";
    const s = signed ? (v > 1e-6 ? "+" : v < -1e-6 ? "\u2212" : "") : (v < -1e-6 ? "\u2212" : "");
    return s + "$" + fmtUsd0.format(Math.round(Math.abs(v)));
  }

  function fmtPaperQty(dispQty) {
    if (!Number.isFinite(dispQty) || dispQty <= 0) return "0 u";
    if (dispQty >= 1000) return fmtUsd0.format(Math.round(dispQty)) + " u";
    if (dispQty >= 10) return formatNumWithDec(dispQty, 2) + " u";
    return formatNumWithDec(dispQty, 4) + " u";
  }

  function paperFmtDate(iso, ts) {
    if (replayBlind) {
      if (isHourly(timeframe) && Number.isFinite(ts)) return fmtBlindHourTs(ts, true);
      return fmtBlindDayIso(iso || (Number.isFinite(ts) ? isoFromTs(ts).slice(0, 10) : ""));
    }
    if (isHourly(timeframe) && Number.isFinite(ts)) return formatLocalDateTime(ts);
    return iso || (Number.isFinite(ts) ? isoFromTs(ts).slice(0, 10) : "");
  }

  function paperCurrentBarMeta() {
    if (!replayActive || replayLoading || REAL_N === 0) return null;
    const bar = DATA[REAL_N - 1];
    const dispMark = bar[4];
    const scale = paperDispScale();
    const rawMark = dispMark / scale;
    const ts = replayBarEndTs(bar, timeframe);
    const iso = isHourly(timeframe)
      ? isoFromTs(ts).slice(0, 10)
      : ((typeof bar[7] === "string" && bar[7].length >= 10) ? bar[7] : bar[0]);
    return { rawMark, dispMark, iso, ts };
  }

  function paperEquity(rawMark) {
    const pos = paper.pos;
    const unrl = pos && Number.isFinite(rawMark) ? pos.side * (rawMark - pos.avgPrice) * pos.qty : 0;
    const eq = paper.startBalance + paper.realizedPnl + unrl;
    const usedMargin = pos ? pos.qty * pos.avgPrice : 0;
    const avail = Math.max(0, eq - usedMargin);
    return { eq, unrl, usedMargin, avail };
  }

  function updatePaperDrawdown(eq) {
    if (!Number.isFinite(eq)) return;
    const clampedEq = Math.max(0, eq);
    if (clampedEq > paper.peakEquity) paper.peakEquity = clampedEq;
    if (paper.peakEquity > 0) {
      const dd = Math.min(100, ((paper.peakEquity - clampedEq) / paper.peakEquity) * 100);
      if (dd > paper.maxDdPct) paper.maxDdPct = dd;
    }
  }

  function clonePaperCore() {
    return {
      startBalance: paper.startBalance,
      realizedPnl: paper.realizedPnl,
      peakEquity: paper.peakEquity,
      maxDdPct: paper.maxDdPct,
      nextId: paper.nextId,
      pos: paper.pos ? { ...paper.pos } : null,
      orders: paper.orders.map((o) => ({ ...o })),
      trades: paper.trades.map((t) => ({ ...t })),
      fills: paper.fills.map((f) => ({ ...f })),
    };
  }

  function restorePaperCore(snap) {
    paper.startBalance = snap.startBalance;
    paper.realizedPnl = snap.realizedPnl;
    paper.peakEquity = snap.peakEquity;
    paper.maxDdPct = snap.maxDdPct;
    paper.nextId = snap.nextId;
    paper.pos = snap.pos ? { ...snap.pos } : null;
    paper.orders = snap.orders.map((o) => ({ ...o }));
    paper.trades = snap.trades.map((t) => ({ ...t }));
    paper.fills = snap.fills.map((f) => ({ ...f }));
  }

  function pushPaperUndo(cutoffTs, cutoffHourly) {
    if (cutoffTs === null) return;
    paper.undoStack.push({ cutoffTs, cutoffHourly: Boolean(cutoffHourly), snap: clonePaperCore() });
    if (paper.undoStack.length > 1000) paper.undoStack.shift();
  }

  function rewindPaperTo(newCutoffTs, newCutoffHourly) {
    if (newCutoffTs === null) return;
    let exactMatch = null;
    let oldestPopped = null;
    while (paper.undoStack.length > 0) {
      const top = paper.undoStack[paper.undoStack.length - 1];
      if (top.cutoffTs > newCutoffTs || (top.cutoffTs === newCutoffTs && top.cutoffHourly && !newCutoffHourly)) {
        oldestPopped = paper.undoStack.pop();
      } else if (top.cutoffTs === newCutoffTs && top.cutoffHourly === Boolean(newCutoffHourly)) {
        exactMatch = paper.undoStack.pop();
        break;
      } else {
        break;
      }
    }
    const chosen = exactMatch || (paper.undoStack.length > 0 ? paper.undoStack[paper.undoStack.length - 1] : oldestPopped);
    if (chosen) {
      restorePaperCore(chosen.snap);
    }
    const maxTs = newCutoffHourly ? newCutoffTs : (newCutoffTs + DAY_SEC - 1);
    let pruned = false;
    if (paper.pos && paper.pos.entryTs > maxTs) { paper.pos = null; pruned = true; }
    const origOrdLen = paper.orders.length;
    paper.orders = paper.orders.filter((o) => o.createdTs <= maxTs);
    if (paper.orders.length !== origOrdLen) pruned = true;
    paper.fills = paper.fills.filter((f) => f.ts <= maxTs);
    const prevLen = paper.trades.length;
    paper.trades = paper.trades.filter((t) => t.exitTs <= maxTs);
    if (paper.trades.length !== prevLen) pruned = true;
    if (pruned || !exactMatch) {
      let runningEq = paper.startBalance;
      let peak = paper.startBalance;
      let maxDd = 0;
      let real = 0;
      for (const t of paper.trades) {
        real += t.pnl;
        runningEq = Math.max(0, paper.startBalance + real);
        if (runningEq > peak) peak = runningEq;
        if (peak > 0) maxDd = Math.max(maxDd, Math.min(100, ((peak - runningEq) / peak) * 100));
      }
      paper.realizedPnl = real;
      paper.peakEquity = peak;
      paper.maxDdPct = maxDd;
      const meta = paperCurrentBarMeta();
      if (meta) updatePaperDrawdown(paperEquity(meta.rawMark).eq);
    }
  }

  function setPaperPickTarget(target) {
    paperPickTarget = paperPickTarget === target ? null : target;
    for (const b of ptPickBtns) {
      b.classList.toggle("active", Boolean(paperPickTarget && b.dataset.ptpick === paperPickTarget));
    }
    if (paperPickTarget) {
      const names = { entry: "Entry", sl: "Stop Loss", tp: "Take Profit", "pos-sl": "Position SL", "pos-tp": "Position TP" };
      showToast(`Click chart price pane to set ${names[paperPickTarget] || "price"} (Esc to cancel)`);
    }
  }

  function applyPaperPickedPrice(dispP) {
    const tgt = paperPickTarget;
    setPaperPickTarget(null);
    if (!tgt || !Number.isFinite(dispP) || dispP <= 0) return;
    const val = paperNumStr(dispP);
    if (tgt === "entry" && ptPriceIn) {
      ptPriceIn.value = val;
      if (paperOrderType === "market") setPaperOrderType("limit");
      renderPaperPanel();
    } else if (tgt === "sl" && ptSlIn) {
      ptSlIn.value = val;
    } else if (tgt === "tp" && ptTpIn) {
      ptTpIn.value = val;
    } else if (tgt === "pos-sl" && ptPosSlIn) {
      ptPosSlIn.value = val;
      applyPaperPositionSlTp();
    } else if (tgt === "pos-tp" && ptPosTpIn) {
      ptPosTpIn.value = val;
      applyPaperPositionSlTp();
    }
  }

  function setPaperOrderType(ot) {
    if (ot !== "market" && ot !== "limit" && ot !== "stop") return;
    paperOrderType = ot;
    if (ptOrdTypeEl) {
      ptOrdTypeEl.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.ot === ot));
    }
    if (ptPriceRow) ptPriceRow.hidden = ot === "market";
    if (ptPriceLbl) ptPriceLbl.textContent = ot === "limit" ? "Limit Price" : "Stop Price";
    renderPaperPanel();
  }

  function capturePaperPrevSideState() {
    if (!sidePanel) return;
    const curTab = sideTabBtns.find((b) => b.classList.contains("active"))?.dataset.stab || "wl";
    paperPrevSideState = {
      open: !sidePanel.hidden,
      tab: normalizeSideTab(curTab),
      width: sidePanel.style.width || "",
    };
  }

  function openPaperPanelForReplay(autoOpen = true) {
    if (sideTabPt) sideTabPt.hidden = false;
    if (rpPaperBtn) rpPaperBtn.hidden = false;
    if (autoOpen && !IS_EMBED && sidePanel) {
      if (paperPrevSideState === null) capturePaperPrevSideState();
      openSidePanel("pt", false, false);
    } else {
      renderPaperPanel(true);
    }
    syncReplayBtns();
  }

  function teardownPaperForExit() {
    setPaperPickTarget(null);
    paper = createFreshPaperState(paperStartBalance);
    if (ptPriceIn) ptPriceIn.value = "";
    if (ptSlIn) ptSlIn.value = "";
    if (ptTpIn) ptTpIn.value = "";
    if (sideTabPt) sideTabPt.hidden = true;
    if (rpPaperBtn) { rpPaperBtn.hidden = true; rpPaperBtn.classList.remove("active"); }
    const prev = paperPrevSideState;
    paperPrevSideState = null;
    if (sidePanel) {
      const onPt = sideTabPt && sideTabPt.classList.contains("active");
      if (prev) {
        sidePanel.style.width = prev.width;
        if (onPt || !sidePanel.hidden) {
          if (prev.open) openSidePanel(prev.tab, false, false);
          else closeSidePanel(false);
        }
      } else if (onPt && !sidePanel.hidden) {
        openSidePanel("wl", false, false);
      }
    }
  }

  function resetPaperSession(bal = paperStartBalance, withConfirm = false) {
    const doReset = () => {
      setPaperPickTarget(null);
      paperStartBalance = Number.isFinite(bal) && bal >= 100 ? bal : PAPER_DEFAULT_BALANCE;
      paper = createFreshPaperState(paperStartBalance);
      if (ptStartBalIn) ptStartBalIn.value = String(Math.round(paperStartBalance));
      if (ptPriceIn) ptPriceIn.value = "";
      if (ptSlIn) ptSlIn.value = "";
      if (ptTpIn) ptTpIn.value = "";
      renderPaperPanel(true);
      scheduleDraw();
      if (withConfirm) showToast(`Paper account reset to ${fmtPaperUsdShort(paperStartBalance)}`);
    };
    if (withConfirm && (paper.pos || paper.orders.length || paper.trades.length)) {
      openConfirmModal({
        title: "Reset paper trading session?",
        message: "This clears your open position, pending orders, and trade history for this replay.",
        preview: `Starting balance: ${fmtPaperUsdShort(bal)}`,
        okLabel: "Reset",
        onConfirm: doReset,
      });
      return;
    }
    doReset();
  }

  function validatePaperSlTp(side, refRaw, slRaw, tpRaw) {
    if (slRaw !== null) {
      if (!Number.isFinite(slRaw) || slRaw <= 0) return "Invalid Stop Loss price";
      if (side === 1 && slRaw >= refRaw) return "Long Stop Loss must be below entry price";
      if (side === -1 && slRaw <= refRaw) return "Short Stop Loss must be above entry price";
    }
    if (tpRaw !== null) {
      if (!Number.isFinite(tpRaw) || tpRaw <= 0) return "Invalid Take Profit price";
      if (side === 1 && tpRaw <= refRaw) return "Long Take Profit must be above entry price";
      if (side === -1 && tpRaw >= refRaw) return "Short Take Profit must be below entry price";
    }
    return null;
  }

  function closePaperPosition(rawPrice, iso, ts, reason = "Close", action = "CLOSE", frac = 1) {
    const pos = paper.pos;
    if (!pos || !Number.isFinite(rawPrice) || rawPrice <= 0) return null;
    const f = Math.max(0, Math.min(1, frac));
    const closeQty = f >= 0.9999 ? pos.qty : pos.qty * f;
    if (closeQty <= 0) return null;
    const pnl = pos.side * (rawPrice - pos.avgPrice) * closeQty;
    const pnlPct = pos.avgPrice > 0 ? pos.side * (rawPrice / pos.avgPrice - 1) * 100 : 0;
    paper.realizedPnl += pnl;
    const trd = {
      id: paper.nextId++,
      side: pos.side,
      qty: closeQty,
      entryPrice: pos.avgPrice,
      exitPrice: rawPrice,
      entryTs: pos.entryTs,
      entryIso: pos.entryIso,
      exitTs: ts,
      exitIso: iso,
      pnl,
      pnlPct,
      reason: f < 0.9999 ? "Partial" : reason,
    };
    paper.trades.push(trd);
    paper.fills.push({
      id: paper.nextId++,
      side: -pos.side,
      action: f < 0.9999 ? "PARTIAL" : action,
      price: rawPrice,
      qty: closeQty,
      ts,
      iso,
      pnl,
    });
    if (f >= 0.9999) {
      paper.pos = null;
    } else {
      pos.qty -= closeQty;
    }
    updatePaperDrawdown(paperEquity(rawPrice).eq);
    return trd;
  }

  function executePaperFill(side, rawPrice, targetNotional, iso, ts, opts = {}) {
    if (!Number.isFinite(rawPrice) || rawPrice <= 0 || !Number.isFinite(targetNotional) || targetNotional <= 0) return null;
    const { eq, avail } = paperEquity(rawPrice);
    if (!paper.pos) {
      if (eq <= 0 || avail < 1) {
        if (!opts.silent) showToast("Insufficient equity — click Reset to restart");
        return null;
      }
      const notional = Math.min(targetNotional, avail);
      const qty = notional / rawPrice;
      paper.pos = {
        side,
        qty,
        avgPrice: rawPrice,
        entryTs: ts,
        entryIso: iso,
        sl: opts.sl ?? null,
        tp: opts.tp ?? null,
      };
      paper.fills.push({
        id: paper.nextId++,
        side,
        action: opts.action || "OPEN",
        price: rawPrice,
        qty,
        ts,
        iso,
        pnl: null,
      });
      updatePaperDrawdown(paperEquity(rawPrice).eq);
      return { kind: "open", side, price: rawPrice, notional };
    }

    if (paper.pos.side === side) {
      if (avail < 1) {
        if (!opts.silent) showToast("100% of equity is already deployed");
        return null;
      }
      const addNotional = Math.min(targetNotional, avail);
      const addQty = addNotional / rawPrice;
      const newQty = paper.pos.qty + addQty;
      paper.pos.avgPrice = (paper.pos.qty * paper.pos.avgPrice + addQty * rawPrice) / newQty;
      paper.pos.qty = newQty;
      if (opts.sl != null) paper.pos.sl = opts.sl;
      if (opts.tp != null) paper.pos.tp = opts.tp;
      paper.fills.push({
        id: paper.nextId++,
        side,
        action: opts.action || "ADD",
        price: rawPrice,
        qty: addQty,
        ts,
        iso,
        pnl: null,
      });
      updatePaperDrawdown(paperEquity(rawPrice).eq);
      return { kind: "add", side, price: rawPrice, notional: addNotional };
    }

    // Opposite side: reduce, close, or flip
    const orderQty = targetNotional / rawPrice;
    const prevQty = paper.pos.qty;
    if (orderQty < prevQty * 0.9999) {
      const trd = closePaperPosition(rawPrice, iso, ts, "Partial", "PARTIAL", orderQty / prevQty);
      return { kind: "partial", side, price: rawPrice, trade: trd };
    }
    const excessQty = Math.max(0, orderQty - prevQty);
    const willFlip = excessQty * rawPrice >= 1;
    const trd = closePaperPosition(rawPrice, iso, ts, willFlip ? "Reverse" : "Close", opts.closeAction || "CLOSE", 1);
    if (willFlip) {
      const after = paperEquity(rawPrice);
      const flipNotional = Math.min(excessQty * rawPrice, after.avail);
      if (flipNotional >= 1) {
        const flipQty = flipNotional / rawPrice;
        paper.pos = {
          side,
          qty: flipQty,
          avgPrice: rawPrice,
          entryTs: ts,
          entryIso: iso,
          sl: opts.sl ?? null,
          tp: opts.tp ?? null,
        };
        paper.fills.push({
          id: paper.nextId++,
          side,
          action: opts.action || "OPEN",
          price: rawPrice,
          qty: flipQty,
          ts,
          iso,
          pnl: null,
        });
      }
      updatePaperDrawdown(paperEquity(rawPrice).eq);
      return { kind: "flip", side, price: rawPrice, trade: trd };
    }
    return { kind: "close", side, price: rawPrice, trade: trd };
  }

  function parseOptionalDispRaw(inputEl) {
    if (!inputEl) return null;
    const raw = inputEl.value.trim();
    if (!raw) return null;
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) return NaN;
    return paperRawFromDisp(v);
  }

  function submitPaperOrder(side) {
    const meta = paperCurrentBarMeta();
    if (!meta) return;
    setPaperPickTarget(null);
    const pct = Math.max(1, Math.min(100, Number(ptPctIn ? ptPctIn.value : 25) || 25));
    const slRaw = parseOptionalDispRaw(ptSlIn);
    const tpRaw = parseOptionalDispRaw(ptTpIn);
    if (Number.isNaN(slRaw)) { showToast("Invalid Stop Loss price"); return; }
    if (Number.isNaN(tpRaw)) { showToast("Invalid Take Profit price"); return; }

    if (paperOrderType === "market") {
      const err = validatePaperSlTp(side, meta.rawMark, slRaw, tpRaw);
      if (err) { showToast(err); return; }
      const { eq } = paperEquity(meta.rawMark);
      const targetNotional = (pct / 100) * Math.max(0, eq);
      const res = executePaperFill(side, meta.rawMark, targetNotional, meta.iso, meta.ts, { sl: slRaw, tp: tpRaw });
      if (!res) return;
      if (ptSlIn) ptSlIn.value = "";
      if (ptTpIn) ptTpIn.value = "";
      const pTxt = fmtPrice(meta.dispMark);
      if (res.kind === "open") showToast(`${side === 1 ? "Long" : "Short"} opened @ ${pTxt} (${pct}%)`);
      else if (res.kind === "add") showToast(`Added to ${side === 1 ? "Long" : "Short"} @ ${pTxt}`);
      else if (res.kind === "partial" && res.trade) showToast(`Partial close @ ${pTxt} · ${fmtPaperUsd(res.trade.pnl, true)}`);
      else if (res.kind === "close" && res.trade) showToast(`Position closed @ ${pTxt} · ${fmtPaperUsd(res.trade.pnl, true)} (${fmtPctChange(res.trade.pnlPct)})`);
      else if (res.kind === "flip" && res.trade) showToast(`Reversed to ${side === 1 ? "Long" : "Short"} @ ${pTxt} · Closed ${fmtPaperUsd(res.trade.pnl, true)}`);
      renderPaperPanel(true);
      scheduleDraw();
      return;
    }

    // Limit or Stop pending order
    const entryRaw = parseOptionalDispRaw(ptPriceIn);
    if (entryRaw === null || Number.isNaN(entryRaw)) {
      showToast(`Enter a ${paperOrderType === "limit" ? "Limit" : "Stop"} price or click \u2316 to pick on chart`);
      if (ptPriceIn) ptPriceIn.focus();
      return;
    }
    if (paperOrderType === "limit") {
      if (side === 1 && entryRaw >= meta.rawMark) { showToast("Buy Limit must be below current price (use Market or Buy Stop)"); return; }
      if (side === -1 && entryRaw <= meta.rawMark) { showToast("Sell Limit must be above current price (use Market or Sell Stop)"); return; }
    } else {
      if (side === 1 && entryRaw <= meta.rawMark) { showToast("Buy Stop must be above current price (use Market or Buy Limit)"); return; }
      if (side === -1 && entryRaw >= meta.rawMark) { showToast("Sell Stop must be below current price (use Market or Sell Limit)"); return; }
    }
    const err = validatePaperSlTp(side, entryRaw, slRaw, tpRaw);
    if (err) { showToast(err); return; }
    paper.orders.push({
      id: paper.nextId++,
      side,
      kind: paperOrderType,
      price: entryRaw,
      pct,
      sl: slRaw,
      tp: tpRaw,
      createdTs: meta.ts,
      createdIso: meta.iso,
    });
    if (ptPriceIn) ptPriceIn.value = "";
    if (ptSlIn) ptSlIn.value = "";
    if (ptTpIn) ptTpIn.value = "";
    const kindLbl = paperOrderType === "limit" ? "Limit" : "Stop";
    showToast(`${side === 1 ? "Buy" : "Sell"} ${kindLbl} placed @ ${fmtPrice(paperDispPrice(entryRaw))} (${pct}%)`);
    renderPaperPanel();
    scheduleDraw();
  }

  function applyPaperPositionSlTp() {
    if (!paper.pos) return;
    const meta = paperCurrentBarMeta();
    if (!meta) return;
    const slRaw = parseOptionalDispRaw(ptPosSlIn);
    const tpRaw = parseOptionalDispRaw(ptPosTpIn);
    if (Number.isNaN(slRaw)) { showToast("Invalid Position SL price"); return; }
    if (Number.isNaN(tpRaw)) { showToast("Invalid Position TP price"); return; }
    const err = validatePaperSlTp(paper.pos.side, meta.rawMark, slRaw, tpRaw);
    if (err) { showToast(err); return; }
    paper.pos.sl = slRaw;
    paper.pos.tp = tpRaw;
    showToast(slRaw === null && tpRaw === null ? "Cleared Position SL/TP" : "Updated Position SL/TP");
    renderPaperPanel(true);
    scheduleDraw();
  }

  function reversePaperPosition() {
    if (!paper.pos) return;
    const meta = paperCurrentBarMeta();
    if (!meta) return;
    const newSide = -paper.pos.side;
    const prevNotional = paper.pos.qty * meta.rawMark;
    const trd = closePaperPosition(meta.rawMark, meta.iso, meta.ts, "Reverse", "CLOSE", 1);
    const { avail } = paperEquity(meta.rawMark);
    const openNotional = Math.min(prevNotional, avail);
    if (openNotional >= 1) {
      executePaperFill(newSide, meta.rawMark, openNotional, meta.iso, meta.ts, { silent: true });
    }
    if (trd) {
      showToast(`Reversed to ${newSide === 1 ? "Long" : "Short"} @ ${fmtPrice(meta.dispMark)} · Closed ${fmtPaperUsd(trd.pnl, true)}`);
    }
    renderPaperPanel(true);
    scheduleDraw();
  }

  function checkPaperPosSlTp(iso, ts, o, h, l, events, isSameBarEntry = false) {
    const pos = paper.pos;
    if (!pos || (pos.sl === null && pos.tp === null)) return;
    let trigger = null; // { kind: "SL"|"TP", price }
    if (pos.side === 1) {
      if (!isSameBarEntry && pos.sl !== null && o <= pos.sl) trigger = { kind: "SL", price: o };
      else if (!isSameBarEntry && pos.tp !== null && o >= pos.tp) trigger = { kind: "TP", price: o };
      else if (pos.sl !== null && (o <= pos.sl || l <= pos.sl)) trigger = { kind: "SL", price: Math.min(o, pos.sl) };
      else if (!isSameBarEntry && pos.tp !== null && h >= pos.tp) trigger = { kind: "TP", price: pos.tp };
    } else {
      if (!isSameBarEntry && pos.sl !== null && o >= pos.sl) trigger = { kind: "SL", price: o };
      else if (!isSameBarEntry && pos.tp !== null && o <= pos.tp) trigger = { kind: "TP", price: o };
      else if (pos.sl !== null && (o >= pos.sl || h >= pos.sl)) trigger = { kind: "SL", price: Math.max(o, pos.sl) };
      else if (!isSameBarEntry && pos.tp !== null && l <= pos.tp) trigger = { kind: "TP", price: pos.tp };
    }
    if (trigger) {
      const trd = closePaperPosition(trigger.price, iso, ts, trigger.kind, trigger.kind, 1);
      if (trd) {
        events.push(`${trigger.kind} filled @ ${fmtPrice(paperDispPrice(trigger.price))} · ${fmtPaperUsd(trd.pnl, true)} (${fmtPctChange(trd.pnlPct)})`);
      }
    }
  }

  function processPaperBar(iso, ts, o, h, l, c, events) {
    // 1. Check existing position SL/TP first
    checkPaperPosSlTp(iso, ts, o, h, l, events, false);

    // 2. Check pending Limit & Stop orders
    if (paper.orders.length > 0) {
      const remaining = [];
      for (const ord of paper.orders) {
        let fillPrice = null;
        if (ord.kind === "limit") {
          if (ord.side === 1 && l <= ord.price) fillPrice = o <= ord.price ? o : ord.price;
          else if (ord.side === -1 && h >= ord.price) fillPrice = o >= ord.price ? o : ord.price;
        } else {
          if (ord.side === 1 && h >= ord.price) fillPrice = o >= ord.price ? o : ord.price;
          else if (ord.side === -1 && l <= ord.price) fillPrice = o <= ord.price ? o : ord.price;
        }
        if (fillPrice === null) {
          remaining.push(ord);
          continue;
        }
        const { eq } = paperEquity(fillPrice);
        const notional = (ord.pct / 100) * Math.max(0, eq);
        const res = executePaperFill(ord.side, fillPrice, notional, iso, ts, {
          sl: ord.sl,
          tp: ord.tp,
          action: ord.kind === "limit" ? "LIMIT" : "STOP",
          silent: true,
        });
        if (res) {
          events.push(`${ord.side === 1 ? "Buy" : "Sell"} ${ord.kind === "limit" ? "Limit" : "Stop"} filled @ ${fmtPrice(paperDispPrice(fillPrice))}`);
          // Conservative same-bar SL protection after entry fill (clamped against gap-through)
          if (paper.pos && paper.pos.sl !== null && (res.kind === "open" || res.kind === "add" || res.kind === "flip")) {
            checkPaperPosSlTp(iso, ts, fillPrice, h, l, events, true);
          }
        } else {
          events.push(`${ord.side === 1 ? "Buy" : "Sell"} ${ord.kind === "limit" ? "Limit" : "Stop"} @ ${fmtPrice(paperDispPrice(ord.price))} rejected (insufficient margin)`);
        }
      }
      paper.orders = remaining;
    }

    // 3. Update peak equity & max drawdown at bar close
    updatePaperDrawdown(paperEquity(c).eq);
  }

  function processPaperAdvance(prevCutoffTs, prevCutoffHourly, newCutoffTs, newCutoffHourly) {
    if (prevCutoffTs === null || newCutoffTs === null) return;
    if (!paper.pos && !paper.orders.length && paper.trades.length === 0) return;
    const divTbl = isDivAdjustActive() ? getDivFactorTable() : null;
    const symId = activeSymbol ? activeSymbol.id : "";
    const events = [];

    const runHourlyWindow = (afterTs, uptoTs) => {
      if (!HOURLY.length || uptoTs <= afterTs) return;
      const stepTs = divTbl ? divTbl.stepTs : null;
      const stepFac = divTbl ? divTbl.stepFac : null;
      const stepLen = stepTs ? stepTs.length : 0;
      const hAnom = getBaseAnomalyInfo(true);
      const hAnomByIdx = hAnom && hAnom.byIdx && hAnom.byIdx.size > 0 ? hAnom.byIdx : null;
      let lo = 0, hi = HOURLY.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (HOURLY[mid][0] <= afterTs) lo = mid + 1; else hi = mid;
      }
      let si = 0;
      for (let i = lo; i < HOURLY.length; i++) {
        const r = HOURLY[i];
        if (r[0] > uptoTs) break;
        while (si < stepLen && r[0] >= stepTs[si]) si++;
        const f = si < stepLen ? stepFac[si] : 1;
        const rec = hAnomByIdx ? hAnomByIdx.get(i) : null;
        const useFix = rec && isBaseAnomalyFixed(symId, true, rec.key);
        const ro = (useFix ? rec.fixed[0] : r[1]) * f;
        const rh = (useFix ? rec.fixed[1] : r[2]) * f;
        const rl = (useFix ? rec.fixed[2] : r[3]) * f;
        const rc = (useFix ? rec.fixed[3] : r[4]) * f;
        processPaperBar(isoFromTs(r[0]).slice(0, 10), r[0], ro, rh, rl, rc, events);
      }
    };

    if (newCutoffHourly && HOURLY.length > 0) {
      const prevEnd = prevCutoffHourly ? prevCutoffTs : (prevCutoffTs + DAY_SEC - 1);
      runHourlyWindow(prevEnd, newCutoffTs);
    } else if (DAILY.length > 0) {
      const prevIso = isoFromTs(prevCutoffTs).slice(0, 10);
      const newIso = isoFromTs(newCutoffTs).slice(0, 10);
      // If switching from intraday (1H) to daily (1D+), finish remaining hours of prevIso first
      if (prevCutoffHourly && HOURLY.length > 0) {
        const useExchTz = Boolean(activeSymbol && isPollSymbol(activeSymbol) && !activeSymbol.crypto7d);
        const prevDayEnd = useExchTz
          ? exchMidnightTs(addDaysIso(prevIso, 1), exchangeTzFor(activeSymbol)) - 1
          : (tsFromDateIso(prevIso) + DAY_SEC - 1);
        runHourlyWindow(prevCutoffTs, Math.min(prevDayEnd, newCutoffTs + DAY_SEC - 1));
      }
      const facs = divTbl && divTbl.factors.length === DAILY.length ? divTbl.factors : null;
      const dAnom = getBaseAnomalyInfo(false);
      const dAnomByIdx = dAnom && dAnom.byIdx && dAnom.byIdx.size > 0 ? dAnom.byIdx : null;
      let lo = 0, hi = DAILY.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (DAILY[mid][0] <= prevIso) lo = mid + 1; else hi = mid;
      }
      for (let i = lo; i < DAILY.length; i++) {
        const r = DAILY[i];
        if (r[0] > newIso) break;
        const f = facs ? facs[i] : 1;
        const rec = dAnomByIdx ? dAnomByIdx.get(i) : null;
        const useFix = rec && isBaseAnomalyFixed(symId, false, rec.key);
        const ro = (useFix ? rec.fixed[0] : r[1]) * f;
        const rh = (useFix ? rec.fixed[1] : r[2]) * f;
        const rl = (useFix ? rec.fixed[2] : r[3]) * f;
        const rc = (useFix ? rec.fixed[3] : r[4]) * f;
        processPaperBar(r[0], tsFromDateIso(r[0]), ro, rh, rl, rc, events);
      }
    }

    if (events.length) {
      showToast(events.length === 1 ? events[0] : `${events[0]} (+${events.length - 1} more)`);
    }
  }

  function renderPaperPanel(forceSyncInputs = false) {
    if (!ptEqEl) return;
    const meta = paperCurrentBarMeta();
    const rawMark = meta ? meta.rawMark : NaN;
    const dispMark = meta ? meta.dispMark : NaN;
    const { eq, unrl, usedMargin, avail } = paperEquity(rawMark);
    const totalPnlPct = paper.startBalance > 0 ? ((eq - paper.startBalance) / paper.startBalance) * 100 : 0;

    if (ptStartBalIn && (forceSyncInputs || document.activeElement !== ptStartBalIn)) {
      ptStartBalIn.value = String(Math.round(paper.startBalance));
    }

    ptEqEl.textContent = fmtPaperUsd(eq, false);
    ptEqPctEl.textContent = fmtPctChange(totalPnlPct);
    ptEqPctEl.className = "pt-stat-sub " + (totalPnlPct > 1e-6 ? "pt-up" : totalPnlPct < -1e-6 ? "pt-down" : "");
    ptAvailEl.textContent = fmtPaperUsd(avail, false);
    ptUsedEl.textContent = `Used ${fmtPaperUsdShort(usedMargin)}`;
    ptUnrlEl.textContent = fmtPaperUsd(unrl, true);
    ptUnrlEl.className = "pt-stat-v " + (unrl > 1e-6 ? "pt-up" : unrl < -1e-6 ? "pt-down" : "");
    ptRealEl.textContent = fmtPaperUsd(paper.realizedPnl, true);
    ptRealEl.className = "pt-stat-v " + (paper.realizedPnl > 1e-6 ? "pt-up" : paper.realizedPnl < -1e-6 ? "pt-down" : "");

    // Order ticket
    const pct = Math.max(1, Math.min(100, Number(ptPctIn ? ptPctIn.value : 25) || 25));
    if (ptSizeChipsEl) {
      ptSizeChipsEl.querySelectorAll(".pt-chip").forEach((b) => b.classList.toggle("active", Number(b.dataset.pct) === pct));
    }
    const estUsd = (pct / 100) * Math.max(0, eq);
    if (ptEstUsdEl) ptEstUsdEl.textContent = fmtPaperUsdShort(estUsd);
    if (ptMarkLbl) ptMarkLbl.textContent = Number.isFinite(dispMark) ? `Mark ${fmtPrice(dispMark)}` : "Mark \u2014";

    const disabled = !meta;
    if (ptBuyBtn) ptBuyBtn.disabled = disabled;
    if (ptSellBtn) ptSellBtn.disabled = disabled;
    const typedPx = ptPriceIn && ptPriceIn.value.trim() ? Number(ptPriceIn.value) : NaN;
    if (paperOrderType === "market") {
      if (ptBuyLbl) ptBuyLbl.textContent = "Buy / Long";
      if (ptSellLbl) ptSellLbl.textContent = "Sell / Short";
      const pxTxt = Number.isFinite(dispMark) ? `@ ${fmtPrice(dispMark)}` : "\u2014";
      if (ptBuyPx) ptBuyPx.textContent = pxTxt;
      if (ptSellPx) ptSellPx.textContent = pxTxt;
    } else {
      const kLbl = paperOrderType === "limit" ? "Limit" : "Stop";
      if (ptBuyLbl) ptBuyLbl.textContent = `Buy ${kLbl}`;
      if (ptSellLbl) ptSellLbl.textContent = `Sell ${kLbl}`;
      const pxTxt = Number.isFinite(typedPx) && typedPx > 0 ? `@ ${fmtPrice(typedPx)}` : "Enter price";
      if (ptBuyPx) ptBuyPx.textContent = pxTxt;
      if (ptSellPx) ptSellPx.textContent = pxTxt;
    }

    // Active position card
    const pos = paper.pos;
    if (ptPosCard) ptPosCard.hidden = !pos;
    if (pos) {
      const isLong = pos.side === 1;
      const dispAvg = paperDispPrice(pos.avgPrice);
      const dispQ = paperDispQty(pos.qty);
      const posVal = Number.isFinite(rawMark) ? pos.qty * rawMark : pos.qty * pos.avgPrice;
      const posPct = pos.avgPrice > 0 && Number.isFinite(rawMark) ? pos.side * (rawMark / pos.avgPrice - 1) * 100 : 0;
      ptPosBadge.textContent = isLong ? "LONG" : "SHORT";
      ptPosBadge.className = "pt-badge " + (isLong ? "long" : "short");
      ptPosQty.textContent = fmtPaperQty(dispQ);
      ptPosPnl.textContent = `${fmtPaperUsd(unrl, true)} (${fmtPctChange(posPct)})`;
      ptPosPnl.className = unrl > 1e-6 ? "pt-up" : unrl < -1e-6 ? "pt-down" : "";
      ptPosAvg.textContent = `Avg ${fmtPrice(dispAvg)}`;
      ptPosVal.textContent = `Val ${fmtPaperUsdShort(posVal)}`;
      if (ptPosSlIn && (forceSyncInputs || document.activeElement !== ptPosSlIn)) {
        ptPosSlIn.value = pos.sl !== null ? paperNumStr(paperDispPrice(pos.sl)) : "";
      }
      if (ptPosTpIn && (forceSyncInputs || document.activeElement !== ptPosTpIn)) {
        ptPosTpIn.value = pos.tp !== null ? paperNumStr(paperDispPrice(pos.tp)) : "";
      }
    }

    // Pending orders
    if (ptOrdersCard) ptOrdersCard.hidden = paper.orders.length === 0;
    if (ptOrdersTitle) ptOrdersTitle.textContent = `Pending Orders (${paper.orders.length})`;
    if (ptOrdersList) {
      ptOrdersList.textContent = "";
      for (const ord of paper.orders) {
        const row = document.createElement("div");
        row.className = "pt-ord-row";
        const top = document.createElement("div");
        top.className = "pt-ord-top";
        const left = document.createElement("span");
        left.className = ord.side === 1 ? "pt-up" : "pt-down";
        left.textContent = `${ord.side === 1 ? "BUY" : "SELL"} ${ord.kind === "limit" ? "LMT" : "STP"} @ ${fmtPrice(paperDispPrice(ord.price))}`;
        const xBtn = document.createElement("button");
        xBtn.type = "button";
        xBtn.className = "pt-x-btn";
        xBtn.title = "Cancel order";
        xBtn.textContent = "\u00d7";
        xBtn.addEventListener("click", () => {
          paper.orders = paper.orders.filter((o) => o.id !== ord.id);
          renderPaperPanel();
          scheduleDraw();
        });
        top.append(left, xBtn);

        const sub = document.createElement("div");
        sub.className = "pt-ord-sub";
        const tags = [`${ord.pct}%`];
        if (ord.sl !== null) tags.push(`SL ${fmtPrice(paperDispPrice(ord.sl))}`);
        if (ord.tp !== null) tags.push(`TP ${fmtPrice(paperDispPrice(ord.tp))}`);
        const subL = document.createElement("span");
        subL.textContent = tags.join(" \u00b7 ");
        const subR = document.createElement("span");
        subR.textContent = paperFmtDate(ord.createdIso, ord.createdTs);
        sub.append(subL, subR);
        row.append(top, sub);
        ptOrdersList.appendChild(row);
      }
    }

    // Performance stats + trade history
    const trds = paper.trades;
    if (ptHistTitle) ptHistTitle.textContent = `Trade History (${trds.length})`;
    if (ptPerfEl) {
      ptPerfEl.textContent = "";
      let wins = 0, grossWin = 0, grossLoss = 0;
      for (const t of trds) {
        if (t.pnl > 1e-6) { wins++; grossWin += t.pnl; }
        else if (t.pnl < -1e-6) { grossLoss += Math.abs(t.pnl); }
      }
      const winRate = trds.length ? `${((wins / trds.length) * 100).toFixed(0)}% (${wins}/${trds.length})` : "\u2014";
      const pf = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : (grossWin > 0 ? "\u221e" : "\u2014");
      const dd = paper.maxDdPct > 0.005 ? `\u2212${paper.maxDdPct.toFixed(2)}%` : "0.00%";
      const items = [["Win", winRate], ["PF", pf], ["Max DD", dd]];
      for (const [k, v] of items) {
        const sp = document.createElement("span");
        sp.textContent = `${k} `;
        const st = document.createElement("strong");
        st.textContent = v;
        sp.appendChild(st);
        ptPerfEl.appendChild(sp);
      }
    }
    if (ptHistList) {
      ptHistList.textContent = "";
      if (!trds.length) {
        const empty = document.createElement("div");
        empty.className = "pt-empty";
        empty.textContent = "No closed trades yet. Place an order and step forward.";
        ptHistList.appendChild(empty);
      } else {
        for (let i = trds.length - 1; i >= 0; i--) {
          const t = trds[i];
          const row = document.createElement("div");
          row.className = "pt-trd-row";
          const top = document.createElement("div");
          top.className = "pt-trd-top";
          const left = document.createElement("span");
          left.textContent = `#${i + 1} ${t.side === 1 ? "LONG" : "SHORT"} [${t.reason}]`;
          const right = document.createElement("span");
          right.className = t.pnl > 1e-6 ? "pt-up" : t.pnl < -1e-6 ? "pt-down" : "";
          right.textContent = `${fmtPaperUsd(t.pnl, true)} (${fmtPctChange(t.pnlPct)})`;
          top.append(left, right);

          const sub = document.createElement("div");
          sub.className = "pt-trd-sub";
          const sL = document.createElement("span");
          sL.textContent = `${fmtPrice(paperDispPrice(t.entryPrice))} \u2192 ${fmtPrice(paperDispPrice(t.exitPrice))}`;
          const sR = document.createElement("span");
          sR.textContent = `${paperFmtDate(t.entryIso, t.entryTs)} \u2192 ${paperFmtDate(t.exitIso, t.exitTs)}`;
          sub.append(sL, sR);
          row.append(top, sub);
          ptHistList.appendChild(row);
        }
      }
    }
  }

  _drawPaperOverlay = (L, idxToX, priceToY, i0, i1) => {
    const pos = paper.pos;
    const hasLines = Boolean(pos) || paper.orders.length > 0;
    const hasFills = paper.fills.length > 0;
    if (!hasLines && !hasFills) return;

    const drawHLevel = (dispP, color, dash, axisText, lineW = 1.25) => {
      const y = Math.floor(priceToY(dispP)) + 0.5;
      if (y < L.priceTop || y > L.priceBottom) return;
      ctx.save();
      ctx.setLineDash(dash);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(L.plotW, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `10px ${COLORS.mono}`;
      ctx.textAlign = "center";
      drawPill(L.axisX + 2, y - 8, RIGHT_AXIS_W - 4, 16, axisText || fmtPrice(dispP), color, "#ffffff");
      ctx.restore();
    };

    const meta = paperCurrentBarMeta();
    const rawMark = meta ? meta.rawMark : NaN;

    // 1. Pending order lines
    for (const ord of paper.orders) {
      const dispP = paperDispPrice(ord.price);
      const col = ord.side === 1 ? "#0284c7" : "#d97706";
      drawHLevel(dispP, col, [3, 3], fmtPrice(dispP), 1.15);
    }

    // 2. Active position entry + SL + TP lines
    if (pos) {
      const dispAvg = paperDispPrice(pos.avgPrice);
      const unrl = Number.isFinite(rawMark) ? pos.side * (rawMark - pos.avgPrice) * pos.qty : 0;
      const posCol = unrl >= 0 ? "#089981" : "#d92d20";
      drawHLevel(dispAvg, posCol, [], fmtPrice(dispAvg), 1.5);

      if (pos.sl !== null) {
        const dispSl = paperDispPrice(pos.sl);
        drawHLevel(dispSl, "#d92d20", [5, 4], `SL ${fmtPrice(dispSl)}`, 1.2);
      }
      if (pos.tp !== null) {
        const dispTp = paperDispPrice(pos.tp);
        drawHLevel(dispTp, "#089981", [5, 4], `TP ${fmtPrice(dispTp)}`, 1.2);
      }
    }

    // 3. Execution markers on visible candles (1D timeframe only)
    if (hasFills && REAL_N > 0 && timeframe === "1D") {
      const hourlyTf = isHourly(timeframe);
      const tfSec = hourlyTf ? TF_META[timeframe].hours * HOUR_SEC : DAY_SEC;
      const stackUp = new Map();
      const stackDn = new Map();
      const visEnd = Math.min(i1, REAL_N - 1);

      const findBarIdxForFill = (f) => {
        for (let k = i0; k <= visEnd; k++) {
          const b = DATA[k];
          if (hourlyTf) {
            const bStart = b[8];
            const bEnd = (k + 1 < REAL_N ? DATA[k + 1][8] - 1 : bStart + tfSec - 1);
            if (f.ts >= bStart && f.ts <= bEnd) return k;
          } else {
            const sIso = typeof b[6] === "string" && b[6].length >= 10 ? b[6] : b[0];
            const eIso = typeof b[7] === "string" && b[7].length >= 10 ? b[7] : sIso;
            if (f.iso >= sIso && f.iso <= eIso) return k;
          }
        }
        return -1;
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, L.priceTop, L.plotW, L.priceBottom - L.priceTop);
      ctx.clip();
      for (const f of paper.fills) {
        const idx = findBarIdxForFill(f);
        if (idx < 0) continue;
        const cx = idxToX(idx);
        if (cx < -16 || cx > L.plotW + 16) continue;
        const b = DATA[idx];
        const isBuy = f.side === 1;
        const map = isBuy ? stackUp : stackDn;
        const st = map.get(idx) || 0;
        map.set(idx, st + 1);
        const r = 5.2;
        const anchorY = isBuy ? priceToY(b[3]) : priceToY(b[2]);
        const cy = isBuy
          ? Math.min(L.priceBottom - r - 12, anchorY + 11 + st * 14)
          : Math.max(L.priceTop + r + 14, anchorY - 11 - st * 14);
        const col = f.action === "SL" ? "#d92d20" : f.action === "TP" ? "#089981" : (isBuy ? "#089981" : "#d92d20");

        ctx.beginPath();
        if (isBuy) {
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx - r * 0.9, cy + r * 0.78);
          ctx.lineTo(cx + r * 0.9, cy + r * 0.78);
        } else {
          ctx.moveTo(cx, cy + r);
          ctx.lineTo(cx - r * 0.9, cy - r * 0.78);
          ctx.lineTo(cx + r * 0.9, cy - r * 0.78);
        }
        ctx.closePath();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.fill();

        const tag = f.action === "SL" ? "SL" : f.action === "TP" ? "TP" : f.action === "CLOSE" ? "\u00d7" : f.action === "PARTIAL" ? "\u00bd" : (isBuy ? "B" : "S");
        ctx.font = `bold 9px ${COLORS.mono}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = col;
        ctx.fillText(tag, cx, isBuy ? cy + r + 6 : cy - r - 6);
      }
      ctx.restore();
    }
  };

  // Paper Trading DOM event listeners
  if (ptOrdTypeEl) {
    ptOrdTypeEl.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => setPaperOrderType(b.dataset.ot));
    });
  }
  if (ptSizeChipsEl) {
    ptSizeChipsEl.querySelectorAll(".pt-chip").forEach((b) => {
      b.addEventListener("click", () => {
        if (ptPctIn) ptPctIn.value = b.dataset.pct;
        renderPaperPanel();
      });
    });
  }
  if (ptPctIn) ptPctIn.addEventListener("input", () => renderPaperPanel());
  if (ptPriceIn) ptPriceIn.addEventListener("input", () => renderPaperPanel());
  if (ptStartBalIn) {
    ptStartBalIn.addEventListener("change", () => {
      const v = Number(ptStartBalIn.value);
      if (!Number.isFinite(v) || v < 100) {
        ptStartBalIn.value = String(Math.round(paper.startBalance));
        return;
      }
      paperStartBalance = v;
      if (!paper.pos && !paper.orders.length && !paper.trades.length) {
        paper = createFreshPaperState(v);
        renderPaperPanel(true);
      } else {
        showToast(`Next session / Reset will start at ${fmtPaperUsdShort(v)}`);
      }
    });
  }
  if (ptResetBtn) {
    ptResetBtn.addEventListener("click", () => {
      const v = Number(ptStartBalIn ? ptStartBalIn.value : paperStartBalance);
      resetPaperSession(Number.isFinite(v) && v >= 100 ? v : paperStartBalance, true);
    });
  }
  for (const b of ptPickBtns) {
    b.addEventListener("click", () => {
      if (!replayActive || replayLoading) return;
      setPaperPickTarget(b.dataset.ptpick);
    });
  }
  if (ptBuyBtn) ptBuyBtn.addEventListener("click", () => submitPaperOrder(1));
  if (ptSellBtn) ptSellBtn.addEventListener("click", () => submitPaperOrder(-1));
  if (ptPosSlTpBtn) ptPosSlTpBtn.addEventListener("click", applyPaperPositionSlTp);
  for (const inp of [ptPosSlIn, ptPosTpIn]) {
    if (inp) inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyPaperPositionSlTp(); } });
  }
  if (ptClose50Btn) {
    ptClose50Btn.addEventListener("click", () => {
      const meta = paperCurrentBarMeta();
      if (!meta || !paper.pos) return;
      const trd = closePaperPosition(meta.rawMark, meta.iso, meta.ts, "Partial", "PARTIAL", 0.5);
      if (trd) showToast(`Closed 50% @ ${fmtPrice(meta.dispMark)} · ${fmtPaperUsd(trd.pnl, true)}`);
      renderPaperPanel(true);
      scheduleDraw();
    });
  }
  if (ptCloseBtn) {
    ptCloseBtn.addEventListener("click", () => {
      const meta = paperCurrentBarMeta();
      if (!meta || !paper.pos) return;
      const trd = closePaperPosition(meta.rawMark, meta.iso, meta.ts, "Close", "CLOSE", 1);
      if (trd) showToast(`Closed position @ ${fmtPrice(meta.dispMark)} · ${fmtPaperUsd(trd.pnl, true)} (${fmtPctChange(trd.pnlPct)})`);
      renderPaperPanel(true);
      scheduleDraw();
    });
  }
  if (ptRevBtn) ptRevBtn.addEventListener("click", reversePaperPosition);
  if (ptCancelAllBtn) {
    ptCancelAllBtn.addEventListener("click", () => {
      if (!paper.orders.length) return;
      openConfirmModal({
        title: "Cancel all pending orders?",
        message: `Remove all ${paper.orders.length} pending paper order${paper.orders.length > 1 ? "s" : ""}?`,
        okLabel: "Cancel Orders",
        onConfirm: () => {
          paper.orders = [];
          renderPaperPanel();
          scheduleDraw();
          showToast("Cancelled all pending orders");
        },
      });
    });
  }
