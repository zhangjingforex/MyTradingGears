
  function recomputeSignals() {
    strategySignals = [];
    strategyStatus = "";
    if (timeframe !== "1D" || signalMode === "off" || REAL_N === 0) return;

    const n = REAL_N;
    const closes = new Array(n);
    const wkKeys = [];
    const wkCloses = [];
    const dayToWk = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      closes[i] = DATA[i][4];
      const mk = bucketKey(DATA[i][0], "1W");
      if (!wkKeys.length || wkKeys[wkKeys.length - 1] !== mk) {
        wkKeys.push(mk);
        wkCloses.push(closes[i]);
      } else {
        wkCloses[wkCloses.length - 1] = closes[i];
      }
      dayToWk[i] = wkKeys.length - 1;
    }

    const wMacd = computeMacdArrays(wkCloses, 12, 26, 9);
    const m12 = computeMacdArrays(closes, 12, 26, 9);
    const m5 = signalMode === "hybrid" ? computeMacdArrays(closes, 5, 13, 5) : null;

    let ma182 = null;
    if (signalMode === "hybrid" || signalMode === "s8c") {
      ma182 = new Array(n).fill(null);
      if (n >= 182) {
        const prefix = new Float64Array(n + 1);
        for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + closes[i];
        for (let i = 181; i < n; i++) ma182[i] = (prefix[i + 1] - prefix[i - 181]) / 182;
      }
    }

    let m12Bull = null;
    let m12Bear = null;
    if (signalMode === "r2" || signalMode === "dip") {
      m12Bull = new Uint8Array(n);
      m12Bear = new Uint8Array(n);
      let prev = 0;
      for (let i = 0; i < n; i++) {
        const fa = m12.line[i];
        const fb = m12.sig[i];
        if (fa === null || fb === null) continue;
        const d = fa - fb;
        const s = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (s !== 0 && prev !== 0 && s !== prev) {
          if (s > 0) m12Bull[i] = 1;
          else m12Bear[i] = 1;
        }
        if (s !== 0) prev = s;
      }
    }

    const todayIso = utcTodayIso();
    let cur = 0;
    let entryIdx = -1;
    let entryPrice = 0;

    for (let i = 0; i < n; i++) {
      const w = dayToWk[i];
      const isSun = isUtcSundayIso(DATA[i][0]);
      // A live forming Sunday candle is NOT yet a completed Mon-Sun UTC week
      const isCompletedSun = isSun && !(i === n - 1 && DATA[i][0] === todayIso);
      const cw = isCompletedSun ? w : w - 1;
      const wl = cw >= 0 ? wMacd.line[cw] : null;
      const ws = cw >= 0 ? wMacd.sig[cw] : null;

      if (signalMode === "dip") {
        if (wl !== null && ws !== null && wl > 0 && ws > 0 && wl > ws && m12Bear[i]) {
          strategySignals.push({
            idx: i, kind: "dip", label: "DIP WATCH",
            price: closes[i], pnlPct: null, holdDays: null,
            live: i === n - 1 && DATA[i][0] === todayIso,
          });
        }
        continue;
      }

      let nxt = cur;
      if (signalMode === "hybrid") {
        if (wl !== null && ws !== null && ma182[i] !== null && m5.line[i] !== null && m5.sig[i] !== null) {
          const macroBull = wl > ws && closes[i] > ma182[i];
          nxt = (macroBull || m5.line[i] > m5.sig[i]) ? 1 : -1;
        }
      } else if (signalMode === "r2") {
        if (wl !== null && ws !== null) {
          if (wl > ws && m12Bear[i]) nxt = 1;
          else if (wl < ws && m12Bull[i]) nxt = -1;
        }
      } else if (signalMode === "s8c") {
        if (wl !== null && ws !== null && ma182[i] !== null && m12.line[i] !== null) {
          nxt = (wl > ws && closes[i] > ma182[i] && m12.line[i] > 0) ? 1 : 0;
        }
      }

      if (nxt !== cur) {
        const pnlPct = cur !== 0 && entryPrice > 0 ? cur * (closes[i] / entryPrice - 1) * 100 : null;
        const holdDays = cur !== 0 && entryIdx >= 0
          ? Math.max(0, Math.round((tsFromDateIso(DATA[i][0]) - tsFromDateIso(DATA[entryIdx][0])) / DAY_SEC))
          : null;
        const kind = nxt > 0 ? "long" : nxt < 0 ? "short" : "exit";
        const label = cur === 0
          ? (nxt > 0 ? "LONG" : "SHORT")
          : nxt === 0
            ? "EXIT \u2192 CASH"
            : (nxt > 0 ? "LONG (flip)" : "SHORT (flip)");
        strategySignals.push({
          idx: i, kind, label, price: closes[i], pnlPct, holdDays,
          prevDir: cur,
          live: i === n - 1 && DATA[i][0] === todayIso,
        });
        if (nxt !== 0) {
          entryIdx = i;
          entryPrice = closes[i];
        } else {
          entryIdx = -1;
          entryPrice = 0;
        }
        cur = nxt;
      }
    }

    if (signalMode === "dip") {
      strategyStatus = `${strategySignals.length} dip-watch alerts (1W Q1 + 1D MACD\u2193Sig)`;
    } else {
      const posName = cur > 0 ? "LONG" : cur < 0 ? "SHORT" : "CASH";
      const lastEv = strategySignals.length ? strategySignals[strategySignals.length - 1] : null;
      const sinceLbl = lastEv
        ? (replayBlind ? formatBlindBarLabel(DATA[lastEv.idx], timeframe, true) : DATA[lastEv.idx][0])
        : "";
      strategyStatus = lastEv
        ? `Current: ${posName} since ${sinceLbl} (${strategySignals.length} signals)`
        : `Current: ${posName}`;
    }
  }
