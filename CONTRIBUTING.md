# Contributing

## How sites use tex-site

Nothing from tex-site is copied into a site's repository.  The repository
holds the notes, `config.json` and a workflow that calls tex-site at a tagged
version; a separate local checkout of tex-site at the same version supplies the
CLI for previews.

[Setup and authoring guide](docs/guide.md)

## Site-specific or upstream?

Keep changes to your site's conventions, extra pages, scripts or styles in
your own repository.  The [configuration reference](docs/config.md) covers
build hooks, `build.elisp` and `site.assets`.  See the
[public Elisp API](docs/extending.md) for HTML postprocessing.

Propose converter fixes, build fixes, generic modules and documentation
improvements upstream.  The notes must still compile into the same linked PDFs
without the site.  See the [design philosophy](docs/philosophy.md).

## Developing against a real site

Work on a topic branch in a tex-site clone, and build a site with it locally:
from the site's repository, run `PATH-TO-CLONE/bin/tex-site preview`, which
builds exactly as CI does.  To exercise CI as well, point a branch of the site
at the topic branch (`uses: YOU/tex-site@BRANCH`) and run its workflow with
`deploy_branch` set to `deploy-test`.  A release reaches every site on `@v1`,
so preview each site you maintain before tagging.  A site may carry a
temporary workaround in its own hooks, but never a patched copy of the engine.

## Making a change

1. Fork tex-site and make the change on a branch.
2. Try it on your own site by pointing the workflow at your branch
   (`uses: YOU/tex-site@BRANCH`) and previewing with a checkout of that branch.
3. Add an ERT test for each converter fix (`tests/ert/`), a test in
   `tests/test_cli.py` for build planning or deployment changes, and a fixture
   case (`tests/fixtures/basic`) when the change shows in the built site.
   The [test instructions in AGENTS.md](AGENTS.md#run-tests) are for
   maintainers and agents alike.
4. Update the documentation and add a line to [CHANGELOG.md](CHANGELOG.md).
5. Open a pull request.

Follow the [compatibility rules](AGENTS.md#invariants).  New modules are
opt-in, say what data they store or send, and work without a network
where they can.

The code uses Python 3.9 with the standard library only, and Emacs Lisp files
start with a lexical-binding cookie.  Prose has two spaces after each
sentence and uses American spelling.

## Releases

See the [maintainer release checklist](AGENTS.md#release) and the
[upgrade guide](docs/upgrading.md#choose-a-version).
