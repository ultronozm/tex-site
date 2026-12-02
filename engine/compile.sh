#!/bin/bash
set -e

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

flags=(-pdf -view=none -gg)
if [[ -n $shell_escape ]]; then
    flags+=("$shell_escape")
fi
echo "Compiling $1"
exec latexmk "${flags[@]}" "$1"
