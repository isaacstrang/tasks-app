# Capture by talking to Claude on the phone

Date: 13 December 2026
Status: approved by Isaac, 13 December 2026
Supersedes: `2026-12-04-voice-capture-design.md` and its plan. Isaac dropped the
Tasker approach on 13 December 2026. Nothing from it carries over.

## What we are building

A connector for the regular Claude phone app. Isaac says what is on his mind,
Claude splits it into tasks, ideas, lessons and plain notes, and a small
function on Firebase files each one into the Obsidian vault on GitHub. Claude
answers with one short line saying where each item went.

## Why

Things need to leave Isaac's head in seconds, away from the desk, without
choosing a category or opening a particular screen. Claude chats reach the vault
today only through the Obsidian MCP, which needs Obsidian open on the Mac. That
is exactly when he is not on his phone.

## Goals

- Works from the normal Claude app, typed or spoken, with the Mac off
- One message can hold several items, each filed separately
- Every item lands in the vault in the exact format of its file
- Never overwrites someone else's change, never drops an item, never files the
  same item twice
- Reaches the vault repo and nothing else
- No new accounts and no new monthly cost

## Non-goals

- Reading the vault back to Claude. The connector is write-only
- Completing, editing or reordering tasks by voice
- Filing Inbox notes into folders. That stays in the weekly review
- Replacing the Tasks app or the Obsidian MCP. This is one more writer that
  follows the same rules

## Anti-goals

- A second copy of the writing rules that can drift from the app's
- Anything kept outside the vault: no queue, no database, no holding folder
- Follow-up questions on the common path

## Constraints

- **The vault changes underneath us.** The Mac pushes every five minutes and the
  Tasks app writes too
- **This repo is public.** No vault content in code, tests, docs or commits, and
  no secrets
- **No Zapier, no Obsidian Sync, no Claude Code, nothing that needs the Mac**
- **Existing Google account only.** A new Firebase project is fine, a new
  account is not
- The `personal-tasks`, `wu-ideas`, `lessons-learned` and `notes-system` skills
  must keep agreeing with whatever this writes

## Approaches

### A. Holding folder in Google Drive, the Mac files it later

Claude on the phone saves each capture as a Drive file, and a scheduled task on
the Mac drains the folder into the vault. Nothing to host. Rejected by Isaac: it
keeps captures outside the vault until the Mac is on, and the Tasks app cannot
show them until then.

### B. A connector that writes straight to GitHub (chosen)

One small always-available function with one job. Meets every requirement in the
brief with the Mac off. Costs a build and one more thing to keep running.

Hosting was the open question inside B. Cloudflare Workers would work and is
free, but needs a new account. **Isaac chose Firebase**, in a new project under
his existing Google account, kept apart from `wu-trip-maps` so the vault token
never shares a project with the GPX uploader.

### C. Let Claude edit the files itself through a general GitHub connector

Rejected. Claude would rewrite whole files from memory on every capture, which
is how a task list gets mangled, and a general connector reaches every repo.

## The design

### The pieces

```
Claude phone app
   |  calls the "capture" tool
   v
Firebase function (new project, one HTTPS function)
   |  GitHub Contents API, token scoped to the vault repo
   v
isaacstrang/obsidian  ->  Mac pulls every 2 minutes  ->  Obsidian
```

The function is stateless. If GitHub is unreachable it says so, Claude tells
Isaac, and the words are still in the chat to retry. Nothing is queued anywhere.

### What Claude sees: two tools

**`capture`** takes a list of items:

```json
{ "items": [
  { "kind": "task",   "text": "Call the parks office", "section": "This week" },
  { "kind": "idea",   "text": "A winter photo trip." },
  { "kind": "lesson", "text": "..." },
  { "kind": "note",   "title": "Short plain title", "text": "..." }
] }
```

- `kind` is one of `task`, `idea`, `lesson`, `note`
- `section` is optional, tasks only, one of the four known sections, default
  `This week`. Claude is told to use `Today` only when Isaac says today
- `title` is required for `note` and ignored otherwise
- At most 12 items per call

It returns one result per item, in order: where it went, and whether it was
filed, was already there, or failed and why.

**`move`** fixes a wrong guess. It takes the original item exactly as it was
captured plus the new `kind` (and `section` or `title` if needed). It files the
item in the new place first and removes it from the old place second, so a
failure halfway leaves a duplicate to tidy, never a loss.

**My call: `move` never deletes a file.** Moving a task, idea or lesson removes
one line or one paragraph, matched by exact text. Moving something that was
filed as an Inbox note files it in the new place and leaves the Inbox note where
it is, and the result says so. The weekly review already clears dead Inbox
notes, nothing in this system deletes vault files today, and a note Isaac has
since edited must never vanish because of a voice correction.

`move` matches on the cleaned text (see the backstop below), and it runs the
same cleaning on the item it is given, so what Claude sends back always matches
what was stored.

The routing rules live in the tool descriptions and the server instructions:
what counts as each kind, the default section, one line of confirmation, no
follow-up question unless the meaning is genuinely unclear, no em dashes. That
way they apply in any Claude chat with the connector on, with no skill needed on
the phone.

**My call: the connector never returns vault contents.** Results name the file
and the status, nothing else. The honest limits of that, raised by the builder
review: `move` can remove a line or paragraph if the caller already knows its
exact text, and a status of "already there" confirms that an exact text exists.
It cannot list, read or search anything, and it cannot delete a file. So the
worst a leaked address allows is unwanted lines and the removal of lines the
attacker could already quote, all of it visible in git history and reversible.

### One implementation of the write rules

The function does not reimplement how a task or an entry is inserted. It runs
the app's own model code, the region between `MODEL START` and `MODEL END` in
`index.html`:

| Kind | Op handed to the model | File |
|---|---|---|
| task | `{ t:"add", sec, text }` through `applyAll` | `001 Tasks.md` |
| idea | `{ t:"note", text }` through `applyAllNotes` | `WU Ideas.md` |
| lesson | `{ t:"note", text }` through `applyAllNotes` | `Lessons Learned.md` |

So tight lists, the blank line rules, newest-first entries, `flattenEntry` and
"skip it if the identical line is already there" all come from code that
`npm test` already covers.

**My call: the region is copied at deploy time, not fetched at run time.** A
predeploy script extracts it with the same regex as `test/model.js` and writes a
generated file next to the function. The generated file is gitignored. The
function then has no run-time dependency on GitHub Pages, and `index.html` stays
the one source.

**My call: one new op in the model, `unnote`,** which removes an entry from a
note file by exact paragraph text and does nothing if it is not there. `move`
needs it for ideas and lessons. The app itself still cannot delete entries. It
gets an idempotency test like every other op. Tasks already have `del`.

### Inbox notes

A `note` becomes a new file, `Inbox/<title>.md`, containing the text and nothing
else. No frontmatter. The folder is `Inbox/` at the vault root, with that exact
casing, confirmed against the vault on Isaac's Mac on 13 December 2026. A note
keeps its paragraphs and line breaks, unlike an idea or a lesson.

- The title is cleaned for use as a file name: characters GitHub or Obsidian
  dislike are removed, and it is cut to 60 characters
- A new file needs no sha, so it cannot clobber anything
- If a file with that name already exists and holds the same text, the result is
  "already there". If it holds different text, the new note gets ` 2`, ` 3` and
  so on

### The write path

Items are grouped **by file**, and each file is written once per call, one file
after another:

1. Fetch the file and its sha from GitHub, with caching off
2. Apply that file's ops through the model
3. If nothing changed, stop. Otherwise `PUT` with the sha
4. On 409 or 422, someone else wrote first: go back to step 1, up to three tries

This is the same loop as `flushFile` in the app. One file failing never stops
the others, and the result says which items did not land.

Base64 goes through Node's `Buffer` with UTF-8, so accented characters and
wikilinks survive. A missing `001 Tasks.md`, `WU Ideas.md` or
`Lessons Learned.md` is treated as an error and never created: a 404 there far
more likely means a wrong token or path than a missing file.

**My call: the function cleans text as a backstop.** Claude is told the rules,
and the function does not rely on it.

- Every kind: an em dash becomes a comma. The brief says no em dashes anywhere,
  and these are words Claude wrote down, not text Isaac typed. Nothing else is
  rewritten: wikilinks, accents and all other punctuation pass through
- Tasks: forced to one line, and a leading `- [ ]` is stripped if Claude
  included one
- Ideas and lessons: flattened to one paragraph by the model's `flattenEntry`
- Notes: paragraphs kept as they are

**My call: duplicate checking stays as the model does it today.** A task counts
as already there only if the identical line is in the target section. A capture
replayed after Isaac has moved or completed the task would file it again. That
is the app's existing behaviour, a replay normally happens within seconds, and
checking across sections would change the model for the whole app. Out of scope
here.

### Access

- **To GitHub:** a new fine-grained token, vault repo only, Contents read and
  write, stored as a Firebase secret. Never in this repo. The Tasks app keeps
  its own token
- **To the function: my call, a long random secret in the connector's web
  address.** Claude's custom connectors accept either a plain address or a full
  OAuth login. A full login is a much bigger build. Because the tool is
  write-only, an unguessable address is proportionate. If it ever leaks, the fix
  is to change the secret and re-add the connector. A proper login can be added
  later without changing anything else
- **Spend guard:** at most two instances, a short timeout, and a budget alert on
  the billing account

### Where the code lives

A `capture/` folder in this repo: the function, its Firebase config, and the
predeploy script. Tests sit in `test/` and run under `npm test`, against a fake
in-memory GitHub like the e2e tests. `index.html`, `sw.js` and the deploy of the
app are untouched by the connector itself.

### The skills

`personal-tasks`, `wu-ideas`, `lessons-learned` and `notes-system` each gain one
paragraph: when the Obsidian MCP is not reachable and the capture connector is,
use the connector. Formats and defaults do not change, so nothing else in them
moves.

The skill sources are on Isaac's Mac in `~/.claude/skills/`, outside this repo,
so "the same commit" cannot apply literally. The build edits those four files in
the same step as going live on the real vault, and hands Isaac the edited files
to re-upload to his Claude account, which only he can do.

### Seeing captures on the phone (nice to have, last)

A read-only `Inbox` tab in the Tasks app that lists the notes in `Inbox/` and
opens one on tap. Tasks, ideas and lessons already show in their tabs. Ships as
its own app version after the connector works.

## Costs

| Item | Cost |
|---|---|
| Firebase function calls | Free. Two million a month included, this uses hundreds |
| Stored function image | Possibly a few cents a month |
| GitHub API | Free |
| Claude | Existing plan. A capture is an ordinary message |

## Testing

Never against the real vault, never with a real token in the repo.

1. Model tests for `unnote`, including replay
2. Function tests against a fake GitHub: a mixed capture lands in the right
   files in the right shape, a replay of the same call changes nothing, an
   injected 409 retries onto the newer content, one file failing does not stop
   the others, accented text round trips, an Inbox name collision gets a suffix
3. `move` in each direction, including a failure between its two halves
4. End to end from the phone against a scratch repo
5. The real token, last, with Isaac looking at the real files in Obsidian

## Build order

Each step is cheap and can stop the one after it.

1. **Prove the phone can call a connector at all.** A do-nothing function with
   one tool, added as a custom connector, called from the phone by typing, by
   dictation and in voice mode. Not yet verified: whether the plan allows custom
   connectors, and whether voice mode calls tools or only dictation does
2. `unnote` in the model, with tests
3. The function and its tests, against the fake
4. Deploy against a scratch repo and capture from the phone
5. Switch to the real token
6. The skill paragraphs
7. The `Inbox` tab in the app

## Risks

| Risk | Mitigation |
|---|---|
| Voice mode does not call connectors | Step 1 finds out. Dictating into a normal chat is the fallback and still meets the brief |
| First capture after a quiet spell is slow | A second or two of wake-up. Accepted |
| Claude guesses the wrong kind | One line tells Isaac where it went, and `move` fixes it |
| The secret address leaks | Write-only tool, every change is in git history, rotate the secret |
| The GitHub token expires | Capture fails loudly with a clear message, nothing is lost |
| The model region changes shape | The predeploy script fails if the markers are missing, same as `test/model.js` |

## Left to the builder

- The MCP server library and transport, checked against current docs
- Function region and runtime version
- Exact tool description wording, within the rules above
- The file name cleaning rules in detail

## Related

- `CLAUDE.md`: the Markdown contract, the note contract and the sync model
- `docs/superpowers/specs/2026-08-20-notes-capture-design.md`
- The `personal-tasks` and `notes-system` skills

## Gate 1 result

14 December 2026, reported by Isaac. The do-nothing connector was added to
Claude as a custom connector, and "use Vault Capture to ping" returned `pong`
all three ways on the phone:

| How | Result |
|---|---|
| Typed | pong |
| Dictated with the mic button | pong |
| Voice mode | pong |

So custom connectors are available on his plan and voice mode does call tools.
The dictation fallback is not needed and the build carries on as designed.
