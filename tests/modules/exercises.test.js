"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  escapeHtml, renderMarkdown, makeSnapshot, statementChanged, validSnapshot, validBackup,
} = require("../../modules/exercises/exercises.js");

test("escapes all HTML metacharacters, including those in Markdown and TeX", () => {
  assert.equal(escapeHtml(`<>&"'`), "&lt;&gt;&amp;&quot;&#39;");
  const rendered = renderMarkdown("**<img src=x onerror=alert(1)>** &lt;b&gt; $x<y$ `<script>`");
  assert.equal(rendered, '<p><strong>&lt;img src=x onerror=alert(1)&gt;</strong> &amp;lt;b&amp;gt; ' +
    '<span class="tex-site-exercise-math">$x&lt;y$</span> <code>&lt;script&gt;</code></p>');
  assert.ok(renderMarkdown("[link](javascript:alert(1))").startsWith("<p>[link]"));
});

test("supports lists, parenthesized math, and fenced code", () => {
  assert.equal(renderMarkdown("- *proof*\n- \\(x_1\\)\n\n```\n<b>\n```"),
    '<ul><li><em>proof</em></li><li><span class="tex-site-exercise-math">\\(x_1\\)</span></li></ul>' +
    "<pre><code>&lt;b&gt;</code></pre>");
});

test("accepts existing snapshot records and rejects malformed fields", () => {
  const snapshot = {title: "Arithmetic", number: "2", tag: "old-id", statement: "Prove it."};
  assert.ok(validSnapshot(snapshot));
  assert.ok(validSnapshot({...snapshot, overflowHash: 0xffffffff}));
  assert.ok(!validSnapshot({...snapshot, overflowHash: "1"}));
  assert.ok(!validSnapshot({...snapshot, overflowHash: -1}));
  assert.ok(!validSnapshot({...snapshot, overflowHash: 0x100000000}));
  assert.ok(!validSnapshot({...snapshot, number: 2}));
  assert.ok(!validSnapshot({...snapshot, statement: "é".repeat(2049)}));
  assert.equal(statementChanged("  Prove \n it. ", snapshot), false);
  assert.equal(statementChanged("Disprove it.", snapshot), true);
});

test("a truncated snapshot hashes edits beyond its UTF-8 excerpt", () => {
  const start = "a".repeat(4095);
  const statement = start + "é";
  const snapshot = makeSnapshot("Arithmetic", "2", statement);
  assert.ok(validSnapshot(snapshot));
  assert.equal(snapshot.statement, start);
  assert.equal(snapshot.overflowHash, 1543619549);
  assert.equal(statementChanged(" " + statement + "\n", snapshot), false);
  assert.equal(statementChanged(start + "ô", snapshot), true);
});

test("validates the v1 backup before any records can be imported", () => {
  const backup = {
    version: 1, done: ["old-id"], solutions: {["__proto__"]: "A note."},
    snapshots: {"old-id": makeSnapshot("Arithmetic", "2", "Prove it.")},
  };
  assert.ok(validBackup(backup));
  assert.ok(validBackup({...backup, solutions: undefined, snapshots: undefined}));
  assert.ok(!validBackup({...backup, version: 2}));
  assert.ok(!validBackup({...backup, done: [""]}));
  assert.ok(!validBackup({...backup, solutions: {"old-id": " "}}));
  assert.ok(!validBackup({...backup, snapshots: []}));
});
