"use strict";
// The MCP server: which tools Claude sees and what they say.
// Gate 1 version: one tool that proves the phone can reach this function.
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");

function createServer(){
  const server = new McpServer({ name: "vault-capture", version: "0.1.0" });
  server.registerTool(
    "ping",
    { description: "Check that the Vault Capture connector is reachable. Returns pong." },
    async () => ({ content: [{ type: "text", text: "pong" }] })
  );
  return server;
}

module.exports = { createServer };
