# Build and CLI reference

The [GitHub Action](../action.yml) and the local CLI run the same
build.  The [starter workflow](../templates/workflow.yml)
checks out full history and grants `contents: write` for the deploy push.
It groups concurrent runs by deploy branch.

## How a build works

### Carry forward the previous snapshot

An in-place build restores PDFs, HTML, aux files, `listing.json`, and
`tex-site/build.json` from the previous snapshot.  The CLI defaults to
`origin/deploy` if it exists.  The Action uses the remote-tracking ref for
its configured deploy branch.  Preview uses the previous `_site` instead.
Carry-forward skips paths tracked at `HEAD` or staged in the index, including
preview inputs.  This protects source assets such as tracked PDFs and HTML.
It checks that all selected top-level PDFs were restored.  The build strips
`\newlabel{tocindent...` lines from top-level aux files so `xr` skips layout
labels.

### Plan the build

The build reads `config.json` and the previous build metadata, then runs
the `build.before` hooks.  Eligible notes are tracked root-level `.tex`
and `.org` files, subject to `exclude` and the reserved `index.org`.
Preview stages the copied inputs in its temporary checkout.  The build
[removes old outputs](#remove-old-outputs) before selecting notes.

When [chapters](modules.md#chapters) is enabled, an in-place build checks
the chapter labels and LaTeX table before planning.  It reports stale files
in the step summary and continues with the existing sources.  When only rows
of the committed table change, the planner compares the old and new rows
note by note.  It selects a note that reads the table, or has no record, if
its own row changed or if its source names a changed row's stem or Denote
timestamp outside line-start `\externaldocument` declarations, as
`\chapnumber{20261125T001000}` does.  Notes that cite a renumbered note
through `xr` follow its aux file during the build.  When any other line of
the table changes, every note that reads it is selected.

The plan rebuilds all eligible notes when `--all` is set or when build
metadata is missing or differs in engine version (from `VERSION`), the
engine and module content hash, raw config hash, enabled module names,
exercise alias TSV hash, or the hashes of files listed in `build.elisp`.
The engine hash includes sorted paths and file bytes under `engine/`
and `modules/`, excluding VCS
administrative files and editor or filesystem junk.  A changed path matching
`build.rebuildAllOn` also triggers a full rebuild.

With `--since SHA`, the CLI compares the committed trees at `SHA` and
`HEAD`.  With `--since auto`, the base is the source commit recorded in the
previous snapshot.  That commit must be available locally and be an
ancestor of `HEAD`.  If there is no usable base, the CLI rebuilds all
eligible notes.  The Action defaults to `auto`, so changes from pushes
whose workflow runs were superseded can still reach the next snapshot.

After each successful TeX compile, the build reads `STEM.fdb_latexmk`.
It records a sorted list of Git-tracked source inputs inside the content
root as relative POSIX paths under `inputs["STEM.tex"]`.  In preview the
staged inputs count as tracked.  The list excludes the note's own
`.aux`, `.out`, `.toc`, `.bbl`, `.blg`, and `.log`, aux files belonging to
other TeX notes, the sources of notes that it imports through a line-start
`\externaldocument`, which `xr` opens only to check that they exist, and
untracked generated files.  The build retains records
for unchanged notes and drops records for notes that are no longer eligible.

Given a base commit or preview changes, the planner selects:

- Eligible notes whose source changed.
- Notes with a record containing a changed path, including a changed
  image, bibliography, class, package, or nested input read by latexmk.
- TeX notes without a record whose source contains the literal text
  `{stem}` for the basename of a changed `.tex` or `.bib` file.  A line-start
  `\externaldocument` importing a removed or excluded note also triggers a
  rebuild, even if the importer has a record.  Importers of notes that
  remain eligible are rebuilt during the build only if the note's aux file
  changes.  See [Compile and convert](#compile-and-convert).
- Every eligible note without a record if there is an unknown change.
  A changed path is unknown when it is neither an eligible note nor an
  input in any previous record and it matches no `build.ignore` glob.
  The default globs are `["*.md", ".github/**", "LICENSE*"]`.  They only
  affect this unknown-change rule.  If all notes have records, unknown
  changes add nothing to the plan.  Org notes have no latexmk records.

Without `--since`, an in-place build with matching metadata selects notes
with a missing PDF for TeX or missing HTML for Org.  Preview also compares
its inputs with those in the previous preview.  In every mode, the planner
adds notes named by `--force` or by the before hooks and retries previously
recorded failed notes that are still eligible.

### Remove old outputs

For each note listed in the previous metadata's `documents` array that is
no longer eligible, the build removes its untracked top-level `STEM.pdf`,
`STEM.html` and `STEM.aux`.  Other paths, including `STEM-reader/` and
tracked files, are preserved.

A fresh build from a clean source checkout clears old outputs from
snapshots that predate the `documents` array.  In the publishing workflow,
the composite Action accepts `fresh: true` in its `with` block.  Locally,
`tex-site build --fresh` uses the same mode.

### Compile and convert

The build runs `latexmk` and then Pandoc with Emacs postprocessing for each
selected TeX note, in sorted filename order.  It keeps the aux files of the
selected notes from the previous snapshot, so a note that cites another
reads its last aux file until that note is rebuilt.  Each compile starts
from the note's own aux file, with `latexmk -g`.  A retry starts clean,
with `latexmk -gg`.  After each note, the build strips its layout labels from
its aux file.  The `TEX_SITE_DOCUMENT_TIMEOUT` environment variable sets
the time limit in seconds for each TeX compile and each TeX-to-HTML
conversion.  The default is 1200 seconds.

Notes build in parallel, up to `--jobs` at once.  The default is the
`TEX_SITE_JOBS` environment variable, or else the number of CPUs.  Two
notes are related when either source contains the other's stem as a word,
as `\externaldocument{stem}` does.  Of two related notes, the one later in
sorted order starts only after the other has finished, so every note reads
the same aux files as in a build with `--jobs 1`.  The log prints each
note's output in sorted order, and the outputs do not depend on the number
of jobs.  `afterConvert` hooks run one at a time.

The build retries compile or conversion failures once after the first
pass.  Each compile records the aux files that the note imports through
line-start `\externaldocument` declarations, as they were when it started.
Notes that are not selected count as having read the aux files present at
the start of the build.  A cross-reference pass then rebuilds, in sorted
order, every eligible note that has not failed and that imports an aux file
changed since the note read it.  This includes notes that were not
selected, which the log lists.  The build repeats the pass until no
imported aux file has changed, or three passes have run.
`build.afterConvert` runs after each successful TeX compile and conversion.

If a TeX note still fails, the build restores its previous PDF and HTML
if available, or removes those generated outputs if there are no previous
copies.  It deletes the aux file after the final failed attempt.  The
build assembles [collection PDFs](modules.md#collection-pdf) from the
available sheets before exporting Org notes, up to `--jobs` books at once.
When the named book macros change, it exports all eligible Org notes to
refresh links and page counts.
It restores previous HTML for failed exports when available.

### Finish and check

1. The build copies the enabled browser assets to `tex-site/<module>/`
   and the default `tex.css` when needed.  A tracked custom `tex.css` takes
   precedence.
2. The build runs `build.after` hooks, then writes `listing.json` and
   `index.html` using the root `index.org` or the [engine template](../engine/index.org).
   It injects the assets for modules that opt into the index after export.
3. The build runs `build.final` hooks, then generates the TeX report for
   missing aux files and dangling cross-references.  It checks links to
   local files and HTML fragments with [check-site-links.py](../engine/check-site-links.py).
   The TeX report is warning-only.  Built-site link issues are warnings by
   default and fail the build with `--strict`.
4. The build writes [`tex-site/build.json`](html-contract.md#build-metadata)
   with the build identity, eligible notes, recorded inputs, and failures.
   The plan, warnings and failures appear in the Actions step summary or
   are printed locally.

### Deploy the snapshot in CI

The CLI resets the snapshot branch to the source `HEAD` and checks it
out.  It stages tracked changes and force-adds PDFs, HTML, aux files,
`listing.json`, `tex.css`, `tex-site/`, and files matched by
`build.deploy`.  Deploy adds `.nojekyll` at the repository root so Pages
serves the snapshot directly.  It commits changes as
`Deploy snapshot from <sha>` and force-pushes to `origin` when requested.

### Build exit statuses

| Status | Build result | Action | Preview |
| --- | --- | --- | --- |
| 0 | Completed successfully | Deploys and reports success | Replaces `_site/` |
| 1 | Completed with failures | Deploys and reports failure | Replaces `_site/` |
| 2 or higher | Stopped, for example after a failed `before` hook | Skips deployment | Keeps the previous `_site/` |

A snapshot or preview can contain new files alongside restored outputs
for failed notes.

## CLI reference

Run `bin/tex-site` from the engine checkout, or put its `bin/` directory
on `PATH` to use `tex-site` as shown below.  The CLI and every subcommand
accept `-h` or `--help`.  Put `--root ROOT` before or after a subcommand
to set the content directory.  It defaults to the current directory.

### build

```sh
tex-site build [--all] [--fresh] [--force FILE [FILE ...]] [--since SHA] [--previous REF] [--strict] [--jobs N]
```

Build in the content directory.

| Option | Effect and default |
| --- | --- |
| `--all` | Select every eligible note.  Off by default. |
| `--fresh` | Skip snapshot carry-forward and select every eligible note.  Equivalent to `--previous "" --all`.  Off by default. |
| `--force FILE [FILE ...]` | Add one or more existing top-level TeX or Org files by filename or stem, even if excluded or untracked.  Repeat the flag to add more.  Default is no explicit files. |
| `--since SHA` | Plan from changes since a Git commit or ref, or use `auto` for the previous snapshot's source commit.  Default is no base. |
| `--previous REF` | Carry forward from this local Git ref.  Default is `origin/deploy` if available.  Use `--previous ""` to skip Git carry-forward. |
| `--strict` | Fail on built-site link problems or unverified old IDs in new exercise alias rows.  Off by default. |
| `--jobs N`, `-j N` | Build up to N TeX notes and collection PDFs at once.  Defaults to the `TEX_SITE_JOBS` environment variable, or else the number of CPUs.  See [Compile and convert](#compile-and-convert). |

### deploy

```sh
tex-site deploy [--branch BRANCH] [--push] [--local]
```

CI-internal.  Requires `GITHUB_ACTIONS=true` or explicit `--local`.
Create a snapshot from an in-place build.  `--branch BRANCH` names the
branch, defaulting to `deploy`.  `--push` force-pushes it to `origin`.
Without `--push`, the command only updates the local branch.  Run deploy
from the intended source checkout with a clean index.  It leaves the
checkout on the snapshot branch.

### preview

```sh
tex-site preview [--all] [--port PORT] [--jobs N]
```

Build a local copy from tracked and unignored new files.  See the
[build exit statuses](#build-exit-statuses) for when the preview updates.
`--all` rebuilds every eligible note.  It is off by default.  `--jobs N`
works as for `build`.  `--port PORT`
serves the completed site via Python's HTTP server on the given port.
Without a port the command exits after building.

With the chapters module enabled, preview runs `tex-site chapters update`
in your working tree before copying inputs.  Stage new chapter notes before
previewing so the update can include them.

### chapters

```sh
tex-site chapters update
tex-site chapters check
```

Both commands require the [chapters module](modules.md#chapters).  The update
rewrites stale index labels and the generated LaTeX table and prints the
paths it changed.  The check reports stale files and exits with status 1 when
an update is needed.

### convert

```sh
tex-site convert FILE.tex
```

Compile and render an existing top-level TeX note in place.  Runs the
per-note `afterConvert` hook after successful conversion and copies
the site assets.  Use `build` or `preview` for the index and link checks.

### init

```sh
tex-site init
```

Copy [starter files](guide.md#set-up-in-the-browser) into a content
directory.  If any target already exists, the command stops before
copying files.

### check

```sh
tex-site check
```

Validate `config.json` and check for Pandoc 3.12 or later, Emacs 29 or
later, and a working `latexmk`.  A supported Pandoc version that differs
from the CI pin prints a warning and passes.  Returns 1 if validation
or a tool check fails.

## Action inputs

| Input | Default | Effect |
| --- | --- | --- |
| `root` | `.` | Content directory relative to the workspace. |
| `rebuild-all` | `false` | Pass `--all` when set to `true`. |
| `fresh` | `false` | Pass `--fresh` when set to `true`. |
| `force` | Empty | Space-separated filenames or stems for `--force`. |
| `deploy-branch` | `deploy` | Snapshot branch to restore from and update. |
| `since` | `auto` | Base for `--since`.  An empty value omits the option. |

The Action reads TeX Live settings from [config.json](config.md#latex),
installs TeX Live with caching, and installs Pandoc 3.12 and Emacs 29.4.
It runs the CLI from the selected Action checkout.
