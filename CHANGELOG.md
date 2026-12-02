# Changelog

## 1.0.0 (unreleased)

- Replace the July 2026 fork-and-merge layout with a tagged composite
  Action and a matching local Python CLI. Child repositories keep their
  content, configuration, and site extensions.
- Build the index and check links before pushing a single deploy snapshot.
  Record the build identity and source commit so later runs can rebuild
  changes since the last snapshot.
- Retry failed TeX builds and rebuild importers of notes built later in
  the run. Keep previous outputs on failure when available and report the
  failed run.
- Improve TeX HTML for references, equation tags, theorem numbering,
  citations, and proof toggles. Publish a contract for HTML extensions.
- Add opt-in exercises, reference previews, and comments. Support
  site-specific shell hooks, Emacs Lisp, and additional deploy files.
- Use current TeX Live by default. Allow child sites to choose the
  release and package list. Pin Pandoc to 3.12 in the Action.
- Keep existing note artifact paths and accept the legacy configuration
  keys. See the [migration guide](docs/upgrading.md).
