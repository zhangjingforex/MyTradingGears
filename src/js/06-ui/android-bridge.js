
  // --- Optional Android WebView native bridge (no-op on desktop browsers) ---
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

  function initAndroidAppUi() {
    if (!isAndroidApp()) return;
    document.body.classList.add("android-app");
    if (!IS_EMBED && sidePanel) {
      if (Array.isArray(watchlists) && watchlists.length > 0 && activeWlId !== watchlists[0].id) {
        switchWatchlist(watchlists[0].id);
      }
      openSidePanel("wl", false, false);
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
            // Sync upcoming alerts (and recently triggered undismissed alerts within 1 min)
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

  // Right-edge swipe-left gesture to return from bar charts back to the Watchlist panel
  const ANDROID_EDGE_SWIPE_ZONE_PX = 56;
  const ANDROID_EDGE_SWIPE_TRIGGER_PX = 42;
  let androidEdgeSwipe = null;

  function canStartAndroidEdgeSwipe() {
    if (!isAndroidApp() || IS_EMBED || !sidePanel || !sidePanel.hidden) return false;
    if (nlConfirmModal && !nlConfirmModal.hidden) return false;
    if (corrModal && !corrModal.hidden) return false;
    if (volModal && !volModal.hidden) return false;
    if (symPop && !symPop.hidden) return false;
    if (ctxMenu && !ctxMenu.hidden) return false;
    return true;
  }

  function onAndroidEdgePointerDown(e) {
    if (!canStartAndroidEdgeSwipe()) { androidEdgeSwipe = null; return; }
    if (e.pointerType !== "touch") return;
    if (e.isPrimary === false) { androidEdgeSwipe = null; return; }
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    if (vw <= 0 || e.clientX < vw - ANDROID_EDGE_SWIPE_ZONE_PX) return;
    androidEdgeSwipe = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      triggered: false,
    };
  }

  function onAndroidEdgePointerMove(e) {
    const sw = androidEdgeSwipe;
    if (!sw || e.pointerId !== sw.id || sw.triggered) return;
    const dx = e.clientX - sw.startX;
    const dy = e.clientY - sw.startY;
    if (Math.abs(dy) > 28 && Math.abs(dy) > Math.abs(dx)) {
      androidEdgeSwipe = null;
      return;
    }
    if (dx <= -ANDROID_EDGE_SWIPE_TRIGGER_PX && Math.abs(dx) > Math.abs(dy) * 1.35) {
      sw.triggered = true;
      androidEdgeSwipe = null;
      if (typeof cancelActiveChartDrag === "function") cancelActiveChartDrag();
      closeAllPopovers();
      openSidePanel("wl", false, false);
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

  window.__mtgOpenNote = (symId, noteId, tf) => {
    try {
      const sid = String(symId || "");
      const nid = String(noteId || "");
      if (!sid) return false;
      if (sidePanel && !sidePanel.hidden && typeof closeSidePanel === "function") {
        closeSidePanel(false);
      }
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
      if (symPop && !symPop.hidden && typeof closeSymPop === "function") {
        closeSymPop();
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
      if (sidePanel && sidePanel.hidden) {
        if (activeTool && activeTool !== "select") {
          setActiveTool("select");
          return true;
        }
        if (isAndroidApp() && typeof openSidePanel === "function") {
          openSidePanel("wl", false, false);
          return true;
        }
        return false;
      }
      if (sidePanel && !sidePanel.hidden) {
        if (isAndroidApp()) {
          const curTab = sideTabBtns.find((b) => b.classList.contains("active"))?.dataset.stab || "wl";
          if (curTab !== "wl" && typeof openSidePanel === "function") {
            openSidePanel("wl", false, false);
            return true;
          }
          // Already on the Watchlist panel -> let Android exit/minimize the app
          return false;
        }
        if (typeof closeSidePanel === "function") {
          closeSidePanel(false);
          return true;
        }
      }
      return false;
    } catch (_) {
      return false;
    }
  };
