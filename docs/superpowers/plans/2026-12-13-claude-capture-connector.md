# Claude Capture Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Isaac talks to the regular Claude phone app and each task, idea, lesson and note is filed into his Obsidian vault on GitHub, with the Mac off.

**Architecture:** One HTTPS function in a new Firebase project speaks MCP and exposes two tools, `capture` and `move`. It writes to the vault repo through the GitHub Contents API, using the Tasks app's own model code (copied out of `index.html` at deploy time) for every insert. It is stateless: no queue, no database.

**Tech Stack:** Node 22, Firebase Cloud Functions 2nd gen (`firebase-functions` v2 `onRequest`), `@modelcontextprotocol/sdk` (Streamable HTTP, stateless), `zod`, node's built-in test runner. Check the MCP SDK's current docs before Task 7: the transport API has changed between versions.

**Spec:** `docs/superpowers/specs/2026-12-13-claude-capture-connector-design.md`. Read it first. Also read `CLAUDE.md` in this repo.

## Who does what

Every task is tagged. Do not do another role's step.

| Tag | Who | Why |
|---|---|---|
| **[Terminal]** | An agent with a shell on Isaac's Mac, in `~/Documents/Code/projects/tasks-app`. The `firebase` and `gh` CLIs are logged in there | Code, tests, deploys |
| **[Browser]** | Cowork, driving Isaac's browser, where Firebase, GitHub and Claude are signed in | Console pages that have no CLI |
| **[Isaac]** | Isaac himself | Anything that touches a secret value, his phone, or a go-ahead |

If Cowork has no shell on the Mac with those logins, hand the [Terminal] tasks back to Claude Code and do only the [Browser] ones.

## Secrets: rules for every agent

- No agent types, pastes, reads aloud or prints a GitHub token or the connector address. Those two values move only by Isaac's own copy and paste
- The agent's job at a secret step is to open the right page or run the right prompt, then stop and tell Isaac exactly what to click
- Nothing secret goes in this repo, in a commit message, or in chat. This repo is public
- Never run a test against `isaacstrang/obsidian`. The real vault is touched only in Task 9

## Global Constraints

- No em dashes anywhere: code, comments, commit messages, tool descriptions, anything written to the vault
- No vault content in code, tests, fixtures, docs or commits. Fixtures are synthetic
- `index.html` stays one file. Nothing between `MODEL START` and `MODEL END` may touch `document`, `localStorage` or `fetch`
- `npm test` passes before every commit
- Bump `CACHE` in `sw.js` whenever `index.html` changes
- Every op is idempotent, and every new op gets an idempotency test
- Git: work on branch `capture-connector` cut from `main`. Open a PR. Do not merge and do not push to `main` unless Isaac says "merge"
- Deploying to Firebase and switching to the real vault each need Isaac's go-ahead in chat first
- Tasks default to `This week` in the app and the skills. The connector defaults to `Today` (Isaac, 14 Dec 2026, see the note under Task 7 Step 2)
- The connector never returns vault contents, and never deletes a file
- Vault file names, exact: `001 Tasks.md`, `WU Ideas.md`, `Lessons Learned.md`, folder `Inbox/`

## Review Focus

Inputs the spec does not spell out but real use will produce. Each has a test in the task named.

1. Text that is empty or only spaces after cleaning: that item fails with `empty`, nothing is written, other items still file (Task 3, Task 5)
2. An idea or lesson that starts with `#`, `- ` or `* `: the marker is stripped so the notes file never grows a heading or a list (Task 3)
3. The same item twice in one call: first is `filed`, second is `already_there`, one line lands (Task 5)
4. A note title that cleans down to nothing: it becomes `Untitled note` (Task 3)
5. GitHub answers 401 or 403 (expired or wrong token): every item fails with `github_auth`, no retries, nothing partial (Task 4, Task 5)

## File structure

```
capture/
  firebase.json                 functions source, predeploy hook
  .firebaserc                   project alias
  scripts/extract-model.js      copies the MODEL region out of index.html
  scripts/connector-url.sh      puts the connector address on the clipboard, prints nothing
  scripts/smoke.js              calls a deployed function over MCP
  functions/
    package.json
    .env                        VAULT_REPO, VAULT_BRANCH (not secret)
    index.js                    onRequest export, key check, wiring
    server.js                   MCP server, the two tool definitions and their wording
    capture.js                  capture() and move(), pure, model and GitHub injected
    clean.js                    text and title cleaning, pure
    github.js                   getFile and putFile over fetch
    model.generated.js          gitignored, written by extract-model.js
test/
  fake-github.js                in-memory GitHub for node tests
  capture.test.js               clean, github, capture, move
  model.test.js                 gains unnote tests
```

Root `package.json` gains `"test:capture": "node --test test/capture.test.js"` and `test` becomes `npm run test:model && npm run test:capture && npm run test:e2e`. Root `.gitignore` gains `capture/functions/model.generated.js`, `capture/functions/node_modules/` and `capture/.firebase/`.

---

### Task 1: Prove the phone can call a connector (gate)

Nothing else is built until this passes. If voice mode cannot call tools, stop and tell Isaac: dictation into a normal chat is the fallback and the plan continues only on his say.

**Files:**
- Create: `capture/firebase.json`, `capture/.firebaserc`, `capture/functions/package.json`, `capture/functions/index.js`, `capture/functions/server.js`, `capture/scripts/connector-url.sh`

**Interfaces:**
- Produces: Firebase project alias `default`; secret `CAPTURE_KEY`; function `capture` in `us-central1`; route `POST /mcp/<CAPTURE_KEY>`; `createServer(deps)` in `server.js` returning an MCP server

- [x] **Step 1 [Terminal]:** `git switch -c capture-connector main`, then commit the spec and this plan. Done 13 Dec 2026
- [x] **Step 2 [Terminal]:** Create the project: `firebase projects:create vault-capture-<4 random letters> --display-name "Vault Capture"`. Write the id into `capture/.firebaserc`. Done 13 Dec 2026: the project id is `vault-capture-xuwf`, which is what `<id>` means everywhere below
- [x] **Step 3 [Browser]:** In the Firebase console, open the new project, choose Upgrade, select the Blaze plan and Isaac's existing billing account. Stop before the final confirm button and ask Isaac to confirm in chat, stating that it links billing and what the expected cost is (cents a month at most). Then set a budget alert of 1 dollar on that project in Google Cloud Billing
- [x] **Step 4 [Terminal]:** Create the key without showing it: `openssl rand -hex 32 | firebase functions:secrets:set CAPTURE_KEY --data-file=- --project <id>`
- [x] **Step 5 [Terminal]:** Write `server.js` with one tool, `ping`, no arguments, returning the text `pong`. Write `index.js`: `onRequest({ region:"us-central1", secrets:[CAPTURE_KEY], maxInstances:2, timeoutSeconds:30, memory:"256MiB", invoker:"public" })`. It answers only `POST /mcp/<key>`, compares the key with `crypto.timingSafeEqual`, and returns a bare 404 for everything else. A new stateless transport and server per request
- [x] **Step 6 [Terminal]:** Write `connector-url.sh`: reads the secret with `firebase functions:secrets:access CAPTURE_KEY`, builds `https://us-central1-<id>.cloudfunctions.net/capture/mcp/<key>`, pipes it to `pbcopy`, and prints only "Connector address copied to clipboard"
- [x] **Step 7 [Terminal]:** Ask Isaac for the go-ahead, then `cd capture && firebase deploy --only functions`. Verify: `curl -s -o /dev/null -w "%{http_code}" -X POST <function url>/mcp/wrong` prints `404`
- [x] **Step 8 [Browser + Isaac]:** Cowork opens claude.ai, Settings, Connectors, Add custom connector, names it `Vault Capture`, and stops with the address field focused. Isaac runs `capture/scripts/connector-url.sh` in his terminal, pastes into the field and clicks Add. If there is no Add custom connector button, stop: the plan does not include custom connectors and Isaac has to decide
- [x] **Step 9 [Isaac]:** On the phone, in the Claude app, ask "use Vault Capture to ping" three ways: typed, dictated with the mic button, and in voice mode. Report which of the three answered `pong`
- [x] **Step 10 [Terminal]:** Record the three results at the bottom of the spec under a new heading "Gate 1 result", commit

---

### Task 2: `unnote` in the model [Terminal]

**Files:**
- Modify: `index.html` (`applyNoteOp`, inside the MODEL region), `sw.js` (`CACHE`), `CHANGELOG.md`, `package.json` (version to 1.3.1)
- Test: `test/model.test.js`

**Interfaces:**
- Produces: note op `{ t:"unnote", file:"ideas"|"lessons", text }`. Removes the entry equal to `flattenEntry(text)`. No-op if absent or if the text is empty

- [x] **Step 1:** Write failing tests in `test/model.test.js`:

```js
test("unnote removes the matching entry and leaves the rest", () => {
  const e = M.applyAllNotes(["a", "b", "c"], [{ t:"unnote", text:"b" }]);
  assert.deepEqual(e, ["a", "c"]);
});
test("unnote is idempotent", () => {
  const ops = [{ t:"unnote", text:"b" }];
  assert.deepEqual(M.applyAllNotes(M.applyAllNotes(["a","b"], ops), ops), ["a"]);
});
test("unnote on a missing entry removes nothing, including the last entry", () => {
  assert.deepEqual(M.applyAllNotes(["a","b"], [{ t:"unnote", text:"zzz" }]), ["a","b"]);
});
test("unnote matches after flattening", () => {
  assert.deepEqual(M.applyAllNotes(["one two"], [{ t:"unnote", text:"one\ntwo" }]), []);
});
```

- [x] **Step 2:** `npm run test:model`, expect the four to fail
- [x] **Step 3:** Implement in `applyNoteOp`. Check the `indexOf` result against -1 before any `splice` (see the `splice(-1, 1)` warning in `CLAUDE.md`). The existing `if (op.t !== "note") return` guard has to let `unnote` through
- [x] **Step 4:** `npm test`, all pass. Bump `CACHE`, add the changelog entry, commit

---

### Task 3: Text and title cleaning [Terminal]

**Files:**
- Create: `capture/functions/clean.js`
- Test: `test/capture.test.js`

**Interfaces:**
- Produces:
  - `cleanText(kind, text) -> string`. All kinds: every em dash, with any spaces around it, becomes `, `. `task`: newlines to single spaces, a leading `- [ ] ` or `- [x] ` stripped, trimmed. `idea` and `lesson`: leading `#` run, `- ` or `* ` stripped, trimmed (flattening is the model's job). `note`: `\r\n` to `\n`, trimmed, paragraphs kept
  - `cleanTitle(title) -> string`. Removes `\ / : * ? " < > | # ^ [ ]` and control characters, collapses spaces, strips leading dots, cuts to 60 characters, trims. Empty result becomes `Untitled note`
  - `MAX_ITEMS = 12`, `MAX_TEXT = 4000`

- [x] **Step 1:** Write failing tests, one per rule above, using these exact cases: `cleanText("task", "- [ ] Call  them\nback")` is `"Call  them back"`; `cleanText("idea", "A" + EM + "B")` and `cleanText("idea", "A " + EM + " B")` are both `"A, B"`, where `EM` is `String.fromCharCode(0x2014)` so the character itself never appears in this repo; `cleanText("idea", "## Heading idea")` is `"Heading idea"`; `cleanText("lesson", "- point")` is `"point"`; `cleanText("note", "p1\r\n\r\np2")` is `"p1\n\np2"`; `cleanText("idea", "café [[Link]]")` is unchanged; `cleanTitle("a/b: c?")` is `"ab c"`; `cleanTitle("...")` and `cleanTitle("///")` are `"Untitled note"`; a 100 character title comes back 60 long
- [x] **Step 2:** Run `npm run test:capture`, expect fail. Implement. Run, expect pass. Commit

---

### Task 4: GitHub client and the fake [Terminal]

**Files:**
- Create: `capture/functions/github.js`, `test/fake-github.js`
- Test: `test/capture.test.js`

**Interfaces:**
- Produces:
  - `makeGitHub({ fetch, token, repo, branch }) -> { getFile, putFile }`
  - `getFile(path) -> Promise<{ text, sha } | null>`, `null` on 404. Throws `Error` with `.code = "github_auth"` on 401 or 403, `.code = "github_error"` on anything else unexpected
  - `putFile(path, text, sha, message) -> Promise<"ok" | "conflict">`. `sha` is `null` for a new file. 409 and 422 are `"conflict"`. Same throws as `getFile`
  - URL is `https://api.github.com/repos/<repo>/contents/<path>` with each path segment through `encodeURIComponent`. GET adds `?ref=<branch>` and sends `Cache-Control: no-cache`. Base64 through `Buffer` with `utf8` both ways
  - `makeFakeGitHub(files) -> { fetch, files, failNextPut(path, status), calls }`. Same sha rule as `test/e2e.js`: sha1 of the text, PUT with a stale or missing sha on an existing file is 409, PUT with no sha on an existing path is 422

- [x] **Step 1:** Write failing tests: a round trip of text holding `é`, an en dash and `[[Link]]` comes back byte identical; `getFile` on a missing path is `null`; `putFile` with a stale sha is `"conflict"`; a 401 from the fake throws with code `github_auth`; a path with a space (`WU Ideas.md`) reaches the fake decoded correctly
- [x] **Step 2:** Fail, implement, pass, commit

---

### Task 5: `capture` [Terminal]

**Files:**
- Create: `capture/functions/capture.js`
- Test: `test/capture.test.js`, using `test/model.js` as the model and synthetic content shaped like `test/fixtures/`

**Interfaces:**
- Consumes: `cleanText`, `cleanTitle`, `MAX_ITEMS`, `MAX_TEXT` (Task 3); `getFile`, `putFile` (Task 4); model exports `parse`, `serialize`, `applyAll`, `blockOf`, `findTask`, `parseNote`, `serializeNote`, `flattenEntry`, `applyAllNotes`
- Produces:
  - `makeCapture({ model, gh }) -> { capture, move }`
  - `capture(items) -> Promise<Result[]>`, one result per item, same order
  - Item: `{ kind:"task"|"idea"|"lesson"|"note", text, section?, title? }`. `section` is one of `Today`, `This week`, `Longer term`, `Ice box`, default `This week`
  - Result: `{ kind, status:"filed"|"already_there"|"failed", where, error? }`. `where` is `"001 Tasks.md > This week"`, `"WU Ideas.md"`, `"Lessons Learned.md"` or `"Inbox/<file>.md"`. `error` is one of `empty`, `too_long`, `bad_section`, `too_many_items`, `github_auth`, `github_error`, `conflict`, `file_missing`
  - Commit message for every write: `Capture from Claude`

Behaviour the tests pin (the spec's write path):

- Items are cleaned, then grouped by file. Files are written one after another: Tasks, Ideas, Lessons, then each Inbox note
- Per file, up to three tries: `getFile`, apply that file's ops through the model, skip the `putFile` if the serialized text is unchanged, otherwise `putFile` with the sha. `"conflict"` loops. Three conflicts mark that file's items `failed` with `conflict`
- `filed` versus `already_there` is decided against the freshly fetched content on the try that succeeds
- A missing `001 Tasks.md`, `WU Ideas.md` or `Lessons Learned.md` fails that file's items with `file_missing`. Never create them
- Inbox: path `Inbox/<cleanTitle>.md`, body is the cleaned text plus one trailing newline. If the path exists with the same trimmed text: `already_there`. If it exists with different text: try `<title> 2` up to `<title> 20`
- One file failing never stops the others. A thrown `github_auth` fails that file's items and the loop carries on

- [x] **Step 1:** Write failing tests:
  1. A mixed call (two tasks, an idea, a lesson, a note) lands each in the right file. The two tasks sit directly under the last existing task in `This week` with no blank line between. The idea is the first paragraph of its file with one blank line after it
  2. Replaying the identical call returns all `already_there`, and the fake records zero PUTs the second time
  3. `failNextPut("001 Tasks.md", 409)` once: the task still lands, and the content written includes a line added to the fake between the first GET and the retry
  4. `failNextPut("WU Ideas.md", 409)` three times: the idea is `failed` with `conflict`, the task and the note in the same call are `filed`
  5. The same task twice in one call: `filed` then `already_there`, one line in the file
  6. A task with `section:"Today"` lands under Today. `section:"Done"` fails with `bad_section`
  7. An item whose text is only spaces fails with `empty`. 13 items fail the whole call with `too_many_items` and write nothing
  8. Fake returns 401: every item is `failed` with `github_auth`, and each file was tried exactly once
  9. Two notes with the same title and different text become `Inbox/T.md` and `Inbox/T 2.md`. The same title and same text is `already_there`
  10. A file with no trailing newline and a file with an unknown `##` section both come through with every existing line intact
  11. `Lessons Learned.md` missing from the fake: the lesson fails with `file_missing` and the file is still absent
- [x] **Step 2:** Fail, implement, pass, commit

---

### Task 6: `move` [Terminal]

**Files:**
- Modify: `capture/functions/capture.js`
- Test: `test/capture.test.js`

**Interfaces:**
- Consumes: `capture` (Task 5), `unnote` (Task 2), model ops `del` and `move`
- Produces: `move(item, to) -> Promise<{ filed: Result, removed:"removed"|"not_found"|"left_in_inbox"|"skipped"|"failed" }>`. `item` is the original capture item. `to` is `{ kind, section?, title? }`

Behaviour:

- Both `item` and the new item go through `cleanText`, so matching uses stored text
- Task to task in a different section: one model `move` op `{ from, to, text }` on the Tasks file, through the same fetch, apply, put loop
- Otherwise: file in the new place first by calling `capture`. If that result is `failed`, return `removed:"skipped"` and touch nothing else
- Then remove from the old place: a task with `del` in `item.section` (default `This week`), an idea or lesson with `unnote`, a note is never deleted and returns `left_in_inbox`
- If the old line is not there, `removed` is `not_found`

- [x] **Step 1:** Write failing tests: idea to lesson moves the paragraph; task to idea removes the task line and keeps the list tight; note to task files the task and the Inbox file still exists; task from `This week` to `Today` leaves exactly one copy; the new place failing with three conflicts leaves the old place untouched; the removal failing after a successful filing returns `filed` plus `removed:"failed"` and both copies exist; running the same move twice ends in the same files as running it once
- [x] **Step 2:** Fail, implement, pass, commit

---

### Task 7: The MCP tools, deploy against a scratch repo [Terminal, one Isaac step]

**Files:**
- Modify: `capture/functions/server.js`, `capture/functions/index.js`, `capture/firebase.json`, root `package.json`, `.gitignore`
- Create: `capture/scripts/extract-model.js`, `capture/scripts/smoke.js`, `capture/functions/.env`

**Interfaces:**
- Consumes: `makeCapture` (Task 5, 6), `makeGitHub` (Task 4)
- Produces: tools `capture` and `move` on the deployed function. `ping` is removed

- [x] **Step 1:** `extract-model.js` reads `index.html`, extracts the region with the same regex as `test/model.js`, and writes `capture/functions/model.generated.js` exporting the same names. It exits non-zero if the markers are missing. Add it to `capture/firebase.json` as the functions `predeploy` hook
- [x] **Step 2:** `server.js`: register the two tools with zod schemas matching the Item and `to` shapes. Tool results are the JSON results plus one plain line per item, for example `Task filed in 001 Tasks.md > This week`. Use this wording exactly.

Server instructions:

```
Vault Capture files what Isaac says into his notes. When he tells you a task,
an idea, a lesson or anything he wants to keep, call capture straight away. Do
not ask which kind it is or where it goes unless you truly cannot tell what he
meant. Split a message that holds several things into separate items. After the
call, reply with one short line saying where each item went, and nothing else.
A message that starts with the word Brain is always for capture, even when a
skill also seems to fit: file everything after that word, and leave the word
Brain itself out. Never use em dashes in anything you send.
```

`capture` description:

```
File one or more items into Isaac's notes. Always use this when his message
starts with Brain. kind is task (something to do),
idea (a Wilderness Union idea), lesson (something learned from experience) or
note (anything else worth keeping). Keep Isaac's own words. Fix only obvious
typos and dictation slips, and never drop or swap a word that carries meaning.
Use sentence case: a capital on the first word and on names, nowhere else. A
task starts with a verb, the one he used. Tasks go to Today unless he names
another section: this week, longer term or ice box. A note needs a short plain title of a few
words, also in sentence case. Do not add dates, labels or formatting.
```

Changed 14 Dec 2026 after Task 8. The first wording said "tidied into one clear sentence", and Claude took that as licence to rewrite: it title-cased a note title and an idea, and once dropped the verb from a task. Sentence case also makes two Inbox titles that differ only by capitals less likely. Tasks also lose a closing full stop in `clean.js`, so that rule does not depend on Claude.

Also 14 Dec 2026: the trigger word Brain, added to the instructions and the `capture` description at Isaac's request. In the first phone test, "add a task" pulled Claude into the `personal-tasks` skill and its Obsidian MCP path, which fails on the phone. A message starting with Brain is meant to skip that contest.

Also 14 Dec 2026, after Task 9: a task with no section now goes to Today, for the connector only. Isaac chose this and chose to leave the app and the `personal-tasks` skill on This week. CLAUDE.md records it as a deliberate exception.

`move` description:

```
Fix an item that capture filed in the wrong place. Pass the original item
exactly as you sent it to capture, and where it should go instead. A note that
was filed in the Inbox stays there and is also filed in the new place.
```

- [x] **Step 3:** `index.js`: secrets `CAPTURE_KEY` and `VAULT_TOKEN`, string params `VAULT_REPO` and `VAULT_BRANCH` from `capture/functions/.env`. Build `makeGitHub` with global `fetch` and `makeCapture` with `require("./model.generated.js")`
- [x] **Step 4:** Scratch repo: `gh repo create capture-scratch --private`, seeded with three synthetic files: `WU Ideas.md` and `Lessons Learned.md` copied from `test/fixtures/ideas.md` and `test/fixtures/lessons.md`, and a `001 Tasks.md` holding `# Tasks`, the five section headings from `CLAUDE.md`, and two made-up tasks under This week. Set `.env` to `VAULT_REPO=isaacstrang/capture-scratch` and its default branch
- [x] **Step 5 [Browser + Isaac]:** Cowork opens GitHub, Settings, Developer settings, Fine-grained tokens, Generate new token. Name `vault-capture-scratch`, expiry 7 days, Only select repositories: `capture-scratch`, Repository permissions: Contents read and write, nothing else. Cowork stops before Generate. Isaac clicks Generate and copies the token. In his terminal he runs `firebase functions:secrets:set VAULT_TOKEN --project <id>` and pastes at the hidden prompt
- [x] **Step 6:** With Isaac's go-ahead, `cd capture && firebase deploy --only functions`
- [x] **Step 7:** `smoke.js` takes the address from an environment variable, calls `tools/list` and one `capture` with a task, an idea and a note, and prints only statuses. Run it with the address read from the secret into the variable in the same command, never echoed. Expected: three `filed`. Run again: three `already_there`. Check the scratch repo with `gh api` that the three files hold the items in the right shape
- [ ] **Step 8:** `npm test`, commit, push the branch, open the PR

---

### Task 8: Capture from the phone against the scratch repo [Isaac, Browser]

- [x] **Step 1 [Isaac]:** On the phone, say or type one message holding a task, an idea, a lesson and a plain note. Then say "that idea was actually a lesson"
- [x] **Step 2 [Browser]:** Open `github.com/isaacstrang/capture-scratch` and check each file: the task under This week in a tight list, the idea gone from `WU Ideas.md`, two lessons at the top of `Lessons Learned.md`, one new file in `Inbox/`. Report what is there and anything that looks off
- [x] **Step 3 [Isaac]:** Say whether Claude's replies were one short line with no follow-up questions. If not, the tool wording in Task 7 Step 2 is adjusted and redeployed before going on

---

### Task 9: Switch to the real vault [Isaac, Browser, Terminal]

Only on Isaac's explicit go-ahead in chat.

- [ ] **Step 1 [Browser + Isaac]:** As Task 7 Step 5, but the token is named `vault-capture`, expiry one year, Only select repositories: `obsidian`, Contents read and write. Isaac generates, copies, and sets `VAULT_TOKEN` at the hidden prompt himself
- [ ] **Step 2 [Terminal]:** Set `.env` to `VAULT_REPO=isaacstrang/obsidian` and the branch from `gh api repos/isaacstrang/obsidian --jq .default_branch`. Deploy
- [ ] **Step 3 [Isaac]:** Capture one real task from the phone. Within about two minutes it should appear in Obsidian on the Mac under This week, in a tight list. Look at the file by eye
- [ ] **Step 4 [Browser]:** Delete the `vault-capture-scratch` token on GitHub. Ask Isaac before deleting the `capture-scratch` repo
- [ ] **Step 5 [Terminal]:** Add a "Capture connector" section to `CLAUDE.md`: what it is, where it lives, how to deploy, that the token expires in a year, and how to rotate `CAPTURE_KEY` (set a new secret, redeploy, re-add the connector). Commit

---

### Task 10: The four skills [Terminal, Browser]

**Files (outside this repo):** `~/.claude/skills/personal-tasks/SKILL.md`, `wu-ideas/SKILL.md`, `lessons-learned/SKILL.md`, `notes-system/SKILL.md`. Copy each to `SKILL.md.bak` first.

- [ ] **Step 1 [Terminal]:** Add this paragraph to each, under the part that says how the skill writes to the vault, with the bracket filled in per skill (`a task`, `an idea`, `a lesson`, `an Inbox note`):

```
If the Obsidian MCP is not reachable and the Vault Capture connector is
available, file [a task] with the connector's capture tool instead. The formats
and defaults in this skill do not change. Confirm in one line.
```

- [ ] **Step 2 [Terminal]:** Zip each skill folder into `~/Documents/Code/projects/tasks-app/.superpowers/skills-upload/` (already gitignored)
- [ ] **Step 3 [Browser]:** In claude.ai, Settings, Capabilities, Skills, replace each of the four skills with its new zip. Confirm the four show as updated
- [ ] **Step 4 [Isaac]:** In a fresh Claude chat on the phone, say "add a task to test the skill" and check it lands through the connector

---

## Not in this plan

The read-only `Inbox` tab in the Tasks app. The spec ships it as its own app version after the connector works, and it shares no code with the function, so it gets its own plan.
