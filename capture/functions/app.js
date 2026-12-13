"use strict";
// The HTTP shell around the MCP server. Kept apart from index.js so it can be
// run on a laptop without Firebase.
const crypto = require("node:crypto");
const express = require("express");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");

const digest = s => crypto.createHash("sha256").update(String(s), "utf8").digest();
// Hash both sides first so the comparison is constant time whatever the length.
const sameKey = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// getKey returns the secret. createServer returns a fresh MCP server.
function makeApp({ getKey, createServer }){
  const app = express();
  const json = express.json({ limit: "256kb" });
  // Cloud Functions has already parsed the body. A bare node server has not.
  app.use((req, res, next) => (req.body === undefined ? json(req, res, next) : next()));

  app.all("/mcp/:key", async (req, res) => {
    const key = getKey();
    if (!key || !sameKey(req.params.key, key)) return res.status(404).end();
    if (req.method !== "POST"){
      return res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
    }
    // Stateless: a new server and transport for every request, nothing kept.
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e){
      console.error("mcp request failed:", e && e.message);
      if (!res.headersSent){
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });

  // Everything else looks like nothing is here.
  app.use((req, res) => res.status(404).end());
  return app;
}

module.exports = { makeApp };
