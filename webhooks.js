// Discord webhook delivery (no bot needed).
//
// Each channel (applications) has TWO webhooks. Messages are cut into short chunks and the chunks are
// sent alternately through webhook 1 and webhook 2, one at a time and in order, with a small gap between them.
// If Discord answers 429 (rate limited) we wait for the time it asks for and retry through the other webhook.
// Delivery never throws into the request that triggered it: the admin panel is the source of truth, Discord is a copy.
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { db } from "./db.js";

const HOOK_RE = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+(?:\?[^#]*)?$/;
const CHUNK_MAX = 1800;              // Discord allows 2000 characters per message; stay well below.
const GAP_MS = 650;                  // pause between chunks (each webhook is hit about every 1.3 s).
const MAX_TRIES = 5;
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 60 * 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Shows "—" instead of null / undefined / "null" / "undefined" / empty text. */
export const val = (v, fallback = "—") => {
  if (v === null || v === undefined) return fallback;
  const s = String(v).trim();
  return !s || s === "null" || s === "undefined" || s === "NaN" ? fallback : s;
};

/** Splits text into pieces of at most `max` characters, preferring blank lines, then new lines, then spaces. */
export function chunkText(text, max = CHUNK_MAX) {
  const out = [];
  let rest = String(text ?? "").replace(/\r\n/g, "\n").trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max);
    if (cut < max * 0.4) cut = rest.lastIndexOf("\n", max);
    if (cut < max * 0.4) cut = rest.lastIndexOf(" ", max);
    if (cut < max * 0.4) cut = max;           // one huge word: hard cut
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

const pools = {
  applications: { urls: [config.webhooks.applications].flat(), next: 0, tail: Promise.resolve() },
  payments: { urls: [config.webhooks.payments].flat(), next: 0, tail: Promise.resolve() },
};
for (const [name, p] of Object.entries(pools)) {
  p.urls = p.urls.filter(Boolean).filter((u) => { if (HOOK_RE.test(u)) return true; console.warn(`⚠  A ${name} webhook URL is not a valid Discord webhook URL and will be ignored.`); return false; });
}
export const webhookStatus = () => Object.fromEntries(Object.entries(pools).map(([k, p]) => [k, p.urls.length]));

async function postOne(pool, content, username) {
  let hook = pool.next % pool.urls.length;
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    let r;
    try {
      r = await fetch(pool.urls[hook], {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ content, username, allowed_mentions: { parse: [] } }),
      });
    } catch { r = null; }
    if (r?.ok) { pool.next = hook + 1; return { ok: true }; }
    if (r && r.status !== 429 && r.status < 500) return { ok: false, reason: `HTTP ${r.status}` };
    let wait = 1500 * attempt;
    if (r?.status === 429) {
      const j = await r.json().catch(() => ({}));
      wait = Math.ceil((Number(j.retry_after) || Number(r.headers.get("retry-after")) || 2) * 1000) + 100;
    }
    if (attempt < MAX_TRIES) await sleep(Math.min(wait, 30_000));
    hook = (hook + 1) % pool.urls.length;     // try the other webhook next
  }
  return { ok: false, reason: "Network or Discord server error after retries" };
}

const insertOutbox = db.prepare(`INSERT INTO webhook_outbox
  (channel,group_id,part_index,content,username,notification_type,notification_id,available_at)
  VALUES(?,?,?,?,?,?,?,?)`);
const firstPending = db.prepare("SELECT * FROM webhook_outbox WHERE channel=? AND delivered_at IS NULL ORDER BY id LIMIT 1");
const markDelivered = db.prepare("UPDATE webhook_outbox SET delivered_at=?,last_error='' WHERE id=?");
const deferDelivery = db.prepare("UPDATE webhook_outbox SET attempts=?,available_at=?,last_error=? WHERE id=?");
const pendingInGroup = db.prepare("SELECT 1 FROM webhook_outbox WHERE group_id=? AND delivered_at IS NULL LIMIT 1");
const markApplicationNotified = db.prepare("UPDATE applications SET notified=1 WHERE id=?");
const active = new Set();
const timers = new Map();
const waiters = new Map();

function finishGroup(row) {
  if (pendingInGroup.get(row.group_id)) return;
  if (row.notification_type === "application" && Number.isInteger(row.notification_id)) markApplicationNotified.run(row.notification_id);
  const resolve = waiters.get(row.group_id);
  if (resolve) { waiters.delete(row.group_id); resolve(true); }
}

function scheduleDrain(channel, delay = 0) {
  const pool = pools[channel];
  if (!pool?.urls.length) return;
  const due = Date.now() + Math.max(0, delay);
  const old = timers.get(channel);
  if (old && old.due <= due) return;
  if (old) clearTimeout(old.timer);
  const timer = setTimeout(() => {
    timers.delete(channel);
    void drainChannel(channel);
  }, Math.max(0, delay));
  timer.unref?.();
  timers.set(channel, { timer, due });
}

async function drainChannel(channel) {
  if (active.has(channel)) return;
  const pool = pools[channel];
  if (!pool?.urls.length) return;
  active.add(channel);
  try {
    while (true) {
      const row = firstPending.get(channel);
      if (!row) break;
      const wait = Number(row.available_at) - Date.now();
      if (wait > 0) { scheduleDrain(channel, wait); break; }
      const result = await postOne(pool, row.content, row.username);
      if (!result.ok) {
        const attempts = Number(row.attempts) + 1;
        const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(attempts - 1, 7));
        deferDelivery.run(attempts, Date.now() + backoff, result.reason.slice(0, 180), row.id);
        const resolve = waiters.get(row.group_id);
        if (resolve) { waiters.delete(row.group_id); resolve(false); }
        console.warn(`Discord ${channel} webhook delivery failed (${result.reason}); a retry is scheduled.`);
        scheduleDrain(channel, backoff);
        break;
      }
      markDelivered.run(Date.now(), row.id);
      finishGroup(row);
      await sleep(GAP_MS);
    }
  } catch (e) {
    console.error("Discord webhook queue error:", e?.message);
    scheduleDrain(channel, RETRY_BASE_MS);
  } finally {
    active.delete(channel);
  }
}

/**
 * Writes every chunk to SQLite before attempting delivery. Failed chunks remain queued
 * and retry with backoff after a network outage or server restart, without resending
 * chunks that Discord already accepted.
 */
export function sendToChannel(channel, text, { username = "CollabCanvas", notification = null } = {}) {
  const pool = pools[channel];
  if (!pool) return Promise.resolve(false);
  const parts = chunkText(text);
  if (!parts.length) return Promise.resolve(true);
  const groupId = randomUUID();
  const notificationType = ["application"].includes(notification?.type) ? notification.type : null;
  const notificationId = Number.isInteger(Number(notification?.id)) ? Number(notification.id) : null;
  try {
    db.exec("BEGIN IMMEDIATE");
    for (let i = 0; i < parts.length; i++) {
      const label = parts.length > 1 ? `(${i + 1}/${parts.length}) ` : "";
      insertOutbox.run(channel, groupId, i, `${label}${parts[i]}`.slice(0, 2000), String(username).slice(0, 80), notificationType, notificationId, Date.now());
    }
    db.exec("COMMIT");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch {}
    console.error("Could not queue Discord webhook message:", e?.message);
    return Promise.resolve(false);
  }
  if (!pool.urls.length) {
    console.warn(`No ${channel} webhooks configured; message saved for delivery after configuration.`);
    return Promise.resolve(false);
  }
  const done = new Promise((resolve) => waiters.set(groupId, resolve));
  scheduleDrain(channel);
  return done;
}

// Recover queued deliveries left by a restart. If no webhook is configured yet,
// the rows remain untouched until the next process start with valid configuration.
for (const channel of Object.keys(pools)) scheduleDrain(channel);
