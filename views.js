import { h, icon, avatar, toast, timeAgo, compact, plural, clear, debounce, staticSvg, observeReveals, modal } from "./ui.js";
import { api, state, POPULAR } from "./api.js";
import { navigate, onLeave, setTitle } from "./router.js";
import { boardCard, masonry, requireLogin, allTagsModal, boardModal, loginModal, providerButtons, testModeNote } from "./components.js";
import { CREATORS } from "./legal.js";
import { DENSITIES, getDensity, setDensity, getSaved, saveSearch, removeSaved } from "./features.js";
import { moderationPanel } from "./moderation-ui.js";
import { adPreview } from "./ad-preview.js";

const view = (...kids) => h("div", { class: "view" }, ...kids);

// ---------- feed helper ----------
function feed({ fetchPage, empty, pageSize = 20 }) {
  const m = masonry(); const ctx = { list: [] };
  const root = h("div", null, m.el);
  const sentinel = h("div", { class: "sentinel" });
  root.append(sentinel);
  let offset = 0, loading = false, done = false, gen = 0;
  async function more() {
    if (loading || done) return;
    loading = true; const my = gen;
    sentinel.textContent = m.size ? "Loading…" : "";
    try {
      const boards = await fetchPage(offset, pageSize);
      if (my !== gen) return;
      boards.forEach((b, i) => { const c = boardCard(b, i, ctx); m.add(c.node, c.est); });
      offset += boards.length;
      if (boards.length < pageSize) done = true;
    } catch (e) { if (my === gen) { done = true; toast(e.message, true); } }
    finally { if (my === gen) { loading = false; sentinel.textContent = ""; if (!m.size) sentinel.replaceChildren(typeof empty === "function" ? empty() : empty); } }
  }
  const io = new IntersectionObserver((es) => es[0].isIntersecting && more(), { rootMargin: "600px" });
  io.observe(sentinel);
  onLeave(() => { io.disconnect(); m.destroy(); });
  return { el: root, reload() { gen++; ctx.list.length = 0; offset = 0; done = false; loading = false; m.reset(); sentinel.textContent = ""; more(); }, more };
}
const emptyBox = (title, text, cta) => h("div", { class: "empty", style: { width: "100%" } }, h("h3", null, title), h("p", null, text), cta);

// ---------- sign-in gate (guests only get the core pages) ----------
export function gateView(what = "This page") {
  setTitle("Sign in");
  return view(h("div", { class: "wrap" }, h("div", { class: "gate" },
    h("div", { class: "gate-ico" }, icon("lock")),
    h("h1", null, "Sign in to continue"),
    h("p", { class: "lead" }, `${what} is for CollabCanvas members. Sign in with an account you already use — it only takes a few seconds.`),
    providerButtons(location.pathname + location.search),
    testModeNote(),
    h("p", { class: "small muted gate-foot" }, "Home, Terms and Privacy are open to everyone."))));
}

// ---------- explore ----------
export async function exploreView({ query }) {
  setTitle("Explore");
  let tag = query.get("tag") || "", q = query.get("q") || "", sort = query.get("sort") || "trending";
  const search = h("input", { placeholder: "Search boards, ideas, tags…", value: q, "aria-label": "Search boards" });
  const f = feed({
    fetchPage: async (offset, limit) => (await api(`/boards?sort=${sort}&limit=${limit}&offset=${offset}${tag ? `&tag=${encodeURIComponent(tag)}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`)).boards,
    empty: () => emptyBox("Nothing here yet", tag || q ? "Try a different tag or search — or start a board on this topic yourself." : "Be the first to share a project.", h("button", { class: "btn primary", onclick: () => boardModal() }, "Start a board")),
  });
  const tagbar = h("div", { class: "tagbar" });
  const tagInfo = h("div");
  let tagDescs = {};
  import("./api.js").then((m) => m.loadTags()).then((t) => { tagDescs = t.descriptions || {}; sync(); }).catch(() => {});
  const seg = h("div", { class: "seg", role: "tablist" });
  const sizeSeg = h("div", { class: "seg", role: "group", "aria-label": "Card size" });
  const savedBar = h("div", { class: "saved-bar" });
  const drawSize = () => sizeSeg.replaceChildren(...DENSITIES.map(([k, l]) => h("button", { class: getDensity() === k ? "on" : "", title: `${l} cards`, onclick: () => { setDensity(k); drawSize(); } }, l)));
  drawSize();
  const drawSaved = () => { const list = getSaved(); savedBar.replaceChildren(...(list.length ? [h("span", { class: "hm-label" }, icon("bookmark"), "Saved"), ...list.map((x, i) => h("span", { class: "saved-chip" }, h("button", { onclick: () => { tag = x.tag; q = x.q; sort = x.sort; search.value = q; sync(); f.reload(); } }, [x.q && `“${x.q}”`, x.tag && `#${x.tag}`].filter(Boolean).join(" ")), h("button", { "aria-label": "Remove saved search", onclick: () => { removeSaved(i); drawSaved(); } }, icon("x"))))] : [])); };
  drawSaved();
  function sync() {
    const u = new URLSearchParams(); if (tag) u.set("tag", tag); if (q) u.set("q", q); if (sort !== "trending") u.set("sort", sort);
    history.replaceState({}, "", `/explore${u.size ? "?" + u : ""}`);
    clear(tagbar); clear(tagInfo);
    if (tag && tagDescs[tag]) tagInfo.append(h("div", { class: "tag-info" }, icon("hash"), h("div", null, h("b", null, tag), h("span", null, tagDescs[tag]))));
    const list = [...new Set([tag, ...POPULAR].filter(Boolean))];
    tagbar.append(h("button", { class: `chip${!tag ? " on" : ""}`, onclick: () => { tag = ""; sync(); f.reload(); } }, "All"),
      ...list.map((t) => h("button", { class: `chip${t === tag ? " on" : ""}`, onclick: () => { tag = t === tag ? "" : t; sync(); f.reload(); } }, t)),
      h("button", { class: "chip", onclick: () => allTagsModal(tag, (t) => { tag = t || ""; sync(); f.reload(); }) }, icon("sliders"), "\u00a0All tags"));
    clear(seg);
    for (const [k, l] of [["trending", "Trending"], ["new", "New"], ["top", "Most followed"], ["updated", "Recently active"]])
      seg.append(h("button", { class: sort === k ? "on" : "", onclick: () => { sort = k; sync(); f.reload(); } }, l));
  }
  search.addEventListener("input", debounce(() => { q = search.value.trim(); sync(); f.reload(); }, 350));
  sync(); f.more();
  return view(h("div", { class: "wrap" },
    h("div", { class: "page-head" }, h("h1", null, "Explore"), h("p", null, "Find a project worth nudging forward. Follow what you love, leave a useful thought.")),
    h("div", { class: "toolbar" }, h("label", { class: "search" }, icon("search"), search), h("button", { class: "btn sm", title: "Save this search in this browser", onclick: () => { if (saveSearch({ q, tag, sort })) drawSaved(); } }, icon("bookmark"), "Save search"), seg, h("span", { class: "toolbar-gap" }), sizeSeg),
    savedBar, tagbar, tagInfo, f.el));
}

// ---------- following ----------
export async function followingView() {
  setTitle("Following");
  if (!state.me) return view(h("div", { class: "wrap" }, h("div", { class: "page-head" }, h("h1", null, "Following"), h("p", null, "Sign in to follow boards and find them quickly.")), h("button", { class: "btn primary", onclick: () => requireLogin("Sign in to see the boards you follow.") }, "Sign in with Discord")));
  const f = feed({ fetchPage: async (o, l) => (await api(`/boards?sort=following&limit=${l}&offset=${o}`)).boards, empty: () => emptyBox("You're not following anything yet", "Tap the heart on any board to keep it here for later.", h("a", { class: "btn primary", href: "/explore" }, "Explore boards")) });
  f.more();
  return view(h("div", { class: "wrap" }, h("div", { class: "page-head" }, h("h1", null, "Following"), h("p", null, "Boards you follow, most recently updated first.")), f.el));
}

// ---------- profile ----------
const bytes = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

export async function faqView(){
  setTitle("FAQ");
  const items=[["What is CollabCanvas?","A place to share projects, sketch on an infinite canvas and get constructive feedback."],["Are my boards public?","You choose a board's visibility when creating or editing it. Private boards are free for everyone."],["How do I collaborate?","Share a public board link, invite collaborators from the board tools, or follow makers to keep up with their work."],["How do I follow someone?","Open their profile and select Follow. Their follower and following counts appear on their profile."],["Does it cost anything?","No. CollabCanvas is completely free."],["Where can I see outages?","Visit collab-canvas.instatus.com. We show status-page incidents when the provider is reachable."],["How do I report content?","Use the Report action on a profile, board, comment or message. Staff review reports in the moderation panel."]];
  const cards=items.map(([q,a])=>h("details",{class:"panel faq-item"},h("summary",null,q),h("p",{class:"muted",style:{marginTop:"10px"}},a)));
  cards.push(h("div",{class:"panel"},h("h3",null,"Still stuck?"),h("p",{class:"muted"},"Ask the community or visit our support server."),h("a",{class:"btn",href:"https://collab-canvas.instatus.com",target:"_blank",rel:"noopener"},"Service status",icon("external-link"))));
  return view(h("div",{class:"wrap narrow"},h("div",{class:"page-head"},h("h1",null,"Frequently asked questions"),h("p",null,"Quick answers about making, sharing and collaborating on CollabCanvas.")),...cards));
}

// Admin lives in its own lazily loaded module so it never weighs down the main bundle.
export const adminView = async (ctx) => (await import("./admin.js")).adminView(ctx);

export function notFoundView() {
  setTitle("Not found");
  return view(h("div", { class: "wrap err-page" }, h("h1", null, "404"), h("p", null, "We couldn't find that page — it may be private or have been removed."), h("a", { class: "btn primary", href: "/explore" }, "Explore boards")));
}

// ---------- idea randomiser ----------
export async function ideasView() {
  setTitle("Idea randomiser");
  const categories = [["art","Art & design"],["games","Games"],["writing","Writing"],["coding","Coding"],["diy","DIY & making"],["music","Music"],["business","Business"],["science","Science"]];
  const selected = new Set(categories.map(([k])=>k));
  const chips = h("div",{class:"tagbar"},...categories.map(([k,label])=>h("button",{class:"chip on",onclick:(e)=>{if(selected.has(k)){selected.delete(k);e.currentTarget.classList.remove("on");}else{selected.add(k);e.currentTarget.classList.add("on");}}},label)));
  const results=h("div",{class:"grid3"});
  async function roll(){ if(!selected.size){toast("Choose at least one category.",true);return;} results.replaceChildren(h("p",{class:"muted"},"Finding ideas…")); try{const d=await api(`/ideas?categories=${[...selected].join(",")}`);results.replaceChildren(...d.ideas.map((x,i)=>h("article",{class:"feature"},h("div",{class:"ico"},icon("sparkles")),h("span",{class:"eyebrow"},x.category),h("h3",null,x.idea),h("button",{class:"btn sm",onclick:()=>{navigator.clipboard?.writeText(x.idea);toast("Idea copied");}},icon("copy"),"Copy"))));}catch(e){toast(e.message,true);} }
  const root=view(h("div",{class:"wrap"},h("div",{class:"page-head"},h("h1",null,"Find your next idea."),h("p",null,"Pick the topics you’re into, then let the randomiser give you a spark.")),h("div",{class:"panel"},h("h3",null,"Your interests"),chips,h("button",{class:"btn primary lg",onclick:roll},icon("shuffle"),"Surprise me")),h("section",{class:"section"},results),h("p",{class:"muted small"},"Want to build an idea with others? Create a board or open a private channel in Community chat.")));
  await roll(); return root;
}

// ---------- searchable directory ----------
export async function directoryView({query}) {
  setTitle("Directory"); const search=h("input",{class:"input",placeholder:"Search people, boards, topics…",value:query.get("q")||""}); const results=h("div",{class:"section"});
  async function run(){
    try {
      const d=await api(`/directory?q=${encodeURIComponent(search.value)}`);
      const people=d.users.length ? h("div",{class:"grid3"},...d.users.map(u=>h("a",{class:"feature",href:`/u/${u.handle}`},avatar(u),h("h3",null,u.name),h("p",{class:"muted"},"@"+u.handle),h("p",null,u.bio||"CollabCanvas member")))) : emptyBox("No people found","Try another search.");
      const boards=d.boards.length ? masonryFrom(d.boards) : emptyBox("No boards found","Try another search.");
      results.replaceChildren(h("h2",null,"People"),people,h("h2",{style:{marginTop:"28px"}},"Boards"),boards);
    } catch(e){toast(e.message,true);}
  }
  const root=view(h("div",{class:"wrap"},h("div",{class:"page-head"},h("h1",null,"Directory"),h("p",null,"Search the community, discover makers and find projects to explore.")),h("div",{class:"search-row"},search,h("button",{class:"btn primary",onclick:run},icon("search"),"Search")),results));
  search.addEventListener("keydown",e=>{if(e.key==="Enter")run();}); await run(); return root;
}
function masonryFrom(boards){const box=h("div",{class:"grid3"}); for(const b of boards){const c=boardCard(b);box.append(c.node);}return box;}

// ---------- private staff panel ----------
// Shown when the server refuses a panel (not in the server, missing role, Discord sign-in expired...). The server decides; this only explains.
function noAccessView(err, what, next) {
  const code = err?.code, again = code === "reauth" || code === "no_discord";
  setTitle("No access");
  return view(h("div", { class: "wrap" }, h("div", { class: "gate" }, h("div", { class: "gate-ico" }, icon("lock")),
    h("h1", null, err?.status === 401 ? "Please sign in" : `No access to ${what}`),
    h("p", null, err?.status === 403 || err?.status === 401 || err?.status === 503 ? err.message : "This page isn't available."),
    again || err?.status === 401 ? h("a", { class: "btn primary", href: `/auth/discord?next=${next}` }, "Sign in with Discord again") : h("a", { class: "btn", href: "/" }, "Back home"))));
}
const reportsPanel = (reports) => h("div", { class: "panel" }, h("h3", null, "Open reports"), reports.length ? reports.map((r) => h("div", { class: "admin-row" }, h("div", { class: "t" }, h("b", null, `${r.target_type} ${r.target_id}`), h("span", null, `${r.reason} · @${r.reporter || "unknown"}`)), h("button", { class: "btn sm", onclick: async (e) => { try { await api(`/staff/reports/${r.id}/resolve`, { method: "POST" }); toast("Report resolved"); e.target.closest(".admin-row").remove(); } catch (err) { toast(err.message, true); } } }, "Resolve"))) : h("p", { class: "muted" }, "No open reports."));
// Staff panel: applications + reports (Discord Staff role).
export async function staffView() {
  setTitle("Staff panel"); document.body.classList.add("admin-page");
  let d; try { d = await api("/staff/overview"); } catch (e) { return noAccessView(e, "the Staff panel", "/staff"); }
  const rows = d.applications.map((a) => h("button", { class: "admin-row", onclick: async () => { try { const x = await api(`/staff/applications/${a.id}`); const pop = h("div", { class: "scrim" }, h("div", { class: "modal" }, h("h2", null, `Application #${a.id}`), h("p", null, `${x.application.name} (@${x.application.handle}) · Discord ID ${x.application.discord_id} · ${x.application.status}`), ...x.application.answers.map((v, i) => h("div", { class: "qa" }, h("b", null, `${i + 1}. ${v.q}`), h("p", null, v.a || "(no answer)"))), h("button", { class: "btn", onclick: () => pop.remove() }, "Close"))); document.body.append(pop); } catch (err) { toast(err.message, true); } } }, `#${a.id} · ${a.name} (@${a.handle}) · ${a.status}`));
  return view(h("div", { class: "wrap staff-wrap" }, h("div", { class: "page-head" }, h("h1", null, "Staff panel"), h("p", null, "Review applications and open reports.")), reportsPanel(d.reports), h("div", { class: "panel" }, h("h3", null, "Applications"), rows.length ? rows : emptyBox("No applications yet", "Submitted applications will appear here."))));
}
// Moderator panel: user actions, audit log and reports (Discord Moderator role).
export async function moderatorView() {
  setTitle("Moderator panel"); document.body.classList.add("admin-page");
  let d; try { d = await api("/moderator/overview"); } catch (e) { return noAccessView(e, "the Moderator panel", "/moderator"); }
  return view(h("div", { class: "wrap staff-wrap" }, h("div", { class: "page-head" }, h("h1", null, "Moderator panel"), h("p", null, "Record moderation actions, review reports and check the audit log.")), moderationPanel({ admin: !!(state.me?.isAdmin || state.me?.is_admin) }), reportsPanel(d.reports)));
}

// ---------- Discord application (deliberately unlisted) ----------
export async function applicationView(){setTitle("Community application");if(!state.me?.discord)return view(h("div",{class:"narrow"},h("h1",null,"Discord verification required"),h("p",null,"Connect your Discord account using OAuth before applying."),h("a",{class:"btn primary lg",href:"/auth/discord?link=1&next=%2Fapplication","data-external":"1"},"Verify with Discord",icon("ext"))));
 const questions=["What should we call you?","What is your Discord username?","What timezone are you in?","How old are you? (You may skip this if preferred.)","What interests you about CollabCanvas?","How did you find us?","What skills or experience would you bring?","What are your strongest areas?","What do you enjoy building or creating?","Have you moderated or helped run a community before?","Describe your approach to resolving disagreements.","How would you handle a report about harassment?","What would you do if a friend broke a community rule?","How much time could you realistically contribute each week?","When are you usually available?","How would you welcome a new member?","What is one improvement you would suggest for CollabCanvas?","How do you handle confidential information?","What does fair moderation mean to you?","Is there anything that could affect your availability?","Why should we choose you?","Anything else you would like us to know?"];
 const fields=questions.map((q,i)=>h("label",{class:"field"},h("span",null,`${i+1}. ${q}`),h("textarea",{class:"input",rows:2,placeholder:"Your answer…"})));
 const consent=h("label",{class:"field",style:{display:"flex",gap:"10px",alignItems:"flex-start",margin:"18px 0"}},h("input",{type:"checkbox",style:{marginTop:"4px"}}),h("span",null,"I have read and agree to the ",h("a",{href:"/terms",target:"_blank",rel:"noopener"},"Terms of Service")," and ",h("a",{href:"/privacy",target:"_blank",rel:"noopener"},"Privacy Policy"),"."));
 return view(h("div",{class:"narrow"},h("div",{class:"page-head"},h("h1",null,"Community application"),h("p",null,"This page is intentionally unlisted. Your Discord account is verified through sign-in. Please answer all questions thoughtfully.")),h("div",{class:"panel"},...fields,consent,h("button",{class:"btn primary lg",onclick:async(e)=>{const answers=fields.map((f,i)=>({q:questions[i],a:f.querySelector("textarea").value.trim()}));if(answers.some(x=>!x.a)){toast("Please answer every question before submitting.",true);return;}if(!consent.querySelector("input").checked){toast("Please read and accept the Terms of Service and Privacy Policy.",true);return;}e.currentTarget.disabled=true;try{await api("/applications",{method:"POST",body:{answers,termsAccepted:true}});toast("Application submitted. Thank you!");fields.forEach(f=>f.querySelector("textarea").value="");consent.querySelector("input").checked=false;}catch(err){toast(err.message,true);}finally{e.currentTarget.disabled=false;}}},"Submit application"))));
}

export async function creatorsView(){
  setTitle("Meet the creators");
  const [found, home] = await Promise.all([api("/creators").catch(()=>({creators:[]})), api("/home").catch(()=>({feedback:[]}))]);
  const fallback=(id)=>`https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id)>>22n)%6n)}.png`;
  const people=[
    {id:"1483139237825085675",handle:"cmdz_astryx",role:"Founder & developer",bio:"Builds the whiteboard, the feed and the Discord bot. Started CollabCanvas so stuck projects always have somewhere to go.",works:["Whiteboard editor","Boards feed","Discord bot","Billing"]},
    {id:"1240338913424576677",handle:"the.ultimate_warrior",role:"Co-founder & developer",bio:"Shapes the community, moderation and how people give each other feedback. Keeps the place friendly.",works:["Community & chat","Moderation","Feedback flow","Testing"]},
    {id:"1492971323536707799",handle:"urgentgamer_",role:"Community manager · Tester",bio:"Supports the CollabCanvas community and contributes to development through testing and product feedback.",works:["Community management","Development testing","Product feedback"]},
  ];
  const fb=home.feedback||[];
  return view(h("div",{class:"wrap"},
     h("div",{class:"page-head center"},h("span",{class:"eyebrow"},h("i"),"The team"),h("h1",null,"Meet the creators"),h("p",{style:{margin:"10px auto 0"}},"The makers and community team building CollabCanvas in the open.")),
    h("div",{class:"cr-grid"},...people.map(p=>h("article",{class:"cr-card"},
      h("div",{class:"cr-top"},(()=>{const img=h("img",{src:found.creators?.find(c=>String(c.id)===String(p.id))?.avatar||fallback(p.id),alt:`${p.handle} Discord avatar`,width:"96",height:"96",referrerpolicy:"no-referrer",loading:"eager"});let failed=false;img.addEventListener("error",()=>{if(!failed){failed=true;img.src=fallback(p.id);}else img.src="/favicon.svg";});return img;})(),h("div",null,h("h2",null,p.handle),h("span",{class:"pill accent"},p.role))),
      h("p",{class:"cr-bio"},p.bio),
      h("div",{class:"cr-works"},h("b",null,"Works on"),h("div",null,p.works.map(w=>h("span",{class:"pill"},w)))),
      h("a",{class:"btn",href:`https://discord.com/users/${p.id}`,target:"_blank",rel:"noopener","data-external":"1"},icon("discord"),"View Discord profile",icon("ext"))))),
    h("section",{class:"cr-say"},h("h2",null,"What people say"),
      fb.length?h("div",{class:"hm-say"},fb.map(f=>h("a",{class:"hm-quote",href:`/b/${f.boardId}`},h("p",null,f.body),h("div",{class:"by"},avatar({avatar:f.avatar}),h("div",null,h("b",null,f.name),h("span",null,`on “${f.boardTitle}” · ${timeAgo(f.at)}`)))))):h("p",{class:"muted"},"Community feedback from public boards will appear here."))
  ));
}

// ---------- blocked users ----------
export function blockedModal() {
  modal((box, close) => {
    const list = h("div", { style: { display: "flex", flexDirection: "column", gap: "6px", maxHeight: "50vh", overflowY: "auto", marginTop: "10px" } });
    const draw = () => list.replaceChildren(...((state.me.blocked || []).length ? state.me.blocked.map((u) => h("div", { class: "tester-row" }, avatar(u), h("div", { class: "t" }, h("b", null, u.name), h("span", null, "@" + u.handle)),
      h("button", { class: "btn sm", onclick: async () => { try { await api(`/blocks/${encodeURIComponent(u.handle)}`, { method: "DELETE" }); state.me.blocked = state.me.blocked.filter((b) => b.id !== u.id); draw(); toast("Unblocked"); } catch (e) { toast(e.message, true); } } }, "Unblock"))) : [h("p", { class: "muted" }, "You haven't blocked anyone.")]));
    draw();
    box.append(h("h2", null, "Blocked users"), h("p", { class: "sub" }, "You won't see their chat messages or board comments, and they can't @mention you. They aren't told."), list, h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: () => close() }, "Done")));
  });
}

// ---------- store: advertise your server + donations ----------
const gbp = (p) => `£${(p / 100).toFixed(2)}`;
export async function storeView({ query }) {
  setTitle("Store");
  // Coming back from Stripe: ask the server to confirm the payment right now (it checks with Stripe directly),
  // so the ad is live / the donation is recorded on arrival instead of waiting for the webhook.
  const paid = query.get("paid"), sessionId = query.get("session_id");
  if ((paid === "ad" || paid === "donation") && sessionId && state.me) {
    history.replaceState(history.state, "", "/store");
    try {
      const r = await api("/store/confirm", { method: "POST", body: { sessionId } });
      if (r.status === "problem") toast("We received your payment but couldn't publish the ad. Please contact us in our Discord with your receipt and we'll sort it out.", true);
      else if (r.status === "unpaid") toast("Your payment is still processing. Your ad goes live as soon as Stripe confirms it.");
      else toast(r.kind === "donation" ? "Thank you so much for supporting CollabCanvas! 💖" : "Payment confirmed — your ad is live! 🎉");
    } catch { toast(paid === "ad" ? "Thanks! Your ad goes live as soon as Stripe confirms the payment — refresh in a moment." : "Thank you so much for supporting CollabCanvas! 💖"); }
  } else if (paid === "ad") toast("Thanks! Your ad goes live as soon as Stripe confirms the payment — refresh in a moment.");
  else if (paid === "donation") toast("Thank you so much for supporting CollabCanvas! 💖");
  else if (query.get("cancelled")) toast("Checkout cancelled. You haven't been charged.");
  const [cfg, live] = await Promise.all([api("/store/config").catch(() => ({ payments: false, prices: { 7: 300, 30: 1000 }, double: 200 })), api(`/ads?all=1&t=${Date.now()}`).catch(() => ({ ads: [] }))]);
  const field = (label, control, hint) => h("label", { class: "field" }, h("span", null, label), control, hint ? h("small", { class: "muted" }, hint) : null);
  const title = h("input", { class: "input", maxlength: "60", placeholder: "Ad title", required: true });
  const desc = h("textarea", { class: "input", rows: 5, maxlength: "2000", placeholder: "Tell people what your community is about" });
  const count = h("small", { class: "muted" }, "0 / 2000");
  const banner = h("input", { class: "input", placeholder: "https://cdn.discordapp.com/… (optional)" });
  const invite = h("input", { class: "input", placeholder: "https://discord.gg/yourcode", required: true });
  const days = h("select", { class: "input" }, ...Object.entries(cfg.prices).map(([d, p]) => h("option", { value: d }, `${d} days — ${gbp(p)}`)));
  const dbl = h("input", { type: "checkbox" });
  const code = h("input", { class: "input", placeholder: "Advertising code" });
  const total = h("b", null), codeNote = h("small", { class: "muted" });
  const preview = adPreview({ handle: state.me?.handle || "you" });
  let percent = 0;
  const sum = () => { const g = cfg.prices[days.value] + (dbl.checked ? cfg.double : 0); return Math.round(g * (100 - percent) / 100); };
  const pay = h("button", { class: "btn primary lg", type: "submit" });
  const redraw = () => {
    total.textContent = gbp(sum());
    pay.textContent = sum() === 0 ? "Publish for free" : `Pay ${gbp(sum())} with Stripe & publish`;
    count.textContent = `${desc.value.length} / 2000`;
    preview.update({ title: title.value, description: desc.value, bannerUrl: banner.value, inviteUrl: invite.value, double: dbl.checked, days: days.value, name: state.me?.name });
  };
  const checkCode = debounce(async () => {
    const c = code.value.trim();
    try { percent = c ? (await api(`/store/code?code=${encodeURIComponent(c)}`)).percent : 0; } catch { percent = 0; }
    codeNote.textContent = c ? (percent ? `Code applied: ${percent}% off` : "That code isn't valid.") : "";
    redraw();
  }, 350);
  [title, desc, banner, invite, days, dbl].forEach((el) => el.addEventListener("input", redraw)); days.addEventListener("change", redraw); dbl.addEventListener("change", redraw);
  code.addEventListener("input", checkCode);
  const form = h("form", { class: "store-form", onsubmit: async (e) => {
    e.preventDefault();
    if (!requireLogin("Sign in to advertise your server.")) return;
    pay.disabled = true;
    try {
      const r = await api("/ads", { method: "POST", body: { title: title.value, description: desc.value, bannerUrl: banner.value, inviteUrl: invite.value, days: Number(days.value), double: dbl.checked, code: code.value } });
      if (r.url) { location.href = r.url; return; }
      toast("Your ad is live!"); navigate("/store?paid=free");
    } catch (err) { toast(err.message, true); pay.disabled = false; }
  } },
    field("Ad title", title),
    field("Description", desc, null), count,
    field("Banner image link (optional)", banner, "Direct image link (.png, .jpg, .gif, .webp) from Discord, Imgur or image2url. A wide 3:1 image (for example 1500x500) looks best. Banners must be safe for all ages."),
    field("Discord invite link", invite),
    field("Length", days),
    h("label", { class: "check" }, dbl, h("span", null, `Double ad (+${gbp(cfg.double)}): also post this exact ad, your invite link and your name in the CollabCanvas Discord ad channel. It is removed when your ad ends.`)),
    field("Advertising code (optional)", code), codeNote,
    h("div", { class: "store-total" }, "Total: ", total),
    preview.el,
    pay,
    h("p", { class: "small muted" }, "Ads with swear words, slurs, adult content, mentions or links outside the invite field are rejected before payment. Banner images are checked too. Moderators permanently delete any ad or banner that breaks the rules."));
  redraw();

  const amount = h("input", { class: "input", type: "number", min: "1", max: "500", step: "1", value: "5", style: { maxWidth: "120px" } });
  const donate = h("button", { class: "btn accent", type: "submit" }, icon("heart"), "Donate with Stripe");
  const donateForm = h("form", { class: "store-donate", onsubmit: async (e) => {
    e.preventDefault();
    if (!requireLogin("Sign in to donate.")) return;
    donate.disabled = true;
    try { location.href = (await api("/donate", { method: "POST", body: { amount: Number(amount.value) } })).url; }
    catch (err) { toast(err.message, true); donate.disabled = false; }
  } }, h("span", null, "£"), amount, ...[3, 5, 10, 25].map((n) => h("button", { type: "button", class: "btn sm", onclick: () => { amount.value = n; } }, `£${n}`)), donate);

  const adCard = (a) => h("article", { class: "store-ad" },
    a.bannerUrl ? h("img", { src: a.bannerUrl, alt: "", loading: "lazy" }) : null,
    h("b", null, a.title), h("p", null, a.description.slice(0, 280)),
    h("div", { class: "row" }, h("a", { class: "btn sm primary", href: a.inviteUrl, target: "_blank", rel: "noopener noreferrer nofollow" }, "Join server"), h("small", { class: "muted" }, `by @${a.handle} · ends ${timeAgo(a.endsAt)}`.replace("ago", "").trim()),
      state.me?.isAdmin ? h("button", { class: "btn sm danger", type: "button", onclick: async (ev) => { if (!confirm("Permanently delete this ad and its banner?")) return; try { await api(`/admin/ads/${a.id}`, { method: "DELETE" }); ev.target.closest(".store-ad").remove(); } catch (err) { toast(err.message, true); } } }, "Delete") : null));

  return view(h("div", { class: "wrap narrow store" },
    h("h1", null, "Advertise your server"),
    h("p", { class: "lead" }, "Put your Discord server in front of everyone who uses CollabCanvas."),
    h("div", { class: "store-card" },
      h("b", { class: "store-from" }, `From ${gbp(Math.min(...Object.values(cfg.prices)))}`), h("small", { class: "muted" }, "One-time payment per ad · no subscription"),
      h("ul", { class: "store-list" }, ...[
        "Your ad, a long description and an optional banner image shown with your Discord invite in the sidebar and below",
        "Goes live as soon as Stripe confirms your payment",
        "Checked automatically for inappropriate language; moderators permanently delete offensive ads or banners",
        `Optional Double ad (+${gbp(cfg.double)}): the same ad, your invite link and your name are also posted in the CollabCanvas Discord ad channel`,
        "Runs for the length you choose, then the ad and all of its data are deleted automatically",
        "Have an advertising code? Enter it in the form",
      ].map((t) => h("li", null, icon("check"), t)))),
    cfg.payments ? null : h("p", { class: "small muted" }, "Payments are not configured on this server yet."),
    form,
    h("section", { class: "store-card store-donate-card", style: { marginTop: "40px" } },
      h("h2", null, icon("heart"), "Support CollabCanvas"),
      h("p", { class: "muted" }, "Enjoying CollabCanvas? A one-off donation helps keep it running. No subscription, no strings."),
      donateForm),
    h("h2", { style: { marginTop: "40px" } }, "Live ads"),
    live.ads.length ? h("div", { class: "store-ads" }, ...live.ads.map(adCard)) : h("p", { class: "muted" }, "No ads are running right now. Yours could be the first."),
    h("p", { class: "small muted", style: { marginTop: "30px" } }, "See our ", h("a", { href: "/terms" }, "Terms"), " and ", h("a", { href: "/privacy" }, "Privacy Policy"), ".")));
}
