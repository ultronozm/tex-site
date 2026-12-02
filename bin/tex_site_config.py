"""Read and validate the child configuration and supply CI tool settings."""

import json
import os
from pathlib import Path
import sys
import uuid


TEXLIVE_PACKAGES = """\
scheme-basic
collection-latex
collection-latexextra
collection-latexrecommended
collection-mathscience
collection-fontsrecommended
collection-publishers
latexmk
cm-super
navigator
texapi
yax
""".splitlines()

STRINGS = [str]
SCHEMA = {
    "exclude": STRINGS,
    "boxed-environments": STRINGS,
    "site": dict.fromkeys(
        ("id", "title", "author", "email", "githubRepository", "sourceBranch", "commentsScript"),
        str,
    ),
    "latex": {
        "shellEscape": bool,
        "texlive": {"version": str, "packages": STRINGS},
    },
    "build": {
        "elisp": STRINGS,
        "before": STRINGS,
        "after": STRINGS,
        "final": STRINGS,
        "afterConvert": str,
        "deploy": STRINGS,
        "rebuildAllOn": STRINGS,
    },
    "modules": {
        "reference-previews": {},
        "comments": dict.fromkeys(
            ("repo", "repoId", "category", "categoryId", "mapping", "theme", "lang"), str),
        "exercises": {"documents": STRINGS, "environments": STRINGS},
    },
}


class ConfigError(ValueError):
    """The settings could not be read or validated."""


def warn(message):
    print(f"Warning: {message}", file=sys.stderr)


def validate(value, schema, location, errors):
    if isinstance(schema, dict) and isinstance(value, dict):
        for key, child in value.items():
            field = f"{location}.{key}"
            if key in schema:
                validate(child, schema[key], field, errors)
            else:
                warn(f"{field}: unknown key")
    elif isinstance(schema, list):
        if not isinstance(value, list) or not all(isinstance(item, schema[0]) for item in value):
            errors.append(f"{location}: expected an array of strings")
    elif isinstance(schema, dict) or type(value) is not schema:
        expected = "an object" if isinstance(schema, dict) else {str: "a string", bool: "a boolean"}[schema]
        errors.append(f"{location}: expected {expected}")


def read_config(path=Path("config.json")):
    """Return parsed settings and the exact bytes used for build invalidation."""
    try:
        try:
            raw = path.read_bytes()
        except FileNotFoundError:
            return {}, b""
        config = json.loads(raw)
    except (OSError, ValueError) as error:
        raise ConfigError(f"{path}: {error}") from error

    errors = []
    validate(config, SCHEMA, "config.json", errors)
    if errors:
        raise ConfigError("\n".join(errors))
    exercises = config.get("modules", {}).get("exercises")
    if exercises is not None and not exercises.get("documents"):
        raise ConfigError("config.json.modules.exercises.documents: expected a nonempty array")
    return config, raw


def github_texlive_outputs(root):
    """Publish validated settings for setup-texlive-action."""
    if not root.is_dir():
        raise ConfigError(f"content directory does not exist: {root}")
    config, _ = read_config(root / "config.json")
    texlive = config.get("latex", {}).get("texlive", {})
    packages = texlive.get("packages", TEXLIVE_PACKAGES)
    version = texlive.get("version", "")
    if any("\n" in item or "\r" in item for item in [version, *packages]):
        raise ConfigError("TeX Live version and package names must be single lines")
    delimiter = uuid.uuid4().hex
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"version={version}", file=output)
        print(f"packages<<{delimiter}", *packages, delimiter, sep="\n", file=output)


if __name__ == "__main__":
    try:
        github_texlive_outputs(Path(sys.argv[1]))
    except ConfigError as error:
        sys.exit(str(error))
