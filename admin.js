// Admin panel. Loaded on demand (dynamic import from views.js) so regular visitors never download it.
import { h, icon, avatar, toast, timeAgo, debounce, modal } from "./ui.js";
import { api, state } from "./api.js";
import { setTitle, navigate } from "./router.js";
import { confirmModal } from "./components.js";
import { moderationPanel } from "./moderation-ui.js";
import { adPreview } from "./ad-preview.js";

// Stylesheet is only fetched when an admin opens this page.
let cssReady;
const loadCss = () => (cssReady ||= new Promise((resolve) => {
  const l = h("link", { rel: "stylesheet", href: "/admin.css" });
  l.onload = l.onerror = () => resolve();
  document.head.append(l);
}));

const bytes = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const gbp = (pence) => `£${((Number(pence) || 0) / 100).toFixed(2)}`;
const tone = (st) => (st === "accepted" || st === "online" ? "ok" : st === "denied" || st === "offline" ? "bad" : "");
const tag = (text, t = tone(text)) => h("span", { class: `ad-tag${t ? " " + t : ""}` }, text);
const cleanHandle = (s) => String(s || "").trim().replace(/^@+/, "").toLowerCase();

/** A titled block: heading, optional hint, then content. No nested cards. */
const block = (title, hint, ...kids) => h("section", { class: "ad-block" }, h("h2", null, title), hint ? h("p", { class: "ad-hint" }, hint) : null, ...kids);
const empty = (text) => h("p", { class: "ad-empty" }, text);
const field = (props) => h("input", { class: "ad-input", ...props });

// Number bubble on a tab (set by the panels once they know their counts).
let setBadge = () => {};

/* ------------------------------------------------------------------ review lists (applications) */

const STATUS_TABS = [["pending", "Pending"], ["accepted", "Accepted"], ["denied", "Denied"], ["all", "All"]];

/** Per-tab cache: stale replies are ignored and rows update in place after a decision. */
function reviewList(path, key) {
  const store = {};
  let tab = "pending", seq = 0, counts = {};
  return {
    get tab() { return tab; }, set tab(v) { tab = v; }, get counts() { return counts; },
    items: () => store[tab]?.[key] || null,
    async load(force = false) {
      const mine = ++seq, t = tab;
      if (store[t] && !force) return true;
      const d = await api(`${path}?status=${t === "all" ? "" : t}`);
      store[t] = d; counts = d.counts || counts;
      return mine === seq;
    },
    applied(id, status, newCounts) {
      if (newCounts) counts = newCounts;
      for (const [k, d] of Object.entries(store)) d[key] = d[key].flatMap((r) => (r.id !== id ? [r] : k === "all" || k === status ? [{ ...r, status }] : []));
      delete store[status];
    },
  };
}

const subTabs = (list, onPick) => h("div", { class: "ad-sub" }, STATUS_TABS.map(([k, l]) =>
  h("button", { type: "button", class: list.tab === k ? "on" : "", onclick: () => onPick(k) }, k === "all" ? l : `${l} ${list.counts?.[k] ?? 0}`)));

/** Review dialog: answers scroll, action bar stays visible, one click = one save. */
function decisionModal({ title, sub, body, status, onDecide }) {
  modal((box, close) => {
    box.classList.add("ad-modal");
    const note = h("textarea", { class: "ad-input", rows: 2, maxlength: 300, placeholder: "Optional note (shown in the Discord log)" });
    const btns = []; let busy = false;
    const mk = (cls, text, decision) => {
      const b = h("button", { type: "button", class: `btn ${cls}` }, text);
      b.addEventListener("click", async () => {
        if (busy) return; busy = true; btns.forEach((x) => (x.disabled = true)); b.textContent = "Saving…";
        try { await onDecide(decision, note.value.trim()); close(); }
        catch (err) { toast(err?.message || "Couldn't save that. Try again.", true); busy = false; btns.forEach((x) => (x.disabled = false)); b.textContent = text; }
      });
      btns.push(b); return b;
    };
    const actions = status === "accepted" ? [mk("danger", "Revoke acceptance", "denied"), mk("", "Reopen", "pending")]
      : status === "denied" ? [mk("", "Reopen", "pending"), mk("primary", "Accept", "accepted")]
      : [mk("danger", "Deny", "denied"), mk("primary", "Accept", "accepted")];
    box.append(
      h("div", { class: "ad-modal-head" }, h("h2", null, title), h("p", null, sub, " ", tag(status))),
      h("div", { class: "ad-modal-body" }, body, note),
      h("div", { class: "ad-modal-foot" }, h("button", { type: "button", class: "btn ghost", onclick: () => close() }, "Close"), ...actions));
  }, { wide: true });
}

async function applicationsPanel() {
  const list = reviewList("/admin/applications", "applications");
  const details = new Map();
  const detail = (id) => { if (!details.has(id)) details.set(id, api(`/admin/applications/${id}`).catch((e) => { details.delete(id); throw e; })); return details.get(id); };
  const rows = h("div", { class: "ad-list" }), tabs = h("div");

  function draw() {
    const items = list.items();
    setBadge("applications", list.counts.pending || 0);
    tabs.replaceChildren(subTabs(list, async (k) => { list.tab = k; await show(); }));
    if (!items) { rows.replaceChildren(empty("Loading…")); return; }
    rows.replaceChildren(...(items.length ? items.map((a) => {
      const row = h("button", { type: "button", class: "ad-row link", onpointerenter: () => detail(a.id).catch(() => {}), onclick: () => open(a.id, row) },
        avatar(a), h("div", { class: "ad-main" }, h("b", null, `#${a.id} · ${a.name}`), h("span", null, `@${a.handle} · ${timeAgo(a.createdAt)}${a.reviewer ? ` · by @${a.reviewer}` : ""}`)), tag(a.status));
      return row;
    }) : [empty(list.tab === "pending" ? "No applications waiting." : "Nothing here.")]));
  }
  async function show(force = false) {
    draw();
    try { if (await list.load(force)) draw(); } catch (e) { rows.replaceChildren(empty(e.message || "Couldn't load applications.")); }
  }
  async function open(id, row) {
    if (row?.dataset.busy) return;
    if (row) { row.dataset.busy = "1"; row.classList.add("busy"); }
    try {
      const { application: a } = await detail(id);
      const body = h("div", { class: "ad-qa" },
        h("p", { class: "ad-hint" }, `${a.name} (@${a.handle}) · Discord ID ${a.discordId} · submitted ${timeAgo(a.createdAt)}${a.reviewNote ? ` · note: ${a.reviewNote}` : ""}`),
        ...a.answers.map((x, i) => h("div", null, h("b", null, `${i + 1}. ${x.q}`), h("p", null, x.a || "(no answer)"))));
      decisionModal({
        title: `Application #${a.id}`, sub: a.reviewer ? `Last decided by @${a.reviewer}.` : "Waiting for a decision.", body, status: a.status,
        onDecide: async (decision, note) => {
          const r = await api(`/admin/applications/${a.id}/decision`, { method: "POST", body: { decision, note } });
          details.delete(a.id); list.applied(a.id, r.status, r.counts);
          toast(decision === "accepted" ? "Accepted" : decision === "denied" ? (a.status === "accepted" ? "Acceptance revoked" : "Denied") : "Moved back to pending");
          draw(); show(true);
        },
      });
    } catch (e) { toast(e.message || "Couldn't open that application.", true); }
    finally { if (row) { delete row.dataset.busy; row.classList.remove("busy"); } }
  }
  const root = block("Applications", "Open one to read every answer, then accept, deny, revoke or reopen it.", tabs, rows);
  await show(true);
  return root;
}

/* ------------------------------------------------------------------ ads: list, remove, post by hand */

const left = (ts) => {
  const ms = Number(ts) - Date.now();
  if (!(ms > 0)) return "ending";
  const d = Math.floor(ms / 86_400_000), hrs = Math.floor(ms / 3_600_000) % 24;
  return d ? `${d}d ${hrs}h left` : hrs ? `${hrs}h left` : `${Math.max(1, Math.round(ms / 60_000))}m left`;
};

async function adsPanel() {
  const list = h("div", { class: "ad-list" }), heading = h("span");
  let doublePosting = false;

  const remove = (a) => confirmModal("Remove this ad?", `"${a.title}" will be taken down now: its banner is deleted and any Discord ad-channel post is removed. This can't be undone and the removal is logged.`, async () => {
    try { await api(`/admin/ads/${a.id}`, { method: "DELETE", body: { reason: "Removed from the admin panel." } }); toast("Ad removed"); await load(); }
    catch (e) { toast(e.message || "Couldn't remove that ad.", true); }
  }, "Remove ad");

  function draw(ads) {
    heading.textContent = ` (${ads.length})`;
    list.replaceChildren(...(ads.length ? ads.map((a) => h("div", { class: "ad-row top" },
      a.bannerUrl ? h("img", { class: "ad-thumb", src: a.bannerUrl, alt: "", loading: "lazy" }) : null,
      h("div", { class: "ad-main" },
        h("b", null, `#${a.id} · ${a.title}`),
        h("span", { class: "ad-quote" }, a.description.slice(0, 160)),
        h("span", null, `${a.handle ? "@" + a.handle : "deleted user"} · ${a.days} days · ${a.code === "ADMIN" ? "posted by admin" : a.amountPence ? gbp(a.amountPence) : a.code ? `free (${a.code})` : "unpaid"} · ${a.status === "live" ? left(a.endsAt) : "waiting for payment"}`)),
      h("div", { class: "ad-acts" },
        tag(a.status === "live" ? "live" : "pending", a.status === "live" ? "ok" : ""),
        a.double ? tag(a.posted ? "Double · posted" : "Double · not posted", a.posted ? "ok" : "bad") : null,
        h("button", { class: "btn sm danger", type: "button", onclick: () => remove(a) }, "Remove")))) : [empty("No ads yet.")]));
  }
  async function load() {
    try { const d = await api("/admin/ads"); doublePosting = d.doublePosting; draw(d.ads); dbl.disabled = !doublePosting; dblNote.hidden = doublePosting; }
    catch (e) { list.replaceChildren(empty(e.message || "Couldn't load ads.")); }
  }

  // --- post an ad by hand (no payment) ---
  const title = field({ maxlength: "60", placeholder: "Ad title", "aria-label": "Ad title" });
  const desc = h("textarea", { class: "ad-input", rows: 4, maxlength: "2000", placeholder: "Description (no links or @mentions)", "aria-label": "Ad description" });
  const invite = field({ placeholder: "https://discord.gg/yourcode", "aria-label": "Discord invite link" });
  const banner = field({ placeholder: "Banner image link (optional): Discord, Imgur or image2url", "aria-label": "Banner link" });
  const days = field({ type: "number", min: "1", max: "365", step: "1", value: "7", "aria-label": "Days", style: { maxWidth: "110px" } });
  const owner = field({ placeholder: "Post as @handle (blank = you)", "aria-label": "Post as handle" });
  const dbl = h("input", { type: "checkbox" });
  const dblNote = h("small", { class: "muted", hidden: true }, " (set AD_WEBHOOK to enable)");
  const preview = adPreview({ handle: state.me?.handle || "you" });
  const redraw = () => preview.update({ title: title.value, description: desc.value, bannerUrl: banner.value, inviteUrl: invite.value, double: dbl.checked, days: days.value, handle: owner.value.trim() || state.me?.handle, name: owner.value.trim() || state.me?.name });
  [title, desc, invite, banner, days, owner, dbl].forEach((el) => el.addEventListener("input", redraw));
  const post = h("button", { class: "btn primary", type: "submit" }, "Post ad now");
  const form = h("form", { class: "ad-form", onsubmit: async (e) => {
    e.preventDefault(); post.disabled = true; post.textContent = "Posting…";
    try {
      await api("/admin/ads", { method: "POST", body: { title: title.value, description: desc.value, inviteUrl: invite.value, bannerUrl: banner.value, days: Number(days.value), double: dbl.checked, handle: owner.value } });
      toast("Ad is live"); title.value = desc.value = invite.value = banner.value = owner.value = ""; dbl.checked = false; days.value = "7"; redraw(); await load();
    } catch (err) { toast(err.message || "Couldn't post that ad.", true); }
    finally { post.disabled = false; post.textContent = "Post ad now"; }
  } },
    title, desc, invite, banner,
    h("div", { class: "ad-inline" }, h("label", { class: "ad-lbl" }, "Days ", days), ...[7, 30].map((n) => h("button", { class: "btn sm", type: "button", onclick: () => { days.value = n; redraw(); } }, `${n} days`)), owner),
    h("label", { class: "ad-check" }, dbl, " Also post it in the Discord ad channel (Double ad)", dblNote),
    preview.el, post);

  const root = h("div", null,
    block("Post an ad", "Goes live immediately with no payment. It uses the same text and banner checks as paid ads and is logged to the payments channel.", form),
    h("section", { class: "ad-block" }, h("h2", null, "All ads", heading), h("p", { class: "ad-hint" }, "Remove any ad: its banner file and Discord post are deleted too. Expired ads clear themselves."), list));
  redraw(); await load();
  return root;
}

/* ------------------------------------------------------------------ people & staff */

function userActions() {
  const handle = field({ placeholder: "@handle", "aria-label": "User handle" });
  const actions = [["Ban", "ban", {}, true], ["Unban", "ban", { banned: false }, false]];
  const buttons = actions.map(([label, path, body, risky]) => {
    const btn = h("button", { type: "button", class: `btn sm${label === "Ban" ? " danger" : ""}` }, label);
    const run = async (hd) => {
      btn.disabled = true;
      try { await api(`/admin/users/${encodeURIComponent(hd)}/${path}`, { method: "POST", body }); toast(`${label}: done for @${hd}`); }
      catch (e) { toast(e.message || "That didn't work.", true); }
      finally { btn.disabled = false; }
    };
    btn.addEventListener("click", () => {
      const hd = cleanHandle(handle.value);
      if (!hd) { toast("Type a handle first.", true); handle.focus(); return; }
      if (risky) confirmModal(`${label} @${hd}?`, label === "Ban" ? "They'll be signed out and blocked from the site." : "", () => run(hd), label);
      else run(hd);
    });
    return btn;
  });
  return block("User actions", null, h("div", { class: "ad-inline" }, handle, h("div", { class: "ad-acts" }, ...buttons)));
}

async function staffPanel() {
  const d = await api("/admin/access");
  const row = (x) => h("div", { class: "ad-row" }, avatar(x), h("div", { class: "ad-main" }, h("b", null, x.name), h("span", null, `@${x.handle} · last checked ${timeAgo(x.checkedAt)}`)),
    h("div", { class: "ad-acts" }, x.staff ? tag("Staff", "ok") : null, x.moderator ? tag("Moderator", "ok") : null, x.tester ? tag("Tester", "ok") : null));
  return h("div", null,
    block("Staff & Moderator access", "Panel access comes straight from Discord roles in your server. Give or remove the role in Discord; it is re-checked every time someone opens a panel, so changes apply within seconds. People must sign in with Discord once so we can read their roles.",
      h("ul", { class: "ad-todo" },
        h("li", null, "Server ID: ", h("code", null, d.guildId)), h("li", null, "Staff role ID: ", h("code", null, d.staffRoleId), " → Staff panel (applications, reports)"),
        h("li", null, "Moderator role ID: ", h("code", null, d.moderatorRoleId), " → Moderator panel (moderation actions, audit log, reports)"),
        h("li", null, "Tester role ID: ", h("code", null, d.testerRoleId), " → early access to unreleased features"),
        d.configured ? null : h("li", null, "Not fully configured: check DISCORD_CLIENT_ID / SECRET and the role IDs."))),
    block(`People with a role (${d.people.length})`, "Anyone who has signed in with Discord and currently holds a role. Admins always have all access.",
      h("div", { class: "ad-list" }, ...(d.people.length ? d.people.map(row) : [empty("Nobody has signed in with a Staff, Moderator or Tester role yet.")]))));
}

/* ------------------------------------------------------------------ status & testing */

async function servicePanel() {
  const [bots, summary] = await Promise.allSettled([api("/admin/bots"), api("/status/summary")]);
  const parts = [];
  if (summary.status === "fulfilled") {
    const d = summary.value, ind = d.status?.indicator || d.indicator || "unknown";
    parts.push(h("p", { class: "ad-line" }, tag(String(ind).replaceAll("_", " "), ind === "none" ? "ok" : ""), " ", d.status?.description || d.description || ""));
    const incidents = (d.incidents || []).slice(0, 5);
    if (incidents.length) parts.push(h("div", { class: "ad-list" }, ...incidents.map((i) => h("div", { class: "ad-row" }, h("div", { class: "ad-main" }, h("b", null, i.name || i.title || "Incident"), h("span", null, i.status || i.status_description || "Update"))))));
  } else parts.push(empty("Couldn't reach the status provider."));
  parts.push(h("a", { class: "btn sm", href: "https://collab-canvas.instatus.com", target: "_blank", rel: "noopener" }, "Status page", icon("external-link")));
  const root = h("div", null, block("Service status", null, ...parts));
  if (bots.status === "fulfilled") {
    const list = bots.value.bots || [];
    root.append(block("Bots", "Bots send a signed heartbeat (POST /api/bot/heartbeat with BOT_API_KEY).",
      h("div", { class: "ad-list" }, ...(list.length ? list.map((b) => h("div", { class: "ad-row" }, h("div", { class: "ad-main" }, h("b", null, b.name), h("span", null, `${b.details || "No details"} · ${timeAgo(b.lastSeen)}`)), tag(b.online ? "online" : "offline"))) : [empty("No heartbeats received yet.")]))));
  }
  root.append(await testingPanel());
  return root;
}

async function testingPanel() {
  const root = h("div");
  const who = field({ placeholder: "handle, or provider:id (discord:123…)", "aria-label": "Tester handle or provider ID" });
  const note = field({ placeholder: "note (optional)", maxlength: "80" });
  const run = async (fn, ok) => { try { await fn(); if (ok) toast(ok); await draw(); window.dispatchEvent(new Event("cc:me")); } catch (e) { toast(e.message, true); } };
  async function draw() {
    const d = await api("/admin/testing");
    const mode = h("div", { class: "ad-row" }, h("div", { class: "ad-main" }, h("b", null, d.testMode ? "Test mode is on" : "Test mode is off"),
      h("span", null, d.testMode ? "Only staff and the testers below can sign in or use the site." : "Everyone can sign in. Turn on to limit the site to selected people.")),
      h("button", { class: `btn sm${d.testMode ? "" : " primary"}`, onclick: () => d.testMode
        ? run(() => api("/admin/testing/mode", { method: "POST", body: { on: false } }), "Test mode off")
        : confirmModal("Turn on test mode?", "Everyone who isn't staff or on the tester list will be signed out and can't sign back in until you turn it off.", () => run(() => api("/admin/testing/mode", { method: "POST", body: { on: true } }), "Test mode on"), "Turn on") }, icon("flask"), d.testMode ? "Turn off" : "Turn on"));
    const rm = (url) => () => run(() => api(url, { method: "DELETE" }), "Removed");
    const rows = [
      ...d.testers.map((t) => h("div", { class: "ad-row" }, avatar({ name: t.name, avatar: t.avatar }), h("div", { class: "ad-main" }, h("b", null, t.name), h("span", null, "@" + t.handle)), h("button", { class: "btn sm", onclick: rm(`/admin/testing/testers/${encodeURIComponent(t.handle)}`) }, "Remove"))),
      ...d.invites.map((i) => h("div", { class: "ad-row" }, h("div", { class: "ad-main" }, h("b", null, `${i.provider}:${i.id}`), h("span", null, i.note ? `${i.note} · waiting for first sign-in` : "Waiting for first sign-in")), h("button", { class: "btn sm", onclick: rm(`/admin/testing/invites/${i.provider}/${encodeURIComponent(i.id)}`) }, "Remove"))),
    ];
    root.replaceChildren(block("Test mode", null, h("div", { class: "ad-list" }, mode)),
      block(`Testers (${rows.length})`, "A handle works for someone who has signed in; provider:id (discord, roblox, google, github) lets someone in on first sign-in.",
        h("div", { class: "ad-list" }, ...(rows.length ? rows : [empty("No testers yet. Staff can always get in.")])),
        h("div", { class: "ad-inline" }, who, note, h("button", { class: "btn sm primary", onclick: () => run(async () => { await api("/admin/testing/testers", { method: "POST", body: { who: who.value, note: note.value } }); who.value = note.value = ""; }, "Tester added") }, "Add"))));
  }
  await draw();
  return root;
}

/* ------------------------------------------------------------------ overview & reports */

function reportsPanel(reports) {
  const list = h("div", { class: "ad-list" });
  const rows = reports.map((r) => {
    const row = h("div", { class: "ad-row top" },
      h("div", { class: "ad-main" },
        h("b", null, `${r.target_type} `, r.target_type === "board" ? h("a", { href: `/b/${r.target_id}` }, r.target_id) : r.target_id),
        r.snippet ? h("span", { class: "ad-quote" }, r.snippet) : null,
        h("span", null, `${r.reason} — by @${r.reporter || "unknown"} · ${timeAgo(r.created_at)}`)),
      h("button", { class: "btn sm", onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { await api(`/admin/reports/${r.id}/resolve`, { method: "POST" }); row.remove(); toast("Report resolved"); const n = list.querySelectorAll(".ad-row").length; setBadge("reports", n); if (!n) list.replaceChildren(empty("No open reports.")); }
        catch (err) { toast(err.message || "Couldn't resolve that.", true); b.disabled = false; }
      } }, "Resolve"));
    return row;
  });
  list.replaceChildren(...(rows.length ? rows : [empty("No open reports.")]));
  return block("Open reports", null, list);
}

function overviewPanel(d, go) {
  const stat = (n, l) => h("div", null, h("b", null, n), h("span", null, l));
  const todo = [];
  const s = d.setup || {};
  if ((s.webhooks?.applications ?? 0) < 2) todo.push(`Applications webhooks: ${s.webhooks?.applications ?? 0} of 2 set (APPLICATIONS_WEBHOOK_1 / _2)`);
  if (s.store?.stripe && !s.store.webhookSecret) todo.push("Stripe: STRIPE_WEBHOOK_SECRET is missing — the Store stays off until it is set");
  if (s.store?.stripe && !s.store.paymentsWebhooks) todo.push("Payments are not logged to Discord — set PAYMENTS_WEBHOOK_1 (and optionally _2)");
  if (s.store?.adWebhookSet && !s.store.adWebhook) todo.push("AD_WEBHOOK is set but isn't a valid Discord webhook URL — Double ads won't be posted");
  if (!s.store?.adWebhookSet) todo.push("Double ads are not posted to Discord — set AD_WEBHOOK (Render doesn't allow AD-WEBHOOK with a hyphen)");
  if (!s.imageScanning) todo.push("Local image screening is unavailable — install the sharp dependency");
  if (!s.textScanning) todo.push("Canvas text scanning is unavailable.");
  if (!s.moderationWebhook?.valid) todo.push("Moderation webhook is not ready — set MOD-WEBHOOK; actions are still saved in the audit log.");
  const queue = h("div", { class: "ad-list" });
  const items = new Map();
  const queueRow = (key, label, n) => {
    let r = items.get(key);
    if (!r) { r = h("button", { type: "button", class: "ad-row link", onclick: () => (key === "alerts" ? navigate("/inbox?filter=alerts") : go(key)) }, h("div", { class: "ad-main" }, h("b", null, label)), h("span", { class: "ad-count" })); items.set(key, r); }
    r.querySelector(".ad-count").textContent = n;
    r.hidden = !n;
    return r;
  };
  const update = (counts) => {
    const rows = [queueRow("alerts", "Security alerts in your inbox", counts.alerts || 0), queueRow("applications", "Applications to review", counts.applications || 0), queueRow("reports", "Open reports", counts.reports || 0)];
    const any = rows.some((r) => !r.hidden);
    queue.replaceChildren(...rows, ...(any ? [] : [empty("Nothing needs attention.")]));
  };
  update({ reports: d.reports.length });
  const root = h("div", null,
    h("div", { class: "ad-stats" }, stat(d.totals.users, "users"), stat(d.totals.boards, "boards"), stat(bytes(d.totals.bytes), "stored")),
    block("Needs attention", null, queue),
    todo.length ? block("Setup", null, h("ul", { class: "ad-todo" }, ...todo.map((t) => h("li", null, t)))) : null);
  return { root, update };
}

/* ------------------------------------------------------------------ page */

export async function adminView({ pageClass } = {}) {
  setTitle("Admin");
  const [, d] = await Promise.all([loadCss(), api("/admin/overview")]);
  (pageClass || ((c) => document.body.classList.add(c)))("admin-page");

  const sections = [
    ["overview", "Overview"], ["applications", "Applications"], ["ads", "Ads"],
    ["reports", "Reports"], ["moderation", "Moderation"], ["people", "People"], ["service", "Service"],
  ];
  const body = h("div", { class: "ad-body" });
  const tabBtns = new Map(), cache = new Map(), counts = { reports: d.reports.length };
  let cur = "";

  const show = async (key) => {
    cur = sections.some(([k]) => k === key) ? key : "overview";
    const mine = cur;
    for (const [k, b] of tabBtns) { b.classList.toggle("on", k === cur); b.setAttribute("aria-selected", String(k === cur)); }
    history.replaceState(history.state, "", `#${cur}`);
    if (!cache.has(cur)) body.replaceChildren(empty("Loading…"));
    try {
      if (!cache.has(mine)) cache.set(mine, await build[mine]());
      if (cur === mine) body.replaceChildren(cache.get(mine));
    } catch (e) { if (cur === mine) body.replaceChildren(empty(e.message || "Couldn't load this section.")); }
  };

  const overview = overviewPanel(d, show);
  const build = {
    overview: async () => overview.root,
    applications: applicationsPanel,
    ads: adsPanel,
    reports: async () => reportsPanel(d.reports),
    moderation: async () => moderationPanel({ admin: true }),
    people: async () => h("div", null, userActions(), await staffPanel()),
    service: servicePanel,
  };

  setBadge = (key, n) => {
    counts[key] = n; overview.update(counts);
    const b = tabBtns.get(key); if (!b) return;
    let sp = b.querySelector(".ad-badge");
    if (n > 0) { if (!sp) { sp = h("span", { class: "ad-badge" }); b.append(sp); } sp.textContent = n > 99 ? "99+" : String(n); } else sp?.remove();
  };

  const tabs = h("div", { class: "ad-tabs", role: "tablist", "aria-label": "Admin sections" },
    ...sections.map(([k, l]) => { const b = h("button", { type: "button", role: "tab", onclick: () => show(k) }, l); tabBtns.set(k, b); return b; }));
  setBadge("reports", counts.reports);

  // Pending counts for the two review queues, without loading the full lists up front.
  api("/inbox/count").then((r) => setBadge("alerts", r.alerts || 0)).catch(() => {});
  api("/admin/applications?status=pending").then((r) => setBadge("applications", r.counts?.pending || 0)).catch(() => {});

  const page = h("div", { class: "view" }, h("div", { class: "ad" }, h("h1", null, "Admin"), tabs, body));
  await show(location.hash.slice(1));
  return page;
}
