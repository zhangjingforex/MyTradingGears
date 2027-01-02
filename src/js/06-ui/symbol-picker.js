  // --- Symbol picker UI & switching ---
  let pickerOpen = false;
  let pickerCat = "all"; // all | crypto | stock | index
  let pickerItems = [];
  let pickerSelIdx = 0;

  async function loadCoinbaseProducts() {
    if (productsFetchState === "loading" || productsFetchState === "loaded") return;
    productsFetchState = "loading";
    if (pickerOpen) renderSymbolList();
    try {
      const resp = await fetchWithTimeout(`${CB_API}/products`, {}, SPOT_FETCH_TIMEOUT_MS);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const list = await resp.json();
      if (!Array.isArray(list)) throw new Error("Unexpected products payload");
      const extras = [];
      for (const p of list) {
        if (!p || p.quote_currency !== "USD" || p.status !== "online" || p.trading_disabled) continue;
        const id = String(p.id || "").toUpperCase();
        const base = String(p.base_currency || "").toUpperCase();
        if (!id || !base || POPULAR_IDS.has(id)) continue;
        const existing = SYMBOL_BY_ID.get(id);
        const entry = existing || makeSpot(base, p.display_name || `${base}/USD`);
        if (!existing) SYMBOL_BY_ID.set(id, entry);
        extras.push(entry);
      }
      extras.sort((a, b) => (a.base < b.base ? -1 : a.base > b.base ? 1 : 0));
      allCoinbaseProducts = extras;
      productsFetchState = "loaded";
    } catch (_) {
      productsFetchState = "error";
    }
    if (pickerOpen) renderSymbolList();
  }

  function matchScore(sym, q, qDot, qBase, qLower, wantCrypto, hasCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(qLower), qUp = qLower.toUpperCase()) {
    if (sym.kind === "stock") {
      if (wantCrypto) return -1;
      const t = sym.ticker;
      const tNoDot = sym._tNoDot !== undefined ? sym._tNoDot : (sym._tNoDot = t.includes(".") ? t.replace(/\./g, "") : t);
      if (q) {
        if (t === qDot || tNoDot === q) return 0;
        if (t.startsWith(qDot) || tNoDot.startsWith(q)) return 1;
      }
      const al = sym.aliases;
      if (al && al.length) {
        for (let i = 0; i < al.length; i++) {
          const a = al[i];
          if ((q && (a === q || a === qDot)) || (hasCjk && a === qUp)) return 0;
          if ((q && (a.startsWith(q) || a.startsWith(qDot))) || (hasCjk && a.startsWith(qUp))) return 1;
        }
      }
      const descL = sym.descL || "";
      if (qLower.length >= 2 || hasCjk) {
        if (descL.startsWith(qLower) || descL.includes(` ${qLower}`) || descL.includes(`\u00b7 ${qLower}`)) return 2;
        if ((q && tNoDot.includes(q)) || descL.includes(qLower)) return 3;
      } else if (q && tNoDot.includes(q)) {
        return 3;
      }
      return -1;
    }
    const idN = sym._idN !== undefined ? sym._idN : (sym._idN = normNoDot(sym.id));
    const idD = sym._idD !== undefined ? sym._idD : (sym._idD = normQuery(sym.id));
    const lblN = sym._lblN !== undefined ? sym._lblN : (sym._lblN = normNoDot(sym.label));
    const base = sym.base || "";
    const aliases = sym.aliases;
    if (q) {
      if (idN === q || idD === qDot || lblN === q || (base && (base === q || base === qBase))) return 0;
    }
    if (aliases && aliases.length) {
      for (let i = 0; i < aliases.length; i++) {
        const a = aliases[i];
        if ((q && (a === q || a === qBase)) || (hasCjk && a === qUp)) return 0;
      }
    }
    if (q) {
      if ((base && (base.startsWith(q) || base.startsWith(qBase))) || lblN.startsWith(q) || idN.startsWith(q) || idD.startsWith(qDot)) return 1;
    }
    if (aliases && aliases.length) {
      for (let i = 0; i < aliases.length; i++) {
        const a = aliases[i];
        if ((q && (a.startsWith(q) || a.startsWith(qBase))) || (hasCjk && a.startsWith(qUp))) return 1;
      }
    }
    const descL = sym.descL || (sym.desc || "").toLowerCase();
    if (qLower && (descL.startsWith(qLower) || descL.includes(` ${qLower}`) || descL.includes(`\u00b7 ${qLower}`))) return 2;
    if ((q && (lblN.includes(q) || idN.includes(q))) || (qLower && descL.includes(qLower))) return 3;
    return -1;
  }

  function setPickerCat(cat) {
    pickerCat = cat;
    for (const b of symTabBtns) {
      const on = b.dataset.cat === cat;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    }
    if (cat === "hl" && typeof loadHlXyzProducts === "function" && (hlProductsFetchState === "idle" || hlProductsFetchState === "error")) {
      loadHlXyzProducts();
    }
    renderSymbolList();
    symSearch.focus();
  }

  for (const b of symTabBtns) {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      setPickerCat(b.dataset.cat);
    });
  }

  let cnbcLookupTimer = null;
  let cnbcLookupAbort = null;
  let cnbcLookupQuery = "";
  let cnbcLookupResults = [];
  let cnbcLookupState = "idle"; // idle | loading | done

  function cancelCnbcLookup(reset = false) {
    if (cnbcLookupTimer) { clearTimeout(cnbcLookupTimer); cnbcLookupTimer = null; }
    if (cnbcLookupAbort) { cnbcLookupAbort.abort(); cnbcLookupAbort = null; }
    if (reset) { cnbcLookupQuery = ""; cnbcLookupResults = []; cnbcLookupState = "idle"; }
  }

  function scheduleCnbcLookup(raw) {
    const key = raw.toUpperCase();
    if (key === cnbcLookupQuery && (cnbcLookupState === "loading" || cnbcLookupState === "done")) return;
    cancelCnbcLookup(false);
    cnbcLookupQuery = key;
    cnbcLookupResults = [];
    cnbcLookupState = "loading";
    cnbcLookupTimer = setTimeout(async () => {
      cnbcLookupTimer = null;
      const controller = new AbortController();
      cnbcLookupAbort = controller;
      try {
        const url = `${CNBC_SYMLOOKUP_API}?prefix=${encodeURIComponent(raw)}&partnerId=20023&pgsize=20&output=json`;
        const resp = await fetch(url, { signal: controller.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const arr = await resp.json();
        if (controller.signal.aborted || cnbcLookupQuery !== key) return;
        const hits = [];
        if (Array.isArray(arr)) {
          for (let i = 1; i < arr.length; i++) {
            const it = arr[i];
            if (!it || !it.symbolName) continue;
            const symName = String(it.symbolName).toUpperCase();
            const type = String(it.issueType || "").toUpperCase();
            const name = String(it.companyName || "");
            const isFx = type === "CURRENCY" || symName.endsWith("=");
            const isFut = type === "DERIVATIVE" || symName.startsWith("@");
            const isIdx = type === "INDEX" || symName.startsWith(".");
            if (!isFx && !isFut && !isIdx) continue;
            // Skip clearly expired futures contracts (pre-2026 expiry tag).
            if (isFut && /\([A-Z][a-z]{2}'(0\d|1\d|2[0-5])\)/.test(name)) continue;
            hits.push({
              symbolName: symName,
              companyName: name,
              exchangeName: String(it.exchangeName || ""),
              issueType: type,
              cat: isFx ? "fx" : isFut ? "fut" : "index",
            });
          }
        }
        cnbcLookupResults = hits;
        cnbcLookupState = "done";
        if (pickerOpen && symSearch.value.trim().toUpperCase() === key) {
          renderSymbolList(true);
        }
      } catch (_) {
        if (controller.signal.aborted || cnbcLookupQuery !== key) return;
        cnbcLookupResults = [];
        cnbcLookupState = "done";
        if (pickerOpen && symSearch.value.trim().toUpperCase() === key && !pickerItems.length) {
          renderSymbolList(true);
        }
      } finally {
        if (cnbcLookupAbort === controller) cnbcLookupAbort = null;
      }
    }, 220);
  }

  function renderSymbolList(fromLookup = false) {
    ensureStocksParsed();
    const raw = symSearch.value.trim();
    const prevSel = pickerSelIdx;
    symList.textContent = "";
    pickerItems = [];
    const listFrag = document.createDocumentFragment();

    const appendSection = (title) => {
      const el = document.createElement("div");
      el.className = "sym-sec";
      el.textContent = title;
      listFrag.appendChild(el);
    };

    const appendOpt = (sym, onPick = null) => {
      const idx = pickerItems.length;
      pickerItems.push({ sym, onPick });
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sym-opt" + (sym.id === activeSymbol.id ? " active" : "");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(sym.id === activeSymbol.id));
      btn.dataset.idx = String(idx);
      const idSpan = document.createElement("span");
      idSpan.className = "sym-id";
      idSpan.textContent = sym.label;
      const right = document.createElement("span");
      right.className = "sym-right";
      const descSpan = document.createElement("span");
      descSpan.className = "sym-desc";
      descSpan.textContent = sym.desc || sym.source;
      right.appendChild(descSpan);
      if (sym.tag) {
        const tagSpan = document.createElement("span");
        tagSpan.className = "sym-tag";
        tagSpan.textContent = sym.tag;
        right.appendChild(tagSpan);
      }
      btn.append(idSpan, right);
      btn.addEventListener("click", () => (onPick ? onPick() : setSymbol(sym.id)));
      listFrag.appendChild(btn);
    };

    if (!raw) {
      cancelCnbcLookup(true);
      const nStocks = totalStockCount();
      const nHk = totalHkCount();
      const nCn = totalCnCount();
      const nFx = FX_POPULAR.length + allFx.length;
      const nFut = FUT_DEFS.length;
      if (pickerCat === "all" || pickerCat === "crypto") {
        appendSection("Popular Crypto");
        const list = pickerCat === "all" ? POPULAR_COINS.slice(0, 6) : POPULAR_COINS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "stock") {
        appendSection("Popular US Stocks & ETFs");
        const list = pickerCat === "all" ? POPULAR_STOCKS.slice(0, 6) : POPULAR_STOCKS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "hk") {
        appendSection("Popular Hong Kong Stocks & ETFs (HKEX)");
        const list = pickerCat === "all" ? POPULAR_HK_STOCKS.slice(0, 6) : POPULAR_HK_STOCKS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "cn") {
        appendSection("Popular China Stocks & ETFs (SH / SZ / STAR)");
        const list = pickerCat === "all" ? POPULAR_CN_STOCKS.slice(0, 6) : POPULAR_CN_STOCKS;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "fx") {
        appendSection("Popular Forex & Spot Metals");
        const list = pickerCat === "all" ? FX_POPULAR.slice(0, 5) : FX_POPULAR;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "comm") {
        if (pickerCat === "all") {
          appendSection("Popular Commodities & Commodity Indices");
          for (const s of [...POPULAR_COMMODITIES.slice(0, 6), COMMODITY_INDEX_DEFS[0], COMMODITY_INDEX_DEFS[3], COMMODITY_INDEX_DEFS[35]]) appendOpt(s);
        } else {
          appendSection(`Commodity Indices (${COMMODITY_INDEX_DEFS.length})`);
          for (const s of COMMODITY_INDEX_DEFS) appendOpt(s);
          for (const g of COMMODITY_GROUPS) {
            appendSection(`${g.title} (${g.items.length})`);
            for (const s of g.items) appendOpt(s);
          }
        }
      }
      if (pickerCat === "all" || pickerCat === "fut") {
        appendSection(pickerCat === "all" ? "Popular Futures" : "Popular Continuous Futures");
        const list = pickerCat === "all" ? FUT_POPULAR.slice(0, 5) : FUT_POPULAR;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "hl") {
        appendSection(pickerCat === "all" ? "Hyperliquid xyz (24/7 Perps)" : `Popular Hyperliquid xyz (${HL_XYZ_POPULAR.length})`);
        const list = pickerCat === "all" ? HL_XYZ_POPULAR.slice(0, 6) : HL_XYZ_POPULAR;
        for (const s of list) appendOpt(s);
      }
      if (pickerCat === "all" || pickerCat === "index") {
        appendSection("Sentiment & Breadth Indices");
        for (const s of SENTIMENT_INDEX_DEFS) appendOpt(s);
        appendOpt(CRYPTO_BENCH_DEFS[0]); // ALTSEASON
        appendSection(pickerCat === "all" ? "Crypto Benchmark & Institutional Indices" : `Crypto Benchmark & Institutional Indices (${CRYPTO_INST_INDEX_DEFS.length + CRYPTO_BENCH_DEFS.length - 1})`);
        const bList = pickerCat === "all"
          ? [CRYPTO_INST_INDEX_DEFS[0], CRYPTO_INST_INDEX_DEFS[2], CRYPTO_INST_INDEX_DEFS[4], CRYPTO_INST_INDEX_DEFS[6], CRYPTO_INST_INDEX_DEFS[10], CRYPTO_BENCH_DEFS[1]]
          : [...CRYPTO_INST_INDEX_DEFS, ...CRYPTO_BENCH_DEFS.slice(1)];
        for (const s of bList) appendOpt(s);
        appendSection(getIndicesRaw().length > 0 ? `Crypto Market Cap & Dominance (${INDEX_DEFS.length})` : "Crypto Indices (no CSV)");
        const cList = pickerCat === "all"
          ? [INDEX_DEFS[0], INDEX_DEFS[1], INDEX_DEFS[2], INDEX_DEFS[6], INDEX_DEFS[12], INDEX_DEFS[13], INDEX_DEFS[14], INDEX_DEFS[17]]
          : INDEX_DEFS;
        for (const s of cList) appendOpt(s);
        appendSection("Crypto DeFi & On-Chain Indices");
        const dList = pickerCat === "all" ? DEFI_INDEX_DEFS.slice(0, 2) : DEFI_INDEX_DEFS;
        for (const s of dList) appendOpt(s);
        appendSection("US Market & Dollar Indices");
        const uList = pickerCat === "all" ? US_INDEX_DEFS.slice(0, 4).concat([US_INDEX_DEFS[US_INDEX_DEFS.length - 1]]) : US_INDEX_DEFS;
        for (const s of uList) appendOpt(s);
        appendSection(`Commodity Indices (${COMMODITY_INDEX_DEFS.length})`);
        const cmList = pickerCat === "all"
          ? [COMMODITY_INDEX_DEFS[0], COMMODITY_INDEX_DEFS[3], COMMODITY_INDEX_DEFS[6], COMMODITY_INDEX_DEFS[7], COMMODITY_INDEX_DEFS[8], COMMODITY_INDEX_DEFS[9], COMMODITY_INDEX_DEFS[35]]
          : COMMODITY_INDEX_DEFS;
        for (const s of cmList) appendOpt(s);
        if (pickerCat === "all") {
          appendSection("Global Market Indices (CN / HK / JP / KR / DE)");
          for (const s of [
            CN_INDEX_DEFS[0], CN_INDEX_DEFS[1], HK_INDEX_DEFS[0], HK_INDEX_DEFS[1],
            JP_INDEX_DEFS[0], JP_INDEX_DEFS[1], KR_INDEX_DEFS[0], KR_INDEX_DEFS[2],
            DE_INDEX_DEFS[0],
          ]) appendOpt(s);
        } else {
          appendSection(`China Indices (${CN_INDEX_DEFS.length})`);
          for (const s of CN_INDEX_DEFS) appendOpt(s);
          appendSection(`Hong Kong Indices (${HK_INDEX_DEFS.length})`);
          for (const s of HK_INDEX_DEFS) appendOpt(s);
          appendSection(`Japan Indices (${JP_INDEX_DEFS.length})`);
          for (const s of JP_INDEX_DEFS) appendOpt(s);
          appendSection(`South Korea Indices (${KR_INDEX_DEFS.length})`);
          for (const s of KR_INDEX_DEFS) appendOpt(s);
          appendSection(`Germany Indices (${DE_INDEX_DEFS.length})`);
          for (const s of DE_INDEX_DEFS) appendOpt(s);
        }
      }
      if (pickerCat === "crypto") {
        if (productsFetchState === "loaded") {
          appendSection(`All Coinbase USD (${POPULAR_COINS.length + allCoinbaseProducts.length})`);
          for (const s of allCoinbaseProducts) appendOpt(s);
        } else if (productsFetchState === "loading") {
          appendSection("All Coinbase USD (loading\u2026)");
        } else if (productsFetchState === "error") {
          appendSection("All Coinbase USD (offline \u2014 pinned shown)");
        }
      } else if (pickerCat === "stock") {
        appendSection(`All US Stocks & ETFs (${fmtUsd0.format(nStocks)} \u2014 type to search)`);
        for (let i = 0; i < Math.min(80, allUsStocks.length); i++) appendOpt(allUsStocks[i]);
      } else if (pickerCat === "hk") {
        appendSection(`All HKEX Stocks & ETFs (${fmtUsd0.format(nHk)} \u2014 type code or name)`);
        for (let i = 0; i < Math.min(80, allHkStocks.length); i++) appendOpt(allHkStocks[i]);
      } else if (pickerCat === "cn") {
        appendSection(`All China Stocks & ETFs (${fmtUsd0.format(nCn)} \u2014 SH/STAR/SZ/BJ)`);
        for (let i = 0; i < Math.min(80, allCnStocks.length); i++) appendOpt(allCnStocks[i]);
      } else if (pickerCat === "fx") {
        appendSection(`All Verified Forex (${nFx})`);
        for (const s of allFx) appendOpt(s);
      } else if (pickerCat === "fut") {
        appendSection(`More Futures (${nFut} total \u2014 type @CL.2 etc. for back months)`);
        for (const s of FUT_REST) appendOpt(s);
      } else if (pickerCat === "hl") {
        if (hlProductsFetchState === "loaded") {
          appendSection(`All Hyperliquid xyz (${HL_XYZ_POPULAR.length + allHlXyzSymbols.length} \u2014 sorted by 24h volume)`);
          for (const s of allHlXyzSymbols) appendOpt(s);
        } else if (hlProductsFetchState === "loading") {
          appendSection("All Hyperliquid xyz (loading\u2026)");
        } else if (hlProductsFetchState === "error") {
          appendSection("All Hyperliquid xyz (offline \u2014 popular shown)");
        }
      } else if (pickerCat === "all") {
        const nCrypto = productsFetchState === "loaded" ? `${POPULAR_COINS.length + allCoinbaseProducts.length}` : `${POPULAR_COINS.length}+`;
        appendSection(`Search ${nCrypto} crypto, ${fmtUsd0.format(nStocks)} US, ${fmtUsd0.format(nHk)} HK, ${fmtUsd0.format(nCn)} CN`);
      }
      pickerSelIdx = Math.max(0, pickerItems.findIndex((it) => it.sym.id === activeSymbol.id));
    } else {
      const upperRaw = raw.toUpperCase();
      const wantCrypto = upperRaw.includes("-USD") || upperRaw.includes("/USD");
      const wantHl = /^(?:XYZ|HL):/i.test(upperRaw);
      const wantFut = upperRaw.includes("!") || upperRaw.endsWith("=F") || upperRaw.startsWith("@");
      const wantFx = upperRaw.endsWith("=") || (/^[A-Z]{3}\/[A-Z]{3}$/.test(upperRaw) && FX_BY_PAIR.has(upperRaw.replace("/", "")));
      const wantHk = /\.(HK)$|-HK$|^HK:|^HKEX:/.test(upperRaw);
      const wantCn = /\.(SS|SH|SZ|BJ)$|-CN$|^(SH|SS|SZ|BJ|CN):/.test(upperRaw);
      const onlyHl = wantHl && pickerCat === "all";
      const onlyFut = wantFut && pickerCat === "all";
      const onlyFx = upperRaw.endsWith("=") && pickerCat === "all";
      const onlyHk = wantHk && pickerCat === "all";
      const onlyCn = wantCn && pickerCat === "all";
      if ((wantHl || pickerCat === "hl") && typeof loadHlXyzProducts === "function" && (hlProductsFetchState === "idle" || hlProductsFetchState === "error")) {
        loadHlXyzProducts();
      }
      const hasCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(raw);
      const hlCleanRaw = wantHl ? upperRaw.replace(/^(?:XYZ|HL):/, "") : upperRaw;
      const q = normNoDot(hlCleanRaw);
      const qDot = normQuery(hlCleanRaw.replace(/[-$]/g, "."));
      const qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q;
      const qLower = (wantHl ? hlCleanRaw : raw).toLowerCase();
      const qUp = hlCleanRaw;
      const buckets = [[], [], [], []];
      const MAX_B3 = 120;
      const seen = new Set();
      const seenCnbc = new Set();
      let hasExactStock = false;
      let hasExactCryptoOrIdx = false;
      let hasExactFxOrFut = false;
      let hasExactHl = false;
      const addPool = (pool, tier) => {
        const skipWeak = buckets[0].length + buckets[1].length + buckets[2].length >= 100;
        for (let i = 0; i < pool.length; i++) {
          const s = pool[i];
          if (seen.has(s.id)) continue;
          let sc = matchScore(s, q, qDot, qBase, qLower, wantCrypto, hasCjk, qUp);
          if (sc < 0 && s.kind === "fut" && s.exactKeys && s.exactKeys.includes(upperRaw)) sc = 0;
          if (sc < 0 && s.kind === "fx" && s.cnbcSym === upperRaw) sc = 0;
          if (sc < 0 && s.market === "hk" && s.cnbcSym === upperRaw) sc = 0;
          if (sc < 0 && s.provider === "hyperliquid" && wantHl && (!hlCleanRaw || s.hlRaw.startsWith(hlCleanRaw))) {
            sc = s.hlRaw === hlCleanRaw ? 0 : 1;
          }
          if (sc >= 0) {
            if (sc === 3 && (skipWeak || buckets[3].length >= MAX_B3)) continue;
            seen.add(s.id);
            let adjTier = tier;
            if (wantHl && s.provider === "hyperliquid") adjTier = -1;
            if (wantFut && s.kind === "fut") adjTier = -1;
            if (wantFx && s.kind === "fx") adjTier = -1;
            if (wantHk && s.market === "hk") adjTier = -1;
            if (wantCn && s.market === "cn") adjTier = -1;
            if (sc === 0) {
              if (s.provider === "hyperliquid" && q && s.hlRaw === q) hasExactHl = true;
              else if (s.kind === "stock" && q && (s.ticker === qDot || s.ticker === q || s.code === q)) hasExactStock = true;
              else if (s.kind === "fx" || s.kind === "fut") hasExactFxOrFut = true;
              else hasExactCryptoOrIdx = true;
            }
            buckets[sc].push({ s, sc, tier: adjTier, len: s.label.length });
          }
        }
      };
      const allowAll = !onlyHl && !onlyFut && !onlyFx && !onlyHk && !onlyCn;
      if ((allowAll || onlyHk || onlyCn) && (pickerCat === "all" || pickerCat === "index")) {
        if (allowAll) {
          addPool(SENTIMENT_INDEX_DEFS, 0);
          addPool(CRYPTO_BENCH_DEFS, 0);
          addPool(CRYPTO_INST_INDEX_DEFS, 0);
          addPool(DEFI_INDEX_DEFS, 0);
          addPool(INDEX_DEFS, 0);
          addPool(US_INDEX_DEFS, 0);
          addPool(COMMODITY_INDEX_DEFS, 0);
        }
        addPool(GLOBAL_INDEX_DEFS, 0);
      }
      if ((allowAll || onlyFut || onlyFx) && pickerCat === "comm") {
        addPool(ALL_COMMODITY_ITEMS, 0);
        addPool(COMMODITY_INDEX_DEFS, 1);
      }
      if (allowAll && pickerCat === "crypto") {
        addPool([SENTIMENT_INDEX_DEFS[0], ...CRYPTO_BENCH_DEFS, ...CRYPTO_INST_INDEX_DEFS, ...DEFI_INDEX_DEFS, ...INDEX_DEFS], 1);
      }
      if (allowAll && pickerCat === "stock") {
        addPool([SENTIMENT_INDEX_DEFS[1]], 1);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "crypto")) {
        addPool(POPULAR_COINS, 1);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "stock")) {
        addPool(POPULAR_STOCKS, 2);
      }
      if ((allowAll || onlyHk) && (pickerCat === "all" || pickerCat === "hk")) {
        addPool(POPULAR_HK_STOCKS, 2);
      }
      if ((allowAll || onlyCn) && (pickerCat === "all" || pickerCat === "cn")) {
        addPool(POPULAR_CN_STOCKS, 2);
      }
      if ((allowAll || onlyFx) && (pickerCat === "all" || pickerCat === "fx")) {
        addPool(FX_POPULAR, 2);
      }
      if ((allowAll || onlyFut) && (pickerCat === "all" || pickerCat === "fut")) {
        addPool(FUT_POPULAR, 2);
      }
      if ((allowAll || onlyHl) && (pickerCat === "all" || pickerCat === "hl")) {
        addPool(HL_XYZ_POPULAR, 2);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "crypto")) {
        addPool(allCoinbaseProducts, 3);
      }
      if ((allowAll || onlyHl) && (pickerCat === "all" || pickerCat === "hl")) {
        addPool(allHlXyzSymbols, 3);
      }
      if ((allowAll || onlyFx) && (pickerCat === "all" || pickerCat === "fx")) {
        addPool(allFx, 3);
      }
      if ((allowAll || onlyFut) && (pickerCat === "all" || pickerCat === "fut")) {
        addPool(FUT_REST, 3);
      }
      if (allowAll && (pickerCat === "all" || pickerCat === "stock")) {
        addPool(allUsStocks, 4);
      }
      if ((allowAll || onlyHk) && (pickerCat === "all" || pickerCat === "hk")) {
        addPool(allHkStocks, 4);
      }
      if ((allowAll || onlyCn) && (pickerCat === "all" || pickerCat === "cn")) {
        addPool(allCnStocks, 4);
      }
      const cmpBucket = (a, b) => a.tier - b.tier || a.len - b.len || (a.s.label < b.s.label ? -1 : 1);
      const shown = [];
      for (let b = 0; b < 4 && shown.length < 100; b++) {
        if (!buckets[b].length) continue;
        buckets[b].sort(cmpBucket);
        const take = Math.min(buckets[b].length, 100 - shown.length);
        for (let k = 0; k < take; k++) shown.push(buckets[b][k]);
      }
      for (const item of shown) {
        appendOpt(item.s);
        if (item.s.cnbcSym) seenCnbc.add(item.s.cnbcSym.toUpperCase());
      }

      // Direct HK/CN ticker quick-load for unlisted/new IPOs (e.g. 9999.HK, 688999.SS, 301999.SZ, 920999.BJ).
      if ((wantHk || wantCn || (pickerCat === "hk" && /^\d{1,5}$/.test(upperRaw)) || (pickerCat === "cn" && /^\d{6}$/.test(upperRaw)))) {
        const directHk = wantHk || pickerCat === "hk" ? getOrCreateDynamicHkStock(upperRaw.replace(/^(HK|HKEX):/i, "")) : null;
        const directCn = !directHk ? lookupHkOrCn(upperRaw) : null;
        const cand = directHk || directCn;
        if (cand && !seen.has(cand.id)) {
          appendOpt(cand, () => setSymbol(cand.id));
          seen.add(cand.id);
          hasExactStock = true;
        }
      }

      // Direct back-month / raw CNBC RIC quick-load (e.g. @CL.2 or XAU=).
      const isDirectCnbc = (/^@[A-Z0-9]{1,8}\.\d+$/.test(upperRaw) || /^[A-Z]{3,6}=$/.test(upperRaw));
      if (isDirectCnbc && !seenCnbc.has(upperRaw)) {
        const dynSym = {
          id: `CNBC:${upperRaw}`,
          label: upperRaw,
          desc: upperRaw.startsWith("@") ? "Load futures contract from CNBC" : "Load FX pair from CNBC",
          tag: upperRaw.startsWith("@") ? "FUT" : "FX",
        };
        appendOpt(dynSym, () => {
          const entry = getOrCreateDynamicCnbc(upperRaw);
          if (entry) setSymbol(entry.id);
        });
        seenCnbc.add(upperRaw);
      }

      // Direct Hyperliquid xyz quick-load (e.g. xyz:NVDA, xyz:OPENAI, or inside HL xyz tab)
      if ((wantHl || pickerCat === "hl") && !hasExactHl && /^[A-Z0-9]{1,16}$/.test(hlCleanRaw)) {
        const dynHl = {
          id: `XYZ:${hlCleanRaw}`,
          label: `xyz:${hlCleanRaw}`,
          desc: "Load 24/7 perpetual from Hyperliquid xyz",
          tag: "HL XYZ",
        };
        if (!seen.has(dynHl.id)) {
          appendOpt(dynHl, () => {
            const entry = getOrCreateDynamicHlXyz(hlCleanRaw);
            if (entry) setSymbol(entry.id);
          });
          seen.add(dynHl.id);
        }
      }

      // Allow trying any unlisted/new US ticker directly on CNBC.
      const suppressTry = wantHl || wantCrypto || wantFut || wantFx || wantHk || wantCn || hasCjk || hasExactFxOrFut ||
        (pickerCat === "all" && hasExactCryptoOrIdx && (q.endsWith("USD") || upperRaw.length > 5));
      if (
        (pickerCat === "all" || pickerCat === "stock") &&
        !suppressTry &&
        !hasExactStock &&
        /^[A-Z][A-Z0-9.\-$]{0,6}$/.test(upperRaw) &&
        !upperRaw.startsWith("TOTAL") &&
        !SYMBOL_BY_ID.has("." + upperRaw)
      ) {
        const cleanT = upperRaw.replace(/[-$]/g, ".");
        const trySym = { id: `US:${cleanT}`, label: cleanT, desc: "Try loading US ticker from CNBC", tag: "CNBC" };
        appendOpt(trySym, () => {
          const dyn = getOrCreateDynamicStock(cleanT);
          setSymbol(dyn.id);
        });
      }

      // Live CNBC symlookup fallback for additional FX pairs, back-month futures, and indices.
      const allowLookup = raw.length >= 2 && !hasCjk && !wantHk && !wantCn && (pickerCat === "all" || pickerCat === "fx" || pickerCat === "fut" || pickerCat === "index");
      if (allowLookup) {
        if (!fromLookup) scheduleCnbcLookup(raw);
        if (cnbcLookupQuery === upperRaw && cnbcLookupState === "done" && cnbcLookupResults.length) {
          const extraHits = cnbcLookupResults.filter((h) => {
            if (seenCnbc.has(h.symbolName)) return false;
            if (pickerCat !== "all" && h.cat !== pickerCat) return false;
            return true;
          }).slice(0, 12);
          if (extraHits.length) {
            appendSection("More on CNBC (live lookup)");
            for (const h of extraHits) {
              const preview = {
                id: `CNBC:${h.symbolName}`,
                label: h.symbolName,
                desc: h.companyName || h.symbolName,
                tag: h.cat === "fx" ? "FX" : h.cat === "fut" ? "FUT" : "INDEX",
              };
              appendOpt(preview, () => {
                const entry = getOrCreateDynamicCnbc(h.symbolName, h.companyName, h.exchangeName, h.issueType);
                if (entry) setSymbol(entry.id);
              });
            }
          }
        }
      } else {
        cancelCnbcLookup(true);
      }

      if (!pickerItems.length) {
        const empty = document.createElement("div");
        empty.className = "sym-empty";
        empty.textContent = (productsFetchState === "loading" || (allowLookup && cnbcLookupState === "loading"))
          ? "Searching markets\u2026"
          : `No matches for "${raw}"`;
        symList.appendChild(empty);
        pickerSelIdx = -1;
        return;
      }
      pickerSelIdx = fromLookup ? Math.min(Math.max(0, prevSel), pickerItems.length - 1) : 0;
    }
    symList.appendChild(listFrag);
    updatePickerHighlight(false);
  }

  function updatePickerHighlight(scroll) {
    const opts = symList.querySelectorAll(".sym-opt");
    opts.forEach((el, i) => {
      const on = i === pickerSelIdx;
      el.classList.toggle("sel", on);
      if (on && scroll) el.scrollIntoView({ block: "nearest" });
    });
  }

  let symPopOpenedAt = 0;

  function openSymbolPicker() {
    if (pickerOpen) {
      symSearch.focus();
      symSearch.select();
      return;
    }
    pickerOpen = true;
    symPopOpenedAt = performance.now();
    symPop.hidden = false;
    symBtn.setAttribute("aria-expanded", "true");
    symSearch.value = "";
    if (productsFetchState === "idle" || productsFetchState === "error") {
      loadCoinbaseProducts();
    }
    if (typeof loadHlXyzProducts === "function" && (hlProductsFetchState === "idle" || hlProductsFetchState === "error")) {
      loadHlXyzProducts();
    }
    renderSymbolList();
    symSearch.focus();
  }

  if (symPop) {
    symPop.addEventListener("click", (e) => {
      if (e.isTrusted && performance.now() - symPopOpenedAt < 250) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  function closeSymbolPicker(restoreFocus = false) {
    if (!pickerOpen) return;
    pickerOpen = false;
    cancelCnbcLookup(false);
    symPop.hidden = true;
    symBtn.setAttribute("aria-expanded", "false");
    if (restoreFocus) symBtn.focus();
  }

  symBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    pickerOpen ? closeSymbolPicker() : openSymbolPicker();
  });

  symSearch.addEventListener("input", () => renderSymbolList(false));
  symSearch.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeSymbolPicker(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (pickerItems.length) {
        pickerSelIdx = (pickerSelIdx + 1) % pickerItems.length;
        updatePickerHighlight(true);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (pickerItems.length) {
        pickerSelIdx = (pickerSelIdx - 1 + pickerItems.length) % pickerItems.length;
        updatePickerHighlight(true);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (pickerSelIdx >= 0 && pickerItems[pickerSelIdx]) {
        const it = pickerItems[pickerSelIdx];
        if (it.onPick) it.onPick();
        else setSymbol(it.sym.id);
      }
    }
  });

  document.addEventListener("pointerdown", (e) => {
    if (pickerOpen && !symWrap.contains(e.target)) closeSymbolPicker();
  });

  function isIndexLike(raw) {
    const d = normQuery(raw);
    return d.endsWith(".D") || d.endsWith(".M") || d.endsWith(".TVL") || d.endsWith(".VOL") || d === "STABLES" || d === "STABLECOINS" || d === "OTHERS" || d === "ALTSEASON" || d === "CMC100" || d === "CMC20" || d.includes("FNG") || d.includes("FEARGREED");
  }

  function resolveInitialSymbol(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return SYMBOL_BY_ID.get("BTC-USD");
    const upper = trimmed.toUpperCase();
    if (SYMBOL_BY_ID.has(upper)) return SYMBOL_BY_ID.get(upper);
    if (upper.startsWith("XYZ:") || upper.startsWith("HL:")) {
      const hl = getOrCreateDynamicHlXyz(upper);
      if (hl) return hl;
    }
    if (upper.startsWith("US:")) {
      const rest = upper.slice(3).trim();
      const dyn = rest ? getOrCreateDynamicStock(rest) : null;
      return dyn || SYMBOL_BY_ID.get("BTC-USD");
    }
    const ff = lookupFxOrFut(upper);
    if (ff) return ff;
    const hc = lookupHkOrCn(upper);
    if (hc) return hc;
    const q = normNoDot(upper);
    const qDot = normQuery(upper.replace(/[-$]/g, "."));
    if (upper === ".DAX" || upper === "^GDAXI") return SYMBOL_BY_ID.get(".GDAXI");
    for (const s of GLOBAL_INDEX_DEFS) {
      if ((q && (s.label === q || s.id === upper || s.id === "." + q)) || (s.aliases && s.aliases.some((a) => (q && a === q) || a === upper))) return s;
    }
    if (!q) return SYMBOL_BY_ID.get("BTC-USD");
    if (upper.startsWith(".") || upper.startsWith("^")) {
      const stripped = q;
      if (SYMBOL_BY_ID.has("." + stripped)) return SYMBOL_BY_ID.get("." + stripped);
      const u = US_INDEX_DEFS.find((s) => s.label === stripped || (s.aliases && s.aliases.includes(stripped)));
      if (u) return u;
    }
    for (const s of US_INDEX_DEFS) {
      if (s.label === q || (s.aliases && s.aliases.includes(q))) return s;
    }
    for (const s of SENTIMENT_INDEX_DEFS) {
      if (normNoDot(s.id) === q || normNoDot(s.label) === q || s.id === upper || (s.aliases && s.aliases.includes(q))) return s;
    }
    for (const grp of [CRYPTO_BENCH_DEFS, CRYPTO_INST_INDEX_DEFS, DEFI_INDEX_DEFS, COMMODITY_INDEX_DEFS]) {
      for (const s of grp) {
        if (normNoDot(s.id) === q || normNoDot(s.label) === q || s.id === upper || s.id === "." + q || (s.aliases && s.aliases.includes(q))) return s;
      }
    }
    for (const s of INDEX_DEFS) {
      if (normNoDot(s.id) === q || (s.aliases && s.aliases.includes(q))) return s;
    }
    const explicitCrypto = upper.includes("-USD") || upper.includes("/USD");
    const qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q;
    if (explicitCrypto) {
      if (SYMBOL_BY_ID.has(`${qBase}-USD`)) return SYMBOL_BY_ID.get(`${qBase}-USD`);
      if (/^[A-Z0-9]{1,12}$/.test(qBase)) {
        const dyn = makeSpot(qBase, `${qBase}/USD`);
        SYMBOL_BY_ID.set(dyn.id, dyn);
        return dyn;
      }
      return SYMBOL_BY_ID.get("BTC-USD");
    }
    for (const s of POPULAR_COINS) {
      if (s.base === q || s.base === qBase || (s.aliases && s.aliases.some((a) => a === q || a === qBase))) return s;
    }
    const stock = lookupUsStock(upper);
    if (stock) return stock;
    if (q.endsWith("USD") && q.length > 3 && /^[A-Z0-9]{1,12}$/.test(qBase)) {
      const dyn = makeSpot(qBase, `${qBase}/USD`);
      SYMBOL_BY_ID.set(dyn.id, dyn);
      return dyn;
    }
    if (/^[A-Z][A-Z0-9.]{0,11}$/.test(qDot) && !q.startsWith("TOTAL") && !isIndexLike(upper)) {
      return getOrCreateDynamicStock(qDot);
    }
    return SYMBOL_BY_ID.get("BTC-USD");
  }

  function urlTokenForSymbol(sym) {
    if (sym.kind === "stock") {
      if (sym.market === "hk" || sym.market === "cn") return sym.ticker;
      return POPULAR_BASES.has(sym.ticker) ? sym.id : sym.ticker;
    }
    if (sym.kind === "stock_idx") return sym.id.startsWith("CNBC:") ? sym.id : sym.label;
    if (sym.kind === "fx" && !sym.id.startsWith("CNBC:")) return sym.pair;
    if (sym.kind === "fut" && !sym.id.startsWith("CNBC:")) return sym.label;
    return sym.id;
  }

  const DEFAULT_SYMBOL_ID = resolveInitialSymbol(DEFAULT_SYMBOL).id;

  function readSymbolFromUrl() {
    try {
      const rawHash = (window.location.hash || "").replace(/^#/, "").trim();
      if (rawHash) {
        if (rawHash.toUpperCase() === "BLIND") return "";
        const decoded = decodeURIComponent(rawHash);
        if (decoded.includes("=")) {
          const params = new URLSearchParams(decoded);
          const v = params.get("symbol") || params.get("s") || params.get("pair");
          if (v && v.trim()) return v.trim();
        }
        return decoded;
      }
      if (window.location.search) {
        const params = new URLSearchParams(window.location.search);
        const v = params.get("symbol") || params.get("s") || params.get("pair");
        if (v && v.trim()) return v.trim();
      }
    } catch (_) {}
    return "";
  }

  function writeSymbolToUrl(sym) {
    if (!sym) return;
    try {
      const params = new URLSearchParams(window.location.search || "");
      const hasQuerySym = Boolean(params.get("symbol") || params.get("s") || params.get("pair"));
      let wantHash;
      let encTok;
      if (replayBlind || replaySwitchingSym) {
        encTok = "BLIND";
        wantHash = "#BLIND";
      } else {
        const tok = urlTokenForSymbol(sym);
        encTok = encodeURIComponent(tok).replace(/%3A/gi, ":").replace(/%40/gi, "@");
        wantHash = sym.id === DEFAULT_SYMBOL_ID && !hasQuerySym ? "" : `#${encTok}`;
      }
      if ((window.location.hash || "") === wantHash) return;
      if (window.history && typeof window.history.replaceState === "function") {
        const target = wantHash || window.location.href.split("#")[0];
        window.history.replaceState(null, "", target);
        if ((window.location.hash || "") === wantHash) return;
      }
      window.location.hash = wantHash ? encTok : "";
    } catch (_) {}
  }

  function setSymbol(rawId, initial = false) {
    const sym = initial ? resolveInitialSymbol(rawId) : resolveSymbol(rawId);
    const wasPickerOpen = pickerOpen;
    closeSymbolPicker();
    if (symbolInitialized && activeSymbol && activeSymbol.id === sym.id) {
      if (wasPickerOpen && typeof isAndroidApp === "function" && isAndroidApp() && typeof setAndroidTab === "function") {
        setAndroidTab("chart");
      }
      return;
    }

    cancelDailyFetch();
    cancelHourlyFetch();
    if (syncAbort) {
      syncAbort.abort();
      syncAbort = null;
    }
    clearTimeout(rolloverTimer);
    clearTimeout(hourlyRolloverTimer);
    clearTimeout(idlePrefetchTimer);
    clearTimeout(batchRebuildTimer);
    bgClearTimeout(reconnectTimer);
    bgClearTimeout(cnbcPollTimer);
    bgClearTimeout(cryptoIdxTimer);
    bgClearTimeout(fngPollTimer);
    bgClearTimeout(quoteFlushTimer);
    rolloverTimer = hourlyRolloverTimer = idlePrefetchTimer = batchRebuildTimer = reconnectTimer = cnbcPollTimer = cryptoIdxTimer = fngPollTimer = quoteFlushTimer = null;
    pendingActiveQuote = null;
    displayedActiveQuote = null;
    lastQuoteFlushMs = 0;
    lastCnbcQuoteTsMs = 0;
    cnbcQuoteBackoff = 0;
    cnbcPollIsWatchdog = false;
    indicatorsDirty = false;

    if (symbolInitialized) flushProjTargetInput();
    saveActiveState();

    const prevSym = activeSymbol;
    const nextState = getOrCreateSymbolState(sym);
    activeSymbol = sym;
    activeState = nextState;
    DAILY = nextState.daily;
    HOURLY = nextState.hourly;
    dailyIndex = nextState.dailyIndex;
    hourlyIndex = nextState.hourlyIndex;
    dailyFullyLoaded = nextState.dailyFullyLoaded;
    hourlyEarliestTs = nextState.hourlyEarliestTs;
    hourlyLatestTs = nextState.hourlyLatestTs;
    hourlyExhausted = nextState.hourlyExhausted;
    lastDailyRestSyncMs = nextState.lastDailyRestSyncMs;
    lastHourlyRestSyncMs = nextState.lastHourlyRestSyncMs;
    lastSyncTime = nextState.lastSyncTime;
    lastTradeId = nextState.lastTradeId;
    dailyProgress = "";
    dailyError = "";
    hourlyProgress = "";
    hourlyError = "";
    symbolInitialized = true;

    // Preserve any fresh live quote already fetched for this symbol (e.g. in the watchlist)
    // so synchronous bar/IDB hydration never flashes a stale CHG% before the active feed ticks.
    if (!replayActive && !replaySwitchingSym && !replayBlind && _getWlLiveQuote) {
      const seedQ = _getWlLiveQuote(sym.id);
      if (seedQ) {
        const seeded = buildActiveQuote(seedQ.px, seedQ.prevClose, {
          pctOverride: Number.isFinite(seedQ.chgPct) ? seedQ.chgPct : undefined,
          ext: seedQ.ext,
          status: seedQ.status,
          src: "api",
          ts: seedQ.ts || Date.now(),
        });
        if (seeded) {
          displayedActiveQuote = seeded;
          lastQuoteFlushMs = Date.now();
        }
      }
    }

    if (replayBlind || replaySwitchingSym) {
      symLabelEl.textContent = "HIDDEN";
      symBtn.title = "Hidden symbol (Blind Replay) \u2014 click Reveal or Exit to show";
    } else {
      symLabelEl.textContent = sym.label;
      symBtn.title = `${sym.label} \u2014 ${sym.desc || sym.source} (click or press / to switch)`;
    }
    if (compareList.some((c) => c.sym.id === sym.id)) {
      compareList = compareList.filter((c) => c.sym.id !== sym.id);
      if (activeCompareAxisId === sym.id) activeCompareAxisId = compareList.length ? compareList[0].sym.id : null;
      if (typeof renderComparePills === "function") renderComparePills();
    }
    writeSymbolToUrl(sym);
    updateTzMeta();
    autoScale = true;
    if (compareList.length === 0) {
      if (sym.kind === "fng" && scaleMode === "log") scaleMode = "linear";
      else if (prevSym && prevSym.kind === "fng" && sym.kind !== "fng") scaleMode = loadSavedScaleMode();
    }
    if (_onSymbolChangedTv) _onSymbolChangedTv(sym, "before");

    if (!jumpingToNote) pendingFocusNote = null;
    loadProjForActiveSymbol(sym.id);
    const tradeTf = (pendingFocusTrade && pendingFocusTrade.symId === sym.id && pendingFocusTrade.tf && TF_META[pendingFocusTrade.tf])
      ? pendingFocusTrade.tf
      : null;
    const desiredTf = tradeTf || timeframe;
    const nextTf = replaySwitchingSym || (!hasHourlyData(sym) && isHourly(desiredTf)) ? "1D" : desiredTf;
    setTimeframe(nextTf);
    if (needsDivAdjust(sym)) {
      if (adjDiv) {
        ensureDividends(sym.id);
        if (isHourly(nextTf) && !dailyFullyLoaded && !dailyAbort) {
          ensureDailyHistory(sym.id);
        }
      }
    }
    syncAdjBtn();
    if (REAL_N === 0) {
      lastReadoutHtml = "";
      readoutEl.innerHTML = `<span class="date">${replayLoading || replayBlind ? "Loading blind replay\u2026" : (!isSpotSymbol(sym) && !(isHourly(nextTf) && hasHourlyData(sym)) ? "Unavailable" : `Loading ${sym.label} ${nextTf}\u2026`)}</span>`;
    }
    if (maPop && !maPop.hidden) syncMaPopUi(true);
    if (_onSymbolChangedTv) _onSymbolChangedTv(sym, "after");

    if (hasLiveFeed(sym)) {
      liveBtn.disabled = false;
      if (isPollSymbol(sym) || isHyperliquidSymbol(sym) || isIndexSymbol(sym) || isFngSymbol(sym)) {
        bgClearTimeout(reconcileTimer);
        reconcileTimer = null;
        closeWs();
      }
      if (liveEnabled && !replaySwitchingSym) {
        if (DAILY.length === 0 && !isHourly(nextTf) && !isIndexSymbol(sym)) {
          if (isCoinbaseSymbol(sym)) ensureReconcileTimer();
          setLiveStatus("syncing", "Syncing", `Loading ${sym.label} from ${sym.source}...`);
        } else {
          startLive();
        }
      } else if (!replaySwitchingSym) {
        const last = lastSyncTime || (isIndexSymbol(sym) ? "embedded CSV" : "cache");
        setLiveStatus("paused", "Paused", `Live sync paused \u00b7 Last synced ${last} \u00b7 Click to resume`);
      }
    } else {
      suspendLiveForIndex();
    }
    refreshTitle(true);
    if (wasPickerOpen && typeof isAndroidApp === "function" && isAndroidApp() && typeof setAndroidTab === "function") {
      setAndroidTab("chart");
    }
    if (typeof syncAndroidChartBar === "function") syncAndroidChartBar();
    scheduleDraw();
  }

  window.addEventListener("hashchange", () => {
    if (replayBlind && (window.location.hash || "").toUpperCase() === "#BLIND") return;
    setSymbol(readSymbolFromUrl() || DEFAULT_SYMBOL, true);
  });
