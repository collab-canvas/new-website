import crypto from "node:crypto";
import { Router } from "express";
import { db, now, FOUNDER_IDS } from "./db.js";
import { config, PLANS } from "./config.js";
import { filterText } from "./filter.js";
import { recordLogin, recordLoginProblem } from "./notify.js";
import { saveTokens, ensureFresh, accessOf, hasKnownRole } from "./discord-rbac.js";

const SESSION_MS = 30 * 24 * 3600 * 1000;
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore malformed cookie */ } }
  }
  return out;
}
function setCookie(res, name, value, maxAgeMs) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax", "Priority=High", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (config.prod) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}
const clearCookie = (res, name) => setCookie(res, name, "", 0);

export const activePlan = () => "free";
export const limitsFor = (u) => PLANS[activePlan(u)] || PLANS.free;

// ---- Test mode: when on, only staff and invited testers can use the site ----
export function testModeOn() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'test_mode'").get();
  return row ? row.value === "1" : config.testMode;
}
export const testModeIsOverridden = () => !!db.prepare("SELECT 1 FROM settings WHERE key = 'test_mode'").get();
export const setTestMode = (on) => db.prepare("INSERT INTO settings (key, value) VALUES ('test_mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? "1" : "0");
const canTest = (u) => !!u && (!!u.is_admin || !!u.is_tester);
const isInvited = (provider, pid) => config.testerIds.has(`${provider}:${String(pid).toLowerCase()}`) || !!db.prepare("SELECT 1 FROM testers WHERE provider = ? AND provider_id = ?").get(provider, String(pid));
function mayEnterTestMode(provider, column, pid) {
  const existing = db.prepare(`SELECT is_admin, is_tester FROM users WHERE ${column} = ?`).get(pid);
  if (canTest(existing)) return true;
  if (provider === "discord" && config.adminDiscordIds.includes(pid)) return true;
  if (provider === "roblox" && config.adminRobloxIds.includes(pid)) return true;
  return isInvited(provider, pid);
}

const STATUSES = ["online", "idle", "dnd", "invisible"];
export const BANNERS = ["aurora", "sunset", "ocean", "forest", "berry", "slate", "gold", "candy"];
const PRESENCE_MS = 5 * 60 * 1000;

/** What other people see: online / idle / dnd / offline (invisible looks offline; stale sessions look offline). */
export function presenceOf(u) {
  if (u.last_seen === undefined) return null;
  if (u.status === "invisible" || !u.last_seen || now() - u.last_seen > PRESENCE_MS) return "offline";
  return STATUSES.includes(u.status) ? u.status : "online";
}

// "Staff" here means: holds the Discord Staff or Moderator role (last known), or is an admin. Used for badges and for protecting
// those people from being muted/blocked. It never grants access by itself; the panels use requireStaffRole / requireModeratorRole.
export const isStaffId = (id) => hasKnownRole({ id });
export const resetStaffCache = () => {};
export const isStaffUser = (u) => hasKnownRole(u);

export function publicUser(u, { self = false } = {}) {
  if (!u) return null;
  const base = {
    id: u.id, handle: u.handle, name: u.display_name, avatar: u.avatar, bio: u.bio, supportUrl: u.support_url, createdAt: u.created_at,
    staff: u.is_admin === undefined ? undefined : !!u.is_admin || isStaffId(u.id),
    founder: u.discord_id !== undefined ? FOUNDER_IDS.has(String(u.discord_id)) : undefined,
    pronouns: u.pronouns || "", location: u.location || "", banner: u.banner || "aurora",
    presence: presenceOf(u), statusText: u.status === "invisible" && !self ? "" : u.status_text || "",
    roblox: u.roblox_id ? { id: u.roblox_id, name: u.roblox_name || null, url: `https://www.roblox.com/users/${encodeURIComponent(u.roblox_id)}/profile` } : null,
    discord: u.discord_id !== undefined ? !!u.discord_id : undefined,
    google: u.google_id !== undefined ? !!u.google_id : undefined,
    github: u.github_id ? { id: u.github_id, name: u.github_name || null, url: u.github_name ? `https://github.com/${encodeURIComponent(u.github_name)}` : null } : null,
  };
  if (self) {
    let prefs = {}; try { prefs = JSON.parse(u.prefs || "{}"); } catch { /* ignore */ }
    Object.assign(base, { isAdmin: !!u.is_admin, isStaff: accessOf(u).staff, isModerator: accessOf(u).moderator, isTester: accessOf(u).tester, blocked: db.prepare("SELECT u.id, u.handle, u.display_name name, u.avatar FROM user_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ?").all(u.id), tester: canTest(u), limits: limitsFor(u), discordId: u.discord_id, status: STATUSES.includes(u.status) ? u.status : "online", prefs, muted: (u.chat_muted_until || 0) > now() ? u.chat_muted_until : 0, privateAccount: !!u.private_account, onboardingComplete: u.onboarding_complete === undefined ? true : !!u.onboarding_complete });
  }
  return base;
}
export { STATUSES };

export function attachUser(req, _res, next) {
  const token = parseCookies(req).cc_session;
  req.user = null;
  if (token) {
    const row = db
      .prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
      .get(sha(token), now());
    if (row && !row.banned && (!testModeOn() || canTest(row))) {
      req.user = row;
      if (now() - (row.last_seen || 0) > 60_000) { db.prepare("UPDATE users SET last_seen = ? WHERE id = ?").run(now(), row.id); row.last_seen = now(); }
    }
  }
  next();
}
export const requireUser = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: "Please sign in to do that." });
export const requireAdmin = (req, res, next) =>
  req.user?.is_admin ? next() : res.status(403).json({ error: "Admins only." });

// CSRF guard: needs the custom header (browsers can't send it cross-site without a CORS preflight)
// AND the request must come from this site (Origin / Sec-Fetch-Site), so a stolen header trick can't bypass it.
export function csrfGuard(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite && !["same-origin", "same-site", "none"].includes(fetchSite)) return res.status(403).json({ error: "Blocked request." });
  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === req.headers.host || new URL(origin).origin === new URL(config.siteUrl).origin; } catch { ok = false; }
    if (!ok) return res.status(403).json({ error: "Blocked request." });
  }
  if (req.headers["x-requested-with"] === "cc") return next();
  res.status(403).json({ error: "Blocked request." });
}

function discordAvatar(d) {
  if (d.avatar) return `https://cdn.discordapp.com/avatars/${d.id}/${d.avatar}.${d.avatar.startsWith("a_") ? "gif" : "png"}?size=128`;
  const idx = Number((BigInt(d.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
}

const safeName = (raw, fallback) => {
  const r = filterText(String(raw || "").trim().slice(0, 60));
  return r.blocked || r.masked || !r.text.trim() ? fallback : r.text;
};
const baseHandle = (raw, fallback) => {
  const h = String(raw || fallback).toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 32) || fallback;
  const r = filterText(h);
  return r.blocked || r.masked ? fallback : h;
};
function uniqueHandle(base, salt) {
  let handle = base;
  if (!db.prepare("SELECT 1 FROM users WHERE handle = ?").get(handle)) return handle;
  handle = `${base.slice(0, 27)}${String(salt).slice(-4)}`;
  while (db.prepare("SELECT 1 FROM users WHERE handle = ?").get(handle)) handle = `${base.slice(0, 26)}${Math.floor(Math.random() * 1e5)}`;
  return handle;
}

export function upsertDiscordUser(d) {
  const name = safeName(d.global_name || d.username, "Maker");
  const avatar = discordAvatar(d);
  const user = db.prepare("SELECT * FROM users WHERE discord_id = ?").get(d.id);
  const admin = config.adminDiscordIds.includes(d.id) ? 1 : 0;
  if (user) {
    db.prepare("UPDATE users SET display_name = CASE WHEN name_locked = 1 THEN display_name ELSE ? END, avatar = ?, is_admin = MAX(is_admin, ?) WHERE id = ?").run(name, avatar, admin, user.id);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  }
  const handle = uniqueHandle(baseHandle(d.username, "maker"), d.id);
  const info = db
    .prepare("INSERT INTO users (discord_id, handle, display_name, avatar, is_admin, accepted_terms_at, onboarding_complete, created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(d.id, handle, name, avatar, admin, now(), 0, now());
  return db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
}

const robloxAvatar = (u) => { try { const x = new URL(u); return x.protocol === "https:" && /(^|\.)(rbxcdn|roblox)\.com$/.test(x.hostname) ? x.toString() : null; } catch { return null; } };

export function upsertRobloxUser(p) {
  const id = String(p.sub);
  const rname = String(p.preferred_username || p.name || "").slice(0, 40);
  const name = safeName(p.nickname || p.name || p.preferred_username, "Maker");
  const avatar = robloxAvatar(p.picture);
  const admin = config.adminRobloxIds.includes(id) ? 1 : 0;
  const user = db.prepare("SELECT * FROM users WHERE roblox_id = ?").get(id);
  if (user) {
    db.prepare("UPDATE users SET roblox_name = ?, display_name = CASE WHEN name_locked = 1 THEN display_name ELSE ? END, avatar = COALESCE(?, avatar), is_admin = MAX(is_admin, ?) WHERE id = ?").run(rname, name, avatar, admin, user.id);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  }
  const handle = uniqueHandle(baseHandle(rname, "roblox"), id);
  const info = db
    .prepare("INSERT INTO users (roblox_id, roblox_name, handle, display_name, avatar, is_admin, accepted_terms_at, onboarding_complete, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(id, rname, handle, name, avatar, admin, now(), 0, now());
  return db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
}

const avatarFrom = (hostRe) => (u) => { try { const x = new URL(u); return x.protocol === "https:" && hostRe.test(x.hostname) ? x.toString() : null; } catch { return null; } };
const googleAvatar = avatarFrom(/(^|\.)googleusercontent\.com$/);
const githubAvatar = avatarFrom(/(^|\.)githubusercontent\.com$/);

/** Shared sign-in for "simple" providers (Google, GitHub): find by provider ID, otherwise create. */
function upsertSimple(col, id, { username, name, avatar, extra = {} }) {
  const display = safeName(name || username, "Maker");
  const user = db.prepare(`SELECT * FROM users WHERE ${col} = ?`).get(id);
  const extraKeys = Object.keys(extra);
  if (user) {
    db.prepare(`UPDATE users SET display_name = CASE WHEN name_locked = 1 THEN display_name ELSE ? END, avatar = COALESCE(?, avatar)${extraKeys.map((k) => `, ${k} = ?`).join("")} WHERE id = ?`).run(display, avatar, ...extraKeys.map((k) => extra[k]), user.id);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  }
  const handle = uniqueHandle(baseHandle(username, col.replace("_id", "")), id);
  const cols = ["handle", "display_name", "avatar", "accepted_terms_at", "onboarding_complete", "created_at", col, ...extraKeys];
  const info = db.prepare(`INSERT INTO users (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(handle, display, avatar, now(), 0, now(), id, ...extraKeys.map((k) => extra[k]));
  return db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
}
export const upsertGoogleUser = (p) => upsertSimple("google_id", String(p.sub), { username: String(p.name || p.given_name || "").replace(/\s+/g, ""), name: p.name || p.given_name, avatar: googleAvatar(p.picture) });
export const upsertGithubUser = (p) => upsertSimple("github_id", String(p.id), { username: p.login, name: p.name || p.login, avatar: githubAvatar(p.avatar_url), extra: { github_name: String(p.login || "").slice(0, 40) } });

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)").run(sha(token), userId, now() + SESSION_MS);
  setCookie(res, "cc_session", token, SESSION_MS);
}

const safeNext = (p) => (typeof p === "string" && /^\/(?!\/)[\w\-./?=&%]*$/.test(p) ? p : "/");
const b64u = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// ---- OAuth providers (Discord + Roblox share one flow; Roblox uses PKCE) ----
const PROVIDERS = {
  discord: {
    label: "Discord",
    enabled: () => !!(config.discord.clientId && config.discord.clientSecret),
    creds: () => config.discord,
    authorize: "https://discord.com/oauth2/authorize",
    token: "https://discord.com/api/v10/oauth2/token",
    me: "https://discord.com/api/v10/users/@me",
    scope: "identify guilds.members.read",   // the second scope lets us read the member's own roles in our server (no bot needed)
    pkce: false,
    extra: { prompt: "none" },
    idOf: (p) => String(p.id),
    upsert: upsertDiscordUser,
    column: "discord_id",
  },
  roblox: {
    label: "Roblox",
    enabled: () => !!(config.roblox.clientId && config.roblox.clientSecret),
    creds: () => config.roblox,
    authorize: "https://apis.roblox.com/oauth/v1/authorize",
    token: "https://apis.roblox.com/oauth/v1/token",
    me: "https://apis.roblox.com/oauth/v1/userinfo",
    scope: "openid profile",
    pkce: true,
    extra: {},
    idOf: (p) => String(p.sub),
    upsert: upsertRobloxUser,
    column: "roblox_id",
  },
  google: {
    label: "Google",
    enabled: () => !!(config.google.clientId && config.google.clientSecret),
    creds: () => config.google,
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    me: "https://openidconnect.googleapis.com/v1/userinfo",
    scope: "openid profile",
    pkce: true,
    extra: { prompt: "select_account" },
    idOf: (p) => String(p.sub),
    upsert: upsertGoogleUser,
    column: "google_id",
  },
  github: {
    label: "GitHub",
    enabled: () => !!(config.github.clientId && config.github.clientSecret),
    creds: () => config.github,
    authorize: "https://github.com/login/oauth/authorize",
    token: "https://github.com/login/oauth/access_token",
    me: "https://api.github.com/user",
    scope: "",
    pkce: false,
    extra: {},
    tokenHeaders: { Accept: "application/json" },
    meHeaders: { Accept: "application/vnd.github+json", "User-Agent": "CollabCanvas" },
    idOf: (p) => String(p.id),
    upsert: upsertGithubUser,
    column: "github_id",
    linkExtra: (p) => ({ github_name: String(p.login || "").slice(0, 40) }),
  },
};
PROVIDERS.roblox.linkExtra = (p) => ({ roblox_name: String(p.preferred_username || p.name || "").slice(0, 40) });
export const providerStatus = () => Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, v.enabled()]));
export const LINK_COLUMNS = { discord: "discord_id", roblox: "roblox_id", google: "google_id", github: "github_id" };

export const authRouter = Router();
authRouter.use(attachUser);
const redirectUri = (name) => `${config.siteUrl}/auth/${name}/callback`;

authRouter.get("/:provider", (req, res, next) => {
  const p = PROVIDERS[req.params.provider];
  if (!p) return next();
  if (!p.enabled()) return res.status(503).send(`${p.label} sign-in is not configured on this server yet. Set the ${p.label.toUpperCase()}_CLIENT_ID and ${p.label.toUpperCase()}_CLIENT_SECRET environment variables.`);
  const state = crypto.randomBytes(16).toString("hex");
  const verifier = p.pkce ? b64u(crypto.randomBytes(48)) : "";
  const mode = req.query.link === "1" && req.user ? "link" : "login";
  setCookie(res, "cc_oauth", [state, safeNext(req.query.next), mode, verifier].join("|"), 10 * 60 * 1000);
  const q = { client_id: p.creds().clientId, redirect_uri: redirectUri(req.params.provider), response_type: "code", state, ...p.extra };
  if (p.scope) q.scope = p.scope;
  if (p.pkce) { q.code_challenge = b64u(crypto.createHash("sha256").update(verifier).digest()); q.code_challenge_method = "S256"; }
  const url = new URL(p.authorize);
  url.search = new URLSearchParams(q).toString();
  res.redirect(url.toString());
});

authRouter.get("/:provider/callback", async (req, res, next) => {
  const name = req.params.provider;
  const p = PROVIDERS[name];
  if (!p) return next();
  const [state, nextUrl, mode, verifier] = (parseCookies(req).cc_oauth || "").split("|");
  clearCookie(res, "cc_oauth");
  if (!state || state !== req.query.state || !req.query.code) { recordLoginProblem(req, "failed"); return res.redirect("/?login=failed"); }
  try {
    const body = { client_id: p.creds().clientId, client_secret: p.creds().clientSecret, grant_type: "authorization_code", code: String(req.query.code), redirect_uri: redirectUri(name) };
    if (p.pkce) body.code_verifier = verifier;
    const tokenRes = await fetch(p.token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(p.tokenHeaders || {}) }, body: new URLSearchParams(body) });
    if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}`);
    const tokenJson = await tokenRes.json();
    const { access_token } = tokenJson;
    if (!access_token) throw new Error("no access token");
    const meRes = await fetch(p.me, { headers: { Authorization: `Bearer ${access_token}`, ...(p.meHeaders || {}) } });
    if (!meRes.ok) throw new Error(`me ${meRes.status}`);
    const profile = await meRes.json();

    // Linking a second account to someone who is already signed in
    if (mode === "link" && req.user) {
      const pid = p.idOf(profile);
      const owner = db.prepare(`SELECT id FROM users WHERE ${p.column} = ?`).get(pid);
      if (owner && owner.id !== req.user.id) return res.redirect("/settings?linked=taken");
      const sets = { [p.column]: pid, ...(p.linkExtra ? p.linkExtra(profile) : {}) };
      const keys = Object.keys(sets);
      db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => sets[k]), req.user.id);
      if (name === "discord" && saveTokens(req.user.id, tokenJson)) await ensureFresh(req.user.id, { force: true });
      return res.redirect(`/settings?linked=${name}`);
    }
    const pid = p.idOf(profile);
    if (testModeOn() && !mayEnterTestMode(name, p.column, pid)) return res.redirect("/?login=testing");
    const user = p.upsert(profile);
    if (user.banned) { recordLoginProblem(req, "banned", user); return res.redirect("/?login=banned"); }
    if (!user.is_tester && isInvited(name, pid)) db.prepare("UPDATE users SET is_tester = 1 WHERE id = ?").run(user.id);
    if (name === "discord" && saveTokens(user.id, tokenJson)) await ensureFresh(user.id, { force: true });   // read their server roles now
    startSession(res, user.id);
    recordLogin(req, user, name);
    res.redirect(safeNext(nextUrl));
  } catch (err) {
    console.error(`${p.label} login failed:`, err.message);
    recordLoginProblem(req, "failed");
    res.redirect("/?login=failed");
  }
});

// Local development only (DEV_LOGIN=true). Never enable in production.
authRouter.get("/dev", (req, res) => {
  if (!config.devLogin || config.prod) return res.status(404).end();
  const name = String(req.query.name || "dev").replace(/[^a-z0-9_]/gi, "").slice(0, 20) || "dev";
  const fakeId = String(BigInt("9000000000000000") + BigInt([...name].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 1000000));
  const user = upsertDiscordUser({ id: fakeId, username: name, global_name: name });
  db.prepare("UPDATE users SET is_tester = 1 WHERE id = ?").run(user.id);
  if (req.query.admin) db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(user.id);
  startSession(res, user.id);
  recordLogin(req, user, "dev");
  res.redirect(safeNext(req.query.next));
});

authRouter.post("/logout", csrfGuard, (req, res) => {
  const token = parseCookies(req).cc_session;
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha(token));
  clearCookie(res, "cc_session");
  res.json({ ok: true });
});
