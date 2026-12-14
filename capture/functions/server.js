"use strict";
// The MCP server: which tools Claude sees and what they say.
// The wording here is the routing logic. It is what makes a capture one quiet
// line with no follow-up question, so change it with care.
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { z } = require("zod");
const { MAX_ITEMS } = require("./clean.js");

const INSTRUCTIONS = `Vault Capture files what Isaac says into his notes. When he tells you a task,
an idea, a lesson or anything he wants to keep, call capture straight away. Do
not ask which kind it is or where it goes unless you truly cannot tell what he
meant. Split a message that holds several things into separate items. After the
call, reply with one short line saying where each item went, and nothing else.
A message that starts with the word Brain is always for capture, even when a
skill also seems to fit: file everything after that word, and leave the word
Brain itself out. Never use em dashes in anything you send.`;

const CAPTURE = `File one or more items into Isaac's notes. Always use this when his message
starts with Brain. kind is task (something to do),
idea (a Wilderness Union idea), lesson (something learned from experience) or
note (anything else worth keeping). Keep Isaac's own words. Fix only obvious
typos and dictation slips, and never drop or swap a word that carries meaning.
Use sentence case: a capital on the first word and on names, nowhere else. A
task starts with a verb, the one he used. Tasks go to Today unless he names
another section: this week, longer term or ice box. A note needs a short plain title of a few
words, also in sentence case. Do not add dates, labels or formatting.`;

const MOVE = `Fix an item that capture filed in the wrong place. Pass the original item
exactly as you sent it to capture, and where it should go instead. A note that
was filed in the Inbox stays there and is also filed in the new place.`;

const kind = z.enum(["task", "idea", "lesson", "note"]);
const section = z.enum(["Today", "This week", "Longer term", "Ice box"])
  .optional().describe("Tasks only. Leave out for Today.");
const title = z.string().optional().describe("Notes only. A short plain title.");
const item = z.object({ kind, text: z.string(), section, title });

const NAME = { task: "Task", idea: "Idea", lesson: "Lesson", note: "Note" };
const WHY = {
  empty: "there was no text",
  too_long: "the text is too long",
  bad_section: "that is not a section a task can go in",
  bad_kind: "that is not a kind of item",
  too_many_items: `more than ${MAX_ITEMS} items in one call`,
  github_auth: "the vault refused the connector's access, its token may have expired",
  github_error: "the vault could not be reached, try again",
  conflict: "the file kept changing, try again",
  file_missing: "the file was not found in the vault",
};
const REMOVED = {
  removed: "removed from the old place",
  not_found: "it was not in the old place",
  left_in_inbox: "the Inbox note was left where it is",
  skipped: "",
  failed: "it could not be removed from the old place, so it is now in both, try again",
};

function line(r){
  const name = NAME[r.kind] || "Item";
  if (r.status === "filed") return `${name} filed in ${r.where}`;
  if (r.status === "already_there") return `${name} already in ${r.where}`;
  return `${name} not filed: ${WHY[r.error] || "something went wrong"}`;
}

// Plain lines for Claude to pass on, then the same thing as data. Neither
// carries anything from the vault: only file names and statuses.
const reply = (lines, data, isError) => ({
  content: [{ type: "text", text: lines.join("\n") + "\n\n" + JSON.stringify(data) }],
  ...(isError ? { isError: true } : {}),
});

// deps: { capture, move } from capture.js.
function createServer({ capture, move }){
  const server = new McpServer({ name: "vault-capture", version: "1.0.0" }, { instructions: INSTRUCTIONS });

  server.registerTool("capture", {
    description: CAPTURE,
    inputSchema: { items: z.array(item).min(1).describe(`At most ${MAX_ITEMS} items.`) },
  }, async ({ items }) => {
    const results = await capture(items);
    return reply(results.map(line), { results }, results.every(r => r.status === "failed"));
  });

  server.registerTool("move", {
    description: MOVE,
    inputSchema: {
      item: item.describe("The original item, exactly as it was sent to capture."),
      to: z.object({ kind, section, title }).describe("Where it should go instead."),
    },
  }, async ({ item, to }) => {
    const r = await move(item, to);
    const tail = REMOVED[r.removed];
    return reply([line(r.filed) + (tail ? ", " + tail : "")], r, r.filed.status === "failed");
  });

  return server;
}

module.exports = { createServer };
