"use strict";
// Calls a deployed connector over MCP and prints statuses only.
// The address holds the key, so it comes from the environment and is never
// printed:  CAPTURE_URL=... node capture/scripts/smoke.js
// The items are made up. Point this at the scratch repo, never the real vault.
const path = require("node:path");
const sdk = p => require(path.join(__dirname, "..", "functions", "node_modules", "@modelcontextprotocol", "sdk", "dist", "cjs", p));
const { Client } = sdk("client/index.js");
const { StreamableHTTPClientTransport } = sdk("client/streamableHttp.js");

async function main(){
  const url = process.env.CAPTURE_URL;
  if (!url){ console.error("Set CAPTURE_URL."); process.exit(1); }
  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const tools = (await client.listTools()).tools.map(t => t.name).sort();
  console.log("tools:", tools.join(", "));
  const res = await client.callTool({ name: "capture", arguments: { items: [
    { kind: "task", text: "Smoke test task" },
    { kind: "idea", text: "Smoke test idea." },
    { kind: "note", title: "Smoke test note", text: "Smoke test note body." },
  ] } });
  const data = JSON.parse(res.content[0].text.split("\n\n").pop());
  console.log("statuses:", data.results.map(r => r.status + (r.error ? " (" + r.error + ")" : "")).join(", "));
  await client.close();
}
main().catch(e => { console.error("smoke failed:", e && e.code ? e.code : "error"); process.exit(1); });
