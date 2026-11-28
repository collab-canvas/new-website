import express from "express";
import helmet from "helmet";
import compression from "compression";
import rateLimit from "express-rate-limit";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { db, now } from "./db.js";
import { attachUser, authRouter, csrfGuard } from "./auth.js";
import { attachAccess } from "./discord-rbac.js";
import { api } from "./routes.js";
import { botApi } from "./bot-api.js";
import { handleWebhook, expireAds } from "./payments.js";
import { esc } from "./render.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
// Only these browser files are public. Everything else in the project root (server code, package.json…) is never served.
const PUBLIC_FILES = new Set(["app.css", "theme.js", "app.js", "components.js", "router.js", "ui.js", "render.js", "legal.js", "editor.js", "api.js", "views.js", "board.js", "favicon.svg", "logo.svg", "mascot-doodle.png", "og.png", "apple-touch-icon.png", "inter.woff2", "links.js", "admin.js", "admin.css", "inbox.js", "inbox.css", "prefs.js", "chat-ui.js", "settings.js", "profile.js", "app2.css", "mobile.css", "calm.css", "home.js", "features.js", "moderation-ui.js", "onboarding.js", "intro-grid.js", "ad-preview.js"]);

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(compression({ filter: (req, res) => !String(res.getHeader("Content-Type") || "").includes("event-stream") && compression.filter(req, res) }));
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "img-src": ["'self'", "data:", "blob:", "https://cdn.discordapp.com", "https://*.rbxcdn.com", "https://*.roblox.com", "https://*.googleusercontent.com", "https://avatars.githubusercontent.com", "https://media.discordapp.net", "https://i.imgur.com", "https://*.image2url.com"],   // last three: banner links shown in the live ad preview
        "font-src": ["'self'"],
        "connect-src": ["'self'"],
        "object-src": ["'none'"],
        "base-uri": ["'self'"],
        "frame-ancestors": ["'none'"],
        "form-action": ["'self'", "https://checkout.stripe.com"],
        "manifest-src": ["'self'"],
        "worker-src": ["'self'", "blob:"],
        ...(config.prod ? { "upgrade-insecure-requests": [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true, preload: true },
    xFrameOptions: { action: "deny" },
  }),
);
// Browser features the site never needs are switched off outright.
app.use((_req, res, next) => {
  res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()");
  next();
});
// Account data and sign-in responses are never cached by browsers or proxies.
app.use(["/api", "/auth"], (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
app.get("/.well-known/security.txt", (_req, res) => res.type("text/plain").send(`Contact: https://discord.gg/vTehbhCSEB\nPreferred-Languages: en\nExpires: 2027-11-22T00:00:00.000Z\n`));

app.post("/webhooks/stripe", express.raw({ type: "application/json" }), handleWebhook);
app.get("/healthz", (_req, res) => res.json({ ok: true }));

app.use("/api/bot", rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false }), botApi);

// Only saving a board canvas needs a large JSON body; everything else is capped small so a bad request can't tie up memory.
const CANVAS_PATH = /^\/boards\/[^/]+\/canvas$/;
const bigJson = express.json({ limit: "3mb", strict: true, type: "application/json" });
const smallJson = express.json({ limit: "256kb", strict: true, type: "application/json" });
const apiLimiter = rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false, message: { error: "Too many requests — slow down a little." } });
const writeLimiter = rateLimit({ windowMs: 60_000, limit: 60, skip: (r) => r.method === "GET", standardHeaders: true, legacyHeaders: false, message: { error: "Too many changes too quickly — try again in a minute." } });
const payLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: "Too many checkout attempts — try again in a few minutes." } });
app.post(["/api/ads", "/api/donate", "/api/store/confirm"], payLimiter);
app.use("/api", apiLimiter, writeLimiter, (req, res, next) => (CANVAS_PATH.test(req.path) ? bigJson : smallJson)(req, res, next), csrfGuard, attachUser, attachAccess, api);
const authLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 40, standardHeaders: true, legacyHeaders: false, message: "Too many sign-in attempts — wait a few minutes and try again." });
const authBurstLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, message: "Slow down a little and try again." });
app.use("/auth", authBurstLimiter, authLimiter, authRouter);

app.use("/ad-media", express.static(config.adMediaDir, { maxAge: "30d", immutable: true, index: false, dotfiles: "deny", fallthrough: false, setHeaders: (res) => { res.set("X-Content-Type-Options", "nosniff"); res.set("Content-Disposition", "inline"); res.set("Content-Security-Policy", "default-src 'none'; sandbox"); } }));
app.use("/uploads", attachUser, (req, res, next) => (req.user ? next() : res.status(401).end()), express.static(config.uploadDir, { maxAge: "30d", immutable: true, index: false, dotfiles: "deny", setHeaders: (res) => { res.set("X-Content-Type-Options", "nosniff"); res.set("Content-Disposition", "inline"); res.set("Cache-Control", "private, max-age=2592000, immutable"); } }));
app.get("/:file", (req, res, next) => {
  if (!PUBLIC_FILES.has(req.params.file)) return next();
  const long = req.params.file.endsWith(".woff2");
  // Browser code is unhashed, so don't keep stale mobile JS/CSS through deploys.
  res.sendFile(path.join(root, req.params.file), { dotfiles: "deny", maxAge: long ? "365d" : 0, immutable: long });
});

app.get("/robots.txt", (_req, res) => res.type("text/plain").send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /auth/\nDisallow: /explore\nDisallow: /chat\nDisallow: /b/\nDisallow: /u/\nDisallow: /following\nDisallow: /inbox\nDisallow: /settings\nDisallow: /admin\nDisallow: /staff\nDisallow: /application\nDisallow: /uploads/\nSitemap: ${config.siteUrl}/sitemap.xml\n`));
app.get("/sitemap.xml", (_req, res) => {
  // Only the core public pages are listed; boards, profiles and chat need a sign-in.
  const urls = ["/", "/terms", "/privacy"].map((p) => `<url><loc>${config.siteUrl}${p}</loc></url>`);
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`);
});

const TITLES = { "/explore": "Explore boards", "/terms": "Terms of Service", "/privacy": "Privacy Policy", "/store": "Store", "/following": "Following", "/settings": "Settings", "/inbox": "Inbox", "/chat": "Community chat", "/ideas": "Idea randomiser", "/directory": "Directory", "/creators": "Meet the creators" };
function meta(title, desc, { image, url } = {}) {
  const t = esc(title === "CollabCanvas" ? "CollabCanvas — project boards for makers" : `${title} · CollabCanvas`);
  const d = esc(desc || "Pin your project on a whiteboard, add references, sketch ideas and get feedback from people who care.");
  return `<title>${t}</title><meta name="description" content="${d}"/><meta property="og:site_name" content="CollabCanvas"/><meta property="og:title" content="${t}"/><meta property="og:description" content="${d}"/><meta property="og:type" content="website"/>${url ? `<meta property="og:url" content="${esc(url)}"/>` : ""}<meta property="og:image" content="${esc(image || config.siteUrl + "/og.png")}"/><meta name="twitter:card" content="summary_large_image"/>`;
}
app.get(/.*/, (req, res) => {
  if (/^\/(api|auth|uploads)\//.test(req.path) || (path.extname(req.path) && !req.path.startsWith("/u/"))) return res.status(404).end();
  let tags = meta("CollabCanvas", "", { url: config.siteUrl + req.path });
  // Board titles/covers are not put in page metadata any more: guests can't see boards, so link previews stay generic.
  if (TITLES[req.path]) tags = meta(TITLES[req.path], "", { url: config.siteUrl + req.path });
  res.set("Cache-Control", "no-cache").type("html").send(indexHtml.replace("<!--META-->", tags));
});

app.use((err, _req, res, _next) => {
  if (err.type === "entity.too.large") return res.status(413).json({ error: "That's too large." });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Bad request." });
  console.error(err);
  res.status(500).json({ error: "Something went wrong." });
});

// One hourly housekeeping timer: expired sessions.
setInterval(() => {
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now());
  expireAds().catch((e) => console.warn("Ad cleanup failed:", e?.message));
}, 600_000).unref();

app.listen(config.port, () => {
  setTimeout(() => expireAds().catch(() => {}), 3000).unref();
  console.log(`CollabCanvas running on ${config.siteUrl} (port ${config.port})`);
  if (!config.discord.clientId) console.warn("⚠  DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET not set — sign-in disabled.");
  if (!config.roblox.clientId) console.warn("ℹ  ROBLOX_CLIENT_ID / ROBLOX_CLIENT_SECRET not set — Roblox sign-in disabled.");
  if (!config.botApiKey) console.warn("⚠  BOT_API_KEY not set — the Discord bot API is disabled.");
  if (config.stripe.secret && !config.stripe.webhookSecret) console.warn("⚠  STRIPE_SECRET_KEY is set but STRIPE_WEBHOOK_SECRET is not — the Store stays switched off until both are set.");
  if (config.stripe.secret && !config.webhooks.payments.length) console.warn("ℹ  PAYMENTS_WEBHOOK_1 not set — payments are not being logged to Discord.");
});
