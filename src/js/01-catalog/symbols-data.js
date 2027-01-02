  // --- Symbol catalog (Coinbase USD spot + embedded crypto indices + US stocks/indices via CNBC) ---
  const EXCH_LABEL = { Q: "NASDAQ", N: "NYSE", P: "ARCA", Z: "CBOE", A: "AMEX", V: "IEX", F: "US" };

  const INDEX_DEFS = [
    { id: "TOTAL",     label: "TOTAL",     tvSym: "CRYPTOCAP:TOTAL",      provider: "index", kind: "mcap", volUnit: "USD", source: "CMC",                  tag: "INDEX", desc: "Total Crypto Market Cap",                     aliases: ["TOTALMCAP", "MCAP"] },
    { id: "TOTALES",   label: "TOTALES",   tvSym: "CRYPTOCAP:TOTALES",    provider: "index", kind: "mcap", volUnit: "USD", source: "CMC \u00b7 DefiLlama", tag: "INDEX", desc: "Total Market Cap Excl. Stablecoins",          aliases: ["TOTALE", "TOTALEXS", "TOTALEXCLSTABLES"] },
    { id: "TOTAL2",    label: "TOTAL2",    tvSym: "CRYPTOCAP:TOTAL2",     provider: "index", kind: "mcap", volUnit: "USD", source: "CMC",                  tag: "INDEX", desc: "Total Market Cap Excl. BTC",                  aliases: ["ALTS", "ALTMCAP"] },
    { id: "TOTAL2ES",  label: "TOTAL2ES",  tvSym: "CRYPTOCAP:TOTAL2ES",   provider: "index", kind: "mcap", volUnit: "USD", source: "CMC \u00b7 DefiLlama", tag: "INDEX", desc: "Market Cap Excl. BTC & Stablecoins",          aliases: ["TOTAL2E", "TOTAL2EXS"] },
    { id: "TOTAL3",    label: "TOTAL3",    tvSym: "CRYPTOCAP:TOTAL3",     provider: "index", kind: "mcap", volUnit: "USD", source: "CMC",                  tag: "INDEX", desc: "Total Market Cap Excl. BTC & ETH",            aliases: [] },
    { id: "TOTAL3ES",  label: "TOTAL3ES",  tvSym: "CRYPTOCAP:TOTAL3ES",   provider: "index", kind: "mcap", volUnit: "USD", source: "CMC \u00b7 DefiLlama", tag: "INDEX", desc: "Market Cap Excl. BTC, ETH & Stables",         aliases: ["TOTAL3E", "TOTAL3EXS"] },
    { id: "OTHERS",    label: "OTHERS",    tvSym: "CRYPTOCAP:OTHERS",     provider: "index", kind: "mcap", volUnit: "",    source: "CMC",                  tag: "INDEX", desc: "Total Market Cap Excl. Top 10",               aliases: ["OTHERSMCAP", "ALTSOTHERS"] },
    { id: "BTC.M",     label: "BTC.M",     tvSym: "CRYPTOCAP:BTC",        provider: "index", kind: "mcap", volUnit: "",    source: "CMC",                  tag: "INDEX", desc: "Bitcoin Market Cap ($)",                      aliases: ["BTCMCAP", "BTCCAP", "BTCMARKETCAP"] },
    { id: "ETH.M",     label: "ETH.M",     tvSym: "CRYPTOCAP:ETH",        provider: "index", kind: "mcap", volUnit: "",    source: "CMC",                  tag: "INDEX", desc: "Ethereum Market Cap ($)",                     aliases: ["ETHMCAP", "ETHCAP", "ETHMARKETCAP"] },
    { id: "STABLES",   label: "STABLES",   tvSym: "CRYPTOCAP:STABLE.C",   provider: "index", kind: "mcap", volUnit: "",    source: "DefiLlama",            tag: "INDEX", desc: "Tracked Stablecoin Supply ($)",               aliases: ["STABLECOINS", "STABLE", "STABLEC"] },
    { id: "USDT.M",    label: "USDT.M",    tvSym: "CRYPTOCAP:USDT",       provider: "index", kind: "mcap", volUnit: "",    source: "DefiLlama",            tag: "INDEX", desc: "Tether (USDT) Market Cap ($)",                aliases: ["USDTMCAP", "USDTCAP", "TETHERCAP"] },
    { id: "USDC.M",    label: "USDC.M",    tvSym: "CRYPTOCAP:USDC",       provider: "index", kind: "mcap", volUnit: "",    source: "DefiLlama",            tag: "INDEX", desc: "USD Coin (USDC) Market Cap ($)",              aliases: ["USDCMCAP", "USDCCAP"] },
    { id: "BTC.D",     label: "BTC.D",     tvSym: "CRYPTOCAP:BTC.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Bitcoin Dominance (%)",                       aliases: ["BTCD", "BTCDOM"] },
    { id: "ETH.D",     label: "ETH.D",     tvSym: "CRYPTOCAP:ETH.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Ethereum Dominance (%)",                      aliases: ["ETHD", "ETHDOM"] },
    { id: "OTHERS.D",  label: "OTHERS.D",  tvSym: "CRYPTOCAP:OTHERS.D",   provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Altcoins Excl. Top 10 Dominance (%)",         aliases: ["OTHERSD", "OTHERSDOM"] },
    { id: "STABLES.D", label: "STABLES.D", tvSym: "CRYPTOCAP:STABLE.C.D", provider: "index", kind: "pct",  volUnit: "",    source: "CMC \u00b7 DefiLlama", tag: "DOM",   desc: "Stablecoins Dominance (%)",                   aliases: ["STABLESD", "STABLECD", "STABLEDOM"] },
    { id: "TOTALES.D", label: "TOTALES.D", tvSym: "CRYPTOCAP:TOTALES.D",  provider: "index", kind: "pct",  volUnit: "",    source: "CMC \u00b7 DefiLlama", tag: "DOM",   desc: "Crypto Excl. Stablecoins Dominance (%)",      aliases: ["TOTALESD"] },
    { id: "USDT.D",    label: "USDT.D",    tvSym: "CRYPTOCAP:USDT.D",     provider: "index", kind: "pct",  volUnit: "",    source: "CMC \u00b7 DefiLlama", tag: "DOM",   desc: "Tether (USDT) Dominance (%)",                 aliases: ["USDTD", "USDTDOM", "TETHERDOM"] },
    { id: "USDC.D",    label: "USDC.D",    tvSym: "CRYPTOCAP:USDC.D",     provider: "index", kind: "pct",  volUnit: "",    source: "CMC \u00b7 DefiLlama", tag: "DOM",   desc: "USD Coin (USDC) Dominance (%)",               aliases: ["USDCD", "USDCDOM"] },
    { id: "SOL.D",     label: "SOL.D",     tvSym: "CRYPTOCAP:SOL.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Solana (SOL) Dominance (%)",                  aliases: ["SOLD", "SOLDOM"] },
    { id: "BNB.D",     label: "BNB.D",     tvSym: "CRYPTOCAP:BNB.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "BNB Dominance (%)",                           aliases: ["BNBD", "BNBDOM"] },
    { id: "XRP.D",     label: "XRP.D",     tvSym: "CRYPTOCAP:XRP.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "XRP Dominance (%)",                           aliases: ["XRPD", "XRPDOM"] },
    { id: "DOGE.D",    label: "DOGE.D",    tvSym: "CRYPTOCAP:DOGE.D",     provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Dogecoin (DOGE) Dominance (%)",               aliases: ["DOGED", "DOGEDOM"] },
    { id: "TRX.D",     label: "TRX.D",     tvSym: "CRYPTOCAP:TRX.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "TRON (TRX) Dominance (%)",                    aliases: ["TRXD", "TRXDOM"] },
    { id: "ADA.D",     label: "ADA.D",     tvSym: "CRYPTOCAP:ADA.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Cardano (ADA) Dominance (%)",                 aliases: ["ADAD", "ADADOM"] },
    { id: "LINK.D",    label: "LINK.D",    tvSym: "CRYPTOCAP:LINK.D",     provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Chainlink (LINK) Dominance (%)",              aliases: ["LINKD", "LINKDOM"] },
    { id: "AVAX.D",    label: "AVAX.D",    tvSym: "CRYPTOCAP:AVAX.D",     provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Avalanche (AVAX) Dominance (%)",              aliases: ["AVAXD", "AVAXDOM"] },
    { id: "LTC.D",     label: "LTC.D",     tvSym: "CRYPTOCAP:LTC.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Litecoin (LTC) Dominance (%)",                aliases: ["LTCD", "LTCDOM"] },
    { id: "BCH.D",     label: "BCH.D",     tvSym: "CRYPTOCAP:BCH.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Bitcoin Cash (BCH) Dominance (%)",            aliases: ["BCHD", "BCHDOM"] },
    { id: "SUI.D",     label: "SUI.D",     tvSym: "CRYPTOCAP:SUI.D",      provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Sui (SUI) Dominance (%)",                     aliases: ["SUID", "SUIDOM"] },
    { id: "SHIB.D",    label: "SHIB.D",    tvSym: "CRYPTOCAP:SHIB.D",     provider: "index", kind: "pct",  volUnit: "",    source: "CMC",                  tag: "DOM",   desc: "Shiba Inu (SHIB) Dominance (%)",              aliases: ["SHIBD", "SHIBDOM"] },
  ];

  const CRYPTO_BENCH_DEFS = [
    { id: "ALTSEASON", label: "ALTSEASON", provider: "index", benchCol: 1, kind: "fng", fngBandMode: "altseason", crypto7d: true, volUnit: "", dec: 0, source: "CoinMarketCap", tag: "BREADTH",    desc: "CMC Altcoin Season Index (0\u2013100)",        aliases: ["ALTCOINSEASON", "ALTINDEX", "ASI"] },
    { id: "CMC100",    label: "CMC100",    provider: "index", benchCol: 2, kind: "stock_idx",                     crypto7d: true, volUnit: "", dec: 2, source: "CoinMarketCap", tag: "CRYPTO IDX", desc: "CoinMarketCap 100 Index (Top 100 Crypto)",     aliases: ["TOP100", "CMCTOP100"] },
    { id: "CMC20",     label: "CMC20",     provider: "index", benchCol: 3, kind: "stock_idx",                     crypto7d: true, volUnit: "", dec: 2, source: "CoinMarketCap", tag: "CRYPTO IDX", desc: "CoinMarketCap 20 Index (Top 20 Crypto)",       aliases: ["TOP20", "CMCTOP20"] },
  ];

  const CRYPTO_INST_INDEX_DEFS = [
    { id: ".CD20",     label: "CD20",     cnbcSym: ".CD20",     provider: "cnbc", kind: "stock_idx", crypto7d: true,                                     volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "CoinDesk 20 Crypto Index",                             aliases: ["CD20", "COINDESK20"] },
    { id: ".CD5",      label: "CD5",      cnbcSym: ".CD5",      provider: "cnbc", kind: "stock_idx", crypto7d: true,                                     volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "CoinDesk 5 Crypto Index",                              aliases: ["CD5", "COINDESK5"] },
    { id: ".CMBI10",   label: "CMBI10",   cnbcSym: ".CMBI10",   provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "Coin Metrics CMBI Top 10 Crypto Index",                aliases: ["CMBI10", "CRYPTO10", "TOP10", "COINMETRICS10"] },
    { id: ".CMBI10EX", label: "CMBI10EX", cnbcSym: ".CMBI10EX", provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "Coin Metrics CMBI Top 10 ex-Bitcoin Index",            aliases: ["CMBI10EX", "CRYPTO10EXBTC", "TOP10EXBTC"] },
    { id: ".MVDA10",   label: "MVDA10",   cnbcSym: ".MVDA10",   provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "MarketVector Digital Assets 10 Index",                 aliases: ["MVDA10", "MVIS10", "MARKETVECTOR10", "CRYPTO10"] },
    { id: ".MVDA25",   label: "MVDA25",   cnbcSym: ".MVDA25",   provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "MarketVector Digital Assets 25 Index",                 aliases: ["MVDA25", "MVIS25", "MARKETVECTOR25"] },
    { id: ".MVDA",     label: "MVDA",     cnbcSym: ".MVDA",     provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "MarketVector Digital Assets 100 Index",                aliases: ["MVDA", "MVDA100", "MVIS100", "MARKETVECTOR100"] },
    { id: ".MVDALC",   label: "MVDALC",   cnbcSym: ".MVDALC",   provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "MarketVector Digital Assets 100 Large-Cap Index",      aliases: ["MVDALC", "MARKETVECTORLC"] },
    { id: ".MVDAMC",   label: "MVDAMC",   cnbcSym: ".MVDAMC",   provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "MarketVector Digital Assets 100 Mid-Cap Index",        aliases: ["MVDAMC", "MARKETVECTORMC"] },
    { id: ".MVDASC",   label: "MVDASC",   cnbcSym: ".MVDASC",   provider: "cnbc", kind: "stock_idx", crypto7d: true, noHourly: true, cnbcDailyOnly: true, volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "MarketVector Digital Assets 100 Small-Cap Index",      aliases: ["MVDASC", "MARKETVECTORSC"] },
    { id: ".NCIS",     label: "NCIS",     cnbcSym: ".NCIS",     provider: "cnbc", kind: "stock_idx",                 noHourly: true, closeOnly: true,     volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "Nasdaq Crypto Index (Settlement)",                     aliases: ["NCIS", "NCI", "NASDAQCRYPTO"] },
    { id: ".SPCMC",    label: "SPCMC",    cnbcSym: ".SPCMC",    provider: "cnbc", kind: "stock_idx",                 noHourly: true,                      volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "S&P Crypto MegaCap Index (Cap-Weighted)",              aliases: ["SPCMC", "SPMEGACAPCAP"] },
    { id: ".SPCM",     label: "SPCM",     cnbcSym: ".SPCM",     provider: "cnbc", kind: "stock_idx",                                                     volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "S&P Crypto MegaCap Equal Weight Index",                aliases: ["SPCM", "SPMEGACAP", "SPCRYPTO"] },
    { id: ".SPBTC",    label: "SPBTC",    cnbcSym: ".SPBTC",    provider: "cnbc", kind: "stock_idx",                                                     volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "S&P Bitcoin Index (USD)",                              aliases: ["SPBTC", "SPBITCOIN"] },
    { id: ".SPETH",    label: "SPETH",    cnbcSym: ".SPETH",    provider: "cnbc", kind: "stock_idx",                                                     volUnit: "", dec: 2, source: "CNBC", tag: "CRYPTO IDX", desc: "S&P Ethereum Index (USD)",                             aliases: ["SPETH", "SPETHEREUM"] },
  ];

  const DEFI_INDEX_DEFS = [
    { id: "DEFI.TVL", label: "DEFI.TVL", provider: "fng", fngSrc: "defi_tvl", kind: "mcap", crypto7d: true, volUnit: "", source: "DefiLlama", tag: "DEFI", desc: "Total DeFi TVL Across All Chains ($)",         aliases: ["DEFITVL", "TVL", "TOTALTVL", "DEFI"] },
    { id: "ETH.TVL",  label: "ETH.TVL",  provider: "fng", fngSrc: "eth_tvl",  kind: "mcap", crypto7d: true, volUnit: "", source: "DefiLlama", tag: "DEFI", desc: "Ethereum DeFi Total Value Locked ($)",         aliases: ["ETHTVL", "ETHEREUMTVL"] },
    { id: "SOL.TVL",  label: "SOL.TVL",  provider: "fng", fngSrc: "sol_tvl",  kind: "mcap", crypto7d: true, volUnit: "", source: "DefiLlama", tag: "DEFI", desc: "Solana DeFi Total Value Locked ($)",           aliases: ["SOLTVL", "SOLANATVL"] },
    { id: "DEX.VOL",  label: "DEX.VOL",  provider: "fng", fngSrc: "dex_vol",  kind: "mcap", crypto7d: true, volUnit: "", source: "DefiLlama", tag: "DEFI", desc: "Global Daily DEX Trading Volume ($)",          aliases: ["DEXVOL", "DEXVOLUME", "DEX"] },
  ];

  const US_INDEX_DEFS = [
    { id: ".SPX",  label: "SPX",  cnbcSym: ".SPX",  provider: "cnbc", kind: "stock_idx", volUnit: "sh", source: "CNBC", tag: "INDEX", desc: "S&P 500 Index",                 aliases: ["SPX", "SP500", "GSPC"] },
    { id: ".IXIC", label: "IXIC", cnbcSym: ".IXIC", provider: "cnbc", kind: "stock_idx", volUnit: "sh", source: "CNBC", tag: "INDEX", desc: "NASDAQ Composite",              aliases: ["IXIC", "NASDAQ", "NASDAQCOMP"] },
    { id: ".NDX",  label: "NDX",  cnbcSym: ".NDX",  provider: "cnbc", kind: "stock_idx", volUnit: "sh", source: "CNBC", tag: "INDEX", desc: "NASDAQ-100 Index",              aliases: ["NDX", "NAS100", "NASDAQ100"] },
    { id: ".DJI",  label: "DJI",  cnbcSym: ".DJI",  provider: "cnbc", kind: "stock_idx", volUnit: "sh", source: "CNBC", tag: "INDEX", desc: "Dow Jones Industrial Average",  aliases: ["DJI", "DJIA", "DOWJONES"] },
    { id: ".RUT",  label: "RUT",  cnbcSym: ".RUT",  provider: "cnbc", kind: "stock_idx", volUnit: "sh", source: "CNBC", tag: "INDEX", desc: "Russell 2000 Index",            aliases: ["RUT", "RUSSELL", "RUSSELL2000"] },
    { id: ".SOX",  label: "SOX",  cnbcSym: ".SOX",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "PHLX Semiconductor Index",      aliases: ["SOX", "PHLX"] },
    { id: ".VIX",  label: "VIX",  cnbcSym: ".VIX",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "CBOE Volatility Index",         aliases: ["VIX"] },
    { id: ".DXY",  label: "DXY",  cnbcSym: ".DXY",  provider: "cnbc", kind: "stock_idx", volUnit: "",   source: "CNBC", tag: "INDEX", desc: "ICE US Dollar Index",           aliases: ["DXY", "USDX"], dec: 3 },
  ];

  const COMMODITY_INDEX_DEFS = [
    // Broad Commodity Benchmarks
    { id: ".BCOM",     label: "BCOM",     cnbcSym: ".BCOM",     provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Commodity Index",                    aliases: ["BCOM", "BLOOMBERGCOMMODITY", "COMMODITYINDEX", "COMMODITIES"] },
    { id: ".BCOMTR",   label: "BCOMTR",   cnbcSym: ".BCOMTR",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Commodity Index Total Return",       aliases: ["BCOMTR"] },
    { id: ".BCOMSP",   label: "BCOMSP",   cnbcSym: ".BCOMSP",   provider: "cnbc", kind: "stock_idx", noHourly: true, closeOnly: true,  volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Commodity Spot Index",               aliases: ["BCOMSP", "BCOMSPOT"] },
    { id: ".SPGSCI",   label: "SPGSCI",   cnbcSym: ".SPGSCI",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Commodity Index Spot",                aliases: ["SPGSCI", "GSCI", "COMMODITYINDEX", "COMMODITIES"] },
    { id: ".SPGSCITR", label: "SPGSCITR", cnbcSym: ".SPGSCITR", provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Commodity Total Return Index",        aliases: ["SPGSCITR", "GSCITR"] },
    { id: ".SPGSNE",   label: "SPGSNE",   cnbcSym: ".SPGSNE",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Non-Energy Commodity Index",          aliases: ["SPGSNE", "GSCINONENERGY"] },
    // Sector Commodity Sub-Indices (Bloomberg & S&P GSCI)
    { id: ".BCOMEN",   label: "BCOMEN",   cnbcSym: ".BCOMEN",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Energy Subindex",                    aliases: ["BCOMEN", "ENERGYINDEX"] },
    { id: ".BCOMPR",   label: "BCOMPR",   cnbcSym: ".BCOMPR",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Precious Metals Subindex",           aliases: ["BCOMPR", "PRECIOUSMETALS"] },
    { id: ".BCOMIN",   label: "BCOMIN",   cnbcSym: ".BCOMIN",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Industrial Metals Subindex",         aliases: ["BCOMIN", "INDUSTRIALMETALS", "BASEMETALS"] },
    { id: ".BCOMAG",   label: "BCOMAG",   cnbcSym: ".BCOMAG",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Agriculture Subindex",               aliases: ["BCOMAG", "AGRICULTURE", "AGRI"] },
    { id: ".BCOMGR",   label: "BCOMGR",   cnbcSym: ".BCOMGR",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Grains Subindex",                    aliases: ["BCOMGR", "GRAINS"] },
    { id: ".BCOMSO",   label: "BCOMSO",   cnbcSym: ".BCOMSO",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Softs Subindex",                     aliases: ["BCOMSO", "SOFTS"] },
    { id: ".BCOMLI",   label: "BCOMLI",   cnbcSym: ".BCOMLI",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Bloomberg Livestock Subindex",                 aliases: ["BCOMLI", "LIVESTOCK"] },
    { id: ".SPGSEN",   label: "SPGSEN",   cnbcSym: ".SPGSEN",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Energy Index Spot",                   aliases: ["SPGSEN", "GSCIENERGY"] },
    { id: ".SPGSPT",   label: "SPGSPT",   cnbcSym: ".SPGSPT",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Petroleum Index Spot",                aliases: ["SPGSPT", "PETROLEUM"] },
    { id: ".SPGSPM",   label: "SPGSPM",   cnbcSym: ".SPGSPM",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Precious Metals Index Spot",          aliases: ["SPGSPM", "GSCIPRECIOUS"] },
    { id: ".SPGSIN",   label: "SPGSIN",   cnbcSym: ".SPGSIN",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Industrial Metals Index Spot",        aliases: ["SPGSIN", "GSIN", "GSCIINDUSTRIAL"] },
    { id: ".SPGSAG",   label: "SPGSAG",   cnbcSym: ".SPGSAG",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Agriculture Index Spot",              aliases: ["SPGSAG", "GSCIAGRI"] },
    { id: ".SPGSGR",   label: "SPGSGR",   cnbcSym: ".SPGSGR",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Grains Index Spot",                   aliases: ["SPGSGR", "GSCIGRAINS"] },
    { id: ".SPGSLV",   label: "SPGSLV",   cnbcSym: ".SPGSLV",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Livestock Index Spot",                aliases: ["SPGSLV", "GSCILIVESTOCK"] },
    // Single-Commodity S&P GSCI Spot Benchmark Indices (history back to 1980)
    { id: ".SPGSCL",   label: "SPGSCL",   cnbcSym: ".SPGSCL",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI WTI Crude Oil Spot Index",            aliases: ["SPGSCL", "OILINDEX", "CRUDEINDEX"] },
    { id: ".SPGSBR",   label: "SPGSBR",   cnbcSym: ".SPGSBR",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Brent Crude Spot Index",              aliases: ["SPGSBR", "BRENTINDEX"] },
    { id: ".SPGSNG",   label: "SPGSNG",   cnbcSym: ".SPGSNG",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Natural Gas Spot Index",              aliases: ["SPGSNG", "GASINDEX", "NATGASINDEX"] },
    { id: ".SPGSHO",   label: "SPGSHO",   cnbcSym: ".SPGSHO",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Heating Oil Spot Index",              aliases: ["SPGSHO"] },
    { id: ".SPGSGC",   label: "SPGSGC",   cnbcSym: ".SPGSGC",   provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Gold Spot Index",                     aliases: ["SPGSGC", "GOLDINDEX"] },
    { id: ".SPGSSI",   label: "SPGSSI",   cnbcSym: ".SPGSSI",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Silver Spot Index",                   aliases: ["SPGSSI", "SILVERINDEX"] },
    { id: ".SPGSHG",   label: "SPGSHG",   cnbcSym: ".SPGSHG",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Copper Spot Index",                   aliases: ["SPGSHG", "COPPERINDEX"] },
    { id: ".SPGSIA",   label: "SPGSIA",   cnbcSym: ".SPGSIA",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Aluminum Spot Index",                 aliases: ["SPGSIA", "ALUMINUMINDEX"] },
    { id: ".SPGSWH",   label: "SPGSWH",   cnbcSym: ".SPGSWH",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Wheat Spot Index",                    aliases: ["SPGSWH", "WHEATINDEX"] },
    { id: ".SPGSCN",   label: "SPGSCN",   cnbcSym: ".SPGSCN",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Corn Spot Index",                     aliases: ["SPGSCN", "CORNINDEX"] },
    { id: ".SPGSSO",   label: "SPGSSO",   cnbcSym: ".SPGSSO",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Soybeans Spot Index",                 aliases: ["SPGSSO", "SOYBEANSINDEX"] },
    { id: ".SPGSKC",   label: "SPGSKC",   cnbcSym: ".SPGSKC",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Coffee Spot Index",                   aliases: ["SPGSKC", "COFFEEINDEX"] },
    { id: ".SPGSSB",   label: "SPGSSB",   cnbcSym: ".SPGSSB",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Sugar Spot Index",                    aliases: ["SPGSSB", "SUGARINDEX"] },
    { id: ".SPGSCC",   label: "SPGSCC",   cnbcSym: ".SPGSCC",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Cocoa Spot Index",                    aliases: ["SPGSCC", "COCOAINDEX"] },
    { id: ".SPGSCT",   label: "SPGSCT",   cnbcSym: ".SPGSCT",   provider: "cnbc", kind: "stock_idx", noHourly: true,                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "S&P GSCI Cotton Spot Index",                   aliases: ["SPGSCT", "COTTONINDEX"] },
    // Shipping, Gold & Oil Equity Benchmark Indices
    { id: ".BADI",     label: "BDI",      cnbcSym: ".BADI",     provider: "cnbc", kind: "stock_idx", noHourly: true, closeOnly: true,  volUnit: "", dec: 0, source: "CNBC", tag: "CMDTY IDX", desc: "Baltic Dry Index (Shipping / Commodities)",    aliases: ["BDI", "BADI", "BALTICDRY", "SHIPPING"] },
    { id: ".HUI",      label: "HUI",      cnbcSym: ".HUI",      provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "NYSE Arca Gold BUGS Index",                    aliases: ["HUI", "GOLDBUGS"] },
    { id: ".XAU",      label: "XAU.IDX",  cnbcSym: ".XAU",      provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Philadelphia Gold & Silver Index",             aliases: ["XAUIDX", "PHLXGOLD", "GOLDSILVERIDX"] },
    { id: ".GDM",      label: "GDM",      cnbcSym: ".GDM",      provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "NYSE Arca Gold Miners Index",                  aliases: ["GDM", "GOLDMINERS"] },
    { id: ".XOI",      label: "XOI",      cnbcSym: ".XOI",      provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "NYSE Arca Oil Index",                          aliases: ["XOI", "AMEXOIL", "OILSTOCKS"] },
    { id: ".OSX",      label: "OSX",      cnbcSym: ".OSX",      provider: "cnbc", kind: "stock_idx",                                   volUnit: "", dec: 2, source: "CNBC", tag: "CMDTY IDX", desc: "Philadelphia Oil Service Index",               aliases: ["OSX", "OILSERVICE"] },
  ];

  const SENTIMENT_INDEX_DEFS = [
    {
      id: "CRYPTO_FNG",
      label: "CRYPTO F&G",
      provider: "fng",
      fngSrc: "crypto",
      kind: "fng",
      volUnit: "",
      dec: 0,
      source: "Alternative.me",
      tag: "SENTIMENT",
      desc: "Crypto Fear & Greed Index (0\u2013100)",
      aliases: ["CRYPTOFNG", "FNG", "FEARGREED", "CRYPTOFEAR", "CRYPTOFEARGREED", "BTCFNG", "CFG"],
    },
    {
      id: "US_FNG",
      label: "US F&G",
      provider: "fng",
      fngSrc: "us",
      kind: "fng",
      market: "us",
      volUnit: "",
      dec: 1,
      source: "CNN",
      tag: "SENTIMENT",
      desc: "US Stocks Fear & Greed Index (CNN, 0\u2013100)",
      aliases: ["USFNG", "CNNFNG", "STOCKFNG", "STOCKSFNG", "CNNFEAR", "CNNFEARGREED", "USFEAR", "USFEARGREED", "SPXFNG"],
    },
  ];

  const CN_INDEX_DEFS = [
    { id: "SH:000001.IDX", label: "SSEC",      qqSym: "sh000001", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "Shanghai Composite \u00b7 \u4e0a\u8bc1\u6307\u6570",    aliases: ["SSEC", "SHCOMP", "SSE", "000001SS", "000001SH", "\u4e0a\u8bc1", "\u4e0a\u8bc1\u6307\u6570"] },
    { id: "SH:000300.IDX", label: "CSI300",    qqSym: "sh000300", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "CSI 300 Index \u00b7 \u6caa\u6df1300",                  aliases: ["CSI300", "HS300", "000300", "000300SS", "\u6caa\u6df1300"] },
    { id: "SZ:399001.IDX", label: "SZI",       qqSym: "sz399001", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "Shenzhen Component \u00b7 \u6df1\u8bc1\u6210\u6307",    aliases: ["SZI", "SZSE", "399001", "399001SZ", "\u6df1\u8bc1\u6210\u6307", "\u6df1\u6210\u6307"] },
    { id: "SZ:399006.IDX", label: "CHINEXT",   qqSym: "sz399006", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "ChiNext Index \u00b7 \u521b\u4e1a\u677f\u6307",         aliases: ["CHINEXT", "CNT", "399006", "399006SZ", "\u521b\u4e1a\u677f", "\u521b\u4e1a\u677f\u6307"] },
    { id: "SH:000688.IDX", label: "STAR50",    qqSym: "sh000688", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "STAR 50 Index \u00b7 \u79d1\u521b50",                  aliases: ["STAR50", "KC50", "000688", "000688SS", "\u79d1\u521b50"] },
    { id: "SH:000016.IDX", label: "SSE50",     qqSym: "sh000016", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "SSE 50 Index \u00b7 \u4e0a\u8bc150",                   aliases: ["SSE50", "SZ50", "000016", "000016SS", "\u4e0a\u8bc150"] },
    { id: "SH:000905.IDX", label: "CSI500",    qqSym: "sh000905", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "CSI 500 Index \u00b7 \u4e2d\u8bc1500",                 aliases: ["CSI500", "ZZ500", "000905", "000905SS", "\u4e2d\u8bc1500"] },
    { id: "SH:000852.IDX", label: "CSI1000",   qqSym: "sh000852", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "CSI 1000 Index \u00b7 \u4e2d\u8bc11000",               aliases: ["CSI1000", "ZZ1000", "000852", "000852SS", "\u4e2d\u8bc11000"] },
    { id: "SH:000510.IDX", label: "CSIA500",   qqSym: "sh000510", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "CSI A500 Index \u00b7 \u4e2d\u8bc1A500",               aliases: ["CSIA500", "A500", "000510", "000510SS", "\u4e2d\u8bc1A500"] },
    { id: "SH:000010.IDX", label: "SSE180",    qqSym: "sh000010", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "SSE 180 Index \u00b7 \u4e0a\u8bc1180",                 aliases: ["SSE180", "000010SS", "\u4e0a\u8bc1180"] },
    { id: "SH:000698.IDX", label: "STAR100",   qqSym: "sh000698", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "STAR 100 Index \u00b7 \u79d1\u521b100",                aliases: ["STAR100", "KC100", "000698", "000698SS", "\u79d1\u521b100"] },
    { id: "SH:000680.IDX", label: "STARCOMP",  qqSym: "sh000680", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "STAR Composite \u00b7 \u79d1\u521b\u7efc\u6307",       aliases: ["STARCOMP", "000680SS", "\u79d1\u521b\u7efc\u6307"] },
    { id: "SZ:399106.IDX", label: "SZCOMP",    qqSym: "sz399106", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "Shenzhen Composite \u00b7 \u6df1\u8bc1\u7efc\u6307",    aliases: ["SZCOMP", "SZSC", "399106", "399106SZ", "\u6df1\u8bc1\u7efc\u6307"] },
    { id: "SZ:399330.IDX", label: "SZ100",     qqSym: "sz399330", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "SZSE 100 Index \u00b7 \u6df1\u8bc1100",                aliases: ["SZ100", "SZSE100", "399330", "399330SZ", "\u6df1\u8bc1100"] },
    { id: "SZ:399005.IDX", label: "SME100",    qqSym: "sz399005", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "SME 100 Index \u00b7 \u4e2d\u5c0f100",                 aliases: ["SME100", "399005", "399005SZ", "\u4e2d\u5c0f100"] },
    { id: "SZ:399673.IDX", label: "CHINEXT50", qqSym: "sz399673", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "ChiNext 50 Index \u00b7 \u521b\u4e1a\u677f50",         aliases: ["CHINEXT50", "CYB50", "399673", "399673SZ", "\u521b\u4e1a\u677f50"] },
    { id: "SH:000985.IDX", label: "CSIALL",    qqSym: "sh000985", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "CSI All Share \u00b7 \u4e2d\u8bc1\u5168\u6307",        aliases: ["CSIALL", "000985SS", "\u4e2d\u8bc1\u5168\u6307"] },
    { id: "SH:000922.IDX", label: "CSIDIV",    qqSym: "sh000922", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "CSI Dividend \u00b7 \u4e2d\u8bc1\u7ea2\u5229",         aliases: ["CSIDIV", "000922SS", "\u4e2d\u8bc1\u7ea2\u5229"] },
    { id: "BJ:899050.IDX", label: "BSE50",     qqSym: "bj899050", provider: "qq",   kind: "stock_idx", market: "cn", volUnit: "sh", source: "Tencent", tag: "CN IDX", desc: "BSE 50 Index \u00b7 \u5317\u8bc150",                   aliases: ["BSE50", "BJ50", "899050", "899050BJ", "\u5317\u8bc150"] },
    { id: ".FTXIN9",       label: "A50",       cnbcSym: ".FTXIN9",provider: "cnbc", kind: "stock_idx", market: "cn", volUnit: "",   source: "CNBC",    tag: "CN IDX", desc: "FTSE China A50 Index \u00b7 \u5bcc\u65f6A50",           aliases: ["A50", "FTXIN9", "FTSEA50", "CHINA50", "CN50", "\u5bcc\u65f6A50"] },
  ];

  const HK_INDEX_DEFS = [
    { id: ".HSI",    label: "HSI",    cnbcSym: ".HSI",    provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Index \u00b7 \u6052\u751f\u6307\u6570",              aliases: ["HSI", "HK50", "HANGSENG", "\u6052\u751f", "\u6052\u6307"] },
    { id: ".HSTECH", label: "HSTECH", cnbcSym: ".HSTECH", provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Tech Index \u00b7 \u6052\u751f\u79d1\u6280",         aliases: ["HSTECH", "HKTECH", "\u6052\u751f\u79d1\u6280", "\u6052\u79d1"] },
    { id: ".HSCE",   label: "HSCEI",  cnbcSym: ".HSCE",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng China Enterprises \u00b7 \u56fd\u4f01\u6307\u6570",  aliases: ["HSCEI", "HSCE", "HSHARES", "\u56fd\u4f01\u6307\u6570"] },
    { id: ".HSCI",   label: "HSCI",   cnbcSym: ".HSCI",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Composite Index \u00b7 \u6052\u751f\u7efc\u5408",    aliases: ["HSCI", "\u6052\u751f\u7efc\u5408"] },
    { id: ".HSCC",   label: "HSCCI",  cnbcSym: ".HSCC",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Red Chips \u00b7 \u7ea2\u7b79\u6307\u6570",          aliases: ["HSCCI", "HSCC", "REDCHIP", "\u7ea2\u7b79\u6307\u6570"] },
    { id: ".HSHDYI", label: "HSHDYI", cnbcSym: ".HSHDYI", provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng High Dividend Yield \u00b7 \u6052\u751f\u9ad8\u80a1\u606f", aliases: ["HSHDYI", "\u6052\u751f\u9ad8\u80a1\u606f"] },
    { id: ".HSNF",   label: "HSNF",   cnbcSym: ".HSNF",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Finance Sub-Index \u00b7 \u6052\u751f\u91d1\u878d",  aliases: ["HSNF", "\u6052\u751f\u91d1\u878d"] },
    { id: ".HSNU",   label: "HSNU",   cnbcSym: ".HSNU",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Utilities Sub-Index \u00b7 \u6052\u751f\u516c\u7528",aliases: ["HSNU", "\u6052\u751f\u516c\u7528"] },
    { id: ".HSNP",   label: "HSNP",   cnbcSym: ".HSNP",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Properties Sub-Index \u00b7 \u6052\u751f\u5730\u4ea7",aliases: ["HSNP", "\u6052\u751f\u5730\u4ea7"] },
    { id: ".HSNC",   label: "HSNC",   cnbcSym: ".HSNC",   provider: "cnbc", kind: "stock_idx", market: "hk", volUnit: "sh", source: "CNBC", tag: "HK IDX", desc: "Hang Seng Commerce & Industry \u00b7 \u6052\u751f\u5de5\u5546", aliases: ["HSNC", "\u6052\u751f\u5de5\u5546"] },
  ];

  const KR_INDEX_DEFS = [
    { id: ".KS11",   label: "KOSPI",     cnbcSym: ".KS11",   provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KOSPI Composite Index \u00b7 \ucf54\uc2a4\ud53c", aliases: ["KOSPI", "KS11", "KOSPICOMP", "KRX", "\ucf54\uc2a4\ud53c"] },
    { id: ".KS200",  label: "KOSPI200",  cnbcSym: ".KS200",  provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KOSPI 200 Index",                               aliases: ["KOSPI200", "KS200", "KR200"] },
    { id: ".KQ11",   label: "KOSDAQ",    cnbcSym: ".KQ11",   provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KOSDAQ Composite Index \u00b7 \ucf54\uc2a4\ub2e5", aliases: ["KOSDAQ", "KQ11", "\ucf54\uc2a4\ub2e5"] },
    { id: ".KQ150",  label: "KOSDAQ150", cnbcSym: ".KQ150",  provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KOSDAQ 150 Index",                              aliases: ["KOSDAQ150", "KQ150"] },
    { id: ".KRX300", label: "KRX300",    cnbcSym: ".KRX300", provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KRX 300 Index",                                 aliases: ["KRX300"] },
    { id: ".KRX100", label: "KRX100",    cnbcSym: ".KRX100", provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KRX 100 Equity Index",                          aliases: ["KRX100"] },
    { id: ".KS100",  label: "KOSPI100",  cnbcSym: ".KS100",  provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KOSPI 100 Index",                               aliases: ["KOSPI100", "KS100"] },
    { id: ".KS50",   label: "KOSPI50",   cnbcSym: ".KS50",   provider: "cnbc", kind: "stock_idx", market: "kr", volUnit: "sh", source: "CNBC", tag: "KR IDX", desc: "KOSPI 50 Index",                                aliases: ["KOSPI50", "KS50"] },
  ];

  const DE_INDEX_DEFS = [
    { id: ".GDAXI",  label: "DAX40",  cnbcSym: ".GDAXI",  provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "sh", source: "CNBC", tag: "DE IDX", desc: "Germany DAX 40 (Performance Index)", aliases: ["DAX40", "GDAXI", "GER40", "DE40", "GER30", "DE30"] },
    { id: ".GDAXIP", label: "DAXP",   cnbcSym: ".GDAXIP", provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "sh", source: "CNBC", tag: "DE IDX", desc: "Germany DAX Price Index (Kursindex)", aliases: ["DAXP", "GDAXIP", "DAXPRICE"] },
    { id: ".MDAXI",  label: "MDAX",   cnbcSym: ".MDAXI",  provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "sh", source: "CNBC", tag: "DE IDX", desc: "Germany MDAX (Mid-Cap Index)",        aliases: ["MDAX", "MDAXI"] },
    { id: ".SDAXI",  label: "SDAX",   cnbcSym: ".SDAXI",  provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "sh", source: "CNBC", tag: "DE IDX", desc: "Germany SDAX (Small-Cap Index)",      aliases: ["SDAX", "SDAXI"] },
    { id: ".TECDAX", label: "TECDAX", cnbcSym: ".TECDAX", provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "sh", source: "CNBC", tag: "DE IDX", desc: "Germany TecDAX (Technology Index)",   aliases: ["TECDAX", "TDXP"] },
    { id: ".CDAX",   label: "CDAX",   cnbcSym: ".CDAX",   provider: "cnbc", kind: "stock_idx", market: "de", volUnit: "sh", source: "CNBC", tag: "DE IDX", desc: "Germany CDAX Composite Index",        aliases: ["CDAX"] },
  ];

  const JP_INDEX_DEFS = [
    { id: ".N225",     label: "N225",     cnbcSym: ".N225",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "sh", source: "CNBC", tag: "JP IDX", desc: "Nikkei 225 Index \u00b7 \u65e5\u7d4c225",   aliases: ["N225", "NK225", "NI225", "NIKKEI", "NIKKEI225", "JP225", "JPN225", "\u65e5\u7d4c", "\u65e5\u7d4c225"] },
    { id: ".TOPX",     label: "TOPIX",    cnbcSym: ".TOPX",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "sh", source: "CNBC", tag: "JP IDX", desc: "TOPIX (Tokyo Stock Price Index)",            aliases: ["TOPIX", "TOPX"] },
    { id: ".JPXNK400", label: "JPX400",   cnbcSym: ".JPXNK400", provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "JPX-Nikkei Index 400",                       aliases: ["JPX400", "JPXNK400", "JPXNIKKEI400"] },
    { id: ".MTHR",     label: "TSEG250",  cnbcSym: ".MTHR",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "TSE Growth Market 250 (ex-Mothers)",         aliases: ["TSEG250", "MTHR", "MOTHERS", "TSEGROWTH"] },
    { id: ".N500",     label: "N500",     cnbcSym: ".N500",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "Nikkei 500 Index",                           aliases: ["N500", "NIKKEI500"] },
    { id: ".N300",     label: "N300",     cnbcSym: ".N300",     provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "sh", source: "CNBC", tag: "JP IDX", desc: "Nikkei 300 Index",                           aliases: ["N300", "NIKKEI300"] },
    { id: ".TOPXC",    label: "TOPIX30",  cnbcSym: ".TOPXC",    provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "TOPIX Core 30 Index",                        aliases: ["TOPIX30", "TOPXC", "TOPIXCORE30"] },
    { id: ".TOPX100",  label: "TOPIX100", cnbcSym: ".TOPX100",  provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "TOPIX 100 Index",                            aliases: ["TOPIX100", "TOPX100"] },
    { id: ".TOPX500",  label: "TOPIX500", cnbcSym: ".TOPX500",  provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "TOPIX 500 Index",                            aliases: ["TOPIX500", "TOPX500"] },
    { id: ".TOPXM",    label: "TOPIXM",   cnbcSym: ".TOPXM",    provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "TOPIX Mid 400 Index",                        aliases: ["TOPIXM", "TOPXM", "TOPIXMID400"] },
    { id: ".TOPXS",    label: "TOPIXS",   cnbcSym: ".TOPXS",    provider: "cnbc", kind: "stock_idx", market: "jp", volUnit: "",   source: "CNBC", tag: "JP IDX", desc: "TOPIX Small Index",                          aliases: ["TOPIXS", "TOPXS", "TOPIXSMALL"] },
  ];

  const GLOBAL_INDEX_DEFS = [
    ...HK_INDEX_DEFS,
    ...CN_INDEX_DEFS,
    ...JP_INDEX_DEFS,
    ...KR_INDEX_DEFS,
    ...DE_INDEX_DEFS,
  ];

  const makeSpot = (base, desc, aliases = []) => ({
    id: `${base}-USD`,
    label: `${base}/USD`,
    base,
    provider: "coinbase",
    kind: "spot",
    volUnit: base,
    source: "Coinbase",
    tag: "CRYPTO",
    desc,
    aliases,
  });

  const makeStock = (ticker, desc, exchCode, aliases = []) => {
    const t = ticker.toUpperCase();
    const ex = EXCH_LABEL[exchCode] || exchCode || "US";
    const al = t.includes(".") ? [t.replace(/\./g, ""), t.replace(/\./g, "-"), ...aliases] : aliases;
    return {
      id: `US:${t}`,
      ticker: t,
      cnbcSym: t,
      label: t,
      provider: "cnbc",
      kind: "stock",
      market: "us",
      currency: "USD",
      volUnit: "sh",
      source: "CNBC",
      exchange: ex,
      tag: ex,
      desc: desc || t,
      descL: (desc || t).toLowerCase(),
      aliases: al,
    };
  };

  function padHkCode(rawCode) {
    const num = parseInt(String(rawCode || "").replace(/\D/g, ""), 10);
    if (!Number.isFinite(num) || num <= 0) return "";
    return num <= 9999 ? String(num).padStart(4, "0") : String(num);
  }

  const makeHkStock = (codeRaw, desc, cur = "HKD", aliases = []) => {
    const padded = padHkCode(codeRaw);
    const numStr = String(parseInt(padded, 10));
    const ticker = `${padded}.HK`;
    const cnbcSym = `${numStr}-HK`;
    const al = Array.from(new Set([
      numStr, padded, padded.padStart(5, "0"),
      `${numStr}HK`, `${padded}HK`, `${numStr}-HK`, `${padded}-HK`,
      ...aliases.map((a) => String(a).toUpperCase()),
    ]));
    return {
      id: `HK:${padded}`,
      code: padded,
      ticker,
      cnbcSym,
      label: ticker,
      provider: "cnbc",
      kind: "stock",
      market: "hk",
      currency: cur === "CNY" ? "CNY" : cur === "USD" ? "USD" : "HKD",
      volUnit: "sh",
      source: "CNBC",
      exchange: "HKEX",
      tag: cur === "CNY" ? "HK · RMB" : cur === "USD" ? "HK · USD" : "HKEX",
      desc: desc || ticker,
      descL: (desc || ticker).toLowerCase(),
      aliases: al,
    };
  };

  function inferCnMarket(code) {
    if (/^(6|5|900)/.test(code)) return "SH";
    if (/^(43|83|87|88|92)/.test(code)) return "BJ";
    return "SZ";
  }

  const makeCnStock = (symOrCode, desc, exchRaw = "", cur = "CNY", isEtf = false, aliases = []) => {
    const up = String(symOrCode || "").trim().toUpperCase();
    let code = "";
    let mkt = "";
    const m = up.match(/^(\d{6})\.(SS|SH|SZ|BJ)$/);
    if (m) {
      code = m[1];
      mkt = m[2] === "SS" ? "SH" : m[2];
    } else {
      code = up.replace(/\D/g, "").slice(0, 6);
      mkt = exchRaw === "STAR" || exchRaw === "SH" ? "SH" : exchRaw === "BJ" ? "BJ" : exchRaw === "SZ" ? "SZ" : inferCnMarket(code);
    }
    const suffix = mkt === "SH" ? "SS" : mkt;
    const ticker = `${code}.${suffix}`;
    const qqSym = `${mkt.toLowerCase()}${code}`;
    const isStar = mkt === "SH" && (exchRaw === "STAR" || /^68[89]/.test(code));
    const tag = isStar ? "STAR" : mkt;
    const exchange = isStar ? "STAR" : mkt === "SH" ? "SSE" : mkt === "BJ" ? "BSE" : "SZSE";
    const etfFlag = isEtf || /^(51|56|58|15|16)\d{4}$/.test(code);
    const al = Array.from(new Set([
      code, `${code}${mkt}`, `${code}${suffix}`, `${code}CN`, `${mkt}${code}`,
      ...aliases.map((a) => String(a).toUpperCase()),
    ]));
    const entry = {
      id: `${mkt}:${code}`,
      code,
      ticker,
      qqSym,
      label: ticker,
      provider: "qq",
      kind: "stock",
      market: "cn",
      currency: cur === "USD" ? "USD" : cur === "HKD" ? "HKD" : "CNY",
      volUnit: "sh",
      volMult: isStar ? 1 : 100,
      source: "Tencent",
      exchange,
      tag: etfFlag ? `${tag} ETF` : tag,
      desc: desc || ticker,
      descL: (desc || ticker).toLowerCase(),
      aliases: al,
    };
    if (etfFlag) entry.dec = 3;
    return entry;
  };

  const makeFx = (label, cnbcSym, desc, aliases = [], tag = "FX") => {
    const pair = label.replace(/\//g, "").toUpperCase();
    const cs = cnbcSym.toUpperCase();
    return {
      id: `FX:${pair}`,
      pair,
      cnbcSym: cs,
      label,
      provider: "cnbc",
      kind: "fx",
      volUnit: "",
      source: "CNBC",
      tag,
      desc: desc || label,
      descL: (desc || label).toLowerCase(),
      aliases: aliases.map((a) => String(a).toUpperCase()),
    };
  };

  const makeFut = (label, cnbcSym, desc, exch, aliases = [], volUnit = "ct", dec = null, opts = null) => {
    const lbl = label.toUpperCase();
    const cs = cnbcSym.toUpperCase();
    const normSet = new Set();
    const exactKeys = [lbl, cs];
    for (const a of aliases) {
      const up = String(a).toUpperCase();
      if (/^[A-Z0-9]+(1!|!|1|=F)$/.test(up)) exactKeys.push(up);
      const n = up.replace(/[^A-Z0-9]/g, "");
      if (n) normSet.add(n);
    }
    const csNorm = cs.replace(/[^A-Z0-9]/g, "");
    if (csNorm) normSet.add(csNorm);
    const entry = {
      id: `FUT:${lbl}`,
      cnbcSym: cs,
      label: lbl,
      provider: "cnbc",
      kind: "fut",
      volUnit: volUnit || "",
      source: "CNBC",
      exchange: exch || "FUT",
      tag: exch ? `FUT · ${exch}` : "FUT",
      desc: desc || lbl,
      descL: (desc || lbl).toLowerCase(),
      aliases: Array.from(normSet),
      exactKeys,
    };
    if (typeof dec === "number") entry.dec = dec;
    if (opts && typeof opts === "object") Object.assign(entry, opts);
    return entry;
  };

  const POPULAR_COINS = [
    makeSpot("BTC",  "Bitcoin", ["XBT", "BITCOIN"]),
    makeSpot("ETH",  "Ethereum", ["ETHEREUM"]),
    makeSpot("BNB",  "BNB"),
    makeSpot("XRP",  "XRP", ["RIPPLE"]),
    makeSpot("SOL",  "Solana", ["SOLANA"]),
    makeSpot("HYPE", "Hyperliquid", ["HYPERLIQUID"]),
    makeSpot("ZEC",  "Zcash", ["ZCASH"]),
    makeSpot("DOGE", "Dogecoin", ["DODGE", "DODGEUSD", "DOGECOIN"]),
    makeSpot("LINK", "Chainlink", ["CHAINLINK"]),
    makeSpot("ADA",  "Cardano", ["CARDANO"]),
    makeSpot("XLM",  "Stellar", ["STELLAR"]),
    makeSpot("BCH",  "Bitcoin Cash"),
    makeSpot("LTC",  "Litecoin", ["LITECOIN"]),
    makeSpot("NEAR", "NEAR Protocol", ["NEARPROTOCOL"]),
    makeSpot("UNI",  "Uniswap", ["UNISWAP"]),
    makeSpot("AVAX", "Avalanche", ["AVALANCHE"]),
    makeSpot("SUI",  "Sui"),
    makeSpot("HBAR", "Hedera", ["HEDERA"]),
    makeSpot("TAO",  "Bittensor", ["BITTENSOR"]),
    makeSpot("SHIB", "Shiba Inu", ["SHIBA"]),
    makeSpot("DOT",  "Polkadot", ["POLKADOT"]),
    makeSpot("TON",  "Toncoin", ["TONCOIN"]),
    makeSpot("AAVE", "Aave"),
    makeSpot("PEPE", "Pepe"),
  ];

  const POPULAR_STOCKS = [
    makeStock("AAPL",  "Apple Inc.", "Q", ["APPLE"]),
    makeStock("MSFT",  "Microsoft Corp.", "Q", ["MICROSOFT"]),
    makeStock("NVDA",  "NVIDIA Corp.", "Q", ["NVIDIA"]),
    makeStock("GOOGL", "Alphabet Inc. (Class A)", "Q", ["GOOGLE", "ALPHABET"]),
    makeStock("GOOG",  "Alphabet Inc. (Class C)", "Q"),
    makeStock("AMZN",  "Amazon.com Inc.", "Q", ["AMAZON"]),
    makeStock("META",  "Meta Platforms Inc.", "Q", ["FACEBOOK"]),
    makeStock("TSLA",  "Tesla Inc.", "Q", ["TESLA"]),
    makeStock("BRK.B", "Berkshire Hathaway (Class B)", "N", ["BRKB", "BERKSHIRE"]),
    makeStock("AVGO",  "Broadcom Inc.", "Q", ["BROADCOM"]),
    makeStock("JPM",   "JPMorgan Chase & Co.", "N"),
    makeStock("LLY",   "Eli Lilly and Co.", "N"),
    makeStock("V",     "Visa Inc.", "N"),
    makeStock("WMT",   "Walmart Inc.", "N"),
    makeStock("AMD",   "Advanced Micro Devices", "Q"),
    makeStock("NFLX",  "Netflix Inc.", "Q"),
    makeStock("PLTR",  "Palantir Technologies", "Q"),
    makeStock("ORCL",  "Oracle Corp.", "N"),
    makeStock("COST",  "Costco Wholesale", "Q"),
    makeStock("INTC",  "Intel Corp.", "Q"),
    makeStock("COIN",  "Coinbase Global Inc.", "Q"),
    makeStock("MSTR",  "Strategy Inc.", "Q", ["MICROSTRATEGY"]),
    makeStock("SPY",   "SPDR S&P 500 ETF", "P"),
    makeStock("QQQ",   "Invesco QQQ Trust (NASDAQ-100)", "Q"),
    makeStock("VOO",   "Vanguard S&P 500 ETF", "P"),
    makeStock("VTI",   "Vanguard Total Stock Market ETF", "P"),
    makeStock("IWM",   "iShares Russell 2000 ETF", "P"),
    makeStock("DIA",   "SPDR Dow Jones Industrial ETF", "P"),
    makeStock("IBIT",  "iShares Bitcoin Trust ETF", "Q"),
    makeStock("GLD",   "SPDR Gold Shares", "P"),
    makeStock("TLT",   "iShares 20+ Year Treasury Bond ETF", "Q"),
  ];

  const POPULAR_HK_STOCKS = [
    makeHkStock("0700", "Tencent Holdings \u00b7 \u817e\u8baf\u63a7\u80a1", "HKD", ["TENCENT", "\u817e\u8baf"]),
    makeHkStock("9988", "Alibaba Group \u00b7 \u963f\u91cc\u5df4\u5df4-W", "HKD", ["ALIBABA", "BABA", "\u963f\u91cc", "\u963f\u91cc\u5df4\u5df4"]),
    makeHkStock("3690", "Meituan \u00b7 \u7f8e\u56e2-W", "HKD", ["MEITUAN", "\u7f8e\u56e2"]),
    makeHkStock("1810", "Xiaomi Corp \u00b7 \u5c0f\u7c73\u96c6\u56e2-W", "HKD", ["XIAOMI", "\u5c0f\u7c73"]),
    makeHkStock("1211", "BYD Company \u00b7 \u6bd4\u4e9a\u8fea\u80a1\u4efd", "HKD", ["BYD", "\u6bd4\u4e9a\u8fea"]),
    makeHkStock("0981", "SMIC \u00b7 \u4e2d\u82af\u56fd\u9645", "HKD", ["SMIC", "\u4e2d\u82af", "\u4e2d\u82af\u56fd\u9645"]),
    makeHkStock("9618", "JD.com \u00b7 \u4eac\u4e1c\u96c6\u56e2-SW", "HKD", ["JD", "\u4eac\u4e1c"]),
    makeHkStock("9999", "NetEase \u00b7 \u7f51\u6613-S", "HKD", ["NETEASE", "NTES", "\u7f51\u6613"]),
    makeHkStock("9888", "Baidu \u00b7 \u767e\u5ea6\u96c6\u56e2-SW", "HKD", ["BAIDU", "BIDU", "\u767e\u5ea6"]),
    makeHkStock("1024", "Kuaishou \u00b7 \u5feb\u624b-W", "HKD", ["KUAISHOU", "\u5feb\u624b"]),
    makeHkStock("2015", "Li Auto \u00b7 \u7406\u60f3\u6c7d\u8f66-W", "HKD", ["LIAUTO", "LI", "\u7406\u60f3"]),
    makeHkStock("9868", "XPeng \u00b7 \u5c0f\u9e4f\u6c7d\u8f66-W", "HKD", ["XPENG", "XPEV", "\u5c0f\u9e4f"]),
    makeHkStock("9866", "NIO \u00b7 \u851a\u6765-SW", "HKD", ["NIO", "\u851a\u6765"]),
    makeHkStock("9961", "Trip.com \u00b7 \u643a\u7a0b\u96c6\u56e2-S", "HKD", ["TCOM", "TRIP", "\u643a\u7a0b"]),
    makeHkStock("9992", "Pop Mart \u00b7 \u6ce1\u6ce1\u739b\u7279", "HKD", ["POPMART", "\u6ce1\u6ce1\u739b\u7279"]),
    makeHkStock("0992", "Lenovo Group \u00b7 \u8054\u60f3\u96c6\u56e2", "HKD", ["LENOVO", "\u8054\u60f3"]),
    makeHkStock("0005", "HSBC Holdings \u00b7 \u6c47\u4e30\u63a7\u80a1", "HKD", ["HSBC", "\u6c47\u4e30"]),
    makeHkStock("0388", "HKEX \u00b7 \u9999\u6e2f\u4ea4\u6613\u6240", "HKD", ["HKEX", "\u6e2f\u4ea4\u6240"]),
    makeHkStock("1299", "AIA Group \u00b7 \u53cb\u90a6\u4fdd\u9669", "HKD", ["AIA", "\u53cb\u90a6"]),
    makeHkStock("0941", "China Mobile \u00b7 \u4e2d\u56fd\u79fb\u52a8", "HKD", ["CHINAMOBILE", "\u4e2d\u56fd\u79fb\u52a8"]),
    makeHkStock("0883", "CNOOC \u00b7 \u4e2d\u56fd\u6d77\u6d0b\u77f3\u6cb9", "HKD", ["CNOOC", "\u4e2d\u6d77\u6cb9"]),
    makeHkStock("0939", "China Construction Bank \u00b7 \u5efa\u8bbe\u94f6\u884c", "HKD", ["CCB", "\u5efa\u884c"]),
    makeHkStock("1398", "ICBC \u00b7 \u5de5\u5546\u94f6\u884c", "HKD", ["ICBC", "\u5de5\u884c"]),
    makeHkStock("2318", "Ping An Insurance \u00b7 \u4e2d\u56fd\u5e73\u5b89", "HKD", ["PINGAN", "\u5e73\u5b89"]),
    makeHkStock("2359", "WuXi AppTec \u00b7 \u836f\u660e\u5eb7\u5fb7", "HKD", ["WUXI", "\u836f\u660e\u5eb7\u5fb7"]),
    makeHkStock("0175", "Geely Auto \u00b7 \u5409\u5229\u6c7d\u8f66", "HKD", ["GEELY", "\u5409\u5229"]),
    makeHkStock("0001", "CK Hutchison \u00b7 \u957f\u548c", "HKD", ["CKH", "\u957f\u548c"]),
    makeHkStock("2800", "Tracker Fund of HK \u00b7 \u76c8\u5bcc\u57fa\u91d1", "HKD", ["TRAHK", "\u76c8\u5bcc\u57fa\u91d1"]),
    makeHkStock("3033", "CSOP HSTECH ETF \u00b7 \u5357\u65b9\u6052\u751f\u79d1\u6280", "HKD", ["HSTECHETF", "\u6052\u79d1ETF"]),
  ];

  const POPULAR_CN_STOCKS = [
    makeCnStock("600519.SS", "\u8d35\u5dde\u8305\u53f0 \u00b7 Kweichow Moutai", "SH", "CNY", false, ["MOUTAI", "GZMT", "\u8305\u53f0"]),
    makeCnStock("300750.SZ", "\u5b81\u5fb7\u65f6\u4ee3 \u00b7 CATL", "SZ", "CNY", false, ["CATL", "NDSD", "\u5b81\u5fb7\u65f6\u4ee3"]),
    makeCnStock("688981.SS", "\u4e2d\u82af\u56fd\u9645 \u00b7 SMIC", "STAR", "CNY", false, ["SMIC", "ZXGJ", "\u4e2d\u82af"]),
    makeCnStock("688256.SS", "\u5bd2\u6b66\u7eaa \u00b7 Cambricon", "STAR", "CNY", false, ["CAMBRICON", "HWJ", "\u5bd2\u6b66\u7eaa"]),
    makeCnStock("688041.SS", "\u6d77\u5149\u4fe1\u606f \u00b7 Hygon", "STAR", "CNY", false, ["HYGON", "HGXX", "\u6d77\u5149"]),
    makeCnStock("002594.SZ", "\u6bd4\u4e9a\u8fea \u00b7 BYD", "SZ", "CNY", false, ["BYD", "\u6bd4\u4e9a\u8fea"]),
    makeCnStock("601318.SS", "\u4e2d\u56fd\u5e73\u5b89 \u00b7 Ping An", "SH", "CNY", false, ["PINGAN", "ZGPA", "\u5e73\u5b89"]),
    makeCnStock("600036.SS", "\u62db\u5546\u94f6\u884c \u00b7 China Merchants Bank", "SH", "CNY", false, ["CMB", "ZSYH", "\u62db\u884c"]),
    makeCnStock("601398.SS", "\u5de5\u5546\u94f6\u884c \u00b7 ICBC", "SH", "CNY", false, ["ICBC", "GSYH", "\u5de5\u884c"]),
    makeCnStock("601857.SS", "\u4e2d\u56fd\u77f3\u6cb9 \u00b7 PetroChina", "SH", "CNY", false, ["PETROCHINA", "ZGSY"]),
    makeCnStock("600900.SS", "\u957f\u6c5f\u7535\u529b \u00b7 Yangtze Power", "SH", "CNY", false, ["CJDL", "\u957f\u7535"]),
    makeCnStock("601899.SS", "\u7d2b\u91d1\u77ff\u4e1a \u00b7 Zijin Mining", "SH", "CNY", false, ["ZIJIN", "ZJKY"]),
    makeCnStock("000858.SZ", "\u4e94\u7cae\u6db2 \u00b7 Wuliangye", "SZ", "CNY", false, ["WULIANGYE", "WLY", "\u4e94\u7cae\u6db2"]),
    makeCnStock("000333.SZ", "\u7f8e\u7684\u96c6\u56e2 \u00b7 Midea", "SZ", "CNY", false, ["MIDEA", "MDJT", "\u7f8e\u7684"]),
    makeCnStock("000651.SZ", "\u683c\u529b\u7535\u5668 \u00b7 Gree", "SZ", "CNY", false, ["GREE", "GLDQ", "\u683c\u529b"]),
    makeCnStock("000001.SZ", "\u5e73\u5b89\u94f6\u884c \u00b7 Ping An Bank", "SZ", "CNY", false, ["PAB", "PAYH", "\u5e73\u5b89\u94f6\u884c"]),
    makeCnStock("002475.SZ", "\u7acb\u8baf\u7cbe\u5bc6 \u00b7 Luxshare", "SZ", "CNY", false, ["LUXSHARE", "LXJM"]),
    makeCnStock("300308.SZ", "\u4e2d\u9645\u65ed\u521b \u00b7 Innolight", "SZ", "CNY", false, ["INNOLIGHT", "ZJXC"]),
    makeCnStock("300059.SZ", "\u4e1c\u65b9\u8d22\u5bcc \u00b7 East Money", "SZ", "CNY", false, ["EASTMONEY", "DFCF"]),
    makeCnStock("300760.SZ", "\u8fc8\u745e\u533b\u7597 \u00b7 Mindray", "SZ", "CNY", false, ["MINDRAY", "MRYL"]),
    makeCnStock("600276.SS", "\u6052\u745e\u533b\u836f \u00b7 Hengrui Pharma", "SH", "CNY", false, ["HENGRUI", "HRYY"]),
    makeCnStock("603259.SS", "\u836f\u660e\u5eb7\u5fb7 \u00b7 WuXi AppTec", "SH", "CNY", false, ["WUXI", "YMKD"]),
    makeCnStock("601138.SS", "\u5de5\u4e1a\u5bcc\u8054 \u00b7 Foxconn Ind", "SH", "CNY", false, ["FII", "GYFL"]),
    makeCnStock("510300.SS", "\u6caa\u6df1300ETF \u00b7 Huatai-PB CSI 300 ETF", "SH", "CNY", true, ["CSI300ETF", "\u6caa\u6df1300ETF"]),
    makeCnStock("588000.SS", "\u79d1\u521b50ETF \u00b7 ChinaAMC STAR 50 ETF", "SH", "CNY", true, ["STAR50ETF", "\u79d1\u521b50ETF"]),
    makeCnStock("159915.SZ", "\u521b\u4e1a\u677fETF \u00b7 E Fund ChiNext ETF", "SZ", "CNY", true, ["CHINEXTETF", "\u521b\u4e1a\u677fETF"]),
    makeCnStock("510500.SS", "\u4e2d\u8bc1500ETF \u00b7 Southern CSI 500 ETF", "SH", "CNY", true, ["CSI500ETF"]),
  ];

  const FX_POPULAR = [
    makeFx("EUR/USD", "EUR="   , "Euro / US Dollar"                   , ["EUR", "EURO"], "FX"),
    makeFx("USD/JPY", "JPY="   , "US Dollar / Japanese Yen"           , ["JPY", "YEN"], "FX"),
    makeFx("GBP/USD", "GBP="   , "British Pound / US Dollar"          , ["GBP", "POUND", "STERLING", "CABLE"], "FX"),
    makeFx("USD/CHF", "CHF="   , "US Dollar / Swiss Franc"            , ["CHF", "SWISSIE"], "FX"),
    makeFx("AUD/USD", "AUD="   , "Australian Dollar / US Dollar"      , ["AUD", "AUSSIE"], "FX"),
    makeFx("USD/CAD", "CAD="   , "US Dollar / Canadian Dollar"        , ["CAD", "LOONIE"], "FX"),
    makeFx("NZD/USD", "NZD="   , "New Zealand Dollar / US Dollar"     , ["NZD", "KIWI"], "FX"),
    makeFx("USD/CNH", "CNH="   , "US Dollar / Chinese Yuan (Offshore)", ["CNH", "YUAN"], "FX"),
    makeFx("USD/CNY", "CNY="   , "US Dollar / Chinese Yuan"           , ["CNY", "RENMINBI"], "FX"),
    makeFx("EUR/GBP", "EURGBP=", "Euro / British Pound"               , [], "FX"),
    makeFx("EUR/JPY", "EURJPY=", "Euro / Japanese Yen"                , [], "FX"),
    makeFx("GBP/JPY", "GBPJPY=", "British Pound / Japanese Yen"       , [], "FX"),
    makeFx("XAU/USD", "XAU="   , "Gold / US Dollar Spot"              , ["GOLD", "XAU"], "METAL"),
    makeFx("XAG/USD", "XAG="   , "Silver / US Dollar Spot"            , ["SILVER", "XAG"], "METAL"),
    makeFx("XPT/USD", "XPT="   , "Platinum / US Dollar Spot"          , ["PLATINUM", "XPT"], "METAL"),
    makeFx("XPD/USD", "XPD="   , "Palladium / US Dollar Spot"         , ["PALLADIUM", "XPD"], "METAL"),
  ];

  const FX_EXTRA_RAW = [
    "AUD/CAD|AUDCAD=|Australian Dollar / Canadian Dollar",
    "AUD/CHF|AUDCHF=|Australian Dollar / Swiss Franc",
    "AUD/CNY|AUDCNY=|Australian Dollar / Chinese Renminbi",
    "AUD/HKD|AUDHKD=|Australian Dollar / Hong Kong Dollar",
    "AUD/JPY|AUDJPY=|Australian Dollar / Japanese Yen",
    "AUD/MXN|AUDMXN=|Australian Dollar / Mexican Peso",
    "AUD/NZD|AUDNZD=|Australian Dollar / New Zealand Dollar",
    "AUD/SGD|AUDSGD=|Australian Dollar / Singapore Dollar",
    "AUD/ZAR|AUDZAR=|Australian Dollar / South African Rand",
    "BWP/USD|BWP=|Botswana Pula / US Dollar",
    "CAD/CHF|CADCHF=|Canadian Dollar / Swiss Franc",
    "CAD/CNY|CADCNY=|Canadian Dollar / Chinese Renminbi",
    "CAD/CZK|CADCZK=|Canadian Dollar / Czech Koruna",
    "CAD/DKK|CADDKK=|Canadian Dollar / Danish Krone",
    "CAD/HKD|CADHKD=|Canadian Dollar / Hong Kong Dollar",
    "CAD/JPY|CADJPY=|Canadian Dollar / Japanese Yen",
    "CAD/MXN|CADMXN=|Canadian Dollar / Mexican Peso",
    "CAD/NOK|CADNOK=|Canadian Dollar / Norwegian Krone",
    "CAD/PLN|CADPLN=|Canadian Dollar / Polish Zloty",
    "CAD/SEK|CADSEK=|Canadian Dollar / Swedish Krona",
    "CAD/SGD|CADSGD=|Canadian Dollar / Singapore Dollar",
    "CAD/TRY|CADTRY=|Canadian Dollar / Turkish Lira",
    "CAD/ZAR|CADZAR=|Canadian Dollar / South African Rand",
    "CHF/CNY|CHFCNY=|Swiss Franc / Chinese Renminbi",
    "CHF/CZK|CHFCZK=|Swiss Franc / Czech Koruna",
    "CHF/DKK|CHFDKK=|Swiss Franc / Danish Krone",
    "CHF/HKD|CHFHKD=|Swiss Franc / Hong Kong Dollar",
    "CHF/HUF|CHFHUF=|Swiss Franc / Hungarian Forint",
    "CHF/JPY|CHFJPY=|Swiss Franc / Japanese Yen",
    "CHF/MXN|CHFMXN=|Swiss Franc / Mexican Peso",
    "CHF/NOK|CHFNOK=|Swiss Franc / Norwegian Krone",
    "CHF/PLN|CHFPLN=|Swiss Franc / Polish Zloty",
    "CHF/SEK|CHFSEK=|Swiss Franc / Swedish Krona",
    "CHF/SGD|CHFSGD=|Swiss Franc / Singapore Dollar",
    "CHF/TRY|CHFTRY=|Swiss Franc / Turkish Lira",
    "CHF/ZAR|CHFZAR=|Swiss Franc / South African Rand",
    "CNY/JPY|CNYJPY=|Chinese Renminbi / Japanese Yen",
    "CZK/JPY|CZKJPY=|Czech Koruna / Japanese Yen",
    "DKK/JPY|DKKJPY=|Danish Krone / Japanese Yen",
    "EUR/AUD|EURAUD=|Euro / Australian Dollar",
    "EUR/BRL|EURBRL=|Euro / Brazilian Real",
    "EUR/CAD|EURCAD=|Euro / Canadian Dollar",
    "EUR/CHF|EURCHF=|Euro / Swiss Franc",
    "EUR/CNY|EURCNY=|Euro / Chinese Renminbi",
    "EUR/CZK|EURCZK=|Euro / Czech Koruna",
    "EUR/DKK|EURDKK=|Euro / Danish Krone",
    "EUR/HKD|EURHKD=|Euro / Hong Kong Dollar",
    "EUR/HUF|EURHUF=|Euro / Hungarian Forint",
    "EUR/IDR|EURIDR=|Euro / Indonesian Rupiah",
    "EUR/ILS|EURILS=|Euro / Israeli Shekel",
    "EUR/INR|EURINR=|Euro / Indian Rupee",
    "EUR/KRW|EURKRW=|Euro / Korean Won",
    "EUR/MXN|EURMXN=|Euro / Mexican Peso",
    "EUR/MYR|EURMYR=|Euro / Malaysian Ringgit",
    "EUR/NOK|EURNOK=|Euro / Norwegian Krone",
    "EUR/NZD|EURNZD=|Euro / New Zealand Dollar",
    "EUR/PHP|EURPHP=|Euro / Philippine Peso",
    "EUR/PLN|EURPLN=|Euro / Polish Zloty",
    "EUR/RON|EURRON=|Euro / Romanian New Leu",
    "EUR/SEK|EURSEK=|Euro / Swedish Krona",
    "EUR/SGD|EURSGD=|Euro / Singapore Dollar",
    "EUR/THB|EURTHB=|Euro / Thai Baht",
    "EUR/TRY|EURTRY=|Euro / Turkish Lira",
    "EUR/TWD|EURTWD=|Euro / Taiwan Dollar",
    "EUR/ZAR|EURZAR=|Euro / South African Rand",
    "FJD/USD|FJD=|Fiji Dollar / US Dollar",
    "GBP/AUD|GBPAUD=|British Pound / Australian Dollar",
    "GBP/CAD|GBPCAD=|British Pound / Canadian Dollar",
    "GBP/CHF|GBPCHF=|British Pound / Swiss Franc",
    "GBP/CNY|GBPCNY=|British Pound / Chinese Renminbi",
    "GBP/CZK|GBPCZK=|British Pound / Czech Koruna",
    "GBP/DKK|GBPDKK=|British Pound / Danish Krone",
    "GBP/HKD|GBPHKD=|British Pound / Hong Kong Dollar",
    "GBP/HUF|GBPHUF=|British Pound / Hungarian Forint",
    "GBP/INR|GBPINR=|British Pound / Indian Rupee",
    "GBP/MXN|GBPMXN=|British Pound / Mexican Peso",
    "GBP/NOK|GBPNOK=|British Pound / Norwegian Krone",
    "GBP/NZD|GBPNZD=|British Pound / New Zealand Dollar",
    "GBP/PLN|GBPPLN=|British Pound / Polish Zloty",
    "GBP/SEK|GBPSEK=|British Pound / Swedish Krona",
    "GBP/SGD|GBPSGD=|British Pound / Singapore Dollar",
    "GBP/TRY|GBPTRY=|British Pound / Turkish Lira",
    "GBP/ZAR|GBPZAR=|British Pound / South African Rand",
    "HKD/JPY|HKDJPY=|Hong Kong Dollar / Japanese Yen",
    "HUF/JPY|HUFJPY=|Hungarian Forint / Japanese Yen",
    "MXN/JPY|MXNJPY=|Mexican Peso / Japanese Yen",
    "NOK/JPY|NOKJPY=|Norwegian Krone / Japanese Yen",
    "NZD/CAD|NZDCAD=|New Zealand Dollar / Canadian Dollar",
    "NZD/CHF|NZDCHF=|New Zealand Dollar / Swiss Franc",
    "NZD/CNY|NZDCNY=|New Zealand Dollar / Chinese Renminbi",
    "NZD/CZK|NZDCZK=|New Zealand Dollar / Czech Koruna",
    "NZD/DKK|NZDDKK=|New Zealand Dollar / Danish Krone",
    "NZD/HKD|NZDHKD=|New Zealand Dollar / Hong Kong Dollar",
    "NZD/HUF|NZDHUF=|New Zealand Dollar / Hungarian Forint",
    "NZD/JPY|NZDJPY=|New Zealand Dollar / Japanese Yen",
    "NZD/MXN|NZDMXN=|New Zealand Dollar / Mexican Peso",
    "NZD/NOK|NZDNOK=|New Zealand Dollar / Norwegian Krone",
    "NZD/PLN|NZDPLN=|New Zealand Dollar / Polish Zloty",
    "NZD/SEK|NZDSEK=|New Zealand Dollar / Swedish Krona",
    "NZD/SGD|NZDSGD=|New Zealand Dollar / Singapore Dollar",
    "NZD/ZAR|NZDZAR=|New Zealand Dollar / South African Rand",
    "PGK/USD|PGK=|Papua New Guinea Kina / US Dollar",
    "PLN/JPY|PLNJPY=|Polish Zloty / Japanese Yen",
    "SEK/JPY|SEKJPY=|Swedish Krona / Japanese Yen",
    "SGD/JPY|SGDJPY=|Singapore Dollar / Japanese Yen",
    "TRY/JPY|TRYJPY=|Turkish Lira / Japanese Yen",
    "USD/AED|AED=|US Dollar / UAE Dirham",
    "USD/ALL|ALL=|US Dollar / Albanian Lek",
    "USD/AMD|AMD=|US Dollar / Armenian Dram",
    "USD/AOA|AOA=|US Dollar / Angolan Kwanza",
    "USD/ARS|ARS=|US Dollar / Argentine Peso",
    "USD/AZN|AZN=|US Dollar / Azerbaijan Manat",
    "USD/BAM|BAM=|US Dollar / Bosnian Mark",
    "USD/BBD|BBD=|US Dollar / Barbados Dollar",
    "USD/BDT|BDT=|US Dollar / Bangladesh Taka",
    "USD/BHD|BHD=|US Dollar / Bahraini Dinar",
    "USD/BND|BND=|US Dollar / Brunei Dollar",
    "USD/BOB|BOB=|US Dollar / Bolivian Boliviano",
    "USD/BRL|BRL=|US Dollar / Brazilian Real",
    "USD/BSD|BSD=|US Dollar / Bahamian Dollar",
    "USD/BYN|BYN=|US Dollar / Belarusian Ruble",
    "USD/CLP|CLP=|US Dollar / Chilean Peso",
    "USD/COP|COP=|US Dollar / Colombian Peso",
    "USD/CRC|CRC=|US Dollar / Costa Rica Colon",
    "USD/CZK|CZK=|US Dollar / Czech Koruna",
    "USD/DKK|DKK=|US Dollar / Danish Krone",
    "USD/DOP|DOP=|US Dollar / Dominican Peso",
    "USD/DZD|DZD=|US Dollar / Algerian Dinar",
    "USD/EGP|EGP=|US Dollar / Egyptian Pound",
    "USD/ETB|ETB=|US Dollar / Ethiopian Birr",
    "USD/GEL|GEL=|US Dollar / Georgian Lari",
    "USD/GHS|GHS=|US Dollar / Ghanaian Cedi",
    "USD/GTQ|GTQ=|US Dollar / Guatemala Quetzal",
    "USD/HKD|HKD=|US Dollar / Hong Kong Dollar",
    "USD/HNL|HNL=|US Dollar / Honduras Lempira",
    "USD/HUF|HUF=|US Dollar / Hungarian Forint",
    "USD/IDR|IDR=|US Dollar / Indonesian Rupiah",
    "USD/ILS|ILS=|US Dollar / Israeli Shekel",
    "USD/INR|INR=|US Dollar / Indian Rupee",
    "USD/ISK|ISK=|US Dollar / Iceland Krona",
    "USD/JMD|JMD=|US Dollar / Jamaican Dollar",
    "USD/JOD|JOD=|US Dollar / Jordanian Dinar",
    "USD/KES|KES=|US Dollar / Kenyan Shilling",
    "USD/KHR|KHR=|US Dollar / Cambodia Riel",
    "USD/KRW|KRW=|US Dollar / Korean Won",
    "USD/KWD|KWD=|US Dollar / Kuwaiti Dinar",
    "USD/KZT|KZT=|US Dollar / Kazakhstan Tenge",
    "USD/LAK|LAK=|US Dollar / Lao Kip",
    "USD/LBP|LBP=|US Dollar / Lebanese Pound",
    "USD/LKR|LKR=|US Dollar / Sri Lanka Rupee",
    "USD/MAD|MAD=|US Dollar / Moroccan Dirham",
    "USD/MDL|MDL=|US Dollar / Moldovan Leu",
    "USD/MKD|MKD=|US Dollar / North Macedonian Denar",
    "USD/MMK|MMK=|US Dollar / Myanmar Kyat",
    "USD/MNT|MNT=|US Dollar / Mongolian Tugrik",
    "USD/MOP|MOP=|US Dollar / Macau Pataca",
    "USD/MUR|MUR=|US Dollar / Mauritius Rupee",
    "USD/MXN|MXN=|US Dollar / Mexican Peso",
    "USD/MYR|MYR=|US Dollar / Malaysian Ringgit",
    "USD/MZN|MZN=|US Dollar / Mozambique Metical",
    "USD/NAD|NAD=|US Dollar / Namibian Dollar",
    "USD/NGN|NGN=|US Dollar / Nigerian Naira",
    "USD/NIO|NIO=|US Dollar / Nicaragua Cordoba",
    "USD/NOK|NOK=|US Dollar / Norwegian Krone",
    "USD/NPR|NPR=|US Dollar / Nepalese Rupee",
    "USD/OMR|OMR=|US Dollar / Omani Rial",
    "USD/PAB|PAB=|US Dollar / Panama Balboa",
    "USD/PEN|PEN=|US Dollar / Peruvian Sol",
    "USD/PHP|PHP=|US Dollar / Philippine Peso",
    "USD/PKR|PKR=|US Dollar / Pakistani Rupee",
    "USD/PLN|PLN=|US Dollar / Polish Zloty",
    "USD/PYG|PYG=|US Dollar / Paraguayan Guarani",
    "USD/QAR|QAR=|US Dollar / Qatar Rial",
    "USD/RON|RON=|US Dollar / Romanian New Leu",
    "USD/RSD|RSD=|US Dollar / Serbian Dinar",
    "USD/RUB|RUB=|US Dollar / Russian Ruble",
    "USD/RWF|RWF=|US Dollar / Rwanda Franc",
    "USD/SAR|SAR=|US Dollar / Saudi Arabian Riyal",
    "USD/SEK|SEK=|US Dollar / Swedish Krona",
    "USD/SGD|SGD=|US Dollar / Singapore Dollar",
    "USD/THB|THB=|US Dollar / Thai Baht",
    "USD/TND|TND=|US Dollar / Tunisian Dinar",
    "USD/TRY|TRY=|US Dollar / Turkish Lira",
    "USD/TTD|TTD=|US Dollar / Trinidad & Tobago Dollar",
    "USD/TWD|TWD=|US Dollar / Taiwan Dollar",
    "USD/TZS|TZS=|US Dollar / Tanzanian Shilling",
    "USD/UAH|UAH=|US Dollar / Ukraine Hryvnia",
    "USD/UGX|UGX=|US Dollar / Ugandan Shilling",
    "USD/UYU|UYU=|US Dollar / Uruguayan New Peso",
    "USD/UZS|UZS=|US Dollar / Uzbekistan Sum",
    "USD/VND|VND=|US Dollar / Vietnam Dong",
    "USD/XAF|XAF=|US Dollar / Central African CFA Franc BEAC",
    "USD/XOF|XOF=|US Dollar / West African CFA Franc BCEAO",
    "USD/ZAR|ZAR=|US Dollar / South African Rand",
    "USD/ZMW|ZMW=|US Dollar / Zambian Kwacha",
    "XAU/GBP|XAUGBP=|Gold / British Pound|M",
    "ZAR/JPY|ZARJPY=|South African Rand / Japanese Yen",
  ];

  const FUT_POPULAR_COUNT = 22;
  const FUT_DEFS = [
    makeFut("ES1!"  , "@SP.1" , "E-mini S&P 500 Futures"         , "CME"  , ["ES1", "ES=F", "SP1!", "ES", "SP500"], "ct", null),
    makeFut("NQ1!"  , "@ND.1" , "E-mini NASDAQ-100 Futures"      , "CME"  , ["NQ1", "NQ=F", "ND1!", "NQ", "NASDAQ100"], "ct", null),
    makeFut("YM1!"  , "@DJ.1" , "E-mini Dow Jones Futures"       , "CBOT" , ["YM1", "YM=F", "DJ1!", "YM", "DOW"], "ct", null),
    makeFut("RTY1!" , "@TFS.1", "E-mini Russell 2000 Futures"    , "CME"  , ["RTY!", "RTY1", "RTY=F", "TFS1!", "RTY", "RUSSELL"], "ct", null, { altBars: true, histVer: 4, source: "Yahoo / CNBC" }),
    makeFut("CL1!"  , "@CL.1" , "WTI Crude Oil Futures"          , "NYMEX", ["CL1", "CL=F", "CL", "WTI", "CRUDE", "OIL", "USOIL", "CRUDEOIL", "WTIOIL"], "ct", null),
    makeFut("BRN1!" , "@LCO.1", "ICE Brent Crude Oil Futures"    , "ICE"  , ["BZ1!", "BZ1", "BZ=F", "BRN1", "LCO1!", "BRENT", "UKOIL", "BRENTOIL", "OIL"], "ct", null),
    makeFut("NG1!"  , "@NG.1" , "Henry Hub Natural Gas Futures"  , "NYMEX", ["NG1", "NG=F", "NG", "NATGAS", "GAS", "NATURALGAS", "HENRYHUB"], "ct", 3),
    makeFut("GC1!"  , "@GC.1" , "Gold Futures"                   , "COMEX", ["GC1", "GC=F", "GC", "GOLD"], "ct", null),
    makeFut("SI1!"  , "@SI.1" , "Silver Futures"                 , "COMEX", ["SI1", "SI=F", "SI", "SILVER"], "ct", 3),
    makeFut("HG1!"  , "@HG.1" , "High Grade Copper Futures"      , "COMEX", ["HG1", "HG=F", "HG", "COPPER"], "ct", 4),
    makeFut("ZB1!"  , "@US.1" , "30-Year US Treasury Bond"       , "CBOT" , ["ZB1", "ZB=F", "US1!", "ZB", "TBOND"], "ct", 4),
    makeFut("ZN1!"  , "@TY.1" , "10-Year US Treasury Note"       , "CBOT" , ["ZN1", "ZN=F", "TY1!", "ZN", "TNOTE"], "ct", 4),
    makeFut("ZT1!"  , "@TU.1" , "2-Year US Treasury Note"        , "CBOT" , ["ZT1", "ZT=F", "TU1!", "ZT"], "ct", 4),
    makeFut("DX1!"  , "@DX.1" , "US Dollar Index Futures"        , "ICE"  , ["DX1", "DX=F", "DXY"], "ct", 3),
    makeFut("6E1!"  , "@URO.1", "Euro FX Futures"                , "CME"  , ["6E1", "6E=F", "URO1!", "6E"], "ct", 4),
    makeFut("6J1!"  , "@JY.1" , "Japanese Yen Futures"           , "CME"  , ["6J1", "6J=F", "JY1!", "6J"], "ct", 6),
    makeFut("VX1!"  , "@VX.1" , "CBOE VIX Futures"               , "CFE"  , ["VX1", "VX=F", "VX", "VIX"], "ct", null),
    makeFut("ZC1!"  , "@C.1"  , "Corn Futures"                   , "CBOT" , ["ZC1", "ZC=F", "C1!", "ZC", "CORN"], "ct", null),
    makeFut("ZS1!"  , "@S.1"  , "Soybean Futures"                , "CBOT" , ["ZS1", "ZS=F", "S1!", "ZS", "SOYBEANS", "SOY", "SOYBEAN"], "ct", null),
    makeFut("ZW1!"  , "@W.1"  , "Chicago SRW Wheat Futures"      , "CBOT" , ["ZW1", "ZW=F", "W1!", "ZW", "WHEAT"], "ct", null),
    makeFut("BTC1!" , "@BTC.1", "CME Bitcoin Futures"            , "CME"  , ["BTC1", "BTC=F"], "ct", null),
    makeFut("ETH1!" , "@ETH.1", "CME Ether Futures"              , "CME"  , ["ETH1", "ETH=F"], "ct", null),
    makeFut("EMD1!" , "@MD.1" , "E-mini S&P MidCap 400 Futures"  , "CME"  , ["EMD1", "EMD=F", "MD1!", "EMD"], "ct", null),
    makeFut("MYM1!" , "@MDJ.1", "Micro E-mini Dow Futures"       , "CBOT" , ["MYM1", "MYM=F", "MDJ1!", "MYM"], "ct", null),
    makeFut("NKD1!" , "@NK.1" , "Nikkei 225 USD Futures"         , "CME"  , ["NKD1", "NKD=F", "NK1!", "NKD", "NIKKEI"], "ct", null),
    makeFut("N2251!", "@JNI.1", "Nikkei 225 Futures (Osaka)"     , "OSE"  , ["JNI1!", "JNI1", "NK225", "NIKKEI225"], ""  , null),
    makeFut("Z1!"   , "@FFI.1", "FTSE 100 Index Futures"         , "ICE"  , ["FFI1!", "FFI1", "FTSE", "FTSE100"], "ct", null),
    makeFut("FCE1!" , "@FCE.1", "CAC 40 Index Futures"           , "ENXT" , ["FCE1", "CAC40"], ""  , null),
    makeFut("AP1!"  , "@SPI.1", "SPI 200 Index Futures"          , "ASX"  , ["SPI1!", "SPI1", "ASX200"], "ct", null),
    makeFut("YAP1!" , "@YAP.1", "S&P/ASX 200 Futures"            , "ASX"  , ["YAP1"], ""  , null),
    makeFut("RB1!"  , "@RB.1" , "RBOB Gasoline Futures"          , "NYMEX", ["RB1", "RB=F", "RB", "GASOLINE", "GAS", "RBOB"], "ct", 4),
    makeFut("HO1!"  , "@HO.1" , "ULSD Heating Oil Futures"       , "NYMEX", ["HO1", "HO=F", "HO", "HEATINGOIL", "DIESEL"], "ct", 4),
    makeFut("QM1!"  , "@QM.1" , "E-mini Crude Oil Futures"       , "NYMEX", ["QM1", "QM=F", "QM"], ""  , null),
    makeFut("G1!"   , "@GAS.1", "ICE Low Sulphur Gasoil Futures" , "ICE"  , ["GAS1!", "GAS1", "GASOIL"], "ct", null),
    makeFut("CB1!"  , "@CB.1" , "LA CARBOB Gasoline Futures"     , "NYMEX", ["CARBOB"], ""  , 4),
    makeFut("UX1!"  , "@UXX.1", "Uranium U3O8 Futures"           , "NYMEX", ["UX1", "UXX1!", "URANIUM"], ""  , null),
    makeFut("PL1!"  , "@PL.1" , "Platinum Futures"               , "NYMEX", ["PL1", "PL=F", "PL", "PLATINUM"], "ct", null),
    makeFut("PA1!"  , "@PA.1" , "Palladium Futures"              , "NYMEX", ["PA1", "PA=F", "PA", "PALLADIUM"], "ct", null),
    makeFut("MGC1!" , "@MGC.1", "Micro Gold Futures"             , "COMEX", ["MGC1", "MGC=F", "MGC"], "ct", null),
    makeFut("ALI1!" , "@AL.1" , "Aluminum Futures (COMEX)"       , "COMEX", ["ALI1", "AL1!", "ALUMINUM"], "ct", null),
    makeFut("HRC1!" , "@HRC.1", "US Hot-Rolled Coil Steel"       , "COMEX", ["HRC1", "STEEL"], "ct", null),
    makeFut("TIO1!" , "@TIO.1", "Iron Ore 62% Fe CFR China"      , "COMEX", ["TIO1", "IRONORE"], ""  , null),
    makeFut("LAL1!" , "@LAL.1", "LME Aluminum Futures"           , "LME"  , ["ALUMINIUM"], ""  , null),
    makeFut("NI1!"  , "@NI.1" , "LME Nickel Futures"             , "LME"  , ["NICKEL"], ""  , null),
    makeFut("LZN1!" , "@LZN.1", "LME Zinc Futures"               , "LME"  , ["ZINC"], ""  , null),
    makeFut("LSN1!" , "@LSN.1", "LME Tin Futures"                , "LME"  , ["TIN"], ""  , null),
    makeFut("LLH1!" , "@LLH.1", "LME Lithium Hydroxide Futures"  , "LME"  , ["LITHIUM"], ""  , null),
    makeFut("TN1!"  , "@TN.1" , "Ultra 10-Year US Treasury Note" , "CBOT" , ["TN1", "TN=F", "TN"], "ct", 4),
    makeFut("ZF1!"  , "@FV.1" , "5-Year US Treasury Note"        , "CBOT" , ["ZF1", "ZF=F", "FV1!", "ZF"], "ct", 4),
    makeFut("SR31!" , "@SRA.1", "CME 3-Month SOFR Rate"          , "CME"  , ["SR31", "SRA1!", "SOFR"], ""  , 4),
    makeFut("6B1!"  , "@BP.1" , "British Pound Futures"          , "CME"  , ["6B1", "6B=F", "BP1!", "6B"], "ct", 4),
    makeFut("6A1!"  , "@AD.1" , "Australian Dollar Futures"      , "CME"  , ["6A1", "6A=F", "AD1!", "6A"], "ct", 4),
    makeFut("KE1!"  , "@KW.1" , "KC HRW Wheat Futures"           , "CBOT" , ["KE1", "KE=F", "KW1!", "KE"], "ct", null),
    makeFut("ZM1!"  , "@SM.1" , "Soybean Meal Futures"           , "CBOT" , ["ZM1", "ZM=F", "SM1!"], "ct", null),
    makeFut("ZL1!"  , "@BO.1" , "Soybean Oil Futures"            , "CBOT" , ["ZL1", "ZL=F", "BO1!"], "ct", null),
    makeFut("ZO1!"  , "@O.1"  , "Oats Futures"                   , "CBOT" , ["ZO1", "ZO=F", "O1!", "OATS"], "ct", null),
    makeFut("ZR1!"  , "@RR.1" , "Rough Rice Futures"             , "CBOT" , ["ZR1", "ZR=F", "RR1!", "RICE"], "ct", null),
    makeFut("KC1!"  , "@KC.1" , "Coffee C Futures"               , "ICE"  , ["KC1", "KC=F", "KC", "COFFEE"], "ct", null),
    makeFut("RC1!"  , "@LRC.1", "Robusta Coffee Futures"         , "ICE"  , ["RC1", "LRC1!", "ROBUSTA"], ""  , null),
    makeFut("SB1!"  , "@SB.1" , "Sugar No. 11 Futures"           , "ICE"  , ["SB1", "SB=F", "SB", "SUGAR"], "ct", null),
    makeFut("CC1!"  , "@CC.1" , "US Cocoa Futures"               , "ICE"  , ["CC1", "CC=F", "CC", "COCOA"], "ct", null),
    makeFut("LCC1!" , "@LCC.1", "London Cocoa Futures"           , "ICE"  , ["LCC1"], ""  , null),
    makeFut("CT1!"  , "@CT.1" , "Cotton No. 2 Futures"           , "ICE"  , ["CT1", "CT=F", "CT", "COTTON"], "ct", null),
    makeFut("OJ1!"  , "@OJ.1" , "Orange Juice Futures"           , "ICE"  , ["OJ1", "OJ=F", "OJ"], "ct", null),
    makeFut("LBR1!" , "@LBR.1", "Lumber Futures"                 , "CME"  , ["LBR1", "LBR=F", "LBS1!", "LUMBER"], "ct", null),
    makeFut("LE1!"  , "@LC.1" , "Live Cattle Futures"            , "CME"  , ["LE1", "LE=F", "LC1!", "LE", "CATTLE"], "ct", 3),
    makeFut("GF1!"  , "@FC.1" , "Feeder Cattle Futures"          , "CME"  , ["GF1", "GF=F", "FC1!", "GF"], "ct", 3),
    makeFut("HE1!"  , "@LH.1" , "Lean Hogs Futures"              , "CME"  , ["HE1", "HE=F", "LH1!", "HE", "HOGS"], "ct", 3),
    makeFut("DC1!"  , "@DA.1" , "Class III Milk Futures"         , "CME"  , ["DC1", "DA1!", "MILK"], "ct", null),
  ];

  const allFx = [];
  for (let i = 0; i < FX_EXTRA_RAW.length; i++) {
    const parts = FX_EXTRA_RAW[i].split("|");
    allFx.push(makeFx(parts[0], parts[1], parts[2], [], parts[3] === "M" ? "METAL" : "FX"));
  }
  const FUT_POPULAR = FUT_DEFS.slice(0, FUT_POPULAR_COUNT);
  const FUT_REST = FUT_DEFS.slice(FUT_POPULAR_COUNT);

  const FX_BY_PAIR = new Map();
  const FX_BY_CNBC = new Map();
  const FUT_BY_KEY = new Map();
  const FUT_BY_CNBC = new Map();
  const CNBC_BY_SYM = new Map();
  const QQ_BY_SYM = new Map();
  const HK_BY_CODE = new Map();
  const CN_BY_ID = new Map();
  const CN_BY_CODE = new Map();
  const POPULAR_HK_CODES = new Set();
  const POPULAR_CN_IDS = new Set();
  for (const s of [...FX_POPULAR, ...allFx]) {
    FX_BY_PAIR.set(s.pair, s);
    FX_BY_CNBC.set(s.cnbcSym, s);
    CNBC_BY_SYM.set(s.cnbcSym, s);
  }
  for (const s of FUT_DEFS) {
    FUT_BY_CNBC.set(s.cnbcSym, s);
    CNBC_BY_SYM.set(s.cnbcSym, s);
    for (const k of s.exactKeys) {
      if (!FUT_BY_KEY.has(k)) FUT_BY_KEY.set(k, s);
    }
  }

  const _SAFE_HL_COIN_RE = /^[A-Z0-9]{1,16}$/;
  const HL_XYZ_DESC_OVERRIDES = {
    CL: "WTI Crude Oil Perp (Hyperliquid xyz \u00b7 24/7)",
    BRENTOIL: "Brent Crude Oil Perp (Hyperliquid xyz \u00b7 24/7)",
    XYZ100: "NASDAQ-100 Index Perp (Hyperliquid xyz \u00b7 24/7)",
    SP500: "S&P 500 Index Perp (Hyperliquid xyz \u00b7 24/7)",
    GOLD: "Gold Perp (Hyperliquid xyz \u00b7 24/7)",
    SILVER: "Silver Perp (Hyperliquid xyz \u00b7 24/7)",
    NATGAS: "Natural Gas Perp (Hyperliquid xyz \u00b7 24/7)",
    COPPER: "Copper Perp (Hyperliquid xyz \u00b7 24/7)",
    PLATINUM: "Platinum Perp (Hyperliquid xyz \u00b7 24/7)",
    PALLADIUM: "Palladium Perp (Hyperliquid xyz \u00b7 24/7)",
    HO: "Heating Oil Perp (Hyperliquid xyz \u00b7 24/7)",
    EUR: "EUR/USD Perp (Hyperliquid xyz \u00b7 24/7)",
    JPY: "USD/JPY Perp (Hyperliquid xyz \u00b7 24/7)",
    GBP: "GBP/USD Perp (Hyperliquid xyz \u00b7 24/7)",
    JP225: "Nikkei 225 Perp (Hyperliquid xyz \u00b7 24/7)",
    KR200: "KOSPI 200 Perp (Hyperliquid xyz \u00b7 24/7)",
    NVDA: "NVIDIA Perp (Hyperliquid xyz \u00b7 24/7)",
    AAPL: "Apple Perp (Hyperliquid xyz \u00b7 24/7)",
    TSLA: "Tesla Perp (Hyperliquid xyz \u00b7 24/7)",
    GOOGL: "Alphabet Perp (Hyperliquid xyz \u00b7 24/7)",
    AMZN: "Amazon Perp (Hyperliquid xyz \u00b7 24/7)",
    META: "Meta Platforms Perp (Hyperliquid xyz \u00b7 24/7)",
    MSFT: "Microsoft Perp (Hyperliquid xyz \u00b7 24/7)",
    MU: "Micron Technology Perp (Hyperliquid xyz \u00b7 24/7)",
    AMD: "AMD Perp (Hyperliquid xyz \u00b7 24/7)",
    SOXL: "3x Semiconductor Bull ETF Perp (Hyperliquid xyz \u00b7 24/7)",
    PLTR: "Palantir Perp (Hyperliquid xyz \u00b7 24/7)",
    MSTR: "Strategy (MSTR) Perp (Hyperliquid xyz \u00b7 24/7)",
    COIN: "Coinbase Perp (Hyperliquid xyz \u00b7 24/7)",
    ANT: "Anthropic Perp (Hyperliquid xyz \u00b7 24/7)",
    SPCX: "SpaceX Perp (Hyperliquid xyz \u00b7 24/7)",
    OPENAI: "OpenAI Pre-IPO Perp (Hyperliquid xyz \u00b7 24/7)",
  };

  function makeHlXyz(coinRaw, desc = "") {
    const c = String(coinRaw || "").trim().toUpperCase();
    const d = desc || HL_XYZ_DESC_OVERRIDES[c] || `${c} Perpetual (Hyperliquid xyz \u00b7 24/7)`;
    const aliases = [c, `XYZ${c}`, `HL${c}`, `HYPERLIQUID${c}`];
    if (c === "CL") aliases.push("OIL", "WTI", "CRUDE", "USOIL");
    else if (c === "BRENTOIL") aliases.push("BRENT", "UKOIL");
    else if (c === "SP500") aliases.push("SPX", "ES");
    else if (c === "XYZ100") aliases.push("NDX", "NQ", "NASDAQ100", "NAS100");
    else if (c === "GOLD") aliases.push("XAU", "GC");
    else if (c === "SILVER") aliases.push("XAG", "SI");
    return {
      id: `XYZ:${c}`,
      label: `xyz:${c}`,
      hlCoin: `xyz:${c}`,
      hlRaw: c,
      provider: "hyperliquid",
      kind: "perp",
      crypto7d: true,
      volUnit: c,
      source: "Hyperliquid",
      exchange: "Hyperliquid XYZ",
      tag: "HL XYZ",
      desc: d,
      descL: d.toLowerCase(),
      aliases,
    };
  }

  const HL_XYZ_POPULAR_COINS = [
    "CL", "BRENTOIL", "XYZ100", "SP500", "NVDA", "AAPL", "TSLA", "GOOGL", "AMZN",
    "META", "MSFT", "MU", "AMD", "SOXL", "GOLD", "SILVER", "NATGAS", "COPPER",
    "PLATINUM", "PLTR", "MSTR", "COIN", "ANT", "SPCX", "OPENAI", "EUR", "JPY", "JP225",
  ];
  const HL_XYZ_POPULAR = HL_XYZ_POPULAR_COINS.map((c) => makeHlXyz(c));
  const HL_XYZ_BY_COIN = new Map();
  let allHlXyzSymbols = [];
  let hlProductsFetchState = "idle"; // idle | loading | loaded | error

  function registerHlXyzSym(coinRaw, desc = "") {
    const c = String(coinRaw || "").trim().toUpperCase().replace(/^XYZ:/, "");
    if (!c || !_SAFE_HL_COIN_RE.test(c)) return null;
    const hit = HL_XYZ_BY_COIN.get(c);
    if (hit) return hit;
    const entry = makeHlXyz(c, desc);
    HL_XYZ_BY_COIN.set(c, entry);
    SYMBOL_BY_ID.set(entry.id, entry);
    return entry;
  }

  function getOrCreateDynamicHlXyz(raw) {
    const c = String(raw || "").trim().toUpperCase().replace(/^(?:XYZ|HL):/, "");
    if (!c || !_SAFE_HL_COIN_RE.test(c)) return null;
    return registerHlXyzSym(c);
  }

  const SYMBOL_BY_ID = new Map();
  const POPULAR_IDS = new Set();
  const POPULAR_BASES = new Set();
  const POPULAR_STOCK_TICKERS = new Set();
  const STOCK_BY_TICKER = new Map();
  for (const s of POPULAR_COINS) {
    SYMBOL_BY_ID.set(s.id, s);
    POPULAR_IDS.add(s.id);
    POPULAR_BASES.add(s.base);
  }
  for (const s of INDEX_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
  }
  for (const s of CRYPTO_BENCH_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
  }
  for (const s of CRYPTO_INST_INDEX_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
    if (s.cnbcSym) CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
  }
  for (const s of DEFI_INDEX_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
  }
  for (const s of US_INDEX_DEFS) SYMBOL_BY_ID.set(s.id, s);
  for (const s of COMMODITY_INDEX_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
    if (s.cnbcSym) CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
  }
  for (const s of SENTIMENT_INDEX_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
  }
  for (const s of POPULAR_STOCKS) {
    SYMBOL_BY_ID.set(s.id, s);
    POPULAR_STOCK_TICKERS.add(s.ticker);
    STOCK_BY_TICKER.set(s.ticker, s);
  }
  for (const s of HL_XYZ_POPULAR) {
    HL_XYZ_BY_COIN.set(s.hlRaw, s);
    SYMBOL_BY_ID.set(s.id, s);
  }
  for (const s of FX_POPULAR) SYMBOL_BY_ID.set(s.id, s);
  for (const s of allFx) SYMBOL_BY_ID.set(s.id, s);
  for (const s of FUT_DEFS) SYMBOL_BY_ID.set(s.id, s);
  for (const s of US_INDEX_DEFS) if (s.cnbcSym) CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
  for (const s of GLOBAL_INDEX_DEFS) {
    s.descL = (s.desc || s.label).toLowerCase();
    SYMBOL_BY_ID.set(s.id, s);
    if (s.cnbcSym) CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
    if (s.qqSym) QQ_BY_SYM.set(s.qqSym.toLowerCase(), s);
  }
  for (const s of POPULAR_HK_STOCKS) {
    SYMBOL_BY_ID.set(s.id, s);
    HK_BY_CODE.set(s.code, s);
    POPULAR_HK_CODES.add(s.code);
    CNBC_BY_SYM.set(s.cnbcSym.toUpperCase(), s);
  }
  for (const s of POPULAR_CN_STOCKS) {
    SYMBOL_BY_ID.set(s.id, s);
    CN_BY_ID.set(s.id, s);
    CN_BY_CODE.set(s.code, s);
    POPULAR_CN_IDS.add(s.id);
    QQ_BY_SYM.set(s.qqSym.toLowerCase(), s);
  }

  const COMMODITY_GROUPS = [
    { title: "Energy", ids: ["FUT:CL1!", "FUT:BRN1!", "FUT:NG1!", "FUT:RB1!", "FUT:HO1!", "FUT:G1!", "FUT:QM1!", "FUT:CB1!", "FUT:UX1!"] },
    { title: "Precious Metals", ids: ["FUT:GC1!", "FX:XAUUSD", "FUT:SI1!", "FX:XAGUSD", "FUT:PL1!", "FX:XPTUSD", "FUT:PA1!", "FX:XPDUSD", "FUT:MGC1!"] },
    { title: "Industrial Metals", ids: ["FUT:HG1!", "FUT:ALI1!", "FUT:LAL1!", "FUT:HRC1!", "FUT:TIO1!", "FUT:NI1!", "FUT:LZN1!", "FUT:LSN1!", "FUT:LLH1!"] },
    { title: "Grains & Oilseeds", ids: ["FUT:ZC1!", "FUT:ZW1!", "FUT:KE1!", "FUT:ZS1!", "FUT:ZM1!", "FUT:ZL1!", "FUT:ZO1!", "FUT:ZR1!"] },
    { title: "Softs & Livestock", ids: ["FUT:KC1!", "FUT:RC1!", "FUT:SB1!", "FUT:CC1!", "FUT:LCC1!", "FUT:CT1!", "FUT:OJ1!", "FUT:LBR1!", "FUT:LE1!", "FUT:GF1!", "FUT:HE1!", "FUT:DC1!"] },
  ].map((g) => ({ title: g.title, items: g.ids.map((id) => SYMBOL_BY_ID.get(id)).filter(Boolean) }));
  const ALL_COMMODITY_ITEMS = COMMODITY_GROUPS.flatMap((g) => g.items);
  const POPULAR_COMMODITIES = ["FUT:CL1!", "FUT:BRN1!", "FUT:NG1!", "FUT:GC1!", "FUT:SI1!", "FUT:HG1!", "FUT:ZW1!", "FUT:ZC1!"]
    .map((id) => SYMBOL_BY_ID.get(id)).filter(Boolean);

  let stocksParsed = false;
  let allUsStocks = [];
  let allHkStocks = [];
  let allCnStocks = [];

  function ensureStocksParsed() {
    if (stocksParsed) return;
    stocksParsed = true;
    if (getStocksRaw()) {
      const lines = getStocksRaw().split("\n");
      const extras = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const p1 = line.indexOf("|");
        const p2 = p1 >= 0 ? line.indexOf("|", p1 + 1) : -1;
        if (p1 <= 0 || p2 < 0) continue;
        const t = line.slice(0, p1);
        const name = line.slice(p1 + 1, p2);
        const ex = line.slice(p2 + 1);
        if (POPULAR_STOCK_TICKERS.has(t)) continue;
        const existing = STOCK_BY_TICKER.get(t);
        const entry = existing || makeStock(t, name, ex);
        if (!existing) {
          STOCK_BY_TICKER.set(t, entry);
          SYMBOL_BY_ID.set(entry.id, entry);
        }
        extras.push(entry);
      }
      allUsStocks = extras;
    }
    const hkcnRaw = getHkcnStocksRaw();
    if (hkcnRaw) {
      const lines = hkcnRaw.split("\n");
      const hkExtras = [];
      const cnExtras = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const parts = line.split("|");
        if (parts.length < 3) continue;
        const sym = parts[0], name = parts[1], ex = parts[2], cur = parts[3] || "", etf = parts[4] === "Y";
        if (ex === "HK" || sym.endsWith(".HK")) {
          const code = padHkCode(sym);
          if (!code || POPULAR_HK_CODES.has(code) || HK_BY_CODE.has(code)) continue;
          const entry = makeHkStock(code, name, cur || "HKD");
          HK_BY_CODE.set(code, entry);
          SYMBOL_BY_ID.set(entry.id, entry);
          CNBC_BY_SYM.set(entry.cnbcSym.toUpperCase(), entry);
          hkExtras.push(entry);
        } else {
          const entry = makeCnStock(sym, name, ex, cur || "CNY", etf);
          if (!entry.code || POPULAR_CN_IDS.has(entry.id) || CN_BY_ID.has(entry.id)) continue;
          CN_BY_ID.set(entry.id, entry);
          if (!CN_BY_CODE.has(entry.code)) CN_BY_CODE.set(entry.code, entry);
          SYMBOL_BY_ID.set(entry.id, entry);
          QQ_BY_SYM.set(entry.qqSym.toLowerCase(), entry);
          cnExtras.push(entry);
        }
      }
      allHkStocks = hkExtras;
      allCnStocks = cnExtras;
    }
  }

  function totalStockCount() {
    ensureStocksParsed();
    return POPULAR_STOCKS.length + allUsStocks.length;
  }
  function totalHkCount() {
    ensureStocksParsed();
    return POPULAR_HK_STOCKS.length + allHkStocks.length;
  }
  function totalCnCount() {
    ensureStocksParsed();
    return POPULAR_CN_STOCKS.length + allCnStocks.length;
  }

  let allCoinbaseProducts = [];
  let productsFetchState = "idle"; // idle | loading | loaded | error
  let activeSymbol = SYMBOL_BY_ID.get("BTC-USD");

  function isCoinbaseSymbol(sym = activeSymbol) {
    return sym && sym.provider === "coinbase";
  }

  function isCnbcSymbol(sym = activeSymbol) {
    return sym && sym.provider === "cnbc";
  }

  function isQqSymbol(sym = activeSymbol) {
    return sym && sym.provider === "qq";
  }

  function isHyperliquidSymbol(sym = activeSymbol) {
    return Boolean(sym && sym.provider === "hyperliquid");
  }

  function isPollSymbol(sym = activeSymbol) {
    return isCnbcSymbol(sym) || isQqSymbol(sym);
  }

  function isSpotSymbol(sym = activeSymbol) {
    return sym && sym.provider !== "index";
  }

  function isIndexSymbol(sym = activeSymbol) {
    return Boolean(sym && sym.provider === "index");
  }

  function isFngSymbol(sym = activeSymbol) {
    return Boolean(sym && sym.provider === "fng");
  }

  function hasCryptoIndexApi() {
    return Boolean(serverSyncEnabled || (typeof isAndroidApp === "function" && isAndroidApp()));
  }

  function hasAltBarsApi() {
    return hasCryptoIndexApi();
  }

  function usesAltBars(sym = activeSymbol) {
    return Boolean(sym && sym.altBars && hasAltBarsApi());
  }

  function dailyHistVerFor(sym = activeSymbol) {
    return usesAltBars(sym) && Number(sym.histVer) > 0 ? Number(sym.histVer) : DAILY_HIST_VERSION;
  }

  function hourlyHistVerFor(sym = activeSymbol) {
    return usesAltBars(sym) && Number(sym.histVer) > 0 ? Number(sym.histVer) : HOURLY_HIST_VERSION;
  }

  function isIndexHourlyCapable(sym = activeSymbol) {
    return Boolean(sym && sym.provider === "index" && sym.tvSym && !sym.benchCol && !sym.noHourly && hasCryptoIndexApi());
  }

  function supportsCandleCache(sym = activeSymbol) {
    return isSpotSymbol(sym) || isIndexSymbol(sym);
  }

  function hasHourlyData(sym = activeSymbol) {
    if (!sym || sym.noHourly) return false;
    if (isIndexSymbol(sym)) return isIndexHourlyCapable(sym);
    return isSpotSymbol(sym) && !isFngSymbol(sym);
  }

  function hasLiveFeed(sym = activeSymbol) {
    return isSpotSymbol(sym) || isIndexSymbol(sym);
  }

  function hourlyEarliestBound(sym = activeSymbol) {
    return isPollSymbol(sym) ? STOCK_HOURLY_EARLIEST_TS : EARLIEST_TS;
  }

  function hasVolume(sym = activeSymbol) {
    if (!sym) return false;
    if (sym === activeSymbol && REAL_N > 0) return activeDataHasVol;
    return Boolean(sym.volUnit);
  }
  function canShowVolumePane() {
    return Boolean(ind.vol && hasVolume());
  }

  function isDividendStock(sym = activeSymbol) {
    return Boolean(sym && sym.kind === "stock");
  }

  function needsDivAdjust(sym = activeSymbol) {
    return Boolean(sym && sym.kind === "stock" && sym.provider === "cnbc");
  }

  function yahooSymbolFor(sym) {
    if (!sym || sym.kind !== "stock" || !sym.ticker) return "";
    if (sym.market === "us") return sym.ticker.replace(/\./g, "-");
    if (sym.market === "hk" || sym.market === "cn") return sym.ticker;
    return "";
  }

  function exchangeTzFor(sym) {
    if (sym && sym.market === "hk") return "Asia/Hong_Kong";
    if (sym && sym.market === "cn") return "Asia/Shanghai";
    return "America/New_York";
  }

  function normQuery(s) {
    return String(s || "").toUpperCase().replace(/[^A-Z0-9.]/g, "");
  }

  function normNoDot(s) {
    return normQuery(s).replace(/\./g, "");
  }

  function _findRawLine(raw, prefix) {
    if (!raw || !prefix) return null;
    if (raw.startsWith(prefix)) {
      const nl = raw.indexOf("\n");
      return nl < 0 ? raw : raw.slice(0, nl);
    }
    const idx = raw.indexOf("\n" + prefix);
    if (idx < 0) return null;
    const start = idx + 1;
    const nl = raw.indexOf("\n", start);
    return nl < 0 ? raw.slice(start) : raw.slice(start, nl);
  }

  function _lazyLookupUsStock(t) {
    if (!t) return null;
    const hit = STOCK_BY_TICKER.get(t);
    if (hit) return hit;
    if (stocksParsed) return null;
    const line = _findRawLine(getStocksRaw(), `${t}|`);
    if (!line) return null;
    const parts = line.split("|");
    if (parts.length < 2) return null;
    const entry = makeStock(parts[0], parts[1] || parts[0], parts[2] || "US");
    STOCK_BY_TICKER.set(entry.ticker, entry);
    SYMBOL_BY_ID.set(entry.id, entry);
    return entry;
  }

  function _lazyLookupHkStock(code) {
    if (!code) return null;
    const hit = HK_BY_CODE.get(code);
    if (hit) return hit;
    if (stocksParsed) return null;
    const line = _findRawLine(getHkcnStocksRaw(), `${code}.HK|`);
    if (!line) return null;
    const parts = line.split("|");
    const entry = makeHkStock(code, parts[1] || `${code}.HK`, parts[3] || "HKD");
    HK_BY_CODE.set(entry.code, entry);
    SYMBOL_BY_ID.set(entry.id, entry);
    CNBC_BY_SYM.set(entry.cnbcSym.toUpperCase(), entry);
    return entry;
  }

  function _lazyLookupCnStock(code, mkt) {
    if (!code) return null;
    const id = `${mkt}:${code}`;
    if (CN_BY_ID.has(id)) return CN_BY_ID.get(id);
    if (!mkt && CN_BY_CODE.has(code)) return CN_BY_CODE.get(code);
    if (stocksParsed) return null;
    const suffix = mkt === "SH" ? "SS" : mkt;
    const line = _findRawLine(getHkcnStocksRaw(), `${code}.${suffix}|`);
    if (!line) return null;
    const parts = line.split("|");
    const entry = makeCnStock(parts[0], parts[1] || parts[0], parts[2] || mkt, parts[3] || "CNY", parts[4] === "Y");
    CN_BY_ID.set(entry.id, entry);
    if (!CN_BY_CODE.has(entry.code)) CN_BY_CODE.set(entry.code, entry);
    SYMBOL_BY_ID.set(entry.id, entry);
    QQ_BY_SYM.set(entry.qqSym.toLowerCase(), entry);
    return entry;
  }

  const _SAFE_US_TICKER_RE = /^[A-Z0-9][A-Z0-9.]{0,14}$/;
  const _SAFE_CNBC_SYM_RE = /^[.@A-Z0-9][A-Z0-9._=\-\/]{0,20}$/;

  function getOrCreateDynamicStock(tickerRaw) {
    const t = String(tickerRaw || "").toUpperCase().replace(/[\s]+/g, "").replace(/[-$]/g, ".");
    if (!t || !_SAFE_US_TICKER_RE.test(t)) return null;
    const existing = _lazyLookupUsStock(t);
    if (existing) return existing;
    const dyn = makeStock(t, `${t} (US)`, "US");
    STOCK_BY_TICKER.set(t, dyn);
    SYMBOL_BY_ID.set(dyn.id, dyn);
    return dyn;
  }

  function lookupUsStock(raw) {
    const up = String(raw || "").trim().toUpperCase();
    if (!up) return null;
    const direct = _lazyLookupUsStock(up);
    if (direct) return direct;
    const dotted = up.replace(/[-$]/g, ".");
    if (dotted !== up) {
      const hit = _lazyLookupUsStock(dotted);
      if (hit) return hit;
    }
    return null;
  }

  function getOrCreateDynamicHkStock(codeRaw) {
    const code = padHkCode(codeRaw);
    if (!code) return null;
    const existing = _lazyLookupHkStock(code);
    if (existing) return existing;
    const cur = parseInt(code, 10) >= 80000 ? "CNY" : "HKD";
    const dyn = makeHkStock(code, `${code}.HK (HKEX)`, cur);
    HK_BY_CODE.set(code, dyn);
    SYMBOL_BY_ID.set(dyn.id, dyn);
    CNBC_BY_SYM.set(dyn.cnbcSym.toUpperCase(), dyn);
    return dyn;
  }

  function getOrCreateDynamicCnStock(codeRaw, mktRaw = "") {
    const code = String(codeRaw || "").replace(/\D/g, "");
    if (!/^\d{6}$/.test(code)) return null;
    const mkt = mktRaw === "SS" ? "SH" : (mktRaw === "SH" || mktRaw === "SZ" || mktRaw === "BJ" ? mktRaw : inferCnMarket(code));
    const existing = _lazyLookupCnStock(code, mkt);
    if (existing) return existing;
    if (!mktRaw && CN_BY_CODE.has(code)) return CN_BY_CODE.get(code);
    const exch = mkt === "SH" && /^68[89]/.test(code) ? "STAR" : mkt;
    const cur = (mkt === "SH" && code.startsWith("900")) ? "USD" : (mkt === "SZ" && code.startsWith("200")) ? "HKD" : "CNY";
    const dyn = makeCnStock(code, `${code}.${mkt === "SH" ? "SS" : mkt} (${exch})`, exch, cur);
    CN_BY_ID.set(dyn.id, dyn);
    if (!CN_BY_CODE.has(code)) CN_BY_CODE.set(code, dyn);
    SYMBOL_BY_ID.set(dyn.id, dyn);
    QQ_BY_SYM.set(dyn.qqSym.toLowerCase(), dyn);
    return dyn;
  }

  function lookupHkOrCn(upper) {
    if (!upper) return null;
    if (QQ_BY_SYM.has(upper.toLowerCase())) return QQ_BY_SYM.get(upper.toLowerCase());
    // Explicit CN index disambiguation (e.g. 000001.SS = SSEC, 000001.SZ = Ping An Bank)
    const cnIdxCodes = [
      ["000001", "SH"], ["000010", "SH"], ["000016", "SH"], ["000300", "SH"], ["000510", "SH"],
      ["000680", "SH"], ["000688", "SH"], ["000698", "SH"], ["000852", "SH"], ["000905", "SH"],
      ["000922", "SH"], ["000985", "SH"], ["399001", "SZ"], ["399005", "SZ"], ["399006", "SZ"],
      ["399106", "SZ"], ["399330", "SZ"], ["399673", "SZ"], ["899050", "BJ"],
    ];
    for (const [code, mkt] of cnIdxCodes) {
      const idxId = `${mkt}:${code}.IDX`;
      if (mkt === "SH" && (upper === `${code}.SS` || upper === `${code}.SH` || upper === `SH${code}` || upper === `SH:${code}`)) return SYMBOL_BY_ID.get(idxId);
      if (mkt === "SZ" && (upper === `${code}.SZ` || upper === `SZ${code}` || upper === `SZ:${code}` || upper === code)) return SYMBOL_BY_ID.get(idxId);
      if (mkt === "BJ" && (upper === `${code}.BJ` || upper === `BJ${code}` || upper === `BJ:${code}` || upper === code)) return SYMBOL_BY_ID.get(idxId);
    }
    let m;
    if ((m = upper.match(/^HK:(\d{1,5})$/)) || (m = upper.match(/^(\d{1,5})[.\-]HK$/)) || (m = upper.match(/^HKEX:(\d{1,5})$/))) {
      return getOrCreateDynamicHkStock(m[1]);
    }
    if ((m = upper.match(/^(SH|SS|SZ|BJ|CN):(\d{6})$/))) {
      return getOrCreateDynamicCnStock(m[2], m[1] === "CN" ? "" : m[1]);
    }
    if ((m = upper.match(/^(\d{6})[.\-](SH|SS|SZ|BJ|CN)$/))) {
      return getOrCreateDynamicCnStock(m[1], m[2] === "CN" ? "" : m[2]);
    }
    if ((m = upper.match(/^(SH|SZ|BJ)(\d{6})$/))) {
      return getOrCreateDynamicCnStock(m[2], m[1]);
    }
    if (/^\d{6}$/.test(upper)) {
      return getOrCreateDynamicCnStock(upper, "");
    }
    if (/^\d{4,5}$/.test(upper)) {
      const code = padHkCode(upper);
      const hk = _lazyLookupHkStock(code);
      if (hk) return hk;
    }
    return null;
  }

  const FX_DIRECT_BASES = new Set(["EUR", "GBP", "AUD", "NZD", "BWP", "FJD", "PGK", "XAU", "XAG", "XPT", "XPD"]);

  function getOrCreateDynamicCnbc(rawSym, desc = "", exch = "", issueType = "") {
    const cs = String(rawSym || "").trim().toUpperCase();
    if (!cs || !_SAFE_CNBC_SYM_RE.test(cs)) return null;
    if (CNBC_BY_SYM.has(cs)) return CNBC_BY_SYM.get(cs);
    if (SYMBOL_BY_ID.has(cs)) return SYMBOL_BY_ID.get(cs);
    if (SYMBOL_BY_ID.has(`CNBC:${cs}`)) return SYMBOL_BY_ID.get(`CNBC:${cs}`);
    const it = String(issueType || "").toUpperCase();
    let entry;
    if (cs.endsWith("=") || it === "CURRENCY") {
      const code = cs.replace(/=+$/, "");
      let label = cs;
      if (code.length === 6) label = `${code.slice(0, 3)}/${code.slice(3)}`;
      else if (code.length === 3) label = FX_DIRECT_BASES.has(code) ? `${code}/USD` : `USD/${code}`;
      const pair = label.replace(/\//g, "");
      if (FX_BY_PAIR.has(pair)) return FX_BY_PAIR.get(pair);
      const cleanDesc = (desc || label).replace(/\s*FX (Spot|Cross) Rate$/i, "");
      entry = {
        id: `CNBC:${cs}`,
        pair,
        cnbcSym: cs,
        label,
        provider: "cnbc",
        kind: "fx",
        volUnit: "",
        source: "CNBC",
        tag: "FX",
        desc: cleanDesc,
        descL: cleanDesc.toLowerCase(),
        aliases: [],
      };
    } else if (cs.startsWith("@") || it === "DERIVATIVE") {
      const cleanEx = exch && exch !== "Exchange" ? exch.split(":")[0].slice(0, 10) : "";
      entry = {
        id: `CNBC:${cs}`,
        cnbcSym: cs,
        label: cs,
        provider: "cnbc",
        kind: "fut",
        volUnit: "ct",
        source: "CNBC",
        exchange: cleanEx || "FUT",
        tag: "FUT",
        desc: desc || `${cs} (CNBC)`,
        descL: (desc || cs).toLowerCase(),
        aliases: [],
      };
    } else if (cs.startsWith(".") || it === "INDEX") {
      entry = {
        id: `CNBC:${cs}`,
        cnbcSym: cs,
        label: cs.replace(/^\./, "") || cs,
        provider: "cnbc",
        kind: "stock_idx",
        volUnit: "",
        source: "CNBC",
        tag: "INDEX",
        desc: desc || `${cs} (CNBC)`,
        descL: (desc || cs).toLowerCase(),
        aliases: [],
      };
    } else {
      return getOrCreateDynamicStock(cs);
    }
    CNBC_BY_SYM.set(cs, entry);
    SYMBOL_BY_ID.set(entry.id, entry);
    return entry;
  }

  function lookupFxOrFut(upper) {
    if (!upper) return null;
    if (upper.startsWith("FX:")) {
      const rest = upper.slice(3).trim();
      const pair = rest.replace(/[^A-Z0-9]/g, "");
      if (FX_BY_PAIR.has(pair)) return FX_BY_PAIR.get(pair);
      if (FX_BY_CNBC.has(rest)) return FX_BY_CNBC.get(rest);
      if (rest.endsWith("=")) return getOrCreateDynamicCnbc(rest, "", "", "CURRENCY");
    }
    if (upper.startsWith("FUT:")) {
      const rest = upper.slice(4).trim();
      if (FUT_BY_KEY.has(rest)) return FUT_BY_KEY.get(rest);
      if (FUT_BY_KEY.has(`${rest}1!`)) return FUT_BY_KEY.get(`${rest}1!`);
      if (rest.startsWith("@")) return getOrCreateDynamicCnbc(rest, "", "", "DERIVATIVE");
    }
    if (upper.startsWith("CNBC:")) {
      const rest = upper.slice(5).trim();
      if (rest) return getOrCreateDynamicCnbc(rest);
    }
    if (FUT_BY_KEY.has(upper)) return FUT_BY_KEY.get(upper);
    if (FX_BY_CNBC.has(upper)) return FX_BY_CNBC.get(upper);
    const pairClean = upper.replace(/[\/\-\s]/g, "");
    if (/^[A-Z]{6}$/.test(pairClean) && FX_BY_PAIR.has(pairClean)) return FX_BY_PAIR.get(pairClean);
    if (/^@[A-Z0-9]{1,8}\.\d+$/.test(upper)) return getOrCreateDynamicCnbc(upper, "", "", "DERIVATIVE");
    if (/^[A-Z]{3,6}=$/.test(upper)) return getOrCreateDynamicCnbc(upper, "", "", "CURRENCY");
    return null;
  }

  function resolveSymbol(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return SYMBOL_BY_ID.get("BTC-USD");
    const upper = trimmed.toUpperCase();
    if (SYMBOL_BY_ID.has(upper)) return SYMBOL_BY_ID.get(upper);
    if (upper.startsWith("XYZ:") || upper.startsWith("HL:")) {
      const hl = getOrCreateDynamicHlXyz(upper);
      if (hl) return hl;
    }
    if (upper.startsWith("US:")) {
      const st = lookupUsStock(upper.slice(3));
      if (st) return st;
    }
    const ff = lookupFxOrFut(upper);
    if (ff) return ff;
    const hc = lookupHkOrCn(upper);
    if (hc) return hc;
    const q = normNoDot(upper);
    const qDot = normQuery(upper);
    if (upper === ".DAX" || upper === "^GDAXI") return SYMBOL_BY_ID.get(".GDAXI");
    for (const s of GLOBAL_INDEX_DEFS) {
      if ((q && (s.label === q || s.id === upper || s.id === "." + q)) || (s.aliases && s.aliases.some((a) => (q && a === q) || a === upper))) return s;
    }
    if (!q) return SYMBOL_BY_ID.get("BTC-USD");
    if (SYMBOL_BY_ID.has(qDot)) return SYMBOL_BY_ID.get(qDot);
    if (SYMBOL_BY_ID.has("." + q)) return SYMBOL_BY_ID.get("." + q);
    for (const s of US_INDEX_DEFS) {
      if (s.label === q || s.id === upper || (s.aliases && s.aliases.includes(q))) return s;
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
    const qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q;
    if (SYMBOL_BY_ID.has(`${qBase}-USD`)) return SYMBOL_BY_ID.get(`${qBase}-USD`);
    for (const s of POPULAR_COINS) {
      if (s.base === q || s.base === qBase || (s.aliases && s.aliases.some((a) => a === q || a === qBase))) return s;
    }
    const st = lookupUsStock(upper);
    if (st) return st;
    for (const s of allCoinbaseProducts) {
      if (s.base === qBase || s.id === upper) return s;
    }
    return SYMBOL_BY_ID.get("BTC-USD");
  }
