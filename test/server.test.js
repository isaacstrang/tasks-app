"use strict";
// The connector end to end over real HTTP and real MCP, against the fake
// GitHub: the key check, the two tools, and what Claude is told afterwards.
// Needs the function's own dependencies: npm --prefix capture/functions install.
// Without them this file skips, so a bare clone can still run npm test.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const F = path.join(__dirname, "..", "capture", "functions");
const HAVE = fs.existsSync(path.join(F, "node_modules", "@modelcontextprotocol", "sdk"));
const opts = HAVE ? {} : { skip: "capture/functions dependencies are not installed" };

const KEY = "k".repeat(64);
const EM = String.fromCharCode(0x2014);
const TASKS_MD = "# Tasks\n\n## Today\n\n## This week\n\n- [ ] Book the shuttle\n\n## Longer term\n\n## Ice box\n\n## Done\n";

async function withServer(fn){
  const sdk = p => require(path.join(F, "node_modules", "@modelcontextprotocol", "sdk", "dist", "cjs", p));
  const { Client } = sdk("client/index.js");
  const { StreamableHTTPClientTransport } = sdk("client/streamableHttp.js");
  const { makeFakeGitHub } = require("./fake-github.js");
  const { makeApp } = require(path.join(F, "app.js"));
  const { createServer } = require(path.join(F, "server.js"));
  const { makeGitHub } = require(path.join(F, "github.js"));
  const { makeCapture } = require(path.join(F, "capture.js"));

  const fake = makeFakeGitHub({ "001 Tasks.md": TASKS_MD, "WU Ideas.md": "An old idea\n", "Lessons Learned.md": "An old lesson\n" });
  const gh = makeGitHub({ fetch: fake.fetch, token: "fake", repo: "someone/scratch", branch: "main" });
  const app = makeApp({ getKey: () => KEY, createServer: () => createServer(makeCapture({ model: require("./model.js"), gh })) });
  const http = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${http.address().port}`;
  const client = new Client({ name: "test", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${KEY}`)));
    await fn({ client, fake, base });
  } finally {
    await client.close().catch(() => {});
    http.closeAllConnections();
    await new Promise(r => http.close(r));
  }
}
const parts = res => { const t = res.content[0].text.split("\n\n"); return { lines: t[0].split("\n"), data: JSON.parse(t[1]) }; };

test("server: the wrong key, no key and the wrong path all look like nothing is here", opts, () => withServer(async ({ base }) => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  for (const p of ["/mcp/wrong", "/mcp/", "/mcp", "/", "/mcp/" + KEY + "x"]){
    const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    assert.strictEqual(r.status, 404, p);
    assert.strictEqual(await r.text(), "", p);
  }
}));

test("server: exactly two tools, with instructions and no em dash anywhere", opts, () => withServer(async ({ client }) => {
  const { tools } = await client.listTools();
  assert.deepStrictEqual(tools.map(t => t.name).sort(), ["capture", "move"]);
  const said = JSON.stringify(tools) + client.getInstructions();
  assert.ok(client.getInstructions().includes("call capture straight away"));
  assert.ok(!said.includes(EM));
}));

test("server: capture files, answers in plain lines, and a replay is quiet", opts, () => withServer(async ({ client, fake }) => {
  const args = { items: [
    { kind: "task", text: "Call the parks office" },
    { kind: "idea", text: "A winter photo trip." },
    { kind: "note", title: "Shuttle thoughts", text: "Body." },
  ] };
  const first = parts(await client.callTool({ name: "capture", arguments: args }));
  assert.deepStrictEqual(first.lines, [
    "Task filed in 001 Tasks.md > Today",
    "Idea filed in WU Ideas.md",
    "Note filed in Inbox/Shuttle thoughts.md",
  ]);
  assert.deepStrictEqual(first.data.results.map(r => r.status), ["filed", "filed", "filed"]);
  assert.ok(fake.files["001 Tasks.md"].includes("## Today\n\n- [ ] Call the parks office\n\n## This week\n\n- [ ] Book the shuttle\n"));
  assert.ok(fake.files["WU Ideas.md"].startsWith("A winter photo trip.\n\nAn old idea"));
  const puts = fake.puts().length;
  const again = parts(await client.callTool({ name: "capture", arguments: args }));
  assert.deepStrictEqual(again.lines[0], "Task already in 001 Tasks.md > Today");
  assert.strictEqual(fake.puts().length, puts);
}));

test("server: move says what happened to the old copy", opts, () => withServer(async ({ client, fake }) => {
  const item = { kind: "idea", text: "Pack the spare paddle first." };
  await client.callTool({ name: "capture", arguments: { items: [item] } });
  const r = parts(await client.callTool({ name: "move", arguments: { item, to: { kind: "lesson" } } }));
  assert.deepStrictEqual(r.lines, ["Lesson filed in Lessons Learned.md, removed from the old place"]);
  assert.strictEqual(fake.files["WU Ideas.md"], "An old idea\n");
  assert.ok(fake.files["Lessons Learned.md"].startsWith("Pack the spare paddle first.\n\nAn old lesson"));
}));

test("server: a failure is said plainly and nothing from the vault comes back", opts, () => withServer(async ({ client, fake }) => {
  fake.failEverything(401);
  const res = await client.callTool({ name: "capture", arguments: { items: [{ kind: "task", text: "Call the parks office" }] } });
  assert.strictEqual(res.isError, true);
  assert.ok(parts(res).lines[0].startsWith("Task not filed: the vault refused"));
  assert.ok(!res.content[0].text.includes("Book the shuttle"));
}));

test("server: arguments outside the schema are refused before anything is fetched", opts, () => withServer(async ({ client, fake }) => {
  for (const args of [
    { items: [{ kind: "banana", text: "x" }] },
    { items: [{ kind: "task", text: "x", section: "Done" }] },
    { items: [] },
  ]){
    const res = await client.callTool({ name: "capture", arguments: args }).catch(e => ({ isError: true, thrown: e }));
    assert.strictEqual(res.isError, true, JSON.stringify(args));
  }
  assert.strictEqual(fake.calls.length, 0);
}));
