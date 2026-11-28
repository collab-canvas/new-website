import path from "node:path";
import fs from "node:fs";

function localEnvValue(key) {
  try {
    const escaped=key.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const line=fs.readFileSync(path.resolve(".env"),"utf8").split(/\r?\n/).find((item)=>new RegExp(`^\\s*(?:export\\s+)?${escaped}\\s*=`).test(item));
    if(!line)return "";
    const value=line.slice(line.indexOf("=")+1).trim();
    if(value.startsWith('"')&&value.endsWith('"'))return value.slice(1,-1).replace(/\\"/g,'"').replace(/\\\\/g,"\\");
    if(value.startsWith("'")&&value.endsWith("'"))return value.slice(1,-1);
    return value.replace(/\s+#.*$/,"").trim();
  } catch {
    return "";
  }
}

const env = process.env;
export const config = {
  port: Number(env.PORT) || 3000,
  prod: env.NODE_ENV === "production",
  siteUrl: (env.SITE_URL || `http://localhost:${Number(env.PORT) || 3000}`).replace(/\/+$/, ""),
  dataDir: env.DATA_DIR || path.resolve("data"),
  discord: {
    clientId: env.DISCORD_CLIENT_ID || "", clientSecret: env.DISCORD_CLIENT_SECRET || "",
    // Role-based panel access (checked through the user's own OAuth token, no bot needed). IDs are not secrets.
    guildId: (env.DISCORD_GUILD_ID || "1570881204490600549").trim(),
    staffRoleId: (env.DISCORD_STAFF_ROLE_ID || "1571112250167791708").trim(),
    moderatorRoleId: (env.DISCORD_MODERATOR_ROLE_ID || "1575225377486278797").trim(),
    testerRoleId: (env.DISCORD_TESTER_ROLE_ID || "1575225969508225086").trim(),   // early access to unreleased features
    // Encrypts the stored Discord tokens at rest. Falls back to a key derived from DISCORD_CLIENT_SECRET.
    tokenKey: env.TOKEN_ENCRYPTION_KEY || "",
  },
  roblox: { clientId: env.ROBLOX_CLIENT_ID || "", clientSecret: env.ROBLOX_CLIENT_SECRET || "" },
  google: { clientId: env.GOOGLE_CLIENT_ID || "", clientSecret: env.GOOGLE_CLIENT_SECRET || "" },
  github: { clientId: env.GITHUB_CLIENT_ID || "", clientSecret: env.GITHUB_CLIENT_SECRET || "" },
  adminRobloxIds: (env.ADMIN_ROBLOX_IDS || "").split(",").map((s) => s.trim()).filter(Boolean),
  botApiKey: env.BOT_API_KEY || "",
  // Test mode: only staff and invited testers can sign in. The admin page can flip it at runtime (that choice wins over this default).
  testMode: env.TEST_MODE === "true",
  // Pre-approved testers, comma-separated "provider:id" (discord:123…, roblox:456…, github:789…, google:…). A bare number means Discord.
  testerIds: new Set((env.TESTER_IDS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).map((s) => (/^\d+$/.test(s) ? `discord:${s}` : s))),
  devLogin: env.DEV_LOGIN === "true",
  adminDiscordIds: (env.ADMIN_DISCORD_IDS || "").split(",").map((s) => s.trim()).filter(Boolean),
  // Two Discord webhooks per channel (Channel settings -> Integrations -> Webhooks). Messages alternate between them.
  webhooks: {
    applications: [env.APPLICATIONS_WEBHOOK_1, env.APPLICATIONS_WEBHOOK_2].map((s) => (s || "").trim()).filter(Boolean),
    // Every ad payment, donation, free/manual ad, removal, refund and payment problem is logged here (one or two webhooks).
    payments: [env.PAYMENTS_WEBHOOK_1 || env.PAYMENTS_WEBHOOK, env.PAYMENTS_WEBHOOK_2].map((s) => (s || "").trim()).filter(Boolean),
  },
  // One-time Stripe payments for store ads and donations (no subscriptions, no price IDs: amounts are created at checkout).
  stripe: { secret: env.STRIPE_SECRET_KEY || "", webhookSecret: env.STRIPE_WEBHOOK_SECRET || "" },
  // Discord webhook that receives "Double ad" posts.
  adWebhook: (env["AD-WEBHOOK"] || env.AD_WEBHOOK || localEnvValue("AD-WEBHOOK") || localEnvValue("AD_WEBHOOK") || "").trim(),
  // Advertising codes, "CODE=percentOff" comma-separated, e.g. AD_CODES=WELCOME=20,FRIEND=100
  adCodes: new Map((env.AD_CODES || "").split(",").map((s) => s.trim().split("=")).filter(([c, p]) => c && Number(p) > 0 && Number(p) <= 100).map(([c, p]) => [c.toUpperCase(), Number(p)])),
  moderationWebhook: (env["MOD-WEBHOOK"] || env.MOD_WEBHOOK || localEnvValue("MOD-WEBHOOK") || "").trim(),
  // Locally-run CollabCanvas image screening. No image is sent to an external detector.
  moderation: { localImageScan: true },
};
config.uploadDir = path.join(config.dataDir, "uploads");
fs.mkdirSync(config.uploadDir, { recursive: true });
// Ad banners are copied here so they are served from our own domain.
config.adMediaDir = path.join(config.uploadDir, "ads");
fs.mkdirSync(config.adMediaDir, { recursive: true });

// One tier for everybody: every feature is free.
export const PLANS = {
  free: { name: "Free", price: 0, tags: 20, boards: 50, imageBytes: 40 * 1024 * 1024, storageBytes: 5 * 1024 * 1024 * 1024, privateBoards: true },
};
