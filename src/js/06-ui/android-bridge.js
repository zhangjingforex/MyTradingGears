
  // --- Optional Android WebView native bridge & TradingView-style mobile UI (no-op on desktop browsers) ---
  function getAndroidBridge() {
    try {
      return window.MyTradingGearsAndroid && typeof window.MyTradingGearsAndroid === "object"
        ? window.MyTradingGearsAndroid
        : null;
    } catch (_) {
      return null;
    }
  }

  function isAndroidApp() {
    return Boolean(getAndroidBridge());
  }

  const TV_AVATAR_PALETTE = [
    "#0284c7", "#089981", "#0f766e", "#d97706",
    "#2563eb", "#dc2626", "#334155", "#0369a1",
  ];
  const TV_AVATAR_OVERRIDES = {
    "BTC-USD": { txt: "BTC", bg: "#f59e0b" },
    "ETH-USD": { txt: "ETH", bg: "#0284c7" },
    "SOL-USD": { txt: "SOL", bg: "#0f766e" },
    "XRP-USD": { txt: "XRP", bg: "#334155" },
    "DOGE-USD": { txt: "DOGE", bg: "#d97706" },
    ".SPX": { txt: "500", bg: "#dc2626" },
    ".IXIC": { txt: "NDQ", bg: "#0284c7" },
    ".NDX": { txt: "100", bg: "#0284c7" },
    "QQQ": { txt: "100", bg: "#0284c7" },
    "SPY": { txt: "500", bg: "#dc2626" },
    ".DJI": { txt: "30", bg: "#1d4ed8" },
    ".VIX": { txt: "VIX", bg: "#d97706" },
    ".DXY": { txt: "$", bg: "#059669" },
    "@GC.1": { txt: "Au", bg: "#ca8a04" },
    "@SI.1": { txt: "Ag", bg: "#64748b" },
    "@CL.1": { txt: "OIL", bg: "#0f172a" },
    "@NG.1": { txt: "NG", bg: "#0284c7" },
  };

  function tvSymbolAvatar(sym) {
    if (!sym) return { txt: "?", bg: "#0284c7" };
    const ov = TV_AVATAR_OVERRIDES[sym.id] || TV_AVATAR_OVERRIDES[sym.label];
    if (ov) return ov;
    const raw = String(sym.label || sym.id || "?")
      .replace(/^xyz:/i, "")
      .replace(/\/USD$/i, "")
      .replace(/\.(HK|SS|SZ|IDX)$/i, "")
      .replace(/^[@.]/, "")
      .replace(/1!$/, "");
    let txt = raw.slice(0, 4).toUpperCase();
    if (/^TOTAL/i.test(raw)) txt = "CAP";
    let h = 0;
    for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) >>> 0;
    const bg = sym.kind === "crypto" || sym.kind === "index"
      ? TV_AVATAR_PALETTE[h % TV_AVATAR_PALETTE.length]
      : TV_AVATAR_PALETTE[(h + 2) % TV_AVATAR_PALETTE.length];
    return { txt: txt || "?", bg };
  }

  const tvNavEl = document.getElementById("tv-nav");
  const tvChartBarEl = document.getElementById("tv-chart-bar");
  const tvCbSymBtn = document.getElementById("tv-cb-sym");
  const tvCbAvEl = document.getElementById("tv-cb-av");
  const tvCbSymLbl = document.getElementById("tv-cb-sym-lbl");
  const tvCbTfBtn = document.getElementById("tv-cb-tf");
  const tvCbDrawBtn = document.getElementById("tv-cb-draw");
  const tvCbIndBtn = document.getElementById("tv-cb-ind");
  const tvCbUndoBtn = document.getElementById("tv-cb-undo");
  const tvCbMoreBtn = document.getElementById("tv-cb-more");
  const tvDrawBannerEl = document.getElementById("tv-draw-banner");
  const tvDrawBannerTxt = document.getElementById("tv-draw-banner-txt");
  const tvDrawBannerDone = document.getElementById("tv-draw-banner-done");
  const tvMenuViewEl = document.getElementById("tv-menu-view");
  const tvMenuTitleEl = document.getElementById("tv-menu-title");
  const tvMenuScrollEl = document.getElementById("tv-menu-scroll");
  const tvSheetBackdropEl = document.getElementById("tv-sheet-backdrop");
  const tvSheetTitleEl = document.getElementById("tv-sheet-title");
  const tvSheetCloseBtn = document.getElementById("tv-sheet-close");
  const tvSheetBodyEl = document.getElementById("tv-sheet-body");
  const tvNavNlBadge = document.getElementById("tv-nav-nl-badge");
  const tvNavThBadge = document.getElementById("tv-nav-th-badge");
  const tvNavMenuBadge = document.getElementById("tv-nav-menu-badge");
  const wlTvEditBtn = document.getElementById("wl-tv-edit-btn");
  const wlTvAddBtn = document.getElementById("wl-tv-add-btn");
  const symCloseBtn = document.getElementById("sym-close-btn");

  const TV_TOOL_NAMES = {
    select: "Cursor",
    trend: "Trendline",
    ray: "Ray",
    channel: "Channel",
    hline: "Horiz. Line",
    hray: "Horiz. Ray",
    vline: "Vert. Line",
    prange: "Price Range",
    ptarget: "Price Target",
    fwedge: "Falling Wedge",
    rwedge: "Rising Wedge",
    bflag: "Bull Flag",
    sflag: "Bear Flag",
    bpennant: "Bull Pennant",
    spennant: "Bear Pennant",
    atri: "Asc. Triangle",
    dtri: "Desc. Triangle",
    stri: "Sym. Triangle",
    text: "Text",
    note: "Note Marker",
    measure: "Measure",
  };

  const ANDROID_OVERVIEW_PREF_KEY = "tv.androidOverviewOnTap";
  let androidOverviewOnTap = (() => {
    try {
      const v = window.localStorage.getItem(ANDROID_OVERVIEW_PREF_KEY);
      return v === "0" || v === "false" ? false : true;
    } catch (_) { return true; }
  })();
  let androidChartFromOverview = false;

  function shouldOpenAndroidOverview() {
    return isAndroidApp() && Boolean(androidOverviewOnTap);
  }
  function setAndroidChartFromOverview(flag) {
    androidChartFromOverview = Boolean(flag);
  }

  var androidUiReady = false;
  let androidActiveTab = "wl"; // "wl" | "overview" | "chart" | "nl" | "th" | "menu"
  let tvActiveSheet = null; // null | "tf" | "draw" | "ind" | "more"
  let tvSheetOpenedAt = 0;

  function syncAndroidNavState(tab) {
    if (!androidUiReady || !isAndroidApp()) return;
    androidActiveTab = tab;
    document.body.classList.remove("tv-tab-wl", "tv-tab-overview", "tv-tab-chart", "tv-tab-nl", "tv-tab-th", "tv-tab-menu");
    document.body.classList.add(`tv-tab-${tab}`);
    const navHighlight = tab === "overview" ? "wl" : tab;
    if (tvNavEl) {
      tvNavEl.hidden = false;
      tvNavEl.querySelectorAll(".tv-nav-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.tvtab === navHighlight);
      });
    }
    if (tvChartBarEl) tvChartBarEl.hidden = tab !== "chart";
    if (tvMenuViewEl) tvMenuViewEl.hidden = tab !== "menu";
    const ovEl = document.getElementById("tv-ov-view");
    if (ovEl) ovEl.hidden = tab !== "overview";
    syncAndroidChartBar();
  }

  function setAndroidTab(tab) {
    if (!isAndroidApp() || IS_EMBED) return;
    if (typeof cancelActiveChartDrag === "function") cancelActiveChartDrag(false);
    closeTvSheet();
    closeAllPopovers();
    if (tab !== "wl" && typeof setWatchlistEditMode === "function") setWatchlistEditMode(false);
    if (tab !== "chart") androidChartFromOverview = false;
    if (tab === "wl" || tab === "nl" || tab === "th") {
      if (tvMenuViewEl) tvMenuViewEl.hidden = true;
      openSidePanel(tab, false, false);
      syncAndroidNavState(tab);
    } else if (tab === "overview") {
      if (tvMenuViewEl) tvMenuViewEl.hidden = true;
      if (sidePanel && !sidePanel.hidden) closeSidePanel(false);
      syncAndroidNavState("overview");
    } else if (tab === "menu") {
      if (sidePanel && !sidePanel.hidden) closeSidePanel(false);
      syncAndroidNavState("menu");
      renderTvMenuView();
    } else {
      if (tvMenuViewEl) tvMenuViewEl.hidden = true;
      if (sidePanel && !sidePanel.hidden) closeSidePanel(false);
      syncAndroidNavState("chart");
      resize();
    }
  }

  function syncAndroidChartBar() {
    if (!androidUiReady || !isAndroidApp()) return;
    if (activeSymbol) {
      const lbl = replayBlind ? t("HIDDEN") : activeSymbol.label;
      if (tvCbSymLbl) tvCbSymLbl.textContent = lbl;
      if (tvCbAvEl) {
        const av = replayBlind ? { txt: "?", bg: "#64748b" } : tvSymbolAvatar(activeSymbol);
        tvCbAvEl.textContent = av.txt;
        tvCbAvEl.style.background = av.bg;
      }
    }
    if (tvCbTfBtn) tvCbTfBtn.textContent = timeframe;
    const isDrawing = Boolean(activeTool && activeTool !== "select");
    if (tvCbDrawBtn) tvCbDrawBtn.classList.toggle("active", isDrawing);
    if (tvCbUndoBtn && undoBtn) tvCbUndoBtn.disabled = undoBtn.disabled;
    if (tvDrawBannerEl) {
      const showBanner = androidActiveTab === "chart" && isDrawing;
      tvDrawBannerEl.hidden = !showBanner;
      if (showBanner && tvDrawBannerTxt) {
        const nm = t(TV_TOOL_NAMES[activeTool] || activeTool);
        tvDrawBannerTxt.textContent = isZh() ? `点击图表放置：${nm}` : `Tap chart to place: ${nm}`;
      }
      if (tvDrawBannerDone) tvDrawBannerDone.textContent = t("Done");
    }
    if (tvActiveSheet && tvSheetBackdropEl && !tvSheetBackdropEl.hidden) {
      renderTvSheet(tvActiveSheet);
    }
    if (androidActiveTab === "menu" && tvMenuViewEl && !tvMenuViewEl.hidden) {
      renderTvMenuView();
    }
  }

  const ANDROID_UPD_AUTO_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
  let appUpdateState = {
    currentVersion: "",
    currentCode: 0,
    latestVersion: "",
    releaseName: "",
    notes: "",
    publishedAt: "",
    htmlUrl: "",
    apkName: "",
    apkUrl: "",
    apkSize: 0,
    sha256: "",
    updateAvailable: false,
    noReleases: false,
    checkedAtMs: 0,
    checking: false,
    downloading: false,
    dlPct: 0,
    dlBytes: 0,
    dlTotal: 0,
    error: "",
    statusMsg: "",
  };
  let _androidUpdReqSeq = 0;
  const _androidUpdWaiters = new Map();

  function hasAndroidAppUpdater() {
    const br = getAndroidBridge();
    return Boolean(
      br &&
      typeof br.getAppVersionInfo === "function" &&
      typeof br.checkAppUpdate === "function" &&
      typeof br.downloadAndInstallAppUpdate === "function"
    );
  }

  function fmtUpdateBytes(n) {
    const b = Number(n || 0);
    if (!Number.isFinite(b) || b <= 0) return "";
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(b / 1024))} KB`;
  }

  function syncAndroidUpdateBadge() {
    if (!tvNavMenuBadge) return;
    const avail = Boolean(hasAndroidAppUpdater() && appUpdateState.updateAvailable);
    tvNavMenuBadge.textContent = "!";
    tvNavMenuBadge.hidden = !avail;
    tvNavMenuBadge.classList.toggle("due", avail);
  }

  function refreshAndroidUpdateUi() {
    syncAndroidUpdateBadge();
    if (!androidUiReady || !isAndroidApp()) return;
    if (androidActiveTab === "menu") renderTvMenuView();
    if (tvSheetBackdropEl && !tvSheetBackdropEl.hidden && tvActiveSheet === "appupdate") {
      renderTvSheet("appupdate");
    }
  }

  window.__mtgOnAndroidUpdateResult = (reqId, jsonStr) => {
    const entry = _androidUpdWaiters.get(reqId);
    if (!entry) return;
    _androidUpdWaiters.delete(reqId);
    if (entry.timer) clearTimeout(entry.timer);
    let parsed = { ok: false, error: "bad_response" };
    try { parsed = JSON.parse(String(jsonStr || "{}")); } catch (_) {}
    entry.resolve(parsed);
  };

  window.__mtgOnAndroidUpdateProgress = (_reqId, downloaded, total, pct) => {
    appUpdateState.dlBytes = Number(downloaded || 0);
    appUpdateState.dlTotal = Number(total || 0);
    appUpdateState.dlPct = Number.isFinite(Number(pct)) ? Math.max(0, Math.min(100, Number(pct))) : 0;
    const fill = document.getElementById("tv-upd-fill");
    const txt = document.getElementById("tv-upd-prog-txt");
    if (fill && appUpdateState.dlPct >= 0) {
      fill.style.width = `${appUpdateState.dlPct}%`;
    }
    if (txt) {
      const dlStr = fmtUpdateBytes(appUpdateState.dlBytes);
      const totStr = fmtUpdateBytes(appUpdateState.dlTotal);
      txt.textContent = totStr
        ? `${t("Downloading\u2026")} ${appUpdateState.dlPct}% (${dlStr} / ${totStr})`
        : `${t("Downloading\u2026")} ${dlStr}`;
    }
  };

  function androidUpdateRequest(methodName, args = [], timeoutMs = 30000) {
    return new Promise((resolve) => {
      const br = getAndroidBridge();
      if (!br || typeof br[methodName] !== "function") {
        resolve({ ok: false, error: "bridge_unavailable" });
        return;
      }
      const reqId = `upd_${Date.now()}_${++_androidUpdReqSeq}`;
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            if (_androidUpdWaiters.delete(reqId)) resolve({ ok: false, error: "Request timed out" });
          }, timeoutMs)
        : null;
      _androidUpdWaiters.set(reqId, { resolve, timer });
      try {
        br[methodName](reqId, ...args);
      } catch (err) {
        if (_androidUpdWaiters.delete(reqId)) {
          if (timer) clearTimeout(timer);
          resolve({ ok: false, error: String((err && err.message) || "invoke_failed") });
        }
      }
    });
  }

  function applyAppUpdateCheckPayload(res) {
    if (!res || typeof res !== "object") return;
    if (res.currentVersion) appUpdateState.currentVersion = String(res.currentVersion);
    if (Number.isFinite(Number(res.currentCode))) appUpdateState.currentCode = Number(res.currentCode);
    if (res.ok) {
      appUpdateState.latestVersion = String(res.latestVersion || appUpdateState.currentVersion || "");
      appUpdateState.releaseName = String(res.releaseName || "");
      appUpdateState.notes = String(res.notes || "");
      appUpdateState.publishedAt = String(res.publishedAt || "");
      appUpdateState.htmlUrl = String(res.htmlUrl || "");
      appUpdateState.apkName = String(res.apkName || "");
      appUpdateState.apkUrl = String(res.apkUrl || "");
      appUpdateState.apkSize = Number(res.apkSize || 0);
      appUpdateState.sha256 = String(res.sha256 || "");
      appUpdateState.updateAvailable = Boolean(res.updateAvailable);
      appUpdateState.noReleases = Boolean(res.noReleases);
      appUpdateState.checkedAtMs = Number(res.checkedAtMs || Date.now());
      appUpdateState.error = "";
    }
  }

  async function checkAndroidAppUpdate(opts = null) {
    const silent = Boolean(opts && opts.silent);
    if (!hasAndroidAppUpdater() || appUpdateState.checking || appUpdateState.downloading) return null;
    appUpdateState.checking = true;
    appUpdateState.error = "";
    appUpdateState.statusMsg = "";
    refreshAndroidUpdateUi();
    try {
      const res = await androidUpdateRequest("checkAppUpdate", [], 25000);
      if (!res || !res.ok) {
        appUpdateState.error = (res && res.error) || "Could not check GitHub for updates";
        if (!silent) showToast(appUpdateState.error, "alert");
        return res;
      }
      applyAppUpdateCheckPayload(res);
      if (appUpdateState.updateAvailable) {
        const msg = isZh()
          ? `发现新版本 v${appUpdateState.latestVersion} — 请前往「菜单 → 应用更新」`
          : `New app update v${appUpdateState.latestVersion} available \u2014 open Menu \u2192 App Updates`;
        showToast(msg);
      } else if (!silent) {
        showToast(appUpdateState.noReleases
          ? (isZh() ? "GitHub 暂无已发布的 APK 版本" : "No published APK release on GitHub yet")
          : (isZh() ? `当前已是最新版本 (v${appUpdateState.currentVersion})` : `You're up to date (v${appUpdateState.currentVersion})`));
      }
      return res;
    } finally {
      appUpdateState.checking = false;
      refreshAndroidUpdateUi();
    }
  }

  async function startAndroidAppUpdateDownload() {
    if (!hasAndroidAppUpdater() || appUpdateState.downloading) return null;
    if (!appUpdateState.apkUrl) {
      appUpdateState.error = "No downloadable APK asset found in latest release";
      refreshAndroidUpdateUi();
      return null;
    }
    appUpdateState.downloading = true;
    appUpdateState.dlPct = 0;
    appUpdateState.dlBytes = 0;
    appUpdateState.dlTotal = appUpdateState.apkSize || 0;
    appUpdateState.error = "";
    appUpdateState.statusMsg = "";
    refreshAndroidUpdateUi();
    try {
      const res = await androidUpdateRequest(
        "downloadAndInstallAppUpdate",
        [appUpdateState.apkUrl, appUpdateState.sha256 || ""],
        180000
      );
      if (!res || !res.ok) {
        appUpdateState.error = (res && res.error) || "APK download or install failed";
        showToast(appUpdateState.error, "alert");
        return res;
      }
      if (res.needsPermission) {
        appUpdateState.statusMsg = isZh()
          ? "请在系统设置中允许「安装未知应用」，返回后将自动开始安装。"
          : "Allow 'Install unknown apps' for MyTradingGears — installation will start automatically when you return.";
        showToast(appUpdateState.statusMsg);
      } else if (res.launched) {
        appUpdateState.statusMsg = isZh()
          ? "已启动系统安装程序，请在弹窗中确认更新。"
          : "Android installer opened — confirm to update in place (your data is preserved).";
      }
      return res;
    } finally {
      appUpdateState.downloading = false;
      refreshAndroidUpdateUi();
    }
  }

  function initAndroidAppUpdateOnBoot() {
    if (!hasAndroidAppUpdater()) return;
    try {
      const br = getAndroidBridge();
      const info = JSON.parse(String(br.getAppVersionInfo() || "{}"));
      if (info && typeof info === "object") {
        appUpdateState.currentVersion = String(info.versionName || "1.0.0");
        appUpdateState.currentCode = Number(info.versionCode || 1);
        appUpdateState.checkedAtMs = Number(info.lastCheckedMs || 0);
        if (info.cached && typeof info.cached === "object") {
          applyAppUpdateCheckPayload({ ok: true, ...info.cached });
        }
      }
    } catch (_) {}
    syncAndroidUpdateBadge();
    const ageMs = Date.now() - (appUpdateState.checkedAtMs || 0);
    if (!appUpdateState.checkedAtMs || ageMs > ANDROID_UPD_AUTO_INTERVAL_MS) {
      setTimeout(() => {
        if (!document.hidden && !appUpdateState.checking && !appUpdateState.downloading) {
          checkAndroidAppUpdate({ silent: true });
        }
      }, 4000);
    }
  }

  window.__mtgAppUpdateState = () => ({ ...appUpdateState });

  function syncAndroidNavBadges(noteCnt = null, noteDueCnt = null) {
    if (!androidUiReady || !isAndroidApp()) return;
    if (tvNavNlBadge) {
      let c = noteCnt;
      let d = noteDueCnt;
      if (c === null || d === null) {
        c = 0; d = 0;
        const now = Date.now();
        const src = drawingsBySym && typeof drawingsBySym === "object" ? drawingsBySym : {};
        for (const list of Object.values(src)) {
          if (!Array.isArray(list)) continue;
          for (let i = 0; i < list.length; i++) {
            const dr = list[i];
            if (dr && dr.type === "note" && String(dr.text || "").trim()) {
              c++;
              const s = noteAlertSummary(dr, now);
              if (s.hasDue) d += s.dueList.length;
            }
          }
        }
      }
      tvNavNlBadge.textContent = String(d > 0 ? d : c);
      tvNavNlBadge.hidden = c === 0 && d === 0;
      tvNavNlBadge.classList.toggle("due", d > 0);
    }
    if (tvNavThBadge && thTabCntEl) {
      const tTxt = thTabCntEl.textContent || "";
      const tNum = parseInt(tTxt, 10) || 0;
      tvNavThBadge.textContent = String(tNum);
      tvNavThBadge.hidden = tNum === 0;
    }
  }

  function closeTvSheet() {
    tvActiveSheet = null;
    if (tvSheetBackdropEl) tvSheetBackdropEl.hidden = true;
  }

  function openTvSheet(kind) {
    if (!tvSheetBackdropEl || !tvSheetBodyEl) return;
    closeAllPopovers();
    tvActiveSheet = kind;
    tvSheetOpenedAt = performance.now();
    renderTvSheet(kind);
    tvSheetBackdropEl.hidden = false;
  }

  function makeSheetSection(labelText) {
    const wrap = document.createElement("div");
    if (labelText) {
      const lbl = document.createElement("div");
      lbl.className = "tv-sh-lbl";
      lbl.textContent = t(labelText);
      wrap.appendChild(lbl);
    }
    return wrap;
  }

  function makeSheetListRow(labelText, valText, isOn, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tv-sh-row";
    const sp = document.createElement("span");
    sp.textContent = t(labelText);
    btn.appendChild(sp);
    if (valText !== null && valText !== undefined) {
      const pill = document.createElement("span");
      pill.className = "tv-sh-pill" + (isOn ? " on" : "");
      pill.textContent = t(valText);
      btn.appendChild(pill);
    }
    btn.addEventListener("click", onClick);
    return btn;
  }

  function renderTvSheet(kind) {
    if (!tvSheetBodyEl || !tvSheetTitleEl) return;
    tvSheetBodyEl.textContent = "";

    if (kind === "tf") {
      tvSheetTitleEl.textContent = t("Timeframe");
      const canHr = hasHourlyData();
      const groups = [
        { lbl: "Hours", tfs: ["1H", "2H", "3H", "4H", "6H", "8H", "12H"], hr: true },
        { lbl: "Days", tfs: ["1D", "2D", "3D", "4D"], hr: false },
        { lbl: "Weeks", tfs: ["1W", "2W", "3W"], hr: false },
        { lbl: "Months / Year", tfs: ["1M", "2M", "3M", "4M", "6M", "1Y"], hr: false },
      ];
      for (const g of groups) {
        const sec = makeSheetSection(g.lbl);
        const grid = document.createElement("div");
        grid.className = "tv-sh-grid";
        for (const tf of g.tfs) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "tv-sh-btn mono" + (timeframe === tf ? " active" : "");
          b.textContent = tf;
          b.disabled = g.hr && !canHr;
          b.addEventListener("click", () => {
            setTimeframe(tf);
            closeTvSheet();
          });
          grid.appendChild(b);
        }
        sec.appendChild(grid);
        tvSheetBodyEl.appendChild(sec);
      }
      return;
    }

    if (kind === "draw") {
      tvSheetTitleEl.textContent = t("Drawing Tools");
      const tools = [
        "trend", "ray", "channel",
        "hline", "hray", "vline",
        "prange", "ptarget", "measure",
        "note", "text", "select",
      ];
      const sec1 = makeSheetSection("Tools");
      const grid = document.createElement("div");
      grid.className = "tv-sh-grid cols-3";
      for (const tid of tools) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tv-sh-btn" + (activeTool === tid ? " active" : "");
        b.textContent = t(TV_TOOL_NAMES[tid] || tid);
        b.addEventListener("click", () => {
          setActiveTool(tid);
          closeTvSheet();
        });
        grid.appendChild(b);
      }
      sec1.appendChild(grid);
      tvSheetBodyEl.appendChild(sec1);

      if (typeof PATTERN_ORDER !== "undefined" && Array.isArray(PATTERN_ORDER)) {
        const secPat = makeSheetSection("Chart Patterns");
        const patGrid = document.createElement("div");
        patGrid.className = "tv-sh-grid cols-3";
        for (const pid of PATTERN_ORDER) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "tv-sh-btn" + (activeTool === pid ? " active" : "");
          b.dataset.patSheetTool = pid;
          b.textContent = t(TV_TOOL_NAMES[pid] || pid);
          b.addEventListener("click", () => {
            setActiveTool(pid);
            closeTvSheet();
          });
          patGrid.appendChild(b);
        }
        secPat.appendChild(patGrid);
        tvSheetBodyEl.appendChild(secPat);
      }

      const sec2 = makeSheetSection("Drawing Controls");
      const g2 = document.createElement("div");
      g2.className = "tv-sh-grid cols-3";
      const addCtrl = (label, active, danger, dis, fn) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tv-sh-btn" + (active ? " active" : "") + (danger ? " danger" : "");
        b.textContent = t(label);
        b.disabled = Boolean(dis);
        b.addEventListener("click", () => { fn(); renderTvSheet("draw"); });
        g2.appendChild(b);
      };
      const magLbl = !magnetOn ? "Magnet: Off" : (magnetStrength === "strong" ? "Magnet: Strong" : "Magnet: Weak");
      addCtrl(magLbl, magnetOn, false, false, () => {
        if (!magnetOn) { magnetOn = true; magnetStrength = "strong"; }
        else if (magnetStrength === "strong") { magnetStrength = "weak"; }
        else { magnetOn = false; }
        saveDrawPrefs(); syncDrawPrefsUi();
      });
      addCtrl(drawLocked ? "Locked All" : "Lock All", drawLocked, false, false, () => {
        if (lockDrawBtn) lockDrawBtn.click();
      });
      addCtrl(drawHidden ? "Hidden" : "Hide All", drawHidden, false, false, () => {
        if (hideDrawBtn) hideDrawBtn.click();
      });
      addCtrl("Undo", false, false, undoBtn && undoBtn.disabled, () => { undoDrawing(); });
      addCtrl("Redo", false, false, redoBtn && redoBtn.disabled, () => { redoDrawing(); });
      addCtrl("Clear All", false, true, false, () => {
        closeTvSheet();
        if (clearDrawBtn) clearDrawBtn.click();
      });
      sec2.appendChild(g2);
      tvSheetBodyEl.appendChild(sec2);
      return;
    }

    if (kind === "ind") {
      tvSheetTitleEl.textContent = t("Indicators");
      const list = document.createElement("div");
      list.className = "tv-sh-list";
      const maOn = Boolean(showMa && getMaPeriods(timeframe));
      list.appendChild(makeSheetListRow("Moving Averages (MA)", maOn ? "ON" : "OFF", maOn, () => {
        toggleMa(); renderTvSheet("ind");
      }));
      list.appendChild(makeSheetListRow("Configure MA Periods\u2026", "\u203a", false, () => {
        closeTvSheet();
        if (maCfgBtn) maCfgBtn.click();
      }));
      list.appendChild(makeSheetListRow("MACD", showMacd ? "ON" : "OFF", showMacd, () => {
        toggleMacd(); renderTvSheet("ind");
      }));
      const extraDefs = [
        ["vol", "Volume"],
        ["rsi", "RSI (14)"],
        ["stoch", "Stochastic"],
        ["atr", "ATR"],
      ];
      for (const [key, lbl] of extraDefs) {
        const on = Boolean(ind[key]);
        list.appendChild(makeSheetListRow(lbl, on ? "ON" : "OFF", on, () => {
          ind[key] = !ind[key];
          lsMergeObj("tv.ind", { [key]: ind[key] }, DEFAULT_IND);
          if (key === "vol") {
            if (!ind[key] && maximizedPane === "vol") maximizedPane = null;
            else if (ind[key] && paneMinimized.vol) {
              paneMinimized.vol = false;
              savePaneMinimized({ vol: false });
            }
          }
          recomputeExtraIndicators();
          syncFxUi();
          scheduleDraw(true);
          renderTvSheet("ind");
        }));
      }
      const anomOn = Boolean(anomalyFixEnabled);
      list.appendChild(makeSheetListRow("Anomaly Fix", anomOn ? "ON" : "OFF", anomOn, () => {
        if (typeof toggleAllAnomalyFixes === "function") toggleAllAnomalyFixes();
        renderTvSheet("ind");
      }));
      list.appendChild(makeSheetListRow("Projected Candles", projEnabled ? "ON" : "OFF", projEnabled, () => {
        toggleProjection(); renderTvSheet("ind");
      }));
      list.appendChild(makeSheetListRow("Configure Projected Candles\u2026", "\u203a", false, () => {
        closeTvSheet();
        if (projCfgBtn) projCfgBtn.click();
      }));
      list.appendChild(makeSheetListRow("Compare / Overlay Symbol\u2026", compareList.length ? `${compareList.length}` : "\u203a", compareList.length > 0, () => {
        closeTvSheet();
        if (cmpBtn) cmpBtn.click();
      }));
      tvSheetBodyEl.appendChild(list);
      return;
    }

    if (kind === "syncfile") {
      tvSheetTitleEl.textContent = t("Auto-Sync File (Drive / Syncthing)");
      const desc = document.createElement("div");
      desc.className = "tv-sync-desc";
      desc.textContent = isZh()
        ? "关联 Google Drive 或 Syncthing 文件夹中的 user_state.json，自动在桌面端和手机端之间同步自选列表、画线、笔记、预警、交易记录和设置（不同步历史行情数据）。"
        : "Link a user_state.json inside your Google Drive or Syncthing folder to auto-sync watchlists, drawings, notes, alerts, trades & settings with Desktop (market candle data is not synced).";
      tvSheetBodyEl.appendChild(desc);

      const linked = linkedFileStatus === "ok" || linkedFileStatus === "prompt" || linkedFileStatus === "err";
      if (linked && linkedFileName) {
        const meta = document.createElement("div");
        meta.className = "tv-sync-meta";
        const nameEl = document.createElement("div");
        nameEl.className = "mono";
        nameEl.textContent = linkedFileName;
        const subEl = document.createElement("div");
        subEl.className = "tv-sync-meta-sub";
        const timeStr = linkedFileLastSyncMs
          ? new Date(linkedFileLastSyncMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
          : "";
        if (linkedFileStatus === "ok") {
          subEl.textContent = (linkedFileReadOnly ? t("Read-only") : t("Synced")) + (timeStr ? ` \u00b7 ${timeStr}` : "");
        } else if (linkedFileStatus === "prompt") {
          subEl.textContent = isZh() ? "需要重新授权文件权限" : "File permission needed \u2014 re-link file";
        } else {
          subEl.textContent = isZh() ? "暂时无法访问同步文件，请重试" : "Sync paused \u2014 tap Sync Now or re-link file";
        }
        meta.append(nameEl, subEl);
        tvSheetBodyEl.appendChild(meta);
      }

      const list = document.createElement("div");
      list.className = "tv-sh-list";
      if (linked) {
        list.appendChild(makeSheetListRow("Sync Now", "\u21bb", linkedFileStatus === "ok", async () => {
          if (typeof syncLinkedFileNow === "function") await syncLinkedFileNow();
          renderTvSheet("syncfile");
        }));
        list.appendChild(makeSheetListRow("Change File\u2026", "\u203a", false, async () => {
          if (typeof linkExistingStateFile === "function") await linkExistingStateFile();
          renderTvSheet("syncfile");
        }));
        list.appendChild(makeSheetListRow("Unlink Synced File", "\u00d7", false, async () => {
          if (typeof unlinkStateFile === "function") await unlinkStateFile();
          renderTvSheet("syncfile");
        }));
      } else {
        list.appendChild(makeSheetListRow("Link Existing File\u2026", "\u203a", true, async () => {
          if (typeof linkExistingStateFile === "function") await linkExistingStateFile();
          renderTvSheet("syncfile");
        }));
        list.appendChild(makeSheetListRow("Create New Synced File\u2026", "+", false, async () => {
          if (typeof linkNewStateFile === "function") await linkNewStateFile();
          renderTvSheet("syncfile");
        }));
      }
      tvSheetBodyEl.appendChild(list);
      return;
    }

    if (kind === "lansync") {
      tvSheetTitleEl.textContent = t("LAN / Desktop Sync");
      const desc = document.createElement("div");
      desc.className = "tv-sync-desc";
      desc.textContent = isZh()
        ? "通过同一 Wi-Fi、Tailscale 或 USB 直连桌面端，自动双向同步自选列表、画线、笔记、预警、交易记录和设置（不同步历史行情数据）。"
        : "Auto-sync watchlists, drawings, notes, alerts, trades & settings directly with your Desktop app over Wi-Fi, Tailscale, or USB (market candle data is not synced).";
      tvSheetBodyEl.appendChild(desc);

      if (lanSyncEnabled && lanSyncUrl) {
        const meta = document.createElement("div");
        meta.className = "tv-sync-meta";
        const uEl = document.createElement("div");
        uEl.className = "mono";
        uEl.textContent = lanSyncUrl;
        const subEl = document.createElement("div");
        subEl.className = "tv-sync-meta-sub";
        const tStr = lanSyncLastSyncMs
          ? new Date(lanSyncLastSyncMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
          : "";
        if (lanSyncStatus === "ok") subEl.textContent = t("Synced") + (tStr ? ` \u00b7 ${tStr}` : "");
        else if (lanSyncStatus === "auth_err") subEl.textContent = t("Token Error") + (lanSyncLastError ? ` \u00b7 ${lanSyncLastError}` : "");
        else if (lanSyncStatus === "offline") subEl.textContent = t("Offline") + (tStr ? ` \u00b7 last ${tStr}` : "");
        else subEl.textContent = lanSyncLastError || t("Offline");
        meta.append(uEl, subEl);
        tvSheetBodyEl.appendChild(meta);
      }

      const form = document.createElement("div");
      form.className = "tv-lan-form";

      const mkField = (lblTxt, id, type, placeholder, initVal, withEye = false) => {
        const wrap = document.createElement("div");
        wrap.className = "tv-lan-field";
        const lbl = document.createElement("label");
        lbl.className = "tv-lan-lbl";
        lbl.setAttribute("for", id);
        lbl.textContent = lblTxt;
        const inRow = document.createElement("div");
        inRow.className = "tv-lan-in-row";
        const inp = document.createElement("input");
        inp.id = id;
        inp.type = type;
        inp.className = "tv-lan-in mono";
        inp.placeholder = placeholder;
        inp.autocomplete = "off";
        inp.spellcheck = false;
        inp.value = initVal || "";
        inRow.appendChild(inp);
        if (withEye) {
          const eye = document.createElement("button");
          eye.type = "button";
          eye.className = "tv-lan-eye";
          eye.textContent = t("Show");
          eye.addEventListener("click", () => {
            const nextText = inp.type === "password";
            inp.type = nextText ? "text" : "password";
            eye.textContent = t(nextText ? "Hide" : "Show");
          });
          inRow.appendChild(eye);
        }
        wrap.append(lbl, inRow);
        form.appendChild(wrap);
        return inp;
      };

      const pairIn = mkField(
        isZh() ? "粘贴桌面端配对码 (可选，一键填入)" : "Paste Pairing Code (optional 1-step setup)",
        "tv-lan-pair-in",
        "text",
        "mtg-sync://pair?url=...&token=...",
        ""
      );
      const urlIn = mkField(
        isZh() ? "桌面端同步地址 (URL)" : "Desktop Sync URL",
        "tv-lan-url-in",
        "url",
        "http://192.168.1.x:8766",
        lanSyncUrl || ""
      );
      const tokIn = mkField(
        isZh() ? "配对密钥 (Token)" : "Pairing Token",
        "tv-lan-tok-in",
        "password",
        "Paste token from Desktop",
        lanSyncToken || "",
        true
      );
      const errEl = document.createElement("div");
      errEl.className = "tv-lan-err";
      errEl.id = "tv-lan-err";
      errEl.hidden = true;
      form.appendChild(errEl);

      pairIn.addEventListener("input", () => {
        const parsed = typeof parseLanPairCode === "function" ? parseLanPairCode(pairIn.value) : null;
        if (parsed) {
          if (parsed.url) urlIn.value = parsed.url;
          if (parsed.token) tokIn.value = parsed.token;
          errEl.hidden = true;
        }
      });

      tvSheetBodyEl.appendChild(form);

      const list = document.createElement("div");
      list.className = "tv-sh-list";
      list.appendChild(makeSheetListRow(lanSyncEnabled ? "Update & Sync" : "Connect & Sync", "\u2713", true, async () => {
        errEl.hidden = true;
        const parsed = typeof parseLanPairCode === "function" ? parseLanPairCode(pairIn.value) : null;
        const useUrl = (parsed && parsed.url) || urlIn.value.trim();
        const useTok = (parsed && parsed.token) || tokIn.value.trim();
        const res = typeof connectAndroidLanSync === "function"
          ? await connectAndroidLanSync(useUrl, useTok)
          : { ok: false, error: "Unavailable" };
        if (!res || !res.ok) {
          errEl.textContent = (res && res.error) || "Connection failed";
          errEl.hidden = false;
        } else {
          renderTvSheet("lansync");
        }
      }));
      if (lanSyncEnabled) {
        list.appendChild(makeSheetListRow("Sync Now", "\u21bb", lanSyncStatus === "ok", async () => {
          errEl.hidden = true;
          const res = typeof syncLanBidirectional === "function"
            ? await syncLanBidirectional({ reason: "manual", silent: false })
            : { ok: false };
          if (!res || !res.ok) {
            errEl.textContent = lanSyncLastError || "Sync failed";
            errEl.hidden = false;
          } else {
            renderTvSheet("lansync");
          }
        }));
        list.appendChild(makeSheetListRow("Disconnect", "\u00d7", false, () => {
          if (typeof disconnectAndroidLanSync === "function") disconnectAndroidLanSync();
          renderTvSheet("lansync");
        }));
      }
      tvSheetBodyEl.appendChild(list);
      return;
    }

    if (kind === "ghsync") {
      tvSheetTitleEl.textContent = t("GitHub Sync");
      const desc = document.createElement("div");
      desc.className = "tv-sync-desc";
      desc.textContent = isZh()
        ? "输入您的 GitHub 仓库名称与个人访问令牌 (PAT)，在桌面端与手机端之间自动双向同步 user_state.json（自选列表、画线、笔记、预警、交易记录和设置；不同步历史行情数据）。"
        : "Enter your GitHub repository name and Personal Access Token (PAT) to auto-sync user_state.json (watchlists, drawings, notes, alerts, trades & settings) across Desktop and Android (market candle data is not synced).";
      tvSheetBodyEl.appendChild(desc);

      if (typeof pendingGhConnectChoice !== "undefined" && pendingGhConnectChoice) {
        const p = pendingGhConnectChoice;
        const cBox = document.createElement("div");
        cBox.className = "tv-gh-choice";
        cBox.id = "tv-gh-choice";
        const cTitle = document.createElement("div");
        cTitle.className = "tv-gh-choice-title";
        cTitle.textContent = `${t("Existing data found on GitHub")} (${p.repo})`;
        const cDesc = document.createElement("div");
        cDesc.className = "tv-gh-choice-desc";
        const rSum = typeof formatGhStateSummary === "function" ? formatGhStateSummary(p.remoteSummary) : "";
        const lSum = typeof formatGhStateSummary === "function" ? formatGhStateSummary(p.localSummary) : "";
        cDesc.textContent = (isZh()
          ? `GitHub 仓库已有数据（${rSum || "user_state.json"}），本机也有自定义修改（${lSum || "本地设置"}）。请选择首次同步方式：`
          : `GitHub already has saved data (${rSum || "user_state.json"}) and this device also has local customizations (${lSum || "local settings"}). Choose how to start syncing:`);
        const cErr = document.createElement("div");
        cErr.className = "tv-lan-err";
        cErr.id = "tv-gh-choice-err";
        cErr.hidden = true;
        cBox.append(cTitle, cDesc, cErr);
        tvSheetBodyEl.appendChild(cBox);

        const cList = document.createElement("div");
        cList.className = "tv-sh-list";
        const runChoice = async (mode) => {
          cErr.hidden = true;
          const res = typeof resolvePendingGhConnect === "function"
            ? await resolvePendingGhConnect(mode)
            : { ok: false, error: "Unavailable" };
          if (!res || !res.ok) {
            cErr.textContent = (res && res.error) || "Sync failed";
            cErr.hidden = false;
          } else {
            renderTvSheet("ghsync");
          }
        };
        cList.appendChild(makeSheetListRow("Use GitHub State (Recommended)", "\u2193", true, () => runChoice("pull")));
        cList.appendChild(makeSheetListRow("Merge Both (Keep GitHub Order)", "\u21c4", false, () => runChoice("merge")));
        cList.appendChild(makeSheetListRow("Overwrite GitHub with Local", "\u2191", false, () => runChoice("push")));
        cList.appendChild(makeSheetListRow("Cancel", "\u00d7", false, () => {
          if (typeof cancelPendingGhConnect === "function") cancelPendingGhConnect();
          renderTvSheet("ghsync");
        }));
        tvSheetBodyEl.appendChild(cList);
        return;
      }

      if (ghSyncEnabled && ghSyncRepo) {
        const meta = document.createElement("div");
        meta.className = "tv-sync-meta";
        const uEl = document.createElement("div");
        uEl.className = "mono";
        uEl.textContent = `${ghSyncRepo} \u00b7 ${ghSyncPath || "user_state.json"}`;
        const subEl = document.createElement("div");
        subEl.className = "tv-sync-meta-sub";
        const tStr = ghSyncLastSyncMs
          ? new Date(ghSyncLastSyncMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
          : "";
        if (ghSyncStatus === "ok") subEl.textContent = t("Synced") + (tStr ? ` \u00b7 ${tStr}` : "");
        else if (ghSyncStatus === "auth_err") subEl.textContent = t("Token Error") + (ghSyncLastError ? ` \u00b7 ${ghSyncLastError}` : "");
        else if (ghSyncStatus === "offline") subEl.textContent = t("Offline") + (tStr ? ` \u00b7 last ${tStr}` : "");
        else subEl.textContent = ghSyncLastError || t("GitHub Sync error");
        meta.append(uEl, subEl);
        tvSheetBodyEl.appendChild(meta);
      }

      const form = document.createElement("div");
      form.className = "tv-lan-form";

      const mkField = (lblTxt, id, type, placeholder, initVal, withEye = false) => {
        const wrap = document.createElement("div");
        wrap.className = "tv-lan-field";
        const lbl = document.createElement("label");
        lbl.className = "tv-lan-lbl";
        lbl.setAttribute("for", id);
        lbl.textContent = lblTxt;
        const inRow = document.createElement("div");
        inRow.className = "tv-lan-in-row";
        const inp = document.createElement("input");
        inp.id = id;
        inp.type = type;
        inp.className = "tv-lan-in mono";
        inp.placeholder = placeholder;
        inp.autocomplete = "off";
        inp.spellcheck = false;
        inp.value = initVal || "";
        inRow.appendChild(inp);
        if (withEye) {
          const eye = document.createElement("button");
          eye.type = "button";
          eye.className = "tv-lan-eye";
          eye.textContent = t("Show");
          eye.addEventListener("click", () => {
            const nextText = inp.type === "password";
            inp.type = nextText ? "text" : "password";
            eye.textContent = t(nextText ? "Hide" : "Show");
          });
          inRow.appendChild(eye);
        }
        wrap.append(lbl, inRow);
        form.appendChild(wrap);
        return inp;
      };

      const pairIn = mkField(
        isZh() ? "粘贴桌面端配对码 (可选，一键填入)" : "Paste Pairing Code (optional 1-step setup)",
        "tv-gh-pair-in",
        "text",
        "mtg-gh://pair?token=...&repo=...",
        ""
      );
      const repoIn = mkField(
        isZh() ? "GitHub 仓库名称 (owner/repo 或 repo-name)" : "Repository Name (owner/repo or repo-name)",
        "tv-gh-repo-in",
        "text",
        "username/mytradinggears-sync",
        ghSyncRepo || ""
      );
      const tokPlaceholder = ghSyncEnabled && ghSyncTokenMask
        ? `Saved (${ghSyncTokenMask}) \u2014 paste to replace`
        : "ghp_... or github_pat_...";
      const tokIn = mkField(
        isZh() ? "个人访问令牌 PAT (需 Contents 读写权限)" : "Personal Access Token / PAT (Contents read & write)",
        "tv-gh-tok-in",
        "password",
        tokPlaceholder,
        "",
        true
      );
      const errEl = document.createElement("div");
      errEl.className = "tv-lan-err";
      errEl.id = "tv-gh-err";
      errEl.hidden = true;
      form.appendChild(errEl);

      pairIn.addEventListener("input", () => {
        const parsed = typeof parseGhPairCode === "function" ? parseGhPairCode(pairIn.value) : null;
        if (parsed) {
          if (parsed.repo) repoIn.value = parsed.repo;
          if (parsed.token) tokIn.value = parsed.token;
          errEl.hidden = true;
        }
      });

      tvSheetBodyEl.appendChild(form);

      const list = document.createElement("div");
      list.className = "tv-sh-list";
      list.appendChild(makeSheetListRow(ghSyncEnabled ? "Update & Sync" : "Connect & Sync", "\u2713", true, async () => {
        errEl.hidden = true;
        const parsed = typeof parseGhPairCode === "function" ? parseGhPairCode(pairIn.value) : null;
        const useRepo = (parsed && parsed.repo) || repoIn.value.trim();
        const useTok = (parsed && parsed.token) || tokIn.value.trim();
        if (!useRepo) {
          errEl.textContent = isZh() ? "请输入 GitHub 仓库名称 (如 owner/repo)" : "Enter a GitHub repository name (e.g. owner/repo)";
          errEl.hidden = false;
          return;
        }
        if (!useTok) {
          errEl.textContent = isZh() ? "请输入 GitHub 个人访问令牌 (PAT) 或粘贴配对码" : "Enter a GitHub PAT or paste a pairing code";
          errEl.hidden = false;
          return;
        }
        const res = typeof connectGhSync === "function"
          ? await connectGhSync(useTok, useRepo, { interactive: true })
          : { ok: false, error: "Unavailable" };
        if (!res || !res.ok) {
          errEl.textContent = (res && res.error) || "Connection failed";
          errEl.hidden = false;
        } else {
          renderTvSheet("ghsync");
        }
      }));
      if (ghSyncEnabled) {
        list.appendChild(makeSheetListRow("Sync Now", "\u21bb", ghSyncStatus === "ok", async () => {
          errEl.hidden = true;
          const res = typeof syncGhBidirectional === "function"
            ? await syncGhBidirectional({ reason: "manual", silent: false })
            : { ok: false };
          if (!res || !res.ok) {
            errEl.textContent = ghSyncLastError || "Sync failed";
            errEl.hidden = false;
          } else {
            renderTvSheet("ghsync");
          }
        }));
        list.appendChild(makeSheetListRow("Copy Pairing Code", "\u2398", false, () => {
          if (typeof copyGhPairCode === "function") copyGhPairCode();
        }));
        list.appendChild(makeSheetListRow("Disconnect", "\u00d7", false, async () => {
          if (typeof disconnectGhSync === "function") await disconnectGhSync();
          renderTvSheet("ghsync");
        }));
      }
      tvSheetBodyEl.appendChild(list);
      return;
    }

    if (kind === "appupdate") {
      tvSheetTitleEl.textContent = t("App Updates");
      const meta = document.createElement("div");
      meta.className = "tv-sync-meta";
      const curRow = document.createElement("div");
      curRow.className = "mono";
      const curVerTxt = appUpdateState.currentVersion ? `v${appUpdateState.currentVersion}` : "v1.0.0";
      const buildTxt = appUpdateState.currentCode ? ` (build ${appUpdateState.currentCode})` : "";
      curRow.textContent = (isZh() ? "当前版本：" : "Installed: ") + curVerTxt + buildTxt;
      const latRow = document.createElement("div");
      latRow.className = "tv-sync-meta-sub";
      if (appUpdateState.checking) {
        latRow.textContent = t("Checking\u2026");
      } else if (appUpdateState.updateAvailable && appUpdateState.latestVersion) {
        const sz = fmtUpdateBytes(appUpdateState.apkSize);
        const dt = appUpdateState.publishedAt ? appUpdateState.publishedAt.slice(0, 10) : "";
        const extra = [sz, dt].filter(Boolean).join(" \u00b7 ");
        latRow.textContent = (isZh() ? `GitHub 最新版本：v${appUpdateState.latestVersion}` : `Latest on GitHub: v${appUpdateState.latestVersion}`) + (extra ? ` (${extra})` : "");
      } else if (appUpdateState.checkedAtMs > 0) {
        const tm = new Date(appUpdateState.checkedAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        latRow.textContent = appUpdateState.noReleases
          ? (isZh() ? `GitHub 暂无已发布版本 · ${tm}` : `No GitHub release published yet \u00b7 ${tm}`)
          : `${t("Up to date")} \u00b7 ${tm}`;
      } else {
        latRow.textContent = isZh() ? "点击下方检查 GitHub 是否有新版本 APK" : "Tap Check for Update to query GitHub Releases";
      }
      meta.append(curRow, latRow);
      tvSheetBodyEl.appendChild(meta);

      if (appUpdateState.notes && (appUpdateState.updateAvailable || appUpdateState.latestVersion)) {
        const secLbl = document.createElement("div");
        secLbl.className = "tv-sh-lbl";
        secLbl.textContent = t("What's New");
        const notesBox = document.createElement("div");
        notesBox.className = "tv-upd-notes";
        notesBox.textContent = appUpdateState.notes;
        tvSheetBodyEl.append(secLbl, notesBox);
      }

      if (appUpdateState.downloading) {
        const progWrap = document.createElement("div");
        progWrap.className = "tv-upd-prog";
        const bar = document.createElement("div");
        bar.className = "tv-upd-bar";
        const fill = document.createElement("div");
        fill.className = "tv-upd-fill";
        fill.id = "tv-upd-fill";
        fill.style.width = `${appUpdateState.dlPct}%`;
        bar.appendChild(fill);
        const pTxt = document.createElement("div");
        pTxt.className = "tv-upd-prog-txt mono";
        pTxt.id = "tv-upd-prog-txt";
        const dlStr = fmtUpdateBytes(appUpdateState.dlBytes);
        const totStr = fmtUpdateBytes(appUpdateState.dlTotal);
        pTxt.textContent = totStr
          ? `${t("Downloading\u2026")} ${appUpdateState.dlPct}% (${dlStr || "0 KB"} / ${totStr})`
          : t("Downloading\u2026");
        progWrap.append(bar, pTxt);
        tvSheetBodyEl.appendChild(progWrap);
      }

      if (appUpdateState.error) {
        const errEl = document.createElement("div");
        errEl.className = "tv-lan-err";
        errEl.textContent = appUpdateState.error;
        tvSheetBodyEl.appendChild(errEl);
      } else if (appUpdateState.statusMsg) {
        const msgEl = document.createElement("div");
        msgEl.className = "tv-sync-desc";
        msgEl.textContent = appUpdateState.statusMsg;
        tvSheetBodyEl.appendChild(msgEl);
      }

      const list = document.createElement("div");
      list.className = "tv-sh-list";
      if (appUpdateState.updateAvailable && appUpdateState.apkUrl) {
        const dlLabel = appUpdateState.downloading
          ? t("Downloading\u2026")
          : (isZh() ? `下载并安装 v${appUpdateState.latestVersion}` : `Download & Install v${appUpdateState.latestVersion}`);
        const dlRow = makeSheetListRow(dlLabel, appUpdateState.downloading ? `${appUpdateState.dlPct}%` : "\u2193", true, () => {
          if (!appUpdateState.downloading) startAndroidAppUpdateDownload();
        });
        if (appUpdateState.downloading) dlRow.disabled = true;
        list.appendChild(dlRow);
      }
      const chkRow = makeSheetListRow(
        appUpdateState.checking ? "Checking\u2026" : "Check for Update",
        "\u21bb",
        !appUpdateState.updateAvailable && !appUpdateState.checking,
        () => {
          if (!appUpdateState.checking && !appUpdateState.downloading) {
            checkAndroidAppUpdate({ silent: false });
          }
        }
      );
      if (appUpdateState.checking || appUpdateState.downloading) chkRow.disabled = true;
      list.appendChild(chkRow);
      if (appUpdateState.htmlUrl) {
        list.appendChild(makeSheetListRow("View Release on GitHub", "\u2197", false, () => {
          const br = getAndroidBridge();
          if (br && typeof br.openExternalUrl === "function") br.openExternalUrl(appUpdateState.htmlUrl);
          else window.open(appUpdateState.htmlUrl, "_blank", "noopener,noreferrer");
        }));
      }
      tvSheetBodyEl.appendChild(list);
      return;
    }

    if (kind === "more") {
      tvSheetTitleEl.textContent = t("Chart Actions");
      const secStyle = makeSheetSection("Chart Type");
      const gStyle = document.createElement("div");
      gStyle.className = "tv-sh-grid cols-2";
      const ctypes = [
        ["hollow", "Hollow Candles"],
        ["line", "Line"],
      ];
      for (const [cid, clbl] of ctypes) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tv-sh-btn" + (chartType === cid ? " active" : "");
        b.dataset.ctype = cid;
        b.textContent = t(clbl);
        b.addEventListener("click", () => {
          if (typeof setChartType === "function") setChartType(cid);
          closeTvSheet();
        });
        gStyle.appendChild(b);
      }
      secStyle.appendChild(gStyle);
      tvSheetBodyEl.appendChild(secStyle);

      const secScale = makeSheetSection("Price Scale");
      const gScale = document.createElement("div");
      gScale.className = "tv-sh-grid";
      for (const [sc, slbl] of [["log", "Log"], ["linear", "Lin"], ["pct", "%"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "tv-sh-btn mono" + (scaleMode === sc ? " active" : "");
        b.textContent = slbl;
        b.addEventListener("click", () => {
          const btn = document.querySelector(`[data-scale="${sc}"]`);
          if (btn) btn.click();
          renderTvSheet("more");
        });
        gScale.appendChild(b);
      }
      const autoB = document.createElement("button");
      autoB.type = "button";
      autoB.className = "tv-sh-btn mono" + (autoScale ? " active" : "");
      autoB.textContent = t("Auto");
      autoB.addEventListener("click", () => {
        if (autoBtn) autoBtn.click();
        renderTvSheet("more");
      });
      gScale.appendChild(autoB);
      secScale.appendChild(gScale);
      tvSheetBodyEl.appendChild(secScale);

      const list = document.createElement("div");
      list.className = "tv-sh-list";
      const inWl = Boolean(activeSymbol && watchlist.includes(activeSymbol.id));
      list.appendChild(makeSheetListRow(inWl ? "Remove from Watchlist" : "Add to Watchlist", inWl ? "\u2713" : "+", inWl, () => {
        if (activeSymbol) toggleSymbolInWatchlist(activeSymbol.id);
        renderTvSheet("more");
      }));
      list.appendChild(makeSheetListRow("Add Note Marker", "\u203a", false, () => {
        closeTvSheet();
        setActiveTool("note");
      }));
      list.appendChild(makeSheetListRow("Bar Replay", replayActive ? "ON" : "\u203a", replayActive, () => {
        closeTvSheet();
        if (replayBtn) replayBtn.click();
      }));
      list.appendChild(makeSheetListRow("Signal Screener", "\u203a", false, () => {
        closeTvSheet();
        if (typeof openScanModal === "function") openScanModal(false);
      }));
      list.appendChild(makeSheetListRow("Market Data Sync", "\u203a", false, () => {
        closeTvSheet();
        if (typeof openSyncModal === "function") openSyncModal();
      }));
      list.appendChild(makeSheetListRow("Correlation Chart", "\u203a", false, () => {
        closeTvSheet();
        if (typeof openCorrModal === "function") openCorrModal();
      }));
      list.appendChild(makeSheetListRow("Volatility Chart", "\u203a", false, () => {
        closeTvSheet();
        if (typeof openVolModal === "function") openVolModal();
      }));
      list.appendChild(makeSheetListRow("Save Snapshot (PNG)", "\u203a", false, () => {
        closeTvSheet();
        if (snapBtn) snapBtn.click();
      }));
      tvSheetBodyEl.appendChild(list);
    }
  }

  function renderTvMenuView() {
    if (!tvMenuScrollEl) return;
    if (tvMenuTitleEl) tvMenuTitleEl.textContent = t("Menu");
    tvMenuScrollEl.textContent = "";

    const addSection = (title, rows) => {
      const sec = document.createElement("div");
      sec.className = "tv-menu-sec";
      const hdr = document.createElement("div");
      hdr.className = "tv-menu-sec-hdr";
      hdr.textContent = t(title);
      sec.appendChild(hdr);
      for (const r of rows) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tv-menu-row";
        const lbl = document.createElement("span");
        lbl.textContent = t(r.label);
        btn.appendChild(lbl);
        if (r.val !== undefined) {
          const val = document.createElement("span");
          val.className = "tv-menu-val" + (r.on ? " on" : "");
          val.textContent = t(r.val);
          btn.appendChild(val);
        }
        btn.addEventListener("click", r.onClick);
        sec.appendChild(btn);
      }
      tvMenuScrollEl.appendChild(sec);
    };

    addSection("Analysis & Tools", [
      { label: "Signal Screener", val: "\u203a", onClick: () => { setAndroidTab("chart"); if (typeof openScanModal === "function") openScanModal(false); } },
      { label: "Correlation Chart", val: "\u203a", onClick: () => { setAndroidTab("chart"); if (typeof openCorrModal === "function") openCorrModal(); } },
      { label: "Volatility Chart", val: "\u203a", onClick: () => { setAndroidTab("chart"); if (typeof openVolModal === "function") openVolModal(); } },
      { label: "Bar Replay & Paper Trading", val: replayActive ? "ON" : "\u203a", on: replayActive, onClick: () => { setAndroidTab("chart"); if (replayBtn) replayBtn.click(); } },
      { label: "Projected Candles", val: projEnabled ? "ON" : "OFF", on: projEnabled, onClick: () => { setAndroidTab("chart"); toggleProjection(); } },
      { label: "Compare / Overlay Symbol", val: compareList.length ? `${compareList.length}` : "\u203a", on: compareList.length > 0, onClick: () => { setAndroidTab("chart"); if (cmpBtn) cmpBtn.click(); } },
    ]);

    addSection("Chart Display", [
      { label: "Indicators", val: "\u203a", onClick: () => { setAndroidTab("chart"); openTvSheet("ind"); } },
      { label: "Chart Type & Scale", val: `${t(chartType === "line" ? "Line" : "Hollow Candles")} · ${scaleMode.toUpperCase()}`, onClick: () => { setAndroidTab("chart"); openTvSheet("more"); } },
      { label: "Anomaly Fix", val: anomalyFixEnabled ? "ON" : "OFF", on: anomalyFixEnabled, onClick: () => { if (typeof toggleAllAnomalyFixes === "function") toggleAllAnomalyFixes(); renderTvMenuView(); } },
      { label: "Save Snapshot (PNG)", val: "\u203a", onClick: () => { setAndroidTab("chart"); if (snapBtn) snapBtn.click(); } },
    ]);

    const ghVal = ghSyncEnabled
      ? (ghSyncStatus === "ok" ? "Synced \u2713" : ghSyncStatus === "auth_err" ? "Token Error" : ghSyncStatus === "offline" ? "Offline" : "Error")
      : "Off";
    const lanVal = lanSyncEnabled
      ? (lanSyncStatus === "ok" ? "Synced \u2713" : lanSyncStatus === "auth_err" ? "Token Error" : "Offline")
      : "Off";
    const syncVal = linkedFileStatus === "ok" && linkedFileName
      ? `${linkedFileName}${linkedFileReadOnly ? " (RO)" : " \u2713"}`
      : (linkedFileStatus === "prompt" || linkedFileStatus === "err")
        ? "Reconnect"
        : "Off";
    const dataRows = [];
    if (typeof hasAndroidGitHubSync === "function" && hasAndroidGitHubSync()) {
      dataRows.push({
        label: "GitHub Sync",
        val: ghVal,
        on: ghSyncEnabled && ghSyncStatus === "ok",
        onClick: () => openTvSheet("ghsync"),
      });
    }
    if (typeof hasAndroidLanSync === "function" && hasAndroidLanSync()) {
      dataRows.push({
        label: "LAN / Desktop Sync",
        val: lanVal,
        on: lanSyncEnabled && lanSyncStatus === "ok",
        onClick: () => openTvSheet("lansync"),
      });
    }
    if (typeof hasLinkedFileSupport === "function" && hasLinkedFileSupport()) {
      dataRows.push({
        label: "Auto-Sync File (Drive / Syncthing)",
        val: syncVal,
        on: linkedFileStatus === "ok",
        onClick: () => openTvSheet("syncfile"),
      });
    }
    dataRows.push(
      { label: "Download / Sync Market Data", val: "\u203a", onClick: () => { setAndroidTab("chart"); if (typeof openSyncModal === "function") openSyncModal(); } },
      { label: "Import Trading History CSV", val: "\u203a", onClick: () => { setAndroidTab("th"); if (thImportBtn) thImportBtn.click(); } },
      { label: "Export Settings (user_state.json)", val: "\u203a", onClick: () => { if (typeof exportSettingsJson === "function") exportSettingsJson(); } },
      { label: "Import Settings (user_state.json)", val: "\u203a", onClick: () => { if (typeof importSettingsJsonFile === "function") importSettingsJsonFile(); } },
    );
    addSection("Data & Backup", dataRows);

    const prefRows = [
      {
        label: "Intraday Overview on Tap",
        val: androidOverviewOnTap ? "ON" : "OFF",
        on: androidOverviewOnTap,
        onClick: () => {
          androidOverviewOnTap = !androidOverviewOnTap;
          try { window.localStorage.setItem(ANDROID_OVERVIEW_PREF_KEY, androidOverviewOnTap ? "1" : "0"); } catch (_) {}
          renderTvMenuView();
        },
      },
      {
        label: "Theme",
        val: typeof themeModeLabel === "function" ? themeModeLabel(themeMode) : "System",
        on: typeof themeMode !== "undefined" && themeMode !== "system",
        onClick: () => { if (typeof cycleThemeMode === "function") cycleThemeMode(); renderTvMenuView(); },
      },
      { label: "Language", val: isZh() ? "\u7b80\u4f53\u4e2d\u6587" : "English", on: true, onClick: () => { setUiLang(isZh() ? "en" : "zh", true); syncAndroidLangUi(); } },
      { label: "User Guide", val: "\u203a", onClick: () => { if (typeof openUserGuide === "function") openUserGuide(); } },
    ];
    if (hasAndroidAppUpdater()) {
      const updVal = appUpdateState.updateAvailable && appUpdateState.latestVersion
        ? `Update v${appUpdateState.latestVersion}`
        : (appUpdateState.currentVersion ? `v${appUpdateState.currentVersion}` : "Check");
      prefRows.push({
        label: "App Updates",
        val: updVal,
        on: Boolean(appUpdateState.updateAvailable),
        onClick: () => {
          openTvSheet("appupdate");
          if (!appUpdateState.checkedAtMs && !appUpdateState.checking) {
            checkAndroidAppUpdate({ silent: true });
          }
        },
      });
    }
    addSection("Preferences & Help", prefRows);
  }

  function refreshAndroidSyncFileUi() {
    if (!androidUiReady || !isAndroidApp()) return;
    if (androidActiveTab === "menu") renderTvMenuView();
    if (tvSheetBackdropEl && !tvSheetBackdropEl.hidden && tvActiveSheet === "syncfile") {
      renderTvSheet("syncfile");
    }
    if (tvSheetBackdropEl && !tvSheetBackdropEl.hidden && (tvActiveSheet === "lansync" || tvActiveSheet === "ghsync")) {
      const ae = document.activeElement;
      const typingInForm = Boolean(ae && ae.closest && ae.closest(".tv-lan-form"));
      if (!typingInForm) renderTvSheet(tvActiveSheet);
    }
  }

  function syncAndroidLangUi() {
    if (!androidUiReady || !isAndroidApp()) return;
    if (tvNavEl) {
      const labels = { wl: "Watchlist", chart: "Chart", nl: "Notes", th: "Trades", menu: "Menu" };
      tvNavEl.querySelectorAll(".tv-nav-btn").forEach((b) => {
        const sp = b.querySelector(":scope > span:last-child");
        const raw = labels[b.dataset.tvtab];
        if (sp && raw) sp.textContent = t(raw);
      });
    }
    if (symCloseBtn) symCloseBtn.textContent = t("Close");
    if (typeof syncWatchlistEditBtn === "function") syncWatchlistEditBtn();
    syncAndroidChartBar();
    if (typeof syncAndroidOverviewLangUi === "function") syncAndroidOverviewLangUi();
  }

  // Vertical swipe helper for TradingView's bottom Symbol & Timeframe pills.
  // Trigger onTap ONLY in `click` (never in `pointerup`) so overlays opened on tap
  // cannot receive the browser's delayed compatibility `click` at the same coordinates!
  function attachVerticalSwipe(el, onSwipeUp, onSwipeDown, onTap) {
    if (!el) return;
    let st = null;
    let suppressClickUntil = 0;
    el.addEventListener("pointerdown", (e) => {
      st = { id: e.pointerId, y: e.clientY, swiped: false };
    });
    el.addEventListener("pointermove", (e) => {
      if (!st || e.pointerId !== st.id || st.swiped) return;
      const dy = e.clientY - st.y;
      if (Math.abs(dy) >= 26) {
        st.swiped = true;
        suppressClickUntil = performance.now() + 450;
        if (dy < 0) onSwipeUp();
        else onSwipeDown();
      }
    });
    el.addEventListener("pointerup", (e) => {
      if (!st || e.pointerId !== st.id) return;
      if (st.swiped) suppressClickUntil = performance.now() + 450;
      st = null;
    });
    el.addEventListener("pointercancel", () => { st = null; });
    el.addEventListener("click", (e) => {
      if (performance.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (onTap) onTap();
    });
  }

  function stepAndroidWatchlistSymbol(delta) {
    if (!Array.isArray(watchlist) || !watchlist.length) return;
    const curIdx = activeSymbol ? watchlist.indexOf(activeSymbol.id) : -1;
    const nextIdx = curIdx < 0
      ? 0
      : (curIdx + delta + watchlist.length) % watchlist.length;
    const nextId = watchlist[nextIdx];
    if (nextId) {
      setSymbol(nextId);
      const sym = resolveInitialSymbol(nextId);
      showToast(`${sym.label} (${nextIdx + 1}/${watchlist.length})`);
    }
  }

  function stepAndroidTimeframe(delta) {
    const canHr = hasHourlyData();
    const list = canHr ? ALL_TFS : ALL_TFS.filter((tf) => !isHourly(tf));
    const idx = list.indexOf(timeframe);
    if (idx < 0) return;
    const nextIdx = Math.max(0, Math.min(list.length - 1, idx + delta));
    if (nextIdx !== idx) setTimeframe(list[nextIdx]);
  }

  if (tvNavEl) {
    tvNavEl.querySelectorAll(".tv-nav-btn").forEach((b) => {
      b.addEventListener("click", () => {
        const tab = b.dataset.tvtab || "wl";
        if (tab === "chart") setAndroidChartFromOverview(androidActiveTab === "overview");
        setAndroidTab(tab);
      });
    });
  }
  attachVerticalSwipe(
    tvCbSymBtn,
    () => stepAndroidWatchlistSymbol(1),
    () => stepAndroidWatchlistSymbol(-1),
    () => openSymbolPicker()
  );
  attachVerticalSwipe(
    tvCbTfBtn,
    () => stepAndroidTimeframe(1),
    () => stepAndroidTimeframe(-1),
    () => openTvSheet("tf")
  );
  if (tvCbDrawBtn) tvCbDrawBtn.addEventListener("click", () => openTvSheet("draw"));
  if (tvCbIndBtn) tvCbIndBtn.addEventListener("click", () => openTvSheet("ind"));
  if (tvCbUndoBtn) tvCbUndoBtn.addEventListener("click", () => undoDrawing());
  if (tvCbMoreBtn) tvCbMoreBtn.addEventListener("click", () => openTvSheet("more"));
  if (tvDrawBannerDone) tvDrawBannerDone.addEventListener("click", () => setActiveTool("select"));
  if (tvSheetCloseBtn) tvSheetCloseBtn.addEventListener("click", closeTvSheet);
  if (tvSheetBackdropEl) {
    // Defense-in-depth ghost-click shield on touchscreens immediately after sheet opens
    tvSheetBackdropEl.addEventListener("click", (e) => {
      if (e.isTrusted && performance.now() - tvSheetOpenedAt < 250) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    tvSheetBackdropEl.addEventListener("click", (e) => {
      if (e.target === tvSheetBackdropEl) closeTvSheet();
    });
  }
  if (wlTvEditBtn) {
    wlTvEditBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (typeof setWatchlistEditMode === "function" && typeof isWatchlistEditMode === "function") {
        setWatchlistEditMode(!isWatchlistEditMode());
      }
    });
  }
  if (wlTvAddBtn) wlTvAddBtn.addEventListener("click", () => openSymbolPicker());
  if (symCloseBtn) symCloseBtn.addEventListener("click", () => closeSymbolPicker());

  const ANDROID_ZOOM_KEY = "tv.androidZoomBars";
  let _androidZoomSaveTimer = null;
  let _androidZoomPendingVal = undefined;
  function loadAndroidZoomBars() {
    if (!isAndroidApp()) return null;
    try {
      const raw = window.localStorage.getItem(ANDROID_ZOOM_KEY);
      if (raw === null || raw === "") return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 5 && n <= 20000 ? n : null;
    } catch (_) {
      return null;
    }
  }
  function _flushAndroidZoomBars() {
    if (_androidZoomSaveTimer) { clearTimeout(_androidZoomSaveTimer); _androidZoomSaveTimer = null; }
    if (_androidZoomPendingVal === undefined) return;
    const val = _androidZoomPendingVal;
    _androidZoomPendingVal = undefined;
    try {
      if (val === null || !Number.isFinite(Number(val)) || Number(val) < 5) {
        window.localStorage.removeItem(ANDROID_ZOOM_KEY);
      } else {
        window.localStorage.setItem(ANDROID_ZOOM_KEY, String(Math.round(Number(val) * 100) / 100));
      }
    } catch (_) {}
  }
  function saveAndroidZoomBars(bars, immediate = true) {
    if (!isAndroidApp()) return;
    _androidZoomPendingVal = bars;
    if (immediate || bars === null || !Number.isFinite(Number(bars)) || Number(bars) < 5) {
      _flushAndroidZoomBars();
      return;
    }
    if (!_androidZoomSaveTimer) {
      _androidZoomSaveTimer = setTimeout(_flushAndroidZoomBars, 180);
    }
  }
  window.addEventListener("pagehide", _flushAndroidZoomBars);
  document.addEventListener("visibilitychange", () => { if (document.hidden) _flushAndroidZoomBars(); });

  function initAndroidAppUi() {
    if (!isAndroidApp()) return;
    androidUiReady = true;
    RIGHT_AXIS_W = 48;
    CMP_AXIS_W = 43;
    document.body.classList.add("android-app");
    const savedZoom = loadAndroidZoomBars();
    if (savedZoom !== null) {
      userZoomBars = savedZoom;
      if (N > 0) showLastBars(savedZoom);
    }
    if (!IS_EMBED && sidePanel) {
      if (Array.isArray(watchlists) && watchlists.length > 0 && activeWlId !== watchlists[0].id) {
        switchWatchlist(watchlists[0].id);
      }
      syncAndroidLangUi();
      syncAndroidNavBadges();
      initAndroidAppUpdateOnBoot();
      setAndroidTab("wl");
    }
  }

  function syncAndroidNoteAlerts() {
    const br = getAndroidBridge();
    if (!br || typeof br.syncNoteAlerts !== "function") return;
    try {
      const now = Date.now();
      const src = drawingsBySym && typeof drawingsBySym === "object" ? drawingsBySym : {};
      const out = [];
      for (const [symId, list] of Object.entries(src)) {
        if (!Array.isArray(list)) continue;
        const sym = SYMBOL_BY_ID.get(symId) || resolveInitialSymbol(symId);
        const label = sym ? sym.label : symId;
        for (let i = 0; i < list.length; i++) {
          const d = list[i];
          if (!d || d.type !== "note") continue;
          const txt = String(d.text || "").trim();
          if (!txt) continue;
          const alerts = getNoteAlerts(d);
          const tf = noteTimeframe(d);
          for (let k = 0; k < alerts.length; k++) {
            const a = alerts[k];
            const atMs = Number(a.atMs);
            if (!Number.isFinite(atMs) || atMs <= 0) continue;
            if (a.dismissed) continue;
            if (atMs < now - 60000 && a.triggered) continue;
            out.push({
              id: String(a.id || `${d.id}_${atMs}`),
              symId,
              label,
              tf,
              noteId: String(d.id || ""),
              text: txt.replace(/\s+/g, " ").slice(0, 180),
              atMs,
            });
          }
        }
      }
      br.syncNoteAlerts(JSON.stringify(out));
    } catch (_) {}
  }

  function androidSaveTextFile(filename, mimeType, text) {
    const br = getAndroidBridge();
    if (!br || typeof br.saveFile !== "function") return false;
    try {
      br.saveFile(String(filename || "export.txt"), String(mimeType || "application/octet-stream"), String(text || ""), false);
      return true;
    } catch (_) {
      return false;
    }
  }

  function androidSaveDataUrl(filename, dataUrl) {
    const br = getAndroidBridge();
    if (!br || typeof br.saveFile !== "function") return false;
    try {
      const m = String(dataUrl || "").match(/^data:([^;]+);base64,(.+)$/);
      if (!m) return false;
      br.saveFile(String(filename || "chart.png"), m[1], m[2], true);
      return true;
    } catch (_) {
      return false;
    }
  }

  function androidOpenUserGuide(relPath) {
    const br = getAndroidBridge();
    if (!br || typeof br.openGuide !== "function") return false;
    try {
      br.openGuide(String(relPath || "docs/user_guide.html"));
      return true;
    } catch (_) {
      return false;
    }
  }

  // Right-edge swipe-left gesture to return from bar charts back to the Watchlist panel.
  // Keep zone narrow (20px) so right-side chart panning, price-axis scaling, and two-finger pinch never trigger it accidentally.
  const ANDROID_EDGE_SWIPE_ZONE_PX = 20;
  const ANDROID_EDGE_SWIPE_TRIGGER_PX = 56;
  let androidEdgeSwipe = null;

  function canStartAndroidEdgeSwipe() {
    if (!isAndroidApp() || IS_EMBED || (androidActiveTab !== "chart" && androidActiveTab !== "overview")) return false;
    if (typeof hasActiveMultiTouch === "function" && hasActiveMultiTouch()) return false;
    if (tvSheetBackdropEl && !tvSheetBackdropEl.hidden) return false;
    if (nlConfirmModal && !nlConfirmModal.hidden) return false;
    if (corrModal && !corrModal.hidden) return false;
    if (volModal && !volModal.hidden) return false;
    if (scanModal && !scanModal.hidden) return false;
    if (syncModal && !syncModal.hidden) return false;
    if (symInfoModal && !symInfoModal.hidden) return false;
    if (symPop && !symPop.hidden) return false;
    if (dbVisPop && !dbVisPop.hidden) return false;
    if (ctxMenu && !ctxMenu.hidden) return false;
    return true;
  }

  function onAndroidEdgePointerDown(e) {
    if (e.pointerType !== "touch") return;
    if (e.isPrimary === false || (typeof hasActiveMultiTouch === "function" && hasActiveMultiTouch())) {
      androidEdgeSwipe = null;
      return;
    }
    if (!canStartAndroidEdgeSwipe()) { androidEdgeSwipe = null; return; }
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    if (vw <= 0 || e.clientX < vw - ANDROID_EDGE_SWIPE_ZONE_PX) {
      androidEdgeSwipe = null;
      return;
    }
    androidEdgeSwipe = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      triggered: false,
    };
  }

  function onAndroidEdgePointerMove(e) {
    const sw = androidEdgeSwipe;
    if (!sw || sw.triggered) return;
    if (typeof hasActiveMultiTouch === "function" && hasActiveMultiTouch()) {
      androidEdgeSwipe = null;
      return;
    }
    if (e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.startX;
    const dy = e.clientY - sw.startY;
    if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) {
      androidEdgeSwipe = null;
      return;
    }
    if (dx <= -ANDROID_EDGE_SWIPE_TRIGGER_PX && Math.abs(dx) > Math.abs(dy) * 1.8) {
      sw.triggered = true;
      androidEdgeSwipe = null;
      if (typeof cancelActiveChartDrag === "function") cancelActiveChartDrag(true);
      if (androidActiveTab === "chart" && androidChartFromOverview && activeSymbol && typeof openAndroidOverview === "function") {
        androidChartFromOverview = false;
        openAndroidOverview(activeSymbol);
      } else {
        setAndroidTab("wl");
      }
      try { e.preventDefault(); e.stopPropagation(); } catch (_) {}
    }
  }

  function onAndroidEdgePointerEnd(e) {
    if (androidEdgeSwipe && e.pointerId === androidEdgeSwipe.id) {
      androidEdgeSwipe = null;
    }
  }

  document.addEventListener("pointerdown", onAndroidEdgePointerDown, { capture: true, passive: true });
  document.addEventListener("pointermove", onAndroidEdgePointerMove, { capture: true, passive: false });
  document.addEventListener("pointerup", onAndroidEdgePointerEnd, { capture: true, passive: true });
  document.addEventListener("pointercancel", onAndroidEdgePointerEnd, { capture: true, passive: true });

  window.__mtgSyncAndroidAlerts = syncAndroidNoteAlerts;
  window.__mtgInitAndroidUi = initAndroidAppUi;
  window.__mtgVisibleBars = () => (typeof barsFromView === "function" ? barsFromView() : null);

  window.__mtgOpenNote = (symId, noteId, tf) => {
    try {
      const sid = String(symId || "");
      const nid = String(noteId || "");
      if (!sid) return false;
      setAndroidTab("chart");
      const list = Array.isArray(drawingsBySym[sid]) ? drawingsBySym[sid] : [];
      const d = nid ? list.find((x) => x && x.type === "note" && x.id === nid) : null;
      if (d && typeof jumpToNote === "function") {
        const sym = SYMBOL_BY_ID.get(sid) || resolveInitialSymbol(sid);
        jumpToNote({
          symId: sid,
          label: sym ? sym.label : sid,
          d,
          tf: tf && TF_META[tf] ? tf : noteTimeframe(d),
          pane: d.pane || "price",
        });
        return true;
      }
      setSymbol(sid, false);
      if (tf && TF_META[tf]) setTimeframe(tf);
      return true;
    } catch (_) {
      return false;
    }
  };

  window.__mtgHandleBack = () => {
    try {
      if (nlConfirmModal && !nlConfirmModal.hidden) {
        if (typeof closeNoteDeleteConfirm === "function") closeNoteDeleteConfirm(false);
        return true;
      }
      if (tvSheetBackdropEl && !tvSheetBackdropEl.hidden) {
        closeTvSheet();
        return true;
      }
      if (ctxMenu && !ctxMenu.hidden) {
        if (typeof closeCtxMenu === "function") closeCtxMenu();
        else ctxMenu.hidden = true;
        return true;
      }
      if (wlPop && !wlPop.hidden) {
        wlPop.hidden = true;
        if (wlSelBtn) wlSelBtn.setAttribute("aria-expanded", "false");
        return true;
      }
      if (corrPickPop && !corrPickPop.hidden && typeof closeCorrPicker === "function") {
        closeCorrPicker();
        return true;
      }
      if (corrModal && !corrModal.hidden && typeof closeCorrModal === "function") {
        closeCorrModal();
        return true;
      }
      if (volModal && !volModal.hidden && typeof closeVolModal === "function") {
        closeVolModal();
        return true;
      }
      if (scanModal && !scanModal.hidden && typeof closeScanModal === "function") {
        closeScanModal();
        return true;
      }
      if (syncModal && !syncModal.hidden && typeof closeSyncModal === "function") {
        closeSyncModal();
        return true;
      }
      if (symInfoModal && !symInfoModal.hidden && typeof closeSymbolInfoModal === "function") {
        closeSymbolInfoModal();
        return true;
      }
      if (symPop && !symPop.hidden && typeof closeSymbolPicker === "function") {
        closeSymbolPicker();
        return true;
      }
      if (candlePopEl && !candlePopEl.hidden && typeof hideCandlePopup === "function") {
        hideCandlePopup();
        return true;
      }
      if (thPopEl && !thPopEl.hidden && typeof closeTradeDetailPopup === "function") {
        closeTradeDetailPopup();
        return true;
      }
      if (notePop && !notePop.hidden) {
        closeNotePopover(true);
        return true;
      }
      const openPop = document.querySelector(".pop-menu:not([hidden]), .ind-pop:not([hidden])");
      if (openPop) {
        closeAllPopovers();
        return true;
      }
      if (isAndroidApp()) {
        if (androidActiveTab === "chart" && activeTool && activeTool !== "select") {
          setActiveTool("select");
          return true;
        }
        if (androidActiveTab === "chart" && androidChartFromOverview && activeSymbol && typeof openAndroidOverview === "function") {
          androidChartFromOverview = false;
          openAndroidOverview(activeSymbol);
          return true;
        }
        if (androidActiveTab !== "wl") {
          setAndroidTab("wl");
          return true;
        }
        if (typeof isWatchlistEditMode === "function" && isWatchlistEditMode() && typeof setWatchlistEditMode === "function") {
          setWatchlistEditMode(false);
          return true;
        }
        // Already on Watchlist tab -> exit/minimize Android app
        return false;
      }
      if (sidePanel && !sidePanel.hidden && typeof closeSidePanel === "function") {
        closeSidePanel(false);
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  };
