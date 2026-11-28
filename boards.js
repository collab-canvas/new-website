import { db, now, newId } from "./db.js";
import { limitsFor, publicUser } from "./auth.js";
import { normalizeTags } from "./tags.js";
import { cleanField } from "./filter.js";
import { assertCleanText } from "./moderation.js";
import { notify, snippet } from "./notify.js";

const CARD_COLS = `b.seq, b.id, b.title, b.description, b.looking_for, b.tags, b.visibility, b.cover, b.cover_ratio, b.ratio, b.el_count, b.views, b.created_at, b.updated_at,
  u.handle AS o_handle, u.display_name AS o_name, u.avatar AS o_avatar, u.discord_id AS o_discord, u.id AS o_id, u.private_account AS o_private,
  (SELECT COUNT(*) FROM follows f WHERE f.board_id = b.id) AS followers,
  (SELECT COUNT(*) FROM comments c WHERE c.board_id = b.id) AS comment_count,
  (SELECT COUNT(*) FROM board_likes l WHERE l.board_id = b.id) AS like_count`;

export function toCard(r, followingSet, viewerId) {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    lookingFor: r.looking_for,
    tags: JSON.parse(r.tags || "[]"),
    visibility: r.visibility,
    cover: r.cover,
    coverRatio: r.cover_ratio,
    ratio: r.ratio,
    elCount: r.el_count,
    views: r.views,
    followers: r.followers,
    comments: r.comment_count,
    likes: r.like_count || 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    seq: r.seq,
    owner: { id: r.o_id, handle: r.o_handle, name: r.o_name, avatar: r.o_avatar },
    following: followingSet ? followingSet.has(r.id) : undefined,
    liked: viewerId ? !!likedStmt.get(viewerId, r.id) : false,
  };
}

const likedStmt = db.prepare("SELECT 1 FROM board_likes WHERE user_id=? AND board_id=?");
const likeEsc = (s) => s.replace(/[\\%_]/g, (c) => "\\" + c);

export function listBoards({ sort = "trending", tag, q, ownerId, viewer, limit = 24, offset = 0, includeOwnPrivate = false, afterSeq, createdBefore }) {
  limit = Math.min(50, Math.max(1, Number(limit) || 24));
  offset = Math.max(0, Number(offset) || 0);
  const where = [];
  const args = [];
  if (sort === "following") {
    if (!viewer) return [];
    where.push("b.id IN (SELECT board_id FROM follows WHERE user_id = ?)");
    args.push(viewer.id);
    where.push("(b.visibility != 'private' OR b.owner_id = ?)");
    args.push(viewer.id);
  } else if (includeOwnPrivate && viewer && ownerId === viewer.id) {
    where.push("b.owner_id = ?");
    args.push(ownerId);
  } else {
    where.push("b.visibility = 'public'");
    if (ownerId) { where.push("b.owner_id = ?"); args.push(ownerId); }
  }
  if (!(includeOwnPrivate && viewer && ownerId === viewer.id)) {
    where.push("(COALESCE(u.private_account,0)=0 OR u.id = ? OR EXISTS (SELECT 1 FROM user_follows uf WHERE uf.follower_id=? AND uf.followed_id=u.id))");
    args.push(viewer?.id || -1, viewer?.id || -1);
  }
  if (tag) {
    where.push("b.tags LIKE ? ESCAPE '\\'");
    args.push(`%"${likeEsc(String(tag))}"%`);
  }
  if (q) {
    const like = `%${likeEsc(String(q).slice(0, 80))}%`;
    where.push("(b.title LIKE ? ESCAPE '\\' OR b.description LIKE ? ESCAPE '\\' OR b.tags LIKE ? ESCAPE '\\' OR b.looking_for LIKE ? ESCAPE '\\')");
    args.push(like, like, like, like);
  }
  if (afterSeq != null) { where.push("b.seq > ?"); args.push(Number(afterSeq)); }
  if (createdBefore != null) { where.push("b.created_at <= ?"); args.push(Number(createdBefore)); }
  const base = `SELECT ${CARD_COLS} FROM boards b JOIN users u ON u.id = b.owner_id WHERE ${where.join(" AND ")}`;
  let rows;
  if (sort === "trending") {
    rows = db.prepare(`${base} ORDER BY b.updated_at DESC LIMIT 400`).all(...args);
    const t = now();
    const score = (r) => (r.followers * 3 + r.comment_count * 2 + Math.log(r.views + 1) + 0.5 * Math.min(r.el_count, 20) / 20) / Math.pow((t - r.updated_at) / 86400000 + 2, 1.3);
    rows = rows.sort((a, b) => score(b) - score(a)).slice(offset, offset + limit);
  } else {
    const order = { new: "b.seq DESC", top: "followers DESC, b.updated_at DESC", updated: "b.updated_at DESC", following: "b.updated_at DESC", oldest: "b.seq ASC" }[sort] || "b.updated_at DESC";
    rows = db.prepare(`${base} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, limit, offset);
  }
  const fs = viewer ? new Set(db.prepare("SELECT board_id FROM follows WHERE user_id = ?").all(viewer.id).map((r) => r.board_id)) : null;
  return rows.map((r) => toCard(r, fs, viewer?.id));
}

export function getBoardRow(id) {
  return db.prepare(`SELECT ${CARD_COLS}, b.canvas FROM boards b JOIN users u ON u.id = b.owner_id WHERE b.id = ?`).get(id);
}
export const canView = (row, user) => {
  const ownerPrivate = !!row.o_private && !(user && (user.id === row.o_id || user.is_admin || db.prepare("SELECT 1 FROM user_follows WHERE follower_id=? AND followed_id=?").get(user.id,row.o_id)));
  if (ownerPrivate) return false;
  return row.visibility !== "private" || (!!user && (user.id === row.o_id || user.is_admin || !!db.prepare("SELECT 1 FROM board_access WHERE board_id=? AND user_id=?").get(row.id,user.id)));
};
export const canEdit = (row, user) => !!user && (user.id === row.o_id || !!user.is_admin || !!db.prepare("SELECT 1 FROM board_access WHERE board_id=? AND user_id=? AND role IN ('coowner','manager')").get(row.id,user.id));

export function validateMeta(data, user, { partial = false } = {}) {
  const out = {};
  if (!partial || data.title !== undefined) {
    const t = String(data.title || "").trim();
    if (t.length < 2 || t.length > 80) throw new Error("Give your board a title (2–80 characters).");
    assertCleanText(t, "title");
    out.title = cleanField(t, "title", { max: 80, strict: true });
  }
  if (data.description !== undefined) { assertCleanText(data.description, "description"); out.description = cleanField(data.description, "description", { max: 600 }); }
  if (data.lookingFor !== undefined) { out.looking_for = String(data.lookingFor).trim().slice(0, 240); assertCleanText(out.looking_for, "“looking for” line"); }
  if (data.tags !== undefined) out.tags = JSON.stringify(normalizeTags(data.tags, limitsFor(user).tags));
  if (data.visibility !== undefined) {
    if (!["public", "unlisted", "private"].includes(data.visibility)) throw new Error("Invalid visibility.");
    out.visibility = data.visibility;
  }
  return out;
}

export function createBoard(user, data) {
  const lim = limitsFor(user);
  const count = db.prepare("SELECT COUNT(*) c FROM boards WHERE owner_id = ?").get(user.id).c;
  if (count >= lim.boards) throw new Error("Board limit reached.");
  const meta = validateMeta({ visibility: "public", ...data }, user);
  const id = newId(10);
  const t = now();
  db.prepare(
    `INSERT INTO boards (id, owner_id, title, description, looking_for, tags, visibility, canvas, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, user.id, meta.title, meta.description || "", meta.looking_for || "", meta.tags || "[]", meta.visibility, "[]", t, t);
  return id;
}

export function fullBoard(row, viewer) {
  const card = toCard(row, viewer ? new Set(db.prepare("SELECT board_id FROM follows WHERE user_id = ? AND board_id = ?").all(viewer.id, row.id).map((r) => r.board_id)) : null, viewer?.id);
  const accessRole = viewer ? db.prepare("SELECT role FROM board_access WHERE board_id=? AND user_id=?").get(row.id,viewer.id)?.role || null : null;
  return { ...card, canEdit: canEdit(row, viewer), canModerate: !!viewer && (viewer.id===row.o_id || !!viewer.is_admin || !!accessRole), accessRole, canvas: JSON.parse(row.canvas || "[]") };
}

export function listComments(boardId) {
  return db
    .prepare(
      `SELECT c.id, c.body, c.source, c.created_at, u.id uid, u.handle, u.display_name, u.avatar
       FROM comments c JOIN users u ON u.id = c.user_id WHERE c.board_id = ? ORDER BY c.created_at ASC LIMIT 500`,
    )
    .all(boardId)
    .map((c) => ({ id: c.id, body: c.body, source: c.source, createdAt: c.created_at, user: publicUser({ id: c.uid, handle: c.handle, display_name: c.display_name, avatar: c.avatar }) }));
}

const lastComment = new Map();
export function addComment(user, boardId, body, source = "web") {
  let text = String(body || "").trim();
  if (!text) throw new Error("Write something first.");
  if (text.length > 1500) throw new Error("Comments can be up to 1,500 characters.");
  assertCleanText(text, "comment");   // swearing is rejected, not starred out: feedback should be respectful
  text = cleanField(text, "comment", { max: 1500 });
  const last = lastComment.get(user.id) || 0;
  if (now() - last < 3000) throw new Error("Slow down a little — try again in a few seconds.");
  if (lastComment.size > 2000) for (const [k, t] of lastComment) if (now() - t > 60_000) lastComment.delete(k);
  lastComment.set(user.id, now());
  const info = db.prepare("INSERT INTO comments (board_id, user_id, body, source, created_at) VALUES (?,?,?,?,?)").run(boardId, user.id, text, source, now());
  const commentId = info.lastInsertRowid;
  const board = db.prepare("SELECT owner_id, title, visibility FROM boards WHERE id = ?").get(boardId);
  if (board) {
    const url = `/b/${boardId}`, notified = new Set();
    // @mentions only reach people when the board is public, so a private board never leaks to non-members.
    if (board.visibility === "public") {
      const handles = [...new Set((text.match(/(?<![a-z0-9_.])@([a-z0-9_.]{2,32})/gi) || []).map((m) => m.slice(1).toLowerCase()))].slice(0, 5);
      for (const hd of handles) {
        const u = db.prepare("SELECT id FROM users WHERE handle = ?").get(hd);
        if (u && u.id !== user.id) { notified.add(u.id); notify(u.id, "mention", { actorId: user.id, ref: `c${commentId}`, url, body: `mentioned you in a comment on “${snippet(board.title, 40)}”: ${snippet(text)}` }); }
      }
    }
    if (!notified.has(board.owner_id)) notify(board.owner_id, "comment", { actorId: user.id, ref: `c${commentId}`, url, body: `commented on “${snippet(board.title, 40)}”: ${snippet(text)}` });
  }
  return commentId;
}

export function setFollow(userId, boardId, on) {
  if (on) {
    const r = db.prepare("INSERT OR IGNORE INTO follows (user_id, board_id, created_at) VALUES (?,?,?)").run(userId, boardId, now());
    const board = r.changes ? db.prepare("SELECT owner_id, title FROM boards WHERE id = ?").get(boardId) : null;
    if (board) notify(board.owner_id, "board_follow", { actorId: userId, ref: boardId, url: `/b/${boardId}`, body: `followed your board “${snippet(board.title, 40)}”.` });
  }
  else db.prepare("DELETE FROM follows WHERE user_id = ? AND board_id = ?").run(userId, boardId);
  return db.prepare("SELECT COUNT(*) c FROM follows WHERE board_id = ?").get(boardId).c;
}

export function userStats(userId) {
  return {
    boards: db.prepare("SELECT COUNT(*) c FROM boards WHERE owner_id = ? AND visibility = 'public'").get(userId).c,
    followers: db.prepare("SELECT COUNT(*) c FROM follows f JOIN boards b ON b.id = f.board_id WHERE b.owner_id = ? AND b.visibility = 'public'").get(userId).c,
    following: db.prepare("SELECT COUNT(*) c FROM follows WHERE user_id = ?").get(userId).c,
    feedbackGiven: db.prepare("SELECT COUNT(*) c FROM comments WHERE user_id = ?").get(userId).c,
  };
}
