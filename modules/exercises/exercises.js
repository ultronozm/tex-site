/*! tex-site | MIT License | https://github.com/ultronozm/tex-site */
(() => {
  "use strict";

  const statementLimit = 4096;
  const encoder = new TextEncoder();
  const normalizeStatement = text => text.replace(/\s+/g, " ").trim();

  function statementHash(text) {
    // Match existing snapshots, including the hash of text beyond the saved excerpt.
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    }
    return hash >>> 0;
  }

  const isRecord = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
  const validId = id => typeof id === "string" && id.length > 0;
  const validNote = text => typeof text === "string" && Boolean(text.trim());

  function validSnapshot(record) {
    return isRecord(record) &&
      ["title", "number", "tag", "statement"].every(field => typeof record[field] === "string") &&
      encoder.encode(record.statement).length <= statementLimit &&
      (record.overflowHash === undefined ||
        (Number.isInteger(record.overflowHash) && record.overflowHash >= 0 &&
          record.overflowHash <= 0xffffffff));
  }

  function validBackup(backup) {
    const records = (value, valid) => value === undefined ||
      (isRecord(value) && Object.entries(value).every(([id, record]) => validId(id) && valid(record)));
    return isRecord(backup) && backup.version === 1 &&
      Array.isArray(backup.done) && backup.done.every(validId) &&
      records(backup.solutions, validNote) && records(backup.snapshots, validSnapshot);
  }

  function statementChanged(text, snapshot) {
    const current = normalizeStatement(text);
    return snapshot.overflowHash === undefined
      ? current !== normalizeStatement(snapshot.statement)
      : statementHash(current) !== snapshot.overflowHash;
  }

  function makeSnapshot(title, number, statement) {
    const bytes = encoder.encode(statement);
    const snapshot = {title, number, tag: "", statement};
    if (bytes.length > statementLimit) {
      // The excerpt can end in the middle of a UTF-8 character.
      snapshot.statement = new TextDecoder().decode(bytes.subarray(0, statementLimit), {stream: true}).trimEnd();
      snapshot.overflowHash = statementHash(normalizeStatement(statement));
    }
    return snapshot;
  }

  function escapeHtml(text) {
    const entities = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"};
    return text.replace(/[&<>"']/g, character => entities[character]);
  }

  function inlineMarkdown(source) {
    const literals = [];
    // Protect code and math before looking for emphasis. Every literal is escaped.
    const text = source.replace(/\0/g, "�").replace(
      /`([^`\n]+)`|(\\\([^\n]+?\\\)|\$(?:\\.|[^$\\\n])+\$)|\\\$/g,
      (_, code, math) => {
        let literal = "$";
        if (code !== undefined) literal = "<code>" + escapeHtml(code) + "</code>";
        if (math) literal = '<span class="tex-site-exercise-math">' + escapeHtml(math) + "</span>";
        literals.push(literal);
        return "\0" + (literals.length - 1) + "\0";
      });

    const restore = value => escapeHtml(value).replace(/\0(\d+)\0/g, (_, index) => literals[index]);
    let html = "";
    let end = 0;
    for (const match of text.matchAll(/\*\*(.+?)\*\*|__(.+?)__|\*([^*\n]+)\*|(?<!\w)_([^_\n]+)_(?!\w)/g)) {
      const [token, bold, strong, italic, emphasis] = match;
      const tag = bold || strong ? "strong" : "em";
      html += restore(text.slice(end, match.index)) +
        "<" + tag + ">" + restore(bold ?? strong ?? italic ?? emphasis) + "</" + tag + ">";
      end = match.index + token.length;
    }
    return html + restore(text.slice(end));
  }

  function renderMarkdown(source) {
    const blocks = [];
    let paragraph = [];
    let list;
    let code;
    function flush() {
      if (paragraph.length) blocks.push("<p>" + inlineMarkdown(paragraph.join(" ")) + "</p>");
      if (list) blocks.push("</" + list + ">");
      paragraph = [];
      list = undefined;
    }
    for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
      if (line.trim() === "```") {
        flush();
        if (code) blocks.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>");
        code = code ? undefined : [];
      } else if (code) {
        code.push(line);
      } else if (!line.trim()) {
        flush();
      } else {
        const item = /^\s*([-*+]|\d{1,9}\.)\s+(.+)$/.exec(line);
        if (!item) {
          if (list) flush();
          paragraph.push(line.trim());
          continue;
        }
        const kind = item[1].endsWith(".") ? "ol" : "ul";
        if (list !== kind) {
          flush();
          const start = kind === "ol" ? ' start="' + Number.parseInt(item[1], 10) + '"' : "";
          blocks.push("<" + kind + start + ">");
          list = kind;
        }
        blocks.push("<li>" + inlineMarkdown(item[2]) + "</li>");
      }
    }
    flush();
    if (code) blocks.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>");
    return blocks.join("");
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {escapeHtml, renderMarkdown, makeSnapshot, statementChanged, validSnapshot, validBackup};
    return;
  }

  function readJson(text) {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  function availableStorage() {
    try {
      const storage = window.localStorage;
      const probe = "tex-site:probe:" + Math.random();
      storage.setItem(probe, "");
      storage.removeItem(probe);
      return storage;
    } catch {
      return null;
    }
  }

  function createProgress(storage, siteId) {
    const done = siteId + ":done:";
    const solution = siteId + ":solution:";
    const statement = siteId + ":statement:";
    const prefixes = [done, solution, statement];

    const isDone = ids => ids.some(id => storage.getItem(done + id) !== null);
    function note(ids) {
      for (const id of ids) {
        const text = storage.getItem(solution + id);
        if (!validNote(text)) continue;
        const snapshot = readJson(storage.getItem(statement + id));
        return {text, snapshot: validSnapshot(snapshot) ? snapshot : null};
      }
      return {text: "", snapshot: null};
    }

    function write(changes) {
      const applied = [];
      try {
        for (const [key, value] of changes) {
          const previous = storage.getItem(key);
          if (previous === value) continue;
          if (value === null) storage.removeItem(key);
          else storage.setItem(key, value);
          applied.push([key, previous]);
        }
      } catch (error) {
        // Restore paired records if a write hits the browser's storage limit.
        for (const [key, previous] of applied.reverse()) {
          if (previous === null) storage.removeItem(key);
          else storage.setItem(key, previous);
        }
        throw error;
      }
    }

    function stageNote(changes, [id, ...aliases], text, snapshot) {
      for (const alias of aliases) {
        changes.set(solution + alias, null);
        changes.set(statement + alias, null);
      }
      changes.set(solution + id, text);
      changes.set(statement + id, text && snapshot ? JSON.stringify(snapshot) : null);
    }

    function exportBackup() {
      const backup = {version: 1, done: [], solutions: Object.create(null)};
      const snapshots = Object.create(null);
      const keys = Array.from({length: storage.length}, (_, index) => storage.key(index)).sort();
      for (const key of keys) {
        if (key?.startsWith(done) && validId(key.slice(done.length))) {
          backup.done.push(key.slice(done.length));
        }
        if (!key?.startsWith(solution)) continue;
        const id = key.slice(solution.length);
        const {text, snapshot} = note([id]);
        if (!validId(id) || !text) continue;
        backup.solutions[id] = text;
        if (snapshot) snapshots[id] = snapshot;
      }
      if (Object.keys(snapshots).length) backup.snapshots = snapshots;
      return backup;
    }

    function importBackup(backup, exercises) {
      const changes = new Map(backup.done.map(id => [done + id, "1"]));
      const notes = new Map(Object.entries(backup.solutions ?? {}));
      const snapshots = new Map(Object.entries(backup.snapshots ?? {}));
      for (const {ids} of exercises) {
        const found = ids.find(id => notes.has(id));
        if (!found) continue;
        stageNote(changes, ids, notes.get(found), snapshots.get(found));
        ids.forEach(id => notes.delete(id));
      }
      for (const [id, text] of notes) stageNote(changes, [id], text, snapshots.get(id));
      write(changes);
    }

    return {
      isDone, note, exportBackup, importBackup,
      toggle(ids) {
        write(new Map(isDone(ids) ? ids.map(id => [done + id, null]) : [[done + ids[0], "1"]]));
      },
      save(ids, text, snapshot) {
        const changes = new Map();
        stageNote(changes, ids, validNote(text) ? text : null, snapshot);
        write(changes);
      },
      clear(exercises) {
        write(new Map(exercises.flatMap(({ids}) => ids.flatMap(id => prefixes.map(prefix => [prefix + id, null])))));
      },
    };
  }

  function sourceText(node, heading, mathSources) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent.replace(/\s+/g, " ");
    if (node.nodeType !== Node.ELEMENT_NODE || node === heading) return "";
    const math = mathSources.get(node);
    if (math) return math.display ? "\\[" + math.math + "\\]" : "\\(" + math.math + "\\)";
    if (node.matches(".math") && !node.firstElementChild) return node.textContent;
    if (node.matches("br")) return "\n";
    const text = Array.from(node.childNodes, child => sourceText(child, heading, mathSources)).join("");
    return node.matches("p, li, blockquote, div") ? text + "\n\n" : text;
  }

  function findExercises() {
    const mathSources = new WeakMap();
    for (const item of window.MathJax?.startup?.document?.math ?? []) {
      if (item.typesetRoot) mathSources.set(item.typesetRoot, item);
    }
    const title = document.querySelector("h1.title");
    const pageTitle = title ? sourceText(title, null, mathSources).trim() : document.title;
    const exercises = [];
    for (const block of document.querySelectorAll("div[id][data-tex-kind][data-progress-ids]")) {
      const ids = readJson(block.dataset.progressIds);
      if (!Array.isArray(ids) || !ids.length || !ids.every(validId)) continue;
      const heading = block.querySelector(":scope > p:first-of-type > strong:first-child");
      const number = block.dataset.texNumber ?? "";
      const label = heading?.textContent.trim() || [block.dataset.texKind, number || block.id].join(" ");
      const statement = sourceText(block, heading, mathSources).replace(/^\s*\.\s*/, "").trim();
      exercises.push({block, ids: [...new Set(ids)], label, statement, pageTitle, number});
    }
    return exercises;
  }

  let mathDocument;
  let rendering = Promise.resolve();
  function typesetPreview(preview, current) {
    const formulas = preview.querySelectorAll(".tex-site-exercise-math");
    if (!formulas.length) return;
    rendering = rendering.then(async () => {
      const mj = window.MathJax;
      await mj?.startup?.promise;
      const main = mj?.startup?.document;
      const engine = mj?._?.mathjax?.mathjax;
      if (!main?.inputJax[0] || !engine || !current()) return;
      // User TeX uses a separate input jax with no HTML or dynamic package loading.
      mathDocument ??= engine.document(document, {
        InputJax: new main.inputJax[0].constructor({
          macros: mj.config?.tex?.macros ?? mj.tex?.macros ?? {},
          packages: ["base", "ams", "configmacros", "noundefined"],
        }),
        OutputJax: main.outputJax,
      });
      for (const formula of formulas) {
        if (!current()) return;
        const raw = formula.textContent;
        const tex = raw.startsWith("$") ? raw.slice(1, -1) : raw.slice(2, -2);
        try {
          const result = await engine.handleRetriesFor(() => mathDocument.convert(tex, {display: false}));
          if (!current()) return;
          result.removeAttribute("id");
          result.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
          formula.replaceChildren(result);
        } catch {
          // Keep the printable TeX source for any formula that fails.
        }
      }
      const sheet = main.outputJax.styleSheet(mathDocument);
      if (sheet && !sheet.isConnected) document.head.append(sheet);
    }).catch(() => {});
  }

  function element(tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  function button(text) {
    const node = element("button", text);
    node.type = "button";
    return node;
  }

  function addEditor(exercise, progress, refresh) {
    const {block, ids, label, statement, pageTitle, number} = exercise;
    const area = element("div");
    area.className = "tex-site-exercise-controls";
    const done = button("Done");
    done.setAttribute("aria-label", "Mark " + label + " as done");
    const editor = element("details");
    editor.append(element("summary", "Notes / solution"));
    const form = element("form");
    const field = element("label", "Notes for " + label);
    const input = element("textarea");
    input.rows = 4;
    field.append(input);
    const preview = element("div");
    preview.className = "tex-site-exercise-preview mathjax_ignore";
    preview.setAttribute("role", "region");
    preview.setAttribute("aria-label", "Notes preview");
    const notice = element("p", "Statement changed since your note.");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    const toggleStatus = element("span");
    toggleStatus.setAttribute("role", "status");
    const save = element("button", "Save note");
    save.type = "submit";
    const status = element("span");
    status.setAttribute("role", "status");
    form.append(field, preview, save, status);
    editor.append(form);
    area.append(done, toggleStatus, notice, editor);
    block.append(area);

    let saved = "";
    let timer;
    function updatePreview() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!editor.open) return;
        const value = input.value;
        // renderMarkdown emits a fixed set of tags and escapes all user text.
        preview.innerHTML = renderMarkdown(value);
        typesetPreview(preview, () => editor.open && input.value === value);
      }, 120);
    }

    editor.addEventListener("toggle", updatePreview);
    input.addEventListener("input", () => {
      status.textContent = "";
      updatePreview();
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      try {
        progress.save(ids, input.value, makeSnapshot(pageTitle, number, statement));
        // Treat the submitted draft as saved when refresh reads the stored value.
        saved = input.value;
        refresh();
        status.textContent = input.value ? "Note saved." : "Note cleared.";
      } catch {
        status.textContent = "Could not save your note.";
      }
    });
    done.addEventListener("click", () => {
      try {
        progress.toggle(ids);
        refresh();
        toggleStatus.textContent = "";
      } catch {
        toggleStatus.textContent = "Could not update progress.";
      }
    });

    return doneState => {
      done.setAttribute("aria-pressed", doneState);
      const {text, snapshot} = progress.note(ids);
      notice.hidden = !snapshot || !statementChanged(statement, snapshot);
      if (input.value === saved && input.value !== text) {
        input.value = text;
        status.textContent = "";
        updatePreview();
      }
      saved = text;
    };
  }

  function addPanel(exercises, progress, refresh) {
    const panel = element("div");
    panel.className = "tex-site-exercise-panel";
    const count = element("p");
    count.setAttribute("role", "status");
    const tools = element("details");
    const exportButton = button("Export");
    const importButton = button("Import");
    const clearButton = button("Clear this page");
    const file = element("input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.hidden = true;
    const status = element("p");
    status.setAttribute("role", "status");
    tools.append(element("summary", "Exercise progress"), exportButton, importButton, clearButton, file, status);
    panel.append(count, tools);
    const header = document.querySelector("#title-block-header");
    if (header) header.after(panel);
    else exercises[0].block.before(panel);

    exportButton.addEventListener("click", () => {
      try {
        const json = JSON.stringify(progress.exportBackup(), null, 2) + "\n";
        const url = URL.createObjectURL(new Blob([json], {type: "application/json"}));
        const link = element("a");
        link.href = url;
        link.download = "exercise-progress.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        status.textContent = "";
      } catch {
        status.textContent = "Could not export progress.";
      }
    });
    importButton.addEventListener("click", () => file.click());
    file.addEventListener("change", async () => {
      const selected = file.files[0];
      if (!selected) return;
      file.value = "";
      let backup;
      try {
        backup = readJson(await selected.text());
        if (!validBackup(backup)) throw new Error("Invalid progress backup");
      } catch {
        status.textContent = "Could not read this progress file.";
        return;
      }
      try {
        progress.importBackup(backup, exercises);
        refresh();
        status.textContent = "Progress imported.";
      } catch {
        status.textContent = "Could not import progress into browser storage.";
      }
    });
    clearButton.addEventListener("click", () => {
      if (!window.confirm("Clear saved completion and notes for all exercises on this page?")) return;
      try {
        progress.clear(exercises);
        refresh();
        status.textContent = "Progress cleared for this page.";
      } catch {
        status.textContent = "Could not clear progress.";
      }
    });
    return done => { count.textContent = done + " of " + exercises.length + " done"; };
  }

  function init() {
    const config = readJson(document.getElementById("tex-site-config")?.textContent);
    const siteId = config?.site?.id;
    if (!validId(siteId) || !Object.hasOwn(config.modules ?? {}, "exercises")) return;
    const storage = availableStorage();
    if (!storage) return;
    const exercises = findExercises();
    if (!exercises.length) return;
    const progress = createProgress(storage, siteId);
    const editors = exercises.map(exercise => addEditor(exercise, progress, refresh));
    const setCount = addPanel(exercises, progress, refresh);
    function refresh() {
      const states = exercises.map(({ids}) => progress.isDone(ids));
      editors.forEach((update, index) => update(states[index]));
      setCount(states.filter(Boolean).length);
    }
    window.addEventListener("storage", event => {
      if (event.storageArea === storage) refresh();
    });
    window.addEventListener("pageshow", refresh);
    refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once: true});
  else init();
})();
