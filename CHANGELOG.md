# Changelog

## Unreleased

- Add `emacs/tex-site-workbook.el`, an Emacs package for working through
  any workbook from a checkout: a sheet index from the guide, problem
  statements inserted into a file of solutions, and an agent-shell
  referee.  It generalizes the GRH workbook's `grh-workbook.el`, reading
  each workbook's title, site URL and referee instruction from
  `config.json`.

## 1.14.3 (2026-12-19)

- Tutor: Save and Cancel sit just under the paste field, above the
  preview rows, so they are visible without scrolling.

## 1.14.2 (2026-12-19)

- Fix a crash of the HTML converter when a reference's label number
  contains a character that XML escaping changes (for example the
  apostrophe of \(K5'\)): escaping no longer clobbers the match data.

## 1.14.1 (2026-12-18)

- Tutor: once every row of a pasted export is saved, the box empties and
  closes; a Cancel (or Clear) link empties it at any time.

## 1.14.0 (2026-12-18)

- Exercises can opt in to a **Tutor** control.  Copy or share a prompt for
  working through the sheet in a chat app, then paste the tutor's export to
  preview and save solutions and completion marks with Undo.

## 1.13.0 (2026-12-16)

- Build TeX notes in parallel, up to `--jobs N` at once for `build` and
  `preview`.  The default is `TEX_SITE_JOBS`, or else the number of CPUs.
  A note waits for every note earlier in sorted order whose stem it
  mentions or that mentions its stem, so it reads the same aux files as in
  a sequential build.  The log prints each note's output in sorted order.
  Collection PDFs are assembled in parallel too.
- Cross-reference passes follow aux files.  The build no longer deletes the
  aux files of selected notes first, and a pass rebuilds a note only when an
  aux file that it imports through `\externaldocument` has changed since
  the note read it.  This includes notes that were not selected: the
  importers of an edited note are rebuilt only if its aux file changes.
  The importers of a removed note are still selected when planning.  Input
  records leave out the sources of imported notes, which `xr` opens only to
  check that they exist.
- A change to `chapters.tex` that only changes rows selects the notes whose
  own rows changed and the notes that name a changed row's stem or Denote
  timestamp, as `\chapnumber{20261125T001000}` does.  Other changes to
  the table still rebuild every note that reads it.
- Compiles start from the note's own aux file (`latexmk -g`), which usually
  saves a pdflatex run.  Retries still start clean (`latexmk -gg`).  Pass
  `--reuse` to `engine/compile.sh` for the new behavior.
- Collection PDFs are reused when their sheet PDFs differ only in the dates
  and file identifier that pdfTeX writes on every run.
- The TeX link check reads each note's labels once, instead of once per
  importer.

## 1.12.1 (2026-12-16)

- A note that cites area numbers through `xr-hyper` without loading
  `chapters.tex` compiles again and prints them in full, as in “Problem
  ERH 7.2.1”.  The aux files now write the area marker with `\csname`, which
  gives `\relax` where it is undefined, instead of the undefined
  `\chapters@@number`.  Run `tex-site chapters update` to regenerate
  `chapters.tex`, then rebuild the PDFs of the area sheets so that their
  aux files use the new form.  The converter reads both forms.
- Tests: the Shared solutions row check ignores hidden buttons, whose zero
  boxes overlapped the toggle when it crossed the top of the viewport in
  CI.  The Chrome harness dismisses and records an unexpected dialog
  instead of hanging, as it did with Chrome before 133, which lacks
  `moveBefore` and asks before reloading a shared-solutions thread.

## 1.12.0 (2026-12-16)

- Keep a heading's LaTeX label on the HTML heading when it starts a
  layout environment such as `samepage` or `minipage`.  This restores
  section numbers in the heading and table of contents and lets stable
  tags find the heading.
- Print area labels only where a chapter is named.  In a sheet of
  `ERH 7`, sections, statements and equations read “§7.1” and
  “Problem 7.2.2”, and so do references to them from other `ERH` sheets.
  References from other areas and to chapters keep the code, as in
  “Problem TEN 3.2.1” and “Chapter ERH 7”.  PDFs and HTML agree.  Tag
  pages, search results and backlinks show these numbers beside the
  chapter's label.  Run `tex-site chapters update` to regenerate
  `chapters.tex`.  Sites without `LABEL_PREFIX` keep the same table.
- Exercises: a saved statement that differs from the current one only by
  these area codes does not count as a changed problem.

## 1.11.0 (2026-12-16)

- Publish several collection PDFs with `modules.chapters.books`.  Give each
  book its own Org index, cover and download link.  Incremental builds
  reuse unchanged books and their page counts.
- Give chapter groups independent numbering with the Org property
  `LABEL_PREFIX`.  Labels such as `TEN 3` carry through to HTML and PDFs.
- Merge same-origin exercise progress with `modules.exercises.importFrom`
  and pick up later edits on the next page load.  Preserve timestamps,
  deletions and replacement history, including history in older JSON backups.
  Count and skip damaged records without blocking sync.  Skip import
  silently when storage is blocked.
- Let readers remove an old site's local copy after confirmation in
  **Your progress…**.  Provider settings, API keys and sync codes are
  excluded from import.
- Route page comments and shared solutions by document with `overrides`
  so moved sheets can keep their original giscus threads.
- Show counts on Org guides with `modules.exercises.progressPages` and
  place **Continue** on a guide or a landing page.  Respect visits after
  the last edit and keep full catalogue titles in solution exports.

## 1.10.0 (2026-12-15)

- Add `modules.stable-tags.firstTag`: the lowest tag to allocate.  New
  tags continue after the highest registered tag or start there, whichever
  is later, so that sites can draw from disjoint blocks and their registries
  can later be merged.

## 1.9.0 (2026-12-14)

- Add optional `modules.exercises.shared` discussions for individual
  problems.  **Shared solutions** sits beside the reader's solution controls
  and toggles a giscus thread below them.  **Share my solution** copies a
  post with a CC BY 4.0 notice.  A one-line reminder appears after a local
  edit.  The `shared:` storage keys hold local copy dates and hashes.  The
  `tex-site-solution` query parameter identifies the problem on return from
  GitHub sign-in.

## 1.8.1 (2026-12-14)

- Keep `\cite[...]` pinpoints in the HTML.  Citeproc read suffixes such as
  "(4.1)", "p. 5" or "Section 4.2" as locators and dropped them for
  `thebibliography` entries; a Lua filter now keeps the text verbatim.
  Documents with a real bibliography are left to citeproc.

## 1.8.0 (2026-12-09)

- Keep the labels of `\item[...]` in enumerate and itemize lists (Pandoc
  drops them); they hang in the marker area as in the PDF.
- Exercises: a Dismiss link on the "problem has changed" notice records the
  current statement as the one the solution answers.

## 1.7.1 (2026-12-09)

- Sync: gzip a progress snapshot that would exceed the 256 KB upload limit,
  so long solutions keep syncing.  Smaller snapshots stay uncompressed, which
  older clients can still read.

## 1.7.0 (2026-12-04)

- Let sites attach per-statement links to the exercises toolbar with
  `data-item-links`.

## 1.6.0 (2026-12-03)

- Mark complete index counts with a gold star: outlined when ordinary
  exercises are complete and review problems remain, filled when every problem
  is done (this replaces the green dot).  Include review
  progress in the sheet header and accessible count names.  `reviewName` names
  the review tier.

## 1.5.0 (2026-12-03)

- Add `modules.exercises.aliases` to carry reader progress when exercises
  move between TeX files.
- Also write build warnings to the GitHub Actions job summary.

## 1.4.0 (2026-12-03)

- Add `modules.exercises.reviewLabels` to track review exercises separately
  from ordinary sheet, index, and flowchart completion counts.

## 1.3.1 (2026-12-02)

- Let stable tags load enabled browser modules and their configuration on
  `tags.html` with `listModules`.  This enables reference previews on the tag list.

## 1.3.0 (2026-12-02)

- Add opt-in stable tags with permanent citation pages, registry history checks,
  explicit allocation, and compatible exercise progress IDs.
- Add a workbook setup guide and a two-sheet example workbook checked in CI.
- Let the chapters module assemble the collection into a PDF with a cover,
  contents, and bookmarks, and supply book metadata to the Org index.
- Add opt-in site search with browser-side ranking and snippets, plus optional
  “Used in” backlinks that update across incremental builds.
- Preview chapters and backlinks with destination-sheet math macros, add a
  lazy giscus iframe transport, and let exercise counts follow chapter entries
  on the index.

## 1.2.0 (2026-12-02)

- Port the workbook's exercise tracking, including reading cards, hints,
  an index progress panel, local backups, optional encrypted sync, and
  optional AI feedback.  Preserve existing workbook storage and sync
  data with the original site ID and exercise IDs.  Reading cards and
  hint disclosures can be disabled for selected sheets.
- Let module manifests publish additional files for dynamic imports and
  runtime assets.
- Add `html.numberUnlabeled` to opt into LaTeX-style numbering of unlabeled
  theorem-like headings with supported counters.

## 1.1.0 (2026-12-02)

- Add the chapters module for numbering notes from an Org index and
  maintaining a LaTeX input that keeps the same numbers in offline builds.
- Let module manifests opt into loading their assets and configuration on
  the index page.

## 1.0.0 (2026-12-02)

First release.

- A GitHub Action that builds a repository of LaTeX and Org notes into a
  GitHub Pages site: a PDF and an HTML page for each LaTeX note, links
  between notes from `xr-hyper`, LaTeX's numbers on the web, and an index.
  Your repository names the tex-site version and never copies its code.
- Incremental builds: each run rebuilds the notes whose sources or inputs
  changed since the last deploy, retries failures, keeps the previous
  output of a note that fails, and prunes the output of removed notes.
- A local CLI with the same build: `tex-site preview`, `convert`, `init`
  and `check`.
- Opt-in modules: exercise tracking (per note), reference previews and
  comments.  Site hooks, site Emacs Lisp and site scripts extend a site
  without changing tex-site.
- Documentation for authors, coding agents and contributors, under the MIT
  License.
