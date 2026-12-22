  // --- Trading History Review (Fidelity CSV import, sanitization, round-trip matching & chart jump/popup) ---
  const thImportBtn = document.getElementById("th-import-btn");
  const thFileIn = document.getElementById("th-file-in");
  const thClearBtn = document.getElementById("th-clear-btn");
  const thSanBar = document.getElementById("th-san-bar");
  const thSummaryEl = document.getElementById("th-summary");
  const thSumPnl = document.getElementById("th-sum-pnl");
  const thSumWr = document.getElementById("th-sum-wr");
  const thSumCnt = document.getElementById("th-sum-cnt");
  const thSumPf = document.getElementById("th-sum-pf");
  const thFiltersEl = document.getElementById("th-filters");
  const thSymSel = document.getElementById("th-sym-sel");
  const thResSel = document.getElementById("th-res-sel");
  const thSortSel = document.getElementById("th-sort-sel");
  const thSubEl = document.getElementById("th-sub");
  const thCountEl = document.getElementById("th-count");
  const thFilterClr = document.getElementById("th-filter-clr");
  const thListEl = document.getElementById("th-list");

  const thPopEl = document.getElementById("th-pop");
  const thPopSym = document.getElementById("th-pop-sym");
  const thPopBadge = document.getElementById("th-pop-badge");
  const thPopDesc = document.getElementById("th-pop-desc");
  const thPopProxyRow = document.getElementById("th-pop-proxy-row");
  const thPopProxyLbl = document.getElementById("th-pop-proxy-lbl");
  const thPopProxyBtn = document.getElementById("th-pop-proxy-btn");
  const thPopPrev = document.getElementById("th-pop-prev");
  const thPopNext = document.getElementById("th-pop-next");
  const thPopClose = document.getElementById("th-pop-close");
  const thPopOpenPx = document.getElementById("th-pop-open-px");
  const thPopOpenDt = document.getElementById("th-pop-open-dt");
  const thPopCloseK = document.getElementById("th-pop-close-k");
  const thPopClosePx = document.getElementById("th-pop-close-px");
  const thPopCloseDt = document.getElementById("th-pop-close-dt");
  const thPopPnlK = document.getElementById("th-pop-pnl-k");
  const thPopPnl = document.getElementById("th-pop-pnl");
  const thPopPnlPct = document.getElementById("th-pop-pnl-pct");
  const thPopMeta = document.getElementById("th-pop-meta");
  const thPopLegs = document.getElementById("th-pop-legs");

  let tradeHistoryState = { trades: [], meta: null };
  let thFilterSym = "";
  let thFilterRes = "";
  let thSortMode = "newest";
  let thDisplayedTrades = [];
  let thViewRawEtf = false;

  // Map leveraged & inverse (bull/bear) ETFs to their original underlying ticker symbol
  // [underlyingId, shortLabel, multTag, isInverse]
  const TH_LEVERAGED_ETF_MAP = {
    // Crypto leveraged / inverse ETFs
    BITU: ["BTC-USD", "BTC/USD", "2\u00d7 Long", false],
    BITX: ["BTC-USD", "BTC/USD", "2\u00d7 Long", false],
    SBIT: ["BTC-USD", "BTC/USD", "2\u00d7 Short", true],
    BITI: ["BTC-USD", "BTC/USD", "1\u00d7 Short", true],
    ETHT: ["ETH-USD", "ETH/USD", "2\u00d7 Long", false],
    ETHU: ["ETH-USD", "ETH/USD", "2\u00d7 Long", false],
    ETHD: ["ETH-USD", "ETH/USD", "2\u00d7 Short", true],
    SETH: ["ETH-USD", "ETH/USD", "1\u00d7 Short", true],
    XXRP: ["XRP-USD", "XRP/USD", "2\u00d7 Long", false],
    UXRP: ["XRP-USD", "XRP/USD", "2\u00d7 Long", false],
    SOLT: ["SOL-USD", "SOL/USD", "2\u00d7 Long", false],
    SOLZ: ["SOL-USD", "SOL/USD", "2\u00d7 Short", true],
    // Equity Index leveraged / inverse ETFs
    SPXL: [".SPX", "SPX", "3\u00d7 Long", false],
    UPRO: [".SPX", "SPX", "3\u00d7 Long", false],
    SSO:  [".SPX", "SPX", "2\u00d7 Long", false],
    SPXS: [".SPX", "SPX", "3\u00d7 Short", true],
    SPXU: [".SPX", "SPX", "3\u00d7 Short", true],
    SDS:  [".SPX", "SPX", "2\u00d7 Short", true],
    SPDN: [".SPX", "SPX", "1\u00d7 Short", true],
    SH:   [".SPX", "SPX", "1\u00d7 Short", true],
    TQQQ: ["QQQ", "QQQ", "3\u00d7 Long", false],
    QLD:  ["QQQ", "QQQ", "2\u00d7 Long", false],
    SQQQ: ["QQQ", "QQQ", "3\u00d7 Short", true],
    QID:  ["QQQ", "QQQ", "2\u00d7 Short", true],
    PSQ:  ["QQQ", "QQQ", "1\u00d7 Short", true],
    TNA:  ["IWM", "IWM", "3\u00d7 Long", false],
    URTY: ["IWM", "IWM", "3\u00d7 Long", false],
    UWM:  ["IWM", "IWM", "2\u00d7 Long", false],
    TZA:  ["IWM", "IWM", "3\u00d7 Short", true],
    SRTY: ["IWM", "IWM", "3\u00d7 Short", true],
    TWM:  ["IWM", "IWM", "2\u00d7 Short", true],
    RWM:  ["IWM", "IWM", "1\u00d7 Short", true],
    UDOW: [".DJI", "DJI", "3\u00d7 Long", false],
    DDM:  [".DJI", "DJI", "2\u00d7 Long", false],
    SDOW: [".DJI", "DJI", "3\u00d7 Short", true],
    DXD:  [".DJI", "DJI", "2\u00d7 Short", true],
    DOG:  [".DJI", "DJI", "1\u00d7 Short", true],
    YINN: ["FXI", "FXI", "3\u00d7 Long", false],
    YANG: ["FXI", "FXI", "3\u00d7 Short", true],
    XPP:  ["FXI", "FXI", "2\u00d7 Long", false],
    FXP:  ["FXI", "FXI", "2\u00d7 Short", true],
    // Sector / Bond / Volatility leveraged / inverse ETFs
    SOXL: ["SOXX", "SOXX", "3\u00d7 Long", false],
    SOXS: ["SOXX", "SOXX", "3\u00d7 Short", true],
    USD:  ["SOXX", "SOXX", "2\u00d7 Long", false],
    LABU: ["XBI", "XBI", "3\u00d7 Long", false],
    LABD: ["XBI", "XBI", "3\u00d7 Short", true],
    FAS:  ["XLF", "XLF", "3\u00d7 Long", false],
    FAZ:  ["XLF", "XLF", "3\u00d7 Short", true],
    ERX:  ["XLE", "XLE", "2\u00d7 Long", false],
    ERY:  ["XLE", "XLE", "2\u00d7 Short", true],
    TMF:  ["TLT", "TLT", "3\u00d7 Long", false],
    TMV:  ["TLT", "TLT", "3\u00d7 Short", true],
    UBT:  ["TLT", "TLT", "2\u00d7 Long", false],
    TBT:  ["TLT", "TLT", "2\u00d7 Short", true],
    NUGT: ["GDX", "GDX", "2\u00d7 Long", false],
    DUST: ["GDX", "GDX", "2\u00d7 Short", true],
    JNUG: ["GDXJ", "GDXJ", "2\u00d7 Long", false],
    JDST: ["GDXJ", "GDXJ", "2\u00d7 Short", true],
    UVXY: [".VIX", "VIX", "1.5\u00d7 Long", false],
    UVIX: [".VIX", "VIX", "2\u00d7 Long", false],
    SVXY: [".VIX", "VIX", "0.5\u00d7 Short", true],
    SVIX: [".VIX", "VIX", "1\u00d7 Short", true],
    // Commodity leveraged / inverse ETFs
    UCO:  ["@CL.1", "CL1!", "2\u00d7 Long", false],
    SCO:  ["@CL.1", "CL1!", "2\u00d7 Short", true],
    BOIL: ["@NG.1", "NG1!", "2\u00d7 Long", false],
    KOLD: ["@NG.1", "NG1!", "2\u00d7 Short", true],
    UGL:  ["@GC.1", "GC1!", "2\u00d7 Long", false],
    GLL:  ["@GC.1", "GC1!", "2\u00d7 Short", true],
    AGQ:  ["@SI.1", "SI1!", "2\u00d7 Long", false],
    ZSL:  ["@SI.1", "SI1!", "2\u00d7 Short", true],
    // Single-stock leveraged / inverse ETFs
    NVDL: ["NVDA", "NVDA", "2\u00d7 Long", false],
    NVDX: ["NVDA", "NVDA", "2\u00d7 Long", false],
    NVDU: ["NVDA", "NVDA", "2\u00d7 Long", false],
    NVD:  ["NVDA", "NVDA", "2\u00d7 Short", true],
    NVDS: ["NVDA", "NVDA", "1.5\u00d7 Short", true],
    NVDQ: ["NVDA", "NVDA", "2\u00d7 Short", true],
    NVDD: ["NVDA", "NVDA", "1\u00d7 Short", true],
    TSLL: ["TSLA", "TSLA", "2\u00d7 Long", false],
    TSLT: ["TSLA", "TSLA", "2\u00d7 Long", false],
    TSLR: ["TSLA", "TSLA", "2\u00d7 Long", false],
    TSLZ: ["TSLA", "TSLA", "2\u00d7 Short", true],
    TSLQ: ["TSLA", "TSLA", "2\u00d7 Short", true],
    TSDD: ["TSLA", "TSLA", "2\u00d7 Short", true],
    TSLS: ["TSLA", "TSLA", "1\u00d7 Short", true],
    METU: ["META", "META", "2\u00d7 Long", false],
    FBL:  ["META", "META", "2\u00d7 Long", false],
    METD: ["META", "META", "1\u00d7 Short", true],
    CONL: ["COIN", "COIN", "2\u00d7 Long", false],
    CONI: ["COIN", "COIN", "2\u00d7 Short", true],
    MSTU: ["MSTR", "MSTR", "2\u00d7 Long", false],
    MSTX: ["MSTR", "MSTR", "2\u00d7 Long", false],
    MSTZ: ["MSTR", "MSTR", "2\u00d7 Short", true],
    SMST: ["MSTR", "MSTR", "2\u00d7 Short", true],
    AAPU: ["AAPL", "AAPL", "2\u00d7 Long", false],
    AAPD: ["AAPL", "AAPL", "1\u00d7 Short", true],
    AMZU: ["AMZN", "AMZN", "2\u00d7 Long", false],
    AMZD: ["AMZN", "AMZN", "1\u00d7 Short", true],
    GGLL: ["GOOGL", "GOOGL", "2\u00d7 Long", false],
    GGLS: ["GOOGL", "GOOGL", "1\u00d7 Short", true],
    MSFU: ["MSFT", "MSFT", "2\u00d7 Long", false],
    MSFD: ["MSFT", "MSFT", "1\u00d7 Short", true],
    AMDL: ["AMD", "AMD", "2\u00d7 Long", false],
    AMDS: ["AMD", "AMD", "1\u00d7 Short", true],
    PLTU: ["PLTR", "PLTR", "2\u00d7 Long", false],
    PTIR: ["PLTR", "PLTR", "2\u00d7 Long", false],
    PLTD: ["PLTR", "PLTR", "1\u00d7 Short", true],
    PLTZ: ["PLTR", "PLTR", "2\u00d7 Short", true],
    NFXL: ["NFLX", "NFLX", "2\u00d7 Long", false],
    NFXS: ["NFLX", "NFLX", "1\u00d7 Short", true],
    AVL:  ["AVGO", "AVGO", "2\u00d7 Long", false],
    AVS:  ["AVGO", "AVGO", "1\u00d7 Short", true],
  };

  function resolveTradeUnderlying(trade) {
    if (!trade || !trade.sym) return null;
    const sym = String(trade.sym).toUpperCase();
    const mapped = TH_LEVERAGED_ETF_MAP[sym];
    if (mapped) {
      return { symId: mapped[0], label: mapped[1], mult: mapped[2], isInverse: mapped[3] };
    }
    // Generic fallback from description for any other 2x/3x bull/bear single-stock or crypto ETF
    const desc = String(trade.desc || "").toUpperCase();
    const levM = /\b(1\.5|2|3)\s*X\b|\b(ULTRASHORT|ULTRAPRO|ULTRA|BEAR|BULL|INVERSE)\b/.exec(desc);
    if (!levM) return null;
    const isInverse = /\b(SHORT|ULTRASHORT|BEAR|INVERSE)\b/.test(desc);
    const multNum = levM[1] || (desc.includes("ULTRAPRO") ? "3" : (desc.includes("ULTRA") ? "2" : ""));
    const mult = `${multNum ? multNum + "\u00d7 " : ""}${isInverse ? "Short" : "Long"}`;
    if (/\bBITCOIN\b|\bBTC\b/.test(desc)) return { symId: "BTC-USD", label: "BTC/USD", mult, isInverse };
    if (/\bETHER(?:EUM)?\b|\bETH\b/.test(desc)) return { symId: "ETH-USD", label: "ETH/USD", mult, isInverse };
    if (/\bSOLANA\b|\bSOL\b/.test(desc)) return { symId: "SOL-USD", label: "SOL/USD", mult, isInverse };
    if (/\bXRP\b/.test(desc)) return { symId: "XRP-USD", label: "XRP/USD", mult, isInverse };
    // Try single-stock ticker embedded in description (e.g. "2X LONG BABA DAILY ETF")
    const mTik = /\b(?:LONG|SHORT|BULL|BEAR|INVERSE)\s+([A-Z]{2,5})\b/.exec(desc);
    if (mTik && mTik[1] !== sym) {
      ensureStocksParsed();
      const cand = mTik[1];
      if (!TH_DESC_STOP.has(cand) && allUsStocks.some((s) => s.id === cand || s.label === cand)) {
        return { symId: cand, label: cand, mult, isInverse };
      }
    }
    return null;
  }

  function resolveTradeChartTarget(trade, useUnderlying = !thViewRawEtf) {
    ensureStocksParsed();
    const und = resolveTradeUnderlying(trade);
    if (und && useUnderlying) {
      const resolved = resolveInitialSymbol(und.symId);
      return {
        symId: resolved ? resolved.id : und.symId,
        label: resolved ? resolved.label : und.label,
        isProxy: true,
        underlying: und,
      };
    }
    const resolved = resolveInitialSymbol(trade.sym);
    return {
      symId: resolved ? resolved.id : trade.sym,
      label: resolved ? resolved.label : trade.sym,
      isProxy: false,
      underlying: und,
    };
  }

  const TH_MONEY_MARKET_SYMS = new Set(["SPAXX", "FDRXX", "FCASH", "FZFXX", "FTEXX", "FDLXX", "SPRXX", "FMPXX", "CORE"]);
  const TH_OPTION_SYM_RE = /^(?:-[A-Z]{1,6}\d{6}[CP]\d+(?:\.\d+)?|[A-Z]{1,6}\d{6}[CP]\d{5,8})$/;
  const TH_QTY_EPS = 1e-6;
  const TH_DESC_STOP = new Set(["THE", "TRUST", "TR", "SHARES", "SHARE", "FUND", "FUNDS", "FDS", "DAILY", "USD", "NEW", "INC", "CORP", "CLASS", "COMMON", "STOCK", "SHS", "CUSIP", "SERIES", "INTO", "FOR", "OF", "A", "B", "ETF", "ETN"]);

  function parseCsvRfc4180(text) {
    const clean = String(text || "").replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\r" || ch === "\n") {
          if (ch === "\r" && clean[i + 1] === "\n") i++;
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function parseTradeDateIso(raw) {
    const s = String(raw || "").trim();
    if (!s || s.length > 24) return "";
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return `${m[1]}-${pad2(Number(m[2]))}-${pad2(Number(m[3]))}`;
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(s);
    if (m) {
      let yr = Number(m[3]);
      if (yr < 100) yr += yr >= 70 ? 1900 : 2000;
      const mo = Number(m[1]), dy = Number(m[2]);
      if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) return `${yr}-${pad2(mo)}-${pad2(dy)}`;
    }
    return "";
  }

  function parseTradeNum(raw) {
    const s = String(raw || "").trim();
    if (!s || s === "--" || s === "N/A") return NaN;
    const neg = s.startsWith("(") && s.endsWith(")");
    const stripped = s.replace(/[$,()\s]/g, "");
    const v = Number(stripped);
    return Number.isFinite(v) ? (neg ? -Math.abs(v) : v) : NaN;
  }

  function extractSplitHint(desc) {
    const d = String(desc || "").toUpperCase();
    let m = /(\d+)\s+FOR\s+(\d+)\s+(?:R\/S|REVERSE)/.exec(d);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      if (a > 0 && b > 0) return b / a; // e.g., 1 FOR 10 R/S -> chart price is 10x pre-split
    }
    m = /(\d+)\s+FOR\s+(\d+)\s+SPLIT/.exec(d);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      if (a > 0 && b > 0) return b / a;
    }
    return 1;
  }

  function thTokenizeName(str) {
    return String(str || "")
      .toUpperCase()
      .replace(/CUSIP\s*#?\s*[A-Z0-9]+/g, " ")
      .replace(/[^A-Z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0 && !TH_DESC_STOP.has(t));
  }

  function resolveBlankFidelitySymbol(desc, action) {
    ensureStocksParsed();
    const act = String(action || "").toUpperCase();
    const parenMatches = act.match(/\(([A-Z]{1,5}(?:\.[A-Z])?)\)/g);
    if (parenMatches) {
      for (const pm of parenMatches) {
        const cand = pm.slice(1, -1);
        if (cand !== "CASH" && cand !== "MARG" && cand !== "SHORT" && !/^\d/.test(cand)) {
          const hit = allUsStocks.find((s) => s.id === cand || s.label === cand);
          if (hit) return { sym: hit.label, desc: hit.desc || desc, resolved: true };
        }
      }
    }
    const rawDesc = String(desc || "");
    const intoIdx = rawDesc.toUpperCase().indexOf(" INTO ");
    const targetName = intoIdx >= 0 ? rawDesc.slice(intoIdx + 6) : rawDesc;
    const qToks = thTokenizeName(targetName);
    if (!qToks.length) return { sym: "", desc: rawDesc, resolved: false };
    const qSet = new Set(qToks);
    let best = null;
    let bestScore = 0;
    for (let i = 0; i < allUsStocks.length; i++) {
      const s = allUsStocks[i];
      if (!s || !s.desc) continue;
      const cToks = thTokenizeName(s.desc);
      if (!cToks.length) continue;
      let shared = 0;
      for (let j = 0; j < cToks.length; j++) {
        if (qSet.has(cToks[j])) shared++;
      }
      if (shared < 2) continue;
      const union = qSet.size + new Set(cToks).size - shared;
      const recall = shared / qSet.size;
      const jaccard = shared / Math.max(1, union);
      const score = recall * 0.65 + jaccard * 0.35;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    if (best && bestScore >= 0.62) {
      return { sym: best.label, desc: best.desc || rawDesc, resolved: true };
    }
    return { sym: "", desc: rawDesc, resolved: false };
  }

  function cleanTradeDesc(sym, rawDesc) {
    ensureStocksParsed();
    const known = allUsStocks.find((s) => s.label === sym || s.id === sym);
    if (known && known.desc) return known.desc;
    const d = String(rawDesc || "").trim();
    const intoIdx = d.toUpperCase().indexOf(" INTO ");
    if (intoIdx >= 0) return d.slice(intoIdx + 6).replace(/\s*CUSIP\s*#?\s*[A-Z0-9]+/gi, "").trim();
    return d;
  }

  function parseAndSanitizeTradingHistoryCsv(text, filename = "") {
    const table = parseCsvRfc4180(text);
    let hdrIdx = -1;
    for (let i = 0; i < Math.min(table.length, 40); i++) {
      const lower = table[i].map((c) => String(c || "").trim().toLowerCase());
      const hasDate = lower.some((c) => c === "run date" || c === "trade date" || c === "date");
      const hasSymOrAct = lower.some((c) => c === "action" || c === "symbol" || c === "ticker");
      if (hasDate && hasSymOrAct) { hdrIdx = i; break; }
    }
    if (hdrIdx < 0) {
      throw new Error("Could not find a trading history header row (expected Run Date / Action / Symbol columns).");
    }
    const hdr = table[hdrIdx].map((c) => String(c || "").trim().toLowerCase());
    const colIdx = (...names) => {
      for (const nm of names) {
        const idx = hdr.findIndex((h) => h === nm || h.startsWith(nm + " "));
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const iDate = colIdx("run date", "trade date", "date");
    const iAct = colIdx("action", "side", "type");
    const iSym = colIdx("symbol", "ticker");
    const iDesc = colIdx("description", "security description", "name");
    const iPx = colIdx("price ($)", "price", "exec price");
    const iQty = colIdx("quantity", "qty", "shares");
    const iComm = colIdx("commission ($)", "commission");
    const iFee = colIdx("fees ($)", "fees", "fee");
    const iAmt = colIdx("amount ($)", "amount", "net amount");

    let rawDataRows = 0;
    let skippedNonTrade = 0;
    let cusipResolvedCount = 0;
    let tradeFillCount = 0;
    const cusipMap = new Map();
    const bySymDate = new Map(); // sym -> Map<isoDate, { buys: [], sells: [], desc, splitHint, cusipResolved }>

    for (let r = hdrIdx + 1; r < table.length; r++) {
      const cols = table[r];
      if (!cols || cols.length < 3) continue;
      const iso = parseTradeDateIso(cols[iDate]);
      if (!iso) continue; // skips blank rows & Fidelity footer disclaimers
      rawDataRows++;

      const actRaw = iAct >= 0 ? String(cols[iAct] || "").trim() : "";
      const actUp = actRaw.toUpperCase();
      let symRaw = iSym >= 0 ? String(cols[iSym] || "").trim().toUpperCase().replace(/^\$/, "") : "";
      const descRaw = iDesc >= 0 ? String(cols[iDesc] || "").trim() : "";
      const qtyRaw = iQty >= 0 ? parseTradeNum(cols[iQty]) : NaN;
      const pxRaw = iPx >= 0 ? parseTradeNum(cols[iPx]) : NaN;
      const comm = iComm >= 0 ? (parseTradeNum(cols[iComm]) || 0) : 0;
      const fee = iFee >= 0 ? (parseTradeNum(cols[iFee]) || 0) : 0;
      const amtRaw = iAmt >= 0 ? parseTradeNum(cols[iAmt]) : NaN;

      // Determine BUY / SELL and short-sale / cover-short intent; skip dividends, cash transfers, interest, money-market sweeps
      let side = "";
      let isShort = false;
      let isCover = false;
      if (actUp.startsWith("YOU BOUGHT") || actUp === "BUY" || actUp === "BOUGHT" || actUp.startsWith("BUY ") || actUp.startsWith("COVER")) {
        side = "BUY";
        isCover = actUp.includes("TO COVER") || actUp.includes("COVER SHORT") || actUp.startsWith("COVER");
      } else if (actUp.startsWith("YOU SOLD") || actUp === "SELL" || actUp === "SOLD" || actUp.startsWith("SELL ") || actUp.startsWith("SHORT ")) {
        side = "SELL";
        isShort = actUp.includes("SOLD SHORT") || actUp.includes("SELL SHORT") || actUp.startsWith("SHORT ");
      } else {
        skippedNonTrade++;
        continue;
      }

      if (!Number.isFinite(qtyRaw) || Math.abs(qtyRaw) < 1e-8) {
        skippedNonTrade++;
        continue;
      }
      if (symRaw && (TH_MONEY_MARKET_SYMS.has(symRaw) || TH_OPTION_SYM_RE.test(symRaw))) {
        skippedNonTrade++;
        continue;
      }

      let cusipResolved = false;
      const splitHint = extractSplitHint(descRaw);
      if (!symRaw) {
        const cacheKey = `${descRaw}|${actRaw.slice(0, 60)}`;
        let res = cusipMap.get(cacheKey);
        if (!res) {
          res = resolveBlankFidelitySymbol(descRaw, actRaw);
          cusipMap.set(cacheKey, res);
        }
        if (res.sym) {
          symRaw = res.sym;
          cusipResolved = true;
          cusipResolvedCount++;
        } else {
          skippedNonTrade++;
          continue;
        }
      }
      if (TH_MONEY_MARKET_SYMS.has(symRaw) || TH_OPTION_SYM_RE.test(symRaw)) {
        skippedNonTrade++;
        continue;
      }

      const absQty = Math.abs(qtyRaw);
      const px = Number.isFinite(pxRaw) && pxRaw > 0
        ? pxRaw
        : (Number.isFinite(amtRaw) && absQty > 0 ? Math.abs(amtRaw) / absQty : 0);
      if (!(px > 0)) { skippedNonTrade++; continue; }
      const totalFees = Math.abs(comm) + Math.abs(fee);
      const cashAbs = Number.isFinite(amtRaw) && Math.abs(amtRaw) > 0
        ? Math.abs(amtRaw)
        : (side === "BUY" ? absQty * px + totalFees : Math.max(0, absQty * px - totalFees));

      tradeFillCount++;
      let symMap = bySymDate.get(symRaw);
      if (!symMap) { symMap = new Map(); bySymDate.set(symRaw, symMap); }
      let dayBucket = symMap.get(iso);
      if (!dayBucket) {
        dayBucket = { iso, buys: [], sells: [], desc: cleanTradeDesc(symRaw, descRaw), splitHint: 1, cusipResolved: false };
        symMap.set(iso, dayBucket);
      }
      if (splitHint !== 1) dayBucket.splitHint = splitHint;
      if (cusipResolved) dayBucket.cusipResolved = true;
      const fillObj = { qty: absQty, px, cash: cashAbs, fees: totalFees, isShort, isCover };
      if (side === "BUY") dayBucket.buys.push(fillObj);
      else dayBucket.sells.push(fillObj);
    }

    const collapseFills = (fills, dateIso, side) => {
      let qty = 0, cash = 0, fees = 0, notional = 0, isShort = false, isCover = false;
      for (const f of fills) {
        qty += f.qty; cash += f.cash; fees += f.fees; notional += f.qty * f.px;
        if (f.isShort) isShort = true;
        if (f.isCover) isCover = true;
      }
      return { date: dateIso, side, qty, price: qty > 0 ? notional / qty : 0, cash, fees, rawCount: fills.length, isShort, isCover };
    };

    const trades = [];
    let consolidatedLegs = 0;
    let seq = 0;

    for (const [sym, dateMap] of bySymDate.entries()) {
      const dates = Array.from(dateMap.keys()).sort();
      let cur = null; // active open position lifecycle (dir: 1 = LONG, -1 = SHORT, FIFO lots)

      const startLifecycle = (dir, db, iso) => ({
        dir,
        desc: db.desc,
        openDate: iso,
        closeDate: "",
        pos: 0,
        lots: [], // FIFO [{ qty, cashPerUnit }]
        entryQty: 0,
        entryCost: 0,     // LONG: cash spent; SHORT: cash received
        entryNotional: 0,
        exitQty: 0,
        exitProceeds: 0,  // LONG: cash received; SHORT: cash spent to cover
        exitNotional: 0,
        realizedPnl: 0,
        fees: 0,
        rawFills: 0,
        splitHint: db.splitHint,
        cusipResolved: db.cusipResolved,
        legs: [],
      });

      const consumeFifoLots = (lots, matchQty) => {
        let rem = matchQty;
        let basis = 0;
        while (rem > TH_QTY_EPS && lots.length > 0) {
          const lot = lots[0];
          const take = Math.min(lot.qty, rem);
          basis += take * lot.cashPerUnit;
          lot.qty = roundTo6(lot.qty - take);
          rem = roundTo6(rem - take);
          if (lot.qty <= TH_QTY_EPS) lots.shift();
        }
        return basis;
      };

      const pushOrphan = (db, iso, legSide, qty, price, cash, fees, rawCount, tradeSide) => {
        trades.push({
          id: `th_${++seq}`,
          sym,
          desc: db.desc,
          side: tradeSide,
          status: "orphan",
          openDate: "",
          closeDate: iso,
          holdDays: 0,
          qty,
          remainingQty: 0,
          openPrice: null,
          closePrice: price,
          cost: tradeSide === "SHORT" ? cash : 0,
          remainingCost: 0,
          proceeds: tradeSide === "LONG" ? cash : 0,
          fees,
          pnl: null,
          pnlPct: null,
          rawFills: rawCount,
          splitHint: db.splitHint,
          cusipResolved: db.cusipResolved,
          legs: [{ date: iso, side: legSide, qty, price, cash }],
        });
      };

      const finalizeTrade = (status) => {
        if (!cur) return;
        const isShortTrade = cur.dir === -1;
        const openPx = cur.entryQty > 0 ? cur.entryNotional / cur.entryQty : 0;
        const closePx = cur.exitQty > 0 ? cur.exitNotional / cur.exitQty : NaN;
        const pnl = status === "closed"
          ? (isShortTrade ? (cur.entryCost - cur.exitProceeds) : (cur.exitProceeds - cur.entryCost))
          : NaN;
        const pnlPct = status === "closed" && cur.entryCost > 0 ? (pnl / cur.entryCost) * 100 : NaN;
        const holdDays = status === "closed" && cur.openDate && cur.closeDate
          ? Math.max(0, Math.round((tsFromDateIso(cur.closeDate) - tsFromDateIso(cur.openDate)) / DAY_SEC))
          : 0;
        let remBasis = 0;
        for (const lt of cur.lots) remBasis += lt.qty * lt.cashPerUnit;
        trades.push({
          id: `th_${++seq}`,
          sym,
          desc: cur.desc,
          side: isShortTrade ? "SHORT" : "LONG",
          status, // "closed" | "open" | "orphan"
          openDate: cur.openDate,
          closeDate: cur.closeDate || "",
          holdDays,
          qty: status === "orphan" ? cur.exitQty : cur.entryQty,
          remainingQty: status === "open" ? roundTo6(cur.pos) : 0,
          openPrice: openPx,
          closePrice: Number.isFinite(closePx) ? closePx : null,
          cost: isShortTrade ? cur.exitProceeds : cur.entryCost,
          remainingCost: status === "open" ? remBasis : 0,
          proceeds: isShortTrade ? cur.entryCost : cur.exitProceeds,
          realizedPnl: cur.exitQty > 0 ? cur.realizedPnl : 0,
          fees: cur.fees,
          pnl: Number.isFinite(pnl) ? pnl : null,
          pnlPct: Number.isFinite(pnlPct) ? pnlPct : null,
          rawFills: cur.rawFills,
          splitHint: cur.splitHint,
          cusipResolved: cur.cusipResolved,
          legs: cur.legs,
        });
        cur = null;
      };

      const addEntry = (db, iso, dir, legSide, qty, price, cash, fees, rawCount) => {
        if (!cur) cur = startLifecycle(dir, db, iso);
        cur.pos = roundTo6(cur.pos + qty);
        cur.lots.push({ qty, cashPerUnit: qty > 0 ? cash / qty : price });
        cur.entryQty = roundTo6(cur.entryQty + qty);
        cur.entryCost += cash;
        cur.entryNotional += qty * price;
        cur.fees += fees;
        cur.rawFills += rawCount;
        if (db.splitHint !== 1) cur.splitHint = db.splitHint;
        if (db.cusipResolved) cur.cusipResolved = true;
        cur.legs.push({ date: iso, side: legSide, qty, price, cash });
      };

      for (const iso of dates) {
        const db = dateMap.get(iso);
        const buyLeg = db.buys.length ? collapseFills(db.buys, iso, "BUY") : null;
        const sellLeg = db.sells.length ? collapseFills(db.sells, iso, "SELL") : null;
        if (buyLeg) consolidatedLegs++;
        if (sellLeg) consolidatedLegs++;

        const curPos = cur ? cur.pos : 0;
        const curDir = cur ? cur.dir : 0;
        let ordered;
        if (buyLeg && sellLeg) {
          if (curDir === -1) {
            if (curPos > TH_QTY_EPS && Math.abs((curPos + sellLeg.qty) - buyLeg.qty) < 0.015) ordered = [sellLeg, buyLeg];
            else if (curPos > TH_QTY_EPS && curPos >= buyLeg.qty - 0.015) ordered = [buyLeg, sellLeg];
            else ordered = [sellLeg, buyLeg];
          } else if (curDir === 1) {
            if (curPos > TH_QTY_EPS && Math.abs((curPos + buyLeg.qty) - sellLeg.qty) < 0.015) ordered = [buyLeg, sellLeg];
            else if (curPos > TH_QTY_EPS && curPos >= sellLeg.qty - 0.015) ordered = [sellLeg, buyLeg];
            else ordered = [buyLeg, sellLeg];
          } else {
            ordered = (sellLeg.isShort && !buyLeg.isShort) ? [sellLeg, buyLeg] : [buyLeg, sellLeg];
          }
        } else if (buyLeg) {
          ordered = [buyLeg];
        } else if (sellLeg) {
          ordered = [sellLeg];
        } else {
          ordered = [];
        }

        for (const leg of ordered) {
          if (leg.side === "BUY") {
            if (cur && cur.dir === -1 && cur.pos > TH_QTY_EPS) {
              // Covering an active SHORT position
              const matchedQty = Math.min(cur.pos, leg.qty);
              const frac = leg.qty > 0 ? matchedQty / leg.qty : 1;
              const matchCash = leg.cash * frac;
              const matchBasis = consumeFifoLots(cur.lots, matchedQty);
              cur.pos = Math.max(0, roundTo6(cur.pos - matchedQty));
              cur.exitQty = roundTo6(cur.exitQty + matchedQty);
              cur.exitProceeds += matchCash;
              cur.exitNotional += matchedQty * leg.price;
              cur.realizedPnl += matchBasis - matchCash;
              cur.fees += leg.fees * frac;
              cur.rawFills += leg.rawCount;
              cur.closeDate = iso;
              if (db.splitHint !== 1) cur.splitHint = db.splitHint;
              if (db.cusipResolved) cur.cusipResolved = true;
              cur.legs.push({ date: iso, side: "BUY", qty: matchedQty, price: leg.price, cash: matchCash });
              if (cur.pos <= TH_QTY_EPS) finalizeTrade("closed");
              const excessQty = roundTo6(leg.qty - matchedQty);
              if (excessQty > TH_QTY_EPS) {
                const exFrac = excessQty / leg.qty;
                if (leg.isCover) pushOrphan(db, iso, "BUY", excessQty, leg.price, leg.cash * exFrac, leg.fees * exFrac, leg.rawCount, "SHORT");
                else addEntry(db, iso, 1, "BUY", excessQty, leg.price, leg.cash * exFrac, leg.fees * exFrac, leg.rawCount);
              }
            } else if (!cur && leg.isCover) {
              pushOrphan(db, iso, "BUY", leg.qty, leg.price, leg.cash, leg.fees, leg.rawCount, "SHORT");
            } else {
              addEntry(db, iso, 1, "BUY", leg.qty, leg.price, leg.cash, leg.fees, leg.rawCount);
            }
          } else {
            // SELL leg
            if (cur && cur.dir === 1 && cur.pos > TH_QTY_EPS) {
              // Reducing / closing an active LONG position
              const matchedQty = Math.min(cur.pos, leg.qty);
              const frac = leg.qty > 0 ? matchedQty / leg.qty : 1;
              const matchCash = leg.cash * frac;
              const matchBasis = consumeFifoLots(cur.lots, matchedQty);
              cur.pos = Math.max(0, roundTo6(cur.pos - matchedQty));
              cur.exitQty = roundTo6(cur.exitQty + matchedQty);
              cur.exitProceeds += matchCash;
              cur.exitNotional += matchedQty * leg.price;
              cur.realizedPnl += matchCash - matchBasis;
              cur.fees += leg.fees * frac;
              cur.rawFills += leg.rawCount;
              cur.closeDate = iso;
              if (db.splitHint !== 1) cur.splitHint = db.splitHint;
              if (db.cusipResolved) cur.cusipResolved = true;
              cur.legs.push({ date: iso, side: "SELL", qty: matchedQty, price: leg.price, cash: matchCash });
              if (cur.pos <= TH_QTY_EPS) finalizeTrade("closed");
              const excessQty = roundTo6(leg.qty - matchedQty);
              if (excessQty > TH_QTY_EPS) {
                const exFrac = excessQty / leg.qty;
                if (leg.isShort) addEntry(db, iso, -1, "SELL", excessQty, leg.price, leg.cash * exFrac, leg.fees * exFrac, leg.rawCount);
                else pushOrphan(db, iso, "SELL", excessQty, leg.price, leg.cash * exFrac, leg.fees * exFrac, leg.rawCount, "LONG");
              }
            } else if (leg.isShort || (cur && cur.dir === -1)) {
              addEntry(db, iso, -1, "SELL", leg.qty, leg.price, leg.cash, leg.fees, leg.rawCount);
            } else {
              pushOrphan(db, iso, "SELL", leg.qty, leg.price, leg.cash, leg.fees, leg.rawCount, "LONG");
            }
          }
        }
      }
      if (cur && cur.pos > TH_QTY_EPS) finalizeTrade("open");
    }

    trades.sort((a, b) => {
      const da = a.closeDate || a.openDate || "";
      const db = b.closeDate || b.openDate || "";
      return da > db ? -1 : da < db ? 1 : (a.sym < b.sym ? -1 : 1);
    });

    const closedCnt = trades.filter((t) => t.status === "closed").length;
    const openCnt = trades.filter((t) => t.status === "open").length;
    const orphanCnt = trades.filter((t) => t.status === "orphan").length;
    const mergedFills = Math.max(0, tradeFillCount - consolidatedLegs);
    return {
      trades,
      meta: {
        filename: String(filename || "Trading History.csv").slice(0, 80),
        importedAt: new Date().toISOString().slice(0, 10),
        rawRows: rawDataRows,
        tradeFills: tradeFillCount,
        mergedFills,
        skippedNonTrade,
        cusipResolved: cusipResolvedCount,
        closedCnt,
        openCnt,
        orphanCnt,
      },
    };
  }

  function roundTo6(x) {
    return Math.round(x * 1e6) / 1e6;
  }

  function thFmtUsd(v, signed = false) {
    if (!Number.isFinite(v)) return "\u2014";
    const abs = Math.abs(v);
    const body = `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (!signed) return v < 0 ? `-${body}` : body;
    return v > 0 ? `+${body}` : v < 0 ? `-${body}` : body;
  }

  function thFmtPx(v) {
    if (!Number.isFinite(v)) return "\u2014";
    const dec = v >= 1000 ? 2 : v >= 1 ? 2 : 4;
    return `$${v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
  }

  function thFmtQty(v) {
    if (!Number.isFinite(v)) return "\u2014";
    if (Math.abs(v - Math.round(v)) < 0.0005) return Math.round(v).toLocaleString("en-US");
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  }

  function thFmtPct(v) {
    if (!Number.isFinite(v)) return "\u2014";
    return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
  }

  function loadTradeHistoryFromStorage() {
    const saved = lsGet("tv.tradeHistory", null);
    if (saved && typeof saved === "object" && Array.isArray(saved.trades)) {
      tradeHistoryState = { trades: saved.trades, meta: saved.meta || null };
    } else {
      tradeHistoryState = { trades: [], meta: null };
    }
    updateTradeTabCount();
  }

  function saveTradeHistoryToStorage() {
    lsSet("tv.tradeHistory", tradeHistoryState);
    updateTradeTabCount();
  }

  function updateTradeTabCount() {
    if (!thTabCntEl) return;
    const n = tradeHistoryState.trades.length;
    thTabCntEl.textContent = String(n);
    thTabCntEl.hidden = n === 0;
    if (typeof syncAndroidNavBadges === "function") syncAndroidNavBadges();
  }

  function isTradeHistoryVisible() {
    const body = document.getElementById("stab-th");
    return Boolean(!IS_EMBED && sidePanel && !sidePanel.hidden && body && !body.hidden);
  }

  function getActiveReviewTrade() {
    if (!activeReviewTradeId) return null;
    return tradeHistoryState.trades.find((t) => t.id === activeReviewTradeId) || null;
  }

  function isActiveSymbolForTrade(trade) {
    if (!trade || !activeSymbol) return false;
    const onDirect = activeSymbol.label === trade.sym || activeSymbol.id === trade.sym;
    if (onDirect) return true;
    const und = resolveTradeUnderlying(trade);
    if (!und) return false;
    const tgt = resolveTradeChartTarget(trade, true);
    return (
      activeSymbol.id === und.symId ||
      activeSymbol.label === und.label ||
      activeSymbol.id === tgt.symId ||
      activeSymbol.label === tgt.label
    );
  }

  function thFindDateBarRange(dateIso) {
    if (!dateIso || !REAL_N) return null;
    if (isHourly(timeframe)) {
      const dayStart = tsFromDateIso(dateIso);
      const dayEnd = dayStart + DAY_SEC - 1;
      const tfSec = TF_META[timeframe].hours * HOUR_SEC;
      if (dayEnd < DATA[0][8]) {
        return { start: 0, end: 0, mid: 0, outOfRange: true };
      }
      // Binary search for first bar whose end >= dayStart (i.e. bStart >= dayStart - tfSec + 1)
      let lo = 0, hi = REAL_N;
      const minStart = dayStart - tfSec + 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (DATA[mid][8] < minStart) lo = mid + 1;
        else hi = mid;
      }
      let first = -1, last = -1;
      for (let i = lo; i < REAL_N; i++) {
        const bStart = DATA[i][8];
        if (bStart > dayEnd) break;
        if (first < 0) first = i;
        last = i;
      }
      if (first >= 0) {
        return { start: first, end: last, mid: (first + last) >> 1, outOfRange: false };
      }
      const idx = Math.max(0, Math.min(REAL_N - 1, lo - 1));
      return { start: idx, end: idx, mid: idx, outOfRange: false };
    }
    if (dateIso < DATA[0][0]) {
      return { start: 0, end: 0, mid: 0, outOfRange: true };
    }
    // Binary search for last bar with DATA[i][0] <= dateIso
    let lo = 0, hi = REAL_N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (DATA[mid][0] <= dateIso) lo = mid + 1;
      else hi = mid;
    }
    const idx = Math.max(0, lo - 1);
    return { start: idx, end: idx, mid: idx, outOfRange: false };
  }

  function thDivFactorForDate(dateIso) {
    if (!dateIso || !isDivAdjustActive() || !DAILY.length) return 1;
    const divTbl = getDivFactorTable();
    if (!divTbl || !divTbl.factors || divTbl.factors.length !== DAILY.length) return 1;
    let lo = 0, hi = DAILY.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (DAILY[mid][0] <= dateIso) lo = mid + 1;
      else hi = mid;
    }
    const idx = Math.max(0, lo - 1);
    const f = divTbl.factors[idx];
    return Number.isFinite(f) && f > 0 ? f : 1;
  }

  function computeTradeChartSplitFactor(trade) {
    if (!trade || (!DAILY.length && !REAL_N)) return 1;
    const refDate = trade.openDate || trade.closeDate;
    const refPx = Number.isFinite(trade.openPrice) && trade.openPrice > 0 ? trade.openPrice : trade.closePrice;
    if (!refDate || !Number.isFinite(refPx) || refPx <= 0) return 1;
    // Compare against UNADJUSTED DAILY so dividend adjustments never trigger a false split factor
    let o, h, l, c;
    if (DAILY.length > 0 && refDate >= DAILY[0][0]) {
      let lo = 0, hi = DAILY.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (DAILY[mid][0] <= refDate) lo = mid + 1;
        else hi = mid;
      }
      const dBar = DAILY[Math.max(0, lo - 1)];
      [, o, h, l, c] = dBar;
    } else if (REAL_N > 0) {
      const rng = thFindDateBarRange(refDate);
      if (!rng || rng.outOfRange || !DATA[rng.mid]) return 1;
      [, o, h, l, c] = DATA[rng.mid];
    } else {
      return 1;
    }
    const lo = Math.min(o, h, l, c), hi = Math.max(o, h, l, c);
    if (!(hi > 0)) return 1;
    if (refPx >= lo * 0.72 && refPx <= hi * 1.28) return 1;
    const cands = [];
    if (trade.splitHint && trade.splitHint !== 1) cands.push(trade.splitHint);
    for (const f of [2, 3, 4, 5, 8, 10, 15, 20, 25, 40, 50, 0.5, 0.25, 0.2, 0.1]) {
      if (!cands.includes(f)) cands.push(f);
    }
    const mid = (lo + hi) * 0.5;
    let bestF = 1, bestErr = Infinity;
    for (const f of cands) {
      const scaled = refPx * f;
      if (scaled >= lo * 0.80 && scaled <= hi * 1.20) {
        const err = Math.abs(Math.log(scaled / mid));
        if (err < bestErr) { bestErr = err; bestF = f; }
      }
    }
    return bestF;
  }

  function renderTradeReviewPop(trade) {
    if (!thPopEl || !trade) {
      if (thPopEl) thPopEl.hidden = true;
      return;
    }
    const isWin = trade.status === "closed" && Number.isFinite(trade.pnl) && trade.pnl >= 0;
    const isLoss = trade.status === "closed" && Number.isFinite(trade.pnl) && trade.pnl < 0;
    const isOpen = trade.status === "open";
    const isOrphan = trade.status === "orphan";

    // Compute live unrealized P&L for an OPEN position ONLY when viewing the traded ETF/stock itself
    let dispClosePx = trade.closePrice;
    let dispCloseDt = trade.closeDate || "\u2014";
    let dispPnl = trade.pnl;
    let dispPnlPct = trade.pnlPct;
    let liveMarkUsed = false;
    const tgt = resolveTradeChartTarget(trade);
    const matchDirectSym = activeSymbol && (activeSymbol.label === trade.sym || activeSymbol.id === trade.sym);
    const chartScale = matchDirectSym && !tgt.isProxy ? computeTradeChartSplitFactor(trade) : 1;
    if (isOpen && matchDirectSym && REAL_N > 0) {
      const livePx = DATA[REAL_N - 1][4] / (chartScale || 1);
      if (Number.isFinite(livePx) && livePx > 0) {
        dispClosePx = livePx;
        const lastDate = isHourly(timeframe)
          ? isoFromTs(DATA[REAL_N - 1][8]).slice(0, 10)
          : (DATA[REAL_N - 1][7] || DATA[REAL_N - 1][0]);
        dispCloseDt = `${lastDate} (Last)`;
        const remQty = Number.isFinite(trade.remainingQty) && trade.remainingQty > 0 ? trade.remainingQty : trade.qty;
        const isShortTrade = trade.side === "SHORT";
        const remBasis = Number.isFinite(trade.remainingCost) && trade.remainingCost > 0
          ? trade.remainingCost
          : (isShortTrade ? trade.proceeds : trade.cost);
        dispPnl = isShortTrade ? (remBasis - livePx * remQty) : (livePx * remQty - remBasis);
        dispPnlPct = remBasis > 0 ? (dispPnl / remBasis) * 100 : NaN;
        liveMarkUsed = true;
      }
    }

    const popCls = isOpen ? "open" : isWin ? "win" : isLoss ? "loss" : "";
    thPopEl.className = `th-pop ${popCls}`.trim();
    if (thPopSym) thPopSym.textContent = trade.sym;
    if (thPopBadge) {
      const sidePref = trade.side === "SHORT" ? "SHORT \u00b7 " : "";
      thPopBadge.textContent = sidePref + (isOpen
        ? "OPEN POSITION"
        : isOrphan
          ? "CLOSE ONLY"
          : trade.holdDays === 0
            ? "SAME-DAY"
            : `${trade.holdDays}D HOLD`);
    }
    if (thPopDesc) {
      thPopDesc.textContent = trade.desc || "";
      thPopDesc.hidden = !trade.desc || trade.desc === trade.sym;
    }
    if (thPopProxyRow && thPopProxyLbl && thPopProxyBtn) {
      if (tgt.underlying) {
        thPopProxyRow.hidden = false;
        if (tgt.isProxy) {
          thPopProxyLbl.textContent = `Chart: ${tgt.label} (${tgt.underlying.mult})`;
          thPopProxyBtn.textContent = `View ${trade.sym}`;
        } else {
          thPopProxyLbl.textContent = `Chart: ${trade.sym} (${tgt.underlying.mult} ${tgt.underlying.label})`;
          thPopProxyBtn.textContent = `View ${tgt.underlying.label}`;
        }
      } else {
        thPopProxyRow.hidden = true;
      }
    }

    if (thPopOpenPx) thPopOpenPx.textContent = Number.isFinite(trade.openPrice) ? thFmtPx(trade.openPrice) : "\u2014";
    if (thPopOpenDt) thPopOpenDt.textContent = trade.openDate || "Prior to CSV";

    if (thPopCloseK) thPopCloseK.textContent = isOpen ? (liveMarkUsed ? "Mark (Live)" : "Status") : "Close";
    if (thPopClosePx) thPopClosePx.textContent = Number.isFinite(dispClosePx) ? thFmtPx(dispClosePx) : (isOpen ? "Holding" : "\u2014");
    if (thPopCloseDt) thPopCloseDt.textContent = dispCloseDt;

    const pnlCls = Number.isFinite(dispPnl) ? (dispPnl > 0 ? "up" : dispPnl < 0 ? "down" : "") : "";
    if (thPopPnlK) thPopPnlK.textContent = isOpen ? "Unrealized" : "Profit / Loss";
    if (thPopPnl) {
      thPopPnl.textContent = Number.isFinite(dispPnl) ? thFmtUsd(dispPnl, true) : "\u2014";
      thPopPnl.className = `th-pop-v pnl ${pnlCls}`.trim();
    }
    if (thPopPnlPct) {
      thPopPnlPct.textContent = Number.isFinite(dispPnlPct) ? thFmtPct(dispPnlPct) : (isOrphan ? "Entry pre-CSV" : "\u2014");
      thPopPnlPct.className = `th-pop-sub ${pnlCls}`.trim();
    }

    if (thPopMeta) {
      const isPartialOpen = isOpen && Number.isFinite(trade.remainingQty) && trade.remainingQty > 0 && Math.abs(trade.remainingQty - trade.qty) > TH_QTY_EPS;
      const parts = [isPartialOpen ? `Rem ${thFmtQty(trade.remainingQty)} / ${thFmtQty(trade.qty)}` : `Qty ${thFmtQty(trade.qty)}`];
      if (trade.cost > 0) parts.push(`Cost ${thFmtUsd(trade.cost)}`);
      if (trade.proceeds > 0) parts.push(`Proceeds ${thFmtUsd(trade.proceeds)}`);
      if (isPartialOpen && Number.isFinite(trade.realizedPnl) && Math.abs(trade.realizedPnl) > 0.005) parts.push(`Realized ${thFmtUsd(trade.realizedPnl, true)}`);
      if (trade.fees > 0.005) parts.push(`Fees ${thFmtUsd(trade.fees)}`);
      if (trade.rawFills > 2) parts.push(`${trade.rawFills} fills`);
      if (chartScale !== 1) parts.push(`Chart adj ${chartScale >= 1 ? "\u00d7" + chartScale : "1/" + Math.round(1 / chartScale)} R/S`);
      else if (trade.cusipResolved) parts.push("CUSIP resolved");
      thPopMeta.textContent = parts.join("  \u00b7  ");
    }

    if (thPopLegs) {
      if (Array.isArray(trade.legs) && trade.legs.length > 2) {
        thPopLegs.textContent = "";
        for (const lg of trade.legs) {
          const row = document.createElement("div");
          row.textContent = `${lg.date}  ${lg.side.padEnd(4)}  ${thFmtQty(lg.qty)} @ ${thFmtPx(lg.price)}  (${thFmtUsd(lg.cash)})`;
          thPopLegs.appendChild(row);
        }
        thPopLegs.hidden = false;
      } else {
        thPopLegs.hidden = true;
      }
    }

    const pos = thDisplayedTrades.findIndex((t) => t.id === trade.id);
    if (thPopPrev) thPopPrev.disabled = pos <= 0;
    if (thPopNext) thPopNext.disabled = pos < 0 || pos >= thDisplayedTrades.length - 1;
    thPopEl.hidden = false;
  }

  function closeTradeReviewPop() {
    activeReviewTradeId = null;
    pendingFocusTrade = null;
    if (thPopEl) thPopEl.hidden = true;
    if (isTradeHistoryVisible()) renderTradeHistoryListOnly();
    scheduleDraw();
  }

  function syncActiveTradePopLive() {
    const tr = getActiveReviewTrade();
    if (!tr || !thPopEl || thPopEl.hidden) return;
    renderTradeReviewPop(tr);
  }

  function focusPendingTrade(force = false) {
    const pf = pendingFocusTrade;
    if (!pf || !activeSymbol || activeSymbol.id !== pf.symId) return;
    if (pf.tf && timeframe !== pf.tf) return;
    if (REAL_N === 0) return;
    const trade = tradeHistoryState.trades.find((t) => t.id === pf.tradeId);
    if (!trade) { pendingFocusTrade = null; return; }
    const targetIso = trade.openDate || trade.closeDate;
    if (!targetIso) { pendingFocusTrade = null; return; }
    const targetTs = tsFromDateIso(targetIso);
    const earliestLoaded = DATA[0][8];
    const step = barStepSec();
    if (!force) {
      if (isHourly(timeframe)) {
        const wantFloor = Math.max(hourlyEarliestBound(), targetTs - Math.max(3 * DAY_SEC, 25 * step));
        const fetchingOlder = Boolean(hourlyAbort && hourlyTargetStart !== null && hourlyTargetStart < earliestLoaded - step);
        const needOlder = (targetTs < earliestLoaded - step || wantFloor < earliestLoaded - step) &&
          !hourlyExhausted && !hourlyError &&
          (hourlyEarliestTs === null || hourlyEarliestTs > wantFloor);
        if (fetchingOlder || needOlder) return;
      } else {
        if (targetTs < earliestLoaded - step && isSpotSymbol() && !dailyFullyLoaded && !dailyError) return;
      }
    }

    const openRng = trade.openDate ? thFindDateBarRange(trade.openDate) : thFindDateBarRange(trade.closeDate);
    const closeRng = trade.closeDate ? thFindDateBarRange(trade.closeDate) : openRng;
    if (!openRng || !closeRng) { pendingFocusTrade = null; return; }

    if (openRng.outOfRange && closeRng.outOfRange) {
      const span = Math.max(MIN_BARS, Math.min(maxViewSpan(), preferredBarsFor(timeframe)));
      pendingZoomSpan = null;
      autoScale = true;
      [viewStart, viewEnd] = clampView(0, span);
      pendingFocusTrade = null;
      renderTradeReviewPop(trade);
      syncButtons();
      scheduleDraw();
      const firstIso = isHourly(timeframe) ? isoFromTs(DATA[0][8]).slice(0, 10) : DATA[0][0];
      showToast(`${timeframe} history starts ${firstIso} (trade was ${targetIso})`);
      return;
    }

    const loIdx = Math.min(openRng.start, closeRng.start);
    const hiIdx = Math.max(openRng.end, closeRng.end);
    const midIdx = (loIdx + hiIdx) * 0.5;
    const tradeSpan = Math.max(1, hiIdx - loIdx + 1);
    const baseSpan = isHourly(timeframe) ? 90 : (TF_META[timeframe].days >= 7 ? 60 : 70);
    const padSpan = isHourly(timeframe) ? 65 : 55;
    const span = Math.max(MIN_BARS, Math.min(maxViewSpan(), Math.max(baseSpan, tradeSpan + padSpan)));
    pendingZoomSpan = null;
    autoScale = true;
    // Place the trade around 64% across the plot so the top-left trade popup never obscures the entry/exit candles
    [viewStart, viewEnd] = clampView(midIdx - span * 0.64, midIdx + span * 0.36);
    pendingFocusTrade = null;
    renderTradeReviewPop(trade);
    syncButtons();
    scheduleDraw();
  }

  function jumpToTradeReview(trade, keepRawToggle = false) {
    if (!trade) return;
    if (typeof isAndroidApp === "function" && isAndroidApp() && typeof setAndroidTab === "function") {
      setAndroidTab("chart");
    }
    if (replayActive || replayPicking) exitReplay();
    if (!keepRawToggle) thViewRawEtf = false;
    const tgt = resolveTradeChartTarget(trade);
    const targetSymId = tgt.symId;
    const targetTf = keepRawToggle && TF_META[timeframe] ? timeframe : "1D";
    activeReviewTradeId = trade.id;
    pendingFocusTrade = { tradeId: trade.id, symId: targetSymId, tf: targetTf };
    renderTradeReviewPop(trade);
    if (isTradeHistoryVisible()) renderTradeHistoryListOnly();
    if (!activeSymbol || activeSymbol.id !== targetSymId) {
      setSymbol(targetSymId, false);
    }
    const effTf = (!hasHourlyData() && isHourly(targetTf)) ? "1D" : targetTf;
    if (timeframe !== effTf) {
      setTimeframe(effTf);
    }
    focusPendingTrade();
  }

  function drawActiveTradeReview(dc, i0, i1) {
    if (!dc || !activeReviewTradeId || REAL_N <= 0) return;
    const trade = getActiveReviewTrade();
    if (!trade || !activeSymbol || !isActiveSymbolForTrade(trade)) return;
    const tgt = resolveTradeChartTarget(trade);
    const onDirect = activeSymbol.label === trade.sym || activeSymbol.id === trade.sym;
    const isProxyView = !onDirect;
    const isInverse = isProxyView && Boolean(tgt.underlying && tgt.underlying.isInverse);

    const { L, priceToY, idxToX, barW } = dc;
    const scale = isProxyView ? 1 : computeTradeChartSplitFactor(trade);
    const openRng = trade.openDate ? thFindDateBarRange(trade.openDate) : null;
    const closeRng = trade.closeDate ? thFindDateBarRange(trade.closeDate) : null;
    if ((!openRng || openRng.outOfRange) && (!closeRng || closeRng.outOfRange)) return;

    const isWin = trade.status === "closed" && Number.isFinite(trade.pnl) && trade.pnl >= 0;
    const isLoss = trade.status === "closed" && Number.isFinite(trade.pnl) && trade.pnl < 0;
    const accent = isWin ? "#089981" : isLoss ? "#d92d20" : "#0284c7";
    const tint = isWin ? "rgba(8, 153, 129, 0.09)" : isLoss ? "rgba(217, 45, 32, 0.08)" : "rgba(2, 132, 199, 0.09)";

    // Resolve bar index for each leg (spread same-day legs cleanly on hourly charts)
    const legs = Array.isArray(trade.legs) && trade.legs.length ? trade.legs : [];
    const legDateTotals = new Map();
    for (const lg of legs) legDateTotals.set(lg.date, (legDateTotals.get(lg.date) || 0) + 1);
    const legDateSeen = new Map();
    const legBars = legs.map((lg) => {
      const k = legDateSeen.get(lg.date) || 0;
      legDateSeen.set(lg.date, k + 1);
      const tot = legDateTotals.get(lg.date) || 1;
      const r = thFindDateBarRange(lg.date);
      if (!r || r.outOfRange) return -1;
      if (r.start === r.end || tot <= 1) return r.mid;
      return Math.round(r.start + (r.end - r.start) * ((k + 1) / (tot + 1)));
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, L.priceTop, L.plotW, L.priceH);
    ctx.clip();

    // Vertical highlight band covering trade hold duration
    const validRanges = [openRng, closeRng].filter((r) => r && !r.outOfRange);
    const loIdx = validRanges.length ? Math.min(...validRanges.map((r) => r.start)) : -1;
    const hiIdx = validRanges.length ? Math.max(...validRanges.map((r) => r.end)) : -1;
    if (loIdx >= 0 && hiIdx >= i0 && loIdx <= i1) {
      const halfW = Math.max(4, barW * 0.5);
      const x1 = Math.max(0, idxToX(loIdx) - halfW);
      const x2 = Math.min(L.plotW, idxToX(hiIdx) + halfW);
      if (x2 > x1) {
        ctx.fillStyle = tint;
        ctx.fillRect(x1, L.priceTop, x2 - x1, L.priceH);
      }
    }

    // Entry-to-exit connecting line (uses underlying candle close on proxy charts, split+div-aligned executed price on direct charts)
    const isShortTrade = trade.side === "SHORT";
    const entrySide = isShortTrade ? "SELL" : "BUY";
    const exitSide = isShortTrade ? "BUY" : "SELL";
    const firstEntryPos = legs.findIndex((lg, j) => lg.side === entrySide && legBars[j] >= 0);
    let lastExitPos = -1;
    for (let j = legs.length - 1; j >= 0; j--) {
      if (legs[j].side === exitSide && legBars[j] >= 0) { lastExitPos = j; break; }
    }
    const openIdx = firstEntryPos >= 0 ? legBars[firstEntryPos] : (openRng && !openRng.outOfRange ? openRng.mid : -1);
    const closeIdx = lastExitPos >= 0 ? legBars[lastExitPos] : (closeRng && !closeRng.outOfRange ? closeRng.mid : -1);
    if (openIdx >= 0 && openIdx < REAL_N) {
      const ox = idxToX(openIdx);
      const openDivF = isProxyView ? 1 : thDivFactorForDate(trade.openDate);
      const closeDivF = isProxyView ? 1 : thDivFactorForDate(trade.closeDate);
      const oy = isProxyView
        ? priceToY(DATA[openIdx][4])
        : (Number.isFinite(trade.openPrice) && trade.openPrice > 0 ? priceToY(trade.openPrice * scale * openDivF) : priceToY(DATA[openIdx][4]));
      const endIdx = closeIdx >= 0 && closeIdx < REAL_N ? closeIdx : Math.min(REAL_N - 1, openIdx + 8);
      const ex = idxToX(endIdx);
      const ey = closeIdx >= 0 && closeIdx < REAL_N
        ? (isProxyView
            ? priceToY(DATA[closeIdx][4])
            : (Number.isFinite(trade.closePrice) && trade.closePrice > 0 ? priceToY(trade.closePrice * scale * closeDivF) : priceToY(DATA[closeIdx][4])))
        : oy;
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
    }

    // Draw leg markers (for Bear/Inverse ETFs on underlying chart, BUY ETF = Short ▼, SELL ETF = Cover ▲)
    for (let j = 0; j < legs.length; j++) {
      const lg = legs[j];
      const bi = legBars[j];
      if (bi < i0 || bi > i1 || bi < 0 || bi >= REAL_N) continue;
      const x = idxToX(bi);
      if (x < 4 || x > L.plotW - 4) continue;
      const bar = DATA[bi];
      const isBuyLeg = lg.side === "BUY";
      const isEntry = lg.side === entrySide;
      const pointUp = isInverse ? !isBuyLeg : isBuyLeg;
      const col = isEntry ? "#0284c7" : accent;
      const legDivF = isProxyView ? 1 : thDivFactorForDate(lg.date);
      const yPx = isProxyView ? priceToY(bar[4]) : priceToY(lg.price * scale * legDivF);
      ctx.beginPath();
      ctx.arc(x, Math.max(L.priceTop + 6, Math.min(L.priceBottom - 6, yPx)), 4, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const triY = pointUp
        ? Math.min(L.priceBottom - 10, priceToY(bar[3]) + 13)
        : Math.max(L.priceTop + 10, priceToY(bar[2]) - 13);
      ctx.beginPath();
      if (pointUp) {
        ctx.moveTo(x, triY - 6); ctx.lineTo(x - 5.5, triY + 4); ctx.lineTo(x + 5.5, triY + 4);
      } else {
        ctx.moveTo(x, triY + 6); ctx.lineTo(x - 5.5, triY - 4); ctx.lineTo(x + 5.5, triY - 4);
      }
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    ctx.restore();
  }

  function renderTradeHistoryListOnly() {
    if (!thListEl) return;
    const trades = tradeHistoryState.trades;
    if (!trades.length) {
      thDisplayedTrades = [];
      thListEl.textContent = "";
      const emp = document.createElement("div");
      emp.className = "th-empty";
      emp.textContent = "Import a Fidelity Trading History CSV to clean, organize, and review every trade directly on the 1D chart.";
      const drop = document.createElement("div");
      drop.className = "th-empty-drop";
      drop.textContent = "Click Import CSV\u2026 above or drop a .csv file here";
      emp.appendChild(drop);
      thListEl.appendChild(emp);
      return;
    }

    let list = trades.filter((t) => {
      if (thFilterSym && t.sym !== thFilterSym) return false;
      if (thFilterRes === "win") return t.status === "closed" && Number.isFinite(t.pnl) && t.pnl >= 0;
      if (thFilterRes === "loss") return t.status === "closed" && Number.isFinite(t.pnl) && t.pnl < 0;
      if (thFilterRes === "open") return t.status === "open";
      return true;
    });

    const dateOf = (t) => t.closeDate || t.openDate || "";
    if (thSortMode === "oldest") list.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
    else if (thSortMode === "best_pnl") list.sort((a, b) => (Number.isFinite(b.pnl) ? b.pnl : -1e15) - (Number.isFinite(a.pnl) ? a.pnl : -1e15));
    else if (thSortMode === "worst_pnl") list.sort((a, b) => (Number.isFinite(a.pnl) ? a.pnl : 1e15) - (Number.isFinite(b.pnl) ? b.pnl : 1e15));
    else if (thSortMode === "best_pct") list.sort((a, b) => (Number.isFinite(b.pnlPct) ? b.pnlPct : -1e15) - (Number.isFinite(a.pnlPct) ? a.pnlPct : -1e15));
    else if (thSortMode === "worst_pct") list.sort((a, b) => (Number.isFinite(a.pnlPct) ? a.pnlPct : 1e15) - (Number.isFinite(b.pnlPct) ? b.pnlPct : 1e15));
    else list.sort((a, b) => dateOf(b).localeCompare(dateOf(a)));

    thDisplayedTrades = list;
    if (thCountEl) thCountEl.textContent = `${list.length} of ${trades.length} trade${trades.length === 1 ? "" : "s"}`;
    if (thFilterClr) thFilterClr.hidden = !(thFilterSym || thFilterRes || thSortMode !== "newest");

    thListEl.textContent = "";
    if (!list.length) {
      const emp = document.createElement("div");
      emp.className = "th-empty";
      emp.textContent = "No trades match the current filter.";
      thListEl.appendChild(emp);
      return;
    }

    for (const tr of list) {
      const isWin = tr.status === "closed" && Number.isFinite(tr.pnl) && tr.pnl >= 0;
      const isLoss = tr.status === "closed" && Number.isFinite(tr.pnl) && tr.pnl < 0;
      const isOpen = tr.status === "open";
      const row = document.createElement("div");
      row.className = `th-item ${isOpen ? "open" : isWin ? "win" : isLoss ? "loss" : ""}${tr.id === activeReviewTradeId ? " active" : ""}`;
      row.dataset.thId = tr.id;

      const top = document.createElement("div");
      top.className = "th-item-top";
      const left = document.createElement("span");
      left.className = "th-item-left";
      const symEl = document.createElement("span");
      symEl.className = "th-sym";
      symEl.textContent = tr.sym;
      const tagEl = document.createElement("span");
      tagEl.className = `th-tag${isOpen ? " open" : ""}`;
      const shPref = tr.side === "SHORT" ? "S·" : "";
      tagEl.textContent = shPref + (isOpen ? "OPEN" : tr.status === "orphan" ? "PRE-CSV" : (tr.holdDays === 0 ? "0d" : `${tr.holdDays}d`));
      left.append(symEl, tagEl);
      const und = resolveTradeUnderlying(tr);
      if (und) {
        const uEl = document.createElement("span");
        uEl.className = "th-tag proxy";
        uEl.textContent = `\u2192${und.label.replace(/\/USD$/, "")}`;
        uEl.title = `Opens ${und.label} chart (${und.mult})`;
        left.appendChild(uEl);
      }

      const pnlEl = document.createElement("span");
      const pCls = isWin ? "up" : isLoss ? "down" : "";
      pnlEl.className = `th-pnl ${pCls}`.trim();
      pnlEl.textContent = tr.status === "closed" && Number.isFinite(tr.pnl)
        ? `${thFmtUsd(tr.pnl, true)} (${thFmtPct(tr.pnlPct)})`
        : isOpen
          ? thFmtUsd(tr.cost)
          : thFmtUsd(tr.proceeds);
      top.append(left, pnlEl);

      const bot = document.createElement("div");
      bot.className = "th-item-bot";
      const dtEl = document.createElement("span");
      dtEl.textContent = tr.status === "closed"
        ? (tr.openDate === tr.closeDate ? tr.openDate : `${tr.openDate.slice(2)} \u2192 ${tr.closeDate.slice(2)}`)
        : (tr.openDate || tr.closeDate);
      const pxEl = document.createElement("span");
      pxEl.textContent = tr.status === "closed"
        ? `${thFmtPx(tr.openPrice)} \u2192 ${thFmtPx(tr.closePrice)}`
        : isOpen
          ? `Open ${thFmtPx(tr.openPrice)}`
          : `Close ${thFmtPx(tr.closePrice)}`;
      bot.append(dtEl, pxEl);

      row.append(top, bot);
      row.addEventListener("click", () => jumpToTradeReview(tr));
      thListEl.appendChild(row);
    }
  }

  function renderTradeHistoryPanel() {
    updateTradeTabCount();
    const trades = tradeHistoryState.trades;
    const meta = tradeHistoryState.meta;
    const hasData = trades.length > 0;

    if (thClearBtn) thClearBtn.hidden = !hasData;
    if (thSummaryEl) thSummaryEl.hidden = !hasData;
    if (thFiltersEl) thFiltersEl.hidden = !hasData;
    if (thSubEl) thSubEl.hidden = !hasData;

    if (thSanBar) {
      if (hasData && meta) {
        const parts = [`${meta.rawRows} rows \u2192 ${trades.length} trades`];
        if (meta.mergedFills > 0) parts.push(`${meta.mergedFills} partial fills merged`);
        if (meta.cusipResolved > 0) parts.push(`${meta.cusipResolved} CUSIP resolved`);
        if (meta.skippedNonTrade > 0) parts.push(`${meta.skippedNonTrade} non-trade skipped`);
        thSanBar.textContent = parts.join(" \u00b7 ");
        thSanBar.hidden = false;
      } else {
        thSanBar.hidden = true;
      }
    }

    if (hasData) {
      let netPnl = 0, wins = 0, losses = 0, grossWin = 0, grossLoss = 0, openCnt = 0;
      const symCounts = new Map();
      for (const tr of trades) {
        symCounts.set(tr.sym, (symCounts.get(tr.sym) || 0) + 1);
        if (tr.status === "open") { openCnt++; continue; }
        if (tr.status === "closed" && Number.isFinite(tr.pnl)) {
          netPnl += tr.pnl;
          if (tr.pnl >= 0) { wins++; grossWin += tr.pnl; }
          else { losses++; grossLoss += Math.abs(tr.pnl); }
        }
      }
      const closedTot = wins + losses;
      const wr = closedTot > 0 ? (wins / closedTot) * 100 : NaN;
      const pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : NaN);

      if (thSumPnl) {
        thSumPnl.textContent = thFmtUsd(netPnl, true);
        thSumPnl.className = `th-stat-v ${netPnl > 0 ? "up" : netPnl < 0 ? "down" : ""}`.trim();
      }
      if (thSumWr) {
        thSumWr.textContent = Number.isFinite(wr) ? `${wr.toFixed(1)}% (${wins}W/${losses}L)` : "\u2014";
        thSumWr.className = `th-stat-v ${Number.isFinite(wr) ? (wr >= 50 ? "up" : "down") : ""}`.trim();
      }
      if (thSumCnt) thSumCnt.textContent = openCnt > 0 ? `${closedTot} + ${openCnt} open` : `${closedTot} closed`;
      if (thSumPf) thSumPf.textContent = Number.isFinite(pf) ? pf.toFixed(2) : (pf === Infinity ? "\u221e" : "\u2014");

      if (thSymSel) {
        const syms = Array.from(symCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        if (thFilterSym && !symCounts.has(thFilterSym)) thFilterSym = "";
        thSymSel.textContent = "";
        const optAll = document.createElement("option");
        optAll.value = "";
        optAll.textContent = `All (${syms.length})`;
        thSymSel.appendChild(optAll);
        for (const [s, cnt] of syms) {
          const opt = document.createElement("option");
          opt.value = s;
          opt.textContent = `${s} (${cnt})`;
          thSymSel.appendChild(opt);
        }
        thSymSel.value = thFilterSym;
      }
    }

    renderTradeHistoryListOnly();
  }

  function importTradingHistoryCsvText(text, filename = "") {
    try {
      const parsed = parseAndSanitizeTradingHistoryCsv(text, filename);
      if (!parsed.trades.length) {
        showToast("No buy/sell trades found in CSV", "alert");
        return false;
      }
      tradeHistoryState = parsed;
      thFilterSym = "";
      thFilterRes = "";
      thSortMode = "newest";
      if (thResSel) thResSel.value = "";
      if (thSortSel) thSortSel.value = "newest";
      activeReviewTradeId = null;
      pendingFocusTrade = null;
      if (thPopEl) thPopEl.hidden = true;
      saveTradeHistoryToStorage();
      renderTradeHistoryPanel();
      showToast(`Imported ${parsed.trades.length} sanitized trades (${parsed.meta.closedCnt} closed)`);
      return true;
    } catch (err) {
      showToast(err && err.message ? err.message : "Could not parse trading history CSV", "alert");
      return false;
    }
  }

  function handleTradeCsvFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => importTradingHistoryCsvText(String(reader.result || ""), file.name);
    reader.onerror = () => showToast("Could not read CSV file", "alert");
    reader.readAsText(file);
  }

  if (thImportBtn && thFileIn) {
    thImportBtn.addEventListener("click", () => { thFileIn.value = ""; thFileIn.click(); });
    thFileIn.addEventListener("change", () => {
      const file = thFileIn.files && thFileIn.files[0];
      if (file) handleTradeCsvFile(file);
    });
  }
  if (thClearBtn) {
    thClearBtn.addEventListener("click", () => {
      if (!tradeHistoryState.trades.length) return;
      requestConfirm({
        title: "Clear trading history?",
        message: `Remove all ${tradeHistoryState.trades.length} imported trades from the Trading History panel?`,
        okLabel: "Clear",
        triggerEl: thClearBtn,
        onConfirm: () => {
          tradeHistoryState = { trades: [], meta: null };
          closeTradeReviewPop();
          saveTradeHistoryToStorage();
          renderTradeHistoryPanel();
          showToast("Cleared trading history");
        },
      });
    });
  }
  if (thSymSel) thSymSel.addEventListener("change", () => { thFilterSym = thSymSel.value; renderTradeHistoryListOnly(); });
  if (thResSel) thResSel.addEventListener("change", () => { thFilterRes = thResSel.value; renderTradeHistoryListOnly(); });
  if (thSortSel) thSortSel.addEventListener("change", () => { thSortMode = thSortSel.value; renderTradeHistoryListOnly(); });
  if (thFilterClr) {
    thFilterClr.addEventListener("click", () => {
      thFilterSym = ""; thFilterRes = ""; thSortMode = "newest";
      if (thSymSel) thSymSel.value = "";
      if (thResSel) thResSel.value = "";
      if (thSortSel) thSortSel.value = "newest";
      renderTradeHistoryListOnly();
    });
  }
  if (thPopClose) thPopClose.addEventListener("click", closeTradeReviewPop);
  if (thPopProxyBtn) {
    thPopProxyBtn.addEventListener("click", () => {
      const tr = getActiveReviewTrade();
      if (!tr) return;
      thViewRawEtf = !thViewRawEtf;
      jumpToTradeReview(tr, true);
    });
  }
  if (thPopPrev) {
    thPopPrev.addEventListener("click", () => {
      const idx = thDisplayedTrades.findIndex((t) => t.id === activeReviewTradeId);
      if (idx > 0) jumpToTradeReview(thDisplayedTrades[idx - 1]);
    });
  }
  if (thPopNext) {
    thPopNext.addEventListener("click", () => {
      const idx = thDisplayedTrades.findIndex((t) => t.id === activeReviewTradeId);
      if (idx >= 0 && idx < thDisplayedTrades.length - 1) jumpToTradeReview(thDisplayedTrades[idx + 1]);
    });
  }
  if (thListEl) {
    thListEl.addEventListener("dragover", (e) => { e.preventDefault(); thListEl.classList.add("drag-over"); });
    thListEl.addEventListener("dragleave", () => thListEl.classList.remove("drag-over"));
    thListEl.addEventListener("drop", (e) => {
      e.preventDefault();
      thListEl.classList.remove("drag-over");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleTradeCsvFile(file);
    });
  }
  loadTradeHistoryFromStorage();
