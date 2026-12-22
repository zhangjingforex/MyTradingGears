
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

  window.__mtgSyncAndroidAlerts = syncAndroidNoteAlerts;

  window.__mtgOpenNote = (symId, noteId, tf) => {
    try {
      const sid = String(symId || "");
      const nid = String(noteId || "");
      if (!sid) return false;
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
      if (sidePanel && !sidePanel.hidden && typeof closeSidePanel === "function") {
        closeSidePanel(false);
        return true;
      }
      if (activeTool && activeTool !== "select") {
        setActiveTool("select");
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  };
