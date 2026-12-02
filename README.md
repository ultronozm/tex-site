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

1. Create a GitHub repository for your notes with a `main` branch.
2. Copy the four starter files in your browser or run `tex-site init`
   from the repository root with a local copy of tex-site.
   [Browser setup](docs/guide.md#create-the-repository) or
   [command-line setup](docs/guide.md#use-the-command-line)
3. Add a standalone `.tex` or `.org` note at the root.  Set
   `site.githubRepository` in `config.json` if you want source history links.
4. Commit to `main` and push.  In **Actions**, open the **Publish site** run.
   It builds the notes and updates the deploy branch, `deploy`.
5. In **Settings → Pages**, choose **Deploy from a branch**, select
   `deploy` and `/ (root)`, and click **Save**.
6. Open the URL shown in **Settings → Pages** and check the index and a note.

## Sites built with tex-site

- [Math notes](https://ultronozm.github.io/math/)
- [GRH workbook](https://ultronozm.github.io/grh-workbook/)

## Documentation

- [Design philosophy](docs/philosophy.md)
- [Setup and authoring guide](docs/guide.md)
- [Agent checklist](docs/agents.md)
- [Configuration reference](docs/config.md)
- [Build process and CLI](docs/building.md)
- [Modules](docs/modules.md) and [HTML contract](docs/html-contract.md)
- [Extend TeX HTML with Emacs Lisp](docs/extending.md)
- [Migration and upgrades](docs/upgrading.md)
- [Example site](example/README.md)
- [Contributing](CONTRIBUTING.md)
- [Engine maintenance](AGENTS.md) and [changelog](CHANGELOG.md)

## License

tex-site is released under the [MIT License](LICENSE).  The scripts and
styles it copies into published pages carry a one-line notice, which is all
a site needs to keep.  The starter files in `templates/` may be copied
without attribution.  The license does not cover your notes; they are yours
to license as you choose.
