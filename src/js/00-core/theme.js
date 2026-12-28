  // --- Theme Mode (System / Light / Dark) ---
  const THEME_MODES = ["system", "light", "dark"];
  function normalizeThemeMode(v) {
    return v === "light" || v === "dark" ? v : "system";
  }
  let themeMode = normalizeThemeMode(lsGet("tv.theme", "system"));
  const _themeDarkMql = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  function isDarkThemeActive() {
    if (themeMode === "dark") return true;
    if (themeMode === "light") return false;
    return Boolean(_themeDarkMql && _themeDarkMql.matches);
  }

  function themeModeLabel(mode = themeMode) {
    if (mode === "light") return "Light";
    if (mode === "dark") return "Dark";
    return "System";
  }

  function _setSvgIcon(svgEl, mode) {
    if (!svgEl) return;
    svgEl.textContent = "";
    const NS = "http://www.w3.org/2000/svg";
    const add = (tag, attrs) => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      svgEl.appendChild(el);
    };
    if (mode === "light") {
      // Sun icon
      add("circle", { cx: "8", cy: "8", r: "3.1" });
      add("path", { d: "M8 1.6v1.7M8 12.7v1.7M1.6 8h1.7M12.7 8h1.7M3.5 3.5l1.2 1.2M11.3 11.3l1.2 1.2M12.5 3.5l-1.2 1.2M4.7 11.3l-1.2 1.2" });
    } else if (mode === "dark") {
      // Crescent moon icon
      add("path", { d: "M12.8 9.9A5.2 5.2 0 0 1 6.1 3.2a5.5 5.5 0 1 0 6.7 6.7z" });
    } else {
      // System / auto half-contrast circle icon
      add("circle", { cx: "8", cy: "8", r: "5.5" });
      add("path", { d: "M8 2.5A5.5 5.5 0 0 1 8 13.5Z", fill: "currentColor", stroke: "none" });
    }
  }

  function syncThemeBtnUi(isBoot = false) {
    const lblEn = themeModeLabel(themeMode);
    const lblZh = themeMode === "light" ? "\u6d45\u8272" : themeMode === "dark" ? "\u6df1\u8272" : "\u8ddf\u968f\u7cfb\u7edf";
    if (themeBtn) {
      themeBtn.classList.toggle("active", themeMode !== "system");
      themeBtn.setAttribute("aria-pressed", String(themeMode !== "system"));
      themeBtn.title = isZh()
        ? `\u4e3b\u9898\u6a21\u5f0f\uff1a${lblZh} \u00b7 \u70b9\u51fb\u5207\u6362\uff08\u8ddf\u968f\u7cfb\u7edf / \u6d45\u8272 / \u6df1\u8272\uff09`
        : `Theme: ${lblEn} \u00b7 Click to switch (System / Light / Dark)`;
    }
    _setSvgIcon(themeBtnIco, themeMode);
    if (themeBtnLbl) {
      themeBtnLbl.textContent = isZh() ? `\u4e3b\u9898\uff1a${lblZh}` : `Theme: ${lblEn}`;
    }
    if (!isBoot && typeof syncMoreBtnIndicator === "function") syncMoreBtnIndicator();
  }

  function applyThemeToDom(isBoot = false) {
    const dark = isDarkThemeActive();
    const root = document.documentElement;
    root.setAttribute("data-theme-mode", themeMode);
    root.setAttribute("data-theme", dark ? "dark" : "light");
    const csMeta = document.querySelector('meta[name="color-scheme"]');
    if (csMeta) csMeta.setAttribute("content", themeMode === "system" ? "light dark" : (dark ? "dark" : "light"));
    const tcMeta = document.querySelector('meta[name="theme-color"]');
    if (tcMeta) tcMeta.setAttribute("content", dark ? "#14171c" : "#ffffff");
    try {
      if (window.MyTradingGearsAndroid && typeof window.MyTradingGearsAndroid.setSystemBarTheme === "function") {
        window.MyTradingGearsAndroid.setSystemBarTheme(themeMode);
      }
    } catch (_) {}
    if (!isBoot && typeof scheduleAndroidOverviewDraw === "function") scheduleAndroidOverviewDraw();
  }

  function setThemeMode(nextMode, persist = true, notify = false) {
    const norm = normalizeThemeMode(nextMode);
    const changed = norm !== themeMode;
    themeMode = norm;
    if (persist && (changed || readLsRaw("tv.theme") === null)) lsSet("tv.theme", themeMode);
    applyThemeToDom(false);
    syncThemeBtnUi(false);
    if (typeof renderTvMenuView === "function" && typeof tvMenuViewEl !== "undefined" && tvMenuViewEl && !tvMenuViewEl.hidden) {
      renderTvMenuView();
    }
    if (notify && typeof showToast === "function") {
      showToast(`Theme: ${themeModeLabel(themeMode)}`);
    }
  }

  function cycleThemeMode() {
    const idx = THEME_MODES.indexOf(themeMode);
    const next = THEME_MODES[(idx + 1) % THEME_MODES.length];
    setThemeMode(next, true, true);
  }

  if (_themeDarkMql) {
    const onOsThemeChange = () => {
      if (themeMode === "system") {
        applyThemeToDom(false);
        syncThemeBtnUi(false);
      }
    };
    if (typeof _themeDarkMql.addEventListener === "function") {
      _themeDarkMql.addEventListener("change", onOsThemeChange);
    } else if (typeof _themeDarkMql.addListener === "function") {
      _themeDarkMql.addListener(onOsThemeChange);
    }
  }

  applyThemeToDom(true);
  syncThemeBtnUi(true);
