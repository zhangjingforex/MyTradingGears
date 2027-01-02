  // --- TradingView-style Android Symbol Overview & Intraday Chart ---
  const tvOvViewEl = document.getElementById("tv-ov-view");
  const tvOvBackBtn = document.getElementById("tv-ov-back");
  const tvOvAvEl = document.getElementById("tv-ov-av");
  const tvOvSymEl = document.getElementById("tv-ov-sym");
  const tvOvExchEl = document.getElementById("tv-ov-exch");
  const tvOvNameEl = document.getElementById("tv-ov-name");
  const tvOvStarBtn = document.getElementById("tv-ov-star");
  const tvOvInfoBtn = document.getElementById("tv-ov-info");
  const tvOvFullTopBtn = document.getElementById("tv-ov-full-top");
  const tvOvFullTopLbl = document.getElementById("tv-ov-full-top-lbl");
  const tvOvScrollEl = document.getElementById("tv-ov-scroll");
  const tvOvPxEl = document.getElementById("tv-ov-px");
  const tvOvCcyEl = document.getElementById("tv-ov-ccy");
  const tvOvStatusEl = document.getElementById("tv-ov-status");
  const tvOvChgEl = document.getElementById("tv-ov-chg");
  const tvOvPeriodEl = document.getElementById("tv-ov-period");
  const tvOvExtEl = document.getElementById("tv-ov-ext");
  const tvOvChartWrapEl = document.getElementById("tv-ov-chart-wrap");
  const tvOvCanvas = document.getElementById("tv-ov-canvas");
  const tvOvLoadingEl = document.getElementById("tv-ov-loading");
  const tvOvRangesEl = document.getElementById("tv-ov-ranges");
  const tvOvToChartBtn = document.getElementById("tv-ov-to-chart");
  const tvOvToChartLbl = document.getElementById("tv-ov-to-chart-lbl");
  const tvOvBaseCardEl = document.getElementById("tv-ov-base-card");
  const tvOvStatsTitleEl = document.getElementById("tv-ov-stats-title");
  const tvOvRangeBarsEl = document.getElementById("tv-ov-range-bars");
  const tvOvStatsGridEl = document.getElementById("tv-ov-stats-grid");

  const QQ_MINUTE_API = "https://web.ifzq.gtimg.cn/appstock/app/minute/query";
  const OV_CACHE_TTL_MS = 45 * 1000;
  const OV_RANGE_LABELS = {
    "1D": "Today",
    "5D": "Past 5 Days",
    "1M": "Past Month",
    "6M": "Past 6 Months",
    "YTD": "Year to Date",
    "1Y": "Past Year",
    "5Y": "Past 5 Years",
    "ALL": "All Time",
  };

  const ovSeriesCache = new Map(); // `${symId}|${rng}` -> { ts, series }
  let ovSym = null;
  let ovRange = "1D";
  let ovGen = 0;
  let ovAbort = null;
  let ovSeries = null; // { pts: [{ ts, px, vol, ext, dateIso, timeLbl }], refPx, isIntraday, sessDate, openPx, highPx, lowPx, totalVol }
  let ovScrubIdx = -1;
  let ovScrubActive = false;
  let ovPointerState = null;
  let ovDrawRaf = 0;

  function ovSupportsIntraday(sym) {
    if (!sym) return false;
    if (sym.provider === "index") return isIndexHourlyCapable(sym);
    if (sym.provider === "fng") return false;
    if (sym.cnbcDailyOnly || sym.noHourly) return false;
    return true;
  }

  function ovCurrencyCode(sym) {
    if (!sym) return "";
    if (sym.kind === "pct") return "%";
    if (sym.kind === "fng" || sym.id === "ALTSEASON") return "0\u2013100";
    if (sym.currency) return sym.currency;
    if (sym.quote) return sym.quote;
    if (sym.market === "hk") return "HKD";
    if (sym.market === "cn") return "CNY";
    if (sym.provider === "coinbase" || sym.provider === "hyperliquid" || sym.market === "us" || sym.kind === "mcap") return "USD";
    return "";
  }

  function ovFormatLocalTime(tsSec, tz, withDate = false) {
    if (!Number.isFinite(tsSec)) return "";
    try {
      const dt = new Date(tsSec * 1000);
      if (withDate) {
        return new Intl.DateTimeFormat("en-US", {
          timeZone: tz || undefined,
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(dt);
      }
      return new Intl.DateTimeFormat("en-US", {
        timeZone: tz || undefined,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(dt);
    } catch (_) {
      const d = new Date(tsSec * 1000);
      const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
      return withDate ? `${d.toISOString().slice(5, 10)} ${hm}` : hm;
    }
  }

  function ovExchDateAndHm(tsSec, tz) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(new Date(tsSec * 1000));
      let y = "", mo = "", d = "", h = "00", mi = "00";
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.type === "year") y = p.value;
        else if (p.type === "month") mo = p.value;
        else if (p.type === "day") d = p.value;
        else if (p.type === "hour") h = p.value === "24" ? "00" : p.value;
        else if (p.type === "minute") mi = p.value;
      }
      return { dateIso: `${y}-${mo}-${d}`, hm: `${h}:${mi}`, mins: Number(h) * 60 + Number(mi) };
    } catch (_) {
      const iso = new Date(tsSec * 1000).toISOString();
      const hm = iso.slice(11, 16);
      return { dateIso: iso.slice(0, 10), hm, mins: Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) };
    }
  }

  function ovIsExtendedHm(sym, hm, dateIso = "") {
    if (!sym || !hm) return false;
    if (sym.kind !== "stock") return false;
    if (sym.market === "us") {
      const closeMins = dateIso && typeof usNyseRegCloseMins === "function" ? usNyseRegCloseMins(dateIso) : 16 * 60;
      const effClose = closeMins > 0 ? closeMins : 16 * 60;
      const mins = Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
      if (Number.isFinite(mins)) return mins < 9 * 60 + 30 || mins >= effClose;
      return hm < "09:30" || hm >= "16:00";
    }
    if (sym.market === "hk") return hm < "09:30" || hm >= "16:00";
    return false;
  }

  function ovCleanUsIntradayPts(sym, pts, sessDay, regClosePx = NaN) {
    if (!sym || sym.market !== "us" || sym.kind !== "stock" || !Array.isArray(pts) || !pts.length) return pts;
    const rawCloseMins = sessDay && typeof usNyseRegCloseMins === "function" ? usNyseRegCloseMins(sessDay) : 16 * 60;
    const closeMins = rawCloseMins > 0 ? rawCloseMins : 16 * 60;
    let closeRef = Number.isFinite(regClosePx) && regClosePx > 0 ? regClosePx : NaN;
    if (!Number.isFinite(closeRef)) {
      for (let i = pts.length - 1; i >= 0; i--) {
        if (!pts[i].ext && Number.isFinite(pts[i].px) && pts[i].px > 0) {
          closeRef = pts[i].px;
          break;
        }
      }
    }
    // Strip CNBC's zero-volume flat after-hours phantom echoes (V=0, O=H=L=C=<regular close>)
    // emitted at 16:07/16:12/18:27/19:57 ET that abruptly snap the intraday line back to 4:00 PM close.
    const cleaned = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const mins = Number.isFinite(p.mins)
        ? p.mins
        : (p.hm ? Number(p.hm.slice(0, 2)) * 60 + Number(p.hm.slice(3, 5)) : NaN);
      const isAfterClose = Number.isFinite(mins) ? mins >= closeMins : Boolean(p.ext && p.hm >= "16:00");
      if (isAfterClose && p.vol === 0 && Math.abs((p.h ?? p.px) - (p.l ?? p.px)) < 1e-9) {
        continue;
      }
      cleaned.push(p);
    }
    const out = cleaned.length ? cleaned : pts;
    // Guard against NYSE Arca's 20:00 ET settlement-close tick contaminating the final 19:55-19:59 5M bar
    // even when V > 0 (e.g. SOXL/GLD/BITU/UVXY where O != closeRef but C snaps straight to closeRef).
    const last = out[out.length - 1];
    if (last && last.ext && Number.isFinite(closeRef) && closeRef > 0) {
      const lastMins = Number.isFinite(last.mins)
        ? last.mins
        : (last.hm ? Number(last.hm.slice(0, 2)) * 60 + Number(last.hm.slice(3, 5)) : NaN);
      if (
        Number.isFinite(lastMins) &&
        lastMins >= closeMins + 230 &&
        Math.abs(last.px - closeRef) < 1e-4 &&
        Number.isFinite(last.o) &&
        Math.abs(last.o - closeRef) / Math.max(closeRef, 1) > 0.001
      ) {
        last.px = last.o;
        if (Math.abs(last.l - closeRef) < 1e-4) last.l = Math.min(last.o, last.px);
        if (Math.abs(last.h - closeRef) < 1e-4) last.h = Math.max(last.o, last.px);
      }
    }
    return out;
  }

  function ovApplyLiveQuoteToSeries(sym, series, q, nowMs = Date.now()) {
    if (!sym || !series || !series.isIntraday || !Array.isArray(series.pts) || !series.pts.length || !q) return false;
    const pts = series.pts;
    const last = pts[pts.length - 1];
    const isUsStock = typeof isUsStockSym === "function"
      ? isUsStockSym(sym)
      : (sym.market === "us" && sym.kind === "stock");

    if (isUsStock) {
      const regPx = Number.isFinite(q.px) ? q.px : (Number.isFinite(q.price) ? q.price : NaN);
      const normQ = {
        px: regPx,
        status: q.status || "",
        regDate: q.regDate || "",
        ext: q.ext || null,
      };
      const isRegOpen = typeof isUsRegularMarketOpen === "function"
        ? isUsRegularMarketOpen(normQ, nowMs)
        : (String(normQ.status || "").toUpperCase() === "REG_MKT");

      if (isRegOpen) {
        if (!Number.isFinite(regPx) || regPx <= 0) return false;
        if (normQ.regDate && series.sessDate && normQ.regDate !== series.sessDate) return false;
        if (last.ext) return false;
        if (Math.abs(last.px - regPx) > 1e-12) {
          last.px = regPx;
          if (regPx > series.highPx) series.highPx = regPx;
          if (regPx < series.lowPx) series.lowPx = regPx;
          return true;
        }
        return false;
      }

      // Outside US regular hours: NEVER clobber extended-hours bars with the regular close price (regPx)
      // or synthetic weekend/holiday Hyperliquid quotes.
      const visExt = typeof visibleWlExt === "function" ? visibleWlExt(sym, normQ, nowMs) : normQ.ext;
      if (!visExt || visExt.tag === "HL" || !Number.isFinite(visExt.px) || visExt.px <= 0) return false;

      if (visExt.synthetic) {
        // No after-hours trade yet today: only keep the regular close on a non-extended tail.
        if (last.ext) return false;
        if (normQ.regDate && series.sessDate && normQ.regDate !== series.sessDate) return false;
        if (Math.abs(last.px - visExt.px) > 1e-12) {
          last.px = visExt.px;
          if (visExt.px > series.highPx) series.highPx = visExt.px;
          if (visExt.px < series.lowPx) series.lowPx = visExt.px;
          return true;
        }
        return false;
      }

      const extDate = visExt.dateIso || "";
      if (extDate && series.sessDate && extDate !== series.sessDate) {
        return false;
      }
      const exTz = exchangeTzFor(sym);
      const extTsSec = Number.isFinite(visExt.tsMs) ? Math.floor(visExt.tsMs / 1000) : NaN;
      if (last.ext) {
        let changed = false;
        if (last.liveExtPt && Number.isFinite(extTsSec) && extTsSec > last.ts) {
          const info = ovExchDateAndHm(extTsSec, exTz);
          last.ts = extTsSec;
          last.hm = info.hm;
          last.mins = info.mins;
          last.timeLbl = info.hm;
          changed = true;
        }
        if (Math.abs(last.px - visExt.px) > 1e-12) {
          last.px = visExt.px;
          if (visExt.px > series.highPx) series.highPx = visExt.px;
          if (visExt.px < series.lowPx) series.lowPx = visExt.px;
          changed = true;
        }
        return changed;
      }
      if (visExt.tag === "AH") {
        const ptTs = Number.isFinite(extTsSec) && extTsSec > last.ts ? extTsSec : (last.ts + 60);
        const info = ovExchDateAndHm(ptTs, exTz);
        pts.push({
          ts: ptTs,
          o: visExt.px,
          h: visExt.px,
          l: visExt.px,
          px: visExt.px,
          vol: 0,
          ext: true,
          dateIso: extDate || info.dateIso,
          hm: info.hm,
          mins: info.mins,
          timeLbl: info.hm,
          liveExtPt: true,
        });
        if (visExt.px > series.highPx) series.highPx = visExt.px;
        if (visExt.px < series.lowPx) series.lowPx = visExt.px;
        return true;
      }
      return false;
    }

    const livePx = Number.isFinite(q.px) ? q.px : (Number.isFinite(q.price) ? q.price : NaN);
    if (!Number.isFinite(livePx) || livePx <= 0) return false;
    if (Math.abs(last.px - livePx) > 1e-12) {
      last.px = livePx;
      if (livePx > series.highPx) series.highPx = livePx;
      if (livePx < series.lowPx) series.lowPx = livePx;
      return true;
    }
    return false;
  }

  function ovGetBestLiveQuote(sym) {
    if (!sym) return null;
    const wq = typeof wlQuotes !== "undefined" ? wlQuotes.get(sym.id) : null;
    const hasAct = Boolean(activeSymbol && activeSymbol.id === sym.id && displayedActiveQuote && displayedActiveQuote.symId === sym.id);
    if (hasAct) {
      // Do not let a bar-derived daily fallback quote shadow a fresher live API quote from wlQuotes
      const actIsDaily = displayedActiveQuote.src === "daily";
      const wqIsLiveApi = Boolean(wq && Number.isFinite(wq.px) && wq.src !== "daily" && (wq.ext || wq.status));
      if (actIsDaily && wqIsLiveApi) {
        return {
          px: wq.px,
          prevClose: Number.isFinite(wq.prevClose) ? wq.prevClose : NaN,
          chgPct: Number.isFinite(wq.chgPct) ? wq.chgPct : NaN,
          ext: wq.ext || null,
          status: wq.status || "",
          regDate: wq.regDate || "",
        };
      }
      return {
        px: displayedActiveQuote.price,
        prevClose: displayedActiveQuote.prevClose,
        chgPct: displayedActiveQuote.pct,
        ext: displayedActiveQuote.ext !== undefined ? displayedActiveQuote.ext : (wq ? (wq.ext || null) : null),
        status: displayedActiveQuote.status || (wq ? (wq.status || "") : ""),
        regDate: displayedActiveQuote.regDate || (wq ? (wq.regDate || "") : ""),
      };
    }
    if (wq && Number.isFinite(wq.px)) {
      return {
        px: wq.px,
        prevClose: Number.isFinite(wq.prevClose) ? wq.prevClose : NaN,
        chgPct: Number.isFinite(wq.chgPct) ? wq.chgPct : NaN,
        ext: wq.ext || null,
        status: wq.status || "",
        regDate: wq.regDate || "",
      };
    }
    return null;
  }

  function ovBuildStatsFromPts(pts, refPx, isIntraday, sessDate = "") {
    let openPx = NaN, highPx = -Infinity, lowPx = Infinity, totalVol = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!Number.isFinite(p.px)) continue;
      if (Number.isNaN(openPx)) openPx = Number.isFinite(p.o) ? p.o : p.px;
      const hi = Number.isFinite(p.h) ? p.h : p.px;
      const lo = Number.isFinite(p.l) ? p.l : p.px;
      if (hi > highPx) highPx = hi;
      if (lo < lowPx) lowPx = lo;
      if (Number.isFinite(p.vol) && p.vol > 0) totalVol += p.vol;
    }
    if (!Number.isFinite(highPx)) highPx = NaN;
    if (!Number.isFinite(lowPx)) lowPx = NaN;
    const validRef = Number.isFinite(refPx) && refPx > 0 ? refPx : (pts.length ? pts[0].px : NaN);
    return { pts, refPx: validRef, isIntraday, sessDate, openPx, highPx, lowPx, totalVol };
  }

  async function fetchOvIntraday1D(sym, signal) {
    const liveQ = ovGetBestLiveQuote(sym);
    const exTz = exchangeTzFor(sym);
    const nowSec = Math.floor(Date.now() / 1000);

    if (sym.provider === "cnbc") {
      const sTs = nowSec - 5 * DAY_SEC;
      const eTs = nowSec + 2 * HOUR_SEC;
      const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "5M", formatCnbcTs(sTs, true), formatCnbcTs(eTs, true), "UTC", signal);
      if (signal && signal.aborted) return null;
      const parsed = [];
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        const ms = Number(b && b.tradeTimeinMills);
        const c = parseCnbcNum(b && b.close);
        if (!Number.isFinite(ms) || !Number.isFinite(c) || c <= 0) continue;
        const ts = Math.floor(ms / 1000);
        const oRaw = parseCnbcNum(b.open), hRaw = parseCnbcNum(b.high), lRaw = parseCnbcNum(b.low), vRaw = parseCnbcNum(b.volume);
        const o = Number.isFinite(oRaw) && oRaw > 0 ? oRaw : c;
        const h = Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
        const l = Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
        const vol = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
        parsed.push({ ts, o, h, l, px: c, vol });
      }
      parsed.sort((a, b) => a.ts - b.ts);
      if (!parsed.length) return null;

      const is24h = sym.kind === "fx" || sym.kind === "fut" || Boolean(sym.crypto7d);
      if (is24h) {
        const cutTs = parsed[parsed.length - 1].ts - DAY_SEC;
        const slice = parsed.filter((p) => p.ts >= cutTs);
        const pts = slice.map((p) => ({
          ...p,
          ext: false,
          dateIso: new Date(p.ts * 1000).toISOString().slice(0, 10),
          timeLbl: ovFormatLocalTime(p.ts, undefined, false),
        }));
        const refPx = (liveQ && Number.isFinite(liveQ.prevClose) && liveQ.prevClose > 0)
          ? liveQ.prevClose
          : (pts.length ? pts[0].o : NaN);
        return ovBuildStatsFromPts(pts, refPx, true, pts.length ? pts[pts.length - 1].dateIso : "");
      }

      // Group by exchange local calendar date and take the latest trading session
      const byDay = new Map();
      for (let i = 0; i < parsed.length; i++) {
        const p = parsed[i];
        const info = ovExchDateAndHm(p.ts, exTz);
        p.dateIso = info.dateIso;
        p.hm = info.hm;
        p.mins = info.mins;
        p.ext = ovIsExtendedHm(sym, info.hm, info.dateIso);
        p.timeLbl = info.hm;
        let arr = byDay.get(info.dateIso);
        if (!arr) { arr = []; byDay.set(info.dateIso, arr); }
        arr.push(p);
      }
      const days = Array.from(byDay.keys()).sort();
      let pickIdx = days.length - 1;
      // Skip stray weekend/single-bar ghost artifacts when a real prior session exists
      while (pickIdx > 0) {
        const dIso = days[pickIdx];
        const arr = byDay.get(dIso) || [];
        const wd = new Date(dIso + "T12:00:00Z").getUTCDay();
        if (wd === 0 || wd === 6 || arr.length < 2) { pickIdx--; continue; }
        break;
      }
      const sessDay = days[pickIdx];
      const freshLiveQ = ovGetBestLiveQuote(sym) || liveQ;
      const regCloseHint = (freshLiveQ && Number.isFinite(freshLiveQ.px) && (!freshLiveQ.regDate || freshLiveQ.regDate === sessDay))
        ? freshLiveQ.px
        : NaN;
      const sessPts = ovCleanUsIntradayPts(sym, byDay.get(sessDay) || [], sessDay, regCloseHint);
      let prevDayClose = NaN;
      if (pickIdx > 0) {
        const prevArr = byDay.get(days[pickIdx - 1]) || [];
        // Prefer regular-session close of prior day
        for (let i = prevArr.length - 1; i >= 0; i--) {
          if (!prevArr[i].ext) { prevDayClose = prevArr[i].px; break; }
        }
        if (!Number.isFinite(prevDayClose) && prevArr.length) prevDayClose = prevArr[prevArr.length - 1].px;
      }
      const refPx = (freshLiveQ && Number.isFinite(freshLiveQ.prevClose) && freshLiveQ.prevClose > 0)
        ? freshLiveQ.prevClose
        : (Number.isFinite(prevDayClose) ? prevDayClose : (sessPts.length ? sessPts[0].o : NaN));
      const series = ovBuildStatsFromPts(sessPts, refPx, true, sessDay);
      if (freshLiveQ) ovApplyLiveQuoteToSeries(sym, series, freshLiveQ);
      return series;
    }

    if (sym.provider === "qq") {
      const vm = typeof sym.volMult === "number" ? sym.volMult : 100;
      const resp = await fetchWithTimeout(`${QQ_MINUTE_API}?code=${encodeURIComponent(sym.qqSym)}`, { cache: "no-store", signal }, 8000);
      if (signal && signal.aborted) return null;
      if (resp.ok) {
        const j = await resp.json();
        const sd = j && j.data && typeof j.data === "object" ? j.data[sym.qqSym] : null;
        const rawArr = sd && sd.data && Array.isArray(sd.data.data) ? sd.data.data : [];
        const rawDate = String((sd && sd.data && sd.data.date) || "").replace(/\D/g, "");
        const dateIso = rawDate.length === 8
          ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
          : utcTodayIso();
        const qtArr = sd && sd.qt && Array.isArray(sd.qt[sym.qqSym]) ? sd.qt[sym.qqSym] : null;
        const qtPrevClose = qtArr ? Number(qtArr[4]) : NaN;
        const y = Number(dateIso.slice(0, 4)), mo = Number(dateIso.slice(5, 7)), d = Number(dateIso.slice(8, 10));
        const pts = [];
        let prevCum = 0;
        for (let i = 0; i < rawArr.length; i++) {
          const parts = String(rawArr[i] || "").trim().split(/\s+/);
          if (parts.length < 2) continue;
          const hhmm = parts[0].replace(/\D/g, "");
          if (hhmm.length < 4) continue;
          const px = Number(parts[1]);
          if (!Number.isFinite(px) || px <= 0) continue;
          const cumVol = Number(parts[2]);
          const dv = Number.isFinite(cumVol) && cumVol >= prevCum ? (cumVol - prevCum) * vm : 0;
          if (Number.isFinite(cumVol) && cumVol >= 0) prevCum = cumVol;
          const H = Number(hhmm.slice(0, 2)), M = Number(hhmm.slice(2, 4));
          const ts = Math.floor((Date.UTC(y, mo - 1, d, H, M) - 8 * 3600 * 1000) / 1000);
          pts.push({
            ts,
            o: px,
            h: px,
            l: px,
            px,
            vol: dv,
            ext: false,
            dateIso,
            timeLbl: `${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`,
          });
        }
        if (pts.length) {
          const refPx = Number.isFinite(qtPrevClose) && qtPrevClose > 0
            ? qtPrevClose
            : ((liveQ && Number.isFinite(liveQ.prevClose) && liveQ.prevClose > 0) ? liveQ.prevClose : pts[0].px);
          return ovBuildStatsFromPts(pts, refPx, true, dateIso);
        }
      }
      return null;
    }

    if (sym.provider === "coinbase") {
      let raw = null;
      const startTs = nowSec - DAY_SEC;
      try {
        raw = await fetchCoinbaseCandlesRaw(sym.id, 300, startTs, nowSec, signal);
      } catch (e) {
        if (signal && signal.aborted) return null;
      }
      const pts = [];
      if (Array.isArray(raw) && raw.length) {
        const sorted = raw.slice().sort((a, b) => a[0] - b[0]);
        for (let i = 0; i < sorted.length; i++) {
          const item = sorted[i];
          if (!Array.isArray(item) || item.length < 6) continue;
          const [ts, lo, hi, op, cl, vol] = item.map(Number);
          if (!Number.isFinite(ts) || !Number.isFinite(cl) || cl <= 0) continue;
          pts.push({
            ts,
            o: Number.isFinite(op) && op > 0 ? op : cl,
            h: Number.isFinite(hi) && hi > 0 ? hi : cl,
            l: Number.isFinite(lo) && lo > 0 ? lo : cl,
            px: cl,
            vol: Number.isFinite(vol) && vol > 0 ? vol : 0,
            ext: false,
            dateIso: new Date(ts * 1000).toISOString().slice(0, 10),
            timeLbl: ovFormatLocalTime(ts, undefined, false),
          });
        }
      }
      // Fallback to Binance Vision 5m or cached 1H candles if Coinbase 5m unavailable
      if (pts.length < 3) {
        const base = sym.id.split("-")[0];
        try {
          const r = await fetchWithTimeout(
            `${BINANCE_VISION_API}/klines?symbol=${encodeURIComponent(base + "USDT")}&interval=5m&limit=288`,
            { signal },
            7000
          );
          if (r.ok) {
            const list = await r.json();
            if (Array.isArray(list)) {
              for (let i = 0; i < list.length; i++) {
                const it = list[i];
                if (!Array.isArray(it) || it.length < 6) continue;
                const ts = Math.floor(Number(it[0]) / 1000);
                const op = Number(it[1]), hi = Number(it[2]), lo = Number(it[3]), cl = Number(it[4]), vol = Number(it[5]);
                if (!Number.isFinite(cl) || cl <= 0) continue;
                pts.push({
                  ts,
                  o: op > 0 ? op : cl,
                  h: hi > 0 ? hi : cl,
                  l: lo > 0 ? lo : cl,
                  px: cl,
                  vol: Number.isFinite(vol) && vol > 0 ? vol : 0,
                  ext: false,
                  dateIso: new Date(ts * 1000).toISOString().slice(0, 10),
                  timeLbl: ovFormatLocalTime(ts, undefined, false),
                });
              }
            }
          }
        } catch (e) {
          if (signal && signal.aborted) return null;
        }
      }
      if (pts.length < 2) {
        const hrRows = await fetchVolHourlyRows(sym, { signal });
        if (hrRows && hrRows.length) {
          const slice = hrRows.slice(-24);
          for (let i = 0; i < slice.length; i++) {
            const r = slice[i];
            pts.push({
              ts: r[0], o: r[1], h: r[2], l: r[3], px: r[4], vol: r[5] || 0,
              ext: false,
              dateIso: new Date(r[0] * 1000).toISOString().slice(0, 10),
              timeLbl: ovFormatLocalTime(r[0], undefined, false),
            });
          }
        }
      }
      if (!pts.length) return null;
      const cbPrev = typeof getCoinbaseDailyPrevClose === "function" ? getCoinbaseDailyPrevClose(sym.id, true) : NaN;
      const refPx = Number.isFinite(cbPrev) && cbPrev > 0
        ? cbPrev
        : ((liveQ && Number.isFinite(liveQ.prevClose) && liveQ.prevClose > 0) ? liveQ.prevClose : pts[0].o);
      return ovBuildStatsFromPts(pts, refPx, true, pts[pts.length - 1].dateIso);
    }

    if (sym.provider === "hyperliquid" && typeof fetchHlCandles === "function") {
      const nowMs = Date.now();
      let rawPts = [];
      try {
        rawPts = await fetchHlCandles(sym.hlCoin, "5m", nowMs - DAY_SEC * 1000, nowMs + 60000, signal);
      } catch (e) {
        if (signal && signal.aborted) return null;
      }
      if (signal && signal.aborted) return null;
      if (!rawPts || !rawPts.length) return null;
      const pts = rawPts.map((p) => ({
        ...p,
        ext: false,
        dateIso: new Date(p.ts * 1000).toISOString().slice(0, 10),
        timeLbl: ovFormatLocalTime(p.ts, undefined, false),
      }));
      const refPx = (liveQ && Number.isFinite(liveQ.prevClose) && liveQ.prevClose > 0) ? liveQ.prevClose : pts[0].o;
      return ovBuildStatsFromPts(pts, refPx, true, pts[pts.length - 1].dateIso);
    }

    if (sym.provider === "index" && isIndexHourlyCapable(sym)) {
      const hrRows = await fetchVolHourlyRows(sym, { signal });
      if (signal && signal.aborted) return null;
      if (!hrRows || !hrRows.length) return null;
      const slice = hrRows.slice(-24);
      const pts = slice.map((r) => ({
        ts: r[0], o: r[1], h: r[2], l: r[3], px: r[4], vol: r[5] || 0,
        ext: false,
        dateIso: new Date(r[0] * 1000).toISOString().slice(0, 10),
        timeLbl: ovFormatLocalTime(r[0], undefined, false),
      }));
      if (!pts.length) return null;
      const refPx = (liveQ && Number.isFinite(liveQ.prevClose) && liveQ.prevClose > 0)
        ? liveQ.prevClose
        : pts[0].o;
      return ovBuildStatsFromPts(pts, refPx, true, pts[pts.length - 1].dateIso);
    }

    return null;
  }

  async function fetchOvIntraday5D(sym, signal) {
    const exTz = exchangeTzFor(sym);
    const nowSec = Math.floor(Date.now() / 1000);
    if (sym.provider === "cnbc") {
      const sTs = nowSec - 10 * DAY_SEC;
      const eTs = nowSec + 2 * HOUR_SEC;
      const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "15M", formatCnbcTs(sTs, true), formatCnbcTs(eTs, true), "UTC", signal);
      if (signal && signal.aborted) return null;
      const parsed = [];
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        const ms = Number(b && b.tradeTimeinMills);
        const c = parseCnbcNum(b && b.close);
        if (!Number.isFinite(ms) || !Number.isFinite(c) || c <= 0) continue;
        const ts = Math.floor(ms / 1000);
        const info = ovExchDateAndHm(ts, exTz);
        const vRaw = parseCnbcNum(b.volume);
        parsed.push({
          ts,
          o: parseCnbcNum(b.open) || c,
          h: parseCnbcNum(b.high) || c,
          l: parseCnbcNum(b.low) || c,
          px: c,
          vol: Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0,
          ext: false,
          dateIso: info.dateIso,
          timeLbl: ovFormatLocalTime(ts, exTz, true),
        });
      }
      parsed.sort((a, b) => a.ts - b.ts);
      if (!parsed.length) return null;
      const uniqDays = [];
      for (let i = 0; i < parsed.length; i++) {
        if (!uniqDays.length || uniqDays[uniqDays.length - 1] !== parsed[i].dateIso) uniqDays.push(parsed[i].dateIso);
      }
      const keepDays = new Set(uniqDays.slice(-5));
      const pts = parsed.filter((p) => keepDays.has(p.dateIso));
      if (!pts.length) return null;
      return ovBuildStatsFromPts(pts, pts[0].o, true, pts[pts.length - 1].dateIso);
    }

    if (sym.provider === "coinbase" || sym.provider === "hyperliquid" || sym.provider === "qq" || (sym.provider === "index" && isIndexHourlyCapable(sym))) {
      const hrRows = await fetchVolHourlyRows(sym, { signal });
      if (signal && signal.aborted) return null;
      if (!hrRows || !hrRows.length) return null;
      const cutTs = hrRows[hrRows.length - 1][0] - 5 * DAY_SEC;
      const slice = hrRows.filter((r) => r[0] >= cutTs);
      const pts = slice.map((r) => ({
        ts: r[0], o: r[1], h: r[2], l: r[3], px: r[4], vol: r[5] || 0,
        ext: false,
        dateIso: new Date(r[0] * 1000).toISOString().slice(0, 10),
        timeLbl: ovFormatLocalTime(r[0], sym.provider === "qq" ? exTz : undefined, true),
      }));
      if (!pts.length) return null;
      return ovBuildStatsFromPts(pts, pts[0].o, true, pts[pts.length - 1].dateIso);
    }
    return null;
  }

  async function fetchOvDailyRange(sym, rng, signal) {
    let rows = [];
    if (activeSymbol && activeSymbol.id === sym.id && DAILY.length > 0) {
      const divInfo = await loadCachedDivInfoForSymbol(sym);
      rows = corrApplyCleanDailyRows(sym, DAILY, null, null, divInfo);
    }
    if (!rows.length) {
      rows = await fetchCorrDailyRows(sym, { deepHistory: rng === "5Y" || rng === "ALL", signal });
    }
    if (signal && signal.aborted) return null;
    if (!rows || !rows.length) return null;

    const lastDate = String(rows[rows.length - 1][0] || "");
    let cutoff = "";
    if (rng === "1M") cutoff = addDaysIso(lastDate, -31);
    else if (rng === "6M") cutoff = addDaysIso(lastDate, -183);
    else if (rng === "YTD") cutoff = `${lastDate.slice(0, 4)}-01-01`;
    else if (rng === "1Y") cutoff = addDaysIso(lastDate, -366);
    else if (rng === "5Y") cutoff = addDaysIso(lastDate, -1827);
    else if (rng === "5D") cutoff = addDaysIso(lastDate, -7);
    else if (rng === "1D") cutoff = addDaysIso(lastDate, -31);

    let startIdx = 0;
    if (cutoff) {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i][0] < cutoff) { startIdx = i + 1; break; }
      }
    }
    if (rows.length - startIdx < 2) startIdx = Math.max(0, rows.length - 2);
    const refPx = startIdx > 0 ? rows[startIdx - 1][4] : rows[startIdx][1];
    const slice = rows.slice(startIdx);
    const pts = slice.map((r) => ({
      ts: tsFromDateIso(r[0]),
      o: r[1],
      h: r[2],
      l: r[3],
      px: r[4],
      vol: r[5] || 0,
      ext: false,
      dateIso: r[0],
      timeLbl: r[0],
    }));
    return ovBuildStatsFromPts(pts, refPx, false, lastDate);
  }

  function renderAndroidOverviewHero() {
    if (!ovSym) return;
    const sym = ovSym;
    const liveQ = ovGetBestLiveQuote(sym);
    const pts = ovSeries && Array.isArray(ovSeries.pts) ? ovSeries.pts : [];
    const scrubbing = ovScrubActive && ovScrubIdx >= 0 && ovScrubIdx < pts.length;
    let curPx = NaN;
    let refPx = NaN;
    let periodTxt = t(OV_RANGE_LABELS[ovRange] || ovRange);

    if (scrubbing) {
      const pt = pts[ovScrubIdx];
      curPx = pt.px;
      refPx = ovSeries.refPx;
      periodTxt = pt.timeLbl || pt.dateIso || "";
    } else if (ovRange === "1D" && liveQ && Number.isFinite(liveQ.px)) {
      curPx = liveQ.px;
      refPx = Number.isFinite(liveQ.prevClose) && liveQ.prevClose > 0
        ? liveQ.prevClose
        : (ovSeries && Number.isFinite(ovSeries.refPx) ? ovSeries.refPx : NaN);
    } else if (pts.length) {
      curPx = pts[pts.length - 1].px;
      refPx = ovSeries.refPx;
    } else if (liveQ && Number.isFinite(liveQ.px)) {
      curPx = liveQ.px;
      refPx = liveQ.prevClose;
    }

    if (tvOvPxEl) tvOvPxEl.textContent = Number.isFinite(curPx) ? fmtWlPrice(sym, curPx) : "\u2014";
    if (tvOvCcyEl) tvOvCcyEl.textContent = ovCurrencyCode(sym);

    let diff = NaN, pct = NaN;
    if (Number.isFinite(curPx) && Number.isFinite(refPx) && refPx > 0) {
      diff = curPx - refPx;
      pct = (diff / refPx) * 100;
    } else if (!scrubbing && ovRange === "1D" && liveQ && Number.isFinite(liveQ.chgPct)) {
      pct = liveQ.chgPct;
    }
    if (tvOvChgEl) {
      if (Number.isFinite(pct)) {
        const sign = pct > 0 ? "+" : "";
        const dec = typeof priceDecimalsFor === "function" ? priceDecimalsFor(sym, curPx) : 2;
        const absDiffStr = Number.isFinite(diff) ? Math.abs(diff).toFixed(dec) : "";
        const signedDiff = absDiffStr ? `${diff > 0 ? "+" : diff < 0 ? "-" : ""}${absDiffStr}` : "";
        tvOvChgEl.textContent = signedDiff ? `${signedDiff} (${sign}${pct.toFixed(2)}%)` : `${sign}${pct.toFixed(2)}%`;
        tvOvChgEl.className = "tv-ov-chg mono " + (pct > 0 ? "up" : pct < 0 ? "down" : "");
      } else {
        tvOvChgEl.textContent = "\u2014";
        tvOvChgEl.className = "tv-ov-chg mono";
      }
    }
    if (tvOvPeriodEl) tvOvPeriodEl.textContent = periodTxt;

    if (tvOvStatusEl) {
      let stTxt = "";
      let stCls = "";
      if (sym.provider === "coinbase" || sym.provider === "hyperliquid") {
        stTxt = t("24/7 Live");
        stCls = "live";
      } else if (liveQ && liveQ.status) {
        const effSt = typeof effectiveUsMktStatus === "function" ? effectiveUsMktStatus(sym, liveQ) : liveQ.status;
        if (effSt === "REG_MKT") { stTxt = t("Market Open"); stCls = "live"; }
        else if (effSt === "PRE_MKT") { stTxt = t("Pre-Mkt"); stCls = "ext"; }
        else if (effSt === "POST_MKT") { stTxt = t("After-Hrs"); stCls = "ext"; }
        else { stTxt = t("Market Closed"); stCls = ""; }
      }
      tvOvStatusEl.hidden = !stTxt;
      tvOvStatusEl.textContent = stTxt;
      tvOvStatusEl.className = "tv-ov-status" + (stCls ? ` ${stCls}` : "");
    }

    if (tvOvExtEl) {
      const ext = !scrubbing && typeof visibleWlExt === "function"
        ? visibleWlExt(sym, liveQ)
        : (!scrubbing && liveQ && liveQ.ext && Number.isFinite(liveQ.ext.px) ? liveQ.ext : null);
      if (ext) {
        const isHl = ext.tag === "HL";
        const ePx = fmtWlPrice(sym, ext.px);
        const ePct = Number.isFinite(ext.chgPct) ? fmtPctChange(ext.chgPct) : "";
        const eCls = Number.isFinite(ext.chgPct) ? (ext.chgPct > 0 ? "up" : ext.chgPct < 0 ? "down" : "") : "";
        tvOvExtEl.textContent = "";
        if (isHl) {
          const badge = document.createElement("span");
          badge.className = "tv-ov-hl-tag";
          badge.textContent = "HL 24/7";
          const lblSp = document.createElement("span");
          lblSp.textContent = ` ${ePx} `;
          tvOvExtEl.append(badge, lblSp);
        } else {
          const sess = ext.tag === "PM" ? t("Pre-Mkt") : t("After-Hrs");
          const lblSp = document.createElement("span");
          lblSp.textContent = `${sess}: ${ePx} `;
          tvOvExtEl.appendChild(lblSp);
        }
        if (ePct) {
          const pSp = document.createElement("span");
          pSp.className = eCls;
          pSp.textContent = `(${ePct})`;
          tvOvExtEl.appendChild(pSp);
        }
        tvOvExtEl.hidden = false;
      } else {
        tvOvExtEl.hidden = true;
      }
    }
  }

  function renderAndroidOverviewStats() {
    if (!ovSym || !tvOvStatsGridEl || !tvOvRangeBarsEl) return;
    const sym = ovSym;
    const liveQ = ovGetBestLiveQuote(sym);
    const isAct = Boolean(activeSymbol && activeSymbol.id === sym.id && DAILY.length > 0);
    const lastDaily = isAct ? DAILY[DAILY.length - 1] : null;
    const prevDaily = isAct && DAILY.length >= 2 ? DAILY[DAILY.length - 2] : null;
    const curPx = liveQ && Number.isFinite(liveQ.px)
      ? liveQ.px
      : (ovSeries && ovSeries.pts.length ? ovSeries.pts[ovSeries.pts.length - 1].px : (lastDaily ? lastDaily[4] : NaN));

    const prevClose = (liveQ && Number.isFinite(liveQ.prevClose) && liveQ.prevClose > 0)
      ? liveQ.prevClose
      : (ovRange === "1D" && ovSeries && Number.isFinite(ovSeries.refPx) ? ovSeries.refPx : (prevDaily ? prevDaily[4] : NaN));
    const sameSessDaily = Boolean(lastDaily && ovSeries && ovSeries.sessDate && lastDaily[0] === ovSeries.sessDate);
    let regOpen = NaN;
    if (ovRange === "1D" && ovSeries && Array.isArray(ovSeries.pts)) {
      for (let i = 0; i < ovSeries.pts.length; i++) {
        if (!ovSeries.pts[i].ext) { regOpen = Number.isFinite(ovSeries.pts[i].o) ? ovSeries.pts[i].o : ovSeries.pts[i].px; break; }
      }
    }
    const dayOpen = sameSessDaily
      ? lastDaily[1]
      : (Number.isFinite(regOpen) ? regOpen : ((ovRange === "1D" && ovSeries && Number.isFinite(ovSeries.openPx)) ? ovSeries.openPx : (lastDaily ? lastDaily[1] : NaN)));
    const dayHigh = sameSessDaily
      ? lastDaily[2]
      : ((ovRange === "1D" && ovSeries && Number.isFinite(ovSeries.highPx)) ? ovSeries.highPx : (lastDaily ? lastDaily[2] : NaN));
    const dayLow = sameSessDaily
      ? lastDaily[3]
      : ((ovRange === "1D" && ovSeries && Number.isFinite(ovSeries.lowPx)) ? ovSeries.lowPx : (lastDaily ? lastDaily[3] : NaN));
    const dayVol = sameSessDaily && lastDaily[5] > 0
      ? lastDaily[5]
      : ((ovRange === "1D" && ovSeries && ovSeries.totalVol > 0) ? ovSeries.totalVol : (lastDaily ? lastDaily[5] : NaN));

    let hi52 = -Infinity, lo52 = Infinity;
    let mtv30 = NaN;
    if (isAct && DAILY.length >= 2) {
      const lastD = DAILY[DAILY.length - 1][0];
      const cut52 = addDaysIso(lastD, -365);
      for (let i = DAILY.length - 1; i >= 0; i--) {
        const r = DAILY[i];
        if (r[0] < cut52) break;
        if (r[2] > hi52) hi52 = r[2];
        if (r[3] < lo52) lo52 = r[3];
      }
      if (typeof computeMonthlyTradingValue === "function") {
        const v = computeMonthlyTradingValue(DAILY, sym);
        if (Number.isFinite(v) && v > 0) mtv30 = v;
      }
    }
    if (!Number.isFinite(hi52)) hi52 = NaN;
    if (!Number.isFinite(lo52)) lo52 = NaN;

    // Range bars (Day's Range + 52W Range)
    tvOvRangeBarsEl.textContent = "";
    const addRangeBar = (label, lo, hi, cur) => {
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo || !Number.isFinite(cur)) return;
      const pct = Math.max(0, Math.min(100, ((cur - lo) / (hi - lo)) * 100));
      const item = document.createElement("div");
      item.className = "tv-ov-rb-item";
      const head = document.createElement("div");
      head.className = "tv-ov-rb-head";
      head.textContent = t(label);
      const track = document.createElement("div");
      track.className = "tv-ov-rb-track";
      const fill = document.createElement("div");
      fill.className = "tv-ov-rb-fill";
      fill.style.width = `${pct.toFixed(1)}%`;
      const dot = document.createElement("div");
      dot.className = "tv-ov-rb-dot";
      dot.style.left = `${pct.toFixed(1)}%`;
      track.append(fill, dot);
      const vals = document.createElement("div");
      vals.className = "tv-ov-rb-vals";
      const sLo = document.createElement("span");
      sLo.textContent = fmtWlPrice(sym, lo);
      const sHi = document.createElement("span");
      sHi.textContent = fmtWlPrice(sym, hi);
      vals.append(sLo, sHi);
      item.append(head, track, vals);
      tvOvRangeBarsEl.appendChild(item);
    };
    addRangeBar("Day's Range", dayLow, dayHigh, curPx);
    addRangeBar("52W Range", lo52, hi52, curPx);

    // Key Stats 2-column grid
    tvOvStatsGridEl.textContent = "";
    const addStat = (k, v) => {
      const box = document.createElement("div");
      box.className = "tv-ov-stat";
      const ke = document.createElement("span");
      ke.className = "tv-ov-stat-k";
      ke.textContent = t(k);
      const ve = document.createElement("span");
      ve.className = "tv-ov-stat-v";
      ve.textContent = v;
      box.append(ke, ve);
      tvOvStatsGridEl.appendChild(box);
    };
    addStat("Open", Number.isFinite(dayOpen) ? fmtWlPrice(sym, dayOpen) : "\u2014");
    addStat("Prev Close", Number.isFinite(prevClose) ? fmtWlPrice(sym, prevClose) : "\u2014");
    addStat("Day High", Number.isFinite(dayHigh) ? fmtWlPrice(sym, dayHigh) : "\u2014");
    addStat("Day Low", Number.isFinite(dayLow) ? fmtWlPrice(sym, dayLow) : "\u2014");
    if (Number.isFinite(hi52) && Number.isFinite(lo52)) {
      addStat("52W High", fmtWlPrice(sym, hi52));
      addStat("52W Low", fmtWlPrice(sym, lo52));
    }
    const volTxt = Number.isFinite(dayVol) && dayVol > 0 ? fmtCompact(dayVol, false, "", "full") : "\u2014";
    addStat("Volume", volTxt);
    if (Number.isFinite(mtv30) && mtv30 > 0) {
      const pfx = currencyPrefix(sym) || "$";
      addStat("30D Value", fmtCompact(mtv30, false, pfx, "full"));
    }

    // ETF / Underlying asset quick-link card (reusing resolveSymbolProfile from symbol-info.js)
    if (tvOvBaseCardEl) {
      const prof = typeof resolveSymbolProfile === "function" ? resolveSymbolProfile(sym, null) : null;
      const bi = prof && prof.baseInfo && prof.baseInfo.baseId ? prof.baseInfo : null;
      if (bi) {
        tvOvBaseCardEl.textContent = "";
        const left = document.createElement("div");
        left.className = "tv-ov-base-txt";
        const ke = document.createElement("span");
        ke.className = "tv-ov-base-k";
        ke.textContent = bi.kind === "etf" ? t("Base / Underlying Ticker") : t("Related Underlying Asset");
        const ve = document.createElement("span");
        ve.className = "tv-ov-base-v";
        ve.textContent = `${bi.baseLabel}${bi.exposure ? ` \u00b7 ${bi.exposure}` : ""}`;
        left.append(ke, ve);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tv-ov-base-btn";
        btn.textContent = `${bi.baseLabel} \u2192`;
        btn.addEventListener("click", () => {
          const bSym = resolveInitialSymbol(bi.baseId);
          if (bSym) {
            setSymbol(bSym.id);
            openAndroidOverview(bSym);
          }
        });
        tvOvBaseCardEl.append(left, btn);
        tvOvBaseCardEl.hidden = false;
      } else {
        tvOvBaseCardEl.hidden = true;
      }
    }
  }

  function scheduleAndroidOverviewDraw() {
    if (ovDrawRaf) return;
    ovDrawRaf = requestAnimationFrame(() => {
      ovDrawRaf = 0;
      drawAndroidOverviewChart();
    });
  }

  function drawAndroidOverviewChart() {
    if (!tvOvCanvas || !tvOvChartWrapEl || !tvOvViewEl || tvOvViewEl.hidden) return;
    const rect = tvOvChartWrapEl.getBoundingClientRect();
    const cssW = Math.max(100, Math.floor(rect.width));
    const cssH = Math.max(140, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const pxW = Math.round(cssW * dpr);
    const pxH = Math.round(cssH * dpr);
    if (tvOvCanvas.width !== pxW || tvOvCanvas.height !== pxH) {
      tvOvCanvas.width = pxW;
      tvOvCanvas.height = pxH;
    }
    const ctx = tvOvCanvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cs = getComputedStyle(document.documentElement);
    const bgCol = cs.getPropertyValue("--bg").trim() || "#ffffff";
    const gridCol = cs.getPropertyValue("--grid").trim() || "#e2e8f0";
    const mutedCol = cs.getPropertyValue("--muted").trim() || "#64748b";
    const textCol = cs.getPropertyValue("--text").trim() || "#0f172a";
    const isDark = typeof isDarkThemeActive === "function"
      ? isDarkThemeActive()
      : Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);

    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, cssW, cssH);

    const pts = ovSeries && Array.isArray(ovSeries.pts) ? ovSeries.pts : [];
    if (!pts.length) {
      if (tvOvLoadingEl && tvOvLoadingEl.hidden) {
        ctx.fillStyle = mutedCol;
        ctx.font = "600 12.5px var(--sans), system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(t("No intraday data available"), cssW / 2, cssH / 2);
      }
      return;
    }

    const padL = 8;
    const padR = 54;
    const padT = 18;
    const padB = 22;
    const plotW = Math.max(40, cssW - padL - padR);
    const plotH = Math.max(60, cssH - padT - padB);

    const refPx = ovSeries.refPx;
    const lastPx = pts[pts.length - 1].px;
    const isUp = Number.isFinite(refPx) ? lastPx >= refPx : true;
    const strokeCol = isUp ? "#089981" : "#f23645";
    const gradTop = isUp
      ? (isDark ? "rgba(16, 185, 129, 0.28)" : "rgba(8, 153, 129, 0.20)")
      : (isDark ? "rgba(239, 68, 68, 0.28)" : "rgba(242, 54, 69, 0.18)");
    const gradBot = isUp ? "rgba(8, 153, 129, 0)" : "rgba(242, 54, 69, 0)";

    let minP = Infinity, maxP = -Infinity, maxVol = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i].px;
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
      if (pts[i].vol > maxVol) maxVol = pts[i].vol;
    }
    if (ovRange === "1D" && Number.isFinite(refPx) && refPx > 0) {
      if (refPx < minP) minP = refPx;
      if (refPx > maxP) maxP = refPx;
    }
    let span = maxP - minP;
    if (!(span > 0)) {
      const pad = Math.max(Math.abs(maxP) * 0.01, 1e-6);
      minP -= pad;
      maxP += pad;
    } else {
      minP -= span * 0.12;
      maxP += span * 0.08;
    }
    span = maxP - minP;

    const xOf = (i) => padL + (pts.length === 1 ? plotW * 0.5 : (i / (pts.length - 1)) * plotW);
    const yOf = (v) => padT + ((maxP - v) / span) * plotH;

    // 1. Extended-hours subtle shaded zones on 1D
    if (ovRange === "1D") {
      ctx.fillStyle = isDark ? "rgba(251, 191, 36, 0.07)" : "rgba(217, 119, 6, 0.055)";
      let extStart = -1;
      for (let i = 0; i <= pts.length; i++) {
        const isExt = i < pts.length && Boolean(pts[i].ext);
        if (isExt && extStart < 0) extStart = i;
        else if (!isExt && extStart >= 0) {
          const x0 = xOf(extStart);
          const x1 = xOf(i - 1);
          ctx.fillRect(x0, padT, Math.max(2, x1 - x0), plotH);
          extStart = -1;
        }
      }
    }

    // 2. Horizontal grid lines & compact right price axis labels
    const ticks = 4;
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillStyle = mutedCol;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (let k = 0; k < ticks; k++) {
      const frac = k / (ticks - 1);
      const v = maxP - frac * span;
      const y = Math.round(padT + frac * plotH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(fmtWlPrice(ovSym, v), padL + plotW + 5, y);
    }

    // 3. Subtle bottom volume mini-bars (12% height)
    if (maxVol > 0) {
      const volH = plotH * 0.14;
      const barW = Math.max(1.2, Math.min(4, (plotW / Math.max(1, pts.length)) * 0.65));
      ctx.fillStyle = isDark ? "rgba(148, 163, 184, 0.22)" : "rgba(148, 163, 184, 0.28)";
      for (let i = 0; i < pts.length; i++) {
        const v = pts[i].vol;
        if (!(v > 0)) continue;
        const h = Math.max(1, (v / maxVol) * volH);
        ctx.fillRect(xOf(i) - barW / 2, padT + plotH - h, barW, h);
      }
    }

    // 4. Dotted previous-close reference line on 1D
    if (ovRange === "1D" && Number.isFinite(refPx) && refPx >= minP && refPx <= maxP) {
      const ry = Math.round(yOf(refPx)) + 0.5;
      ctx.save();
      ctx.strokeStyle = mutedCol;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, ry);
      ctx.lineTo(padL + plotW, ry);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Area gradient fill + crisp price line
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = xOf(i), y = yOf(pts[i].px);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.lineTo(xOf(pts.length - 1), padT + plotH);
    ctx.lineTo(xOf(0), padT + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, gradTop);
    grad.addColorStop(1, gradBot);
    ctx.fillStyle = grad;
    ctx.fill();

    // 6. Live price badge on right axis & glowing end dot (when not scrubbing)
    const activeIdx = ovScrubActive && ovScrubIdx >= 0 && ovScrubIdx < pts.length ? ovScrubIdx : (pts.length - 1);
    const activePt = pts[activeIdx];
    const ax = xOf(activeIdx);
    const ay = yOf(activePt.px);

    if (ovScrubActive) {
      ctx.save();
      ctx.strokeStyle = "#0284c7";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(ax, padT);
      ctx.lineTo(ax, padT + plotH);
      ctx.stroke();
      ctx.restore();

      // Floating timestamp pill at top
      const tLbl = activePt.timeLbl || activePt.dateIso || "";
      if (tLbl) {
        ctx.font = "700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        const tw = ctx.measureText(tLbl).width + 12;
        const tx = Math.max(padL, Math.min(padL + plotW - tw, ax - tw / 2));
        ctx.fillStyle = "#0f172a";
        ctx.beginPath();
        ctx.roundRect(tx, 2, tw, 15, 4);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(tLbl, tx + tw / 2, 9.5);
      }
    }

    // Highlighted dot
    ctx.beginPath();
    ctx.arc(ax, ay, 4, 0, Math.PI * 2);
    ctx.fillStyle = ovScrubActive ? "#0284c7" : strokeCol;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = bgCol;
    ctx.stroke();

    // Active price tag on right axis
    const tagTxt = fmtWlPrice(ovSym, activePt.px);
    const tagY = Math.max(padT + 8, Math.min(padT + plotH - 8, ay));
    ctx.fillStyle = ovScrubActive ? "#0284c7" : strokeCol;
    ctx.beginPath();
    ctx.roundRect(padL + plotW + 2, tagY - 8, padR - 4, 16, 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(tagTxt, padL + plotW + 5, tagY);

    // 7. Bottom time axis labels (4 evenly spaced)
    ctx.fillStyle = mutedCol;
    ctx.font = "500 10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textBaseline = "top";
    const xTicks = Math.min(4, pts.length);
    for (let k = 0; k < xTicks; k++) {
      const idx = xTicks === 1 ? 0 : Math.round((k / (xTicks - 1)) * (pts.length - 1));
      const p = pts[idx];
      let lbl = "";
      if (ovRange === "1D") lbl = p.timeLbl || "";
      else if (ovRange === "5D") lbl = (p.dateIso || "").slice(5);
      else if (ovRange === "5Y" || ovRange === "ALL") lbl = (p.dateIso || "").slice(0, 4);
      else lbl = (p.dateIso || "").slice(2, 7);
      const x = xOf(idx);
      ctx.textAlign = k === 0 ? "left" : (k === xTicks - 1 ? "right" : "center");
      ctx.fillText(lbl, x, padT + plotH + 5);
    }
    void textCol;
  }

  function syncAndroidOverviewHeader() {
    if (!ovSym) return;
    const sym = ovSym;
    if (tvOvAvEl) {
      const av = typeof tvSymbolAvatar === "function" ? tvSymbolAvatar(sym) : { txt: sym.label.slice(0, 3), bg: "#0284c7" };
      tvOvAvEl.textContent = av.txt;
      tvOvAvEl.style.background = av.bg;
    }
    if (tvOvSymEl) tvOvSymEl.textContent = sym.label;
    if (tvOvExchEl) {
      const ex = sym.exchange || sym.source || "";
      tvOvExchEl.textContent = ex;
      tvOvExchEl.hidden = !ex;
    }
    if (tvOvNameEl) {
      const nm = sym.desc && sym.desc !== sym.label ? sym.desc : (sym.source || "");
      tvOvNameEl.textContent = nm;
      tvOvNameEl.hidden = !nm;
    }
    if (tvOvStarBtn) {
      const inWl = Boolean(Array.isArray(watchlist) && watchlist.includes(sym.id));
      tvOvStarBtn.classList.toggle("starred", inWl);
      tvOvStarBtn.title = inWl ? t("Remove from Watchlist") : t("Add to Watchlist");
    }
    if (tvOvFullTopLbl) tvOvFullTopLbl.textContent = t("Chart");
    if (tvOvToChartLbl) tvOvToChartLbl.textContent = t("See on Bar Chart");
    if (tvOvStatsTitleEl) tvOvStatsTitleEl.textContent = t("Key Stats");
    if (tvOvRangesEl) {
      const canIntra = ovSupportsIntraday(sym);
      tvOvRangesEl.querySelectorAll("button[data-ovrng]").forEach((b) => {
        const r = b.dataset.ovrng;
        b.disabled = !canIntra && (r === "1D" || r === "5D");
        b.classList.toggle("active", r === ovRange);
        if (r === "ALL") b.textContent = t("All");
      });
    }
  }

  async function loadAndroidOverviewSeries(sym, rng, force = false) {
    if (!sym) return;
    if (ovAbort) { try { ovAbort.abort(); } catch (_) {} ovAbort = null; }
    const myGen = ++ovGen;
    const controller = new AbortController();
    ovAbort = controller;
    ovScrubActive = false;
    ovScrubIdx = -1;

    const ck = `${sym.id}|${rng}`;
    const hit = !force ? ovSeriesCache.get(ck) : null;
    if (hit && Date.now() - hit.ts < OV_CACHE_TTL_MS && hit.series && hit.series.pts.length) {
      ovSeries = hit.series;
      if (rng === "1D") {
        const liveQ = ovGetBestLiveQuote(sym);
        if (liveQ) ovApplyLiveQuoteToSeries(sym, ovSeries, liveQ);
      }
      if (tvOvLoadingEl) tvOvLoadingEl.hidden = true;
      renderAndroidOverviewHero();
      renderAndroidOverviewStats();
      scheduleAndroidOverviewDraw();
      return;
    }

    if (tvOvLoadingEl) {
      tvOvLoadingEl.textContent = t("Loading intraday data\u2026");
      tvOvLoadingEl.hidden = false;
    }
    ovSeries = null;
    scheduleAndroidOverviewDraw();

    let series = null;
    try {
      if (rng === "1D" && ovSupportsIntraday(sym)) {
        series = await fetchOvIntraday1D(sym, controller.signal);
      } else if (rng === "5D" && ovSupportsIntraday(sym)) {
        series = await fetchOvIntraday5D(sym, controller.signal);
      }
      if (!series && !(controller.signal.aborted)) {
        series = await fetchOvDailyRange(sym, rng, controller.signal);
      }
    } catch (_) {}

    if (myGen !== ovGen || controller.signal.aborted) return;
    if (ovAbort === controller) ovAbort = null;
    if (tvOvLoadingEl) tvOvLoadingEl.hidden = true;
    ovSeries = series;
    if (series && series.pts.length) {
      ovSeriesCache.set(ck, { ts: Date.now(), series });
      if (ovSeriesCache.size > 30) {
        ovSeriesCache.delete(ovSeriesCache.keys().next().value);
      }
    }
    renderAndroidOverviewHero();
    renderAndroidOverviewStats();
    scheduleAndroidOverviewDraw();
  }

  function openAndroidOverview(symOrId, rng = null) {
    if (!isAndroidApp() || IS_EMBED || !tvOvViewEl) return;
    const sym = typeof symOrId === "string" ? (SYMBOL_BY_ID.get(symOrId) || resolveInitialSymbol(symOrId)) : symOrId;
    if (!sym) return;
    ovSym = sym;
    ovRange = rng || (ovSupportsIntraday(sym) ? "1D" : "1M");
    ovScrubActive = false;
    ovScrubIdx = -1;
    if (tvOvScrollEl) tvOvScrollEl.scrollTop = 0;

    // Warm the full candlestick chart in the background so switching to Bar Chart is instantaneous
    if (!activeSymbol || activeSymbol.id !== sym.id) {
      setSymbol(sym.id, false);
    }
    setAndroidTab("overview");
    syncAndroidOverviewHeader();
    renderAndroidOverviewHero();
    renderAndroidOverviewStats();
    loadAndroidOverviewSeries(sym, ovRange, false);
    if (typeof refreshHyperliquidQuotes === "function" && typeof isMarketClosedForHl === "function" && isMarketClosedForHl(sym)) {
      refreshHyperliquidQuotes(false, [sym]);
    }
  }

  function syncAndroidOverviewHlQuote() {
    if (!isAndroidApp() || !ovSym || !tvOvViewEl || tvOvViewEl.hidden || ovScrubActive) return;
    if (typeof hlXyzCoinForSym === "function" && hlXyzCoinForSym(ovSym)) {
      renderAndroidOverviewHero();
    }
  }

  function syncAndroidOverviewLiveQuote(q) {
    if (!isAndroidApp() || !ovSym || !tvOvViewEl || tvOvViewEl.hidden) return;
    if (!q || q.symId !== ovSym.id) return;
    const bestQ = ovGetBestLiveQuote(ovSym) || q;
    if (ovRange === "1D" && ovSeries && Array.isArray(ovSeries.pts) && ovSeries.pts.length) {
      if (ovApplyLiveQuoteToSeries(ovSym, ovSeries, bestQ)) {
        scheduleAndroidOverviewDraw();
      }
    }
    if (!ovScrubActive) {
      renderAndroidOverviewHero();
      renderAndroidOverviewStats();
    }
  }

  function syncAndroidOverviewLangUi() {
    if (!isAndroidApp() || !ovSym) return;
    syncAndroidOverviewHeader();
    renderAndroidOverviewHero();
    renderAndroidOverviewStats();
    scheduleAndroidOverviewDraw();
  }

  function ovSwitchToBarChart() {
    if (!ovSym) { setAndroidTab("chart"); return; }
    if (!activeSymbol || activeSymbol.id !== ovSym.id) {
      setSymbol(ovSym.id, false);
    }
    if (typeof setAndroidChartFromOverview === "function") setAndroidChartFromOverview(true);
    setAndroidTab("chart");
  }

  // Interactive touch/pointer crosshair scrub on the intraday chart canvas
  if (tvOvCanvas) {
    const updateScrubFromX = (clientX) => {
      const pts = ovSeries && Array.isArray(ovSeries.pts) ? ovSeries.pts : [];
      if (!pts.length) return;
      const rect = tvOvCanvas.getBoundingClientRect();
      const padL = 8, padR = 54;
      const plotW = Math.max(40, rect.width - padL - padR);
      const frac = Math.max(0, Math.min(1, (clientX - rect.left - padL) / plotW));
      const idx = Math.round(frac * (pts.length - 1));
      if (idx !== ovScrubIdx || !ovScrubActive) {
        ovScrubIdx = idx;
        ovScrubActive = true;
        renderAndroidOverviewHero();
        scheduleAndroidOverviewDraw();
      }
    };
    tvOvCanvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      // Leave right-edge 44px free for edge-swipe-back gesture
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      if (e.pointerType === "touch" && vw > 0 && e.clientX >= vw - 44) return;
      ovPointerState = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: e.pointerType === "mouse" ? "scrub" : "pending" };
      if (e.pointerType === "mouse") {
        try { tvOvCanvas.setPointerCapture(e.pointerId); } catch (_) {}
        updateScrubFromX(e.clientX);
      }
    });
    tvOvCanvas.addEventListener("pointermove", (e) => {
      const st = ovPointerState;
      if (!st || e.pointerId !== st.id) return;
      if (st.mode === "pending") {
        const dx = Math.abs(e.clientX - st.x);
        const dy = Math.abs(e.clientY - st.y);
        if (dy > 14 && dy > dx * 1.2) {
          ovPointerState = null; // vertical page scroll
          return;
        }
        if (dx >= 8) {
          st.mode = "scrub";
          try { tvOvCanvas.setPointerCapture(e.pointerId); } catch (_) {}
        } else {
          return;
        }
      }
      if (st.mode === "scrub") {
        e.preventDefault();
        updateScrubFromX(e.clientX);
      }
    });
    const endScrub = (e) => {
      if (ovPointerState && e.pointerId === ovPointerState.id) {
        ovPointerState = null;
      }
      if (ovScrubActive) {
        ovScrubActive = false;
        ovScrubIdx = -1;
        renderAndroidOverviewHero();
        scheduleAndroidOverviewDraw();
      }
    };
    tvOvCanvas.addEventListener("pointerup", endScrub);
    tvOvCanvas.addEventListener("pointercancel", endScrub);
  }

  if (tvOvBackBtn) tvOvBackBtn.addEventListener("click", () => setAndroidTab("wl"));
  if (tvOvFullTopBtn) tvOvFullTopBtn.addEventListener("click", ovSwitchToBarChart);
  if (tvOvToChartBtn) tvOvToChartBtn.addEventListener("click", ovSwitchToBarChart);
  if (tvOvStarBtn) {
    tvOvStarBtn.addEventListener("click", () => {
      if (!ovSym) return;
      toggleSymbolInWatchlist(ovSym.id);
      syncAndroidOverviewHeader();
    });
  }
  if (tvOvInfoBtn) {
    tvOvInfoBtn.addEventListener("click", () => {
      if (ovSym && typeof openSymbolInfoModal === "function") openSymbolInfoModal(ovSym);
    });
  }
  if (tvOvRangesEl) {
    tvOvRangesEl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-ovrng]");
      if (!b || b.disabled || !ovSym) return;
      const nextRng = b.dataset.ovrng;
      if (nextRng === ovRange) return;
      ovRange = nextRng;
      syncAndroidOverviewHeader();
      loadAndroidOverviewSeries(ovSym, ovRange, false);
    });
  }
  window.addEventListener("resize", () => {
    if (tvOvViewEl && !tvOvViewEl.hidden) scheduleAndroidOverviewDraw();
  });

  window.__mtgAndroidOverviewState = () => ({
    visible: Boolean(tvOvViewEl && !tvOvViewEl.hidden),
    symId: ovSym ? ovSym.id : null,
    symLabel: ovSym ? ovSym.label : null,
    range: ovRange,
    ptsCount: ovSeries && Array.isArray(ovSeries.pts) ? ovSeries.pts.length : 0,
    isIntraday: Boolean(ovSeries && ovSeries.isIntraday),
    lastPx: ovSeries && Array.isArray(ovSeries.pts) && ovSeries.pts.length ? ovSeries.pts[ovSeries.pts.length - 1].px : NaN,
    lastExt: Boolean(ovSeries && Array.isArray(ovSeries.pts) && ovSeries.pts.length && ovSeries.pts[ovSeries.pts.length - 1].ext),
    pxTxt: tvOvPxEl ? tvOvPxEl.textContent : "",
    chgTxt: tvOvChgEl ? tvOvChgEl.textContent : "",
    extTxt: tvOvExtEl && !tvOvExtEl.hidden ? tvOvExtEl.textContent : "",
    loading: Boolean(tvOvLoadingEl && !tvOvLoadingEl.hidden),
  });
  window.__mtgOvCleanUsIntradayPts = ovCleanUsIntradayPts;
  window.__mtgOvApplyLiveQuoteToSeries = ovApplyLiveQuoteToSeries;
