# tex-site

tex-site publishes a folder of LaTeX notes on GitHub Pages.  Each note gets
a PDF and an HTML page, the site gets an index, and cross-references between
notes become links.

Your content is independent of tex-site.  The notes are ordinary LaTeX
documents linked with the `xr-hyper` package.  Compiled offline with
`pdflatex`, they already form a hyperlinked library of PDFs.  tex-site
presents them on the web: commit a `.tex` file, push, and it is published.
Take the site away and the linked LaTeX and PDF files remain; every feature
must keep it that way.  See [Design philosophy](docs/philosophy.md), which also
compares tex-site with related tools.

Org notes are supported too and get an HTML page.

## Quick start

1. Create a GitHub repository for your notes with a `main` branch.
2. Run `tex-site init` from its root using a local engine checkout, or copy
   the four starter files in your browser.  The [setup guide](docs/guide.md#create-the-repository)
   shows both methods.
3. Add a standalone `.tex` or `.org` note at the root.  Set
   `site.githubRepository` in `config.json` if you want source history links.
4. Commit to `main` and push.  In **Actions**, open the **Publish site** run.
   It builds the notes and pushes a snapshot to `deploy`.
5. In **Settings → Pages**, choose **Deploy from a branch**, select
   `deploy` and `/ (root)`, and click **Save**.
6. Open the URL shown in **Settings → Pages** and check the index and a note.

## What goes in the child repository

Keep your notes, shared inputs, images, bibliographies, and `config.json`
in the child repository.  Keep the starter workflow at
`.github/workflows/site.yml`.  A root `index.org` or `tex.css` can replace
an engine default.  Site-specific scripts and Emacs Lisp can also live in
the child.  The workflow loads the engine as a versioned action.

The deploy branch contains the tracked source tree and the generated
outputs.  Treat everything in the child repository as publishable.

## Versions

`ultronozm/tex-site@v1` follows the moving v1 major tag.
`ultronozm/tex-site@v1.0.0` pins the exact release.  tex-site follows
semantic versioning.  Releases within v1 preserve configuration
compatibility and existing output URLs.  Keep note filenames and labels
stable to preserve their URLs and fragments.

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
- [Contributing](CONTRIBUTING.md): how sites use the engine, and how to
  propose changes
- [Engine maintenance](AGENTS.md) and [changelog](CHANGELOG.md)
