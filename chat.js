// Discord-style chat (server side): channels, live updates over Server-Sent Events, replies, reactions, filtering and moderation.
// The browser UI lives in chat-ui.js.
import crypto from "node:crypto";
import { Router } from "express";
import { db, now } from "./db.js";
import { requireUser, requireAdmin, publicUser, isStaffUser } from "./auth.js";
import { requireModeratorRole } from "./discord-rbac.js";
import { filterText, cleanField } from "./filter.js";
import { notify, snippet } from "./notify.js";
import { recordModerationAction } from "./moderation-audit.js";

export const CHANNELS = []; // no public channels: every channel is private and joined by invite link
const CH = new Map();
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "🔥", "👀", "😮", "🙏"];
const MAX_LEN = 400;
const KEEP_PER_CHANNEL = 1500;

// ---------- channels ----------
const BUILTIN_IDS = new Set(CHANNELS.map((c) => c.id));
const MAX_MEMBERS = 500;
function getChannel(id) {
  const b = CH.get(id);
  if (b) return { id: b.id, name: b.name, desc: b.desc, private: false, builtin: true, ownerId: null };
  const r = db.prepare("SELECT * FROM chat_channels WHERE id = ?").get(String(id));
  return r ? { id: r.id, name: r.name, desc: r.description, private: !!r.is_private, builtin: false, ownerId: r.owner_id, createdAt: r.created_at } : null;
}
const memberRow = (chId, userId) => (userId ? db.prepare("SELECT * FROM chat_members WHERE channel_id = ? AND user_id = ?").get(chId, userId) : null);
const memberCount = (chId) => db.prepare("SELECT COUNT(*) c FROM chat_members WHERE channel_id = ?").get(chId).c;
const memberIds = (chId) => db.prepare("SELECT user_id FROM chat_members WHERE channel_id = ?").all(chId).map((r) => r.user_id);
// Moderators (Discord Moderator role, re-checked by attachAccess on every request) can manage any channel; others only their own.
const isMod = (user) => !!user?.access?.moderator;
const isOwnerOrStaff = (ch, user) => !!user && (isMod(user) || ch.ownerId === user.id);

/** Throws 404 when the channel doesn't exist or is private and you're not in it. write=true also needs membership. */
function access(req, id, { write = false } = {}) {
  const ch = getChannel(id);
  if (!ch) throw httpErr(404, "No such channel.");
  if (ch.builtin) return { ch, member: null };
  const member = memberRow(ch.id, req.user?.id);
  if (ch.private && !member) throw httpErr(404, "No such channel.");
  if (write && !member) throw httpErr(403, "Join this channel to post in it.");
  return { ch, member };
}
const channelShape = (c, extra = {}) => ({ id: c.id, name: c.name, desc: c.description ?? c.desc, private: !!(c.is_private ?? c.private), builtin: !!c.builtin, ...extra });

// ---------- live connections (each remembers who it is, so private channels stay private) ----------
const clients = new Map(); // res -> { userId }
function send(res, event) { try { res.write(`data: ${JSON.stringify(event)}\n\n`); } catch { clients.delete(res); } }
function broadcast(event, channelId) {
  const ch = channelId ? getChannel(channelId) : null;
  const allowed = ch && !ch.builtin && ch.private ? new Set(memberIds(ch.id)) : null;
  for (const [res, meta] of clients) if (!allowed || allowed.has(meta.userId)) send(res, event);
}
function notifyUser(userId, event) { for (const [res, meta] of clients) if (meta.userId === userId) send(res, event); }
setInterval(() => { for (const res of clients.keys()) { try { res.write(": ping\n\n"); } catch { clients.delete(res); } } }, 25_000).unref();

// ---------- shaping ----------
function reactionsFor(ids) {
  const out = new Map(ids.map((i) => [i, {}]));
  if (!ids.length) return out;
  const rows = db.prepare(`SELECT message_id, emoji, user_id FROM chat_reactions WHERE message_id IN (${ids.map(() => "?").join(",")}) ORDER BY rowid`).all(...ids);
  for (const r of rows) (out.get(r.message_id)[r.emoji] ||= []).push(r.user_id);
  return out;
}
const MSG_SQL = `SELECT m.id, m.channel, m.body, m.reply_to, m.created_at, u.id uid, u.handle, u.display_name, u.avatar, u.is_admin, u.discord_id, u.status, u.status_text, u.pronouns, u.banner, u.last_seen
  FROM chat_messages m JOIN users u ON u.id = m.user_id`;

function shape(rows) {
  const reacts = reactionsFor(rows.map((r) => r.id));
  const replyIds = [...new Set(rows.map((r) => r.reply_to).filter(Boolean))];
  const replies = new Map();
  if (replyIds.length) for (const r of db.prepare(`${MSG_SQL} WHERE m.id IN (${replyIds.map(() => "?").join(",")})`).all(...replyIds)) replies.set(r.id, r);
  return rows.map((r) => {
    const rep = r.reply_to ? replies.get(r.reply_to) : null;
    return {
      id: r.id, channel: r.channel, body: filterText(r.body).text, createdAt: r.created_at,
      user: publicUser({ id: r.uid, handle: r.handle, display_name: r.display_name, avatar: r.avatar, is_admin: r.is_admin, discord_id: r.discord_id, status: r.status, status_text: r.status_text, pronouns: r.pronouns, banner: r.banner, last_seen: r.last_seen }),
      replyTo: r.reply_to ? (rep ? { id: rep.id, name: rep.display_name, handle: rep.handle, body: filterText(rep.body).text.slice(0, 90) } : { id: r.reply_to, deleted: true }) : null,
      reactions: reacts.get(r.id) || {},
    };
  });
}
const one = (id) => shape([db.prepare(`${MSG_SQL} WHERE m.id = ?`).get(id)])[0];

// ---------- anti-spam ----------
const recent = new Map(); // userId -> [{t, body}]
function spamCheck(user, body) {
  const t = now();
  const list = (recent.get(user.id) || []).filter((x) => t - x.t < 20_000);
  if (list.length && t - list[list.length - 1].t < 1200) throw new Error("You're sending messages too fast.");
  if (list.length >= 6) throw new Error("Slow down — too many messages in a short time.");
  if (list.some((x) => x.body === body)) throw new Error("You just sent that already.");
  list.push({ t, body });
  if (recent.size > 2000) for (const [k, l] of recent) if (!l.length || t - l[l.length - 1].t > 20_000) recent.delete(k);
  recent.set(user.id, list);
}

const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    if (e.name === "Error") return res.status(400).json({ error: e.message });
    console.error(e); res.status(500).json({ error: "Something went wrong." });
  }
};

export function prepareMessage(user, raw) {
  let body = String(raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (!body) throw new Error("Write something first.");
  if (body.length > MAX_LEN) throw new Error(`Messages can be up to ${MAX_LEN} characters.`);
  if ((body.match(/\n/g) || []).length > 5) throw new Error("Too many line breaks.");
  if (body.length > 14 && body.replace(/[^A-Za-z]/g, "").length > 10 && body === body.toUpperCase()) throw new Error("Please don't shout — turn off caps lock.");
  const r = filterText(body, { links: true, contact: true, staff: !!user.is_admin });
  if (r.blocked) throw new Error("That message was blocked by the chat filter. Keep it kind, please.");
  body = r.text.trim();
  if (!body.replace(/\[(?:link removed|invite removed|hidden)\]|\*/g, "").trim()) throw new Error("Nothing left to send after filtering that message.");
  if ((body.match(/@[a-z0-9_.]{2,32}/gi) || []).length > 5) throw new Error("Too many mentions in one message.");
  return { body, changed: r.masked || r.stripped };
}

export const chatApi = Router();

const myChannels = (userId) => (userId ? db.prepare(`SELECT c.*, m.role, (SELECT COUNT(*) FROM chat_members x WHERE x.channel_id = c.id) AS members
  FROM chat_channels c JOIN chat_members m ON m.channel_id = c.id WHERE m.user_id = ? ORDER BY c.name COLLATE NOCASE`).all(userId).map((c) => channelShape(c, { role: c.role, members: c.members, ownerId: c.owner_id })) : []);
const MAX_OWNED = (u) => (u.is_admin ? 100 : 15);

chatApi.get("/channels", (req, res) => res.json({ builtin: [], mine: myChannels(req.user?.id), reactions: REACTIONS, maxOwned: req.user ? MAX_OWNED(req.user) : 0 }));

chatApi.get("/channels/:id", wrap((req, res) => {
  const { ch, member } = access(req, req.params.id);
  res.json({ channel: channelShape(ch, { members: ch.builtin ? undefined : memberCount(ch.id), ownerId: ch.ownerId, role: member?.role || null, joined: ch.builtin || !!member }) });
}));

// live stream (all channels; the browser filters by channel; private channel events only reach members)
chatApi.get("/stream", (req, res) => {
  if (clients.size > 800) return res.status(503).end();
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  res.write("retry: 3000\n\n");
  clients.set(res, { userId: req.user?.id || 0 });
  req.on("close", () => clients.delete(res));
});

// ----- create / browse / manage channels -----
const slug = (raw) => String(raw || "").toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
const createLog = new Map();

chatApi.post("/channels", requireUser, wrap((req, res) => {
  const u = req.user;
  const name = slug(req.body?.name);
  if (name.length < 2 || name.length > 24) throw new Error("Channel names are 2–24 letters, numbers or dashes.");
  cleanField(name.replace(/-/g, " "), "channel name", { max: 40, strict: true });
  const desc = cleanField(req.body?.description || "", "description", { max: 120, strict: true });
  const priv = 1;
  const owned = db.prepare("SELECT COUNT(*) c FROM chat_channels WHERE owner_id = ?").get(u.id).c;
  if (owned >= MAX_OWNED(u)) throw new Error(`You can own up to ${MAX_OWNED(u)} channels.`);
  const t = now(), log = (createLog.get(u.id) || []).filter((x) => t - x < 3600_000);
  if (log.length >= 3 && !u.is_admin) throw new Error("You're creating channels too quickly — try again later.");
  if (db.prepare("SELECT 1 FROM chat_channels WHERE name = ? AND owner_id = ?").get(name, u.id)) throw new Error("You already have a channel with that name.");
  if (createLog.size > 2000) for (const [k, l] of createLog) if (!l.length || t - l[l.length - 1] > 3600_000) createLog.delete(k);
  log.push(t); createLog.set(u.id, log);
  const id = `c-${crypto.randomBytes(5).toString("hex")}`;
  db.prepare("INSERT INTO chat_channels (id, name, description, owner_id, is_private, created_at) VALUES (?,?,?,?,?,?)").run(id, name, desc, u.id, priv, t);
  db.prepare("INSERT INTO chat_members (channel_id, user_id, role, joined_at) VALUES (?,?,?,?)").run(id, u.id, "owner", t);
  res.status(201).json({ channel: channelShape({ id, name, description: desc, is_private: priv }, { role: "owner", members: 1, ownerId: u.id }) });
}));

chatApi.patch("/channels/:id", requireUser, wrap((req, res) => {
  const { ch } = access(req, req.params.id);
  if (ch.builtin || !isOwnerOrStaff(ch, req.user)) throw httpErr(403, "Only the channel owner can change this.");
  const set = {};
  if (req.body?.name !== undefined) {
    const name = slug(req.body.name);
    if (name.length < 2 || name.length > 24) throw new Error("Channel names are 2–24 letters, numbers or dashes.");
    cleanField(name.replace(/-/g, " "), "channel name", { max: 40, strict: true });
    set.name = name;
  }
  if (req.body?.description !== undefined) set.description = cleanField(req.body.description, "description", { max: 120, strict: true });
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE chat_channels SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => set[k]), ch.id);
  const c = getChannel(ch.id);
  broadcast({ type: "channel_updated", channel: channelShape(c) }, c.id);
  res.json({ channel: channelShape(c) });
}));

chatApi.delete("/channels/:id", requireUser, wrap((req, res) => {
  const { ch } = access(req, req.params.id);
  if (ch.builtin || !isOwnerOrStaff(ch, req.user)) throw httpErr(403, "Only the channel owner can delete this.");
  broadcast({ type: "channel_deleted", id: ch.id }, ch.id);
  db.prepare("DELETE FROM chat_messages WHERE channel = ?").run(ch.id);
  db.prepare("DELETE FROM chat_channels WHERE id = ?").run(ch.id);
  res.json({ ok: true });
}));

chatApi.post("/channels/:id/join", requireUser, wrap((req, res) => {
  const { ch, member } = access(req, req.params.id);
  if (ch.builtin) return res.json({ ok: true });
  if (!member) throw httpErr(403, "Channels are invite-only — ask for an invite link.");
  if (!member) {
    if (memberCount(ch.id) >= MAX_MEMBERS) throw new Error("This channel is full.");
    db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, user_id, role, joined_at) VALUES (?,?,'member',?)").run(ch.id, req.user.id, now());
    broadcast({ type: "members_changed", channel: ch.id }, ch.id);
  }
  res.json({ ok: true, channel: channelShape(ch) });
}));

chatApi.post("/channels/:id/leave", requireUser, wrap((req, res) => {
  const { ch, member } = access(req, req.params.id);
  if (ch.builtin || !member) return res.json({ ok: true });
  if (member.role === "owner") throw new Error("Owners can't leave — delete the channel instead.");
  db.prepare("DELETE FROM chat_members WHERE channel_id = ? AND user_id = ?").run(ch.id, req.user.id);
  broadcast({ type: "members_changed", channel: ch.id }, ch.id);
  res.json({ ok: true });
}));

chatApi.get("/channels/:id/members", wrap((req, res) => {
  const { ch } = access(req, req.params.id);
  if (ch.builtin) return res.json({ members: [] });
  const rows = db.prepare("SELECT u.*, m.role FROM chat_members m JOIN users u ON u.id = m.user_id WHERE m.channel_id = ? AND u.banned = 0 ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, u.display_name COLLATE NOCASE LIMIT 500").all(ch.id);
  res.json({ members: rows.map((u) => ({ ...publicUser(u), role: u.role })), total: rows.length });
}));

chatApi.delete("/channels/:id/members/:handle", requireUser, wrap((req, res) => {
  const { ch } = access(req, req.params.id);
  if (ch.builtin || !isOwnerOrStaff(ch, req.user)) throw httpErr(403, "Only the channel owner can remove people.");
  const u = db.prepare("SELECT id FROM users WHERE handle = ?").get(req.params.handle);
  if (!u || u.id === ch.ownerId) throw httpErr(404, "Not found.");
  db.prepare("DELETE FROM chat_members WHERE channel_id = ? AND user_id = ?").run(ch.id, u.id);
  notifyUser(u.id, { type: "removed", channel: ch.id });
  broadcast({ type: "members_changed", channel: ch.id }, ch.id);
  res.json({ ok: true });
}));

// ----- invites -----
const inviteUrl = (code) => `/chat/invite/${code}`;
const inviteLive = (i) => i && (!i.expires_at || i.expires_at > now()) && (!i.max_uses || i.uses < i.max_uses);

chatApi.post("/channels/:id/invites", requireUser, wrap((req, res) => {
  const { ch, member } = access(req, req.params.id, { write: true });
  if (ch.builtin) throw new Error("Invite links are for custom channels.");
  if (db.prepare("SELECT COUNT(*) c FROM chat_invites WHERE channel_id = ?").get(ch.id).c >= 10) throw new Error("This channel already has 10 invite links — revoke one first.");
  const hours = [0, 1, 24, 168].includes(Number(req.body?.hours)) ? Number(req.body.hours) : 168;
  const maxUses = [0, 1, 5, 10, 25, 100].includes(Number(req.body?.maxUses)) ? Number(req.body.maxUses) : 0;
  const code = crypto.randomBytes(6).toString("base64url");
  db.prepare("INSERT INTO chat_invites (code, channel_id, created_by, max_uses, expires_at, created_at) VALUES (?,?,?,?,?,?)").run(code, ch.id, req.user.id, maxUses, hours ? now() + hours * 3600_000 : 0, now());
  res.status(201).json({ code, url: inviteUrl(code), maxUses, expiresAt: hours ? now() + hours * 3600_000 : 0 });
}));

chatApi.get("/channels/:id/invites", requireUser, wrap((req, res) => {
  const { ch } = access(req, req.params.id, { write: true });
  if (ch.builtin) return res.json({ invites: [] });
  const rows = db.prepare("SELECT i.*, u.handle FROM chat_invites i JOIN users u ON u.id = i.created_by WHERE i.channel_id = ? ORDER BY i.created_at DESC").all(ch.id);
  const mineOnly = !isOwnerOrStaff(ch, req.user);
  res.json({ invites: rows.filter((i) => !mineOnly || i.created_by === req.user.id).map((i) => ({ code: i.code, url: inviteUrl(i.code), uses: i.uses, maxUses: i.max_uses, expiresAt: i.expires_at, by: i.handle, live: inviteLive(i) })) });
}));

chatApi.delete("/invites/:code", requireUser, wrap((req, res) => {
  const i = db.prepare("SELECT * FROM chat_invites WHERE code = ?").get(req.params.code);
  if (!i) throw httpErr(404, "Not found.");
  const ch = getChannel(i.channel_id);
  if (i.created_by !== req.user.id && !isOwnerOrStaff(ch, req.user)) throw httpErr(403, "Not allowed.");
  db.prepare("DELETE FROM chat_invites WHERE code = ?").run(i.code);
  res.json({ ok: true });
}));

chatApi.get("/invites/:code", wrap((req, res) => {
  const i = db.prepare("SELECT * FROM chat_invites WHERE code = ?").get(String(req.params.code).slice(0, 32));
  const ch = i && getChannel(i.channel_id);
  if (!i || !ch) throw httpErr(404, "This invite link isn't valid.");
  const owner = db.prepare("SELECT display_name, handle FROM users WHERE id = ?").get(ch.ownerId);
  res.json({ channel: channelShape(ch, { members: memberCount(ch.id), owner: owner?.display_name }), valid: inviteLive(i), joined: !!memberRow(ch.id, req.user?.id) });
}));

chatApi.post("/invites/:code/join", requireUser, wrap((req, res) => {
  const i = db.prepare("SELECT * FROM chat_invites WHERE code = ?").get(String(req.params.code).slice(0, 32));
  const ch = i && getChannel(i.channel_id);
  if (!i || !ch) throw httpErr(404, "This invite link isn't valid.");
  if (!inviteLive(i)) throw httpErr(410, "This invite has expired or been used up.");
  if (!memberRow(ch.id, req.user.id)) {
    if (memberCount(ch.id) >= MAX_MEMBERS) throw new Error("This channel is full.");
    db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, user_id, role, joined_at) VALUES (?,?,'member',?)").run(ch.id, req.user.id, now());
    db.prepare("UPDATE chat_invites SET uses = uses + 1 WHERE code = ?").run(i.code);
    broadcast({ type: "members_changed", channel: ch.id }, ch.id);
  }
  res.json({ ok: true, channelId: ch.id });
}));

chatApi.get("/channels/:ch/messages", wrap((req, res) => {
  const { ch } = access(req, req.params.ch);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  let rows;
  if (req.query.after) rows = db.prepare(`${MSG_SQL} WHERE m.channel = ? AND m.id > ? ORDER BY m.id ASC LIMIT ?`).all(ch.id, Number(req.query.after), limit);
  else if (req.query.before) rows = db.prepare(`${MSG_SQL} WHERE m.channel = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`).all(ch.id, Number(req.query.before), limit).reverse();
  else rows = db.prepare(`${MSG_SQL} WHERE m.channel = ? ORDER BY m.id DESC LIMIT ?`).all(ch.id, limit).reverse();
  res.json({ messages: shape(rows), more: !req.query.after && rows.length === limit });
}));

chatApi.post("/channels/:ch/messages", requireUser, wrap((req, res) => {
  const { ch } = access(req, req.params.ch, { write: true });
  if ((req.user.chat_muted_until || 0) > now()) throw httpErr(403, `You're muted in chat for another ${Math.ceil((req.user.chat_muted_until - now()) / 60000)} minute(s).`);
  const { body, changed } = prepareMessage(req.user, req.body?.body);
  let replyTo = Number(req.body?.replyTo) || null;
  if (replyTo && !db.prepare("SELECT 1 FROM chat_messages WHERE id = ? AND channel = ?").get(replyTo, ch.id)) replyTo = null;
  const mentioned = [...new Set((body.match(/(?<![a-z0-9_.])@([a-z0-9_.]{2,32})/gi) || []).map((m) => m.slice(1).toLowerCase()))];
  for (const hd of mentioned) if (db.prepare("SELECT 1 FROM user_blocks b JOIN users u ON u.id = b.blocker_id WHERE u.handle = ? AND b.blocked_id = ?").get(hd, req.user.id)) throw new Error(`You can't mention @${hd}.`);
  spamCheck(req.user, body);
  const id = db.prepare("INSERT INTO chat_messages (channel, user_id, body, reply_to, created_at) VALUES (?,?,?,?,?)").run(ch.id, req.user.id, body, replyTo, now()).lastInsertRowid;
  for (const hd of mentioned.slice(0, 5)) {
    const u = db.prepare("SELECT id FROM users WHERE handle = ? AND banned = 0").get(hd);
    // Private channels only notify people who can actually read them.
    if (u && (ch.builtin || !ch.private || memberRow(ch.id, u.id))) notify(u.id, "mention", { actorId: req.user.id, ref: `m${id}`, url: `/chat/${ch.id}`, body: `mentioned you in #${ch.name}: ${snippet(body)}` });
  }
  const message = one(id);
  broadcast({ type: "message", message }, ch.id);
  res.status(201).json({ message, filtered: changed });
}));

chatApi.delete("/messages/:id", requireUser, wrap((req, res) => {
  const m = db.prepare("SELECT * FROM chat_messages WHERE id = ?").get(req.params.id);
  if (!m) throw httpErr(404, "Not found.");
  const ch = getChannel(m.channel);
  if (m.user_id !== req.user.id && !isMod(req.user) && !(ch && ch.ownerId === req.user.id)) throw httpErr(403, "Not allowed.");
  if (m.user_id !== req.user.id) {
    const target=db.prepare("SELECT id,handle FROM users WHERE id=?").get(m.user_id);
    const reason=String(req.body?.reason||(isMod(req.user)?"Message removed by a moderator.":"Message removed by channel owner.")).trim().slice(0,500);
    recordModerationAction({actor:req.user,target,targetHandle:target?.handle||"",action:"delete_message",targetType:"message",targetRef:String(m.id),reason},()=>db.prepare("DELETE FROM chat_messages WHERE id = ?").run(m.id));
  } else db.prepare("DELETE FROM chat_messages WHERE id = ?").run(m.id);
  broadcast({ type: "delete", channel: m.channel, id: m.id }, m.channel);
  res.json({ ok: true });
}));

function setReaction(req, res, on) {
  const m = db.prepare("SELECT * FROM chat_messages WHERE id = ?").get(req.params.id);
  const emoji = decodeURIComponent(req.params.emoji);
  if (!m) throw httpErr(404, "Not found.");
  access(req, m.channel, { write: true });
  if (!REACTIONS.includes(emoji)) throw new Error("That reaction isn't available.");
  if (on) {
    const n = db.prepare("SELECT COUNT(*) c FROM chat_reactions WHERE message_id = ? AND user_id = ?").get(m.id, req.user.id).c;
    if (n >= 5) throw new Error("You can add up to 5 reactions to a message.");
    db.prepare("INSERT OR IGNORE INTO chat_reactions (message_id, user_id, emoji) VALUES (?,?,?)").run(m.id, req.user.id, emoji);
  } else db.prepare("DELETE FROM chat_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?").run(m.id, req.user.id, emoji);
  const reactions = reactionsFor([m.id]).get(m.id);
  broadcast({ type: "reactions", channel: m.channel, id: m.id, reactions }, m.channel);
  res.json({ reactions });
}
chatApi.put("/messages/:id/reactions/:emoji", requireUser, wrap((req, res) => setReaction(req, res, true)));
chatApi.delete("/messages/:id/reactions/:emoji", requireUser, wrap((req, res) => setReaction(req, res, false)));

// moderation
chatApi.post("/mute/:handle", requireUser, requireModeratorRole, wrap((req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE handle = ?").get(req.params.handle);
  if (!u || u.is_admin || isStaffUser(u)) throw httpErr(404, "Not found.");
  const raw=req.body?.minutes==null||req.body.minutes===""?60:Number(req.body.minutes);
  const minutes=Number.isFinite(raw)?Math.min(7*24*60,Math.max(0,Math.trunc(raw))):60;
  const action=minutes?"mute":"unmute";
  recordModerationAction({
    actor:req.user,target:u,action,reason:String(req.body?.reason||"Chat conduct moderation.").trim().slice(0,500),
    durationMinutes:minutes||null,witnesses:req.body?.witnesses,
  },()=>db.prepare("UPDATE users SET chat_muted_until = ? WHERE id = ?").run(minutes ? now() + minutes * 60_000 : 0, u.id));
  res.json({ ok: true, minutes });
}));

setInterval(() => {
  for (const c of db.prepare("SELECT id FROM chat_channels").all()) db.prepare("DELETE FROM chat_messages WHERE channel = ? AND id <= COALESCE((SELECT id FROM chat_messages WHERE channel = ? ORDER BY id DESC LIMIT 1 OFFSET ?), 0)").run(c.id, c.id, KEEP_PER_CHANNEL);
  db.prepare("DELETE FROM chat_messages WHERE created_at < ?").run(now() - 30 * 86400_000);
  db.prepare("DELETE FROM chat_messages WHERE channel NOT IN (SELECT id FROM chat_channels)").run();
  db.prepare("DELETE FROM chat_invites WHERE expires_at > 0 AND expires_at < ?").run(now() - 86400_000);
}, 3600_000).unref();
