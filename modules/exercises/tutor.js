const defaultInstruction = String.raw`You are a Socratic tutor for a mathematician working through one exercise sheet.
First fetch the LaTeX source at the address below. If you cannot, say so and stop; do not reconstruct the sheet from memory. The source marks the end of each problem with a line "% End problem: <key>"; the web page links to the sheets it cites. If you can read it, reply only with the sheet's title and the problems I have not solved (number and a few words each), and ask which one I want to work on.
Then, for the problem I choose:
- State it briefly in your own words, and recall the definitions and earlier results it uses.
- Ask what I would try. One question at a time; wait for my answer.
- Do not give the solution. If I am stuck, offer hints in increasing strength, asking before each: a nudge; then the sheet's own hint (section "Hints" of the source), if there is one; then the key step.
- When I propose a step, say whether it is right. If it is not, point to the first problem with it, without fixing it for me.
- Treat the statements of the sheet and of the sheets it cites as given. If you are unsure whether something is true, say so.
- Keep replies short. Write mathematics in LaTeX with the delimiters this chat renders.
- When I say I am done with a problem, write my solution following my argument and list any step I left unjustified.
When I write "export", reply with one fenced code block and nothing after it, in exactly this form, covering every problem I worked on in this conversation:
%% tutor-export SHEET
%% problem KEY NUMBER solved
(my solution: plain text with LaTeX, inline math in \( \) and displays in \[ \]; no Markdown headings, no code fences, no lines beginning with %%)
%% problem KEY NUMBER draft
(what I have so far)
%% end COUNT
Use "solved" only if I completed the argument, "draft" otherwise. SHEET is the sheet id given below; KEY and NUMBER are copied exactly from the list below; COUNT is the number of problems in the block. Do not include problems I did not work on in this conversation.`;

const headerMarker = /^\s*%+\s*tutor-export\s+(\S+)\s*$/i;
const problemMarker = /^\s*%+\s*problem\s+(\S+)(?:\s+(\d+(?:\.\d+)*))?\s+(solved|draft)\s*$/i;
const endMarker = /^\s*%+\s*end\s+(\d+)\s*$/i;
const fence = /^\s*`{3,}(?:[ \t]*[\w.+-]+)?\s*$/;
const exportLimit = 256 * 1024;

function looksTypeset(text) {
  return !/[\\$]/.test(text) && /(?:(?![\x00-\x7f])\p{Sm}|[\u{1d400}-\u{1d7ff}])/u.test(text);
}

export function parseTutorExport(input, sheetId, problems) {
  const fail = message => ({rows: [], message});
  if (input.length > exportLimit || new TextEncoder().encode(input).length > exportLimit) {
    return fail("The export exceeds 256 KiB.  Export fewer problems at a time.");
  }
  const lines = input.replace(/\r\n?/g, "\n").replace(/[\u00a0\u202f]/g, " ").split("\n")
    .filter(line => !fence.test(line));
  const start = lines.findIndex(line => headerMarker.test(line));
  if (start < 0) return fail("No tutor export found.  Copy the code block that begins with %% tutor-export.");
  const exportedSheet = lines[start].match(headerMarker)[1];
  if (exportedSheet !== sheetId) return fail("This export is for another sheet: " + exportedSheet + ".");

  const keys = new Map(problems.flatMap(problem =>
    problem.tag ? [[problem.label, problem], [problem.tag, problem]] : [[problem.label, problem]]));
  const tags = new Map(problems.filter(problem => problem.tag).map(problem => [problem.tag.toUpperCase(), problem]));
  const numbers = new Map(problems.filter(problem => problem.number).map(problem => [problem.number, problem]));
  const entries = new Map();
  let found = 0, expected, marker, body = [];
  function finishRow() {
    if (!marker) return;
    found++;
    const [, key, number, status] = marker;
    const text = body.join("\n").replace(/^(?:[^\S\n]*\n)+|(?:\n[^\S\n]*)+$/g, "");
    const warnings = [];
    const named = keys.get(key) ?? tags.get(key.toUpperCase());
    const numbered = numbers.get(number);
    const problem = named ?? numbered;
    if (named && numbered && named !== numbered) {
      warnings.push("Key says " + named.number + ", number says " + numbered.number +
        ": check which problem this is");
    } else if (!named) {
      warnings.push(numbered ? "Unknown key " + key + ".  Matched by problem number." :
        "No problem on this sheet matches " + key + ".");
    }
    if (looksTypeset(text)) {
      warnings.push("This looks like copied typeset text, not LaTeX.  Use the copy button on the code block.");
    }
    const identity = named?.tag && key.toUpperCase() === named.tag.toUpperCase() ? named.tag : key;
    if (entries.delete(identity)) warnings.push("This key appears more than once.  The last entry is shown.");
    entries.set(identity, {key, number, status: status.toLowerCase(), text: text.trim() ? text : "", problem, warnings});
  }

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    const end = line.match(endMarker);
    if (end || headerMarker.test(line)) {
      if (end) expected = end[1].replace(/^0+(?=\d)/, "");
      break;
    }
    const next = line.match(problemMarker);
    if (next) {
      finishRow();
      marker = next;
      body = [];
    } else if (marker) body.push(line);
  }
  finishRow();
  const rows = new Map();
  for (const row of entries.values()) {
    const identity = row.problem ?? row.key;
    if (rows.delete(identity)) row.warnings.push("This problem appears more than once.  The last entry is shown.");
    rows.set(identity, row);
  }
  const result = Array.from(rows.values());
  if (expected !== String(found)) {
    if (result.length) result.at(-1).incomplete = true;
    return {rows: result, message: "The export looks cut off: " +
      (expected ?? "an unknown number of") + " problems expected, " + found + " found."};
  }
  return {rows: result, message: ""};
}

function makePrompt(instruction, title, sheetId, problems, done, source) {
  const page = new URL(location.href);
  page.search = "";
  page.hash = "";
  const roster = problems.map(({tag, label, number, ids}) =>
    [tag || label, number, ids.some(id => done.has(id)) ? "solved" : "open"].join(" "));
  const mapping = problems.some(problem => !problem.tag) ?
    ["For an untagged problem, use its LaTeX label as KEY.  Its end marker may include the source filename before the label."] : [];
  return [instruction, "", "Sheet title: " + title, "Sheet id: " + sheetId, "Page URL: " + page.href,
    "Source URL: " + source.href, ...mapping, "Problems (key, number, status):", ...roster].join("\n");
}

export function startTutor({toggle, panel, make, solutionLink, copyText, problems, sheetId, title,
  instruction = defaultInstruction, progress}) {
  const menu = make("div", "feedback-menu");
  const copy = solutionLink("Copy tutor prompt");
  const share = solutionLink("Share tutor prompt…");
  const paste = solutionLink("Paste from tutor");
  const promptText = make("textarea", "tutor-prompt");
  promptText.setAttribute("aria-label", "Tutor prompt");
  promptText.readOnly = true;
  promptText.hidden = true;
  const notice = make("p", "tutor-notice");
  notice.setAttribute("role", "status");
  const unavailable = make("p", "tutor-notice");
  unavailable.id = "tutor-storage-notice";
  const form = make("div", "tutor-import");
  form.hidden = true;
  const label = make("label", "", "Paste the tutor's export here");
  const input = make("textarea", "");
  input.id = "tutor-export";
  label.htmlFor = input.id;
  const error = make("p", "tutor-notice");
  error.setAttribute("role", "status");
  const list = make("ul", "tutor-rows");
  const save = solutionLink("Save");
  save.hidden = true;
  const cancel = solutionLink("Clear");
  const outcome = make("span", "");
  outcome.setAttribute("role", "status");
  const undo = solutionLink("Undo");
  undo.hidden = true;
  // Save and Cancel sit above the rows, so they stay in view however many
  // problems the export has.
  const actions = make("div", "tutor-actions");
  actions.append(save, " ", cancel);
  form.append(label, input, error, actions, list);
  menu.append(copy);
  if (typeof navigator.share === "function") menu.append(share);
  menu.append(paste);
  panel.replaceChildren(menu, unavailable, notice, promptText, form, outcome, " ", undo);
  function storageUnavailable() {
    paste.disabled = true;
    unavailable.textContent = "Browser storage is unavailable.  The prompt omits your progress.";
    paste.setAttribute("aria-describedby", unavailable.id);
  }
  if (!progress) storageUnavailable();

  function show(open) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  }
  show(true);
  toggle.addEventListener("click", () => show(panel.hidden));
  panel.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    show(false);
    toggle.focus();
  });
  paste.addEventListener("click", () => {
    form.hidden = false;
    input.focus();
  });
  function prompt() {
    const source = document.querySelector('link[rel=alternate][type="text/plain"]');
    if (!source) {
      notice.textContent = "No plain-text source is available for this sheet.";
      return;
    }
    let done;
    try {
      done = progress?.readDone();
    } catch {
      storageUnavailable();
    }
    return makePrompt(instruction, title(), sheetId, problems, done ?? new Set(), source);
  }
  copy.addEventListener("click", async () => {
    const text = prompt();
    if (!text) return;
    if (await copyText(text)) {
      promptText.hidden = true;
      notice.textContent = "Tutor prompt copied.";
    } else {
      promptText.value = text;
      promptText.hidden = false;
      promptText.focus();
      promptText.select();
    }
  });
  share.addEventListener("click", async () => {
    const text = prompt();
    if (!text) return;
    try {
      await navigator.share({text});
    } catch (failure) {
      if (failure.name !== "AbortError") notice.textContent = "Could not share the prompt.  You can copy it.";
    }
  });
  if (!progress) return;

  const {storage, prefix, solutionPrefix, snapshotPrefix, requireSolutionKey,
    readDone, readSolution, saveSolution, writeProgress, refresh} = progress;
  let rows = [];
  let changes = [];
  const updateSave = () => { save.disabled = !rows.some(row => row.checkbox.checked); };
  function renderRows(reset = false) {
    const required = storage.getItem(requireSolutionKey) === "1";
    list.replaceChildren();
    for (const row of rows) {
      const {problem, text, status, warnings} = row;
      const selected = row.checkbox?.checked;
      const saved = problem ? readSolution(problem.ids) : "";
      const replacing = Boolean(text && saved && text !== saved);
      const state = replacing ? "replaces your saved solution" : text && !saved ? "new" : "unchanged";
      const checkbox = make("input", "");
      checkbox.type = "checkbox";
      checkbox.disabled = !problem?.editor;
      checkbox.checked = !checkbox.disabled && (reset
        ? !replacing && !warnings.length && !row.incomplete && (text !== "" || status === "solved")
        : Boolean(selected));
      Object.assign(row, {checkbox, saved});
      const number = problem?.number || row.number || row.key;
      const excerpt = text.length > 100 ? text.slice(0, 100) + "…" : text;
      const item = make("li", "tutor-row");
      const summary = make("label", "");
      summary.append(checkbox, number + " · " + status + " · " + text.length + " characters · " + state);
      item.append(summary);
      if (excerpt) item.append(make("p", "tutor-excerpt", excerpt));
      if (replacing) {
        const compare = make("details", "");
        compare.append(make("summary", "", "Compare solutions"), make("p", "", "Saved solution"),
          make("pre", "", saved), make("p", "", "Tutor export"), make("pre", "", text));
        item.append(compare);
      }
      const messages = [...warnings];
      if (row.notice) messages.push(row.notice);
      if (problem && !text && !saved && status === "solved" && required) {
        messages.push("Write a solution before marking this problem solved.");
      }
      for (const message of messages) item.append(make("p", "tutor-notice", message));
      list.append(item);
    }
    save.hidden = !rows.length;
    cancel.textContent = rows.length ? "Cancel" : "Clear";
    updateSave();
  }

  input.addEventListener("input", () => {
    const result = input.value ? parseTutorExport(input.value, sheetId, problems) : {rows: [], message: ""};
    rows = result.rows;
    error.textContent = result.message;
    updatePreview(true);
  });
  list.addEventListener("change", updateSave);

  // Empty the box and its preview, and close it.
  function clearImport() {
    input.value = "";
    rows = [];
    error.textContent = "";
    list.replaceChildren();
    save.hidden = true;
    form.hidden = true;
  }
  cancel.addEventListener("click", () => {
    clearImport();
    paste.focus();
  });

  function updatePreview(reset) {
    try {
      renderRows(reset);
    } catch {
      error.textContent = "Could not read your browser storage.";
      list.replaceChildren();
      save.hidden = true;
    }
  }

  save.addEventListener("click", () => {
    let solutions = 0, marked = 0, blocked = 0, failed = false;
    const batch = [];
    try {
      const done = readDone();
      const required = storage.getItem(requireSolutionKey) === "1";
      for (const row of rows.filter(row => row.checkbox.checked)) {
        const {problem: {ids, editor}, text, status} = row;
        const saved = readSolution(ids);
        row.notice = "";
        const dirty = editor.hasUnsavedEdits();
        if (dirty || saved !== row.saved) {
          row.notice = dirty ? "Save or close your open solution editor first." :
            "Your saved solution changed.  Review it before importing.";
          row.checkbox.checked = false;
          blocked++;
          continue;
        }
        const mark = status === "solved" && (!required || text || saved);
        const markKey = prefix + ids[0];
        const keys = text ? ids.flatMap(id => [solutionPrefix + id, snapshotPrefix + id]) : [];
        if (mark) keys.push(markKey);
        const before = keys.map(key => ({key, value: storage.getItem(key)}));
        let solutionSaved = false;
        try {
          if (text) {
            saveSolution(ids, text, editor.captureStatement());
            solutionSaved = true;
          }
          if (mark) {
            writeProgress(markKey, "1");
            if (!ids.some(id => done.has(id))) marked++;
          }
          row.checkbox.checked = false;
          row.imported = true;
        } catch {
          solutionSaved ||= Boolean(text && saved !== text && readSolution(ids) === text);
          row.notice = "Could not finish saving this problem.";
          failed = true;
        } finally {
          if (solutionSaved) solutions++;
          const records = before.map(record => ({...record, applied: storage.getItem(record.key)}))
            .filter(({value, applied}) => value !== applied);
          if (records.length) batch.push({editor, records});
        }
        if (failed) break;
      }
    } catch {
      failed = true;
    }
    if (batch.length) changes = batch;
    undo.hidden = !changes.length;
    try { refresh(); } catch { failed = true; }
    outcome.textContent = solutions + " solutions saved, " + marked + " problems marked solved." +
      (blocked ? "  Review the skipped rows." : "") +
      (failed ? "  Could not finish saving in this browser." : "");
    // Close the box once every importable row is in; keep it while some
    // row was skipped, failed or left unchecked.
    if (!blocked && !failed && rows.every(row => row.imported || row.checkbox.disabled)) clearImport();
    else updatePreview();
  });

  undo.addEventListener("click", () => {
    let skipped = false, failed = false;
    changes = changes.filter(({editor, records}) => {
      try {
        if (editor.hasUnsavedEdits() || records.some(({key, applied}) => storage.getItem(key) !== applied)) {
          skipped = true;
          return true;
        }
        // Free space before restoring replaced solutions or their aliases.
        const remaining = records.filter(({value, applied}) => value !== applied);
        for (const {key, value} of remaining.filter(record => record.value === null)) writeProgress(key, value);
        for (const {key, value} of remaining.filter(record => record.value !== null)) writeProgress(key, value);
        return false;
      } catch {
        // Keep a partial undo retryable by treating restored keys as complete.
        for (const record of records) {
          try {
            if (storage.getItem(record.key) === record.value) record.applied = record.value;
          } catch { break; }
        }
        failed = true;
        return true;
      }
    });
    try { refresh(); } catch { failed = true; }
    undo.hidden = !changes.length;
    outcome.textContent = failed ? "Could not finish undoing in this browser." :
      skipped ? "Some rows could not be undone because their solutions or marks changed." : "Tutor import undone.";
    for (const row of rows) {
      if (row.checkbox) row.checkbox.checked = false;
      row.imported = false;
    }
    updatePreview();
  });
}
