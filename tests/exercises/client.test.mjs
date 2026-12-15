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
  assert.deepEqual(writes(exercises.replace(writer, "")), ["sourceKey", "sourceKey", "key", "positionKey", "positionKey"]);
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
    "  globalThis.helpers = {readSolution, statementHash, validSnapshot, validFeedback, sameStatement}; return;\n  function make(tag, className, text"),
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

test("statements saved with the sheet's own area codes are unchanged", () => {
  const {sameStatement} = progressHelpers(new Map());
  const current = "By Problem 7.2.1 and (TEN 3.1.2), \\(x \\tag{7.1.1}\\) holds for 2.5 (7.1.)";
  assert.ok(sameStatement(current, current));
  assert.ok(sameStatement(current,
    "By Problem ERH 7.2.1 and (TEN 3.1.2), \\(x \\tag{ERH 7.1.1}\\) holds for 2.5 (7.1.)"));
  assert.ok(!sameStatement(current, current.replace("7.2.1", "7.2.2")));
  assert.ok(!sameStatement(current, current.replace("TEN 3.1.2", "3.1.2")));
  assert.ok(!sameStatement(current, "ERH " + current.replace("By ", "By  ")));
  assert.ok(!sameStatement("Problem 7.2.1 a+b", "Problem ERH 7.2.1 aab"));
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

async function importBrowser(initial = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    get length() { return values.size; },
    key: i => [...values.keys()][i],
    getItem: key => values.get(key) ?? null,
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
  const api = await wire(sync);
  const config = {site: {id: "new"}, modules: {exercises: {importFrom: ["old", "other"]}}};
  const sandbox = {
    TextEncoder, CSS: {escape: text => text}, api, window: {localStorage: storage},
    document: {
      body: {prepend(node) { sandbox.alert = node.textContent; }},
      createElement: () => ({setAttribute() {}}),
      addEventListener() {},
      getElementById: () => ({textContent: JSON.stringify(config)}),
      querySelector: () => null,
    },
  };
  // Stop before constructing the UI, after running the real startup import.
  const load = () => runInNewContext(exercises.replaceAll('import("./sync.js")', "api")
    .replace("  function make(tag, className, text", "  globalThis.restore = importFile; return;\n$&"), sandbox);
  return {values, storage, config, sandbox, load};
}

const marker = "new:imported:v1:old";

test("the marker tracks edits, deletions and history, even below an unchanged maximum timestamp", async () => {
  const {values, sandbox, load} = await importBrowser({
    [marker]: "1", "old:solution:a": "Draft", "old:sync-timestamp:old:solution:a": "2",
    "old:done:b": "1", "old:sync-timestamp:old:done:b": "100",
  });
  let locks = 0;
  sandbox.navigator = {locks: {request(name, run) {
    assert.equal(name, "new:sync-code");
    locks++;
    return run();
  }}};
  await load();
  const first = values.get(marker);
  assert.ok(JSON.parse(first).fingerprint);
  values.set("old:ai-settings:key:test", "secret");
  await load();
  assert.equal(locks, 1);
  assert.equal(values.get(marker), first);
  values.set("old:solution:a", "Final");
  values.set("old:sync-timestamp:old:solution:a", "3");
  await load();
  assert.equal(values.get("new:solution:a"), "Final");
  assert.notEqual(values.get(marker), first);
  values.delete("old:solution:a");
  values.set("old:sync-timestamp:old:solution:a", "4");
  await load();
  assert.ok(!values.has("new:solution:a"));
  assert.equal(values.get("new:sync-timestamp:new:solution:a"), "4");
  values.set("old:sync-backup:replaced", JSON.stringify([
    {key: "old:solution:a", timestamp: 1, replacedAt: 2, value: "First"},
  ]));
  await load();
  assert.deepEqual(JSON.parse(values.get("new:sync-backup:replaced")).map(row => row.value),
    ["Final", "Draft", "First"]);
  const all = new Map(values);
  await load();
  assert.deepEqual(values, all);
  assert.equal(locks, 4);
});

test("unstamped drafts reimport on a value change, and credentials never enter history", async () => {
  const {values, load} = await importBrowser({
    "old:solution:a": "Draft", "old:ai-settings:key:test": "secret", "old:sync-code": "secret",
    "old:sync-timestamp:old:ai-settings:key:test": "1",
    "old:sync-backup:replaced": JSON.stringify([
      {key: "old:ai-settings:key:test", timestamp: 1, replacedAt: 2, value: "secret"},
    ]),
  });
  await load();
  values.set("old:solution:a", "Final");
  await load();
  assert.equal(values.get("new:solution:a"), "Final");
  assert.equal(values.get("new:sync-timestamp:new:solution:a"), "0");
  assert.deepEqual(JSON.parse(values.get("new:sync-backup:replaced")).map(row => row.value), ["Draft"]);
  const receiving = [...values].filter(([key]) => key.startsWith("new:"));
  assert.doesNotMatch(JSON.stringify(receiving), /secret|ai-settings|sync-code/);
});

test("bad stamps, JSON and history are counted per record and can be repaired later", async () => {
  for (const history of ["{", "{}", "null", JSON.stringify([null, {
    key: "old:solution:kept", timestamp: 1, replacedAt: 2, value: "Prior",
  }])]) {
    const initial = {
      "old:sync-backup:replaced": history, "old:solution:good": "Good",
      "old:done:x": "false", "old:solution:y": "  ",
      "old:feedback:x": "{", "old:statement:y": "null", "old:shared:z": "{}",
      "new:feedback:x": "Local", "old:sync-timestamp:old:done:kept": "-1", "new:done:kept": "1",
    };
    for (const stamp of ["NaN", "1.5", "9007199254740992", ""]) {
      initial["old:solution:" + stamp] = "Bad stamp";
      initial["old:sync-timestamp:old:solution:" + stamp] = stamp;
    }
    const {values, load, sandbox} = await importBrowser(initial);
    await load();
    assert.equal(sandbox.alert, undefined);
    assert.equal(JSON.parse(values.get(marker)).skipped, 11);
    assert.equal(values.get("new:solution:good"), "Good");
    assert.equal(values.get("new:sync-timestamp:new:solution:good"), "0");
    assert.equal(values.get("new:feedback:x"), "Local");
    assert.ok(!values.has("new:done:x") && !values.has("new:solution:y"));
    assert.ok(!values.has("new:statement:y") && !values.has("new:shared:z"));
    assert.ok(![...values].some(([key, value]) => key.startsWith("new:") && value === "Bad stamp"));
    for (const [key, value] of Object.entries(initial)) assert.equal(values.get(key), value);
    if (history.startsWith("[")) assert.equal(JSON.parse(values.get("new:sync-backup:replaced"))[0].value, "Prior");
    values.set("old:sync-timestamp:old:solution:NaN", "12");
    await load();
    assert.equal(JSON.parse(values.get(marker)).skipped, 10);
    assert.equal(values.get("new:solution:NaN"), "Bad stamp");
  }
});

test("denied storage skips startup silently", async () => {
  for (const getter of [true, false]) {
    const {storage, sandbox, load} = await importBrowser();
    const deny = () => { throw new DOMException("Denied", "SecurityError"); };
    if (getter) Object.defineProperty(sandbox.window, "localStorage", {get: deny});
    else storage.getItem = deny;
    await load();
    assert.equal(sandbox.alert, undefined);
    assert.equal(sandbox.restore, undefined);
  }
});

test("quota failure between a value and its stamp retries with a single history copy", async () => {
  const {storage, values, config, sandbox, load} = await importBrowser({
    "old:solution:a": "New", "old:sync-timestamp:old:solution:a": "20",
    "new:solution:a": "Draft", "new:sync-timestamp:new:solution:a": "10",
    "old:solution:b": "Second",
  });
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === "new:sync-timestamp:new:solution:a") throw new DOMException("Full", "QuotaExceededError");
    write(key, value);
  };
  await load();
  assert.match(sandbox.alert, /import incomplete.*storage is full/);
  assert.doesNotMatch(sandbox.alert, /Sync is paused/);
  assert.ok(!values.has(marker));
  assert.equal(values.get("old:solution:a"), "New");
  assert.equal(values.get("new:solution:a"), "New");
  assert.ok(!values.has("new:solution:b"));
  config.modules.exercises.sync = {endpoint: "https://example.test"};
  values.set("new:sync-code", "connected");
  await load();
  assert.match(sandbox.alert, /Sync is paused/);
  storage.setItem = write;
  await load();
  assert.equal(values.get("new:sync-timestamp:new:solution:a"), "20");
  assert.equal(values.get("new:solution:b"), "Second");
  assert.deepEqual(JSON.parse(values.get("new:sync-backup:replaced")).map(row => row.value), ["Draft"]);
  assert.ok(values.has(marker));
});

test("site import preserves both stores' edits, deletions and history before sync and accepts old JSON", async () => {
  const {values, sandbox, load} = await importBrowser();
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
      "ai-settings:provider", "ai-settings:model:openai", "reference-page:test",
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
  assert.equal(JSON.parse(values.get(marker)).skipped, 0);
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
