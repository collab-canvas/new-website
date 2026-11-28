import { h, icon, avatarP, toast, modal, brandIcon } from "./ui.js";
import { api, state, loadMe } from "./api.js";
import { setTitle, navigate, onLeave } from "./router.js";
import { requireLogin, confirmModal, loginModal } from "./components.js";
import { MODES, ACCENT_NAMES, BANNERS, getPrefs, setPrefs } from "./prefs.js";
import { statusEditor, bannerBg } from "./profile.js";

const bytes = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const MODE_PREVIEW = {
  system: ["#fbfbfa", "#101820", "linear-gradient(135deg,#fbfbfa 50%,#0b1015 50%)"],
  light: ["#fbfbfa", "#101820"], dark: ["#0b1015", "#eef2f5"], midnight: ["#000000", "#eef2f5"], sepia: ["#f6efe2", "#3b2f22"],
};

function seg(options, value, onPick) {
  const el = h("div", { class: "seg", role: "group" });
  const draw = (v) => el.replaceChildren(...options.map(([id, label]) => h("button", { type: "button", class: id === v ? "on" : "", "aria-pressed": String(id === v), onclick: () => { draw(id); onPick(id); } }, label)));
  draw(value);
  return el;
}
function toggle(checked, onChange) {
  const input = h("input", { type: "checkbox", role: "switch" });
  input.checked = !!checked;
  input.addEventListener("change", () => onChange(input.checked));
  return h("label", { class: "switch" }, input, h("i"));
}
const row = (title, desc, control) => h("div", { class: "row" }, h("div", { class: "t" }, h("b", null, title), desc ? h("span", null, desc) : null), control);

// ---------------- sections ----------------
function appearance() {
  const p = () => getPrefs();
  const modeGrid = h("div", { class: "opt-grid" });
  const drawModes = () => modeGrid.replaceChildren(...MODES.map((m) => {
    const [bg, fg, grad] = MODE_PREVIEW[m.id];
    return h("button", { type: "button", class: `opt${p().mode === m.id ? " on" : ""}`, "aria-pressed": String(p().mode === m.id), onclick: () => { setPrefs({ mode: m.id }); drawModes(); drawAccents(); } },
      h("div", { class: "mode-prev", style: { background: grad || bg } }, h("i", { style: { background: fg } }), h("i", { style: { background: fg } }), h("i", { style: { background: "var(--accent)" } })),
      h("b", null, m.name), h("small", null, m.desc));
  }));
  drawModes();

  const sw = h("div", { class: "swatches" });
  const drawAccents = () => {
    const cur = p().accent;
    const custom = h("input", { type: "color", "aria-label": "Pick a custom colour", value: /^#/.test(cur) ? cur : "#7c6af0" });
    custom.addEventListener("input", () => setPrefs({ accent: custom.value }));
    custom.addEventListener("change", drawAccents);
    sw.replaceChildren(...Object.entries(window.ccTheme.ACCENTS).map(([id, hex]) =>
      h("button", { type: "button", class: `sw${cur === id ? " on" : ""}`, title: ACCENT_NAMES[id], "aria-label": ACCENT_NAMES[id], "aria-pressed": String(cur === id), style: { background: hex }, onclick: () => { setPrefs({ accent: id }); drawAccents(); } }, cur === id ? icon("check") : null)),
      h("label", { class: `sw sw-custom${/^#/.test(cur) ? " on" : ""}`, title: "Custom colour" }, custom));
  };
  drawAccents();

  return h("div", null,
    h("div", { class: "panel" }, h("h3", null, "Theme"), h("p", null, "Pick how CollabCanvas looks. It saves instantly" + (state.me ? " and follows you to every device." : " in this browser — sign in to sync it to your account.")), modeGrid),
    h("div", { class: "panel" }, h("h3", null, "Accent colour"), h("p", null, "Used for buttons, highlights and chat. Choose a preset or pick any colour."), sw,
      h("div", { class: "live-prev" }, h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" } }, h("button", { class: "btn accent" }, "Accent button"), h("button", { class: "btn" }, "Normal"), h("span", { class: "pill accent" }, "Pill"), h("span", { class: "chip on" }, "Chip"), h("span", { class: "muted small" }, "Preview updates live")))),
    h("div", { class: "panel" }, h("h3", null, "Display"),
      row("Corner style", "How round buttons and cards are", seg([["sharp", "Sharp"], ["default", "Default"], ["round", "Round"]], p().radius, (v) => setPrefs({ radius: v }))),
      row("Text size", "Scales text across the site and chat", seg([["small", "Small"], ["default", "Default"], ["large", "Large"]], p().font, (v) => setPrefs({ font: v }))),
      row("Density", "Compact fits more on screen", seg([["comfortable", "Comfortable"], ["compact", "Compact"]], p().density, (v) => setPrefs({ density: v }))),
      row("Animations", "Turn off motion if it bothers you", seg([["system", "Match device"], ["full", "Full"], ["reduce", "Reduced"]], p().motion, (v) => setPrefs({ motion: v }))),
      row("Pinch to zoom", "Off by default so pages don't zoom by accident. Turn on if you need it.", toggle(!!p().zoom, (v) => setPrefs({ zoom: v })))),
    h("div", { class: "panel" }, h("h3", null, "Reset"), h("p", null, "Back to the default look."), h("button", { class: "btn", onclick: () => { setPrefs({ mode: "system", accent: "emerald", density: "comfortable", font: "default", radius: "default", motion: "system" }); toast("Appearance reset"); navigate("/settings?tab=appearance", { replace: true }); } }, "Reset appearance")));
}

function profile() {
  const me = state.me;
  const name = h("input", { class: "input", maxlength: "32", value: me.name, placeholder: "Display name" });
  const pronouns = h("input", { class: "input", maxlength: "24", value: me.pronouns || "", placeholder: "e.g. she/her, they/them" });
  const location = h("input", { class: "input", maxlength: "40", value: me.location || "", placeholder: "City, country" });
  const bio = h("textarea", { class: "input", maxlength: "280", placeholder: "Tell people what you make and what you're looking for." }, me.bio || "");
  const support = h("input", { class: "input", placeholder: "https://ko-fi.com/yourname", value: me.supportUrl || "" });
  let banner = me.banner || "aurora";
  const count = h("small", null, `${(me.bio || "").length}/280`);
  bio.addEventListener("input", () => { count.textContent = `${bio.value.length}/280`; });
  const pick = h("div", { class: "banner-pick" });
  const drawBanners = () => pick.replaceChildren(...Object.keys(BANNERS).map((id) => h("button", { type: "button", "aria-label": id, class: id === banner ? "on" : "", style: { background: BANNERS[id] }, onclick: () => { banner = id; drawBanners(); prev(); } })));
  const preview = h("div", { class: "pf-card", style: { padding: 0, overflow: "hidden", marginBottom: "18px" } });
  const prev = () => preview.replaceChildren(
    h("div", { style: { height: "70px", background: bannerBg(banner) } }),
    h("div", { style: { padding: "0 18px 16px", marginTop: "-28px" } }, h("div", { class: "av", style: { display: "block" } }, h("img", { class: "avatar", src: me.avatar || "/favicon.svg", alt: "", referrerpolicy: "no-referrer", style: { width: "64px", height: "64px", border: "4px solid var(--surface)" } })),
      h("b", { style: { display: "block", marginTop: "6px", fontSize: "17px" } }, name.value || me.name), h("span", { class: "muted small" }, `@${me.handle}${pronouns.value ? " · " + pronouns.value : ""}${location.value ? " · " + location.value : ""}`)));
  [name, pronouns, location].forEach((i) => i.addEventListener("input", prev));
  drawBanners(); prev();
  const save = h("button", { class: "btn primary", onclick: async () => {
    save.disabled = true;
    try {
      const { user } = await api("/me", { method: "PATCH", body: { displayName: name.value, pronouns: pronouns.value, location: location.value, bio: bio.value, supportUrl: support.value, banner } });
      Object.assign(state.me, user); toast("Profile saved"); window.dispatchEvent(new Event("cc:me"));
    } catch (e) { toast(e.message, true); }
    save.disabled = false;
  } }, "Save profile");
  return h("div", { class: "panel" }, h("h3", null, "Profile"), h("p", null, "This is what other makers see. Swearing and slurs aren't allowed in profile fields. Your picture comes from the account you signed in with."),
    preview,
    h("label", { class: "field" }, h("span", null, "Display name"), name, h("small", null, "Leave empty to use the name from your Discord or Roblox account.")),
    h("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 14px" } }, h("label", { class: "field" }, h("span", null, "Pronouns"), pronouns), h("label", { class: "field" }, h("span", null, "Location"), location)),
    h("label", { class: "field" }, h("span", null, "Bio"), bio, count),
    h("div", { class: "field" }, h("span", null, "Banner"), pick),
    h("label", { class: "field" }, h("span", null, "Support link"), support, h("small", null, "A Ko-fi, Patreon or Buy Me a Coffee page. Payments happen on that site — we never take a cut.")),
    save);
}


function privacy() {
  const me = state.me;
  let isPrivate = !!me.privateAccount;
  const control = toggle(isPrivate, async (value) => {
    control.querySelector("input").disabled = true;
    try {
      const { user } = await api("/me", { method: "PATCH", body: { privateAccount: value } });
      Object.assign(state.me, user); isPrivate = value;
      toast(value ? "Your account is now private" : "Your account is now public");
      window.dispatchEvent(new Event("cc:me"));
    } catch (e) { control.querySelector("input").checked = isPrivate; toast(e.message, true); }
    control.querySelector("input").disabled = false;
  });
  const requests = h("div", { class: "privacy-requests" });
  const loadRequests = async () => {
    requests.replaceChildren(h("p", { class:"muted small" }, "Loading follow requests…"));
    try {
      const { requests: list } = await api("/me/follow-requests");
      const rows = list.length ? list.map((r) => h("div", { class:"row" }, h("div", { class:"t" }, h("b", null, r.name), h("span", null, "@"+r.handle)), h("div", { style:{display:"flex",gap:"6px"} }, h("button", { class:"btn primary", onclick:async()=>{try{await api(`/me/follow-requests/${r.id}/accept`,{method:"POST"});toast("Follow request accepted");loadRequests();}catch(e){toast(e.message,true);}} }, "Accept"), h("button", { class:"btn", onclick:async()=>{try{await api(`/me/follow-requests/${r.id}/decline`,{method:"POST"});toast("Request declined");loadRequests();}catch(e){toast(e.message,true);}} }, "Decline")))) : [h("p", { class:"muted small" }, "No pending follow requests.")];
      requests.replaceChildren(...rows);
    } catch(e) { requests.replaceChildren(h("p",{class:"muted small"},e.message)); }
  };
  loadRequests();
  return h("div", null,
    h("div", { class:"panel" }, h("h3", null, "Account privacy"), h("p", null, "A private account hides your profile details, followers, following list, reposts and boards from people you have not approved. New followers must request access. People you already approved stay approved."),
      row("Private account", "Only approved followers can see your full profile and boards.", control)),
    h("div", { class:"panel" }, h("h3", null, "Follow requests"), h("p", null, "Accept people to let them see your private profile and public boards. Decline requests you do not recognise."), requests));
}

function chatPrefs() {
  const c = () => getPrefs().chat;
  const set = (patch) => setPrefs({ chat: patch });
  return h("div", { class: "panel" }, h("h3", null, "Chat"), h("p", null, "How the community chat looks for you. Chat is always filtered: slurs are blocked, swearing is starred out, and links, e-mails and phone numbers are removed."),
    row("Time format", "12-hour or 24-hour timestamps", seg([["auto", "Auto"], ["12", "12-hour"], ["24", "24-hour"]], c().time, (v) => set({ time: v }))),
    row("Show profile pictures", "Hide them for a denser, text-only feel", toggle(c().avatars, (v) => set({ avatars: v }))),
    row("Compact messages", "Discord-style IRC layout with less spacing", toggle(c().compact, (v) => set({ compact: v }))),
    row("Hide member list", "Give the conversation more room", toggle(c().hideMembers, (v) => set({ hideMembers: v }))));
}

function accounts() {
  const me = state.me;
  const next = encodeURIComponent("/settings?tab=accounts");
  const linkedCount = [me.discord, me.roblox, me.google, me.github].filter(Boolean).length;
  const prov = (id, label, color, glyph, linked, detail) => h("div", { class: "acct" },
    h("div", { class: "lg", style: { background: color, border: id === "google" ? "1px solid var(--line-2)" : "0" } }, brandIcon(id, { size: 22, color: id === "google" ? undefined : "#fff" })),
    h("div", { class: "t" }, h("b", null, label), h("span", null, linked ? detail : "Not connected")),
    linked
      ? h("button", { class: "btn sm", disabled: linkedCount < 2, title: linkedCount < 2 ? "Link another account first — this is your only way to sign in" : "", onclick: () => confirmModal(`Unlink ${label}?`, "You'll still be able to sign in with your other accounts.", async () => { try { await api(`/me/link/${id}`, { method: "DELETE" }); toast(`${label} unlinked`); await reloadMe(); } catch (e) { toast(e.message, true); } }, "Unlink") }, "Unlink")
      : h("a", { class: "btn sm accent", href: `/auth/${id}?link=1&next=${next}`, "data-external": "1" }, "Connect"));
  return h("div", { class: "panel" }, h("h3", null, "Connected accounts"), h("p", null, "Link as many as you like and you can sign in with any of them. Linking Discord also lets the CollabCanvas Discord bot recognise you. Roblox and GitHub add a badge and a link to your profile."),
    prov("discord", "Discord", "#5865F2", "bot", me.discord, `Linked${me.discordId ? " · ID " + me.discordId : ""}`),
    prov("roblox", "Roblox", "#232527", "cube", !!me.roblox, me.roblox?.name ? `@${me.roblox.name}` : "Linked"),
    prov("google", "Google", "#ffffff", "G", me.google, "Linked"),
    prov("github", "GitHub", "#24292f", "code", !!me.github, me.github?.name ? `@${me.github.name}` : "Linked"));
}

async function reloadMe() { await loadMe(); window.dispatchEvent(new Event("cc:me")); }

function plan() {
  const me = state.me;
  const bar = (v, max) => h("div", { style: { height: "6px", background: "var(--surface-2)", borderRadius: "9px", overflow: "hidden", margin: "6px 0 14px" } }, h("div", { style: { height: "100%", width: `${Math.min(100, (v / max) * 100)}%`, background: "var(--accent)", borderRadius: "9px", transition: "width .8s var(--ease)" } }));
  return h("div", { class: "panel" }, h("h3", null, "Storage"), h("p", null, "CollabCanvas is free. Here's how much of your space you're using."),
    h("div", { class: "small" }, `Boards · ${me.boardCount} / ${me.limits.boards}`), bar(me.boardCount, me.limits.boards),
    h("div", { class: "small" }, `Storage · ${bytes(me.storageUsed)} / ${bytes(me.limits.storageBytes)}`), bar(me.storageUsed, me.limits.storageBytes));
}

function danger() {
  return h("div", { class: "panel" }, h("h3", null, "Delete account"), h("p", null, "Permanently deletes your profile, boards, comments, chat messages and uploaded images. This can't be undone."),
    h("button", { class: "btn danger", onclick: () => confirmModal("Delete your account?", "All of your boards and images will be removed forever.", async () => { try { await api("/me", { method: "DELETE" }); state.me = null; toast("Account deleted"); location.href = "/"; } catch (e) { toast(e.message, true); } }, "Delete everything") }, "Delete account"));
}

function statusPanel() {
  const host = h("div");
  host.append(statusEditor(() => window.dispatchEvent(new Event("cc:me"))));
  return h("div", { class: "panel" }, h("h3", null, "Status"), h("p", null, "Shown on your profile, in chat and the member list. Invisible makes you appear offline."), host);
}

const TABS = [
  ["appearance", "Appearance", "palette", appearance, false],
  ["profile", "Profile", "user", profile, true],
  ["status", "Status", "smile", statusPanel, true],
  ["privacy", "Privacy", "lock", privacy, true],
  ["chat", "Chat", "msg", chatPrefs, false],
  ["accounts", "Accounts", "link", accounts, true],
  ["plan", "Storage", "layers", plan, true],
  ["danger", "Delete account", "trash", danger, true],
];

export async function settingsView({ query }) {
  setTitle("Settings");
  if (query.get("linked")) {
    const l = query.get("linked");
    toast(l === "taken" ? "That account is already linked to a different CollabCanvas profile." : `${l === "roblox" ? "Roblox" : "Discord"} account linked!`, l === "taken");
    history.replaceState({}, "", "/settings?tab=accounts");
  }
  let tab = query.get("tab") || "appearance";
  if (!TABS.some((t) => t[0] === tab)) tab = "appearance";
  const body = h("div", { style: { minWidth: 0 } });
  const nav = h("nav", { class: "st-nav", "aria-label": "Settings sections" });
  const go = (id) => {
    tab = id; history.replaceState({}, "", `/settings?tab=${id}`);
    const t = TABS.find((x) => x[0] === id);
    nav.replaceChildren(...TABS.map(([tid, label, ic, , needs]) => h("button", { class: tid === id ? "on" : "", onclick: () => go(tid) }, icon(ic), label, needs && !state.me ? icon("lock") : null)));
    if (t[4] && !state.me) body.replaceChildren(h("div", { class: "panel" }, h("h3", null, t[1]), h("p", null, "Sign in to change this."), h("button", { class: "btn primary", onclick: () => loginModal() }, "Sign in")));
    else body.replaceChildren(t[3]());
  };
  const onMe = () => go(tab);
  window.addEventListener("cc:me", onMe);
  const view = h("div", { class: "view" }, h("div", { class: "wrap" }, h("div", { class: "page-head", style: { paddingBottom: "22px" } }, h("h1", null, "Settings")), h("div", { class: "st" }, nav, body)));
  go(tab);
  onLeave(() => window.removeEventListener("cc:me", onMe));
  return view;
}
