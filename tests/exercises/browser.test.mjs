import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {extname, join} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import {chrome, until} from "../../modules/exercises/worker-template/tests/chrome.mjs";
import {backupKey, ids, instrument, keyFor, names, namespace, origin, root, site, stamp} from "./browser-fixture.mjs";

const progressPanel = ".progress-panel";
const indexCount = "a[data-sheet-progress] + .progress-count";
const headerCount = "h1 .progress-count";
const syncPanel = ".progress-sync:not([hidden])";
const syncStatus = "[data-sync-status]";
const problem = i => `[id="pr:${names[i]}"]`;
const mark = i => problem(i) + " .progress-toggle";
const edit = i => problem(i) + " .problem-solution > button.solution-written";
const textarea = i => problem(i) + " .solution-editor textarea";
const solution = (i, alias = 0) => keyFor("solution", ids[i][alias]);
const done = (i, alias = 0) => keyFor("done", ids[i][alias]);
const statement = (i, alias = 0) => keyFor("statement", ids[i][alias]);
const feedbackKey = (i, alias = 0) => keyFor("feedback", ids[i][alias]);
const codeKey = namespace + "sync-code";
const syncedKey = namespace + "synced-at";
const attemptKey = namespace + "sync-attempt";
const lastVisitKey = namespace + "last-visit";
const requireKey = namespace + "require-solution";
const modeKey = namespace + "reading-mode";
const sheetPath = new URL("sheet.html", root).pathname;
const cardKey = keyFor("reading-card", sheetPath);
const positionKey = keyFor("reading-position", sheetPath);
const isProgressKey = key => key === requireKey || key === backupKey ||
  ["done:", "solution:", "statement:", "feedback:", "shared:", "sync-timestamp:"].some(family => key.startsWith(namespace + family));
const snapshot = {title: "Test workbook", number: "1", tag: ids[0][0], statement: "An earlier statement."};
const overflow = {...snapshot, number: "2", tag: ids[1][0], statement: "é".repeat(2048), overflowHash: 1798862790};
const feedback = {text: "An older review.", hash: "0".repeat(64), model: "test-model", date: "2026-11-27T00:00:00.000Z"};
const replaced = [{key: solution(0), timestamp: 3, replacedAt: 20, value: "An earlier solution."}];
const seeded = {
  [done(0)]: "1", [done(1, 1)]: "1", [done(2)]: "1", [done(2, 1)]: "1",
  [solution(0)]: "Primary solution.", [solution(1, 1)]: "Solution under the old label.",
  [solution(2)]: "Preferred solution.", [solution(2, 1)]: "Conflicting solution.",
  [keyFor("solution", "orphan")]: "Orphan solution.",
  [statement(0)]: JSON.stringify(snapshot), [statement(1, 1)]: JSON.stringify(overflow),
  [feedbackKey(0)]: JSON.stringify(feedback), [requireKey]: "1",
  [lastVisitKey]: JSON.stringify({path: sheetPath, id: "pr:two", label: "Problem 2"}),
  [modeKey]: "cards", [cardKey]: "pr:two",
  [syncedKey]: "1795600000000",
  [attemptKey]: JSON.stringify({time: 1795600000000, failure: "previous failure"}),
  [stamp(solution(1, 1))]: "15", [stamp(done(3))]: "16",
  [backupKey]: JSON.stringify(replaced),
  [namespace + "ai-settings:provider"]: "openai",
  [namespace + "ai-settings:model:openai"]: "saved-model",
};

async function openBrowser(t, web) {
  const browser = await chrome(t, web.route);
  await browser.init(instrument);
  return browser;
}

async function seed(browser, values) {
  await browser.go(root + "blank.html", "body");
  await browser.evaluate(`{
    localStorage.clear();
    sessionStorage.clear();
    for (const [key, value] of Object.entries(${JSON.stringify(values)})) localStorage.setItem(key, value);
    sessionStorage.setItem(${JSON.stringify(positionKey)},
      JSON.stringify({id: "seed", key: "pr:two", top: 0, open: []}));
  }`);
}

const capture = browser => browser.evaluate("Object.fromEntries(Object.entries(localStorage))");
const calls = browser => browser.evaluate("storageCalls");
const writeCalls = async browser => (await calls(browser)).filter(([method, key]) =>
  method !== "getItem" && key.startsWith(namespace));
const syncNow = async browser => {
  await browser.click("[data-sync-now]");
  await until(() => browser.evaluate(`document.querySelector('[data-sync-now]').disabled === false`),
    "Sync did not settle");
  assert.match(await browser.text(syncStatus), /^Synced/);
};

async function sheetState(browser) {
  const reading = await browser.text(".reading-counter");
  const count = await browser.text("h1 .progress-count");
  const pressed = await browser.evaluate("[...document.querySelectorAll('.progress-toggle')].map(button => button.getAttribute('aria-pressed'))");
  const notes = [];
  for (let i = 0; i < 3; i++) {
    await browser.click(edit(i));
    notes.push(await browser.evaluate(`[
      document.querySelector(${JSON.stringify(textarea(i))}).value,
      [...document.querySelector(${JSON.stringify(problem(i))}).querySelectorAll(".solution-statement-change:not([hidden])")]
        .map(node => node.querySelector("span").textContent)
    ]`));
  }
  await browser.click(problem(0) + ' button[aria-controls^="feedback-menu-"]');
  await browser.button("Show feedback");
  return {reading, count, pressed, notes,
    stale: await browser.text(".feedback-result:not([hidden]) .feedback-meta"),
    hint: await browser.text(".problem-hint summary")};
}

async function indexState(browser) {
  await until(() => browser.evaluate("!document.querySelector('.feedback-settings').hidden"), "Feedback settings did not load");
  await browser.evaluate("document.querySelector('.progress-orphans').open = true");
  await until(() => browser.text(".progress-orphan h3"), "Orphan solution did not render");
  return browser.evaluate(`({
    count: document.querySelector("a[data-sheet-progress] + .progress-count").textContent,
    required: document.querySelector("[data-require-solution]").checked,
    continuation: document.querySelector(".reading-continue a").textContent,
    orphan: document.querySelector(".progress-orphan").textContent,
    model: document.querySelector("[data-feedback-model]").value,
  })`);
}

async function checkCount(browser, selector, text, name, glyph) {
  const states = await browser.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(count => [
    count.textContent, count.getAttribute("aria-label"),
    [...count.classList].filter(name => name !== "progress-count"),
  ])`);
  assert.ok(states.length, `Missing ${selector}`);
  for (const state of states) assert.deepEqual(state, [text, name, glyph ? [glyph] : []]);
  assert.equal(await browser.accessibleName(selector), name);
}

const exactLink = {text: "exact_lemma", href: "https://example.test/lean#L1"};
const closeLink = {
  text: "close_lemma", href: "https://example.test/lean#L2",
  mark: "≈", markHref: "#source-remark", markLabel: "How the Lean statement differs",
};

test("a single statement link is an anchor with an optional separate mark", {timeout: 30000}, async t => {
  const browser = await openBrowser(t, site({itemLinks: {
    lemma: {label: "Lean", links: [exactLink]},
    "pr:one": {label: "Lean", links: [closeLink]},
  }}));
  const exact = "#lemma a.item-links-label";
  const close = problem(0) + " a.item-links-label";
  const difference = problem(0) + " a.item-link-mark";
  await browser.go(root + "sheet.html", exact);
  for (const [selector, link] of [[exact, exactLink], [close, closeLink]]) {
    const name = `Lean: ${link.text}`;
    assert.deepEqual(await browser.evaluate(`(() => {
      const {textContent, title, href, target, rel} = document.querySelector(${JSON.stringify(selector)});
      return [textContent, title, href, target, rel];
    })()`), ["Lean", name, link.href, "_blank", "noopener"]);
    assert.equal(await browser.accessibleName(selector), name);
  }
  assert.equal(await browser.text(difference), "≈");
  assert.equal(await browser.accessibleName(difference), closeLink.markLabel);
  assert.equal(await browser.evaluate('document.querySelector(".item-links-button, .item-links-popover")'), null);
  await browser.evaluate(`document.querySelector(${JSON.stringify(close)}).focus()`);
  await browser.press("Tab");
  assert.equal(await browser.evaluate('document.activeElement.matches(".item-link-mark")'), true);
  await browser.press("Enter");
  await until(() => browser.evaluate('location.hash === "#source-remark"'), "Mark did not navigate");
  assert.deepEqual(browser.errors, []);
});

test("several links open a popover of declaration and mark links", {timeout: 30000}, async t => {
  const web = site({itemLinks: {
    "pr:one": {label: "Lean", links: [exactLink]},
    "pr:one-alias": {label: "Lean", links: [{...closeLink, note: "Old note text."}]},
  }});
  const browser = await openBrowser(t, web);
  const control = problem(0) + " .item-links-button";
  const popover = problem(0) + " .item-links-popover";
  const button = `document.querySelector(${JSON.stringify(control)})`;
  const dialog = `document.querySelector(${JSON.stringify(popover)})`;
  const state = () => browser.evaluate(`[${dialog}.hidden, ${button}.getAttribute("aria-expanded")]`);
  await browser.go(root + "sheet.html", control);
  assert.equal(await browser.text(control), "Lean");
  assert.deepEqual(await state(), [true, "false"]);
  assert.equal(await browser.evaluate(`${button}.getAttribute("aria-controls")`),
    await browser.evaluate(`${dialog}.id`));

  await browser.evaluate(`${button}.focus()`);
  await until(() => browser.evaluate(`getComputedStyle(${button}).opacity === "1"`), "Focused tool did not appear");
  await browser.clickTrusted(control);
  assert.deepEqual(await state(), [false, "true"]);
  assert.equal(await browser.accessibleName(popover), "Lean declarations for Problem 1");
  assert.deepEqual(await browser.evaluate(`[...${dialog}.children].map(row => [row.textContent, row.firstChild.href])`), [
    [exactLink.text, exactLink.href],
    [closeLink.text + " ≈", closeLink.href],
  ]);
  assert.equal(await browser.accessibleName(popover + " .item-link-mark"), closeLink.markLabel);
  assert.equal(await browser.evaluate(`document.activeElement === ${dialog}.querySelector("a")`), true);

  await browser.press("Escape");
  assert.deepEqual(await state(), [true, "false"]);
  assert.equal(await browser.evaluate(`document.activeElement === ${button}`), true);
  await browser.clickTrusted(control);
  await browser.clickTrusted("h1.title");
  assert.deepEqual(await state(), [true, "false"]);

  await browser.clickTrusted(control);
  await browser.clickTrusted(popover + " .item-link-mark");
  await until(() => browser.evaluate('location.hash === "#source-remark"'), "Popover mark did not navigate");
  assert.deepEqual(await state(), [true, "false"]);
  assert.deepEqual(browser.errors, []);
});

test("afterDone follows progress in the sheet and in reading cards", {timeout: 30000}, async t => {
  const data = {label: "Lean", links: [closeLink], afterDone: true};
  const web = site({sync: false, feedback: false, itemLinks: {"pr:one": data, "pr:two": data, lemma: data}});
  const browser = await openBrowser(t, web);
  const linkVisible = i => {
    const selector = `${problem(i)} .item-link-control:not([hidden]) a.item-links-label`;
    return browser.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  };
  await browser.go(root + "sheet.html", mark(0));
  assert.equal(await linkVisible(0), false);
  assert.equal(await browser.evaluate('document.querySelector("#lemma .item-link-control")'), null);
  await browser.clickTrusted(problem(0) + " .item-focus");
  assert.equal(await browser.evaluate("document.body.hasAttribute('data-reading-cards')"), true);
  assert.equal(await linkVisible(0), false);

  await browser.clickTrusted(mark(0));
  assert.equal(await linkVisible(0), true);
  await browser.button("Write solution");
  await browser.fill(textarea(0), "A solution.");
  const saved = JSON.parse(await browser.stored(statement(0)));
  assert.match(saved.statement, /^The statement of problem 1\./);
  assert.doesNotMatch(saved.statement, /Lean|≈|close_lemma/);
  await browser.clickTrusted(mark(0));
  assert.equal(await linkVisible(0), false);

  const other = await browser.newTab();
  await other.go(root + "blank.html", "body");
  await other.evaluate(`localStorage.setItem(${JSON.stringify(done(1, 1))}, "1")`);
  await until(() => linkVisible(1), "Completion on the old ID did not reveal the link");
  await other.evaluate(`localStorage.removeItem(${JSON.stringify(done(1, 1))})`);
  await until(async () => !(await linkVisible(1)), "Removing completion did not hide the link");
  assert.deepEqual(browser.errors, []);
});

test("passive sheet and index visits preserve workbook storage and visible progress", {timeout: 30000}, async t => {
  const web = site({version: "old"});
  const browser = await openBrowser(t, web);
  await browser.init(`if (location.pathname === ${JSON.stringify(sheetPath)}) {
    history.replaceState({readingCard: {id: "seed", key: "pr:one", top: 0, open: []}}, "");
  }`);
  const initial = {...seeded};
  delete initial[codeKey];
  await seed(browser, initial);
  await browser.go(root + "index.html", syncPanel);
  await browser.click("[data-sync-create]");
  const code = await until(async () => (await browser.text(syncStatus)).startsWith("Synced") &&
    await browser.stored(codeKey), "The old client did not establish the matching Worker record");
  assert.equal(web.writes.length, 1);

  const progress = storage => Object.fromEntries(Object.entries(storage).filter(([key]) => isProgressKey(key)));
  const syncWrites = [["setItem", attemptKey], ["setItem", syncedKey], ["setItem", attemptKey]];
  async function checkPassiveWrites(expected) {
    await until(async () => (await writeCalls(browser)).some(([, key]) => key === syncedKey),
      "Sync did not run on load");
    const writes = await writeCalls(browser);
    assert.deepEqual(writes.filter(([, key]) => isProgressKey(key)), []);
    assert.deepEqual(progress(await capture(browser)), progress(seeded));
    assert.deepEqual(writes.sort(), [...expected].sort());
  }
  const reads = async () => new Set((await calls(browser)).filter(([op]) => op === "getItem").map(([, key]) => key));
  const results = {};
  for (const version of ["old", "new"]) {
    web.use(version);
    await seed(browser, {...seeded, [codeKey]: code});
    await browser.go(root + "sheet.html", ".feedback-menu");
    await checkPassiveWrites([
      ["removeItem", positionKey], ["setItem", cardKey],
      ["setItem", lastVisitKey], ["setItem", lastVisitKey], ["setItem", lastVisitKey], ...syncWrites,
    ]);
    assert.equal(await browser.evaluate(`sessionStorage.getItem(${JSON.stringify(positionKey)})`), null);
    const sheet = await sheetState(browser);
    const sheetReads = await reads();

    await browser.go(root + "index.html", syncPanel);
    await checkPassiveWrites(syncWrites);
    assert.equal(await browser.evaluate(`JSON.parse(sessionStorage.getItem(${JSON.stringify(positionKey)})).key`), "pr:two");
    assert.match(await browser.text(syncStatus), /^Synced/);
    const index = await indexState(browser);
    results[version] = {sheet, index, sheetReads, indexReads: await reads()};
  }

  assert.equal(web.writes.length, 1, "Identical snapshots need no further PUTs");
  assert.ok(web.requests.some(([path]) => path.endsWith("tex-site/exercises/feedback.js")));
  assert.ok(web.requests.some(([path]) => path.endsWith("tex-site/exercises/sync.js")));
  const {sheet, index, sheetReads, indexReads} = results.new;
  assert.deepEqual(sheet, results.old.sheet);
  assert.deepEqual(index, results.old.index);
  for (const key of sheetReads) assert.ok(results.old.sheetReads.has(key), key);
  for (const key of indexReads) assert.ok(results.old.indexReads.has(key), key);
  assert.match(sheet.reading, /^2 \/ /);
  assert.deepEqual(sheet.pressed, ["true", "true", "true", "false"]);
  assert.deepEqual(sheet.notes.map(([text]) => text), ["Primary solution.", "Solution under the old label.", "Preferred solution."]);
  assert.match(sheet.stale, /Written for an earlier version/);
  assert.equal(index.count, "3/4");
  assert.equal(index.continuation, "Chapter 1, Problem 2");
  await browser.click("[data-export-solutions]");
  const {contents} = await browser.evaluate("downloads.at(-1)");
  assert.match(contents, /Chapter 1, Problem 1/);
  assert.doesNotMatch(contents, /its sheet|the lemma/);
  const getCount = () => web.requests.filter(([path, method]) => path.startsWith("/v1/") && method === "GET").length;
  const previousGets = getCount();
  await browser.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  await until(() => getCount() > previousGets, "Sync did not run when the index became visible");
  assert.deepEqual(browser.errors, []);
});

async function exported(browser) {
  await browser.click("[data-export]");
  const {name, contents} = await browser.evaluate("downloads.at(-1)");
  assert.equal(name, "grh-workbook-progress.json");
  const backup = JSON.parse(contents);
  backup.done.sort();
  return backup;
}

async function importBackup(browser, backup) {
  await browser.evaluate(`importBackup(${JSON.stringify(backup)})`);
  await until(async () => await browser.text(".progress-panel > [role=status]") === "Progress imported.",
    "Backup import did not complete");
}

test("a built chapter split preserves saved progress through aliases, sync, and backups",
  {timeout: 90000}, async t => {
    const cwd = await mkdtemp(join(tmpdir(), "tex-site-aliases-"));
    t.after(() => rm(cwd, {recursive: true, force: true}));
    const exec = promisify(execFile);
    const run = (command, ...args) => exec(command, args, {cwd, timeout: 40000});
    const cli = fileURLToPath(new URL("../../bin/tex-site", import.meta.url));
    const build = () => run(cli, "build", "--previous", "", "--strict");
    const write = (name, body) => writeFile(join(cwd, name), body);
    const label = "pr:one";
    const oldId = "old.tex#" + label;
    const newId = "moved.tex#" + label;
    const finalId = "final.tex#" + label;
    const oldTag = "2222", newTag = "2223", earlierTag = "2224", finalTag = "2225";
    const tex = label => String.raw`\documentclass{article}
\newtheorem{problem}{Problem}
\title{Exercises}
\begin{document}
\maketitle
\begin{problem}\label{${label}} Show that squares are nonnegative. \end{problem}
\end{document}
`;
    const index = (stem, id) => `#+TITLE: Exercises
- [[file:${stem}.html][Exercise sheet]]

#+begin_export html
<svg><g data-flowchart-progress='[["${id}"]]'><title>Chapter progress</title></g></svg>
#+end_export
`;
    const config = {site: {id: namespace.slice(0, -1)}, modules: {
      "stable-tags": {},
      exercises: {documents: ["*"], sync: {endpoint: origin}, feedback: {providers: ["openai"]}},
    }};
    await run("git", "init", "-q");
    await write("old.tex", tex(label));
    await write("index.org", index("old", oldId));
    await write("config.json", JSON.stringify(config));
    const retiredEarlier = `${earlierTag}\tearlier\t${label}\tretired\n`;
    await write("tags.tsv", `${oldTag}\told\t${label}\n` + retiredEarlier);
    await run("git", "add", "old.tex", "index.org", "config.json", "tags.tsv");
    await build();

    const worker = site();
    const built = {async route(request) {
      const {pathname} = new URL(request.url);
      if (!request.url.startsWith(root) || request.url === root + "blank.html") return worker.route(request);
      try {
        const path = pathname.slice(new URL(root).pathname.length);
        const type = {".html": "text/html", ".js": "text/javascript", ".css": "text/css",
          ".json": "application/json"}[extname(path)] ?? "text/plain";
        return new Response(await readFile(join(cwd, path)), {headers: {
          "Content-Type": type + "; charset=utf-8", "Cache-Control": "no-store",
        }});
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return new Response(null, {status: 404});
      }
    }};
    const reader = await openBrowser(t, built);
    const progressIds = browser => browser.evaluate("JSON.parse(document.querySelector('[data-progress-ids]').dataset.progressIds)");
    await reader.go(root + "old.html", mark(0));
    assert.deepEqual(await progressIds(reader), [oldTag, oldId]);
    const body = "A solution saved on the original sheet.";
    await seed(reader, {
      [keyFor("done", oldTag)]: "1",
      [keyFor("solution", oldTag)]: body,
      [keyFor("feedback", oldTag)]: JSON.stringify(feedback),
    });
    await reader.go(root + "index.html", syncPanel);
    await reader.click("[data-sync-create]");
    const code = await until(async () => (await reader.text(syncStatus)).startsWith("Synced") &&
      await reader.stored(codeKey), "Old progress did not sync");

    await write("old.tex", tex("pr:stays"));
    await write("moved.tex", tex(label));
    await write("index.org", index("moved", oldTag));
    const retiredOld = `${oldTag}\told\t${label}\tretired -> ${newTag}\n`;
    await write("tags.tsv", retiredOld + retiredEarlier + `${newTag}\tmoved\t${label}\n`);
    config.modules.exercises.aliases = "moves.tsv";
    config.modules.exercises.shared = shared;
    await write("config.json", JSON.stringify(config));
    const firstSplit = `# A chapter split\n${newId}\t${oldTag}\t${oldId}`;
    await write("moves.tsv", firstSplit + "\n");
    await run("git", "add", "moved.tex", "moves.tsv");
    await build();
    assert.match((await build()).stdout, /TeX files to build: \(none\)/);
    const expected = [newTag, newId, oldTag, oldId];

    await reader.go(root + "moved.html", ".feedback-menu");
    await until(async () => (await writeCalls(reader)).some(([, key]) => key === syncedKey), "Passive sync did not finish");
    assert.deepEqual(await progressIds(reader), expected);
    await reader.click(sharedToggle(0));
    const widget = new URL(await until(() => frameSrc(reader, 0), "No discussion on the built sheet"));
    assert.equal(widget.searchParams.get("term"), `grh-workbook/tag/${oldTag}`);
    assert.equal(await reader.evaluate(`document.querySelector(${JSON.stringify(mark(0))}).getAttribute("aria-pressed")`), "true");
    await reader.click(edit(0));
    const editorValue = browser => browser.evaluate(`document.querySelector(${JSON.stringify(textarea(0))}).value`);
    assert.equal(await editorValue(reader), body);
    const feedbackButton = problem(0) + ' button[aria-controls^="feedback-menu-"]';
    await reader.click(feedbackButton);
    await reader.button("Show feedback");
    assert.equal(await reader.text(".feedback-result .solution-preview"), feedback.text);
    await reader.click(feedbackButton);
    await reader.evaluate(`Object.defineProperty(navigator.clipboard, "write", {value: async items => {
      window.copiedPrompt = await (await items[0].getType("text/plain")).text();
    }})`);
    await reader.button("Copy feedback prompt");
    const prompt = await until(() => reader.evaluate("window.copiedPrompt"), "Moved exercise prompt was not copied");
    assert.ok(prompt.includes(`% End problem: ${newTag}`));
    assert.deepEqual((await writeCalls(reader)).filter(([, key]) => isProgressKey(key)), []);

    await reader.go(root + "index.html", syncPanel);
    await until(async () => (await writeCalls(reader)).some(([, key]) => key === syncedKey), "Index sync did not finish");
    assert.deepEqual(await reader.evaluate(`[
      JSON.parse(document.querySelector("a[data-sheet-progress]").dataset.sheetProgress),
      JSON.parse(document.querySelector("a[data-sheet-problems]").dataset.sheetProblems)[0][0],
      JSON.parse(document.querySelector("[data-flowchart-progress]").dataset.flowchartProgress),
    ]`), [[expected], label, [expected]]);
    assert.equal(await reader.text("a[data-sheet-progress] + .progress-count"), "1/1");
    assert.equal(await reader.text("[data-flowchart-progress] title"), "Chapter progress (1 of 1 done)");
    const backup = await exported(reader);
    assert.deepEqual(backup.done, [oldTag]);
    assert.deepEqual(backup.solutions, {[oldTag]: body});
    assert.deepEqual(backup.feedback, {[oldTag]: feedback});
    assert.deepEqual((await writeCalls(reader)).filter(([, key]) => isProgressKey(key)), []);
    assert.equal(worker.writes.length, 1);

    await reader.go(root + "moved.html", mark(0));
    await reader.click(mark(0));
    for (const id of expected) assert.equal(await reader.stored(keyFor("done", id)), null);
    await reader.click(mark(0));
    assert.equal(await reader.stored(keyFor("done", newTag)), "1");
    await reader.click(edit(0));
    const edited = "Edited on the moved sheet.";
    await reader.fill(textarea(0), edited);
    assert.equal(await reader.stored(keyFor("solution", newTag)), edited);
    assert.equal(await reader.stored(keyFor("solution", oldTag)), null);
    await reader.go(root + "index.html", syncPanel);
    await syncNow(reader);

    const second = await openBrowser(t, built);
    await second.go(root + "index.html", syncPanel);
    await importBackup(second, backup);
    assert.equal(await second.stored(keyFor("solution", newTag)), body);
    assert.deepEqual(JSON.parse(await second.stored(keyFor("feedback", newTag))), feedback);
    await seed(second, {});
    await second.go(root + "index.html", syncPanel);
    await second.fill("#workbook-sync-code", code);
    await second.click('[name="submitCode"]');
    await until(() => second.stored(codeKey), "The second profile could not sync");
    assert.equal(await second.stored(keyFor("done", oldTag)), null);
    assert.equal(await second.stored(keyFor("done", newTag)), "1");
    assert.equal(await second.stored(keyFor("solution", oldTag)), null);
    assert.equal(await second.stored(keyFor("solution", newTag)), edited);
    assert.deepEqual(JSON.parse(await second.stored(keyFor("feedback", oldTag))), feedback);

    // A TSV-only edit updates the sheet, listing, and flowchart.
    await write("moves.tsv", firstSplit + `\t${earlierTag}\n`);
    assert.match((await build()).stdout, /TeX files to build: .*moved\.tex/);
    const expanded = [...expected, earlierTag];
    await second.go(root + "index.html", syncPanel);
    assert.deepEqual(await second.evaluate(`[
      JSON.parse(document.querySelector("a[data-sheet-progress]").dataset.sheetProgress),
      JSON.parse(document.querySelector("[data-flowchart-progress]").dataset.flowchartProgress),
    ]`), [[expanded], [expanded]]);
    const listing = JSON.parse(await readFile(join(cwd, "listing.json"), "utf8"));
    assert.deepEqual(listing.find(entry => entry.file === "moved").sheetProgress, [expanded]);

    await write("moves.tsv", `${newId}\tmoved.tex#pr:typo\n`);
    await assert.rejects(build(), error => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /no previous progress ID.*moved\.tex#pr:typo/);
      return true;
    });
    await write("moves.tsv", `moved.tex#pr:typo\t${oldTag}\n`);
    await assert.rejects(build(), error => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /unknown NEW-ID.*moved\.tex#pr:typo/);
      return true;
    });

    // Retire the primary tag from the first split and move the problem again.
    await run("git", "rm", "-f", "moved.tex");
    await write("final.tex", tex(label));
    await write("index.org", index("final", newTag));
    await write("tags.tsv", retiredOld + retiredEarlier +
      `${newTag}\tmoved\t${label}\tretired -> ${finalTag}\n${finalTag}\tfinal\t${label}\n`);
    const prior = [oldTag, oldId, newTag, newId, earlierTag];
    await write("moves.tsv", [finalId, ...prior].join("\t") + "\n");
    await run("git", "add", "final.tex");
    await build();
    await second.go(root + "final.html", mark(0));
    assert.deepEqual(await progressIds(second), [finalTag, finalId, ...prior]);
    assert.equal((await openThread(second, 0)).searchParams.get("term"), `grh-workbook/tag/${oldTag}`);
    assert.equal(await second.evaluate(`document.querySelector(${JSON.stringify(mark(0))}).getAttribute("aria-pressed")`), "true");
    await second.click(edit(0));
    assert.equal(await editorValue(second), edited);
    assert.deepEqual([...reader.errors, ...second.errors], []);

    delete config.modules.exercises.aliases;
    await write("config.json", JSON.stringify(config));
    await build();
    assert.equal(JSON.parse(await readFile(join(cwd, "tex-site/build.json"), "utf8")).exerciseAliasesSha256, null);
    await second.go(root + "final.html", mark(0));
    assert.deepEqual(await progressIds(second), [finalTag, finalId]);
  });

test("offline edits stamp full keys, normalize aliases, and survive rollback and backup exchange",
  {timeout: 30000}, async t => {
    const web = site({sync: false});
    const browser = await openBrowser(t, web);
    await seed(browser, seeded);
    await browser.go(root + "sheet.html", mark(2));
    await browser.click(mark(2));
    for (const alias of [0, 1]) {
      assert.equal(await browser.stored(done(2, alias)), null);
      assert.ok(Number(await browser.stored(stamp(done(2, alias)))) > 0);
    }
    await browser.click(mark(2));
    assert.equal(await browser.stored(done(2)), "1");
    assert.equal(await browser.stored(done(2, 1)), null);
    await browser.click(edit(1));
    await browser.fill(textarea(1), "New client wrote this solution.");
    assert.equal(await browser.stored(solution(1)), "New client wrote this solution.");
    assert.equal(await browser.stored(solution(1, 1)), null);
    assert.ok(Number(await browser.stored(stamp(solution(1)))) > 0);
    assert.equal(JSON.parse(await browser.stored(statement(1))).tag, ids[1][0]);
    assert.ok((await writeCalls(browser)).some(([op, key]) => op === "removeItem" && key === statement(1, 1)));
    assert.ok(Number(await browser.stored(stamp(statement(1, 1)))) > 0);
    await browser.go(root + "index.html", progressPanel);
    assert.equal(await browser.evaluate("document.querySelector('.progress-sync')?.hidden ?? true"), true);
    const backup = await exported(browser);
    assert.deepEqual(backup.feedback[ids[0][0]], feedback);
    assert.deepEqual(backup.replacedEntries, replaced);
    assert.equal(web.requests.some(([path]) => path.startsWith("/v1/")), false);

    web.use("old");
    await browser.go(root + "sheet.html", mark(2));
    await browser.click(edit(1));
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textarea(1))}).value`), "New client wrote this solution.");
    assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(mark(2))}).getAttribute("aria-pressed")`), "true");
    await browser.go(root + "index.html", progressPanel);
    const oldExport = await exported(browser);
    assert.deepEqual(oldExport, backup);
    await seed(browser, {[backupKey]: JSON.stringify(replaced)});
    await browser.go(root + "index.html", progressPanel);
    await importBackup(browser, backup);
    const imported = structuredClone(backup);
    // Workbook v1 import keeps the primary record and clears conflicting aliases.
    delete imported.solutions[ids[2][1]];
    assert.deepEqual(await exported(browser), imported);

    web.use("new");
    await seed(browser, {});
    await browser.go(root + "index.html", progressPanel);
    await importBackup(browser, oldExport);
    assert.deepEqual(await exported(browser), imported);
    assert.equal(await browser.stored(backupKey), JSON.stringify(replaced));
    assert.deepEqual(browser.errors, []);
  });

test("old and new Chrome profiles exchange real ciphertext through the Worker", {timeout: 30000}, async t => {
  const web = site({version: "old"});
  const [old, candidate] = await Promise.all([openBrowser(t, web), openBrowser(t, web)]);
  await seed(old, {
    [done(0)]: "1", [solution(0)]: "An old-client solution.", [statement(0)]: JSON.stringify(snapshot),
    [feedbackKey(0)]: JSON.stringify(feedback), [lastVisitKey]: "local only",
    [namespace + "ai-settings:key:openai"]: "local only",
  });
  await old.go(root + "index.html", syncPanel);
  await old.click("[data-sync-create]");
  const code = await until(() => old.stored(codeKey), "Old client did not create a code");
  assert.equal(code.split(" ").length, 6);
  assert.equal(web.writes.length, 1);
  const [id] = web.records.keys();

  web.use("new");
  await seed(candidate, {[solution(0)]: "A conflicting local solution."});
  await candidate.go(root + "index.html", syncPanel);
  await candidate.fill("#workbook-sync-code", "  " + code.toUpperCase().replaceAll(" ", "   ") + "  ");
  await candidate.click('[name="submitCode"]');
  await until(() => candidate.stored(codeKey), "New client could not open old ciphertext");
  assert.equal(await candidate.stored(solution(0)), "An old-client solution.");
  assert.equal(await candidate.stored(feedbackKey(0)), JSON.stringify(feedback));
  assert.equal(await candidate.stored(statement(0)), JSON.stringify(snapshot));
  assert.equal(await candidate.stored(lastVisitKey), null);
  assert.equal(await candidate.stored(namespace + "ai-settings:key:openai"), null);
  assert.equal(JSON.parse(await candidate.stored(backupKey))[0].value, "A conflicting local solution.");

  await candidate.go(root + "sheet.html", mark(0));
  await candidate.click(mark(0));
  await candidate.click(edit(0));
  await candidate.fill(textarea(0), "A new-client solution.");
  await candidate.go(root + "index.html", syncPanel);
  await syncNow(candidate);
  assert.equal(web.writes.length, 2);
  assert.equal(web.writes[1][1], id);
  assert.notEqual(web.writes[1][2], web.writes[0][2]);

  web.use("old");
  await old.go(root + "index.html", syncPanel);
  await until(async () => await old.stored(solution(0)) === "A new-client solution.",
    "Old client could not open new ciphertext");
  assert.equal(await old.stored(done(0)), null);
  assert.ok(Number(await old.stored(stamp(done(0)))) > 0);
  assert.equal(JSON.parse(await old.stored(backupKey))[0].value, "An old-client solution.");
  await candidate.go(root + "sheet.html", mark(0));
  await candidate.click(edit(0));
  assert.equal(await candidate.evaluate(`document.querySelector(${JSON.stringify(textarea(0))}).value`),
    "A new-client solution.");
  assert.equal(web.writes.length, 2, "Reading the merged snapshot does not need another PUT");
  assert.deepEqual([...old.errors, ...candidate.errors], []);
});

test("new client resolves its nested word list and reproduces the workbook feedback prompt", {timeout: 30000}, async t => {
  const web = site();
  const browser = await openBrowser(t, web);
  await seed(browser, {[solution(0)]: "A solution."});
  await browser.go(root + "index.html", syncPanel);
  await browser.click("[data-sync-create]");
  const code = await until(() => browser.stored(codeKey), "New client did not create a code");
  assert.equal(code.split(" ").length, 6);
  await until(() => browser.evaluate("!document.querySelector('.feedback-settings').hidden"), "Feedback settings did not load");
  assert.equal(await browser.evaluate("document.querySelector('[data-feedback-model]').value"), "claude-sonnet-5-5");
  await browser.evaluate(`{
    const provider = document.querySelector('[data-feedback-provider]');
    provider.value = 'openai';
    provider.dispatchEvent(new Event('change'));
  }`);
  assert.equal(await browser.evaluate("document.querySelector('[data-feedback-model]').value"), "gpt-6.2-sol");
  assert.ok(web.requests.some(([path]) => path.endsWith("tex-site/exercises/worker/wordlist.txt")));

  async function promptFor(version) {
    web.use(version);
    await browser.go(root + "sheet.html", ".feedback-menu");
    await browser.evaluate(`Object.defineProperty(navigator.clipboard, "write", {value: async items => {
      window.copiedPrompt = await (await items[0].getType("text/plain")).text();
    }})`);
    await browser.click(problem(0) + ' button[aria-controls^="feedback-menu-"]');
    await browser.button("Copy feedback prompt");
    return until(() => browser.evaluate("window.copiedPrompt"), "Feedback prompt was not copied");
  }

  const prompt = await promptFor("new");
  assert.equal(prompt, await promptFor("old"));
  assert.match(prompt, /Linked statements\n\nLemma 5 \[lemma\]/);
  assert.match(prompt, /Chapter 1 \[chap\]\nChapter 1, Test sheet/);
  assert.doesNotMatch(prompt, /Unrelated prose/);
  assert.match(prompt, /Reader's solution\n\nA solution\./);
  assert.deepEqual(browser.errors, []);
});

test("Tutor copies the sheet roster and previews, saves, and undoes an export", {timeout: 30000}, async t => {
  const options = {};
  const web = site({sync: false, feedback: false, review: true, options});
  const browser = await openBrowser(t, web);
  await browser.init(`Object.defineProperty(navigator, "clipboard", {value: {
    writeText(text) { window.tutorPrompt = text; return Promise.resolve(); },
    readText() { throw new Error("Unexpected clipboard read"); },
  }});`);
  const oldStatement = JSON.stringify({...snapshot, number: "2"});
  await seed(browser, {[done(1, 1)]: "1", [solution(1, 1)]: "Existing private draft.",
    [statement(1, 1)]: oldStatement, [feedbackKey(1)]: JSON.stringify(feedback)});
  await browser.go(root + "sheet.html", mark(0));
  assert.equal(await browser.evaluate("document.querySelector('.tutor-toggle')"), null);
  options.tutor = true;
  await browser.go(root + "index.html", indexCount);
  assert.equal(await browser.evaluate("document.querySelector('.tutor-toggle')"), null);
  await browser.go(root + "sheet.html?private=1#pr:three", ".date .reading-toggle + .tutor-toggle");
  assert.equal(web.requests.some(([url]) => url.endsWith("/tutor.js")), false);

  await browser.click(".tutor-toggle");
  await until(() => browser.evaluate("Boolean(document.querySelector('.tutor-panel .feedback-menu'))"),
    "Tutor menu did not load");
  await browser.button("Copy tutor prompt");
  const prompt = await browser.evaluate("window.tutorPrompt");
  assert.match(prompt, /^You are a Socratic tutor/);
  assert.ok(prompt.includes("Sheet title: Test sheet\nSheet id: 20261218T120000"));
  assert.ok(prompt.includes("Page URL: " + root + "sheet.html\nSource URL: " + root + "sheet.txt"));
  assert.ok(prompt.endsWith("Problems (key, number, status):\nTAG1 1 open\nTAG2 2 solved\npr:three 3 open\nTAG4 4 open"));
  assert.doesNotMatch(prompt, /Existing private draft|An older review/);
  assert.equal(web.requests.some(([url]) => url.endsWith("/sheet.txt")), false);

  await browser.button("Paste from tutor");
  assert.equal(await browser.accessibleName("#tutor-export"), "Paste the tutor's export here");
  const imported = String.raw`An argument with \(x\) and <img src=invalid>.`;
  await browser.fill("#tutor-export", [
    "%% tutor-export 20261218T120000", "%% problem TAG1 1 solved", imported,
    "%% problem pr:two 2 draft", "Replacement argument.", "%% end 2",
  ].join("\n"));
  const selection = () => browser.evaluate("[...document.querySelectorAll('.tutor-row input')].map(box => box.checked)");
  assert.deepEqual(await selection(), [true, false]);
  assert.match(await browser.text(".tutor-row:nth-child(2)"), /replaces your saved solution/);
  await browser.button("Save");
  assert.equal(await browser.stored(solution(0)), imported);
  assert.equal(await browser.stored(done(0)), "1");
  assert.equal(await browser.stored(solution(1, 1)), "Existing private draft.");
  assert.equal(await browser.stored(done(1, 1)), "1");
  assert.match((JSON.parse(await browser.stored(statement(0)))).statement, /The statement of problem 1\./);
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(mark(0))}).getAttribute("aria-pressed")`), "true");
  await browser.button("View solution");
  assert.match(await browser.text(problem(0) + " .solution-viewer"), /<img src=invalid>/);
  assert.equal(await browser.evaluate("document.querySelector('.solution-viewer img')"), null);
  assert.match(await browser.text("#tutor-panel"), /1 solutions saved, 1 problems marked solved\./);
  await browser.button("Undo");
  for (const key of [solution(0), done(0), statement(0)]) assert.equal(await browser.stored(key), null);

  // An explicit replacement migrates an older ID.  Undo restores the exact records.
  await browser.click(".tutor-row:nth-child(2) input");
  await browser.button("Save");
  assert.equal(await browser.stored(solution(1)), "Replacement argument.");
  assert.equal(await browser.stored(solution(1, 1)), null);
  await browser.button("Undo");
  assert.equal(await browser.stored(solution(1)), null);
  assert.equal(await browser.stored(solution(1, 1)), "Existing private draft.");
  assert.equal(await browser.stored(statement(1, 1)), oldStatement);
  assert.equal(await browser.stored(done(1, 1)), "1");
  // Importing every row empties and closes the box.
  await browser.click(".tutor-row:nth-child(1) input");
  await browser.click(".tutor-row:nth-child(2) input");
  await browser.button("Save");
  assert.equal(await browser.evaluate("document.querySelector('#tutor-export').value"), "");
  assert.equal(await browser.evaluate("document.querySelector('.tutor-import').hidden"), true);
  assert.equal(await browser.evaluate("document.querySelectorAll('.tutor-row').length"), 0);
  await browser.button("Undo");
  assert.deepEqual(browser.errors, []);
});

test("Tutor still offers the configured prompt when storage is denied", {timeout: 30000}, async t => {
  const browser = await openBrowser(t, site({sync: false, feedback: false,
    options: {tutor: {instruction: "Use this custom instruction."}}}));
  await browser.init(`Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Denied", "SecurityError"); },
  });
  Object.defineProperty(navigator, "clipboard", {value: undefined});
  document.execCommand = () => false;
  navigator.share = ({text}) => { window.sharedPrompt = text; };`);
  await browser.go(root + "sheet.html", ".tutor-toggle");
  await browser.click(".tutor-toggle");
  await until(() => browser.evaluate("Boolean(document.querySelector('.tutor-panel .feedback-menu'))"),
    "Tutor menu did not load");
  await browser.button("Copy tutor prompt");
  await until(() => browser.evaluate("!document.querySelector('.tutor-prompt').hidden"), "No prompt fallback");
  const prompt = await browser.evaluate("document.querySelector('.tutor-prompt').value");
  assert.match(prompt, /^Use this custom instruction\./);
  assert.doesNotMatch(prompt, /[1234] solved/);
  assert.match(await browser.text(".tutor-notice"), /Browser storage is unavailable/);
  assert.equal(await browser.evaluate("[...document.querySelectorAll('.tutor-panel button')].find(button => button.textContent === 'Paste from tutor').disabled"), true);
  await browser.button("Share tutor prompt…");
  assert.equal(await browser.evaluate("window.sharedPrompt"), prompt);
  assert.deepEqual(browser.errors, []);
});

test("Tutor protects unsaved edits and reports a partial save", {timeout: 30000}, async t => {
  const browser = await openBrowser(t, site({sync: false, feedback: false, options: {tutor: true}}));
  await seed(browser, {[requireKey]: "1"});
  await browser.go(root + "sheet.html", ".tutor-toggle");
  await browser.evaluate(`{
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if ([${JSON.stringify(solution(0))}, ${JSON.stringify(done(2))}].includes(key)) {
        throw new DOMException("Full", "QuotaExceededError");
      }
      return setItem.call(this, key, value);
    };
  }`);
  await browser.click(mark(0));
  await browser.fill(textarea(0), "Unsaved editor text.");
  await browser.click(".tutor-toggle");
  await until(() => browser.evaluate("Boolean(document.querySelector('.tutor-panel .feedback-menu'))"),
    "Tutor menu did not load");
  await browser.button("Paste from tutor");
  const input = [
    "%% tutor-export 20261218T120000", "%% problem TAG1 1 solved", "Tutor's first solution.",
    "%% problem TAG2 2 solved",
    "%% problem pr:three 3 solved", "Tutor's third solution.", "%% end 3",
  ].join("\n");
  await browser.fill("#tutor-export", input);
  assert.match(await browser.text(".tutor-row:nth-child(2)"), /Write a solution before marking this problem solved/);
  await browser.button("Save");
  assert.match(await browser.text(".tutor-row:nth-child(1)"), /open solution editor/);
  assert.equal(await browser.evaluate("document.getElementById('tutor-export').value"), input);
  assert.equal(await browser.stored(solution(0)), null);
  assert.equal(await browser.stored(done(1)), null);
  assert.equal(await browser.stored(solution(2)), "Tutor's third solution.");
  assert.equal(await browser.stored(done(2)), null);
  assert.match(await browser.text("#tutor-panel"), /1 solutions saved, 0 problems marked solved.*Could not finish saving/);
  await browser.button("Undo");
  assert.equal(await browser.stored(solution(2)), null);
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(textarea(0))}).value`), "Unsaved editor text.");
  assert.deepEqual(browser.errors, []);
});

test("the default client uses only local state and restores a deliberate reading choice", {timeout: 30000}, async t => {
  const local = "another-site:";
  const web = site({sync: false, feedback: false, id: "another-site"});
  const browser = await openBrowser(t, web);
  await browser.go(root + "sheet.html", mark(0));
  const visit = JSON.parse(await browser.stored(local + "last-visit"));
  assert.ok(Number.isSafeInteger(visit.time));
  assert.deepEqual(await capture(browser), {[local + "last-visit"]: JSON.stringify({path: sheetPath, time: visit.time})});
  assert.equal(await browser.evaluate("document.querySelector('.shared-solutions, .solution-sharing')"), null);
  await browser.clickTrusted(".problem-hint-link");
  await until(() => browser.text(".problem-hint-body"), "Hint did not open");
  await browser.clickTrusted(".reading-toggle");
  await until(() => browser.stored(local + "reading-mode"), "Reading mode was not saved");
  assert.equal(await browser.stored(local + "reading-mode"), "cards");
  await browser.clickTrusted(mark(0));
  const key = local + "done:" + ids[0][0];
  assert.equal(await browser.stored(key), "1");
  assert.ok(Number(await browser.stored(local + "sync-timestamp:" + key)) > 0);
  assert.match(await browser.stored(local + "last-visit"), /pr:one/);
  await browser.go(root + "index.html", progressPanel);
  assert.equal(await browser.evaluate("document.querySelector('.reading-continue a').hash"), "#pr%3Aone");
  await checkCount(browser, indexCount, "1/4", "1 of 4 problems done", null);
  await browser.go(root + "sheet.html", mark(0));
  for (const i of [1, 2, 3]) await browser.click(mark(i));
  await checkCount(browser, headerCount, "4 of 4 done", "4 of 4 problems done", null);
  await browser.go(root + "index.html", progressPanel);
  await checkCount(browser, indexCount, "4/4", "4 of 4 problems done", "progress-complete");
  assert.equal(web.requests.some(([path]) => /\/v1\/|\/(sync|feedback)\.js$/.test(path)), false);
  assert.deepEqual(browser.errors, []);
});

test("review exercises show two completion tiers and keep their saved progress and destinations", {timeout: 30000}, async t => {
  const browser = await openBrowser(t, site({sync: false, feedback: false, review: true}));
  const chart = "[data-flowchart-progress]";
  const sheet = root + "sheet.html#pr:four";
  const index = await browser.newTab();
  const savedSolution = "A solution to the review problem.";
  await seed(browser, {[done(3, 1)]: "1"});
  await browser.go(sheet, mark(3));
  await index.go(root + "index.html", indexCount);
  await checkCount(browser, headerCount, "0 of 3 done · review problems 1 of 1",
    "0 of 3 problems done; review problems 1 of 1", null);
  assert.equal(await index.evaluate(`document.querySelector('${indexCount}').hidden`), true);
  assert.equal(await browser.text(chart + " title"), "Chapter progress");
  assert.equal(await browser.evaluate(`document.querySelector('${mark(3)}').getAttribute("aria-pressed")`), "true");

  const indexRenders = (text, name) => until(() => index.evaluate(
    `document.querySelector('${indexCount}').textContent === ${JSON.stringify(text)} &&
    document.querySelector('${indexCount}').getAttribute("aria-label") === ${JSON.stringify(name)}`),
    "Open index did not refresh after the mark changed");
  await browser.click(mark(0));
  await indexRenders("1/3", "1 of 3 problems done; review problems 1 of 1");
  await checkCount(index, indexCount, "1/3", "1 of 3 problems done; review problems 1 of 1", null);
  await browser.click(mark(3));
  assert.equal(await browser.stored(done(3, 1)), null);
  await checkCount(browser, headerCount, "1 of 3 done", "1 of 3 problems done", null);
  await indexRenders("1/3", "1 of 3 problems done");
  await checkCount(index, indexCount, "1/3", "1 of 3 problems done", null);

  for (const i of [1, 2]) await browser.click(mark(i));
  await indexRenders("3/3", "3 of 3 problems done; review problems 0 of 1");
  await checkCount(index, indexCount, "3/3", "3 of 3 problems done; review problems 0 of 1", "progress-review-pending");
  await checkCount(browser, headerCount, "3 of 3 done · review problems 0 of 1",
    "3 of 3 problems done; review problems 0 of 1", null);
  assert.equal(await index.text(chart + " title"), "Chapter progress (3 of 3 done)");
  assert.equal(await index.evaluate(`document.querySelector("${chart}").dataset.completion`), "done");
  assert.equal(await browser.evaluate(`document.querySelector('${mark(3)}').getAttribute("aria-pressed")`), "false");
  await browser.click(problem(3) + " .problem-solution > button.solution-link:not([hidden])");
  await browser.fill(textarea(3), savedSolution);
  await browser.click(mark(3));
  await checkCount(browser, headerCount, "3 of 3 done · review problems 1 of 1",
    "3 of 3 problems done; review problems 1 of 1", null);
  assert.equal(await browser.text(chart + " title"), "Chapter progress (3 of 3 done)");

  await indexRenders("3/3", "3 of 3 problems done; review problems 1 of 1");
  await checkCount(index, indexCount, "3/3", "3 of 3 problems done; review problems 1 of 1", "progress-complete");
  await browser.click(mark(3));
  await indexRenders("3/3", "3 of 3 problems done; review problems 0 of 1");
  await checkCount(index, indexCount, "3/3", "3 of 3 problems done; review problems 0 of 1", "progress-review-pending");
  await browser.click(mark(3));
  await browser.go(root + "index.html", progressPanel);
  assert.equal(await browser.evaluate("document.querySelector('.reading-continue a').hash"), "#pr%3Afour");
  assert.equal(await browser.evaluate("document.querySelector('.progress-orphans').hidden"), true);
  const backup = await exported(browser);
  assert.ok(backup.done.includes(ids[3][0]));
  assert.equal(backup.solutions[ids[3][0]], savedSolution);
  await browser.click("[data-export-solutions]");
  const {contents} = await browser.evaluate("downloads.at(-1)");
  assert.match(contents, /Chapter 1, Problem 4\]\(<[^>]+#pr%3Afour>\)/);
  assert.ok(contents.includes(savedSolution));
  await browser.go(sheet, mark(3));
  assert.equal(await browser.stored(done(3)), "1");
  assert.equal(await browser.stored(solution(3)), savedSolution);
  assert.equal(await browser.evaluate(`document.querySelector('${mark(3)}').getAttribute("aria-pressed")`), "true");
  assert.deepEqual([...browser.errors, ...index.errors], []);
});

test("sync refreshes both review completion states on the open index", {timeout: 30000}, async t => {
  const web = site({feedback: false, review: true});
  const [publisher, reader] = await Promise.all([openBrowser(t, web), openBrowser(t, web)]);
  await seed(publisher, {[done(3, 1)]: "1"});
  await publisher.go(root + "index.html", syncPanel);
  await publisher.click("[data-sync-create]");
  const code = await until(() => publisher.stored(codeKey), "Could not create a sync code");

  await seed(reader, {[done(0)]: "1", [done(1)]: "1", [done(2)]: "1"});
  await reader.go(root + "index.html", syncPanel);
  await checkCount(reader, indexCount, "3/3", "3 of 3 problems done; review problems 0 of 1", "progress-review-pending");
  await reader.fill("#workbook-sync-code", code);
  await reader.click('[name="submitCode"]');
  await until(() => reader.stored(codeKey), "Could not join sync");
  await checkCount(reader, indexCount, "3/3", "3 of 3 problems done; review problems 1 of 1", "progress-complete");

  await publisher.go(root + "sheet.html", mark(3));
  await publisher.click(mark(3));
  assert.equal(await publisher.stored(done(3, 1)), null);
  await publisher.go(root + "index.html", syncPanel);
  await syncNow(publisher);
  await syncNow(reader);
  await checkCount(reader, indexCount, "3/3", "3 of 3 problems done; review problems 0 of 1", "progress-review-pending");
  assert.deepEqual([...publisher.errors, ...reader.errors], []);
});

test("index, reading cards, and hint controls can be configured independently", {timeout: 30000}, async t => {
  const web = site({sync: false, feedback: false, options: {indexPanel: false, readingCards: false}});
  const browser = await openBrowser(t, web);
  await seed(browser, {[done(0)]: "1"});
  await browser.go(root + "sheet.html", ".problem-hint-link");
  assert.equal(await browser.evaluate("document.querySelector('.reading-toggle')"), null);
  await browser.go(root + "index.html", "a[data-sheet-progress] + .progress-count");
  assert.equal(await browser.evaluate("document.querySelector('.progress-panel')"), null);
  assert.equal(await browser.text("a[data-sheet-progress] + .progress-count"), "1/4");

  const noHints = site({sync: false, feedback: false, options: {hints: false}});
  const reader = await openBrowser(t, noHints);
  await reader.go(root + "sheet.html", ".reading-toggle");
  assert.equal(await reader.evaluate("document.querySelector('.problem-hint-link')"), null);
  await reader.clickTrusted(".reading-toggle");
  assert.equal(await reader.evaluate("Boolean(document.querySelector('.reading-card #hints'))"), true);
  assert.deepEqual([...browser.errors, ...reader.errors], []);
});

test("the Overview exclusions preserve whole-page navigation and last visits", {timeout: 30000}, async t => {
  const web = site({sync: false, feedback: false, overview: true});
  const browser = await openBrowser(t, web);
  const visit = i => ({path: sheetPath, id: `pr:${names[i]}`, label: `Problem ${i + 1}`});
  async function checkVisit(i, version) {
    const {time, ...record} = JSON.parse(await browser.stored(lastVisitKey));
    assert.deepEqual(record, visit(i));
    assert.equal(Number.isSafeInteger(time), version === "new");
  }
  for (const version of ["old", "new"]) {
    web.use(version);
    await seed(browser, seeded);
    await browser.go(root + "sheet.html#pr:one", mark(0));
    assert.equal(await browser.evaluate("document.querySelector('.reading-toggle, .problem-hint-link')"), null);
    await checkVisit(0, version);
    await browser.evaluate(`{
      localStorage.removeItem(${JSON.stringify(lastVisitKey)});
      window.dispatchEvent(new PageTransitionEvent("pageshow", {persisted: true}));
    }`);
    await checkVisit(0, version);
    await browser.evaluate('location.hash = "#pr:three"');
    await until(async () => JSON.parse(await browser.stored(lastVisitKey))?.id === visit(2).id, "Hash visit was not saved");
    await checkVisit(2, version);
    assert.equal(await browser.stored(cardKey), seeded[cardKey]);
  }
  assert.deepEqual(browser.errors, []);
});

test("the paginated default index counts links and keeps off-page destinations", {timeout: 30000}, async t => {
  const web = site({sync: false, feedback: false, table: true, review: true});
  const browser = await openBrowser(t, web);
  await seed(browser, {
    [done(0)]: "1", [done(1)]: "1", [done(2)]: "1",
    [solution(0)]: "A saved solution.",
    [lastVisitKey]: seeded[lastVisitKey],
  });
  await browser.go(root + "index.html", progressPanel);
  await browser.evaluate(`{
    const sheet = document.createElement("a");
    sheet.href = "sheet.html";
    sheet.textContent = "1. Test sheet";
    sheet.dataset.sheetProgress = JSON.stringify(${JSON.stringify(ids)});
    sheet.dataset.sheetProblems = JSON.stringify(${JSON.stringify(names.map((name, i) =>
      ["pr:" + name, "Problem " + (i + 1)]))});
    window.row = document.createElement("tr");
    row.insertCell().append(sheet.cloneNode(true));
    document.querySelector("tbody").append(row);
    document.dispatchEvent(new CustomEvent("tex-site-index-links", {detail: [sheet]}));
  }`);
  const count = "td .progress-count";
  await until(() => browser.text(count), "The index did not count the dynamic link");
  await checkCount(browser, count, "3/3", "3 of 3 problems done; review problems 0 of 1", "progress-review-pending");
  assert.equal(await browser.evaluate("document.querySelector('.progress-orphans').hidden"), true);
  await browser.evaluate("row.remove()");
  assert.match(await browser.text(".reading-continue a"), /Chapter 1, Problem 2/);
  await browser.evaluate("document.querySelector('tbody').append(row)");
  assert.equal(await browser.evaluate("row.querySelectorAll('.progress-count').length"), 1);

  const glyphStyles = () => browser.evaluate(`["light", "dark"].map(scheme => {
    document.documentElement.style.colorScheme = scheme;
    const glyph = getComputedStyle(document.querySelector("${count}"), "::after");
    return [glyph.content, glyph.color];
  })`);
  const outlineStyles = await glyphStyles();
  for (const [content] of outlineStyles) assert.equal(content, '"\u2606"');
  assert.notEqual(outlineStyles[0][1], outlineStyles[1][1]);
  const sheet = await browser.newTab();
  await sheet.go(root + "sheet.html", mark(3));
  await sheet.click(mark(3));
  await until(() => browser.evaluate(`document.querySelector("${count}").classList.contains("progress-complete")`),
    "The paginated index did not refresh after the review mark changed");
  await checkCount(browser, count, "3/3", "3 of 3 problems done; review problems 1 of 1", "progress-complete");
  const filledStyles = await glyphStyles();
  for (const [content] of filledStyles) assert.equal(content, '"\u2605"');
  assert.deepEqual(filledStyles.map(([, color]) => color), outlineStyles.map(([, color]) => color));

  await browser.evaluate(`{
    const oldLink = row.querySelector("a");
    const link = oldLink.cloneNode(true);
    link.dataset.sheetProgress = JSON.stringify([...JSON.parse(oldLink.dataset.sheetProgress), ["TAG5"]]);
    link.dataset.sheetProblems = JSON.stringify([...JSON.parse(oldLink.dataset.sheetProblems), ["pr:five", "Problem 5"]]);
    row.cells[0].replaceChildren(link);
  }`);
  await until(() => browser.text(count), "The index did not count the new exercise");
  await checkCount(browser, count, "3/4", "3 of 4 problems done; review problems 1 of 1", null);
  assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector("${count}"), "::after").content`), "none");
  assert.deepEqual([...browser.errors, ...sheet.errors], []);
});

test("changes refresh another open editor and a full store keeps the saved value", {timeout: 30000}, async t => {
  const web = site({sync: false, feedback: false});
  const first = await openBrowser(t, web);
  await seed(first, {[solution(0)]: "Original text"});
  const second = await first.newTab();
  await Promise.all([
    first.go(root + "sheet.html", edit(0)),
    second.go(root + "sheet.html", edit(0)),
  ]);
  await first.click(edit(0));
  await second.click(edit(0));
  await first.fill(textarea(0), "Updated in the first tab");
  const inSecond = () => second.evaluate(`document.querySelector(${JSON.stringify(textarea(0))}).value`);
  await until(async () => await inSecond() === "Updated in the first tab", "Other tab did not refresh");

  await first.evaluate(`{
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(solution(0))}) throw new DOMException("Full", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
  }`);
  await first.fill(textarea(0), "Unsaved");
  assert.equal(await first.stored(solution(0)), "Updated in the first tab");
  assert.equal(await first.text(problem(0) + " .solution-actions .solution-status"), "Could not save in this browser.");
  assert.equal(await inSecond(), "Updated in the first tab");
  assert.deepEqual([...first.errors, ...second.errors], []);
});

test("reading cards remain available when storage access is denied", {timeout: 30000}, async t => {
  const browser = await openBrowser(t, site({sync: false, feedback: false, options: {importFrom: ["old"]}}));
  await browser.init(`Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Denied", "SecurityError"); },
  });`);
  await browser.go(root + "sheet.html", ".reading-toggle");
  assert.equal(await browser.evaluate("document.querySelector('.progress-toggle')"), null);
  assert.equal(await browser.text('[role="alert"]'), undefined);
  await browser.clickTrusted(".reading-toggle");
  assert.equal(await browser.evaluate("document.body.hasAttribute('data-reading-cards')"), true);
  assert.deepEqual(browser.errors, []);
});

test("Dismiss records the current statement and hides the change notice", {timeout: 30000}, async t => {
  const web = site({sync: false, feedback: false});
  const browser = await openBrowser(t, web);
  await seed(browser, {[solution(0)]: "A solution.", [statement(0)]: JSON.stringify(snapshot)});
  await browser.go(root + "sheet.html", mark(0));
  const notice = problem(0) + " .solution-statement-change";
  await browser.button("View solution");
  await until(() => browser.evaluate(`document.querySelector(${JSON.stringify(notice)})?.hidden === false`),
    "Change notice did not appear");
  await browser.button("Dismiss");
  await until(() => browser.evaluate(`document.querySelector(${JSON.stringify(notice)}).hidden`),
    "Change notice did not hide");
  const stored = JSON.parse(await browser.stored(statement(0)));
  assert.notEqual(stored.statement, snapshot.statement);
  await browser.go(root + "sheet.html", mark(0));
  await browser.button("View solution");
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(notice)})?.hidden ?? true`), true);
  assert.deepEqual(browser.errors, []);
});

const shared = {repo: "owner/workbook", repoId: "repo-id", category: "Solutions", categoryId: "solutions-id"};
const sharedToggle = i => problem(i) + ' .problem-solution > button[aria-controls^="shared-solutions-"]';
const thread = i => problem(i) + " .shared-solutions";
const share = i => problem(i) + " .solution-sharing > button";
const shareStatus = i => share(i) + " + [role=status]";
const sharingText = (browser, i) => browser.evaluate(
  `document.querySelector(${JSON.stringify(thread(i) + " .solution-sharing")}).innerText.trim()`);
const shareChange = i => problem(i) + " .solution-share-change:not([hidden])";
const frameSrc = (browser, i) => browser.evaluate(`document.querySelector(${JSON.stringify(thread(i))})?.querySelector("iframe")?.src`);

async function openThread(browser, i) {
  await browser.click(sharedToggle(i));
  const frame = thread(i) + ":not([hidden]) iframe";
  await until(() => browser.evaluate(`document.querySelector(${JSON.stringify(frame)})?.style.height === "240px"`),
    "No response from the problem frame");
  return new URL(await frameSrc(browser, i));
}

test("the Shared solutions button stays in the solution row on the full page and in cards", async t => {
  const browser = await openBrowser(t, site({sync: false, options: {shared}}));
  await browser.go(root + "sheet.html#pr:one", ".feedback-menu");
  const row = () => browser.evaluate(`(() => {
    const area = document.querySelector(".problem-solution");
    const toggle = area.querySelector('[aria-controls^="shared-solutions-"]');
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));
    const box = toggle.getBoundingClientRect();
    return {
      // A hidden button has a zero box at the viewport origin, which
      // overlaps the toggle whenever the toggle straddles the viewport top.
      links: [...area.querySelectorAll("button.solution-link")].filter(button => {
        const rect = button.getBoundingClientRect();
        return button.checkVisibility() && rect.bottom > box.top && rect.top < box.bottom;
      }).map(button => button.textContent),
      expanded: toggle.getAttribute("aria-expanded"),
      below: !panel.hidden && panel.getBoundingClientRect().top >= box.bottom,
    };
  })()`);
  assert.deepEqual(await row(), {
    links: ["Hint", "Write solution", "Shared solutions"], expanded: "false", below: false,
  });
  await browser.button("Write solution");
  await browser.fill(textarea(0), "My solution.");
  await browser.button("Done");
  const links = ["Hint", "View solution", "Edit solution", "Shared solutions", "Feedback"];
  assert.deepEqual(await row(), {links, expanded: "false", below: false});
  await openThread(browser, 0);
  assert.deepEqual(await row(), {links, expanded: "true", below: true});
  await browser.click(".reading-toggle");
  assert.ok(await browser.evaluate('!!document.querySelector(".reading-card:not([inert]) .shared-solutions iframe")'));
  assert.deepEqual(await row(), {links, expanded: "true", below: true});
  await browser.click(edit(0));
  const editing = {links: ["Hint", "Done", "Shared solutions", "Feedback"], expanded: "true", below: true};
  assert.deepEqual(await row(), editing);
  // Focusing the editor can leave the toggle across the top of the viewport.
  assert.ok(await browser.evaluate(`{
    document.body.style.paddingBottom = "200vh";
    const toggle = document.querySelector('.problem-solution [aria-controls^="shared-solutions-"]');
    window.scrollBy(0, toggle.getBoundingClientRect().top + 5);
    const box = toggle.getBoundingClientRect();
    box.top < 0 && box.bottom > 0;
  }`));
  assert.deepEqual(await row(), editing);
  assert.deepEqual(browser.errors, []);
});

test("shared solutions stay closed until opened, including in reading cards", async t => {
  const web = site({sync: false, feedback: false, options: {shared}});
  const browser = await openBrowser(t, web);
  await browser.go(root + "sheet.html", thread(0));
  assert.equal(await browser.evaluate("document.querySelectorAll('.shared-solutions[hidden]').length"), 4);
  assert.equal(await browser.evaluate("document.querySelector('iframe')"), null);
  assert.ok(!web.requests.some(([url]) => url.includes("giscus") || url.endsWith("/comments.js")));
  assert.equal(await browser.text(sharedToggle(0)), "Shared solutions");
  assert.equal(await browser.accessibleName(sharedToggle(0)), "Shared solutions for Problem 1");
  assert.ok(await browser.evaluate(`[...document.querySelectorAll(".shared-solutions")].every(
    node => !node.hasChildNodes())`));
  assert.equal(await browser.evaluate("document.querySelector('.solution-sharing')"), null);
  await browser.clickTrusted(".reading-toggle");
  await browser.evaluate(`document.querySelector(${JSON.stringify(sharedToggle(0))}).focus()`);
  await browser.press(" ");
  const url = new URL(await until(() => frameSrc(browser, 0), "No problem frame"));
  assert.equal(url.origin + url.pathname, "https://giscus.app/en/widget");
  for (const [key, value] of Object.entries({...shared, term: "grh-workbook/tag/TAG1", inputPosition: "top",
    theme: "preferred_color_scheme", strict: "1", backLink: root + "sheet.html#pr:one"})) {
    assert.equal(url.searchParams.get(key), value);
  }
  assert.equal(await sharingText(browser, 0), "Share my solution");
  assert.equal(await browser.evaluate("document.querySelectorAll('iframe').length"), 1);
  assert.equal(await browser.accessibleName(thread(0) + " iframe"), "Shared solutions for Problem 1");
  assert.equal(await browser.accessibleName(share(0)), "Share my solution for Problem 1");
  assert.ok(await browser.evaluate(`(() => {
    const button = document.querySelector(".solution-sharing > button");
    button.focus();
    return button === document.activeElement && !button.disabled && button.getAttribute("aria-disabled") !== "true";
  })()`));
  await browser.press(" ");
  assert.equal(await browser.text(shareStatus(0)), "Write a solution first.");
  await browser.evaluate(`document.querySelector(${JSON.stringify(sharedToggle(0))}).focus()`);
  await browser.press(" ");
  assert.deepEqual(await browser.evaluate(`(() => {
    const toggle = document.activeElement;
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));
    return [toggle.getAttribute("aria-expanded"), panel.hidden, panel.textContent, !!panel.querySelector("iframe")];
  })()`), ["false", true, "", true]);
  await openThread(browser, 0);
  assert.equal(await sharingText(browser, 0), "Share my solution");
  assert.equal(await browser.evaluate("document.querySelectorAll('iframe').length"), 1);
  assert.equal(web.requests.filter(([url]) => url.startsWith("https://giscus.app/")).length, 1);
  await browser.go(root + "sheet.html", ".reading-card");
  assert.equal(await browser.evaluate("document.querySelector('.shared-solutions:not([hidden]), iframe')"), null);
  assert.deepEqual(browser.errors, []);
});

test("sharing copies the current solution, focuses its thread and tracks edits through sync", async t => {
  const web = site({options: {shared: {...shared, termPrefix: "collection"}},
    comments: {...shared, category: "General", categoryId: "other", transport: "iframe", theme: "dark"}});
  const browser = await openBrowser(t, web);
  const key = keyFor("shared", ids[1][0]);
  await seed(browser, {[solution(1, 1)]: "Old solution", [feedbackKey(1)]: JSON.stringify(feedback)});
  await browser.go(root + "sheet.html#pr:two", edit(1));
  await browser.clickTrusted(".reading-toggle");
  await browser.click(edit(1));
  const text = "My proof.\n\n  \\(x = y\\)  ";
  await browser.fill(textarea(1), text);
  await browser.evaluate("navigator.clipboard.writeText = async text => { window.copied = text; }");
  const url = await openThread(browser, 1);
  assert.equal(await sharingText(browser, 1), "Share my solution");
  await browser.clickTrusted(share(1));
  assert.equal(url.searchParams.get("term"), "collection/tag/TAG2");
  assert.equal(url.searchParams.get("theme"), "dark");
  assert.equal(url.searchParams.get("categoryId"), "solutions-id");
  assert.equal(await browser.evaluate("document.activeElement === document.querySelector('.shared-solutions iframe')"), true);
  assert.equal(await browser.evaluate("document.querySelector('.tex-site-discussion').open"), false);
  const copied = "Copied; paste it in the discussion below and post it.";
  assert.equal(await browser.text(shareStatus(1)), copied);
  assert.equal(await sharingText(browser, 1), "Share my solution " + copied);
  const record = JSON.parse(await browser.stored(key));
  assert.equal(record.date, await browser.evaluate('new Date().toLocaleDateString("sv-SE")'));
  assert.equal(typeof record.hash, "number");
  assert.ok(Number(await browser.stored(stamp(key))) > 0);
  assert.equal(await browser.evaluate("window.copied"),
    `Test sheet · Problem 2 (pr:two) · ${record.date}\n\nMy proof.\n\n  $x = y$  \n\nShared under CC BY 4.0.`);
  assert.ok(!url.href.includes("proof"));
  assert.equal(await browser.text(shareChange(1)), undefined);
  const changed = "Changed since you last shared it. Dismiss";
  await browser.fill(textarea(1), text + "More");
  assert.equal(await browser.text(shareChange(1)), changed);
  assert.equal(await browser.accessibleName(shareChange(1) + " button"), "Dismiss sharing reminder for Problem 2");
  assert.equal(await browser.text(shareStatus(1)), "");
  await browser.fill(textarea(1), text);
  assert.equal(await browser.text(shareChange(1)), undefined);
  await browser.fill(textarea(1), "  ");
  assert.equal(await browser.text(shareChange(1)), undefined);
  await browser.fill(textarea(1), "A new proof.");
  await browser.go(root + "index.html", syncPanel);
  assert.deepEqual((await exported(browser)).shared, {[ids[1][0]]: record});
  await browser.click("[data-sync-create]");
  const code = await until(() => browser.stored(codeKey), "Could not create a sync code");
  const reader = await openBrowser(t, web);
  await reader.go(root + "index.html", syncPanel);
  await reader.fill("#workbook-sync-code", code);
  await reader.click('[name="submitCode"]');
  await until(() => reader.stored(codeKey), "Could not join sync");
  assert.deepEqual(JSON.parse(await reader.stored(key)), record);
  await reader.go(root + "sheet.html", thread(1));
  assert.equal(await reader.text(shareChange(1)), undefined);
  assert.equal(await reader.evaluate("document.querySelector('iframe')"), null);
  await openThread(reader, 1);
  assert.equal(await reader.text(shareChange(1)), changed);
  await reader.click(shareChange(1) + " button");
  assert.equal(await reader.stored(key), null);
  assert.equal(await reader.text(shareChange(1)), undefined);

  const callback = new URL(url.searchParams.get("origin"));
  callback.searchParams.set("giscus", "returned-token");
  await reader.go(callback.href, thread(1) + " iframe");
  assert.equal(new URL(await frameSrc(reader, 1)).searchParams.get("session"), "returned-token");
  assert.equal(await reader.evaluate("location.href"), root + "sheet.html#pr:two");
  assert.equal(await reader.evaluate("document.querySelectorAll('iframe').length"), 1);
  assert.equal(await sharingText(reader, 1), "Share my solution");
  await reader.click(".tex-site-discussion summary");
  const pageSession = () => reader.evaluate(`(() => {
    const frame = document.querySelector(".tex-site-discussion iframe");
    return frame && new URL(frame.src).searchParams.get("session");
  })()`);
  await until(() => reader.evaluate(`document.querySelector(".tex-site-discussion iframe")?.style.height === "240px"`),
    "No response from the page discussion");
  assert.equal(await pageSession(), "returned-token");
  await reader.evaluate(`window.dispatchEvent(new MessageEvent("message", {
    origin: "https://giscus.app", source: document.querySelector(".shared-solutions iframe").contentWindow,
    data: {giscus: {signOut: true}}
  }))`);
  assert.equal(await pageSession(), "");
  assert.equal(new URL(await frameSrc(reader, 1)).searchParams.get("session"), "");
  await reader.evaluate("navigator.clipboard.writeText = async text => { window.copied = text; }");
  await reader.click(share(1));
  assert.match(await reader.evaluate("window.copied"), /A new proof\./);
  assert.equal(await reader.text(shareChange(1)), undefined);
  assert.notEqual(JSON.parse(await reader.stored(key)).hash, record.hash);
  assert.deepEqual([...browser.errors, ...reader.errors], []);
});

test("public solutions remain readable when storage is denied", async t => {
  const browser = await openBrowser(t, site({feedback: false, sync: false, options: {shared}}));
  await browser.init(`Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Denied", "SecurityError"); },
  });`);
  await browser.go(root + "sheet.html", thread(0));
  const url = await openThread(browser, 0);
  assert.equal(url.searchParams.get("term"), "grh-workbook/tag/TAG1");
  assert.equal(await browser.accessibleName(thread(0) + " iframe"), "Shared solutions for Problem 1");
  await browser.click(share(0));
  assert.equal(await browser.text(shareStatus(0)), "Write a solution first.");
  assert.deepEqual(browser.errors, []);
});

test("failed clipboard access selects the complete post and leaves the thread available", async t => {
  const browser = await openBrowser(t, site({feedback: false, sync: false, options: {shared}}));
  await seed(browser, {[solution(0)]: "Private draft \\(x\\)"});
  await browser.go(root + "sheet.html", thread(0));
  await openThread(browser, 0);
  await browser.evaluate(`{
    navigator.clipboard.writeText = async () => { throw new Error("Denied"); };
    document.execCommand = () => false;
  }`);
  await browser.click(share(0));
  assert.equal(await browser.text(shareStatus(0)), "Copy this text, paste it in the discussion below and post it.");
  assert.equal(await browser.accessibleName(".solution-copy"), "Copy this solution for Problem 1");
  assert.equal(await browser.stored(keyFor("shared", ids[0][0])), null);
  assert.ok(await frameSrc(browser, 0));
  const selected = await browser.evaluate(`(() => {
    const box = document.activeElement;
    return box.readOnly && box.value.slice(box.selectionStart, box.selectionEnd);
  })()`);
  assert.match(selected, /^Test sheet · Problem 1 \(pr:one\) · \d{4}-\d\d-\d\d\n\nPrivate draft \$x\$\n\nShared under CC BY 4.0\.$/);
  await browser.click(edit(0));
  await browser.fill(textarea(0), "Changed");
  assert.equal(await browser.evaluate("document.querySelector('.solution-copy')"), null);
  assert.deepEqual(browser.errors, []);
});

test("GitHub copy converts math and sheet references outside code and uses the local date", async t => {
  const browser = await openBrowser(t, site({feedback: false, sync: false, options: {shared}}));
  const body = [
    "\\(a_1\\) and \\(b_2\\) with $c_3$ and $$d_4$$.",
    "Display \\[e = f\\] follows.",
    "\\[", "g = h", "\\]",
    "See \\ref{pr:two}, \\ref{pr:also}, \\ref{sec}, \\ref{lemma}, \\ref{chap}, \\eqref{eq:second}, \\ref{gone} and \\eqref{missing}.",
    "`\\(code\\) \\ref{lemma}`", "```tex", "\\[raw\\] \\eqref{eq:second}", "```",
  ];
  await seed(browser, {[solution(0)]: body.join("\n")});
  await browser.go(root + "sheet.html", thread(0));
  await browser.evaluate(`{
    const other = document.getElementById("pr:three");
    document.getElementById("pr:two").querySelector("strong").textContent = "PROBLEM 3.1";
    document.querySelector("#lemma strong").textContent = "Lemma TEN S1.2.1";
    other.dataset.texKind = "problem";
    other.dataset.texNumber = "3a";
    other.querySelector("p").insertAdjacentHTML("beforeend", '<span id="pr:also" data-label="pr:also"></span>');
    document.body.insertAdjacentHTML("beforeend", '<h2 id="sec">§2.3. Section</h2>');
    const first = document.createElement("span");
    first.id = "eq:second";
    const display = document.createElement("span");
    display.className = "math display";
    display.id = "eq:first";
    display.textContent = String.raw\`\\[a\\tag{A}\\label{eq:first}\\\\b\\label{eq:second}\\tag{1.2}\\]\`;
    document.body.append(first, display);
    navigator.clipboard.writeText = async text => { window.copied = text; };
    window.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : ["2026-12-15T01:00:00Z"])); }
      getTimezoneOffset() { return 300; }
    };
  }`);
  await openThread(browser, 0);
  assert.equal(await sharingText(browser, 0), "Share my solution");
  await browser.click(share(0));
  assert.equal(await browser.evaluate("window.copied"), [
    "Test sheet · Problem 1 (pr:one) · 2026-12-14", "",
    "$a_1$ and $b_2$ with $c_3$ and $$d_4$$.",
    "Display ", "$$", "e = f", "$$", " follows.",
    "$$", "g = h", "$$",
    "See 3.1, 3a, 2.3, TEN S1.2.1, 99, 1.2, `gone` and `missing`.", ...body.slice(-4),
    "", "Shared under CC BY 4.0.",
  ].join("\n"));
  assert.equal(JSON.parse(await browser.stored(keyFor("shared", ids[0][0]))).date, "2026-12-14");
  assert.equal(await browser.stored(solution(0)), body.join("\n"));
  assert.deepEqual(browser.errors, []);
});

test("untagged terms survive title changes, preset IDs and moves with a new label", async t => {
  const web = site({feedback: false, sync: false, options: {shared, aliases: "moves.tsv"}});
  const browser = await openBrowser(t, web);
  await browser.init(`document.addEventListener("readystatechange", () => {
    if (window !== top || document.readyState !== "interactive") return;
    const title = location.search.slice(1);
    document.querySelector('meta[name="tex-site:source"]').content = "20261215T015000--" + title + "__workbook.tex";
    const [one, two, three, four] = document.querySelectorAll(".problem");
    one.querySelector(".stable-tag").remove();
    one.dataset.progressIds = JSON.stringify(["custom", "unrelated.tex#preset"]);
    two.querySelector(".stable-tag").remove();
    two.dataset.progressIds = JSON.stringify(["custom2", "old.tex#preset", "20251002T000000--old.tex#pr:original",
      "20260304T000000--later.tex#pr:moved"]);
    two.dataset.progressBaseCount = "2";
    three.querySelector(".stable-tag").textContent = "Tag 2C3D";
    three.dataset.progressIds = JSON.stringify(["preset"]);
    four.dataset.progressIds = JSON.stringify(["TAG4", "sheet.tex#pr:four", "plain.tex#pr:before"]);
    four.dataset.progressBaseCount = "2";
  })`);
  for (const title of ["original", "renamed"]) {
    await browser.go(root + "sheet.html?" + title, thread(0));
    assert.equal((await openThread(browser, 0)).searchParams.get("term"), "grh-workbook/20261215T015000/pr:one");
    assert.equal((await openThread(browser, 1)).searchParams.get("term"), "grh-workbook/20251002T000000/pr:original");
    assert.equal((await openThread(browser, 2)).searchParams.get("term"), "grh-workbook/tag/2C3D");
    assert.equal((await openThread(browser, 3)).searchParams.get("term"), "grh-workbook/plain/pr:before");
  }
  assert.deepEqual(browser.errors, []);
});

test("sign-in returns clean the token even when no exercise matches", async t => {
  for (const comments of [undefined, {...shared, transport: "iframe"}]) {
    const web = site({sync: false, feedback: false, options: {shared}, comments});
    const browser = await openBrowser(t, web);
    const callback = root + "sheet.html?keep=1&giscus=secret&tex-site-solution=";
    await browser.go(callback + "missing", thread(0));
    await until(() => browser.stored("giscus-session"), "Session was not saved");
    assert.equal(await browser.evaluate("location.href"), root + "sheet.html?keep=1#missing");
    assert.equal(await browser.evaluate("document.querySelector('iframe')"), null);
    await browser.evaluate(`localStorage.setItem(${JSON.stringify(modeKey)}, "cards")`);
    await browser.go(callback + "pr:three", thread(2) + " iframe");
    assert.equal(await browser.evaluate("location.href"), root + "sheet.html?keep=1#pr:three");
    assert.equal(await browser.evaluate('document.querySelector(".reading-card:not([inert]) .problem").id'), "pr:three");
    assert.equal(new URL(await frameSrc(browser, 2)).searchParams.get("session"), "secret");
    assert.deepEqual(browser.errors, []);
  }
});

test("switching reading modes, focusing and printing preserve the thread browsing context", async t => {
  const web = site({sync: false, feedback: false, options: {shared}});
  const browser = await openBrowser(t, web);
  await browser.go(root + "sheet.html", thread(0));
  await openThread(browser, 0);
  await browser.evaluate("window.original = document.querySelector('iframe').contentWindow; true");
  const checkFrame = async () => {
    assert.ok(await browser.evaluate(`document.querySelectorAll("iframe").length === 1 &&
      document.querySelector(".shared-solutions:not([hidden]) iframe").contentWindow === original`));
  };
  await browser.click(".reading-toggle");
  await checkFrame();
  await browser.evaluate('window.dispatchEvent(new Event("beforeprint"))');
  assert.equal(await browser.evaluate("document.querySelector('.reading-deck')"), null);
  await checkFrame();
  await browser.evaluate('window.dispatchEvent(new Event("afterprint"))');
  await checkFrame();
  await browser.click(".item-focus");
  await checkFrame();
  await browser.click(".item-focus");
  await checkFrame();
  await browser.click(".reading-toggle");
  await checkFrame();
  assert.equal(web.requests.filter(([url]) => url.startsWith("https://giscus.app/")).length, 1);
  assert.deepEqual(browser.errors, []);
});

test("without atomic moves readers can cancel draft loss and print in place", async t => {
  const browser = await openBrowser(t, site({sync: false, feedback: false, options: {shared}}));
  await browser.go(root + "sheet.html", thread(0));
  await browser.evaluate(`{
    Element.prototype.moveBefore = undefined;
    window.warnings = [];
    window.confirm = text => { warnings.push(text); return false; };
  }`);
  await browser.click(".reading-toggle");
  assert.deepEqual(await browser.evaluate("warnings"), []);
  await openThread(browser, 0);
  await browser.click(".reading-toggle");
  await browser.click(".item-focus");
  assert.equal(await browser.evaluate("warnings.length"), 2);
  assert.match(await browser.evaluate("warnings[0]"), /discard unposted drafts/);
  await browser.evaluate('window.dispatchEvent(new Event("beforeprint"))');
  assert.ok(await browser.evaluate('!!document.querySelector(".reading-deck .shared-solutions iframe")'));
  assert.equal(await browser.evaluate('document.getElementById("hints").parentElement.hidden'), false);
  await browser.evaluate('window.dispatchEvent(new Event("afterprint"))');
  assert.equal(await browser.evaluate('document.getElementById("hints").parentElement.hidden'), true);
  assert.deepEqual(browser.errors, []);
});

test("a nonresponsive thread shows a notice until giscus responds", async t => {
  const web = site({sync: false, feedback: false, options: {shared}});
  const browser = await openBrowser(t, {route: request => request.url.startsWith("https://giscus.app/")
    ? new Response("") : web.route(request)});
  await browser.go(root + "sheet.html", thread(0));
  await browser.evaluate(`{
    const schedule = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 15000 ? 0 : delay, ...args);
  }`);
  await browser.click(sharedToggle(0));
  const notice = ".shared-solutions p[role=status]";
  assert.match(await until(() => browser.text(notice), "No warning"), /No response from giscus.app/);
  await browser.evaluate(`window.dispatchEvent(new MessageEvent("message", {
    origin: "https://giscus.app", source: document.querySelector("iframe").contentWindow,
    data: {giscus: {resizeHeight: 300}}
  }))`);
  assert.equal(await browser.text(notice), undefined);
  assert.deepEqual(browser.errors, []);
});

test("a direct visit imports before sync and preserves the moved problem's sign-in return", async t => {
  const options = {importFrom: ["old"], shared: {...shared, termPrefix: "old"}};
  const web = site({feedback: false, options, comments: {...shared, transport: "iframe"}});
  const browser = await openBrowser(t, web);
  await seed(browser, {"old:solution:TAG1": "Original", "old:sync-timestamp:old:solution:TAG1": "12"});
  await browser.go(root + "sheet.html?giscus=token&tex-site-solution=pr:one", thread(0) + " iframe");
  assert.equal(await browser.stored(solution(0)), "Original");
  const frame = new URL(await frameSrc(browser, 0));
  assert.equal(frame.searchParams.get("term"), "old/tag/TAG1");
  assert.equal(frame.searchParams.get("session"), "token");
  assert.equal(await browser.stored(stamp(solution(0))), "12");
  await browser.go(root + "index.html", syncPanel);
  await browser.click("[data-sync-create]");
  const code = await until(() => browser.stored(codeKey), "No sync code");
  const second = await openBrowser(t, web);
  await seed(second, {[codeKey]: code, "old:done:TAG2": "1", "old:sync-timestamp:old:done:TAG2": "20",
    "old:sync-backup:replaced": "{", "old:statement:TAG2": "oops", "old:sync-timestamp:old:done:TAG1": "-2"});
  await second.go(root + "index.html", syncPanel);
  await until(() => second.stored(syncedKey), "First sync failed");
  assert.equal(await second.stored(solution(0)), "Original");
  assert.equal(await second.stored(done(1)), "1");
  assert.equal(await second.stored(statement(1)), null);
  assert.equal(await second.text('[role="alert"]'), undefined);
  assert.match(await second.text("[data-remove-source]"), /old/);
  assert.match(await second.text(".progress-panel"), /Skipped 3 invalid records from old/);
  const writes = (await writeCalls(second)).map(([, key]) => key);
  const completed = writes.indexOf(namespace + "imported:v1:old");
  assert.ok(completed >= 0 && completed < writes.indexOf(attemptKey));
  await browser.go(root + "index.html", syncPanel);
  await until(() => browser.stored(done(1)), "Imported mark did not sync back");
  assert.deepEqual([...browser.errors, ...second.errors], []);
});

test("an interrupted site import leaves the old keys and retries before starting sync", async t => {
  const web = site({feedback: false, options: {importFrom: ["old"]}});
  const browser = await openBrowser(t, web);
  await seed(browser, {"old:solution:TAG1": "Original", "old:sync-timestamp:old:solution:TAG1": "12",
    [solution(0)]: "Draft", [stamp(solution(0))]: "10"});
  await browser.init(`{
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(backupKey)} && !sessionStorage.retry) {
        sessionStorage.retry = "yes";
        throw new DOMException("Full", "QuotaExceededError");
      }
      return original.call(this, key, value);
    };
  }`);
  await browser.go(root + "index.html", '[role="alert"]');
  assert.equal(await browser.stored("old:solution:TAG1"), "Original");
  assert.equal(await browser.stored(solution(0)), "Draft");
  assert.doesNotMatch(await browser.text('[role="alert"]'), /Sync is paused/);
  assert.equal(await browser.evaluate("document.querySelector('[data-remove-source]')"), null);
  assert.equal(await browser.stored(namespace + "imported:v1:old"), null);
  assert.equal(await browser.evaluate('document.querySelector(".progress-sync").hidden'), true);
  await browser.go(root + "index.html", syncPanel);
  assert.equal(await browser.stored(solution(0)), "Original");
  assert.equal(JSON.parse(await browser.stored(backupKey))[0].value, "Draft");
  assert.ok(JSON.parse(await browser.stored(namespace + "imported:v1:old")).fingerprint);
});

test("placed Continue uses the latest active edit in the linked set or the full catalogue", async t => {
  for (const scope of ["links", "all"]) {
    const web = site({sync: false, feedback: false, options: {indexPanel: scope === "all"}});
    const route = web.route;
    web.route = async request => {
      const response = await route(request);
      if (request.url !== root + "index.html") return response;
      const listing = [["second", "L2 bounds, revisited", [["other"]], [["pr:new", "Problem TEN 3.2.1"]]]];
      const body = (await response.text()).replace('<div id="content">',
        `<div id="content"><p data-exercises-continue="${scope}" hidden></p>` +
        (scope === "all" ? `<script type="application/json" id="tex-site-exercise-sheets">${JSON.stringify(listing)}</script>` : ""));
      return new Response(body, {headers: response.headers});
    };
    const browser = await openBrowser(t, web);
    await seed(browser, {
      [solution(1, 1)]: "Answer", [stamp(solution(1, 1))]: "25",
      [done(0)]: "1", [stamp(done(0))]: "10", [stamp(solution(2))]: "90",
      [keyFor("solution", "other")]: "Newer", [stamp(keyFor("solution", "other"))]: "50",
    });
    await browser.go(root + "index.html", ".reading-continue a");
    const link = await browser.evaluate('document.querySelector(".reading-continue a").href');
    if (scope === "links") {
      assert.equal(link, root + "sheet.html#pr%3Atwo");
      assert.equal(await browser.text(indexCount), "1/4");
      assert.equal(await browser.evaluate('document.querySelector(".progress-panel")'), null);
    } else {
      assert.equal(link, root + "second.html#pr%3Anew");
      assert.equal(await browser.text(".reading-continue a"), "Problem TEN 3.2.1");
      assert.match(await browser.text(".progress-orphans summary"), /^1 solution /);
      await browser.click("[data-export-solutions]");
      const {contents} = await browser.evaluate("downloads.at(-1)");
      assert.match(contents, /L2 bounds, revisited, Problem TEN 3.2.1/);
      await seed(browser, {
        [lastVisitKey]: JSON.stringify({path: new URL("second.html", root).pathname,
          id: "pr:new", label: "Problem TEN 3.2.1", time: 60}),
      });
      await browser.go(root + "index.html", ".reading-continue a");
      assert.equal(await browser.text(".reading-continue a"), "L2 bounds, revisited, Problem TEN 3.2.1");
    }
    if (scope === "links") {
      await browser.go(root + "sheet.html#pr:three", mark(2));
      await browser.go(root + "index.html", ".reading-continue a");
      assert.equal(await browser.evaluate('document.querySelector(".reading-continue a").hash'), "#pr%3Athree");
    }
    assert.deepEqual(browser.errors, []);
  }
});

test("only a confirmed, up-to-date source copy is removed, including its private settings", async t => {
  const web = site({sync: false, feedback: false, options: {importFrom: ["old", "empty"]}});
  const browser = await openBrowser(t, web);
  const source = {
    "old:solution:TAG1": "Original", "old:sync-timestamp:old:solution:TAG1": "10",
    "old:ai-settings:key:test": "secret", "old:ai-settings:provider": "private",
    "old:sync-code": "unrelated", "old:reference-page:test": "cache",
  };
  await seed(browser, {...source, "older:solution:TAG1": "Keep", [namespace + "ai-settings:key:test"]: "Current"});
  await browser.evaluate('sessionStorage.setItem("old:ai-settings:key:test", "session secret")');
  const remove = '[data-remove-source="old"]';
  await browser.go(root + "index.html", remove);
  await browser.click(".progress-panel summary");
  assert.equal(await browser.evaluate(`document.querySelector('[data-remove-source="empty"]').checkVisibility()`), false);
  assert.equal(await browser.stored(namespace + "ai-settings:provider"), null);
  assert.equal(await browser.stored(codeKey), null);
  assert.equal(await browser.stored(namespace + "reference-page:test"), null);
  await browser.evaluate("window.confirm = text => { window.promptText = text; return false; }");
  await browser.click(remove);
  assert.match(await browser.evaluate("promptText"), /old.*API keys/);
  for (const [key, value] of Object.entries(source)) assert.equal(await browser.stored(key), value);
  await browser.evaluate(`window.confirm = () => {
    localStorage.setItem("old:solution:TAG1", "Late edit");
    localStorage.setItem("old:sync-timestamp:old:solution:TAG1", "11");
    return true;
  }`);
  await browser.click(remove);
  assert.equal(await browser.stored("old:solution:TAG1"), "Late edit");
  assert.match(await browser.text(progressPanel), /Reload to import/);
  await browser.go(root + "index.html", remove);
  assert.equal(await browser.stored(solution(0)), "Late edit");
  await browser.evaluate("window.confirm = () => true");
  await browser.click(remove);
  const after = await capture(browser);
  assert.equal(await browser.evaluate('sessionStorage.getItem("old:ai-settings:key:test")'), null);
  assert.ok(!Object.keys(after).some(key => key.startsWith("old:")));
  assert.equal(after[solution(0)], "Late edit");
  assert.equal(after["older:solution:TAG1"], "Keep");
  assert.equal(after[namespace + "ai-settings:key:test"], "Current");
  assert.equal(await browser.evaluate(`document.querySelector('${remove}').parentNode.hidden`), true);
  assert.deepEqual(browser.errors, []);
});

test("two tabs importing without a panel serialize the merge and retain one displaced draft", async t => {
  const web = site({sync: false, feedback: false, options: {importFrom: ["old"], indexPanel: false}});
  const browser = await openBrowser(t, web);
  await seed(browser, {"old:solution:TAG1": "Late", "old:sync-timestamp:old:solution:TAG1": "11",
    [solution(0)]: "Draft", [stamp(solution(0))]: "10"});
  const other = await browser.newTab();
  await other.init(instrument);
  await Promise.all([browser.go(root + "sheet.html", mark(0)), other.go(root + "index.html", indexCount)]);
  const writes = [...await writeCalls(browser), ...await writeCalls(other)];
  assert.equal(writes.filter(([, key]) => key === namespace + "imported:v1:old").length, 1);
  assert.equal(await other.stored(solution(0)), "Late");
  assert.deepEqual(JSON.parse(await browser.stored(backupKey)).map(row => row.value), ["Draft"]);
  assert.deepEqual([...browser.errors, ...other.errors], []);
});
