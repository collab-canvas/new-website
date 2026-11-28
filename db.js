import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { config } from "./config.js";

export const db = new DatabaseSync(path.join(config.dataDir, "collabcanvas.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -20000; PRAGMA temp_store = MEMORY;");

const usersDDL = (name) => `CREATE TABLE IF NOT EXISTS ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id TEXT UNIQUE,
  roblox_id TEXT UNIQUE,
  roblox_name TEXT,
  google_id TEXT,
  github_id TEXT,
  github_name TEXT,
  handle TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  name_locked INTEGER NOT NULL DEFAULT 0,
  avatar TEXT,
  bio TEXT NOT NULL DEFAULT '',
  pronouns TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  banner TEXT NOT NULL DEFAULT 'aurora',
  status TEXT NOT NULL DEFAULT 'online',
  status_text TEXT NOT NULL DEFAULT '',
  prefs TEXT NOT NULL DEFAULT '{}',
  last_seen INTEGER NOT NULL DEFAULT 0,
  chat_muted_until INTEGER NOT NULL DEFAULT 0,
  support_url TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT 'free',
  plan_until INTEGER,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_tester INTEGER NOT NULL DEFAULT 0,
  private_account INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  accepted_terms_at INTEGER,
  onboarding_complete INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);`;

// --- users table: create, or upgrade older databases (discord_id used to be NOT NULL; Roblox-only accounts need it empty) ---
{
  const cols = db.prepare("PRAGMA table_info(users)").all();
  if (!cols.length) {
    db.exec(usersDDL("users"));
  } else {
    const legacy = cols.find((c) => c.name === "discord_id")?.notnull === 1;
    if (legacy) {
      const wanted = new Set(db.prepare("PRAGMA table_info(users)").all().map((c) => c.name));
      db.exec("PRAGMA foreign_keys = OFF; BEGIN;");
      try {
        db.exec(usersDDL("users_new"));
        const shared = db.prepare("PRAGMA table_info(users_new)").all().map((c) => c.name).filter((n) => wanted.has(n));
        db.exec(`INSERT INTO users_new (${shared.join(",")}) SELECT ${shared.join(",")} FROM users; DROP TABLE users; ALTER TABLE users_new RENAME TO users; COMMIT;`);
      } catch (e) { db.exec("ROLLBACK;"); throw e; }
      db.exec("PRAGMA foreign_keys = ON;");
      db.exec("UPDATE users SET onboarding_complete = 1");
    } else {
      const have = new Set(cols.map((c) => c.name));
      const add = { roblox_id: "TEXT", roblox_name: "TEXT", google_id: "TEXT", github_id: "TEXT", github_name: "TEXT", name_locked: "INTEGER NOT NULL DEFAULT 0", pronouns: "TEXT NOT NULL DEFAULT ''", location: "TEXT NOT NULL DEFAULT ''", banner: "TEXT NOT NULL DEFAULT 'aurora'", status: "TEXT NOT NULL DEFAULT 'online'", status_text: "TEXT NOT NULL DEFAULT ''", prefs: "TEXT NOT NULL DEFAULT '{}'", last_seen: "INTEGER NOT NULL DEFAULT 0", chat_muted_until: "INTEGER NOT NULL DEFAULT 0", is_tester: "INTEGER NOT NULL DEFAULT 0", private_account: "INTEGER NOT NULL DEFAULT 0", onboarding_complete: "INTEGER NOT NULL DEFAULT 1" };
      for (const [k, v] of Object.entries(add)) if (!have.has(k)) db.exec(`ALTER TABLE users ADD COLUMN ${k} ${v}`);
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_roblox ON users(roblox_id)");
    }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_id); CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github ON users(github_id);");
}

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS boards (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  looking_for TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'public',
  canvas TEXT NOT NULL DEFAULT '[]',
  cover TEXT,
  cover_ratio REAL,
  ratio REAL NOT NULL DEFAULT 0.75,
  el_count INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_boards_owner ON boards(owner_id);
CREATE INDEX IF NOT EXISTS idx_boards_vis ON boards(visibility, updated_at);
CREATE TABLE IF NOT EXISTS follows (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, board_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_board ON follows(board_id);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'web',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_board ON comments(board_id, created_at);
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  board_id TEXT REFERENCES boards(id) ON DELETE SET NULL,
  ext TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  reply_to INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_channel ON chat_messages(channel, id);
CREATE TABLE IF NOT EXISTS chat_channels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_private INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_members (
  channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id);
CREATE TABLE IF NOT EXISTS chat_invites (
  code TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  max_uses INTEGER NOT NULL DEFAULT 0,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS testers (
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_id)
);
CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,
  feed_channel_id TEXT,
  feed_tag TEXT,
  last_seq INTEGER NOT NULL DEFAULT 0
);
`);

export const now = () => Date.now();
export const newId = (n = 10) => {
  const chars = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
};


// Collaboration, staff and applications. Safe additive migrations.
db.exec(`
CREATE TABLE IF NOT EXISTS board_access (board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('coowner','manager','moderator')), created_at INTEGER NOT NULL, PRIMARY KEY(board_id,user_id));
CREATE TABLE IF NOT EXISTS staff_users (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL DEFAULT 'moderator', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS applications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, answers TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stripe_events (event_id TEXT PRIMARY KEY, processed_at INTEGER NOT NULL);
`);

// v4: blocking, private-only channels, founders.
db.exec(`
CREATE TABLE IF NOT EXISTS user_blocks (blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY(blocker_id, blocked_id));
CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON user_blocks(blocked_id);
`);
// There are no public channels any more: anything that was public becomes private (reachable only by invite link).
db.exec("UPDATE chat_channels SET is_private = 1 WHERE is_private = 0");
// Old built-in community channel history is no longer reachable, so drop it.
db.exec("DELETE FROM chat_messages WHERE channel IN ('general','showcase','feedback','help','off-topic')");
export const FOUNDER_IDS = new Set(["1483139237825085675", "1240338913424576677"]);

// v5: admin review of applications and payments (Discord webhooks are only a copy; the admin panel is the source of truth).
{
  const have = new Set(db.prepare("PRAGMA table_info(applications)").all().map((c) => c.name));
  const add = { reviewed_by: "INTEGER", reviewed_at: "INTEGER", review_note: "TEXT NOT NULL DEFAULT ''", notified: "INTEGER NOT NULL DEFAULT 0" };
  for (const [k, v] of Object.entries(add)) if (!have.has(k)) db.exec(`ALTER TABLE applications ADD COLUMN ${k} ${v}`);
}
db.exec(`
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                      -- subscription | gift | tip | advertisement
  ref TEXT UNIQUE NOT NULL,                -- Stripe checkout session id (makes recording idempotent)
  sub_id TEXT,                             -- Stripe subscription id (subscriptions only)
  user_id INTEGER,                         -- who paid
  recipient_id INTEGER,                    -- gifts only
  plan TEXT,
  months INTEGER,
  amount_pence INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',           -- gift / tip message from the payer
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | denied
  reviewed_by INTEGER,
  reviewed_at INTEGER,
  review_note TEXT NOT NULL DEFAULT '',
  notified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_sub ON payments(sub_id);
`);

// Consent records are kept server-side so browser-only checkbox bypasses cannot submit.
db.exec(`CREATE TABLE IF NOT EXISTS user_consents (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, purpose TEXT NOT NULL, version TEXT NOT NULL, accepted_at INTEGER NOT NULL, PRIMARY KEY(user_id,purpose));`);


// v6 social graph, board engagement, reposts and moderated advertisements.
db.exec(`
CREATE TABLE IF NOT EXISTS user_follows (follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, followed_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY(follower_id,followed_id), CHECK(follower_id <> followed_id));
CREATE INDEX IF NOT EXISTS idx_user_follows_followed ON user_follows(followed_id);
CREATE TABLE IF NOT EXISTS board_likes (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY(user_id,board_id));
CREATE TABLE IF NOT EXISTS board_reposts (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY(user_id,board_id));
CREATE TABLE IF NOT EXISTS bot_heartbeats (bot_id TEXT PRIMARY KEY, bot_name TEXT NOT NULL, last_seen INTEGER NOT NULL, details TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS advertisements (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT NOT NULL, image_url TEXT NOT NULL DEFAULT '', invite_url TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', paid INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, reviewed_at INTEGER, reviewed_by INTEGER REFERENCES users(id));
`);
// v11: remember the advertiser's original image link (so a removed ad can be re-approved) and index the public ad query.
if (!db.prepare("PRAGMA table_info(advertisements)").all().some((c) => c.name === "source_image_url")) db.exec("ALTER TABLE advertisements ADD COLUMN source_image_url TEXT NOT NULL DEFAULT ''");
db.exec("CREATE INDEX IF NOT EXISTS idx_ads_live ON advertisements(status, paid, created_at)");


// Private-account follow requests. Existing followers remain approved when an account is made private.
db.exec(`CREATE TABLE IF NOT EXISTS follow_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE(requester_id,target_id),
  CHECK(requester_id <> target_id)
);
CREATE INDEX IF NOT EXISTS idx_follow_requests_target ON follow_requests(target_id,created_at DESC);`);

// v7 performance: the like/repost counts on every board card were full-table scans.
db.exec(`CREATE INDEX IF NOT EXISTS idx_board_likes_board ON board_likes(board_id);
CREATE INDEX IF NOT EXISTS idx_board_reposts_board ON board_reposts(board_id);
CREATE INDEX IF NOT EXISTS idx_follow_requests_requester ON follow_requests(requester_id);
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker ON user_blocks(blocker_id);`);

// Durable Discord delivery queue. A temporary outage must not lose application/payment notices.
db.exec(`CREATE TABLE IF NOT EXISTS webhook_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL CHECK(channel IN ('applications','payments')),
  group_id TEXT NOT NULL,
  part_index INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT 'CollabCanvas',
  notification_type TEXT,
  notification_id INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at INTEGER NOT NULL,
  delivered_at INTEGER,
  last_error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_webhook_outbox_pending ON webhook_outbox(channel, delivered_at, id);`);

// Moderation audit records are durable and retained independently of the webhook.
db.exec(`
CREATE TABLE IF NOT EXISTS moderation_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_handle TEXT NOT NULL,
  target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_handle TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'user',
  target_ref TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  duration_minutes INTEGER,
  witnesses_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moderation_logs_created ON moderation_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_moderation_logs_target ON moderation_logs(target_handle, id DESC);
CREATE TABLE IF NOT EXISTS moderation_webhook_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  log_id INTEGER NOT NULL REFERENCES moderation_logs(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at INTEGER NOT NULL,
  delivered_at INTEGER,
  last_error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_moderation_webhook_pending ON moderation_webhook_outbox(delivered_at, available_at, id);
`);
