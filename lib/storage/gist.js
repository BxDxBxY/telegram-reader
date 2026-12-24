"use strict";
// GitHub Gist backend. No transactions: `write` is last-writer-wins, so callers
// must re-read and merge right before writing (lib/db.js does).
const { request } = require("../http");
const log = require("../log");

const API = "https://api.github.com";

function createGistStorage({ id, token, http = request } = {}) {
  let etag = null;
  let files = null; // last known { name: {content, truncated, raw_url} }

  const headers = () => ({
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "UWED-Helpdesk-Engine/5.0",
    "X-GitHub-Api-Version": "2022-11-28",
  });

  async function fetchFiles() {
    // Conditional request: a 304 is not counted against GitHub's rate limit and
    // saves downloading both documents again.
    const res = await http(`${API}/gists/${id}`, {
      headers: { ...headers(), ...(etag && files ? { "If-None-Match": etag } : {}) },
      timeoutMs: 8000,
    });
    if (res.status === 304 && files) return files;
    if (res.status !== 200) throw new Error(`Gist read failed: HTTP ${res.status}`);
    const gist = res.json();
    if (!gist || !gist.files) throw new Error("Gist read failed: malformed response");
    files = gist.files;
    etag = res.headers.etag || null;
    return files;
  }

  return {
    kind: "gist",
    atomic: false,

    async read(name) {
      if (!token || !id) return { ok: false, error: "gist_not_configured" };
      try {
        const file = (await fetchFiles())[name];
        if (!file) return { ok: true, value: null, version: null };
        if (file.truncated) {
          // The API cuts files over 1 MB; parsing the cut content would look
          // like a corrupt database.
          const raw = await http(file.raw_url, { headers: { "User-Agent": "UWED-Helpdesk-Engine/5.0" }, timeoutMs: 12000 });
          if (raw.status !== 200) throw new Error(`Gist raw read failed: HTTP ${raw.status}`);
          file.content = raw.body.toString("utf-8");
          file.truncated = false;
        }
        return { ok: true, value: file.content || null, version: null };
      } catch (e) {
        log.warn("storage.read_failed", { backend: "gist", name, error: e });
        return { ok: false, error: String(e.message || e) };
      }
    },

    async write(name, content) {
      if (!token || !id) return { ok: false, error: "gist_not_configured" };
      try {
        const res = await http(`${API}/gists/${id}`, {
          method: "PATCH",
          headers: { ...headers(), "Content-Type": "application/json" },
          body: JSON.stringify({ files: { [name]: { content } } }),
          timeoutMs: 12000,
        });
        if (res.status !== 200) throw new Error(`Gist write failed: HTTP ${res.status}`);
        etag = null; // our cached copy is outdated
        return { ok: true };
      } catch (e) {
        etag = null;
        log.error("storage.write_failed", { backend: "gist", name, bytes: content.length, error: e });
        return { ok: false, error: String(e.message || e) };
      }
    },
  };
}

module.exports = { createGistStorage };
