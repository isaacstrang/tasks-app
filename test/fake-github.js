"use strict";
// An in-memory GitHub Contents API for the capture tests. Same sha rule as the
// one in test/e2e.js: the sha is the sha1 of the text, a PUT with a stale sha
// is a 409, and a PUT with no sha onto an existing path is a 422.
const crypto = require("node:crypto");

const shaOf = t => crypto.createHash("sha1").update(t, "utf8").digest("hex");
// GitHub wraps its base64 at 60 columns. Do the same so the decoder meets it.
const wrap = s => s.replace(/(.{60})/g, "$1\n");

function makeFakeGitHub(initial){
  const files = { ...initial };
  const calls = [];
  const failures = [];   // { method, path, status, then }
  const state = { files, calls, allStatus: null };

  const reply = (status, body) => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  });

  async function fetch(url, init = {}){
    const u = new URL(url);
    const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
    if (u.origin !== "https://api.github.com" || !m) return reply(404, { message: "Not Found" });
    const method = init.method || "GET";
    const path = m[2].split("/").map(decodeURIComponent).join("/");
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path, repo: m[1], ref: u.searchParams.get("ref"),
                 branch: body && body.branch, message: body && body.message,
                 auth: init.headers && init.headers.Authorization });

    if (state.allStatus) return reply(state.allStatus, { message: "forced" });
    const fi = failures.findIndex(f => f.method === method && f.path === path);
    if (fi > -1){
      const f = failures.splice(fi, 1)[0];
      if (f.then) f.then(files);
      return reply(f.status, { message: "forced" });
    }

    if (method === "GET"){
      if (!(path in files)) return reply(404, { message: "Not Found" });
      return reply(200, {
        encoding: "base64",
        content: wrap(Buffer.from(files[path], "utf8").toString("base64")),
        sha: shaOf(files[path]),
      });
    }
    if (method === "PUT"){
      const exists = path in files;
      if (exists && !body.sha) return reply(422, { message: "sha was not supplied" });
      if ((body.sha || null) !== (exists ? shaOf(files[path]) : null)){
        return reply(409, { message: "sha mismatch" });
      }
      files[path] = Buffer.from(body.content, "base64").toString("utf8");
      return reply(exists ? 200 : 201, { content: { sha: shaOf(files[path]) } });
    }
    return reply(405, { message: "no" });
  }

  state.fetch = fetch;
  // The next PUT to path answers with status. then(files) runs at that moment,
  // which is how a test plays the Mac pushing in between a read and a write.
  state.failNextPut = (path, status, then) => failures.push({ method: "PUT", path, status, then });
  state.failNextGet = (path, status) => failures.push({ method: "GET", path, status });
  state.failEverything = status => { state.allStatus = status; };
  state.puts = () => calls.filter(c => c.method === "PUT");
  return state;
}

module.exports = { makeFakeGitHub, shaOf };
