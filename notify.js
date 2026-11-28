// Inbox: per-user notifications plus admin security alerts.
// Everything here is best-effort: a failed notification must never break the action that caused it.
import crypto from "node:crypto";
import { Router } from "express";
import { db, now } from "./db.js";

const DAY = 86_400_000;
const KEEP_NOTIFICATIONS = 90 * DAY, KEEP_LOGINS = 30 * DAY, MAX_PER_USER = 300;

db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ref TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'info',
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, id DESC);
-- One notification per (person, kind, actor, thing): liking, unliking and liking again doesn't stack up.
CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_dedupe ON notifications(user_id, kind, COALESCE(actor_id, 0), ref);
-- Sign-in history for new-device alerts. Only a keyed hash of the network address is stored, never the address itself.
CREATE TABLE IF NOT EXISTS login_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  net_hash TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_user ON login_events(user_id, net_hash);
`);

function prune() {
  try {
    db.prepare("DELETE FROM notifications WHERE created_at < ?").run(now() - KEEP_NOTIFICATIONS);
    db.prepare("DELETE FROM login_events WHERE created_at < ?").run(now() - KEEP_LOGINS);
  } catch { /* best effort */ }
}
prune();
setInterval(prune, DAY).unref();

const clip = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
export const snippet = (s, n = 90) => clip(s, n);

/** Send one notification. Skips yourself, banned people and anyone who has blocked (or been blocked by) the actor. */
export function notify(userId, kind, { actorId = null, ref = "", body = "", url = "", severity = "info" } = {}) {
  try {
    if (!userId || userId === actorId) return;
    const target = db.prepare("SELECT banned FROM users WHERE id = ?").get(userId);
    if (!target || target.banned) return;
    if (actorId && db.prepare("SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)").get(userId, actorId, actorId, userId)) return;
    const r = db.prepare("INSERT OR IGNORE INTO notifications (user_id, kind, actor_id, ref, body, url, severity, created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(userId, kind, actorId, String(ref), clip(body, 240), url, severity, now());
    if (r.changes && Math.random() < 0.1) db.prepare("DELETE FROM notifications WHERE user_id = ? AND id NOT IN (SELECT id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ?)").run(userId, userId, MAX_PER_USER);
  } catch (e) { console.warn("notify failed:", e?.message); }
}

/** Admin-only alerts. `ref` should include a time bucket so a flood only produces one alert per window. */
export function notifyAdmins(kind, opts = {}) {
  try {
    for (const a of db.prepare("SELECT id FROM users WHERE is_admin = 1 AND banned = 0").all()) notify(a.id, kind, { severity: "warn", ...opts });
  } catch (e) { console.warn("notifyAdmins failed:", e?.message); }
}
const hourBucket = () => Math.floor(now() / 3_600_000);

/* ------------------------------------------------------------------ sign-in monitoring */

function pepper() {
  let row = db.prepare("SELECT value FROM settings WHERE key = 'net_pepper'").get();
  if (!row) { const v = crypto.randomBytes(32).toString("hex"); db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('net_pepper', ?)").run(v); row = db.prepare("SELECT value FROM settings WHERE key = 'net_pepper'").get(); }
  return row.value;
}
const netHash = (req) => crypto.createHmac("sha256", pepper()).update(String(req.ip || "")).digest("hex").slice(0, 32);

/** "Chrome on Windows" — coarse on purpose. */
function deviceLabel(ua = "") {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "a browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "an unknown system";
  return `${browser} on ${os}`;
}

/** Call after a successful sign-in. Warns the person, and the admins if it is an admin or staff account. */
export function recordLogin(req, user, provider = "") {
  try {
    const h = netHash(req), device = deviceLabel(req.get("user-agent") || "");
    const seenAny = db.prepare("SELECT 1 FROM login_events WHERE user_id = ?").get(user.id);
    const seenNet = db.prepare("SELECT 1 FROM login_events WHERE user_id = ? AND net_hash = ?").get(user.id, h);
    db.prepare("INSERT INTO login_events (user_id, net_hash, device, provider, created_at) VALUES (?,?,?,?,?)").run(user.id, h, device, provider, now());
    if (!seenAny || seenNet) return;   // first sign-in we have on record, or a network this account has used before
    const via = provider ? ` via ${provider[0].toUpperCase()}${provider.slice(1)}` : "";
    const bucket = `${h}:${Math.floor(now() / DAY)}`;
    notify(user.id, "security", { ref: bucket, severity: "warn", url: "/settings?tab=accounts", body: `New sign-in from ${device}${via} on a network we haven't seen before. If this wasn't you, change your ${provider || "sign-in"} password and unlink accounts you don't recognise.` });
    if (user.is_admin) notifyAdmins("alert_admin_login", { ref: `${user.id}:${bucket}`, severity: "critical", url: "/admin", body: `Admin @${user.handle} signed in from a new network (${device}${via}).` });
    else if (db.prepare("SELECT 1 FROM staff_users WHERE user_id = ?").get(user.id)) notifyAdmins("alert_staff_login", { ref: `${user.id}:${bucket}`, url: "/admin#people", body: `Staff member @${user.handle} signed in from a new network (${device}${via}).` });
  } catch (e) { console.warn("recordLogin failed:", e?.message); }
}

const failures = new Map();   // network hash -> recent failure timestamps
/** Call when a sign-in fails or a banned account tries to sign in. */
export function recordLoginProblem(req, kind, user = null) {
  try {
    if (kind === "banned" && user) {
      notifyAdmins("alert_banned_login", { ref: `${user.id}:${hourBucket()}`, url: "/admin#people", body: `Banned account @${user.handle} tried to sign in.` });
      return;
    }
    const h = netHash(req), t = now();
    const list = (failures.get(h) || []).filter((x) => t - x < 10 * 60_000);
    list.push(t); failures.set(h, list);
    if (failures.size > 5000) for (const [k, v] of failures) if (t - v[v.length - 1] > 10 * 60_000) failures.delete(k);
    if (list.length >= 5) notifyAdmins("alert_failed_logins", { ref: `${h}:${hourBucket()}`, severity: "critical", url: "/admin#service", body: `${list.length} failed sign-ins in 10 minutes from one network (${deviceLabel(req.get("user-agent") || "")}). Possible automated attack.` });
  } catch (e) { console.warn("recordLoginProblem failed:", e?.message); }
}

/** Call after a report is filed: tells admins, and raises an alert if one target keeps being reported. */
export function noteReport(reportId, type, targetId, reporter) {
  notifyAdmins("report", { ref: String(reportId), severity: "info", actorId: reporter?.id || null, url: "/admin#reports", body: `reported a ${type}.` });
  try {
    const n = db.prepare("SELECT COUNT(DISTINCT reporter_id) c FROM reports WHERE target_type = ? AND target_id = ? AND resolved = 0 AND created_at > ?").get(type, String(targetId), now() - DAY).c;
    if (n >= 3) notifyAdmins("alert_reports", { ref: `${type}:${targetId}:${Math.floor(now() / DAY)}`, severity: "critical", url: "/admin#reports", body: `A ${type} has been reported by ${n} different people in 24 hours.` });
  } catch { /* best effort */ }
}

/* ------------------------------------------------------------------ API */

export const unreadCount = (userId) => db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND read_at IS NULL").get(userId).c;
const alertCount = (userId) => db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND read_at IS NULL AND severity != 'info'").get(userId).c;

// Mounted under /api, which already rejects signed-out requests.
export const inboxApi = Router();

inboxApi.get("/count", (req, res) => res.json({ unread: unreadCount(req.user.id), alerts: alertCount(req.user.id) }));

inboxApi.get("/", (req, res) => {
  const filter = ["unread", "alerts"].includes(req.query.filter) ? req.query.filter : "all";
  const limit = Math.min(60, Math.max(1, Number(req.query.limit) || 30));
  const before = Number(req.query.before) || 0;
  const where = ["n.user_id = ?"], args = [req.user.id];
  if (filter === "unread") where.push("n.read_at IS NULL");
  if (filter === "alerts") where.push("n.severity != 'info'");
  if (before) { where.push("n.id < ?"); args.push(before); }
  const rows = db.prepare(
    `SELECT n.id, n.kind, n.body, n.url, n.severity, n.created_at, n.read_at, n.ref, u.handle, u.display_name, u.avatar
     FROM notifications n LEFT JOIN users u ON u.id = n.actor_id WHERE ${where.join(" AND ")} ORDER BY n.id DESC LIMIT ?`,
  ).all(...args, limit + 1);
  const more = rows.length > limit;
  res.json({
    items: rows.slice(0, limit).map((r) => ({ id: r.id, kind: r.kind, body: r.body, url: r.url, severity: r.severity, createdAt: r.created_at, read: !!r.read_at, ref: r.ref, actor: r.handle ? { handle: r.handle, name: r.display_name, avatar: r.avatar } : null })),
    more, unread: unreadCount(req.user.id), alerts: alertCount(req.user.id),
  });
});

inboxApi.post("/read", (req, res) => {
  const t = now();
  if (req.body?.all) db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(t, req.user.id);
  else {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, 100);
    for (const id of ids) db.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL").run(t, id, req.user.id);
  }
  res.json({ ok: true, unread: unreadCount(req.user.id), alerts: alertCount(req.user.id) });
});

inboxApi.delete("/:id", (req, res) => {
  db.prepare("DELETE FROM notifications WHERE id = ? AND user_id = ?").run(Number(req.params.id), req.user.id);
  res.json({ ok: true, unread: unreadCount(req.user.id), alerts: alertCount(req.user.id) });
});

inboxApi.delete("/", (req, res) => {
  db.prepare("DELETE FROM notifications WHERE user_id = ? AND read_at IS NOT NULL").run(req.user.id);
  res.json({ ok: true, unread: unreadCount(req.user.id), alerts: alertCount(req.user.id) });
});
