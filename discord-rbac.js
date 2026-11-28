// Discord role-based access for the Staff and Moderator panels. No bot is needed.
//
// How it works: signing in with Discord asks for the `identify` and `guilds.members.read` scopes. The member's OWN token can
// read their member record in one guild (GET /users/@me/guilds/{guild.id}/member), which lists their real role IDs. We compare
// those IDs against the configured Staff and Moderator role IDs. Nothing is ever decided from names.
//
// - Tokens stay on the server (encrypted at rest, never sent to the browser) and are refreshed when they expire.
// - Roles are re-checked on every panel visit and at most TTL_MS old on every protected request, so a removed role stops working
//   within seconds. If Discord itself is down we keep the last good answer for GRACE_MS, then deny.
// - Admins (ADMIN_DISCORD_IDS) keep access to both panels.
import crypto from "node:crypto";
import { config } from "./config.js";
import { db, now } from "./db.js";

const API = "https://discord.com/api/v10";
const TTL_MS = 30_000;            // how old a role check may be on protected requests
const BACKGROUND_MS = 10 * 60_000; // ordinary members are re-checked in the background this often (keeps menu links accurate)
const GRACE_MS = 5 * 60_000;      // keep the last good answer this long if Discord can't be reached
const SNOWFLAKE = /^\d{15,25}$/;

db.exec(`
CREATE TABLE IF NOT EXISTS discord_tokens (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_enc TEXT NOT NULL, refresh_enc TEXT, expires_at INTEGER NOT NULL, scope TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS discord_access (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  member INTEGER NOT NULL DEFAULT 0, staff INTEGER NOT NULL DEFAULT 0, moderator INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unknown', checked_at INTEGER NOT NULL DEFAULT 0, last_ok_at INTEGER NOT NULL DEFAULT 0
);`);
if (!db.prepare("PRAGMA table_info(discord_access)").all().some((c) => c.name === "tester")) db.exec("ALTER TABLE discord_access ADD COLUMN tester INTEGER NOT NULL DEFAULT 0");

const { guildId, staffRoleId, moderatorRoleId, testerRoleId } = config.discord;
export const rbacConfigured = () => SNOWFLAKE.test(guildId) && SNOWFLAKE.test(staffRoleId) && SNOWFLAKE.test(moderatorRoleId) && !!(config.discord.clientId && config.discord.clientSecret);
if (!SNOWFLAKE.test(guildId) || !SNOWFLAKE.test(staffRoleId) || !SNOWFLAKE.test(moderatorRoleId)) console.warn("⚠  DISCORD_GUILD_ID / DISCORD_STAFF_ROLE_ID / DISCORD_MODERATOR_ROLE_ID are not valid IDs — Staff and Moderator panels are closed to everyone except admins.");

// ---------- token storage (AES-256-GCM) ----------
const key = crypto.scryptSync(config.discord.tokenKey || config.discord.clientSecret || "collabcanvas-dev-only", "cc-discord-token-v1", 32);
const seal = (text) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv); const ct = Buffer.concat([c.update(String(text), "utf8"), c.final()]); return ["v1", iv, c.getAuthTag(), ct].map((x) => (Buffer.isBuffer(x) ? x.toString("base64url") : x)).join("."); };
const unseal = (blob) => { try { const [v, iv, tag, ct] = String(blob).split("."); if (v !== "v1") return null; const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url")); d.setAuthTag(Buffer.from(tag, "base64url")); return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8"); } catch { return null; } };

/** Stores the token response from Discord's /oauth2/token (authorization_code or refresh_token grant). */
export function saveTokens(userId, t) {
  if (!t?.access_token) return false;
  const old = db.prepare("SELECT refresh_enc FROM discord_tokens WHERE user_id=?").get(userId);
  db.prepare(`INSERT INTO discord_tokens (user_id, access_enc, refresh_enc, expires_at, scope, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET access_enc=excluded.access_enc, refresh_enc=excluded.refresh_enc, expires_at=excluded.expires_at, scope=excluded.scope, updated_at=excluded.updated_at`)
    .run(userId, seal(t.access_token), t.refresh_token ? seal(t.refresh_token) : old?.refresh_enc || null, now() + Math.max(60, Number(t.expires_in) || 604800) * 1000, String(t.scope || ""), now());
  return true;
}
const readTokens = (userId) => {
  const r = db.prepare("SELECT * FROM discord_tokens WHERE user_id=?").get(userId);
  if (!r) return null;
  const access = unseal(r.access_enc); if (!access) return null;
  return { access, refresh: r.refresh_enc ? unseal(r.refresh_enc) : null, expiresAt: r.expires_at, scope: r.scope };
};
const dropTokens = (userId) => db.prepare("DELETE FROM discord_tokens WHERE user_id=?").run(userId);

// ---------- Discord calls ----------
class Transient extends Error {}   // network error, 429 or 5xx: Discord's problem, not the user's

async function refreshTokens(userId, tok) {
  if (!tok.refresh) return null;
  let r;
  try {
    r = await fetch(`${API}/oauth2/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ client_id: config.discord.clientId, client_secret: config.discord.clientSecret, grant_type: "refresh_token", refresh_token: tok.refresh }) });
  } catch { throw new Transient("token endpoint unreachable"); }
  if (r.status === 429 || r.status >= 500) throw new Transient(`token endpoint ${r.status}`);
  if (!r.ok) { dropTokens(userId); return null; }          // revoked or expired refresh token: the user must sign in again
  const j = await r.json().catch(() => ({}));
  if (!saveTokens(userId, j)) { dropTokens(userId); return null; }
  return readTokens(userId);
}

/** Returns { kind: "ok", member } | "not_member" | "unauthorized" | "scope". Throws Transient on Discord trouble. */
async function fetchMember(access) {
  let r;
  try { r = await fetch(`${API}/users/@me/guilds/${guildId}/member`, { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(8000) }); }
  catch { throw new Transient("Discord unreachable"); }
  if (r.status === 200) return { kind: "ok", member: await r.json() };
  if (r.status === 404) return { kind: "not_member" };       // Unknown Member / Unknown Guild
  if (r.status === 401) return { kind: "unauthorized" };
  if (r.status === 403) return { kind: "scope" };            // token lacks guilds.members.read
  if (r.status === 429 || r.status >= 500) throw new Transient(`Discord ${r.status}`);
  throw new Transient(`Discord ${r.status}`);
}

// ---------- the check ----------
const getRow = (userId) => db.prepare("SELECT * FROM discord_access WHERE user_id=?").get(userId);
function writeRow(userId, v) {
  db.prepare(`INSERT INTO discord_access (user_id, member, staff, moderator, tester, status, checked_at, last_ok_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET member=excluded.member, staff=excluded.staff, moderator=excluded.moderator, tester=excluded.tester, status=excluded.status, checked_at=excluded.checked_at, last_ok_at=excluded.last_ok_at`)
    .run(userId, v.member ? 1 : 0, v.staff ? 1 : 0, v.moderator ? 1 : 0, v.tester ? 1 : 0, v.status, now(), v.ok ? now() : (getRow(userId)?.last_ok_at || 0));
}

async function runCheck(userId) {
  const u = db.prepare("SELECT discord_id FROM users WHERE id=?").get(userId);
  if (!u?.discord_id) return writeRow(userId, { status: "no_discord" });
  if (!rbacConfigured()) return writeRow(userId, { status: "error" });
  try {
    let tok = readTokens(userId);
    if (!tok) return writeRow(userId, { status: "reauth" });
    if (tok.expiresAt < now() + 60_000) { tok = await refreshTokens(userId, tok); if (!tok) return writeRow(userId, { status: "reauth" }); }
    let res = await fetchMember(tok.access);
    if (res.kind === "unauthorized") {                       // token was revoked or expired early: refresh once and retry
      tok = await refreshTokens(userId, tok); if (!tok) return writeRow(userId, { status: "reauth" });
      res = await fetchMember(tok.access);
    }
    if (res.kind === "unauthorized" || res.kind === "scope") { dropTokens(userId); return writeRow(userId, { status: "reauth" }); }
    if (res.kind === "not_member") return writeRow(userId, { status: "not_member", ok: true });
    const m = res.member;
    if (String(m?.user?.id) !== String(u.discord_id)) { dropTokens(userId); return writeRow(userId, { status: "reauth" }); }   // token belongs to someone else
    const roles = Array.isArray(m.roles) ? m.roles.map(String) : [];
    return writeRow(userId, { member: true, staff: roles.includes(staffRoleId), moderator: roles.includes(moderatorRoleId), tester: SNOWFLAKE.test(testerRoleId) && roles.includes(testerRoleId), status: "ok", ok: true });
  } catch (e) {
    if (!(e instanceof Transient)) console.error("Discord role check failed:", e?.message);
    else console.warn("Discord role check could not complete:", e.message);
    const prev = getRow(userId);
    if (prev && prev.last_ok_at && now() - prev.last_ok_at < GRACE_MS) return writeRow(userId, { member: prev.member, staff: prev.staff, moderator: prev.moderator, tester: prev.tester, status: prev.status === "error" ? "ok" : prev.status });   // short grace during a Discord outage
    return writeRow(userId, { status: "error" });
  }
}

const inflight = new Map();
/** Re-checks a user's Discord roles (deduplicated). `force` ignores the freshness window. */
export function ensureFresh(userId, { force = false } = {}) {
  const row = getRow(userId);
  if (!force && row && now() - row.checked_at < TTL_MS) return Promise.resolve();
  if (!inflight.has(userId)) inflight.set(userId, runCheck(userId).catch((e) => console.error("Role check crashed:", e?.message)).finally(() => inflight.delete(userId)));
  return inflight.get(userId);
}

// ---------- reading the result ----------
/** What this user may open right now (uses the latest check; admins always may). */
export function accessOf(user) {
  if (!user) return { staff: false, moderator: false, tester: false, status: "anonymous" };
  if (user.is_admin) return { staff: true, moderator: true, tester: true, status: "admin" };
  const r = getRow(user.id);
  if (!r) return { staff: false, moderator: false, tester: false, status: "unknown" };
  return { staff: !!r.staff, moderator: !!r.moderator, tester: !!r.tester, status: r.status };
}
/** Last known roles of any user, for protections and badges (e.g. "staff can't be muted"). Not used to grant access. */
export function knownRoles(userOrId) {
  const id = typeof userOrId === "object" ? userOrId?.id : userOrId;
  const r = id ? getRow(id) : null;
  return { staff: !!r?.staff, moderator: !!r?.moderator, tester: !!r?.tester };
}
export const hasKnownRole = (u) => !!u && (!!u.is_admin || knownRoles(u).staff || knownRoles(u).moderator);

const WHY = {
  not_member: ["not_member", "You need to be a member of the CollabCanvas Discord server to open this."],
  reauth: ["reauth", "Sign in with Discord again so we can check your server roles."],
  no_discord: ["no_discord", "Link or sign in with your Discord account to open this."],
  error: ["discord_unavailable", "We couldn't reach Discord to verify your role. Please try again in a moment."],
  unknown: ["reauth", "Sign in with Discord again so we can check your server roles."],
};
export const denial = (status, label) => (status === "ok" ? { code: "missing_role", error: `Your Discord account doesn't have the ${label} role.` } : { code: (WHY[status] || WHY.unknown)[0], error: (WHY[status] || WHY.unknown)[1] });

/** Sets req.user.access for every request. Only people who already hold a role are re-checked inline when stale. */
export async function attachAccess(req, _res, next) {
  try {
    const u = req.user;
    if (u && !u.is_admin) {
      const r = getRow(u.id);
      if (r && (r.staff || r.moderator || r.tester)) await ensureFresh(u.id);
      else if (!r || now() - r.checked_at > BACKGROUND_MS) void ensureFresh(u.id, { force: true });   // background: keeps menu links right
    }
    if (u) u.access = accessOf(u);
  } catch (e) { console.error("attachAccess:", e?.message); }
  next();
}

const gate = (kind, label, { force = false } = {}) => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: "Please sign in to do that.", code: "signin" });
  if (!req.user.is_admin) await ensureFresh(req.user.id, { force });
  const a = accessOf(req.user); req.user.access = a;
  if (a[kind]) return next();
  const d = denial(a.status, label);
  res.status(d.code === "discord_unavailable" ? 503 : 403).json(d);
};
/** Staff-only / Moderator-only middleware. `*Entry` forces a fresh Discord check (use on the panel's first request). */
export const requireStaffRole = gate("staff", "Staff");
export const requireModeratorRole = gate("moderator", "Moderator");
export const requireStaffEntry = gate("staff", "Staff", { force: true });
export const requireModeratorEntry = gate("moderator", "Moderator", { force: true });
/** Early access: guards unreleased features. Holders of the Discord Tester role (and admins) pass. */
export const requireTesterRole = gate("tester", "Tester");
export const requireEarlyAccess = requireTesterRole;
/** Reports are visible to both panels. */
export const requireStaffOrModerator = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: "Please sign in to do that.", code: "signin" });
  if (!req.user.is_admin) await ensureFresh(req.user.id);
  const a = accessOf(req.user); req.user.access = a;
  if (a.staff || a.moderator) return next();
  const d = denial(a.status, "Staff or Moderator");
  res.status(d.code === "discord_unavailable" ? 503 : 403).json(d);
};

export const accessList = () => db.prepare("SELECT u.handle, u.display_name name, u.avatar, a.staff, a.moderator, a.tester, a.status, a.checked_at checkedAt FROM discord_access a JOIN users u ON u.id=a.user_id WHERE a.staff=1 OR a.moderator=1 OR a.tester=1 ORDER BY u.handle").all().map((r) => ({ ...r, staff: !!r.staff, moderator: !!r.moderator, tester: !!r.tester }));
export const rbacSummary = () => ({ configured: rbacConfigured(), guildId, staffRoleId, moderatorRoleId, testerRoleId });
