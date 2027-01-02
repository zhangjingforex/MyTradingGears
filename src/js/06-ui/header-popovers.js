  // --- TradingView chrome: popovers, compare, replay, split layout, watchlist, alerts, context menu ---
  function showToast(msg, kind = "") {
    while (toastWrap.children.length >= 3) toastWrap.firstChild.remove();
    const el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = t(msg);
    toastWrap.appendChild(el);
    setTimeout(() => { el.remove(); }, 4200);
  }

  const headerTopEl = document.querySelector(".header-top");
  const headerTitleEl = document.querySelector(".header-top .title");
  const splitTitleEl = document.querySelector(".header-top .split-title");
  const ctrlBarEl = document.getElementById("ctrl-bar");
  const moreWrap = document.getElementById("more-wrap");
  const moreBtn = document.getElementById("more-btn");
  const morePop = document.getElementById("more-pop");
  const morePopFooter = document.getElementById("more-pop-footer");
  const moreArrangeBtn = document.getElementById("more-arrange-btn");
  const arrangePop = document.getElementById("arrange-pop");
  const arrangeListEl = document.getElementById("arrange-list");
  const arrangeResetBtn = document.getElementById("arrange-reset-btn");
  const arrangeCloseBtn = document.getElementById("arrange-close-btn");
  const ctrlItemsOrdered = ctrlBarEl ? Array.from(ctrlBarEl.querySelectorAll(":scope > .ctrl-item")) : [];
  const DEFAULT_CTRL_ORDER = ctrlItemsOrdered.map((el) => el.dataset.ctrlId).filter(Boolean);
  const CTRL_ITEM_BY_ID = new Map(ctrlItemsOrdered.map((el) => [el.dataset.ctrlId, el]));
  const CTRL_DISPLAY_LABELS = {
    proj: "Projected Candles",
    corr: "Correlation",
    replay: "Bar Replay",
    ma: "MA / MACD",
    trades: "Trading History",
    cmp: "Compare / Overlay",
    vol: "Volatility Chart",
    scan: "Signal Screener",
    fx: "Indicators (Fx)",
    panel: "Watchlist",
    notes: "Notes",
    sig: "Strategy Signals",
    layout: "Chart Layout",
    snap: "Save Snapshot",
    state: "Data & Backup",
    fs: "Fullscreen",
    guide: "User Guide",
    theme: "Theme",
    lang: "Language",
  };
  const ctrlBarWidthCache = new WeakMap();
  const dockedPops = new Map();
  let lastHeaderOverflowKey = null;
  let headerOverflowRaf = 0;

  function normalizeToolbarOrder(raw) {
    if (!Array.isArray(raw) || !raw.length) return DEFAULT_CTRL_ORDER.slice();
    const out = [];
    const seen = new Set();
    for (let i = 0; i < raw.length; i++) {
      const id = typeof raw[i] === "string" ? raw[i].trim() : "";
      if (id && CTRL_ITEM_BY_ID.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    for (let i = 0; i < DEFAULT_CTRL_ORDER.length; i++) {
      const id = DEFAULT_CTRL_ORDER[i];
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }

  function currentToolbarOrderIds() {
    return ctrlItemsOrdered.map((el) => el.dataset.ctrlId).filter(Boolean);
  }

  function isDefaultToolbarOrder() {
    if (ctrlItemsOrdered.length !== DEFAULT_CTRL_ORDER.length) return false;
    for (let i = 0; i < DEFAULT_CTRL_ORDER.length; i++) {
      if (ctrlItemsOrdered[i].dataset.ctrlId !== DEFAULT_CTRL_ORDER[i]) return false;
    }
    return true;
  }

  function applyToolbarOrder(rawOrder, persist = false) {
    if (!ctrlItemsOrdered.length) return;
    const norm = normalizeToolbarOrder(rawOrder);
    ctrlItemsOrdered.length = 0;
    for (let i = 0; i < norm.length; i++) {
      const el = CTRL_ITEM_BY_ID.get(norm[i]);
      if (el) ctrlItemsOrdered.push(el);
    }
    lastHeaderOverflowKey = null;
    if (persist) {
      lsSet("tv.toolbarOrder", norm);
    }
    layoutHeaderOverflow(true);
    if (arrangePop && !arrangePop.hidden) renderArrangeToolbarList();
  }

  function reloadToolbarOrderFromStorage() {
    applyToolbarOrder(lsGet("tv.toolbarOrder", null), false);
  }

  function moveToolbarItem(srcId, dstId, placeAfter = false) {
    const ids = currentToolbarOrderIds();
    const fromIdx = ids.indexOf(srcId);
    const targetIdx = ids.indexOf(dstId);
    if (fromIdx < 0 || targetIdx < 0 || srcId === dstId) return false;
    ids.splice(fromIdx, 1);
    let insIdx = ids.indexOf(dstId);
    if (insIdx < 0) return false;
    if (placeAfter) insIdx += 1;
    ids.splice(insIdx, 0, srcId);
    applyToolbarOrder(ids, true);
    return true;
  }

  function moveToolbarItemByDelta(id, delta) {
    const ids = currentToolbarOrderIds();
    const idx = ids.indexOf(id);
    if (idx < 0) return false;
    const nextIdx = Math.max(0, Math.min(ids.length - 1, idx + delta));
    if (nextIdx === idx) return false;
    ids.splice(idx, 1);
    ids.splice(nextIdx, 0, id);
    applyToolbarOrder(ids, true);
    return true;
  }

  function moveToolbarItemToFront(id) {
    const ids = currentToolbarOrderIds();
    const idx = ids.indexOf(id);
    if (idx <= 0) return false;
    ids.splice(idx, 1);
    ids.unshift(id);
    applyToolbarOrder(ids, true);
    return true;
  }

  function undockPopovers(except = null) {
    for (const [pop, origParent] of Array.from(dockedPops.entries())) {
      if (pop === except) continue;
      if (origParent && pop.parentNode !== origParent) origParent.appendChild(pop);
      dockedPops.delete(pop);
    }
  }

  function dockPopoverIfOverflowed(pop) {
    if (!pop || !morePop || !moreWrap) return;
    if (morePop.contains(pop)) {
      if (!dockedPops.has(pop)) dockedPops.set(pop, pop.parentNode);
      moreWrap.appendChild(pop);
    }
  }

  function syncMoreBtnIndicator() {
    if (!moreBtn || !morePop) return;
    const anyActive = Boolean(morePop.querySelector(".icon-btn.active, .sig-select.active, .state-btn-dot.warn, .state-btn-dot.err"));
    moreBtn.classList.toggle("has-active", anyActive);
  }

  function layoutHeaderOverflow(forceRemeasure = false) {
    if (!headerTopEl || !ctrlBarEl || !moreWrap || !morePop || !ctrlItemsOrdered.length) return;
    const isSplit = document.body.classList.contains("split-mode");
    const isEmbed = document.body.classList.contains("embed");
    const activeItems = ctrlItemsOrdered.filter((el) => {
      if (isSplit && el.classList.contains("hide-split")) return false;
      if (isEmbed && (el.classList.contains("hide-embed") || el.id === "sig-select")) return false;
      return true;
    });

    // Ensure every active item has a cached toolbar width (measure uncached or forced items on-bar once)
    const needMeasure = forceRemeasure || activeItems.some((el) => !ctrlBarWidthCache.has(el));
    if (needMeasure) {
      undockPopovers();
      for (const el of ctrlItemsOrdered) {
        ctrlBarEl.insertBefore(el, moreWrap);
      }
      for (const el of activeItems) {
        const w = Math.ceil(el.getBoundingClientRect().width);
        if (w > 0) ctrlBarWidthCache.set(el, w);
      }
      lastHeaderOverflowKey = null;
    } else {
      for (const el of activeItems) {
        if (el.parentNode === ctrlBarEl) {
          const w = Math.ceil(el.getBoundingClientRect().width);
          if (w > 0) ctrlBarWidthCache.set(el, w);
        }
      }
    }

    const headerW = headerTopEl.clientWidth;
    if (!(headerW > 0)) return;
    const gap = 4;
    const liveW = (!isSplit && liveBtn && !liveBtn.hidden) ? Math.ceil(liveBtn.getBoundingClientRect().width) + gap : 0;
    const moreBtnW = (isEmbed ? 26 : 36) + gap;
    const leftEl = isSplit ? splitTitleEl : headerTitleEl;
    const leftNaturalW = leftEl ? Math.ceil(leftEl.scrollWidth) : 0;
    const minControlsW = moreBtnW + liveW + 6;
    const maxLeftW = Math.max(160, headerW - minControlsW - 8);
    const leftW = Math.min(leftNaturalW, maxLeftW);
    const budget = Math.max(0, headerW - leftW - liveW - 8);

    const widths = activeItems.map((el) => ctrlBarWidthCache.get(el) || 36);
    const totalAll = widths.reduce((s, w) => s + w, 0) + Math.max(0, activeItems.length - 1) * gap;
    let keepCount = activeItems.length;
    if (totalAll > budget) {
      const barBudget = Math.max(0, budget - moreBtnW);
      let used = 0;
      keepCount = 0;
      for (let i = 0; i < activeItems.length; i++) {
        const nextUsed = used + (i > 0 ? gap : 0) + widths[i];
        if (nextUsed <= barBudget) {
          used = nextUsed;
          keepCount = i + 1;
        } else {
          break;
        }
      }
    }

    const orderSig = activeItems.map((el) => el.dataset.ctrlId || "").join(",");
    const overflowKey = `${isSplit ? 1 : 0}:${isEmbed ? 1 : 0}:${keepCount}/${activeItems.length}:${orderSig}`;
    if (overflowKey === lastHeaderOverflowKey) {
      syncMoreBtnIndicator();
      return;
    }
    lastHeaderOverflowKey = overflowKey;

    const overflowSet = new Set(activeItems.slice(keepCount));
    undockPopovers();
    for (const el of ctrlItemsOrdered) {
      if (overflowSet.has(el)) {
        morePop.insertBefore(el, morePopFooter || null);
      } else {
        ctrlBarEl.insertBefore(el, moreWrap);
      }
    }
    const overflowCnt = overflowSet.size;
    moreWrap.hidden = overflowCnt === 0;
    if (morePopFooter) morePopFooter.hidden = isEmbed || isSplit;
    if (overflowCnt === 0) {
      morePop.hidden = true;
      if (moreBtn) moreBtn.setAttribute("aria-expanded", "false");
    } else if (moreBtn) {
      moreBtn.title = t(`More tools (${overflowCnt})`);
    }
    syncMoreBtnIndicator();
    if (arrangePop && !arrangePop.hidden) renderArrangeToolbarList();
  }

  function scheduleHeaderOverflow(forceRemeasure = false) {
    if (forceRemeasure) {
      if (headerOverflowRaf) { cancelAnimationFrame(headerOverflowRaf); headerOverflowRaf = 0; }
      layoutHeaderOverflow(true);
      return;
    }
    if (headerOverflowRaf) return;
    headerOverflowRaf = requestAnimationFrame(() => {
      headerOverflowRaf = 0;
      layoutHeaderOverflow(false);
    });
  }

  function buildArrangeIconEl(ctrlEl, id) {
    const wrap = document.createElement("span");
    wrap.className = "arrange-ico";
    wrap.setAttribute("aria-hidden", "true");
    const svg = ctrlEl ? ctrlEl.querySelector("svg") : null;
    if (svg) {
      const clone = svg.cloneNode(true);
      clone.removeAttribute("id");
      wrap.appendChild(clone);
    } else if (id === "ma") {
      wrap.textContent = "MA";
    } else if (id === "lang") {
      wrap.textContent = isZh() ? "\u4e2d" : "EN";
    } else if (id === "sig") {
      wrap.textContent = "S";
    } else {
      wrap.textContent = "\u2022";
    }
    return wrap;
  }

  function renderArrangeToolbarList() {
    if (!arrangeListEl) return;
    const isSplit = document.body.classList.contains("split-mode");
    const isEmbed = document.body.classList.contains("embed");
    const visibleItems = ctrlItemsOrdered.filter((el) => {
      if (isSplit && el.classList.contains("hide-split")) return false;
      if (isEmbed && (el.classList.contains("hide-embed") || el.id === "sig-select")) return false;
      return true;
    });
    if (arrangeResetBtn) {
      arrangeResetBtn.disabled = isDefaultToolbarOrder();
      arrangeResetBtn.textContent = t("Reset");
    }
    arrangeListEl.textContent = "";
    for (let i = 0; i < visibleItems.length; i++) {
      const ctrlEl = visibleItems[i];
      const id = ctrlEl.dataset.ctrlId;
      const onBar = ctrlEl.parentNode === ctrlBarEl;
      const row = document.createElement("div");
      row.className = "arrange-row";
      row.dataset.ctrlId = id;

      const grip = document.createElement("span");
      grip.className = "arrange-grip";
      grip.textContent = "\u22ee\u22ee";
      grip.setAttribute("aria-hidden", "true");

      const ico = buildArrangeIconEl(ctrlEl, id);

      const nameEl = document.createElement("span");
      nameEl.className = "arrange-name";
      nameEl.textContent = t(CTRL_DISPLAY_LABELS[id] || id);

      const pill = document.createElement("span");
      pill.className = "arrange-pill" + (onBar ? " on-bar" : "");
      pill.textContent = t(onBar ? "On bar" : "In \u22ef");

      const btns = document.createElement("span");
      btns.className = "arrange-btns";
      const mkBtn = (txt, title, disabled, onClick) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "arrange-mv";
        b.textContent = txt;
        b.title = t(title);
        b.setAttribute("aria-label", t(title));
        b.disabled = Boolean(disabled);
        b.addEventListener("pointerdown", (e) => e.stopPropagation());
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          onClick();
        });
        return b;
      };
      btns.append(
        mkBtn("\u2912", "Move to front", i === 0, () => moveToolbarItemToFront(id)),
        mkBtn("\u2191", "Move up", i === 0, () => moveToolbarItemByDelta(id, -1)),
        mkBtn("\u2193", "Move down", i === visibleItems.length - 1, () => moveToolbarItemByDelta(id, 1))
      );

      row.append(grip, ico, nameEl, pill, btns);
      arrangeListEl.appendChild(row);
    }
  }

  function openArrangeToolbarPop() {
    if (!arrangePop || IS_EMBED || (typeof isAndroidApp === "function" && isAndroidApp())) return;
    closeAllPopovers(arrangePop);
    renderArrangeToolbarList();
    arrangePop.hidden = false;
  }

  const allPops = [fxPop, projPop, cmpPop, layoutPop, statePop, gotoPop, wlPop, maPop, dbVisPop, magnetPop, patternPop, morePop, arrangePop];
  function closeAllPopovers(except = null) {
    const visWasOpen = dbVisPop && !dbVisPop.hidden && except !== dbVisPop;
    for (const p of allPops) {
      if (p && p !== except) p.hidden = true;
    }
    undockPopovers(except);
    if (ctxMenu && ctxMenu !== except) ctxMenu.hidden = true;
    fxBtn.setAttribute("aria-expanded", String(!fxPop.hidden));
    projCfgBtn.setAttribute("aria-expanded", String(!projPop.hidden));
    cmpBtn.setAttribute("aria-expanded", String(!cmpPop.hidden));
    if (layoutBtn) layoutBtn.setAttribute("aria-expanded", String(!layoutPop.hidden));
    if (stateBtn && statePop) stateBtn.setAttribute("aria-expanded", String(!statePop.hidden));
    if (wlSelBtn && wlPop) wlSelBtn.setAttribute("aria-expanded", String(!wlPop.hidden));
    if (maCfgBtn && maPop) maCfgBtn.setAttribute("aria-expanded", String(!maPop.hidden));
    if (dbVisBtn && dbVisPop) dbVisBtn.setAttribute("aria-expanded", String(!dbVisPop.hidden));
    if (typeof syncDrawVisOpenState === "function") syncDrawVisOpenState();
    if (magnetMenuBtn && magnetPop) magnetMenuBtn.setAttribute("aria-expanded", String(!magnetPop.hidden));
    if (patternToolBtn && patternPop) patternToolBtn.setAttribute("aria-expanded", String(!patternPop.hidden));
    if (patternMenuBtn && patternPop) patternMenuBtn.setAttribute("aria-expanded", String(!patternPop.hidden));
    if (moreBtn && morePop) moreBtn.setAttribute("aria-expanded", String(!morePop.hidden));
    if (visWasOpen) onDrawVisPopClosed();
  }
  _closeAllPopovers = (except = null) => closeAllPopovers(except);

  if (moreBtn && morePop) {
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = morePop.hidden;
      closeAllPopovers();
      morePop.hidden = !open;
      moreBtn.setAttribute("aria-expanded", String(open));
      if (open) syncMoreBtnIndicator();
    });
    morePop.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      if (btn === moreArrangeBtn) {
        e.stopPropagation();
        openArrangeToolbarPop();
        return;
      }
      if (btn === cmpBtn || btn === fxBtn || btn === layoutBtn || btn === stateBtn || btn === maCfgBtn || btn === projCfgBtn) return;
      morePop.hidden = true;
      moreBtn.setAttribute("aria-expanded", "false");
    });
    morePop.addEventListener("change", (e) => {
      if (e.target === sigSelect) {
        morePop.hidden = true;
        moreBtn.setAttribute("aria-expanded", "false");
      }
    });
  }
  if (arrangePop) {
    arrangePop.addEventListener("click", (e) => e.stopPropagation());
    if (arrangeCloseBtn) arrangeCloseBtn.addEventListener("click", () => { arrangePop.hidden = true; });
    if (arrangeResetBtn) {
      arrangeResetBtn.addEventListener("click", () => {
        applyToolbarOrder(DEFAULT_CTRL_ORDER, true);
        showToast("Toolbar order reset to default");
      });
    }
  }

  // Direct pointer drag-and-drop reordering on #ctrl-bar (horizontal), #more-pop (vertical), and #arrange-list (vertical)
  let ctrlDragSuppressClickUntil = 0;
  let ctrlDragSuppressEl = null;
  function attachToolbarDrag(containerEl, itemSelector, horizontal) {
    if (!containerEl) return;
    let st = null;
    const clearDropIndicators = () => {
      containerEl.querySelectorAll(".ctrl-drop-before, .ctrl-drop-after, .drop-before, .drop-after").forEach((el) => {
        el.classList.remove("ctrl-drop-before", "ctrl-drop-after", "drop-before", "drop-after");
      });
    };
    const beforeCls = horizontal || containerEl === morePop ? "ctrl-drop-before" : "drop-before";
    const afterCls = horizontal || containerEl === morePop ? "ctrl-drop-after" : "drop-after";
    const dragCls = containerEl === arrangeListEl ? "dragging" : "ctrl-dragging";

    const cleanup = () => {
      if (!st) return;
      st.itemEl.classList.remove(dragCls);
      clearDropIndicators();
      document.body.classList.remove("ctrl-reordering");
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      st = null;
    };

    const onMove = (e) => {
      if (!st || e.pointerId !== st.pointerId) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (!st.active) {
        if (Math.hypot(dx, dy) < 6) return;
        st.active = true;
        st.itemEl.classList.add(dragCls);
        document.body.classList.add("ctrl-reordering");
        if (containerEl === ctrlBarEl) closeAllPopovers();
      }
      e.preventDefault();
      clearDropIndicators();
      const siblings = Array.from(containerEl.querySelectorAll(`:scope > ${itemSelector}`)).filter((el) => {
        if (el === st.itemEl) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (!siblings.length) { st.targetId = null; return; }
      let bestEl = null;
      let bestAfter = false;
      let bestDist = Infinity;
      for (let i = 0; i < siblings.length; i++) {
        const el = siblings[i];
        const r = el.getBoundingClientRect();
        const mid = horizontal ? (r.left + r.width / 2) : (r.top + r.height / 2);
        const pos = horizontal ? e.clientX : e.clientY;
        const dist = Math.abs(pos - mid);
        if (dist < bestDist) {
          bestDist = dist;
          bestEl = el;
          bestAfter = pos > mid;
        }
      }
      if (bestEl && bestEl.dataset.ctrlId) {
        st.targetId = bestEl.dataset.ctrlId;
        st.placeAfter = bestAfter;
        bestEl.classList.add(bestAfter ? afterCls : beforeCls);
      } else {
        st.targetId = null;
      }
    };

    const onUp = (e) => {
      if (!st || e.pointerId !== st.pointerId) return;
      const wasActive = st.active;
      const dragItemEl = st.itemEl;
      const srcId = st.srcId;
      const targetId = st.targetId;
      const placeAfter = st.placeAfter;
      cleanup();
      if (wasActive) {
        ctrlDragSuppressClickUntil = performance.now() + 350;
        ctrlDragSuppressEl = dragItemEl;
        if (srcId && targetId && srcId !== targetId) {
          moveToolbarItem(srcId, targetId, placeAfter);
        }
      }
    };

    const onCancel = (e) => {
      if (!st || e.pointerId !== st.pointerId) return;
      cleanup();
    };

    containerEl.addEventListener("pointerdown", (e) => {
      ctrlDragSuppressClickUntil = 0;
      ctrlDragSuppressEl = null;
      if (e.button !== 0 || IS_EMBED || (typeof isAndroidApp === "function" && isAndroidApp())) return;
      if (containerEl === ctrlBarEl && e.target.closest(".pop-menu")) return;
      if (containerEl === morePop && e.target.closest("#more-pop-footer")) return;
      if (e.target.closest("select, input, textarea")) return;
      const itemEl = e.target.closest(itemSelector);
      if (!itemEl || itemEl.parentNode !== containerEl || !itemEl.dataset.ctrlId) return;
      st = {
        pointerId: e.pointerId,
        itemEl,
        srcId: itemEl.dataset.ctrlId,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
        targetId: null,
        placeAfter: false,
      };
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onCancel, true);
    });

    containerEl.addEventListener("click", (e) => {
      if (ctrlDragSuppressEl && performance.now() < ctrlDragSuppressClickUntil && ctrlDragSuppressEl.contains(e.target)) {
        ctrlDragSuppressEl = null;
        ctrlDragSuppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  attachToolbarDrag(ctrlBarEl, ".ctrl-item", true);
  attachToolbarDrag(morePop, ".ctrl-item", false);
  attachToolbarDrag(arrangeListEl, ".arrange-row", false);

  if (ctrlBarEl) {
    ctrlBarEl.addEventListener("contextmenu", (e) => {
      if (IS_EMBED || (typeof isAndroidApp === "function" && isAndroidApp())) return;
      if (e.target.closest(".pop-menu")) return;
      if (!e.target.closest(".ctrl-item, #more-btn")) return;
      e.preventDefault();
      e.stopPropagation();
      openArrangeToolbarPop();
    });
  }

  window.__mtgToolbarOrder = () => ({
    order: currentToolbarOrderIds(),
    onBar: ctrlBarEl ? Array.from(ctrlBarEl.querySelectorAll(":scope > .ctrl-item")).map((el) => el.dataset.ctrlId) : [],
    inMore: morePop ? Array.from(morePop.querySelectorAll(":scope > .ctrl-item")).map((el) => el.dataset.ctrlId) : [],
    isCustom: !isDefaultToolbarOrder(),
  });

  if (typeof ResizeObserver !== "undefined" && headerTopEl) {
    const hdrRo = new ResizeObserver(() => scheduleHeaderOverflow(false));
    hdrRo.observe(headerTopEl);
    if (headerTitleEl) hdrRo.observe(headerTitleEl);
    if (liveBtn) hdrRo.observe(liveBtn);
  }
  window.addEventListener("resize", () => scheduleHeaderOverflow(false));
  applyToolbarOrder(lsGet("tv.toolbarOrder", null), false);

  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".pop-wrap") && !e.target.closest("#db-vis-pop") && !e.target.closest(".ctx-menu") && !e.target.closest("#magnet-pop") && !e.target.closest("#pattern-pop") && !e.target.closest("#arrange-pop")) closeAllPopovers();
    if (openNoteId && !e.target.closest("#note-pop") && !e.target.closest("#draw-bar") && !e.target.closest("#db-vis-pop") && !e.target.closest("#chart") && !e.target.closest("#nl-confirm-modal")) {
      closeNotePopover(true);
    }
  });

  // Chart Type 1-click toggle switch (Hollow Candles <-> Line)
  const CTYPE_NAMES = { hollow: "Hollow Candles", line: "Line" };
  function syncChartTypeUi() {
    if (!ctypeBtn) return;
    const isLine = chartType === "line";
    ctypeBtn.classList.toggle("active", isLine);
    ctypeBtn.classList.toggle("is-line", isLine);
    ctypeBtn.setAttribute("aria-pressed", String(isLine));
    const curLbl = t(CTYPE_NAMES[chartType] || "Hollow Candles");
    const nextLbl = t(isLine ? "Hollow Candles" : "Line");
    ctypeBtn.title = isZh()
      ? `图表类型：${curLbl} \u00b7 点击切换到${nextLbl}`
      : `Chart style: ${curLbl} \u00b7 Click to switch to ${nextLbl}`;
  }
  function setChartType(nextType) {
    const norm = normalizeChartType(nextType);
    if (chartType === norm) { syncChartTypeUi(); return; }
    chartType = norm;
    lsSet("tv.chartType", chartType);
    syncChartTypeUi();
    scheduleDraw(true);
    if (typeof syncAndroidChartBar === "function") syncAndroidChartBar();
  }
  function toggleChartType() {
    setChartType(chartType === "line" ? "hollow" : "line");
  }
  if (ctypeBtn) {
    ctypeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeAllPopovers();
      toggleChartType();
    });
  }
  syncChartTypeUi();

  // Indicators (Fx) popover
  function syncFxUi() {
    fxPop.querySelectorAll("input[data-ind]").forEach((cb) => { cb.checked = Boolean(ind[cb.dataset.ind]); });
    syncButtons();
  }
  fxBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = fxPop.hidden;
    if (open) dockPopoverIfOverflowed(fxPop);
    closeAllPopovers(open ? fxPop : null);
    fxPop.hidden = !open;
    fxBtn.setAttribute("aria-expanded", String(open));
  });
  fxPop.querySelectorAll("input[data-ind]").forEach((cb) => cb.addEventListener("change", () => {
    const key = cb.dataset.ind;
    const val = cb.checked;
    Object.assign(ind, lsMergeObj("tv.ind", { [key]: val }, DEFAULT_IND));
    if (key === "vol") {
      if (!val && maximizedPane === "vol") maximizedPane = null;
      else if (val && paneMinimized.vol) {
        paneMinimized.vol = false;
        savePaneMinimized({ vol: false });
      }
    }
    recomputeExtraIndicators();
    syncFxUi();
    scheduleDraw();
  }));
  document.getElementById("reset-panes-btn").addEventListener("click", () => {
    paneFracs = { ...DEFAULT_PANE_FRACS };
    lsSet("tv.paneFracs", paneFracs);
    resetPaneWindowStates();
    closeAllPopovers();
    scheduleDraw();
  });

  // Projected Candles popover
  function roundProjPctDisplay(v) {
    if (Math.abs(v) < 1e-9) return 0;
    const dec = Math.abs(v) >= 1 ? 2 : Math.abs(v) >= 0.1 ? 3 : 4;
    return Number(v.toFixed(dec));
  }
  function fmtProjPct(v) {
    const s = roundProjPctDisplay(v);
    return (s > 0 ? "+" : "") + String(s) + "%";
  }
  function fmtProjTarget(v) {
    if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) return "flat";
    return activeSymbol ? fmtPrice(v, v) : String(v);
  }
  function fmtProjInputPrice(v) {
    if (!Number.isFinite(v) || v <= 0) return "";
    const abs = Math.abs(v);
    const dec = (activeSymbol && typeof activeSymbol.dec === "number")
      ? activeSymbol.dec
      : abs >= 10 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 4 : 6;
    return String(Number(v.toFixed(dec)));
  }
  let projPtsRowKey = "";
  let projPtsRows = [];
  let projPtPriceTimer = null;
  let projPtPendingCommit = null;
  function flushProjPtPriceInput() {
    if (projPtPriceTimer) {
      clearTimeout(projPtPriceTimer);
      projPtPriceTimer = null;
    }
    const fn = projPtPendingCommit;
    projPtPendingCommit = null;
    if (fn) fn(false);
  }
  function commitProjPivotBar(pi, rawVal, forceInputs = false) {
    flushProjTargetInput();
    const eff = projForTf(timeframe);
    if (!eff.pivots || pi < 0 || pi >= eff.pivots.length - 1) return;
    const need = eff.pivots.length - 1;
    const minK = (pi === 0 ? 0 : eff.pivots[pi - 1].k) + 1;
    const maxK = (pi === need - 1 ? eff.rawCount : eff.pivots[pi + 1].k) - 1;
    const v = Math.round(Number(rawVal));
    if (!Number.isFinite(v)) { if (forceInputs) syncProjUi(true); return; }
    if (!forceInputs && (v < minK || v > maxK)) return;
    const kClamped = Math.max(minK, Math.min(maxK, v));
    if (kClamped === eff.pivots[pi].k) { if (forceInputs) syncProjUi(true); return; }
    const nextPts = eff.pivots.slice(0, need).map((pv) => [pv.u, pv.p]);
    nextPts[pi][0] = Math.round((kClamped / eff.rawCount) * 10000) / 10000;
    applyProjection(projCount, projTarget, forceInputs, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, nextPts);
  }
  function commitProjPivotPrice(pi, rawVal, forceInputs = false) {
    flushProjTargetInput();
    const eff = projForTf(timeframe);
    const basePrice = currentProjBasePrice();
    if (!eff.pivots || pi < 0 || pi >= eff.pivots.length - 1 || !Number.isFinite(basePrice) || basePrice <= 0 || !eff.target || eff.target <= 0) {
      if (forceInputs) syncProjUi(true);
      return;
    }
    const logRatio = Math.log(eff.target / basePrice);
    if (!Number.isFinite(logRatio) || Math.abs(logRatio) < 1e-12) { if (forceInputs) syncProjUi(true); return; }
    const px = Number(rawVal);
    if (!Number.isFinite(px) || px <= 0) { if (forceInputs) syncProjUi(true); return; }
    const need = eff.pivots.length - 1;
    const nextP = Math.max(-50, Math.min(50, Math.round((Math.log(px / basePrice) / logRatio) * 10000) / 10000));
    const nextPts = eff.pivots.slice(0, need).map((pv) => [pv.u, pv.p]);
    nextPts[pi][1] = nextP;
    applyProjection(projCount, projTarget, forceInputs, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, nextPts);
  }
  function ensureProjPtsRows(waveSpec) {
    if (!projPtsListEl || !waveSpec || !waveSpec.pts) return;
    const need = waveSpec.pts.length - 1;
    const key = `${waveSpec.id}:${need}`;
    if (projPtsRowKey === key && projPtsRows.length === need) return;
    projPtsRowKey = key;
    projPtsRows = [];
    projPtsListEl.textContent = "";
    for (let i = 0; i < need; i++) {
      const lbl = waveSpec.pts[i][2];
      const row = document.createElement("div");
      row.className = "proj-pt-row";
      const badge = document.createElement("span");
      badge.className = "proj-pt-badge";
      badge.textContent = lbl;
      badge.title = `Wave ${lbl} turning point`;
      const barIn = document.createElement("input");
      barIn.type = "number";
      barIn.className = "proj-num proj-pt-bar";
      barIn.step = "1";
      barIn.dataset.ptIdx = String(i);
      barIn.dataset.ptField = "bar";
      barIn.setAttribute("aria-label", `Wave ${lbl} bar`);
      const pxIn = document.createElement("input");
      pxIn.type = "number";
      pxIn.className = "proj-num proj-pt-px";
      pxIn.min = "0";
      pxIn.step = "any";
      pxIn.dataset.ptIdx = String(i);
      pxIn.dataset.ptField = "price";
      pxIn.setAttribute("aria-label", `Wave ${lbl} price`);

      barIn.addEventListener("input", () => {
        if (barIn.value !== "") commitProjPivotBar(i, barIn.value, false);
      });
      barIn.addEventListener("change", () => {
        if (barIn.value !== "") commitProjPivotBar(i, barIn.value, true);
        else syncProjUi(true);
      });
      pxIn.addEventListener("input", () => {
        if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
        const val = pxIn.value.trim();
        if (val === "") { projPtPendingCommit = null; return; }
        const commitFn = (fi) => commitProjPivotPrice(i, pxIn.value.trim(), fi);
        projPtPendingCommit = commitFn;
        projPtPriceTimer = setTimeout(() => {
          projPtPriceTimer = null;
          projPtPendingCommit = null;
          commitFn(false);
        }, 280);
      });
      pxIn.addEventListener("change", () => {
        if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
        projPtPendingCommit = null;
        if (pxIn.value.trim() !== "") commitProjPivotPrice(i, pxIn.value.trim(), true);
        else syncProjUi(true);
      });
      for (const inp of [barIn, pxIn]) {
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
            projPtPendingCommit = null;
            syncProjUi(true);
            closeAllPopovers();
            projCfgBtn.focus();
          } else if (e.key === "Enter") {
            if (inp === barIn && barIn.value !== "") commitProjPivotBar(i, barIn.value, true);
            else if (inp === pxIn && pxIn.value.trim() !== "") {
              if (projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; }
              projPtPendingCommit = null;
              commitProjPivotPrice(i, pxIn.value.trim(), true);
            } else syncProjUi(true);
          }
        });
      }

      row.append(badge, barIn, pxIn);
      projPtsListEl.appendChild(row);
      projPtsRows.push({ badge, barIn, pxIn });
    }
  }
  function syncProjUi(forceInputs = false) {
    const eff = projForTf(timeframe);
    const isOn = projEnabled && projCount > 0;
    const disabled = !projEnabled;
    const hasTarget = projTarget !== null || projLegacyPct !== 0;
    const dispTarget = eff.target;
    const basePrice = currentProjBasePrice();
    if (projPopHdr) projPopHdr.textContent = replayBlind ? "Projected \u00b7 HIDDEN" : (activeSymbol ? `Projected \u00b7 ${activeSymbol.label}` : "Projected Candles");
    if (forceInputs || document.activeElement !== projCountIn) projCountIn.value = String(eff.count);
    if (forceInputs || (document.activeElement !== projTargetIn && !projTargetTimer)) {
      if (dispTarget === null) projTargetIn.value = "";
      else if (projTarget !== null) projTargetIn.value = String(projTarget);
      else projTargetIn.value = String(Number(dispTarget.toPrecision(8)));
    }
    projTargetIn.placeholder = Number.isFinite(basePrice) && basePrice > 0
      ? String(Number(basePrice.toPrecision(6)))
      : "Current";
    projToggleBtn.setAttribute("aria-checked", String(isOn));
    projToggleTxt.textContent = isOn ? "On" : "Off";
    projBodyEl.classList.toggle("is-off", disabled);
    projCountIn.disabled = disabled;
    projTargetIn.disabled = disabled;
    if (projTargetClrBtn) projTargetClrBtn.disabled = disabled || dispTarget === null;
    projDecBtn.disabled = disabled || eff.count <= 0;
    projIncBtn.disabled = disabled || eff.count >= MAX_PROJ_BARS;
    projPop.querySelectorAll("[data-pcount]").forEach((b) => {
      b.disabled = disabled;
      b.classList.toggle("active", Number(b.dataset.pcount) === eff.count);
    });
    const waveSpec = projWaveSpec(projWave);
    if (projWaveHintEl) projWaveHintEl.textContent = waveSpec.kind;
    projPop.querySelectorAll("[data-pwave]").forEach((b) => {
      b.disabled = disabled;
      b.classList.toggle("active", b.dataset.pwave === waveSpec.id);
    });
    if (projPtsSecEl) {
      const showPtsSec = Boolean(waveSpec.pts && projCount > 0);
      projPtsSecEl.hidden = !showPtsSec;
      if (showPtsSec) {
        if (projPtsResetBtn) projPtsResetBtn.disabled = disabled || !eff.wavePts;
        const canEditPts = Boolean(eff.pivots && Math.abs(eff.pct) >= 1e-12 && eff.target !== null && Number.isFinite(basePrice) && basePrice > 0);
        if (projPtsColsEl) projPtsColsEl.hidden = !canEditPts;
        if (projPtsListEl) projPtsListEl.hidden = !canEditPts;
        if (canEditPts) {
          const need = eff.pivots.length - 1;
          const firstLbl = eff.pivots[0].label;
          const lastLbl = eff.pivots[need - 1].label;
          const endLbl = eff.pivots[need].label;
          if (projPtsHintEl) projPtsHintEl.textContent = `Drag ${firstLbl}\u2013${lastLbl} on chart or edit below (start & ${endLbl} fixed)`;
          ensureProjPtsRows(waveSpec);
          const logRatio = Math.log(eff.target / basePrice);
          for (let i = 0; i < need && i < projPtsRows.length; i++) {
            const pv = eff.pivots[i];
            const { barIn, pxIn } = projPtsRows[i];
            const minK = (i === 0 ? 0 : eff.pivots[i - 1].k) + 1;
            const maxK = (i === need - 1 ? eff.rawCount : eff.pivots[i + 1].k) - 1;
            barIn.min = String(minK);
            barIn.max = String(maxK);
            barIn.disabled = disabled || minK > maxK;
            pxIn.disabled = disabled;
            if (forceInputs || document.activeElement !== barIn) barIn.value = String(pv.k);
            const pvPrice = basePrice * Math.exp(Math.max(-20, Math.min(20, logRatio * pv.p)));
            if (forceInputs || (document.activeElement !== pxIn && !projPtPriceTimer)) {
              pxIn.value = fmtProjInputPrice(pvPrice);
            }
          }
        } else if (projPtsHintEl) {
          if (eff.waveTooShort) projPtsHintEl.textContent = `Set at least ${waveSpec.minBars} bars to adjust turning points`;
          else if (eff.waveResampled) projPtsHintEl.textContent = `Switch to ${projBaseTf} or finer to adjust turning points`;
          else projPtsHintEl.textContent = "Set target price above/below current to adjust points";
        }
      }
    }
    const isCustom = projCount !== DEFAULT_PROJ_COUNT || hasTarget || waveSpec.id !== DEFAULT_PROJ_WAVE || Boolean(projWavePts) || (projCount > 0 && projBaseTf !== DEFAULT_TIMEFRAME);
    projBtn.classList.toggle("active", isOn);
    projBtn.setAttribute("aria-pressed", String(isOn));
    projCfgBtn.classList.toggle("custom", isCustom);
    const srcTag = eff.scaled ? ` · from ${projCount}×${projBaseTf}` : "";
    const waveTag = waveSpec.id !== DEFAULT_PROJ_WAVE ? ` · ${waveSpec.label}` : "";
    const tgtShort = hasTarget
      ? (eff.target !== null ? ` → ${fmtProjTarget(eff.target)}` : ` · ${fmtProjPct(projLegacyPct)}`)
      : " · flat";
    const hasWave = Boolean(eff.pivots || eff.waveResampled);
    const scaleTag = eff.capped ? " (max)" : eff.underOne ? " (<1 bar)" : eff.approx ? " (\u2248)" : "";
    projBtn.title = isOn
      ? `Projected candles: On (${eff.count}${tgtShort}${waveTag}${Math.abs(eff.pct) >= 1e-9 ? ` · ${hasWave ? "avg " : ""}${fmtProjPct(eff.pct)}/bar` : ""}${srcTag}) · Click to hide`
      : projCount > 0
        ? `Projected candles: Off (saved ${eff.count}${tgtShort}${waveTag}${srcTag}) · Click to show`
        : "Projected candles: Off · Click to show";
    const barWord = eff.count === 1 ? "bar" : "bars";
    const srcNote = eff.scaled ? ` · from ${projCount}×${projBaseTf}${scaleTag}` : "";
    const savedTgtDesc = hasTarget
      ? (eff.target !== null ? ` → ${fmtProjTarget(eff.target)}` : ` (${fmtProjPct(projLegacyPct)})`)
      : " (flat)";
    if (!projEnabled && projCount > 0) {
      projMetaEl.textContent = `Off · saved: ${eff.count} ${barWord}${savedTgtDesc}${waveTag}${srcNote}`;
    } else if (projCount === 0) {
      projMetaEl.textContent = "0 bars · hidden";
    } else if (eff.count === 0) {
      projMetaEl.textContent = `0 bars on ${timeframe} · < 1 bar${srcNote}`;
    } else if (Math.abs(eff.pct) < 1e-9) {
      projMetaEl.textContent = waveSpec.id === DEFAULT_PROJ_WAVE
        ? `${eff.count} ${barWord} · flat (0%)${srcNote}`
        : `${eff.count} ${barWord} · flat${waveTag} (set target)${srcNote}`;
    } else if (eff.capped && eff.target !== null) {
      const shortNote = eff.waveTooShort ? ` · ${waveSpec.short} needs \u2265${waveSpec.minBars}` : "";
      projMetaEl.textContent = hasWave
        ? `${eff.count} ${barWord}${waveTag} · to ${fmtProjTarget(eff.target)}${srcNote}`
        : `${eff.count} ${barWord} · ${fmtProjPct(eff.pct)}/bar · to ${fmtProjTarget(eff.target)}${shortNote}${srcNote}`;
    } else {
      const total = (Math.pow(Math.max(1e-12, 1 + eff.pct / 100), eff.count) - 1) * 100;
      const tStr = (total > 0 ? "+" : "") + total.toFixed(Math.abs(total) >= 100 ? 0 : 1) + "%";
      const shortNote = eff.waveTooShort ? ` · ${waveSpec.short} needs \u2265${waveSpec.minBars}` : "";
      projMetaEl.textContent = hasWave
        ? `${eff.count} ${barWord}${waveTag} (${tStr} net · avg ${fmtProjPct(eff.pct)}/bar)${srcNote}`
        : `${eff.count} ${barWord} · ${fmtProjPct(eff.pct)}/bar (${tStr} total)${shortNote}${srcNote}`;
    }
  }
  function applyProjection(nextCount, nextTarget, forceInputs = false, nextEnabled = projEnabled, nextBaseTf = timeframe, preserveLegacyPct = false, nextWave = projWave, nextWavePts = undefined) {
    if (forceInputs && projTargetTimer) { clearTimeout(projTargetTimer); projTargetTimer = null; }
    if (forceInputs && projPtPriceTimer) { clearTimeout(projPtPriceTimer); projPtPriceTimer = null; projPtPendingCommit = null; }
    const c = Math.max(0, Math.min(MAX_PROJ_BARS, Math.round(Number(nextCount))));
    const rawT = nextTarget === null || nextTarget === undefined || nextTarget === "" ? null : Number(nextTarget);
    const cleanT = rawT !== null && Number.isFinite(rawT) && rawT > 0 ? rawT : null;
    const legP = preserveLegacyPct && cleanT === null ? projLegacyPct : 0;
    const en = Boolean(nextEnabled);
    const tf = typeof nextBaseTf === "string" && TF_META[nextBaseTf] ? nextBaseTf : timeframe;
    const wv = projWaveSpec(nextWave).id;
    const wp = nextWavePts === undefined
      ? (wv !== projWave ? null : normalizeProjWavePts(wv, projWavePts))
      : normalizeProjWavePts(wv, nextWavePts);
    const prevEff = activeProjCount();
    const changed = c !== projCount || cleanT !== projTarget || legP !== projLegacyPct || en !== projEnabled || tf !== projBaseTf || wv !== projWave || !projWavePtsEqual(wp, projWavePts);
    projCount = c;
    projTarget = cleanT;
    projLegacyPct = legP;
    projEnabled = en;
    projBaseTf = tf;
    projWave = wv;
    projWavePts = wp;
    if (changed) {
      const symId = activeSymbol ? activeSymbol.id : DEFAULT_SYMBOL;
      const entry = legP !== 0
        ? { enabled: projEnabled, count: projCount, pct: legP, tf: projBaseTf }
        : { enabled: projEnabled, count: projCount, target: projTarget, tf: projBaseTf };
      if (projWave !== DEFAULT_PROJ_WAVE) entry.wave = projWave;
      if (projWavePts) entry.wavePts = projWavePts;
      const stored = lsGet("tv.proj", null);
      const next = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
      next[symId] = entry;
      projBySym[symId] = { enabled: projEnabled, count: projCount, target: projTarget, legacyPct: legP, wave: projWave, wavePts: projWavePts, tf: projBaseTf };
      if (lsSet("tv.proj", next, { skipServer: true })) {
        queueServerMerge("tv.proj", { [symId]: entry });
      }
      if (REAL_N > 0 && (prevEff > 0 || activeProjCount() > 0)) {
        rebuildTimeframe();
      }
      scheduleDraw();
    }
    syncProjUi(forceInputs);
  }
  function commitProjTargetInput(forceInputs = false) {
    if (projTargetTimer) { clearTimeout(projTargetTimer); projTargetTimer = null; }
    if (!projTargetIn) return;
    const raw = projTargetIn.value.trim();
    const cur = projForTf();
    if (raw === "") {
      if (projTarget !== null || projLegacyPct !== 0) applyProjection(cur.count, null, forceInputs);
      else if (forceInputs) syncProjUi(true);
      return;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) {
      if (forceInputs) syncProjUi(true);
      return;
    }
    if (cur.target !== null && Math.abs(v - cur.target) <= 1e-12 && projBaseTf === timeframe && projLegacyPct === 0) {
      if (forceInputs) syncProjUi(true);
      return;
    }
    applyProjection(cur.count, v, forceInputs);
  }
  function flushProjTargetInput() {
    if (projTargetTimer) commitProjTargetInput(false);
    if (projPtPriceTimer) flushProjPtPriceInput();
  }
  function toggleProjection() {
    flushProjTargetInput();
    const nextOn = !(projEnabled && projCount > 0);
    if (nextOn && projCount === 0) {
      applyProjection(DEFAULT_PROJ_COUNT, projTarget, true, true, timeframe, true);
    } else {
      applyProjection(projCount, projTarget, true, nextOn, projBaseTf, true);
    }
  }
  projBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleProjection();
  });
  projToggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleProjection();
  });
  projCfgBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = projPop.hidden;
    if (open) dockPopoverIfOverflowed(projPop);
    closeAllPopovers(open ? projPop : null);
    projPop.hidden = !open;
    projCfgBtn.setAttribute("aria-expanded", String(open));
    if (open) syncProjUi(true);
  });
  projDecBtn.addEventListener("click", () => { flushProjTargetInput(); const cur = projForTf(); applyProjection(cur.count - 1, cur.target, true); });
  projIncBtn.addEventListener("click", () => { flushProjTargetInput(); const cur = projForTf(); applyProjection(cur.count + 1, cur.target, true); });
  projCountIn.addEventListener("input", () => {
    const v = Number(projCountIn.value);
    if (projCountIn.value !== "" && Number.isFinite(v)) {
      const cur = projForTf();
      applyProjection(v, cur.target, false);
    }
  });
  projCountIn.addEventListener("change", () => syncProjUi(true));
  projTargetIn.addEventListener("input", () => {
    if (projTargetTimer) clearTimeout(projTargetTimer);
    if (projTargetIn.value.trim() === "") {
      commitProjTargetInput(false);
      return;
    }
    projTargetTimer = setTimeout(() => {
      projTargetTimer = null;
      commitProjTargetInput(false);
    }, 350);
  });
  projTargetIn.addEventListener("change", () => commitProjTargetInput(true));
  if (projTargetClrBtn) projTargetClrBtn.addEventListener("click", () => {
    const cur = projForTf();
    applyProjection(cur.count, null, true);
  });
  for (const inp of [projCountIn, projTargetIn]) {
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); if (projTargetTimer) { clearTimeout(projTargetTimer); projTargetTimer = null; } syncProjUi(true); closeAllPopovers(); projCfgBtn.focus(); }
      else if (e.key === "Enter") { if (inp === projTargetIn) commitProjTargetInput(true); else syncProjUi(true); closeAllPopovers(); }
    });
  }

  // MA Periods popover
  let maEditTf = timeframe;
  const maRowCtrls = [];
  function maUnitShort(tf) {
    const meta = TF_META[tf];
    if (!meta || meta.step > 1) return "bars";
    const map = { hour: "h", day: "d", week: "w", month: "mo", year: "yr" };
    return map[meta.unit] || "bars";
  }
  function populateMaTfSelect() {
    if (!maTfSel) return;
    maTfSel.innerHTML = "";
    for (const grp of MA_TF_GROUPS) {
      const og = document.createElement("optgroup");
      og.label = grp.label;
      for (const tf of grp.tfs) {
        const opt = document.createElement("option");
        opt.value = tf;
        opt.textContent = isMaTfCustom(tf) ? `${tf} \u2022` : tf;
        og.appendChild(opt);
      }
      maTfSel.appendChild(og);
    }
    maTfSel.value = maEditTf;
  }
  function refreshMaTfOptionLabels() {
    if (!maTfSel) return;
    for (const opt of maTfSel.querySelectorAll("option")) {
      const tf = opt.value;
      opt.textContent = isMaTfCustom(tf) ? `${tf} \u2022` : tf;
    }
    maTfSel.value = maEditTf;
  }
  function refreshActiveMaChartIfNeeded(touchedTfs) {
    if (touchedTfs.includes(timeframe)) {
      recomputeMas();
      syncButtons();
      scheduleDraw();
    } else {
      syncButtons();
    }
  }
  function syncMaPopUi(forceInputs = false) {
    if (!maPop || !supportsMa(maEditTf)) return;
    const periods = getMaPeriods(maEditTf);
    const defaults = defaultMaPeriodsFor(maEditTf);
    const grp = maGroupForTf(maEditTf);
    const unit = maUnitShort(maEditTf);
    const meta = TF_META[maEditTf];
    refreshMaTfOptionLabels();
    for (let k = 0; k < maRowCtrls.length; k++) {
      const { inp, dec, inc, unitEl } = maRowCtrls[k];
      const p = periods[k];
      if (forceInputs || document.activeElement !== inp) inp.value = String(p);
      inp.placeholder = String(defaults[k]);
      dec.disabled = p <= MA_MIN_PERIOD;
      inc.disabled = p >= MA_MAX_PERIOD;
      unitEl.textContent = unit;
      unitEl.title = meta.step === 1 ? `${p} ${meta.unit}${p === 1 ? "" : "s"}` : `${p} bars (${fmtUsd0.format(p * meta.step)} ${meta.unit}s)`;
    }
    if (maApplyGrpBtn) {
      const sameAsGrp = grp.tfs.every((tf) => getMaPeriods(tf).every((p, k) => p === periods[k]));
      maApplyGrpBtn.textContent = `Apply to ${grp.short}`;
      maApplyGrpBtn.disabled = sameAsGrp;
      maApplyGrpBtn.title = `Copy ${maEditTf} periods to ${grp.tfs.join(", ")}`;
    }
    const cust = isMaTfCustom(maEditTf);
    if (maResetTfBtn) {
      maResetTfBtn.textContent = `Reset ${maEditTf}`;
      maResetTfBtn.disabled = !cust;
      maResetTfBtn.title = `Reset ${maEditTf} to ${defaults.join(", ")}`;
    }
    if (maMetaEl) {
      const cal = isDailyMaTf(maEditTf) ? (isFiveDaySymbol() ? "5d/wk" : "7d/wk") : "";
      const prefix = cal ? (maEditTf === timeframe ? cal : `${maEditTf} ${cal}`) : (maEditTf === timeframe ? "active TF" : `editing ${maEditTf}`);
      maMetaEl.textContent = `${prefix} \u00b7 default ${defaults.join("/")}`;
    }
    const totalCust = countCustomMaTfs();
    if (maResetAllSep && maResetAllBtn) {
      maResetAllSep.hidden = totalCust === 0;
      maResetAllBtn.hidden = totalCust === 0;
      if (maCustomCntEl) maCustomCntEl.textContent = `${totalCust} custom`;
    }
  }
  function setMaPeriod(tf, idx, rawVal, forceInputs = false) {
    if (!supportsMa(tf)) return;
    const cur = getMaPeriods(tf);
    const prev = cur[idx];
    const next = clampMaPeriod(rawVal, prev);
    if (next !== prev) {
      const updated = cur.slice();
      updated[idx] = next;
      setMaPeriodsFor(tf, updated);
      saveMaPeriods([maStoreKey(tf)]);
      refreshActiveMaChartIfNeeded([tf]);
    }
    syncMaPopUi(forceInputs);
  }
  if (maRowsEl && maCfgBtn && maPop) {
    populateMaTfSelect();
    for (let k = 0; k < MAS.length; k++) {
      const ma = MAS[k];
      const row = document.createElement("div");
      row.className = "ma-cfg-row";
      const lbl = document.createElement("span");
      lbl.className = "ma-cfg-lbl";
      const sw = document.createElement("span");
      sw.className = "ma-swatch";
      sw.style.background = ma.color;
      const nm = document.createElement("span");
      nm.textContent = ma.name;
      lbl.append(sw, nm);

      const ctrl = document.createElement("div");
      ctrl.className = "proj-ctrl";
      const dec = document.createElement("button");
      dec.type = "button";
      dec.className = "proj-step";
      dec.setAttribute("aria-label", `Decrease ${ma.name} period`);
      dec.textContent = "\u2212";
      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = "proj-num wide";
      inp.min = String(MA_MIN_PERIOD);
      inp.max = String(MA_MAX_PERIOD);
      inp.step = "1";
      inp.dataset.maIdx = String(k);
      inp.setAttribute("aria-label", `${ma.name} period`);
      const inc = document.createElement("button");
      inc.type = "button";
      inc.className = "proj-step";
      inc.setAttribute("aria-label", `Increase ${ma.name} period`);
      inc.textContent = "+";
      const unitEl = document.createElement("span");
      unitEl.className = "ma-cfg-unit";

      dec.addEventListener("click", () => setMaPeriod(maEditTf, k, getMaPeriods(maEditTf)[k] - 1, true));
      inc.addEventListener("click", () => setMaPeriod(maEditTf, k, getMaPeriods(maEditTf)[k] + 1, true));
      inp.addEventListener("input", () => {
        if (inp.value === "") return;
        const v = Number(inp.value);
        if (Number.isFinite(v) && v >= MA_MIN_PERIOD && v <= MA_MAX_PERIOD) {
          setMaPeriod(maEditTf, k, v, false);
        }
      });
      inp.addEventListener("change", () => {
        if (inp.value !== "") setMaPeriod(maEditTf, k, Number(inp.value), true);
        else syncMaPopUi(true);
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { e.stopPropagation(); syncMaPopUi(true); closeAllPopovers(); maCfgBtn.focus(); }
        else if (e.key === "Enter") {
          if (inp.value !== "") setMaPeriod(maEditTf, k, Number(inp.value), true);
          else syncMaPopUi(true);
          closeAllPopovers();
        }
      });

      ctrl.append(dec, inp, inc);
      row.append(lbl, ctrl, unitEl);
      maRowsEl.appendChild(row);
      maRowCtrls.push({ inp, dec, inc, unitEl });
    }
    maTfSel.addEventListener("change", () => {
      if (supportsMa(maTfSel.value)) {
        maEditTf = maTfSel.value;
        syncMaPopUi(true);
      }
    });
    maApplyGrpBtn.addEventListener("click", () => {
      const grp = maGroupForTf(maEditTf);
      const src = getMaPeriods(maEditTf).slice();
      for (const tf of grp.tfs) setMaPeriodsFor(tf, src);
      saveMaPeriods(grp.tfs.map((tf) => maStoreKey(tf)));
      refreshActiveMaChartIfNeeded(grp.tfs);
      syncMaPopUi(true);
      const calTag = grp.key === "daily" ? ` (${isFiveDaySymbol() ? "5d/wk" : "7d/wk"})` : "";
      showToast(`Applied MA periods (${src.join("/")}) to ${grp.short}${calTag}`);
    });
    maResetTfBtn.addEventListener("click", () => {
      setMaPeriodsFor(maEditTf, null);
      saveMaPeriods([maStoreKey(maEditTf)]);
      refreshActiveMaChartIfNeeded([maEditTf]);
      syncMaPopUi(true);
    });
    maResetAllBtn.addEventListener("click", () => {
      const allTfs = Object.keys(DEFAULT_MA_PERIODS_BY_TF);
      for (const tf of allTfs) setMaPeriodsFor(tf, null);
      saveMaPeriods(allTfs.map((tf) => maStoreKey(tf)));
      refreshActiveMaChartIfNeeded(allTfs);
      syncMaPopUi(true);
      showToast("Reset all MA periods to defaults");
    });
    maCfgBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = maPop.hidden;
      if (open) dockPopoverIfOverflowed(maPop);
      closeAllPopovers(open ? maPop : null);
      maPop.hidden = !open;
      maCfgBtn.setAttribute("aria-expanded", String(open));
      if (open) {
        maEditTf = supportsMa(timeframe) ? timeframe : "1D";
        syncMaPopUi(true);
      }
    });
    syncMaPopUi(true);
  }
  projPop.querySelectorAll("[data-pcount]").forEach((b) => b.addEventListener("click", () => { flushProjTargetInput(); const cur = projForTf(); applyProjection(Number(b.dataset.pcount), cur.target, true); }));
  projPop.querySelectorAll("[data-pwave]").forEach((b) => b.addEventListener("click", () => {
    flushProjTargetInput();
    const spec = projWaveSpec(b.dataset.pwave);
    const cur = projForTf();
    if (Math.max(cur.count, cur.baseCount) < spec.minBars) {
      const nextCount = cur.count === 0 ? Math.max(DEFAULT_PROJ_COUNT, spec.minBars) : spec.minBars;
      applyProjection(nextCount, cur.target, true, true, timeframe, false, spec.id);
    } else {
      applyProjection(projCount, projTarget, true, projEnabled, projBaseTf, true, spec.id);
    }
  }));
  if (projPtsResetBtn) projPtsResetBtn.addEventListener("click", () => {
    flushProjTargetInput();
    applyProjection(projCount, projTarget, true, projEnabled, projBaseTf, projLegacyPct !== 0, projWave, null);
  });
  projResetBtn.addEventListener("click", () => applyProjection(DEFAULT_PROJ_COUNT, DEFAULT_PROJ_TARGET, true, DEFAULT_PROJ_ENABLED, timeframe, false, DEFAULT_PROJ_WAVE, null));
  syncProjUi(true);

  // Compare / overlay symbol
  async function loadCompareData(cmp) {
    const sym = cmp.sym;
    const cached = symbolCache.get(sym.id);
    if (cached && cached.daily.length > 0) {
      cmp.daily = cached.daily.slice();
      cmp.hourly = cached.hourly.slice();
      cmp.loading = false;
      renderComparePills(); scheduleDraw();
      return;
    }
    try {
      if (sym.provider === "index") {
        cmp.daily = buildIndexRows(sym.id);
        if (typeof ensureIndexDailyBackfill === "function") {
          const ok = await ensureIndexDailyBackfill(sym.id);
          if (ok) {
            const stIdx = symbolCache.get(sym.id);
            if (stIdx && stIdx.daily && stIdx.daily.length) cmp.daily = stIdx.daily.slice();
          }
        }
      } else if (sym.provider === "fng") {
        cmp.daily = await fetchFngRows(sym);
      } else if (sym.provider === "cnbc") {
        let rows = [];
        if (usesAltBars(sym)) {
          try {
            const altRes = await fetchAltBarsApi(sym.id, "daily");
            if (altRes && altRes.rows.length) rows = altRes.rows;
          } catch (_) {}
        }
        if (!rows.length) {
          const startStr = CNBC_DAILY_EARLIEST;
          const endIso = addDaysIso(utcTodayIso(), 2).replace(/-/g, "") + "000000";
          const { bars } = await fetchCnbcBars(sym.cnbcSym || sym.ticker, "1D", startStr, endIso, "EST5EDT");
          let pc = null;
          for (const b of bars) {
            const tt = String(b && b.tradeTime || "");
            if (tt.length < 8) continue;
            const c = parseCnbcNum(b.close);
            if (!Number.isFinite(c) || c <= 0) continue;
            const o = parseCnbcNum(b.open) > 0 ? parseCnbcNum(b.open) : (pc || c);
            rows.push([`${tt.slice(0, 4)}-${tt.slice(4, 6)}-${tt.slice(6, 8)}`, o, Math.max(o, c), Math.min(o, c), c, 0]);
            pc = c;
          }
          rows = sanitizeDailyRows(sym, rows);
          if (sym.kind === "fut" && rows.length && typeof maybeRepairCnbcFuturesDaily === "function") {
            rows = await maybeRepairCnbcFuturesDaily(sym, bars, rows);
          }
        }
        cmp.daily = rows;
      } else if (sym.provider === "qq") {
        cmp.daily = await fetchQqDailyChunk(sym.qqSym, "", typeof sym.volMult === "number" ? sym.volMult : 100);
      } else if (sym.provider === "hyperliquid" && typeof fetchHlCandles === "function") {
        cmp.daily = await fetchHlCandles(sym.hlCoin, "1d", 0, Date.now() + DAY_SEC * 1000);
      } else {
        // Coinbase: fetch latest ~3 years (4 chunks newest-first)
        const today = utcTodayIso();
        let cEnd = today;
        const rows = [];
        for (let i = 0; i < 4; i++) {
          const cStart = addDaysIso(cEnd, -(MAX_CANDLES_PER_REQ - 1));
          const payload = await fetchCoinbaseCandles(sym.id, DAY_SEC, tsFromDateIso(cStart), tsFromDateIso(cEnd), null, { healStale: true });
          const parsed = parseDailyPayload(payload, today);
          if (!parsed.length) break;
          rows.push(...parsed);
          cEnd = addDaysIso(cStart, -1);
          if (i < 3) await sleep(120);
        }
        rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        cmp.daily = rows;
      }
      if (isHourly(timeframe) && hasHourlyData(sym)) {
        await loadCompareHourly(cmp);
      }
    } catch (_) {
      showToast(`Could not load ${sym.label} for comparison`);
    }
    cmp.loading = false;
    renderComparePills(); scheduleDraw();
  }

  async function loadCompareHourly(cmp) {
    if (cmp.hourly.length > 0 || !hasHourlyData(cmp.sym)) return;
    try {
      const cur = nowHourTs();
      if (cmp.sym.provider === "index") {
        const res = await fetchCryptoIndexApi(cmp.sym.id, "hourly", 2500);
        if (res && Array.isArray(res.rows) && res.rows.length) {
          cmp.hourly = res.rows;
        }
      } else if (cmp.sym.provider === "cnbc") {
        let altLoaded = false;
        if (usesAltBars(cmp.sym)) {
          try {
            const altRes = await fetchAltBarsApi(cmp.sym.id, "hourly");
            if (altRes && altRes.rows.length) {
              cmp.hourly = altRes.rows;
              altLoaded = true;
            }
          } catch (_) {}
        }
        if (!altLoaded) {
          const { bars } = await fetchCnbcBars(cmp.sym.cnbcSym || cmp.sym.ticker, "1H", formatCnbcTs(cur - CNBC_HOURLY_CHUNK_SEC, true), formatCnbcTs(cur + HOUR_SEC, true), "UTC");
          const parsedCmpH = bars.map((b) => {
            const ts = Math.floor(Number(b.tradeTimeinMills) / (HOUR_SEC * 1000)) * HOUR_SEC;
            const c = parseCnbcNum(b.close);
            const oRaw = parseCnbcNum(b.open), hRaw = parseCnbcNum(b.high), lRaw = parseCnbcNum(b.low), vRaw = parseCnbcNum(b.volume);
            if (!Number.isFinite(ts) || !Number.isFinite(c) || c <= 0) return null;
            const o = Number.isFinite(oRaw) && oRaw > 0 ? oRaw : c;
            const h = Number.isFinite(hRaw) && hRaw > 0 ? Math.max(hRaw, o, c) : Math.max(o, c);
            const l = Number.isFinite(lRaw) && lRaw > 0 ? Math.min(lRaw, o, c) : Math.min(o, c);
            const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
            return [ts, o, h, l, c, v];
          }).filter(Boolean).sort((a, b) => a[0] - b[0]);
          cmp.hourly = sanitizeHourlyRows(cmp.sym, parsedCmpH);
        }
      } else if (cmp.sym.provider === "qq") {
        const resp = await fetch(`${QQ_HOURLY_API}?param=${encodeURIComponent(cmp.sym.qqSym)},m60,,500`);
        if (resp.ok) {
          const j = await resp.json();
          const sd = j?.data?.[cmp.sym.qqSym];
          const arr = Array.isArray(sd?.m60) ? sd.m60 : [];
          cmp.hourly = arr.map((b) => {
            const s = String(b?.[0] || "").replace(/\D/g, "");
            if (s.length < 12) return null;
            const ts = Math.round((Date.UTC(+s.slice(0,4), +s.slice(4,6)-1, +s.slice(6,8), +s.slice(8,10), +s.slice(10,12)) / 1000 - 9 * 3600) / HOUR_SEC) * HOUR_SEC;
            const c = Number(b[2]);
            return Number.isFinite(c) && c > 0 ? [ts, c, c, c, c, 0] : null;
          }).filter(Boolean).sort((a, b) => a[0] - b[0]);
        }
      } else if (cmp.sym.provider === "hyperliquid" && typeof fetchHlCandles === "function") {
        cmp.hourly = await fetchHlCandles(cmp.sym.hlCoin, "1h", (cur - 1500 * HOUR_SEC) * 1000, (cur + HOUR_SEC) * 1000);
      } else {
        const payload = await fetchCoinbaseCandles(cmp.sym.id, HOUR_SEC, cur - 299 * HOUR_SEC, cur, null, { healStale: true });
        cmp.hourly = parseHourlyPayload(payload, cur).sort((a, b) => a[0] - b[0]);
      }
      scheduleDraw();
    } catch (_) {}
  }

  const cmpValSpans = new Map();
  function syncCompareScaleUi() {
    const bar = document.getElementById("cmp-mode-bar");
    if (!bar) return;
    const isPctMode = scaleMode === "pct";
    bar.querySelectorAll("[data-cmpmode]").forEach((b) => {
      const act = (b.dataset.cmpmode === "pct") === isPctMode;
      b.classList.toggle("active", act);
    });
  }

  function renderComparePills() {
    cmpPillsEl.textContent = "";
    cmpValSpans.clear();
    if (compareList.length > 0 && !compareList.some((c) => c.sym.id === activeCompareAxisId)) {
      activeCompareAxisId = compareList[0].sym.id;
    } else if (compareList.length === 0) {
      activeCompareAxisId = null;
    }
    const showAxisHighlight = compareList.length > 1 && scaleMode !== "pct";
    for (const cmp of compareList) {
      const pill = document.createElement("span");
      const isAxisOwner = cmp.sym.id === activeCompareAxisId;
      pill.className = "cmp-pill" + (showAxisHighlight ? " clickable" : "") + (showAxisHighlight && isAxisOwner ? " axis-active" : "");
      if (showAxisHighlight && isAxisOwner) pill.style.borderColor = cmp.color;
      if (showAxisHighlight) {
        pill.title = isAxisOwner
          ? `${cmp.sym.label} scale is shown on the right secondary axis`
          : `Click to display ${cmp.sym.label} ticks on the secondary axis`;
        pill.addEventListener("click", (e) => {
          if (e.target && e.target.tagName === "BUTTON") return;
          activeCompareAxisId = cmp.sym.id;
          renderComparePills();
          scheduleDraw();
        });
      }
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = cmp.color;
      const nameEl = document.createElement("span");
      nameEl.textContent = `${cmp.sym.label}${cmp.loading ? "\u2026" : ""}`;
      const valEl = document.createElement("span");
      valEl.className = "cmp-val";
      cmpValSpans.set(cmp.sym.id, valEl);
      const x = document.createElement("button");
      x.type = "button"; x.textContent = "\u00d7"; x.title = `Remove ${cmp.sym.label}`;
      x.addEventListener("click", (e) => {
        e.stopPropagation();
        requestConfirm({
          title: "Remove comparison?",
          message: `Remove ${cmp.sym.label} from the chart comparison?`,
          okLabel: "Remove",
          triggerEl: x,
          onConfirm: () => removeCompareSymbol(cmp.sym.id),
        });
      });
      pill.append(dot, nameEl, valEl, x);
      cmpPillsEl.appendChild(pill);
    }
    cmpBtn.classList.toggle("active", compareList.length > 0);
    syncCompareScaleUi();
  }

  function addCompareSymbol(sym) {
    if (!sym || sym.id === activeSymbol.id || compareList.some((c) => c.sym.id === sym.id)) return;
    if (compareList.length >= 4) { showToast("Maximum 4 comparison symbols"); return; }
    const used = new Set(compareList.map((c) => c.color));
    const color = COMPARE_COLORS.find((c) => !used.has(c)) || COMPARE_COLORS[0];
    const cmp = { sym, color, daily: [], hourly: [], loading: true, autoScale: true, manualLo: 0, manualHi: 1, _map: null, _res: null, _mapTf: "", _mapLen: 0 };
    compareList.push(cmp);
    activeCompareAxisId = cmp.sym.id;
    renderComparePills();
    closeAllPopovers();
    scheduleDraw();
    loadCompareData(cmp);
  }

  function removeCompareSymbol(symId) {
    compareList = compareList.filter((c) => c.sym.id !== symId);
    if (activeCompareAxisId === symId) {
      activeCompareAxisId = compareList.length ? compareList[0].sym.id : null;
    }
    if (compareList.length === 0 && prevScaleBeforeCompare) {
      setScale(prevScaleBeforeCompare, false);
      prevScaleBeforeCompare = null;
    }
    renderComparePills();
    scheduleDraw();
  }

  const cmpModeBar = document.getElementById("cmp-mode-bar");
  if (cmpModeBar) {
    cmpModeBar.querySelectorAll("[data-cmpmode]").forEach((b) => {
      b.addEventListener("click", () => {
        if (b.dataset.cmpmode === "pct") {
          if (scaleMode !== "pct") {
            prevScaleBeforeCompare = scaleMode;
            setScale("pct", false);
          }
        } else {
          if (scaleMode === "pct") {
            const targetScale = prevScaleBeforeCompare && prevScaleBeforeCompare !== "pct"
              ? prevScaleBeforeCompare
              : (activeSymbol && activeSymbol.kind === "fng" ? "linear" : loadSavedScaleMode());
            prevScaleBeforeCompare = null;
            setScale(targetScale === "pct" ? "log" : targetScale, false);
          }
        }
        renderComparePills();
      });
    });
  }

  function renderCompareSearch() {
    ensureStocksParsed();
    const raw = cmpSearch.value.trim();
    cmpListEl.innerHTML = "";
    let pool = [];
    if (!raw) {
      pool = [...POPULAR_COINS.slice(0, 4), ...POPULAR_STOCKS.slice(0, 4), ...FX_POPULAR.slice(0, 3), ...FUT_POPULAR.slice(0, 4), COMMODITY_INDEX_DEFS[0], COMMODITY_INDEX_DEFS[3], ...US_INDEX_DEFS.slice(0, 3), US_INDEX_DEFS[US_INDEX_DEFS.length - 1], ...SENTIMENT_INDEX_DEFS, CRYPTO_BENCH_DEFS[0], CRYPTO_INST_INDEX_DEFS[0], DEFI_INDEX_DEFS[0], ...INDEX_DEFS.slice(0, 2)];
    } else {
      const u = raw.toUpperCase();
      const q = normNoDot(u), qDot = normQuery(u.replace(/[-$]/g, ".")), qBase = q.endsWith("USD") && q.length > 3 ? q.slice(0, -3) : q, qL = raw.toLowerCase();
      const seen = new Set();
      const scored = [];
      for (const arr of [SENTIMENT_INDEX_DEFS, CRYPTO_BENCH_DEFS, CRYPTO_INST_INDEX_DEFS, DEFI_INDEX_DEFS, INDEX_DEFS, US_INDEX_DEFS, COMMODITY_INDEX_DEFS, GLOBAL_INDEX_DEFS, POPULAR_COINS, HL_XYZ_POPULAR, POPULAR_STOCKS, POPULAR_HK_STOCKS, POPULAR_CN_STOCKS, FX_POPULAR, FUT_DEFS, allCoinbaseProducts, allHlXyzSymbols, allFx, allUsStocks, allHkStocks, allCnStocks]) {
        for (const s of arr) {
          if (seen.has(s.id)) continue;
          const sc = matchScore(s, q, qDot, qBase, qL, false);
          if (sc >= 0) { seen.add(s.id); scored.push({ s, sc, len: s.label.length }); }
        }
      }
      if ((u.startsWith("XYZ:") || u.startsWith("HL:")) && typeof getOrCreateDynamicHlXyz === "function") {
        const dynHl = getOrCreateDynamicHlXyz(u);
        if (dynHl && !seen.has(dynHl.id)) { seen.add(dynHl.id); scored.unshift({ s: dynHl, sc: -1, len: dynHl.label.length }); }
      }
      scored.sort((a, b) => a.sc - b.sc || a.len - b.len);
      pool = scored.slice(0, 40).map((x) => x.s);
    }
    for (const s of pool) {
      if (s.id === activeSymbol.id) continue;
      const b = document.createElement("button");
      b.type = "button"; b.className = "pop-item";
      const spId = document.createElement("span");
      spId.className = "sym-id"; spId.textContent = s.label;
      const spDesc = document.createElement("span");
      spDesc.className = "sym-desc"; spDesc.style.maxWidth = "150px"; spDesc.textContent = s.desc || s.source;
      b.append(spId, spDesc);
      b.addEventListener("click", () => addCompareSymbol(s));
      cmpListEl.appendChild(b);
    }
  }
  cmpBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = cmpPop.hidden;
    if (open) dockPopoverIfOverflowed(cmpPop);
    closeAllPopovers(open ? cmpPop : null);
    if (open) {
      cmpPop.hidden = false; cmpSearch.value = "";
      if (productsFetchState === "idle") loadCoinbaseProducts();
      if (hlProductsFetchState === "idle" && typeof loadHlXyzProducts === "function") loadHlXyzProducts();
      renderCompareSearch(); cmpSearch.focus();
    }
    cmpBtn.setAttribute("aria-expanded", String(open));
  });
  cmpSearch.addEventListener("input", renderCompareSearch);

  // Trigger compare hourly load when switching to an hourly timeframe
  for (const b of tfBtns) {
    b.addEventListener("click", () => {
      if (isHourly(timeframe)) {
        for (const cmp of compareList) loadCompareHourly(cmp);
      }
    });
  }
