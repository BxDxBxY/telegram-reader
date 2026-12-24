"use strict";
// In-process backend for tests and local development.
function createMemoryStorage(initial = {}) {
  const docs = new Map(Object.entries(initial).map(([k, v]) => [k, { value: v, version: 1 }]));
  return {
    kind: "memory",
    atomic: true,
    docs,
    async read(name) {
      const d = docs.get(name);
      return { ok: true, value: d ? d.value : null, version: d ? d.version : 0 };
    },
    async write(name, content, version) {
      const current = docs.get(name);
      if ((current ? current.version : 0) !== version) return { ok: false, conflict: true };
      docs.set(name, { value: content, version: (current ? current.version : 0) + 1 });
      return { ok: true };
    },
  };
}

module.exports = { createMemoryStorage };
