import {readFile} from "node:fs/promises";
import worker from "../../modules/exercises/worker-template/progress-sync.js";

export const origin = "http://localhost:8000";
export const root = origin + "/workbook/";
export const namespace = "grh-workbook:";
export const ids = [
  ["TAG1", "sheet.tex#pr:one"],
  ["TAG2", "sheet.tex#pr:two"],
  ["TAG3", "sheet.tex#pr:three"],
  ["TAG4", "sheet.tex#pr:four"],
];
export const names = ["one", "two", "three", "four"];

const moduleDirectory = new URL("../../modules/exercises/", import.meta.url);
const referenceDirectory = new URL("reference/", import.meta.url);
const [oldPanel, oldFeedback] = await Promise.all(["index-panel.html.inc", "feedback.js"].map(path =>
  readFile(new URL(path, referenceDirectory), "utf8")));
const constant = name => JSON.parse(oldFeedback.match(new RegExp(`^const ${name} = ("(?:[^"\\\\]|\\\\.)*")`, "m"))[1]);
const workbookFeedback = {
  providers: ["anthropic", "openai"],
  preamble: constant("preamble"),
  instruction: constant("instruction"),
};
const encode = value => JSON.stringify(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const sheetData = `data-sheet-progress="${encode(ids)}"
  data-sheet-problems="${encode(names.map((name, i) => ["pr:" + name, "Problem " + (i + 1)]))}"`;
const indexLinks = old => `<p>See <a href="sheet.html#lemma" ${old ? "" : sheetData}>the lemma</a>
  and <a href="sheet.html" ${old ? "" : sheetData}>its sheet</a>.</p>
  <ul><li><a href="sheet.html" ${sheetData}>1. Test sheet</a></li></ul>`;
const flowchart = `<svg><g data-flowchart-progress="${encode(ids)}"><title>Chapter progress</title></g></svg>`;
const linksAttribute = links => links ? ` data-item-links="${encode(links)}"` : "";
const labelAnchor = (id, links) => links ? ` <span id="${id}" data-label="${id}"${linksAttribute(links)}></span>` : "";
const sheetMarkup = (review, itemLinks, tutor) => `<header id="title-block-header"><h1 class="title">Test sheet</h1>
${tutor ? '<p class="date">December 18, 2026</p>' : ""}<span id="chap" data-tex-number="99"></span></header>
${review ? flowchart : ""}
<p>Before the first problem.</p>
${names.map((name, i) => `<div id="pr:${name}" class="problem"${tutor ? ` data-tex-number="${i + 1}"` : ""} data-progress-ids="${encode(ids[i])}"${review && i === 3 ? ' data-progress-review=""' : ""}${linksAttribute(itemLinks[`pr:${name}`])}>
${tutor && i === 2 ? "" : `<a class="stable-tag">${ids[i][0]}</a>`}<p><strong>Problem ${i + 1}</strong>${labelAnchor(`pr:${name}-alias`, itemLinks[`pr:${name}-alias`])}</p>
<p>The statement of problem ${i + 1}.${i === 0 ? ' See <a href="#lemma">Lemma 5</a>, <a href="#chap">Chapter 1</a>, and <a href="unmarked.html">this page</a>.' : ""}</p></div>`).join("\n")}
<div class="lemma" id="lemma"${linksAttribute(itemLinks.lemma)}><p><strong>Lemma 5</strong></p><p>A linked statement.</p></div>
${Object.keys(itemLinks).length ? '<details id="source-remark"><summary>About the source</summary><p>A source remark.</p></details>' : ""}
<h1 id="hints">Hints</h1><dl><dt><a href="#pr:one">Problem 1</a></dt><dd>A first hint.</dd></dl>`;
const sheetSource = `${names.map((name, i) => `\\begin{problem}\\label{pr:${name}}
The statement of problem ${i + 1}.
\\end{problem}
% End problem: ${ids[i][0]}
`).join("\n")}`;

export function site({version = "new", sync = true, feedback = true, id = "grh-workbook", table = false,
  overview = false, review = false, options = {}, comments, itemLinks = {}} = {}) {
  const records = new Map();
  const writes = [];
  const requests = [];
  const SYNC = {
    async get(key) { return records.get(key)?.value ?? null; },
    async getWithMetadata(key) { return records.get(key) ?? {value: null, metadata: null}; },
    async put(key, value, options) {
      records.set(key, {value, metadata: options.metadata});
      writes.push(["PUT", key, value]);
    },
    async delete(key) { records.delete(key); writes.push(["DELETE", key]); },
  };
  return {
    records, writes, requests,
    use(next) { version = next; },
    async route({url, method, headers, postData, postDataEntries}) {
      if (url.startsWith("https://giscus.app/")) {
        requests.push([url, method]);
        return new Response(`<!doctype html><textarea></textarea><script>
          parent.postMessage({giscus: {resizeHeight: 240}}, "*");
        </script>`, {headers: {"Content-Type": "text/html"}});
      }
      const path = new URL(url).pathname;
      if (path.startsWith("/v1/")) {
        const body = postData ?? (postDataEntries && Buffer.concat(
          postDataEntries.map(({bytes}) => Buffer.from(bytes, "base64"))));
        const response = await worker.fetch(new Request(url, {method, headers, body}), {SYNC});
        requests.push([path, method, response.status]);
        return response;
      }
      requests.push([path, method]);
      const file = path.slice("/workbook/".length);
      let body;
      if (file === "index.html" || file === "sheet.html" || file === "blank.html") {
        const sheet = file === "sheet.html";
        const old = version === "old";
        const config = {site: {id, title: "Test workbook"}, modules: {...(sheet && comments && {comments}), exercises: {
          documents: ["sheet.tex"], ...(sync && {sync: {endpoint: origin}}),
          ...(feedback && {feedback: workbookFeedback}), ...(review && {reviewLabels: ["pr:f*"]}), ...options,
        }}};
        const script = old ? "progress.js" : "tex-site/exercises/exercises.js";
        const css = old ? "progress.css" : "tex-site/exercises/exercises.css";
        body = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Test sheet</title>
          ${sheet ? `<meta name="tex-site:source" content="${options.tutor ? "20261218T120000--test.tex" : "sheet.tex"}">
          <meta name="workbook-chapter" content="${overview ? "Overview" : "1"}">
          <link rel="alternate" type="text/plain" href="sheet.txt">` : ""}
          ${review && file === "index.html" ? `<meta name="tex-site:review-problems" content="${encode([["pr:four", ids[3]]])}">` : ""}
          ${sheet && overview && !old ? '<meta name="tex-site:exercises-no-reading-cards"><meta name="tex-site:exercises-no-hints">' : ""}
          ${file === "blank.html" ? "" : `<script type="application/json" id="tex-site-config">${JSON.stringify(config)}</script>
          <link rel="stylesheet" href="${css}">
          ${sheet && comments ? '<script src="tex-site/comments/comments.js" defer></script>' : ""}
          ${old && sheet && feedback ? '<script src="reference-preview.js" defer></script>' : ""}
          <script src="${script}" defer></script>`}</head>
          <body>${sheet ? sheetMarkup(review, itemLinks, options.tutor) : file === "index.html"
            ? `<div id="content"><h1 class="title">Test index</h1>${table ? '<table id="myTable"><tbody></tbody></table>' : indexLinks(old)}${review ? flowchart : ""}</div>${old ? oldPanel : ""}` : ""}</body></html>`;
      } else if (file === "unmarked.html") {
        body = '<!DOCTYPE html><title>Other page</title><header id="title-block-header"></header><p>Unrelated prose.</p>';
      } else if (file === "sheet.txt") {
        body = sheetSource;
      } else if (file === "tex-site/comments/comments.js") {
        body = await readFile(new URL("../comments/comments.js", moduleDirectory));
      } else if (file.startsWith("tex-site/exercises/")) {
        const asset = file.slice("tex-site/exercises/".length);
        if (!["exercises.js", "exercises.css", "sync.js", "feedback.js", "tutor.js", "worker/wordlist.txt"].includes(asset)) {
          return new Response(null, {status: 404});
        }
        body = await readFile(new URL(asset, moduleDirectory));
      } else if (["progress.js", "progress.css", "progress-sync.js", "feedback.js", "worker/wordlist.txt",
        "reference-preview.js"].includes(file)) {
        body = await readFile(new URL(file, referenceDirectory), "utf8");
        if (file === "progress.js") {
          body = body.replace(/const SYNC_ENDPOINT = "[^"]*";/, `const SYNC_ENDPOINT = "${sync ? origin : ""}";`);
        }
      } else {
        return new Response(null, {status: 404});
      }
      const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" :
        file.endsWith(".html") ? "text/html" : "text/plain";
      const responseHeaders = {"Content-Type": type, "Cache-Control": "no-store"};
      if ((options.shared || options.tutor) && file === "sheet.html") {
        responseHeaders["Content-Security-Policy"] = "script-src 'self'; frame-src https://giscus.app";
      }
      return new Response(body, {headers: responseHeaders});
    },
  };
}

export const instrument = `{
  window.storageCalls = [];
  for (const method of ["getItem", "setItem", "removeItem"]) {
    const original = Storage.prototype[method];
    Storage.prototype[method] = function (key, ...args) {
      window.storageCalls.push([method, key]);
      return original.call(this, key, ...args);
    };
  }
  window.downloads = [];
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) window.downloads.push(fetch(this.href).then(async response => ({
      name: this.download, contents: await response.text(),
    })));
  };
  window.importBackup = backup => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([JSON.stringify(backup)], "progress.json"));
    const file = document.querySelector(".progress-panel input[type=file]");
    file.files = transfer.files;
    file.dispatchEvent(new Event("change"));
  };
}`;

export const stamp = key => namespace + "sync-timestamp:" + key;
export const keyFor = (family, id) => namespace + family + ":" + id;
export const backupKey = namespace + "sync-backup:replaced";
