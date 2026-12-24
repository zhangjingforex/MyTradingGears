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
      let wd = "", y = "", m = "", d = "", hh = 0, mi = 0;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.type === "weekday") wd = p.value;
        else if (p.type === "year") y = p.value;
        else if (p.type === "month") m = p.value;
        else if (p.type === "day") d = p.value;
        else if (p.type === "hour") hh = Number(p.value) % 24;
        else if (p.type === "minute") mi = Number(p.value);
      }
      return {
        isWeekday: wd !== "Sat" && wd !== "Sun",
        mins: hh * 60 + mi,
        dateIso: `${y}-${m}-${d}`,
      };
    } catch (_) {
      return null;
    }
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
  let lastUsQuoteMeta = null;

  function isUsRegularMarketOpen(q, nowMs = Date.now(), ext = null) {
    const st = String((q && q.status) || "").toUpperCase();
    // Explicit non-regular status (PRE_MKT, POST_MKT including early-close half-days, CLOSED)
    if (st && !isRegularMktStatus(st)) return false;
    const et = getUsEtClock(nowMs);
    if (!et) return isRegularMktStatus(st);
    if (!et.isWeekday || et.mins < 9 * 60 + 30 || et.mins >= 16 * 60) return false;
    // Weekday 09:30–16:00 ET: detect full US market holiday when live CNBC quote date is strictly prior to today
    const regDate = (q && q.regDate) || "";
    if (usMarketSeenTodayIso !== et.dateIso && regDate && regDate < et.dateIso) {
      const e = ext || (q && q.ext) || null;
      const extType = String((e && e.type) || "").toUpperCase();
      const extFromToday = Boolean(e && e.dateIso && e.dateIso >= et.dateIso);
      if (!extFromToday && (extType.includes("POST") || extType.includes("PREV") || et.mins >= 9 * 60 + 45)) {
        return false;
      }
    }
    return true;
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
      lastUsQuoteMeta = { status: parsed.status, regDate: parsed.regDate, ext: parsed.ext };
      if (isRegularMktStatus(parsed.status) && parsed.regDate) {
        const etNow = getUsEtClock();
        if (etNow && etNow.isWeekday && etNow.mins >= 9 * 60 + 30 && etNow.mins < 16 * 60 && parsed.regDate === etNow.dateIso) {
          usMarketSeenTodayIso = parsed.regDate;
        }
      }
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
    const ext = (q && q.ext) || (sym && sym.id ? wlExtCache[sym.id] : null);
    if (!ext || !Number.isFinite(ext.px) || ext.px <= 0) return null;
    if ((!sym || sym.market === "us") && isUsRegularMarketOpen(q, nowMs, ext)) return null;
    return ext;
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
        ext = {
          tag,
          type: eType,
          px: ePx,
          chgPct: ePct,
          chg: rawChg.toUpperCase() === "UNCH" ? "0.00" : rawChg,
          when: String(eq.last_timedate || ""),
          tsMs: Number.isFinite(tsMs) ? tsMs : NaN,
          regTsMs: Number.isFinite(regTsMs) ? regTsMs : NaN,
          dateIso: String(eq.last_time || "").slice(0, 10),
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
  window.__mtgIsUsMarketOpenLive = () => isUsRegularMarketOpen(lastUsQuoteMeta);
