// Shared drawing helpers for catalogue mocks: a realistic fretboard, the full-neck strip and chord diagrams.
// Fret numbers on the fretboard are REAL frets. Notes come in as TAB frets (counted from the capo) and are
// shifted by the capo. Colours come from theme tokens (--fb-*).
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const SHORT = ["e", "B", "G", "D", "A", "E"];
  const OPEN = [64, 59, 55, 50, 45, 40];
  const SHARP = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  const INLAY = [3, 5, 7, 9, 15, 17, 19, 21];
  const WOUND = [false, false, true, true, true, true]; // acoustic set: e and B plain, G D A E wound

  const CHORDS = {
    Am: { frets: [0, 1, 2, 2, 0, null], fingers: [0, 1, 3, 2, 0, 0] },
    G: { frets: [3, 0, 0, 0, 2, 3], fingers: [4, 0, 0, 0, 1, 2] },
    F: { frets: [1, 1, 2, 3, 3, 1], fingers: [1, 1, 2, 4, 3, 1], barre: 1 },
    C: { frets: [0, 1, 0, 2, 3, null], fingers: [0, 1, 0, 2, 3, 0] },
    Em: { frets: [0, 0, 0, 2, 2, 0], fingers: [0, 0, 0, 3, 2, 0] },
    D: { frets: [2, 3, 2, 0, null, null], fingers: [2, 3, 1, 0, 0, 0] },
  };

  let uid = 0;
  const el = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const text = (parent, attrs, s) => {
    const t = el("text", attrs, parent);
    t.textContent = s;
    return t;
  };
  // real fret wire position along the scale (0 = nut), equal temperament
  const scalePos = (n) => 1 - Math.pow(2, -n / 12);
  const noteName = (s, physFret) => SHARP[(OPEN[s] + physFret) % 12];

  function defs(svg) {
    const id = "gt" + ++uid;
    const d = el("defs", {}, svg);
    const f = el("filter", { id: id + "grain", x: 0, y: 0, width: "100%", height: "100%" }, d);
    el("feTurbulence", { type: "fractalNoise", baseFrequency: "0.0035 0.09", numOctaves: 3, seed: 7, result: "n" }, f);
    el("feColorMatrix", { in: "n", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.4 1.05" }, f);
    const fret = el("linearGradient", { id: id + "fret", x1: 0, x2: 1, y1: 0, y2: 0 }, d);
    [["0", "#8d8a84"], ["0.45", "#f4f2ee"], ["1", "#8d8a84"]].forEach(([o, c]) => el("stop", { offset: o, "stop-color": c }, fret));
    const pearl = el("radialGradient", { id: id + "pearl", cx: "40%", cy: "35%", r: "70%" }, d);
    [["0", "#fffdf6"], ["0.6", "#e9e4d8"], ["1", "#bdb6a6"]].forEach(([o, c]) => el("stop", { offset: o, "stop-color": c }, pearl));
    const plain = el("linearGradient", { id: id + "plain", x1: 0, x2: 0, y1: 0, y2: 1 }, d);
    [["0", "#f8f8f6"], ["0.5", "#b9bcc0"], ["1", "#6d7075"]].forEach(([o, c]) => el("stop", { offset: o, "stop-color": c }, plain));
    const wound = el("linearGradient", { id: id + "wound", x1: 0, x2: 0, y1: 0, y2: 1 }, d);
    [["0", "#f3dcae"], ["0.5", "#b98a4a"], ["1", "#6e4c22"]].forEach(([o, c]) => el("stop", { offset: o, "stop-color": c }, wound));
    const chrome = el("linearGradient", { id: id + "chrome", x1: 0, x2: 1, y1: 0, y2: 0 }, d);
    [["0", "#5d6268"], ["0.35", "#e9ecef"], ["0.6", "#a5abb2"], ["1", "#4a4e53"]].forEach(([o, c]) => el("stop", { offset: o, "stop-color": c }, chrome));
    const shadow = el("filter", { id: id + "shadow", x: "-20%", y: "-20%", width: "140%", height: "160%" }, d);
    el("feDropShadow", { dx: 0, dy: 1.5, stdDeviation: 1.2, "flood-opacity": 0.45 }, shadow);
    return id;
  }

  /**
   * fretboard(svg, opts)
   *  capo   real fret the capo sits on (0 = none)
   *  start  first REAL fret shown (1 = show the nut)
   *  frets  how many real frets to show
   *  width  drawing width in px (draw 1:1 with the container)
   *  notes / prev  [{s, f}] with f = TAB fret (0 = open = sounds from the capo)
   *  ghost  chord name; its shape is played relative to the capo
   *  slide  {s, from, to} in tab frets
   */
  function fretboard(svg, opts = {}) {
    const capo = opts.capo ?? 0;
    const start = Math.max(1, opts.start ?? 1);
    const frets = opts.frets ?? 6;
    const end = start + frets - 1;
    const atNut = start === 1;
    const W = opts.width ?? 720;
    const top = 22, gap = 24, boardH = 5 * gap + 26, H = top + boardH + 24;
    const x0 = atNut ? 54 : 34, right = W - 12;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = "";
    const id = defs(svg);
    const a = scalePos(start - 1), b = scalePos(end);
    const wx = (n) => x0 + ((scalePos(n) - a) / (b - a)) * (right - x0);
    const cx = (p) => (p === 0 ? x0 - 22 : (wx(p - 1) + wx(p)) / 2 + (wx(p) - wx(p - 1)) * 0.12);
    const sy = (s) => top + 13 + s * gap;
    const y1 = top, y2 = top + boardH;
    const phys = (tab) => tab + capo;
    const visible = (p) => (p === 0 ? atNut : p >= start && p <= end);
    const xs = atNut ? x0 - 6 : x0;

    el("rect", { x: x0, y: y1, width: right - x0, height: boardH, rx: 3, fill: "var(--fb-wood)" }, svg);
    el("rect", { x: x0, y: y1, width: right - x0, height: boardH, rx: 3, fill: "#000", filter: `url(#${id}grain)`, opacity: 0.35 }, svg);
    el("rect", { x: x0, y: y1, width: right - x0, height: 2, fill: "#000", opacity: 0.25 }, svg);
    el("rect", { x: x0, y: y2 - 2, width: right - x0, height: 2, fill: "#000", opacity: 0.25 }, svg);
    for (let n = start; n <= end; n++) {
      const mx = (wx(n - 1) + wx(n)) / 2;
      if (n === 12) [1.5, 3.5].forEach((k) => el("circle", { cx: mx, cy: top + 13 + k * gap, r: 5.5, fill: `url(#${id}pearl)` }, svg));
      else if (INLAY.includes(n)) el("circle", { cx: mx, cy: top + 13 + 2.5 * gap, r: 6, fill: `url(#${id}pearl)` }, svg);
    }
    for (let n = start; n <= end; n++) el("rect", { x: wx(n) - 2, y: y1, width: 4, height: boardH, fill: `url(#${id}fret)`, filter: `url(#${id}shadow)` }, svg);
    if (atNut) el("rect", { x: x0 - 6, y: y1 - 2, width: 7, height: boardH + 4, rx: 1.5, fill: "var(--fb-nut, #efe6d2)", filter: `url(#${id}shadow)` }, svg);
    if (capo && start <= capo) {
      const xe = wx(capo - 1);
      if (xe > xs) el("rect", { x: xs, y: y1, width: xe - xs, height: boardH, fill: "var(--background)", opacity: 0.55 }, svg);
    }
    for (let s = 0; s < 6; s++) {
      const w = [1.1, 1.4, 1.9, 2.4, 2.9, 3.4][s];
      el("line", { x1: xs, x2: right, y1: sy(s) + 1.6, y2: sy(s) + 1.6, stroke: "#000", "stroke-opacity": 0.35, "stroke-width": w }, svg);
      el("rect", { x: xs, y: sy(s) - w / 2, width: right - xs, height: w, fill: `url(#${id}${WOUND[s] ? "wound" : "plain"})` }, svg);
      if (WOUND[s]) el("line", { x1: xs, x2: right, y1: sy(s), y2: sy(s), stroke: "#3b2a12", "stroke-opacity": 0.35, "stroke-width": w, "stroke-dasharray": "0.6 1.4" }, svg);
      text(svg, { x: 6, y: sy(s) + 4, "font-size": 11, fill: "var(--fb-label)", "font-family": "var(--font-mono)" }, SHORT[s]);
    }
    if (capo && capo >= start && capo <= end) {
      const xc = wx(capo) - 9;
      const g = el("g", { filter: `url(#${id}shadow)` }, svg);
      el("rect", { x: xc - 5, y: y1 - 8, width: 13, height: boardH + 16, rx: 4, fill: "#1d1d1f" }, g);
      el("rect", { x: xc - 2, y: y1 - 12, width: 7, height: boardH + 24, rx: 3.5, fill: `url(#${id}chrome)` }, g);
      el("path", { d: `M${xc + 1.5},${y2 + 12} q 6,6 26,6 l 6,0 q 4,0 4,-3.5 q 0,-3.5 -4,-3.5 l -10,0 q -14,0 -22,-5 z`, fill: `url(#${id}chrome)` }, g);
      text(svg, { x: xc + 1.5, y: y1 - 14, "text-anchor": "middle", "font-size": 10, "font-weight": 600, fill: "var(--fb-label)", "font-family": "var(--font-sans)" }, `capo · fret ${capo}`);
    }
    for (let n = start; n <= end; n++) {
      if (capo && n === capo) continue;
      text(svg, { x: (wx(n - 1) + wx(n)) / 2, y: y2 + 17, "text-anchor": "middle", "font-size": 10.5, fill: "var(--fb-label)", opacity: n < capo ? 0.45 : 1, "font-family": "var(--font-mono)" }, n);
    }
    if (!atNut) text(svg, { x: x0 - 16, y: top + 13 + 2.5 * gap + 4, "text-anchor": "middle", "font-size": 14, fill: "var(--fb-label)" }, "…");

    const ncx = (tab) => (tab === 0 && capo ? wx(capo) - 7.5 : cx(phys(tab)));
    const seen = (tab) => visible(phys(tab));
    if (opts.ghost && CHORDS[opts.ghost])
      CHORDS[opts.ghost].frets.forEach((f, s) => f !== null && seen(f) && el("circle", { cx: ncx(f), cy: sy(s), r: 10, fill: "var(--fb-ghost)" }, svg));
    (opts.prev || []).filter((n) => seen(n.f)).forEach((n) => el("circle", { cx: ncx(n.f), cy: sy(n.s), r: 10, fill: "var(--fb-note)", opacity: 0.3 }, svg));
    if (opts.slide && seen(opts.slide.from) && seen(opts.slide.to)) {
      const { s, from, to } = opts.slide;
      const xa = ncx(from), xb = ncx(to), y = sy(s), dir = Math.sign(xb - xa) || 1;
      el("circle", { cx: xa, cy: y, r: 11, fill: "none", stroke: "var(--fb-note)", "stroke-width": 2, "stroke-dasharray": "3 3" }, svg);
      el("line", { x1: xa + dir * 12, x2: xb - dir * 16, y1: y, y2: y, stroke: "var(--fb-note)", "stroke-width": 3 }, svg);
      el("path", { d: `M${xb - dir * 16},${y - 6} L${xb - dir * 8},${y} L${xb - dir * 16},${y + 6}Z`, fill: "var(--fb-note)" }, svg);
    }
    (opts.notes || []).filter((n) => seen(n.f)).forEach((n) => {
      el("circle", { class: "fb-note-dot", cx: ncx(n.f), cy: sy(n.s), r: 12, fill: "var(--fb-note)", stroke: "var(--fb-note-ring)", "stroke-width": 2 }, svg);
      text(svg, { x: ncx(n.f), y: sy(n.s) + 4, "text-anchor": "middle", "font-size": 10.5, "font-weight": 600, fill: "var(--fb-note-ink)", "font-family": "var(--font-sans)" }, noteName(n.s, phys(n.f)));
    });
    return svg;
  }

  /** Full-neck strip. Window in REAL frets: {total=15, capo, start, frets, all, notes (tab frets), width} */
  function neck(svg, opts = {}) {
    const total = opts.total ?? 15, capo = opts.capo ?? 0, W = opts.width ?? 640;
    const x0 = 18, right = W - 6, y0 = 7, gap = 4.6, H = y0 + 5 * gap + 20;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = "";
    const wx = (n) => x0 + (scalePos(n) / scalePos(total)) * (right - x0);
    const cx = (p) => (p === 0 ? x0 - 8 : (wx(p - 1) + wx(p)) / 2);
    const phys = (tab) => tab + capo;
    el("rect", { x: x0, y: y0 - 4, width: right - x0, height: 5 * gap + 8, rx: 3, fill: "var(--fb-wood)" }, svg);
    for (let n = 1; n <= total; n++) el("rect", { x: wx(n) - 0.75, y: y0 - 4, width: 1.5, height: 5 * gap + 8, fill: "var(--fb-fret)" }, svg);
    el("rect", { x: x0 - 2, y: y0 - 4, width: 3, height: 5 * gap + 8, fill: "var(--fb-nut, #efe6d2)" }, svg);
    for (let s = 0; s < 6; s++) el("line", { x1: x0, x2: right, y1: y0 + s * gap, y2: y0 + s * gap, stroke: "var(--fb-string)", "stroke-width": 0.6 }, svg);
    if (capo) el("rect", { x: wx(capo) - 5, y: y0 - 6, width: 4, height: 5 * gap + 12, rx: 2, fill: "var(--fb-capo)" }, svg);
    if (opts.start != null) {
      const xa = opts.start === 1 ? x0 - 14 : wx(opts.start - 1);
      const xb = wx(opts.start + opts.frets - 1);
      el("rect", { x: xa, y: 1, width: xb - xa, height: 5 * gap + 12, rx: 4, fill: "var(--neck-window)", stroke: "var(--fb-note)", "stroke-width": 1.5 }, svg);
    }
    const pos = (n) => (n.f === 0 && capo ? wx(capo) - 3 : cx(phys(n.f)));
    (opts.all || []).forEach((n) => el("circle", { cx: pos(n), cy: y0 + n.s * gap, r: 1.8, fill: "var(--fb-note)", opacity: 0.45 }, svg));
    (opts.notes || []).forEach((n) => el("circle", { class: "fb-note-dot", cx: pos(n), cy: y0 + n.s * gap, r: 3.2, fill: "var(--fb-note)" }, svg));
    for (let n = 1; n <= total; n++)
      if (n === 12 || INLAY.includes(n) || n === capo)
        text(svg, { x: cx(n), y: H - 3, "text-anchor": "middle", "font-size": 9, fill: "var(--fb-label)", "font-family": "var(--font-mono)" }, n === capo ? `capo ${n}` : n);
    return { svg, fretAt: (x) => { for (let n = 1; n <= total; n++) if (x < wx(n)) return n; return total; } };
  }

  /** Chord diagram. With a capo the capo is drawn across its fret and the shape moves up with it. */
  function chord(name, opts = {}) {
    const c = CHORDS[name], capo = opts.capo ?? 0;
    const rows = capo ? 4 + capo : 4;
    const W = 104, x0 = 18, y0 = 26, sw = 15, fh = 18, H = y0 + rows * fh + (capo ? 24 : 10);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${name} chord shape${capo ? `, capo on fret ${capo}` : ""}` });
    el("rect", { x: x0 - 2, y: y0 - 5, width: sw * 5 + 4, height: 5, rx: 1, fill: "var(--cd-nut)" }, svg);
    for (let f = 0; f <= rows; f++) el("line", { x1: x0, x2: x0 + sw * 5, y1: y0 + f * fh, y2: y0 + f * fh, stroke: "var(--cd-line)" }, svg);
    for (let i = 0; i < 6; i++) el("line", { x1: x0 + i * sw, x2: x0 + i * sw, y1: y0, y2: y0 + rows * fh, stroke: "var(--cd-line)" }, svg);
    for (let f = 1; f <= rows; f++) text(svg, { x: 3, y: y0 + (f - 0.5) * fh + 3, "font-size": 8.5, fill: "var(--cd-line)", opacity: 0.8, "font-family": "var(--font-mono)" }, f);
    const fy = (tab) => y0 + (tab + capo - 0.5) * fh;
    if (capo) el("rect", { x: x0 - 6, y: y0 + (capo - 0.5) * fh - 5, width: sw * 5 + 12, height: 10, rx: 5, fill: "var(--fb-capo)" }, svg);
    if (c.barre) el("rect", { x: x0 - 6, y: fy(c.barre) - 7, width: sw * 5 + 12, height: 14, rx: 7, fill: "var(--fb-note)" }, svg);
    c.frets.forEach((f, s) => {
      const x = x0 + (5 - s) * sw;
      if (f === null) text(svg, { x, y: y0 - 10, "text-anchor": "middle", "font-size": 11, fill: "var(--cd-line)" }, "×");
      else if (f === 0) el("circle", { cx: x, cy: y0 - 13, r: 3.6, fill: "none", stroke: "var(--cd-line)", "stroke-width": 1.3 }, svg);
      else if (!(c.barre && f === c.barre)) {
        el("circle", { cx: x, cy: fy(f), r: 7, fill: "var(--fb-note)" }, svg);
        text(svg, { x, y: fy(f) + 3.5, "text-anchor": "middle", "font-size": 9, "font-weight": 600, fill: "var(--fb-note-ink)" }, c.fingers[s]);
      }
    });
    if (capo) text(svg, { x: W / 2, y: H - 6, "text-anchor": "middle", "font-size": 9.5, fill: "var(--cd-line)", "font-family": "var(--font-sans)" }, `${name} shape · capo ${capo}`);
    return svg;
  }

  window.GT = { fretboard, neck, chord, CHORDS, scalePos };
})();
