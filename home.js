// Brand-new home screen: compact hero with a live board preview, slow tag rail, creators, community feedback, perks teaser.
import { h, icon, avatar, compact, timeAgo, observeReveals, brandIcon, toast, staticSvg } from "./ui.js";
import { api, state, loadTags } from "./api.js";
import { onLeave, setTitle } from "./router.js";
import { boardCard, masonry, boardModal, loginModal, providerButtons } from "./components.js";
import { pruneRecent } from "./features.js";
import { LINKS } from "./links.js";

const CREATOR_CARDS = [
  { id: "1483139237825085675", name: "cmdz_astryx", role: "Founder & developer", bio: "Builds the whiteboard, the feed and the bot. Wants every stuck project to have somewhere to go.", say: "A good idea deserves somewhere to grow. CollabCanvas gives people a simple space to sketch, share early work and make something better together." },
  { id: "1240338913424576677", name: "the.ultimate_warrior", role: "Co-founder & developer", bio: "Shapes the community, moderation and the way people give feedback to each other.", say: "Feedback should feel kind and useful. We built the chat, the reports and the rules so makers can share unfinished work without fear." },
];
const TESTER = { id: "1492971323536707799", name: "Tester", role: "Community manager · Tester", say: "I love it, and the way it’s set up is so amazing!" };
const logoMark = () => staticSvg('<svg class="logo-mark" viewBox="147 150 961 962" aria-hidden="true"><rect x="147" y="150" width="961" height="962" rx="270" fill="#A33449"/><path d="M297 616Q297 526 379 488L672 354Q749 318 749 403L749 495L568 582Q505 612 505 682L505 815L370 877Q297 910 297 830Z" fill="#fff"/><path d="M958 698Q958 788 876 826L583 960Q506 996 506 911L506 819L687 732Q750 702 750 632L750 499L885 437Q958 404 958 484Z" fill="#fff"/></svg>');
const AVATAR_FALLBACK = (id) => `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`;
/** Founder picture: their real Discord avatar, falling back to Discord's default, then the site logo. Never a broken image or "null". */
const founderAvatar = (found, c, size = 72) => {
  const remote = found.creators?.find((x) => String(x.id) === String(c.id))?.avatar;
  const src = remote && /^https:\/\/cdn\.discordapp\.com\//.test(remote) ? remote : AVATAR_FALLBACK(c.id);
  const img = h("img", { src, alt: `${c.name}'s Discord profile picture`, width: String(size), height: String(size), referrerpolicy: "no-referrer", loading: "lazy" });
  let tried = 0; img.addEventListener("error", () => { if (tried++ === 0) img.src = AVATAR_FALLBACK(c.id); else img.src = "/favicon.svg"; });
  return img;
};

export async function homeView() {
  setTitle("");
  if (state.me) return memberCreationsDashboard();
  const guest = true;
  const [boards, stats, found, tags, home, statusSummary] = await Promise.all([
    guest ? { boards: [] } : api("/boards?sort=trending&limit=8").catch(() => ({ boards: [] })),
    api("/stats").catch(() => null),
    api("/creators").catch(() => ({ creators: [] })),
    loadTags().catch(() => ({ all: [] })),
    api("/home").catch(() => ({ feedback: [] })),
    api("/status/summary").catch(() => null),
  ]);
  const recentBoards = guest ? [] : await pruneRecent();
  const el = h("div", { class: "view home" });

  // ---------- hero: a guest discovery mosaic, or a personal dashboard for signed-in makers ----------
  const hero = guest ? guestDiscoveryHero() : memberHero(stats, recentBoards.slice(0, 4));

  // ---------- live service status (source of truth: our public Instatus page) ----------
  const statusComponents = Array.isArray(statusSummary?.components) ? statusSummary.components : [];
  const statusLabel = (s) => ({
    operational: "Operational", degraded_performance: "Degraded performance",
    partial_outage: "Partial outage", major_outage: "Major outage",
    under_maintenance: "Under maintenance", maintenance: "Under maintenance"
  }[String(s || "").toLowerCase()] || (s ? String(s).replaceAll("_", " ") : "Unknown"));
  const statusTone = (s) => {
    const v = String(s || "").toLowerCase();
    if (v === "operational") return "good";
    if (v === "degraded_performance" || v === "under_maintenance" || v === "maintenance") return "warn";
    if (v === "partial_outage" || v === "major_outage") return "bad";
    return "unknown";
  };
  const statusCard = statusSummary && statusComponents.length ? h("section", { class: "wrap hm-status-wrap", "aria-label": "Live system status" },
    h("div", { class: "hm-status-card" },
      h("div", { class: "hm-status-head" },
        h("div", null, h("b", null, "Live system status"), h("span", { class: "muted small" }, statusSummary.page?.name || "CollabCanvas services")),
        h("span", { class: "hm-status-updated" }, statusSummary.page?.updated_at ? `Updated ${new Date(statusSummary.page.updated_at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}` : "Live")),
      h("div", { class: "hm-status-list" }, ...statusComponents.map((component) => {
        const tone = statusTone(component.status);
        return h("div", { class: "hm-status-row" },
          h("span", { class: `hm-status-dot ${tone}`, "aria-hidden": "true" }),
          h("span", { class: "hm-status-name" }, component.name || "Service"),
          h("span", { class: `hm-status-value ${tone}` }, statusLabel(component.status)));
      })),
      h("div", { class: "hm-status-foot" },
        h("span", null, statusComponents.every((c) => String(c.status).toLowerCase() === "operational") ? "All systems operational" : "Service status may be affected"),
        h("a", { href: statusSummary.page?.url || "https://collab-canvas.instatus.com", target: "_blank", rel: "noopener noreferrer", "data-external": "1" }, "Status history", icon("ext")))))
    : null;

  // ---------- slow tag rail: two rows, opposite directions, speed scales with length ----------
  const pool = [...new Set(["Needs Feedback", "Beginner Friendly", "Collab Wanted", ...(tags.all || [])])];
  const half = Math.ceil(Math.min(pool.length, 60) / 2);
  const rowA = pool.slice(0, half), rowB = pool.slice(half, half * 2);
  const rail = (list, rev) => h("div", { class: "hm-rail" }, h("div", { class: `hm-track${rev ? " rev" : ""}`, style: { "--dur": `${Math.max(120, list.length * 7)}s` } },
    [0, 1].map(() => list.map((t) => h("a", { class: "chip", href: `/explore?tag=${encodeURIComponent(t)}`, tabindex: "-1" }, t)))));
  const tagSec = h("section", { class: "hm-tags", "aria-label": "Popular tags" }, rail(rowA, false), rail(rowB, true));

  // ---------- trending / recently viewed ----------
  const sections = [];
  if (!guest) {
    if (boards.boards.length) {
      const m = masonry(); const ctx = { list: [] };
      boards.boards.forEach((b, i) => { const c = boardCard(b, i, ctx); m.add(c.node, c.est); });
      onLeave(() => m.destroy());
      sections.push(h("section", { class: "wrap hm-sec" }, secHead("Trending this week", "What people are following and talking about.", h("a", { class: "btn sm", href: "/explore" }, "See all", icon("right"))), m.el));
    }
  }

  // ---------- what people say ----------
  const fb = home.feedback || [];
  const person = (c, size = 32) => {
    const remote = found.creators?.find((x) => String(x.id) === String(c.id));
    const name = c.name === "Tester" ? (remote?.name || "Tester") : c.name;
    const badge = c.id === TESTER.id ? "Community manager · Tester" : c.role.startsWith("Co-") ? "Co-founder" : "Founder";
    return { name, badge, img: founderAvatar(found, c, size) };
  };
  const founderQuotes = [...CREATOR_CARDS, TESTER].map((c) => {
    const p = person(c);
    return h("figure", { class: "hm-quote hm-founder reveal" },
      h("p", null, c.say),
      h("figcaption", { class: "by" }, p.img, h("div", null, h("b", null, p.name, h("span", { class: `badge ${c.id === TESTER.id ? "community" : "founder"}`, style: { marginLeft: "8px" } }, p.badge)), h("span", null, c.role))));
  });
  const say = h("section", { class: "wrap hm-sec" },
    secHead("What people say", fb.length ? "Real feedback from public boards, and a word from the team." : "A word from the team.", null),
    h("div", { class: "hm-say sm" }, ...founderQuotes, ...fb.slice(0, 4).map((f) => h("a", { class: "hm-quote reveal", href: `/b/${f.boardId}` },
      h("p", null, f.body),
      h("div", { class: "by" }, avatar({ avatar: f.avatar }), h("div", null, h("b", null, f.name), h("span", null, `on “${f.boardTitle}” · ${timeAgo(f.at)}`)))))));

  const discord = discordSection(guest);
  const signin = guest ? signinSection() : null;

  el.append(hero, ...(statusCard ? [statusCard] : []), tagSec, ...sections, say, ...(signin ? [signin] : []), discord);
  requestAnimationFrame(() => observeReveals(el));
  return el;
}

async function memberCreationsDashboard() {
  let data = null, loadError = null;
  try { data = await api("/me/home"); } catch (error) { loadError = error; }
  const first = String(state.me?.name || state.me?.handle || "maker").trim().split(/\s+/)[0];
  const metrics = data?.metrics || {};
  const boards = data?.boards || [];
  const activity = data?.activity || [];
  const makeBoard = () => h("button", { class: "btn lg primary console-new-board", onclick: () => boardModal() }, icon("plus"), "New board");
  const stat = (ic, label, value, note) => h("div", { class: "console-stat" },
    h("span", { class: "console-stat-icon" }, icon(ic)),
    h("div", null, h("small", null, label), h("strong", null, compact(value || 0)), h("span", null, note)));
  const card = (board) => {
    const cover = board.cover || `/api/boards/${board.id}/preview.svg`;
    return h("a", { class: "console-board-card", href: `/b/${board.id}` },
      h("div", { class: "console-board-cover" },
        h("img", { src: cover, alt: `Preview of ${board.title}`, loading: "lazy", decoding: "async" }),
        board.visibility !== "public" ? h("span", { class: "console-board-visibility" }, board.visibility === "private" ? "Private" : "Unlisted") : null,
        h("span", { class: "console-board-open" }, icon("right"))),
      h("div", { class: "console-board-copy" },
        h("h3", null, board.title),
        h("p", null, board.description || "An idea in progress."),
        h("div", { class: "console-board-meta" },
          h("span", null, icon("heart"), compact(board.likes || 0), " likes"),
          h("span", null, icon("users"), compact(board.followers || 0), " followers"))));
  };
  const creations = loadError
    ? h("div", { class: "console-empty" }, h("h3", null, "Your creations didn’t load."), h("p", null, loadError.message || "Check your connection and try again."), h("button", { class: "btn", onclick: () => location.reload() }, "Try again"))
    : boards.length
      ? h("div", { class: "console-board-grid" }, boards.map(card))
      : h("div", { class: "console-empty" }, h("span", { class: "console-empty-mark" }, icon("grid")), h("h3", null, "Your first creation starts here."), h("p", null, "Make a board for the idea you want to bring to life."), makeBoard());
  const activityRows = activity.length ? activity.map((item) =>
    h("a", { class: "console-activity-row", href: item.url || "/inbox" },
      item.actor ? avatar(item.actor, "sm") : h("span", { class: "console-activity-icon" }, icon(item.kind === "like" ? "heart" : "users")),
      h("span", { class: "console-activity-copy" },
        h("strong", null, item.kind === "like" ? "New like" : "New follower"),
        h("small", null, item.body)),
      h("time", { title: new Date(item.createdAt).toLocaleString() }, timeAgo(item.createdAt)))) :
    [h("p", { class: "console-activity-empty" }, "No new followers or likes in the last 30 days.")];
  return h("div", { class: "view home console-home-view" },
    h("section", { class: "console-home-shell" },
      h("div", { class: "console-home-bar" },
        h("div", { class: "console-home-tab" }, h("span", null, "Creations"), h("i")),
        h("div", { class: "console-user" }, avatar(state.me, "sm"), h("span", null, `@${state.me.handle}`))),
      h("section", { class: "console-welcome" },
        h("div", { class: "console-welcome-copy" },
          h("span", { class: "console-eyebrow" }, "YOUR SPACE"),
          h("h1", null, "Welcome back, ", h("em", null, first)),
          h("p", null, "Your creations, new followers, and the people who like your work."),
          makeBoard()),
        h("div", { class: "console-welcome-mascot" }, h("img", { src: "/mascot-doodle.png", alt: "Doodle, the CollabCanvas mascot", decoding: "async" }))),
      h("section", { class: "console-stats", "aria-label": "Your activity" },
        stat("grid", "Creations", metrics.creations, "your boards"),
        stat("users", "New followers", metrics.newFollowers, `${compact(metrics.followers || 0)} total`),
        stat("heart", "Likes", metrics.likes, `${compact(metrics.newLikes || 0)} new in 30 days`)),
      h("section", { class: "console-creations" },
        h("div", { class: "console-section-head" }, h("div", null, h("span", { class: "console-eyebrow" }, "YOUR WORK"), h("h2", null, "Your creations"))),
        creations),
      h("section", { class: "console-activity" },
        h("div", { class: "console-section-head" }, h("div", null, h("span", { class: "console-eyebrow" }, "THE LATEST"), h("h2", null, "New followers & likes"))),
        h("div", { class: "console-activity-list" }, activityRows))));
}

function guestDiscoveryHero() {
  const ideas = [
    { art: "hm-art-garden", topic: "GROW", title: "A tiny balcony garden", colors: ["#c4e6d4", "#f5d6ae"] },
    { art: "hm-art-circuit", topic: "MAKE", title: "A light that follows the sun", colors: ["#d9d1fb", "#9ebce8"] },
    { art: "hm-art-room", topic: "DESIGN", title: "A calmer corner to work", colors: ["#f0c7a8", "#f5d9b7"] },
    { art: "hm-art-ink", topic: "DRAW", title: "Colour studies in motion", colors: ["#f4c7d7", "#ddd3ff"] },
    { art: "hm-art-workshop", topic: "BUILD", title: "A better desk setup", colors: ["#d8e4c1", "#d9c8ab"] },
    { art: "hm-art-sky", topic: "EXPLORE", title: "Small ideas, big skies", colors: ["#a8d8e9", "#e8c9f1"] },
    { art: "hm-art-clay", topic: "SHAPE", title: "Handmade forms & textures", colors: ["#edb5a0", "#d8b39e"] },
    { art: "hm-art-paper", topic: "PLAN", title: "The first page of a new project", colors: ["#f1e6a7", "#f6cba8"] },
    { art: "hm-art-plants", topic: "LEARN", title: "A guide to useful little robots", colors: ["#b6d9c2", "#f0e2a8"] },
    { art: "hm-art-night", topic: "IMAGINE", title: "A map of made-up places", colors: ["#a7b8e9", "#d8b9e7"] },
  ];
  const mosaic = h("div", { class: "hm-mosaic", "aria-hidden": "true" }, ideas.map((idea) =>
    h("article", { class: `hm-inspire-card ${idea.art}`, style: { "--tile-a": idea.colors[0], "--tile-b": idea.colors[1] } },
      h("div", { class: "hm-art" }, h("span"), h("i"), h("b")),
      h("div", { class: "hm-inspire-caption" }, h("small", null, idea.topic), h("b", null, idea.title)))));
  const signup = h("div", { class: "hm-signup-card" },
    h("span", { class: "hm-signup-mark" }, logoMark()),
    h("span", { class: "eyebrow" }, "A home for ideas in progress"),
    h("h1", null, "Collect ideas. Build them together."),
    h("p", { class: "lead" }, "Gather references, sketch the next step and get thoughtful feedback from people who want to see your project grow."),
    h("button", { class: "btn lg primary", onclick: () => loginModal() }, "Start creating", icon("right")),
    h("div", { class: "hm-signup-foot" }, "Already making something?", h("button", { type: "button", onclick: () => loginModal() }, "Sign in")),
    h("div", { class: "hm-signin" }, ["discord", "roblox", "google", "github"].map((p) =>
      h("a", { class: `hm-prov brand-${p}`, href: `/auth/${p}?next=${encodeURIComponent("/")}`, "data-external": "1", title: `Continue with ${p[0].toUpperCase() + p.slice(1)}` },
        brandIcon(p, { size: 17, color: p === "google" ? undefined : "currentColor" }), p[0].toUpperCase() + p.slice(1)))));
  return h("section", { class: "hm-discover wrap" }, mosaic, signup);
}

const secHead = (t, p, action) => h("div", { class: "hm-head" }, h("div", null, h("h2", null, t), h("p", null, p)), action);
// ---------- every way to sign in ----------
function signinSection() {
  const P = [
    ["discord", "Discord", "Use your Discord account. Link it to run the CollabCanvas bot in your server."],
    ["roblox", "Roblox", "Sign in with Roblox and show your profile link on your page."],
    ["google", "Google", "One tap with the Google account you already use."],
    ["github", "GitHub", "Great for developers — your GitHub shows as a badge on your profile."],
  ];
  const on = state.config?.providers || {};
  return h("section", { class: "wrap hm-sec", id: "signin" }, secHead("Sign in your way", "Four ways in. Link any combination to one account later.", null),
    h("div", { class: "hm-prov-grid" }, P.map(([id, name, desc]) => h("a", { class: `hm-prov-card reveal brand-${id}`, href: `/auth/${id}?next=${encodeURIComponent("/")}`, "data-external": "1" },
      h("span", { class: "pc-ico" }, brandIcon(id, { size: 26, color: id === "google" ? undefined : "currentColor" })), h("h3", null, name), h("p", null, desc),
      h("span", { class: "pc-go" }, `Continue with ${name}`, icon("right"))))),
    h("p", { class: "muted small center", style: { marginTop: "14px" } }, "We only read your public name and avatar — never your messages, servers, friends or games."));
}

// ---------- Bring it to your Discord server ----------
function discordSection(guest) {
  const CMDS = [
    ["/explore", "Browse trending boards without leaving Discord", "Trending boards"],
    ["/follow", "Follow any board and get its updates", "Follow a board"],
    ["/comment", "Leave feedback on a board from a channel", "Give feedback"],
    ["/stuck", "Ask the community to help with your board", "Ask for help"],
    ["/setup", "Pick a channel to get a live feed of new boards", "Live feed"],
  ];
  let idx = 0;
  const tabs = h("div", { class: "dc-tabs", role: "tablist" });
  const screen = h("div", { class: "dc-screen" });
  const draw = () => {
    tabs.replaceChildren(...CMDS.map((c, i) => h("button", { role: "tab", class: i === idx ? "on" : "", "aria-selected": String(i === idx), onclick: () => { idx = i; draw(); } }, c[0])));
    const [cmd, desc, title] = CMDS[idx];
    screen.replaceChildren(
      h("div", { class: "dc-line" }, h("span", { class: "dc-av" }, icon("user")), h("div", null, h("b", null, "You"), h("span", { class: "dc-cmd" }, cmd, idx === 3 ? " question: pump keeps clogging" : idx === 2 ? " board: Self-watering planter" : ""))),
      h("div", { class: "dc-line" }, h("span", { class: "dc-av bot" }, icon("bot")), h("div", null, h("b", null, "CollabCanvas ", h("em", null, "APP")),
        h("div", { class: "dc-embed" }, h("b", null, title), h("p", null, desc), h("div", { class: "dc-bar" }, h("i"), h("i"), h("i")), h("small", null, "collabcanvas · tap to open the board")))));
  };
  draw();
  const feat = (ic, t, p) => h("li", null, h("span", null, icon(ic)), h("div", null, h("b", null, t), h("small", null, p)));
  return h("section", { class: "wrap hm-sec", id: "discord" }, h("div", { class: "dc-card reveal" },
    h("div", { class: "dc-copy" },
      h("span", { class: "eyebrow" }, brandIcon("discord", { size: 14, color: "currentColor" }), "Discord bot"),
      h("h2", null, "Bring it to your Discord server"),
      h("p", null, "Add the CollabCanvas bot and your whole server can browse boards, follow projects and leave feedback with slash commands — no tab-switching."),
      h("ul", { class: "dc-feats" }, feat("search", "Browse & follow", "Trending boards and follows, right in a channel."), feat("comment", "Feedback in one command", "Comments sync to the board — tagged “Discord”."), feat("sparkles", "Live feed", "Choose a channel and new boards appear automatically.")),
      h("div", { class: "hm-cta" },
        h("a", { class: "btn lg primary dc-add", href: LINKS.invite, target: "_blank", rel: "noopener", "data-external": "1" }, icon("plus"), "Add to Discord"),
        h("a", { class: "btn lg", href: LINKS.discord, target: "_blank", rel: "noopener", "data-external": "1" }, brandIcon("discord", { size: 18 }), "Join the support server")),
      h("p", { class: "muted small" }, guest ? "Sign in with Discord and link your account to post as yourself from the bot." : "Your account is linked automatically when you sign in with Discord.")),
    h("div", { class: "dc-demo" }, tabs, screen)));
}
