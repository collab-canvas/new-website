import { h, icon, avatar, modal, toast, timeAgo, compact, clear, debounce, brandIcon } from "./ui.js";
import { api, state, loadTags, POPULAR } from "./api.js";
import { navigate } from "./router.js";
import { quickView, densityShift } from "./features.js";

export const isDark = () => document.documentElement.dataset.theme === "dark";

export function requireLogin(reason = "Sign in to continue") {
  if (state.me) return true;
  loginModal(reason);
  return false;
}
const PROVIDER_BUTTONS = [["discord", "Discord", "#fff"], ["roblox", "Roblox", "#fff"], ["google", "Google", null], ["github", "GitHub", "#fff"]];
/** The four "Continue with …" buttons, each with the provider's real logo. Used by the sign-in modal and the sign-in gate. */
export function providerButtons(next = location.pathname + location.search) {
  const n = encodeURIComponent(next);
  const wrap = h("div", { class: "prov-list" }, PROVIDER_BUTTONS.map(([id, label, mono]) =>
    h("a", { class: `btn lg brand brand-${id}`, href: `/auth/${id}?next=${n}`, "data-external": "1" }, brandIcon(id, { size: 20, color: mono || undefined }), `Continue with ${label}`)));
  if (state.config.devLogin) wrap.append(h("a", { class: "btn lg", href: `/auth/dev?name=tester&next=${encodeURIComponent(location.pathname)}`, "data-external": "1" }, "Dev login"));
  return wrap;
}
export const testModeNote = () => (state.config.testMode ? h("p", { class: "test-note" }, icon("flask"), h("span", null, h("b", null, "Test mode is on."), " CollabCanvas is open to invited testers only right now. If you're not on the list yet, ask in our Discord.")) : null);

export function loginModal(reason) {
  modal((box, close) => {
    box.append(
      h("div", { class: "modal-head" }, h("div", null, h("h2", null, "Join CollabCanvas"), h("p", { class: "sub" }, reason || "Sign in to follow boards, give feedback, chat and share your own projects."))),
      providerButtons(),
      ...[testModeNote()].filter(Boolean),
      h("p", { class: "small muted center legal-note" },
        "We only read your public name and avatar from the account you choose — never your messages, servers, friends or games.",
        h("br"),
        "By continuing you agree to our ",
        h("a", { href: "/terms", onclick: close }, "Terms"),
        " and ",
        h("a", { href: "/privacy", onclick: close }, "Privacy Policy"),
        "."),
    );
  });
}

// ---------- masonry ----------
export function masonry() {
  const root = h("div", { class: "masonry" });
  let items = [], cols = [], heights = [], n = 0;
  const count = () => { const w = Math.min(window.innerWidth - 32, 1280); const base = w > 1100 ? 5 : w > 860 ? 4 : w > 600 ? 3 : w > 380 ? 2 : 1; return Math.max(1, base + densityShift()); };
  function build() {
    n = count(); clear(root);
    cols = Array.from({ length: n }, () => h("div", { class: "col" })); heights = Array(n).fill(0); root.append(...cols);
    for (const it of items) place(it);
  }
  function place(it) { const i = heights.indexOf(Math.min(...heights)); cols[i].append(it.node); heights[i] += it.est; }
  const onResize = debounce(() => { if (count() !== n) build(); }, 150);
  window.addEventListener("resize", onResize); const onDens = () => build(); window.addEventListener("cc:density", onDens);
  build();
  return {
    el: root,
    add(node, est) { const it = { node, est }; items.push(it); place(it); },
    reset() { items = []; build(); },
    destroy() { window.removeEventListener("resize", onResize); window.removeEventListener("cc:density", onDens); },
    get size() { return items.length; },
  };
}

// ---------- board card ----------
export function boardCard(b, i = 0, ctx) {
  if (ctx) ctx.list.push(b);
  const ratio = b.cover ? b.coverRatio || 0.75 : b.ratio || 0.75;
  const src = b.cover || `/api/boards/${b.id}/preview.svg${isDark() ? "?dark=1" : ""}`;
  const img = h("img", { src, alt: `Preview of ${b.title}`, loading: "lazy", decoding: "async", ...(b.cover ? {} : { "data-preview": b.id }) });
  const fbtn = h("button", { class: `card-follow${b.following ? " on" : ""}`, "aria-label": "Follow board", title: "Follow", onclick: async (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!requireLogin("Sign in to follow boards and find them quickly later.")) return;
    const on = !fbtn.classList.contains("on");
    fbtn.classList.toggle("on", on);
    try { const r = await api(`/boards/${b.id}/follow`, { method: on ? "POST" : "DELETE" }); b.followers = r.followers; fcount.textContent = compact(b.followers); toast(on ? "Following — it's in your Following tab" : "Unfollowed"); }
    catch (err) { fbtn.classList.toggle("on", !on); toast(err.message, true); }
  } }, icon("heart"));
  const fcount = h("b", { style: { font: "inherit", color: "inherit" } }, compact(b.followers));
  const media = h("a", { class: "card-media", href: `/b/${b.id}`, style: { aspectRatio: `1 / ${ratio}` }, "aria-label": b.title }, img,
    h("div", { class: "card-badges" },
      b.visibility === "unlisted" ? h("span", { class: "pill" }, icon("link"), "Unlisted") : null,
      b.visibility === "private" ? h("span", { class: "pill" }, icon("lock"), "Private") : null,
      b.tags.includes("Needs Feedback") ? h("span", { class: "pill violet" }, "Needs feedback") : null));
  const likeBtn = h("button",{class:`card-like${b.liked?" on":""}`,title:"Like this board",onclick:async(e)=>{e.preventDefault();e.stopPropagation();if(!requireLogin("Sign in to like boards."))return;const on=!likeBtn.classList.contains("on");likeBtn.classList.toggle("on",on);try{const r=await api(`/boards/${b.id}/like`,{method:on?"POST":"DELETE"});likeBtn.classList.toggle("on",on);likeCount.textContent=compact(r.likes);}catch(err){likeBtn.classList.toggle("on",!on);toast(err.message,true);}}},icon("heart"));
  const likeCount=h("b",{style:{font:"inherit",color:"inherit"}},compact(b.likes||0));
  const repostBtn=h("button",{class:"card-repost",title:"Repost board",onclick:async(e)=>{e.preventDefault();e.stopPropagation();if(!requireLogin("Sign in to repost boards."))return;try{await api(`/boards/${b.id}/repost`,{method:"POST"});toast("Reposted to your profile");}catch(err){toast(err.message,true);}}},icon("repeat"));
  const qv = h("button", { class: "card-qv", "aria-label": `Quick view: ${b.title}`, title: "Quick view", onclick: (e) => { e.preventDefault(); e.stopPropagation(); quickView(b, ctx ? { onList: ctx.list, index: ctx.list.indexOf(b), onFollow: () => { fbtn.classList.toggle("on", !!b.following); fcount.textContent = compact(b.followers); } } : {}); } }, icon("eye"), "Quick view");
  const node = h("article", { class: "card", style: { "--i": Math.min(i, 14) } }, media, fbtn, likeBtn, repostBtn, qv,
    h("div", { class: "card-body" },
      h("h3", null, h("a", { href: `/b/${b.id}` }, b.title)),
      h("div", { class: "by" }, avatar(b.owner, "sm"), h("a", { href: `/u/${b.owner.handle}` }, h("b", null, b.owner.name)), 
        h("div", { class: "stats" }, h("span", null, icon("users"), fcount), h("span", null, icon("heart"), likeCount), h("span", null, icon("comment"), compact(b.comments))))));
  return { node, est: ratio + 0.42 };
}

export function swapPreviewTheme() {
  const dark = isDark();
  document.querySelectorAll("img[data-preview]").forEach((img) => { img.src = `/api/boards/${img.dataset.preview}/preview.svg${dark ? "?dark=1" : ""}`; });
}

// ---------- tags ----------
export async function tagPicker({ selected = [], max = 8, onChange, single = false, onPick }) {
  const { groups, descriptions = {} } = await loadTags();
  const sel = new Set(selected);
  const total = groups.reduce((a, g) => a + g.tags.length, 0);
  const PREVIEW = single ? 10 : 16, STEP = 80;
  const open = new Set();               // groups the person expanded
  let shown = STEP;                     // how many search results are drawn
  const root = h("div", { class: "tp" });
  const search = h("input", { class: "input", type: "search", placeholder: `Search ${total.toLocaleString()} tags…`, "aria-label": "Search tags", autocomplete: "off", enterkeyhint: "search" });
  const chosen = h("div", { class: "tp-chosen", hidden: true });
  const list = h("div", { class: "tp-list", style: { maxHeight: single ? "56vh" : "260px" } });
  const pick = (t) => {
    if (single) return onPick?.(t);
    if (sel.has(t)) sel.delete(t); else if (sel.size >= max) return toast(`Up to ${max} tags per board`, true); else sel.add(t);
    onChange?.([...sel]); draw(true);
  };
  const tagEl = (t) => single
    ? h("button", { type: "button", class: "tag-row", onclick: () => pick(t) }, h("b", null, t), descriptions[t] ? h("span", null, descriptions[t]) : null)
    : h("button", { type: "button", class: `chip${sel.has(t) ? " on" : ""}`, title: descriptions[t] || "", "aria-pressed": sel.has(t) ? "true" : "false", onclick: () => pick(t) }, t);
  const wrapTags = (tags) => h("div", { class: single ? "tag-rows" : "tagpick" }, tags.map(tagEl));
  function drawChosen() {
    clear(chosen); chosen.hidden = single || !sel.size;
    for (const t of sel) chosen.append(h("button", { type: "button", class: "chip on", "aria-label": `Remove ${t}`, onclick: () => pick(t) }, t, icon("x")));
  }
  function draw(keepScroll) {
    const top = keepScroll ? list.scrollTop : 0;
    clear(list); drawChosen();
    const q = search.value.trim().toLowerCase();
    if (q) {
      // Flat, ranked results (names that start with the search first), capped so 7,000+ tags never slow the page.
      const hits = [];
      for (const g of groups) for (const t of g.tags) {
        const l = t.toLowerCase(); const i = l.indexOf(q);
        if (i >= 0) hits.push([i === 0 ? 0 : 1, t, g.name]);
        else if (q.length > 2 && (descriptions[t] || "").toLowerCase().includes(q)) hits.push([2, t, g.name]);
      }
      hits.sort((x, y) => x[0] - y[0] || x[1].length - y[1].length);
      if (!hits.length) { list.append(h("p", { class: "muted center tp-empty" }, "No tags match. Press Enter to use it as your own tag.")); return; }
      list.append(h("p", { class: "tp-count" }, `${hits.length.toLocaleString()} match${hits.length === 1 ? "" : "es"}`), wrapTags(hits.slice(0, shown).map((x) => x[1])));
      if (hits.length > shown) list.append(h("button", { type: "button", class: "btn sm tp-more", onclick: () => { shown += STEP; draw(true); } }, `Show ${Math.min(STEP, hits.length - shown)} more`));
    } else {
      for (const g of groups) {
        const isOpen = open.has(g.name), tags = isOpen ? g.tags : g.tags.slice(0, PREVIEW);
        list.append(h("section", { class: "tag-group" },
          h("h4", null, g.name, h("span", null, g.tags.length.toLocaleString())),
          wrapTags(tags),
          g.tags.length > PREVIEW ? h("button", { type: "button", class: "tp-toggle", "aria-expanded": String(isOpen), onclick: () => { if (isOpen) open.delete(g.name); else open.add(g.name); draw(true); } }, isOpen ? "Show fewer" : `Show all ${g.tags.length.toLocaleString()}`) : null));
      }
    }
    list.scrollTop = top;
  }
  search.addEventListener("input", debounce(() => { shown = STEP; draw(); }, 120));
  // Enter on a search nobody matched = use it as a custom tag (the server still checks it).
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return; e.preventDefault();
    const v = search.value.trim(); if (!v) return;
    const exact = groups.flatMap((g) => g.tags).find((t) => t.toLowerCase() === v.toLowerCase());
    pick(exact || v.replace(/^#+/, ""));
    if (!single) { search.value = ""; draw(); }
  });
  draw();
  root.append(search, chosen, list);
  return root;
}

export async function allTagsModal(current, onPick) {
  const { all } = await loadTags();
  const picker = await tagPicker({ single: true, onPick: (t) => { close(); onPick(t); } });
  const close = modal((box) => {
    box.append(h("div", { class: "modal-head" }, h("div", null, h("h2", null, "Browse all tags"), h("p", { class: "sub" }, `${all.length} tags across making, code, art, science and more.`))), picker,
      h("div", { class: "actions" }, current ? h("button", { class: "btn", onclick: () => { close(); onPick(null); } }, "Clear tag") : null, h("button", { class: "btn", onclick: () => close() }, "Close")));
  }, { wide: true });
}

// ---------- create / edit board ----------
export async function boardModal(board, onDone) {
  if (!board && !requireLogin("Sign in to start a board.")) return;
  const editing = !!board;
  let tags = board ? [...board.tags] : [];
  let vis = board?.visibility || "public";
  const picker = await tagPicker({ selected: tags, max: state.me?.limits?.tags || 8, onChange: (t) => (tags = t) });
  modal((box, close) => {
    const title = h("input", { class: "input", maxlength: "80", placeholder: "e.g. Self-watering planter for my balcony", value: board?.title || "", required: true });
    const desc = h("textarea", { class: "input", maxlength: "600", placeholder: "What are you making, and where are you up to?" }, board?.description || "");
    const ask = h("input", { class: "input", maxlength: "240", placeholder: "e.g. How do I stop the pump from clogging?", value: board?.lookingFor || "" });
    const visBox = h("div", { class: "vis" });
    const opts = [["public", "globe", "Public", "Anyone can find it", true], ["unlisted", "link", "Unlisted", "Only people with the link", true], ["private", "lock", "Private", "Only you", true]];
    const drawVis = () => { clear(visBox); for (const [v, ic, name, d, ok] of opts) visBox.append(h("label", { class: `${vis === v ? "on" : ""}${ok ? "" : " off"}`, onclick: () => { vis = v; drawVis(); } }, h("b", null, icon(ic), name), h("span", { class: "muted" }, d))); };
    drawVis();
    const submit = h("button", { class: "btn primary", type: "submit" }, editing ? "Save changes" : "Create board");
    const form = h("form", { onsubmit: async (e) => {
      e.preventDefault(); submit.disabled = true;
      try {
        const body = { title: title.value, description: desc.value, lookingFor: ask.value, tags, visibility: vis };
        if (editing) { await api(`/boards/${board.id}`, { method: "PATCH", body }); close(); toast("Saved"); onDone?.(); }
        else { const { id } = await api("/boards", { method: "POST", body }); close(); navigate(`/b/${id}`); }
      } catch (err) { toast(err.message, true); submit.disabled = false; }
    } },
      h("label", { class: "field" }, h("span", null, "Title"), title),
      h("label", { class: "field" }, h("span", null, "About this project"), desc),
      h("label", { class: "field" }, h("span", null, "What feedback do you want?"), ask, h("small", null, "Optional. A specific question gets better answers.")),
      h("div", { class: "field" }, h("span", null, `Tags (${tags.length}/8)`), picker),
      h("div", { class: "field" }, h("span", null, "Who can see it"), visBox),
      h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancel"), submit));
    box.append(h("h2", null, editing ? "Edit board details" : "Start a new board"), h("p", { class: "sub" }, editing ? "Update how your board appears to others." : "Give it a name now — you can sketch the rest on the canvas."), form);
  }, { wide: true });
}

export function reportModal(type, id) {
  if (!requireLogin("Sign in to send a report.")) return;
  modal((box, close) => {
    const reason = h("textarea", { class: "input", maxlength: "600", placeholder: "What's wrong? (spam, harassment, copyright, something unsafe…)" });
    box.append(h("h2", null, "Report"), h("p", { class: "sub" }, "Thanks for helping keep CollabCanvas friendly. Our team reviews every report."), reason,
      h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => close() }, "Cancel"),
        h("button", { class: "btn primary", onclick: async () => { try { await api("/report", { method: "POST", body: { type, id, reason: reason.value } }); close(); toast("Report sent — thank you"); } catch (e) { toast(e.message, true); } } }, "Send report")));
  });
}

export function confirmModal(title, text, action, label = "Confirm", danger = true) {
  modal((box, close) => box.append(h("h2", null, title), h("p", { class: "sub" }, text),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => close() }, "Cancel"),
      h("button", { class: `btn ${danger ? "danger" : "primary"}`, onclick: async () => { close(); await action(); } }, label))));
}
