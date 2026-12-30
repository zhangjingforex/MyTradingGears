
  function recomputeMaCrosses() {
    maCrosses = [];
    maPairPrevSign = Array.from({ length: MAS.length }, () => new Array(MAS.length).fill(0));
    if (!supportsMa() || N < 2) return;
    for (let a = 0; a < MAS.length; a++) {
      const va = MAS[a].values;
      if (!va.length) continue;
      for (let b = a + 1; b < MAS.length; b++) {
        if (MAS[a].period === MAS[b].period) continue;
        const fast = MAS[a].period < MAS[b].period ? a : b;
        const slow = fast === a ? b : a;
        const vf = MAS[fast].values;
        const vs = MAS[slow].values;
        if (!vf.length || !vs.length) continue;
        let prevSign = 0;
        const start = MAS[slow].period - 1;
        for (let i = start; i < N; i++) {
          const fa = vf[i];
          const fb = vs[i];
          if (fa === null || fb === null) continue;
          const d = fa - fb;
          const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
          if (i === REAL_N - 1) maPairPrevSign[a][b] = prevSign;
          if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
            maCrosses.push({ idx: i, fast, slow, bull: sign > 0 });
          }
          if (sign !== 0) prevSign = sign;
        }
      }
    }
    maCrosses.sort((x, y) => x.idx - y.idx);
  }

  function updateMaCrossesLast() {
    if (!supportsMa() || REAL_N === 0 || N < 2 || !maPairPrevSign.length) return;
    const startIdx = REAL_N - 1;
    while (maCrosses.length && maCrosses[maCrosses.length - 1].idx >= startIdx) {
      maCrosses.pop();
    }
    const tailStart = maCrosses.length;
    for (let a = 0; a < MAS.length; a++) {
      const va = MAS[a].values;
      for (let b = a + 1; b < MAS.length; b++) {
        if (MAS[a].period === MAS[b].period) continue;
        const fast = MAS[a].period < MAS[b].period ? a : b;
        const slow = fast === a ? b : a;
        const vf = MAS[fast].values;
        const vs = MAS[slow].values;
        let prevSign = maPairPrevSign[a][b];
        for (let i = startIdx; i < N; i++) {
          const fa = vf[i];
          const fb = vs[i];
          if (fa === null || fa === undefined || fb === null || fb === undefined) continue;
          const d = fa - fb;
          const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
          if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
            maCrosses.push({ idx: i, fast, slow, bull: sign > 0 });
          }
          if (sign !== 0) prevSign = sign;
        }
      }
    }
    if (maCrosses.length > tailStart + 1) {
      maCrosses.sort((x, y) => x.idx - y.idx);
    }
  }

  function recomputeMas() {
    const periods = getMaPeriods(timeframe);
    if (!periods || N === 0) {
      for (const ma of MAS) ma.values = [];
      maCrosses = [];
      maPairPrevSign = [];
      return;
    }
    for (let k = 0; k < MAS.length; k++) MAS[k].period = periods[k];
    const prefix = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) prefix[i + 1] = prefix[i] + DATA[i][4];
    for (const ma of MAS) {
      const p = ma.period;
      const vals = new Array(N).fill(null);
      for (let i = p - 1; i < N; i++) {
        vals[i] = (prefix[i + 1] - prefix[i + 1 - p]) / p;
      }
      ma.values = vals;
      ma.tailSum = REAL_N >= p ? prefix[REAL_N - 1] - prefix[REAL_N - p] : 0;
    }
    recomputeMaCrosses();
  }

  function updateMaLast() {
    if (!supportsMa() || REAL_N === 0) return;
    const startIdx = REAL_N - 1;
    for (const ma of MAS) {
      const p = ma.period;
      if (ma.values.length !== N || N < p) continue;
      if (REAL_N >= p) {
        let s = ma.tailSum;
        for (let i = startIdx; i < N; i++) {
          s += DATA[i][4];
          ma.values[i] = s / p;
          s -= DATA[i - p + 1][4];
        }
      } else {
        const firstI = p - 1;
        let s = 0;
        for (let j = 0; j < firstI; j++) s += DATA[j][4];
        for (let i = firstI; i < N; i++) {
          s += DATA[i][4];
          ma.values[i] = s / p;
          s -= DATA[i - p + 1][4];
        }
      }
    }
    updateMaCrossesLast();
  }

  let maExtraEl = null;
  let maGearBtn = null;
  let maEyeBtn = null;
  const MA_EYE_ON_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 8s2.4-4 6.2-4 6.2 4 6.2 4-2.4 4-6.2 4-6.2-4-6.2-4z"/><circle cx="8" cy="8" r="1.7"/></svg>`;
  const MA_EYE_OFF_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.2 2.2l11.6 11.6"/><path d="M6.4 4.2A6.6 6.6 0 018 4c3.8 0 6.2 4 6.2 4a11 11 0 01-1.9 2.3M9.7 11.8A6.6 6.6 0 018 12c-3.8 0-6.2-4-6.2-4a11 11 0 012.5-2.7"/></svg>`;

  function updateMaLegend(idx) {
    const canMa = supportsMa() && REAL_N > 0;
    const showMas = canMa && showMa;
    const showEye = canMa && !IS_EMBED;
    const anyExtra = REAL_N > 0 && (ind.bb || ind.vwap || ind.st || ind.ema);
    const hideForMax = Boolean(lastDrawCtx && lastDrawCtx.L && lastDrawCtx.L.priceH <= 0);
    maLegendEl.hidden = hideForMax || !(showMas || showEye || anyExtra);
    if (maLegendEl.hidden) return;
    if (maEyeBtn) {
      const anyOn = showMa && MAS.some((m) => m.enabled);
      maEyeBtn.hidden = !showEye;
      if (showEye) {
        const stateKey = anyOn ? "on" : (showMa ? "alloff" : "hidden");
        if (maEyeBtn.dataset.state !== stateKey) {
          maEyeBtn.dataset.state = stateKey;
          maEyeBtn.innerHTML = anyOn ? MA_EYE_ON_SVG : (showMa ? MA_EYE_OFF_SVG : `${MA_EYE_OFF_SVG}<span>MA</span>`);
        }
        maEyeBtn.classList.toggle("off", !anyOn);
        maEyeBtn.setAttribute("aria-pressed", String(anyOn));
        maEyeBtn.title = anyOn ? "Hide all moving averages" : "Show moving averages";
        maEyeBtn.setAttribute("aria-label", maEyeBtn.title);
      }
    }
    const i = idx == null ? REAL_N - 1 : Math.max(0, Math.min(N - 1, idx));
    const ri = Math.min(i, REAL_N - 1);
    const ref = Math.max(Math.abs(DATA[REAL_N - 1][4]), Math.abs(DATA[i][4]));
    for (const ma of MAS) {
      if (!ma.btn) continue;
      ma.btn.hidden = !showMas;
      if (!showMas) continue;
      const v = ma.values[i];
      ma.valEl.textContent = v === null || v === undefined ? "\u2014" : fmtPrice(v, ref);
      ma.btn.classList.toggle("off", !ma.enabled);
      ma.btn.setAttribute("aria-pressed", String(ma.enabled));
    }
    if (maGearBtn) maGearBtn.hidden = !showMas || IS_EMBED;
    if (!maExtraEl) {
      maExtraEl = document.createElement("span");
      maExtraEl.className = "ma-item";
      maExtraEl.style.cursor = "default";
      maExtraEl.style.pointerEvents = "none";
      maLegendEl.appendChild(maExtraEl);
    }
    if (!anyExtra) { maExtraEl.hidden = true; maExtraEl.innerHTML = ""; return; }
    const parts = [];
    if (ind.bb && bbData.mid[i] != null) parts.push(`<span style="color:#0284c7">BB</span> ${fmtPrice(bbData.upper[i], ref)}/${fmtPrice(bbData.mid[i], ref)}/${fmtPrice(bbData.lower[i], ref)}`);
    if (ind.vwap && vwapData[ri] != null) parts.push(`<span style="color:#0369a1">VWAP</span> ${fmtPrice(vwapData[ri], ref)}`);
    if (ind.st && stData.val[ri] != null) parts.push(`<span style="color:${stData.dir[ri] === 1 ? "#089981" : "#d92d20"}">ST</span> ${fmtPrice(stData.val[ri], ref)}`);
    if (ind.ema) {
      const ep = EMA_SPECS.map((s, k) => emaData[k]?.[i] != null ? `<span style="color:${s.color}">E${s.p}</span> ${fmtPrice(emaData[k][i], ref)}` : "").filter(Boolean);
      if (ep.length) parts.push(ep.join(" "));
    }
    maExtraEl.hidden = !parts.length;
    maExtraEl.innerHTML = parts.join(" &nbsp; ");
  }

  function initMaLegend() {
    maLegendEl.innerHTML = "";
    if (!IS_EMBED) {
      maEyeBtn = document.createElement("button");
      maEyeBtn.type = "button";
      maEyeBtn.className = "ma-item ma-gear ma-eye";
      maEyeBtn.id = "ma-legend-eye";
      maEyeBtn.title = "Hide all moving averages";
      maEyeBtn.setAttribute("aria-label", "Hide all moving averages");
      maEyeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      maEyeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleMa();
      });
      maLegendEl.appendChild(maEyeBtn);
    }
    for (const ma of MAS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ma-item";
      btn.dataset.ma = ma.name;
      btn.title = `Toggle ${ma.name} (${ma.period}-day SMA)`;
      btn.setAttribute("aria-pressed", String(ma.enabled));

      const swatch = document.createElement("span");
      swatch.className = "ma-swatch";
      swatch.style.background = ma.color;

      const lbl = document.createElement("span");
      lbl.textContent = `${ma.name}(${ma.period})`;

      const val = document.createElement("span");
      val.style.color = ma.color;
      val.textContent = "\u2014";

      btn.append(swatch, lbl, val);
      btn.addEventListener("click", () => {
        ma.enabled = !ma.enabled;
        saveMaEnabled();
        syncButtons();
        scheduleDraw();
      });
      ma.btn = btn;
      ma.lblEl = lbl;
      ma.valEl = val;
      maLegendEl.appendChild(btn);
    }
    if (!IS_EMBED) {
      maGearBtn = document.createElement("button");
      maGearBtn.type = "button";
      maGearBtn.className = "ma-item ma-gear";
      maGearBtn.id = "ma-legend-gear";
      maGearBtn.title = "Edit MA periods";
      maGearBtn.setAttribute("aria-label", "Edit MA periods");
      maGearBtn.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.3"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/></svg>`;
      maGearBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      maGearBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (maCfgBtn) maCfgBtn.click();
      });
      maLegendEl.appendChild(maGearBtn);
    }
  }

  function recomputeVolMa() {
    const out = new Array(N).fill(null);
    if (REAL_N >= VOL_MA_PERIOD) {
      // Direct window sum prevents cumulative floating-point drift after massive volume spikes
      for (let i = VOL_MA_PERIOD - 1; i < REAL_N; i++) {
        let sum = 0;
        for (let j = i - VOL_MA_PERIOD + 1; j <= i; j++) sum += DATA[j][5];
        out[i] = sum / VOL_MA_PERIOD;
      }
    }
    volMa = out;
  }

  function updateVolMaLast() {
    if (REAL_N < VOL_MA_PERIOD || volMa.length !== N) return;
    let sum = 0;
    for (let i = REAL_N - VOL_MA_PERIOD; i < REAL_N; i++) sum += DATA[i][5];
    volMa[REAL_N - 1] = sum / VOL_MA_PERIOD;
  }

  function recomputeMacdCrosses() {
    macdCrosses = [];
    macdPairPrevSign = [0, 0, 0];
    if (N < 2) return;
    const sigStart = MACD_SLOW + MACD_SIGNAL - 2;
    const starts = [sigStart, MACD_SLOW - 1, sigStart];
    for (let pair = 0; pair < 3; pair++) {
      let prevSign = 0;
      const va = pair === 2 ? macd.signal : macd.line;
      const vb = pair === 0 ? macd.signal : null;
      for (let i = starts[pair]; i < N; i++) {
        const fa = va[i];
        const fb = vb ? vb[i] : 0;
        if (fa === null || fb === null) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (i === REAL_N - 1) macdPairPrevSign[pair] = prevSign;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          macdCrosses.push({ idx: i, pair, bull: sign > 0 });
        }
        if (sign !== 0) prevSign = sign;
      }
    }
    macdCrosses.sort((x, y) => x.idx - y.idx);
  }

  function updateMacdCrossesLast() {
    if (REAL_N === 0 || N < 2) return;
    const startIdx = REAL_N - 1;
    while (macdCrosses.length && macdCrosses[macdCrosses.length - 1].idx >= startIdx) {
      macdCrosses.pop();
    }
    const tailStart = macdCrosses.length;
    for (let pair = 0; pair < 3; pair++) {
      let prevSign = macdPairPrevSign[pair];
      const va = pair === 2 ? macd.signal : macd.line;
      const vb = pair === 0 ? macd.signal : null;
      for (let i = startIdx; i < N; i++) {
        const fa = va[i];
        const fb = vb ? vb[i] : 0;
        if (fa === null || fa === undefined || fb === null || fb === undefined) continue;
        const d = fa - fb;
        const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
          macdCrosses.push({ idx: i, pair, bull: sign > 0 });
        }
        if (sign !== 0) prevSign = sign;
      }
    }
    if (macdCrosses.length > tailStart + 1) {
      macdCrosses.sort((x, y) => x.idx - y.idx);
    }
  }

  function recomputeMacd() {
    const emaFast = new Array(N).fill(null);
    const emaSlow = new Array(N).fill(null);
    const line = new Array(N).fill(null);
    const signal = new Array(N).fill(null);
    const hist = new Array(N).fill(null);

    if (N >= MACD_FAST) {
      let sum = 0;
      for (let i = 0; i < MACD_FAST; i++) sum += DATA[i][4];
      emaFast[MACD_FAST - 1] = sum / MACD_FAST;
      for (let i = MACD_FAST; i < N; i++) {
        emaFast[i] = DATA[i][4] * MACD_K_FAST + emaFast[i - 1] * (1 - MACD_K_FAST);
      }
    }

    if (N >= MACD_SLOW) {
      let sum = 0;
      for (let i = 0; i < MACD_SLOW; i++) sum += DATA[i][4];
      emaSlow[MACD_SLOW - 1] = sum / MACD_SLOW;
      line[MACD_SLOW - 1] = emaFast[MACD_SLOW - 1] - emaSlow[MACD_SLOW - 1];
      for (let i = MACD_SLOW; i < N; i++) {
        emaSlow[i] = DATA[i][4] * MACD_K_SLOW + emaSlow[i - 1] * (1 - MACD_K_SLOW);
        line[i] = emaFast[i] - emaSlow[i];
      }
    }

    const sigStart = MACD_SLOW + MACD_SIGNAL - 2;
    if (N > sigStart) {
      let sum = 0;
      for (let i = MACD_SLOW - 1; i <= sigStart; i++) sum += line[i];
      signal[sigStart] = sum / MACD_SIGNAL;
      hist[sigStart] = line[sigStart] - signal[sigStart];
      for (let i = sigStart + 1; i < N; i++) {
        signal[i] = line[i] * MACD_K_SIG + signal[i - 1] * (1 - MACD_K_SIG);
        hist[i] = line[i] - signal[i];
      }
    }

    macd = { emaFast, emaSlow, line, signal, hist };
    recomputeMacdCrosses();
    recomputeExtraIndicators();
  }

  function recomputeExtraIndicators() {
    const n = N;
    const rn = REAL_N;
    haData = [];
    bbData = { upper: [], mid: [], lower: [] };
    emaData = [[], [], [], []];
    vwapData = [];
    stData = { val: [], dir: [] };
    rsiData = [];
    stochData = { k: [], d: [] };
    atrData = [];
    if (rn === 0) return;

    if (chartType === "ha") {
      haData = new Array(n);
      for (let i = 0; i < n; i++) {
        const [, o, h, l, c] = DATA[i];
        const hc = (o + h + l + c) / 4;
        const ho = i === 0 ? (o + c) / 2 : (haData[i - 1][0] + haData[i - 1][3]) / 2;
        haData[i] = [ho, Math.max(h, ho, hc), Math.min(l, ho, hc), hc];
      }
    }

    if (ind.bb) {
      const p = 20, mult = 2;
      const up = new Array(n).fill(null), mid = new Array(n).fill(null), lo = new Array(n).fill(null);
      for (let i = p - 1; i < n; i++) {
        let sum = 0;
        for (let j = i - p + 1; j <= i; j++) sum += DATA[j][4];
        const m = sum / p;
        let sq = 0;
        for (let j = i - p + 1; j <= i; j++) { const d = DATA[j][4] - m; sq += d * d; }
        const sd = Math.sqrt(sq / p);
        mid[i] = m; up[i] = m + mult * sd; lo[i] = m - mult * sd;
      }
      bbData = { upper: up, mid, lower: lo };
    }

    if (ind.ema) {
      for (let s = 0; s < EMA_SPECS.length; s++) {
        const p = EMA_SPECS[s].p;
        const k = 2 / (p + 1);
        const arr = new Array(n).fill(null);
        if (n >= p) {
          let sum = 0;
          for (let i = 0; i < p; i++) sum += DATA[i][4];
          let prev = sum / p;
          arr[p - 1] = prev;
          for (let i = p; i < n; i++) { prev = DATA[i][4] * k + prev * (1 - k); arr[i] = prev; }
        }
        emaData[s] = arr;
      }
    }

    if (ind.vwap) {
      const arr = new Array(n).fill(null);
      const hourly = isHourly(timeframe);
      let bucket = null, cumPV = 0, cumV = 0;
      for (let i = 0; i < rn; i++) {
        const row = DATA[i];
        const h = row[2], l = row[3], c = row[4], v = row[5];
        const b = hourly ? Math.floor(row[8] / DAY_SEC) : row[0].slice(0, 4);
        if (b !== bucket) { bucket = b; cumPV = 0; cumV = 0; }
        if (v > 0) { cumPV += ((h + l + c) / 3) * v; cumV += v; }
        arr[i] = cumV > 0 ? cumPV / cumV : (i > 0 && b === bucket ? arr[i - 1] : null);
      }
      vwapData = arr;
    }

    const needStats = Boolean(sidePanel && !sidePanel.hidden && typeof showWlDetails !== "undefined" && showWlDetails);
    if (ind.atr || needStats) {
      const p = 14;
      const arr = new Array(n).fill(null);
      if (rn >= p) {
        let sum = 0;
        for (let i = 0; i < rn; i++) {
          const [, , h, l] = DATA[i];
          const pc = i > 0 ? DATA[i - 1][4] : DATA[i][1];
          const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
          if (i < p) { sum += tr; if (i === p - 1) arr[i] = sum / p; }
          else arr[i] = (arr[i - 1] * (p - 1) + tr) / p;
        }
      }
      atrData = arr;
    }

    if (ind.st) {
      const p = 10, mult = 3;
      const val = new Array(n).fill(null), dir = new Array(n).fill(0);
      if (rn >= p) {
        let sum = 0, atr = 0, fu = 0, fl = 0, d = 1;
        for (let i = 0; i < rn; i++) {
          const [, , h, l, c] = DATA[i];
          const pc = i > 0 ? DATA[i - 1][4] : DATA[i][1];
          const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
          if (i < p) {
            sum += tr;
            if (i < p - 1) continue;
            atr = sum / p;
            const hl2 = (h + l) / 2;
            fu = hl2 + mult * atr; fl = hl2 - mult * atr;
            d = c >= fl ? 1 : -1;
          } else {
            atr = (atr * (p - 1) + tr) / p;
            const hl2 = (h + l) / 2;
            const bu = hl2 + mult * atr, bl = hl2 - mult * atr;
            const prevC = DATA[i - 1][4];
            fu = (bu < fu || prevC > fu) ? bu : fu;
            fl = (bl > fl || prevC < fl) ? bl : fl;
            if (d === -1 && c > fu) d = 1;
            else if (d === 1 && c < fl) d = -1;
          }
          dir[i] = d;
          val[i] = d === 1 ? fl : fu;
        }
      }
      stData = { val, dir };
    }

    if (ind.rsi || needStats) {
      const p = 14;
      const arr = new Array(n).fill(null);
      if (rn > p) {
        let avgG = 0, avgL = 0;
        for (let i = 1; i <= p; i++) {
          const diff = DATA[i][4] - DATA[i - 1][4];
          if (diff > 0) avgG += diff; else avgL -= diff;
        }
        avgG /= p; avgL /= p;
        arr[p] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
        for (let i = p + 1; i < n; i++) {
          const diff = DATA[i][4] - DATA[i - 1][4];
          avgG = (avgG * (p - 1) + (diff > 0 ? diff : 0)) / p;
          avgL = (avgL * (p - 1) + (diff < 0 ? -diff : 0)) / p;
          arr[i] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
        }
      }
      rsiData = arr;
    }

    if (ind.stoch) {
      const kp = 14, smooth = 3, dp = 3;
      const raw = new Array(n).fill(null);
      for (let i = kp - 1; i < rn; i++) {
        let hh = -Infinity, ll = Infinity;
        for (let j = i - kp + 1; j <= i; j++) {
          if (DATA[j][2] > hh) hh = DATA[j][2];
          if (DATA[j][3] < ll) ll = DATA[j][3];
        }
        raw[i] = hh === ll ? 50 : ((DATA[i][4] - ll) / (hh - ll)) * 100;
      }
      const smaArr = (src, len) => {
        const out = new Array(n).fill(null);
        for (let i = len - 1; i < n; i++) {
          let s = 0, ok = true;
          for (let j = i - len + 1; j <= i; j++) { if (src[j] === null) { ok = false; break; } s += src[j]; }
          if (ok) out[i] = s / len;
        }
        return out;
      };
      const kArr = smaArr(raw, smooth);
      stochData = { k: kArr, d: smaArr(kArr, dp) };
    }

    if (_updateStats) _updateStats();
  }

  function updateMacdLast() {
    if (REAL_N === 0) return;
    if (REAL_N <= MACD_SLOW + MACD_SIGNAL - 1) {
      recomputeMacd();
      return;
    }
    for (let i = REAL_N - 1; i < N; i++) {
      const c = DATA[i][4];
      const ef = c * MACD_K_FAST + macd.emaFast[i - 1] * (1 - MACD_K_FAST);
      const es = c * MACD_K_SLOW + macd.emaSlow[i - 1] * (1 - MACD_K_SLOW);
      const m = ef - es;
      const sg = m * MACD_K_SIG + macd.signal[i - 1] * (1 - MACD_K_SIG);
      macd.emaFast[i] = ef;
      macd.emaSlow[i] = es;
      macd.line[i] = m;
      macd.signal[i] = sg;
      macd.hist[i] = m - sg;
    }
    updateMacdCrossesLast();
    const needExtra = Boolean(
      chartType === "ha" || ind.bb || ind.ema || ind.vwap || ind.st || ind.rsi || ind.stoch || ind.atr ||
      (sidePanel && !sidePanel.hidden && typeof showWlDetails !== "undefined" && showWlDetails)
    );
    if (needExtra) {
      const now = Date.now();
      const elapsed = updateMacdLast._t ? now - updateMacdLast._t : 9999;
      if (elapsed >= 250) {
        if (updateMacdLast._timer) { clearTimeout(updateMacdLast._timer); updateMacdLast._timer = 0; }
        updateMacdLast._t = now;
        recomputeExtraIndicators();
      } else if (!updateMacdLast._timer) {
        updateMacdLast._timer = setTimeout(() => {
          updateMacdLast._timer = 0;
          updateMacdLast._t = Date.now();
          recomputeExtraIndicators();
          scheduleDraw();
        }, Math.max(20, 250 - elapsed));
      }
    }
  }

  function computeMacdArrays(closes, fast, slow, sigP) {
    const n = closes.length;
    const ef = new Array(n).fill(null);
    const es = new Array(n).fill(null);
    const line = new Array(n).fill(null);
    const sig = new Array(n).fill(null);
    const kf = 2 / (fast + 1);
    const ks = 2 / (slow + 1);
    const kg = 2 / (sigP + 1);
    if (n >= fast) {
      let s = 0;
      for (let i = 0; i < fast; i++) s += closes[i];
      ef[fast - 1] = s / fast;
      for (let i = fast; i < n; i++) ef[i] = closes[i] * kf + ef[i - 1] * (1 - kf);
    }
    if (n >= slow) {
      let s = 0;
      for (let i = 0; i < slow; i++) s += closes[i];
      es[slow - 1] = s / slow;
      line[slow - 1] = ef[slow - 1] - es[slow - 1];
      for (let i = slow; i < n; i++) {
        es[i] = closes[i] * ks + es[i - 1] * (1 - ks);
        line[i] = ef[i] - es[i];
      }
    }
    const s0 = slow + sigP - 2;
    if (n > s0) {
      let s = 0;
      for (let i = slow - 1; i <= s0; i++) s += line[i];
      sig[s0] = s / sigP;
      for (let i = s0 + 1; i < n; i++) sig[i] = line[i] * kg + sig[i - 1] * (1 - kg);
    }
    return { line, sig };
  }
