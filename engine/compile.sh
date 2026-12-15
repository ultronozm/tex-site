#!/bin/bash
set -e

# With --reuse, latexmk starts from the note's existing aux file instead of
# removing its generated files first.  It still runs pdflatex at least once.
force=-gg
if [[ $1 == --reuse ]]; then
    force=-g
    shift
fi

shell_escape=$(python3 - <<'PYTHON'
import json

try:
    with open("config.json", encoding="utf-8") as config:
        if json.load(config).get("latex", {}).get("shellEscape") is True:
            print("-shell-escape")
except FileNotFoundError:
    pass
PYTHON
)

flags=(-pdf -view=none "$force")
if [[ -n $shell_escape ]]; then
    flags+=("$shell_escape")
fi
echo "Compiling $1"
exec latexmk "${flags[@]}" "$1"
