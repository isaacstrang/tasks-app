"use strict";
// Text and title cleaning. Pure: no model, no network.
// Claude is told the rules in the tool descriptions. This is the backstop for
// when it does not follow them, so nothing here trusts its input.

const MAX_ITEMS = 12;
const MAX_TEXT = 4000;

// Written as an escape so the character itself never appears in this repo.
const EM = String.fromCharCode(0x2014);
const EM_EDGE = new RegExp(`^[\\s${EM}]+|[\\s${EM}]+$`, "g");
const EM_INNER = new RegExp(`\\s*${EM}[\\s${EM}]*`, "g");

// An em dash becomes a comma. One at the very start or end has nothing to
// join, so it is dropped rather than leaving a stray comma.
const noEmDash = s => s.replace(EM_EDGE, "").replace(EM_INNER, ", ");

function cleanText(kind, text){
  let s = noEmDash(String(text == null ? "" : text).replace(/\r\n?/g, "\n"));
  if (kind === "task"){
    // One task is one line. A checkbox Claude included would otherwise land
    // inside the task text. Tasks in the file carry no closing full stop, so
    // one is dropped. An ellipsis is kept, since it was meant.
    return s.replace(/\s*\n\s*/g, " ").trim().replace(/^([-*]\s+\[[ xX]\]\s*)+/, "").trim()
      .replace(/(?<!\.)\.$/, "").trim();
  }
  if (kind === "idea" || kind === "lesson"){
    // The note files have no headings and no lists. Flattening to a single
    // paragraph is the model's job, through flattenEntry.
    return s.trim().replace(/^(#+\s*|[-*]\s+)+/, "").trim();
  }
  return s.trim();
}

function cleanTitle(title){
  const s = noEmDash(String(title == null ? "" : title))
    .replace(/[\\/:*?"<>|#^\[\]]/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+/, "")
    .slice(0, 60)
    .trim();
  return s || "Untitled note";
}

module.exports = { cleanText, cleanTitle, MAX_ITEMS, MAX_TEXT };
