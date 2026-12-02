# Set up a tex-site

You need a GitHub account and a web browser.  Nothing needs installing:
GitHub runs the build.

## What goes in your repository

Your repository holds your notes and two small files: a workflow file that
names a tex-site version, and `config.json`.  tex-site itself is never
copied into your repository.  On every push, GitHub runs tex-site at the
named version.  It writes the PDFs, the HTML pages, the index and the
stylesheets and scripts they need to a separate branch, `deploy`, which
GitHub Pages serves.  You never edit that branch.

Upgrading tex-site means changing the version in the workflow file.  With
`@v1`, as below, you get every compatible release automatically and need
to change nothing.

## Set up in the browser

1. **Create the repository.**  Go to <https://github.com/new>.  Choose a
   name, for example `notes`.  Select **Public**, tick **Add a README
   file**, and click **Create repository**.  Everything in the repository
   will be published; see the [trust model](#trust-model).
2. **Add the configuration.**  On the repository page, click
   **Add file → Create new file**.  Name the file `config.json` and paste
   the text below.  Replace the title with yours, and `OWNER/REPO` with
   your user name and the repository name, for example `jdoe/notes`.  Click
   **Commit changes…** and then **Commit changes**.

   ```json
   {
     "site": {
       "title": "Number theory notes",
       "author": "J. Doe",
       "githubRepository": "OWNER/REPO"
     }
   }
   ```

3. **Add a note.**  Click **Add file → Upload files**, drag in a
   standalone `.tex` file (see [Write a TeX note](#write-a-tex-note)), and
   commit.  Upload its images, bibliography and shared preamble the same
   way.
4. **Add the workflow.**  Click **Add file → Create new file**.  Type the
   name `.github/workflows/site.yml`; the slashes create the folders.  Paste
   the text below and commit.

   ```yaml
   name: Publish site
   on:
     push:
       branches: [main]
     workflow_dispatch:
       inputs:
         rebuild_all:
           description: Rebuild all notes.
           type: boolean
           default: false
         force:
           description: Space-separated notes to rebuild.
           type: string
           default: ''
         deploy_branch:
           description: Branch for the generated snapshot.
           type: string
           default: deploy

   permissions:
     contents: write

   concurrency:
     group: tex-site-${{ inputs.deploy_branch || 'deploy' }}

   jobs:
     publish:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
           with:
             fetch-depth: 0
         - uses: ultronozm/tex-site@v1
           with:
             rebuild-all: ${{ inputs.rebuild_all || false }}
             force: ${{ inputs.force || '' }}
             deploy-branch: ${{ inputs.deploy_branch || 'deploy' }}
   ```

5. **Watch the build.**  Open the **Actions** tab.  A run called
   **Publish site** starts after the commit.  The first run takes several
   minutes, because it installs TeX; later runs are faster.  Wait for the
   green check mark.  A red cross means that something failed; see
   [Troubleshooting](#troubleshooting).
6. **Turn on GitHub Pages, once.**  Open **Settings → Pages**.  Under
   **Build and deployment**, set **Source** to **Deploy from a branch**.
   Under **Branch**, choose `deploy` and `/ (root)`, and click **Save**.
   The `deploy` branch appears after the first successful run of step 5.
7. **Open the site.**  After a minute or two, the Pages settings show the
   address, `https://OWNER.github.io/REPO/`.  The index lists your notes,
   and each note has an HTML page and a PDF.

From then on, to publish, commit a `.tex` file: upload it, edit it in the
browser, or push it from your computer.  The site updates a few minutes
later.

Two optional starter files are useful later: [.gitignore](../templates/.gitignore),
if you also build on your own computer, and [AGENTS.md](../templates/AGENTS.md),
instructions for coding agents that work on the repository.

`config.json` accepts more settings, all optional; see the
[configuration reference](config.md).  If your notes are on a branch other
than `main`, set `site.sourceBranch` and change `branches: [main]` in the
workflow.

## Write a TeX note

Save a standalone LaTeX document such as `parity.tex` at the repository
root.  Give it a simple, stable filename.  It will be published as
`parity.pdf` and `parity.html`.  Use a title and an optional abstract for
the index.  Give every numbered statement a `\label`, as well as the sections
and equations you refer to: the web page then shows the number LaTeX
gives it.  Unlabeled statements keep pandoc's own count unless you set
[`html.numberUnlabeled`](config.md).

```latex
\documentclass[reqno]{amsart}
\usepackage{amsmath}
\newtheorem{theorem}{Theorem}
\begin{document}
\title{Parity of squares}
\begin{abstract}
A short note on squares of even integers.
\end{abstract}
\maketitle
\begin{theorem}\label{thm:even-square}
The square of an even integer is even.
\end{theorem}
\end{document}
```

Keep images, shared preambles, and bibliography files in the repository.
You can organize them under directories such as `shared/` and
`images/`.  Reference the files with relative paths.  For example, use
`\input{shared/preamble}` or `\bibliography{shared/refs}` with the
appropriate LaTeX setup.  Only root-level notes build as separate pages.
For a root-level input file such as `common.tex`, add its filename or
stem to `exclude` in `config.json`.

```json
{
  "exclude": ["common.tex"]
}
```

Merge these examples into your existing JSON object.  Track shared inputs
so the build can record them as dependencies.
[Planning rules](building.md#plan-the-build)

### What converts well

Standard LaTeX with `amsart`, `amsthm`, and `amsmath` converts well, as do
`xr-hyper` references and bibliographies written with `thebibliography` or
BibTeX.  TikZ pictures, unusual packages, and heavy custom macros may be
missing from the HTML.  Check the HTML after publishing.  Every successfully
built TeX note includes its PDF.

## Reference another note

Use the LaTeX `xr` mechanism.  For PDF hyperlinks, use the setup below,
as in the [cross-reference fixture](../tests/fixtures/basic/a.tex).
Here `other.tex` defines `\label{thm:result}`.

```latex
% In the preamble
\usepackage{hyperref}
\usepackage{xr-hyper}
\externaldocument[prefix-]{other}

% In the document body
See Theorem~\ref{prefix-thm:result}.
```

Put each `\externaldocument` at the start of its own line and use the other
note's stem as the argument.  In HTML, the resolved link points to
`other.html#thm:result`.

References between notes resolve automatically, including mutual ones.
[Cross-reference build details](building.md#compile-and-convert)

## Write an Org note

Save a root-level `.org` file with a title and an optional description.
Org is a plain-text markup format.  For example, `reading.org` becomes
`reading.html` and appears in the index.

```org
#+TITLE: Reading notes
#+DESCRIPTION: A short description for the index.

* Parity
See [[file:parity.html#thm:even-square][the theorem on squares]].
```

Reserve `index.org` for the index template and give each TeX or Org note
a distinct stem so the generated HTML filenames are distinct.

## Remove or rename a note

Delete the source with `git rm`, or rename it with `git mv`, and commit
the change.  Renaming changes the published URLs, so update references
and `\externaldocument` imports.  To keep the source published but stop
generating its note page, add its filename or stem to `exclude`.  See how
the [build removes old outputs](building.md#remove-old-outputs).

## Trust model

The publishing workflow runs hooks, `build.elisp`, and `latexmk`
(including any repository `latexmkrc`) with a token that can write to
the repository.  Never add a `pull_request` trigger to that workflow.
Review changes to `config.json`, `*.el`, `latexmkrc`, and scripts as
executable code.
You can pin the starter workflow's `actions/checkout@v4` to a reviewed
commit SHA and record the tag in a comment.

The deploy branch publishes the entire tracked tree to Pages, even if your
repository is private.  Keep private material and secrets out of your
repository.  `exclude` controls which notes are built.

Readers' browsers load MathJax from jsDelivr.  The default index also
loads jQuery and DataTables from their CDNs.  When the comments module is
enabled, opening **Discussion** contacts giscus.app.

## Set up from the command line

This replaces steps 2–4 above if you prefer a terminal.  It needs Git and
Python 3.9 or later, and works the same for a new repository or one that
already holds notes.

```sh
git clone https://github.com/ultronozm/tex-site.git   # tex-site, beside your notes
git -C tex-site checkout --detach refs/tags/v1
git clone https://github.com/OWNER/REPO.git notes      # your repository
cd notes
../tex-site/bin/tex-site init
```

`init` writes the four starter files: `.github/workflows/site.yml`,
`config.json`, `.gitignore` and `AGENTS.md`.  It writes nothing if any of
them already exists.  Edit `config.json` as in step 2, add your notes, and
push:

```sh
git add .
git commit -m "Set up tex-site"
git push
```

Then continue with steps 5–7 above.

## Install local tools

Local builds use Git, Python 3.9 or later, Bash, Perl, TeX Live with
`latexmk`, Pandoc 3.12 or later, and Emacs 29 or later.

- **macOS with Homebrew.**  Run `brew install git python emacs` and
  `brew install --cask mactex-no-gui` for MacTeX with `latexmk`.  Open a
  new terminal and check that `/Library/TeX/texbin` is on `PATH`.
- **Debian or Ubuntu.**  Run
  `sudo apt install git python3 emacs perl latexmk texlive-latex-extra texlive-science texlive-fonts-recommended`.
  If the packaged Emacs is older than 29, use a newer distribution
  release or backport that provides Emacs 29 or later.
- **Pandoc.**  Download 3.12 or later for your OS and architecture.  Use
  the macOS installer or install the Debian package with
  `sudo apt install ./pandoc-*.deb` from the directory with the download.
  [Pandoc releases](https://github.com/jgm/pandoc/releases)

## Preview locally

From your repository, use the same tex-site checkout as in the
[command-line setup](#set-up-from-the-command-line).

```sh
../tex-site/bin/tex-site check
../tex-site/bin/tex-site preview --port 8000
```

Open `http://localhost:8000/`.  The preview uses tracked and unignored new
files.  It writes the completed site to `_site/` and reuses outputs on
later runs.  Press Ctrl-C to stop the server.  Omit `--port` to build the
directory without starting a server.  Add `--all` to rebuild every eligible
note.  See the [build exit statuses](building.md#build-exit-statuses) for
when the preview updates.

To compile and render a single TeX note in the source directory, run the
following.  This writes the PDF, HTML and TeX build files beside the note.
Use preview to refresh the site index.

```sh
../tex-site/bin/tex-site convert parity.tex
```

## Customize the index and stylesheet

Copy the [default index](../engine/index.org) to `index.org` at the root
and edit its `#+TITLE:`, `#+AUTHOR:`, and content.  The copy replaces the
entire default template.  Keep its table script if you want the default
listing, which reads the generated `listing.json`.

Copy the [default stylesheet](../engine/tex.css) to `tex.css` at the root
and edit it.  Your file replaces the whole default stylesheet.  Commit it
along with any assets it needs.

## Enable modules

Modules are off until listed in `config.json`.  Read the
[module guide](modules.md) for exercises, reference previews, and comments.
To publish a series of numbered exercise sheets, follow
[Set up a workbook](workbook.md).

## Other hosts

GitHub, with Actions and Pages, is the supported route.  The build itself
does not need GitHub: `tex-site preview` (see [Preview locally](#preview-locally))
writes a complete static site to `_site/`, which any web server can serve.
Recipes for other hosts' CI and pages may follow if there is demand.

## Troubleshooting

- **The run fails at "Deploy snapshot" with "Permission denied" or 403.**
  The workflow may not write to the repository.  Open **Settings → Actions
  → General**, choose **Read and write permissions** under **Workflow
  permissions**, click **Save**, and re-run the failed run.
- **Pages offers no `deploy` branch.**  The first **Publish site** run has
  not finished successfully yet.  Wait for it, or open it under **Actions**
  to see what failed.
- **The site address shows 404.**  Pages takes a minute or two after the
  first deploy.  Check that **Settings → Pages** publishes `deploy`,
  folder `/ (root)`.
- **A red run updated the site.**  Some notes or hooks failed, and the rest
  of the completed build deployed.  Failed notes keep their previous PDF
  and HTML when available.  Open **Actions → Publish site** and read the
  run's **Summary**.  Expand **Build site** in the **publish** job for logs.
- **A TeX package is missing.**  Use the TeX Live package name in
  [`latex.texlive.packages`](config.md#latex).  Supply the whole package list,
  including the defaults you still need.
- **A package needs shell escape.**  Full shell escape is off by default.
  `latex.shellEscape` enables it for trusted documents that require it.
- **The first run is slow.**  TeX Live installation takes time on a cold
  runner.  Later runs normally use the cache.
- **References show question marks.**  Check the TeX link report for missing
  aux files and dangling labels.  Check the target filename and import prefix.
- **Rebuild everything.**  Engine and config changes usually trigger a full
  rebuild automatically.  To request one, open **Actions → Publish site → Run workflow**.
  Choose the source branch, check `rebuild_all`, and click **Run workflow**.
  This starts a manual `workflow_dispatch` run.

## Upgrade

See the [changelog](../CHANGELOG.md) and [upgrading guide](upgrading.md).
