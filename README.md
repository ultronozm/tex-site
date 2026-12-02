# tex-site

tex-site is the engine that publishes your notes on GitHub Pages through a
GitHub Action.  Your GitHub repository holds the notes, their supporting files,
and the site configuration.  The deploy branch holds the published
snapshot of your source files and the generated site.

The site has an index and an HTML page for each LaTeX or Org note, with
links between notes.  LaTeX notes also get PDFs.

Your LaTeX notes compile into the same linked PDFs without the site.
See the [design philosophy](docs/philosophy.md).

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
