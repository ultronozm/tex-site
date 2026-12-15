import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {chrome, until} from "../../modules/exercises/worker-template/tests/chrome.mjs";

const moduleDir = new URL("../../modules/search/", import.meta.url);
const root = "http://localhost:8000/project/";
const search = ".tex-site-search";
const input = search + " input";
const status = search + " [role=status]";
const topResult = search + " li:first-child a";

test("search stays on the project origin under CSP and keeps the workbook index placement", async t => {
  const requests = [];
  const options = {output: "workbook-search.json", chapterMeta: "note-chapter", label: "Search the workbook"};
  const config = JSON.stringify({site: {id: "notes"}, modules: {search: options}});
  const body = `<!DOCTYPE html><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'">
    <script type="application/json" id="tex-site-config">${config}</script>
    <link rel="stylesheet" href="tex-site/search/search.css">
    <script src="tex-site/search/search.js" defer></script></head>
    <div id="content"><h1 class="title">Notes</h1><p class="reading-continue">Continue</p><p>Guide</p></div>`;
  const data = {
    rows: [
      ["2", "other.html#thm:two", "Theorem 2", "The quadratic residue identity in the body."],
      ["1", "sheet.html#sec:one", "Quadratic residues", ""],
      ["1", "sheet.html#pr:three", "Problem 3", "Compute the quadratic residue for an odd prime."],
      ["TEN 3", "area.html#pr:one", "Problem TEN 3.2.1", "Tensors."],
    ],
    macros: {},
  };
  const page = await chrome(t, async ({url}) => {
    requests.push(url);
    const file = url.slice(root.length);
    if (url === root + "index.html") {
      return new Response(body, {headers: {"Content-Type": "text/html; charset=utf-8"}});
    }
    if (url === root + "workbook-search.json") {
      return Response.json(data);
    }
    if (url.startsWith(root + "tex-site/search/")) {
      const asset = file.split("/").at(-1);
      const type = asset.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8";
      return new Response(await readFile(new URL(asset, moduleDir)), {headers: {"Content-Type": type}});
    }
    return new Response(null, {status: 404});
  });
  await page.init(`window.violations = [];
    document.addEventListener("securitypolicyviolation", event => violations.push(event.violatedDirective));`);
  await page.go(root + "index.html", input);
  assert.equal(await page.evaluate(`document.querySelector("${search}").previousElementSibling.className`),
    "reading-continue");
  assert.equal(await page.evaluate(`document.querySelector("${input}").getAttribute("aria-label")`),
    options.label);
  assert.ok(!requests.includes(root + options.output));

  await page.fill(input, "QuAdRaTiC residue");
  await until(() => page.text(topResult), "Search results did not render");
  assert.equal(await page.text(topResult), "Chapter 1 · Quadratic residues");
  assert.equal(await page.evaluate(`document.querySelector("${topResult}").href`), root + "sheet.html#sec:one");
  assert.equal(await page.text(status), "Showing 3 of 3 results");
  assert.equal(await page.text(search + " li:last-child span"), data.rows[2][3]);
  await page.evaluate(`{
    const input = document.querySelector("${input}");
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true}));
  }`);
  assert.equal(await page.evaluate("document.activeElement.textContent"), "Chapter 1 · Quadratic residues");
  await page.evaluate(`document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));`);
  assert.equal(await page.text(status), "");
  await page.fill(input, "no such phrase");
  await until(async () => await page.text(status) === "No results.", "Empty results did not render");
  await page.fill(input, "tensors");
  await until(() => page.text(topResult), "Area result did not render");
  assert.equal(await page.text(topResult), "Chapter TEN 3 · Problem TEN 3.2.1");

  assert.equal(requests.filter(url => url === root + options.output).length, 1);
  assert.ok(requests.every(url => url.startsWith(root)), requests.join("\n"));
  assert.deepEqual(await page.evaluate("window.violations"), []);
  assert.deepEqual(page.errors, []);
});
