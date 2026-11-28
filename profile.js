import { h, icon, avatarP, toast, compact, timeAgo, brandIcon } from "./ui.js";
import { api, state } from "./api.js";
import { onLeave, setTitle, render } from "./router.js";
import { boardCard, masonry, boardModal, requireLogin, reportModal } from "./components.js";
import { BANNERS } from "./prefs.js";
import { notFoundView } from "./views.js";
import { blockUser } from "./chat-ui.js";

export const PRESENCE = {
  online: { label: "Online", color: "#3ba55d", hint: "Show everyone you're around" },
  idle: { label: "Idle", color: "#f0b232", hint: "Stepped away for a bit" },
  dnd: { label: "Do not disturb", color: "#ed4245", hint: "Heads down — no chit-chat" },
  invisible: { label: "Invisible", color: "#80848e", hint: "Appear offline to everyone" },
};
export const presenceLabel = (p) => ({ online: "Online", idle: "Idle", dnd: "Do not disturb", offline: "Offline" }[p] || "Offline");
export const bannerBg = (id) => BANNERS[id] || BANNERS.aurora;

const BADGE_ICON = { founder: "crown", staff: "shield", pro: "crown", roblox: "cube", discord: "bot", github: "code", google: "user", maker: "pen", helper: "comment", popular: "heart", veteran: "star" };
const BRAND_BADGES = new Set(["roblox", "discord", "github", "google"]);
export const badge = (b) => h("span", { class: `badge ${b.id}`, title: b.hint || "" }, BRAND_BADGES.has(b.id) ? brandIcon(b.id, { size: 14, color: b.id === "google" ? undefined : "currentColor" }) : BADGE_ICON[b.id] ? icon(BADGE_ICON[b.id]) : null, b.label);

/** Status picker + custom status text. Used on your own profile and in Settings. */
export function statusEditor(onSaved) {
  const me = state.me;
  let status = me.status || "online";
  const text = h("input", { class: "input", maxlength: "80", placeholder: "What are you up to? e.g. “Sketching a robot arm 🤖”", value: me.statusText || "" });
  const pick = h("div", { class: "status-pick" });
  const draw = () => pick.replaceChildren(...Object.entries(PRESENCE).map(([id, p]) =>
    h("button", { type: "button", class: id === status ? "on" : "", onclick: () => { status = id; draw(); } }, h("span", { class: "d", style: { background: p.color } }), h("span", null, p.label, h("small", { class: "muted", style: { display: "block", fontWeight: 450, fontSize: "11.5px" } }, p.hint)))));
  draw();
  const save = h("button", { class: "btn primary", onclick: async () => {
    save.disabled = true;
    try { const { user } = await api("/me", { method: "PATCH", body: { status, statusText: text.value } }); Object.assign(state.me, user); toast("Status updated"); onSaved?.(user); }
    catch (e) { toast(e.message, true); }
    save.disabled = false;
  } }, "Save status");
  const clear = h("button", { class: "btn ghost", onclick: () => { text.value = ""; status = "online"; draw(); save.click(); } }, "Clear");
  return h("div", null, pick, h("label", { class: "field", style: { marginTop: "14px" } }, h("span", null, "Custom status"), text), h("div", { style: { display: "flex", gap: "8px" } }, save, clear));
}

export async function profileView({ params: [handle] }) {
  let data;
  try { data = await api(`/users/${encodeURIComponent(handle)}`); } catch { return notFoundView(); }
  const { user: u, stats, badges, social = {} } = data;
  setTitle(`${u.name} (@${u.handle})`);
  const own = state.me?.id === u.id;
  if (u.privateAccount && !own) {
    const requested = !!u.hasRequested;
    const requestButton = h("button", { class:"btn primary", onclick:async(e)=>{
      if(!requireLogin("Sign in to request to follow this account.")) return;
      const btn = e.currentTarget, wasRequested = btn.dataset.requested === "1";
      try {
        if(wasRequested) await api(`/users/${encodeURIComponent(u.handle)}/follow`,{method:"DELETE"});
        else await api(`/users/${encodeURIComponent(u.handle)}/follow`,{method:"POST"});
        btn.dataset.requested = wasRequested ? "0" : "1";
        btn.textContent = wasRequested ? "Request to follow" : "Requested";
        toast(wasRequested ? "Follow request cancelled" : "Follow request sent");
      } catch(err) { toast(err.message,true); }
    } }, requested ? "Requested" : "Request to follow");
    requestButton.dataset.requested = requested ? "1" : "0";
    return h("div", { class:"view" }, h("div", { class:"wrap pf" },
      h("div", { class:"pf-banner", style:{background:bannerBg(u.banner)} }),
      h("div", { class:"pf-head" }, avatarP(u), h("div",{class:"pf-id"},h("h1",null,u.name),h("span",{class:"pf-sub"},"@"+u.handle))),
      h("div", { class:"pf-card private-profile-notice" }, icon("lock"), h("h2",null,"This account is private"), h("p",{class:"muted"},`Follow @${u.handle} to see their profile and boards. They need to approve your request.`), requestButton)));
  }
  const m = masonry(); data.boards.forEach((b, i) => { const c = boardCard(b, i); m.add(c.node, c.est); }); onLeave(() => m.destroy());

  const sub = h("div", { class: "pf-sub" }, h("span", null, "@" + u.handle), u.pronouns ? h("span", null, "· " + u.pronouns) : null,
    h("span", null, "· ", presenceLabel(u.presence)));
  const status = u.statusText ? h("div", { class: "pf-status" }, h("span", { class: `av` }, h("span", { class: `dot ${u.presence}`, style: { position: "static", width: "10px", height: "10px", border: 0, display: "inline-block", minWidth: 0, minHeight: 0 } })), h("span", null, u.statusText)) : null;

  const about = h("div", { class: "pf-card" }, h("h4", null, "About"),
    u.bio ? h("p", { style: { marginBottom: "14px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, u.bio) : h("p", { class: "muted small", style: { marginBottom: "14px" } }, own ? "Add a bio in Settings so people know what you make." : "No bio yet."),
    h("div", { class: "pf-list" },
      u.location ? h("div", null, icon("pin"), u.location) : null,
      h("div", null, icon("calendar"), `Joined ${new Date(u.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" })}`),
      u.roblox ? h("div", null, brandIcon("roblox", { size: 16, color: "currentColor" }), h("a", { href: u.roblox.url, target: "_blank", rel: "noopener noreferrer nofollow", "data-external": "1" }, u.roblox.name ? `Roblox · ${u.roblox.name}` : "Roblox profile")) : null,
      u.github?.url ? h("div", null, brandIcon("github", { size: 16, color: "currentColor" }), h("a", { href: u.github.url, target: "_blank", rel: "noopener noreferrer nofollow", "data-external": "1" }, `GitHub · ${u.github.name}`)) : null,
      u.discord ? h("div", null, brandIcon("discord", { size: 16 }), "Discord linked") : null));
  const followersNum = h("b", null, compact(social.followers ?? stats.followers));
  const fs = { following: !!social.isFollowing, requested: !!social.requested };
  let followBusy = false;
  const followBtn = h("button", { class: "btn primary" });
  const drawFollow = () => {
    followBtn.className = `btn${fs.following || fs.requested ? "" : " primary"}`;
    followBtn.disabled = followBusy;
    followBtn.replaceChildren(icon("user-plus"), fs.following ? "Following" : fs.requested ? "Requested" : "Follow");
  };
  followBtn.onclick = async () => {
    if (!requireLogin("Sign in to follow makers.") || followBusy) return;
    const undo = fs.following || fs.requested;
    followBusy = true; drawFollow();
    try {
      const r = await api(`/users/${encodeURIComponent(u.handle)}/follow`, { method: undo ? "DELETE" : "POST" });
      fs.following = !!r.following; fs.requested = !!r.requested;
      if (r.followers != null) followersNum.textContent = compact(r.followers);
      toast(fs.following ? `Following @${u.handle}` : fs.requested ? "Follow request sent" : `Unfollowed @${u.handle}`);
    } catch (err) { toast(err.message, true); }
    finally { followBusy = false; drawFollow(); }
  };
  drawFollow();
  const statsCard = h("div", { class: "pf-card" }, h("div", { class: "pf-stats" },
    h("div", null, h("b", null, stats.boards), h("span", null, "boards")), h("div", null, followersNum, h("span", null, "followers")), h("div", null, h("b", null, compact(social.following || 0)), h("span", null, "following")), h("div", null, h("b", null, compact(social.likes || 0)), h("span", null, "likes"))));
  const badgeCard = badges.length ? h("div", { class: "pf-card" }, h("h4", null, "Badges"), h("div", { class: "badges" }, badges.map(badge))) : null;
  const peopleCard = h("div",{class:"pf-card"},h("h4",null,"Community"),h("div",{class:"pf-list"},h("div",null,icon("users"),`${social.followers||0} followers`),h("div",null,icon("user-plus"),`${social.following||0} following`)),h("b",{class:"small"},"Followers"),h("div",{class:"pf-people"},...(social.followersList||[]).slice(0,8).map(p=>h("a",{href:`/u/${p.handle}`,class:"pf-person"},avatar(p,"sm"),h("span",null,p.name)))),(social.followersList||[]).length>8?h("span",{class:"muted small"},`and ${(social.followersList||[]).length-8} more`):null,h("b",{class:"small",style:{display:"block",marginTop:"12px"}},"Following"),h("div",{class:"pf-people"},...(social.followingList||[]).slice(0,8).map(p=>h("a",{href:`/u/${p.handle}`,class:"pf-person"},avatar(p,"sm"),h("span",null,p.name)))),(social.followingList||[]).length>8?h("span",{class:"muted small"},`and ${(social.followingList||[]).length-8} more`):null);

  let statusCard = null;
  if (own) {
    const host = h("div");
    statusCard = h("div", { class: "pf-card" }, h("h4", null, "Your status"), host);
    host.append(statusEditor(() => { /* refresh in place */ render(); }));
  }

  const actions = h("div", { class: "pf-actions" },
    u.supportUrl ? h("a", { class: "btn accent", href: u.supportUrl, target: "_blank", rel: "noopener noreferrer nofollow ugc", "data-external": "1" }, icon("heart"), "Support " + u.name.split(" ")[0]) : null,
    own ? h("a", { class: "btn", href: "/settings?tab=profile" }, icon("pen"), "Edit profile") : followBtn,
    h("button",{class:"btn",onclick:()=>{const url=`${location.origin}/u/${encodeURIComponent(u.handle)}`;const overlay=h("div",{class:"scrim"},h("div",{class:"modal",style:{textAlign:"center",maxWidth:"360px"}},h("h2",null,"Connect on CollabCanvas"),h("p",{class:"muted small"},`Scan to open @${u.handle}'s profile`),h("div",{class:"profile-qr"},h("img",{src:`/api/qr?v=2&text=${encodeURIComponent(url)}`,alt:`QR code for ${u.name}'s profile`,width:"240",height:"240"})),h("p",{class:"small muted"},url),h("div",{class:"actions"},h("button",{class:"btn",onclick:()=>{navigator.clipboard?.writeText(url);toast("Profile link copied");}},icon("copy"),"Copy link"),h("button",{class:"btn primary",onclick:()=>overlay.remove()},"Close"))));document.body.append(overlay);}},icon("qr-code"),"QR / Share"),
    !own && state.me && !u.staff ? h("button", { class: "btn", onclick: async (e) => { const on = !state.me.blocked?.some((b) => b.id === u.id); try { await blockUser(u, on); e.currentTarget.lastChild.textContent = on ? "Unblock" : "Block"; toast(on ? `Blocked @${u.handle}` : `Unblocked @${u.handle}`); } catch (err) { toast(err.message, true); } } }, icon("lock"), state.me.blocked?.some((b) => b.id === u.id) ? "Unblock" : "Block") : null,
    own ? h("button", { class: "btn primary", onclick: () => boardModal() }, icon("plus"), "New board") : null);

  return h("div", { class: "view" }, h("div", { class: "wrap pf" },
    h("div", { class: "pf-banner", style: { background: bannerBg(u.banner) } }),
    h("div", { class: "pf-head" }, avatarP(u), h("div", { class: "pf-id" }, h("h1", null, u.name, u.founder ? badge({ id: "founder", label: "Founder" }) : null, u.staff ? badge({ id: "staff", label: "Staff" }) : null, ), sub), actions),
    status,
    h("div", { class: "pf-grid" },
      h("div", null, statusCard, about, statsCard, peopleCard, badgeCard),
      h("div", null, h("h3", { style: { margin: "4px 0 16px", fontSize: "20px" } }, own ? "Your boards" : "Boards", h("span", { class: "muted", style: { fontWeight: 500, marginLeft: "8px" } }, data.boards.length)),
        ...(social.reposts?.length ? [h("h3",{style:{margin:"26px 0 14px",fontSize:"18px"}},"Reposted boards"),h("div",{class:"grid3"},...social.reposts.map((b,i)=>boardCard(b,i).node))] : []), data.boards.length ? m.el : h("div", { class: "empty", style: { width: "100%" } }, h("h3", null, own ? "Your first board is waiting" : "No public boards yet"), h("p", null, own ? "Start one — a rough sketch is plenty." : "Check back soon."), own ? h("button", { class: "btn primary", onclick: () => boardModal() }, "Start a board") : null)))));
}
