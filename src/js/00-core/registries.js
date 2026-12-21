  // Lightweight EventBus & extension registries (Indicators, Canvas Layers, Side Panels)
  const EventBus = (() => {
    const listeners = new Map();
    return {
      on(ev, fn) {
        let set = listeners.get(ev);
        if (!set) { set = new Set(); listeners.set(ev, set); }
        set.add(fn);
        return () => set.delete(fn);
      },
      emit(ev, payload) {
        const set = listeners.get(ev);
        if (!set) return;
        for (const fn of set) {
          try { fn(payload); } catch (_) {}
        }
      },
    };
  })();

  const CanvasLayerRegistry = (() => {
    const layers = { base: [], overlay: [] };
    return {
      register(pass, name, order, fn) {
        const list = layers[pass];
        if (!list) return;
        const idx = list.findIndex((x) => x.name === name);
        const item = { name, order, fn };
        if (idx >= 0) list[idx] = item;
        else list.push(item);
        list.sort((a, b) => a.order - b.order);
      },
      run(pass, ctxObj) {
        const list = layers[pass];
        if (!list) return;
        for (let i = 0; i < list.length; i++) list[i].fn(ctxObj);
      },
    };
  })();

  // Declarative indicator catalog (single place to register new overlays or sub-panes)
  const INDICATOR_REGISTRY = [
    { id: "ha", label: "Heikin Ashi", placement: "candles" },
    { id: "bb", label: "Bollinger Bands (20, 2)", placement: "overlay" },
    { id: "ema", label: "EMA 12 / 26", placement: "overlay" },
    { id: "vwap", label: "Anchored VWAP", placement: "overlay" },
    { id: "st", label: "Supertrend (10, 3)", placement: "overlay" },
    { id: "rsi", label: "RSI (14)", placement: "pane", defaultFrac: 0.14 },
    { id: "stoch", label: "Stochastic (14, 3, 3)", placement: "pane", defaultFrac: 0.14 },
    { id: "atr", label: "ATR (14)", placement: "pane", defaultFrac: 0.13 },
  ];

  // Declarative side-panel tab registry
  const SIDE_PANEL_REGISTRY = [
    { id: "wl", label: "Watchlist", shortcut: "Alt+W" },
    { id: "nl", label: "Notes", shortcut: "Alt+L" },
    { id: "th", label: "Trades", shortcut: "" },
    { id: "pt", label: "Paper", shortcut: "" },
    { id: "al", label: "Alerts", shortcut: "" },
  ];
