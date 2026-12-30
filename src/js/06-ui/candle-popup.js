  const candlePopEl = document.getElementById("candle-pop");
  const cpDtEl = document.getElementById("cp-dt");
  const cpTfEl = document.getElementById("cp-tf");
  const cpEstEl = document.getElementById("cp-est");
  const cpPrevBtn = document.getElementById("cp-prev");
  const cpNextBtn = document.getElementById("cp-next");
  const cpCloseBtn = document.getElementById("cp-close");
  const cpChgRow = document.getElementById("cp-chg-row");
  const cpChgVal = document.getElementById("cp-chg-v");
  const cpOEl = document.getElementById("cp-o");
  const cpHEl = document.getElementById("cp-h");
  const cpLEl = document.getElementById("cp-l");
  const cpCEl = document.getElementById("cp-c");
  const cpMetaEl = document.getElementById("cp-meta");

  function candleDisplayOhlc(i) {
    return (i < REAL_N && chartType === "ha" && haData[i])
      ? haData[i]
      : [DATA[i][1], DATA[i][2], DATA[i][3], DATA[i][4]];
  }

  function hitTestCandleBar(x, y, dc) {
    if (!dc || N === 0) return null;
    const { L, priceToY, idxToX, xToFracIdx, barW } = dc;
    if (L.priceH <= 0 || x < 0 || x > L.plotW || y < L.priceTop || y > L.priceBottom) return null;
    const centerIdx = Math.round(xToFracIdx(x));
    const isLine = chartType === "line" || chartType === "area" || chartType === "baseline";
    let bodyW = Math.max(1, Math.min(56, Math.round(barW * 0.72)));
    if (bodyW >= 3 && bodyW <= 9 && bodyW % 2 === 0 && bodyW + 1 < barW) bodyW += 1;
    const wickTol = Math.max(3.5, Math.min(5, barW * 0.45));

    let bestIdx = null;
    let bestDx = Infinity;
    for (let cand = Math.max(0, centerIdx - 1); cand <= Math.min(N - 1, centerIdx + 1); cand++) {
      const [o, h, l, c] = candleDisplayOhlc(cand);
      const cx = Math.floor(idxToX(cand)) + 0.5;
      const yO = priceToY(o);
      const yH = priceToY(h);
      const yL = priceToY(l);
      const yC = priceToY(c);
      const hiY = Math.min(yH, yL);
      const loY = Math.max(yH, yL);
      let hit = false;

      if (isLine) {
        hit = Math.abs(x - cx) <= Math.max(4, barW * 0.45) && Math.abs(y - yC) <= 6;
      } else if (barW >= 1.2) {
        const bx = Math.floor(cx - bodyW / 2);
        const top = Math.min(yO, yC);
        const bot = Math.max(yO, yC);
        const inWick = Math.abs(x - cx) <= wickTol && y >= hiY - 3 && y <= loY + 3;
        if (chartType === "bars") {
          const tick = Math.max(1.5, bodyW * 0.5);
          const inOpenTick = x >= cx - tick - 2 && x <= cx + 2 && Math.abs(y - yO) <= 3.5;
          const inCloseTick = x >= cx - 2 && x <= cx + tick + 2 && Math.abs(y - yC) <= 3.5;
          hit = inWick || inOpenTick || inCloseTick;
        } else {
          const inBody = x >= bx - 1.5 && x <= bx + bodyW + 1.5 && y >= top - 2.5 && y <= bot + 2.5;
          const isFlatEst = cand >= REAL_N && Math.abs(c - o) <= 1e-12 && Math.abs(h - l) <= 1e-12;
          const inFlat = isFlatEst && x >= bx - 1.5 && x <= bx + bodyW + 1.5 && Math.abs(y - yC) <= 4;
          hit = inBody || inWick || inFlat;
        }
      } else {
        hit = Math.abs(x - cx) <= 3.5 && y >= hiY - 3 && y <= loY + 3;
      }

      if (hit) {
        const dx = Math.abs(x - cx);
        if (dx < bestDx) {
          bestDx = dx;
          bestIdx = cand;
        }
      }
    }
    return bestIdx !== null ? { idx: bestIdx } : null;
  }

  let _candlePopW = 0;
  let _candlePopH = 0;
  let _candlePopSig = "";

  function hideCandlePop() {
    openCandleIdx = null;
    _candlePopSig = "";
    if (candlePopEl) candlePopEl.hidden = true;
  }

  function positionCandlePop(dc = lastDrawCtx) {
    if (!candlePopEl || candlePopEl.hidden || openCandleIdx === null || !dc || openCandleIdx < 0 || openCandleIdx >= N) return;
    if (openCandleIdx < viewStart - 0.5 || openCandleIdx > viewEnd + 0.5) {
      hideCandlePop();
      return;
    }
    const { L, idxToX, priceToY, barW } = dc;
    const [, h, l] = candleDisplayOhlc(openCandleIdx);
    const cx = idxToX(openCandleIdx);
    const yH = priceToY(h);
    const yL = priceToY(l);
    const halfBody = Math.max(4, Math.min(28, barW * 0.36));
    const popW = _candlePopW || 248;
    const popH = _candlePopH || 160;
    let left = cx + halfBody + 12;
    if (left + popW > L.plotW - 8) {
      left = cx - halfBody - popW - 12;
    }
    left = Math.max(8, Math.min(L.plotW - popW - 8, left));
    let top = (yH + yL) * 0.5 - popH * 0.5;
    top = Math.max(L.priceTop + 6, Math.min(L.priceBottom - popH - 6, top));
    candlePopEl.style.left = `${Math.round(left)}px`;
    candlePopEl.style.top = `${Math.round(top)}px`;
  }

  function renderCandlePop(idx, dc = lastDrawCtx, forceContent = true) {
    if (!candlePopEl || idx == null || idx < 0 || idx >= N) {
      hideCandlePop();
      return;
    }
    const isEst = idx >= REAL_N;
    const bar = DATA[idx];
    let [, o, h, l, c, v] = bar;
    const q = timeframe === "1D" && !replayActive && !isEst && idx === REAL_N - 1 && displayedActiveQuote && displayedActiveQuote.symId === activeSymbol.id
      ? displayedActiveQuote
      : null;
    const prevC = idx > 0 ? DATA[idx - 1][4] : o;
    const sig = `${activeSymbol ? activeSymbol.id : ""}|${timeframe}|${replayBlind ? 1 : 0}|${idx}|${N}|${REAL_N}|${o}|${h}|${l}|${c}|${v}|${prevC}|${q ? `${q.price}|${q.prevClose}` : ""}`;
    if (!forceContent && !candlePopEl.hidden && sig === _candlePopSig) {
      positionCandlePop(dc);
      return;
    }
    _candlePopSig = sig;
    const label = formatBarLabel(bar, timeframe, false);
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
      prevClose = idx > 0 ? DATA[idx - 1][4] : o;
      diff = c - prevClose;
      pct = prevClose > 0 ? (diff / prevClose) * 100 : 0;
    }
    const barCls = isEst ? "est" : (c >= o ? "up" : "down");
    const chgCls = pctChangeClass(pct);
    const ref = Math.max(Math.abs(o), Math.abs(h), Math.abs(l), Math.abs(c), Math.abs(Number.isFinite(prevClose) ? prevClose : 0));

    candlePopEl.className = `candle-pop ${barCls}`;
    if (cpDtEl) cpDtEl.textContent = label;
    if (cpTfEl) cpTfEl.textContent = timeframe;
    if (cpEstEl) cpEstEl.hidden = !isEst;
    if (cpChgRow) cpChgRow.className = chgCls ? `cp-chg-row ${chgCls}` : "cp-chg-row";
    if (cpChgVal) {
      cpChgVal.textContent = `${fmtPriceSigned(diff, ref)} (${fmtPctChange(pct)})`;
      cpChgVal.className = chgCls ? `cp-chg-v ${chgCls}` : "cp-chg-v";
    }
    if (cpOEl) cpOEl.textContent = fmtPrice(o, ref);
    if (cpHEl) cpHEl.textContent = fmtPrice(h, ref);
    if (cpLEl) cpLEl.textContent = fmtPrice(l, ref);
    if (cpCEl) {
      cpCEl.textContent = fmtPrice(c, ref);
      cpCEl.className = (c > o ? "cp-v up" : c < o ? "cp-v down" : "cp-v");
    }

    if (cpMetaEl) {
      cpMetaEl.textContent = "";
      const addMeta = (k, val, cls = "") => {
        const sp = document.createElement("span");
        sp.className = "cp-meta-item";
        const kEl = document.createElement("span");
        kEl.className = "cp-meta-k";
        kEl.textContent = k;
        const vEl = document.createElement("span");
        vEl.className = cls ? `cp-meta-v ${cls}` : "cp-meta-v";
        vEl.textContent = val;
        sp.append(kEl, vEl);
        cpMetaEl.appendChild(sp);
      };
      const bodyDiff = c - o;
      const bodyPct = o > 0 ? (bodyDiff / o) * 100 : 0;
      const bodyCls = pctChangeClass(bodyPct);
      addMeta("O\u2192C", `${fmtPriceSigned(bodyDiff, ref)} (${fmtPctChange(bodyPct)})`, bodyCls);
      const rng = h - l;
      const rngPct = l > 0 ? (rng / l) * 100 : 0;
      addMeta("Range", `${fmtPrice(rng, ref)} (${rngPct.toFixed(2)}%)`);
      if (!isEst && hasVolume() && Number.isFinite(v) && v > 0) {
        addMeta("Vol", fmtVol(v, true));
      }
      if (!replayBlind && activeSymbol && activeSymbol.kind === "fng") {
        const rTxt = fngRating(c);
        if (rTxt) addMeta("Zone", rTxt);
      }
    }

    if (cpPrevBtn) cpPrevBtn.disabled = idx <= 0;
    if (cpNextBtn) cpNextBtn.disabled = idx >= N - 1;
    candlePopEl.hidden = false;
    _candlePopW = candlePopEl.offsetWidth || _candlePopW || 248;
    _candlePopH = candlePopEl.offsetHeight || _candlePopH || 160;
    positionCandlePop(dc);
  }

  function drawSelectedCandleHighlight(dc, i0, i1) {
    if (!dc || openCandleIdx === null || openCandleIdx < i0 || openCandleIdx > i1 || openCandleIdx < 0 || openCandleIdx >= N) return;
    const { L, idxToX, barW } = dc;
    const cx = Math.floor(idxToX(openCandleIdx)) + 0.5;
    const halfW = Math.max(3, Math.min(30, barW * 0.45));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, L.priceTop, L.plotW, L.priceH);
    ctx.clip();
    ctx.fillStyle = "rgba(2, 132, 199, 0.08)";
    ctx.fillRect(cx - halfW, L.priceTop, halfW * 2, L.priceH);
    ctx.strokeStyle = "rgba(2, 132, 199, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - halfW + 0.5, L.priceTop);
    ctx.lineTo(cx - halfW + 0.5, L.priceBottom);
    ctx.moveTo(cx + halfW - 0.5, L.priceTop);
    ctx.lineTo(cx + halfW - 0.5, L.priceBottom);
    ctx.stroke();
    ctx.restore();
  }

  function syncCandlePopOnDraw(dc) {
    if (openCandleIdx === null || !candlePopEl || candlePopEl.hidden) return;
    if (openCandleIdx < 0 || openCandleIdx >= N) {
      hideCandlePop();
      return;
    }
    renderCandlePop(openCandleIdx, dc, false);
  }

  function handleCandleClick(x, y, dc) {
    const hit = hitTestCandleBar(x, y, dc);
    if (!hit) {
      if (openCandleIdx !== null) {
        hideCandlePop();
        scheduleDraw();
      }
      return;
    }
    if (openCandleIdx === hit.idx) {
      hideCandlePop();
      scheduleDraw();
      return;
    }
    openCandleIdx = hit.idx;
    renderCandlePop(openCandleIdx, dc);
    scheduleDraw();
  }

  function stepCandlePop(delta) {
    if (openCandleIdx === null || N === 0) return;
    const next = Math.max(0, Math.min(N - 1, openCandleIdx + delta));
    if (next === openCandleIdx) return;
    openCandleIdx = next;
    const span = viewEnd - viewStart;
    const pad = Math.min(6, span * 0.12);
    if (next < viewStart + pad) {
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(next - pad, next - pad + span);
    } else if (next > viewEnd - pad) {
      pendingZoomSpan = null;
      [viewStart, viewEnd] = clampView(next + pad - span, next + pad);
    }
    renderCandlePop(openCandleIdx, lastDrawCtx);
    scheduleDraw();
  }

  if (candlePopEl) {
    candlePopEl.addEventListener("pointerdown", (e) => e.stopPropagation());
    candlePopEl.addEventListener("dblclick", (e) => e.stopPropagation());
  }
  if (cpCloseBtn) cpCloseBtn.addEventListener("click", () => { hideCandlePop(); scheduleDraw(); });
  if (cpPrevBtn) cpPrevBtn.addEventListener("click", () => stepCandlePop(-1));
  if (cpNextBtn) cpNextBtn.addEventListener("click", () => stepCandlePop(1));
