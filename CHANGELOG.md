# Changelog

## v1.3.1, 13 December 2026

Added:
- A new note op in the model, `unnote`, which removes one entry from a note
  file by its exact paragraph text and does nothing when the entry is not
  there. It exists for the capture connector's `move` tool, which needs to
  take an idea out of `WU Ideas.md` when it turns out to be a lesson.

Notes:
- Nothing in the app issues this op. The app still cannot edit, delete or
  reorder a note entry, and that stays deliberate.
- Idempotent like every other op, with a test, and a missing entry is pinned
  not to steal the last one through `splice(-1, 1)`.

## v1.3.0, 16 November 2026

Added:
- Send to top and Send to bottom in the task action sheet. Walking a task from
  fourth place to the top with the arrows was five taps counting the mode in
  and out. This is two, whatever the distance.
- The same two rows, and nothing else, open when a task title is tapped in
  reorder mode. That title used to be dead space, deliberately inert so a
  mis-tap could not complete a task. It now offers the jumps while still
  keeping Edit, Delete and Complete out of reach of a clumsy thumb.
- Both jumps are undoable from the snackbar. The inverse is a reorder back
  above whatever followed the task, or to the bottom when nothing did. A jump
  is the move most worth being able to take back; a single arrow step is
  already undone by the opposite arrow.

Notes:
- No new op. Send to top is a `reorder` anchored on the first task in the
  section, send to bottom is the `before:null` case the op has handled since
  v1.2.0. So the sync, replay and idempotency behaviour is unchanged and
  already covered by the model tests.
- Offered on the same terms as the Reorder pill: not in Done, not in unknown
  sections, and each end of a list hides the jump that would do nothing.

Changed:
- `npm run shots` now captures the action sheet as well, in both themes. The
  sheet was the thing this release changes most and nothing was photographing
  it.

## v1.2.0, 16 November 2026

Added:
- Reorder tasks inside a section. Each of the four known sections gets a
  Reorder pill in its heading once it holds more than one task. Tapping it
  swaps that section's checkboxes for a pair of arrows and makes the titles
  inert, so arranging the list cannot complete a task by mis-tap. Tapping Done
  puts the section back.
- A `reorder` op: `{ t:"reorder", file:"tasks", sec, text, before }`. It names
  the task it should sit immediately above, and `before:null` means the bottom
  of the section. Position is never an index, because an index points at a
  different task the moment anyone else writes to the file and the Mac pushes
  every five minutes. Naming a neighbour makes the op idempotent for free: a
  replay after a failed flush puts the task in the same place.
- The op no-ops rather than guessing when the task or the anchor has gone from
  the section, which is what happens when a replay lands on a version where
  the task was deleted in Obsidian. Each of those guards is pinned by a test;
  all six were confirmed by mutating the code and watching the right test fail.

Notes:
- `## Done` gets no reorder control. It is newest-first by its completion
  stamp, so an order imposed on it would not survive the next completion.
  Unknown sections stay read-mostly as before.
- Reorder moves within a section only. Putting a task from This week into a
  specific slot in Today is still two actions, the existing move followed by a
  reorder.
- No undo snackbar on a reorder: the opposite arrow is already under the thumb,
  and a snackbar on every tap would cover the list being arranged.
- The Markdown contract is unchanged, so the `personal-tasks` skill needs no
  matching edit.

## v1.1.1, 20 August 2026

Fixed:
- The Lessons and Ideas tabs threw "Cannot read properties of undefined
  (reading 'split')" on any phone set up before v1.1.0. The config in
  `localStorage` still had the v1.0 shape, with no `lessonsPath` or
  `ideasPath`, and nothing rewrites it until Connect is pressed again, so the
  path handed to the GitHub URL builder was `undefined`. `pathOf` now falls
  back to the default path for the file. Tasks was unaffected and no vault
  file was ever at risk: the crash happened before the fetch.
- The e2e suite now boots the app once with a pre-v1.1.0 config. Every note
  test injected the new keys, so the upgrade path, which is the only path a
  real phone takes, had never been exercised.

## v1.1.0, 20 August 2026

Added:
- Lessons and Ideas tabs, writing to `Lessons Learned.md` and `WU Ideas.md` at
  the root of the vault repo. Capture, plus a read-only list of what is already
  in the note. Newest entry first, no date stamps.
- Note files use their own format: plain paragraphs separated by a blank line,
  no headings and no list syntax. Nothing is parsed inside a paragraph, so
  wikilinks pass through untouched.
- Two file path fields in settings, defaulting to the two notes above.
- `npm run shots` writes light and dark screenshots of all three tabs.

Changed:
- `flush` groups pending ops by file and retries each file independently. One
  file failing no longer discards another file's queued ops, which the old code
  did: the e2e test for it found an empty queue against the previous version.
- Ops carry a `file` key. An op without one is treated as a Tasks op, so
  anything queued by v1.0.1 on a phone still lands correctly after the upgrade.
- A note file is fetched the first time its tab is opened, never at boot. Cold
  open still loads only `001 Tasks.md`.

## v1.0.1, 20 August 2026

Fixed:
- Adding a task no longer inserts a blank line above it, and completing one no
  longer strips the blank line under the `## Done` heading. A parsed section
  carries the blank line after its heading, and the blank before the next
  heading, as real items, so the old `items.push` landed each new task after
  the trailing one and `unshift` landed a completed task above the leading one.
  Adds `appendTask` and `prependTask`, which anchor on the tasks themselves
  rather than counting blanks.

Added:
- `test/model.js` and `test/model.test.js`: the pure model is now extracted
  from `index.html` and run in node. 20 tests, including one idempotency test
  per op type.
- `test/e2e.js`: Playwright against a fake in-memory GitHub, covering the 409
  retry and the offline queue paths.
- `package.json` with `test`, `test:model`, `test:e2e`, `serve`, `shots`.

Changed:
- The pure region of `index.html` is contiguous and marked with `MODEL START`
  and `MODEL END`. No behaviour change.
