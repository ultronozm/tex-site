# Configuration reference

Put `config.json` in the content root.  The file is a JSON object and may
be omitted.  Keys are case-sensitive.  Unknown keys produce warnings and
invalid types for known keys fail validation.  Use
[`tex-site check`](building.md#check) to validate the file and local tools.

Fields use the defaults below when omitted.  The starter file explicitly
sets `site.title` to `"TeX notes"`.

## Top-level keys

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `exclude` | Array of strings | `[]` | `["common.tex", "draft"]` excludes these exact filenames or stems from normal builds, the index, and the TeX link report. |
| `boxed-environments` | Array of strings | `[]` | `["observation"]` adds names to the converter's built-in and source-declared theorem-like environments for HTML postprocessing. |
| `site` | Object | `{}` | `{"githubRepository": "OWNER/REPO"}` sets site metadata. |
| `latex` | Object | `{}` | `{"shellEscape": false}` sets compilation and CI options. |
| `build` | Object | `{}` | `{"rebuildAllOn": ["shared/**"]}` sets build extensions and extra deployment paths. |
| `modules` | Object | `{}` | `{"reference-previews": {}}` enables a module. |

`index.org` is reserved for the index.  Excluded files and files in
subdirectories can still be inputs.  Tracked inputs are still deployed.

## Site

All keys below are inside `site`.

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `id` | String | Derived, as below | `"number-theory"` sets the browser storage namespace. |
| `title` | String | Unset | `"Number theory notes"` titles the default index page and supplies a fallback for `site.id`.  A custom `index.org` sets its own `#+TITLE:`. |
| `author` | String | Unset | `"A. Author"` fills the author of the default index page.  A custom `index.org` sets its own `#+AUTHOR:`. |
| `email` | String | Unset | Fills `#+EMAIL:` of the default index page.  Leave it unset to publish no address. |
| `githubRepository` | String | Unset | `"OWNER/REPO"` enables history links on TeX and Org notes and supplies a fallback for `site.id`. |
| `sourceBranch` | String | `"main"` | `"notes"` changes the branch in history links.  Set the workflow trigger separately. |
| `assets` | Array of strings | `[]` | `["assets/notes.css", "assets/notes.js"]` adds CSS and deferred JavaScript to every TeX page after module assets.  Each path must name an existing site-relative `.css` or `.js` file.  Commit the files to publish them. |
| `commentsScript` | String | Empty in the core | Deprecated and still honoured in v1.  Inserts raw HTML before the closing body tag of note pages.  Use the comments module for giscus, or `site.assets` for local browser scripts. |

If `site.id` is absent or empty, the engine uses the repository name from
`site.githubRepository`, then an ASCII lowercase hyphenated slug of
`site.title`, then `tex-site`.  Use a stable ID unique within your site
origin.  Renaming a repository or changing a title can change a derived ID.
Changing the ID or origin makes existing exercise progress unavailable
under the new namespace.

Exercises require an explicit nonempty `site.id` because all Pages project
sites of an owner share a browser storage origin.  They use `localStorage`
keys `${site.id}:done:${id}`,
`${site.id}:solution:${id}`, and `${site.id}:statement:${id}`.
The default exercise ID is the source basename and label, such as
`parity.tex#ex:sum`.  Reference previews use a tab-scoped
`sessionStorage` cache under `${site.id}:reference-page:${url}`.
See [Modules](modules.md) for storage and import details.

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

## Build

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `build.elisp` | Array of strings | `[]` | `["site.el"]` loads content-root-relative Emacs Lisp files during TeX HTML conversion and index generation. |
| `build.before` | Array of strings | `[]` | `["python3 scripts/prepare.py"]` runs before planning, after carry-forward and configuration loading. |
| `build.after` | Array of strings | `[]` | `["python3 scripts/make-diagram.py"]` runs after note conversion and asset copying, before the index. |
| `build.final` | Array of strings | `[]` | `["python3 scripts/add-navigation.py"]` runs after index generation, before link checks. |
| `build.afterConvert` | String | `""` | `"python3 scripts/annotate.py {tex}"` runs after each successful TeX compile and conversion, including a retry or cross-reference pass.  It also runs for `tex-site convert`. |
| `build.deploy` | Array of strings | `[]` | `["generated/*.json", "assets/*.svg"]` adds matching files to the deploy snapshot and keeps matching generated files in preview. |
| `build.rebuildAllOn` | Array of strings | `[]` | `["scripts/**", "shared/preamble.tex"]` rebuilds all eligible notes when change detection finds a matching path. |
| `build.ignore` | Array of strings | `["*.md", ".github/**", "LICENSE*"]` | Changed paths matching these globs do not trigger the unknown-change fallback.  A supplied list replaces the defaults. |

`build.elisp` entries must name existing files relative to the content root.
See the [public Elisp API](extending.md) for when the engine loads these
files and runs their hooks.

`build.deploy` uses Git path patterns relative to the content root.  The
engine force-adds matching files, including ignored ones.  Use specific
patterns.  Absolute patterns, `..` path components, and leading `:` are
rejected.  All tracked files already belong to the snapshot.

`build.rebuildAllOn` and `build.ignore` match case-sensitive Python shell
patterns against changed relative paths. `*` can span directory separators.
See the [planning rules](building.md#plan-the-build).

### Shell hooks

Commands run from the content root in separate Bash processes with
`-e` and `pipefail`.  Commands within a phase run in array order.  In
`afterConvert`, write `{tex}` as a shell argument without extra quotes.
The engine substitutes the shell-quoted TeX basename including `.tex`.

| Variable | Value |
| --- | --- |
| `TEX_SITE_ENGINE` | Absolute path to the checkout's `engine/` directory. |
| `TEX_SITE_BASE_SHA` | Resolved change-detection base commit, or an empty string.  With `--since auto`, this comes from the previous snapshot. |
| `TEX_SITE_EVENT` | `push`, `dispatch` for `workflow_dispatch`, or `local` for other invocations. |
| `TEX_SITE_REBUILD` | Temporary file. `before` hooks can append top-level note filenames or stems, one per line. |
| `TEX_SITE_SUMMARY` | Temporary Markdown file.  Append a report here.  The CLI copies it to `GITHUB_STEP_SUMMARY` when set and prints it otherwise. |

A failed `before` command stops the build.  The Action skips deployment.
A failed `after` or `final` command is recorded in the summary, and the
build continues.  A failed `afterConvert` marks the note as failed for
the next build and keeps the generated output.  These failures return
status 1 for a completed build.  The Action deploys the snapshot and
then fails the run.  Preview likewise publishes a completed build with
failures, returning status 1.  A stopped build keeps the previous `_site`.

## Modules

Each enabled module has an options object.  Omit its entry to disable it.
Modules apply to TeX pages.  See [Modules](modules.md) for examples and
browser behavior.

| Key | Type | Default | Example and effect |
| --- | --- | --- | --- |
| `modules.reference-previews` | Object | Omitted | `{}` enables previews.  It has no module-specific options. |
| `modules.comments` | Object | Omitted | `{"repo": "OWNER/REPO", "repoId": "REPO_ID", "category": "General", "categoryId": "CATEGORY_ID"}` enables the discussion widget on TeX pages. |
| `modules.comments.repo` | String | Required by widget | `"OWNER/REPO"` is the Discussions repository. |
| `modules.comments.repoId` | String | Required by widget | `"REPO_ID"` is its giscus repository ID. |
| `modules.comments.category` | String | Required by widget | `"General"` is the Discussions category. |
| `modules.comments.categoryId` | String | Required by widget | `"CATEGORY_ID"` is its giscus category ID. |
| `modules.comments.mapping` | String | `"pathname"` | `"url"` matches by URL.  Other accepted values are `"title"` and `"og:title"`. |
| `modules.comments.theme` | String | `"preferred_color_scheme"` | `"light"` selects a giscus theme. |
| `modules.comments.lang` | String | `"en"` | `"fr"` sets the widget language. |
| `modules.exercises` | Object | Omitted | `{"documents": ["parity.tex"]}` enables exercise controls on matching notes. |
| `modules.exercises.documents` | Array of strings | Required | `["parity.tex"]` matches the TeX basename with case-sensitive globs.  A nonempty array is required. `["*"]` matches every TeX note. |
| `modules.exercises.environments` | Array of strings | `["problem", "exercise"]` | `["exercise"]` limits controls to labeled elements of this environment. |

The comments widget checks required values in the browser and stays hidden
if they are missing or invalid.  Set `site.commentsScript` to `""` when
using the comments module to keep a single widget.  Every module accepts
a `documents` glob array.  Omitting it enables the module on every TeX
page if its manifest allows omission.  An empty array matches no pages.
