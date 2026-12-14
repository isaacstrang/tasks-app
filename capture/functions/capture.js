"use strict";
// capture() and move(): the filing clerk. Pure apart from the two injected
// pieces: the Tasks app's own model (so there is one implementation of how a
// line is inserted) and the GitHub client.
//
// Nothing here returns vault contents. A result names a file and a status.
const { cleanText, cleanTitle, MAX_ITEMS, MAX_TEXT } = require("./clean.js");

const MESSAGE = "Capture from Claude";
const TRIES = 3;
const TASKS = "001 Tasks.md";
const NOTE_FILE = { idea: "WU Ideas.md", lesson: "Lessons Learned.md" };
const INBOX = "Inbox";
const MAX_SUFFIX = 20;
// Today, not This week: Isaac chose this for phone captures on 14 Dec 2026.
// The Tasks app and the personal-tasks skill still default to This week, on purpose.
const DEFAULT_SECTION = "Today";

function makeCapture({ model, gh }){
  const M = model;
  const OPEN_SECTIONS = M.SECTIONS.map(s => s.h);

  const failed = (p, error) => ({ kind: p.kind, status: "failed", where: p.where, error });

  // Turn what Claude sent into something safe to file, or say why not.
  function prepare(item){
    const it = item && typeof item === "object" ? item : {};
    const kind = it.kind;
    if (kind === "task"){
      const section = M.canonHeading(String(it.section == null ? DEFAULT_SECTION : it.section));
      const p = { kind, section, where: `${TASKS} > ${section}`, text: cleanText(kind, it.text) };
      if (!OPEN_SECTIONS.includes(section)) return { ...p, where: TASKS, error: "bad_section" };
      return check(p);
    }
    if (kind === "idea" || kind === "lesson"){
      // Flattened here as well as in the model, so that the text compared
      // against the file is the text the model will store.
      return check({ kind, where: NOTE_FILE[kind], text: M.flattenEntry(cleanText(kind, it.text)) });
    }
    if (kind === "note"){
      const title = cleanTitle(it.title);
      return check({ kind, title, where: `${INBOX}/${title}.md`, text: cleanText(kind, it.text) });
    }
    return { kind: String(kind), where: "", text: "", error: "bad_kind" };
  }
  function check(p){
    if (!p.text) p.error = "empty";
    else if (p.text.length > MAX_TEXT) p.error = "too_long";
    return p;
  }

  // The same loop as flushFile in the app: fetch, apply, put, and on a
  // conflict go round again onto the newer content. apply(text) returns the
  // new text plus whatever the caller wants to know about what it found.
  // Never creates the file: a 404 on one of the three known files far more
  // likely means a wrong token or path than a missing file.
  async function rewrite(path, apply){
    try {
      for (let n = 0; n < TRIES; n++){
        const f = await gh.getFile(path);
        if (!f) return { error: "file_missing" };
        const { before, after, found } = apply(f.text);
        // Compared against the model's own reading of the file, not the raw
        // bytes, so a file the model would merely tidy is left alone.
        if (after === before) return { found };
        if (await gh.putFile(path, after, f.sha, MESSAGE) === "ok") return { found };
      }
      return { error: "conflict" };
    } catch (e){
      return { error: e && e.code ? e.code : "github_error" };
    }
  }

  // ops are model ops. found[i] says whether op i's line was in the file as
  // fetched, before any of these ops ran, on the fetch that ended up used.
  const rewriteTasks = ops => rewrite(TASKS, text => {
    const d = M.parse(text);
    const before = M.serialize(d);
    const found = ops.map(op => M.findTask(M.blockOf(d, op.sec), op.text) > -1);
    M.applyAll(d, ops);
    return { before, after: M.serialize(d), found };
  });

  const rewriteNotes = (path, ops) => rewrite(path, text => {
    const entries = M.parseNote(text);
    const before = M.serializeNote(entries);
    const found = ops.map(op => entries.includes(M.flattenEntry(op.text)));
    M.applyAllNotes(entries, ops);
    return { before, after: M.serializeNote(entries), found };
  });

  // A note is a new file, so it needs no sha and cannot clobber anything.
  async function fileNote(p){
    const body = p.text + "\n";
    try {
      // A few spare turns for the rare case where the name is taken between
      // the look and the write.
      let n = 1;
      for (let turn = 0; turn < MAX_SUFFIX + TRIES && n <= MAX_SUFFIX; turn++){
        const name = n === 1 ? p.title : `${p.title} ${n}`;
        const path = `${INBOX}/${name}.md`;
        const f = await gh.getFile(path);
        if (f){
          if (f.text.trim() === p.text) return { kind: p.kind, status: "already_there", where: path };
          n++;
          continue;
        }
        if (await gh.putFile(path, body, null, MESSAGE) === "ok"){
          return { kind: p.kind, status: "filed", where: path };
        }
      }
      return failed(p, "conflict");
    } catch (e){
      return failed(p, e && e.code ? e.code : "github_error");
    }
  }

  async function capture(items){
    const list = Array.isArray(items) ? items : [];
    const prepared = list.map(prepare);
    if (list.length > MAX_ITEMS) return prepared.map(p => failed(p, "too_many_items"));

    const results = prepared.map(p => (p.error ? failed(p, p.error) : null));
    // The same item twice in one call lands once: the first is filed and
    // the second is already there.
    const settle = (group, r) => {
      const seen = new Set();
      group.forEach(({ i, p }, k) => {
        const key = p.where + "\n" + p.text;
        const there = !r.error && (r.found[k] || seen.has(key));
        seen.add(key);
        results[i] = r.error ? failed(p, r.error)
          : { kind: p.kind, status: there ? "already_there" : "filed", where: p.where };
      });
    };
    const good = kind => prepared.map((p, i) => ({ p, i })).filter(x => !x.p.error && x.p.kind === kind);

    // One file after another, never at once: parallel writes to one repo
    // would only conflict with each other.
    const tasks = good("task");
    if (tasks.length){
      settle(tasks, await rewriteTasks(tasks.map(({ p }) => ({ t: "add", sec: p.section, text: p.text }))));
    }
    for (const kind of ["idea", "lesson"]){
      const group = good(kind);
      if (!group.length) continue;
      // The model puts each new entry on top, so hand them over last first
      // and the first thing said ends up first in the file.
      const r = await rewriteNotes(NOTE_FILE[kind], group.slice().reverse().map(({ p }) => ({ t: "note", text: p.text })));
      if (r.found) r.found.reverse();
      settle(group, r);
    }
    for (const { p, i } of good("note")) results[i] = await fileNote(p);
    return results;
  }

  // Fix a wrong guess. The item goes into its new place first and comes out
  // of the old place second, so a failure halfway leaves a duplicate to tidy
  // and never a loss.
  async function move(item, to){
    const from = prepare(item);
    const target = to && typeof to === "object" ? to : {};
    const next = prepare({
      kind: target.kind,
      // Cleaned as what it was first, then as what it is becoming, so a
      // checkbox on a task does not ride along into a lesson.
      text: from.text,
      section: target.section,
      title: target.title != null ? target.title : item && item.title,
    });
    if (next.error) return { filed: failed(next, next.error), removed: "skipped" };
    if (from.error) return { filed: failed(next, from.error), removed: "skipped" };

    if (from.kind === "task" && next.kind === "task"){
      if (from.section === next.section){
        return { filed: (await capture([{ kind: "task", text: from.text, section: next.section }]))[0], removed: "skipped" };
      }
      return moveTask(from, next);
    }

    // An idea "moved" to ideas is already where it should be. Removing it
    // after finding it already there would delete the only copy.
    if (from.kind === next.kind && from.kind !== "note"){
      return { filed: (await capture([{ kind: next.kind, text: from.text }]))[0], removed: "skipped" };
    }

    const filed = (await capture([{ kind: next.kind, text: from.text, section: next.section, title: next.title }]))[0];
    if (filed.status === "failed") return { filed, removed: "skipped" };

    // Never delete a file. A note Isaac has since edited must not vanish
    // because of a voice correction, and the weekly review clears the Inbox.
    if (from.kind === "note") return { filed, removed: "left_in_inbox" };

    const r = from.kind === "task"
      ? await rewriteTasks([{ t: "del", sec: from.section, text: from.text }])
      : await rewriteNotes(NOTE_FILE[from.kind], [{ t: "unnote", text: from.text }]);
    return { filed, removed: r.error ? "failed" : r.found[0] ? "removed" : "not_found" };
  }

  // Task to task is one file, so it is one write and cannot stop halfway.
  async function moveTask(from, next){
    const r = await rewrite(TASKS, text => {
      const d = M.parse(text);
      const before = M.serialize(d);
      const inOld = M.findTask(M.blockOf(d, from.section), from.text) > -1;
      const inNew = M.findTask(M.blockOf(d, next.section), from.text) > -1;
      // The model's move does not look for a copy already in the target when
      // the line is still in the source, so that case is a plain delete.
      if (inOld && inNew) M.applyOp(d, { t: "del", sec: from.section, text: from.text });
      else M.applyOp(d, { t: "move", from: from.section, to: next.section, text: from.text });
      return { before, after: M.serialize(d), found: { inOld, inNew } };
    });
    if (r.error) return { filed: failed(next, r.error), removed: "skipped" };
    return {
      filed: { kind: "task", status: r.found.inNew ? "already_there" : "filed", where: next.where },
      removed: r.found.inOld ? "removed" : "not_found",
    };
  }

  return { capture, move };
}

module.exports = { makeCapture, MESSAGE };
