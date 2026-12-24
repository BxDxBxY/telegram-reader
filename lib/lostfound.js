"use strict";
// Lost & found / student exchange board, stored in the shared database.
const crypto = require("crypto");
const { tashkentStamp } = require("./time");

const KINDS = ["lost", "found", "exchange"];

const TTL_MS = 30 * 86400000;
const MAX_POSTS = 200;
const MAX_ACTIVE_PER_USER = 10;
const clean = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);

const activePosts = (db, nowMs = Date.now()) =>
  db.lost_found.filter((p) => p && !p.resolved && nowMs - (p.created_ms || 0) < TTL_MS);

/** Public view: `mine` replaces the owner's ID. */
const listPosts = (db, viewerUid, nowMs = Date.now()) =>
  activePosts(db, nowMs).map(({ uid, ...p }) => ({ ...p, mine: Boolean(viewerUid) && String(uid) === String(viewerUid) }));

function addPost(db, uid, input, nowMs = Date.now()) {
  const title = clean(input.title, 100);
  if (title.length < 3) return { error: "title_required" };
  if (activePosts(db, nowMs).filter((p) => String(p.uid) === String(uid)).length >= MAX_ACTIVE_PER_USER) return { error: "too_many" };
  const post = {
    id: `lf_${nowMs.toString(36)}${crypto.randomBytes(3).toString("hex")}`,
    uid: String(uid),
    kind: KINDS.includes(input.kind) ? input.kind : "lost",
    title,
    desc: clean(input.desc, 400),
    place: clean(input.place, 80) || "UWED",
    author: clean(input.author, 60),
    contact: clean(input.contact, 50).replace(/^@/, "").replace(/[^\w+() -]/g, ""),
    created_at: tashkentStamp(nowMs).slice(0, 16),
    created_ms: nowMs,
  };
  db.lost_found = [post, ...db.lost_found.filter((p) => nowMs - (p.created_ms || 0) < TTL_MS)].slice(0, MAX_POSTS);
  return { post };
}

function resolvePost(db, uid, id, isAdmin = false) {
  const post = db.lost_found.find((p) => p.id === id);
  if (!post || (!isAdmin && String(post.uid) !== String(uid))) return false;
  post.resolved = true;
  return true;
}

module.exports = { listPosts, addPost, resolvePost };
