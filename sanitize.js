import { contentBounds } from "./render.js";

const TYPES = new Set(["path", "rect", "ellipse", "line", "arrow", "text", "note", "image", "link", "conn"]);
const COLOR = /^#[0-9a-fA-F]{3,8}$/;
const UPLOAD_SRC = /^\/uploads\/[a-z0-9]{8,24}\.(png|jpg|gif|webp)$/;
const LIM = 100000;
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.max(-LIM, Math.min(LIM, Number(v))) : d);
const color = (v, d) => (typeof v === "string" && COLOR.test(v) ? v : d);
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

export const MAX_ELEMENTS = 3000;

export function sanitizeCanvas(input) {
  if (!Array.isArray(input)) throw new Error("Canvas must be an array.");
  if (input.length > MAX_ELEMENTS) throw new Error(`A board can hold up to ${MAX_ELEMENTS} items.`);
  const seen = new Set();
  const out = [];
  for (const e of input) {
    if (!e || typeof e !== "object" || !TYPES.has(e.t)) continue;
    let id = str(e.id, 24).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!id || seen.has(id)) id = Math.random().toString(36).slice(2, 12);
    seen.add(id);
    const base = { id, t: e.t };
    if (e.o !== undefined && Number(e.o) < 1) base.o = Math.min(1, Math.max(0.1, Math.round(num(e.o, 1) * 100) / 100));
    if (e.lk === true) base.lk = true;
    if (e.d === true && ["rect", "ellipse", "line", "arrow", "conn"].includes(e.t)) base.d = true;
    switch (e.t) {
      case "path": {
        const pts = Array.isArray(e.pts) ? e.pts.slice(0, 6000).map((v) => Math.round(num(v) * 10) / 10) : [];
        if (pts.length < 2) continue;
        out.push({ ...base, pts: pts.length % 2 ? pts.slice(0, -1) : pts, c: color(e.c, "#1b2630"), s: Math.min(40, Math.max(1, num(e.s, 4))) });
        break;
      }
      case "rect": case "ellipse":
        out.push({ ...base, x: num(e.x), y: num(e.y), w: num(e.w), h: num(e.h), c: color(e.c, "#1b2630"), f: e.f === "none" || !e.f ? "none" : color(e.f, "none"), s: Math.min(40, Math.max(1, num(e.s, 4))) });
        break;
      case "line": case "arrow":
        out.push({ ...base, x: num(e.x), y: num(e.y), x2: num(e.x2), y2: num(e.y2), c: color(e.c, "#1b2630"), s: Math.min(40, Math.max(1, num(e.s, 4))) });
        break;
      case "text":
        out.push({ ...base, x: num(e.x), y: num(e.y), tx: str(e.tx, 4000), c: color(e.c, "#1b2630"), fs: Math.min(160, Math.max(8, num(e.fs, 18))) });
        break;
      case "note":
        out.push({ ...base, x: num(e.x), y: num(e.y), w: Math.max(60, num(e.w, 220)), h: Math.max(60, num(e.h, 160)), tx: str(e.tx, 4000), f: color(e.f, "#fde68a"), fs: Math.min(64, Math.max(10, num(e.fs, 16))) });
        break;
      case "link": {
        let u; try { u = new URL(String(e.url || "")); } catch { continue; }
        if (!/^https?:$/.test(u.protocol) || u.username || u.password) continue;
        out.push({ ...base, x: num(e.x), y: num(e.y), w: Math.max(140, num(e.w, 240)), h: Math.max(56, num(e.h, 72)), url: u.toString().slice(0, 500), tx: str(e.tx, 80), c: color(e.c, "#2f7de1") });
        break;
      }
      case "conn": {
        const a = str(e.a, 24).replace(/[^a-zA-Z0-9_-]/g, ""), b = str(e.b, 24).replace(/[^a-zA-Z0-9_-]/g, "");
        if (!a || !b || a === b) continue;
        out.push({ ...base, a, b, c: color(e.c, "#1b2630"), s: Math.min(40, Math.max(1, num(e.s, 3))), ar: e.ar === true });
        break;
      }
      case "image":
        if (!UPLOAD_SRC.test(e.src || "")) continue;
        out.push({ ...base, x: num(e.x), y: num(e.y), w: Math.max(10, num(e.w, 300)), h: Math.max(10, num(e.h, 200)), src: e.src });
        break;
    }
  }
  const ids = new Set(out.map((x) => x.id));
  return out.filter((x) => x.t !== "conn" || (ids.has(x.a) && ids.has(x.b)));
}

export function canvasMeta(els) {
  const b = contentBounds(els);
  const img = els.find((e) => e.t === "image");
  return {
    el_count: els.length,
    cover: img ? img.src : null,
    cover_ratio: img ? Math.min(1.6, Math.max(0.6, img.h / img.w)) : null,
    hasBounds: !!b,
  };
}

export const imageExt = (buf) => {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString("latin1", 1, 4) === "PNG") return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.toString("latin1", 0, 4) === "GIF8") return "gif";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
};
