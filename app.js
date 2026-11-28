import { h, icon, avatar, avatarP, toast, staticSvg, brandIcon } from "./ui.js";
import { api, state, loadMe } from "./api.js";
import { route, render, navigate } from "./router.js";
import { loginModal, boardModal, swapPreviewTheme } from "./components.js";
import { exploreView, followingView, adminView, notFoundView, gateView, ideasView, directoryView, applicationView, creatorsView, staffView, moderatorView, faqView, storeView } from "./views.js";
import { profileView } from "./profile.js";
import { settingsView } from "./settings.js";
import { chatView, inviteView } from "./chat-ui.js";
import { setPrefs, getPrefs, adoptAccountPrefs } from "./prefs.js";
import { boardView } from "./board.js";
import { termsView, privacyView, CREATORS } from "./legal.js";
import { setTitle } from "./router.js";
import { LINKS } from "./links.js";
import { homeView } from "./home.js";
import { blockedModal } from "./views.js";
import { onboardingModal } from "./onboarding.js";

const app = document.getElementById("app");

const logo = () => staticSvg('<svg class="logo-mark" viewBox="147 150 961 962" aria-hidden="true"><rect x="147" y="150" width="961" height="962" rx="270" fill="#A33449"/><path class="lm-a" d="M297 616Q297 526 379 488L672 354Q749 318 749 403L749 495L568 582Q505 612 505 682L505 815L370 877Q297 910 297 830Z" fill="#fff"/><path class="lm-b" d="M958 698Q958 788 876 826L583 960Q506 996 506 911L506 819L687 732Q750 702 750 632L750 499L885 437Q958 404 958 484Z" fill="#fff"/></svg>');
function Nav() {
  const themeBtn = h("button", { class: "icon-btn", "aria-label": "Toggle light/dark theme", title: "Toggle light / dark", onclick: () => {
    const dark = document.documentElement.dataset.theme === "dark";
    setPrefs({ mode: dark ? "light" : "dark" });
    drawTheme(); swapPreviewTheme();
  } });
  const drawTheme = () => themeBtn.replaceChildren(icon(document.documentElement.dataset.theme === "dark" ? "sun" : "moon"));
  drawTheme();
  window.addEventListener("cc:prefs", () => { drawTheme(); swapPreviewTheme(); });
  const signOut = async () => {
    await api("/../auth/logout", { method: "POST" }).catch(() => {});
    state.me = null;
    window.dispatchEvent(new Event("cc:me"));
    navigate("/");
    toast("Signed out");
  };
  const links = h("nav", { class: "nav-links", "aria-label": "Main" });
  const markLinks = () => links.querySelectorAll("a").forEach((a) => a.classList.toggle("on", location.pathname === a.getAttribute("href")));
  const drawLinks = () => { // guests only see the core pages
    links.replaceChildren(...(state.me ? [h("a", { href: "/explore" }, icon("search"), "Explore"), h("a", { href: "/directory" }, icon("users"), "Directory"), h("a", { href: "/chat" }, icon("msg"), "Chat")] : []), h("a", { href: "/creators" }, icon("user"), "Creators"), h("a", { href: "/store" }, icon("sparkles"), "Store"), h("a", { href: "/faq" }, icon("circle-help"), "FAQ"));
    markLinks();
  };
  drawLinks();
  window.addEventListener("cc:me", drawLinks);
  const right = h("div", { class: "nav-right" });
  const sInput = h("input", { type: "search", placeholder: "Search boards", "aria-label": "Search boards", autocomplete: "off" });
  const searchBox = h("form", { class: "nav-search", role: "search", onsubmit: (e) => { e.preventDefault(); const q = sInput.value.trim(); sInput.blur(); navigate(q ? `/explore?q=${encodeURIComponent(q)}` : "/explore"); } }, icon("search"), sInput, h("kbd", null, "/"));
  const mobileSearchInput = h("input", { type: "search", placeholder: "Search boards", "aria-label": "Search boards", autocomplete: "off" });
  const mobileSearch = h("form", { class: "nav-mobile-search", role: "search", hidden: true, onsubmit: (e) => { e.preventDefault(); const q = mobileSearchInput.value.trim(); mobileSearch.hidden = true; navigate(q ? `/explore?q=${encodeURIComponent(q)}` : "/explore"); } },
    icon("search"), mobileSearchInput, h("button", { class: "icon-btn", type: "button", "aria-label": "Close search", onclick: () => { mobileSearch.hidden = true; mobileSearchToggle.setAttribute("aria-expanded", "false"); } }, icon("x")));
  const mobileSearchToggle = h("button", { class: "icon-btn nav-search-toggle", type: "button", "aria-label": "Search boards", "aria-expanded": "false", onclick: () => {
    const open = mobileSearch.hidden;
    mobileSearch.hidden = !open;
    mobileSearchToggle.setAttribute("aria-expanded", String(open));
    if (open) setTimeout(() => mobileSearchInput.focus(), 0);
  } }, icon("search"));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable || !state.me) return;
    e.preventDefault();
    if (window.matchMedia("(max-width: 1100px)").matches) {
      mobileSearch.hidden = false;
      mobileSearchToggle.setAttribute("aria-expanded", "true");
      mobileSearchInput.focus();
    } else sInput.focus();
  });
  // Inbox bell with an unread badge; the count refreshes every minute while the tab is visible.
  const bellBadge = h("span", { class: "bell-badge", hidden: true });
  const bellBtn = h("a", { class: "icon-btn bell-btn", href: "/inbox", "aria-label": "Inbox", title: "Inbox" }, icon("bell"), bellBadge);
  const drawBell = () => {
    const n = state.me?.inboxUnread || 0;
    bellBadge.hidden = !n; bellBadge.textContent = n > 99 ? "99+" : String(n);
    bellBtn.setAttribute("aria-label", n ? `Inbox, ${n} unread` : "Inbox");
    window.dispatchEvent(new Event("cc:inbox-drawn"));
  };
  window.addEventListener("cc:inbox", drawBell);
  window.addEventListener("cc:me", drawBell);
  setInterval(async () => {
    if (!state.me || document.visibilityState !== "visible") return;
    try { const c = await api("/inbox/count"); if (c.unread !== state.me.inboxUnread) { state.me.inboxUnread = c.unread; window.dispatchEvent(new Event("cc:inbox")); } } catch {}
  }, 60_000);
  function draw() {
    right.replaceChildren(...[state.me ? searchBox : null, state.me ? mobileSearchToggle : null, state.me ? bellBtn : null, themeBtn, h("button", { class: "btn primary sm new-btn", onclick: () => boardModal() }, icon("plus"), h("span", null, "New board"))].filter(Boolean));
    if (!state.me) { right.append(h("button", { class: "btn sm", onclick: () => loginModal() }, "Sign in")); return; }
    const menu = h("div", { class: "menu", hidden: true });
    const close = (e) => { if (!wrap.contains(e.target)) { menu.hidden = true; document.removeEventListener("click", close); } };
    const go = (to) => () => { menu.hidden = true; navigate(to); };
    menu.append(h("div", { class: "who" }, h("b", null, state.me.name), h("span", { class: "muted small" }, "@" + state.me.handle)), h("hr"),
      h("button", { onclick: go(`/u/${state.me.handle}`) }, icon("users"), "My profile"),
      h("button", { onclick: go("/inbox") }, icon("bell"), state.me.inboxUnread ? `Inbox (${state.me.inboxUnread})` : "Inbox"),
      h("button", { onclick: go("/store") }, icon("sparkles"), "Store · advertise & donate"),
      h("button", { onclick: go("/chat") }, icon("msg"), "Community chat"),
      h("button", { onclick: go("/following") }, icon("heart"), "Following"),
      h("button", { onclick: go("/settings?tab=status") }, icon("smile"), state.me.statusText ? "Edit status" : "Set status"),
      h("button", { onclick: go("/settings") }, icon("sliders"), "Settings"),
      state.me.isAdmin ? h("button", { onclick: go("/admin") }, icon("shield"), "Admin") : null, state.me.isStaff ? h("button", { onclick: go("/staff") }, icon("clipboard-list"), "Staff panel & applications") : null, state.me.isModerator ? h("button", { onclick: go("/moderator") }, icon("shield"), "Moderator panel") : null, h("button", { onclick: () => { menu.hidden = true; blockedModal(); } }, icon("lock"), "Blocked users"), h("hr"),
      h("button", { onclick: async () => { menu.hidden = true; await signOut(); } }, icon("logout"), "Sign out"));
    const btn = h("button", { class: "me-btn", "aria-label": "Account menu", onclick: (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; if (!menu.hidden) setTimeout(() => document.addEventListener("click", close), 0); } }, avatarP({ ...state.me, presence: state.me.status === "invisible" ? "offline" : state.me.status }));
    const wrap = h("div", { class: "rel" }, btn, menu);
    right.append(wrap);
  }
  draw(); drawBell();
  window.addEventListener("cc:me", draw);
  // ----- slide-out menu -----
  const drawer = h("aside", { class: "app-drawer", "aria-label": "Site menu", "aria-hidden": "true" });
  const scrim = h("div", { class: "app-scrim", onclick: () => setDrawer(false) });
  const menuBtn = h("button", { class: "icon-btn menu-btn", "aria-label": "Open menu", "aria-expanded": "false", onclick: () => setDrawer(!document.body.classList.contains("drawer-open")) }, icon("menu"));
  function setDrawer(open) {
    document.body.classList.toggle("drawer-open", open);
    drawer.setAttribute("aria-hidden", String(!open)); menuBtn.setAttribute("aria-expanded", String(open));
    if (open) drawDrawer();
  }
  function drawDrawer() {
    const a = (href, ic, label, badge) => h("a", { class: `dr-link${location.pathname === href.split("?")[0] ? " on" : ""}`, href }, icon(ic), label);
    const modes = [["light", "Light"], ["dark", "Dark"], ["midnight", "Midnight"], ["sepia", "Sepia"]];
    drawer.replaceChildren(...[
      h("div", { class: "dr-head" }, h("a", { class: "brand", href: "/" }, logo(), h("span", null, "Collab ", h("b", null, "Canvas"))), h("button", { class: "icon-btn", "aria-label": "Close menu", onclick: () => setDrawer(false) }, icon("x"))),
      state.me ? h("a", { class: "dr-me", href: `/u/${state.me.handle}` }, avatarP({ ...state.me, presence: state.me.status === "invisible" ? "offline" : state.me.status }), h("div", null, h("b", null, state.me.name), h("span", null, state.me.statusText || "@" + state.me.handle))) : h("button", { class: "btn primary", style: { margin: "6px 4px 10px" }, onclick: () => { setDrawer(false); loginModal(); } }, "Sign in or join"),
      h("h5", null, "Explore"), a("/", "home", "Home"), state.me ? [a("/inbox", "bell", state.me.inboxUnread ? `Inbox (${state.me.inboxUnread})` : "Inbox"), a("/explore", "search", "Explore boards"), a("/directory", "users", "Directory"), a("/chat", "msg", "Private channels"), a("/following", "heart", "Following")] : null, a("/creators", "users", "Meet the creators"), a("/store", "sparkles", "Store"),
       state.me ? [h("h5", null, "You"), a(`/u/${state.me.handle}`, "user", "My profile"), a("/settings?tab=status", "smile", "Set status"), a("/settings", "sliders", "Settings"), state.me.isAdmin ? a("/admin", "shield", "Admin") : null, state.me.isStaff ? a("/staff", "clipboard-list", "Staff panel") : null, state.me.isModerator ? a("/moderator", "shield", "Moderator panel") : null, h("button", { class: "dr-link dr-signout", type: "button", onclick: () => { setDrawer(false); void signOut(); } }, icon("logout"), "Sign out")] : null,
      h("h5", null, "Theme"),
      h("div", { class: "seg", style: { margin: "0 4px" } }, modes.map(([id, label]) => h("button", { class: getPrefs().mode === id ? "on" : "", onclick: () => { setPrefs({ mode: id }); drawDrawer(); } }, label))),
      h("a", { class: "dr-link", href: "/settings?tab=appearance", style: { marginTop: "6px" } }, icon("palette"), "More colours & settings"),
      h("div", { style: { flex: 1 } }),
      h("p", { class: "muted small", style: { padding: "8px 10px" } }, h("a", { href: "/terms" }, "Terms"), " · ", h("a", { href: "/privacy" }, "Privacy"))].flat().filter(Boolean));
  }
  document.body.append(scrim, drawer);
  // Touch gestures let mobile users dismiss the navigation drawer naturally.
  let drawerTouchX = 0, drawerTouchY = 0;
  drawer.addEventListener("touchstart", (e) => {
    const t = e.touches?.[0]; if (!t) return;
    drawerTouchX = t.clientX; drawerTouchY = t.clientY;
  }, { passive: true });
  drawer.addEventListener("touchend", (e) => {
    const t = e.changedTouches?.[0]; if (!t || !document.body.classList.contains("drawer-open")) return;
    const dx = t.clientX - drawerTouchX, dy = t.clientY - drawerTouchY;
    if (dx < -55 && Math.abs(dx) > Math.abs(dy) * 1.25) setDrawer(false);
  }, { passive: true });
  // An inward swipe beginning at the left screen edge opens the same sidebar.
  let edgeTouch = null;
  document.addEventListener("touchstart", (e) => {
    if (document.body.classList.contains("drawer-open") || !e.touches?.length) return;
    const t = e.touches[0]; edgeTouch = t.clientX <= 22 ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    const t = e.changedTouches?.[0]; if (!edgeTouch || !t) { edgeTouch = null; return; }
    const dx = t.clientX - edgeTouch.x, dy = t.clientY - edgeTouch.y;
    if (dx > 75 && Math.abs(dx) > Math.abs(dy) * 1.25) setDrawer(true);
    edgeTouch = null;
  }, { passive: true });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setDrawer(false); });
  window.addEventListener("cc:route", () => setDrawer(false));
  window.addEventListener("cc:route", () => { mobileSearch.hidden = true; mobileSearchToggle.setAttribute("aria-expanded", "false"); });
  const nav = h("header", { class: "nav" }, h("div", { class: "wrap" }, menuBtn, h("a", { class: "brand", href: "/", "aria-label": "CollabCanvas home" }, logo(), h("span", null, "Collab ", h("b", null, "Canvas"))), links, right), mobileSearch);
  window.addEventListener("scroll", () => nav.classList.toggle("scrolled", scrollY > 8), { passive: true });
  window.addEventListener("cc:route", markLinks);
  return { el: nav, draw };
}

function Footer() {
  const col = (t, ...links) => h("div", null, h("h4", null, t), ...links);
  return h("footer", { class: "footer" }, h("div", { class: "wrap" },
    h("div", { class: "foot-grid" },
      h("div", null, h("a", { class: "brand", href: "/" }, logo(), h("span", null, "Collab ", h("b", null, "Canvas"))), h("p", { class: "muted small", style: { marginTop: "14px", maxWidth: "300px" } }, "Create. Collaborate. Bring ideas to life.")),
      col("Product", h("a", { href: "/explore" }, "Explore boards"), h("a", { href: "/directory" }, "People"), h("a", { href: "/chat" }, "Community chat")),
      col("Community", h("a", { href: LINKS.discord, "data-external": "1", target: "_blank", rel: "noopener" }, "Support on Discord"), h("a", { href: LINKS.invite, "data-external": "1", target: "_blank", rel: "noopener" }, "Add the Discord bot")),
      col("Help", h("a", { href: "/faq" }, "Help & FAQ"), h("a", { href: "/store" }, "Advertise or donate"), h("a", { href: "https://collab-canvas.instatus.com", target: "_blank", rel: "noopener" }, "Service status")),
      col("Legal", h("a", { href: "/terms" }, "Terms of Service"), h("a", { href: "/privacy" }, "Privacy Policy")),
      col("Company", h("a", { href: "/creators" }, "Meet the team"))),
    h("div", { class: "foot-bottom" }, h("span", { class: "creators" }, "Made with care by the CollabCanvas creators"), h("span", null, `© ${new Date().getFullYear()} CollabCanvas`))));
}

route(/^\/$/, homeView);
// Core pages (open to everyone): home, terms, privacy. Everything else needs a sign-in.
const gated = (handler, what) => (ctx) => (state.me ? handler(ctx) : gateView(what));
route(/^\/explore\/?$/, gated(exploreView, "Exploring boards"));
route(/^\/ideas\/?$/, gated(ideasView, "The idea randomiser"));
route(/^\/directory\/?$/, gated(directoryView, "The directory"));
const discordGate = () => { setTitle("Sign in with Discord"); return h("div", { class: "view" }, h("div", { class: "wrap" }, h("div", { class: "gate" }, h("div", { class: "gate-ico" }, icon("lock")), h("h1", null, "Sign in with Discord"), h("p", { class: "lead" }, "The application is Discord-only. Sign in with Discord to continue."), h("a", { class: "btn lg brand brand-discord", href: `/auth/discord?next=${encodeURIComponent("/application")}`, "data-external": "1" }, brandIcon("discord", { size: 20, color: "#fff" }), "Continue with Discord")))); };
// /application (alias /applications) is an unlisted, standalone page: no navbar, sidebar, tab bar, footer or ads.
const bare = async (ctx) => {
  document.body.classList.add("bare-page");
  const page = await (state.me ? applicationView(ctx) : discordGate());
  return h("div", { class: "bare" }, h("div", { class: "bare-brand" }, logo(), h("span", null, "Collab ", h("b", null, "Canvas"))), page);
};
route(/^\/applications?\/?$/, bare);
route(/^\/creators\/?$/, creatorsView);
route(/^\/inbox\/?$/, gated(async (ctx) => (await import("./inbox.js")).inboxView(ctx), "Your inbox"));
route(/^\/staff\/?$/, gated(staffView, "The staff panel"));
route(/^\/moderator\/?$/, gated(moderatorView, "The moderator panel"));
route(/^\/following\/?$/, gated(followingView, "Your Following feed"));
route(/^\/b\/([a-z0-9]+)\/?$/, gated(boardView, "This board"));
route(/^\/u\/([^/]+)\/?$/, gated(profileView, "Profiles"));
route(/^\/settings\/?$/, gated(settingsView, "Settings"));
route(/^\/chat\/invite\/([\w-]+)\/?$/, gated(inviteView, "This chat invite"));
route(/^\/chat(?:\/([a-z0-9-]+))?\/?$/, gated(chatView, "Community chat"));
route(/^\/faq\/?$/, async () => faqView());
route(/^\/store\/?$/, gated(storeView, "The Store"));
route(/^\/admin\/?$/, gated(adminView, "The admin page"));
route(/^\/terms\/?$/, async () => { setTitle("Terms of Service"); return termsView(); });
route(/^\/privacy\/?$/, async () => { setTitle("Privacy Policy"); return privacyView(); });
route(/.*/, async () => notFoundView());

try { await loadMe(); } catch {}
adoptAccountPrefs(state.me?.prefs);
const nav = Nav();
const tab = (href, ic, label) => h("a", { href }, icon(ic), label);
const tabbar = h("nav", { class: "tabbar", "aria-label": "Main" });
const drawTabs = () => { tabbar.replaceChildren(...(state.me ? [tab("/", "home", "Home"), tab("/explore", "search", "Explore"), tab("/directory", "users", "People"), tab("/store", "sparkles", "Store")] : [tab("/", "home", "Home"), tab("/creators", "users", "Creators")])); };
drawTabs();
window.addEventListener("cc:me", drawTabs);
const testBanner = h("div", { class: "test-banner", hidden: true }, icon("flask"), "Test mode — only invited testers can see CollabCanvas right now");
const drawBanner = () => { testBanner.hidden = !(state.config.testMode && state.me?.tester); };
drawBanner();
window.addEventListener("cc:me", drawBanner);
window.addEventListener("cc:route", () => { tabbar.querySelectorAll("a").forEach((a) => a.classList.toggle("on", location.pathname === a.getAttribute("href"))); document.body.classList.toggle("no-tabbar", /^\/(chat|b\/)/.test(location.pathname)); });
const sideLink = (href, ic, label) => h("a", { class: `app-side-link${location.pathname === href ? " on" : ""}`, href }, icon(ic), h("span", null, label));
const side = h("aside", { class: "app-sidebar", "aria-label": "Main navigation" });
const drawSide = () => {
  const links = state.me
    ? [["/", "home", "Home"], ["/explore", "search", "Explore"], ["/directory", "users", "Directory"], ["/chat", "msg", "Community chat"], ["/following", "heart", "Following"]]
    : [["/", "home", "Home"], ["/creators", "users", "Creators"]];
  side.replaceChildren(h("div", { class: "app-side-label" }, "WORKSPACE"), ...links.map(([u, i, l]) => sideLink(u, i, l)), h("div", { class: "app-side-spacer" }), ...(state.me ? [sideLink("/settings", "sliders", "Settings")] : []));
};
drawSide(); window.addEventListener("cc:me", drawSide); window.addEventListener("cc:route", drawSide);
const main = h("main", { id: "main" });
const adRail = h("aside", { class: "cc-ad-rail", "aria-label": "Sponsored community ads", hidden: true });
const pageArea = h("div", { class: "cc-page-area" }, main, adRail);
const content = h("div", { class: "app-content" }, pageArea, Footer());
// Sponsored ads: paid through the Store and live until their time is up.
if (state.me) api("/ads").then(({ ads = [] }) => { if (!ads.length) return; adRail.hidden = false; adRail.append(h("div", { class: "cc-ad-label" }, "Sponsored"), ...ads.map((x) => h("a", { class: "cc-ad-card", href: x.inviteUrl, target: "_blank", rel: "noopener noreferrer nofollow" }, x.bannerUrl ? h("img", { src: x.bannerUrl, alt: "", loading: "lazy" }) : null, h("b", null, x.title), h("span", null, x.description.slice(0, 120)), h("small", null, `by @${x.handle}`)))); }).catch(() => {});
const layout = h("div", { class: "app-layout" }, side, content);
app.append(testBanner, nav.el, layout, tabbar);
const q = new URLSearchParams(location.search).get("login");
if (q) { history.replaceState({}, "", location.pathname); toast(q === "banned" ? "This account has been suspended." : q === "testing" ? "CollabCanvas is in test mode and your account isn't on the tester list yet. Ask in our Discord to be added." : "Sign-in didn't complete. Please try again.", true); }
await render();
if (state.me && state.me.onboardingComplete === false) onboardingModal();

// Mobile browsers may restore a long-lived tab from the back/forward cache with
// stale page content or an open navigation drawer. Refresh the current route and
// account state when the tab resumes instead of requiring a full close/reopen.
let hiddenAt = 0;
let resuming = false;
async function refreshAfterResume() {
  document.body.classList.remove("drawer-open");
  try {
    await loadMe();
    adoptAccountPrefs(state.me?.prefs);
    window.dispatchEvent(new Event("cc:me"));
  } catch {}
  await render();
}
function queueResumeRefresh() {
  if (resuming) return;
  resuming = true;
  refreshAfterResume().catch((e) => console.error("Could not refresh the page after resume:", e?.message)).finally(() => { resuming = false; });
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 5 * 60_000) queueResumeRefresh();
  hiddenAt = 0;
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) queueResumeRefresh();
});
