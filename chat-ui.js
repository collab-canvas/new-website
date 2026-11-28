import { h, icon, avatar, avatarP, toast, modal, debounce } from "./ui.js";
import { api, state } from "./api.js";
import { onLeave, setTitle, navigate } from "./router.js";
import { loginModal, reportModal, confirmModal } from "./components.js";
import { getPrefs, timeFmt } from "./prefs.js";
import { bannerBg, presenceLabel, PRESENCE } from "./profile.js";

const isBlocked = (u) => !!u && !!state.me?.blocked?.some((b) => b.id === u.id);
export async function blockUser(u, on) {
  await api(`/blocks/${encodeURIComponent(u.handle)}`, { method: on ? "PUT" : "DELETE" });
  const list = (state.me.blocked || []).filter((b) => b.id !== u.id);
  if (on) list.push({ id: u.id, handle: u.handle, name: u.name, avatar: u.avatar });
  state.me.blocked = list;
}

const MAX = 400;
const EMOJI = ["😀", "😂", "🥹", "😍", "😎", "🤔", "😮", "😭", "😅", "🙃", "🥳", "🤯", "👍", "👎", "👏", "🙌", "🙏", "💪", "👀", "🔥", "❤️", "💜", "💚", "✨", "🎉", "🎨", "✏️", "🧠", "🛠️", "🚀", "💡", "📌", "🖼️", "🤖", "🎮", "🧱", "🧩", "☕", "🍕", "🌈"];
const SHORT = { smile: "😄", grin: "😁", joy: "😂", heart: "❤️", fire: "🔥", thumbsup: "👍", "+1": "👍", eyes: "👀", tada: "🎉", sparkles: "✨", rocket: "🚀", thinking: "🤔", wave: "👋", clap: "👏", pray: "🙏", cry: "😢", sob: "😭", sunglasses: "😎", star: "⭐", palette: "🎨", bulb: "💡", robot: "🤖", pencil: "✏️", brain: "🧠", muscle: "💪", ok: "👌", eyes2: "👀", cool: "😎", lol: "😆" };

// ---------- small helpers ----------
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
function stamp(ts) {
  const d = new Date(ts), t = timeFmt(ts);
  if (sameDay(ts, Date.now())) return `Today at ${t}`;
  if (sameDay(ts, Date.now() - 86400000)) return `Yesterday at ${t}`;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })} ${t}`;
}
const dayLabel = (ts) => (sameDay(ts, Date.now()) ? "Today" : sameDay(ts, Date.now() - 86400000) ? "Yesterday" : new Date(ts).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }));

/** Safe Discord-ish formatting: **bold**, *italic*, ~~strike~~, `code`, :shortcodes:, @mentions, links. Never uses innerHTML. */
function renderBody(text, onMention) {
  const out = [];
  const inline = (chunk) => {
    const re = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|~~[^~\n]+~~|https?:\/\/[^\s<>]+|@[a-z0-9_.]{2,32}|:[a-z0-9_+]{2,20}:)/gi;
    let last = 0, m;
    while ((m = re.exec(chunk))) {
      if (m.index > last) out.push(chunk.slice(last, m.index));
      const t = m[0];
      if (t.startsWith("**")) out.push(h("strong", null, t.slice(2, -2)));
      else if (t.startsWith("~~")) out.push(h("del", null, t.slice(2, -2)));
      else if (t.startsWith("*")) out.push(h("em", null, t.slice(1, -1)));
      else if (/^https?:/i.test(t)) {
        let href = null; try { const u = new URL(t.replace(/[.,!?)]+$/, "")); if (/^https?:$/.test(u.protocol)) href = u.toString(); } catch { /* not a link */ }
        out.push(href ? h("a", { href, target: "_blank", rel: "noopener noreferrer nofollow ugc", "data-external": "1" }, t.replace(/[.,!?)]+$/, "")) : t);
        if (href) { const tail = t.match(/[.,!?)]+$/); if (tail) out.push(tail[0]); }
      } else if (t.startsWith("@")) {
        const handle = t.slice(1).toLowerCase();
        out.push(h("span", { class: `at${state.me && handle === state.me.handle ? " me" : ""}`, onclick: (e) => onMention?.(handle, e) }, t));
      } else out.push(SHORT[t.slice(1, -1).toLowerCase()] || t);
      last = m.index + t.length;
    }
    if (last < chunk.length) out.push(chunk.slice(last));
  };
  text.split(/(`[^`\n]+`)/g).forEach((part) => (/^`[^`\n]+`$/.test(part) ? out.push(h("code", null, part.slice(1, -1))) : inline(part)));
  return out;
}

let popEl = null;
function closePop() { popEl?.remove(); popEl = null; document.removeEventListener("mousedown", outside, true); }
function outside(e) { if (popEl && !popEl.contains(e.target)) closePop(); }
function place(el, anchor, { above = false } = {}) {
  document.body.append(el); popEl = el;
  const r = anchor.getBoundingClientRect(), w = el.offsetWidth, hgt = el.offsetHeight;
  let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
  let top = above ? r.top - hgt - 8 : r.bottom + 8;
  if (top + hgt > window.innerHeight - 8) top = Math.max(8, r.top - hgt - 8);
  if (top < 8) top = 8;
  el.style.left = left + "px"; el.style.top = top + "px";
  setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
}

// ---------- the view ----------
export async function chatView({ params: [wanted] }) {
  setTitle("Community chat");
  document.body.classList.add("chat-page");
  const listing = await api("/chat/channels");
  const REACTS = listing.reactions, maxOwned = listing.maxOwned;
  let builtin = [], mine = listing.mine;
  const allChannels = () => [...builtin, ...mine];
  let ch = allChannels().find((c) => c.id === wanted);
  if (!ch && wanted) { try { ({ channel: ch } = await api(`/chat/channels/${wanted}`)); } catch { ch = null; toast("That channel isn't available.", true); } }
  ch = ch || mine[0] || null;
  if (!ch) return emptyChat(listing);
  let chMembers = [];
  const isMember = () => !!ch && mine.some((c) => c.id === ch.id);
  const myRole = () => mine.find((c) => c.id === ch.id)?.role || null;
  const canManage = () => !!state.me && (state.me.isAdmin || myRole() === "owner");
  let messages = [], hasMore = false, replyTo = null, es = null, live = false, closed = false, online = [], loadGen = 0;
  const unread = {};
  const byId = (id) => messages.find((m) => m.id === id);
  let newBelow = false;

  const root = h("div", { class: "chat" });
  const sideCh = h("aside", { class: "ch-side", "aria-label": "Channels" });
  const scroll = h("div", { class: "ch-scroll", role: "log", "aria-live": "polite" });
  const memberBox = h("aside", { class: "ch-members", "aria-label": "Members online" });
  const topTitle = h("h2"), topDesc = h("p"), liveDot = h("span", { class: "ch-live off", title: "Connecting…" }, h("i"), "Connecting");
  const jump = h("button", { class: "btn sm primary", style: { position: "absolute", left: "50%", bottom: "96px", transform: "translateX(-50%)", display: "none", zIndex: 6 }, onclick: () => { toBottom(); } }, icon("down"), "New messages");
  const compose = h("div", { class: "ch-compose" });
  const wide = () => window.innerWidth > 1000;
  const setSide = (open) => { root.classList.toggle("side-open", open); if (open && !wide()) root.classList.remove("mem-open"); if (wide()) { try { localStorage.setItem("cc-chat-side", open ? "1" : "0"); } catch { /* ignore */ } } };
  const setMem = (open) => { root.classList.toggle("mem-open", open); if (open && !wide()) root.classList.remove("side-open"); };
  const sideBtn = h("button", { class: "icon-btn", "aria-label": "Show or hide channels", title: "Channels", onclick: () => setSide(!root.classList.contains("side-open")) }, icon("menu"));
  const memBtn = h("button", { class: "icon-btn", "aria-label": "Show or hide members", title: "Members", onclick: () => setMem(!root.classList.contains("mem-open")) }, icon("users"));
  const topActs = h("div", { style: { display: "flex", gap: "4px", alignItems: "center" } });
  const backdrop = h("div", { class: "ch-backdrop", onclick: () => { setSide(false); setMem(false); } });
  const main = h("section", { class: "ch-main", style: { position: "relative" } },
    h("div", { class: "ch-top" }, sideBtn, topTitle, topDesc, h("span", { class: "sp" }), liveDot, topActs, memBtn), scroll, jump, compose);
  root.append(sideCh, main, memberBox, backdrop);
  let storedSide = "1"; try { storedSide = localStorage.getItem("cc-chat-side") ?? "1"; } catch { /* ignore */ }
  if (wide() && storedSide !== "0") root.classList.add("side-open");

  function applyPrefs() {
    const c = getPrefs().chat;
    root.classList.toggle("compact", c.compact);
    root.classList.toggle("hide-av", !c.avatars);
    if (wide()) root.classList.toggle("mem-open", !c.hideMembers);
  }
  const onPrefs = () => { applyPrefs(); renderMessages(); };
  window.addEventListener("cc:prefs", onPrefs);
  applyPrefs();

  const atBottom = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
  const toBottom = () => { scroll.scrollTop = scroll.scrollHeight; newBelow = false; jump.style.display = "none"; };
  scroll.addEventListener("scroll", () => { if (atBottom()) { newBelow = false; jump.style.display = "none"; } }, { passive: true });

  // ----- sidebar -----
  const chBtn = (c) => h("button", { class: `ch-item${c.id === ch.id ? " on" : ""}`, onclick: () => switchTo(c.id) },
    c.private ? icon("lock") : h("b", null, "#"), h("span", { class: "nm" }, c.name), unread[c.id] ? h("span", { class: "un" }, unread[c.id] > 99 ? "99+" : unread[c.id]) : null);
  function renderSide() {
    sideCh.replaceChildren(...[
      h("div", { class: "ch-h" }, h("h5", null, "Private channels"), state.me ? h("button", { class: "icon-btn sm", title: "Create a channel", "aria-label": "Create a channel", onclick: createModal }, icon("plus")) : null),
      ...(mine.length ? mine.map(chBtn) : [h("p", { class: "muted small", style: { padding: "2px 10px 8px" } }, "Make a private channel and invite friends with a link.")]),
      h("button", { class: "ch-item browse", onclick: joinLinkModal }, icon("link"), h("span", { class: "nm" }, "Join with a link")),
      state.me ? h("div", { class: "ch-me" }, avatarP({ ...state.me, presence: state.me.status === "invisible" ? "offline" : state.me.status }), h("div", { class: "n" }, h("b", null, state.me.name), h("span", null, state.me.statusText || presenceLabel(state.me.status === "invisible" ? "offline" : state.me.status))),
        h("a", { class: "icon-btn", href: "/settings?tab=status", "aria-label": "Set status", title: "Set status" }, icon("gear"))) : null].filter(Boolean));
  }
  function renderMembers() {
    const memberRow = (u, extra) => h("button", { class: `mem${u.presence === "offline" ? " off" : ""}`, onclick: (e) => profilePop(u, e.currentTarget) }, avatarP(u), h("div", { class: "n" }, h("b", null, u.name, extra), u.statusText ? h("span", null, u.statusText) : null));
    if (!ch.builtin) {
      const owners = chMembers.filter((u) => u.role === "owner"), rest = chMembers.filter((u) => u.role !== "owner");
      const live = rest.filter((u) => u.presence !== "offline"), off = rest.filter((u) => u.presence === "offline");
      memberBox.replaceChildren(...[
        owners.length ? h("h5", null, "Owner") : null, ...owners.map((u) => memberRow(u)),
        live.length ? h("h5", null, `Online — ${live.length}`) : null, ...live.map((u) => memberRow(u)),
        off.length ? h("h5", null, `Offline — ${off.length}`) : null, ...off.map((u) => memberRow(u)),
        !chMembers.length ? h("p", { class: "muted small", style: { padding: "12px" } }, "Loading members…") : null].filter(Boolean));
      return;
    }
    const groups = [["online", "Online"], ["dnd", "Do not disturb"], ["idle", "Idle"]];
    memberBox.replaceChildren(...groups.flatMap(([k, label]) => {
      const list = online.filter((u) => u.presence === k);
      if (!list.length) return [];
      return [h("h5", null, `${label} — ${list.length}`), ...list.map((u) => memberRow(u))];
    }));
    if (!online.length) memberBox.append(h("p", { class: "muted small", style: { padding: "12px" } }, "Nobody else is around right now."));
  }
  async function loadOnline() { try { ({ users: online } = await api("/chat/online")); if (ch.builtin) renderMembers(); } catch { /* ignore */ } }
  async function loadMembers() {
    if (ch.builtin) return loadOnline();
    try { const r = await api(`/chat/channels/${ch.id}/members`); chMembers = r.members; renderMembers(); } catch { /* ignore */ }
  }

  function profilePop(u, anchor) {
    closePop();
    const card = h("div", { class: "pop-card" },
      h("div", { class: "pb", style: { background: bannerBg(u.banner) } }),
      h("div", { class: "pc" }, avatarP(u), h("h4", null, u.name), h("div", { class: "s" }, `@${u.handle}${u.pronouns ? " · " + u.pronouns : ""} · ${presenceLabel(u.presence)}`),
        u.statusText ? h("div", { class: "st-line" }, u.statusText) : null,
        h("div", { class: "row2" }, h("a", { class: "btn sm primary", href: `/u/${u.handle}`, onclick: closePop }, "View profile"),
          state.me && isMember() && !isBlocked(u) ? h("button", { class: "btn sm", onclick: () => { closePop(); insert(`@${u.handle} `); } }, "Mention") : null,
          state.me && state.me.id !== u.id && !u.staff ? h("button", { class: "btn sm", onclick: async () => { closePop(); try { const on = !isBlocked(u); await blockUser(u, on); toast(on ? `Blocked @${u.handle} — you won't see their messages` : `Unblocked @${u.handle}`); renderMessages(); } catch (e) { toast(e.message, true); } } }, isBlocked(u) ? "Unblock" : "Block") : null,
          state.me && state.me.id !== u.id ? h("button", { class: "btn sm", onclick: () => { closePop(); reportModal("user", u.handle); } }, icon("flag"), "Report") : null,
          !ch.builtin && canManage() && state.me.id !== u.id && u.role !== "owner" ? h("button", { class: "btn sm danger", onclick: () => { closePop(); confirmModal(`Remove ${u.name}?`, "They'll lose access to this channel until they're invited again.", async () => { try { await api(`/chat/channels/${ch.id}/members/${encodeURIComponent(u.handle)}`, { method: "DELETE" }); toast("Removed"); loadMembers(); } catch (e) { toast(e.message, true); } }, "Remove"); } }, "Remove") : null)));
    place(card, anchor);
  }
  const mentionPop = (handle, e) => {
    const u = messages.map((m) => m.user).find((x) => x.handle === handle) || online.find((x) => x.handle === handle);
    if (u) profilePop(u, e.currentTarget); else navigate(`/u/${handle}`);
  };

  // ----- messages -----
  function msgNode(m, prev) {
    const head = !prev || prev.user.id !== m.user.id || m.createdAt - prev.createdAt > 5 * 60000 || !!m.replyTo || !sameDay(m.createdAt, prev.createdAt);
    const mine = state.me && m.user.id === state.me.id;
    const mentioned = state.me && !mine && new RegExp(`(^|[^a-z0-9_.])@${state.me.handle.replace(/[.]/g, "\\.")}(?![a-z0-9_.])`, "i").test(m.body);
    const el = h("div", { class: `msg${head ? " head" : ""}${mentioned ? " mention" : ""}`, "data-id": m.id, tabindex: "-1" });
    el.addEventListener("click", (e) => { if (window.innerWidth <= 700 && !e.target.closest("a,button,.at")) { document.querySelectorAll(".msg.tap").forEach((x) => x !== el && x.classList.remove("tap")); el.classList.toggle("tap"); } });
    if (m.replyTo) {
      el.append(h("div", { class: "rep", onclick: () => jumpTo(m.replyTo.id) }, icon("reply"), m.replyTo.deleted ? h("span", { style: { fontStyle: "italic" } }, "Original message was deleted") : [h("b", null, "@" + m.replyTo.handle), h("span", null, m.replyTo.body)]));
    }
    el.append(h("div", { class: "gut" }, head ? h("button", { onclick: (e) => profilePop(m.user, e.currentTarget), "aria-label": m.user.name }, avatarP(m.user)) : h("time", null, timeFmt(m.createdAt))));
    const bd = h("div", { class: "bd", style: { minWidth: 0 } });
    if (head) bd.append(h("div", { class: "who" }, h("a", { href: `/u/${m.user.handle}`, style: { color: m.user.staff ? "var(--violet)" : "inherit" } }, m.user.name),
      m.user.founder ? h("span", { class: "badge founder" }, "Founder") : null, m.user.staff ? h("span", { class: "badge staff" }, "Staff") : null, h("time", { title: new Date(m.createdAt).toLocaleString() }, stamp(m.createdAt))));
    bd.append(h("div", { class: "tx" }, renderBody(m.body, mentionPop)));
    const keys = Object.keys(m.reactions || {}).filter((k) => m.reactions[k].length);
    if (keys.length) bd.append(h("div", { class: "reacts" }, keys.map((k) => {
      const ids = m.reactions[k], me = state.me && ids.includes(state.me.id);
      return h("button", { class: `react${me ? " me" : ""}`, "aria-pressed": String(!!me), title: `${ids.length} reacted`, onclick: () => toggleReact(m, k, !me) }, h("em", null, k), ids.length);
    })));
    el.append(bd);
    const acts = h("div", { class: "acts" });
    if (state.me) {
      acts.append(h("button", { "aria-label": "Add reaction", title: "React", onclick: (e) => reactPicker(m, e.currentTarget) }, icon("smile")),
        h("button", { "aria-label": "Reply", title: "Reply", onclick: () => { replyTo = m; renderCompose(); focusBox(); } }, icon("reply")));
      if (!mine) acts.append(h("button", { "aria-label": "Report", title: "Report", onclick: () => reportModal("message", String(m.id)) }, icon("flag")));
      if (state.me.isModerator && !m.user.staff) acts.append(h("button", { class: "dg", "aria-label": "Mute for 1 hour", title: "Mute user for 1 hour", onclick: async () => { try { await api(`/chat/mute/${m.user.handle}`, { method: "POST", body: { minutes: 60 } }); toast(`@${m.user.handle} muted for 1 hour`); } catch (e) { toast(e.message, true); } } }, icon("lock")));
      if (mine || state.me.isModerator) acts.append(h("button", { class: "dg", "aria-label": "Delete message", title: "Delete", onclick: () => confirmModal("Delete this message?", "This can't be undone.", async () => { try { await api(`/chat/messages/${m.id}`, { method: "DELETE" }); removeMsg(m.id); } catch (e) { toast(e.message, true); } }, "Delete") }, icon("trash")));
    }
    if (acts.children.length) el.append(acts);
    return el;
  }
  function renderMessages() {
    const was = atBottom(), top = scroll.scrollTop, height = scroll.scrollHeight;
    const nodes = [];
    if (hasMore) nodes.push(h("button", { class: "btn sm ch-more", onclick: loadEarlier }, "Load earlier messages"));
    else nodes.push(h("div", { class: "ch-start" }, h("h3", null, `Welcome to #${ch.name}`), h("p", null, ch.desc || (ch.builtin ? "" : "This is the start of the channel. Invite some friends!"))));
    const shown = messages.filter((m) => !isBlocked(m.user));
    shown.forEach((m, i) => {
      const prev = shown[i - 1];
      if (!prev || !sameDay(prev.createdAt, m.createdAt)) nodes.push(h("div", { class: "day" }, dayLabel(m.createdAt)));
      nodes.push(msgNode(m, prev && sameDay(prev.createdAt, m.createdAt) ? prev : null));
    });
    if (!shown.length) nodes.push(h("p", { class: "muted", style: { padding: "0 18px" } }, "It's quiet in here… say hi! 👋"));
    scroll.replaceChildren(...nodes);
    if (was) scroll.scrollTop = scroll.scrollHeight; else scroll.scrollTop = top + (scroll.scrollHeight - height) * 0;
  }
  function jumpTo(id) {
    const el = scroll.querySelector(`.msg[data-id="${id}"]`);
    if (!el) return toast("That message is further back.");
    el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1700);
  }
  function removeMsg(id) { messages = messages.filter((m) => m.id !== id); renderMessages(); }
  function addMsg(m) {
    if (m.channel !== ch.id || byId(m.id)) return;
    const was = atBottom(), mine = state.me && m.user.id === state.me.id;
    messages.push(m); messages.sort((a, b) => a.id - b.id);
    if (messages.length > 400) messages = messages.slice(-400);
    renderMessages();
    if (!was && !mine) { newBelow = true; jump.style.display = ""; } else if (mine) toBottom();
  }
  async function loadChannel() {
    const gen = ++loadGen;
    scroll.replaceChildren(h("div", { class: "skeleton", style: { height: "60px", margin: "16px 18px" } }), h("div", { class: "skeleton", style: { height: "60px", margin: "16px 18px" } }));
    try {
      const r = await api(`/chat/channels/${ch.id}/messages?limit=60`);
      if (gen !== loadGen) return;
      messages = r.messages; hasMore = r.more;
    } catch (e) { messages = []; if (!ch.builtin) { toast("That channel isn't available any more.", true); mine = mine.filter((c) => c.id !== ch.id); return leaveFallback(); } toast(e.message, true); }
    renderMessages(); toBottom();
  }
  async function loadEarlier() {
    if (!messages.length) return;
    try {
      const r = await api(`/chat/channels/${ch.id}/messages?before=${messages[0].id}&limit=50`);
      const h0 = scroll.scrollHeight, t0 = scroll.scrollTop;
      messages = [...r.messages, ...messages]; hasMore = r.more;
      renderMessages(); scroll.scrollTop = t0 + (scroll.scrollHeight - h0);
    } catch (e) { toast(e.message, true); }
  }
  async function catchUp() {
    if (!messages.length) return loadChannel();
    try { const r = await api(`/chat/channels/${ch.id}/messages?after=${messages[messages.length - 1].id}&limit=100`); r.messages.forEach(addMsg); } catch { /* ignore */ }
  }
  async function toggleReact(m, emoji, on) {
    if (!state.me) return loginModal("Sign in to react.");
    try { const r = await api(`/chat/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`, { method: on ? "PUT" : "DELETE" }); m.reactions = r.reactions; renderMessages(); } catch (e) { toast(e.message, true); }
  }
  function reactPicker(m, anchor) {
    closePop();
    place(h("div", { class: "picker" }, REACTS.map((e) => h("button", { onclick: () => { closePop(); toggleReact(m, e, !(m.reactions[e] || []).includes(state.me.id)); } }, e))), anchor);
  }

  // ----- compose -----
  let ta = null, sending = false, mentionList = null, mentionIdx = 0, mentionOpts = [];
  const focusBox = () => ta?.focus();
  function insert(text) {
    if (!ta) return;
    const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
    ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
    ta.selectionStart = ta.selectionEnd = s + text.length; ta.focus(); ta.dispatchEvent(new Event("input"));
  }
  function mentionCandidates(q) {
    const seen = new Map();
    [...chMembers, ...online, ...messages.map((m) => m.user)].forEach((u) => { if (u && !isBlocked(u) && !seen.has(u.handle) && u.handle !== state.me?.handle) seen.set(u.handle, u); });
    return [...seen.values()].filter((u) => u.handle.startsWith(q) || u.name.toLowerCase().startsWith(q)).slice(0, 6);
  }
  function renderMention() {
    mentionList?.remove(); mentionList = null;
    if (!mentionOpts.length) return;
    mentionList = h("div", { class: "mention-list", role: "listbox" }, mentionOpts.map((u, i) => h("button", { type: "button", class: i === mentionIdx ? "on" : "", onmousedown: (e) => { e.preventDefault(); pickMention(u); } }, avatar(u), h("b", null, u.name), h("span", { class: "muted small" }, "@" + u.handle))));
    compose.append(mentionList);
  }
  function pickMention(u) {
    const pos = ta.selectionStart, before = ta.value.slice(0, pos).replace(/@[a-z0-9_.]*$/i, `@${u.handle} `);
    ta.value = before + ta.value.slice(pos); ta.selectionStart = ta.selectionEnd = before.length;
    mentionOpts = []; renderMention(); ta.focus(); ta.dispatchEvent(new Event("input"));
  }
  async function send() {
    const body = ta.value.trim();
    if (!body || sending) return;
    sending = true; sendBtn.disabled = true;
    try {
      const r = await api(`/chat/channels/${ch.id}/messages`, { method: "POST", body: { body, replyTo: replyTo?.id } });
      ta.value = ""; ta.style.height = ""; replyTo = null; renderCompose(); addMsg(r.message); toBottom();
      if (r.filtered) toast("Some words or links were removed by the chat filter.");
    } catch (e) { toast(e.message, true); }
    sending = false; sendBtn.disabled = false; ta?.focus(); count();
  }
  let sendBtn, counter;
  const count = () => { const n = ta.value.length; counter.textContent = n > MAX - 80 ? `${n}/${MAX}` : ""; counter.classList.toggle("over", n > MAX); sendBtn.disabled = !ta.value.trim() || n > MAX; };
  function renderCompose() {
    compose.replaceChildren();
    if (!state.me) { compose.append(h("div", { class: "ch-guest", style: { margin: 0 } }, h("span", null, "Sign in to join the conversation."), h("button", { class: "btn primary sm", onclick: () => loginModal("Sign in to chat with other makers.") }, "Sign in"))); return; }
    if (!isMember()) { compose.append(h("div", { class: "ch-guest", style: { margin: 0 } }, h("span", null, ch.private ? "This channel is invite-only." : `Join #${ch.name} to start chatting.`), ch.private ? null : h("button", { class: "btn primary sm", onclick: joinCurrent }, "Join channel"))); return; }
    if (state.me.muted && state.me.muted > Date.now()) { compose.append(h("div", { class: "ch-guest", style: { margin: 0 } }, h("span", null, "A moderator has muted you for a while. You can still read the chat."))); return; }
    const old = ta?.value || "";
    ta = h("textarea", { rows: "1", maxlength: String(MAX + 50), placeholder: `Message #${ch.name}`, "aria-label": `Message #${ch.name}` });
    ta.value = old;
    sendBtn = h("button", { class: "icon-btn send", "aria-label": "Send message", disabled: true, onclick: send }, icon("send"));
    counter = h("span");
    const emojiBtn = h("button", { class: "icon-btn", type: "button", "aria-label": "Emoji", onclick: (e) => { closePop(); place(h("div", { class: "picker wide" }, EMOJI.map((x) => h("button", { type: "button", onclick: () => { closePop(); insert(x); } }, x))), e.currentTarget, { above: true }); } }, icon("smile"));
    ta.addEventListener("input", () => {
      ta.style.height = "auto"; ta.style.height = Math.min(140, ta.scrollHeight) + "px"; count();
      const pos = ta.selectionStart, m = ta.value.slice(0, pos).match(/(?:^|\s)@([a-z0-9_.]{0,32})$/i);
      mentionOpts = m ? mentionCandidates(m[1].toLowerCase()) : []; mentionIdx = 0; renderMention();
    });
    ta.addEventListener("keydown", (e) => {
      if (mentionOpts.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); mentionIdx = (mentionIdx + (e.key === "ArrowDown" ? 1 : mentionOpts.length - 1)) % mentionOpts.length; renderMention(); return; }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickMention(mentionOpts[mentionIdx]); return; }
        if (e.key === "Escape") { mentionOpts = []; renderMention(); return; }
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
      if (e.key === "Escape" && replyTo) { replyTo = null; renderCompose(); }
    });
    if (replyTo) compose.append(h("div", { class: "ch-reply" }, icon("reply"), h("span", null, "Replying to ", h("b", null, "@" + replyTo.user.handle)), h("button", { "aria-label": "Cancel reply", onclick: () => { replyTo = null; renderCompose(); } }, icon("x"))));
    compose.append(h("div", { class: "ch-box" }, ta, emojiBtn, sendBtn),
      h("div", { class: "ch-hint" }, h("span", null, "Enter to send · Shift+Enter for a new line · Be kind — chat is filtered"), counter));
    count();
  }

  // ----- channel switching & live updates -----
  async function switchTo(id, replace = false) {
    if (id === ch.id && !replace) return;
    let next = allChannels().find((c) => c.id === id);
    if (!next) { try { ({ channel: next } = await api(`/chat/channels/${id}`)); } catch (e) { return toast(e.message, true); } }
    ch = next; unread[id] = 0; replyTo = null; chMembers = [];
    history[replace ? "replaceState" : "pushState"]({ keepScroll: true }, "", `/chat/${id}`);
    if (!wide()) setSide(false);
    paintHeader(); renderSide(); renderCompose(); renderMembers(); loadChannel(); loadMembers();
  }
  function paintHeader() {
    topTitle.replaceChildren(ch.private ? icon("lock") : h("b", null, "#"), ch.name);
    topDesc.textContent = ch.desc || ""; setTitle(`#${ch.name} · Chat`);
    topActs.replaceChildren(...(ch.builtin || !state.me ? [] : [
      isMember() ? h("button", { class: "btn sm", onclick: inviteModal }, icon("plus"), h("span", { class: "hide-sm" }, "Invite")) : null,
      h("button", { class: "icon-btn", "aria-label": "Channel settings", title: "Channel info & settings", onclick: infoModal }, icon("gear"))].filter(Boolean)));
  }
  async function refreshList() { const l = await api("/chat/channels"); builtin = l.builtin; mine = l.mine; const cur = allChannels().find((c) => c.id === ch.id); if (cur) ch = cur; renderSide(); }
  async function joinCurrent() {
    if (!state.me) return loginModal("Sign in to join channels.");
    try { await api(`/chat/channels/${ch.id}/join`, { method: "POST" }); await refreshList(); paintHeader(); renderCompose(); loadMembers(); toast(`Joined #${ch.name}`); } catch (e) { toast(e.message, true); }
  }
  const switchEl = (checked, onChange) => { const i = h("input", { type: "checkbox", role: "switch" }); i.checked = !!checked; i.addEventListener("change", () => onChange(i.checked)); return h("label", { class: "switch" }, i, h("i")); };
  const slugify = (v) => v.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  const fullLink = (u) => `${location.origin}${u}`;
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast("Link copied"); } catch { window.prompt("Copy this link:", text); } };

  function createModal() {
    if (!state.me) return loginModal("Sign in to create a channel.");
    modal((box, close) => {
      const name = h("input", { class: "input", maxlength: "30", placeholder: "e.g. robot-club" });
      const desc = h("input", { class: "input", maxlength: "120", placeholder: "What's this channel about? (optional)" });
      let priv = false;
      const prev = h("small", { class: "muted" }, "Channel names use lowercase letters, numbers and dashes.");
      name.addEventListener("input", () => { prev.textContent = name.value ? `Will be created as #${slugify(name.value) || "…"}` : "Channel names use lowercase letters, numbers and dashes."; });
      const go = h("button", { class: "btn primary", onclick: async () => {
        go.disabled = true;
        try { const { channel } = await api("/chat/channels", { method: "POST", body: { name: name.value, description: desc.value, private: priv } }); close(); await refreshList(); await switchTo(channel.id); toast(`#${channel.name} created — invite some friends!`); setTimeout(inviteModal, 250); }
        catch (e) { toast(e.message, true); go.disabled = false; }
      } }, "Create channel");
      box.append(h("h2", null, "Create a private channel"), h("p", { class: "sub" }, `Only people with your invite link can find or join it. You can own up to ${maxOwned} channels. Chat rules and the filter apply everywhere.`),
        h("label", { class: "field" }, h("span", null, "Channel name"), name, prev), h("label", { class: "field" }, h("span", null, "Description"), desc),
        h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => close() }, "Cancel"), go));
    });
  }

  function joinLinkModal() {
    if (!state.me) return loginModal("Sign in to join a channel.");
    modal((box, close) => {
      const link = h("input", { class: "input", placeholder: `${location.origin}/chat/invite/…` });
      const go = h("button", { class: "btn primary", onclick: () => {
        const m = link.value.trim().match(/invite\/([\w-]{4,40})\/?$/) || link.value.trim().match(/^([\w-]{6,40})$/);
        if (!m) return toast("That doesn't look like an invite link.", true);
        close(); navigate(`/chat/invite/${m[1]}`);
      } }, "Continue");
      link.addEventListener("keydown", (e) => e.key === "Enter" && go.click());
      box.append(h("h2", null, "Join with an invite link"), h("p", { class: "sub" }, "Channels are private. Paste the link someone sent you."), link, h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => close() }, "Cancel"), go));
    });
  }
  function leaveFallback() { if (mine.length) switchTo(mine[0].id, true); else navigate("/chat"); }

  function inviteModal() {
    modal((box, close) => {
      const hours = h("select", { class: "input" }, [["168", "7 days"], ["24", "1 day"], ["1", "1 hour"], ["0", "Never"]].map(([v, l]) => h("option", { value: v }, l)));
      const uses = h("select", { class: "input" }, [["0", "No limit"], ["1", "1 use"], ["5", "5 uses"], ["10", "10 uses"], ["25", "25 uses"], ["100", "100 uses"]].map(([v, l]) => h("option", { value: v }, l)));
      const list = h("div", { style: { marginTop: "14px" } });
      const draw = async () => {
        try {
          const { invites } = await api(`/chat/channels/${ch.id}/invites`);
          list.replaceChildren(...(invites.length ? [h("h5", { class: "muted small", style: { margin: "0 0 4px", textTransform: "uppercase", letterSpacing: ".06em" } }, "Active links"), ...invites.map((i) => h("div", { class: "acct", style: { padding: "9px 0" } },
            h("div", { class: "t" }, h("b", { style: { fontFamily: "ui-monospace,monospace", fontSize: "13px" } }, fullLink(i.url).replace(/^https?:\/\//, "")), h("span", null, `${i.uses}${i.maxUses ? "/" + i.maxUses : ""} uses · ${i.expiresAt ? (i.live ? "expires " + new Date(i.expiresAt).toLocaleString() : "expired") : "never expires"}${i.live ? "" : " · inactive"}`)),
            h("button", { class: "btn sm", onclick: () => copy(fullLink(i.url)) }, icon("copy"), "Copy"),
            h("button", { class: "icon-btn", "aria-label": "Revoke link", title: "Revoke", onclick: async () => { try { await api(`/chat/invites/${i.code}`, { method: "DELETE" }); draw(); } catch (e) { toast(e.message, true); } } }, icon("trash"))))] : []));
        } catch { /* ignore */ }
      };
      const make = h("button", { class: "btn primary", onclick: async () => {
        make.disabled = true;
        try { const r = await api(`/chat/channels/${ch.id}/invites`, { method: "POST", body: { hours: Number(hours.value), maxUses: Number(uses.value) } }); await copy(fullLink(r.url)); draw(); }
        catch (e) { toast(e.message, true); }
        make.disabled = false;
      } }, icon("link"), "Create & copy link");
      box.append(h("h2", null, `Invite people to #${ch.name}`), h("p", { class: "sub" }, "Anyone with a link can join this private channel — share it only with people you trust. Revoke a link any time."),
        h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 12px" } }, h("label", { class: "field" }, h("span", null, "Expires after"), hours), h("label", { class: "field" }, h("span", null, "Max uses"), uses)),
        make, list, h("div", { class: "actions" }, h("button", { class: "btn", onclick: () => close() }, "Close")));
      draw();
    });
  }

  function infoModal() {
    modal((box, close) => {
      const owner = canManage();
      const name = h("input", { class: "input", maxlength: "30", value: ch.name }), desc = h("input", { class: "input", maxlength: "120", value: ch.desc || "" });
      let priv = !!ch.private;
      const kids = [h("h2", null, ch.private ? "🔒 " : "# ", ch.name), h("p", { class: "sub" }, `${chMembers.length || mine.find((c) => c.id === ch.id)?.members || ""} members${ch.desc ? " · " + ch.desc : ""}`)];
      if (owner) {
        kids.push(h("label", { class: "field" }, h("span", null, "Name"), name), h("label", { class: "field" }, h("span", null, "Description"), desc),
          h("div", { class: "actions", style: { justifyContent: "space-between" } },
            h("button", { class: "btn danger", onclick: () => { close(); confirmModal(`Delete #${ch.name}?`, "All messages in this channel will be removed for everyone. This can't be undone.", async () => { try { await api(`/chat/channels/${ch.id}`, { method: "DELETE" }); } catch (e) { toast(e.message, true); } }, "Delete channel"); } }, "Delete channel"),
            h("button", { class: "btn primary", onclick: async () => { try { const { channel } = await api(`/chat/channels/${ch.id}`, { method: "PATCH", body: { name: name.value, description: desc.value } }); close(); await refreshList(); ch = { ...ch, ...channel }; paintHeader(); renderSide(); toast("Channel updated"); } catch (e) { toast(e.message, true); } } }, "Save changes")));
      } else {
        kids.push(h("div", { class: "actions" }, h("button", { class: "btn danger", onclick: () => { close(); confirmModal(`Leave #${ch.name}?`, ch.private ? "You'll need a new invite to come back." : "You can rejoin anytime from Browse channels.", async () => { try { await api(`/chat/channels/${ch.id}/leave`, { method: "POST" }); await refreshList(); leaveFallback(); } catch (e) { toast(e.message, true); } }, "Leave"); } }, "Leave channel"), h("button", { class: "btn", onclick: () => close() }, "Close")));
      }
      box.append(...kids);
    });
  }

  const setLive = (on) => { live = on; liveDot.className = `ch-live${on ? "" : " off"}`; liveDot.replaceChildren(h("i"), on ? "Live" : "Reconnecting…"); liveDot.title = on ? "Receiving messages in real time" : "Reconnecting…"; };

  function connect() {
    if (closed) return;
    es = new EventSource("/api/chat/stream");
    let first = true;
    es.onopen = () => { setLive(true); if (!first) catchUp(); first = false; };
    es.onerror = () => setLive(false);
    es.onmessage = (ev) => {
      let d; try { d = JSON.parse(ev.data); } catch { return; }
      if (d.type === "message") {
        if (d.message.channel === ch.id) addMsg(d.message);
        else if (!(state.me && d.message.user.id === state.me.id)) { unread[d.message.channel] = (unread[d.message.channel] || 0) + 1; renderSide(); }
      } else if (d.type === "channel_deleted" || d.type === "removed") {
        const id = d.id || d.channel, was = mine.find((c) => c.id === id);
        mine = mine.filter((c) => c.id !== id);
        if (id === ch.id) { toast(d.type === "removed" ? `You were removed from #${ch.name}` : `#${ch.name} was deleted`, true); leaveFallback(); } else renderSide();
        if (!was && id !== ch.id) renderSide();
      } else if (d.type === "members_changed" && d.channel === ch.id) loadMembers();
      else if (d.type === "channel_updated") {
        mine = mine.map((c) => (c.id === d.channel.id ? { ...c, ...d.channel } : c));
        if (d.channel.id === ch.id) { ch = { ...ch, ...d.channel }; paintHeader(); renderMessages(); }
        renderSide();
      } else if (d.type === "delete" && d.channel === ch.id) removeMsg(d.id);
      else if (d.type === "reactions" && d.channel === ch.id) { const m = byId(d.id); if (m) { m.reactions = d.reactions; renderMessages(); } }
    };
  }

  paintHeader(); renderSide(); renderCompose(); renderMembers();
  loadChannel(); loadMembers(); connect();
  const t1 = setInterval(() => { loadMembers(); }, 30000);
  const t2 = setInterval(() => { if (state.me) renderSide(); }, 60000);
  const onMe = async () => { try { await refreshList(); } catch { /* ignore */ } paintHeader(); renderCompose(); };
  window.addEventListener("cc:me", onMe);
  onLeave(() => { closed = true; es?.close(); clearInterval(t1); clearInterval(t2); closePop(); window.removeEventListener("cc:prefs", onPrefs); window.removeEventListener("cc:me", onMe); document.body.classList.remove("chat-page"); });
  return root;
}

export async function inviteView({ params: [code] }) {
  setTitle("Channel invite");
  let info = null, err = "";
  try { info = await api(`/chat/invites/${encodeURIComponent(code)}`); } catch (e) { err = e.message; }
  const card = h("div", { class: "panel", style: { maxWidth: "460px", margin: "60px auto", textAlign: "center" } });
  if (!info) card.append(h("h2", null, "Invite not found"), h("p", null, err || "This invite link isn't valid any more."), h("a", { class: "btn primary", href: "/chat" }, "Go to chat"));
  else {
    const c = info.channel;
    const join = async () => {
      if (!state.me) return loginModal(`Sign in to join #${c.name}.`);
      try { const r = await api(`/chat/invites/${encodeURIComponent(code)}/join`, { method: "POST" }); toast(`Welcome to #${c.name}!`); navigate(`/chat/${r.channelId}`); } catch (e) { toast(e.message, true); }
    };
    card.append(h("div", { class: "lg", style: { width: "64px", height: "64px", margin: "0 auto 14px", borderRadius: "20px", background: "var(--accent-soft)", color: "var(--accent-ink)", display: "grid", placeItems: "center", fontSize: "30px", fontWeight: 700 } }, c.private ? icon("lock") : "#"),
      h("p", { class: "muted small" }, `${c.owner || "Someone"} invited you to join`), h("h2", { style: { margin: "4px 0 8px" } }, "#" + c.name),
      c.desc ? h("p", null, c.desc) : null, h("p", { class: "muted small" }, `${c.members} member${c.members === 1 ? "" : "s"}${c.private ? " · private channel" : ""}`),
      info.joined ? h("a", { class: "btn primary lg", href: `/chat/${c.id}`, style: { marginTop: "14px" } }, "Open channel")
        : info.valid ? h("button", { class: "btn primary lg", style: { marginTop: "14px" }, onclick: join }, state.me ? "Join channel" : "Sign in to join")
        : h("p", { style: { color: "var(--danger)", marginTop: "12px" } }, "This invite has expired or been used up. Ask for a new one."));
  }
  return h("div", { class: "view" }, h("div", { class: "wrap" }, card));
}

function emptyChat(listing) {
  setTitle("Private channels");
  const card = h("div", { class: "panel", style: { maxWidth: "520px", margin: "60px auto", textAlign: "center" } });
  const create = () => { navigate("/chat?new=1"); };
  card.append(h("div", { class: "gate-ico", style: { margin: "0 auto 14px" } }, icon("lock")), h("h2", null, "Private channels"),
    h("p", { class: "muted" }, "There are no public channels. Make a private one for your team or friends and share an invite link — only people with the link can ever see it."),
    h("div", { style: { display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap", marginTop: "16px" } },
      h("button", { class: "btn primary lg", onclick: async () => {
        if (!state.me) return loginModal("Sign in to create a channel.");
        const name = window.prompt("Name your private channel (letters, numbers, dashes):", "my-team"); if (!name) return;
        try { const { channel } = await api("/chat/channels", { method: "POST", body: { name } }); toast(`#${channel.name} created — now invite people with a link`); navigate(`/chat/${channel.id}`); } catch (e) { toast(e.message, true); }
      } }, icon("plus"), "Create a private channel"),
      h("button", { class: "btn lg", onclick: () => { if (!state.me) return loginModal("Sign in to join a channel."); const l = window.prompt("Paste your invite link:"); const m = l && (l.match(/invite\/([\w-]{4,40})/) || l.match(/^([\w-]{6,40})$/)); if (m) navigate(`/chat/invite/${m[1]}`); else if (l) toast("That doesn't look like an invite link.", true); } }, icon("link"), "I have an invite link")),
    state.me ? h("p", { class: "muted small", style: { marginTop: "14px" } }, `You can own up to ${listing.maxOwned} channels.`) : null);
  return h("div", { class: "view" }, h("div", { class: "wrap" }, card));
}
