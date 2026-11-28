// Shared by the browser (live editor/viewer) and the server (preview thumbnails).
// Board model: an array of elements. Types: path, rect, ellipse, line, arrow, text, note, image, link, conn.
// Any element may carry o (opacity 0.1-1), lk (locked) and d (dashed, for strokes). conn joins two elements by id.
export const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";
export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const n = (v) => Math.round(Number(v) * 100) / 100 || 0;

export function wrapText(text, maxW, fs) {
  const cw = fs * 0.56;
  const max = Math.max(1, Math.floor(maxW / cw));
  const out = [];
  for (const para of String(text || "").split("\n")) {
    if (!maxW) { out.push(para); continue; }
    let line = "";
    for (const word of para.split(" ")) {
      let w = word;
      while (w.length > max) {
        if (line) { out.push(line); line = ""; }
        out.push(w.slice(0, max)); w = w.slice(max);
      }
      if (!line) line = w;
      else if ((line + " " + w).length <= max) line += " " + w;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

function textLines(el) {
  const fs = el.fs || 18;
  return el.t === "note" ? wrapText(el.tx, el.w - 28, fs) : String(el.tx || "").split("\n");
}

export function bounds(el) {
  switch (el.t) {
    case "path": {
      const p = el.pts || [];
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (let i = 0; i < p.length; i += 2) { x1 = Math.min(x1, p[i]); x2 = Math.max(x2, p[i]); y1 = Math.min(y1, p[i + 1]); y2 = Math.max(y2, p[i + 1]); }
      if (!isFinite(x1)) return { x: 0, y: 0, w: 0, h: 0 };
      const s = (el.s || 4) / 2;
      return { x: x1 - s, y: y1 - s, w: x2 - x1 + s * 2, h: y2 - y1 + s * 2 };
    }
    case "line": case "arrow": {
      const s = (el.s || 4) / 2 + (el.t === "arrow" ? 8 : 0);
      const x = Math.min(el.x, el.x2) - s, y = Math.min(el.y, el.y2) - s;
      return { x, y, w: Math.abs(el.x2 - el.x) + s * 2, h: Math.abs(el.y2 - el.y) + s * 2 };
    }
    case "text": {
      const fs = el.fs || 18, lines = textLines(el);
      const w = Math.max(24, ...lines.map((l) => l.length * fs * 0.56));
      return { x: el.x, y: el.y, w, h: Math.max(1, lines.length) * fs * 1.35 };
    }
    case "conn": return { x: 0, y: 0, w: 0, h: 0 };
    default:
      return { x: Math.min(el.x, el.x + el.w), y: Math.min(el.y, el.y + el.h), w: Math.abs(el.w), h: Math.abs(el.h) };
  }
}

/** Point on the edge of element `el` facing (tx, ty), so connectors meet shapes instead of crossing them. */
function edgePoint(el, tx, ty) {
  const b = bounds(el), cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const k = 1 / Math.max(Math.abs(dx) / Math.max(b.w / 2, 1), Math.abs(dy) / Math.max(b.h / 2, 1));
  return [cx + dx * k, cy + dy * k];
}
export function connectorLine(el, els) {
  const A = els.find((x) => x.id === el.a), B = els.find((x) => x.id === el.b);
  if (!A || !B || A.t === "conn" || B.t === "conn") return null;
  const ba = bounds(A), bb = bounds(B);
  const [x1, y1] = edgePoint(A, bb.x + bb.w / 2, bb.y + bb.h / 2), [x2, y2] = edgePoint(B, ba.x + ba.w / 2, ba.y + ba.h / 2);
  return { x1, y1, x2, y2 };
}
export function renderElement(el, opts = {}) {
  const inner = renderOne(el, opts);
  if (!inner || (el.o === undefined && !el.lk)) return inner;
  // opacity lives on a wrapper so it works for every element type
  return inner.replace(/^<(\w+)/, (m, tag) => `<${tag} opacity="${Number(el.o) || 1}"`);
}
function renderOne(el, opts = {}) {
  const id = opts.noId ? "" : ` data-id="${esc(el.id)}"`;
  const c = esc(el.c || "#1b2630");
  const sw = el.s || 4;
  const dash = el.d ? ` stroke-dasharray="${sw * 2.2} ${sw * 2}"` : "";
  switch (el.t) {
    case "conn": {
      const l = opts.els ? connectorLine(el, opts.els) : null;
      if (!l) return `<g${id}></g>`;
      const a = Math.atan2(l.y2 - l.y1, l.x2 - l.x1), L = 10 + sw * 2, hx = (d) => n(l.x2 - L * Math.cos(a + d)), hy = (d) => n(l.y2 - L * Math.sin(a + d));
      return `<g${id} stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" fill="none"${dash}><line x1="${n(l.x1)}" y1="${n(l.y1)}" x2="${n(l.x2)}" y2="${n(l.y2)}"/>${el.ar ? `<path stroke-dasharray="none" d="M${hx(0.45)} ${hy(0.45)}L${n(l.x2)} ${n(l.y2)}L${hx(-0.45)} ${hy(-0.45)}"/>` : ""}</g>`;
    }
    case "link": {
      let host = ""; try { host = new URL(el.url).hostname.replace(/^www\./, ""); } catch { /* ignore */ }
      const title = (el.tx || host).slice(0, Math.max(8, Math.floor((el.w - 60) / 8)));
      return `<g${id}><rect x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" rx="14" fill="#ffffff" stroke="${c}" stroke-width="2" filter="url(#cc-sh)"/><circle cx="${n(el.x + 28)}" cy="${n(el.y + el.h / 2)}" r="13" fill="${c}" opacity=".16"/><path d="M${n(el.x + 22)} ${n(el.y + el.h / 2 + 3)}l6-6m-3-1.5l2-2a3.5 3.5 0 015 5l-2 2m-4 1.5l-2 2a3.5 3.5 0 01-5-5l2-2" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" transform="translate(2 -1)"/><text x="${n(el.x + 52)}" y="${n(el.y + el.h / 2 - 9)}" font-family="${FONT}" font-size="15" font-weight="650" fill="#16202a" dominant-baseline="hanging">${esc(title)}</text><text x="${n(el.x + 52)}" y="${n(el.y + el.h / 2 + 8)}" font-family="${FONT}" font-size="12" fill="#6b7783" dominant-baseline="hanging">${esc(host.slice(0, 38))}</text></g>`;
    }
    case "path": {
      const p = el.pts || [];
      if (p.length < 4) return `<circle${id} cx="${n(p[0])}" cy="${n(p[1])}" r="${sw / 2}" fill="${c}"/>`;
      let d = `M${n(p[0])} ${n(p[1])}`;
      for (let i = 2; i < p.length - 2; i += 2) d += `Q${n(p[i])} ${n(p[i + 1])} ${n((p[i] + p[i + 2]) / 2)} ${n((p[i + 1] + p[i + 3]) / 2)}`;
      d += `L${n(p[p.length - 2])} ${n(p[p.length - 1])}`;
      return `<path${id} d="${d}" fill="none" stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    case "rect":
      return `<rect${id} x="${n(Math.min(el.x, el.x + el.w))}" y="${n(Math.min(el.y, el.y + el.h))}" width="${n(Math.abs(el.w))}" height="${n(Math.abs(el.h))}" rx="10" fill="${esc(el.f || "none")}" stroke="${c}" stroke-width="${sw}"${dash}/>`;
    case "ellipse":
      return `<ellipse${id} cx="${n(el.x + el.w / 2)}" cy="${n(el.y + el.h / 2)}" rx="${n(Math.abs(el.w) / 2)}" ry="${n(Math.abs(el.h) / 2)}" fill="${esc(el.f || "none")}" stroke="${c}" stroke-width="${sw}"${dash}/>`;
    case "line":
      return `<line${id} x1="${n(el.x)}" y1="${n(el.y)}" x2="${n(el.x2)}" y2="${n(el.y2)}" stroke="${c}" stroke-width="${sw}" stroke-linecap="round"${dash}/>`;
    case "arrow": {
      const a = Math.atan2(el.y2 - el.y, el.x2 - el.x), L = 10 + sw * 2;
      const hx = (d) => n(el.x2 - L * Math.cos(a + d)), hy = (d) => n(el.y2 - L * Math.sin(a + d));
      return `<g${id} stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" fill="none"${dash}><line x1="${n(el.x)}" y1="${n(el.y)}" x2="${n(el.x2)}" y2="${n(el.y2)}"/><path d="M${hx(0.45)} ${hy(0.45)}L${n(el.x2)} ${n(el.y2)}L${hx(-0.45)} ${hy(-0.45)}"/></g>`;
    }
    case "text": {
      const fs = el.fs || 18, lines = textLines(el);
      return `<text${id} x="${n(el.x)}" y="${n(el.y)}" font-family="${FONT}" font-size="${fs}" font-weight="500" fill="${c}" dominant-baseline="hanging">${lines.map((l, i) => `<tspan x="${n(el.x)}" dy="${i ? fs * 1.35 : 0}">${esc(l) || "&#8203;"}</tspan>`).join("")}</text>`;
    }
    case "note": {
      const fs = el.fs || 16, lines = textLines(el);
      return `<g${id}><rect x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" rx="8" fill="${esc(el.f || "#fde68a")}" filter="url(#cc-sh)"/><text x="${n(el.x + 14)}" y="${n(el.y + 14)}" font-family="${FONT}" font-size="${fs}" font-weight="500" fill="#1b2630" dominant-baseline="hanging">${lines.map((l, i) => `<tspan x="${n(el.x + 14)}" dy="${i ? fs * 1.35 : 0}">${esc(l) || "&#8203;"}</tspan>`).join("")}</text></g>`;
    }
    case "image":
      if (opts.placeholderImages)
        return `<rect${id} x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" rx="8" fill="#d9e2ec"/>`;
      return `<image${id} href="${esc(el.src)}" x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" preserveAspectRatio="xMidYMid slice"/>`;
  }
  return "";
}

export const SVG_DEFS = `<defs><filter id="cc-sh" x="-10%" y="-10%" width="125%" height="135%"><feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0f1720" flood-opacity=".14"/></filter></defs>`;

export function contentBounds(els) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const el of els) {
    if (el.t === "conn") continue;
    const b = bounds(el);
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y); x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
  }
  return isFinite(x1) ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null;
}

// Returns { svg, ratio } where ratio = height / width, clamped so cards stay nicely proportioned.
export function previewSvg(els, { dark = false } = {}) {
  const b = contentBounds(els) || { x: 0, y: 0, w: 400, h: 300 };
  const pad = Math.max(40, Math.max(b.w, b.h) * 0.08);
  let w = Math.max(b.w + pad * 2, 200), h = Math.max(b.h + pad * 2, 160);
  let ratio = Math.min(1.5, Math.max(0.62, h / w));
  if (h / w < ratio) h = w * ratio; else w = h / ratio;
  const x = b.x + b.w / 2 - w / 2, y = b.y + b.h / 2 - h / 2;
  const bg = dark ? "#18212b" : "#f3f5f4", dot = dark ? "#2a3643" : "#d8dedb";
  const body = els.map((e) => renderElement(e, { noId: true, placeholderImages: true, els })).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(x)} ${n(y)} ${n(w)} ${n(h)}" width="800" height="${Math.round(800 * ratio)}">${SVG_DEFS}<defs><pattern id="g" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="${dot}"/></pattern></defs><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${bg}"/><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="url(#g)"/>${body}</svg>`;
  return { svg, ratio: Math.round(ratio * 1000) / 1000 };
}
