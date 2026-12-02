# Build and CLI reference

The [composite Action](../action.yml) and the local CLI run the same
engine against a content directory.  The [starter workflow](../templates/workflow.yml)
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

Read `config.json` and the previous build metadata, then run the
`build.before` hooks.  Eligible notes are tracked root-level `.tex` and
`.org` files, subject to `exclude` and the reserved `index.org`.
Preview stages the copied inputs in its temporary checkout.  For each note
listed in the previous metadata's `documents` array that is no longer
eligible, the build removes its untracked top-level `STEM.pdf`,
`STEM.html`, and `STEM.aux`.  Other paths, including `STEM-reader/` and
tracked files, are preserved.  For snapshots that predate the `documents`
array, use a fresh build from a clean source checkout to clear old outputs.

The plan rebuilds all eligible notes when `--all` is set or when build
metadata is missing or differs in engine version (from `VERSION`), the
engine and module content hash, raw config hash, enabled module names, or
the hashes of files listed in `build.elisp`.  The engine hash includes sorted
paths and file bytes under `engine/` and `modules/`, excluding VCS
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
other TeX notes, and untracked generated files.  The build retains records
for unchanged notes and drops records for notes that are no longer eligible.

Given a base commit or preview changes, the planner selects:

- Eligible notes whose source changed.
- Notes with a record containing a changed path, including a changed
  image, bibliography, class, package, or nested input read by latexmk.
- TeX notes without a record whose source contains the literal text
  `{stem}` for the basename of a changed `.tex` or `.bib` file.  A line-start
  `\externaldocument` importing that stem also triggers a rebuild, even if
  the importer has a record.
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

### Compile and convert

Remove the aux files of all selected TeX notes first.  Run `latexmk`
and then Pandoc with Emacs postprocessing, in sorted filename order.
Strip the layout labels from existing aux files before each compile.
Retry compile or convert failures once after the first pass.  Then rebuild
successful notes that import another note through a line-start
`\externaldocument` declaration if the target succeeded later in the run.
Repeat this check within each cross-reference pass.  Stop when no importer
ran before its target in that pass, the successful notes' aux contents
stabilise, or three cross-reference passes have run. `build.afterConvert`
runs after each successful TeX compile and conversion.

If a note still fails, restore its previous PDF and HTML if available,
or remove those generated outputs if there are no previous copies.  The
aux file is deleted after the final failed attempt.  Org notes are exported
after TeX and get a previous HTML page back if export fails.

### Finish and check

1. Copy the enabled browser assets to `tex-site/<module>/`.  Copy the
   default `tex.css` when needed.  A tracked custom `tex.css` takes precedence.
2. Run `build.after` hooks.  Build `listing.json` and `index.html` using
   the root `index.org` or the [engine template](../engine/index.org).
3. Run `build.final` hooks.  Generate the TeX report for missing aux files
   and dangling cross-references.  Check links to local files and HTML
   fragments with [check-site-links.py](../engine/check-site-links.py).
   The TeX report is warning-only.  Built-site link issues are warnings by
   default and fail the build with `--strict`.
4. Write [`tex-site/build.json`](html-contract.md#build-metadata) with the
   build identity, eligible notes, recorded inputs, and failures.
   Report the plan, warnings, and failures in the Actions step summary or
   print the summary locally.

### Deploy the snapshot in CI

The CLI resets the snapshot branch to the source `HEAD` and checks it
out.  It stages tracked changes and force-adds PDFs, HTML, aux files,
`listing.json`, `tex.css`, `tex-site/`, and files matched by
`build.deploy`.  Deploy adds `.nojekyll` at the repository root so Pages
serves the snapshot directly.  It commits changes as
`Deploy snapshot from <sha>` and force-pushes to `origin` when requested.

The Action deploys when `build` returns 0 (success) or 1 (completed with
failures).  It then reports the build status.  A fatal error, such as a
failed before hook, returns 2 and skips deploy.  The snapshot can thus
contain new files alongside restored outputs for failed notes.

## CLI reference

Run `bin/tex-site` from the engine checkout, or put its `bin/` directory
on `PATH` to use `tex-site` as shown below.  The CLI and every subcommand
accept `-h` or `--help`.  Put `--root ROOT` before or after a subcommand
to set the content directory.  It defaults to the current directory.

### build

```sh
tex-site build [--all] [--fresh] [--force FILE [FILE ...]] [--since SHA] [--previous REF] [--strict]
```

Build in the content directory.

| Option | Effect and default |
| --- | --- |
| `--all` | Select every eligible note.  Off by default. |
| `--fresh` | Skip snapshot carry-forward and select every eligible note.  Equivalent to `--previous "" --all`.  Off by default. |
| `--force FILE [FILE ...]` | Add one or more existing top-level TeX or Org files by filename or stem, even if excluded or untracked.  Repeat the flag to add more.  Default is no explicit files. |
| `--since SHA` | Plan from changes since a Git commit or ref, or use `auto` for the previous snapshot's source commit.  Default is no base. |
| `--previous REF` | Carry forward from this local Git ref.  Default is `origin/deploy` if available.  Use `--previous ""` to skip Git carry-forward. |
| `--strict` | Fail on built-site link problems.  Off by default. |

### deploy

```sh
tex-site deploy [--branch BRANCH] [--push] [--local]
```

CI-internal.  Requires `GITHUB_ACTIONS=true` or explicit `--local`.
Create a snapshot from an in-place build. `--branch BRANCH` names the
branch, defaulting to `deploy`. `--push` force-pushes it to `origin`.
Without `--push`, the command only updates the local branch.  Run deploy
from the intended source checkout with a clean index.  It leaves the
checkout on the snapshot branch.

### preview

```sh
tex-site preview [--all] [--port PORT]
```

Build a local copy from tracked and unignored new files.  Status 0 or 1
replaces `_site/`.  Status 1 reports note or hook failures.  A stopped
build (status 2 or higher) keeps the previous preview.
`--all` rebuilds every eligible note.  It is off by default. `--port PORT`
serves the completed site via Python's HTTP server on the given port.
Without a port the command exits after building.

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

Copy [starter files](guide.md#use-the-github-web-editor) into a content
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
installs TeX Live with caching, and installs pandoc 3.12 and Emacs 29.4.
It runs the CLI from the selected Action checkout.
