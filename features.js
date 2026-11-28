// Extra features that make boards easier to see and keep track of. Everything here is client-side and stored in this browser only.
import { h, icon, avatar, modal, toast, compact, timeAgo } from "./ui.js";
import { api, state } from "./api.js";
import { requireLogin } from "./components.js";

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

// ---- card size (Large / Standard / Compact) ----
export const DENSITIES = [["large", "Large"], ["standard", "Standard"], ["compact", "Compact"]];
export const getDensity = () => { const d = read("cc-card-size", "standard"); return DENSITIES.some(([k]) => k === d) ? d : "standard"; };
export function setDensity(d) { write("cc-card-size", d); window.dispatchEvent(new Event("cc:density")); }
export const densityShift = () => ({ large: -1, standard: 0, compact: 1 })[getDensity()];

// ---- saved searches ----
export const getSaved = () => read("cc-saved-searches", []);
export function saveSearch(s) {
  const list = getSaved().filter((x) => !(x.q === s.q && x.tag === s.tag && x.sort === s.sort));
  if (!s.q && !s.tag) { toast("Type a search or pick a tag first.", true); return false; }
  list.unshift({ q: s.q || "", tag: s.tag || "", sort: s.sort || "trending" }); write("cc-saved-searches", list.slice(0, 8)); toast("Search saved"); return true;
}
export const removeSaved = (i) => { const l = getSaved(); l.splice(i, 1); write("cc-saved-searches", l); };

// ---- recently viewed ----
export const getRecent = () => read("cc-recent-boards", []);
export function trackViewed(b) { write("cc-recent-boards", [{ id: b.id, title: b.title, t: Date.now() }, ...getRecent().filter((x) => x.id !== b.id)].slice(0, 8)); }

export function forgetBoard(id) { write("cc-recent-boards", getRecent().filter((x) => x.id !== id)); }
/** Drop recents that were deleted, made private or can no longer be opened. Keeps them if the check itself fails (offline). */
export async function pruneRecent() {
  const list = getRecent(); if (!list.length) return list;
  try {
    const { ids } = await api(`/boards/check?ids=${encodeURIComponent(list.map((x) => x.id).join(","))}`);
    const live = list.filter((x) => ids.includes(x.id));
    if (live.length !== list.length) write("cc-recent-boards", live);
    return live;
  } catch { return list; }
}

// ---- export a board as SVG / PNG (uses the same preview the cards show) ----
async function fetchSvg(id, dark) {
  const r = await fetch(`/api/boards/${id}/preview.svg${dark ? "?dark=1" : ""}`, { credentials: "same-origin" });
  if (!r.ok) throw new Error("Couldn't load that board's preview.");
  return r.text();
}
const slug = (t) => String(t || "board").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "board";
function save(blob, name) { const u = URL.createObjectURL(blob); const a = h("a", { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }
export async function exportBoard(board, kind = "png") {
  try {
    const dark = document.documentElement.dataset.theme === "dark";
    const svg = await fetchSvg(board.id, dark);
    if (kind === "svg") { save(new Blob([svg], { type: "image/svg+xml" }), `${slug(board.title)}.svg`); toast("SVG downloaded"); return; }
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const img = new Image(); img.decoding = "async";
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("Couldn't draw the export.")); img.src = url; });
    const vb = (svg.match(/viewBox="([\d.\-\s]+)"/) || [])[1]?.split(/\s+/).map(Number);
    const w = img.naturalWidth || vb?.[2] || 1200, hgt = img.naturalHeight || vb?.[3] || 900, k = Math.min(3, 2400 / Math.max(w, hgt));
    const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(hgt * k);
    const g = c.getContext("2d"); g.fillStyle = dark ? "#0b1015" : "#ffffff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    c.toBlob((b) => { if (!b) return toast("Export failed", true); save(b, `${slug(board.title)}.png`); toast("PNG downloaded"); }, "image/png");
  } catch (e) { toast(e.message, true); }
}
export async function copyLink(id) { const url = `${location.origin}/b/${id}`; try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch { toast(url); } }

// ---- quick view: see a card big, without leaving the feed ----
export function quickView(b, { onList = [], index = -1, onFollow } = {}) {
  const prev = index > 0 ? onList[index - 1] : null, next = index >= 0 && index < onList.length - 1 ? onList[index + 1] : null;
  let closeFn = () => {};
  const go = (t, i) => () => { closeFn(); setTimeout(() => quickView(t, { onList, index: i }), 30); };
  const keys = (e) => { if (e.key === "ArrowLeft" && prev) go(prev, index - 1)(); else if (e.key === "ArrowRight" && next) go(next, index + 1)(); };
  document.addEventListener("keydown", keys);
  closeFn = modal((box, close) => {
    box.classList.add("qv");
    const dark = document.documentElement.dataset.theme === "dark";
    const src = b.cover || `/api/boards/${b.id}/preview.svg${dark ? "?dark=1" : ""}`;
    box.append(
      h("div", { class: "qv-media" }, h("img", { src, alt: `Preview of ${b.title}` }),
        prev ? h("button", { class: "qv-nav l", "aria-label": "Previous board", onclick: go(prev, index - 1) }, icon("left")) : null,
        next ? h("button", { class: "qv-nav r", "aria-label": "Next board", onclick: go(next, index + 1) }, icon("right")) : null),
      h("div", { class: "qv-side" },
        h("div", { class: "modal-head" }, h("h2", null, b.title), h("button", { class: "icon-btn", "aria-label": "Close", onclick: close }, icon("x"))),
        h("a", { class: "qv-by", href: `/u/${b.owner.handle}`, onclick: close }, avatar(b.owner, "sm"), h("b", null, b.owner.name), h("span", { class: "muted" }, `@${b.owner.handle}`)),
        b.description ? h("p", { class: "qv-desc" }, b.description) : h("p", { class: "qv-desc muted" }, "No description yet."),
        b.lookingFor ? h("div", { class: "qv-ask" }, h("b", null, "Looking for"), h("span", null, b.lookingFor)) : null,
        h("div", { class: "qv-stats" }, h("span", null, icon("heart"), compact(b.followers), " followers"), h("span", null, icon("comment"), compact(b.comments), " comments"), h("span", null, icon("eye"), compact(b.views || 0), " views"), h("span", null, icon("calendar"), "Updated " + timeAgo(b.updatedAt))),
        b.tags?.length ? h("div", { class: "qv-tags" }, b.tags.slice(0, 10).map((t) => h("a", { class: "chip", href: `/explore?tag=${encodeURIComponent(t)}`, onclick: close }, t))) : null,
        h("div", { class: "qv-actions" },
          h("a", { class: "btn primary lg", href: `/b/${b.id}`, onclick: close }, "Open board", icon("right")),
          h("button", { class: "btn lg", onclick: async (e) => { if (!requireLogin("Sign in to follow boards.")) return; const on = !b.following; try { const r = await api(`/boards/${b.id}/follow`, { method: on ? "POST" : "DELETE" }); b.following = on; b.followers = r.followers; e.currentTarget.classList.toggle("following", on); e.currentTarget.lastChild.textContent = on ? "Following" : "Follow"; onFollow?.(b); } catch (err) { toast(err.message, true); } } }, icon("heart"), b.following ? "Following" : "Follow")),
        h("div", { class: "qv-tools" }, h("button", { class: "btn sm", onclick: () => copyLink(b.id) }, icon("link"), "Copy link"), h("button", { class: "btn sm", onclick: () => exportBoard(b, "png") }, icon("download"), "PNG"), h("button", { class: "btn sm", onclick: () => exportBoard(b, "svg") }, icon("download"), "SVG")),
        (prev || next) ? h("p", { class: "muted small" }, "Tip: use the ← → arrow keys to flip through boards.") : null));
  }, { wide: true, onClose: () => document.removeEventListener("keydown", keys) });
}
