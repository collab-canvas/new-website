// One-time Stripe payments: store ads and donations. No subscriptions; amounts are created at checkout,
// so all that's needed is STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET (plus AD-WEBHOOK for Double ads).
import Stripe from "stripe";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { db, now } from "./db.js";
import { config } from "./config.js";
import { cleanField } from "./filter.js";
import { assertCleanText, assertImageSafe } from "./moderation.js";
import { imageExt } from "./sanitize.js";
import { sendToChannel } from "./webhooks.js";
import { recordModerationAction } from "./moderation-audit.js";

// A short timeout + retries keep checkout from hanging when Stripe is slow, instead of the 80 s default.
export const stripe = config.stripe.secret ? new Stripe(config.stripe.secret, { timeout: 20_000, maxNetworkRetries: 2 }) : null;
const LIVE_KEY = /^[sr]k_live_/;   // secret AND restricted live keys
const DAY = 86_400_000;
export const AD_PRICES = { 7: 300, 30: 1000 };      // pence
export const DOUBLE_PENCE = 200;
export const DONATE_MIN = 100, DONATE_MAX = 50_000;  // pence
const HOOK_RE = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/;
const INVITE_RE = /^https:\/\/(?:discord\.gg|(?:www\.)?discord(?:app)?\.com\/invite)\/[A-Za-z0-9-]{2,32}$/;
const BANNER_HOSTS = [/^cdn\.discordapp\.com$/, /^media\.discordapp\.net$/, /^i\.imgur\.com$/, /^(?:[\w-]+\.)?image2url\.com$/];
const COPIED = /^\/ad-media\/([a-f0-9]{18}\.(?:png|jpg|gif|webp))$/;
const hook = HOOK_RE.test(config.adWebhook) ? config.adWebhook : "";
if (config.adWebhook && !hook) console.warn("⚠  AD-WEBHOOK is not a valid Discord webhook URL; Double ads won't be posted.");

db.exec(`
CREATE TABLE IF NOT EXISTS store_ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT NOT NULL, banner_url TEXT NOT NULL DEFAULT '', invite_url TEXT NOT NULL,
  days INTEGER NOT NULL, double_ad INTEGER NOT NULL DEFAULT 0, amount_pence INTEGER NOT NULL, code TEXT,
  status TEXT NOT NULL DEFAULT 'pending', session_id TEXT, discord_message_id TEXT,
  created_at INTEGER NOT NULL, starts_at INTEGER, ends_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_store_ads_live ON store_ads(status, ends_at);
CREATE TABLE IF NOT EXISTS donations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  amount_pence INTEGER NOT NULL, session_id TEXT UNIQUE, created_at INTEGER NOT NULL
);
`);
// Double-ad posts are retried a few times if Discord was unavailable; this counts the attempts.
if (!db.prepare("PRAGMA table_info(store_ads)").all().some((c) => c.name === "double_tries")) db.exec("ALTER TABLE store_ads ADD COLUMN double_tries INTEGER NOT NULL DEFAULT 0");
const MAX_DOUBLE_TRIES = 8;
const gbp = (p) => `£${((Number(p) || 0) / 100).toFixed(2)}`;
const q1 = (t) => String(t ?? "").replace(/[`*_~|>@]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);

/** Payment log: every money event is copied to the payments Discord channel (saved first, retried if Discord is down). */
export function logPayment(text) {
  try { sendToChannel("payments", text, { username: "CollabCanvas Payments" }).catch(() => {}); }
  catch (e) { console.warn("Payment log failed:", e?.message); }
}
const who = (userId) => { const u = db.prepare("SELECT handle, display_name FROM users WHERE id=?").get(userId); return u ? `${q1(u.display_name)} (@${u.handle})` : "a deleted user"; };

export const quote = (days, double, code) => {
  const base = AD_PRICES[days]; if (!base) throw new Error("Pick 7 or 30 days.");
  const gross = base + (double ? DOUBLE_PENCE : 0);
  const pct = code ? config.adCodes.get(String(code).trim().toUpperCase()) : 0;
  if (code && String(code).trim() && !pct) throw new Error("That advertising code isn't valid.");
  const total = Math.round(gross * (100 - (pct || 0)) / 100);
  if (total > 0 && total < 30) throw new Error("That total is below the minimum card payment.");
  return { gross, percent: pct || 0, total };
};

function removeBannerFile(url) { const m = COPIED.exec(String(url || "")); if (m) fs.rm(path.join(config.adMediaDir, m[1]), () => {}); }

async function copyBanner(rawUrl, fetchImage) {
  const url = String(rawUrl || "").trim();
  if (!url) return "";
  let u; try { u = new URL(url); } catch { throw new Error("The banner link isn't a valid web address."); }
  if (u.protocol !== "https:" || !BANNER_HOSTS.some((re) => re.test(u.hostname))) throw new Error("Banner links must be direct image links from Discord, Imgur or image2url.");
  const buf = await fetchImage(url, 3 * 1024 * 1024);
  const ext = imageExt(buf);
  if (!ext) throw new Error("The banner must be a PNG, JPG, GIF or WebP image.");
  await assertImageSafe(buf);   // same local screening as uploads: banners must be safe for all ages
  const id = crypto.randomBytes(9).toString("hex");
  fs.writeFileSync(path.join(config.adMediaDir, `${id}.${ext}`), buf);
  return `/ad-media/${id}.${ext}`;
}

const noLinks = (text, label) => { if (/https?:|www\.|\b[a-z0-9-]+\.(?:com|gg|net|org|io|xyz|co|me|ly|app|dev|uk|ru)\b|[@<]|discord\.|\.gg\//i.test(text)) throw new Error(`The ${label} can't contain links or mentions. Put your invite in the invite field.`); };

function discordBody(ad, name) {
  const embed = { title: ad.title.slice(0, 250), description: ad.description.slice(0, 3500), url: ad.invite_url, color: 0xce3d69, footer: { text: `Posted by ${name}` } };
  if (ad.banner_url) embed.image = { url: `${config.siteUrl}${ad.banner_url}` };
  return { username: "CollabCanvas Ads", content: `**${ad.title}**\n${ad.invite_url}\nPosted by ${name}`.slice(0, 1900), embeds: [embed], allowed_mentions: { parse: [] } };
}

const posting = new Set();
/** Posts a Double ad to Discord. Never throws; failures are counted and retried by expireAds(). */
async function postDouble(ad) {
  if (!hook || !ad.double_ad || ad.discord_message_id || posting.has(ad.id)) return;
  posting.add(ad.id);
  try {
    db.prepare("UPDATE store_ads SET double_tries=double_tries+1 WHERE id=?").run(ad.id);
    const name = db.prepare("SELECT display_name FROM users WHERE id=?").get(ad.user_id)?.display_name || "a member";
    const r = await fetch(`${hook}?wait=true`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(discordBody(ad, name)), signal: AbortSignal.timeout(10_000) });
    if (!r.ok) { console.warn(`Double ad #${ad.id} not posted: Discord answered ${r.status}`); return; }
    const j = await r.json();
    const upd = db.prepare("UPDATE store_ads SET discord_message_id=? WHERE id=?").run(String(j.id), ad.id);
    if (!upd.changes) await unpostDouble({ discord_message_id: String(j.id) });   // ad was removed while the post was in flight
    else logPayment(`📣 Double ad #${ad.id} posted in the ad channel: "${q1(ad.title)}"`);
  } catch (e) { console.warn(`Double ad #${ad.id} not posted:`, e.message); }
  finally { posting.delete(ad.id); }
}
async function unpostDouble(ad) {
  if (!hook || !ad.discord_message_id) return;
  try { await fetch(`${hook}/messages/${encodeURIComponent(ad.discord_message_id)}`, { method: "DELETE", signal: AbortSignal.timeout(10_000) }); } catch {}
}

/** Makes a pending ad live. Returns true only the first time (so the log and Discord post happen once). */
function activate(adId, { days } = {}) {
  const t = now();
  const info = db.prepare("UPDATE store_ads SET status='live', starts_at=?, ends_at=?+COALESCE(?,days)*? WHERE id=? AND status='pending'").run(t, t, days ?? null, DAY, adId);
  if (!info.changes) return false;
  void postDouble(db.prepare("SELECT * FROM store_ads WHERE id=?").get(adId));   // in the background: payment confirmation never waits for Discord
  return true;
}

/** Deletes an ad and everything attached to it (banner file, Discord post). */
export async function deleteAd(id) {
  const ad = db.prepare("SELECT * FROM store_ads WHERE id=?").get(Number(id));
  if (!ad) return false;
  db.prepare("DELETE FROM store_ads WHERE id=?").run(ad.id);
  removeBannerFile(ad.banner_url);
  await unpostDouble(ad);
  return true;
}

/** Hourly-ish housekeeping: ads whose time is up and unpaid drafts are deleted along with their data. */
export async function expireAds() {
  const t = now();
  const old = db.prepare("SELECT id FROM store_ads WHERE (status='live' AND ends_at < ?) OR (status='pending' AND created_at < ?)").all(t, t - DAY);
  for (const { id } of old) await deleteAd(id);
  if (hook) for (const ad of db.prepare("SELECT * FROM store_ads WHERE status='live' AND ends_at > ? AND double_ad=1 AND discord_message_id IS NULL AND double_tries < ?").all(t, MAX_DOUBLE_TRIES)) await postDouble(ad);
  try {   // banner files left behind by deleted accounts
    const used = new Set(db.prepare("SELECT banner_url FROM store_ads").all().map((r) => path.basename(r.banner_url || "")));
    for (const f of fs.readdirSync(config.adMediaDir)) if (!used.has(f) && fs.statSync(path.join(config.adMediaDir, f)).mtimeMs < t - 3600_000) fs.rmSync(path.join(config.adMediaDir, f), { force: true });
  } catch {}
}

/** For the admin Overview "Setup" list. */
export const storeStatus = () => ({ stripe: !!stripe, webhookSecret: !!config.stripe.webhookSecret, paymentsWebhooks: config.webhooks.payments.length, adWebhook: !!hook, adWebhookSet: !!config.adWebhook });

const publicAd = (a) => ({ id: a.id, title: a.title, description: a.description, bannerUrl: a.banner_url || "", inviteUrl: a.invite_url, name: a.name, handle: a.handle, endsAt: a.ends_at });
const liveAds = (limit) => db.prepare("SELECT a.*, u.handle, u.display_name name FROM store_ads a JOIN users u ON u.id=a.user_id WHERE a.status='live' AND a.ends_at > ? ORDER BY a.starts_at DESC LIMIT ?").all(now(), limit).map(publicAd);

async function checkout({ name, pence, success, metadata, userId }) {
  if (!stripe) throw new Error("Payments aren't set up yet. Please try again later.");
  return stripe.checkout.sessions.create({
    mode: "payment", client_reference_id: String(userId), metadata,
    payment_intent_data: { description: name, metadata },
    line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: pence, product_data: { name } } }],
    // {CHECKOUT_SESSION_ID} is filled in by Stripe: the store page uses it to confirm the payment straight away
    // instead of waiting for the webhook.
    success_url: `${config.siteUrl}/store?${success}&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${config.siteUrl}/store?cancelled=1`,
  });
}

/**
 * Fulfils a paid Checkout Session. Called by the Stripe webhook AND by the store page when the buyer returns
 * from Stripe, so a payment works even if the webhook is late, missing or misconfigured. Safe to call many times:
 * the ad goes live once, the donation is recorded once and the payment is logged once.
 */
export function fulfil(s, source = "webhook") {
  if (s.mode !== "payment" || s.payment_status !== "paid") return { kind: "", status: "unpaid" };
  const m = s.metadata || {}, ref = `\`${String(s.id).slice(-10)}\``;
  if (m.kind === "ad") {
    const ad = db.prepare("SELECT * FROM store_ads WHERE id=? AND user_id=?").get(Number(m.ad_id), Number(m.user_id));
    if (ad && ad.status === "live") return { kind: "ad", status: "live" };
    if (ad && s.amount_total === ad.amount_pence && s.currency === "gbp") {
      if (activate(ad.id)) logPayment(`💷 **Ad paid** ${gbp(s.amount_total)} — "${q1(ad.title)}" · ${ad.days} days${ad.double_ad ? " + Double ad" : ""}${ad.code ? ` · code ${q1(ad.code)}` : ""}\nBy ${who(ad.user_id)} · ad #${ad.id} · Stripe ${ref} (${source})`);
      return { kind: "ad", status: "live" };
    }
    console.warn(`Ad payment ${s.id} did not publish ad ${m.ad_id}: missing, expired or unexpected amount. Check it in Stripe.`);
    logPayment(`⚠️ **Paid but NOT published** ${gbp(s.amount_total)} — ad #${q1(m.ad_id)} by ${who(Number(m.user_id))} was ${ad ? "a different amount than expected" : "missing or expired"}. Check/refund in Stripe ${ref}.`);
    return { kind: "ad", status: "problem" };
  }
  if (m.kind === "donation" && s.currency === "gbp") {
    const r = db.prepare("INSERT OR IGNORE INTO donations (user_id, amount_pence, session_id, created_at) VALUES (?,?,?,?)").run(Number(m.user_id) || null, s.amount_total, s.id, now());
    if (r.changes) logPayment(`💖 **Donation** ${gbp(s.amount_total)} from ${who(Number(m.user_id))} · Stripe ${ref} (${source})`);
    return { kind: "donation", status: "done" };
  }
  return { kind: "", status: "ignored" };
}

export function registerStoreApi(api, { requireUser, requireAdmin, wrap, fetchImage }) {
  api.get("/ads", wrap((req, res) => res.set("Cache-Control", "public, max-age=20").json({ ads: liveAds(req.query.all ? 50 : 4) })));
  api.get("/store/code", wrap((req, res) => { const p = config.adCodes.get(String(req.query.code || "").trim().toUpperCase()); res.json({ percent: p || 0 }); }));
  api.get("/store/config", (_req, res) => res.json({ payments: !!stripe && !!config.stripe.webhookSecret, prices: AD_PRICES, double: DOUBLE_PENCE, doublePosting: !!hook }));

  /** Validates and cleans the text fields of an ad (shared by buyers and the admin panel). */
  const adFields = (b) => {
    const title = cleanField(b.title, "ad title", { max: 60, strict: true });
    const description = cleanField(b.description, "description", { max: 2000, strict: true });
    if (title.length < 3) throw new Error("Give your ad a title.");
    if (description.length < 10) throw new Error("Write a short description (at least 10 characters).");
    assertCleanText(title, "ad title"); assertCleanText(description, "description");
    noLinks(title, "title"); noLinks(description, "description");
    const invite = String(b.inviteUrl || "").trim();
    if (!INVITE_RE.test(invite)) throw new Error("Enter a Discord invite link such as https://discord.gg/yourcode.");
    return { title, description, invite };
  };

  api.post("/ads", requireUser, wrap(async (req, res) => {
    const b = req.body || {};
    const { title, description, invite } = adFields(b);
    const days = Number(b.days), double = !!b.double;
    const q = quote(days, double, b.code);
    if (q.total > 0 && !stripe) throw new Error("Payments aren't set up yet. Please try again later.");
    if (db.prepare("SELECT COUNT(*) c FROM store_ads WHERE user_id=? AND status IN ('pending','live')").get(req.user.id).c >= 5) throw new Error("You already have several ads running. Wait for one to end first.");
    const code = b.code ? String(b.code).trim().toUpperCase() : null;
    // The draft is saved first so the Stripe session can carry its id. Then the banner is downloaded and screened
    // WHILE the Stripe session is created (they used to run one after the other, which made checkout slow).
    const row = db.prepare("INSERT INTO store_ads (user_id,title,description,banner_url,invite_url,days,double_ad,amount_pence,code,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(req.user.id, title, description, "", invite, days, double ? 1 : 0, q.total, code, now());
    const id = Number(row.lastInsertRowid);
    const [bn, ss] = await Promise.allSettled([
      copyBanner(b.bannerUrl, fetchImage),
      q.total > 0 ? checkout({ name: `Server ad · ${days} days${double ? " + Discord post" : ""}`, pence: q.total, success: "paid=ad", userId: req.user.id, metadata: { kind: "ad", ad_id: String(id), user_id: String(req.user.id) } }) : Promise.resolve(null),
    ]);
    if (bn.status === "rejected" || ss.status === "rejected") {
      if (bn.status === "fulfilled") removeBannerFile(bn.value);
      if (ss.status === "fulfilled" && ss.value) stripe.checkout.sessions.expire(ss.value.id).catch(() => {});
      await deleteAd(id);
      if (ss.status === "rejected") console.warn("Stripe checkout failed:", ss.reason?.message);
      throw bn.status === "rejected" ? bn.reason : new Error("Couldn't start the payment. Please try again in a moment.");
    }
    db.prepare("UPDATE store_ads SET banner_url=?, session_id=? WHERE id=?").run(bn.value, ss.value?.id || null, id);
    if (q.total === 0) {
      activate(id);
      logPayment(`🎟️ **Free ad** (code ${q1(code)}) — "${q1(title)}" · ${days} days${double ? " + Double ad" : ""}\nBy ${who(req.user.id)} · ad #${id}`);
      return res.json({ live: true });
    }
    res.json({ url: ss.value.url });
  }));

  api.post("/donate", requireUser, wrap(async (req, res) => {
    const pence = Math.round(Number(req.body?.amount) * 100);
    if (!Number.isFinite(pence) || pence < DONATE_MIN || pence > DONATE_MAX) throw new Error(`Enter an amount between £${DONATE_MIN / 100} and £${DONATE_MAX / 100}.`);
    let s;
    try { s = await checkout({ name: "Donation to CollabCanvas", pence, success: "paid=donation", userId: req.user.id, metadata: { kind: "donation", user_id: String(req.user.id), amount_pence: String(pence) } }); }
    catch (e) { console.warn("Stripe donation checkout failed:", e?.message); throw new Error(stripe ? "Couldn't start the payment. Please try again in a moment." : e.message); }
    res.json({ url: s.url });
  }));

  // The buyer's browser calls this when it returns from Stripe. We ask Stripe directly, so the ad goes live
  // (or the donation is recorded) immediately and does not depend on the webhook arriving first.
  api.post("/store/confirm", requireUser, wrap(async (req, res) => {
    if (!stripe) throw new Error("Payments aren't set up yet.");
    const id = String(req.body?.sessionId || "");
    if (!/^cs_(?:test|live)_[A-Za-z0-9]{10,200}$/.test(id)) throw new Error("That payment reference isn't valid.");
    const s = await stripe.checkout.sessions.retrieve(id);
    if (s.client_reference_id !== String(req.user.id)) throw new Error("That payment belongs to a different account.");
    res.json(fulfil(s, "return page"));
  }));

  // ---- Admin: see every ad, remove any ad, and post an ad by hand (no payment) ----
  api.get("/admin/ads", requireUser, requireAdmin, wrap((_req, res) => {
    const rows = db.prepare("SELECT a.*, u.handle, u.display_name name FROM store_ads a LEFT JOIN users u ON u.id=a.user_id ORDER BY (a.status='live') DESC, a.created_at DESC LIMIT 200").all();
    res.json({ ads: rows.map((a) => ({ id: a.id, title: a.title, description: a.description, bannerUrl: a.banner_url || "", inviteUrl: a.invite_url, handle: a.handle, name: a.name, status: a.status, days: a.days, double: !!a.double_ad, posted: !!a.discord_message_id, amountPence: a.amount_pence, code: a.code, createdAt: a.created_at, endsAt: a.ends_at })), doublePosting: !!hook });
  }));

  api.post("/admin/ads", requireUser, requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const { title, description, invite } = adFields(b);
    const days = Math.round(Number(b.days));
    if (!Number.isFinite(days) || days < 1 || days > 365) throw new Error("Choose between 1 and 365 days.");
    const double = !!b.double;
    if (double && !hook) throw new Error("Double ads need the AD_WEBHOOK (or AD-WEBHOOK) Discord webhook to be set.");
    let owner = req.user;
    const handle = String(b.handle || "").trim().replace(/^@+/, "").toLowerCase();
    if (handle) { owner = db.prepare("SELECT id, handle, display_name FROM users WHERE handle=?").get(handle); if (!owner) throw new Error("No member with that handle."); }
    const banner = await copyBanner(b.bannerUrl, fetchImage);
    const t = now();
    const row = db.prepare("INSERT INTO store_ads (user_id,title,description,banner_url,invite_url,days,double_ad,amount_pence,code,status,created_at) VALUES (?,?,?,?,?,?,?,0,'ADMIN','pending',?)")
      .run(owner.id, title, description, banner, invite, days, double ? 1 : 0, t);
    const id = Number(row.lastInsertRowid);
    activate(id);
    logPayment(`🛠️ **Ad posted by admin** @${q1(req.user.handle)} — "${q1(title)}" · ${days} days${double ? " + Double ad" : ""} · for ${who(owner.id)} · ad #${id} (no payment)`);
    res.json({ ok: true, id });
  }));

  // Moderators/admins can permanently delete an offensive ad or banner (kept in the moderation log and the payments log).
  api.delete("/admin/ads/:id", requireUser, requireAdmin, wrap(async (req, res) => {
    const ad = db.prepare("SELECT a.*, u.handle FROM store_ads a LEFT JOIN users u ON u.id=a.user_id WHERE a.id=?").get(Number(req.params.id));
    if (!ad) throw new Error("Ad not found.");
    const reason = String(req.body?.reason || "").trim().slice(0, 300) || "Removed from the admin panel.";
    recordModerationAction({ actor: req.user, targetHandle: ad.handle || "", action: "remove_ad", targetType: "ad", targetRef: String(ad.id), reason, metadata: { title: ad.title.slice(0, 60), status: ad.status } }, () => {});
    await deleteAd(ad.id);
    logPayment(`🗑️ **Ad removed** by @${q1(req.user.handle)} — "${q1(ad.title)}" (#${ad.id}, ${ad.status}, ${gbp(ad.amount_pence)} paid) by ${ad.handle ? "@" + ad.handle : "a deleted user"} · ${q1(reason)}`);
    res.json({ ok: true });
  }));
}

export async function handleWebhook(req, res) {
  if (!stripe || !config.stripe.webhookSecret) return res.status(503).end();
  let event;
  try { event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], config.stripe.webhookSecret); }
  catch (e) { console.warn("Stripe webhook rejected (check STRIPE_WEBHOOK_SECRET matches this endpoint):", e?.message); return res.status(400).send("Bad signature"); }
  if (Boolean(event.livemode) !== LIVE_KEY.test(config.stripe.secret)) {
    console.warn(`Stripe webhook ${event.id} ignored: it is a ${event.livemode ? "live" : "test"}-mode event but STRIPE_SECRET_KEY is a ${LIVE_KEY.test(config.stripe.secret) ? "live" : "test"}-mode key.`);
    return res.json({ received: true, ignored: "mode mismatch" });
  }
  if (db.prepare("SELECT 1 FROM stripe_events WHERE event_id=?").get(event.id)) return res.json({ received: true, duplicate: true });
  try {
    const o = event.data.object;
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") fulfil(o, "webhook");
    else if (event.type === "checkout.session.async_payment_failed") logPayment(`❌ **Payment failed** — ${gbp(o.amount_total)} (${q1(o.metadata?.kind || "payment")}) by ${who(Number(o.metadata?.user_id))} · Stripe \`${String(o.id).slice(-10)}\``);
    else if (event.type === "charge.refunded") logPayment(`↩️ **Refund** ${gbp(o.amount_refunded)} of ${gbp(o.amount)} · ${q1(o.description || "")} · Stripe \`${String(o.id).slice(-10)}\`. The ad (if any) stays live until you remove it in Admin → Ads.`);
    else if (event.type === "charge.dispute.created") logPayment(`🚨 **Dispute opened** ${gbp(o.amount)} (${q1(o.reason)}) · Stripe \`${String(o.id).slice(-10)}\`. Respond in the Stripe dashboard.`);
    db.prepare("INSERT OR IGNORE INTO stripe_events (event_id, processed_at) VALUES (?,?)").run(event.id, now());
    res.json({ received: true });
  } catch (e) { console.error("Stripe webhook error:", e); res.status(500).end(); }   // Stripe retries
}
