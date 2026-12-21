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

  function visibleWlExt(sym, q) {
    const ext = q && q.ext;
    if (!ext) return null;
    const st = String((q && q.status) || "").toUpperCase();
    if (isRegularMktStatus(st)) return null;
    if (sym && sym.market === "us") {
      const us = getUsEtClock();
      if (us && us.isWeekday) {
        if (us.mins >= 9 * 60 + 30 && us.mins < 16 * 60) {
          // Suppress PM/AH during normal US regular open hours (09:30–16:00 ET).
          // Allow genuine early-close half-day AH (13:00–16:00 ET) only when CNBC
          // explicitly reports POST_MKT with a newer same-day extended quote.
          const halfDayAh = us.mins >= 13 * 60 && st === "POST_MKT" && ext.tag === "AH" &&
            Number.isFinite(ext.tsMs) && Number.isFinite(ext.regTsMs) && ext.tsMs > ext.regTsMs &&
            ext.dateIso === us.dateIso;
          if (!halfDayAh) return null;
        }
        // Drop stale same-day pre-market quote once regular session has closed (>= 16:00 ET).
        if (us.mins >= 16 * 60 && ext.tag === "PM" && ext.dateIso === us.dateIso) return null;
      }
    }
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
    const eq = fq.ExtendedMktQuote;
    let ext = null;
    if (eq && !isRegularMktStatus(status)) {
      const ePx = parseCnbcNum(eq.last);
      const ePctRaw = parseCnbcNum(String(eq.change_pct || "").replace("%", ""));
      const ePct = Number.isFinite(ePctRaw) ? ePctRaw : (Number.isFinite(ePx) ? ((ePx - px) / px) * 100 : NaN);
      const eType = String(eq.type || status).toUpperCase();
      if (Number.isFinite(ePx) && ePx > 0 && Number.isFinite(ePct) && (eType === "POST_MKT" || eType === "PRE_MKT")) {
        const regTsMs = Date.parse(fq.last_time || "");
        const tsMs = Date.parse(eq.last_time || "");
        ext = {
          tag: eType === "PRE_MKT" ? "PM" : "AH",
          px: ePx,
          chgPct: ePct,
          chg: String(eq.change || ""),
          when: String(eq.last_timedate || ""),
          tsMs: Number.isFinite(tsMs) ? tsMs : NaN,
          regTsMs: Number.isFinite(regTsMs) ? regTsMs : NaN,
          dateIso: String(eq.last_time || "").slice(0, 10),
        };
      }
    }
    return { fq, px, pc, chgPct, status, ext };
  }
