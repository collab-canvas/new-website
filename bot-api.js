import crypto from "node:crypto";
import express, { Router } from "express";
import { db, now } from "./db.js";
import { config } from "./config.js";
import { publicUser } from "./auth.js";
import * as B from "./boards.js";
import { ALL_TAGS, TAG_DESCRIPTIONS, normalizeTags } from "./tags.js";
import { sanitizeCanvas, canvasMeta } from "./sanitize.js";
import { previewSvg, contentBounds } from "./render.js";
import { saveImage } from "./uploads.js";
import { assertCleanText } from "./moderation.js";

export const botApi = Router();
botApi.use(express.json({ limit: "100kb" }));

function authBot(req, res, next) {
  const given = Buffer.from((req.headers.authorization || "").replace(/^Bot\s+/i, ""));
  const key = Buffer.from(config.botApiKey);
  if (!config.botApiKey || given.length !== key.length || !crypto.timingSafeEqual(given, key)) return res.status(401).json({ error: "Bad bot key." });
  next();
}
botApi.use(authBot);


const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    if (e.name === "Error") return res.status(400).json({ error: e.message });
    console.error(e); res.status(500).json({ error: "Something went wrong." });
  }
};
const unlinked = () => Object.assign(new Error("not_linked"), { status: 409, code: "not_linked" });
botApi.post("/heartbeat", wrap((req,res)=>{const id=String(req.body?.botId||"").trim().toLowerCase().replace(/[^a-z0-9_-]/g,"").slice(0,40),name=String(req.body?.name||id).trim().slice(0,60);if(!id)throw new Error("botId is required.");const details=String(req.body?.details||"").replace(/[<>]/g,"").slice(0,160);db.prepare("INSERT INTO bot_heartbeats(bot_id,bot_name,last_seen,details) VALUES(?,?,?,?) ON CONFLICT(bot_id) DO UPDATE SET bot_name=excluded.bot_name,last_seen=excluded.last_seen,details=excluded.details").run(id,name,now(),details);res.json({ok:true,receivedAt:now()});}));
const linkedUser = (discordId) => {
  const u = db.prepare("SELECT * FROM users WHERE discord_id = ?").get(String(discordId || ""));
  if (!u || u.banned) throw unlinked();
  return u;
};
const viewable = (id) => {
  const row = B.getBoardRow(id);
  if (!row || row.visibility === "private") throw Object.assign(new Error("Board not found."), { status: 404 });
  return row;
};
const withUrls = (c) => ({ ...c, url: `${config.siteUrl}/b/${c.id}`, coverUrl: c.cover ? `${config.siteUrl}${c.cover}` : null, owner: { ...c.owner, url: `${config.siteUrl}/u/${c.owner.handle}` } });

botApi.get("/tags", (_req, res) => res.json({ tags: ALL_TAGS, descriptions: TAG_DESCRIPTIONS }));

botApi.get("/boards", wrap((req, res) => {
  const { sort = "trending", tag, q, limit = 5, afterSeq } = req.query;
  res.json({ boards: B.listBoards({ sort: String(sort), tag, q, limit, afterSeq }).map(withUrls) });
}));

botApi.get("/boards/:id", wrap((req, res) => {
  const row = viewable(req.params.id);
  res.json({ board: withUrls(B.toCard(row)), previewUrl: `${config.siteUrl}/api/boards/${row.id}/preview.svg` });
}));

botApi.get("/random", wrap((_req, res) => {
  const row = db.prepare("SELECT id FROM boards WHERE visibility = 'public' ORDER BY RANDOM() LIMIT 1").get();
  if (!row) return res.json({ board: null });
  res.json({ board: withUrls(B.toCard(B.getBoardRow(row.id))) });
}));

botApi.get("/daily", wrap((_req, res) => {
  const rows = db.prepare("SELECT id FROM boards WHERE visibility = 'public' AND el_count > 0 ORDER BY seq").all();
  if (!rows.length) return res.json({ board: null });
  const day = Math.floor(Date.now() / 86400000);
  res.json({ board: withUrls(B.toCard(B.getBoardRow(rows[day % rows.length].id))) });
}));

botApi.get("/autocomplete/boards", wrap((req, res) => {
  const q = String(req.query.q || "").slice(0, 60);
  let boards;
  if (req.query.mine === "1") {
    const u = db.prepare("SELECT * FROM users WHERE discord_id = ?").get(String(req.query.discordId || ""));
    boards = u ? B.listBoards({ sort: "updated", ownerId: u.id, viewer: u, includeOwnPrivate: true, q, limit: 25 }) : [];
  } else if (req.query.following === "1") {
    const u = db.prepare("SELECT * FROM users WHERE discord_id = ?").get(String(req.query.discordId || ""));
    boards = u ? B.listBoards({ sort: "following", viewer: u, q, limit: 25 }) : [];
  } else boards = B.listBoards({ sort: q ? "top" : "trending", q, limit: 25 });
  res.json({ boards: boards.map((b) => ({ id: b.id, title: b.title })) });
}));

botApi.post("/boards", wrap((req, res) => {
  const user = linkedUser(req.body.discordId);
  const id = B.createBoard(user, { title: req.body.title, description: req.body.description, tags: req.body.tags, visibility: req.body.visibility || "public", lookingFor: req.body.lookingFor });
  res.status(201).json({ board: withUrls(B.toCard(B.getBoardRow(id))) });
}));

botApi.post("/boards/:id/comments", wrap((req, res) => {
  const user = linkedUser(req.body.discordId);
  const row = viewable(req.params.id);
  B.addComment(user, row.id, req.body.body, "discord");
  res.status(201).json({ ok: true, board: withUrls(B.toCard(B.getBoardRow(row.id))) });
}));

botApi.post("/boards/:id/follow", wrap((req, res) => {
  const user = linkedUser(req.body.discordId);
  const row = viewable(req.params.id);
  const followers = B.setFollow(user.id, row.id, req.body.on !== false);
  res.json({ followers, following: req.body.on !== false, board: withUrls(B.toCard(B.getBoardRow(row.id))) });
}));

botApi.post("/boards/:id/help", wrap((req, res) => {
  const user = linkedUser(req.body.discordId);
  const row = B.getBoardRow(req.params.id);
  if (!row || row.o_id !== user.id) throw Object.assign(new Error("You can only ask for help on your own boards."), { status: 403 });
  const q = String(req.body.question || "").trim().slice(0, 240);
  if (q.length < 3) throw new Error("Describe what you're stuck on.");
  assertCleanText(q, "question");
  const tags = normalizeTags([...JSON.parse(row.tags), "Needs Feedback"], 25);
  db.prepare("UPDATE boards SET looking_for = ?, tags = ?, updated_at = ? WHERE id = ?").run(q, JSON.stringify(tags), now(), row.id);
  res.json({ board: withUrls(B.toCard(B.getBoardRow(row.id))) });
}));

const DISCORD_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
botApi.post("/boards/:id/images", wrap(async (req, res) => {
  const user = linkedUser(req.body.discordId);
  const row = B.getBoardRow(req.params.id);
  if (!row || row.o_id !== user.id) throw Object.assign(new Error("You can only add images to your own boards."), { status: 403 });
  let u; try { u = new URL(String(req.body.url)); } catch { throw new Error("Bad attachment URL."); }
  if (u.protocol !== "https:" || !DISCORD_HOSTS.has(u.hostname)) throw new Error("Only Discord attachments can be imported.");
  const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("Couldn't download that attachment.");
  const buf = Buffer.from(await r.arrayBuffer());
  const { url } = await saveImage(user, row.id, buf);
  const els = JSON.parse(row.canvas);
  const b = contentBounds(els);
  const w0 = Number(req.body.width) || 400, h0 = Number(req.body.height) || 300;
  const w = Math.min(420, w0), h = Math.round((h0 / w0) * w);
  els.push({ id: Math.random().toString(36).slice(2, 12), t: "image", x: b ? Math.round(b.x + b.w + 40) : 0, y: b ? Math.round(b.y) : 0, w, h, src: url });
  const clean = sanitizeCanvas(els);
  const meta = canvasMeta(clean);
  db.prepare("UPDATE boards SET canvas = ?, el_count = ?, cover = ?, cover_ratio = ?, ratio = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(clean), meta.el_count, meta.cover, meta.cover_ratio, previewSvg(clean).ratio, now(), row.id);
  res.status(201).json({ board: withUrls(B.toCard(B.getBoardRow(row.id))) });
}));

botApi.get("/users/:discordId", wrap((req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE discord_id = ?").get(String(req.params.discordId));
  if (!u || u.banned) return res.json({ linked: false });
  res.json({ linked: true, user: { ...publicUser(u), url: `${config.siteUrl}/u/${u.handle}` }, stats: B.userStats(u.id) });
}));
botApi.get("/users/:discordId/boards", wrap((req, res) => {
  const u = linkedUser(req.params.discordId);
  res.json({ boards: B.listBoards({ sort: "updated", ownerId: u.id, viewer: u, includeOwnPrivate: true, limit: 10 }).map(withUrls) });
}));
botApi.get("/users/:discordId/following", wrap((req, res) => {
  const u = linkedUser(req.params.discordId);
  res.json({ boards: B.listBoards({ sort: "following", viewer: u, limit: 10 }).map(withUrls) });
}));
botApi.get("/handles/:handle", wrap((req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE handle = ?").get(String(req.params.handle).toLowerCase());
  if (!u || u.banned) throw Object.assign(new Error("Maker not found."), { status: 404 });
  res.json({ user: { ...publicUser(u), url: `${config.siteUrl}/u/${u.handle}` }, stats: B.userStats(u.id), boards: B.listBoards({ sort: "top", ownerId: u.id, limit: 3 }).map(withUrls) });
}));

botApi.get("/leaderboard", wrap((req, res) => {
  const by = req.query.by;
  const sql = {
    followers: `SELECT u.handle, u.display_name, u.avatar, COUNT(f.user_id) score FROM users u JOIN boards b ON b.owner_id = u.id AND b.visibility='public' JOIN follows f ON f.board_id = b.id GROUP BY u.id ORDER BY score DESC LIMIT 10`,
    boards: `SELECT u.handle, u.display_name, u.avatar, COUNT(b.id) score FROM users u JOIN boards b ON b.owner_id = u.id AND b.visibility='public' GROUP BY u.id ORDER BY score DESC LIMIT 10`,
    feedback: `SELECT u.handle, u.display_name, u.avatar, COUNT(c.id) score FROM users u JOIN comments c ON c.user_id = u.id GROUP BY u.id ORDER BY score DESC LIMIT 10`,
  }[by] || null;
  if (!sql) throw new Error("Unknown leaderboard.");
  res.json({ rows: db.prepare(sql).all().map((r) => ({ ...r, url: `${config.siteUrl}/u/${r.handle}` })) });
}));

botApi.get("/stats", (_req, res) => {
  res.json({
    boards: db.prepare("SELECT COUNT(*) c FROM boards WHERE visibility='public'").get().c,
    makers: db.prepare("SELECT COUNT(*) c FROM users").get().c,
    comments: db.prepare("SELECT COUNT(*) c FROM comments").get().c,
    follows: db.prepare("SELECT COUNT(*) c FROM follows").get().c,
  });
});

// Server feed settings (/setup in Discord)
botApi.get("/guilds/:id", (req, res) => {
  res.json({ guild: db.prepare("SELECT * FROM guilds WHERE guild_id = ?").get(req.params.id) || null });
});
botApi.put("/guilds/:id", wrap((req, res) => {
  const maxSeq = db.prepare("SELECT COALESCE(MAX(seq),0) m FROM boards").get().m;
  const ch = req.body.feedChannelId ? String(req.body.feedChannelId).slice(0, 30) : null;
  const tag = req.body.feedTag ? normalizeTags([req.body.feedTag])[0] || null : null;
  db.prepare("INSERT INTO guilds (guild_id, feed_channel_id, feed_tag, last_seq) VALUES (?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET feed_channel_id = excluded.feed_channel_id, feed_tag = excluded.feed_tag, last_seq = excluded.last_seq").run(req.params.id, ch, tag, maxSeq);
  res.json({ ok: true });
}));
// Returns new public boards per configured server and advances their cursor (at-most-once).
// Boards must be 5+ minutes old so creators have time to add content before they're announced.
botApi.get("/feed", wrap((_req, res) => {
  const out = [];
  const cutoff = now() - 5 * 60 * 1000;
  for (const g of db.prepare("SELECT * FROM guilds WHERE feed_channel_id IS NOT NULL").all()) {
    const boards = B.listBoards({ sort: "oldest", tag: g.feed_tag || undefined, afterSeq: g.last_seq, createdBefore: cutoff, limit: 5 });
    const eligibleMax = db.prepare("SELECT COALESCE(MAX(seq),0) m FROM boards WHERE seq > ? AND created_at <= ?").get(g.last_seq, cutoff).m;
    const newSeq = boards.length >= 5 ? boards[boards.length - 1].seq : eligibleMax;
    if (newSeq > g.last_seq) db.prepare("UPDATE guilds SET last_seq = ? WHERE guild_id = ?").run(newSeq, g.guild_id);
    if (boards.length) out.push({ guildId: g.guild_id, channelId: g.feed_channel_id, boards: boards.map(withUrls) });
  }
  res.json({ feeds: out });
}));
