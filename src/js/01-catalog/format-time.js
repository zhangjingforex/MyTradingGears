  const fmtUsd2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtUsd1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmtUsd0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const fmtVol2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function spotDecimals(refVal) {
    const a = Math.abs(refVal || 0);
    if (a >= 1) return 2;
    if (a >= 0.01) return 4;
    if (a >= 0.0001) return 6;
    if (a >= 1e-8) return 8;
    return 10;
  }

  const isNoDollarKind = (kind) => kind === "stock_idx" || kind === "fx" || kind === "fut" || kind === "fng";
  function fngRating(v, sym = activeSymbol) {
    if (!Number.isFinite(v)) return "";
    if (sym && sym.fngBandMode === "altseason") {
      if (v >= 75) return "Altcoin Season";
      if (v <= 25) return "Bitcoin Season";
      return "Neutral";
    }
    if (v <= 24) return "Extreme Fear";
    if (v <= 44) return "Fear";
    if (v <= 55) return "Neutral";
    if (v <= 74) return "Greed";
    return "Extreme Greed";
  }
  function fngRatingClass(v, sym = activeSymbol) {
    if (!Number.isFinite(v)) return "";
    if (sym && sym.fngBandMode === "altseason") {
      if (v >= 75) return "up";
      if (v <= 25) return "down";
      return "";
    }
    if (v <= 44) return "down";
    if (v >= 56) return "up";
    return "";
  }
  function currencyPrefix(sym = activeSymbol) {
    if (!sym || sym.kind === "mcap" || sym.kind === "pct" || isNoDollarKind(sym.kind)) return "";
    if (sym.currency === "HKD") return "HK$";
    if (sym.currency === "CNY") return "\u00a5";
    return "$";
  }
  const fmtNumCache = new Map([[0, fmtUsd0], [1, fmtUsd1], [2, fmtUsd2]]);
  function formatNumWithDec(v, dec) {
    if (dec <= 2) return (fmtNumCache.get(dec) || fmtUsd2).format(v);
    if (Math.abs(v) >= 1000) {
      let nf = fmtNumCache.get(dec);
      if (!nf) {
        nf = new Intl.NumberFormat("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
        fmtNumCache.set(dec, nf);
      }
      return nf.format(v);
    }
    return v.toFixed(dec);
  }

  function priceDecimalsFor(sym, refVal) {
    if (sym && typeof sym.dec === "number") return sym.dec;
    if (sym && sym.kind === "fx") {
      const a = Math.abs(refVal || 0);
      if (a >= 1000) return 2;
      if (a >= 100) return 3;
      if (a >= 0.01) return 4;
      if (a >= 0.0001) return 6;
      return 8;
    }
    return spotDecimals(refVal);
  }

  function fmtCompact(v, signed = false, prefix = "$", mode = "full", span = 0) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const clean = Math.abs(v) < 1e-12 ? 0 : v;
    const abs = Math.abs(clean);
    const sign = clean < 0 ? "-" : signed ? "+" : "";
    let div = 1;
    let suf = "";
    if (abs >= 1e12) { div = 1e12; suf = "T"; }
    else if (abs >= 1e9) { div = 1e9; suf = "B"; }
    else if (abs >= 1e6) { div = 1e6; suf = "M"; }
    else if (abs >= 1e3) { div = 1e3; suf = "K"; }
    const scaled = abs / div;
    let dec;
    if (suf === "") {
      dec = abs >= 100 ? 0 : 2;
    } else if (mode === "axis") {
      if (span > 0) {
        const s = span / div;
        dec = s < 0.02 ? 3 : s < 0.2 ? 2 : s < 2 ? 1 : 0;
      } else {
        dec = suf === "T" ? 2 : scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
      }
    } else {
      dec = suf === "T" && scaled < 10 ? 3 : 2;
    }
    return `${sign}${prefix}${scaled.toFixed(dec)}${suf}`;
  }

  function fmtPrice(v, refVal = v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    if (replayBlind) return formatNumWithDec(v, 2);
    const kind = activeSymbol.kind;
    if (kind === "mcap") return fmtCompact(v, false, "$", "full");
    if (kind === "pct") return `${v.toFixed(2)}%`;
    const dec = priceDecimalsFor(activeSymbol, refVal);
    return formatNumWithDec(v, dec);
  }

  function fmtPriceSigned(v, refVal = v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const clean = Math.abs(v) < 1e-14 ? 0 : v;
    const abs = Math.abs(clean);
    if (replayBlind) {
      const sign = Number(abs.toFixed(2)) === 0 ? "" : clean < 0 ? "-" : "+";
      return sign + formatNumWithDec(abs, 2);
    }
    const kind = activeSymbol.kind;
    if (kind === "mcap") return fmtCompact(clean, true, "$", "full");
    if (kind === "pct") {
      const sign = Number(abs.toFixed(2)) === 0 ? "" : clean < 0 ? "-" : "+";
      return `${sign}${abs.toFixed(2)}pp`;
    }
    const dec = priceDecimalsFor(activeSymbol, refVal);
    const sign = Number(abs.toFixed(dec)) === 0 ? "" : clean < 0 ? "-" : "+";
    return sign + formatNumWithDec(abs, dec);
  }

  function cleanPctVal(rawPct) {
    if (!Number.isFinite(rawPct)) return NaN;
    return Math.abs(rawPct) < 0.005 ? 0 : rawPct;
  }

  function fmtPctChange(rawPct) {
    const p = cleanPctVal(rawPct);
    if (!Number.isFinite(p)) return "\u2014";
    return `${p > 0 ? "+" : ""}${p.toFixed(2)}%`;
  }

  function pctChangeClass(rawPct, flatCls = "") {
    const p = cleanPctVal(rawPct);
    if (!Number.isFinite(p)) return "";
    return p > 0 ? "up" : p < 0 ? "down" : flatCls;
  }

  function fmtPriceFull(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    if (replayBlind) return fmtPrice(v);
    const kind = activeSymbol.kind;
    if (kind === "mcap" || kind === "pct" || isNoDollarKind(kind)) return fmtPrice(v);
    return currencyPrefix(activeSymbol) + fmtPrice(v);
  }

  function fmtMacd(v, span = 0, refVal = 0) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const clean = Math.abs(v) < 1e-14 ? 0 : v;
    const kind = replayBlind ? "spot" : activeSymbol.kind;
    if (kind === "mcap") return fmtCompact(clean, false, "", span > 0 ? "axis" : "full", span);
    if (kind === "pct") {
      if (span > 0 && span < 0.05) return clean.toFixed(4);
      if (span > 0 && span < 0.5) return clean.toFixed(3);
      return clean.toFixed(2);
    }
    if (span >= 400) return fmtUsd0.format(clean);
    if (span >= 40) return fmtUsd1.format(clean);
    const ref = span > 0 ? span : Math.max(Math.abs(refVal), Math.abs(clean));
    if (ref === 0 || ref >= 1) return fmtUsd2.format(clean);
    if (ref >= 0.01) return clean.toFixed(4);
    if (ref >= 0.0001) return clean.toFixed(6);
    if (ref >= 1e-6) return clean.toFixed(8);
    return clean.toFixed(9);
  }

  function fmtPriceAxis(v, span) {
    if (replayBlind) {
      if (v >= 100 && span >= 40) return fmtUsd0.format(v);
      if (span < 0.5) return v.toFixed(3);
      return fmtUsd2.format(v);
    }
    return fmtSymAxis(activeSymbol, v, span);
  }

  function fmtSymFull(sym, v) {
    if (!sym || v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const kind = sym.kind;
    if (kind === "mcap") return fmtCompact(v, false, "$", "full");
    if (kind === "pct") return `${v.toFixed(2)}%`;
    const dec = priceDecimalsFor(sym, v);
    const num = formatNumWithDec(v, dec);
    if (isNoDollarKind(kind)) return num;
    return currencyPrefix(sym) + num;
  }

  function fmtSymAxis(sym, v, span) {
    if (!sym || v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    const kind = sym.kind;
    if (kind === "mcap") return fmtCompact(v, false, "$", "axis", span);
    if (kind === "pct") return `${v.toFixed(span < 0.5 ? 2 : span < 5 ? 1 : 0)}%`;
    if (kind === "fng") return span < 10 ? v.toFixed(1) : String(Math.round(v));
    const pfx = currencyPrefix(sym);
    if (v >= 1000 && span >= 100) return pfx + fmtUsd0.format(v);
    if (v >= 100 && span >= 20) return pfx + fmtUsd0.format(v);
    if (kind === "fx" && v >= 1 && v < 100) return pfx + v.toFixed(span < 0.5 ? 4 : span < 2 ? 3 : 2);
    if (kind === "fx" && v >= 100 && v < 1000 && span < 5) return pfx + v.toFixed(span < 1 ? 3 : 2);
    if (v >= 1 && span >= 0.5) return pfx + fmtUsd2.format(v);
    if (v >= 1) return pfx + v.toFixed(span < 0.05 ? 4 : 3);
    if (v >= 0.01) return pfx + v.toFixed(span < 0.005 ? 5 : 4);
    if (v >= 0.0001) return pfx + v.toFixed(span < 0.00005 ? 7 : 6);
    return pfx + v.toFixed(8);
  }

  function effectiveVolUnit(sym = activeSymbol) {
    if (!sym) return "";
    if (sym === activeSymbol && activeState && activeState.altVolUnit) return activeState.altVolUnit;
    if (sym.volUnit) return sym.volUnit;
    if (sym.kind === "fut") return "ct";
    if (sym.kind === "stock" || sym.kind === "stock_idx") return "sh";
    return sym.base || "";
  }

  function fmtVolAxis(v) {
    if (!hasVolume()) return "\u2014";
    const unit = effectiveVolUnit();
    const prefix = !replayBlind && unit === "USD" ? "$" : "";
    if (v >= 1e12) return prefix + (v / 1e12).toFixed(1).replace(/\.0$/, "") + "T";
    if (v >= 1e9) return prefix + (v / 1e9).toFixed(v >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
    if (v >= 1e6) return prefix + (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
    if (v >= 1e3) return prefix + (v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
    return prefix + String(Math.round(v));
  }

  function fmtVol(v, withUnit = true) {
    if (!hasVolume() || v === null || v === undefined || !Number.isFinite(v)) return "\u2014";
    if (replayBlind) return fmtUsd0.format(Math.round(v));
    const unit = effectiveVolUnit();
    if (unit === "USD") return fmtCompact(v, false, "$", "full");
    let num;
    if (v >= 1e6) num = fmtCompact(v, false, "", "full");
    else if (unit === "sh" || unit === "ct" || unit === "HKD") num = fmtUsd0.format(Math.round(v));
    else num = fmtVol2.format(v);
    return withUnit && unit ? `${num} ${unit}` : num;
  }

  const pad2 = (n) => String(n).padStart(2, "0");

  function detectLocalTz() {
    const now = new Date();
    const offMin = -now.getTimezoneOffset();
    const sign = offMin >= 0 ? "+" : "-";
    const absMin = Math.abs(offMin);
    const oh = Math.floor(absMin / 60);
    const om = absMin % 60;
    const utcOff = om ? `UTC${sign}${oh}:${pad2(om)}` : `UTC${sign}${oh}`;
    let shortName = utcOff;
    let iana = utcOff;
    try {
      const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(now);
      const found = parts.find((p) => p.type === "timeZoneName");
      if (found && found.value) shortName = found.value;
      const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (resolved) iana = resolved;
    } catch (_) {}
    return { shortName, iana, utcOff };
  }

  const LOCAL_TZ = detectLocalTz();

  function updateTzMeta() {
    if (replayBlind) {
      tzMetaEl.textContent = "Blind Replay";
      tzMetaEl.title = "Symbol, date/time, and real prices are hidden during Blind Replay";
      return;
    }
    if (isCoinbaseSymbol()) {
      const srcName = SPOT_SOURCE_LABEL[activeSpotSource] || "Coinbase";
      const isFb = activeSpotSource !== "coinbase";
      tzMetaEl.textContent = isFb
        ? `${srcName} (fallback) \u00b7 ${LOCAL_TZ.shortName}`
        : `Coinbase \u00b7 ${LOCAL_TZ.shortName}`;
      tzMetaEl.title = isFb
        ? `Fallback via ${srcName} while Coinbase is unavailable (${cbHealth.reason || "retrying automatically"}) \u00b7 ${LOCAL_TZ.iana} (${LOCAL_TZ.utcOff}) \u00b7 Hourly times in local time; daily+ follow UTC`
        : `${LOCAL_TZ.iana} (${LOCAL_TZ.utcOff}) \u00b7 Hourly times shown in local time; daily+ candles follow UTC trading dates`;
    } else if (isPollSymbol()) {
      const srcName = isQqSymbol() ? "Tencent" : "CNBC";
      const left = activeSymbol.kind === "stock"
        ? `${activeSymbol.exchange || "US"} \u00b7 ${srcName}`
        : activeSymbol.kind === "fx"
          ? "FX \u00b7 CNBC"
          : activeSymbol.kind === "fut"
            ? `${activeSymbol.exchange || "FUT"} \u00b7 CNBC`
            : `${srcName} \u00b7 Index`;
      const dayTz = activeSymbol.market === "hk"
        ? "Hong Kong Time (UTC+8)"
        : activeSymbol.market === "cn"
          ? "China Standard Time (UTC+8)"
          : activeSymbol.market === "kr"
            ? "Korea Standard Time (UTC+9)"
            : activeSymbol.market === "jp"
              ? "Japan Standard Time (UTC+9)"
              : activeSymbol.market === "de"
                ? "Central European Time (CET/CEST)"
                : "US Eastern";
      tzMetaEl.textContent = activeSymbol.cnbcDailyOnly ? `${left} \u00b7 Daily` : `${left} \u00b7 ${LOCAL_TZ.shortName}`;
      tzMetaEl.title = activeSymbol.cnbcDailyOnly
        ? `${activeSymbol.desc} \u00b7 Daily fixing index via ${srcName} (${activeSymbol.crypto7d ? "7d/wk" : dayTz})`
        : `${activeSymbol.desc} \u00b7 ${srcName} market data \u00b7 Daily dates are ${dayTz}; hourly shown in ${LOCAL_TZ.shortName}`;
    } else if (isHyperliquidSymbol()) {
      tzMetaEl.textContent = `Hyperliquid \u00b7 ${LOCAL_TZ.shortName}`;
      tzMetaEl.title = `${activeSymbol.desc} \u00b7 24/7 Hyperliquid HIP-3 xyz perpetual \u00b7 Hourly times shown in ${LOCAL_TZ.shortName}; daily+ candles follow UTC trading dates`;
    } else if (isFngSymbol()) {
      const tzTag = activeSymbol.fngSrc === "us" ? "Daily (US)" : "Daily (UTC)";
      tzMetaEl.textContent = `${activeSymbol.source} \u00b7 ${tzTag}`;
      tzMetaEl.title = `${activeSymbol.desc} \u00b7 Updated daily from ${activeSymbol.source} (${tzTag})`;
    } else if (isIndexSymbol() && activeSymbol.benchCol) {
      tzMetaEl.textContent = `${activeSymbol.source} \u00b7 Daily (UTC)`;
      tzMetaEl.title = `${activeSymbol.desc} \u00b7 Daily history embedded from ${activeSymbol.source}`;
    } else {
      const liveSrc = cryptoIdxSourceLabel || "TradingView";
      tzMetaEl.textContent = `${liveSrc} \u00b7 UTC`;
      tzMetaEl.title = `${activeSymbol.desc} \u00b7 Live daily updates via ${liveSrc} (Coinlore / CoinGecko fallback; historical seed: ${activeSymbol.source}) \u00b7 UTC trading dates`;
    }
  }

  function formatLocalDateTime(tsSec) {
    const dt = new Date(tsSec * 1000);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  }

  function formatLocalClock(dt) {
    return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())} ${LOCAL_TZ.shortName}`;
  }

  const _barDateOut = { y: 0, m: 0, d: 0, hr: 0, min: 0 };
  function barDateParts(bar, hourly) {
    if (hourly) {
      _SCRATCH_DATE.setTime(bar[8] * 1000);
      _barDateOut.y = _SCRATCH_DATE.getFullYear();
      _barDateOut.m = _SCRATCH_DATE.getMonth() + 1;
      _barDateOut.d = _SCRATCH_DATE.getDate();
      _barDateOut.hr = _SCRATCH_DATE.getHours();
      _barDateOut.min = _SCRATCH_DATE.getMinutes();
      return _barDateOut;
    }
    const s = bar[0];
    _barDateOut.y = Number(s.slice(0, 4));
    _barDateOut.m = Number(s.slice(5, 7));
    _barDateOut.d = Number(s.slice(8, 10));
    _barDateOut.hr = 0;
    _barDateOut.min = 0;
    return _barDateOut;
  }

  function isHourly(tf = timeframe) {
    return TF_META[tf].kind === "hourly";
  }

  function supportsMa(tf = timeframe) {
    return Object.prototype.hasOwnProperty.call(DEFAULT_MA_PERIODS_BY_TF, tf);
  }

  function nowHourTs() {
    return Math.floor(Date.now() / (HOUR_SEC * 1000)) * HOUR_SEC;
  }

  function isoFromTs(tsSec) {
    return new Date(tsSec * 1000).toISOString().slice(0, 19) + "Z";
  }

  // Pure integer O(1) civil-date math (Howard Hinnant algorithm) — zero Date allocations
  // in hot resampling/indicator loops (15x faster than Date.UTC + toISOString).
  function _ymdToDayNum(y, m, d) {
    const yr = m <= 2 ? y - 1 : y;
    const era = Math.floor(yr / 400);
    const yoe = yr - era * 400;
    const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }

  function _isoToDayNum(s) {
    const y = (s.charCodeAt(0) - 48) * 1000 + (s.charCodeAt(1) - 48) * 100 + (s.charCodeAt(2) - 48) * 10 + (s.charCodeAt(3) - 48);
    const m = (s.charCodeAt(5) - 48) * 10 + (s.charCodeAt(6) - 48);
    const d = (s.charCodeAt(8) - 48) * 10 + (s.charCodeAt(9) - 48);
    return _ymdToDayNum(y, m, d);
  }

  function tsFromDateIso(dateIso) {
    if (typeof dateIso === "string" && dateIso.length >= 10 && dateIso.charCodeAt(4) === 45 && dateIso.charCodeAt(7) === 45) {
      return _isoToDayNum(dateIso) * DAY_SEC;
    }
    const [y, m, d] = parseDateParts(dateIso);
    return Math.floor(Date.UTC(y, m - 1, d) / 1000);
  }

  function parseDateParts(s) {
    return [Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10))];
  }

  function addDaysIso(iso, delta) {
    if (typeof iso === "string" && iso.length >= 10 && iso.charCodeAt(4) === 45 && iso.charCodeAt(7) === 45) {
      return dateIsoFromDayNum(_isoToDayNum(iso) + delta);
    }
    const [y, m, d] = parseDateParts(iso);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  }

  function dateIsoFromDayNum(dayNum) {
    const z = dayNum + 719468;
    const era = Math.floor(z / 146097);
    const doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    let y = yoe + era * 400;
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const m = mp + (mp < 10 ? 3 : -9);
    if (m <= 2) y += 1;
    const ys = y < 1000 ? String(y).padStart(4, "0") : String(y);
    return `${ys}-${m < 10 ? "0" + m : m}-${d < 10 ? "0" + d : d}`;
  }

  function bucketKey(dateIso, tf) {
    const meta = TF_META[tf];
    if (meta.unit === "day") {
      if (meta.step === 1) return dateIso;
      const dayNum = _isoToDayNum(dateIso);
      return dateIsoFromDayNum(Math.floor(dayNum / meta.step) * meta.step);
    }
    if (meta.unit === "week") {
      // Anchor to Monday 1970-01-05 (dayNum = 4; 1970-01-01 was Thursday).
      // Use Math.floor so pre-1970 dates (e.g. SPX 1950-1969) align to Monday too.
      const dayNum = _isoToDayNum(dateIso);
      const mondayDay = Math.floor((dayNum + 3) / 7) * 7 - 3;
      const weekNum = Math.floor((mondayDay - 4) / 7);
      return dateIsoFromDayNum(4 + Math.floor(weekNum / meta.step) * meta.step * 7);
    }
    if (meta.unit === "month") {
      const m0 = (dateIso.charCodeAt(5) - 48) * 10 + (dateIso.charCodeAt(6) - 48) - 1;
      const bm = Math.floor(m0 / meta.step) * meta.step + 1;
      return `${dateIso.slice(0, 4)}-${bm < 10 ? "0" + bm : bm}-01`;
    }
    return dateIso.slice(0, 4) + "-01-01";
  }

  let _divTableSeq = 0;
  const _exchMidCache = new Map();
  const _tzFmtCache = new Map();

  function exchMidnightTs(dateIso, tz) {
    const key = `${tz}|${dateIso}`;
    const hit = _exchMidCache.get(key);
    if (hit !== undefined) return hit;
    const [y, m, d] = parseDateParts(dateIso);
    const utcMid = Date.UTC(y, m - 1, d, 0, 0, 0);
    let out = Math.floor(utcMid / 1000);
    try {
      let fmt = _tzFmtCache.get(tz);
      if (!fmt) {
        fmt = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          year: "numeric", month: "2-digit", day: "2-digit",
          hour: "2-digit", minute: "2-digit", second: "2-digit",
          hourCycle: "h23",
        });
        _tzFmtCache.set(tz, fmt);
      }
      const wallUtc = (ms) => {
        const parts = fmt.formatToParts(new Date(ms));
        let yy = 0, mo = 0, dd = 0, hh = 0, mi = 0, ss = 0;
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          if (p.type === "year") yy = Number(p.value);
          else if (p.type === "month") mo = Number(p.value);
          else if (p.type === "day") dd = Number(p.value);
          else if (p.type === "hour") hh = Number(p.value) % 24;
          else if (p.type === "minute") mi = Number(p.value);
          else if (p.type === "second") ss = Number(p.value);
        }
        return Date.UTC(yy, mo - 1, dd, hh, mi, ss);
      };
      let guess = utcMid - (wallUtc(utcMid) - utcMid);
      guess -= (wallUtc(guess) - utcMid);
      out = Math.floor(guess / 1000);
    } catch (_) {}
    if (_exchMidCache.size > 20000) _exchMidCache.clear();
    _exchMidCache.set(key, out);
    return out;
  }

  function isDivAdjustActive(sym = activeSymbol, st = activeState) {
    return Boolean(adjDiv && needsDivAdjust(sym) && st && Array.isArray(st.dividends) && st.dividends.length > 0 && st.daily.length > 0);
  }

  function computeDivFactorTable(rows, sym, dividends, divTz = "") {
    if (!sym || !needsDivAdjust(sym) || !Array.isArray(dividends) || !dividends.length || !Array.isArray(rows) || !rows.length) return null;
    const n = rows.length;
    const lastDate = rows[n - 1][0];
    const facByIdx = new Map();
    const sumAmtByIdx = new Map();
    for (let k = 0; k < dividends.length; k++) {
      const dd = dividends[k][0];
      const amt = dividends[k][1];
      const sf = dividends[k].length >= 3 ? Number(dividends[k][2]) : 0;
      if (!dd || dd > lastDate) continue;
      if (!(sf > 0 && sf < 1) && !(amt > 0)) continue;
      let lo = 0, hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rows[mid][0] < dd) lo = mid + 1;
        else hi = mid;
      }
      const idx = lo - 1;
      if (idx < 0) continue;
      if (sf > 0 && sf < 1) {
        facByIdx.set(idx, (facByIdx.get(idx) || 1) * sf);
      } else {
        sumAmtByIdx.set(idx, (sumAmtByIdx.get(idx) || 0) + amt);
      }
    }

    const factors = new Float64Array(n);
    const steps = [];
    let f = 1.0;
    for (let i = n - 1; i >= 0; i--) {
      const preF = facByIdx.get(i);
      const dAmt = sumAmtByIdx.get(i);
      let applied = false;
      if (preF !== undefined && preF > 0 && preF < 1) {
        f *= preF;
        applied = true;
      }
      if (dAmt !== undefined) {
        const prevC = rows[i][4];
        if (prevC > dAmt) {
          f *= (prevC - dAmt) / prevC;
          applied = true;
        }
      }
      if (applied && i + 1 < n) steps.push([rows[i + 1][0], f]);
      factors[i] = f;
    }
    steps.reverse();
    const tz = divTz || exchangeTzFor(sym);
    const stepTs = new Float64Array(steps.length);
    const stepFac = new Float64Array(steps.length);
    for (let j = 0; j < steps.length; j++) {
      stepTs[j] = exchMidnightTs(steps[j][0], tz);
      stepFac[j] = steps[j][1];
    }
    return { ver: ++_divTableSeq, factors, stepTs, stepFac, appliedCount: steps.length };
  }

  function getDivFactorTable(st = activeState, sym = activeSymbol) {
    if (!st || !needsDivAdjust(sym) || !Array.isArray(st.dividends) || !st.dividends.length || !st.daily.length) return null;
    const rows = st.daily;
    const n = rows.length;
    const lastDate = rows[n - 1][0];
    const prevRef = n > 1 ? rows[n - 2][4] : 0;
    const key = `${st.divVer}|${n}|${rows[0][0]}|${lastDate}|${prevRef}`;
    if (st.divTable && st.divTableKey === key) return st.divTable;

    // Standard CRSP/Yahoo backward multiplicative dividend adjustment:
    // for each ex-dividend date dd <= lastDate, scale the last trading bar strictly
    // before dd (and all earlier bars) by (C_prev - sum(D)) / C_prev.
    const tbl = computeDivFactorTable(rows, sym, st.dividends, st.divTz || "");
    if (!tbl) return null;
    st.divTable = tbl;
    st.divTableKey = key;
    return tbl;
  }
