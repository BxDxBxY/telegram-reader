"use strict";
// Three-way merge for the JSON document database.
//
// Several serverless instances read, modify and write the same document. A
// plain "write what I have" loses every change made by others since my read
// (e.g. the alerts job overwriting a subscription saved while it was running).
// Instead we keep the version we started from (`base`), and replay only OUR
// changes on top of the CURRENT remote version (`theirs`).

// Lists whose elements are independent records: additions/removals/edits from
// both sides are combined. Any other array is treated as one value.
const RECORD_LISTS = new Set([
  "feedbacks", "events", "campus_events", "tracked_channels", "attending_events",
  "sent_messages", "last_actions", "sources", "lost_found", "messages", "delivery_log",
]);
// Numbers that count things: concurrent increments add up.
const COUNTER_PARENTS = new Set(["rooms", "searches", "blocks", "actions", "teachers", "students", "top_actions", "metrics"]);
const COUNTER_KEYS = new Set(["actions_count"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
// Keys come from user input (searches, room names): never touch the prototype.
const safeKey = (k) => k !== "__proto__" && k !== "constructor" && k !== "prototype";
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function mergeValue(base, theirs, mine, key, parent) {
  if (same(mine, base)) return clone(theirs);
  // Before the equality shortcut: two instances both counting 0 -> 1 must give 2.
  const isCounter = COUNTER_PARENTS.has(parent) || COUNTER_KEYS.has(key);
  if (isCounter && typeof mine === "number" && typeof theirs === "number") {
    return theirs + (mine - (typeof base === "number" ? base : 0));
  }
  if (same(theirs, base)) return clone(mine);

  if (isObj(mine) && isObj(theirs)) return mergeObject(isObj(base) ? base : {}, theirs, mine, key);
  if (Array.isArray(mine) && Array.isArray(theirs) && RECORD_LISTS.has(key)) {
    return mergeRecords(Array.isArray(base) ? base : [], theirs, mine);
  }
  if (typeof mine === "number" && typeof theirs === "number" && /(_ms|_ts|_at)$/.test(key || "")) {
    return Math.max(mine, theirs);
  }
  return clone(mine);
}

function mergeObject(base, theirs, mine, selfKey) {
  const out = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    if (!safeKey(k)) continue;
    const inBase = has(base, k);
    if (!has(mine, k)) {
      // Deleted by us, unless it never existed for us (added remotely) or it is
      // an expired room report that someone has re-reported meanwhile.
      if (!inBase || (selfKey === "room_reports" && !same(theirs[k], base[k]))) out[k] = clone(theirs[k]);
      continue;
    }
    if (!has(theirs, k)) {
      // Deleted remotely: keep it deleted unless we changed it.
      if (!inBase || !same(mine[k], base[k])) out[k] = clone(mine[k]);
      continue;
    }
    out[k] = mergeValue(inBase ? base[k] : undefined, theirs[k], mine[k], k, selfKey);
  }
  return out;
}

const recordKey = (x) => (isObj(x) && x.id !== undefined ? `id:${x.id}` : JSON.stringify(x));

function mergeRecords(base, theirs, mine) {
  const baseMap = new Map(base.map((x) => [recordKey(x), x]));
  const mineMap = new Map(mine.map((x) => [recordKey(x), x]));
  const theirKeys = new Set(theirs.map(recordKey));

  const kept = [];
  for (const t of theirs) {
    const k = recordKey(t);
    if (!mineMap.has(k)) {
      if (!baseMap.has(k)) kept.push(clone(t)); // added remotely
      continue; // otherwise removed by us
    }
    kept.push(mergeValue(baseMap.get(k), t, mineMap.get(k), "item", "list"));
  }
  // New records are prepended (logs, feeds) or appended (messages) by callers;
  // preserve whichever side they were added on.
  const head = [];
  const tail = [];
  let seenKnown = false;
  for (const m of mine) {
    const k = recordKey(m);
    if (theirKeys.has(k) || baseMap.has(k)) seenKnown = true;
    else (seenKnown ? tail : head).push(clone(m));
  }
  return [...head, ...kept, ...tail];
}

function merge3(base, theirs, mine) {
  return mergeObject(base || {}, theirs || {}, mine || {}, "");
}

module.exports = { merge3, safeKey };
