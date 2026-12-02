# Changelog

## Unreleased

- Add `CONTRIBUTING.md` with guidance on site extensions, upstream
  changes and tests.
- Put browser setup first, link to live sites, and explain which LaTeX
  converts well and how to verify changes without local TeX.
- Clarify upgrades, build timeouts and removal of old outputs.  Consolidate
  the build status, trust and browser storage documentation.

## 1.0.0-rc.1 (2026-12-02)

- Replace the copied engine and separate workflows with one tex-site
  GitHub Action and a matching local CLI.  Existing configuration keys
  and published note paths are preserved.  See the [migration guide](docs/upgrading.md).
- Build the index and check links before deploying.  Failed notes keep
  their previous PDF and HTML when available.  Removed and excluded notes
  have their old outputs pruned.  A fresh build skips snapshot reuse.
- Improve HTML cross-references, equation tags, statement numbers,
  citations and proof toggles.  Review the [HTML contract](docs/html-contract.md)
  when migrating custom postprocessing.
- Add opt-in exercises, reference previews and comments.  Configure site
  hooks, Emacs Lisp, browser assets and additional deploy files in
  `config.json`.  The legacy `site.commentsScript` is deprecated and
  still honored in v1.
- Use current TeX Live by default with a configurable release and package
  list.  The Action uses Pandoc 3.12.  Local builds accept Pandoc 3.12 and
  later.
