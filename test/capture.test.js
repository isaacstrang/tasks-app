"use strict";
// The capture connector: cleaning, the GitHub client, capture() and move().
// Everything runs against test/fake-github.js. Every assertion that matters
// checks what landed in the fake's files, because those are the vault.
// All content here is synthetic.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const M = require("./model.js");
const { makeFakeGitHub } = require("./fake-github.js");
const F = path.join(__dirname, "..", "capture", "functions");
const { cleanText, cleanTitle, MAX_ITEMS, MAX_TEXT } = require(path.join(F, "clean.js"));
const { makeGitHub } = require(path.join(F, "github.js"));
const { makeCapture, MESSAGE } = require(path.join(F, "capture.js"));

// Built from its code point so the character itself never appears in this repo.
const EM = String.fromCharCode(0x2014);
const EN = String.fromCharCode(0x2013);
const fixture = n => fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8");

const TASKS = "001 Tasks.md", IDEAS = "WU Ideas.md", LESSONS = "Lessons Learned.md";
const TASKS_MD = [
  "# Tasks", "", "A line of preamble.", "",
  "## Today", "", "- [ ] Pack the stove", "",
  "## This week", "", "- [ ] Book the shuttle", "- [ ] Email the outfitter", "",
  "## Longer term", "",
  "## Ice box", "",
  "## Done", "", "- [x] Order maps (done Dec 1)", "",
].join("\n");

function setup(overrides){
  const fake = makeFakeGitHub({
    [TASKS]: TASKS_MD, [IDEAS]: fixture("ideas.md"), [LESSONS]: fixture("lessons.md"),
    ...overrides,
  });
  for (const k of Object.keys(fake.files)) if (fake.files[k] === undefined) delete fake.files[k];
  const gh = makeGitHub({ fetch: fake.fetch, token: "fake", repo: "someone/scratch", branch: "main" });
  return { fake, gh, ...makeCapture({ model: M, gh }) };
}
const statuses = rs => rs.map(r => r.status);
const count = (text, line) => text.split("\n").filter(l => l === line).length;

/* ============================ clean ============================ */

test("clean: a task is one line with no checkbox", () => {
  assert.strictEqual(cleanText("task", "- [ ] Call  them\nback"), "Call  them back");
  assert.strictEqual(cleanText("task", "- [x] Done already"), "Done already");
});

test("clean: a task drops one closing full stop, like the tasks around it", () => {
  assert.strictEqual(cleanText("task", "Call the bus company about Saturday."), "Call the bus company about Saturday");
  assert.strictEqual(cleanText("task", "Call them back. \n"), "Call them back");
  assert.strictEqual(cleanText("task", "Decide on the route..."), "Decide on the route...");
  assert.strictEqual(cleanText("task", "Ask about 2.5 km loop"), "Ask about 2.5 km loop");
  assert.strictEqual(cleanText("idea", "A sunrise paddle series."), "A sunrise paddle series.");
  assert.strictEqual(cleanText("lesson", "Pack the fuel the night before."), "Pack the fuel the night before.");
  assert.strictEqual(cleanText("note", "Bring two tarps."), "Bring two tarps.");
});

test("clean: an em dash becomes a comma, with or without spaces round it", () => {
  assert.strictEqual(cleanText("idea", "A" + EM + "B"), "A, B");
  assert.strictEqual(cleanText("idea", "A " + EM + " B"), "A, B");
  for (const kind of ["task", "idea", "lesson", "note"]){
    assert.ok(!cleanText(kind, "A " + EM + " B " + EM + EM + " C" + EM).includes(EM), kind);
  }
  assert.strictEqual(cleanText("task", EM + " Call them " + EM), "Call them");
});

test("clean: an idea or lesson cannot start a heading or a list", () => {
  assert.strictEqual(cleanText("idea", "## Heading idea"), "Heading idea");
  assert.strictEqual(cleanText("lesson", "- point"), "point");
  assert.strictEqual(cleanText("lesson", "* point"), "point");
});

test("clean: a note keeps its paragraphs", () => {
  assert.strictEqual(cleanText("note", "p1\r\n\r\np2"), "p1\n\np2");
});

test("clean: accents, wikilinks and other punctuation pass through", () => {
  const s = "café [[Link]] " + EN + " it's 50% done; really?";
  assert.strictEqual(cleanText("idea", s), s);
});

test("clean: cleaning twice changes nothing more", () => {
  for (const [kind, s] of [["task", "- [ ] - [ ] x " + EM + " y"], ["task", "x."], ["task", "x.."], ["idea", "# - idea"], ["note", " a\r\nb "]]){
    const once = cleanText(kind, s);
    assert.strictEqual(cleanText(kind, once), once);
  }
});

test("clean: a title becomes a safe file name", () => {
  assert.strictEqual(cleanTitle("a/b: c?"), "ab c");
  assert.strictEqual(cleanTitle("..."), "Untitled note");
  assert.strictEqual(cleanTitle("///"), "Untitled note");
  assert.strictEqual(cleanTitle(undefined), "Untitled note");
  assert.strictEqual(cleanTitle("..hidden  [[x]] #tag"), "hidden x tag");
  assert.strictEqual(cleanTitle("x".repeat(100)).length, 60);
  assert.ok(!cleanTitle("a " + EM + " b").includes(EM));
});

test("clean: the limits are what the tool promises", () => {
  assert.strictEqual(MAX_ITEMS, 12);
  assert.strictEqual(MAX_TEXT, 4000);
});

/* ============================ github ============================ */

test("github: accented text, an en dash and a wikilink round trip byte for byte", async () => {
  const { fake, gh } = setup();
  const text = "Café " + EN + " [[Link]] " + "long ".repeat(40) + "\n";
  assert.strictEqual(await gh.putFile("Inbox/New.md", text, null, "m"), "ok");
  assert.strictEqual(fake.files["Inbox/New.md"], text);
  assert.strictEqual((await gh.getFile("Inbox/New.md")).text, text);
});

test("github: a missing file is null", async () => {
  assert.strictEqual(await setup().gh.getFile("Nope.md"), null);
});

test("github: a stale sha, and no sha on an existing file, are both a conflict", async () => {
  const { fake, gh } = setup();
  assert.strictEqual(await gh.putFile(IDEAS, "x\n", "0".repeat(40), "m"), "conflict");
  assert.strictEqual(await gh.putFile(IDEAS, "x\n", null, "m"), "conflict");
  assert.strictEqual(fake.files[IDEAS], fixture("ideas.md"));
});

test("github: 401 and 403 throw github_auth, anything else odd throws github_error", async () => {
  const { fake, gh } = setup();
  fake.failNextGet(IDEAS, 401);
  await assert.rejects(gh.getFile(IDEAS), e => e.code === "github_auth");
  fake.failNextPut(IDEAS, 403);
  await assert.rejects(gh.putFile(IDEAS, "x", "s", "m"), e => e.code === "github_auth");
  fake.failNextGet(IDEAS, 500);
  await assert.rejects(gh.getFile(IDEAS), e => e.code === "github_error");
  const dead = makeGitHub({ fetch: async () => { throw new Error("offline"); }, token: "fake", repo: "a/b", branch: "main" });
  await assert.rejects(dead.getFile(IDEAS), e => e.code === "github_error");
});

test("github: a path with a space arrives intact, on the right repo and branch", async () => {
  const { fake, gh } = setup();
  const seen = [];
  const spy = makeGitHub({ fetch: (u, i) => { seen.push(u); return fake.fetch(u, i); }, token: "fake", repo: "someone/scratch", branch: "main" });
  assert.ok(await spy.getFile(IDEAS));
  assert.ok(seen[0].includes("/contents/WU%20Ideas.md?ref=main"), seen[0]);
  await gh.putFile("Inbox/A b.md", "x\n", null, "m");
  const put = fake.puts()[0];
  assert.strictEqual(put.path, "Inbox/A b.md");
  assert.strictEqual(put.repo, "someone/scratch");
  assert.strictEqual(put.branch, "main");
  assert.strictEqual(put.auth, "Bearer fake");
});

/* ============================ capture ============================ */

const MIXED = [
  { kind: "task", text: "Call the parks office" },
  { kind: "task", text: "Renew the trailer plate" },
  { kind: "idea", text: "A winter photo trip." },
  { kind: "lesson", text: "Pack the spare paddle first." },
  { kind: "note", title: "Shuttle thoughts", text: "First paragraph.\n\nSecond paragraph." },
];

test("capture: a mixed call lands each item in the right file, in the right shape", async () => {
  const { fake, capture } = setup();
  const rs = await capture(MIXED);
  assert.deepStrictEqual(rs, [
    { kind: "task", status: "filed", where: "001 Tasks.md > Today" },
    { kind: "task", status: "filed", where: "001 Tasks.md > Today" },
    { kind: "idea", status: "filed", where: "WU Ideas.md" },
    { kind: "lesson", status: "filed", where: "Lessons Learned.md" },
    { kind: "note", status: "filed", where: "Inbox/Shuttle thoughts.md" },
  ]);
  // No section named means Today, for the connector only (Isaac, 14 Dec 2026).
  // A tight list: straight under the last existing task, no blank line.
  assert.ok(fake.files[TASKS].includes(
    "## Today\n\n- [ ] Pack the stove\n" +
    "- [ ] Call the parks office\n- [ ] Renew the trailer plate\n\n## This week\n"), fake.files[TASKS]);
  assert.ok(fake.files[TASKS].includes(
    "## This week\n\n- [ ] Book the shuttle\n- [ ] Email the outfitter\n\n## Longer term\n"), fake.files[TASKS]);
  // Newest first, one blank line after it.
  assert.ok(fake.files[IDEAS].startsWith("A winter photo trip.\n\nSponsor local meetups."));
  assert.ok(fake.files[LESSONS].startsWith("Pack the spare paddle first.\n\n"));
  assert.strictEqual(fake.files["Inbox/Shuttle thoughts.md"], "First paragraph.\n\nSecond paragraph.\n");
  assert.ok(fake.puts().every(c => c.message === MESSAGE));
  assert.strictEqual(fake.puts().length, 4);
});

test("capture: everything that was there before is still there", async () => {
  const { fake, capture } = setup();
  await capture(MIXED);
  for (const line of TASKS_MD.split("\n")) assert.ok(fake.files[TASKS].split("\n").includes(line), line);
  for (const [name, fx] of [[IDEAS, "ideas.md"], [LESSONS, "lessons.md"]]){
    for (const entry of M.parseNote(fixture(fx))) assert.ok(M.parseNote(fake.files[name]).includes(entry), entry);
  }
});

test("capture: replaying the identical call changes nothing and writes nothing", async () => {
  const { fake, capture } = setup();
  await capture(MIXED);
  const snapshot = JSON.stringify(fake.files), puts = fake.puts().length;
  const rs = await capture(MIXED);
  assert.deepStrictEqual(statuses(rs), Array(5).fill("already_there"));
  assert.strictEqual(fake.puts().length, puts);
  assert.strictEqual(JSON.stringify(fake.files), snapshot);
});

test("capture: a 409 retries onto the newer content", async () => {
  const { fake, capture } = setup();
  // The Mac pushes a new task between our read and our write.
  fake.failNextPut(TASKS, 409, files => {
    files[TASKS] = files[TASKS].replace("- [ ] Pack the stove\n", "- [ ] Pack the stove\n- [ ] Added on the Mac\n");
  });
  const rs = await capture([{ kind: "task", text: "Call the parks office" }]);
  assert.deepStrictEqual(statuses(rs), ["filed"]);
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Added on the Mac"), 1);
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Call the parks office"), 1);
});

test("capture: a task the Mac added in between is reported as already there, once", async () => {
  const { fake, capture } = setup();
  fake.failNextPut(TASKS, 409, files => {
    files[TASKS] = files[TASKS].replace("- [ ] Email the outfitter\n", "- [ ] Email the outfitter\n- [ ] Call the parks office\n");
  });
  const rs = await capture([{ kind: "task", text: "Call the parks office", section: "This week" }]);
  assert.deepStrictEqual(statuses(rs), ["already_there"]);
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Call the parks office"), 1);
});

test("capture: one file failing three times does not stop the others", async () => {
  const { fake, capture } = setup();
  for (let i = 0; i < 3; i++) fake.failNextPut(IDEAS, 409);
  const rs = await capture([
    { kind: "task", text: "Call the parks office" },
    { kind: "idea", text: "A winter photo trip." },
    { kind: "note", title: "T", text: "Body" },
  ]);
  assert.deepStrictEqual(rs.map(r => [r.status, r.error]), [["filed", undefined], ["failed", "conflict"], ["filed", undefined]]);
  assert.strictEqual(fake.files[IDEAS], fixture("ideas.md"));
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Call the parks office"), 1);
  assert.strictEqual(fake.files["Inbox/T.md"], "Body\n");
});

test("capture: the same item twice in one call is filed once", async () => {
  const { fake, capture } = setup();
  const rs = await capture([
    { kind: "task", text: "Call the parks office" }, { kind: "task", text: "Call the parks office" },
    { kind: "idea", text: "Same idea" }, { kind: "idea", text: "Same idea" },
  ]);
  assert.deepStrictEqual(statuses(rs), ["filed", "already_there", "filed", "already_there"]);
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Call the parks office"), 1);
  assert.strictEqual(M.parseNote(fake.files[IDEAS]).filter(e => e === "Same idea").length, 1);
});

test("capture: several ideas in one call keep the order they were said in", async () => {
  const { fake, capture } = setup();
  await capture([{ kind: "idea", text: "Said first" }, { kind: "idea", text: "Said second" }]);
  assert.deepStrictEqual(M.parseNote(fake.files[IDEAS]).slice(0, 2), ["Said first", "Said second"]);
});

test("capture: sections", async () => {
  const { fake, capture } = setup();
  const rs = await capture([
    { kind: "task", text: "Do it now", section: "Today" },
    { kind: "task", text: "Any case", section: "ice box" },
    { kind: "task", text: "Never this", section: "Done" },
    { kind: "task", text: "Nor this", section: "Made up" },
  ]);
  assert.deepStrictEqual(rs.map(r => r.error || r.where), [
    "001 Tasks.md > Today", "001 Tasks.md > Ice box", "bad_section", "bad_section"]);
  assert.ok(fake.files[TASKS].includes("## Today\n\n- [ ] Pack the stove\n- [ ] Do it now\n\n## This week"));
  assert.ok(fake.files[TASKS].includes("## Ice box\n\n- [ ] Any case\n\n## Done\n\n- [x] Order maps"));
  assert.ok(!fake.files[TASKS].includes("Never this") && !fake.files[TASKS].includes("Nor this"));
  assert.ok(!fake.files[TASKS].includes("Made up"));
});

test("capture: empty, too long and unknown items fail alone", async () => {
  const { fake, capture } = setup();
  const rs = await capture([
    { kind: "task", text: "   " },
    { kind: "idea", text: " " + EM + " " },
    { kind: "lesson", text: "x".repeat(MAX_TEXT + 1) },
    { kind: "banana", text: "x" },
    null,
    { kind: "note", title: "T", text: "" },
    { kind: "task", text: "Still lands" },
  ]);
  assert.deepStrictEqual(rs.map(r => r.error || r.status),
    ["empty", "empty", "too_long", "bad_kind", "bad_kind", "empty", "filed"]);
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Still lands"), 1);
  assert.strictEqual(fake.puts().length, 1);
});

test("capture: too many items fails the whole call and touches nothing", async () => {
  const { fake, capture } = setup();
  const rs = await capture(Array.from({ length: 13 }, (_, i) => ({ kind: "task", text: "Task " + i })));
  assert.strictEqual(rs.length, 13);
  assert.ok(rs.every(r => r.status === "failed" && r.error === "too_many_items"));
  assert.strictEqual(fake.calls.length, 0);
  assert.deepStrictEqual(await capture(undefined), []);
});

test("capture: a refused token fails every item, each file tried once", async () => {
  const { fake, capture } = setup();
  const before = JSON.stringify(fake.files);
  fake.failEverything(401);
  const rs = await capture(MIXED);
  assert.ok(rs.every(r => r.status === "failed" && r.error === "github_auth"), JSON.stringify(rs));
  assert.deepStrictEqual(fake.calls.map(c => c.method + " " + c.path),
    ["GET " + TASKS, "GET " + IDEAS, "GET " + LESSONS, "GET Inbox/Shuttle thoughts.md"]);
  assert.strictEqual(JSON.stringify(fake.files), before);
});

test("capture: Inbox names collide safely", async () => {
  const { fake, capture } = setup();
  const rs = await capture([
    { kind: "note", title: "T", text: "One" },
    { kind: "note", title: "T", text: "Two" },
    { kind: "note", title: "T", text: "One" },
    { kind: "note", title: "T", text: "Two" },
  ]);
  assert.deepStrictEqual(rs.map(r => r.status + " " + r.where), [
    "filed Inbox/T.md", "filed Inbox/T 2.md", "already_there Inbox/T.md", "already_there Inbox/T 2.md"]);
  assert.strictEqual(fake.files["Inbox/T.md"], "One\n");
  assert.strictEqual(fake.files["Inbox/T 2.md"], "Two\n");
  assert.strictEqual(Object.keys(fake.files).filter(k => k.startsWith("Inbox/")).length, 2);
});

test("capture: an existing Inbox note is never overwritten", async () => {
  const { fake, capture } = setup({ "Inbox/T.md": "Written by hand\n" });
  const rs = await capture([{ kind: "note", title: "T", text: "From the phone" }]);
  assert.strictEqual(rs[0].where, "Inbox/T 2.md");
  assert.strictEqual(fake.files["Inbox/T.md"], "Written by hand\n");
});

test("capture: a note title is cleaned and a missing one still files", async () => {
  const { fake, capture } = setup();
  const rs = await capture([{ kind: "note", title: "Plan: a/b?", text: "x" }, { kind: "note", text: "y" }]);
  assert.deepStrictEqual(rs.map(r => r.where), ["Inbox/Plan ab.md", "Inbox/Untitled note.md"]);
  assert.strictEqual(fake.files["Inbox/Untitled note.md"], "y\n");
});

test("capture: no trailing newline and an unknown section both survive", async () => {
  const odd = TASKS_MD.replace("## Done", "## Waiting on\n\n- [ ] Permit reply\nA loose line\n\n## Done").replace(/\n$/, "");
  const { fake, capture } = setup({ [TASKS]: odd });
  assert.ok(!fixture("lessons.md").endsWith("\n"), "the lessons fixture is the no trailing newline case");
  await capture([{ kind: "task", text: "Call the parks office" }, { kind: "lesson", text: "New lesson" }]);
  for (const line of odd.split("\n")) assert.ok(fake.files[TASKS].split("\n").includes(line), line);
  assert.ok(fake.files[TASKS].includes("## Waiting on\n\n- [ ] Permit reply\nA loose line\n\n## Done"));
  assert.deepStrictEqual(M.parseNote(fake.files[LESSONS]), ["New lesson", ...M.parseNote(fixture("lessons.md"))]);
});

test("capture: a file the model would only tidy is not rewritten for nothing", async () => {
  // No trailing newline and no Ice box heading: serialize would change both.
  const odd = TASKS_MD.replace("## Ice box\n\n", "").replace(/\n$/, "");
  const { fake, capture } = setup({ [TASKS]: odd });
  const rs = await capture([{ kind: "task", text: "Book the shuttle", section: "This week" }]);
  assert.deepStrictEqual(statuses(rs), ["already_there"]);
  assert.strictEqual(fake.puts().length, 0);
  assert.strictEqual(fake.files[TASKS], odd);
});

test("capture: a missing known file is an error and is never created", async () => {
  const { fake, capture } = setup({ [LESSONS]: undefined, [TASKS]: undefined });
  const rs = await capture([{ kind: "lesson", text: "A lesson" }, { kind: "task", text: "A task" }, { kind: "idea", text: "An idea" }]);
  assert.deepStrictEqual(rs.map(r => r.error || r.status), ["file_missing", "file_missing", "filed"]);
  assert.ok(!(LESSONS in fake.files) && !(TASKS in fake.files));
});

test("capture: text is cleaned before it reaches the file", async () => {
  const { fake, capture } = setup();
  await capture([
    { kind: "task", text: "- [ ] Call them " + EM + " today\nplease" },
    { kind: "idea", text: "# Big idea\nsecond line" },
    { kind: "note", title: "T", text: "A " + EM + " B\r\n\r\nC" },
  ]);
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Call them, today please"), 1);
  assert.strictEqual(M.parseNote(fake.files[IDEAS])[0], "Big idea second line");
  assert.strictEqual(fake.files["Inbox/T.md"], "A, B\n\nC\n");
  for (const k of Object.keys(fake.files)) assert.ok(!fake.files[k].includes(EM), k);
});

test("capture: results never carry what the item said", async () => {
  const { capture } = setup();
  const rs = await capture([...MIXED, { kind: "task", text: "" }]);
  for (const r of rs){
    assert.deepStrictEqual(Object.keys(r).filter(k => !["kind", "status", "where", "error"].includes(k)), []);
  }
  assert.ok(!JSON.stringify(rs).includes("parks office"));
});

/* ============================ move ============================ */

test("move: an idea becomes a lesson", async () => {
  const { fake, capture, move } = setup();
  const item = { kind: "idea", text: "Pack the spare paddle first." };
  await capture([item]);
  const r = await move(item, { kind: "lesson" });
  assert.deepStrictEqual(r, { filed: { kind: "lesson", status: "filed", where: LESSONS }, removed: "removed" });
  assert.strictEqual(fake.files[IDEAS], fixture("ideas.md"));
  assert.strictEqual(M.parseNote(fake.files[LESSONS])[0], item.text);
});

test("move: a task becomes an idea and the list stays tight", async () => {
  const { fake, capture, move } = setup();
  const item = { kind: "task", text: "Run a winter photo trip" };
  await capture([item, { kind: "task", text: "Another one" }]);
  const r = await move(item, { kind: "idea" });
  assert.strictEqual(r.removed, "removed");
  assert.ok(fake.files[TASKS].includes(
    "- [ ] Pack the stove\n- [ ] Another one\n\n## This week"));
  assert.ok(!fake.files[TASKS].includes("winter photo"));
  assert.strictEqual(M.parseNote(fake.files[IDEAS])[0], item.text);
});

test("move: a note becomes a task and the Inbox file stays", async () => {
  const { fake, capture, move } = setup();
  const item = { kind: "note", title: "T", text: "Call the parks office" };
  await capture([item]);
  const r = await move(item, { kind: "task", section: "Today" });
  assert.deepStrictEqual(r, { filed: { kind: "task", status: "filed", where: "001 Tasks.md > Today" }, removed: "left_in_inbox" });
  assert.strictEqual(fake.files["Inbox/T.md"], "Call the parks office\n");
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Call the parks office"), 1);
});

test("move: a task changes section and exactly one copy remains", async () => {
  const { fake, capture, move } = setup();
  const item = { kind: "task", text: "Call the parks office", section: "This week" };
  await capture([item]);
  const puts = fake.puts().length;
  const r = await move(item, { kind: "task", section: "Today" });
  assert.deepStrictEqual(r, { filed: { kind: "task", status: "filed", where: "001 Tasks.md > Today" }, removed: "removed" });
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Call the parks office"), 1);
  assert.ok(fake.files[TASKS].includes("- [ ] Pack the stove\n- [ ] Call the parks office\n\n## This week"));
  assert.strictEqual(fake.puts().length, puts + 1, "one file, one write");
});

test("move: a task already in both sections ends with one copy", async () => {
  const { fake, move } = setup({ [TASKS]: TASKS_MD.replace("- [ ] Pack the stove\n", "- [ ] Pack the stove\n- [ ] Book the shuttle\n") });
  const r = await move({ kind: "task", text: "Book the shuttle", section: "This week" }, { kind: "task", section: "Today" });
  assert.deepStrictEqual([r.filed.status, r.removed], ["already_there", "removed"]);
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Book the shuttle"), 1);
});

test("move: to the place it already is removes nothing", async () => {
  const { fake, capture, move } = setup();
  const idea = { kind: "idea", text: "Stays an idea" }, task = { kind: "task", text: "Stays a task" };
  await capture([idea, task]);
  assert.deepStrictEqual(await move(idea, { kind: "idea" }),
    { filed: { kind: "idea", status: "already_there", where: IDEAS }, removed: "skipped" });
  assert.strictEqual((await move(task, { kind: "task" })).removed, "skipped");
  assert.strictEqual(M.parseNote(fake.files[IDEAS])[0], "Stays an idea");
  assert.strictEqual(count(fake.files[TASKS], "- [ ] Stays a task"), 1);
});

test("move: the new place failing leaves the old place untouched", async () => {
  const { fake, capture, move } = setup();
  const item = { kind: "idea", text: "Might be a lesson" };
  await capture([item]);
  const ideas = fake.files[IDEAS];
  for (let i = 0; i < 3; i++) fake.failNextPut(LESSONS, 409);
  const r = await move(item, { kind: "lesson" });
  assert.deepStrictEqual(r, { filed: { kind: "lesson", status: "failed", where: LESSONS, error: "conflict" }, removed: "skipped" });
  assert.strictEqual(fake.files[IDEAS], ideas);
  assert.strictEqual(fake.files[LESSONS], fixture("lessons.md"));
});

test("move: the removal failing leaves a duplicate, never a loss", async () => {
  const { fake, capture, move } = setup();
  const item = { kind: "idea", text: "Might be a lesson" };
  await capture([item]);
  for (let i = 0; i < 3; i++) fake.failNextPut(IDEAS, 409);
  const r = await move(item, { kind: "lesson" });
  assert.deepStrictEqual([r.filed.status, r.removed], ["filed", "failed"]);
  assert.ok(M.parseNote(fake.files[IDEAS]).includes(item.text));
  assert.ok(M.parseNote(fake.files[LESSONS]).includes(item.text));
  // Saying it again finishes the job.
  assert.deepStrictEqual(await move(item, { kind: "lesson" }),
    { filed: { kind: "lesson", status: "already_there", where: LESSONS }, removed: "removed" });
  assert.ok(!M.parseNote(fake.files[IDEAS]).includes(item.text));
});

test("move: running it twice ends in the same files as running it once", async () => {
  for (const [item, to] of [
    [{ kind: "idea", text: "An item to move" }, { kind: "lesson" }],
    [{ kind: "task", text: "An item to move" }, { kind: "idea" }],
    [{ kind: "task", text: "An item to move" }, { kind: "task", section: "Longer term" }],
    [{ kind: "lesson", text: "An item to move" }, { kind: "note", title: "Moved" }],
    [{ kind: "note", title: "N", text: "An item to move" }, { kind: "lesson" }],
  ]){
    const { fake, capture, move } = setup();
    await capture([item]);
    await move(item, to);
    const once = JSON.stringify(fake.files), puts = fake.puts().length;
    const again = await move(item, to);
    assert.strictEqual(JSON.stringify(fake.files), once, JSON.stringify([item, to]));
    assert.strictEqual(fake.puts().length, puts);
    assert.strictEqual(again.filed.status, "already_there");
    assert.ok(["not_found", "left_in_inbox"].includes(again.removed), again.removed);
  }
});

test("move: something that was never there is filed and reported as not found", async () => {
  const { fake, move } = setup();
  const lessons = fake.files[LESSONS];
  const r = await move({ kind: "lesson", text: "Never captured" }, { kind: "idea" });
  assert.deepStrictEqual([r.filed.status, r.removed], ["filed", "not_found"]);
  assert.strictEqual(fake.files[LESSONS], lessons, "a missing entry must not take the last one with it");
});

test("move: matching uses the cleaned text, so the original item still matches", async () => {
  const { fake, capture, move } = setup();
  const item = { kind: "task", text: "- [ ] Call them " + EM + " soon", section: "today" };
  await capture([item]);
  const r = await move(item, { kind: "lesson" });
  assert.strictEqual(r.removed, "removed");
  assert.ok(!fake.files[TASKS].includes("Call them"));
  assert.strictEqual(M.parseNote(fake.files[LESSONS])[0], "Call them, soon");
});

test("move: a bad target or a bad original touches nothing", async () => {
  const { fake, move } = setup();
  const before = JSON.stringify(fake.files);
  const rs = [
    await move({ kind: "task", text: "Book the shuttle" }, { kind: "task", section: "Done" }),
    await move({ kind: "task", text: "Book the shuttle" }, { kind: "banana" }),
    await move({ kind: "task", text: "Book the shuttle" }, undefined),
    await move({ kind: "task", text: "  " }, { kind: "idea" }),
    await move(undefined, { kind: "idea" }),
    await move({ kind: "task", text: "Book the shuttle", section: "Done" }, { kind: "idea" }),
  ];
  assert.deepStrictEqual(rs.map(r => [r.filed.status, r.filed.error, r.removed]), [
    ["failed", "bad_section", "skipped"], ["failed", "bad_kind", "skipped"], ["failed", "bad_kind", "skipped"],
    ["failed", "empty", "skipped"], ["failed", "empty", "skipped"], ["failed", "bad_section", "skipped"]]);
  assert.strictEqual(JSON.stringify(fake.files), before);
  assert.strictEqual(fake.puts().length, 0);
});
