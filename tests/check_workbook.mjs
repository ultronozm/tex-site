import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {extname} from "node:path";
import {test} from "node:test";
import {chrome, until} from "../modules/exercises/worker-template/tests/chrome.mjs";

const origin = "https://workbook.test";
const workbook = new URL("../example-workbook/", import.meta.url);
const contentTypes = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const sheets = [
  {stem: "divisibility", title: "Divisibility", section: "Multiples", number: 1,
    labels: ["pr:transitivity", "pr:subtract-multiple"]},
  {stem: "common-divisors", title: "Common divisors", section: "Remainders", number: 2,
    labels: ["pr:same-divisors", "pr:gcd-84-30"]},
];

async function route(request) {
  const {origin: host, pathname} = new URL(request.url);
  const type = contentTypes[extname(pathname)];
  if (host !== origin || !type) return new Response(null, {status: 404});
  const body = await readFile(new URL(`.${pathname}`, workbook));
  return new Response(body, {headers: {"Content-Type": `${type}; charset=utf-8`}});
}

test("the built workbook has numbered chapters, working exercises, and index progress", {timeout: 30000}, async t => {
  const browser = await chrome(t, route);
  const index = `${origin}/index.html`;
  await browser.go(index, ".progress-panel");
  const links = await browser.evaluate(`Array.from(document.querySelectorAll("a[data-sheet-progress]"), link => ({
    href: link.getAttribute("href"), title: link.textContent.trim(),
    progress: JSON.parse(link.dataset.sheetProgress), problems: JSON.parse(link.dataset.sheetProblems),
  }))`);
  assert.deepEqual(links, sheets.map(({stem, title, number, labels}) => ({
    href: `${stem}.html`, title: `${number}. ${title}`,
    progress: labels.map(label => [`${stem}.tex#${label}`]),
    problems: labels.map((label, i) => [label, `Problem ${number}.1.${i + 1}`]),
  })));

  for (const {stem, section, number, labels} of sheets) {
    await browser.go(`${origin}/${stem}.html`, ".reading-toggle");
    assert.equal(await browser.text('h1[id^="sec:"]'), `§${number}.1. ${section}`);
    const problems = await browser.evaluate(`Array.from(document.querySelectorAll(".problem"), problem => ({
      label: problem.id, number: problem.dataset.texNumber,
      completion: problem.querySelector(".progress-toggle")?.getAttribute("aria-pressed"),
      solution: problem.querySelector(".problem-solution > button.solution-link:not([hidden], .problem-hint-link)")?.textContent,
      hint: problem.querySelector("details.problem-hint > summary")?.textContent,
    }))`);
    assert.deepEqual(problems, labels.map((label, i) => ({
      label, number: `${number}.1.${i + 1}`, completion: "false", solution: "Write solution", hint: "Hint",
    })));
  }

  const reference = 'a[data-reference="div-pr:subtract-multiple"]';
  assert.equal(await browser.text(reference), "1.1.2");
  await browser.click(reference);
  await until(() => browser.evaluate(`location.pathname === "/divisibility.html" &&
    decodeURIComponent(location.hash) === "#pr:subtract-multiple" &&
    !!document.getElementById("pr:subtract-multiple")?.querySelector(".problem-hint-link")`),
    "The cross-sheet link did not open the target problem");

  const problem = '[id="pr:subtract-multiple"]';
  await browser.click(`${problem} .problem-hint-link`);
  const hint = await until(() => browser.text(`${problem} .problem-hint[open] .problem-hint-body`),
    "The referenced problem's hint did not open");
  assert.match(hint, /^Write .* as multiples of /);
  await browser.click(`${problem} .progress-toggle`);
  await browser.go(index, ".progress-panel");
  assert.equal(await browser.text('a[href="divisibility.html"][data-sheet-progress] + .progress-count'), "1/2");
  assert.deepEqual(browser.errors, []);
});
