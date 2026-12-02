# tex-site

tex-site publishes TeX and Org notes as a GitHub Pages snapshot. A child
repository owns its sources and configuration and selects the engine version
through its GitHub Actions workflow.

## Start a child site

Run `/path/to/tex-site/bin/tex-site init` from your content repository. It
creates `config.json`, `.github/workflows/site.yml`, `AGENTS.md`, and
`.gitignore`. Add standalone notes at the root and commit them. For top-level
input-only TeX files, add their filenames or stems to `exclude` in
`config.json`. Set `site.title` for the index and `site.githubRepository`
to `OWNER/REPO` to enable source history links. A child `index.org` or
`tex.css` replaces its engine default.

The generated workflow publishes after pushes to `main` and also supports
manual dispatch. Enable GitHub Pages for the `deploy` branch at the root.
The branch is recreated from the source commit with built HTML, PDFs, aux
files, the index, and module assets. Keep filenames stable to preserve URLs.

## Build locally

Use the CLI from a checkout at the same version as the Action. Local builds
need Python 3.9 or later, Git, TeX Live with latexmk, pandoc 3.12, and
Emacs 29 or later. CI uses Emacs 29.4 and the current TeX Live unless
`latex.texlive.version` selects a different release.
`latex.texlive.packages` replaces the default CI package list.

```sh
tex-site check
tex-site preview --port 8000
tex-site build --all
tex-site convert FILE.tex
```

Preview copies tracked and unignored files to a separate `_site` build and
reuses artifacts from the previous preview. In-place builds use tracked
notes. Pass `--force FILE` to include a note explicitly or `--since SHA`
to plan from the difference between that commit and HEAD. The build checks
local HTML links and anchors. Use `--strict` to fail on broken built-site links.

Set `modules.exercises.documents` to the filenames or globs of notes that
should get exercise controls. Site extensions can run shell commands in
`build.before`, `build.after`, and `build.final`, or supply a per-note
`build.afterConvert` command with a `{tex}` placeholder. Hooks can append
note names to the file at `$TEX_SITE_REBUILD` before planning, and Markdown
to `$TEX_SITE_SUMMARY`. Use `build.rebuildAllOn` for paths whose changes
should rebuild every note and `build.deploy` for extra snapshot files.
The CLI shell-quotes the filename when replacing `{tex}`.

To deploy a local build, run `tex-site deploy --branch deploy`. Add
`--push` to force-push that snapshot to origin. To upgrade, update the
Action version in the child workflow and preview with the matching CLI.
