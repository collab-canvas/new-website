import express, { Router } from "express";
import QRCode from "qrcode";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { db, now, newId, FOUNDER_IDS } from "./db.js";
import dns from "node:dns/promises";
import net from "node:net";
import https from "node:https";
import { config } from "./config.js";
import { requireUser, requireAdmin, publicUser, isStaffUser, resetStaffCache, limitsFor, providerStatus, LINK_COLUMNS, STATUSES, BANNERS, testModeOn, testModeIsOverridden, setTestMode } from "./auth.js";
import { cleanField } from "./filter.js";
import { chatApi } from "./chat.js";
import { TAG_GROUPS, ALL_TAGS, TAG_DESCRIPTIONS } from "./tags.js";
import * as B from "./boards.js";
import { sanitizeCanvas, canvasMeta, imageExt } from "./sanitize.js";
import { previewSvg } from "./render.js";
import { saveImage, deleteUploadsFor, storageUsed } from "./uploads.js";
import { assertCleanText, assertCleanCanvas, assertBoardPublishable, imageScanningOn, assertImageSafe } from "./moderation.js";
import { sendToChannel, val, webhookStatus } from "./webhooks.js";
import { registerStoreApi, storeStatus } from "./payments.js";
import { notify, notifyAdmins, noteReport, inboxApi, unreadCount, snippet } from "./notify.js";
import { moderationWebhookStatus, recordModerationAction } from "./moderation-audit.js";
import { requireStaffEntry, requireStaffRole, requireModeratorEntry, requireModeratorRole, requireStaffOrModerator, accessList, rbacSummary, knownRoles } from "./discord-rbac.js";

export const api = Router();
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (e) {
    if (e.expose || e.name === "Error") return res.status(e.status >= 400 && e.status < 500 ? e.status : 400).json({ error: e.message, code: e.code });
    console.error(e); res.status(500).json({ error: "Something went wrong." });
  }
};
const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
const notFound = (res) => res.status(404).json({ error: "Not found." });

// Guests only get the core pages. Everything else in the API needs a signed-in session.
const PUBLIC_API = new Set(["/me", "/stats", "/tags", "/ads", "/status/summary", "/qr"]);
api.use((req, res, next) => (req.user || (req.method === "GET" && (PUBLIC_API.has(req.path) || req.path === "/creators")) ? next() : res.status(401).json({ error: "Sign in to continue." })));

api.use("/inbox", inboxApi);

api.get("/me", (req, res) => {
  if (!req.user) return res.json({ user: null, config: { providers: providerStatus(), discord: !!config.discord.clientId, devLogin: config.devLogin && !config.prod, testMode: testModeOn() } });
  res.json({ user: { ...publicUser(req.user, { self: true }), storageUsed: storageUsed(req.user.id), inboxUnread: unreadCount(req.user.id), boardCount: db.prepare("SELECT COUNT(*) c FROM boards WHERE owner_id = ?").get(req.user.id).c }, config: { providers: providerStatus(), discord: true, testMode: testModeOn() } });
});

api.post("/me/onboarding/complete", requireUser, wrap((req, res) => {
  db.prepare("UPDATE users SET onboarding_complete = 1 WHERE id = ?").run(req.user.id);
  res.json({ ok: true });
}));

const MODES = ["system", "light", "dark", "midnight", "sepia"];
const ACCENTS = ["brand", "emerald", "violet", "ocean", "sunset", "rose", "amber", "graphite", "teal"];
export function sanitizePrefs(p = {}) {
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  const accent = typeof p.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(p.accent) ? p.accent.toLowerCase() : pick(p.accent, ACCENTS, "brand");
  const c = p.chat && typeof p.chat === "object" ? p.chat : {};
  return {
    v: 2, zoom: p.zoom === true, mode: pick(p.mode, MODES, "system"), accent,
    density: pick(p.density, ["comfortable", "compact"], "comfortable"),
    font: pick(p.font, ["small", "default", "large"], "default"),
    radius: pick(p.radius, ["sharp", "default", "round"], "default"),
    motion: pick(p.motion, ["system", "reduce", "full"], "system"),
    chat: { time: pick(c.time, ["auto", "12", "24"], "auto"), avatars: c.avatars !== false, compact: !!c.compact, hideMembers: !!c.hideMembers },
  };
}

api.patch("/me", requireUser, wrap((req, res) => {
  const b = req.body || {}, u = req.user;
  const set = {};
  if (b.bio !== undefined) set.bio = cleanField(b.bio, "bio", { max: 280 });
  if (b.privateAccount !== undefined) set.private_account = b.privateAccount === true ? 1 : b.privateAccount === false ? 0 : (() => { throw new Error("Invalid privacy setting."); })();
  if (b.pronouns !== undefined) set.pronouns = cleanField(b.pronouns, "pronouns", { max: 24, strict: true });
  if (b.location !== undefined) set.location = cleanField(b.location, "location", { max: 40, strict: true });
  if (b.statusText !== undefined) set.status_text = cleanField(b.statusText, "status", { max: 80, strict: true });
  if (b.status !== undefined) { if (!STATUSES.includes(b.status)) throw new Error("Unknown status."); set.status = b.status; }
  if (b.banner !== undefined) { if (!BANNERS.includes(b.banner)) throw new Error("Unknown banner."); set.banner = b.banner; }
  if (b.displayName !== undefined) {
    const n = String(b.displayName).trim();
    if (!n) set.name_locked = 0;
    else {
      if (n.length < 2 || n.length > 32) throw new Error("Display names are 2–32 characters.");
      set.display_name = cleanField(n, "display name", { max: 32, strict: true });
      set.name_locked = 1;
    }
  }
  if (b.supportUrl !== undefined) {
    let support = String(b.supportUrl).trim();
    if (support) {
      let x; try { x = new URL(support); } catch { throw new Error("Support link must be a full https:// URL."); }
      if (x.protocol !== "https:") throw new Error("Support link must start with https://");
      support = x.toString().slice(0, 300);
    }
    set.support_url = support;
  }
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => set[k]), u.id);
  res.json({ user: publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(u.id), { self: true }) });
}));

api.put("/me/prefs", requireUser, wrap((req, res) => {
  const prefs = sanitizePrefs(req.body);
  db.prepare("UPDATE users SET prefs = ? WHERE id = ?").run(JSON.stringify(prefs), req.user.id);
  res.json({ prefs });
}));

api.delete("/me/link/:provider", requireUser, wrap((req, res) => {
  const col = LINK_COLUMNS[req.params.provider];
  if (!col) return notFound(res);
  const others = Object.values(LINK_COLUMNS).filter((c) => c !== col && req.user[c]);
  if (!others.length) throw new Error("This is your only sign-in method — link another account first, or delete your account instead.");
  const extra = { roblox_id: ", roblox_name = NULL", github_id: ", github_name = NULL" }[col] || "";
  db.prepare(`UPDATE users SET ${col} = NULL${extra} WHERE id = ?`).run(req.user.id);
  res.json({ ok: true });
}));

api.delete("/me", requireUser, wrap((req, res) => {
  deleteUploadsFor("user_id = ?", req.user.id);
  db.prepare("DELETE FROM users WHERE id = ?").run(req.user.id);
  res.clearCookie("cc_session");
  res.json({ ok: true });
}));

api.use("/chat", chatApi);
const defaultAvatar = (id) => `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`;
const TESTER_IDS = ["1492971323536707799"];
let creatorCache = { at: 0, data: null };
const displayName = (u) => { const n = String(u?.global_name || u?.username || "").trim(); return n && n.length <= 40 ? n : undefined; };
async function founderAvatar(id) {
  const row = db.prepare("SELECT avatar FROM users WHERE discord_id = ?").get(id);
  const saved = row?.avatar && /^https:\/\/cdn\.discordapp\.com\/(?:avatars|embed\/avatars)\//.test(row.avatar) ? row.avatar : null;
  // Resolve the public profile through an online lookup service. This is separate
  // from the CollabCanvas Social Discord bot and requires no bot token in this app.
  try {
    const r = await fetch(`https://discord-lookup.lookupbotdc.workers.dev/search/${encodeURIComponent(id)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) {
      const data = await r.json();
      const user = data?.user || data;
      let fresh = typeof data?.avatar_url === "string" ? data.avatar_url : "";
      if (!fresh && typeof user?.avatar === "string" && user.avatar) {
        const ext = user.avatar.startsWith("a_") ? "gif" : "png";
        fresh = `https://cdn.discordapp.com/avatars/${id}/${user.avatar}.${ext}?size=256`;
      }
      if (fresh && /^https:\/\/cdn\.discordapp\.com\/avatars\//.test(fresh)) {
        if (row) db.prepare("UPDATE users SET avatar = ? WHERE discord_id = ?").run(fresh, id);
        return { id, avatar: fresh, name: displayName(user) };
      }
      if (user && Object.prototype.hasOwnProperty.call(user, "avatar") && !user.avatar) {
        return { id, avatar: defaultAvatar(id), name: displayName(user) };
      }
    } else {
      console.warn(`Online creator avatar lookup returned HTTP ${r.status}.`);
    }
  } catch (e) {
    console.warn("Online creator avatar lookup failed:", e.message);
  }
  return { id, avatar: saved || defaultAvatar(id) };
}
async function founderAvatars() {
  if (creatorCache.data && now() - creatorCache.at < 5 * 60_000) return creatorCache.data;
  const out = await Promise.all([...FOUNDER_IDS, ...TESTER_IDS].map(founderAvatar));
  creatorCache = { at: now(), data: out };
  return out;
}
api.get("/creators", wrap(async (_req, res) => res.json({ creators: await founderAvatars() })));

// Public homepage testimonials: only comments on public boards are returned.
api.get("/home", wrap((req, res) => {
  const rows = db.prepare(`SELECT c.id, c.body, c.created_at, u.handle, u.display_name name, u.avatar, b.id board_id, b.title board_title
    FROM comments c JOIN users u ON u.id = c.user_id JOIN boards b ON b.id = c.board_id
    WHERE b.visibility = 'public' AND COALESCE(u.banned,0) = 0 AND LENGTH(c.body) BETWEEN 40 AND 280 AND c.user_id != b.owner_id
    ORDER BY c.created_at DESC LIMIT 40`).all();
  const seen = new Set(); const feedback = [];
  for (const r of rows) { if (seen.has(r.handle)) continue; seen.add(r.handle); feedback.push({ id: r.id, body: cleanField(r.body, "comment", { max: 280 }), at: r.created_at, handle: r.handle, name: r.name, avatar: r.avatar, boardId: r.board_id, boardTitle: r.board_title }); if (feedback.length >= 6) break; }
  res.json({ feedback });
}));
// Static data: send it once, let browsers and the CDN reuse it. The client builds the flat "all" list itself.
api.get("/tags", (_req, res) => { res.set("Cache-Control", "public, max-age=3600"); res.json({ groups: TAG_GROUPS, descriptions: TAG_DESCRIPTIONS, total: ALL_TAGS.length }); });

api.get("/boards", wrap((req, res) => {
  const { sort = "trending", tag, q, offset, limit } = req.query;
  if (sort === "following" && !req.user) return res.status(401).json({ error: "Sign in to see boards you follow." });
  res.json({ boards: B.listBoards({ sort: String(sort), tag, q, offset, limit, viewer: req.user }) });
}));

api.get("/me/boards", requireUser, wrap((req, res) => {
  res.json({ boards: B.listBoards({ sort: "updated", ownerId: req.user.id, viewer: req.user, includeOwnPrivate: true, limit: 50 }) });
}));

api.get("/me/home", requireUser, wrap((req, res) => {
  const userId = req.user.id;
  const since = now() - 30 * 86_400_000;
  const boards = B.listBoards({ sort: "updated", ownerId: userId, viewer: req.user, includeOwnPrivate: true, limit: 50 });
  const metrics = {
    creations: db.prepare("SELECT COUNT(*) AS count FROM boards WHERE owner_id = ?").get(userId).count,
    followers: db.prepare("SELECT COUNT(*) AS count FROM user_follows WHERE followed_id = ?").get(userId).count,
    newFollowers: db.prepare("SELECT COUNT(*) AS count FROM user_follows WHERE followed_id = ? AND created_at >= ?").get(userId, since).count,
    likes: db.prepare("SELECT COUNT(*) AS count FROM board_likes l JOIN boards b ON b.id = l.board_id WHERE b.owner_id = ? AND b.visibility = 'public'").get(userId).count,
    newLikes: db.prepare("SELECT COUNT(*) AS count FROM board_likes l JOIN boards b ON b.id = l.board_id WHERE b.owner_id = ? AND b.visibility = 'public' AND l.created_at >= ?").get(userId, since).count,
  };
  const activity = db.prepare(`SELECT n.id, n.kind, n.body, n.url, n.created_at, u.handle, u.display_name AS name, u.avatar
    FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
    WHERE n.user_id = ? AND n.kind IN ('follow','like') AND n.created_at >= ?
    ORDER BY n.id DESC LIMIT 12`).all(userId, since).map((item) => ({
      id: item.id,
      kind: item.kind,
      body: item.body,
      url: item.url,
      createdAt: item.created_at,
      actor: item.handle ? { handle: item.handle, name: item.name, avatar: item.avatar } : null,
    }));
  res.json({ boards, metrics, activity });
}));

api.post("/boards", requireUser, wrap((req, res) => {
  const id = B.createBoard(req.user, req.body || {});
  res.status(201).json({ id });
}));

api.get("/boards/check", wrap((req, res) => {
  const ids = [...new Set(String(req.query.ids || "").split(",").map((x) => x.trim()).filter((x) => /^[a-z0-9]{1,40}$/.test(x)))].slice(0, 20);
  const ok = ids.filter((id) => { const row = B.getBoardRow(id); return row && B.canView(row, req.user); });
  res.json({ ids: ok });
}));

api.get("/boards/:id", wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !B.canView(row, req.user)) return notFound(res);
  if (!req.user || req.user.id !== row.o_id) db.prepare("UPDATE boards SET views = views + 1 WHERE id = ?").run(row.id);
  res.json({ board: B.fullBoard(row, req.user) });
}));

api.patch("/boards/:id", requireUser, wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !(B.canEdit(row, req.user) || ["coowner","manager"].includes(boardRole(row.id,req.user.id)))) return notFound(res);
  const meta = B.validateMeta(req.body || {}, req.user.id === row.o_id ? req.user : {}, { partial: true });
  // Anything public or unlisted must be respectful: no swearing in the text and no inappropriate words on the canvas.
  if ((meta.visibility ?? row.visibility) !== "private") {
    assertBoardPublishable({
      title: meta.title ?? row.title, description: meta.description ?? row.description, lookingFor: meta.looking_for ?? row.looking_for,
      tags: JSON.parse(meta.tags ?? row.tags ?? "[]"), canvas: JSON.parse(row.canvas || "[]"),
    });
  }
  const keys = Object.keys(meta);
  if (keys.length) {
    db.prepare(`UPDATE boards SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => meta[k]), now(), row.id);
  }
  res.json({ ok: true });
}));

api.put("/boards/:id/canvas", requireUser, express.json({ limit: "3mb" }), wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !(B.canEdit(row, req.user) || ["coowner","manager"].includes(boardRole(row.id,req.user.id)))) return notFound(res);
  const els = sanitizeCanvas(req.body?.elements);
  try {
    assertCleanCanvas(els);
  } catch (error) {
    if (error?.code === "not_publishable") {
      try {
        recordModerationAction({
          actor: req.user,
          targetHandle: row.title,
          action: "content_block",
          targetType: "board",
          targetRef: String(row.id),
          reason: "Automated canvas language scan blocked a save.",
          metadata: { automated: true, visibility: row.visibility },
        });
      } catch (auditError) {
        console.warn("Canvas moderation audit could not be saved:", auditError?.message || "Unknown error");
      }
    }
    throw error;
  }
  const meta = canvasMeta(els);
  const { ratio } = previewSvg(els);
  db.prepare("UPDATE boards SET canvas = ?, el_count = ?, cover = ?, cover_ratio = ?, ratio = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(els), meta.el_count, meta.cover, meta.cover_ratio, ratio, now(), row.id);
  res.json({ ok: true, savedAt: now() });
}));

api.delete("/boards/:id", requireUser, wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !(row.o_id===req.user.id || req.user.is_admin || boardRole(row.id,req.user.id)==="coowner")) return notFound(res);
  deleteUploadsFor("board_id = ?", row.id);
  db.prepare("DELETE FROM boards WHERE id = ?").run(row.id);
  res.json({ ok: true });
}));

api.post("/boards/:id/follow", requireUser, wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !B.canView(row, req.user)) return notFound(res);
  res.json({ followers: B.setFollow(req.user.id, row.id, true), following: true });
}));
api.delete("/boards/:id/follow", requireUser, wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row) return notFound(res);
  res.json({ followers: B.setFollow(req.user.id, row.id, false), following: false });
}));

api.post("/users/:handle/follow", requireUser, wrap((req,res)=>{
  const target=db.prepare("SELECT id,private_account FROM users WHERE handle=? AND banned=0").get(String(req.params.handle).toLowerCase());
  if(!target || target.id===req.user.id) throw httpErr(404,"Maker not found.");
  const count=()=>db.prepare("SELECT COUNT(*) c FROM user_follows WHERE followed_id=?").get(target.id).c;
  // Neither side of a block can follow the other.
  if(db.prepare("SELECT 1 FROM user_blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").get(req.user.id,target.id,target.id,req.user.id)) throw httpErr(403,"You can't follow this maker.");
  // Already following: answer with the real state instead of creating a pointless follow request.
  if(db.prepare("SELECT 1 FROM user_follows WHERE follower_id=? AND followed_id=?").get(req.user.id,target.id)) return res.json({following:true,requested:false,followers:count()});
  if(target.private_account){
    if(db.prepare("INSERT OR IGNORE INTO follow_requests(requester_id,target_id,created_at) VALUES(?,?,?)").run(req.user.id,target.id,now()).changes){
      const fr=db.prepare("SELECT id FROM follow_requests WHERE requester_id=? AND target_id=?").get(req.user.id,target.id);
      notify(target.id,"follow_request",{actorId:req.user.id,ref:String(fr.id),url:"/inbox",body:"wants to follow you."});
    }
    return res.json({following:false,requested:true,followers:count()});
  }
  if(db.prepare("INSERT OR IGNORE INTO user_follows (follower_id,followed_id,created_at) VALUES (?,?,?)").run(req.user.id,target.id,now()).changes) notify(target.id,"follow",{actorId:req.user.id,ref:"u",url:`/u/${req.user.handle}`,body:"started following you."});
  db.prepare("DELETE FROM follow_requests WHERE requester_id=? AND target_id=?").run(req.user.id,target.id);
  res.json({following:true,requested:false,followers:count()});
}));
api.delete("/users/:handle/follow", requireUser, wrap((req,res)=>{
  const target=db.prepare("SELECT id FROM users WHERE handle=?").get(String(req.params.handle).toLowerCase());
  if(!target) return notFound(res);
  db.prepare("DELETE FROM user_follows WHERE follower_id=? AND followed_id=?").run(req.user.id,target.id);
  db.prepare("DELETE FROM follow_requests WHERE requester_id=? AND target_id=?").run(req.user.id,target.id);
  res.json({following:false,requested:false,followers:db.prepare("SELECT COUNT(*) c FROM user_follows WHERE followed_id=?").get(target.id).c});
}));
api.get("/me/follow-requests", requireUser, (req,res)=>res.json({requests:db.prepare("SELECT r.id,r.created_at,u.handle,u.display_name name,u.avatar FROM follow_requests r JOIN users u ON u.id=r.requester_id WHERE r.target_id=? ORDER BY r.created_at DESC LIMIT 100").all(req.user.id)}));
api.post("/me/follow-requests/:id/:decision", requireUser, wrap((req,res)=>{
  const r=db.prepare("SELECT * FROM follow_requests WHERE id=? AND target_id=?").get(req.params.id,req.user.id);
  if(!r) throw httpErr(404,"Follow request not found.");
  if(req.params.decision==="accept") {
    const ok = db.prepare("SELECT 1 FROM users WHERE id=? AND banned=0").get(r.requester_id) && !db.prepare("SELECT 1 FROM user_blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").get(req.user.id,r.requester_id,r.requester_id,req.user.id);
    if(ok){ db.prepare("INSERT OR IGNORE INTO user_follows(follower_id,followed_id,created_at) VALUES(?,?,?)").run(r.requester_id,req.user.id,now()); notify(r.requester_id,"follow_accepted",{actorId:req.user.id,ref:"u",url:`/u/${req.user.handle}`,body:"accepted your follow request."}); }
  }
  else if(req.params.decision!=="decline") throw new Error("Choose accept or decline.");
  db.prepare("DELETE FROM follow_requests WHERE id=?").run(r.id);
  db.prepare("DELETE FROM notifications WHERE user_id=? AND kind='follow_request' AND ref=?").run(req.user.id,String(r.id));
  res.json({ok:true});
}));
api.post("/boards/:id/like", requireUser, wrap((req,res)=>{const b=B.getBoardRow(req.params.id);if(!b||!B.canView(b,req.user))return notFound(res);if(db.prepare("INSERT OR IGNORE INTO board_likes(user_id,board_id,created_at) VALUES(?,?,?)").run(req.user.id,b.id,now()).changes) notify(b.o_id,"like",{actorId:req.user.id,ref:b.id,url:`/b/${b.id}`,body:`liked your board “${snippet(b.title,40)}”.`});res.json({liked:true,likes:db.prepare("SELECT COUNT(*) c FROM board_likes WHERE board_id=?").get(b.id).c});}));
api.delete("/boards/:id/like", requireUser, wrap((req,res)=>{db.prepare("DELETE FROM board_likes WHERE user_id=? AND board_id=?").run(req.user.id,req.params.id);res.json({liked:false,likes:db.prepare("SELECT COUNT(*) c FROM board_likes WHERE board_id=?").get(req.params.id).c});}));
api.post("/boards/:id/repost", requireUser, wrap((req,res)=>{const b=B.getBoardRow(req.params.id);if(!b||b.visibility!=="public")return notFound(res);if(db.prepare("INSERT OR IGNORE INTO board_reposts(user_id,board_id,created_at) VALUES(?,?,?)").run(req.user.id,b.id,now()).changes) notify(b.o_id,"repost",{actorId:req.user.id,ref:b.id,url:`/b/${b.id}`,body:`reposted your board “${snippet(b.title,40)}”.`});res.json({reposted:true});}));
api.delete("/boards/:id/repost", requireUser, wrap((req,res)=>{db.prepare("DELETE FROM board_reposts WHERE user_id=? AND board_id=?").run(req.user.id,req.params.id);res.json({reposted:false});}));

// Public status-page summary proxy; the page remains the source of truth.
api.get("/admin/bots", requireUser, requireAdmin, (_req,res)=>res.json({bots:db.prepare("SELECT bot_id id,bot_name name,last_seen lastSeen,details FROM bot_heartbeats ORDER BY bot_name").all().map(b=>({...b,online:now()-b.lastSeen<120000}))}));
let statusCache = { at: 0, json: null };
api.get("/status/summary", wrap(async(_req,res)=>{
  const t=Date.now();
  if(!statusCache.json||t-statusCache.at>30_000){
    const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),4500);
    try{
      const r=await fetch("https://collab-canvas.instatus.com/summary.json",{signal:controller.signal,headers:{accept:"application/json"}});
      if(!r.ok)throw new Error("Status provider unavailable");
      statusCache={at:t,json:await r.json()};
    }catch(e){ if(!statusCache.json)throw e; statusCache.at=t-20_000; }   // keep serving the last good copy, retry in ~10 s
    finally{clearTimeout(timer);}
  }
  res.set("Cache-Control","public, max-age=30").json(statusCache.json);
}));
const QR_LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="147 150 961 962"><rect x="147" y="150" width="961" height="962" rx="270" fill="#8e203f"/><path d="M297 616Q297 526 379 488L672 354Q749 318 749 403L749 495L568 582Q505 612 505 682L505 815L370 877Q297 910 297 830Z" fill="#fff"/><path d="M958 698Q958 788 876 826L583 960Q506 996 506 911L506 819L687 732Q750 702 750 632L750 499L885 437Q958 404 958 484Z" fill="#fff"/></svg>';
api.get("/qr", wrap(async(req,res)=>{
  const text=String(req.query.text||"").trim();
  if(!text||text.length>2048)throw new Error("A valid QR destination is required.");
  const base=await QRCode.toBuffer(text,{type:"png",errorCorrectionLevel:"H",margin:2,width:720,color:{dark:"#8e203f",light:"#ffffff"}});
  const { default: sharp } = await import("sharp");
  const plate=176, logo=112, at=Math.round((720-plate)/2);
  const plateSvg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${plate}" height="${plate}"><rect width="${plate}" height="${plate}" rx="44" fill="#fff"/></svg>`);
  const logoPng=await sharp(Buffer.from(QR_LOGO)).resize(logo,logo).png().toBuffer();
  const png=await sharp(base).composite([{input:plateSvg,left:at,top:at},{input:logoPng,left:at+(plate-logo)/2,top:at+(plate-logo)/2}]).png().toBuffer();
  res.set({"Content-Type":"image/png","Cache-Control":"public, max-age=86400","X-Content-Type-Options":"nosniff"}).send(png);
}));


api.get("/boards/:id/comments", wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !B.canView(row, req.user)) return notFound(res);
  res.json({ comments: B.listComments(row.id) });
}));
api.post("/boards/:id/comments", requireUser, wrap((req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !B.canView(row, req.user)) return notFound(res);
  B.addComment(req.user, row.id, req.body?.body);
  db.prepare("UPDATE boards SET updated_at = updated_at WHERE id = ?").run(row.id);
  res.status(201).json({ comments: B.listComments(row.id) });
}));
api.delete("/comments/:id", requireUser, wrap((req, res) => {
  const c = db.prepare("SELECT c.*, b.owner_id FROM comments c JOIN boards b ON b.id = c.board_id WHERE c.id = ?").get(req.params.id);
  if (!c) return notFound(res);
  if (c.user_id !== req.user.id && c.owner_id !== req.user.id && !req.user.is_admin && !boardRole(c.board_id,req.user.id)) return res.status(403).json({ error: "Not allowed." });
  if(c.user_id!==req.user.id){
    const target=db.prepare("SELECT id,handle FROM users WHERE id=?").get(c.user_id);
    const reason=String(req.body?.reason||(c.owner_id===req.user.id?"Comment removed by board owner.":"Comment removed by staff.")).trim().slice(0,500);
    recordModerationAction({actor:req.user,target,targetHandle:target?.handle||"",action:"delete_comment",targetType:"comment",targetRef:String(c.id),reason},()=>db.prepare("DELETE FROM comments WHERE id = ?").run(c.id));
  } else db.prepare("DELETE FROM comments WHERE id = ?").run(c.id);
  res.json({ ok: true });
}));

function acceptCanvasUploadConsent(req) {
  const existing = db.prepare("SELECT accepted_at FROM user_consents WHERE user_id=? AND purpose='first_canvas_upload'").get(req.user.id);
  if (existing) return;
  if (req.get("X-CollabCanvas-Terms-Accepted") !== "true" && req.body?.termsAccepted !== true) {
    throw Object.assign(new Error("Please read and accept the Terms of Service and Privacy Policy before your first canvas image upload."), { status: 428, code: "consent_required" });
  }
  db.prepare("INSERT OR REPLACE INTO user_consents(user_id,purpose,version,accepted_at) VALUES(?,?,?,?)").run(req.user.id,"first_canvas_upload","2026-11-22",now());
}

api.post("/boards/:id/upload", requireUser, express.raw({ type: "image/*", limit: "21mb" }), wrap(async (req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !(B.canEdit(row, req.user) || ["coowner","manager"].includes(boardRole(row.id,req.user.id)))) return notFound(res);
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new Error("No image received.");
  acceptCanvasUploadConsent(req);
  res.status(201).json(await saveImage(req.user, row.id, req.body));
}));


// ---- import an image from a web address (SSRF-safe: https only, public IPs only, no redirects, size-capped) ----
const isPrivateIp = (ip) => {
  if (net.isIPv4(ip)) { const [a, b] = ip.split(".").map(Number); return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  const v = ip.toLowerCase(); return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("::ffff:");
};
export function fetchImage(rawUrl, maxBytes) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(String(rawUrl)); } catch { return reject(new Error("That doesn't look like a web address.")); }
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return reject(new Error("Image links must start with https://"));
    const lookup = (host, opts, cb) => dns.lookup(host, { all: true }).then((addrs) => {
      const ok = addrs.filter((a) => !isPrivateIp(a.address));
      if (!ok.length || ok.length !== addrs.length) return cb(new Error("That address isn't allowed."));
      opts?.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
    }, cb);
    const req = https.request(u, { method: "GET", lookup, timeout: 10_000, headers: { "User-Agent": "CollabCanvas-image-import", Accept: "image/png,image/jpeg,image/gif,image/webp" } }, (r) => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error(`That link didn't return an image (HTTP ${r.statusCode}).`)); }
      if (Number(r.headers["content-length"]) > maxBytes) { r.resume(); return reject(new Error("That image is too large.")); }
      const chunks = []; let n = 0;
      r.on("data", (c) => { n += c.length; if (n > maxBytes) { req.destroy(); reject(new Error("That image is too large.")); } else chunks.push(c); });
      r.on("end", () => resolve(Buffer.concat(chunks)));
      r.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("That link took too long to respond.")));
    req.on("error", (e) => reject(e.message?.includes("allowed") ? e : new Error("Couldn't download that image.")));
    req.end();
  });
}
api.post("/boards/:id/import-image", requireUser, wrap(async (req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !(B.canEdit(row, req.user) || ["coowner","manager"].includes(boardRole(row.id,req.user.id)))) return notFound(res);
  acceptCanvasUploadConsent(req);
  const buf = await fetchImage(req.body?.url, limitsFor(req.user).imageBytes);
  res.status(201).json(await saveImage(req.user, row.id, buf));
}));

api.get("/boards/:id/preview.svg", (req, res) => {
  const row = B.getBoardRow(req.params.id);
  if (!row || !B.canView(row, req.user)) return res.status(404).end();
  const etag = `"${row.id}-${row.updated_at}-${req.query.dark ? "d" : "l"}"`;
  res.set({ "Content-Type": "image/svg+xml", "Cache-Control": row.visibility === "private" || row.o_private ? "private, no-cache" : "public, max-age=60", ETag: etag, "X-Content-Type-Options": "nosniff" });
  if (req.headers["if-none-match"] === etag) return res.status(304).end();
  res.send(previewSvg(JSON.parse(row.canvas), { dark: !!req.query.dark }).svg);
});

api.get("/users/:handle", wrap((req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE handle = ?").get(String(req.params.handle).toLowerCase());
  if (!u || u.banned) return notFound(res);
  const ownProfile = req.user?.id === u.id;
  const approvedFollower = !!(req.user && db.prepare("SELECT 1 FROM user_follows WHERE follower_id=? AND followed_id=?").get(req.user.id,u.id));
  const hasRequested = !!(req.user && db.prepare("SELECT 1 FROM follow_requests WHERE requester_id=? AND target_id=?").get(req.user.id,u.id));
  if (u.private_account && !ownProfile && !approvedFollower) {
    return res.json({
      user: { id:u.id, handle:u.handle, name:u.display_name, avatar:u.avatar, banner:u.banner || "aurora", createdAt:u.created_at, privateAccount:true, hasRequested },
      social: { followers:0, following:0, likes:0, isFollowing:false, followedBy:false, followersList:[], followingList:[], reposts:[] },
      blocked:false, stats:{boards:0,followers:0,following:0,likes:0,feedbackGiven:0}, badges:[], boards:[]
    });
  }
  const stats = B.userStats(u.id);
  const badges = [];
  if (FOUNDER_IDS.has(String(u.discord_id))) badges.push({ id: "founder", label: "Founder", hint: "Built CollabCanvas" });
  if (u.is_admin || isStaffUser(u)) badges.push({ id: "staff", label: "Staff", hint: "Part of the CollabCanvas team" });
  if (knownRoles(u).tester) badges.push({ id: "tester", label: "Tester", hint: "Early access to unreleased features" });
  if (u.roblox_id) badges.push({ id: "roblox", label: "Roblox linked", hint: "Connected a Roblox account" });
  if (u.discord_id) badges.push({ id: "discord", label: "Discord linked", hint: "Connected a Discord account" });
  if (u.github_id) badges.push({ id: "github", label: "GitHub linked", hint: "Connected a GitHub account" });
  if (u.google_id) badges.push({ id: "google", label: "Google linked", hint: "Connected a Google account" });
  if (stats.boards >= 1) badges.push({ id: "maker", label: "Maker", hint: "Published a public board" });
  if (stats.feedbackGiven >= 10) badges.push({ id: "helper", label: "Helper", hint: "Left 10+ comments" });
  if (stats.followers >= 10) badges.push({ id: "popular", label: "Popular", hint: "10+ followers across boards" });
  if (Date.now() - u.created_at > 365 * 86400_000) badges.push({ id: "veteran", label: "1 year in", hint: "Member for over a year" });
  const social = { followers: db.prepare("SELECT COUNT(*) c FROM user_follows WHERE followed_id=?").get(u.id).c, following: db.prepare("SELECT COUNT(*) c FROM user_follows WHERE follower_id=?").get(u.id).c, likes: db.prepare("SELECT COUNT(*) c FROM board_likes l JOIN boards b ON b.id=l.board_id WHERE b.owner_id=? AND b.visibility='public'").get(u.id).c, isFollowing: !!(req.user && db.prepare("SELECT 1 FROM user_follows WHERE follower_id=? AND followed_id=?").get(req.user.id,u.id)), followedBy: req.user ? !!db.prepare("SELECT 1 FROM user_follows WHERE follower_id=? AND followed_id=?").get(u.id,req.user.id) : false, followersList: db.prepare("SELECT u.id,u.handle,u.display_name name,u.avatar FROM user_follows f JOIN users u ON u.id=f.follower_id WHERE f.followed_id=? AND u.banned=0 ORDER BY f.created_at DESC LIMIT 50").all(u.id), followingList: db.prepare("SELECT u.id,u.handle,u.display_name name,u.avatar FROM user_follows f JOIN users u ON u.id=f.followed_id WHERE f.follower_id=? AND u.banned=0 ORDER BY f.created_at DESC LIMIT 50").all(u.id), reposts: db.prepare("SELECT b.id FROM board_reposts r JOIN boards b ON b.id=r.board_id WHERE r.user_id=? AND b.visibility='public' ORDER BY r.created_at DESC LIMIT 30").all(u.id).map(x=>B.getBoardRow(x.id)).filter(Boolean).map(x=>B.toCard(x)) };
  res.json({ user: { ...publicUser(u), privateAccount: !!u.private_account }, social, blocked: !!(req.user && db.prepare("SELECT 1 FROM user_blocks WHERE blocker_id=? AND blocked_id=?").get(req.user.id,u.id)), stats, badges, boards: B.listBoards({ sort: "updated", ownerId: u.id, viewer: req.user, includeOwnPrivate: req.user?.id === u.id, limit: 50 }) });
}));

let statsCache = { at: 0, json: null };
api.get("/stats", (_req, res) => {
  const t = Date.now();
  if (!statsCache.json || t - statsCache.at > 30_000) {
    statsCache = { at: t, json: {
      boards: db.prepare("SELECT COUNT(*) c FROM boards WHERE visibility = 'public'").get().c,
      makers: db.prepare("SELECT COUNT(*) c FROM users").get().c,
      comments: db.prepare("SELECT COUNT(*) c FROM comments").get().c,
    } };
  }
  res.set("Cache-Control", "public, max-age=30").json(statsCache.json);
});

api.post("/report", requireUser, wrap((req, res) => {
  const type = ["comment", "user", "message"].includes(req.body?.type) ? req.body.type : "board";
  const reason = String(req.body?.reason || "").trim().slice(0, 600);
  if (reason.length < 3) throw new Error("Tell us briefly what's wrong.");
  if (db.prepare("SELECT 1 FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND resolved = 0").get(req.user.id, type, String(req.body.id).slice(0, 40))) throw new Error("You've already reported that — our team will look at it.");
  { const info = db.prepare("INSERT INTO reports (reporter_id, target_type, target_id, reason, created_at) VALUES (?,?,?,?,?)").run(req.user.id, type, String(req.body.id).slice(0, 40), reason, now()); noteReport(info.lastInsertRowid, type, String(req.body.id).slice(0, 40), req.user); }
  res.status(201).json({ ok: true });
}));

// Idea generator, directory, collaborative access and applications.
const IDEA_BANK = {
  art: ["Design a poster for an imaginary festival", "Create a character using only three shapes", "Redesign a familiar object for the future", "Build a colour palette from a place you love"],
  games: ["Invent a cosy game mechanic", "Design a boss with a surprising weakness", "Create a tiny game playable in one minute", "Sketch a new map biome"],
  writing: ["Write a story told through lost-and-found notes", "Invent a city with one unusual rule", "Create a character who keeps a strange collection", "Write a scene with no dialogue"],
  coding: ["Build a useful tool for a very specific hobby", "Make a one-page interactive experiment", "Create a tiny browser game", "Design an API for something unexpected"],
  diy: ["Make a desk organiser from recycled materials", "Design a low-cost plant watering system", "Prototype a modular storage idea", "Improve an everyday object"],
  music: ["Compose a soundtrack for an imaginary place", "Invent a three-instrument challenge", "Create a sound logo for a fictional brand", "Build a playlist around a colour"],
  business: ["Invent a service for an overlooked community", "Design packaging for a zero-waste product", "Create a pop-up shop concept", "Find a better way to solve a daily annoyance"],
  science: ["Design a simple experiment about everyday physics", "Explain a complex idea with a physical model", "Invent a citizen-science project", "Build a weather observation kit"],
};
api.get("/ideas", requireUser, (req, res) => {
  const cats = String(req.query.categories || "").split(",").filter((x) => IDEA_BANK[x]);
  const pool = (cats.length ? cats : Object.keys(IDEA_BANK)).flatMap((c) => IDEA_BANK[c].map((idea) => ({ category: c, idea })));
  const shuffled = pool.sort(() => Math.random() - .5).slice(0, Math.min(12, pool.length));
  res.json({ ideas: shuffled });
});
api.get("/directory", requireUser, wrap((req,res) => {
  const q = `%${String(req.query.q || "").trim().slice(0,60).replace(/[!%_]/g,(c)=>"!"+c)}%`;
  const users = db.prepare("SELECT id,handle,display_name name,avatar,bio FROM users WHERE banned=0 AND (handle LIKE ? ESCAPE '!'  OR display_name LIKE ? ESCAPE '!'  OR bio LIKE ? ESCAPE '!' ) ORDER BY display_name LIMIT 30").all(q,q,q);
  const boards = B.listBoards({ sort:"top", q:String(req.query.q || "").slice(0,60), limit:30, viewer:req.user });
  res.json({ users, boards });
}));
const boardRole = (boardId, userId) => db.prepare("SELECT role FROM board_access WHERE board_id=? AND user_id=?").get(boardId,userId)?.role;
api.get("/boards/:id/access", requireUser, wrap((req,res) => {
  const row=B.getBoardRow(req.params.id); if(!row || !B.canView(row,req.user)) return notFound(res);
  if(row.o_id!==req.user.id && !req.user.is_admin) throw httpErr(403,"Only the owner can manage collaborators.");
  res.json({ collaborators:db.prepare("SELECT u.handle,u.display_name name,a.role FROM board_access a JOIN users u ON u.id=a.user_id WHERE a.board_id=? ORDER BY u.handle").all(row.id) });
}));
api.post("/boards/:id/access", requireUser, wrap((req,res) => {
  const row=B.getBoardRow(req.params.id); if(!row || (row.o_id!==req.user.id && !req.user.is_admin)) throw httpErr(403,"Only the owner can invite collaborators.");
  const handle=String(req.body.handle||"").trim().replace(/^@/,"").toLowerCase(); const role=String(req.body.role||"moderator");
  if(!["coowner","manager","moderator"].includes(role)) throw new Error("Choose a valid collaborator role.");
  const target=db.prepare("SELECT id FROM users WHERE handle=? AND banned=0").get(handle); if(!target) throw new Error("No account found for that handle.");
  if(target.id===row.o_id) throw new Error("The owner already has full access.");
  db.prepare("INSERT INTO board_access(board_id,user_id,role,created_at) VALUES(?,?,?,?) ON CONFLICT(board_id,user_id) DO UPDATE SET role=excluded.role").run(row.id,target.id,role,now()); notify(target.id,"collab",{actorId:req.user.id,ref:`${row.id}:${role}`,url:`/b/${row.id}`,body:`added you as ${role} on “${snippet(row.title,40)}”.`}); res.json({ok:true});
}));
api.delete("/boards/:id/access/:handle", requireUser, wrap((req,res) => {
  const row=B.getBoardRow(req.params.id); if(!row || (row.o_id!==req.user.id && !req.user.is_admin)) throw httpErr(403,"Only the owner can remove collaborators.");
  db.prepare("DELETE FROM board_access WHERE board_id=? AND user_id=(SELECT id FROM users WHERE handle=?)").run(row.id,String(req.params.handle).toLowerCase()); res.json({ok:true});
}));
// ---- applications ----
// Saved first (the admin panel is where they are reviewed), then copied to the applications channel through the two webhooks in short chunks.
const APP_STATUSES = ["pending", "accepted", "denied"];
const normAnswers = (raw) => { let a = []; try { a = JSON.parse(raw); } catch { /* keep empty */ } return (Array.isArray(a) ? a : []).map((x, i) => (typeof x === "string" ? { q: `Question ${i + 1}`, a: x } : { q: String(x?.q ?? "").trim() || `Question ${i + 1}`, a: String(x?.a ?? "") })); };
function applicationText(id, u, qa) {
  const head = [`📝 New application #${id}`, `Applicant: ${val(u.display_name)} (@${val(u.handle)})`, `Discord ID: ${val(u.discord_id, "not linked")}`, `Submitted: ${new Date().toISOString()}`, `Review and accept/deny in the admin panel: ${config.siteUrl}/admin`].join("\n");
  return [head, ...qa.map((x, i) => `**Q${i + 1}. ${x.q}**\n${x.a.trim() || "(no answer)"}`)].join("\n\n");
}
api.post("/applications", requireUser, wrap(async (req,res) => {
  if(!req.user.discord_id) throw new Error("Please sign in using Discord before applying.");
  if (req.body?.termsAccepted !== true) throw new Error("Please confirm that you have read and agree to the Terms of Service and Privacy Policy.");
  const input=req.body?.answers; if(!Array.isArray(input)||input.length<20||input.length>30||input.some(x=>!String(typeof x==="object"&&x?x.a:x||"").trim())) throw new Error("Please answer all 20–30 application questions.");
  const recent=db.prepare("SELECT id FROM applications WHERE user_id=? AND created_at>? LIMIT 1").get(req.user.id,now()-30*86400000); if(recent) throw new Error("You have already submitted an application recently.");
  const qa=input.map((x,i)=>({ q:String((x&&typeof x==="object"?x.q:"")||`Question ${i+1}`).trim().slice(0,200), a:String((x&&typeof x==="object"?x.a:x)??"").trim().slice(0,800) }));
  db.prepare("INSERT OR REPLACE INTO user_consents(user_id,purpose,version,accepted_at) VALUES(?,?,?,?)").run(req.user.id,"application_terms","2026-11-22",now());
  const result=db.prepare("INSERT INTO applications(user_id,answers,created_at) VALUES(?,?,?)").run(req.user.id,JSON.stringify(qa),now());
  const id=Number(result.lastInsertRowid);
  res.status(201).json({ok:true,id});
  sendToChannel("applications", applicationText(id, req.user, qa), { notification: { type: "application", id } }).then((ok)=>{ if(ok) db.prepare("UPDATE applications SET notified=1 WHERE id=?").run(id); });
}));
// Staff panel (Discord Staff role): applications and reports. Every route re-checks the role with Discord.
api.get("/staff/overview", requireUser, requireStaffEntry, (req,res) => {
  res.json({applications:db.prepare("SELECT a.id,a.status,a.created_at,u.handle,u.display_name name FROM applications a JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 100").all(),reports:db.prepare("SELECT r.id,r.target_type,r.target_id,r.reason,r.created_at,u.handle reporter FROM reports r LEFT JOIN users u ON u.id=r.reporter_id WHERE r.resolved=0 ORDER BY r.created_at DESC LIMIT 50").all()});
});
api.post("/staff/reports/:id/resolve", requireUser, requireStaffOrModerator, wrap((req,res) => {
  const report=db.prepare("SELECT id,target_type FROM reports WHERE id=?").get(Number(req.params.id));
  if(!report) throw httpErr(404,"Report not found.");
  recordModerationAction({actor:req.user,targetHandle:`Report #${report.id}`,action:"resolve_report",targetType:"report",targetRef:String(report.id),reason:"Reviewed and resolved from the staff panel.",metadata:{reportedType:report.target_type}},()=>db.prepare("UPDATE reports SET resolved=1 WHERE id=?").run(report.id));
  res.json({ok:true});
}));
api.get("/staff/applications/:id", requireUser, requireStaffRole, (req,res) => { const a=db.prepare("SELECT a.*,u.handle,u.display_name name,u.discord_id FROM applications a JOIN users u ON u.id=a.user_id WHERE a.id=?").get(req.params.id); if(!a)return notFound(res); res.json({application:{...a,discord_id:val(a.discord_id,"not linked"),answers:normAnswers(a.answers)}}); });
// Staff and Moderator panel access comes from Discord roles (see discord-rbac.js). This lists who currently holds a role.
api.get("/admin/access", requireUser, requireAdmin, (_req,res) => res.json({ ...rbacSummary(), people: accessList() }));
api.get("/admin/users", requireUser, requireAdmin, (req,res) => {
  const q = `%${String(req.query.q || "").trim().slice(0,40).replace(/[!%_]/g,(c)=>"!"+c)}%`;
  const rows = db.prepare("SELECT u.id,u.handle,u.display_name name,u.avatar,u.is_admin,u.banned,s.role staff_role FROM users u LEFT JOIN staff_users s ON s.user_id=u.id WHERE u.handle LIKE ? ESCAPE '!' OR u.display_name LIKE ? ESCAPE '!' ORDER BY u.created_at DESC LIMIT 30").all(q,q);
  res.json({ users: rows.map(r=>({handle:r.handle,name:r.name,avatar:r.avatar,admin:!!r.is_admin,banned:!!r.banned,staffRole:r.staff_role||null})) });
});

// ---- admin review: applications ----
api.get("/admin/applications", requireUser, requireAdmin, (req,res) => {
  const status=APP_STATUSES.includes(req.query.status)?req.query.status:null;
  const rows=db.prepare("SELECT a.id,a.status,a.created_at,a.reviewed_at,a.notified,u.handle,u.display_name name,u.avatar,r.handle reviewer FROM applications a JOIN users u ON u.id=a.user_id LEFT JOIN users r ON r.id=a.reviewed_by WHERE (? IS NULL OR a.status=?) ORDER BY (a.status='pending') DESC, a.created_at DESC LIMIT 100").all(status,status);
  const counts=Object.fromEntries(APP_STATUSES.map(k=>[k,0])); for(const c of db.prepare("SELECT status, COUNT(*) c FROM applications GROUP BY status").all()) counts[c.status]=c.c;
  res.json({applications:rows.map(r=>({id:r.id,status:r.status,createdAt:r.created_at,reviewedAt:r.reviewed_at,reviewer:r.reviewer||null,handle:r.handle,name:r.name,avatar:r.avatar,sentToDiscord:!!r.notified})),counts});
});
api.get("/admin/applications/:id", requireUser, requireAdmin, (req,res) => {
  const a=db.prepare("SELECT a.*,u.handle,u.display_name name,u.avatar,u.discord_id,r.handle reviewer FROM applications a JOIN users u ON u.id=a.user_id LEFT JOIN users r ON r.id=a.reviewed_by WHERE a.id=?").get(req.params.id); if(!a)return notFound(res);
  res.json({application:{id:a.id,status:a.status,createdAt:a.created_at,reviewedAt:a.reviewed_at,reviewer:a.reviewer||null,reviewNote:a.review_note||"",handle:a.handle,name:a.name,avatar:a.avatar,discordId:val(a.discord_id,"not linked"),answers:normAnswers(a.answers)}});
});
api.post("/admin/applications/:id/decision", requireUser, requireAdmin, wrap((req,res) => {
  const decision=String(req.body?.decision||"");
  if(!APP_STATUSES.includes(decision)) throw new Error("Choose accept, deny or reopen.");
  const a=db.prepare("SELECT a.id,a.status,u.handle,u.display_name,u.discord_id FROM applications a JOIN users u ON u.id=a.user_id WHERE a.id=?").get(Number(req.params.id)); if(!a) throw httpErr(404,"Application not found.");
  const note=String(req.body?.note||"").trim().slice(0,300);
  if(a.status!==decision) {
    // Reopening clears the reviewer so the row goes back to "waiting" cleanly.
    if(decision==="pending") db.prepare("UPDATE applications SET status='pending',reviewed_by=NULL,reviewed_at=NULL,review_note=? WHERE id=?").run(note,a.id);
    else db.prepare("UPDATE applications SET status=?,reviewed_by=?,reviewed_at=?,review_note=? WHERE id=?").run(decision,req.user.id,now(),note,a.id);
    notify(db.prepare("SELECT user_id FROM applications WHERE id=?").get(a.id).user_id,"application",{ref:`${a.id}:${decision}`,url:"/inbox",body:decision==="accepted"?"Your community application was accepted. Welcome!":decision==="denied"?"Your community application was not accepted this time.":"Your community application was reopened for another look."});
    const icon=decision==="accepted"?"✅":decision==="denied"?"⛔":"↩️";
    const verb=decision==="pending"?"reopened":a.status==="accepted"&&decision==="denied"?"revoked (was accepted)":decision;
    sendToChannel("applications",`${icon} Application #${a.id} (${val(a.display_name)} · @${val(a.handle)} · Discord ID ${val(a.discord_id,"not linked")}) ${verb} by @${val(req.user.handle)}${note?`\nNote: ${note}`:""}`);   // fire and forget, never blocks the admin
  }
  const counts=Object.fromEntries(APP_STATUSES.map(k=>[k,0])); for(const c of db.prepare("SELECT status, COUNT(*) c FROM applications GROUP BY status").all()) counts[c.status]=c.c;
  res.json({ok:true,status:decision,counts});
}));

// Store: one-time Stripe payments for ads and donations
registerStoreApi(api, { requireUser, requireAdmin, wrap, fetchImage });

// Blocking
api.get("/blocks", requireUser, (req, res) => res.json({ blocked: db.prepare("SELECT u.id, u.handle, u.display_name name, u.avatar FROM user_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC").all(req.user.id) }));
api.put("/blocks/:handle", requireUser, wrap((req, res) => {
  const u = db.prepare("SELECT id, is_admin FROM users WHERE handle = ?").get(String(req.params.handle).toLowerCase());
  if (!u) return notFound(res);
  if (u.id === req.user.id) throw new Error("You can't block yourself.");
  if (isStaffUser(u)) throw new Error("Staff can't be blocked — use Report if something is wrong.");
  db.prepare("INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?,?,?)").run(req.user.id, u.id, now());
  res.json({ ok: true });
}));
api.delete("/blocks/:handle", requireUser, wrap((req, res) => {
  db.prepare("DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = (SELECT id FROM users WHERE handle = ?)").run(req.user.id, String(req.params.handle).toLowerCase());
  res.json({ ok: true });
}));

// Admin
api.get("/admin/overview", requireUser, requireAdmin, (_req, res) => {
  const reports = db.prepare(
    `SELECT r.*, u.handle reporter FROM reports r LEFT JOIN users u ON u.id = r.reporter_id WHERE r.resolved = 0 ORDER BY r.created_at DESC LIMIT 100`,
  ).all();
  for (const r of reports) if (r.target_type === "message") r.snippet = db.prepare("SELECT body FROM chat_messages WHERE id = ?").get(r.target_id)?.body || "(deleted)";
  res.json({ setup: { imageScanning: imageScanningOn(), textScanning: true, moderationWebhook: moderationWebhookStatus(), webhooks: webhookStatus(), store: storeStatus() }, reports, totals: { users: db.prepare("SELECT COUNT(*) c FROM users").get().c, boards: db.prepare("SELECT COUNT(*) c FROM boards").get().c, bytes: db.prepare("SELECT COALESCE(SUM(bytes),0) s FROM uploads").get().s } });
});
api.post("/admin/reports/:id/resolve", requireUser, requireAdmin, wrap((req, res) => {
  const report=db.prepare("SELECT id,target_type FROM reports WHERE id=?").get(Number(req.params.id));
  if(!report) throw httpErr(404,"Report not found.");
  recordModerationAction({actor:req.user,targetHandle:`Report #${report.id}`,action:"resolve_report",targetType:"report",targetRef:String(report.id),reason:"Reviewed and resolved from the admin panel.",metadata:{reportedType:report.target_type}},()=>db.prepare("UPDATE reports SET resolved=1 WHERE id=?").run(report.id));
  res.json({ ok: true });
}));
const cleanHandle = (raw) => String(raw || "").trim().replace(/^@+/, "").toLowerCase();
// Moderator panel (Discord Moderator role).
api.get("/moderator/overview", requireUser, requireModeratorEntry, (req,res) => {
  res.json({reports:db.prepare("SELECT r.id,r.target_type,r.target_id,r.reason,r.created_at,u.handle reporter FROM reports r LEFT JOIN users u ON u.id=r.reporter_id WHERE r.resolved=0 ORDER BY r.created_at DESC LIMIT 100").all()});
});
api.get("/staff/moderation/users", requireUser, requireModeratorRole, (req,res) => {
  const text=String(req.query.q||"").trim().slice(0,40).replace(/[!%_]/g,(c)=>"!"+c);
  const query=`%${text}%`;
  const rows=db.prepare(`SELECT u.id,u.handle,u.display_name name,u.avatar,u.is_admin,u.banned,u.chat_muted_until mutedUntil,s.user_id staff_id
    FROM users u LEFT JOIN discord_access s ON s.user_id=u.id AND (s.staff=1 OR s.moderator=1)
    WHERE u.id<>? AND (u.handle LIKE ? ESCAPE '!' OR u.display_name LIKE ? ESCAPE '!')
    ORDER BY u.created_at DESC LIMIT 40`).all(req.user.id,query,query);
  res.json({users:rows.map(u=>({id:u.id,handle:u.handle,name:u.name,avatar:u.avatar,admin:!!u.is_admin,staff:!!u.staff_id,protected:!!u.is_admin||!!u.staff_id,banned:!!u.banned,mutedUntil:u.mutedUntil||null}))});
});
api.get("/staff/moderation/logs", requireUser, requireModeratorRole, (req,res) => {
  const handle=cleanHandle(req.query.handle);
  const limit=Math.max(1,Math.min(100,Number.parseInt(req.query.limit,10)||50));
  const rows=db.prepare(`SELECT l.id,l.actor_handle,l.target_handle,l.action,l.target_type,l.target_ref,l.reason,l.duration_minutes,l.witnesses_json,l.created_at,
      o.delivered_at,o.attempts
    FROM moderation_logs l LEFT JOIN moderation_webhook_outbox o ON o.log_id=l.id
    WHERE (?='' OR l.target_handle=? OR l.actor_handle=?)
    ORDER BY l.id DESC LIMIT ?`).all(handle,handle,handle,limit);
  res.json({
    logs:rows.map(l=>{
      let witnesses=[];try{witnesses=JSON.parse(l.witnesses_json||"[]");}catch{}
      return {id:l.id,actor:l.actor_handle,target:l.target_handle,action:l.action,targetType:l.target_type,targetRef:l.target_ref,reason:l.reason,durationMinutes:l.duration_minutes,witnesses,createdAt:l.created_at,webhook:l.delivered_at?"sent":l.attempts?"retrying":"queued"};
    }),
    webhook:moderationWebhookStatus(),
  });
});
api.post("/staff/moderation/actions", requireUser, requireModeratorRole, wrap((req,res) => {
  const action=String(req.body?.action||"").trim().toLowerCase();
  if(!["mute","unmute","kick","ban","unban"].includes(action)) throw new Error("Choose a valid moderation action.");
  if(["ban","unban"].includes(action)&&!req.user.is_admin) throw httpErr(403,"Only admins can ban or unban accounts.");
  const handle=cleanHandle(req.body?.handle);
  if(!handle) throw new Error("Choose a user first.");
  const target=db.prepare("SELECT * FROM users WHERE handle=?").get(handle);
  if(!target) throw httpErr(404,"No user with that handle.");
  if(target.id===req.user.id) throw httpErr(403,"You can't moderate your own account.");
  if(target.is_admin||isStaffUser(target)) throw httpErr(403,"Staff and admin accounts are protected from staff moderation.");
  if(action==="unban"&&!target.banned) throw new Error("That account is not currently banned.");
  if(["mute","kick","ban"].includes(action)&&target.banned) throw new Error("That account is already banned; unban it first.");
  const reason=String(req.body?.reason||"").trim().slice(0,500);
  if(reason.length<3) throw new Error("Add a reason of at least three characters.");
  let minutes=null;
  if(action==="mute"){
    const raw=req.body?.minutes==null||req.body.minutes===""?60:Number(req.body.minutes);
    if(!Number.isInteger(raw)||raw<1||raw>10_080) throw new Error("Mute duration must be between 1 minute and 7 days.");
    minutes=raw;
  }
  recordModerationAction({actor:req.user,target,action,reason,durationMinutes:minutes,witnesses:req.body?.witnesses,targetRef:String(target.id)},()=>{
    if(action==="mute") db.prepare("UPDATE users SET chat_muted_until=? WHERE id=?").run(now()+minutes*60_000,target.id);
    else if(action==="unmute") db.prepare("UPDATE users SET chat_muted_until=0 WHERE id=?").run(target.id);
    else if(action==="kick") db.prepare("DELETE FROM sessions WHERE user_id=?").run(target.id);
    else if(action==="ban"){
      db.prepare("UPDATE users SET banned=1 WHERE id=?").run(target.id);
      db.prepare("DELETE FROM sessions WHERE user_id=?").run(target.id);
    } else if(action==="unban") db.prepare("UPDATE users SET banned=0 WHERE id=?").run(target.id);
  });
  res.json({ok:true,action,handle:target.handle,durationMinutes:minutes});
}));
api.post("/admin/users/:handle/ban", requireUser, requireAdmin, wrap((req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE handle = ?").get(cleanHandle(req.params.handle));
  if (!u) throw httpErr(404, "No user with that handle.");
  if (u.is_admin) throw httpErr(403, "Admins can't be banned.");
  const banned = req.body?.banned !== false;
  const reason = String(req.body?.reason || (banned ? "Administrative account restriction." : "Administrative account reinstatement.")).trim().slice(0,500);
  recordModerationAction({
    actor:req.user,target:u,action:banned?"ban":"unban",reason,
    witnesses:req.body?.witnesses,
  },()=>{
    db.prepare("UPDATE users SET banned = ? WHERE id = ?").run(banned ? 1 : 0, u.id);
    if (banned) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(u.id);
  });
  res.json({ ok: true, handle: u.handle, banned });
}));

// Test mode (staff only)
api.get("/admin/testing", requireUser, requireAdmin, (_req, res) => {
  res.json({
    testMode: testModeOn(), overridden: testModeIsOverridden(),
    testers: db.prepare("SELECT handle, display_name AS name, avatar FROM users WHERE is_tester = 1 AND is_admin = 0 ORDER BY handle").all(),
    invites: db.prepare("SELECT provider, provider_id AS id, note FROM testers ORDER BY created_at DESC").all(),
  });
});
api.post("/admin/testing/mode", requireUser, requireAdmin, (req, res) => { setTestMode(req.body?.on === true); res.json({ ok: true, testMode: testModeOn() }); });
api.post("/admin/testing/testers", requireUser, requireAdmin, wrap((req, res) => {
  const who = String(req.body?.who || "").trim().replace(/^@/, "");
  const note = String(req.body?.note || "").trim().slice(0, 80);
  if (!who) throw new Error("Enter a handle, or provider:id for someone who hasn't signed in yet.");
  const m = who.match(/^(discord|roblox|google|github):(\w{1,40})$/i);
  if (m) {
    const provider = m[1].toLowerCase(), pid = m[2];
    db.prepare("INSERT INTO testers (provider, provider_id, note, created_at) VALUES (?,?,?,?) ON CONFLICT(provider, provider_id) DO UPDATE SET note = excluded.note").run(provider, pid, note, now());
    db.prepare(`UPDATE users SET is_tester = 1 WHERE ${LINK_COLUMNS[provider]} = ?`).run(pid);
    return res.json({ ok: true });
  }
  const u = db.prepare("SELECT id FROM users WHERE handle = ?").get(who.toLowerCase());
  if (!u) throw new Error("No user with that handle. For someone who hasn't signed in yet, use provider:id, e.g. discord:123456789.");
  db.prepare("UPDATE users SET is_tester = 1 WHERE id = ?").run(u.id);
  res.json({ ok: true });
}));
api.delete("/admin/testing/testers/:handle", requireUser, requireAdmin, (req, res) => {
  db.prepare("UPDATE users SET is_tester = 0 WHERE handle = ? AND is_admin = 0").run(req.params.handle);
  res.json({ ok: true });
});
api.delete("/admin/testing/invites/:provider/:id", requireUser, requireAdmin, (req, res) => {
  db.prepare("DELETE FROM testers WHERE provider = ? AND provider_id = ?").run(req.params.provider, req.params.id);
  res.json({ ok: true });
});

api.use((_req, res) => res.status(404).json({ error: "Not found." }));
