import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {chrome, until} from "../../modules/exercises/worker-template/tests/chrome.mjs";

const root = "https://notes.test/collection/";
const config = modules => `<script type="application/json" id="tex-site-config">
  ${JSON.stringify({site: {id: "module-test"}, modules})}</script>`;
const asset = path => readFile(new URL("../../modules/" + path, import.meta.url));
const html = body => new Response(body, {headers: {"content-type": "text/html"}});
const js = body => new Response(body, {headers: {"content-type": "application/javascript"}});
const preview = ".tex-site-reference-preview:not(.tex-site-reference-preview-staging)";

test("reference previews open by keyboard and use destination macros and the tab cache", async t => {
  const requests = [];
  const browser = await chrome(t, async ({url}) => {
    requests.push(url);
    if (url === root + "reference-preview.js") {
      return js(await asset("reference-previews/reference-preview.js"));
    }
    if (url === root + "sheet.html") {
      return html(`<!doctype html><title>Destination</title>
        <meta name="tex-site:chapter" content="A1">
        <script>window.MathJax = {tex: {macros: {"R":"destination"}}};</script>
        <header id="title-block-header"><h1>Destination</h1></header>
        <p>Opening paragraph <span class="math">\\(\\R\\)</span>.</p>
        <h2>Section break</h2>
        <div id="statement" data-tex-kind="lemma">
          <p>Statement <a href="#chapter-note">next</a>.
            <img src="../figure.png" onload="window.unexpected = true">
            <img src="https://elsewhere.test/figure.png">
            <a href="https://elsewhere.test/paper">Paper</a>
            <a href="javascript:void(0)">Invalid link</a>
            <a class="stable-tag" href="#tag">Tag</a>
          </p>
          <script>window.unexpected = true</script>
          <div class="used-in">Used in: <a href="elsewhere.html">Earlier</a></div>
        </div>`);
    }
    if (url === root + "index.html") {
      return html(`<!doctype html><title>Source</title>
        ${config({"reference-previews": {}})}
        <script>
          class TeX { constructor(options) { this.macros = options.macros; } }
          const output = {styleSheet() { return null; }};
          window.MathJax = {
            config: {tex: {macros: {R: "source"}}},
            startup: {promise: Promise.resolve(), document: {inputJax: [new TeX({})], outputJax: output}},
            _: {mathjax: {mathjax: {
              document(doc, {InputJax}) {
                return {options: {}, render() {
                  for (const math of this.options.elements[0].querySelectorAll(".math")) {
                    math.replaceChildren();
                    const rendered = doc.createElement("mjx-container");
                    rendered.textContent = InputJax.macros.R;
                    math.append(rendered);
                  }
                }};
              },
              async handleRetriesFor(render) { render(); },
            }}},
          };
        </script>
        <script src="reference-preview.js" defer></script>
        <a id="chapter" href="sheet.html#chap">Chapter</a>
        <a id="statement" href="sheet.html#statement">Statement</a>
        <div class="used-in">Used in: <a id="backlink" href="sheet.html">Destination</a></div>
        <a id="ordinary" href="other.html">Ordinary page link</a>`);
    }
    return new Response("", {status: 404});
  });
  const sheetRequests = () => requests.filter(url => url === root + "sheet.html").length;
  const open = async (tab, id) => {
    await tab.evaluate(`document.getElementById("${id}").focus()`);
    return until(() => tab.text(preview), "Reference preview did not open");
  };
  const go = tab => tab.go(root + "index.html", "#chapter");

  await go(browser);
  const cacheKey = "module-test:reference-page:" + root + "sheet.html";
  await browser.evaluate(`sessionStorage.setItem(${JSON.stringify(cacheKey)}, "<title>Old cached sheet</title>")`);
  assert.equal(sheetRequests(), 0);
  await browser.press("Tab");
  assert.equal(await browser.evaluate("document.activeElement.id"), "chapter");
  assert.equal(await until(() => browser.text(preview), "Chapter preview did not open"),
    "Chapter A1, DestinationOpening paragraph destination.");
  assert.equal(await browser.text(preview + " mjx-container"), "destination");
  assert.equal(await browser.evaluate("MathJax.config.tex.macros.R"), "source");
  await browser.press("Escape");
  assert.equal(await browser.text(preview), undefined);
  assert.match(await open(browser, "statement"), /^Chapter A1, Destination\s*Statement next\./);
  assert.equal(await browser.evaluate(`document.querySelector("${preview} a").href`), root + "sheet.html#chapter-note");
  assert.equal(await browser.evaluate(`document.querySelector("${preview} a[href^='https://elsewhere.test']").textContent`), "Paper");
  assert.equal(await browser.evaluate(`document.querySelector("${preview} a[href^='javascript:']")`), null);
  assert.equal(await browser.evaluate(`document.querySelectorAll("${preview} [id], ${preview} script, ${preview} .used-in").length`), 0);
  assert.equal(await browser.evaluate("window.unexpected"), undefined);
  assert.equal(await browser.evaluate("typeof window.workbookReferenceText"), "undefined");
  assert.ok(!requests.some(url => url.includes("elsewhere.test")));
  assert.equal(sheetRequests(), 1);
  assert.ok(await browser.evaluate(`sessionStorage.getItem(${JSON.stringify(cacheKey)}).includes("Destination")`));

  await go(browser);
  await browser.press("Tab");
  assert.equal(await open(browser, "backlink"), "Chapter A1, DestinationOpening paragraph destination.");
  assert.equal(sheetRequests(), 1);
  await browser.press("Escape");
  await browser.evaluate('document.getElementById("ordinary").focus()');
  assert.equal(await browser.text(preview), undefined);

  const tab = await browser.newTab();
  await go(tab);
  await tab.press("Tab");
  await until(() => tab.text(preview), "Chapter preview did not open in the second tab");
  assert.equal(sheetRequests(), 2);
  assert.ok(!requests.includes(root + "other.html"));
  assert.deepEqual([...browser.errors, ...tab.errors], []);
});

test("reference previews open on the generated stable tag list", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "tex-site-tags-browser-"));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  const sheet = `<!doctype html><title>Sample sheet</title>
    <div id="lemma" data-tex-kind="lemma"><p>A tagged statement.</p>
    <a class="stable-tag" href="tag/2222.html">2222</a></div>`;
  const files = {
    "config.json": JSON.stringify({site: {title: "Module Test"}, modules: {
      "stable-tags": {listModules: ["reference-previews"]},
      "reference-previews": {},
    }}),
    "tags.tsv": "2222\tsheet\tlemma\n",
    "sheet.tex": String.raw`\begin{document}\begin{lemma}\label{lemma}\end{lemma}\end{document}`,
    "sheet.aux": String.raw`\newlabel{lemma}{{1}{1}}`,
    "sheet.html": sheet,
  };
  await Promise.all(Object.entries(files).map(([name, body]) => writeFile(join(cwd, name), body)));
  execFileSync("git", ["init", "-q"], {cwd});
  execFileSync("git", ["add", "--", "sheet.tex"], {cwd});
  const cli = fileURLToPath(new URL("../../bin/tex-site", import.meta.url));
  execFileSync(cli, ["tags", "render"], {cwd});

  const statement = 'a[href="sheet.html#lemma"]';
  const browser = await chrome(t, async ({url}) => {
    if (url === root + "tags.html") return html(await readFile(join(cwd, "tags.html")));
    if (url === root + "sheet.html") return html(sheet);
    if (url === root + "tex-site/reference-previews/reference-preview.js") {
      return js(await asset("reference-previews/reference-preview.js"));
    }
    if (url === root + "tex-site/reference-previews/reference-preview.css") {
      return new Response(await asset("reference-previews/reference-preview.css"), {
        headers: {"content-type": "text/css"},
      });
    }
    return new Response("", {status: 404});
  });
  await browser.go(root + "tags.html", statement);
  await browser.press("Tab");
  await browser.evaluate(`document.querySelector(${JSON.stringify(statement)}).focus()`);
  assert.match(await until(() => browser.text(preview), "Tag list preview did not open"), /A tagged statement\./);
  assert.ok(await browser.evaluate(`sessionStorage.getItem("module-test:reference-page:${root}sheet.html")`));
  assert.deepEqual(browser.errors, []);
});

const giscus = "https://giscus.app";
const discussion = ".tex-site-discussion";
const frame = discussion + " iframe";
const settings = {repo: "owner/repo", repoId: "repo-id", category: "General", categoryId: "category-id"};

async function commentsBrowser(t, options) {
  const requests = [];
  const browser = await chrome(t, async ({url}) => {
    requests.push(url);
    if (url === root + "comments.js") return js(await asset("comments/comments.js"));
    if (url.startsWith(root + "sub/sheet.html")) {
      return html(`<!doctype html><title>Sheet</title>${config({comments: options})}
        <script src="${root}comments.js" defer></script>`);
    }
    if (url === giscus + "/client.js") {
      return new Response("window.giscusClientLoaded = true;", {headers: {
        "content-type": "application/javascript", "access-control-allow-origin": "*",
      }});
    }
    return html("<!doctype html>");
  });
  return {browser, requests};
}

test("comments iframe is lazy, preserves the pathname term, and validates messages", async t => {
  const {browser, requests} = await commentsBrowser(t, {
    ...settings, transport: "iframe", lang: "fr", strict: "1",
    reactionsEnabled: "0", inputPosition: "top", emitMetadata: "1",
  });
  const url = root + "sub/sheet.html";
  await browser.go(url + "?example=1#anchor", discussion);
  assert.equal(await browser.evaluate(`document.querySelector("${discussion}").open`), false);
  assert.ok(!requests.some(request => request.startsWith(giscus)));
  await browser.click(discussion + " summary");
  const frameSrc = () => browser.evaluate(`document.querySelector("${frame}")?.src`);
  const src = new URL(await until(frameSrc, "No comments frame"));
  assert.equal(src.origin + src.pathname, giscus + "/fr/widget");
  assert.deepEqual(Object.fromEntries(src.searchParams), {
    ...settings, theme: "preferred_color_scheme", strict: "1", reactionsEnabled: "0",
    inputPosition: "top", emitMetadata: "1", term: "collection/sub/sheet",
    session: "", origin: url + "?example=1", backLink: url + "?example=1",
  });
  assert.ok(!requests.includes(giscus + "/client.js"));

  await browser.go(url + "?giscus=returned-token&example=1#anchor", frame);
  assert.equal(await browser.evaluate("location.href"), url + "?example=1");
  assert.equal(await browser.stored("giscus-session"), '"returned-token"');
  assert.equal(new URL(await frameSrc()).searchParams.get("session"), "returned-token");
  const message = (origin, source, payload) => browser.evaluate(`
    window.dispatchEvent(new MessageEvent("message", {
      origin: ${JSON.stringify(origin)}, source: ${source}, data: {giscus: ${JSON.stringify(payload)}}
    }))
  `);
  const widget = `document.querySelector("${frame}").contentWindow`;
  const height = () => browser.evaluate(`document.querySelector("${frame}").style.height`);
  await message(giscus, "window", {resizeHeight: 111, signOut: true});
  await message(root, widget, {resizeHeight: 222, signOut: true});
  assert.equal(await height(), "");
  assert.equal(await browser.stored("giscus-session"), '"returned-token"');
  await message(giscus, widget, {resizeHeight: 333});
  assert.equal(await height(), "333px");
  await message(giscus, widget, {error: "Bad credentials"});
  assert.equal(await browser.stored("giscus-session"), null);
  assert.equal(new URL(await frameSrc()).searchParams.get("session"), "");
  assert.deepEqual(browser.errors, []);
});

test("moved comments keep the old pathname term and the current callback for both transports", async t => {
  for (const transport of ["script", "iframe"]) {
    const {browser} = await commentsBrowser(t, {...settings, transport, pageTerm: "old/{stem}"});
    const page = root + "sub/sheet.html?route=one";
    await browser.go(page + "#anchor", discussion);
    await browser.click(discussion + " summary");
    if (transport === "script") {
      await until(() => browser.evaluate("window.giscusClientLoaded"), "No giscus client load");
      const data = await browser.evaluate('({...document.querySelector(".tex-site-discussion script").dataset})');
      assert.equal(data.mapping, "specific");
      assert.equal(data.term, "old/sheet");
    } else {
      const src = await until(() => browser.evaluate('document.querySelector(".tex-site-discussion iframe")?.src'),
        "No comments frame");
      const params = new URL(src).searchParams;
      assert.equal(params.get("term"), "old/sheet");
      assert.equal(params.get("origin"), page);
      assert.equal(params.get("backLink"), page);
    }
    assert.deepEqual(browser.errors, []);
  }
});

test("comments still defaults to the lazy giscus script", async t => {
  const {browser, requests} = await commentsBrowser(t, {...settings, mapping: "title"});
  await browser.go(root + "sub/sheet.html", discussion);
  assert.ok(!requests.some(url => url.startsWith(giscus)));
  await browser.click(discussion + " summary");
  await until(() => browser.evaluate("window.giscusClientLoaded"), "No giscus client load");
  assert.deepEqual(await browser.evaluate(
    `Object.assign({}, document.querySelector("${discussion} script").dataset)`),
  {...settings, mapping: "title", theme: "preferred_color_scheme", lang: "en"});
  assert.equal(requests.filter(url => url === giscus + "/client.js").length, 1);
  assert.deepEqual(browser.errors, []);
});

test("a problem sign-in return is cleaned on pages without the exercises script", async t => {
  for (const transport of ["script", "iframe"]) {
    const {browser, requests} = await commentsBrowser(t, {...settings, transport});
    const url = root + "sub/sheet.html";
    await browser.go(url + "?giscus=token&tex-site-solution=gone", discussion);
    assert.equal(await browser.evaluate("location.href"), url + "#gone");
    assert.ok(!requests.some(request => request.startsWith(giscus)));
    assert.deepEqual(browser.errors, []);
  }
});
