#!/bin/bash
set -eo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
mathjax_url=https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml-full.js

if command -v pandoc >/dev/null; then
    # Pandoc reads the .sty files it finds through TEXINPUTS and expands
    # their macros; a full TeX tree there (AUCTeX's preview.sty, for one)
    # can send it into an endless loop.  Unset, it searches only the
    # content root, where a site's own .sty files live.
    pandoc=(env -u TEXINPUTS pandoc)
elif command -v docker >/dev/null; then
    pandoc=(docker run --rm -i --user "$(id -u):$(id -g)"
            --volume "$PWD:$PWD" --workdir "$PWD" pandoc/core:3.12)
else
    echo "Neither pandoc nor docker found" >&2
    exit 1
fi

preprocess() {
    # Pandoc drops \path; \texttt also needs TeX specials escaped.
    perl -pe 's/\\path\{([^{}]*)\}/"\\texttt{".($1 =~ s{([_#%&\$])}{\\$1}gr)."}"/ge'
}

flags=(--wrap=none --from=latex "--mathjax=$mathjax_url")
if [[ $1 == --fragment ]]; then
    # Bibliography entries use the same Pandoc backend as the document.
    preprocess | "${pandoc[@]}" "${flags[@]}" --to=html
    exit
fi

file=$1
converted_file=${2:-"${file%.tex}.html"}
echo "Converting $file to HTML"

# Publish the page only after Pandoc and all postprocessing hooks succeed.
scratch=$(mktemp -d "$(dirname -- "$converted_file")/.tex2html.XXXXXX")
pending="$scratch/page.html"
trap 'rm -f -- "$pending"; rmdir -- "$scratch"' EXIT
preprocess < "$file" |
    "${pandoc[@]}" "${flags[@]}" --standalone --citeproc --toc > "$pending"

emacs -Q --batch -l "$script_dir/tex2html.el" \
    --eval '(tex2html-postprocess-file (pop command-line-args-left) (pop command-line-args-left))' \
    "$pending" "$file"
mv -f -- "$pending" "$converted_file"
