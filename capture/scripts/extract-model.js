"use strict";
// Copies the Tasks app's model out of index.html so the function runs the
// same insert code as the app. Runs before every deploy. The output is
// gitignored: index.html stays the one source.
const fs = require("node:fs");
const path = require("node:path");

const SRC = path.join(__dirname, "..", "..", "index.html");
const OUT = path.join(__dirname, "..", "functions", "model.generated.js");

// The same pattern and the same names as test/model.js.
const m = fs.readFileSync(SRC, "utf8")
  .match(/\/\* ===== MODEL START ===== \*\/([\s\S]*?)\/\* ===== MODEL END ===== \*\//);
if (!m){
  console.error("MODEL START / MODEL END markers not found in index.html");
  process.exit(1);
}
const EXPORTS = [
  "SECTIONS", "DONE_H", "ALL_H", "ALIASES", "canonHeading",
  "TASK_RE", "parse", "serialize", "blockOf", "findTask",
  "appendTask", "prependTask", "applyOp", "applyAll", "clone", "fileOf",
  "parseNote", "serializeNote", "flattenEntry", "applyNoteOp", "applyAllNotes",
];
fs.writeFileSync(OUT,
  `"use strict";\n// Generated from index.html by capture/scripts/extract-model.js. Do not edit.\n` +
  `${m[1]}\nmodule.exports = { ${EXPORTS.join(", ")} };\n`);
console.log("model.generated.js written");
