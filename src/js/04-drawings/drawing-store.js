
  // --- TradingView interaction: drawings, ruler, pane resize, Y-axis zoom ---
  const VALID_DRAW_TYPES = new Set([
    "trend", "ray", "channel", "hline", "hray", "vline", "text", "note", "prange", "ptarget",
    "fwedge", "rwedge", "bflag", "sflag", "bpennant", "spennant", "atri", "dtri", "stri",
  ]);
  const NOTE_FONT_MIN = 10;
  const NOTE_FONT_MAX = 28;
  const NOTE_FONT_DEFAULT = 13;
  const NOTE_ALERT_DEFAULT_TIME = "11:00";
  const NOTE_PANE_LABELS = { price: "Price", vol: "Volume", macd: "MACD", rsi: "RSI", stoch: "Stoch", atr: "ATR" };
  function newNoteAlertId() {
    return "na" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function fmtNoteAlertTime(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const dt = new Date(ms);
    const p2 = (n) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())} ${p2(dt.getHours())}:${p2(dt.getMinutes())}`;
  }
  function defaultNoteAlertDateIso(now = new Date()) {
    const dt = new Date(now.getTime());
    // Default time is 11:00 AM local: use today if before 11:00 AM, else tomorrow
    if (dt.getHours() > 11 || (dt.getHours() === 11 && dt.getMinutes() >= 0)) {
      dt.setDate(dt.getDate() + 1);
    }
    const p2 = (n) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`;
  }
  function parseLocalDateTimeMs(dateIso, timeHm = NOTE_ALERT_DEFAULT_TIME) {
    const dm = String(dateIso || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dm) return NaN;
    const tStr = String(timeHm || NOTE_ALERT_DEFAULT_TIME).trim() || NOTE_ALERT_DEFAULT_TIME;
    const tm = tStr.match(/^(\d{1,2}):(\d{2})$/);
    if (!tm) return NaN;
    const y = Number(dm[1]), mo = Number(dm[2]), da = Number(dm[3]);
    const hh = Number(tm[1]), mi = Number(tm[2]);
    if (mo < 1 || mo > 12 || da < 1 || da > 31 || hh < 0 || hh > 23 || mi < 0 || mi > 59) return NaN;
    const dt = new Date(y, mo - 1, da, hh, mi, 0, 0);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== da) return NaN;
    return dt.getTime();
  }
  function getNoteAlerts(d) {
    if (!d || d.type !== "note" || !Array.isArray(d.alerts)) return [];
    return d.alerts
      .filter((a) => a && Number.isFinite(Number(a.atMs)) && Number(a.atMs) > 0)
      .slice()
      .sort((a, b) => Number(a.atMs) - Number(b.atMs));
  }
  function noteAlertSummary(d, now = Date.now()) {
    const list = getNoteAlerts(d);
    const dueList = [];
    const upcomingList = [];
    const pastList = [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const at = Number(a.atMs);
      if (at <= now) {
        if (a.dismissed) pastList.push(a);
        else dueList.push(a);
      } else {
        upcomingList.push(a);
      }
    }
    const latestDueMs = dueList.length ? Number(dueList[dueList.length - 1].atMs) : null;
    const nextUpcomingMs = upcomingList.length ? Number(upcomingList[0].atMs) : null;
    const latestPastMs = pastList.length ? Number(pastList[pastList.length - 1].atMs) : null;
    return {
      list,
      total: list.length,
      dueList,
      upcomingList,
      pastList,
      latestDueMs,
      nextUpcomingMs,
      latestPastMs,
      hasDue: dueList.length > 0,
      hasUpcoming: upcomingList.length > 0,
    };
  }
  let _checkNoteAlerts = null;
  let activeTool = "select";
  let lastPatternTool = "fwedge";
  let drawColor = "#0284c7";
  let drawWidth = 1.5;
  let drawStyle = "solid";
  let drawFontSize = NOTE_FONT_DEFAULT;
  let magnetOn = false;
  let magnetStrength = "strong"; // "weak" | "strong"
  let drawLocked = false;
  let drawHidden = false;
  function isDrawingLocked(d) {
    return Boolean(d && (d.locked || drawLocked));
  }
  function drawingLayer(d) {
    return d && d.layer === "behind" ? "behind" : "front";
  }
  function drawingsInHitOrder() {
    const list = curDrawings();
    const out = [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (drawingLayer(list[i]) === "front") out.push(list[i]);
    }
    for (let i = list.length - 1; i >= 0; i--) {
      if (drawingLayer(list[i]) === "behind") out.push(list[i]);
    }
    return out;
  }
  function lockedReasonToast(d, action = "edit") {
    if (d && d.locked) {
      showToast(`Drawing is locked \u2014 unlock it to ${action}`);
    } else if (drawLocked) {
      showToast(`All drawings are locked \u2014 unlock from the left rail to ${action}`);
    }
  }
  function clampNoteFontSize(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return NOTE_FONT_DEFAULT;
    return Math.max(NOTE_FONT_MIN, Math.min(NOTE_FONT_MAX, Math.round(n)));
  }
  function loadDrawPrefsFromStorage() {
    const p = lsGet("tv.drawPrefs", null);
    drawColor = p && typeof p.color === "string" && p.color ? p.color : "#0284c7";
    drawWidth = p && Number.isFinite(Number(p.width)) && Number(p.width) > 0 ? Number(p.width) : 1.5;
    drawStyle = p && (p.style === "solid" || p.style === "dashed" || p.style === "dotted") ? p.style : "solid";
    drawFontSize = p && p.fontSize !== undefined ? clampNoteFontSize(p.fontSize) : NOTE_FONT_DEFAULT;
    magnetOn = Boolean(p && p.magnet);
    magnetStrength = p && p.magnetStrength === "weak" ? "weak" : "strong";
    drawLocked = Boolean(p && p.locked);
    drawHidden = Boolean(p && p.hidden);
  }
  function saveDrawPrefs() {
    lsSet("tv.drawPrefs", { color: drawColor, width: drawWidth, style: drawStyle, fontSize: drawFontSize, magnet: magnetOn, magnetStrength, locked: drawLocked, hidden: drawHidden });
  }
  function syncDrawPrefsUi() {
    if (magnetBtn) {
      const isStrong = magnetOn && magnetStrength === "strong";
      magnetBtn.classList.toggle("active", magnetOn);
      magnetBtn.classList.toggle("magnet-strong", isStrong);
      magnetBtn.setAttribute("aria-pressed", String(magnetOn));
      if (!magnetOn) {
        magnetBtn.title = `Magnet mode: Off (click for ${magnetStrength === "strong" ? "Strong" : "Weak"} \u00b7 \u25b8 for options)`;
      } else if (isStrong) {
        magnetBtn.title = "Strong Magnet: always snap to nearest OHLC (click to turn off \u00b7 \u25b8 for options)";
      } else {
        magnetBtn.title = "Weak Magnet: snap when close to OHLC (click to turn off \u00b7 \u25b8 for options)";
      }
    }
    if (magnetPop) {
      const cur = magnetOn ? magnetStrength : "off";
      magnetPop.querySelectorAll("[data-mag]").forEach((b) => {
        const on = b.dataset.mag === cur;
        b.classList.toggle("active", on);
        b.setAttribute("aria-checked", String(on));
        const chk = b.querySelector(".mag-chk");
        if (chk) chk.textContent = on ? "\u2713" : "";
      });
    }
    if (lockDrawBtn) lockDrawBtn.classList.toggle("active", drawLocked);
    if (hideDrawBtn) hideDrawBtn.classList.toggle("active", drawHidden);
  }
  loadDrawPrefsFromStorage();
  let drawingsBySym = (() => {
    const raw = lsGet("tv.drawings", {});
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  })();
  let selectedDrawId = null;
  let draftDraw = null;
  let measureState = null; // { a:{ts,price,idx}, b:{ts,price,idx}, dragging }
  let undoStacks = new Map();
  let redoStacks = new Map();
  let dragMode = null; // null | "pan" | "yaxis" | "divider" | "measure" | "draw_handle" | "draw_move"
  let dragStartY = 0;
  let dragOrigLo = 0;
  let dragOrigHi = 1;
  let dragDivInfo = null;
  let dragDrawHandle = -1;
  let dragDrawOrig = null;
  let dragUndoPushed = false;
  let noteClickCand = null; // { id, moved }
  let editingTextDraw = null;
  let openNoteId = null;
  let editingNoteDraw = null;

  function drawStoreKey() {
    return replayBlind ? "__blind__" : (activeSymbol ? activeSymbol.id : "BTC-USD");
  }

  function curDrawings() {
    if (replayBlind) return blindDrawings;
    const id = activeSymbol ? activeSymbol.id : "BTC-USD";
    if (!Array.isArray(drawingsBySym[id])) drawingsBySym[id] = [];
    else if (drawingsBySym[id].some((d) => !d || !VALID_DRAW_TYPES.has(d.type))) {
      drawingsBySym[id] = drawingsBySym[id].filter((d) => d && VALID_DRAW_TYPES.has(d.type));
    }
    return drawingsBySym[id];
  }

  function saveDrawings(symId = activeSymbol ? activeSymbol.id : "BTC-USD") {
    if (replayBlind) return;
    const list = Array.isArray(drawingsBySym[symId]) ? drawingsBySym[symId] : [];
    const stored = lsGet("tv.drawings", {});
    const next = stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
    next[symId] = list;
    drawingsBySym = next;
    if (lsSet("tv.drawings", next, { skipServer: true })) {
      queueServerMerge("tv.drawings", { [symId]: list });
    }
    if (_onNotesChanged) _onNotesChanged();
    if (typeof syncAndroidNoteAlerts === "function") syncAndroidNoteAlerts();
  }

  function pushUndo() {
    const id = drawStoreKey();
    let st = undoStacks.get(id);
    if (!st) { st = []; undoStacks.set(id, st); }
    st.push(JSON.stringify(curDrawings()));
    if (st.length > 50) st.shift();
    redoStacks.set(id, []);
    syncUndoBtns();
  }

  function syncUndoBtns() {
    const id = drawStoreKey();
    const u = undoStacks.get(id);
    const r = redoStacks.get(id);
    if (undoBtn) undoBtn.disabled = !u || !u.length;
    if (redoBtn) redoBtn.disabled = !r || !r.length;
    if (typeof syncAndroidChartBar === "function") syncAndroidChartBar();
  }

  function undoDrawing() {
    const id = drawStoreKey();
    const u = undoStacks.get(id);
    if (!u || !u.length) return;
    let r = redoStacks.get(id);
    if (!r) { r = []; redoStacks.set(id, r); }
    r.push(JSON.stringify(curDrawings()));
    const restored = JSON.parse(u.pop());
    if (replayBlind) blindDrawings = restored;
    else drawingsBySym[id] = restored;
    selectedDrawId = null;
    syncNoteAfterMutation();
    saveDrawings(); syncUndoBtns(); syncDrawBar(); scheduleDraw();
  }

  function redoDrawing() {
    const id = drawStoreKey();
    const r = redoStacks.get(id);
    if (!r || !r.length) return;
    let u = undoStacks.get(id);
    if (!u) { u = []; undoStacks.set(id, u); }
    u.push(JSON.stringify(curDrawings()));
    const restored = JSON.parse(r.pop());
    if (replayBlind) blindDrawings = restored;
    else drawingsBySym[id] = restored;
    selectedDrawId = null;
    syncNoteAfterMutation();
    saveDrawings(); syncUndoBtns(); syncDrawBar(); scheduleDraw();
  }

  function newDrawId() {
    return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function barStepSec() {
    const m = TF_META[timeframe];
    return m.unit === "hour" ? m.hours * HOUR_SEC : Math.round(m.days * DAY_SEC);
  }
