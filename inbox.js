// Inbox page. Loaded on demand from app.js so it costs nothing until opened.
import { h, icon, avatar, toast, timeAgo } from "./ui.js";
import { api, state } from "./api.js";
import { navigate, setTitle } from "./router.js";

let cssReady;
const loadCss = () => (cssReady ||= new Promise((resolve) => {
  const l = h("link", { rel: "stylesheet", href: "/inbox.css" });
  l.onload = l.onerror = () => resolve();
  document.head.append(l);
}));

const KIND_ICON = {
  like: "heart", repost: "share", comment: "comment", mention: "msg",
  follow: "user", follow_accepted: "user", follow_request: "users", board_follow: "heart", collab: "users",
  application: "clipboard-list", security: "shield", report: "flag",
};
const iconFor = (n) => (n.kind.startsWith("alert") ? "shield" : KIND_ICON[n.kind] || "bell");

const FILTERS = [["all", "All"], ["unread", "Unread"], ["alerts", "Alerts"]];

function setUnread(n) {
  if (!state.me) return;
  state.me.inboxUnread = n;
  window.dispatchEvent(new Event("cc:inbox"));
}

export async function inboxView({ query }) {
  setTitle("Inbox");
  await loadCss();
  let filter = FILTERS.some(([k]) => k === query.get("filter")) ? query.get("filter") : "all";
  let alerts = 0, more = false, items = [];
  const list = h("div", { class: "ib-list", role: "list" });
  const tabs = h("div", { class: "ib-tabs", role: "tablist" });
  const moreBtn = h("button", { type: "button", class: "btn sm ib-more", hidden: true }, "Load older");

  const sync = (d) => { if (d.unread != null) setUnread(d.unread); if (d.alerts != null) alerts = d.alerts; drawTabs(); };

  function drawTabs() {
    tabs.replaceChildren(...FILTERS.map(([k, l]) => h("button", { type: "button", role: "tab", class: filter === k ? "on" : "", onclick: () => { filter = k; history.replaceState(history.state, "", k === "all" ? "/inbox" : `/inbox?filter=${k}`); load(true); } },
      l, k === "unread" && state.me.inboxUnread ? h("span", { class: "ib-n" }, state.me.inboxUnread) : null, k === "alerts" && alerts ? h("span", { class: "ib-n warn" }, alerts) : null)));
  }

  const message = (n) => (n.actor ? [h("b", null, n.actor.name), " ", n.body] : [n.body]);

  async function markRead(n) {
    if (n.read) return;
    n.read = true;
    try { sync(await api("/inbox/read", { method: "POST", body: { ids: [n.id] } })); } catch { /* shown as read until next load */ }
  }
  async function remove(n, row) {
    row.remove(); items = items.filter((x) => x.id !== n.id);
    try { sync(await api(`/inbox/${n.id}`, { method: "DELETE" })); } catch { toast("Couldn't delete that.", true); }
    if (!items.length) draw();
  }
  async function decide(n, row, decision) {
    row.classList.add("busy");
    try { await api(`/me/follow-requests/${n.ref}/${decision}`, { method: "POST" }); toast(decision === "accept" ? "Follow request accepted" : "Request declined"); }
    catch (e) { if (e.status !== 404) { toast(e.message, true); row.classList.remove("busy"); return; } }   // 404: already handled elsewhere
    await remove(n, row);
  }

  function rowFor(n) {
    const open = async () => { markRead(n); row.classList.remove("unread"); if (n.url && !(n.kind === "follow_request")) navigate(n.url); };
    const acts = n.kind === "follow_request" ? h("div", { class: "ib-acts" },
      h("button", { type: "button", class: "btn sm primary", onclick: () => decide(n, row, "accept") }, "Accept"),
      h("button", { type: "button", class: "btn sm", onclick: () => decide(n, row, "decline") }, "Decline")) : null;
    const row = h("div", { class: `ib-row${n.read ? "" : " unread"}${n.severity !== "info" ? " " + n.severity : ""}`, role: "listitem" },
      h("div", { class: "ib-ico" }, n.actor ? avatar(n.actor) : icon(iconFor(n))),
      h("button", { type: "button", class: "ib-main", onclick: open },
        h("span", { class: "ib-text" }, ...message(n)),
        h("span", { class: "ib-meta" }, n.severity !== "info" ? h("span", { class: `ib-tag ${n.severity}` }, n.severity === "critical" ? "Critical" : "Security") : null, timeAgo(n.createdAt))),
      acts,
      h("button", { type: "button", class: "ib-x", "aria-label": "Delete notification", title: "Delete", onclick: () => remove(n, row) }, icon("x")));
    return row;
  }

  function draw() {
    list.replaceChildren(...(items.length ? items.map(rowFor) : [h("div", { class: "ib-empty" }, icon("bell"), h("b", null, filter === "unread" ? "You're all caught up" : filter === "alerts" ? "No alerts" : "Nothing here yet"),
      h("span", null, filter === "alerts" ? "Security notices and, for admins, system alerts appear here." : "Likes, comments, follows, mentions and updates about your account will show up here."))]));
    moreBtn.hidden = !more;
  }

  async function load(reset) {
    if (reset) { items = []; list.replaceChildren(h("p", { class: "ib-empty" }, "Loading…")); }
    try {
      const d = await api(`/inbox?filter=${filter}${!reset && items.length ? `&before=${items[items.length - 1].id}` : ""}`);
      items = reset ? d.items : items.concat(d.items); more = d.more; sync(d); draw();
    } catch (e) { list.replaceChildren(h("p", { class: "ib-empty" }, e.message || "Couldn't load your inbox.")); }
  }
  moreBtn.addEventListener("click", () => load(false));

  const markAll = h("button", { type: "button", class: "btn sm", onclick: async () => { try { sync(await api("/inbox/read", { method: "POST", body: { all: true } })); items.forEach((n) => (n.read = true)); if (filter === "unread") items = []; draw(); } catch (e) { toast(e.message, true); } } }, icon("check"), "Mark all read");
  const clear = h("button", { type: "button", class: "btn sm", onclick: async () => { try { sync(await api("/inbox", { method: "DELETE" })); await load(true); toast("Read notifications cleared"); } catch (e) { toast(e.message, true); } } }, "Clear read");

  drawTabs();
  await load(true);
  return h("div", { class: "view" }, h("div", { class: "ib" },
    h("div", { class: "ib-head" }, h("h1", null, "Inbox"), h("div", { class: "ib-tools" }, markAll, clear)),
    tabs, list, h("div", { class: "ib-foot" }, moreBtn)));
}
