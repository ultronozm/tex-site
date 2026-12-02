#!/bin/bash
set -eo pipefail

engine=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../engine" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
cd "$scratch"

git init -q
cat > config.json <<'JSON'
{
  "site": {"id": "smoke-notes", "title": "Smoke Notes"},
  "modules": {"exercises": {"documents": ["smoke.tex"]}}
}
JSON
cat > smoke.tex <<'TEX'
\documentclass{article}
\usepackage{amsmath,amsthm,amssymb,url}
\newcommand{\F}{\mathbb{F}}
\newtheorem{exercise}{Exercise}[section]
\begin{document}
\section{Test heading}\label{sec:test}
\begin{align}
  x &= \bar\F \tag{A1}\label{eq:first}\\
  y &= \begin{aligned} 1+1 \\ +1 \end{aligned}\label{eq:second}
\end{align}
\[
  \left\{\begin{aligned} a&=3\\ b&=4\end{aligned}\right.
\]
\begin{exercise}\label{ex:one}
Read \path{some_file} and see \eqref{eq:first} and \cite[Ch.~4]{sample}.
\end{exercise}
\begin{proof}[Proof of \eqref{eq:second}]
The first paragraph.

The second paragraph.
\end{proof}
\begin{thebibliography}{9}
\bibitem[Key]{sample} A \emph{sample} title.
\bibitem{other} Another book.
\end{thebibliography}
\end{document}
TEX

# Keep successful output short while showing the toolchain log on failure.
if ! { "$engine/compile.sh" smoke.tex && "$engine/convert.sh" smoke.tex; } > build.log 2>&1; then
    cat build.log >&2
    exit 1
fi

check() {
    if ! grep -Fq -- "$1" smoke.html; then
        printf 'Missing from smoke.html: %s\n' "$1" >&2
        cat build.log >&2
        exit 1
    fi
}

test -s smoke.pdf
grep -Fq '\newlabel{eq:first}{{{A1}}' smoke.aux
check 'mathjax@3.2.2/es5/tex-chtml-full.js'
check 'window.MathJax = {tex: {macros: '
check '\bar{\mathbb{F}}'
check '\tag{A1}\label{eq:first}'
check '\label{eq:second}\tag{1}'
check '\begin{aligned} 1+1'
check '\left\{\begin{aligned}'
check 'id="eq:second"'
check 'data-reference="eq:first">(A1)</a>'
check 'id="toc-sec:test">§1. Test heading</a>'
check 'data-tex-kind="exercise" data-tex-number="1.1"'
check 'data-progress-ids="[&quot;smoke.tex#ex:one&quot;]"'
check 'name="tex-site:source" content="smoke.tex"'
check 'id="tex-site-config">{"site":{"id":"smoke-notes","title":"Smoke Notes"}'
check 'src="tex-site/exercises/exercises.js"'
check 'href="tex-site/exercises/exercises.css"'
check '<code>some_file</code>'
check '[<a href="#ref-sample">Key</a>, Ch.'
check 'id="ref-sample"'
check '[Key]</span> A <em>sample</em> title.'
check '[1]</span> Another book.'
check 'role="button" tabindex="0" aria-expanded="true"'
check '<a href="smoke.pdf"'
check 'href="tex.css"'

echo "Pandoc/LaTeX smoke test passed."
