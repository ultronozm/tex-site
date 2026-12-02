import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {runInNewContext} from "node:vm";

const moduleDirectory = new URL("../../modules/exercises/", import.meta.url);
const referenceDirectory = new URL("reference/", import.meta.url);
const read = (file, directory) => readFile(new URL(file, directory), "utf8");
const [exercises, sync, feedback, oldExercises, oldSync, oldFeedback, previews] = await Promise.all([
  ...["exercises.js", "sync.js", "feedback.js"].map(file => read(file, moduleDirectory)),
  ...["progress.js", "progress-sync.js", "feedback.js", "reference-preview.js"].map(file => read(file, referenceDirectory)),
]);
const literalKeys = (sources, pattern) => [...new Set(sources.flatMap(
  source => [...source.matchAll(pattern)].map(([, suffix]) => suffix)))].sort();

test("all literal workbook storage key families keep their byte spelling", () => {
  const oldKeys = literalKeys([oldExercises, oldSync, oldFeedback, previews], /"grh-workbook:([^"]+)"/g);
  const suffixes = literalKeys([exercises, sync, feedback], /namespace \+ "([^"]+)"/g);
  assert.deepEqual(suffixes.map(key => "grh-workbook:" + key), oldKeys.map(key => "grh-workbook:" + key));
  for (const source of [exercises, sync, feedback]) assert.doesNotMatch(source, /grh-workbook:/);
  assert.deepEqual(literalKeys([sync], /"(grh-sync-[^"]+)"/g), ["grh-sync-id:", "grh-sync-key"]);
});

test("progress records are mutated only by the stamping writer and the sync merge", () => {
  const between = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end));
  const writer = between(exercises, "  function writeProgress(", "  function readDone(");
  const merge = between(sync, "  function merge(", "  async function put(");
  for (const section of [writer, merge]) {
    assert.match(section, /storage\.removeItem\(key\)/);
    assert.match(section, /storage\.setItem\(key, value\)/);
    assert.match(section, /storage\.setItem\(stamp(?:Key|Prefix \+ key), String\(stamp\)\)/);
  }
  const writes = source => [...source.matchAll(/\b(setItem|removeItem)\(([^,\n)]+)/g)]
    .map(([, , key]) => key);
  assert.deepEqual(writes(exercises.replace(writer, "")), ["key", "positionKey", "positionKey"]);
  assert.match(exercises, /localStorage\.setItem\(key, value\)/);
  assert.deepEqual(writes(sync.replace(merge, "")),
    ["backupKey", "attemptKey", "attemptKey", "syncedKey", "syncedKey", "codeKey", "codeKey", "syncedKey"]);
  assert.deepEqual(writes(feedback),
    ["keyName", "keyName", "keyName", 'settingsPrefix + "provider"', "modelName", "modelName", "key"]);
});

function progressHelpers(values) {
  const sandbox = {
    TextEncoder, CSS: {escape: text => text},
    document: {
      getElementById: () => ({textContent: '{"site":{"id":"grh-workbook"},"modules":{"exercises":{}}}'}),
      querySelector: () => null,
    },
    window: {localStorage: {getItem: key => values.get(key) ?? null}},
  };
  runInNewContext(exercises.replace("  function make(tag, className, text",
    "  globalThis.helpers = {readSolution, statementHash, validSnapshot, validFeedback}; return;\n  function make(tag, className, text"),
  sandbox);
  return sandbox.helpers;
}

test("the first nonempty alias wins and snapshots check the UTF-8 limit", () => {
  const values = new Map([
    ["grh-workbook:solution:TAG", "  "],
    ["grh-workbook:solution:sheet.tex#problem", "Old solution"],
    ["grh-workbook:solution:other", "Later alias"],
  ]);
  const {readSolution, statementHash, validSnapshot, validFeedback} = progressHelpers(values);
  const ids = ["TAG", "sheet.tex#problem", "other"];
  assert.equal(readSolution(ids), "Old solution");
  values.set("grh-workbook:solution:TAG", "Primary solution");
  assert.equal(readSolution(ids), "Primary solution");
  const excerpt = "é".repeat(2048);
  const snapshot = {title: "Title", number: "2", tag: "TAG", statement: excerpt, overflowHash: 0xffffffff};
  assert.ok(validSnapshot(snapshot));
  assert.ok(!validSnapshot({...snapshot, statement: excerpt + "x"}));
  assert.ok(!validSnapshot({...snapshot, overflowHash: -1}));
  assert.notEqual(statementHash(excerpt), statementHash(excerpt + "x"));
  const record = {text: "Correct.", date: "2026-12-01", model: "test", hash: "a".repeat(64)};
  assert.ok(validFeedback(record));
  assert.ok(!validFeedback({...record, hash: "a"}));
});

async function wire(source) {
  const url = "data:text/javascript;base64," + Buffer.from(
    source + "\nexport {normalize, derive, seal, unseal, newer};").toString("base64");
  return import(url);
}

test("wire helpers keep normalization, encryption, groups, tombstones, and tie-breaking", async () => {
  const [old, candidate] = await Promise.all([wire(oldSync), wire(sync)]);
  const code = old.normalize(" ALPHA\n BRAVO CHARLIE  DELTA ECHO FOXTROT ");
  assert.equal(candidate.normalize(" ALPHA\n BRAVO CHARLIE  DELTA ECHO FOXTROT "), code);
  const [a, b] = await Promise.all([old.derive(code), candidate.derive(code)]);
  assert.equal(a.id, b.id);
  const marks = "grh-workbook:done:";
  const groups = {snapshots: "grh-workbook:statement:", feedback: "grh-workbook:feedback:"};
  const entries = new Map([
    [marks + "TAG", [15, "1"]],
    [marks + "old", [51, null]],
    [groups.snapshots + "TAG", [37, "A statement"]],
    [groups.feedback + "TAG", [43, "Feedback"]],
  ]);
  const isProgressKey = key => [...entries.keys()].includes(key);
  for (const [producer, from, consumer, to] of [[old, a, candidate, b], [candidate, b, old, a]]) {
    const ciphertext = await producer.seal(from.key, entries, groups);
    assert.deepEqual(await consumer.unseal(to.key, ciphertext, isProgressKey, groups), entries);
  }
  for (const [entry, previous] of [[[2, null], [2, "1"]], [[2, "1"], [2, null]],
    [[2, "a"], [2, "b"]], [[3, "a"], [2, "b"]], [[2, "a"], undefined]]) {
    assert.equal(candidate.newer(entry, previous), old.newer(entry, previous));
  }
});
