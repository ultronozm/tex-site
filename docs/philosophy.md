# Design philosophy

## Your notes are just LaTeX

A tex-site repository is a folder of ordinary LaTeX documents. Each note
compiles on its own with `pdflatex` or `latexmk`. Notes refer to one another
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
library, or wiki, of PDFs. That is the content, and it is complete without us.

tex-site only adds a presentation. It builds those same files into a website,
with an HTML page beside each PDF and the cross-references as web links. It
also adds an index and, if you ask, a few reading aids. To publish, you commit
a `.tex` file and push. There is no export step, no second format, and no
database. Nothing needs converting back if you stop using tex-site.

## What follows from this

- **No web-only markup.** No feature may ask you to change a note in a way
  that plain `pdflatex` would reject, or that only makes sense on the web.
  The engine reads the LaTeX you already write: theorem environments,
  `\label`, `\ref`, `\eqref`, `\cite`, `\externaldocument`.
- **Site choices live beside the notes, not in them.** The title, the index
  and the optional modules are set in `config.json`. Exercise tracking, for
  example, is switched on per note there. The note keeps its usual
  `\begin{problem}\label{...}` and needs no special syntax.
- **The PDF is authoritative.** The HTML follows it. Numbers on the web are
  the numbers LaTeX assigned, read from the `.aux` files, so a reference reads
  the same in both. Where the HTML differs from the PDF, that is a bug in the
  engine, not in your note.
- **Leaving is free.** The repository is your notes plus a configuration file
  and a short workflow file. Delete those two files and you still have a
  folder of LaTeX documents that compile.
- **The engine is replaceable.** Sites pin an engine version. They upgrade
  when they choose, and they never merge the engine's code into their own.

## What it is not

It is not a content management system or a blogging platform, and it has no
format of its own. It is a build step that publishes a folder of LaTeX
documents, and keeps them linked, on the web.
