# Design philosophy

## Your notes are just LaTeX

A tex-site repository is a folder of ordinary LaTeX documents.  Each note
compiles on its own with `pdflatex` or `latexmk`.  Notes refer to one another
with the standard `xr-hyper` package:

```latex
\usepackage{hyperref}
\usepackage{xr-hyper}
\externaldocument[other-]{other}
...
See Theorem~\ref{other-thm:main}.
```

Compile the notes offline, with no tex-site at all, and you get a set of PDF
files whose references and links reach across files: a small hyperlinked
library, or wiki, of PDFs.  That is the content, and it is complete in
itself.

tex-site adds a presentation.  It builds the same files into a website, with
an HTML page beside each PDF and the cross-references as web links, an index,
and, if you ask, reading aids such as reference previews or exercise
tracking.  To publish, you commit a `.tex` file and push.  There is no export
step, no second format, and no database.

Org notes are supported as a convenience, with HTML output only, outside
the linked PDF model.

## The test

Take the site away and you still have a folder of LaTeX files that compile
into the same linked PDFs.  Every feature has to pass that test.

So a feature may read structure from your notes, provided the structure is
ordinary LaTeX:

- **Standard LaTeX.**  Theorem-like environments, `\label`, `\ref`, `\eqref`,
  `\cite` and `\externaldocument` already carry most of what a site needs.
  The exercises module, for example, tracks labeled `problem` and `exercise`
  environments.  The label is the exercise's identity, and the note needs no
  special syntax.
- **Conventions.**  A site can agree on how to write something, for instance
  hints as a `description` list whose items are `\ref`s to the problems, and
  have its own extensions read that.  The file still compiles, and the
  convention reads naturally in the PDF.
- **New markup, defined in LaTeX.**  If a feature needs markup of its own, it
  comes with a LaTeX definition, for instance a small `.sty` file in the
  repository that defines the environment.  The definition produces
  sensible PDF output or leaves the markup invisible in the PDF.

Site choices such as the title and enabled modules live in `config.json`
beside the notes.

## Consequences

- **The PDF is authoritative.**  Labeled statements, equations and sections
  carry LaTeX's numbers in HTML.  Unlabeled statements keep Pandoc's count
  unless [`html.numberUnlabeled`](config.md#html) is enabled and the
  converter can infer their counter.  Label anything you refer to.
- **Leaving is free.**  Delete the starter files (`config.json`,
  `.github/workflows/site.yml`, `AGENTS.md` and `.gitignore`) and the deploy
  branch.  The LaTeX documents still compile on their own.
- **The engine is replaceable.**  The site's workflow selects the engine
  version.  See the [upgrade guide](upgrading.md#choose-a-version).

## Related tools

- **LaTeX-to-HTML converters** (LaTeXML, tex4ht, plasTeX, lwarp, Pandoc)
  turn LaTeX documents into web pages.  tex-site uses Pandoc for conversion
  and builds the links between notes and the site index.
- **Gerby**, behind the Stacks project and Kerodon, publishes one large
  LaTeX book as a searchable website with permanent tags, served by a
  database-backed application.  tex-site is for many small notes and
  produces a static site.
- **Lean blueprints** publish one LaTeX document from GitHub on each push,
  with a dependency graph, for a formalization project.
- **Quarto, Forester and PreTeXt** build linked sites and books from their
  own source formats.  With tex-site the source stays LaTeX.

## What it is not

It is not a content management system, and it has no format of its own.  It
is a build step that publishes a folder of LaTeX documents on the web, linked
as they are in the PDFs.
