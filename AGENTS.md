# Maintain tex-site

## Layout

- `bin/tex-site` is the CLI and build planner.  `bin/tex_site_config.py`
  validates site configuration and supplies CI TeX Live settings.
- `action.yml` is the composite Action.  `templates/` contains the starter
  files that `tex-site init` copies into a site's repository.
- `engine/` contains the TeX and Org converters, index, stylesheet, and
  link checks.  Browser modules and their manifests are under `modules/`.
- `emacs/tex-site-workbook.el` is an Emacs package for readers working
  through a workbook from a checkout.
- `example/` is the sample site.  `tests/ert/` covers the converter,
  `tests/fixtures/basic/` covers full builds, and `tests/exercises/` covers
  the exercises client and Worker.  See `.github/workflows/test.yml` for CI.

## Run tests

From the engine repository root, run ERT in `engine/`.  It requires Emacs.
Use Bash for the array in this command.

```bash
(
  cd engine
  loads=()
  for file in ../tests/ert/*.el; do loads+=(-l "$file"); done
  emacs -Q --batch -l tex2html.el "${loads[@]}" -f ert-run-tests-batch-and-exit
)
```

Run the CLI tests from the repository root.

```sh
python3 tests/test_cli.py
```

With the local toolchain from the [setup guide](docs/guide.md#install-local-tools),
build the tracked fixture and run its assertions from the repository root.
The fixture build writes generated files beside the fixture sources.

```sh
bin/tex-site build --root tests/fixtures/basic --all --previous ""
python3 tests/check_site.py tests/fixtures/basic
```

Run the exercises tests from the repository root with Node 26, Chrome, and
the local build tools.

```sh
node --test tests/exercises/*.test.mjs
```

## Invariants

- Support Python 3.9 with the standard library only.
- Start every Emacs Lisp file with `;;; -*- lexical-binding: t; -*-` or the
  equivalent file header.  Include the cookie in temporary files used for
  loading or evaluation.
- Without the site, the notes must still compile into the same linked
  PDFs.  See the [design philosophy](docs/philosophy.md).
- Write prose with two spaces after each sentence.
- Keep the engine generic and put site-specific behavior in extensions.
- Treat changes to the [HTML contract](docs/html-contract.md) as breaking.
  Preserve published artifact paths and compatibility with configuration and the
  [public Elisp API](docs/extending.md#public-v1-api) within a major version.
- Add an ERT regression test for every converter fix.  Keep the docs,
  examples, templates, and tests in sync with behavior.

## Release

1. Update [CHANGELOG.md](CHANGELOG.md) for the release and set
   [VERSION](VERSION) to the plain version number `X.Y.Z`.  Run the tests
   above and include both files in the release commit.
2. Tag that commit `vX.Y.Z` and publish the exact tag.  Treat it as immutable.
3. Move the `vX` major tag to the same commit and update it on the remote.
   Use explicit tag refs when pushing.  Check that the exact tag and the
   major tag resolve to the intended commit.
