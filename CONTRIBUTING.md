# Contributing

## How sites use tex-site

A site does not copy tex-site.  Its repository holds the notes,
`config.json` and a short workflow, `.github/workflows/site.yml`, that names
an engine version:

```yaml
- uses: ultronozm/tex-site@v1
```

GitHub fetches the engine at that version on every run.  For local previews,
keep an ordinary clone of tex-site beside your notes, checked out at the same
version, and run its CLI from your notes:

```sh
git clone https://github.com/ultronozm/tex-site.git ../tex-site
git -C ../tex-site checkout v1
../tex-site/bin/tex-site preview --port 8000
```

To upgrade, change the version in the workflow and check out the same version
in the clone.

## Site-specific or upstream?

Keep a change in your own repository when it serves your site: its
conventions, its extra pages, its own scripts or styles.  Use the extension
points in [`config.json`](docs/config.md): build hooks, `build.elisp` with the
[public Elisp API](docs/extending.md), and `site.assets`.  None of these need
changes to the engine.

Propose a change upstream when it would help any site: a converter fix (the
HTML disagrees with the PDF), a build fix, a generic module, or clearer
documentation.  Every change must keep the [design
philosophy](docs/philosophy.md): without the site, the notes still compile
into the same linked PDFs.

## Making a change

1. Fork tex-site and make the change on a branch.
2. Try it on your own site: point the workflow at your branch
   (`uses: YOU/tex-site@BRANCH`), and preview with a checkout of that branch.
3. Add tests: an ERT test for each converter fix (`tests/ert/`), a test in
   `tests/test_cli.py` for build planning or deploy, and a fixture case
   (`tests/fixtures/basic`) when the change shows in the built site.  Run them
   as described in [AGENTS.md](AGENTS.md).
4. Update the documentation and add a line to [CHANGELOG.md](CHANGELOG.md).
5. Open a pull request.

Changes to the [HTML contract](docs/html-contract.md), the configuration
keys or the public Elisp API are breaking: they wait for a new major version
unless they only add.  New modules are opt-in, say what data they store or
send, and work without a network where they can.

The code uses Python 3.9 with the standard library only, and Emacs Lisp files
start with a lexical-binding cookie.  Prose has two spaces after each
sentence.

## Releases

The maintainer tags releases `vX.Y.Z` and moves the major tag `vX` to the
latest release with the same major version.  Sites on `@v1` receive
compatible fixes automatically.  Sites on an exact tag upgrade when they
choose.
