# Configuration reference

Put `config.json` at the root of your repository.  If you use `--root` or
the Action's `root` input, put the file in the specified site directory.
The file is a JSON object and may be omitted.  Keys are case-sensitive.
Unknown keys produce warnings, and invalid types for known keys fail
validation.  Use [`tex-site check`](building.md#check) to validate the file
and local tools.

Fields use the defaults below when omitted.  The starter file explicitly
sets `site.title` to `"TeX notes"`.

## Top-level keys

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `exclude` | Array of strings | `[]` | `["common.tex", "draft"]` excludes these exact filenames or stems from normal builds, the index, and the TeX link report. |
| `boxed-environments` | Array of strings | `[]` | `["observation"]` adds names to the converter's built-in and source-declared theorem-like environments for HTML postprocessing. |
| `site` | Object | `{}` | `{"githubRepository": "OWNER/REPO"}` sets site metadata. |
| `latex` | Object | `{}` | `{"shellEscape": false}` sets compilation and CI options. |
| `html` | Object | `{}` | `{"numberUnlabeled": true}` enables inferred statement numbering in HTML. |
| `build` | Object | `{}` | `{"rebuildAllOn": ["shared/**"]}` sets build extensions and extra deployment paths. |
| `modules` | Object | `{}` | `{"reference-previews": {}}` enables a module. |

`index.org` is reserved for the index.  Excluded files and files in
subdirectories can still be inputs.  See the [trust model](guide.md#trust-model)
for which files are published.

## Site

All keys below are inside `site`.

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `id` | String | Derived | See [Site ID](modules.md#site-id) for the default and browser storage rules. |
| `title` | String | Unset | `"Number theory notes"` titles the default index page.  A custom `index.org` sets its own `#+TITLE:`. |
| `author` | String | Unset | `"A. Author"` fills the author of the default index page.  A custom `index.org` sets its own `#+AUTHOR:`. |
| `email` | String | Unset | Fills `#+EMAIL:` of the default index page.  Leave it unset to publish no address. |
| `githubRepository` | String | Unset | `"OWNER/REPO"` enables history links on TeX and Org notes. |
| `sourceBranch` | String | `"main"` | `"notes"` changes the branch in history links.  Set the workflow trigger separately. |
| `assets` | Array of strings | `[]` | `["assets/notes.css", "assets/notes.js"]` adds CSS and deferred JavaScript to every TeX page after module assets.  Each path must name an existing site-relative `.css` or `.js` file.  Commit the files to publish them. |
| `commentsScript` | String | Empty in the core | Deprecated and still honored in v1.  Inserts raw HTML before the closing body tag of note pages.  Use the comments module for giscus, or `site.assets` for local browser scripts. |

## LaTeX

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `latex.shellEscape` | Boolean | `false` | `true` passes `-shell-escape` to `latexmk`.  With `false`, the engine leaves shell escape at the TeX installation's default. |
| `latex.texlive` | Object | `{}` | `{"version": "2026"}` selects TeX Live settings for the Action. |
| `latex.texlive.version` | String | `""` | `"2026"` selects a release.  The empty string lets the setup action select current TeX Live. |
| `latex.texlive.packages` | Array of strings | List below | `["scheme-basic", "latexmk", "hyperref", "tools"]` replaces the entire CI package list.  Use TeX Live package names. |

The Action installs the following packages by default.  To add a package
while keeping all defaults, copy the list and append its name.  Local
commands use your installed TeX Live and packages.

```json
[
  "scheme-basic",
  "collection-latex",
  "collection-latexextra",
  "collection-latexrecommended",
  "collection-mathscience",
  "collection-fontsrecommended",
  "collection-publishers",
  "latexmk",
  "cm-super",
  "navigator",
  "texapi",
  "yax"
]
```

## HTML

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `html.numberUnlabeled` | Boolean | `false` | `true` uses LaTeX counter declarations to number unlabeled theorem-like headings. |

The converter reads `\newtheorem` declarations in the note.  A plain
declaration creates an independent counter, `[counter]` before the display
name shares a declared counter, and `[section]` after the display name
resets the counter at each numbered level-one heading.  A preamble
`\numberwithin{counter}{section}` also sets a section reset.  The converter
uses the heading's aux number as the prefix for section counters and starts
with prefix `0` before the first section.  Labeled statements seed their
counters from their aux numbers.

Unlabeled statements keep Pandoc's numbering for starred environments,
unsupported counters, and counters whose print format is redefined with
`\renewcommand{\theCOUNTER}{...}` in the preamble.  Section counters also
keep Pandoc's numbering in sections with no aux number.  The setting
affects visible HTML headings.

## Build

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `build.elisp` | Array of strings | `[]` | `["site.el"]` loads an Emacs Lisp file during TeX HTML conversion and index generation. |
| `build.before` | Array of strings | `[]` | `["python3 scripts/prepare.py"]` runs before planning, after carry-forward and configuration loading. |
| `build.after` | Array of strings | `[]` | `["python3 scripts/make-diagram.py"]` runs after note conversion and asset copying, before the index. |
| `build.final` | Array of strings | `[]` | `["python3 scripts/add-navigation.py"]` runs after index generation, before link checks. |
| `build.afterConvert` | String | `""` | `"python3 scripts/annotate.py {tex}"` runs after each successful TeX compile and conversion, including a retry or cross-reference pass.  It also runs for `tex-site convert`.  With [parallel jobs](building.md#compile-and-convert), hooks run one at a time, and notes that do not mention each other can finish in any order. |
| `build.deploy` | Array of strings | `[]` | `["generated/*.json", "assets/*.svg"]` adds matching files to the deploy snapshot and keeps matching generated files in preview. |
| `build.rebuildAllOn` | Array of strings | `[]` | `["scripts/**", "shared/preamble.tex"]` rebuilds all eligible notes when change detection finds a matching path. |
| `build.ignore` | Array of strings | `["*.md", ".github/**", "LICENSE*"]` | Changed paths matching these globs do not trigger the unknown-change fallback.  A supplied list replaces the defaults. |

`build.elisp` entries must name existing files relative to the directory
where tex-site reads `config.json`.
See the [public Elisp API](extending.md) for when the engine loads these
files and runs their hooks.

`build.deploy` uses Git path patterns relative to that same directory.  The
engine force-adds matching files, including ignored ones.  Use specific
patterns.  Absolute patterns, `..` path components, and leading `:` are
rejected.

`build.rebuildAllOn` and `build.ignore` match case-sensitive Python shell
patterns against changed relative paths.  `*` can span directory separators.
See the [planning rules](building.md#plan-the-build).

### Shell hooks

Commands run from the directory where tex-site reads `config.json`, in
separate Bash processes with `-e` and `pipefail`.  Commands within a phase
run in array order.  In `afterConvert`, write `{tex}` as a shell argument
without extra quotes.
The engine substitutes the shell-quoted TeX basename including `.tex`.

| Variable | Value |
| --- | --- |
| `TEX_SITE_ENGINE` | Absolute path to the checkout's `engine/` directory. |
| `TEX_SITE_BASE_SHA` | Resolved change-detection base commit, or an empty string.  With `--since auto`, this comes from the previous snapshot. |
| `TEX_SITE_EVENT` | `push`, `dispatch` for `workflow_dispatch`, or `local` for other invocations. |
| `TEX_SITE_REBUILD` | Temporary file.  `before` hooks can append top-level note filenames or stems, one per line. |
| `TEX_SITE_SUMMARY` | Temporary Markdown file.  Append a report here.  The CLI copies it to `GITHUB_STEP_SUMMARY` when set and prints it otherwise. |

A failed `before` command stops the build.
A failed `after` or `final` command is recorded in the summary, and the
build continues.  A failed `afterConvert` marks the note as failed for
the next build and keeps the generated output.  See the
[build exit statuses](building.md#build-exit-statuses) for the effect on
deployment and preview.

## Modules

Each enabled module has an options object.  Omit its entry to disable it.
See [Modules](modules.md) for examples and browser behavior.

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `modules.chapters` | Object | Omitted | `{}` enables chapter numbering from the index. |
| `modules.chapters.index` | String | `"index.org"` | `"reading-order.org"` selects the Org source for chapter numbering.  Site index export still uses `index.org` or the engine template. |
| `modules.chapters.output` | String | `"chapters.tex"` | `"shared/numbers.tex"` sets the LaTeX table path.  Update your notes' `\input` to match. |
| `modules.chapters.book` | Object | Omitted | `{"output": "collection.pdf"}` publishes a single [collection PDF](modules.md#collection-pdf). |
| `modules.chapters.books` | Array of objects | Omitted | `[{"index": "intro.org", "output": "intro.pdf"}]` publishes [named books](modules.md#several-books) with their own reading lists.  Use in place of `book`. |
| `modules.stable-tags` | Object | Omitted | `{}` publishes the permanent citations in `tags.tsv`.  See [stable tag options and author commands](modules.md#stable-tags). |
| `modules.reference-previews` | Object | Omitted | `{}` enables previews.  It has no module-specific options. |
| `modules.comments` | Object | Omitted | `{"repo": "OWNER/REPO", "repoId": "REPO_ID", "category": "General", "categoryId": "CATEGORY_ID"}` enables the discussion widget on TeX pages. |
| `modules.comments.repo` | String | Required by widget | `"OWNER/REPO"` is the Discussions repository. |
| `modules.comments.repoId` | String | Required by widget | `"REPO_ID"` is its giscus repository ID. |
| `modules.comments.category` | String | Required by widget | `"General"` is the Discussions category. |
| `modules.comments.categoryId` | String | Required by widget | `"CATEGORY_ID"` is its giscus category ID. |
| `modules.comments.transport` | String | `"script"` | `"iframe"` opens the giscus frame directly. |
| `modules.comments.mapping` | String | `"pathname"` | `"url"` matches by URL.  Other accepted values are `"title"` and `"og:title"`. |
| `modules.comments.theme` | String | `"preferred_color_scheme"` | `"light"` selects a giscus theme. |
| `modules.comments.lang` | String | `"en"` | `"fr"` sets the widget language. |
| `modules.comments.strict` | String | `"0"` | `"1"` enables giscus strict matching. |
| `modules.comments.reactionsEnabled` | String | `"1"` | `"0"` disables reactions on the main discussion post. |
| `modules.comments.emitMetadata` | String | `"0"` | `"1"` enables giscus discussion metadata messages. |
| `modules.comments.inputPosition` | String | `"bottom"` | `"top"` moves the comment input above the thread. |
| `modules.comments.overrides` | Array of objects | `[]` | [Route page discussions](modules.md#discussion-overrides) by TeX basename and optionally set `pageTerm`. |
| `modules.exercises` | Object | Omitted | `{"documents": ["parity.tex"]}` enables exercise controls on matching notes. |
| `modules.exercises.documents` | Array of strings | Required | `["parity.tex"]` matches the TeX basename with case-sensitive globs.  A nonempty array is required.  `["*"]` matches every TeX note. |
| `modules.exercises.environments` | Array of strings | `["problem", "exercise"]` | `["exercise"]` limits controls to labeled elements of this environment. |
| `modules.exercises.indexLinks` | String | `"all"` | `"chapters"` limits index counts to chapter entries and explicitly marked links. |
| `modules.exercises.progressPages` | Array of strings | `[]` | Org basename globs for [progress counts and Continue](modules.md#progress-on-org-pages). |
| `modules.exercises.importFrom` | Array of strings | `[]` | [Import reader data](modules.md#merging-reader-data) from other site IDs on this origin. |
| `modules.exercises.tutor` | `true` or object | Omitted | Enable the [Tutor control](modules.md#tutor).  Use `{"instruction": "..."}` to replace the default tutoring instructions. |
| `modules.exercises.shared.overrides` | Array of objects | `[]` | [Route problem discussions](modules.md#discussion-overrides) by TeX basename and optionally set `termPrefix`. |

The comments widget checks required values in the browser and stays hidden
if they are missing or invalid.  Set `site.commentsScript` to `""` when
using the comments module to keep a single widget.  Browser modules accept
a `documents` glob array.  Omitting it enables the module on every TeX
page if its manifest allows omission.  An empty array matches no pages.

The chapters `index` and `output` paths are relative to the site root.
The generated table is a LaTeX input and is excluded from the list of
notes.  Commit it alongside the index sources.  For [area labels](modules.md#area-labels),
set `LABEL_PREFIX` in the Org index.
