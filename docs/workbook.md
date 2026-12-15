# Set up a workbook

A workbook is a set of LaTeX exercise sheets meant to be read in order.
Each sheet becomes a numbered chapter with an HTML page and a PDF.
On the site, readers can mark problems done, save solutions, open hints,
and work through one problem at a time with reading cards.  The index
shows sheet counts and has a **Your progress…** panel.

## Set up the repository

Create your GitHub repository as in step 1 of the
[setup guide](guide.md#set-up-in-the-browser).  Follow the
[command-line setup](guide.md#set-up-from-the-command-line) through
`../tex-site/bin/tex-site init` and [install the local tools](guide.md#install-local-tools).
Run the commands below from your workbook repository.

The workbook files and publishing workflow go at these paths.

```text
.github/workflows/site.yml
config.json
index.org
divisibility.tex
common-divisors.tex
chapters.tex              # generated in the numbering step
```

Replace `config.json` with the following.  Choose a `site.id` unique among
your sites on the same origin.  Keep it fixed forever once readers have
saved progress, since it identifies the workbook in browser storage.

```json
{
  "site": {
    "id": "divisibility-workbook",
    "title": "Divisibility workbook"
  },
  "modules": {
    "chapters": {},
    "exercises": {"documents": ["*"]}
  }
}
```

The chapters module takes the chapter order from `index.org`.  The
exercises module applies to all sheets with this configuration.

## Write the sheets and index

Copy [divisibility.tex](../example-workbook/divisibility.tex) as the first
sheet.  Save the following as `common-divisors.tex`.

```latex
\documentclass{amsart}
\usepackage{hyperref}
\usepackage{xr-hyper}
\externaldocument[div-]{divisibility}
\newcounter{chap}
\input{chapters}\chapnumber{\jobname}
\renewcommand{\thesection}{\thechap.\arabic{section}}
\newtheorem{problem}{Problem}[section]

\begin{document}
\title{Common divisors}
\maketitle

\section{Remainders}\label{sec:remainders}

We use Problem~\ref{div-pr:subtract-multiple} to find common divisors.

\begin{problem}\label{pr:same-divisors}
  Let $a,b,q,r$ be integers with $a=qb+r$ and $0\le r<b$.  Show that the
  positive common divisors of $a$ and $b$ are exactly those of $b$ and $r$.
\end{problem}

\begin{problem}\label{pr:gcd-84-30}
  Show that the greatest common divisor of $84$ and $30$ is $6$.
\end{problem}

\section*{Hints}
\begin{description}
  \item[\ref{pr:same-divisors}] Use $r=a-qb$ in one direction and $a=r+qb$
    in the other.
  \item[\ref{pr:gcd-84-30}] Apply the previous problem repeatedly, starting
    by dividing $84$ by $30$.
\end{description}
\end{document}
```

Use the other sheet's filename stem in `\externaldocument`.  Its optional
prefix `div-` is prepended to the imported labels in `\ref`.  In the
`Hints` section, start the `description` list directly with an `\item`
and use `\item[\ref{pr:...}]` to attach each hint to a problem on that sheet.

Save `index.org` with one `file:` link to each sheet's `.html` page, in
reading order.

```org
#+TITLE: Divisibility workbook
#+OPTIONS: toc:nil

- [[file:divisibility.html][Divisibility]]
- [[file:common-divisors.html][Common divisors]]
```

Stage the sheets so tex-site can find them.  Generate the chapter numbers,
then stage the numbered index and the LaTeX table.

```sh
git add divisibility.tex common-divisors.tex
../tex-site/bin/tex-site chapters update
git add index.org chapters.tex
```

Repeat these commands after adding a sheet or changing the reading order,
using the new sheet filenames as needed.  Commit `index.org` and
`chapters.tex` together so the site and offline PDFs use the same numbers.

The same files compile with `pdflatex` into linked PDFs without tex-site.
Run `latexmk -pdf` on each sheet in the order shown so that the second
sheet can read the first sheet's `.aux` file.

```sh
latexmk -pdf divisibility.tex
latexmk -pdf common-divisors.tex
```

## Preview and publish

```sh
../tex-site/bin/tex-site preview --port 8000
```

Open `http://localhost:8000/`.  Check that the chapters are numbered 1
and 2, the reference on the second sheet opens the first sheet's problem,
and each problem has completion, solution, and hint controls.  Mark a
problem done and return to the index to see the sheet count.  Press Ctrl-C
to stop the server.  Stage the remaining files, then commit and push.

```sh
git add config.json .github/workflows/site.yml .gitignore AGENTS.md
git commit -m "Set up the workbook"
git push
```

Finish [the Pages setup](guide.md#set-up-in-the-browser) from step 5.

## Reader data and privacy

By default, progress and solutions stay in the reader's browser, where
scripts on the same origin can access them.  Readers can export a backup
from **Your progress…** on the index.  See
[Reader storage and backups](modules.md#reader-storage-and-backups).

### Optional sync

To offer encrypted progress sync across devices, deploy your own Worker
from the template and set `modules.exercises.sync.endpoint` to its URL.
Follow the [sync setup](modules.md#sync-setup).

### Optional AI feedback

To offer solution reviews, configure `modules.exercises.feedback.providers`.
When a reader requests feedback, their browser sends their solution and
the relevant sheet text directly to the chosen provider using their own
API key.  See the [feedback setup](modules.md#feedback-setup).

## Work through a workbook in Emacs

`emacs/tex-site-workbook.el` works through any workbook from a checkout of
its repository.  List the checkouts in `tex-site-workbook-directories`.
`M-x tex-site-workbook` lists the sheets of the current workbook in reading
order, from the guide; with a prefix argument it asks which workbook.  In a
TeX file of your own solutions, `tex-site-workbook-solutions-mode` inserts
problem statements, jumps to the source of any labeled item, and sends
solutions or questions to an agent-shell session in the checkout that
referees them.  The package reads the title, site URL and referee
instruction from `config.json`, and finds the guide as the one file named
`*__guide.org`.  See the file's Commentary for setup.  Unlike the rest of
tex-site, the file is licensed under the GNU General Public License,
version 3 or later.

## Conventions that help

- Give each problem one idea to work through.
- Label every numbered statement so the HTML and PDF use the same numbers.
- Keep each published problem label and its sheet filename.  Progress is
  keyed by both, as `FILE.tex#label`.
