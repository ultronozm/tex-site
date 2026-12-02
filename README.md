# tex-site

tex-site publishes a folder of LaTeX notes on GitHub Pages.  Each note gets
a PDF and an HTML page, the site gets an index, and cross-references between
notes become links.

Your content is independent of tex-site.  The notes are ordinary LaTeX
documents linked with the `xr-hyper` package.  Compiled offline with
`pdflatex`, they already form a hyperlinked library of PDFs.  tex-site
presents them on the web: commit a `.tex` file, push, and it is published.
Take the site away and the linked LaTeX and PDF files remain; every feature
must keep it that way.  See the [design philosophy](docs/philosophy.md),
which also compares tex-site with related tools.

Terms used in these docs: *your repository* holds the notes, their
supporting files and `config.json`; *tex-site* is the engine, which your
repository uses through a GitHub Action and never copies; the *deploy
branch* holds the published snapshot.  Org notes are also supported, with
HTML pages only.

## Quick start

In a browser, with nothing to install
([full steps](docs/guide.md#set-up-in-the-browser)):

1. Create a public GitHub repository.
2. Add `config.json` with your site's title, and one or more `.tex` notes.
3. Add the workflow file `.github/workflows/site.yml`, copied from
   [templates/workflow.yml](templates/workflow.yml).
4. Wait for the **Publish site** run under **Actions** to finish.
5. In **Settings → Pages**, publish the `deploy` branch, folder `/ (root)`.

Your repository never contains tex-site's code: the workflow names a
version, and GitHub runs it on every push.  After setup, publishing is
committing a `.tex` file.

## Example sites

- [Math notes](https://ultronozm.github.io/math/): a folder of notes and
  lecture notes.
- [A Schwartz space for the n-fold cover of SL2](https://ultronozm.github.io/metaplectic-summation/):
  one paper, with a landing page linking it to a Lean formalization.
- [GRH via exercises](https://ultronozm.github.io/grh-workbook/): a workbook
  of about a hundred linked chapters, with exercise tracking.

## Documentation

- [Design philosophy](docs/philosophy.md)
- [Setup and authoring guide](docs/guide.md)
- [Set up a workbook](docs/workbook.md)
- [Agent checklist](docs/agents.md)
- [Configuration reference](docs/config.md)
- [Build process and CLI](docs/building.md)
- [Modules](docs/modules.md) and [HTML contract](docs/html-contract.md)
- [Extend TeX HTML with Emacs Lisp](docs/extending.md)
- [Upgrading](docs/upgrading.md)
- [Example site](example/README.md)
- [Contributing](CONTRIBUTING.md)
- [Engine maintenance](AGENTS.md) and [changelog](CHANGELOG.md)

## License

tex-site is released under the [MIT License](LICENSE).  The scripts and
styles it copies into published pages carry a one-line notice, which is all
a site needs to keep.  The starter files in `templates/` may be copied
without attribution.  The license does not cover your notes; they are yours
to license as you choose.
