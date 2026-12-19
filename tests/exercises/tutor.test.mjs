import assert from "node:assert/strict";
import {test} from "node:test";
import {parseTutorExport} from "../../modules/exercises/tutor.js";

const sheet = "20261218T120000";
const problems = [
  {tag: "E8H7", label: "pr:first", number: "34.2.1"},
  {tag: "", label: "pr:diagram", number: "34.2.3"},
];
const parse = input => parseTutorExport(input, sheet, problems);
const header = "%% tutor-export " + sheet;
const row = "%% problem E8H7 34.2.1 solved";
const block = (...lines) => parse([header, ...lines].join("\n"));

test("the parser accepts fences, one or more percent signs, mixed case, and surrounding text", () => {
  const {rows, message} = parse([
    "Here are the solutions:", "```latex", "% tutor-export " + sheet, "% PROBLEM e8h7 34.2.1 SoLvEd",
    "", String.raw`   Let \(x>0\).  `, "Then\u00a0continue.\u202f", "   ", "%%%% problem pr:diagram draft",
    "A start.", "%% END 2", "```", "Ignore this.", row,
  ].join("\r\n").replace("A start.\r\n", "A start.\r"));
  assert.equal(message, "");
  assert.equal(rows[0].problem, problems[0]);
  assert.equal(rows[0].status, "solved");
  assert.equal(rows[0].text, "   Let \\(x>0\\).  \nThen continue. ");
  assert.equal(rows[1].problem, problems[1]);
  assert.equal(rows[1].status, "draft");
  assert.equal(rows[1].text, "A start.");
  assert.deepEqual(rows.flatMap(row => row.warnings), []);
});

test("incomplete exports flag the last row and compare the raw record count", () => {
  const missing = block(row, "First.", "%% problem pr:diagram draft", "Second.");
  assert.match(missing.message, /The export looks cut off: .* problems expected, 2 found\./);
  assert.deepEqual(missing.rows.map(row => Boolean(row.incomplete)), [false, true]);
  const mismatch = block(row, "First.", "%% end 2", "Postscript.");
  assert.equal(mismatch.message, "The export looks cut off: 2 problems expected, 1 found.");
  assert.equal(mismatch.rows[0].incomplete, true);
});

test("the last occurrence of a key wins and each destination appears once", () => {
  const result = block(row, "First.", "% problem e8h7 draft", "Second.", "%% end 2");
  assert.equal(result.message, "");
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].text, "Second.");
  assert.match(result.rows[0].warnings[0], /last entry/);
  const twoNumbers = block("%% problem unknown 34.2.1 draft", "First.",
    "%% problem unknown 34.2.3 draft", "Second.", "%% end 2");
  assert.equal(twoNumbers.rows.length, 1);
  assert.equal(twoNumbers.rows[0].problem, problems[1]);
  const sameDestination = block(row, "First.", "%% problem pr:first draft", "Second.", "%% end 2");
  assert.equal(sameDestination.rows.length, 1);
  assert.equal(sameDestination.rows[0].text, "Second.");
});

test("wrong and missing sheet headers prevent import", () => {
  assert.deepEqual(parse("%% tutor-export 20261219T120000\n" + row + "\n%% end 1"), {
    rows: [], message: "This export is for another sheet: 20261219T120000.",
  });
  assert.deepEqual(parse(row), {
    rows: [], message: "No tutor export found.  Copy the code block that begins with %% tutor-export.",
  });
});

test("a number can recover an unknown key and warns when it disagrees with a known key", () => {
  const {rows} = block("%% problem unknown 34.2.3 draft", "A start.",
    "%% problem E8H7 34.2.3 solved", "The solution.",
    "%% problem imaginary draft", "Unknown.", "%% end 3");
  assert.equal(rows[0].problem, problems[1]);
  assert.match(rows[0].warnings[0], /Matched by problem number/);
  assert.equal(rows[1].problem, problems[0]);
  assert.equal(rows[1].warnings[0], "Key says 34.2.1, number says 34.2.3: check which problem this is");
  assert.equal(rows[2].problem, undefined);
  assert.match(rows[2].warnings[0], /No problem on this sheet/);
});

test("the typeset text warning distinguishes Unicode math from literal LaTeX", () => {
  const typeset = block(row, "𝐴 ⊆ 𝐵 and 2 × 3 ≥ 4", "%% end 1");
  assert.equal(typeset.rows[0].warnings[0],
    "This looks like copied typeset text, not LaTeX.  Use the copy button on the code block.");
  for (const text of ["A ⊆ B if $x=1$.", "A ⊆ B if \\(x=1\\).", "Ordinary text.", "  "]) {
    assert.deepEqual(block(row, text, "%% end 1").rows[0].warnings, []);
  }
});

test("the size limit is measured in UTF-8 bytes before parsing", () => {
  const complete = [header, row, "Text.", "%% end 1"].join("\n");
  assert.equal(parse(complete.padEnd(256 * 1024, " ")).message, "");
  assert.match(parse(complete.padEnd(256 * 1024 + 1, " ")).message, /exceeds 256 KiB/);
  assert.match(parse("é".repeat(128 * 1024) + "\n" + complete).message, /exceeds 256 KiB/);
});
