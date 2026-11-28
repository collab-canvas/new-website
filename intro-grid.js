// Fullscreen grid of live mini-canvases for the welcome intro.
// Every tile is a real <canvas> that sketches its own little scene (wireframes, charts, sticky notes, flows…)
// on one shared requestAnimationFrame loop, with a collaborator cursor drifting over some of them.

const PALETTES = [
  ["#8a526d", "#e3acb8"], ["#445c68", "#a4c2c1"], ["#aa7749", "#efd397"], ["#574c80", "#bcb4e6"],
  ["#67764d", "#bdc69b"], ["#99504c", "#e5b5a8"], ["#4b657e", "#a9c8e5"], ["#875f81", "#d8b3ce"],
  ["#7a6849", "#e3ce9c"], ["#435e57", "#a6c4ad"], ["#865971", "#e2b6cb"], ["#566279", "#bdc3da"],
];
const NAMES = ["Mia", "Jay", "Sam", "Noor", "Kai", "Ana", "Leo", "Zoe"];

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t) => 1 - Math.pow(1 - clamp(t), 3);
const easeIO = (t) => { t = clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
// A small deterministic random generator, so a tile keeps the same drawing every loop.
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const seg = (t, a, b) => clamp((t - a) / (b - a));   // progress of t inside [a, b]

/** Strokes the first `p` (0..1) of a polyline. */
function poly(ctx, pts, p) {
  if (p <= 0 || pts.length < 2) return;
  let total = 0;
  const lens = [];
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); lens.push(l); total += l; }
  let left = total * clamp(p);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length && left > 0; i++) {
    const l = lens[i - 1];
    if (left >= l) { ctx.lineTo(pts[i][0], pts[i][1]); left -= l; }
    else { const k = left / l; ctx.lineTo(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k); left = 0; }
  }
  ctx.stroke();
}
const rectPts = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
const circlePts = (cx, cy, r, n = 40) => Array.from({ length: n + 1 }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2 - Math.PI / 2) * r, cy + Math.sin((i / n) * Math.PI * 2 - Math.PI / 2) * r]);

// ---- scenes: draw(ctx, w, h, t, c, r) where t is 0..1 through the loop, c the palette, r this tile's random ----
const SCENES = [
  function wireframe(ctx, w, h, t, c) {
    const m = w * 0.12;
    poly(ctx, rectPts(m, m, w - m * 2, h * 0.14), seg(t, 0, 0.18));
    poly(ctx, [[m, h * 0.42], [w - m, h * 0.42]], seg(t, 0.15, 0.3));
    poly(ctx, [[m, h * 0.54], [w * 0.8, h * 0.54]], seg(t, 0.25, 0.4));
    poly(ctx, [[m, h * 0.66], [w * 0.62, h * 0.66]], seg(t, 0.35, 0.5));
    poly(ctx, rectPts(m, h * 0.76, w * 0.3, h * 0.12), seg(t, 0.5, 0.65));
    const f = ease(seg(t, 0.62, 0.8));
    ctx.fillStyle = c[1]; ctx.globalAlpha = 0.5 * f; ctx.fillRect(m, h * 0.76, w * 0.3 * f, h * 0.12); ctx.globalAlpha = 1;
  },
  function chart(ctx, w, h, t, c, r) {
    const n = 5, m = w * 0.14, bw = (w - m * 2) / (n * 1.6);
    poly(ctx, [[m, h * 0.14], [m, h * 0.84], [w - m, h * 0.84]], seg(t, 0, 0.2));
    for (let i = 0; i < n; i++) {
      const target = 0.25 + r() * 0.55, p = ease(seg(t, 0.15 + i * 0.09, 0.4 + i * 0.09));
      const bh = (h * 0.66) * target * p, x = m + bw * 0.4 + i * bw * 1.6;
      ctx.globalAlpha = 0.55; ctx.fillStyle = c[1]; ctx.fillRect(x, h * 0.84 - bh, bw, bh); ctx.globalAlpha = 1;
      ctx.strokeRect(x, h * 0.84 - bh, bw, bh);
    }
  },
  function stickies(ctx, w, h, t, c, r) {
    for (let i = 0; i < 3; i++) {
      const s = w * (0.3 + r() * 0.06), x = w * (0.16 + i * 0.24 + (r() - 0.5) * 0.06), y = h * (0.2 + (i % 2) * 0.28 + (r() - 0.5) * 0.06), rot = (r() - 0.5) * 0.3;
      const p = ease(seg(t, i * 0.14, 0.2 + i * 0.14));
      if (p <= 0) continue;
      ctx.save(); ctx.translate(x + s / 2, y + s / 2); ctx.rotate(rot); ctx.scale(p, p);
      ctx.globalAlpha = 0.85; ctx.fillStyle = i === 1 ? "#ffd8e2" : c[1]; ctx.fillRect(-s / 2, -s / 2, s, s * 0.9); ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(20,16,26,.55)"; ctx.lineWidth = 1.6;
      poly(ctx, [[-s * 0.32, -s * 0.18], [s * 0.3, -s * 0.18]], seg(t, 0.3 + i * 0.1, 0.5 + i * 0.1));
      poly(ctx, [[-s * 0.32, s * 0.06], [s * 0.1, s * 0.06]], seg(t, 0.4 + i * 0.1, 0.6 + i * 0.1));
      ctx.restore();
    }
  },
  function shapes(ctx, w, h, t, c) {
    poly(ctx, circlePts(w * 0.3, h * 0.36, w * 0.17), seg(t, 0, 0.3));
    poly(ctx, [[w * 0.56, h * 0.58], [w * 0.74, h * 0.2], [w * 0.9, h * 0.58], [w * 0.56, h * 0.58]], seg(t, 0.25, 0.55));
    poly(ctx, rectPts(w * 0.2, h * 0.62, w * 0.3, h * 0.24), seg(t, 0.5, 0.8));
    const f = ease(seg(t, 0.6, 0.85));
    ctx.fillStyle = c[1]; ctx.globalAlpha = 0.45 * f; ctx.beginPath(); ctx.arc(w * 0.3, h * 0.36, w * 0.17 * f, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  },
  function flow(ctx, w, h, t, c) {
    const boxes = [[0.1, 0.18], [0.58, 0.18], [0.34, 0.64]], bw = w * 0.32, bh = h * 0.2;
    boxes.forEach(([x, y], i) => poly(ctx, rectPts(w * x, h * y, bw, bh), seg(t, i * 0.2, 0.2 + i * 0.2)));
    ctx.strokeStyle = c[1];
    poly(ctx, [[w * 0.42, h * 0.28], [w * 0.58, h * 0.28]], seg(t, 0.45, 0.6));
    poly(ctx, [[w * 0.74, h * 0.38], [w * 0.74, h * 0.52], [w * 0.5, h * 0.52], [w * 0.5, h * 0.64]], seg(t, 0.6, 0.85));
  },
  function sketch(ctx, w, h, t, c, r) {
    const pts = [], n = 38, a = 0.5 + r() * 1.2, ph = r() * 6;
    for (let i = 0; i <= n; i++) { const x = w * (0.1 + (i / n) * 0.8); pts.push([x, h * (0.5 + Math.sin(i / n * Math.PI * 2 * a + ph) * 0.26 + Math.sin(i * 1.7) * 0.015)]); }
    poly(ctx, pts, seg(t, 0, 0.75));
    ctx.fillStyle = c[1];
    for (let i = 0; i < 4; i++) { const f = ease(seg(t, 0.55 + i * 0.07, 0.7 + i * 0.07)); const p = pts[Math.round(((i + 1) / 5) * n)]; ctx.beginPath(); ctx.arc(p[0], p[1], 4.5 * f, 0, Math.PI * 2); ctx.fill(); }
  },
];

function paintTile(tile, now) {
  const { ctx, canvas, w, h, scene, colors, phase, seed, dur, cursor, name, reduced } = tile;
  if (!w || !h) return;
  const cycle = reduced ? 0.92 : ((now / 1000 + phase) % dur) / dur;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, colors[0]); g.addColorStop(1, "#16121c");
  ctx.setTransform(tile.dpr, 0, 0, tile.dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // faint dot grid, like the real canvas
  ctx.fillStyle = "rgba(255,255,255,.07)";
  for (let x = 12; x < w; x += 18) for (let y = 12; y < h; y += 18) ctx.fillRect(x, y, 1.2, 1.2);

  const fade = cycle < 0.04 ? cycle / 0.04 : cycle > 0.94 ? (1 - cycle) / 0.06 : 1;
  const t = clamp(cycle / 0.9);
  ctx.save();
  ctx.globalAlpha = clamp(fade);
  ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = colors[1];
  SCENES[scene](ctx, w, h, t, colors, rng(seed));
  ctx.restore();

  if (cursor && !reduced) {
    const a = now / 1000 * 0.45 + phase, x = w * (0.5 + Math.cos(a * 1.3) * 0.28), y = h * (0.5 + Math.sin(a) * 0.26);
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "rgba(0,0,0,.45)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 14); ctx.lineTo(4, 10.6); ctx.lineTo(7.4, 16); ctx.lineTo(9.6, 14.8); ctx.lineTo(6.4, 9.6); ctx.lineTo(11, 9.4); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.font = "600 10px system-ui, sans-serif";
    const tw = ctx.measureText(name).width + 12;
    ctx.fillStyle = "#ce3d69";
    ctx.beginPath(); ctx.roundRect(11, 14, tw, 16, 8); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.fillText(name, 17, 25.5);
    ctx.restore();
  }
}

/**
 * Builds the grid inside `host` and starts animating it. Returns { destroy }.
 * The grid fills the host (position it fullscreen in CSS).
 */
export function mountIntroGrid(host) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let tiles = [], raf = 0, cols = 0, rows = 0, resizeTimer = 0, alive = true, mx = 0, my = 0, px = 0, py = 0;

  function build() {
    const W = host.clientWidth || window.innerWidth, H = host.clientHeight || window.innerHeight;
    cols = clamp(Math.round(W / 210), 3, 8);
    rows = clamp(Math.round(H / 170), 3, 6);
    host.style.setProperty("--cols", cols);
    host.style.setProperty("--rows", rows);
    host.replaceChildren();
    tiles = [];
    const total = cols * rows;
    for (let i = 0; i < total; i++) {
      const col = i % cols, row = Math.floor(i / cols);
      const canvas = document.createElement("canvas");
      canvas.className = "cc-intro-tile";
      canvas.setAttribute("aria-hidden", "true");
      // Ripple outwards from the centre.
      const dist = Math.hypot(col - (cols - 1) / 2, row - (rows - 1) / 2) / Math.hypot(cols / 2, rows / 2);
      canvas.style.setProperty("--in-delay", `${(0.05 + dist * 0.75).toFixed(2)}s`);
      host.append(canvas);
      const seed = 7919 * (i + 3);
      tiles.push({
        canvas, ctx: canvas.getContext("2d"), w: 0, h: 0, dpr: 1,
        scene: (i * 5 + row * 2) % SCENES.length,
        colors: PALETTES[(i * 7 + row) % PALETTES.length],
        phase: (i % 7) * 0.9 + row * 0.6, seed, dur: 6.4 + (i % 4) * 0.7,
        cursor: i % 5 === 2, name: NAMES[i % NAMES.length], reduced,
      });
    }
    size();
  }

  function size() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    for (const t of tiles) {
      const r = t.canvas.getBoundingClientRect();
      t.w = Math.max(1, Math.round(t.canvas.offsetWidth || r.width));
      t.h = Math.max(1, Math.round(t.canvas.offsetHeight || r.height));
      t.dpr = dpr;
      t.canvas.width = Math.round(t.w * dpr);
      t.canvas.height = Math.round(t.h * dpr);
    }
    if (reduced) tiles.forEach((t) => paintTile(t, 0));
  }

  function frame(now) {
    if (!alive) return;
    // Pointer parallax: the whole grid eases a few pixels towards the cursor.
    px += (mx - px) * 0.05; py += (my - py) * 0.05;
    host.style.setProperty("--px", `${px.toFixed(2)}px`);
    host.style.setProperty("--py", `${py.toFixed(2)}px`);
    for (const t of tiles) paintTile(t, now);
    raf = requestAnimationFrame(frame);
  }

  const onMove = (e) => { mx = (e.clientX / window.innerWidth - 0.5) * -22; my = (e.clientY / window.innerHeight - 0.5) * -16; };
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (alive) { build(); } }, 180); };

  build();
  if (!reduced) {
    raf = requestAnimationFrame(frame);
    window.addEventListener("pointermove", onMove, { passive: true });
  }
  window.addEventListener("resize", onResize);

  return {
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      clearTimeout(resizeTimer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", onResize);
    },
  };
}
