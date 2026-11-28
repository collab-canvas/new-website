import { config } from "./config.js";
import { db, now } from "./db.js";

const HOOK_HOSTS = new Set(["discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com"]);
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 60 * 60_000;

function validWebhook() {
  if (!config.moderationWebhook) return false;
  try {
    const url = new URL(config.moderationWebhook);
    return url.protocol === "https:"
      && HOOK_HOSTS.has(url.hostname.toLowerCase())
      && /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/.test(url.pathname);
  } catch {
    return false;
  }
}

const cleanText = (value, max) => String(value ?? "")
  .replace(/[\u0000-\u001f\u007f]/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, max);

function resolveWitnesses(handles, actorId, targetId) {
  if (handles == null) return [];
  if (!Array.isArray(handles)) throw new Error("Witnesses must be selected from the user list.");
  const normalized = [...new Set(handles.map((value) => cleanText(value, 40).replace(/^@+/, "").toLowerCase()).filter(Boolean))];
  if (normalized.length > 5) throw new Error("Choose no more than five witnesses.");
  if (!normalized.length) return [];
  const placeholders = normalized.map(() => "?").join(",");
  const rows = db.prepare(`SELECT id, handle, display_name AS name FROM users WHERE handle IN (${placeholders})`).all(...normalized);
  if (rows.length !== normalized.length) throw new Error("One or more selected witnesses could not be found.");
  if (rows.some((row) => row.id === actorId || row.id === targetId)) throw new Error("The moderator and target cannot be selected as witnesses.");
  const byHandle = new Map(rows.map((row) => [row.handle, row]));
  return normalized.map((handle) => {
    const row = byHandle.get(handle);
    return { id: row.id, handle: row.handle, name: row.name };
  });
}

function formatWebhook({ action, actorHandle, targetHandle, targetType, targetRef, reason, durationMinutes, witnesses }) {
  const lines = [
    `**CollabCanvas moderation · ${action.replaceAll("_", " ")}**`,
    `Moderator: @${actorHandle}`,
    `Target: ${targetHandle ? (targetType === "user" ? `@${targetHandle}` : targetHandle) : targetType}`,
    targetRef ? `Reference: ${targetType} ${targetRef}` : "",
    Number.isInteger(durationMinutes) ? `Duration: ${durationMinutes} minute(s)` : "",
    `Reason: ${reason}`,
    witnesses.length ? `Witnesses: ${witnesses.map((person) => `@${person.handle}`).join(", ")}` : "Witnesses: none recorded",
  ];
  return lines.filter(Boolean).join("\n").slice(0, 1800);
}

let active = false;
let scheduled = null;

function scheduleDrain(delay = 0) {
  if (!validWebhook()) return;
  const due = Date.now() + Math.max(0, delay);
  if (scheduled && scheduled.due <= due) return;
  if (scheduled) clearTimeout(scheduled.timer);
  const timer = setTimeout(() => {
    scheduled = null;
    void drainOutbox();
  }, Math.max(0, delay));
  timer.unref?.();
  scheduled = { timer, due };
}

async function drainOutbox() {
  if (active || !validWebhook()) return;
  active = true;
  try {
    while (true) {
      const row = db.prepare("SELECT * FROM moderation_webhook_outbox WHERE delivered_at IS NULL ORDER BY id LIMIT 1").get();
      if (!row) break;
      const wait = Number(row.available_at) - Date.now();
      if (wait > 0) {
        scheduleDrain(wait);
        break;
      }
      let response = null;
      try {
        response = await fetch(config.moderationWebhook, {
          method: "POST",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            username: "CollabCanvas moderation",
            content: row.content,
            allowed_mentions: { parse: [] },
          }),
        });
      } catch {
        response = null;
      }
      if (response?.ok) {
        db.prepare("UPDATE moderation_webhook_outbox SET delivered_at = ?, last_error = '' WHERE id = ?").run(now(), row.id);
        continue;
      }
      let retryMs = RETRY_BASE_MS * Math.min(2 ** Math.min(Number(row.attempts), 7), 128);
      let error = response ? `HTTP ${response.status}` : "Network error";
      if (response?.status === 429) {
        const body = await response.json().catch(() => ({}));
        retryMs = Math.max(1_000, Math.ceil((Number(body.retry_after) || Number(response.headers.get("retry-after")) || 2) * 1000) + 100);
        error = "HTTP 429";
      }
      retryMs = Math.min(retryMs, RETRY_MAX_MS);
      db.prepare("UPDATE moderation_webhook_outbox SET attempts = attempts + 1, available_at = ?, last_error = ? WHERE id = ?")
        .run(now() + retryMs, error, row.id);
      scheduleDrain(retryMs);
      break;
    }
  } catch (error) {
    console.warn("Moderation webhook queue error:", error?.message || "Unknown error");
    scheduleDrain(RETRY_BASE_MS);
  } finally {
    active = false;
  }
}

/**
 * Apply a synchronous database change and its audit record in one transaction.
 * The audit row and webhook outbox entry commit together, so moderation still
 * has a durable record if Discord is unavailable.
 */
export function recordModerationAction({
  actor,
  target = null,
  targetHandle = "",
  action,
  targetType = "user",
  targetRef = "",
  reason = "",
  durationMinutes = null,
  witnesses = [],
  metadata = {},
}, apply = () => undefined) {
  if (!actor?.id || !actor?.handle) throw new Error("A signed-in moderator is required.");
  const safeAction = cleanText(action, 50).toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!safeAction) throw new Error("Choose a moderation action.");
  const safeReason = cleanText(reason, 500) || "Moderation action recorded without a reason.";
  const safeTargetType = cleanText(targetType, 30) || "user";
  const safeTargetRef = cleanText(targetRef, 120);
  const resolvedTargetHandle = cleanText(target?.handle || targetHandle, 80);
  const targetId = Number.isInteger(Number(target?.id)) ? Number(target.id) : null;
  const witnessRows = resolveWitnesses(witnesses, actor.id, targetId);
  let metadataJson = "{}";
  try {
    metadataJson = JSON.stringify(metadata && typeof metadata === "object" ? metadata : {});
    if (metadataJson.length > 2000) metadataJson = "{}";
  } catch {
    metadataJson = "{}";
  }
  const minutes = Number.isInteger(durationMinutes) ? Math.max(0, Math.min(durationMinutes, 43_200)) : null;
  const payload = formatWebhook({
    action: safeAction,
    actorHandle: cleanText(actor.handle, 80),
    targetHandle: resolvedTargetHandle,
    targetType: safeTargetType,
    targetRef: safeTargetRef,
    reason: safeReason,
    durationMinutes: minutes,
    witnesses: witnessRows,
  });

  db.exec("BEGIN IMMEDIATE");
  try {
    const result = apply();
    const inserted = db.prepare(`INSERT INTO moderation_logs
      (actor_id, actor_handle, target_user_id, target_handle, action, target_type, target_ref, reason, duration_minutes, witnesses_json, metadata_json, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(actor.id, cleanText(actor.handle, 80), targetId, resolvedTargetHandle, safeAction, safeTargetType, safeTargetRef, safeReason, minutes, JSON.stringify(witnessRows), metadataJson, now());
    db.prepare("INSERT INTO moderation_webhook_outbox (log_id, content, available_at) VALUES (?,?,?)")
      .run(Number(inserted.lastInsertRowid), payload, now());
    db.exec("COMMIT");
    scheduleDrain();
    return { logId: Number(inserted.lastInsertRowid), result };
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

export function moderationWebhookStatus() {
  return {
    configured: Boolean(config.moderationWebhook),
    valid: validWebhook(),
    pending: db.prepare("SELECT COUNT(*) AS count FROM moderation_webhook_outbox WHERE delivered_at IS NULL").get().count,
  };
}

if (validWebhook()) scheduleDrain(500);
