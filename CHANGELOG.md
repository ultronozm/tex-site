# Changelog

## 1.0.0-rc.1 (2026-12-02)

- Replace the July 2026 fork-and-merge layout with a tagged composite
  Action and a matching local Python CLI.  Child repositories keep their
  content, configuration, and site extensions.
- Build the index and check links before pushing a single deploy snapshot.
  Record the build identity and source commit so later runs can rebuild
  changes since the last snapshot.
- Retry failed TeX builds and rebuild importers of notes built later in
  the run.  Keep previous outputs on failure when available and report the
  failed run.
- Improve TeX HTML for references, equation tags, theorem numbering,
  citations, and proof toggles.  Publish a contract for HTML extensions.
- Add opt-in exercises, reference previews, and comments.  Support
  site-specific shell hooks, Emacs Lisp, and additional deploy files.
- Use current TeX Live by default.  Allow child sites to choose the
  release and package list.  Pin Pandoc to 3.12 in the Action.
- Keep existing note artifact paths and accept the legacy configuration
  keys.  See the [migration guide](docs/upgrading.md).
- Protect tracked files during carry-forward and prune PDF, HTML and aux
  outputs for withdrawn notes.  Add the `fresh` Action input and
  `build --fresh` for a full build without snapshot reuse.
- Use latexmk inputs to plan figure, bibliography and other dependency
  rebuilds.  Add `build.ignore` for unknown changes and hash engine and
  module contents to detect updates between releases.
- Clear the aux after final TeX failures and use up to three
  cross-reference passes.  Publish completed previews with failures.
- Restrict deploy to CI or explicit `--local`, add `.nojekyll` to
  snapshots, and pin the engine's third-party Actions by SHA.
- Accept Pandoc 3.12 and later locally, warning when it differs from
  CI.  Remove the Docker fallback and the legacy index path, and pass
  index history filenames to Git as literal arguments.
- Discover modules from their manifests, support `documents` on every
  module and require an explicit storage namespace for exercises.
- Add `site.assets` and document the public Elisp API, listing format
  and build metadata.  Deprecate `site.commentsScript` within v1.
- Document build trust, publication and reader-data migration.  Run CLI
  and Node tests in CI alongside ERT and the fixture build.
