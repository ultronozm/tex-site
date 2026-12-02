# Set up a tex-site

You can set up and publish your site with a GitHub account and a browser.
GitHub Actions runs the build tools for you.

## Create the repository

Create a GitHub repository for your notes.  These instructions use `main`
for the source branch.  If you already have files, use the template list
below to add the missing files and merge changes into existing ones.

### Use the GitHub web editor

Create each file in your repository with **Add file → Create new file**.
On an empty repository's **Quick setup** screen, use **creating a new file**
for the first one.  Copy each template from the tex-site ref used by the
workflow.  [Version and tag details](upgrading.md#future-upgrades)

| Template | Path in your repository |
| --- | --- |
| [workflow.yml](../templates/workflow.yml) | `.github/workflows/site.yml` |
| [config.json](../templates/config.json) | `config.json` |
| [AGENTS.md](../templates/AGENTS.md) | `AGENTS.md` |
| [.gitignore](../templates/.gitignore) | `.gitignore` |

### Set the site details

Add your repository to `config.json` to show GitHub source history links
on note pages.  Set `sourceBranch` for history links if you use a branch
other than `main`, and update the push trigger in the workflow to match.

```json
{
  "site": {
    "title": "Number theory notes",
    "githubRepository": "OWNER/REPO"
  }
}
```

`site.title`, `site.author` and `site.email` fill the header of the default
index page.  A [custom index.org](#customize-the-index-and-stylesheet) sets
its own.

## Write a TeX note

Save a standalone LaTeX document such as `parity.tex` at the repository
root.  Give it a simple, stable filename.  It will be published as
`parity.pdf` and `parity.html`.  Use a title and an optional abstract for
the index.  Add labels to statements, sections, and equations you want to
reference.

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

## Push and enable GitHub Pages

Commit your sources and starter files to `main`.  In the browser, use
**Commit changes**.  From the command line, for the TeX example above, run
the following from your repository.

```sh
git add .github/workflows/site.yml config.json AGENTS.md .gitignore parity.tex
git commit -m "Set up tex-site"
git push -u origin main
```

Under **Actions**, select **Publish site** and open the run for your push.
The workflow installs the build tools, compiles and converts the notes,
generates the index, checks links, and pushes a snapshot to `deploy`.
The first run can finish before Pages is enabled.

After the branch exists, open the repository's **Settings → Pages**.
Under **Build and deployment**, set **Source** to **Deploy from a branch**.
Under **Branch**, select **deploy** and **/ (root)**, then click **Save**.
Once Pages publishes, click **Visit site** in the Pages settings.  A
project site normally uses `https://OWNER.github.io/REPO/`.  A user or
organization site named `OWNER.github.io` uses `https://OWNER.github.io/`.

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

## Use the command line

To create the starter files locally, clone your empty repository and put
a local copy of tex-site alongside it.  Use the same tex-site ref as the
workflow.

```sh
git clone https://github.com/ultronozm/tex-site.git tex-site
git -C tex-site checkout --detach refs/tags/v1
git clone https://github.com/OWNER/REPO.git notes
cd notes
git branch -m main
../tex-site/bin/tex-site init
```

Replace `OWNER/REPO` with your repository.  These commands require Git and
Python 3.9 or later.  `init` stops before writing anything if one of the
four starter paths already exists.  Then [set the site details](#set-the-site-details)
and [push and enable GitHub Pages](#push-and-enable-github-pages).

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
[command-line setup](#use-the-command-line).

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

## Troubleshooting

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
