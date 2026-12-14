"use strict";
// The two GitHub calls the connector makes: read one file, write one file.
// fetch is injected so the tests can hand in a fake.

const API = "https://api.github.com";
const TIMEOUT_MS = 8000;

function fail(code, detail){
  const e = new Error(detail ? `${code}: ${detail}` : code);
  e.code = code;
  return e;
}

function makeGitHub({ fetch, token, repo, branch }){
  const urlOf = path =>
    `${API}/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;

  async function call(method, url, body){
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "vault-capture",
          "Cache-Control": "no-cache",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e){
      throw fail("github_error", "network");
    }
    if (res.status === 401 || res.status === 403) throw fail("github_auth", String(res.status));
    return res;
  }

  // null when the file is not there.
  async function getFile(path){
    const res = await call("GET", `${urlOf(path)}?ref=${encodeURIComponent(branch)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw fail("github_error", String(res.status));
    const j = await res.json();
    // A folder comes back as an array, and a file over 1 MB comes back with no
    // content. Writing over either from here would destroy it.
    if (!j || Array.isArray(j) || j.encoding !== "base64" || typeof j.sha !== "string"){
      throw fail("github_error", "not a readable file");
    }
    // Buffer, not atob: the vault holds accented characters.
    return { text: Buffer.from(j.content, "base64").toString("utf8"), sha: j.sha };
  }

  // sha is null for a new file. "conflict" means someone else wrote first.
  async function putFile(path, text, sha, message){
    const body = { message, branch, content: Buffer.from(text, "utf8").toString("base64") };
    if (sha) body.sha = sha;
    const res = await call("PUT", urlOf(path), body);
    if (res.status === 409 || res.status === 422) return "conflict";
    if (!res.ok) throw fail("github_error", String(res.status));
    return "ok";
  }

  return { getFile, putFile };
}

module.exports = { makeGitHub };
