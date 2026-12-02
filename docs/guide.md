# Set up a tex-site

## Prerequisites

For a site built on GitHub, you need a GitHub account and a browser. GitHub
Actions runs the build tools for you. GitHub Pages availability and visibility
for private repositories depend on your GitHub plan and settings.

For local preview, use Git, Python 3.9 or later, TeX Live with `latexmk`,
pandoc 3.12, and Emacs 29 or later. The local commands use a Unix-like
environment with Bash and Perl. You can keep editing notes in your usual
editor.

## Create the repository

Create a GitHub repository for your notes. These instructions use `main`
for the source branch. Start with an empty repository if you plan to use
`init`. If you already have files, use the template list below to add the
missing files and merge any changes into existing ones.

### Use the command line

Clone the empty child repository and get a tex-site checkout alongside it.
Use the same engine ref as your workflow, which starts at `v1`.

```sh
git clone https://github.com/ultronozm/tex-site.git tex-site
git -C tex-site checkout --detach refs/tags/v1
git clone https://github.com/OWNER/REPO.git notes
cd notes
git branch -m main
../tex-site/bin/tex-site init
```

Replace `OWNER/REPO` with your repository. `init` needs Python but does
not call the typesetting tools. It stops before writing anything if one of
the four starter paths already exists.

### Use the GitHub web editor

Create each file in your repository with **Add file → Create new file**.
On an empty repository's **Quick setup** screen, use **creating a new file**
for the first one. Copy each template from the engine ref used by the
workflow.

| Template | Path in your repository |
| --- | --- |
| [workflow.yml](../templates/workflow.yml) | `.github/workflows/site.yml` |
| [config.json](../templates/config.json) | `config.json` |
| [AGENTS.md](../templates/AGENTS.md) | `AGENTS.md` |
| [.gitignore](../templates/.gitignore) | `.gitignore` |

### Set the site details

Add your repository to `config.json` to show GitHub source history links
on note pages. Set `sourceBranch` for history links if you use a branch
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
index page.  A [custom index.org](#customise-the-index-and-stylesheet) sets
its own.

## Write a TeX note

Save a standalone LaTeX document such as `parity.tex` at the repository
root. Give it a simple, stable filename. It will be published as
`parity.pdf` and `parity.html`. Use a title and an optional abstract for
the index. Add labels to statements, sections, and equations you want to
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
You can organise them under directories such as `shared/` and
`images/`. Reference the files with relative paths. For example, use
`\input{shared/preamble}` or `\bibliography{shared/refs}` with the
appropriate LaTeX setup. Only root-level notes build as separate pages.
For a root-level input file such as `common.tex`, add its filename or
stem to `exclude` in `config.json`.

```json
{
  "exclude": ["common.tex"]
}
```

Merge these examples into your existing JSON object. If a changed shared
input is referenced with a directory or extension, check the
[dependency rule](building.md#plan-the-build) and use
[`build.rebuildAllOn`](config.md#build) or request a full rebuild as needed.
Check HTML as well as PDF when using custom macros or included files.

## Reference another note

Use the LaTeX `xr` mechanism. For PDF hyperlinks, use the setup below,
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

Use the other note's stem as the argument. Its aux file supplies the
numbers. The build reuses aux files for unchanged notes and builds
selected TeX notes in filename order. It retries failed notes once, then
rebuilds successful importers that ran before a successful target. This
covers the usual case where two notes refer to each other. In HTML, the
resolved link points to `other.html#thm:result`.

## Write an Org note

Save a root-level `.org` file with a title and an optional description.
Org is a plain-text markup format. For example, `reading.org` becomes
`reading.html` and appears in the index.

```org
#+TITLE: Reading notes
#+DESCRIPTION: A short description for the index.

* Parity
See [[file:parity.html#thm:even-square][the theorem on squares]].
```

Reserve `index.org` for the index template and give each TeX or Org note
a distinct stem so the generated HTML filenames are distinct.

## Push and enable GitHub Pages

Commit your sources and starter files to `main`. In the browser, use
**Commit changes**. From the command line, for the TeX example above, run
the following from the child repository.

```sh
git add .github/workflows/site.yml config.json AGENTS.md .gitignore parity.tex
git commit -m "Set up tex-site"
git push -u origin main
```

Under **Actions**, select **Publish site** and open the run for your push.
The workflow installs the build tools, compiles and converts the notes,
generates the index, checks links, and pushes a snapshot to `deploy`.

After the branch exists, open the repository's **Settings → Pages**.
Under **Build and deployment**, set **Source** to **Deploy from a branch**.
Under **Branch**, select **deploy** and **/ (root)**, then click **Save**.
Once Pages publishes, click **Visit site** in the Pages settings. A
project site normally uses `https://OWNER.github.io/REPO/`. A user or
organisation site named `OWNER.github.io` uses `https://OWNER.github.io/`.

**Everything tracked in the source repository goes to the deploy branch**,
including notes, images, preambles, bibliographies, configuration, and
scripts. On a public site, assume readers can get those files. `exclude`
only controls which notes are built. Keep private material and secrets
out of the source repository.

## Preview locally

From the child repository, use the same tex-site checkout as in the
[command-line setup](#use-the-command-line).

```sh
../tex-site/bin/tex-site check
../tex-site/bin/tex-site preview --port 8000
```

Open `http://localhost:8000/`. The preview uses tracked and unignored new
files. It writes the completed site to `_site/` and reuses outputs on
later runs. Press Ctrl-C to stop the server. Omit `--port` to build the
directory without starting a server. Add `--all` for a fresh build of
every eligible note.

To compile and render a single TeX note in the source directory, run the
following. This writes the PDF, HTML and TeX build files beside the note.
Use preview to refresh the site index.

```sh
../tex-site/bin/tex-site convert parity.tex
```

## Customise the index and stylesheet

Copy the [default index](../engine/index.org) to `index.org` at the root
and edit its `#+TITLE:`, `#+AUTHOR:`, and content. The copy replaces the
entire default template. Keep its table script if you want the default
listing, which reads the generated `listing.json`.

Copy the [default stylesheet](../engine/tex.css) to `tex.css` at the root
and edit it. Your file replaces the whole default stylesheet. Commit it
along with any assets it needs.

## Enable modules

Modules are off until listed in `config.json`. Read the
[module guide](modules.md) for exercises, reference previews, and comments.
Exercise controls require an explicit nonempty `documents` list, for example
`["parity.tex"]`. Use labeled exercise environments on those pages.
Use `["*"]` only if you intend to opt every TeX note in.

## Troubleshooting

- **Compilation or conversion failed.** Open **Actions → Publish site**,
  select the run, and read its **Summary**. Open the **publish** job and
  expand **Build site** for the tool logs. If a TeX note still fails after
  rebuilding attempts, the workflow carries forward its previous PDF and
  HTML when available and marks the run failed.
- **A TeX package is missing.** Use the TeX Live package name in
  [`latex.texlive.packages`](config.md#latex). Supply the whole package list,
  including the defaults you still need.
- **A package needs shell escape.** Full shell escape is off by default.
  `latex.shellEscape` enables it for trusted documents that require it.
- **The first run is slow.** TeX Live installation takes time on a cold
  runner. Later runs normally use the cache.
- **References show question marks.** Check the TeX link report for missing
  aux files and dangling labels. Check the target filename and import prefix.
- **Rebuild everything.** Open **Actions → Publish site → Run workflow**.
  Choose the source branch, check `rebuild_all`, and click **Run workflow**.
  This starts a manual `workflow_dispatch` run.

## Upgrade

Read the [changelog](../CHANGELOG.md) and [upgrading guide](upgrading.md).
For a site pinned to an exact release, update the action ref in
`.github/workflows/site.yml` and preview with the matching CLI.
