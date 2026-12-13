#!/bin/bash
set -eo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
mathjax_url=https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml-full.js

if ! command -v pandoc >/dev/null; then
    echo "pandoc not found" >&2
    exit 1
fi
# A full TeX tree in TEXINPUTS can send Pandoc's macro expansion into a loop.
# Unsetting it lets Pandoc find styles in the content root.
pandoc=(env -u TEXINPUTS pandoc)

preprocess() {
    # Pandoc drops \path; \texttt also needs TeX specials escaped.
    # Pandoc also drops the labels of \item[...] in enumerate and itemize;
    # keep them as text between U+E000 and U+E001, which postprocessing
    # turns into hanging labels.
    perl -CSD -pe '
        s/\\path\{([^{}]*)\}/"\\texttt{".($1 =~ s{([_#%&\$])}{\\$1}gr)."}"/ge;
        my ($code, $comment) = /^((?:[^%\\]|\\.)*)(.*)$/s;
        $code =~ s{\\(begin|end)\{([A-Za-z*]+)\}|\\item\[((?:[^][]|\[[^]]*\])*)\]}{
            my ($kind, $name, $label, $all) = ($1, $2, $3, $&);
            if (defined $kind) { $kind eq "begin" ? push(@env, $name) : pop(@env); $all }
            elsif (@env && $env[-1] =~ /^(?:enumerate|itemize)$/) { "\\item \x{E000}$label\x{E001} " }
            else { $all }
        }ge;
        $_ = $code . $comment;'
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
    "${pandoc[@]}" "${flags[@]}" --standalone \
        --lua-filter "$script_dir/keep-pinpoints.lua" --citeproc --toc > "$pending"

emacs -Q --batch -l "$script_dir/tex2html.el" \
    --eval '(tex2html-postprocess-file (pop command-line-args-left) (pop command-line-args-left))' \
    "$pending" "$file"
mv -f -- "$pending" "$converted_file"
