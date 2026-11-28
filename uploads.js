import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { db, now } from "./db.js";
import { config } from "./config.js";
import { limitsFor } from "./auth.js";
import { imageExt } from "./sanitize.js";
import { assertImageSafe } from "./moderation.js";

export async function saveImage(user, boardId, buf) {
  const lim = limitsFor(user);
  if (buf.length > lim.imageBytes) throw new Error(`Images can be up to ${Math.round(lim.imageBytes / 1048576)} MB.`);
  const ext = imageExt(buf);
  if (!ext) throw new Error("Only PNG, JPG, GIF or WebP images are supported.");
  const used = db.prepare("SELECT COALESCE(SUM(bytes),0) s FROM uploads WHERE user_id = ?").get(user.id).s;
  if (used + buf.length > lim.storageBytes) throw new Error("You've used all your storage. Delete old images");
  await assertImageSafe(buf);   // nudity check: flagged images are rejected before anything is stored
  const id = crypto.randomBytes(9).toString("hex");
  fs.writeFileSync(path.join(config.uploadDir, `${id}.${ext}`), buf);
  db.prepare("INSERT INTO uploads (id, user_id, board_id, ext, bytes, created_at) VALUES (?,?,?,?,?,?)").run(id, user.id, boardId, ext, buf.length, now());
  return { url: `/uploads/${id}.${ext}`, bytes: buf.length };
}

export function deleteUploadsFor(where, ...args) {
  const rows = db.prepare(`SELECT id, ext FROM uploads WHERE ${where}`).all(...args);
  for (const r of rows) fs.rm(path.join(config.uploadDir, `${r.id}.${r.ext}`), () => {});
  return rows.length;
}

export const storageUsed = (userId) => db.prepare("SELECT COALESCE(SUM(bytes),0) s FROM uploads WHERE user_id = ?").get(userId).s;
