  // --- Classical Chart Pattern drawings (Wedges, Flags, Pennants, Triangles) with dotted Target Levels ---
  const PATTERN_SPECS = {
    fwedge: {
      id: "fwedge",
      name: "Falling Wedge",
      shortName: "Falling Wedge",
      group: "Wedges",
      family: "wedge",
      bias: 1, // Bullish upward breakout
      clicks: 4,
      steps: ["upper start", "upper end", "lower start", "lower end"],
      paths: [
        { d: "M2 3.2L13.6 9.8M2 8.2L13.6 11.4" },
        { d: "M11.6 8.7V3.2m0 0l-1.5 1.7m1.5-1.7l1.5 1.7" },
        { d: "M8.5 3.2h6", dash: "1.4 1.4" },
      ],
    },
    rwedge: {
      id: "rwedge",
      name: "Rising Wedge",
      shortName: "Rising Wedge",
      group: "Wedges",
      family: "wedge",
      bias: -1, // Bearish downward breakout
      clicks: 4,
      steps: ["upper start", "upper end", "lower start", "lower end"],
      paths: [
        { d: "M2 7.8L13.6 4.6M2 12.8L13.6 6.2" },
        { d: "M11.6 7.3v5.5m0 0l-1.5-1.7m1.5 1.7l1.5-1.7" },
        { d: "M8.5 12.8h6", dash: "1.4 1.4" },
      ],
    },
    bflag: {
      id: "bflag",
      name: "Bullish Flag",
      shortName: "Bull Flag",
      group: "Flags & Pennants",
      family: "flag",
      bias: 1,
      clicks: 4,
      steps: ["pole base", "pole top", "flag end", "flag width"],
      paths: [
        { d: "M2.6 13.8L5.4 5.2", w: "1.9" },
        { d: "M5.4 5.2L11.4 7.2M4.4 8.6L10.4 10.6" },
        { d: "M11.8 7.2V2.4m0 0l-1.5 1.6m1.5-1.6l1.5 1.6" },
        { d: "M8.6 2.4h6", dash: "1.4 1.4" },
      ],
    },
    sflag: {
      id: "sflag",
      name: "Bearish Flag",
      shortName: "Bear Flag",
      group: "Flags & Pennants",
      family: "flag",
      bias: -1,
      clicks: 4,
      steps: ["pole top", "pole base", "flag end", "flag width"],
      paths: [
        { d: "M2.6 2.2L5.4 10.8", w: "1.9" },
        { d: "M5.4 10.8L11.4 8.8M4.4 7.4L10.4 5.4" },
        { d: "M11.8 8.8v4.8m0 0l-1.5-1.6m1.5 1.6l1.5-1.6" },
        { d: "M8.6 13.6h6", dash: "1.4 1.4" },
      ],
    },
    bpennant: {
      id: "bpennant",
      name: "Bullish Pennant",
      shortName: "Bull Pennant",
      group: "Flags & Pennants",
      family: "pennant",
      bias: 1,
      clicks: 4,
      steps: ["pole base", "pole top", "pullback low", "apex"],
      paths: [
        { d: "M2.6 13.8L5.4 5.0", w: "1.9" },
        { d: "M5.4 5.0L12.4 7.8L5.4 10.0" },
        { d: "M11.4 7.4V2.4m0 0l-1.5 1.6m1.5-1.6l1.5 1.6" },
        { d: "M8.4 2.4h6.2", dash: "1.4 1.4" },
      ],
    },
    spennant: {
      id: "spennant",
      name: "Bearish Pennant",
      shortName: "Bear Pennant",
      group: "Flags & Pennants",
      family: "pennant",
      bias: -1,
      clicks: 4,
      steps: ["pole top", "pole base", "bounce high", "apex"],
      paths: [
        { d: "M2.6 2.2L5.4 11.0", w: "1.9" },
        { d: "M5.4 11.0L12.4 8.2L5.4 6.0" },
        { d: "M11.4 8.6v5.0m0 0l-1.5-1.6m1.5 1.6l1.5-1.6" },
        { d: "M8.4 13.6h6.2", dash: "1.4 1.4" },
      ],
    },
    atri: {
      id: "atri",
      name: "Ascending Triangle",
      shortName: "Asc. Triangle",
      group: "Triangles",
      family: "atri",
      bias: 1,
      clicks: 3,
      steps: ["resistance", "support low", "apex"],
      paths: [
        { d: "M2 6.8h11.6M2.4 13.2L13.6 6.8" },
        { d: "M10.8 6.8V2.2m0 0l-1.5 1.6m1.5-1.6l1.5 1.6" },
        { d: "M7.6 2.2h6.6", dash: "1.4 1.4" },
      ],
    },
    dtri: {
      id: "dtri",
      name: "Descending Triangle",
      shortName: "Desc. Triangle",
      group: "Triangles",
      family: "dtri",
      bias: -1,
      clicks: 3,
      steps: ["support", "resistance high", "apex"],
      paths: [
        { d: "M2 9.2h11.6M2.4 2.8L13.6 9.2" },
        { d: "M10.8 9.2v4.6m0 0l-1.5-1.6m1.5 1.6l1.5-1.6" },
        { d: "M7.6 13.8h6.6", dash: "1.4 1.4" },
      ],
    },
    stri: {
      id: "stri",
      name: "Symmetrical Triangle",
      shortName: "Sym. Triangle",
      group: "Triangles",
      family: "stri",
      bias: 0, // Bilateral (default upward +1, flippable to -1)
      clicks: 3,
      steps: ["upper start", "lower start", "apex"],
      paths: [
        { d: "M2 4.2L13.2 8.2L2 12.2" },
        { d: "M10.4 7.2V2.4m0 0l-1.4 1.5m1.4-1.5l1.4 1.5" },
        { d: "M7.4 2.4h6.8", dash: "1.4 1.4" },
      ],
    },
  };

  function populatePatternSvg(svgEl, spec) {
    if (!svgEl || !spec || !Array.isArray(spec.paths)) return;
    while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);
    const ns = "http://www.w3.org/2000/svg";
    for (let i = 0; i < spec.paths.length; i++) {
      const ps = spec.paths[i];
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", ps.d);
      if (ps.w) p.setAttribute("stroke-width", ps.w);
      if (ps.dash) p.setAttribute("stroke-dasharray", ps.dash);
      svgEl.appendChild(p);
    }
  }

  const PATTERN_ORDER = ["fwedge", "rwedge", "bflag", "sflag", "bpennant", "spennant", "atri", "dtri", "stri"];
  const PATTERN_GROUPS = [
    { label: "Wedges", ids: ["fwedge", "rwedge"] },
    { label: "Flags & Pennants", ids: ["bflag", "sflag", "bpennant", "spennant"] },
    { label: "Triangles", ids: ["atri", "dtri", "stri"] },
  ];

  function isPatternType(typ) {
    return Boolean(typ && Object.prototype.hasOwnProperty.call(PATTERN_SPECS, typ));
  }

  function patternSpec(typ) {
    return PATTERN_SPECS[typ] || null;
  }

  function patternEffectiveDir(d) {
    const spec = patternSpec(d && d.type);
    if (!spec) return 1;
    if (spec.bias === 0) return d && d.breakDir === -1 ? -1 : 1;
    return spec.bias;
  }

  function _patYOnLine(ax, ay, bx, by, x) {
    const dx = bx - ax;
    if (Math.abs(dx) <= 1e-4) return (ay + by) * 0.5;
    return ay + ((x - ax) / dx) * (by - ay);
  }

  function _patClampPrice(v) {
    return scaleMode === "log" ? Math.max(1e-12, v) : v;
  }

  function _patExtendRail(rail, plotW) {
    if (!rail || !(plotW > 0)) return rail;
    const dx = rail.x2 - rail.x1;
    if (Math.abs(dx) <= 1e-4) return rail;
    const ex = dx >= 0 ? plotW + 20 : -20;
    if ((dx >= 0 && ex <= rail.x2) || (dx < 0 && ex >= rail.x2)) return rail;
    const ey = rail.y1 + ((ex - rail.x1) / dx) * (rail.y2 - rail.y1);
    return { x1: rail.x1, y1: rail.y1, x2: ex, y2: ey };
  }

  function _patExtendRailPair(railA, railB, plotW) {
    if (!railA && !railB) return { railAExt: railA, railBExt: railB, extApex: null };
    if (!railA || !railB || !(plotW > 0)) {
      return {
        railAExt: _patExtendRail(railA, plotW),
        railBExt: _patExtendRail(railB, plotW),
        extApex: null,
      };
    }
    const daX = railA.x2 - railA.x1, daY = railA.y2 - railA.y1;
    const dbX = railB.x2 - railB.x1, dbY = railB.y2 - railB.y1;
    const lenA = Math.hypot(daX, daY);
    const lenB = Math.hypot(dbX, dbY);
    const denom = daX * dbY - daY * dbX;
    if (lenA <= 1e-4 || lenB <= 1e-4 || Math.abs(denom) <= 1e-4 * lenA * lenB) {
      // Parallel rails (e.g. Bullish/Bearish Flag) never intersect -> extend freely
      return {
        railAExt: _patExtendRail(railA, plotW),
        railBExt: _patExtendRail(railB, plotW),
        extApex: null,
      };
    }
    const rx = railB.x1 - railA.x1;
    const ry = railB.y1 - railA.y1;
    const tA = (rx * dbY - ry * dbX) / denom;
    const tB = (rx * daY - ry * daX) / denom;
    const ix = railA.x1 + tA * daX;
    const iy = railA.y1 + tA * daY;

    // When the two forward boundary rays intersect, cap extension cleanly at the intersection point
    if (tA >= -1e-6 && tB >= -1e-6 && Number.isFinite(ix) && Number.isFinite(iy)) {
      const capRail = (rail, dx, t) => {
        if (Math.abs(dx) <= 1e-4 || t <= 1 + 1e-6) return rail;
        const full = _patExtendRail(rail, plotW);
        if ((dx >= 0 && ix <= full.x2) || (dx < 0 && ix >= full.x2)) {
          return { x1: rail.x1, y1: rail.y1, x2: ix, y2: iy };
        }
        return full;
      };
      return {
        railAExt: capRail(railA, daX, tA),
        railBExt: capRail(railB, dbX, tB),
        extApex: { x: ix, y: iy },
      };
    }

    // Diverging rails (intersection behind starts) -> extend freely
    return {
      railAExt: _patExtendRail(railA, plotW),
      railBExt: _patExtendRail(railB, plotW),
      extApex: null,
    };
  }

  function patternGeom(d, priceToY, idxToX, yToPrice, plotW) {
    const spec = patternSpec(d && d.type);
    if (!spec || !d || !d.p1) return null;
    const step = Number.isInteger(d.step) ? d.step : spec.clicks;
    const tx = (p) => idxToX(tsToIdx(p.ts));
    const py = (p) => priceToY(p.price);

    const p1 = d.p1;
    const p2 = d.p2 || p1;
    const p3 = d.p3 || p2;
    const p4 = d.p4 || p3;

    const x1 = tx(p1), y1 = py(p1);
    const x2 = tx(p2), y2 = py(p2);
    const x3 = tx(p3), y3 = py(p3);
    const x4 = tx(p4), y4 = py(p4);
    const dir = patternEffectiveDir(d); // +1 bullish (target up -> smaller Y), -1 bearish (target down -> larger Y)
    const showTarget = d.showTarget !== false;
    const extRight = d.extend !== false;

    let pole = null;       // { x1, y1, x2, y2 }
    let railA = null;      // { x1, y1, x2, y2 }
    let railB = null;      // { x1, y1, x2, y2 }
    let midLine = null;    // optional dashed channel midline for flags
    let breakRail = null;  // { x1, y1, x2, y2 }
    let defaultBreakT = 1; // default parameter along breakRail (0..1)
    let measureLine = null;// { x, y1, y2 } vertical dashed height reference
    let heightY = 0;       // positive pixel height to project
    let ready = false;     // true when pattern body + target are ready to render
    let lockAnchor = { x: (x1 + x2) * 0.5, y: (y1 + y2) * 0.5 };
    let flagOffY = 0;

    if (spec.family === "wedge") {
      // p1->p2: upper line, p3->p4: lower line
      const uL = x1 <= x2 ? { x: x1, y: y1 } : { x: x2, y: y2 };
      const uR = x1 <= x2 ? { x: x2, y: y2 } : { x: x1, y: y1 };
      railA = { x1: uL.x, y1: uL.y, x2: uR.x, y2: uR.y };
      lockAnchor = { x: (uL.x + uR.x) * 0.5, y: (uL.y + uR.y) * 0.5 };
      if (step >= 3) {
        const lL = x3 <= x4 ? { x: x3, y: y3 } : { x: x4, y: y4 };
        const lR = x3 <= x4 ? { x: x4, y: y4 } : { x: x3, y: y3 };
        railB = { x1: lL.x, y1: lL.y, x2: lR.x, y2: lR.y };
        // Evaluate vertical mouth height at overlap start (keeps dashed height cleanly inside both trendlines)
        const ovStart = Math.max(uL.x, lL.x);
        const ovEnd = Math.min(uR.x, lR.x);
        const xMouth = ovStart <= ovEnd ? ovStart : (uL.x + lL.x) * 0.5;
        const yUpM = _patYOnLine(uL.x, uL.y, uR.x, uR.y, xMouth);
        const yLoM = _patYOnLine(lL.x, lL.y, lR.x, lR.y, xMouth);
        heightY = Math.abs(yLoM - yUpM);
        measureLine = { x: xMouth, y1: yUpM, y2: yLoM };
        // Ensure breakRail picks upper line for bullish fwedge and lower line for bearish rwedge even if user drew lower first
        const midX = (Math.max(uL.x, lL.x) + Math.min(uR.x, lR.x)) * 0.5;
        const uMidY = _patYOnLine(uL.x, uL.y, uR.x, uR.y, midX);
        const lMidY = _patYOnLine(lL.x, lL.y, lR.x, lR.y, midX);
        const upperRail = uMidY <= lMidY ? railA : railB;
        const lowerRail = uMidY <= lMidY ? railB : railA;
        breakRail = dir > 0 ? upperRail : lowerRail;
        defaultBreakT = 0.78;
        ready = true;
      }
    } else if (spec.family === "flag") {
      // p1->p2: flagpole; p2->p3: rail A; p4 sets parallel rail B offset
      pole = { x1, y1, x2, y2 };
      lockAnchor = { x: x2, y: y2 };
      if (step >= 2) {
        railA = { x1: x2, y1: y2, x2: x3, y2: y3 };
        lockAnchor = { x: (x2 + x3) * 0.5, y: (y2 + y3) * 0.5 };
      }
      if (step >= 3) {
        const yOnA = _patYOnLine(x2, y2, x3, y3, x4);
        flagOffY = y4 - yOnA;
        railB = { x1: x2, y1: y2 + flagOffY, x2: x3, y2: y3 + flagOffY };
        if (Math.abs(flagOffY) > 6) {
          midLine = { x1: x2, y1: y2 + flagOffY * 0.5, x2: x3, y2: y3 + flagOffY * 0.5 };
        }
        const upperRail = flagOffY >= 0 ? railA : railB;
        const lowerRail = flagOffY >= 0 ? railB : railA;
        breakRail = dir > 0 ? upperRail : lowerRail;
        defaultBreakT = 0.8;
        heightY = Math.abs(y2 - y1);
        measureLine = { x: x1, y1: y1, y2: y2 };
        ready = true;
      }
    } else if (spec.family === "pennant") {
      // p1->p2: flagpole; p2->p4 & p3->p4: converging pennant rails
      pole = { x1, y1, x2, y2 };
      lockAnchor = { x: x2, y: y2 };
      if (step >= 3) {
        railA = { x1: x2, y1: y2, x2: x4, y2: y4 };
        railB = { x1: x3, y1: y3, x2: x4, y2: y4 };
        lockAnchor = { x: (x2 + x4) * 0.5, y: (y2 + y4) * 0.5 };
        const upperRail = y2 <= y3 ? railA : railB;
        const lowerRail = y2 <= y3 ? railB : railA;
        breakRail = dir > 0 ? upperRail : lowerRail;
        defaultBreakT = 0.75;
        heightY = Math.abs(y2 - y1);
        measureLine = { x: x1, y1: y1, y2: y2 };
        ready = true;
      }
    } else if (spec.family === "atri" || spec.family === "dtri") {
      // p1: horizontal rail level & start; p2: sloping rail start; p3: apex (locked to y1)
      const apexX = step >= 2 ? x3 : Math.max(x1, x2);
      const horizStartX = Math.min(x1, x2);
      railA = { x1: horizStartX, y1: y1, x2: apexX, y2: y1 };
      lockAnchor = { x: (horizStartX + apexX) * 0.5, y: y1 };
      if (step >= 2) {
        railB = { x1: x2, y1: y2, x2: apexX, y2: y1 };
        heightY = Math.abs(y2 - y1);
        measureLine = { x: x2, y1: y1, y2: y2 };
        breakRail = railA;
        defaultBreakT = 0.75;
        ready = true;
      }
    } else if (spec.family === "stri") {
      // p1: upper start, p2: lower start, p3: apex
      lockAnchor = { x: (x1 + x3) * 0.5, y: (y1 + y3) * 0.5 };
      if (step >= 2) {
        railA = { x1: x1, y1: y1, x2: x3, y2: y3 };
        railB = { x1: x2, y1: y2, x2: x3, y2: y3 };
        const ovStart = Math.max(Math.min(x1, x3), Math.min(x2, x3));
        const ovEnd = Math.min(Math.max(x1, x3), Math.max(x2, x3));
        const xMouth = ovStart <= ovEnd ? ovStart : Math.min(x1, x2);
        const yUpM = _patYOnLine(x1, y1, x3, y3, xMouth);
        const yLoM = _patYOnLine(x2, y2, x3, y3, xMouth);
        heightY = Math.abs(yLoM - yUpM);
        measureLine = { x: xMouth, y1: yUpM, y2: yLoM };
        const upperRail = y1 <= y2 ? railA : railB;
        const lowerRail = y1 <= y2 ? railB : railA;
        breakRail = dir > 0 ? upperRail : lowerRail;
        defaultBreakT = 0.75;
        ready = true;
      }
    }

    const extPair = extRight ? _patExtendRailPair(railA, railB, plotW) : { railAExt: railA, railBExt: railB, extApex: null };
    const railAExt = extPair.railAExt;
    const railBExt = extPair.railBExt;
    const extApex = extPair.extApex;
    const midLineExt = extRight ? _patExtendRail(midLine, plotW) : midLine;
    const breakRailExt = breakRail === railA ? railAExt : (breakRail === railB ? railBExt : breakRail);

    // Compute breakout anchor (xB, yB) & measured-move target projection
    let xB = NaN, yB = NaN, breakPrice = NaN;
    let yTarget = NaN, targetPrice = NaN;
    let breakGuide = null; // dotted extension from breakRail endpoint to (xB, yB) if dragged beyond rail
    let targetDotSx = NaN, targetDotEx = NaN;

    if (ready && breakRail) {
      const bDx = breakRail.x2 - breakRail.x1;
      const bIsVert = Math.abs(bDx) <= 1e-4;
      if (d.p5 && Number.isFinite(d.p5.ts)) {
        const rawXB = tx(d.p5);
        xB = bIsVert ? breakRail.x1 : rawXB;
        yB = bIsVert ? py(d.p5) : _patYOnLine(breakRail.x1, breakRail.y1, breakRail.x2, breakRail.y2, xB);
      } else {
        xB = breakRail.x1 + defaultBreakT * (breakRail.x2 - breakRail.x1);
        yB = breakRail.y1 + defaultBreakT * (breakRail.y2 - breakRail.y1);
      }

      // Check if breakout sits past either endpoint of the rendered (possibly extended) breakout rail
      const bSpan = breakRailExt || breakRail;
      const minBx = Math.min(bSpan.x1, bSpan.x2);
      const maxBx = Math.max(bSpan.x1, bSpan.x2);
      if (!bIsVert && (xB < minBx - 0.5 || xB > maxBx + 0.5)) {
        const near1 = Math.abs(xB - bSpan.x1) <= Math.abs(xB - bSpan.x2);
        breakGuide = { x1: near1 ? bSpan.x1 : bSpan.x2, y1: near1 ? bSpan.y1 : bSpan.y2, x2: xB, y2: yB };
      }

      yTarget = dir > 0 ? (yB - heightY) : (yB + heightY);
      if (typeof yToPrice === "function") {
        if (Number.isFinite(yB)) breakPrice = _patClampPrice(yToPrice(yB));
        if (Number.isFinite(yTarget)) targetPrice = yToPrice(yTarget);
      }
      targetDotSx = xB - 20;
      targetDotEx = extRight && plotW > 0 ? Math.max(xB + 20, plotW + 20) : (xB + 64);
    }

    return {
      spec, step, dir, showTarget, extRight, ready,
      x1, y1, x2, y2, x3, y3, x4, y4, flagOffY,
      pole, railA, railB, midLine, railAExt, railBExt, midLineExt, extApex, breakRail,
      measureLine, heightY,
      xB, yB, breakPrice, yTarget, targetPrice,
      breakGuide, targetDotSx, targetDotEx,
      lockAnchor,
    };
  }

  function patternTargetLabelBox(g, L) {
    if (!g || !g.ready || !g.showTarget || g.heightY < 1) return null;
    if (!Number.isFinite(g.xB) || !Number.isFinite(g.yB) || !Number.isFinite(g.yTarget) || !Number.isFinite(g.targetPrice)) return null;
    const minY = Math.min(g.yB, g.yTarget), maxY = Math.max(g.yB, g.yTarget);
    if (g.xB < -40 || g.xB > L.plotW + 40 || maxY < L.priceTop || minY > L.priceBottom) return null;
    const bp = g.breakPrice;
    const tp = g.targetPrice;
    const diff = tp - bp;
    const pct = bp > 0 ? (diff / bp) * 100 : 0;
    const refP = Math.max(Math.abs(bp), Math.abs(tp));
    const tpStr = tp < 0 ? `-${fmtPriceFull(-tp)}` : fmtPriceFull(tp);
    const chgStr = `${fmtPriceSigned(diff, refP)} (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`;
    const lbl = `${tpStr} \u00b7 ${chgStr}`;
    ctx.save();
    ctx.font = `600 11px ${COLORS.mono}`;
    const pw = Math.ceil(ctx.measureText(lbl).width) + 6;
    ctx.restore();
    const ph = 18;
    const down = g.yTarget >= g.yB;
    const px = Math.max(4, Math.min(L.plotW - pw - 4, g.xB - pw * 0.5));
    const pyBox = Math.max(L.priceTop + 4, Math.min(L.priceBottom - ph - 4, down ? g.yTarget + 5 : g.yTarget - ph - 5));
    return { lbl, tpStr, chgStr, diff, pct, px, py: pyBox, pw, ph };
  }

  function patternHandles(d, dc) {
    const g = patternGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
    if (!g) return [];
    const fam = g.spec.family;
    if (fam === "wedge") {
      const hs = [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }];
      if (g.step >= 2 && d.p3) hs.push({ x: g.x3, y: g.y3 });
      if (g.step >= 3 && d.p4) hs.push({ x: g.x4, y: g.y4 });
      if (g.ready && g.showTarget && Number.isFinite(g.xB)) hs.push({ x: g.xB, y: g.yB });
      return hs;
    }
    if (fam === "flag") {
      const hs = [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }];
      if (g.step >= 2 && d.p3) hs.push({ x: g.x3, y: g.y3 });
      if (g.step >= 3 && g.railB) hs.push({ x: (g.railB.x1 + g.railB.x2) * 0.5, y: (g.railB.y1 + g.railB.y2) * 0.5 });
      if (g.ready && g.showTarget && Number.isFinite(g.xB)) hs.push({ x: g.xB, y: g.yB });
      return hs;
    }
    if (fam === "pennant") {
      const hs = [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }];
      if (g.step >= 2 && d.p3) hs.push({ x: g.x3, y: g.y3 });
      if (g.step >= 3 && d.p4) hs.push({ x: g.x4, y: g.y4 });
      if (g.ready && g.showTarget && Number.isFinite(g.xB)) hs.push({ x: g.xB, y: g.yB });
      return hs;
    }
    if (fam === "atri" || fam === "dtri") {
      const hs = [{ x: g.x1, y: g.y1 }];
      if (d.p2) hs.push({ x: g.x2, y: g.y2 });
      if (g.step >= 2 && d.p3) hs.push({ x: g.x3, y: g.y1 });
      if (g.ready && g.showTarget && Number.isFinite(g.xB)) hs.push({ x: g.xB, y: g.yB });
      return hs;
    }
    if (fam === "stri") {
      const hs = [{ x: g.x1, y: g.y1 }];
      if (d.p2) hs.push({ x: g.x2, y: g.y2 });
      if (g.step >= 2 && d.p3) hs.push({ x: g.x3, y: g.y3 });
      if (g.ready && g.showTarget && Number.isFinite(g.xB)) hs.push({ x: g.xB, y: g.yB });
      return hs;
    }
    return [];
  }

  function dragPatternHandle(d, orig, handleIdx, pt, dc) {
    const spec = patternSpec(d && d.type);
    if (!spec || !dc) return;
    const fam = spec.family;
    const clampP = _patClampPrice;

    const projectPtOntoRail = (rail, targetPt) => {
      if (!rail) return clonePt(targetPt);
      const x = dc.idxToX(tsToIdx(targetPt.ts));
      const y = _patYOnLine(rail.x1, rail.y1, rail.x2, rail.y2, x);
      const pr = Number.isFinite(y) ? clampP(dc.yToPrice(y)) : targetPt.price;
      return { ts: targetPt.ts, price: pr };
    };

    if (fam === "wedge") {
      if (handleIdx === 0) d.p1 = clonePt(pt);
      else if (handleIdx === 1) d.p2 = clonePt(pt);
      else if (handleIdx === 2) d.p3 = clonePt(pt);
      else if (handleIdx === 3) d.p4 = clonePt(pt);
      else if (handleIdx === 4) {
        const g = patternGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
        if (g && g.breakRail) d.p5 = projectPtOntoRail(g.breakRail, pt);
      }
      return;
    }

    if (fam === "flag") {
      const origG = patternGeom(orig, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
      const origOffY = origG ? origG.flagOffY : 0;
      const syncFlagP4 = () => {
        const midIdx = (tsToIdx(d.p2.ts) + tsToIdx(d.p3.ts)) * 0.5;
        const midY = (dc.priceToY(d.p2.price) + dc.priceToY(d.p3.price)) * 0.5 + origOffY;
        d.p4 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice(midY)) };
      };
      if (handleIdx === 0) {
        d.p1 = clonePt(pt);
      } else if (handleIdx === 1) {
        d.p2 = clonePt(pt);
        syncFlagP4();
      } else if (handleIdx === 2) {
        d.p3 = clonePt(pt);
        syncFlagP4();
      } else if (handleIdx === 3) {
        // Drag Rail B midpoint -> adjust flag channel width cleanly
        const x2 = dc.idxToX(tsToIdx(d.p2.ts)), y2 = dc.priceToY(d.p2.price);
        const x3 = dc.idxToX(tsToIdx(d.p3.ts)), y3 = dc.priceToY(d.p3.price);
        const ptX = dc.idxToX(tsToIdx(pt.ts)), ptY = dc.priceToY(pt.price);
        const nextOff = ptY - _patYOnLine(x2, y2, x3, y3, ptX);
        const midIdx = (tsToIdx(d.p2.ts) + tsToIdx(d.p3.ts)) * 0.5;
        d.p4 = { ts: idxToTs(midIdx), price: clampP(dc.yToPrice((y2 + y3) * 0.5 + nextOff)) };
      } else if (handleIdx === 4) {
        const g = patternGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
        if (g && g.breakRail) d.p5 = projectPtOntoRail(g.breakRail, pt);
      }
      return;
    }

    if (fam === "pennant") {
      if (handleIdx === 0) d.p1 = clonePt(pt);
      else if (handleIdx === 1) d.p2 = clonePt(pt);
      else if (handleIdx === 2) d.p3 = clonePt(pt);
      else if (handleIdx === 3) d.p4 = clonePt(pt);
      else if (handleIdx === 4) {
        const g = patternGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
        if (g && g.breakRail) d.p5 = projectPtOntoRail(g.breakRail, pt);
      }
      return;
    }

    if (fam === "atri" || fam === "dtri") {
      if (handleIdx === 0) {
        d.p1 = clonePt(pt);
        if (d.p3) d.p3 = { ts: d.p3.ts, price: pt.price };
      } else if (handleIdx === 1) {
        d.p2 = clonePt(pt);
      } else if (handleIdx === 2) {
        d.p3 = clonePt(pt);
        if (d.p1) d.p1 = { ts: d.p1.ts, price: pt.price };
      } else if (handleIdx === 3) {
        d.p5 = { ts: pt.ts, price: d.p1.price };
      }
      return;
    }

    if (fam === "stri") {
      if (handleIdx === 0) d.p1 = clonePt(pt);
      else if (handleIdx === 1) d.p2 = clonePt(pt);
      else if (handleIdx === 2) d.p3 = clonePt(pt);
      else if (handleIdx === 3) {
        const g = patternGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
        if (g && g.railA && g.railB) {
          const upper = g.y1 <= g.y2 ? g.railA : g.railB;
          const lower = g.y1 <= g.y2 ? g.railB : g.railA;
          const x = dc.idxToX(tsToIdx(pt.ts));
          const y = dc.priceToY(pt.price);
          const yUp = _patYOnLine(upper.x1, upper.y1, upper.x2, upper.y2, x);
          const yLo = _patYOnLine(lower.x1, lower.y1, lower.x2, lower.y2, x);
          const chooseUp = Math.abs(y - yUp) <= Math.abs(y - yLo);
          d.breakDir = chooseUp ? 1 : -1;
          d.p5 = projectPtOntoRail(chooseUp ? upper : lower, pt);
        }
      }
    }
  }

  function hitTestPattern(d, mx, my, dc) {
    const g = patternGeom(d, dc.priceToY, dc.idxToX, dc.yToPrice, dc.L.plotW);
    if (!g) return null;
    const tol = 7;
    const rA = g.railAExt || g.railA;
    const rB = g.railBExt || g.railB;
    const mL = g.midLineExt || g.midLine;
    if (g.pole && distToSeg(mx, my, g.pole.x1, g.pole.y1, g.pole.x2, g.pole.y2) <= tol) return { kind: "body" };
    if (rA && distToSeg(mx, my, rA.x1, rA.y1, rA.x2, rA.y2) <= tol) return { kind: "body" };
    if (rB && distToSeg(mx, my, rB.x1, rB.y1, rB.x2, rB.y2) <= tol) return { kind: "body" };
    if (mL && distToSeg(mx, my, mL.x1, mL.y1, mL.x2, mL.y2) <= tol) return { kind: "body" };
    if (g.breakGuide && distToSeg(mx, my, g.breakGuide.x1, g.breakGuide.y1, g.breakGuide.x2, g.breakGuide.y2) <= tol) return { kind: "body" };
    if (g.ready && g.showTarget && g.heightY >= 1) {
      if (g.measureLine && !g.pole && distToSeg(mx, my, g.measureLine.x, g.measureLine.y1, g.measureLine.x, g.measureLine.y2) <= tol) return { kind: "body" };
      if (Number.isFinite(g.xB) && Number.isFinite(g.yB) && Number.isFinite(g.yTarget)) {
        if (distToSeg(mx, my, g.xB, g.yB, g.xB, g.yTarget) <= tol) return { kind: "body" };
        if (distToSeg(mx, my, g.targetDotSx, g.yTarget, g.targetDotEx, g.yTarget) <= tol) return { kind: "body" };
      }
      const box = patternTargetLabelBox(g, dc.L);
      if (box && mx >= box.px - 2 && mx <= box.px + box.pw + 2 && my >= box.py - 2 && my <= box.py + box.ph + 2) {
        return { kind: "body" };
      }
    }
    return null;
  }

  function renderPatternDrawing(d, L, priceToY, idxToX, isSel, drawSelChrome) {
    const g = patternGeom(d, priceToY, idxToX, lastDrawCtx && lastDrawCtx.yToPrice, L.plotW);
    if (!g) return null;
    const col = d.color || "#0284c7";
    const lw = d.width || 1.5;

    // 1. Draft connector guides on early clicks (unfilled wireframe patterns)
    if (!g.ready) {
      ctx.save();
      ctx.strokeStyle = hexAlpha(col, 0.45);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      if (g.spec.family === "wedge" && g.step === 2) {
        ctx.beginPath(); ctx.moveTo(g.x2, g.y2); ctx.lineTo(g.x3, g.y3); ctx.stroke();
      } else if (g.spec.family === "pennant" && g.step === 2) {
        ctx.beginPath(); ctx.moveTo(g.x2, g.y2); ctx.lineTo(g.x3, g.y3); ctx.stroke();
      } else if ((g.spec.family === "atri" || g.spec.family === "dtri") && g.step === 1) {
        ctx.beginPath(); ctx.moveTo(g.x2, g.y1); ctx.lineTo(g.x2, g.y2); ctx.stroke();
      } else if (g.spec.family === "stri" && g.step === 1) {
        ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Flagpole (flags & pennants)
    if (g.pole) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2, lw + 0.8);
      ctx.beginPath();
      ctx.moveTo(g.pole.x1, g.pole.y1);
      ctx.lineTo(g.pole.x2, g.pole.y2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Primary boundary trendlines (extended right when d.extend !== false)
    const rA = g.railAExt || g.railA;
    const rB = g.railBExt || g.railB;
    ctx.beginPath();
    if (rA) { ctx.moveTo(rA.x1, rA.y1); ctx.lineTo(rA.x2, rA.y2); }
    if (rB) { ctx.moveTo(rB.x1, rB.y1); ctx.lineTo(rB.x2, rB.y2); }
    ctx.stroke();

    // 4. Subtle channel midline for flags (extended right when d.extend !== false)
    const mL = g.midLineExt || g.midLine;
    if (mL) {
      ctx.save();
      ctx.strokeStyle = hexAlpha(col, 0.55);
      ctx.lineWidth = Math.max(1, lw * 0.75);
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(mL.x1, mL.y1);
      ctx.lineTo(mL.x2, mL.y2);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Measured-move height bar + vertical target projection + DOTTED target level line
    if (g.ready && g.showTarget && g.heightY >= 1) {
      // Dotted extension from breakout rail to breakout dot if dragged past segment
      if (g.breakGuide) {
        ctx.save();
        ctx.strokeStyle = hexAlpha(col, 0.8);
        ctx.lineWidth = Math.max(1, lw);
        ctx.setLineDash([Math.max(1.5, lw), 3]);
        ctx.beginPath();
        ctx.moveTo(g.breakGuide.x1, g.breakGuide.y1);
        ctx.lineTo(g.breakGuide.x2, g.breakGuide.y2);
        ctx.stroke();
        ctx.restore();
      }

      // Dashed vertical height reference for wedges & triangles (flags/pennants already show the bold pole)
      if (g.measureLine && !g.pole) {
        const hx = Math.floor(g.measureLine.x) + 0.5;
        ctx.save();
        ctx.strokeStyle = hexAlpha(col, 0.75);
        ctx.lineWidth = Math.max(1, lw * 0.9);
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, g.measureLine.y1);
        ctx.lineTo(hx, g.measureLine.y2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(g.measureLine.x, g.measureLine.y1, 2.2, 0, Math.PI * 2);
        ctx.arc(g.measureLine.x, g.measureLine.y2, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Vertical projection arrow from breakout point to target level + DOTTED target horizontal level line
      if (Number.isFinite(g.xB) && Number.isFinite(g.yB) && Number.isFinite(g.yTarget)) {
        const bx = Math.floor(g.xB) + 0.5;
        const ty = Math.floor(g.yTarget) + 0.5;
        const absH = Math.abs(g.yTarget - g.yB);
        ctx.save();
        ctx.setLineDash([]);
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1, lw);
        ctx.beginPath();
        ctx.moveTo(bx, g.yB);
        ctx.lineTo(bx, g.yTarget);
        if (absH >= 12) {
          const aDir = g.yTarget >= g.yB ? 1 : -1;
          ctx.moveTo(bx - 4, g.yTarget - aDir * 5);
          ctx.lineTo(bx, g.yTarget);
          ctx.lineTo(bx + 4, g.yTarget - aDir * 5);
        }
        ctx.stroke();

        // Dotted horizontal target level line (always dotted; spans right to price axis when extend is on)
        applyDash("dotted", lw);
        ctx.beginPath();
        ctx.moveTo(Math.max(-20, g.targetDotSx), ty);
        ctx.lineTo(g.targetDotEx, ty);
        ctx.stroke();
        ctx.setLineDash([]);

        // Breakout anchor dot
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(g.xB, g.yB, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Target price & % change readout
        const box = patternTargetLabelBox(g, L);
        if (box) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.font = `600 11px ${COLORS.mono}`;
          ctx.fillStyle = col;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(box.lbl, box.px + box.pw * 0.5, box.py + box.ph * 0.5 + 0.5);
          ctx.restore();
        }
      }
    }

    if (isSel && drawSelChrome) {
      renderPatternSelTags(d, g, L);
    }
    return g;
  }

  function renderPatternSelTags(d, g, L) {
    if (!d || !g) return;
    const col = d.color || "#0284c7";
    const fam = g.spec.family;
    drawSmallDrawTag(t(g.spec.shortName), g.lockAnchor.x, g.lockAnchor.y - 13, col, L);
    if (g.pole && Math.hypot(g.pole.x2 - g.pole.x1, g.pole.y2 - g.pole.y1) >= 34) {
      drawSmallDrawTag(t("pole"), (g.pole.x1 + g.pole.x2) * 0.5 - 16, (g.pole.y1 + g.pole.y2) * 0.5, col, L);
    }
    if (g.ready && g.showTarget && Number.isFinite(g.xB) && Number.isFinite(g.yB)) {
      const targetDown = g.yTarget >= g.yB;
      drawSmallDrawTag(t("break"), g.xB, g.yB + (targetDown ? -13 : 13), col, L);
      if (Math.abs(g.yTarget - g.yB) >= 28) {
        drawSmallDrawTag(t("target"), g.xB - 24, (g.yB + g.yTarget) * 0.5, col, L);
      }
    }
    if ((fam === "pennant" || fam === "atri" || fam === "dtri" || fam === "stri") && g.ready) {
      const ax = fam === "pennant" ? g.x4 : g.x3;
      const ay = (fam === "atri" || fam === "dtri") ? g.y1 : (fam === "pennant" ? g.y4 : g.y3);
      if (Math.hypot(ax - (g.xB || 0), ay - (g.yB || 0)) >= 28) {
        drawSmallDrawTag(t("apex"), ax + 18, ay, col, L);
      }
    }
  }

  function renderPatternRightAxisPill(d, g, L) {
    if (!d || !g || !g.ready || !g.showTarget || !g.extRight || g.heightY < 1) return;
    if (!Number.isFinite(g.xB) || g.xB > L.plotW) return;
    if (!Number.isFinite(g.yTarget) || g.yTarget < L.priceTop || g.yTarget > L.priceBottom) return;
    if (!Number.isFinite(g.targetPrice)) return;
    const col = d.color || "#0284c7";
    const tpStr = g.targetPrice < 0 ? `-${fmtPriceFull(-g.targetPrice)}` : fmtPriceFull(g.targetPrice);
    ctx.save();
    ctx.font = `10.5px ${COLORS.mono}`;
    ctx.textAlign = "center";
    drawPill(L.axisX + 2, g.yTarget - 8, RIGHT_AXIS_W - 4, 16, tpStr, col, "#ffffff");
    ctx.restore();
  }

  function patternStepHintText() {
    const spec = patternSpec(activeTool);
    if (!spec) return "";
    const idx = draftDraw && draftDraw.type === activeTool
      ? Math.min(spec.clicks - 1, draftDraw.step || 0)
      : 0;
    return t(`${spec.name} \u00b7 ${idx + 1}/${spec.clicks}: Click "${spec.steps[idx]}"`);
  }

  window.__mtgPatternSpecs = () => PATTERN_ORDER.map((id) => ({
    id,
    name: PATTERN_SPECS[id].name,
    group: PATTERN_SPECS[id].group,
    bias: PATTERN_SPECS[id].bias,
    clicks: PATTERN_SPECS[id].clicks,
  }));
  window.__mtgPatternGeom = (drawId) => {
    if (!lastDrawCtx) return null;
    const d = curDrawings().find((x) => x.id === drawId);
    if (!d || !isPatternType(d.type)) return null;
    const g = patternGeom(d, lastDrawCtx.priceToY, lastDrawCtx.idxToX, lastDrawCtx.yToPrice, lastDrawCtx.L.plotW);
    if (!g) return null;
    return {
      type: d.type,
      dir: g.dir,
      showTarget: g.showTarget,
      extRight: g.extRight,
      ready: g.ready,
      heightY: g.heightY,
      xB: g.xB,
      yB: g.yB,
      breakPrice: g.breakPrice,
      yTarget: g.yTarget,
      targetPrice: g.targetPrice,
      targetDotSx: g.targetDotSx,
      targetDotEx: g.targetDotEx,
      railA: g.railA,
      railB: g.railB,
      railAExt: g.railAExt,
      railBExt: g.railBExt,
      extApex: g.extApex,
      plotW: lastDrawCtx.L.plotW,
    };
  };
