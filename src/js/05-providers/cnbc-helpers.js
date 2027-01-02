  // --- CNBC market-data provider (US stocks, ETFs & indices; CORS=*) ---
  function formatCnbcTs(tsSec, utc = true) {
    const dt = new Date(tsSec * 1000);
    const y = utc ? dt.getUTCFullYear() : dt.getFullYear();
    const m = (utc ? dt.getUTCMonth() : dt.getMonth()) + 1;
    const d = utc ? dt.getUTCDate() : dt.getDate();
    const H = utc ? dt.getUTCHours() : dt.getHours();
    const M = utc ? dt.getUTCMinutes() : dt.getMinutes();
    const S = utc ? dt.getUTCSeconds() : dt.getSeconds();
    return `${y}${pad2(m)}${pad2(d)}${pad2(H)}${pad2(M)}${pad2(S)}`;
  }

  function parseCnbcNum(v) {
    if (v === null || v === undefined || v === "") return NaN;
    return Number(String(v).replace(/,/g, ""));
  }

  const _ET_WD_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  let _usEtFmt = null;
  function getUsEtClock(nowMs = Date.now()) {
    try {
      if (!_usEtFmt) {
        _usEtFmt = new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          weekday: "short",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        });
      }
      const parts = _usEtFmt.formatToParts(new Date(nowMs));
      let wdStr = "", y = "", m = "", d = "", hh = 0, mi = 0;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.type === "weekday") wdStr = p.value;
        else if (p.type === "year") y = p.value;
        else if (p.type === "month") m = p.value;
        else if (p.type === "day") d = p.value;
        else if (p.type === "hour") hh = Number(p.value) % 24;
        else if (p.type === "minute") mi = Number(p.value);
      }
      const wd = Object.prototype.hasOwnProperty.call(_ET_WD_MAP, wdStr) ? _ET_WD_MAP[wdStr] : -1;
      return {
        wd,
        isWeekday: wd >= 1 && wd <= 5,
        mins: hh * 60 + mi,
        dateIso: `${y}-${m}-${d}`,
      };
    } catch (_) {
      return null;
    }
  }

  // Cutoff minute (ET) on Sun-Thu evenings when CNBC's US-Eastern-stamped quote rolls into the next trading day.
  // - Spot FX & Spot Metals: 17:00 ET (NY 5:00 PM close -> next global FX day)
  // - Futures (CME/CBOT/NYMEX/COMEX/CFE/ICE/LME-in-ET) & overnight futures-based indices (.DXY, .BCOM*, .SPGS*): 18:00 ET
  // - US/global equities, cash equity indices (.SPX/.NDX/.VIX/.RUT/.HUI), and 24/7 crypto indices (.CD20/.SPCM*): null (no evening roll)
  function cnbcOvernightRolloverCutoffMins(sym) {
    if (!sym || (typeof isCrypto7dSym === "function" && isCrypto7dSym(sym))) return null;
    if (sym.kind === "fx") return 17 * 60;
    if (sym.kind === "fut") return 18 * 60;
    if (sym.kind === "stock_idx") {
      const id = String(sym.id || "").toUpperCase();
      if (id === ".DXY" || id.startsWith(".BCOM") || id.startsWith(".SPGS")) return 18 * 60;
    }
    return null;
  }

  function isUsEtOffsetIso(tsStr) {
    return /T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:-05:?00|-04:?00)$/.test(String(tsStr || "").trim());
  }

  // True when CNBC reports a reset/unopened next-session placeholder quote (O=H=L=0, V=0, last == prevClose),
  // e.g. ag/livestock/softs futures (@KC.1, @SB.1, @CC.1, @LC.1, @LH.1, @BP.1) outside their active trading window.
  function isUnopenedCnbcQuote(sym, o, h, l, last, vol, pc, lastDaily = null) {
    if (!sym || sym.closeOnly) return false;
    const hasO = Number.isFinite(o) && o > 0;
    const hasH = Number.isFinite(h) && h > 0;
    const hasL = Number.isFinite(l) && l > 0;
    const hasV = Number.isFinite(vol) && vol > 0;
    if (hasO || hasH || hasL || hasV) return false;
    const ref = Number.isFinite(pc) && pc > 0
      ? pc
      : (lastDaily && Number.isFinite(lastDaily[4]) && lastDaily[4] > 0 ? lastDaily[4] : NaN);
    if (!Number.isFinite(ref) || !Number.isFinite(last)) return false;
    return Math.abs(last - ref) <= 1e-9 * Math.max(1, Math.abs(last));
  }

  // Resolve the true trading-session date ("YYYY-MM-DD") for a CNBC quote.
  // Prevents overnight Globex/FX/commodity-index sessions (stamped in US Eastern e.g. Wed 22:30-0500)
  // from overwriting Wednesday's settled bar instead of forming Thursday's live candle.
  function resolveCnbcQuoteTradeDate(sym, fq, lastDaily = null, prevDaily = null) {
    if (!fq) return "";
    const rawLastTime = String(fq.last_time || fq.rawLastTime || "").trim();
    const rawDate = /^\d{4}-\d{2}-\d{2}/.test(rawLastTime)
      ? rawLastTime.slice(0, 10)
      : String(fq.rawDate || fq.regDate || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return "";

    const cutoffMins = cnbcOvernightRolloverCutoffMins(sym);
    if (cutoffMins === null || !isUsEtOffsetIso(rawLastTime)) return rawDate;

    const ms = Date.parse(rawLastTime);
    if (!Number.isFinite(ms)) return rawDate;
    const et = getUsEtClock(ms);
    if (!et || et.wd < 0 || et.wd > 4) return rawDate; // Only Sun(0)..Thu(4) evenings roll to Mon..Fri

    const nextDate = addDaysIso(et.dateIso, 1);
    if (nextDate.endsWith("-12-25") || nextDate.endsWith("-01-01")) return et.dateIso;
    const pc = parseCnbcNum(fq.previous_day_closing !== undefined ? fq.previous_day_closing : fq.pc);
    const qOpen = parseCnbcNum(fq.open);
    const qVol = parseCnbcNum(fq.volume !== undefined ? fq.volume : fq.vol);
    const status = String(fq.curmktstatus !== undefined ? fq.curmktstatus : (fq.status || "")).toUpperCase();

    const sameAsLast = Boolean(lastDaily && lastDaily[0] === et.dateIso && Number.isFinite(lastDaily[4]) && lastDaily[4] > 0);
    const hasPrev = Boolean(prevDaily && Number.isFinite(prevDaily[4]) && prevDaily[4] > 0);
    const dLast = sameAsLast && Number.isFinite(pc) && pc > 0 ? Math.abs(pc - lastDaily[4]) / lastDaily[4] : NaN;
    const dPrev = hasPrev && Number.isFinite(pc) && pc > 0 ? Math.abs(pc - prevDaily[4]) / prevDaily[4] : NaN;

    if (et.mins >= cutoffMins) {
      // Guard against late-arriving closing/settlement prints right after cutoff before CNBC resets `pc` to et.dateIso's close
      if (sameAsLast && hasPrev && Number.isFinite(dPrev) && dPrev <= 0.0025) {
        if (Number.isFinite(dLast) && dLast > 0.0025 && dPrev < dLast * 0.5) {
          return et.dateIso;
        }
        if (
          Number.isFinite(dLast) && dLast <= 0.0025 &&
          Number.isFinite(qOpen) && qOpen > 0 && lastDaily[1] > 0 &&
          Math.abs(qOpen - lastDaily[1]) / lastDaily[1] <= 1e-5 &&
          (!Number.isFinite(qVol) || lastDaily[5] <= 0 || qVol >= lastDaily[5] * 0.8)
        ) {
          return et.dateIso;
        }
      }
      return nextDate;
    }

    // Early-rollover guard (within 30m before nominal cutoff): roll forward if CNBC already reset `pc` to et.dateIso's close
    if (
      et.mins >= cutoffMins - 30 &&
      isRegularMktStatus(status) &&
      sameAsLast &&
      Number.isFinite(dLast) && dLast <= 0.0015 &&
      (!Number.isFinite(dPrev) || dPrev > 0.0025) &&
      Number.isFinite(qOpen) && qOpen > 0 && lastDaily[1] > 0 &&
      Math.abs(qOpen - lastDaily[1]) / lastDaily[1] > 0.0005
    ) {
      return nextDate;
    }

    return et.dateIso;
  }

  function isRegularMktStatus(status) {
    const s = String(status || "").toUpperCase();
    return s === "REG_MKT" || s === "REGULAR" || s === "OPEN" || s === "INTRADAY";
  }

  const WL_EXT_CACHE_KEY = "tv.wlExtCache";
  const WL_EXT_CACHE_MAX = 400;
  let wlExtCache = (() => {
    const raw = lsGet(WL_EXT_CACHE_KEY, {});
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  })();
  let wlExtSaveTimer = null;
  function flushWlExtCache() {
    wlExtSaveTimer = null;
    try {
      const entries = Object.entries(wlExtCache);
      if (entries.length > WL_EXT_CACHE_MAX) {
        entries.sort((a, b) => (Number(b[1]?.savedMs) || 0) - (Number(a[1]?.savedMs) || 0));
        wlExtCache = Object.fromEntries(entries.slice(0, WL_EXT_CACHE_MAX));
      }
      lsSet(WL_EXT_CACHE_KEY, wlExtCache, { skipServer: true });
    } catch (_) {}
  }
  let usMarketSeenTodayIso = "";
  let usMarketPostSeenTodayIso = "";
  let lastUsQuoteMeta = null;

  function easterSundayMonthDay(y) {
    const a = y % 19;
    const b = Math.floor(y / 100);
    const c = y % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return [month, day];
  }

  // Official NYSE/NASDAQ regular-session close in minutes after midnight ET:
  // 0 = closed (weekend/full holiday), 780 = 1:00 PM ET early-close half-day, 960 = 4:00 PM ET regular close
  function usNyseRegCloseMins(dateIso) {
    if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return 16 * 60;
    const y = Number(dateIso.slice(0, 4));
    const m = Number(dateIso.slice(5, 7));
    const d = Number(dateIso.slice(8, 10));
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
    if (wd === 0 || wd === 6) return 0;
    if (m === 1 && (d === 1 || (d === 2 && wd === 1))) return 0; // New Year's Day
    if (m === 1 && wd === 1 && d >= 15 && d <= 21) return 0; // MLK Jr. Day
    if (m === 2 && wd === 1 && d >= 15 && d <= 21) return 0; // Washington's Birthday
    if (m === 3 || m === 4) {
      const [eM, eD] = easterSundayMonthDay(y);
      const gf = new Date(Date.UTC(y, eM - 1, eD - 2));
      if (gf.getUTCMonth() + 1 === m && gf.getUTCDate() === d) return 0; // Good Friday
    }
    if (m === 5 && wd === 1 && d >= 25) return 0; // Memorial Day
    if (y >= 2022 && m === 6 && (d === 19 || (d === 18 && wd === 5) || (d === 20 && wd === 1))) return 0; // Juneteenth
    if (m === 7 && (d === 4 || (d === 3 && wd === 5) || (d === 5 && wd === 1))) return 0; // Independence Day
    if (m === 9 && wd === 1 && d <= 7) return 0; // Labor Day
    if (m === 11 && wd === 4 && d >= 22 && d <= 28) return 0; // Thanksgiving
    if (m === 12 && (d === 25 || (d === 24 && wd === 5) || (d === 26 && wd === 1))) return 0; // Christmas Day
    // 1:00 PM ET early-close half-days
    if (m === 7 && d === 3 && wd >= 1 && wd <= 4) return 13 * 60; // Day before Independence Day
    if (m === 11 && wd === 5 && d >= 23 && d <= 29) return 13 * 60; // Day after Thanksgiving
    if (m === 12 && d === 24 && wd >= 1 && wd <= 4) return 13 * 60; // Christmas Eve
    return 16 * 60;
  }

  function isUsRegularMarketOpen(q, nowMs = Date.now(), ext = null) {
    const st = String((q && q.status) || "").toUpperCase();
    // 1. Explicit non-regular status from CNBC (PRE_MKT, POST_MKT, CLOSED)
    if (st && !isRegularMktStatus(st)) return false;
    const et = getUsEtClock(nowMs);
    if (!et) return isRegularMktStatus(st);
    // 2. US Eastern Time clock + NYSE/NASDAQ full holidays & 1:00 PM ET early-close half-days
    const closeMins = usNyseRegCloseMins(et.dateIso);
    if (!et.isWeekday || closeMins <= 0 || et.mins < 9 * 60 + 30 || et.mins >= closeMins) return false;
    // 3. Live per-symbol or market-wide POST_MKT proof (fixes CNBC per-ticker stale REG_MKT bugs like ETHD/NVDD/YANG/MCHI)
    const liveExt = (q && q.ext) || null;
    if (liveExt) {
      const liveExtType = String(liveExt.type || "").toUpperCase();
      if (liveExt.dateIso === et.dateIso && (liveExtType.includes("POST") || liveExtType.includes("AFTER"))) {
        return false;
      }
    }
    if (usMarketPostSeenTodayIso === et.dateIso && et.mins >= 12 * 60 + 55) return false;
    // 4. Fallback detection for unscheduled/special US market closures
    const regDate = (q && q.regDate) || "";
    if (usMarketSeenTodayIso !== et.dateIso && regDate && regDate < et.dateIso) {
      const e = ext || liveExt || null;
      const extType = String((e && e.type) || "").toUpperCase();
      const extFromToday = Boolean(e && e.dateIso && e.dateIso >= et.dateIso);
      if (!extFromToday && (extType.includes("POST") || extType.includes("PREV") || et.mins >= 9 * 60 + 45)) {
        return false;
      }
    }
    return true;
  }

  function isUsStockSym(sym) {
    if (!sym || sym.market !== "us") return false;
    if (sym.kind) return sym.kind === "stock";
    return typeof sym.id === "string" && sym.id.startsWith("US:");
  }

  function isUsPostClosePeriod(q, nowMs = Date.now(), ext = null) {
    const et = getUsEtClock(nowMs);
    if (!et || !et.isWeekday) return false;
    const closeMins = usNyseRegCloseMins(et.dateIso);
    if (closeMins <= 0) return false;
    if (et.mins >= closeMins) return true;
    if (et.mins >= 9 * 60 + 30) {
      const st = String((q && q.status) || "").toUpperCase();
      if (st.includes("POST") || st.includes("AFTER")) return true;
      const liveExt = (q && q.ext) || ext || null;
      const liveExtType = String((liveExt && liveExt.type) || "").toUpperCase();
      if (liveExt && liveExt.dateIso === et.dateIso && (liveExtType.includes("POST") || liveExtType.includes("AFTER"))) {
        return true;
      }
      if (usMarketPostSeenTodayIso === et.dateIso && et.mins >= 12 * 60 + 55) return true;
    }
    return false;
  }

  function makeFlatAhExt(q, dateIso) {
    const px = q && Number.isFinite(q.px) && q.px > 0 ? q.px : NaN;
    if (!Number.isFinite(px)) return null;
    const regDate = (q && q.regDate) || dateIso || "";
    return {
      tag: "AH",
      type: "POST_MKT_FLAT",
      px,
      chgPct: 0,
      chg: "0.00",
      when: "Close",
      tsMs: NaN,
      regTsMs: NaN,
      dateIso: dateIso || regDate,
      regDate,
      synthetic: true,
    };
  }

  function getExtEtMins(ext) {
    if (!ext) return NaN;
    const tsMs = ext.tsMs !== null && ext.tsMs !== undefined ? Number(ext.tsMs) : NaN;
    if (!Number.isFinite(tsMs)) return NaN;
    const et = getUsEtClock(tsMs);
    return et ? et.mins : NaN;
  }

  // True when a PM quote was printed BEFORE that date's regular-session close (e.g. 07:00-09:30 ET),
  // as opposed to a live evening/overnight PRE_MKT print traded AFTER close (e.g. 20:00-23:59 ET).
  function isStalePreClosePmQuote(ext, extDateIso) {
    if (!ext || ext.tag !== "PM") return false;
    const extMins = getExtEtMins(ext);
    const closeMins = extDateIso ? usNyseRegCloseMins(extDateIso) : 16 * 60;
    const effClose = closeMins > 0 ? closeMins : 16 * 60;
    if (Number.isFinite(extMins)) return extMins < effClose;
    return true;
  }

  function effectiveUsMktStatus(sym, q, nowMs = Date.now()) {
    const raw = String((q && q.status) || "").toUpperCase();
    if (!sym || sym.market !== "us" || sym.kind !== "stock") return raw;
    if (isUsRegularMarketOpen(q, nowMs)) return "REG_MKT";
    const et = getUsEtClock(nowMs);
    const liveExt = (q && q.ext) || null;
    const liveExtType = String((liveExt && liveExt.type) || "").toUpperCase();
    if (et && isUsPostClosePeriod(q, nowMs, liveExt)) {
      if (raw === "POST_MKT") return et.mins < 20 * 60 ? "POST_MKT" : "CLOSED";
      if (liveExt && liveExtType && !liveExtType.includes("PREV") &&
          (liveExtType.includes("POST") || liveExtType.includes("AFTER")) &&
          liveExt.dateIso === et.dateIso && et.mins < 20 * 60) {
        return "POST_MKT";
      }
      const closeMins = usNyseRegCloseMins(et.dateIso);
      const ahEndMins = closeMins > 0 ? Math.min(20 * 60, closeMins + 4 * 60) : 20 * 60;
      if (et.mins < ahEndMins) return "POST_MKT";
      if (et.mins >= 20 * 60 && liveExt && liveExtType && !liveExtType.includes("PREV") &&
          (liveExtType.includes("PRE_MKT") || liveExtType.includes("PREMKT")) &&
          !isStalePreClosePmQuote(liveExt, liveExt.dateIso || et.dateIso)) {
        return "PRE_MKT";
      }
      return "CLOSED";
    }
    if (raw === "PRE_MKT" || raw === "POST_MKT") return raw;
    if (et && liveExt && liveExtType && !liveExtType.includes("PREV")) {
      if ((liveExtType.includes("POST") || liveExtType.includes("AFTER")) && liveExt.dateIso === et.dateIso && et.mins < 20 * 60) {
        return "POST_MKT";
      }
      if ((liveExtType.includes("PRE_MKT") || liveExtType.includes("PREMKT")) &&
          liveExt.dateIso === et.dateIso && et.mins < 9 * 60 + 30) {
        return "PRE_MKT";
      }
    }
    return "CLOSED";
  }

  function saveWlExtCacheEntry(symId, ext) {
    if (!symId || !ext || !Number.isFinite(ext.px) || ext.px <= 0) return;
    wlExtCache[symId] = {
      tag: ext.tag,
      type: ext.type || "",
      px: ext.px,
      chgPct: ext.chgPct,
      chg: ext.chg || "",
      when: ext.when || "",
      tsMs: Number.isFinite(ext.tsMs) ? ext.tsMs : null,
      regTsMs: Number.isFinite(ext.regTsMs) ? ext.regTsMs : null,
      dateIso: ext.dateIso || "",
      regDate: ext.regDate || "",
      savedMs: Date.now(),
    };
    if (!wlExtSaveTimer) wlExtSaveTimer = setTimeout(flushWlExtCache, 400);
  }
  function resolveWlExt(symId, parsed, prevQ = null) {
    if (symId && symId.startsWith("US:") && symId !== "US:TESTEXT" && parsed) {
      const etNow = getUsEtClock();
      const stUp = String(parsed.status || "").toUpperCase();
      const pExtType = String((parsed.ext && parsed.ext.type) || "").toUpperCase();
      const isPostNow = stUp.includes("POST") || stUp === "CLOSED" ||
        Boolean(parsed.ext && etNow && parsed.ext.dateIso === etNow.dateIso && (pExtType.includes("POST") || pExtType.includes("AFTER")));
      if (etNow && etNow.isWeekday) {
        if (isPostNow && etNow.mins >= 12 * 60 + 55) {
          usMarketPostSeenTodayIso = etNow.dateIso;
        }
        const closeMins = usNyseRegCloseMins(etNow.dateIso);
        if (!isPostNow && isRegularMktStatus(stUp) && parsed.regDate === etNow.dateIso && etNow.mins >= 9 * 60 + 30 && etNow.mins < closeMins) {
          usMarketSeenTodayIso = parsed.regDate;
        }
      }
      lastUsQuoteMeta = { status: parsed.status, regDate: parsed.regDate, ext: parsed.ext };
    }
    const getCached = () => {
      const cand = (prevQ && prevQ.ext) || (symId ? wlExtCache[symId] : null);
      if (!cand || !Number.isFinite(cand.px) || cand.px <= 0) return null;
      return {
        ...cand,
        tsMs: cand.tsMs === null || cand.tsMs === undefined ? NaN : Number(cand.tsMs),
        regTsMs: cand.regTsMs === null || cand.regTsMs === undefined ? NaN : Number(cand.regTsMs),
      };
    };
    if (!parsed) return getCached();
    if (parsed.ext) {
      const prev = getCached();
      if (prev && Number.isFinite(prev.tsMs) && Number.isFinite(parsed.ext.tsMs) && prev.tsMs > parsed.ext.tsMs) {
        return prev;
      }
      saveWlExtCacheEntry(symId, parsed.ext);
      return parsed.ext;
    }
    // Always keep showing the latest known extended-hours quote when no new extended quote is returned
    return getCached();
  }

  function visibleWlExt(sym, q, nowMs = Date.now()) {
    if (typeof getHyperliquidExtQuote === "function") {
      const hlExt = getHyperliquidExtQuote(sym, q, nowMs);
      if (hlExt) return hlExt;
    }
    const ext = (q && q.ext) || (sym && sym.id ? wlExtCache[sym.id] : null);
    const hasValidExt = Boolean(ext && Number.isFinite(ext.px) && ext.px > 0);
    if ((!sym || sym.market === "us") && isUsRegularMarketOpen(q, nowMs, hasValidExt ? ext : null)) {
      return null;
    }
    if (isUsStockSym(sym)) {
      const et = getUsEtClock(nowMs);
      const regDate = (q && q.regDate) || "";
      const extDateIso = hasValidExt
        ? (ext.dateIso || (Number.isFinite(ext.tsMs) ? (getUsEtClock(ext.tsMs)?.dateIso || "") : ""))
        : "";
      const postCloseToday = isUsPostClosePeriod(q, nowMs, hasValidExt ? ext : null);
      if (postCloseToday && et) {
        // After regular close on a trading day, accept today's genuine AH quotes AND live evening/
        // overnight PRE_MKT quotes traded after close (e.g. 20:00-23:59 ET). Reject stale morning
        // PM quotes (< closeMins) and prior-day quotes, defaulting to AH at close price (0.00%).
        if (hasValidExt && (!extDateIso || extDateIso >= et.dateIso) && !isStalePreClosePmQuote(ext, extDateIso || et.dateIso)) {
          return ext;
        }
        return makeFlatAhExt(q, et.dateIso);
      }
      // Outside today's post-close window (weekend, holiday, or pre-open next morning):
      // discard stale morning PM quotes from an already-closed session and prior-day extended quotes.
      const isTodayPreOpenPm = Boolean(
        et && hasValidExt && ext.tag === "PM" && extDateIso === et.dateIso && et.mins < 9 * 60 + 30
      );
      if (hasValidExt && !isTodayPreOpenPm && regDate && extDateIso) {
        if (ext.tag === "PM" && (extDateIso < regDate || (extDateIso === regDate && isStalePreClosePmQuote(ext, extDateIso)))) {
          return makeFlatAhExt(q, regDate);
        }
        if (ext.tag === "AH" && extDateIso < regDate) {
          return makeFlatAhExt(q, regDate);
        }
      }
    }
    return hasValidExt ? ext : null;
  }

  function parseCnbcQuote(fq) {
    if (!fq || Number(fq.code) !== 0) return null;
    const px = parseCnbcNum(fq.last);
    if (!Number.isFinite(px) || px <= 0) return null;
    const pc = parseCnbcNum(fq.previous_day_closing);
    const pctStr = parseCnbcNum(String(fq.change_pct || "").replace("%", ""));
    const chgPct = Number.isFinite(pctStr) ? pctStr : (Number.isFinite(pc) && pc > 0 ? ((px - pc) / pc) * 100 : NaN);
    const status = String(fq.curmktstatus || "").toUpperCase();
    const rawLastTime = String(fq.last_time || "");
    const regDate = /^\d{4}-\d{2}-\d{2}/.test(rawLastTime) ? rawLastTime.slice(0, 10) : "";
    const eq = fq.ExtendedMktQuote;
    let ext = null;
    if (eq) {
      const ePx = parseCnbcNum(eq.last);
      const ePctRaw = parseCnbcNum(String(eq.change_pct || "").replace("%", ""));
      const ePct = Number.isFinite(ePctRaw) ? ePctRaw : (Number.isFinite(ePx) ? ((ePx - px) / px) * 100 : NaN);
      const eType = String(eq.type || status).toUpperCase();
      if (Number.isFinite(ePx) && ePx > 0 && Number.isFinite(ePct)) {
        const regTsMs = Date.parse(rawLastTime);
        const tsMs = Date.parse(eq.last_time || "");
        let tag = "AH";
        if (eType.includes("POST") || eType.includes("AFTER")) tag = "AH";
        else if (
          eType.includes("PRE_MKT") || eType.includes("PREMKT") ||
          eType.includes("PRE-MKT") || eType.includes("PRE_MARKET") ||
          eType.includes("PRE-MARKET") || eType === "PRE"
        ) tag = "PM";
        else if (Number.isFinite(tsMs)) {
          const extEt = getUsEtClock(tsMs);
          if (extEt && extEt.mins < 9 * 60 + 30) tag = "PM";
        }
        const rawChg = String(eq.change || "");
        const rawExtTime = String(eq.last_time || "");
        const extDateIso = (Number.isFinite(tsMs) && rawExtTime.includes("T"))
          ? (getUsEtClock(tsMs)?.dateIso || rawExtTime.slice(0, 10))
          : rawExtTime.slice(0, 10);
        ext = {
          tag,
          type: eType,
          px: ePx,
          chgPct: ePct,
          chg: rawChg.toUpperCase() === "UNCH" ? "0.00" : rawChg,
          when: String(eq.last_timedate || ""),
          tsMs: Number.isFinite(tsMs) ? tsMs : NaN,
          regTsMs: Number.isFinite(regTsMs) ? regTsMs : NaN,
          dateIso: extDateIso,
          regDate,
        };
      }
    }
    return { fq, px, pc, chgPct, status, ext, regDate };
  }
  window.__mtgParseCnbcQuote = parseCnbcQuote;
  window.__mtgResolveWlExt = resolveWlExt;
  window.__mtgVisibleWlExt = visibleWlExt;
  window.__mtgIsUsRegularMarketOpen = isUsRegularMarketOpen;
  window.__mtgUsNyseRegCloseMins = usNyseRegCloseMins;
  window.__mtgEffectiveUsMktStatus = effectiveUsMktStatus;
  window.__mtgIsUsMarketOpenLive = () => isUsRegularMarketOpen(lastUsQuoteMeta);
  window.__mtgResolveCnbcQuoteTradeDate = resolveCnbcQuoteTradeDate;
  window.__mtgIsUnopenedCnbcQuote = isUnopenedCnbcQuote;
