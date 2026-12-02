# Maintain tex-site

## Layout

- `bin/tex-site` is the CLI and build planner. `bin/tex_site_config.py`
  validates child configuration and supplies CI TeX Live settings.
- `action.yml` is the composite Action. `templates/` contains the starter
  files that `tex-site init` copies into a child repository.
- `engine/` contains the TeX and Org converters, index, stylesheet, and
  link checks.  Browser modules and their manifests are under `modules/`.
- `example/` is the sample child. `tests/ert/` covers the converter,
  `tests/fixtures/basic/` covers full builds, and `tests/modules/` covers
  browser module logic.  See `.github/workflows/test.yml` for CI.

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

With the local toolchain from the [setup guide](docs/guide.md#prerequisites),
build the tracked fixture and run its assertions from the repository root.
The fixture build writes generated files beside the fixture sources.

```sh
bin/tex-site build --root tests/fixtures/basic --all --previous ""
python3 tests/check_site.py tests/fixtures/basic
```

Run the Node tests when Node is available.

```sh
if command -v node >/dev/null 2>&1; then
  node --test tests/modules/exercises.test.js
fi
```

## Invariants

- Support Python 3.9 with the standard library only.
- Start every Emacs Lisp file with `;;; -*- lexical-binding: t; -*-` or the
  equivalent file header.  Include the cookie in temporary files used for
  loading or evaluation.
- Content stays plain LaTeX ([design philosophy](docs/philosophy.md)):
  without the site, the notes must still compile into the same linked PDFs.
  Features read standard LaTeX, site conventions written in LaTeX, or new
  markup that ships with a LaTeX definition; never markup that only the web
  understands.  Site choices go in `config.json`.
- Write prose with two spaces after each sentence.
- Keep the engine generic and put site-specific behaviour in extensions.
- Treat changes to the [HTML contract](docs/html-contract.md) as breaking.
  Preserve published artifact paths and configuration compatibility within
  a major version.
- Add an ERT regression test for every converter fix.  Keep the docs,
  examples, templates, and tests in sync with behaviour.

## Release

1. Update [CHANGELOG.md](CHANGELOG.md) for the release and set
   [VERSION](VERSION) to the plain version number `X.Y.Z`.  Run the tests
   above and include both files in the release commit.
2. Tag that commit `vX.Y.Z` and publish the exact tag.  Treat it as immutable.
3. Move the `vX` major tag to the same commit and update it on the remote.
   Use explicit tag refs when pushing.  Check that the exact tag and the
   major tag resolve to the intended commit.
