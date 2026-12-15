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
  assert.deepEqual(suffixes, [...oldKeys, "shared:", "imported:v1:"].sort());
  for (const source of [exercises, sync, feedback]) assert.doesNotMatch(source, /grh-workbook:/);
  assert.deepEqual(literalKeys([sync], /"(grh-sync-[^"]+)"/g), ["grh-sync-id:", "grh-sync-key"]);
});

test("progress records are mutated only by the stamping writer and the sync merge", () => {
  const between = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end));
  const writer = between(exercises, "  function writeProgress(", "  function readDone(");
  const merge = between(sync, "  function merge(", "  return {snapshot, merge}");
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
    ["backupKey", "marker", "attemptKey", "attemptKey", "syncedKey", "syncedKey", "codeKey", "codeKey", "syncedKey"]);
  assert.deepEqual(writes(feedback),
    ["keyName", "keyName", "keyName", 'settingsPrefix + "provider"', "modelName", "modelName", "key"]);
});

function progressHelpers(values) {
  const sandbox = {
    TextEncoder, CSS: {escape: text => text},
    document: {
      addEventListener() {},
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

test("site import preserves both stores' edits, deletions and history before sync and accepts old JSON", async () => {
  const values = new Map();
  const storage = {
    get length() { return values.size; },
    key: i => [...values.keys()][i],
    getItem: key => values.get(key) ?? null,
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
  const shared = {date: "2026-12-01", hash: 123};
  const statement = {title: "Old", number: "1", tag: "TAG", statement: "Example"};
  const review = {text: "Good", hash: "a".repeat(64), model: "test", date: "2026-12-01"};
  const families = {
    "done:TAG": "1", "solution:TAG": "Answer", "statement:TAG": JSON.stringify(statement),
    "feedback:TAG": JSON.stringify(review), "shared:TAG": JSON.stringify(shared), "require-solution": "1",
  };
  const history = "sync-backup:replaced";
  const record = site => ({key: site + ":solution:prior", timestamp: 2, replacedAt: 3, value: site});
  function seed(site, key, time, value) {
    if (value !== null) values.set(site + ":" + key, value);
    values.set(site + ":sync-timestamp:" + site + ":" + key, String(time));
  }
  for (const [key, value] of Object.entries(families)) {
    seed("old", key, 20, value);
    seed("new", key, 10, "earlier");
  }
  for (const site of ["old", "new"]) {
    values.set(site + ":" + history, JSON.stringify([record(site)]));
    for (const key of ["reading-mode", "last-visit", "reading-card:/sheet", "ai-settings:key:openai",
      "sync-code", "synced-at", "sync-attempt"]) values.set(site + ":" + key, site);
  }
  seed("old", "solution:older", 20, "old draft");
  seed("new", "solution:older", 30, "new draft");
  seed("old", "done:deleted", 30, null);
  seed("new", "done:deleted", 30, "1");
  seed("old", "solution:cleared", 20, "discarded");
  seed("new", "solution:cleared", 21, null);
  seed("old", "solution:orphan", 7, "lost sheet");
  seed("old", "shared:gone", 8, null);
  seed("other", "done:more", 9, "1");
  const original = new Map(values);
  const api = await wire(sync);
  const config = {site: {id: "new"}, modules: {exercises: {importFrom: ["old", "other"]}}};
  const sandbox = {
    TextEncoder, CSS: {escape: text => text}, api, window: {localStorage: storage},
    document: {
      addEventListener() {},
      getElementById: () => ({textContent: JSON.stringify(config)}),
      querySelector: () => null,
    },
  };
  // Stop before constructing the UI, after running the real startup import.
  const load = () => runInNewContext(exercises.replaceAll('import("./sync.js")', "api")
    .replace("  function make(tag, className, text", "  globalThis.restore = importFile; return;\n$&"), sandbox);
  await load();
  for (const [key, value] of original) {
    if (!key.startsWith("new:") || value === "new") assert.equal(values.get(key), value, key);
  }
  const replaced = () => JSON.parse(values.get("new:" + history));
  for (const [key, value] of Object.entries(families)) {
    assert.equal(values.get("new:" + key), value);
    assert.equal(values.get("new:sync-timestamp:new:" + key), "20");
    assert.ok(replaced().some(row => row.key === "new:" + key && row.value === "earlier" && row.timestamp === 10));
  }
  assert.equal(values.get("new:solution:older"), "new draft");
  assert.equal(values.get("new:solution:orphan"), "lost sheet");
  assert.equal(values.get("new:sync-timestamp:new:shared:gone"), "8");
  assert.equal(values.get("new:done:more"), "1");
  assert.ok(!values.has("new:done:deleted") && !values.has("new:solution:cleared"));
  assert.ok(replaced().every(row => row.key.startsWith("new:")));
  for (const value of ["old", "new", "old draft", "discarded", "1"]) {
    assert.ok(replaced().some(row => row.value === value));
  }
  assert.equal(values.get("new:imported:v1:old"), "1");
  values.delete("new:solution:orphan");
  const first = new Map(values);
  await load();
  assert.deepEqual(values, first);

  const status = {};
  async function restore(data) {
    await sandbox.restore({text: () => JSON.stringify(data)}, status, [], new Set());
    return status.textContent;
  }
  const backup = {version: 1, done: ["JSON"], solutions: {JSON: "Imported"},
    snapshots: {JSON: statement}, feedback: {JSON: review}, shared: {JSON: shared},
    replacedEntries: [{...record("old"), key: "old:solution:JSON"}, record("foreign")]};
  assert.equal(await restore({...backup, siteId: "foreign"}), "Could not read this progress file.");
  assert.ok(!values.has("new:done:JSON"));
  for (const siteId of ["old", "new", undefined]) {
    assert.equal(await restore({...backup, siteId}), "Progress imported.");
  }
  assert.equal(values.get("new:done:JSON"), "1");
  assert.equal(values.get("new:solution:JSON"), "Imported");
  for (const [kind, expected] of [["statement", statement], ["feedback", review], ["shared", shared]]) {
    assert.deepEqual(JSON.parse(values.get("new:" + kind + ":JSON")), expected);
  }
  assert.equal(replaced().filter(row => row.key === "new:solution:JSON").length, 1);
  assert.ok(!replaced().some(row => row.value === "foreign"));
});
