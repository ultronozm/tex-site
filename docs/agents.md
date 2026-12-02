# Work on a tex-site child repository

Read the [design philosophy](philosophy.md) first.  The user's notes are
ordinary LaTeX documents and must keep compiling, without the site, into the
same linked PDFs.  Never add markup that only the web understands.  Put site
choices in `config.json`.

## Before setup

- Confirm the GitHub repository name and owner and which notes and
  supporting files may be published.  Private sources are unsupported.
- Ask for the site title and author as they should appear on the index.
- Ask which modules to enable.  For exercises, set an explicit `site.id`
  and confirm eligible filenames and labeled environments.
- Treat the whole tracked tree and the generated files as publishable.

## Set up

1. Use a tex-site checkout at the same ref as the Action.  From the child
   repository root, run the following.  Substitute the absolute path to the
   engine checkout.  If starter files exist, merge the relevant
   [templates](guide.md#use-the-github-web-editor) by hand.

   ```sh
   /path/to/tex-site/bin/tex-site init
   ```

2. Add the chosen standalone notes at the root and their shared inputs at
   the paths the notes use.  Put top-level input-only files in `exclude`.
   Set `site.title` and `site.author` for the default index and
   `site.githubRepository` for history links.  Configure only the requested
   [modules](modules.md).
3. If the local tools are available, run the following from the child root.
   Open `http://localhost:8000/`,
   inspect `_site/index.html`, and check the rendered notes, PDF links,
   cross-references, and requested controls in `_site/`.

   ```sh
   /path/to/tex-site/bin/tex-site check
   /path/to/tex-site/bin/tex-site preview --port 8000
   ```

4. Review the staged files for publication.  Commit and push the source
   branch when authorised.  For a new site with the default branch and
   the example note `parity.tex`, use the commands below.  Add the other
   approved content paths explicitly.

   ```sh
   git add -- .github/workflows/site.yml config.json AGENTS.md .gitignore parity.tex
   git commit -m "Set up tex-site"
   git push -u origin main
   ```

5. Open **Actions → Publish site**, verify the run and its **Summary**,
   and inspect the `deploy` snapshot.  [Enable Pages](guide.md#push-and-enable-github-pages)
   and check that the live index, HTML, and PDF open at the expected URLs.
   If verification is limited to CI, report what you could check there.

## Trust model

The publishing workflow runs hooks, `build.elisp`, and `latexmk`
(including any repository `latexmkrc`) with a token that can write to
the repository.  Never add a `pull_request` trigger to that workflow.
Review changes to `config.json`, `*.el`, `latexmkrc`, and scripts as
executable code.  Optionally pin the template's `actions/checkout@v4`
to a reviewed commit SHA with the tag in a comment.

## Maintain

- Change the source and rerun `tex-site check` and `tex-site preview` as
  above.  Use the same CLI for a quick single-note build or a full preview.

  ```sh
  /path/to/tex-site/bin/tex-site convert parity.tex
  /path/to/tex-site/bin/tex-site preview --all
  ```

- After pushing, read the Actions summary.  Check the planned notes, failures,
  and link reports.  Use **Run workflow** with `rebuild_all` for a full
  rebuild or set `force` to specific notes.  The composite Action's `fresh`
  input rebuilds every note without carrying forward a snapshot.
- Never hand-edit generated files or the deploy branch.  Never commit secrets.
  Leave modules and shell escape disabled unless the user asks for them.
  Renaming a note breaks its existing URLs.  Renaming a label can break
  links to that fragment and change exercise IDs.
- For upgrades, read the [changelog](../CHANGELOG.md) and
  [upgrade policy](upgrading.md#future-upgrades).  Preview with the target ref
  before changing an exact pin.

## Add site behaviour

- Put preparation scripts in `build.before`, per-TeX processing in
  `build.afterConvert`, and site-wide work in `build.after` or `build.final`.
  Use [`build.deploy` and `build.rebuildAllOn`](config.md#build) for extra
  generated files and extension dependencies.
- List site Elisp files in `build.elisp`.  Use the
  `tex2html-postprocess-html-functions` hook to annotate TeX HTML.  Start
  each Elisp file with `;;; -*- lexical-binding: t; -*-`.
- Commit site-owned CSS and JS with your sources.  Use `site.assets` for
  TeX pages and a custom `index.org` for assets on the index.
  Use the [HTML contract](html-contract.md) when selecting elements.
  Keep these extensions in the child repository.  See the [public Elisp
  API](extending.md) for site hooks.
