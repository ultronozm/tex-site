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
library, or wiki, of PDFs.  That is the content, and it is complete without
us.

tex-site adds a presentation.  It builds the same files into a website, with
an HTML page beside each PDF and the cross-references as web links, an index,
and, if you ask, reading aids such as reference previews or exercise
tracking.  To publish, you commit a `.tex` file and push.  There is no export
step, no second format, and no database.

## The test

Take the site away and you still have a folder of LaTeX files that compile
into the same linked PDFs.  Every feature has to pass that test.

So a feature may read structure from your notes, provided the structure is
ordinary LaTeX:

- **Standard LaTeX.**  Theorem-like environments, `\label`, `\ref`, `\eqref`,
  `\cite` and `\externaldocument` already carry most of what a site needs.
  The exercises module, for example, tracks labelled `problem` and `exercise`
  environments.  The label is the exercise's identity, and the note needs no
  special syntax.
- **Conventions.**  A site can agree on how to write something, for instance
  hints as a `description` list whose items are `\ref`s to the problems, and
  have its own extensions read that.  The file still compiles, and the
  convention reads naturally in the PDF.
- **New markup, defined in LaTeX.**  If a feature needs markup of its own, it
  comes with a definition that compiles: a package or preamble macros that
  print something sensible in the PDF, or nothing.  The `sketches` package is
  an example.  Markup that only the web understands, or that breaks
  `pdflatex`, is out.

Choices about the site, rather than the mathematics, live beside the notes
in `config.json`: the title, the index, which modules are on, and which notes
they apply to.

## Consequences

- **The PDF is authoritative.**  The HTML follows it.  Numbers on the web are
  the numbers LaTeX assigned, read from the `.aux` files, so a reference reads
  the same in both.  Where the HTML differs from the PDF, the engine has a
  bug.
- **Leaving is free.**  Delete `config.json` and the workflow file and you
  have the folder of LaTeX documents you started with.
- **The engine is replaceable.**  Sites pin an engine version.  They upgrade
  when they choose, and never merge the engine's code into their own.

## Related tools

tex-site combines things other tools do well, for one purpose: publishing a
folder of independent LaTeX notes, linked as their PDFs are.

- **LaTeX-to-HTML converters** (LaTeXML, tex4ht, plasTeX, lwarp, pandoc)
  turn one document into a web page.  tex-site uses pandoc for that step and
  adds what a collection needs: LaTeX's own numbers on the page, links
  between notes, a PDF beside each page, and an index.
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
