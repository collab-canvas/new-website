import { renderElement, SVG_DEFS, bounds, contentBounds, wrapText, connectorLine } from "./render.js";
import { h, icon, toast, clear, modal } from "./ui.js";

const NS = "http://www.w3.org/2000/svg";
const COLORS = ["#16202a", "#d64545", "#e8832a", "#e8b42a", "#2fb385", "#2f7de1", "#8271e7", "#e05a9c"];
const NOTE_FILLS = ["#fde68a", "#fecdd3", "#fed7aa", "#fef08a", "#bbf7d0", "#bfdbfe", "#ddd6fe", "#fbcfe8"];
const SIZES = [3, 6, 12];
const uid = () => Math.random().toString(36).slice(2, 12);
const clone = (o) => JSON.parse(JSON.stringify(o));
const TOOLS = [
  ["select", "pointer", "Select & transform (V)"], ["hand", "hand", "Pan (H)"], null,
  ["pen", "pen", "Draw (P)"], ["eraser", "eraser", "Eraser (E)"], null,
  ["rect", "square", "Rectangle (R)"], ["ellipse", "circle", "Ellipse (O)"], ["line", "line", "Line (L)"], ["arrow", "arrow", "Arrow (A)"], null,
  ["text", "type", "Text (T)"], ["note", "note", "Sticky note (N)"], ["image", "image", "Upload image (I)"], ["imgurl", "globe", "Image from a link (U)"], ["link", "link", "Link card (K)"], ["conn", "chain", "Chain two items together (C)"],
];
const KEYS = { v: "select", h: "hand", p: "pen", e: "eraser", r: "rect", o: "ellipse", l: "line", a: "arrow", t: "text", n: "note", i: "image", u: "imgurl", k: "link", c: "conn" };

function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy;
  let t = l ? ((px - x1) * dx + (py - y1) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function hit(el, x, y, tol, els) {
  switch (el.t) {
    case "conn": { const l = els && connectorLine(el, els); return !!l && distSeg(x, y, l.x1, l.y1, l.x2, l.y2) <= (el.s || 3) / 2 + tol + 2; }
    case "path": {
      const p = el.pts, r = (el.s || 4) / 2 + tol;
      if (p.length < 4) return Math.hypot(x - p[0], y - p[1]) <= r;
      for (let i = 0; i < p.length - 2; i += 2) if (distSeg(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= r) return true;
      return false;
    }
    case "line": case "arrow": return distSeg(x, y, el.x, el.y, el.x2, el.y2) <= (el.s || 4) / 2 + tol;
    case "rect": {
      const b = bounds(el), r = (el.s || 4) / 2 + tol;
      const outer = x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r;
      if (!outer) return false;
      if (el.f && el.f !== "none") return true;
      return !(x > b.x + r && x < b.x + b.w - r && y > b.y + r && y < b.y + b.h - r);
    }
    case "ellipse": {
      const b = bounds(el), rx = Math.max(1, b.w / 2), ry = Math.max(1, b.h / 2);
      const d = Math.hypot((x - (b.x + rx)) / rx, (y - (b.y + ry)) / ry), m = Math.min(rx, ry);
      if (el.f && el.f !== "none") return d <= 1 + tol / m;
      return Math.abs(d - 1) * m <= (el.s || 4) / 2 + tol;
    }
    default: { const b = bounds(el); return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol; }
  }
}
function moved(o, dx, dy) {
  const e = clone(o);
  if (e.t === "conn") return e;
  if (e.t === "path") e.pts = o.pts.map((v, i) => v + (i % 2 ? dy : dx));
  else { e.x += dx; e.y += dy; if (e.t === "line" || e.t === "arrow") { e.x2 += dx; e.y2 += dy; } }
  return e;
}

export function createEditor(shell, { elements, canEdit, onChange, upload, importUrl }) {
  let els = clone(elements || []);
  let view = { x: 0, y: 0, z: 1 };
  let tool = "select", color = COLORS[0], size = SIZES[0], fillShapes = false;
  let sel = null, connFrom = null, clip = null, drag = null, editing = null, spaceDown = false, destroyed = false, fitted = false;
  const pointers = new Map();
  let pinch = null;
  let hist = [JSON.stringify(els)], hi = 0;

  shell.style.backgroundImage = "radial-gradient(circle, var(--line-2) 1.4px, transparent 1.6px)";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "board");
  svg.innerHTML = `${SVG_DEFS}<g class="world"><g class="els" style="pointer-events:none"></g><g class="ov"></g></g>`;
  shell.append(svg);
  const world = svg.querySelector(".world"), elsG = svg.querySelector(".els"), ov = svg.querySelector(".ov");

  // ---------- chrome ----------
  const zoomLabel = h("span", null, "100%");
  const zoomBar = h("div", { class: "zoombar" },
    h("button", { class: "tool", "data-tip": "Zoom out", "aria-label": "Zoom out", onclick: () => zoomBy(1 / 1.25) }, icon("minus")),
    zoomLabel,
    h("button", { class: "tool", "data-tip": "Zoom in", "aria-label": "Zoom in", onclick: () => zoomBy(1.25) }, icon("plus")),
    h("button", { class: "tool", "data-tip": "Fit to content", "aria-label": "Fit to content", onclick: () => fit(true) }, icon("fit")));
  shell.append(zoomBar);
  const emptyEl = h("div", { class: "canvas-empty" }, h("div", null, h("b", null, canEdit ? "Your canvas is empty" : "Nothing on this canvas yet"), canEdit ? "Start with a sketch, reference image or sticky note." : "The creator hasn't added anything yet.", canEdit ? h("button", { class: "btn primary sm", onclick: () => setTool("note") }, icon("note"), "Add a sticky note") : null));
  shell.append(emptyEl);

  let toolBtns = {}, swatches = [], sizeBtns = [], undoBtn, redoBtn, delBtn, fillBtn, customInput, dashBtn, opBtn, lockBtn, frontBtn, backBtn, dupBtn;
  const fileInput = h("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", class: "sr", tabindex: "-1", onchange: () => { const f = fileInput.files[0]; fileInput.value = ""; if (f) addImageFile(f); } });
  if (canEdit) {
    const bar = h("div", { class: "toolbar-f", role: "toolbar", "aria-label": "Whiteboard tools" });
    for (const t of TOOLS) {
      if (!t) { bar.append(h("span", { class: "sep" })); continue; }
      const b = h("button", { class: "tool", "data-tip": t[2], "aria-label": t[2], onclick: () => setTool(t[0]) }, icon(t[1]));
      toolBtns[t[0]] = b; bar.append(b);
    }
    const style = h("div", { class: "toolbar-f style-f", role: "toolbar", "aria-label": "Colour and stroke" });
    COLORS.forEach((c, i) => {
      const b = h("button", { class: "swatch", style: { background: c }, "aria-label": `Colour ${i + 1}`, onclick: () => setColor(i) });
      swatches.push(b); style.append(b);
    });
    style.append(h("span", { class: "sep" }));
    const sz = h("div", { class: "sizes" });
    SIZES.forEach((s, i) => { const b = h("button", { "aria-label": `Stroke ${i + 1}`, onclick: () => setSize(s) }, h("i", { style: { width: `${4 + i * 4}px`, height: `${4 + i * 4}px` } })); sizeBtns.push(b); sz.append(b); });
    style.append(sz);
    fillBtn = h("button", { class: "tool", "data-tip": "Fill shapes", "aria-label": "Fill shapes", onclick: () => { fillShapes = !fillShapes; syncChrome(); } }, icon("layers"));
    style.append(fillBtn);
    customInput = h("input", { type: "color", class: "swatch custom", value: "#2f7de1", title: "Any colour", "aria-label": "Custom colour", oninput: (e) => applyColor(e.target.value) });
    style.append(customInput, h("span", { class: "sep" }));
    dashBtn = h("button", { class: "tool", "data-tip": "Dashed line", "aria-label": "Dashed line", onclick: () => patchSel((el) => { el.d = !el.d; if (!el.d) delete el.d; }) }, icon("dash"));
    opBtn = h("button", { class: "tool", "data-tip": "Opacity (click to cycle)", "aria-label": "Opacity", onclick: cycleOpacity }, icon("opacity"));
    lockBtn = h("button", { class: "tool", "data-tip": "Lock / unlock item", "aria-label": "Lock item", onclick: () => patchSel((el) => { if (el.lk) delete el.lk; else el.lk = true; }, true) }, icon("lock"));
    frontBtn = h("button", { class: "tool", "data-tip": "Bring to front (])", "aria-label": "Bring to front", onclick: () => reorder(true) }, icon("front"));
    backBtn = h("button", { class: "tool", "data-tip": "Send to back ([)", "aria-label": "Send to back", onclick: () => reorder(false) }, icon("back"));
    dupBtn = h("button", { class: "tool", "data-tip": "Duplicate (Ctrl+D)", "aria-label": "Duplicate", onclick: duplicate }, icon("copy"));
    style.append(dashBtn, opBtn, lockBtn, frontBtn, backBtn, dupBtn);
    bar.append(h("span", { class: "sep" }));
    undoBtn = h("button", { class: "tool", "data-tip": "Undo (Ctrl+Z)", "aria-label": "Undo", onclick: undo }, icon("undo"));
    redoBtn = h("button", { class: "tool", "data-tip": "Redo (Ctrl+Shift+Z)", "aria-label": "Redo", onclick: redo }, icon("redo"));
    delBtn = h("button", { class: "tool", "data-tip": "Delete (Del)", "aria-label": "Delete selected", onclick: deleteSel }, icon("trash"));
    bar.append(undoBtn, redoBtn, delBtn);
    shell.append(style);
    shell.append(bar, fileInput);
  } else {
    shell.append(h("div", { class: "hint" }, "Drag to pan · Ctrl + scroll to zoom"));
  }

  function syncChrome() {
    shell.className = `canvas-shell t-${canEdit ? tool : "hand"}${spaceDown ? " panning" : ""}`;
    emptyEl.style.display = els.length ? "none" : "";   // must run for viewers too, or "Nothing on this canvas" covers real content
    if (!canEdit) return;
    for (const [k, b] of Object.entries(toolBtns)) b.classList.toggle("on", k === tool);
    swatches.forEach((b, i) => b.classList.toggle("on", COLORS[i] === color));
    sizeBtns.forEach((b, i) => b.classList.toggle("on", SIZES[i] === size));
    fillBtn.classList.toggle("on", fillShapes);
    undoBtn.disabled = hi <= 0; redoBtn.disabled = hi >= hist.length - 1; delBtn.disabled = !sel;
    const cur = get(sel);
    for (const b of [dashBtn, opBtn, lockBtn, frontBtn, backBtn, dupBtn]) b.disabled = !cur;
    if (cur) { dashBtn.classList.toggle("on", !!cur.d); lockBtn.classList.toggle("on", !!cur.lk); lockBtn.replaceChildren(icon(cur.lk ? "lock" : "unlock")); opBtn.classList.toggle("on", cur.o !== undefined && cur.o < 1); }
    shell.dataset.conn = tool === "conn" ? (connFrom ? "Now pick the second item" : "Pick the first item") : "";
  }
  function setTool(t) {
    if (t === "image") { fileInput.click(); return; }
    if (t === "imgurl") { imageFromLink(); return; }
    commitEdit(); connFrom = null;
    tool = t;
    if (t !== "select") sel = null;
    renderOverlay(); syncChrome();
  }
  function setColor(i) { applyColor(COLORS[i], NOTE_FILLS[i]); }
  function applyColor(hex, noteFill) {
    color = hex;
    const el = get(sel);
    if (el && !el.lk) {
      if (el.t === "note") el.f = noteFill || hex; else if (el.t !== "image") { el.c = color; if (el.f && el.f !== "none") el.f = color + "22"; }
      updateNode(el); commit();
    }
    syncChrome();
  }
  function patchSel(fn, allowLocked) {
    const el = get(sel); if (!el || (el.lk && !allowLocked)) return;
    fn(el); updateNode(el); renderOverlay(); commit();
  }
  function cycleOpacity() { patchSel((el) => { const steps = [1, 0.75, 0.5, 0.25], i = steps.findIndex((v) => v <= (el.o ?? 1) + 1e-6); const nx = steps[(i + 1) % steps.length]; if (nx === 1) delete el.o; else el.o = nx; }); }
  function setSize(s) {
    size = s;
    const el = get(sel);
    if (el && ["path", "rect", "ellipse", "line", "arrow"].includes(el.t)) { el.s = s; updateNode(el); renderOverlay(); commit(); }
    else if (el && el.t === "text") { el.fs = 14 + SIZES.indexOf(s) * 8; updateNode(el); renderOverlay(); commit(); }
    syncChrome();
  }

  // ---------- model ----------
  const get = (id) => els.find((e) => e.id === id);
  function nodeOf(id) { return elsG.querySelector(`[data-id="${CSS.escape(id)}"]`); }
  function updateNode(el, noRefresh) {
    const t = document.createElementNS(NS, "g");
    t.innerHTML = renderElement(el, { els });
    const fresh = t.firstElementChild, old = nodeOf(el.id);
    if (!fresh) return;
    if (old) old.replaceWith(fresh); else elsG.append(fresh);
    if (!noRefresh && el.t !== "conn") for (const c of els) if (c.t === "conn" && (c.a === el.id || c.b === el.id)) updateNode(c, true);
  }
  function renderAll() {
    elsG.innerHTML = els.map((e) => renderElement(e, { els })).join("");
    renderOverlay(); syncChrome();
  }
  function commit() {
    const snap = JSON.stringify(els);
    if (snap === hist[hi]) { syncChrome(); return; }
    hist = hist.slice(0, hi + 1); hist.push(snap);
    if (hist.length > 80) hist.shift();
    hi = hist.length - 1;
    syncChrome(); onChange?.(els);
  }
  function restore(i) {
    hi = i; els = JSON.parse(hist[hi]);
    if (sel && !get(sel)) sel = null;
    renderAll(); onChange?.(els);
  }
  function undo() { commitEdit(); if (hi > 0) restore(hi - 1); }
  function redo() { if (hi < hist.length - 1) restore(hi + 1); }
  function deleteSel() { const cur = get(sel); if (!cur || cur.lk) return toast(cur?.lk ? "Unlock it first." : "Nothing selected.", !!cur); els = els.filter((e) => e.id !== sel && !(e.t === "conn" && (e.a === sel || e.b === sel))); sel = null; renderAll(); commit(); }
  function duplicate() {
    const el = get(sel); if (!el) return;
    if (el.t === "conn") return;
    const c = moved(el, 24, 24); c.id = uid(); delete c.lk; els.push(c); sel = c.id; renderAll(); commit();
  }
  function reorder(front) {
    const i = els.findIndex((e) => e.id === sel); if (i < 0) return;
    const [el] = els.splice(i, 1); front ? els.push(el) : els.unshift(el); renderAll(); commit();
  }

  // ---------- selection overlay ----------
  function renderOverlay() {
    const el = canEdit && tool === "select" ? get(sel) : null;
    if (!el) { ov.innerHTML = ""; return; }
    if (el.t === "conn") { const l = connectorLine(el, els); ov.innerHTML = l ? `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" class="sel-box" style="stroke-width:${6 / view.z}px;fill:none;opacity:.5"/>` : ""; return; }
    const b = bounds(el), z = view.z, pad = 6 / z, hs = 11 / z;
    const hd = (x, y, n) => `<rect class="sel-handle" data-handle="${n}" x="${x - hs / 2}" y="${y - hs / 2}" width="${hs}" height="${hs}" rx="${hs / 3}" style="stroke-width:${2 / z}px"/>`;
    let s = `<rect class="sel-box" x="${b.x - pad}" y="${b.y - pad}" width="${b.w + pad * 2}" height="${b.h + pad * 2}" rx="${6 / z}" style="stroke-width:${1.5 / z}px;stroke-dasharray:${5 / z} ${4 / z}"/>`;
    if (["rect", "ellipse", "note", "image", "link", "text"].includes(el.t) && !el.lk) s += hd(b.x + b.w + pad, b.y + b.h + pad, "se");
    if ((el.t === "line" || el.t === "arrow") && !el.lk) s += hd(el.x, el.y, "p1") + hd(el.x2, el.y2, "p2");
    ov.innerHTML = s;
  }

  // ---------- view ----------
  function applyView() {
    world.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.z})`);
    shell.style.backgroundPosition = `${view.x}px ${view.y}px`;
    shell.style.backgroundSize = `${28 * view.z}px ${28 * view.z}px`;
    zoomLabel.textContent = `${Math.round(view.z * 100)}%`;
    renderOverlay();
  }
  const size2 = () => { const r = svg.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, t: r.top }; };
  function zoomAt(sx, sy, z2) {
    z2 = Math.max(0.1, Math.min(4, z2));
    const k = z2 / view.z;
    view.x = sx - (sx - view.x) * k; view.y = sy - (sy - view.y) * k; view.z = z2; applyView();
  }
  function zoomBy(k) { const s = size2(); zoomAt(s.w / 2, s.h / 2, view.z * k); }
  function fit() {
    const s = size2(); if (!s.w) return;
    const b = contentBounds(els);
    if (!b) { view = { x: s.w / 2 - 150, y: s.h / 2 - 100, z: 1 }; applyView(); return; }
    const pad = 90, z = Math.min(1.2, Math.max(0.1, Math.min((s.w - pad * 2) / Math.max(b.w, 1), (s.h - pad * 2 - (canEdit ? 50 : 0)) / Math.max(b.h, 1))));
    view = { z, x: s.w / 2 - (b.x + b.w / 2) * z, y: (s.h - (canEdit ? 50 : 0)) / 2 - (b.y + b.h / 2) * z };
    applyView();
  }
  const ro = new ResizeObserver(() => { if (!fitted && size2().w) { fitted = true; fit(); } });
  ro.observe(svg);
  const toWorld = (e) => { const s = size2(); return { x: (e.clientX - s.l - view.x) / view.z, y: (e.clientY - s.t - view.y) / view.z, sx: e.clientX - s.l, sy: e.clientY - s.t }; };
  const centerWorld = () => { const s = size2(); return { x: (s.w / 2 - view.x) / view.z, y: (s.h / 2 - view.y) / view.z }; };

  function hitTop(x, y, skip) {
    const tol = 6 / view.z;
    for (let i = els.length - 1; i >= 0; i--) if (els[i].id !== skip && hit(els[i], x, y, tol, els)) return els[i];
    return null;
  }

  // ---------- text editing ----------
  function startEdit(el) {
    commitEdit();
    const node = nodeOf(el.id); if (node) node.style.display = "none";
    const note = el.t === "note", fs = (el.fs || (note ? 16 : 18)) * view.z;
    const ta = h("textarea", { class: `text-edit${note ? " note" : ""}`, spellcheck: "false", "aria-label": "Edit text" });
    ta.value = el.tx || "";
    const place = () => {
      const x = view.x + el.x * view.z, y = view.y + el.y * view.z;
      ta.style.cssText = `left:${x}px;top:${y}px;font:500 ${fs}px/1.35 var(--font);color:${note ? "#1b2630" : el.c};`;
      if (note) { ta.style.width = `${el.w * view.z}px`; ta.style.height = `${el.h * view.z}px`; ta.style.padding = `${14 * view.z}px`; }
      else { const lines = ta.value.split("\n"); ta.style.width = `${Math.max(60, Math.max(...lines.map((l) => l.length)) * fs * 0.58 + 16)}px`; ta.style.height = `${Math.max(1, lines.length) * fs * 1.35 + 6}px`; }
    };
    ta.addEventListener("input", place);
    ta.addEventListener("blur", () => setTimeout(commitEdit, 0));
    ta.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); ta.blur(); } e.stopPropagation(); });
    shell.append(ta); place();
    editing = { el, ta, isNew: !!el._new };
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
  }
  function commitEdit() {
    if (!editing) return;
    const { el, ta, isNew } = editing; editing = null;
    const val = ta.value; ta.remove(); delete el._new;
    const node = nodeOf(el.id); if (node) node.style.display = "";
    if (!val.trim()) { els = els.filter((e) => e.id !== el.id); sel = null; renderAll(); if (!isNew) commit(); return; }
    el.tx = val;
    if (el.t === "note") { const need = wrapText(val, el.w - 28, el.fs || 16).length * (el.fs || 16) * 1.35 + 30; if (need > el.h) el.h = Math.ceil(need); }
    updateNode(el); renderOverlay(); commit(); syncChrome();
  }

  // ---------- images ----------
  async function addImageFile(file) {
    if (!canEdit || !upload) return;
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) return toast("Use a PNG, JPG, GIF or WebP image.", true);
    toast("Uploading image…");
    try {
      let dim = { width: 320, height: 220 };
      try { const bm = await createImageBitmap(file); dim = { width: bm.width || 320, height: bm.height || 220 }; bm.close?.(); } catch {}
      const { url } = await upload(file);
      const w = Math.min(380, dim.width), hgt = Math.round((dim.height / dim.width) * w), c = centerWorld();
      const el = { id: uid(), t: "image", x: Math.round(c.x - w / 2), y: Math.round(c.y - hgt / 2), w, h: hgt, src: url };
      els.push(el); sel = el.id; tool = "select"; renderAll(); commit();
    } catch (e) { toast(e.message, true); }
  }

  // ---------- links & images from the web ----------
  function linkModal(p) {
    modal((box, close) => {
      const url = h("input", { class: "input", placeholder: "https://…", inputmode: "url", maxlength: "500" });
      const title = h("input", { class: "input", placeholder: "Title (optional)", maxlength: "80" });
      const go = () => {
        let u; try { u = new URL(/^https?:\/\//i.test(url.value.trim()) ? url.value.trim() : "https://" + url.value.trim()); } catch { return toast("Enter a valid web address.", true); }
        if (!/^https?:$/.test(u.protocol)) return toast("Only http(s) links can be added.", true);
        const el = { id: uid(), t: "link", x: Math.round(p.x - 120), y: Math.round(p.y - 36), w: 240, h: 72, url: u.toString(), tx: title.value.trim(), c: color === COLORS[0] ? "#2f7de1" : color };
        els.push(el); sel = el.id; close(); renderAll(); commit();
      };
      url.addEventListener("keydown", (e) => e.key === "Enter" && go());
      box.append(h("h2", null, "Add a link card"), h("p", { class: "sub" }, "Click it (or double-click while editing) to open the page in a new tab."), h("label", { class: "field" }, h("span", null, "Web address"), url), h("label", { class: "field" }, h("span", null, "Title"), title), h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => close() }, "Cancel"), h("button", { class: "btn primary", onclick: go }, "Add link")));
    });
  }
  function imageFromLink() {
    if (!importUrl) return toast("Image links aren't available here.", true);
    modal((box, close) => {
      const url = h("input", { class: "input", placeholder: "https://example.com/picture.png", inputmode: "url" });
      const go = h("button", { class: "btn primary", onclick: async () => {
        go.disabled = true;
        try {
          const { url: src } = await importUrl(url.value.trim());
          let dim = { width: 320, height: 220 };
          try { const bm = await createImageBitmap(await (await fetch(src)).blob()); dim = { width: bm.width || 320, height: bm.height || 220 }; bm.close?.(); } catch {}
          const w = Math.min(380, dim.width), hgt = Math.round((dim.height / dim.width) * w), c = centerWorld();
          const el = { id: uid(), t: "image", x: Math.round(c.x - w / 2), y: Math.round(c.y - hgt / 2), w, h: hgt, src };
          els.push(el); sel = el.id; tool = "select"; close(); renderAll(); commit();
        } catch (e) { toast(e.message, true); go.disabled = false; }
      } }, "Add image");
      url.addEventListener("keydown", (e) => e.key === "Enter" && go.click());
      box.append(h("h2", null, "Add an image from a link"), h("p", { class: "sub" }, "Paste the address of a PNG, JPG, GIF or WebP. We save a copy to your board so it never breaks. Only add images you have the right to use."), h("label", { class: "field" }, h("span", null, "Image address"), url), h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => close() }, "Cancel"), go));
    });
  }

  // ---------- pointer handling ----------
  function onDown(e) {
    if (e.pointerType === "mouse" && e.button === 2) return;
    svg.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { cancelDrag(); const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: view.z }; return; }
    if (pointers.size > 2) return;
    const p = toWorld(e);
    if (!canEdit && e.button === 0) { const l = hitTop(p.x, p.y); if (l?.t === "link") { drag = { kind: "open", url: l.url, sx: p.sx, sy: p.sy }; return; } }
    const wantPan = e.button === 1 || spaceDown || !canEdit || tool === "hand";
    if (wantPan) { drag = { kind: "pan", sx: p.sx, sy: p.sy, vx: view.x, vy: view.y }; shell.classList.add("panning"); return; }
    if (editing) commitEdit();
    if (tool === "select") {
      const handle = e.target?.dataset?.handle;
      const cur = get(sel);
      if (handle && cur) { drag = { kind: "handle", handle, id: cur.id, orig: clone(cur), p }; return; }
      const el = hitTop(p.x, p.y);
      if (el && el.lk) { sel = el.id; renderOverlay(); syncChrome(); drag = { kind: "pan", sx: p.sx, sy: p.sy, vx: view.x, vy: view.y }; return; }
      if (el && el.t === "conn") { sel = el.id; renderOverlay(); syncChrome(); return; }
      if (el) { sel = el.id; drag = { kind: "move", id: el.id, orig: clone(el), p, moved: false }; renderOverlay(); syncChrome(); }
      else { sel = null; renderOverlay(); syncChrome(); drag = { kind: "pan", sx: p.sx, sy: p.sy, vx: view.x, vy: view.y }; }
      return;
    }
    if (tool === "pen") {
      const el = { id: uid(), t: "path", pts: [p.x, p.y], c: color, s: size };
      els.push(el); updateNode(el); drag = { kind: "pen", id: el.id }; emptyEl.style.display = "none"; return;
    }
    if (tool === "conn") {
      const t = hitTop(p.x, p.y); if (!t || t.t === "conn") { connFrom = null; syncChrome(); return; }
      if (!connFrom) { connFrom = t.id; sel = t.id; renderOverlay(); syncChrome(); return; }
      if (t.id === connFrom) return;
      if (els.some((x) => x.t === "conn" && ((x.a === connFrom && x.b === t.id) || (x.a === t.id && x.b === connFrom)))) { toast("Those two are already chained."); connFrom = null; syncChrome(); return; }
      const c = { id: uid(), t: "conn", a: connFrom, b: t.id, c: color, s: 3, ar: true }; connFrom = null;
      els.push(c); sel = c.id; renderAll(); commit(); return;
    }
    if (tool === "link") { linkModal(p); tool = "select"; syncChrome(); return; }
    if (tool === "eraser") { drag = { kind: "erase", changed: false }; eraseAt(p); return; }
    if (["rect", "ellipse", "line", "arrow"].includes(tool)) {
      const el = tool === "line" || tool === "arrow"
        ? { id: uid(), t: tool, x: p.x, y: p.y, x2: p.x, y2: p.y, c: color, s: size }
        : { id: uid(), t: tool, x: p.x, y: p.y, w: 0, h: 0, c: color, f: fillShapes ? color + "22" : "none", s: size };
      els.push(el); updateNode(el); drag = { kind: "shape", id: el.id, p }; emptyEl.style.display = "none"; return;
    }
    if (tool === "text") {
      const el = { id: uid(), t: "text", x: p.x, y: p.y, tx: "", c: color, fs: 14 + SIZES.indexOf(size) * 8 + 4, _new: true };
      els.push(el); sel = el.id; startEdit(el); tool = "select"; syncChrome(); return;
    }
    if (tool === "note") {
      const i = COLORS.indexOf(color);
      const el = { id: uid(), t: "note", x: p.x - 110, y: p.y - 80, w: 220, h: 170, tx: "", f: NOTE_FILLS[i < 0 ? 0 : i], fs: 16, _new: true };
      els.push(el); updateNode(el); sel = el.id; renderOverlay(); startEdit(el); tool = "select"; syncChrome(); return;
    }
  }
  function onMove(e) {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()], s = size2();
      zoomAt((a.x + b.x) / 2 - s.l, (a.y + b.y) / 2 - s.t, pinch.z * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
      return;
    }
    if (!drag) return;
    const p = toWorld(e);
    switch (drag.kind) {
      case "pan": view.x = drag.vx + (p.sx - drag.sx); view.y = drag.vy + (p.sy - drag.sy); applyView(); break;
      case "move": {
        const dx = p.x - drag.p.x, dy = p.y - drag.p.y;
        if (!drag.moved && Math.hypot(dx, dy) * view.z < 3) break;
        drag.moved = true;
        const el = get(drag.id), n = moved(drag.orig, dx, dy);
        Object.assign(el, n); updateNode(el); renderOverlay(); break;
      }
      case "handle": {
        const el = get(drag.id), o = drag.orig;
        if (drag.handle === "p1") { el.x = p.x; el.y = p.y; }
        else if (drag.handle === "p2") { el.x2 = p.x; el.y2 = p.y; }
        else if (o.t === "image") { const w = Math.max(30, p.x - o.x); el.w = w; el.h = Math.max(30, Math.round((w * o.h) / Math.max(1, o.w))); }
        else if (o.t === "text") { const ob = bounds(o); const scale = Math.max(0.45, Math.min(4, Math.max((p.x - o.x) / Math.max(24, ob.w), (p.y - o.y) / Math.max(24, ob.h)))); el.fs = Math.max(8, Math.min(120, (o.fs || 18) * scale)); }
        else { el.w = Math.max(40, p.x - o.x); el.h = Math.max(40, p.y - o.y); }
        updateNode(el); renderOverlay(); break;
      }
      case "pen": {
        const el = get(drag.id), n = el.pts.length, lx = el.pts[n - 2], ly = el.pts[n - 1];
        if (Math.hypot(p.x - lx, p.y - ly) * view.z < 2) break;
        el.pts.push(p.x, p.y); updateNode(el); break;
      }
      case "shape": {
        const el = get(drag.id);
        let dx = p.x - drag.p.x, dy = p.y - drag.p.y;
        if (e.shiftKey) {
          if (el.t === "line" || el.t === "arrow") { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(dx, dy); dx = Math.cos(a) * l; dy = Math.sin(a) * l; }
          else { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m; }
        }
        if (el.t === "line" || el.t === "arrow") { el.x2 = drag.p.x + dx; el.y2 = drag.p.y + dy; }
        else { el.x = Math.min(drag.p.x, drag.p.x + dx); el.y = Math.min(drag.p.y, drag.p.y + dy); el.w = Math.abs(dx); el.h = Math.abs(dy); }
        updateNode(el); break;
      }
      case "erase": eraseAt(p); break;
    }
  }
  function eraseAt(p) {
    const el = hitTop(p.x, p.y);
    if (el && !el.lk) { els = els.filter((x) => x.id !== el.id && !(x.t === "conn" && (x.a === el.id || x.b === el.id))); renderAll(); drag.changed = true; if (sel === el.id) sel = null; }
  }
  function cancelDrag() {
    if (!drag) return;
    if (drag.kind === "pen" || drag.kind === "shape") { els = els.filter((e) => e.id !== drag.id); nodeOf(drag.id)?.remove(); }
    if (drag.kind === "move" || drag.kind === "handle") { const el = get(drag.id); if (el) { Object.assign(el, drag.orig); updateNode(el); } }
    drag = null; shell.classList.remove("panning"); renderOverlay();
  }
  function onUp(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (!drag) return;
    const d = drag; drag = null; shell.classList.remove("panning");
    switch (d.kind) {
      case "open": { const p = toWorld(e); if (Math.hypot(p.sx - d.sx, p.sy - d.sy) < 6) window.open(d.url, "_blank", "noopener,noreferrer"); break; }
      case "move": if (d.moved) commit(); break;
      case "handle": commit(); renderOverlay(); break;
      case "pen": commit(); break;
      case "erase": if (d.changed) { renderOverlay(); commit(); } break;
      case "shape": {
        const el = get(d.id); if (!el) break;
        const tiny = el.t === "line" || el.t === "arrow" ? Math.hypot(el.x2 - el.x, el.y2 - el.y) * view.z < 6 : el.w * view.z < 6 && el.h * view.z < 6;
        if (tiny) { els = els.filter((x) => x.id !== el.id); nodeOf(el.id)?.remove(); syncChrome(); } else commit();
        break;
      }
    }
    syncChrome();
  }
  svg.addEventListener("pointerdown", onDown);
  let moveEv = null, moveRaf = 0;
  const flushMove = () => { if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; } const ev = moveEv; moveEv = null; if (ev) onMove(ev); };
  svg.addEventListener("pointermove", (e) => {
    if (pinch || pointers.size > 1) { onMove(e); return; }
    moveEv = e;
    if (!moveRaf) moveRaf = requestAnimationFrame(() => { moveRaf = 0; flushMove(); });
  });
  svg.addEventListener("pointerup", (e) => { flushMove(); onUp(e); });
  svg.addEventListener("pointercancel", (e) => { flushMove(); onUp(e); });
  svg.addEventListener("contextmenu", (e) => e.preventDefault());
  svg.addEventListener("dblclick", (e) => {
    if (!canEdit) return;
    const p = toWorld(e), el = hitTop(p.x, p.y);
    if (el && !el.lk && (el.t === "text" || el.t === "note")) { sel = el.id; startEdit(el); }
    else if (el?.t === "link") window.open(el.url, "_blank", "noopener,noreferrer");
  });
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const s = size2();
    if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - s.l, e.clientY - s.t, view.z * Math.exp(-e.deltaY * 0.01));
    else { view.x -= e.deltaX; view.y -= e.deltaY; applyView(); }
  }, { passive: false });

  // drag & drop / paste images
  shell.addEventListener("dragover", (e) => { if (canEdit) e.preventDefault(); });
  shell.addEventListener("drop", (e) => { if (!canEdit) return; e.preventDefault(); const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith("image/")); if (f) addImageFile(f); });
  const onPaste = (e) => {
    if (!canEdit || /input|textarea/i.test(document.activeElement?.tagName || "")) return;
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); addImageFile(f); }
  };
  document.addEventListener("paste", onPaste);

  // keyboard
  const onKey = (e) => {
    if (destroyed || /input|textarea|select/i.test(e.target?.tagName || "") || e.target?.isContentEditable) return;
    if (document.querySelector(".scrim")) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === " " && !spaceDown) { spaceDown = true; e.preventDefault(); syncChrome(); return; }
    if (!canEdit) return;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); duplicate(); return; }
    if (mod && e.key.toLowerCase() === "c") { const el = get(sel); if (el && el.t !== "conn") clip = clone(el); return; }
    if (mod && e.key.toLowerCase() === "v" && clip) { e.preventDefault(); const c = moved(clip, 30, 30); c.id = uid(); delete c.lk; clip = clone(c); els.push(c); sel = c.id; renderAll(); commit(); return; }
    if (mod) return;
    if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); deleteSel(); return; }
    if (e.key === "Escape") { sel = null; connFrom = null; renderOverlay(); syncChrome(); return; }
    if (e.key === "]") return reorder(true);
    if (e.key === "[") return reorder(false);
    if (e.key.startsWith("Arrow") && sel && !get(sel)?.lk && get(sel)?.t !== "conn") {
      e.preventDefault();
      const st = e.shiftKey ? 20 : 4, el = get(sel);
      const n = moved(el, e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0, e.key === "ArrowUp" ? -st : e.key === "ArrowDown" ? st : 0);
      Object.assign(el, n); updateNode(el); renderOverlay(); commit(); return;
    }
    const t = KEYS[e.key.toLowerCase()]; if (t) setTool(t);
  };
  const onKeyUp = (e) => { if (e.key === " ") { spaceDown = false; syncChrome(); } };
  document.addEventListener("keydown", onKey);
  document.addEventListener("keyup", onKeyUp);

  renderAll(); applyView(); syncChrome();
  return {
    getElements: () => els,
    fit,
    destroy() { destroyed = true; ro.disconnect(); document.removeEventListener("keydown", onKey); document.removeEventListener("keyup", onKeyUp); document.removeEventListener("paste", onPaste); commitEdit(); },
    flush: commitEdit,
  };
}
