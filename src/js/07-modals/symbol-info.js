  // --- Symbol Info / Detailed Description Modal (Chart & Watchlist right-click menu, Alt+I) ---
  const symInfoModal = document.getElementById("syminfo-modal");
  const symInfoCloseBtn = document.getElementById("syminfo-close");
  const symInfoTickerEl = document.getElementById("syminfo-ticker");
  const symInfoBadgesEl = document.getElementById("syminfo-badges");
  const symInfoBodyEl = document.getElementById("syminfo-body");

  const SYM_INFO_CACHE_TTL_MS = 10 * 60 * 1000;
  const symInfoCache = new Map(); // symId -> { ts, cnbc, tv, em, wiki }
  let symInfoGen = 0;
  let symInfoCurSym = null;

  // Curated 1x spot / index / sector / commodity / bond / international ETF catalog:
  // ticker -> [baseId, baseLabel, exposure, category, summary]
  const SYM_ETF_CATALOG = {
    // US Broad Equity Index ETFs
    SPY:  [".SPX",  "SPX",  "1\u00d7 Long", "US Large-Cap Equity ETF", "SPDR S&P 500 ETF Trust tracks the S&P 500 Index, representing 500 leading large-cap US publicly traded companies."],
    VOO:  [".SPX",  "SPX",  "1\u00d7 Long", "US Large-Cap Equity ETF", "Vanguard S&P 500 ETF seeks to track the performance of the S&P 500 Index with a low expense ratio."],
    IVV:  [".SPX",  "SPX",  "1\u00d7 Long", "US Large-Cap Equity ETF", "iShares Core S&P 500 ETF seeks to track the investment results of the S&P 500 Index of large-capitalization US equities."],
    SPLG: [".SPX",  "SPX",  "1\u00d7 Long", "US Large-Cap Equity ETF", "SPDR Portfolio S&P 500 ETF tracks the S&P 500 Index as a low-cost core US large-cap allocation."],
    RSP:  [".SPX",  "SPX",  "1\u00d7 Equal-Wt", "US Large-Cap Equity ETF", "Invesco S&P 500 Equal Weight ETF holds S&P 500 constituents in equal weights rather than market-cap weights."],
    QQQ:  [".NDX",  "NDX",  "1\u00d7 Long", "US Large-Cap Growth ETF", "Invesco QQQ Trust tracks the Nasdaq-100 Index, comprising the 100 largest non-financial companies listed on Nasdaq."],
    QQQM: [".NDX",  "NDX",  "1\u00d7 Long", "US Large-Cap Growth ETF", "Invesco NASDAQ 100 ETF tracks the Nasdaq-100 Index with a lower expense ratio tailored for buy-and-hold investors."],
    ONEQ: [".IXIC", "IXIC", "1\u00d7 Long", "US Broad Equity ETF", "Fidelity NASDAQ Composite Index ETF tracks the performance of the broader Nasdaq Composite Index."],
    DIA:  [".DJI",  "DJI",  "1\u00d7 Long", "US Blue-Chip Equity ETF", "SPDR Dow Jones Industrial Average ETF Trust tracks the price-weighted 30-stock Dow Jones Industrial Average."],
    IWM:  [".RUT",  "RUT",  "1\u00d7 Long", "US Small-Cap Equity ETF", "iShares Russell 2000 ETF tracks the Russell 2000 Index of approximately 2,000 US small-capitalization stocks."],
    VTWO: [".RUT",  "RUT",  "1\u00d7 Long", "US Small-Cap Equity ETF", "Vanguard Russell 2000 ETF tracks the performance of the Russell 2000 Index of US small-cap equities."],
    VTI:  [".SPX",  "SPX",  "1\u00d7 Long", "US Total Market ETF", "Vanguard Total Stock Market ETF tracks the CRSP US Total Market Index spanning large-, mid-, small-, and micro-cap US stocks."],
    ITOT: [".SPX",  "SPX",  "1\u00d7 Long", "US Total Market ETF", "iShares Core S&P Total US Stock Market ETF offers broad exposure to the entire investable US equity market."],
    // Spot & Futures Crypto ETFs
    IBIT: ["BTC-USD", "BTC/USD", "1\u00d7 Spot", "Spot Bitcoin ETF", "iShares Bitcoin Trust (BlackRock) holds spot Bitcoin directly to track the price of Bitcoin before fees and expenses."],
    FBTC: ["BTC-USD", "BTC/USD", "1\u00d7 Spot", "Spot Bitcoin ETF", "Fidelity Wise Origin Bitcoin Fund holds physical Bitcoin in custody to reflect the spot price of Bitcoin."],
    ARKB: ["BTC-USD", "BTC/USD", "1\u00d7 Spot", "Spot Bitcoin ETF", "ARK 21Shares Bitcoin ETF holds spot Bitcoin to track Bitcoin's spot market performance."],
    BITB: ["BTC-USD", "BTC/USD", "1\u00d7 Spot", "Spot Bitcoin ETF", "Bitwise Bitcoin ETF holds spot Bitcoin directly, offering brokerage access to Bitcoin price movements."],
    GBTC: ["BTC-USD", "BTC/USD", "1\u00d7 Spot", "Spot Bitcoin ETF", "Grayscale Bitcoin Trust ETF holds spot Bitcoin to track the market price of Bitcoin."],
    BTC:  ["BTC-USD", "BTC/USD", "1\u00d7 Spot", "Spot Bitcoin ETF", "Grayscale Bitcoin Mini Trust ETF holds spot Bitcoin with a lower fee structure."],
    HODL: ["BTC-USD", "BTC/USD", "1\u00d7 Spot", "Spot Bitcoin ETF", "VanEck Bitcoin ETF holds spot Bitcoin directly to mirror Bitcoin's spot price."],
    BITO: ["BTC-USD", "BTC/USD", "1\u00d7 Futures", "Bitcoin Futures ETF", "ProShares Bitcoin ETF gains exposure to Bitcoin primarily through CME-listed Bitcoin futures contracts."],
    ETHA: ["ETH-USD", "ETH/USD", "1\u00d7 Spot", "Spot Ethereum ETF", "iShares Ethereum Trust (BlackRock) holds spot Ether directly to track the price of Ethereum."],
    FETH: ["ETH-USD", "ETH/USD", "1\u00d7 Spot", "Spot Ethereum ETF", "Fidelity Ethereum Fund holds physical Ether to reflect the spot market price of Ethereum."],
    ETHE: ["ETH-USD", "ETH/USD", "1\u00d7 Spot", "Spot Ethereum ETF", "Grayscale Ethereum Trust ETF holds spot Ether to track Ethereum's price performance."],
    ETH:  ["ETH-USD", "ETH/USD", "1\u00d7 Spot", "Spot Ethereum ETF", "Grayscale Ethereum Mini Trust ETF holds spot Ether with a lower expense ratio."],
    ETHW: ["ETH-USD", "ETH/USD", "1\u00d7 Spot", "Spot Ethereum ETF", "Bitwise Ethereum ETF holds spot Ether directly to track Ethereum's market price."],
    // Commodity Spot & Futures ETFs
    GLD:  ["FUT:GC1!", "GC1!", "1\u00d7 Spot", "Precious Metals ETF", "SPDR Gold Shares holds physical gold bullion in vaulted custody to track the spot price of gold."],
    IAU:  ["FUT:GC1!", "GC1!", "1\u00d7 Spot", "Precious Metals ETF", "iShares Gold Trust holds physical gold bullion to reflect the day-to-day movement of gold prices."],
    GLDM: ["FUT:GC1!", "GC1!", "1\u00d7 Spot", "Precious Metals ETF", "SPDR Gold MiniShares Trust holds physical gold bullion as a lower-cost gold allocation."],
    SGOL: ["FUT:GC1!", "GC1!", "1\u00d7 Spot", "Precious Metals ETF", "abrdn Physical Gold Shares ETF holds allocated physical gold bullion in vaults."],
    SLV:  ["FUT:SI1!", "SI1!", "1\u00d7 Spot", "Precious Metals ETF", "iShares Silver Trust holds physical silver bullion to track the spot price of silver."],
    SIVR: ["FUT:SI1!", "SI1!", "1\u00d7 Spot", "Precious Metals ETF", "abrdn Physical Silver Shares ETF holds physical silver bullion in vaulted custody."],
    PPLT: ["FUT:PL1!", "PL1!", "1\u00d7 Spot", "Precious Metals ETF", "abrdn Physical Platinum Shares ETF holds physical platinum bullion."],
    PALL: ["FUT:PA1!", "PA1!", "1\u00d7 Spot", "Precious Metals ETF", "abrdn Physical Palladium Shares ETF holds physical palladium bullion."],
    USO:  ["FUT:CL1!", "CL1!", "1\u00d7 Futures", "Energy Commodity ETF", "United States Oil Fund tracks daily price changes in West Texas Intermediate (WTI) light sweet crude oil futures."],
    BNO:  ["FUT:BRN1!", "BRN1!", "1\u00d7 Futures", "Energy Commodity ETF", "United States Brent Oil Fund tracks daily price changes in ICE Brent crude oil futures."],
    UNG:  ["FUT:NG1!", "NG1!", "1\u00d7 Futures", "Energy Commodity ETF", "United States Natural Gas Fund tracks daily percentage changes in Henry Hub natural gas futures."],
    CPER: ["FUT:HG1!", "HG1!", "1\u00d7 Futures", "Industrial Metals ETF", "United States Copper Index Fund tracks an index of COMEX high-grade copper futures contracts."],
    DBC:  [".BCOM",   "BCOM",  "1\u00d7 Futures", "Broad Commodity ETF", "Invesco DB Commodity Index Tracking Fund tracks a diversified basket of 14 heavily traded physical commodity futures."],
    PDBC: [".BCOM",   "BCOM",  "1\u00d7 Futures", "Broad Commodity ETF", "Invesco Optimum Yield Diversified Commodity Strategy No K-1 ETF provides broad commodity futures exposure without a K-1 form."],
    GSG:  [".SPGSCI", "SPGSCI","1\u00d7 Futures", "Broad Commodity ETF", "iShares S&P GSCI Commodity-Indexed Trust tracks the production-weighted S&P GSCI commodity futures index."],
    DBA:  [".BCOMAG", "BCOMAG","1\u00d7 Futures", "Agriculture Commodity ETF", "Invesco DB Agriculture Fund tracks futures across major agricultural commodities (grains, softs, and livestock)."],
    WEAT: ["FUT:ZW1!", "ZW1!", "1\u00d7 Futures", "Agriculture Commodity ETF", "Teucrium Wheat Fund tracks a weighted average of CBOT wheat futures contracts."],
    CORN: ["FUT:ZC1!", "ZC1!", "1\u00d7 Futures", "Agriculture Commodity ETF", "Teucrium Corn Fund tracks a weighted average of CBOT corn futures contracts."],
    SOYB: ["FUT:ZS1!", "ZS1!", "1\u00d7 Futures", "Agriculture Commodity ETF", "Teucrium Soybean Fund tracks a weighted average of CBOT soybean futures contracts."],
    // Sector & Thematic ETFs
    SOXX: [".SOX",  "SOX",  "1\u00d7 Long", "Semiconductor Sector ETF", "iShares Semiconductor ETF tracks US-listed semiconductor designers, manufacturers, and equipment makers."],
    SMH:  [".SOX",  "SOX",  "1\u00d7 Long", "Semiconductor Sector ETF", "VanEck Semiconductor ETF tracks the 25 largest US-listed companies in semiconductor production and equipment."],
    GDX:  [".GDM",  "GDM",  "1\u00d7 Long", "Gold Miners Equity ETF", "VanEck Gold Miners ETF tracks the NYSE Arca Gold Miners Index of global gold mining companies."],
    GDXJ: [".GDM",  "GDM",  "1\u00d7 Long", "Junior Gold Miners ETF", "VanEck Junior Gold Miners ETF tracks small- and mid-cap gold and silver mining companies."],
    XLK:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Technology Sector ETF", "Technology Select Sector SPDR Fund tracks S&P 500 Information Technology sector companies."],
    XLF:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Financials Sector ETF", "Financial Select Sector SPDR Fund tracks S&P 500 banks, insurers, and financial services firms."],
    XLE:  [".XOI",  "XOI",  "1\u00d7 Sector", "US Energy Sector ETF", "Energy Select Sector SPDR Fund tracks S&P 500 oil, gas, and energy equipment companies."],
    XLV:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Healthcare Sector ETF", "Health Care Select Sector SPDR Fund tracks S&P 500 pharmaceutical, biotech, and healthcare firms."],
    XLI:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Industrials Sector ETF", "Industrial Select Sector SPDR Fund tracks S&P 500 aerospace, defense, transport, and machinery firms."],
    XLY:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Consumer Discr. ETF", "Consumer Discretionary Select Sector SPDR Fund tracks S&P 500 retail, auto, and leisure stocks."],
    XLP:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Consumer Staples ETF", "Consumer Staples Select Sector SPDR Fund tracks S&P 500 food, beverage, and household goods companies."],
    XLU:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Utilities Sector ETF", "Utilities Select Sector SPDR Fund tracks S&P 500 electric, gas, and water utility companies."],
    XLC:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Comm. Services ETF", "Communication Services Select Sector SPDR Fund tracks S&P 500 media, telecom, and interactive entertainment firms."],
    XLB:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Materials Sector ETF", "Materials Select Sector SPDR Fund tracks S&P 500 chemicals, metals, mining, and packaging companies."],
    XLRE: [".SPX",  "SPX",  "1\u00d7 Sector", "US Real Estate Sector ETF", "Real Estate Select Sector SPDR Fund tracks S&P 500 REITs and real estate management firms."],
    XBI:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Biotech Sector ETF", "SPDR S&P Biotech ETF holds an equal-weighted basket of US biotechnology equities."],
    XOP:  [".XOI",  "XOI",  "1\u00d7 Sector", "Oil & Gas Exploration ETF", "SPDR S&P Oil & Gas Exploration & Production ETF tracks an equal-weighted index of US E&P companies."],
    KRE:  [".SPX",  "SPX",  "1\u00d7 Sector", "US Regional Banks ETF", "SPDR S&P Regional Banking ETF tracks an equal-weighted index of US regional banks."],
    // Income / Dividend / Active / Fixed Income ETFs
    JEPI: [".SPX",  "SPX",  "Covered Call", "Equity Income ETF", "JPMorgan Equity Premium Income ETF combines defensive S&P 500 stocks with equity-linked notes selling out-of-the-money S&P 500 call options."],
    JEPQ: [".NDX",  "NDX",  "Covered Call", "Equity Income ETF", "JPMorgan Nasdaq Equity Premium Income ETF pairs Nasdaq-100 equities with covered-call option income."],
    SCHD: [".SPX",  "SPX",  "1\u00d7 Dividend", "US Dividend Equity ETF", "Schwab US Dividend Equity ETF tracks the Dow Jones US Dividend 100 Index of high-quality dividend payers."],
    ARKK: [".IXIC", "IXIC", "Active", "Thematic Innovation ETF", "ARK Innovation ETF is an actively managed fund focused on disruptive innovation across AI, genomics, robotics, and fintech."],
    TLT:  ["",      "20+ Yr US Treasury", "1\u00d7 Long", "Long-Duration Treasury ETF", "iShares 20+ Year Treasury Bond ETF tracks US Treasury bonds with remaining maturities greater than 20 years."],
    IEF:  ["",      "7–10 Yr US Treasury", "1\u00d7 Long", "Intermediate Treasury ETF", "iShares 7–10 Year Treasury Bond ETF tracks intermediate-term US Treasury securities."],
    SHY:  ["",      "1–3 Yr US Treasury", "1\u00d7 Long", "Short-Term Treasury ETF", "iShares 1–3 Year Treasury Bond ETF tracks short-duration US Treasury bonds."],
    HYG:  ["",      "US High-Yield Bonds", "1\u00d7 Long", "High-Yield Corporate Bond ETF", "iShares iBoxx $ High Yield Corporate Bond ETF tracks liquid USD-denominated high-yield corporate debt."],
    LQD:  ["",      "US Inv-Grade Bonds", "1\u00d7 Long", "Investment-Grade Bond ETF", "iShares iBoxx $ Investment Grade Corporate Bond ETF tracks USD investment-grade corporate bonds."],
    AGG:  ["",      "US Aggregate Bonds", "1\u00d7 Long", "Total US Bond Market ETF", "iShares Core US Aggregate Bond ETF tracks the broad US investment-grade taxable bond market."],
    BND:  ["",      "US Aggregate Bonds", "1\u00d7 Long", "Total US Bond Market ETF", "Vanguard Total Bond Market ETF provides broad exposure to US investment-grade government and corporate bonds."],
    UUP:  [".DXY",  "DXY",  "1\u00d7 Futures", "US Dollar Currency ETF", "Invesco DB US Dollar Index Bullish Fund tracks long US Dollar Index (DXY) futures against a basket of six major currencies."],
    // International & Regional ETFs
    FXI:  [".HSCE", "HSCEI","1\u00d7 Long", "China Large-Cap ETF", "iShares China Large-Cap ETF tracks 50 of the largest and most liquid Chinese companies traded on the Hong Kong Stock Exchange."],
    KWEB: [".HSTECH","HSTECH","1\u00d7 Long", "China Internet ETF", "KraneShares CSI China Internet ETF tracks overseas-listed Chinese internet and e-commerce companies."],
    MCHI: [".HSI",  "HSI",  "1\u00d7 Long", "China Broad Equity ETF", "iShares MSCI China ETF tracks large- and mid-cap Chinese equities across HK, US ADR, and A-share listings."],
    ASHR: ["SH:000300.IDX", "CSI300", "1\u00d7 Long", "China A-Share ETF", "Xtrackers Harvest CSI 300 China A-Shares ETF tracks the onshore CSI 300 Index of mainland China's 300 largest A-shares."],
    EWJ:  [".N225", "N225", "1\u00d7 Long", "Japan Equity ETF", "iShares MSCI Japan ETF tracks large- and mid-cap Japanese equities listed on the Tokyo Stock Exchange."],
    EWY:  [".KS11", "KOSPI","1\u00d7 Long", "South Korea Equity ETF", "iShares MSCI South Korea ETF tracks large- and mid-cap South Korean equities."],
    EWG:  [".GDAXI","DAX40","1\u00d7 Long", "Germany Equity ETF", "iShares MSCI Germany ETF tracks large- and mid-cap German equities."],
    EEM:  ["",      "MSCI Emerging Mkts", "1\u00d7 Long", "Emerging Markets ETF", "iShares MSCI Emerging Markets ETF tracks large- and mid-cap equities across emerging market economies."],
    VWO:  ["",      "FTSE Emerging Mkts", "1\u00d7 Long", "Emerging Markets ETF", "Vanguard FTSE Emerging Markets ETF tracks broad equity markets across emerging economies."],
    EFA:  ["",      "MSCI EAFE", "1\u00d7 Long", "Developed Intl. ETF", "iShares MSCI EAFE ETF tracks developed-market equities across Europe, Australasia, and the Far East (ex-US/Canada)."],
    // Major China & Hong Kong ETFs (keyed by full symbol ID)
    "SH:510300": ["SH:000300.IDX", "CSI300", "1\u00d7 Long", "China A-Share Index ETF", "Huatai-PineBridge CSI 300 ETF tracks the onshore CSI 300 Index of the 300 largest and most liquid Shanghai/Shenzhen A-shares."],
    "SH:510050": ["SH:000016.IDX", "SSE50",  "1\u00d7 Long", "China A-Share Index ETF", "ChinaAMC SSE 50 ETF tracks the Shanghai Stock Exchange 50 blue-chip index."],
    "SH:510500": ["SH:000905.IDX", "CSI500", "1\u00d7 Long", "China Mid-Cap Index ETF", "Southern CSI 500 ETF tracks the CSI 500 Index of 500 mid-cap mainland Chinese A-shares."],
    "SH:588000": ["SH:000688.IDX", "STAR50", "1\u00d7 Long", "China STAR Market ETF", "ChinaAMC STAR 50 ETF tracks the 50 largest and most liquid science and technology stocks on Shanghai's STAR Market."],
    "SZ:159915": ["SZ:399006.IDX", "CHINEXT","1\u00d7 Long", "China ChiNext ETF", "E Fund ChiNext ETF tracks Shenzhen's ChiNext growth and technology board index."],
    "HK:2800":   [".HSI",          "HSI",    "1\u00d7 Long", "Hong Kong Index ETF", "Tracker Fund of Hong Kong (TraHK) tracks the benchmark Hang Seng Index of leading Hong Kong-listed equities."],
    "HK:3033":   [".HSTECH",       "HSTECH", "1\u00d7 Long", "Hong Kong Tech ETF", "CSOP Hang Seng TECH Index ETF tracks the 30 largest technology companies listed in Hong Kong."],
    "HK:2828":   [".HSCE",         "HSCEI",  "1\u00d7 Long", "Hong Kong H-Share ETF", "Hang Seng China Enterprises Index ETF tracks major mainland Chinese enterprises listed in Hong Kong."],
    "HK:3042":   ["BTC-USD",       "BTC/USD","1\u00d7 Spot", "HK Spot Bitcoin ETF", "ChinaAMC Bitcoin ETF (HKEX) holds spot Bitcoin directly for Hong Kong brokerage trading."],
    "HK:3046":   ["ETH-USD",       "ETH/USD","1\u00d7 Spot", "HK Spot Ethereum ETF", "ChinaAMC Ether ETF (HKEX) holds spot Ether directly for Hong Kong brokerage trading."],
  };

  // Related benchmark / spot underlying links for futures & crypto dominance/mcap indices
  const SYM_RELATED_BASE = {
    "FUT:ES1!":  [".SPX",       "SPX",     "Equity Index Future",  "CME E-mini S&P 500 continuous front-month futures tracking the S&P 500 Index."],
    "FUT:NQ1!":  [".NDX",       "NDX",     "Equity Index Future",  "CME E-mini Nasdaq-100 continuous front-month futures tracking the Nasdaq-100 Index."],
    "FUT:YM1!":  [".DJI",       "DJI",     "Equity Index Future",  "CBOT E-mini Dow ($5) continuous front-month futures tracking the Dow Jones Industrial Average."],
    "FUT:RTY1!": [".RUT",       "RUT",     "Equity Index Future",  "CME E-mini Russell 2000 continuous front-month futures tracking the Russell 2000 Index."],
    "FUT:GC1!":  ["FX:XAUUSD",  "XAU/USD", "Precious Metals Future","COMEX continuous front-month gold futures (100 troy oz per contract)."],
    "FUT:SI1!":  ["FX:XAGUSD",  "XAG/USD", "Precious Metals Future","COMEX continuous front-month silver futures (5,000 troy oz per contract)."],
    "FUT:PL1!":  ["FX:XPTUSD",  "XPT/USD", "Precious Metals Future","NYMEX continuous front-month platinum futures."],
    "FUT:PA1!":  ["FX:XPDUSD",  "XPD/USD", "Precious Metals Future","NYMEX continuous front-month palladium futures."],
    "FUT:CL1!":  [".SPGSCL",    "SPGSCL",  "Energy Future",        "NYMEX West Texas Intermediate (WTI) Light Sweet Crude Oil continuous front-month futures (1,000 barrels/contract)."],
    "FUT:BRN1!": [".SPGSBR",    "SPGSBR",  "Energy Future",        "ICE Brent Crude Oil continuous front-month futures, the global seaborne crude benchmark."],
    "FUT:NG1!":  [".SPGSNG",    "SPGSNG",  "Energy Future",        "NYMEX Henry Hub Natural Gas continuous front-month futures (10,000 MMBtu/contract)."],
    "FUT:HG1!":  [".SPGSHG",    "SPGSHG",  "Industrial Metals Future","COMEX High Grade Copper continuous front-month futures (25,000 lbs/contract)."],
    "BTC.M":     ["BTC-USD",    "BTC/USD", "Crypto Market Cap",    "Total circulating market capitalization of Bitcoin in USD."],
    "ETH.M":     ["ETH-USD",    "ETH/USD", "Crypto Market Cap",    "Total circulating market capitalization of Ethereum in USD."],
    "BTC.D":     ["BTC-USD",    "BTC/USD", "Crypto Dominance",     "Bitcoin's market capitalization as a percentage of the total cryptocurrency market cap."],
    "ETH.D":     ["ETH-USD",    "ETH/USD", "Crypto Dominance",     "Ethereum's market capitalization as a percentage of the total cryptocurrency market cap."],
    "SOL.D":     ["SOL-USD",    "SOL/USD", "Crypto Dominance",     "Solana's market capitalization as a percentage of the total cryptocurrency market cap."],
    "BNB.D":     ["BNB-USD",    "BNB/USD", "Crypto Dominance",     "BNB's market capitalization as a percentage of the total cryptocurrency market cap."],
    "XRP.D":     ["XRP-USD",    "XRP/USD", "Crypto Dominance",     "XRP's market capitalization as a percentage of the total cryptocurrency market cap."],
    "DOGE.D":    ["DOGE-USD",   "DOGE/USD","Crypto Dominance",     "Dogecoin's market capitalization as a percentage of the total cryptocurrency market cap."],
    "ADA.D":     ["ADA-USD",    "ADA/USD", "Crypto Dominance",     "Cardano's market capitalization as a percentage of the total cryptocurrency market cap."],
    "LINK.D":    ["LINK-USD",   "LINK/USD","Crypto Dominance",     "Chainlink's market capitalization as a percentage of the total cryptocurrency market cap."],
    "AVAX.D":    ["AVAX-USD",   "AVAX/USD","Crypto Dominance",     "Avalanche's market capitalization as a percentage of the total cryptocurrency market cap."],
    "LTC.D":     ["LTC-USD",    "LTC/USD", "Crypto Dominance",     "Litecoin's market capitalization as a percentage of the total cryptocurrency market cap."],
    "BCH.D":     ["BCH-USD",    "BCH/USD", "Crypto Dominance",     "Bitcoin Cash's market capitalization as a percentage of the total cryptocurrency market cap."],
    "SUI.D":     ["SUI-USD",    "SUI/USD", "Crypto Dominance",     "Sui's market capitalization as a percentage of the total cryptocurrency market cap."],
    "SHIB.D":    ["SHIB-USD",   "SHIB/USD","Crypto Dominance",     "Shiba Inu's market capitalization as a percentage of the total cryptocurrency market cap."],
    "ETH.TVL":   ["ETH-USD",    "ETH/USD", "DeFi On-Chain Metric", "Total Value Locked (USD) across decentralized finance protocols running on Ethereum (via DefiLlama)."],
    "SOL.TVL":   ["SOL-USD",    "SOL/USD", "DeFi On-Chain Metric", "Total Value Locked (USD) across decentralized finance protocols running on Solana (via DefiLlama)."],
    ".SPBTC":    ["BTC-USD",    "BTC/USD", "Crypto Spot Index",    "S&P Bitcoin Index measuring the USD performance of Bitcoin."],
    ".SPETH":    ["ETH-USD",    "ETH/USD", "Crypto Spot Index",    "S&P Ethereum Index measuring the USD performance of Ethereum."],
  };

  const SYM_INDEX_EXPLAIN = {
    TOTAL:      "Measures the aggregate USD market capitalization of all tracked cryptocurrencies globally.",
    TOTALES:    "Measures total global cryptocurrency market capitalization excluding tracked stablecoins (USDT, USDC, etc.), isolating risk-asset crypto value.",
    TOTAL2:     "Measures total cryptocurrency market capitalization excluding Bitcoin (all altcoins plus stablecoins).",
    TOTAL2ES:   "Measures altcoin market capitalization excluding both Bitcoin and tracked stablecoins — a cleaner gauge of non-BTC risk appetite.",
    TOTAL3:     "Measures total cryptocurrency market capitalization excluding both Bitcoin and Ethereum.",
    TOTAL3ES:   "Measures smaller-cap altcoin market capitalization excluding Bitcoin, Ethereum, and tracked stablecoins.",
    OTHERS:     "Measures the combined market capitalization of cryptocurrencies outside the top 10 largest coins.",
    "OTHERS.D": "Percentage share of total crypto market cap held by cryptocurrencies outside the top 10.",
    STABLES:    "Aggregate circulating USD supply of tracked fiat-backed and decentralized stablecoins (via DefiLlama).",
    "STABLES.D":"Tracked stablecoins' percentage share of total crypto market cap — often rises in risk-off periods and falls as dry powder deploys.",
    "TOTALES.D":"Non-stablecoin crypto market cap as a percentage of total crypto market cap.",
    ALTSEASON:  "CoinMarketCap Altcoin Season Index (0–100): measures the share of top 100 coins outperforming Bitcoin over the trailing 90 days (≥75 = Altcoin Season, ≤25 = Bitcoin Season).",
    CRYPTO_FNG: "Alternative.me Crypto Fear & Greed Index (0–100): daily composite sentiment indicator combining volatility, momentum/volume, social media, dominance, and trends.",
    US_FNG:     "CNN Fear & Greed Index (0–100): tracks US stock market sentiment across 7 indicators (momentum, breadth, strength, put/call options, junk bond demand, volatility, and safe-haven demand).",
    "DEFI.TVL": "Total Value Locked (USD) deposited across all decentralized finance smart contracts across all blockchains (via DefiLlama).",
    "DEX.VOL":  "Aggregate global daily trading volume across decentralized exchanges (via DefiLlama).",
    ".VIX":     "CBOE Volatility Index (VIX): measures the market's 30-day implied volatility expectation derived from S&P 500 index option prices.",
    ".DXY":     "ICE US Dollar Index (DXY): measures the value of the US dollar against a trade-weighted basket of six major currencies (EUR, JPY, GBP, CAD, SEK, CHF).",
  };

  const FX_CCY_NAMES = {
    USD: "US Dollar", EUR: "Euro", GBP: "British Pound", JPY: "Japanese Yen",
    CHF: "Swiss Franc", CAD: "Canadian Dollar", AUD: "Australian Dollar", NZD: "New Zealand Dollar",
    CNY: "Chinese Yuan (Onshore)", CNH: "Chinese Yuan (Offshore)", HKD: "Hong Kong Dollar",
    SGD: "Singapore Dollar", KRW: "South Korean Won", TWD: "New Taiwan Dollar",
    INR: "Indian Rupee", MXN: "Mexican Peso", BRL: "Brazilian Real", ZAR: "South African Rand",
    SEK: "Swedish Krona", NOK: "Norwegian Krone", DKK: "Danish Krone", PLN: "Polish Zloty",
    TRY: "Turkish Lira", THB: "Thai Baht", IDR: "Indonesian Rupiah", MYR: "Malaysian Ringgit",
    PHP: "Philippine Peso", VND: "Vietnamese Dong", ILS: "Israeli Shekel", AED: "UAE Dirham",
    SAR: "Saudi Riyal", CZK: "Czech Koruna", HUF: "Hungarian Forint",
    XAU: "Gold (Troy Oz)", XAG: "Silver (Troy Oz)", XPT: "Platinum (Troy Oz)", XPD: "Palladium (Troy Oz)",
  };

  function resolveSymbolProfile(sym, liveMeta = null) {
    if (!sym) return null;
    const ticker = String(sym.ticker || sym.label || sym.id).toUpperCase();
    const idUp = String(sym.id || "").toUpperCase();
    const cnbc = liveMeta && liveMeta.cnbc ? liveMeta.cnbc : null;
    const tv = liveMeta && liveMeta.tv ? liveMeta.tv : null;
    const officialName = (cnbc && (cnbc.name || cnbc.altName)) || (tv && tv.description) || sym.desc || sym.label;
    const descUp = `${officialName} ${sym.desc || ""}`.toUpperCase();

    // 1. Check ETF / Base Ticker mapping (leveraged/inverse map + 1x ETF catalog + generic heuristic)
    let isEtf = Boolean(
      (cnbc && /EXCHANGE TRADED FUND|ETF/i.test(String(cnbc.assetSubType || cnbc.subType || ""))) ||
      (tv && String(tv.subtype || "").toLowerCase() === "etf") ||
      (sym.tag && /\bETF\b/i.test(sym.tag)) ||
      (sym.kind === "stock" && /\b(ETF|ETN|TRUST|FUND|SHARES|ULTRAPRO|ULTRASHORT|DIREXION|PROSHARES|ISHARES|SPDR|VANGUARD|INVESCO|WISDOMTREE|VANECK|ARK\b|GRAYSCALE|BITWISE|KRANESHARES|GRANITESHARES|REX-OSPREY|DEFIANCE|YIELDMAX|ROUNDHILL|TEUCRIUM)\b/.test(descUp))
    );

    let baseInfo = null; // { kind: "etf" | "related", baseId, baseLabel, exposure, isLeveraged, isInverse, category, summary }
    const catHit = SYM_ETF_CATALOG[idUp] || SYM_ETF_CATALOG[ticker];
    const levHit = typeof TH_LEVERAGED_ETF_MAP === "object" && TH_LEVERAGED_ETF_MAP[ticker] ? TH_LEVERAGED_ETF_MAP[ticker] : null;
    const relHit = SYM_RELATED_BASE[idUp] || SYM_RELATED_BASE[ticker];

    if (levHit) {
      isEtf = true;
      const [bId, bLbl, mult, isInv] = levHit;
      const isLev = /[23]|1\.5/.test(mult);
      const bSym = resolveInitialSymbol(bId);
      const bDesc = bSym && bSym.desc && bSym.desc !== bLbl ? ` (${bSym.desc})` : "";
      baseInfo = {
        kind: "etf",
        baseId: bSym ? bSym.id : bId,
        baseLabel: bSym ? bSym.label : bLbl,
        exposure: mult,
        isLeveraged: isLev,
        isInverse: Boolean(isInv),
        category: isInv ? "Leveraged / Inverse ETF" : "Leveraged Bull ETF",
        summary: `${officialName} is a ${mult} daily ${isInv ? "inverse" : "leveraged"} ETF targeting ${mult.toLowerCase()} the daily performance of ${bLbl}${bDesc}.`,
      };
    } else if (catHit) {
      isEtf = true;
      const [bId, bLbl, exposure, category, summary] = catHit;
      const bSym = bId ? resolveInitialSymbol(bId) : null;
      baseInfo = {
        kind: "etf",
        baseId: bSym ? bSym.id : "",
        baseLabel: bSym ? bSym.label : bLbl,
        exposure,
        isLeveraged: false,
        isInverse: false,
        category,
        summary,
      };
    } else if (sym.kind === "stock" && typeof resolveTradeUnderlying === "function") {
      const genUnd = resolveTradeUnderlying({ sym: ticker, desc: officialName });
      if (genUnd) {
        isEtf = true;
        const bSym = resolveInitialSymbol(genUnd.symId);
        baseInfo = {
          kind: "etf",
          baseId: bSym ? bSym.id : genUnd.symId,
          baseLabel: bSym ? bSym.label : genUnd.label,
          exposure: genUnd.mult || (genUnd.isInverse ? "Short" : "Leveraged"),
          isLeveraged: /[23]|1\.5/.test(genUnd.mult || ""),
          isInverse: Boolean(genUnd.isInverse),
          category: genUnd.isInverse ? "Inverse / Leveraged ETF" : "Leveraged ETF",
          summary: `${officialName} is a ${genUnd.mult || "leveraged"} ETF tracking daily moves in ${bSym ? bSym.label : genUnd.label}.`,
        };
      }
    }

    // Generic 1x ETF base ticker inference from ETF name (e.g. "iShares MSCI ...", "21Shares Solana ETF", "YieldMax NVDA Option Income ETF")
    if (!baseInfo && isEtf) {
      const inferPatterns = [
        [/\bS&P\s*500\b/, ".SPX", "SPX", "US Large-Cap Equity ETF"],
        [/\bNASDAQ[\s-]*100\b/, ".NDX", "NDX", "US Large-Cap Growth ETF"],
        [/\bRUSSELL\s*2000\b/, ".RUT", "RUT", "US Small-Cap Equity ETF"],
        [/\bDOW\s*JONES\s*INDUSTRIAL\b/, ".DJI", "DJI", "US Blue-Chip Equity ETF"],
        [/\bCSI\s*300\b|沪深300/, "SH:000300.IDX", "CSI300", "China A-Share Index ETF"],
        [/\bHANG\s*SENG\s*TECH\b|恒生科技/, ".HSTECH", "HSTECH", "Hong Kong Tech ETF"],
        [/\bHANG\s*SENG\b|恒生指数/, ".HSI", "HSI", "Hong Kong Index ETF"],
        [/\bBITCOIN\b|\bBTC\b/, "BTC-USD", "BTC/USD", "Bitcoin ETF"],
        [/\bETHER(?:EUM)?\b|\bETH\b/, "ETH-USD", "ETH/USD", "Ethereum ETF"],
        [/\bSOLANA\b/, "SOL-USD", "SOL/USD", "Solana ETF"],
        [/\bXRP\b/, "XRP-USD", "XRP/USD", "XRP ETF"],
        [/\bGOLD\s*MINER/, ".GDM", "GDM", "Gold Miners ETF"],
        [/\bGOLD\b/, "FUT:GC1!", "GC1!", "Gold Commodity ETF"],
        [/\bSILVER\b/, "FUT:SI1!", "SI1!", "Silver Commodity ETF"],
        [/\bCRUDE\s*OIL\b|\bWTI\b/, "FUT:CL1!", "CL1!", "Crude Oil Commodity ETF"],
        [/\bNATURAL\s*GAS\b/, "FUT:NG1!", "NG1!", "Natural Gas Commodity ETF"],
        [/\bCOPPER\b/, "FUT:HG1!", "HG1!", "Copper Commodity ETF"],
        [/\bSEMICONDUCTOR/, ".SOX", "SOX", "Semiconductor Sector ETF"],
        [/\bVIX\b|\bVOLATILITY\b/, ".VIX", "VIX", "Volatility ETF"],
      ];
      for (const [re, bId, bLbl, cat] of inferPatterns) {
        if (re.test(descUp)) {
          const isInv = /\b(SHORT|INVERSE|BEAR)\b/.test(descUp);
          const levM = /\b(1\.5|2|3)\s*X\b/.exec(descUp);
          const mult = levM ? `${levM[1]}\u00d7 ${isInv ? "Short" : "Long"}` : (isInv ? "1\u00d7 Short" : "1\u00d7 Long");
          const bSym = resolveInitialSymbol(bId);
          baseInfo = {
            kind: "etf",
            baseId: bSym ? bSym.id : bId,
            baseLabel: bSym ? bSym.label : bLbl,
            exposure: mult,
            isLeveraged: Boolean(levM),
            isInverse: isInv,
            category: cat,
            summary: `${officialName} is an exchange-traded fund providing ${mult.toLowerCase()} exposure to ${bSym ? bSym.label : bLbl}.`,
          };
          break;
        }
      }
      // Single-stock option income / covered call ETFs (e.g. "YieldMax NVDA Option Income Strategy ETF")
      if (!baseInfo) {
        const mSingle = /\b(?:YIELDMAX|GRANITESHARES|DIREXION|PROSHARES|ROUNDHILL|KURV|REX|DEFIANCE)\s+(?:[A-Z0-9.]+\s+){0,2}([A-Z]{2,5})\b/.exec(descUp);
        if (mSingle && mSingle[1] !== ticker && (typeof TH_DESC_STOP === "undefined" || !TH_DESC_STOP.has(mSingle[1]))) {
          ensureStocksParsed();
          const st = SYMBOL_BY_ID.get(`US:${mSingle[1]}`);
          if (st) {
            const isOpt = /\b(OPTION|INCOME|COVERED|YIELD)\b/.test(descUp);
            baseInfo = {
              kind: "etf",
              baseId: st.id,
              baseLabel: st.label,
              exposure: isOpt ? "Option Income" : "Single-Stock",
              isLeveraged: false,
              isInverse: false,
              category: isOpt ? "Single-Stock Option Income ETF" : "Single-Stock ETF",
              summary: `${officialName} is a single-stock ETF tied to ${st.label} (${st.desc || st.label}).`,
            };
          }
        }
      }
    }

    if (!baseInfo && relHit) {
      const [bId, bLbl, category, summary] = relHit;
      const bSym = bId ? resolveInitialSymbol(bId) : null;
      baseInfo = {
        kind: "related",
        baseId: bSym ? bSym.id : bId,
        baseLabel: bSym ? bSym.label : bLbl,
        exposure: "",
        isLeveraged: false,
        isInverse: false,
        category,
        summary,
      };
    }

    // Determine human-friendly Asset Class label
    let assetClass = "Equity";
    if (isEtf) assetClass = "Exchange Traded Fund (ETF)";
    else if (sym.provider === "hyperliquid") assetClass = "Hyperliquid 24/7 Perpetual (HIP-3 xyz)";
    else if (sym.kind === "spot") assetClass = "Cryptocurrency Spot";
    else if (sym.kind === "fut") assetClass = "Futures Contract";
    else if (sym.kind === "fx") assetClass = sym.tag === "METAL" || /^X(AU|AG|PT|PD)/.test(sym.pair || "") ? "Spot Precious Metal" : "Foreign Exchange (Forex)";
    else if (sym.kind === "mcap") assetClass = sym.provider === "fng" ? "DeFi On-Chain Metric" : "Crypto Market Cap Index";
    else if (sym.kind === "pct") assetClass = "Crypto Dominance Index";
    else if (sym.kind === "fng") assetClass = sym.id === "ALTSEASON" ? "Crypto Breadth Index" : "Market Sentiment Index";
    else if (sym.kind === "stock_idx") {
      if (sym.tag === "CMDTY IDX") assetClass = "Commodity Index";
      else if (sym.tag === "CRYPTO IDX") assetClass = "Crypto Benchmark Index";
      else assetClass = "Stock Market Index";
    } else if (sym.kind === "stock") {
      assetClass = (cnbc && cnbc.assetSubType) || (cnbc && cnbc.subType) || "Common Stock";
    }

    // Build baseline offline-ready description
    let fallbackSummary = "";
    if (baseInfo && baseInfo.summary) {
      fallbackSummary = baseInfo.summary;
    } else if (SYM_INDEX_EXPLAIN[idUp]) {
      fallbackSummary = SYM_INDEX_EXPLAIN[idUp];
    } else if (sym.kind === "fx" && sym.pair && sym.pair.length === 6) {
      const bC = sym.pair.slice(0, 3), qC = sym.pair.slice(3, 6);
      const bN = FX_CCY_NAMES[bC] || bC;
      const qN = FX_CCY_NAMES[qC] || qC;
      fallbackSummary = `Quotes the exchange rate of 1 ${bN} (${bC}) priced in ${qN} (${qC}) on the global 24/5 interbank foreign exchange market.`;
    } else if (sym.provider === "hyperliquid") {
      fallbackSummary = `${officialName} (${sym.hlCoin || sym.label}) cash-settled perpetual contract on Hyperliquid's HIP-3 xyz venue, trading 24/7/365 in USDC with UTC daily candle rollovers.`;
    } else if (sym.kind === "spot") {
      fallbackSummary = `${officialName} (${sym.base || sym.label}) spot market priced in US Dollars (USD), trading 24/7 with UTC daily candle rollovers.`;
    } else if (sym.kind === "fut") {
      const exTxt = (cnbc && cnbc.exchange) || sym.exchange || "futures exchange";
      fallbackSummary = `${officialName} continuous front-month futures contract traded on ${exTxt}.`;
    } else if (sym.kind === "stock_idx") {
      fallbackSummary = `${officialName} benchmark index tracking the performance of its constituent market segment.`;
    } else if (isEtf) {
      const exTxt = (cnbc && cnbc.exchange) || sym.exchange || "";
      fallbackSummary = `${officialName} is an exchange-traded fund${exTxt ? ` listed on ${exTxt}` : ""} (${sym.currency || "USD"}).`;
    } else {
      const exTxt = (cnbc && cnbc.exchange) || sym.exchange || "";
      const secPart = tv && tv.sector ? ` in the ${tv.sector}${tv.industry ? ` (${tv.industry})` : ""} sector` : "";
      fallbackSummary = `${officialName} is a publicly traded security${secPart}${exTxt ? ` listed on ${exTxt}` : ""}.`;
    }

    return {
      officialName,
      assetClass,
      isEtf,
      baseInfo,
      fallbackSummary,
    };
  }

  function tvTickerCandidates(sym) {
    if (!sym) return [];
    if (sym.kind === "stock") {
      if (sym.market === "hk") {
        const num = String(parseInt(sym.code || sym.ticker, 10));
        return num ? [{ mkt: "hongkong", tickers: [`HKEX:${num}`] }] : [];
      }
      if (sym.market === "cn") {
        const ex = sym.id.startsWith("SH:") ? "SSE" : sym.id.startsWith("SZ:") ? "SZSE" : "";
        return ex && sym.code ? [{ mkt: "china", tickers: [`${ex}:${sym.code}`] }] : [];
      }
      const t = sym.ticker || sym.label;
      const pref = sym.exchange === "NASDAQ" ? ["NASDAQ", "NYSE", "AMEX"]
        : sym.exchange === "NYSE" ? ["NYSE", "NASDAQ", "AMEX"]
          : sym.exchange === "ARCA" || sym.exchange === "AMEX" ? ["AMEX", "NASDAQ", "NYSE"]
            : ["NASDAQ", "NYSE", "AMEX"];
      return [{ mkt: "america", tickers: pref.map((e) => `${e}:${t}`) }];
    }
    return [];
  }

  async function fetchCnbcSymbolDetail(sym, signal) {
    if (!sym || sym.provider !== "cnbc" || sym.cnbcDailyOnly) return null;
    const cnbcSym = sym.cnbcSym || sym.ticker;
    if (!cnbcSym) return null;
    try {
      const url = `https://quote.cnbc.com/quote-html-webservice/quote.htm?symbols=${encodeURIComponent(cnbcSym)}&output=json&fund=1&events=1`;
      const resp = await fetchWithTimeout(url, { signal, cache: "no-store" }, 7000);
      if (!resp.ok) return null;
      const d = await resp.json();
      const qqs = d && d.QuickQuoteResult && d.QuickQuoteResult.QuickQuote;
      const qq = Array.isArray(qqs) ? qqs[0] : qqs;
      if (!qq || Number(qq.code) !== 0) return null;
      return qq;
    } catch (_) {
      return null;
    }
  }

  async function fetchTvSymbolProfile(sym, signal) {
    const cands = tvTickerCandidates(sym);
    if (!cands.length) return null;
    const cols = ["description", "type", "subtype", "sector", "industry", "aum", "expense_ratio", "market_cap_basic", "price_earnings_ttm"];
    for (const { mkt, tickers } of cands) {
      try {
        const resp = await fetchWithTimeout(`https://scanner.tradingview.com/${mkt}/scan`, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: JSON.stringify({ symbols: { tickers }, columns: cols }),
          signal,
          cache: "no-store",
        }, 6500);
        if (!resp.ok) continue;
        const j = await resp.json();
        const rows = Array.isArray(j && j.data) ? j.data : [];
        if (rows.length > 0 && Array.isArray(rows[0].d)) {
          const d = rows[0].d;
          const out = { tvSymbol: rows[0].s };
          for (let i = 0; i < cols.length; i++) out[cols[i]] = d[i];
          return out;
        }
      } catch (_) {}
    }
    return null;
  }

  async function fetchEastMoneyCnProfile(sym, signal) {
    if (!sym || sym.provider !== "qq" || sym.kind !== "stock" || !sym.code) return null;
    const mktNum = sym.id.startsWith("SH:") ? "1" : "0";
    try {
      const url = `https://push2.eastmoney.com/api/qt/stock/get?secid=${mktNum}.${encodeURIComponent(sym.code)}&fields=f57,f58,f116,f117,f127,f128,f162,f167,f173`;
      const resp = await fetchWithTimeout(url, { signal, cache: "no-store" }, 6000);
      if (!resp.ok) return null;
      const j = await resp.json();
      return j && j.data ? j.data : null;
    } catch (_) {
      return null;
    }
  }

  function cleanNameForWiki(rawName, sym) {
    let s = String(rawName || "").split("\u00b7")[0].trim();
    if (sym && sym.kind === "spot") return s;
    s = s
      .replace(/\b(Common Stock|Ordinary Shares|Class [A-Z]|ADS|ADR|Depositary Shares|Limited|Ltd\.?|Plc\.?|Corp\.?|Corporation|Incorporated|Inc\.?|Co\.?|Holdings|Group|NV|SA|AG|SE)\b/gi, " ")
      .replace(/[(),]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return s || String(rawName || "").trim();
  }

  function isWikiPageRelevant(page, queryName, sym) {
    if (!page || !page.extract) return false;
    const ext = String(page.extract).trim();
    const desc = String(page.description || "").toLowerCase();
    const title = String(page.title || "").toLowerCase();
    if (ext.length < 40 || /may refer to:/i.test(ext) || desc.includes("disambiguation")) return false;
    const tokens = cleanNameForWiki(queryName, sym)
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !["the", "and", "for", "etf", "fund", "trust", "index", "shares"].includes(w));
    const head = (title + " " + ext.slice(0, 220).toLowerCase());
    if (tokens.length > 0 && !tokens.some((tok) => head.includes(tok))) return false;
    if (sym && sym.kind === "spot") {
      if (!/(cryptocurrency|blockchain|digital currency|token|decentralized|smart contract|protocol|peer-to-peer|ledger|coin)/i.test(desc + " " + ext)) {
        return false;
      }
    } else if (sym && sym.kind === "stock") {
      if (!/(company|corporation|bank|manufacturer|developer|retailer|provider|fund|etf|trust|exchange|semiconductor|software|technology|conglomerate|pharmaceutical|energy|biotech|holding|distillery|insurer|automaker|airline|telecom|enterprise|business|financial|investment|security|stock|asset|index)/i.test(desc + " " + ext)) {
        return false;
      }
    } else if (sym && sym.kind === "stock_idx") {
      if (!/(index|benchmark|stock market|exchange|commodit|crypto|volatility|dollar)/i.test(desc + " " + ext)) {
        return false;
      }
    }
    return true;
  }

  async function fetchWikiSummary(sym, officialName, signal) {
    if (!sym || sym.kind === "fx" || sym.kind === "fut" || sym.kind === "mcap" || sym.kind === "pct" || sym.kind === "fng") {
      return null;
    }
    // Skip Wikipedia for leveraged/inverse single-stock/crypto ETFs (our structured card is much more accurate)
    const ticker = String(sym.ticker || sym.label || "").toUpperCase();
    if (typeof TH_LEVERAGED_ETF_MAP === "object" && TH_LEVERAGED_ETF_MAP[ticker]) return null;

    const rawQuery = sym.kind === "spot"
      ? String(sym.desc || sym.base || "").trim()
      : String(officialName || sym.desc || "").split("\u00b7")[0].trim();
    if (!rawQuery || rawQuery.length < 3) return null;

    const tryLang = async (langCode) => {
      // 1) Try direct exact title lookup first (instant & avoids search noise like "Bitcoin" -> "Cryptocurrency wallet")
      const directUrl = `https://${langCode}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(rawQuery)}&prop=extracts|description&exintro=1&explaintext=1&exsentences=3&redirects=1&format=json&origin=*`;
      try {
        const r = await fetchWithTimeout(directUrl, { signal }, 5000);
        if (r.ok) {
          const j = await r.json();
          const pages = Object.values((j && j.query && j.query.pages) || {});
          for (const p of pages) {
            if (p && !p.missing && isWikiPageRelevant(p, rawQuery, sym)) {
              return { title: p.title, description: p.description || "", extract: p.extract.trim(), lang: langCode };
            }
          }
        }
      } catch (_) {}

      // 2) Fallback: Wikipedia generator search (top 3 candidates, strictly validated)
      const searchTerm = sym.kind === "spot" ? `${rawQuery} (cryptocurrency)` : rawQuery;
      const searchUrl = `https://${langCode}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchTerm)}&gsrlimit=3&prop=extracts|description&exintro=1&explaintext=1&exsentences=3&redirects=1&format=json&origin=*`;
      try {
        const r = await fetchWithTimeout(searchUrl, { signal }, 5500);
        if (!r.ok) return null;
        const j = await r.json();
        const pages = Object.values((j && j.query && j.query.pages) || {}).sort((a, b) => (a.index || 99) - (b.index || 99));
        for (const p of pages) {
          if (isWikiPageRelevant(p, rawQuery, sym)) {
            return { title: p.title, description: p.description || "", extract: p.extract.trim(), lang: langCode };
          }
        }
      } catch (_) {}
      return null;
    };

    return tryLang("en");
  }

  function fmtCompactCcy(val, sym) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return "\u2014";
    const pfx = currencyPrefix(sym);
    if (n >= 1e12) return `${pfx}${(n / 1e12).toFixed(2)}T`;
    if (n >= 1e9) return `${pfx}${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${pfx}${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${pfx}${(n / 1e3).toFixed(1)}K`;
    return `${pfx}${n.toFixed(0)}`;
  }

  function fmtCompactNum(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return "\u2014";
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(Math.round(n));
  }

  function computeLocalRangeStats(sym) {
    const rows = (activeSymbol && activeSymbol.id === sym.id && DAILY.length > 0)
      ? DAILY
      : (symbolCache.get(sym.id) && symbolCache.get(sym.id).daily && symbolCache.get(sym.id).daily.length > 0 ? symbolCache.get(sym.id).daily : null);
    if (!rows || !rows.length) return null;
    const look = isFiveDaySymbol(sym) ? 252 : 365;
    let hi = -Infinity, lo = Infinity, hiDate = "", loDate = "";
    for (let i = Math.max(0, rows.length - look); i < rows.length; i++) {
      if (rows[i][2] > hi) { hi = rows[i][2]; hiDate = rows[i][0]; }
      if (rows[i][3] < lo) { lo = rows[i][3]; loDate = rows[i][0]; }
    }
    return {
      hi52: Number.isFinite(hi) ? hi : NaN,
      lo52: Number.isFinite(lo) ? lo : NaN,
      hiDate,
      loDate,
      earliest: rows[0][0],
      latest: rows[rows.length - 1][0],
      bars: rows.length,
    };
  }

  function renderSymbolInfoModal(sym, liveMeta = null, loading = false) {
    if (!symInfoModal || !symInfoBodyEl || !sym) return;
    const prof = resolveSymbolProfile(sym, liveMeta);
    const cnbc = liveMeta && liveMeta.cnbc ? liveMeta.cnbc : null;
    const fd = cnbc && cnbc.FundamentalData ? cnbc.FundamentalData : null;
    const ev = cnbc && cnbc.EventData ? cnbc.EventData : null;
    const tv = liveMeta && liveMeta.tv ? liveMeta.tv : null;
    const em = liveMeta && liveMeta.em ? liveMeta.em : null;
    const wiki = liveMeta && liveMeta.wiki ? liveMeta.wiki : null;
    const localStats = computeLocalRangeStats(sym);

    if (symInfoTickerEl) symInfoTickerEl.textContent = sym.label;
    if (symInfoBadgesEl) {
      symInfoBadgesEl.textContent = "";
      const addBadge = (txt, cls = "") => {
        if (!txt) return;
        const sp = document.createElement("span");
        sp.className = cls ? `corr-badge ${cls}` : "corr-badge weak-pos";
        sp.textContent = txt;
        symInfoBadgesEl.appendChild(sp);
      };
      addBadge(t(prof.assetClass), prof.isEtf ? "med-pos" : "weak-pos");
      const exTxt = (cnbc && cnbc.exchange) || sym.exchange || sym.source || "";
      if (exTxt) addBadge(exTxt, "weak-pos");
      if (prof.baseInfo && prof.baseInfo.exposure) {
        addBadge(prof.baseInfo.exposure, prof.baseInfo.isInverse ? "strong-neg" : (prof.baseInfo.isLeveraged ? "med-neg" : "strong-pos"));
      }
    }

    symInfoBodyEl.textContent = "";

    // 1. Hero section: official name + live price & change
    const hero = document.createElement("div");
    hero.className = "syminfo-hero";
    const heroLeft = document.createElement("div");
    heroLeft.className = "syminfo-hero-left";
    const nameEl = document.createElement("div");
    nameEl.className = "syminfo-name";
    nameEl.textContent = prof.officialName;
    const subParts = [sym.id];
    const exDisp = (cnbc && cnbc.exchange) || sym.exchange;
    if (exDisp) subParts.push(exDisp);
    if (cnbc && cnbc.countryCode) subParts.push(cnbc.countryCode);
    const ccyDisp = (cnbc && cnbc.currencyCode) || sym.currency || (sym.kind === "spot" ? "USD" : "");
    if (ccyDisp) subParts.push(ccyDisp);
    const subEl = document.createElement("div");
    subEl.className = "syminfo-sub";
    subEl.textContent = subParts.join(" \u00b7 ");
    heroLeft.append(nameEl, subEl);

    const heroRight = document.createElement("div");
    heroRight.className = "syminfo-hero-right";
    const q = (activeSymbol && activeSymbol.id === sym.id && displayedActiveQuote && displayedActiveQuote.symId === sym.id)
      ? { px: displayedActiveQuote.price, chgPct: displayedActiveQuote.pct, status: displayedActiveQuote.status }
      : (wlQuotes.get(sym.id) || (cnbc && Number.isFinite(parseCnbcNum(cnbc.last)) ? { px: parseCnbcNum(cnbc.last), chgPct: parseCnbcNum(cnbc.change_pct), status: cnbc.curmktstatus } : null));
    if (q && Number.isFinite(q.px) && q.px > 0) {
      const pxEl = document.createElement("div");
      pxEl.className = "syminfo-px";
      pxEl.textContent = fmtWlPrice(sym, q.px);
      const chgEl = document.createElement("div");
      const chgCls = pctChangeClass(q.chgPct);
      chgEl.className = chgCls ? `syminfo-chg ${chgCls}` : "syminfo-chg";
      chgEl.textContent = fmtPctChange(q.chgPct);
      heroRight.append(pxEl, chgEl);
    }
    hero.append(heroLeft, heroRight);
    symInfoBodyEl.appendChild(hero);

    // 2. Underlying / Base Ticker Card (ETFs, leveraged/inverse ETFs, futures, dominance/mcap indices)
    if (prof.baseInfo) {
      const bi = prof.baseInfo;
      const card = document.createElement("div");
      card.className = "syminfo-base-card";

      const topRow = document.createElement("div");
      topRow.className = "syminfo-base-top";

      const infoCol = document.createElement("div");
      infoCol.className = "syminfo-base-info";
      const kEl = document.createElement("div");
      kEl.className = "syminfo-base-k";
      kEl.textContent = t(bi.kind === "etf" ? "Base / Underlying Ticker" : "Related Underlying Asset");

      const valRow = document.createElement("div");
      valRow.className = "syminfo-base-valrow";
      const bSym = bi.baseId ? resolveInitialSymbol(bi.baseId) : null;
      const bTickerEl = document.createElement("span");
      bTickerEl.className = "syminfo-base-sym";
      bTickerEl.textContent = bi.baseLabel || "\u2014";
      valRow.appendChild(bTickerEl);
      if (bSym && bSym.desc && bSym.desc !== bi.baseLabel) {
        const bDescEl = document.createElement("span");
        bDescEl.className = "syminfo-base-desc";
        bDescEl.textContent = bSym.desc;
        valRow.appendChild(bDescEl);
      }
      if (bi.exposure) {
        const expPill = document.createElement("span");
        expPill.className = "scan-pill " + (bi.isInverse ? "bear" : (bi.isLeveraged ? "cur" : "bull"));
        expPill.textContent = bi.exposure;
        valRow.appendChild(expPill);
      }
      if (bi.category) {
        const catPill = document.createElement("span");
        catPill.className = "scan-pill kind";
        catPill.textContent = t(bi.category);
        valRow.appendChild(catPill);
      }
      infoCol.append(kEl, valRow);
      topRow.appendChild(infoCol);

      if (bSym && bSym.id !== sym.id) {
        const acts = document.createElement("div");
        acts.className = "syminfo-base-acts";
        const jumpBtn = document.createElement("button");
        jumpBtn.type = "button";
        jumpBtn.className = "db-btn primary scan-run-btn";
        jumpBtn.id = "syminfo-open-base-btn";
        jumpBtn.textContent = isZh() ? `打开 ${bSym.label} 图表 \u2192` : `Open ${bSym.label} Chart \u2192`;
        jumpBtn.addEventListener("click", () => {
          closeSymbolInfoModal();
          setSymbol(bSym.id, false);
        });
        acts.appendChild(jumpBtn);
        if (typeof openCorrModal === "function") {
          const corrBtn = document.createElement("button");
          corrBtn.type = "button";
          corrBtn.className = "db-btn";
          corrBtn.id = "syminfo-corr-base-btn";
          corrBtn.textContent = isZh() ? "相关性对比" : "Correlate";
          corrBtn.addEventListener("click", () => {
            closeSymbolInfoModal();
            openCorrModal(sym, bSym);
          });
          acts.appendChild(corrBtn);
        }
        topRow.appendChild(acts);
      }
      card.appendChild(topRow);

      if (bi.isLeveraged || bi.isInverse) {
        const warn = document.createElement("div");
        warn.className = "syminfo-lev-note";
        warn.textContent = isZh()
          ? "提示：杠杆/反向 ETF 每日重置敞口，多日复利收益可能与标的资产累计涨跌幅存在偏差。"
          : "Note: Daily leveraged/inverse ETFs reset exposure each trading day; multi-day compounded returns can diverge from the underlying ticker.";
        card.appendChild(warn);
      }
      symInfoBodyEl.appendChild(card);
    }

    // 3. Detailed Description / About section
    const aboutSec = document.createElement("div");
    aboutSec.className = "syminfo-sec";
    const aboutHdr = document.createElement("div");
    aboutHdr.className = "syminfo-sec-hdr";
    const aboutTitle = document.createElement("span");
    aboutTitle.textContent = t("Description");
    const aboutSrc = document.createElement("span");
    aboutSrc.className = "syminfo-sec-meta";
    aboutSrc.textContent = loading
      ? t("Fetching live details\u2026")
      : (wiki ? `Wikipedia (${wiki.title})` : t("Catalog & Market Feed"));
    aboutHdr.append(aboutTitle, aboutSrc);
    aboutSec.appendChild(aboutHdr);

    const aboutText = document.createElement("p");
    aboutText.className = "syminfo-desc-p";
    aboutText.id = "syminfo-desc-text";
    if (wiki && wiki.extract) {
      aboutText.textContent = wiki.extract;
    } else {
      aboutText.textContent = prof.fallbackSummary;
    }
    aboutSec.appendChild(aboutText);

    // When both curated ETF/asset summary AND Wikipedia exist and differ, show the curated note too
    if (wiki && wiki.extract && prof.baseInfo && prof.baseInfo.summary && !wiki.extract.toLowerCase().includes(prof.baseInfo.baseLabel.toLowerCase())) {
      const extraP = document.createElement("p");
      extraP.className = "syminfo-desc-sub";
      extraP.textContent = prof.baseInfo.summary;
      aboutSec.appendChild(extraP);
    }
    symInfoBodyEl.appendChild(aboutSec);

    // 4. Key Facts & Fundamentals Grid
    const cells = [];
    const addCell = (k, v, sub = "") => {
      if (v === null || v === undefined || v === "" || v === "\u2014") return;
      cells.push({ k: t(k), v: String(v), sub: sub ? String(sub) : "" });
    };

    // ETF-specific metrics
    if (prof.isEtf) {
      if (prof.baseInfo && prof.baseInfo.category) addCell("Category", t(prof.baseInfo.category));
      if (prof.baseInfo && prof.baseInfo.baseLabel) addCell("Base Ticker", prof.baseInfo.baseLabel, prof.baseInfo.exposure || "");
      if (tv && Number.isFinite(Number(tv.expense_ratio))) {
        addCell("Expense Ratio", `${Number(tv.expense_ratio).toFixed(2)}%`, t("Annual"));
      }
      if (tv && Number.isFinite(Number(tv.aum)) && Number(tv.aum) > 0) {
        addCell("AUM / Net Assets", fmtCompactCcy(tv.aum, sym));
      } else if (fd && fd.mktcapView) {
        addCell("AUM / Net Assets", fmtCompactCcy(parseCnbcNum(fd.mktcap || (parseCnbcNum(fd.mktcapView) * 1e6)), sym));
      }
    } else if (sym.kind === "stock") {
      const sector = (tv && tv.sector && tv.sector !== "Miscellaneous") ? tv.sector : (em && em.f127 ? em.f127 : "");
      const industry = (tv && tv.industry && tv.industry !== "Investment Trusts/Mutual Funds") ? tv.industry : (em && em.f128 ? em.f128 : "");
      if (sector) addCell("Sector", sector);
      if (industry) addCell("Industry", industry);
      const mcap = (fd && Number.isFinite(parseCnbcNum(fd.mktcap))) ? parseCnbcNum(fd.mktcap)
        : (tv && Number.isFinite(Number(tv.market_cap_basic)) ? Number(tv.market_cap_basic)
          : (em && Number.isFinite(Number(em.f116)) && Number(em.f116) > 0 ? Number(em.f116) : NaN));
      if (Number.isFinite(mcap) && mcap > 0) addCell("Market Cap", fmtCompactCcy(mcap, sym));
      const pe = (fd && Number.isFinite(parseCnbcNum(fd.pe))) ? parseCnbcNum(fd.pe)
        : (tv && Number.isFinite(Number(tv.price_earnings_ttm)) ? Number(tv.price_earnings_ttm)
          : (em && Number.isFinite(Number(em.f162)) && Number(em.f162) > 0 ? Number(em.f162) / 100 : NaN));
      const fpe = fd && Number.isFinite(parseCnbcNum(fd.fpe)) ? parseCnbcNum(fd.fpe) : NaN;
      if (Number.isFinite(pe) && pe > 0) {
        addCell("P/E (TTM)", pe.toFixed(2), Number.isFinite(fpe) && fpe > 0 ? `Fwd ${fpe.toFixed(2)}` : "");
      }
      const eps = fd ? parseCnbcNum(fd.eps) : NaN;
      if (Number.isFinite(eps)) {
        const feps = fd ? parseCnbcNum(fd.feps) : NaN;
        addCell("EPS (TTM)", `${currencyPrefix(sym)}${eps.toFixed(2)}`, Number.isFinite(feps) ? `Fwd ${currencyPrefix(sym)}${feps.toFixed(2)}` : "");
      }
      const rev = fd ? parseCnbcNum(fd.revenuettm) : NaN;
      if (Number.isFinite(rev) && rev > 0) addCell("Revenue (TTM)", fmtCompactCcy(rev, sym));
      const gm = fd ? parseCnbcNum(fd.GROSMGNTTM) : NaN;
      const nm = fd ? parseCnbcNum(fd.NETPROFTTM) : NaN;
      if (Number.isFinite(gm) || Number.isFinite(nm)) {
        const mParts = [];
        if (Number.isFinite(gm)) mParts.push(`Gross ${gm.toFixed(1)}%`);
        if (Number.isFinite(nm)) mParts.push(`Net ${nm.toFixed(1)}%`);
        addCell("Profit Margins", mParts.join(" / "));
      }
      const roe = (fd && Number.isFinite(parseCnbcNum(fd.ROETTM))) ? parseCnbcNum(fd.ROETTM)
        : (em && Number.isFinite(Number(em.f173)) && Number(em.f173) !== 0 ? Number(em.f173) : NaN);
      if (Number.isFinite(roe)) addCell("ROE (TTM)", `${roe.toFixed(1)}%`);
    }

    // Shared stock/ETF CNBC metrics
    if (fd) {
      const divY = parseCnbcNum(fd.dividendyield);
      const divAmt = parseCnbcNum(fd.dividend);
      if (Number.isFinite(divY) && divY > 0) {
        const pct = divY < 1 ? divY * 100 : divY;
        addCell("Dividend Yield", `${pct.toFixed(2)}%`, Number.isFinite(divAmt) && divAmt > 0 ? `${currencyPrefix(sym)}${divAmt.toFixed(2)}/yr` : "");
      }
      const beta = parseCnbcNum(fd.beta);
      if (Number.isFinite(beta)) addCell("Beta", beta.toFixed(2));
      const avgVol = parseCnbcNum(fd.tendayavgvol);
      if (Number.isFinite(avgVol) && avgVol > 0) addCell("10D Avg Volume", fmtCompactNum(avgVol));
      const ytd = parseCnbcNum(fd.PDYTDPCHG);
      if (Number.isFinite(ytd)) addCell("YTD Change", `${ytd >= 0 ? "+" : ""}${ytd.toFixed(2)}%`);
    }
    if (ev) {
      if (ev.next_earnings_date) addCell("Next Earnings", ev.next_earnings_date);
      if (ev.div_ex_date && ev.div_amount) addCell("Last Ex-Dividend", ev.div_ex_date, `${currencyPrefix(sym)}${Number(ev.div_amount).toFixed(2)}`);
    }

    // Futures-specific live contract info
    if (sym.kind === "fut") {
      if (cnbc && cnbc.altSymbol) addCell("Active Contract", cnbc.altSymbol);
      if (cnbc && cnbc.expiration_date) addCell("Expiration Date", cnbc.expiration_date);
      if (cnbc && Number.isFinite(parseCnbcNum(cnbc.open_interest))) addCell("Open Interest", fmtCompactNum(parseCnbcNum(cnbc.open_interest)));
      if (cnbc && Number.isFinite(parseCnbcNum(cnbc.settlePrice))) addCell("Prior Settlement", fmtWlPrice(sym, parseCnbcNum(cnbc.settlePrice)), cnbc.settleDate || "");
    }

    // Forex-specific currency pair breakdown
    if (sym.kind === "fx" && sym.pair && sym.pair.length === 6) {
      const bC = sym.pair.slice(0, 3), qC = sym.pair.slice(3, 6);
      addCell("Base Currency", `${bC} \u2014 ${FX_CCY_NAMES[bC] || bC}`);
      addCell("Quote Currency", `${qC} \u2014 ${FX_CCY_NAMES[qC] || qC}`);
      addCell("Market Schedule", "24/5 Interbank FX");
    }

    // Crypto spot metadata
    if (sym.kind === "spot") {
      addCell("Base Asset", sym.base || sym.label.split("/")[0]);
      addCell("Quote Currency", "USD");
      addCell("Market Schedule", "24/7 (UTC daily close)");
    }

    // 52W High / Low (CNBC authoritative or local daily bars)
    const hi52 = (fd && Number.isFinite(parseCnbcNum(fd.yrhiprice)) && parseCnbcNum(fd.yrhiprice) > 0)
      ? parseCnbcNum(fd.yrhiprice)
      : (localStats ? localStats.hi52 : NaN);
    const lo52 = (fd && Number.isFinite(parseCnbcNum(fd.yrloprice)) && parseCnbcNum(fd.yrloprice) > 0)
      ? parseCnbcNum(fd.yrloprice)
      : (localStats ? localStats.lo52 : NaN);
    const hiDt = (fd && fd.yrhidate) || (localStats ? localStats.hiDate : "");
    const loDt = (fd && fd.yrlodate) || (localStats ? localStats.loDate : "");
    if (Number.isFinite(hi52)) addCell("52W High", fmtWlPrice(sym, hi52), hiDt);
    if (Number.isFinite(lo52)) addCell("52W Low", fmtWlPrice(sym, lo52), loDt);

    // Chart data coverage & feed metadata
    addCell("Data Source", sym.source || sym.provider || "");
    addCell("Intraday (1H\u201312H)", hasHourlyData(sym) ? t("Available") : t("Daily+ only"));
    if (localStats) {
      addCell("Chart History", `${localStats.earliest} \u2192 ${localStats.latest}`, `${localStats.bars.toLocaleString()} 1D bars`);
    }

    if (cells.length) {
      const gridSec = document.createElement("div");
      gridSec.className = "syminfo-sec";
      const gridHdr = document.createElement("div");
      gridHdr.className = "syminfo-sec-hdr";
      const gridTitle = document.createElement("span");
      gridTitle.textContent = t("Key Information & Metrics");
      gridHdr.appendChild(gridTitle);
      gridSec.appendChild(gridHdr);

      const grid = document.createElement("div");
      grid.className = "syminfo-grid";
      for (const c of cells) {
        const box = document.createElement("div");
        box.className = "corr-stat";
        const kEl = document.createElement("span");
        kEl.className = "corr-stat-k";
        kEl.textContent = c.k;
        const vEl = document.createElement("span");
        vEl.className = "corr-stat-v syminfo-stat-v";
        vEl.textContent = c.v;
        box.append(kEl, vEl);
        if (c.sub) {
          const sEl = document.createElement("span");
          sEl.className = "corr-stat-sub";
          sEl.textContent = c.sub;
          box.appendChild(sEl);
        }
        grid.appendChild(box);
      }
      gridSec.appendChild(grid);
      symInfoBodyEl.appendChild(gridSec);
    }

    // 5. Identifiers / Aliases footer
    const metaRow = document.createElement("div");
    metaRow.className = "syminfo-meta-row";
    const metaParts = [`ID: ${sym.id}`];
    if (sym.cnbcSym && sym.cnbcSym !== sym.id) metaParts.push(`CNBC: ${sym.cnbcSym}`);
    if (sym.qqSym) metaParts.push(`Tencent: ${sym.qqSym}`);
    if (sym.tvSym) metaParts.push(`TV: ${sym.tvSym}`);
    if (Array.isArray(sym.aliases) && sym.aliases.length) {
      metaParts.push(`${t("Aliases")}: ${sym.aliases.slice(0, 6).join(", ")}`);
    }
    metaRow.textContent = metaParts.join("  \u00b7  ");
    symInfoBodyEl.appendChild(metaRow);
  }

  let symInfoAbortCtrl = null;

  async function openSymbolInfoModal(targetSym = activeSymbol) {
    if (!symInfoModal || IS_EMBED || replayBlind) return;
    const sym = typeof targetSym === "string" ? resolveInitialSymbol(targetSym) : (targetSym || activeSymbol);
    if (!sym) return;
    closeAllPopovers();
    if (symInfoAbortCtrl) {
      try { symInfoAbortCtrl.abort(); } catch (_) {}
      symInfoAbortCtrl = null;
    }
    const myGen = ++symInfoGen;
    symInfoCurSym = sym;

    const cached = symInfoCache.get(sym.id);
    if (cached && Date.now() - cached.ts < SYM_INFO_CACHE_TTL_MS) {
      renderSymbolInfoModal(sym, cached, false);
      symInfoModal.hidden = false;
      return;
    }

    // Immediate offline-ready first paint
    renderSymbolInfoModal(sym, null, navigator.onLine);
    symInfoModal.hidden = false;

    if (!navigator.onLine) return;

    const ctrl = new AbortController();
    symInfoAbortCtrl = ctrl;
    const [cnbc, tv, em] = await Promise.all([
      fetchCnbcSymbolDetail(sym, ctrl.signal),
      fetchTvSymbolProfile(sym, ctrl.signal),
      fetchEastMoneyCnProfile(sym, ctrl.signal),
    ]);
    if (myGen !== symInfoGen || ctrl.signal.aborted) return;

    const partial = { ts: Date.now(), cnbc, tv, em, wiki: null };
    const prof = resolveSymbolProfile(sym, partial);
    renderSymbolInfoModal(sym, partial, true);

    const wiki = await fetchWikiSummary(sym, prof.officialName, ctrl.signal);
    if (myGen !== symInfoGen || ctrl.signal.aborted) return;

    const full = { ts: Date.now(), cnbc, tv, em, wiki };
    symInfoCache.set(sym.id, full);
    renderSymbolInfoModal(sym, full, false);
    if (symInfoAbortCtrl === ctrl) symInfoAbortCtrl = null;
  }

  function closeSymbolInfoModal() {
    if (!symInfoModal || symInfoModal.hidden) return;
    symInfoGen++;
    if (symInfoAbortCtrl) {
      try { symInfoAbortCtrl.abort(); } catch (_) {}
      symInfoAbortCtrl = null;
    }
    symInfoModal.hidden = true;
  }

  function syncSymbolInfoLangUi() {
    if (symInfoModal && !symInfoModal.hidden && symInfoCurSym) {
      const cached = symInfoCache.get(symInfoCurSym.id) || null;
      renderSymbolInfoModal(symInfoCurSym, cached, false);
    }
  }

  window.__mtgOpenSymbolInfo = openSymbolInfoModal;
  window.__mtgResolveSymbolProfile = resolveSymbolProfile;

  if (symInfoCloseBtn) symInfoCloseBtn.addEventListener("click", closeSymbolInfoModal);
  if (symInfoModal) {
    symInfoModal.addEventListener("click", (e) => {
      if (e.target === symInfoModal) closeSymbolInfoModal();
    });
  }
