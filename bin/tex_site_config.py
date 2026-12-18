"""Read and validate the child configuration and supply CI tool settings."""

import json
import os
import re
from pathlib import Path
import sys
import uuid
from urllib.parse import urlsplit

from tex_site_book import validate_books
from tex_site_search import valid_search_output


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
DOCUMENT_SWITCH = object()
TUTOR = object()
MODULES_DIRECTORY = Path(__file__).resolve().parent.parent / "modules"
OPTION_TYPES = {
    "string": str, "strings": STRINGS, "boolean": bool, "document-switch": DOCUMENT_SWITCH, "tutor": TUTOR,
}


def module_registry(directory):
    """Read the manifests shared by the CLI and the converter."""
    return {
        file.parent.name: json.loads(file.read_bytes())
        for file in sorted(directory.glob("*/module.json"))
    }


MODULES = module_registry(MODULES_DIRECTORY)
SCHEMA = {
    "exclude": STRINGS,
    "boxed-environments": STRINGS,
    "html": {"numberUnlabeled": bool},
    "site": {
        **dict.fromkeys(
            ("id", "title", "author", "email", "githubRepository", "sourceBranch", "commentsScript"),
            str,
        ),
        "assets": STRINGS,
    },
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
        "ignore": STRINGS,
    },
}


class ConfigError(ValueError):
    """The settings could not be read or validated."""


def warn(message, log=None):
    """Print a warning, or add it to LOG, a JobLog that its caller reports."""
    if log is not None:
        log.warn(message)
        return
    print(f"Warning: {message}", file=sys.stderr)
    summarize_warning(message)


def summarize_warning(message):
    # In GitHub Actions, also show the warning on the run's summary page.
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as output:
            print(f"Warning: {message}\n", file=output)


class JobLog(bytearray):
    """Output of one parallel job, printed after the jobs before it."""

    def __init__(self):
        super().__init__()
        self.warnings = []

    def write(self, text):
        self.extend(text.encode("utf-8", "surrogateescape"))

    def print(self, text):
        self.write(text + "\n")

    def warn(self, message):
        self.print(f"Warning: {message}")
        self.warnings.append(message)

    def report(self):
        for message in self.warnings:
            summarize_warning(message)


def validate(value, schema, location, errors):
    if schema is DOCUMENT_SWITCH:
        if isinstance(value, dict) and "exclude" in value:
            validate(value, {"exclude": STRINGS}, location, errors)
        elif not isinstance(value, bool):
            errors.append(f"{location}: expected a boolean or an object with an exclude array")
    elif schema is TUTOR:
        if isinstance(value, dict):
            validate(value, {"instruction": str}, location, errors)
        elif value is not True:
            errors.append(f"{location}: expected true or an object with an optional instruction string")
    elif isinstance(schema, dict) and isinstance(value, dict):
        for key, child in value.items():
            field = f"{location}.{key}"
            if key in schema:
                validate(child, schema[key], field, errors)
            else:
                warn(f"{field}: unknown key")
    elif isinstance(schema, list) and isinstance(schema[0], dict):
        if not isinstance(value, list):
            errors.append(f"{location}: expected an array of objects")
        else:
            for i, item in enumerate(value):
                validate(item, schema[0], f"{location}[{i}]", errors)
    elif isinstance(schema, list):
        if not isinstance(value, list) or not all(isinstance(item, schema[0]) for item in value):
            errors.append(f"{location}: expected an array of strings")
    elif isinstance(schema, dict) or type(value) is not schema:
        expected = "an object" if isinstance(schema, dict) else {str: "a string", bool: "a boolean"}[schema]
        errors.append(f"{location}: expected {expected}")


def validate_site_settings(config, root, errors):
    site = config.get("site", {})
    modules = config.get("modules", {})
    for asset in site.get("assets", []):
        path = Path(asset)
        if (path.is_absolute() or ".." in path.parts or path.suffix not in {".css", ".js"}
                or not (root / path).is_file()
                or not (root / path).resolve().is_relative_to(root.resolve())):
            errors.append(f"config.json.site.assets: expected an existing site-relative CSS or JS file: {asset}")
    for name, options in modules.items():
        manifest = MODULES.get(name)
        if manifest and manifest.get("requiresDocuments") and not options.get("documents"):
            errors.append(f"config.json.modules.{name}.documents: expected a nonempty array")
    tags = modules.get("stable-tags", {})
    if "documents" in tags:
        errors.append("modules.stable-tags: use assignDocuments to scope allocation; all live tags get badges")
    for name in tags.get("listModules", []):
        if name not in modules or not MODULES.get(name, {}).get("assets"):
            errors.append(f"config.json.modules.stable-tags.listModules: expected an enabled module "
                          f"with browser assets: {name!r}")
    if any(not re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", commit)
           for commit in tags.get("restorationCommits", [])):
        errors.append("modules.stable-tags.restorationCommits: expected full Git commit hashes")
    if "stylesheet" in tags and Path(tags["stylesheet"]).suffix != ".css":
        errors.append("modules.stable-tags.stylesheet: expected a CSS filename")
    if "registry" in tags:
        path = Path(tags["registry"])
        if (path.is_absolute() or path.suffix != ".tsv" or not
                (root / path).resolve().is_relative_to(root.resolve())):
            errors.append("modules.stable-tags.registry: expected a .tsv file within the site")
    if "exercises" in modules:
        if not site.get("id", "").strip():
            errors.append("config.json.site.id: set a nonempty storage namespace when exercises are enabled")
        validate_exercises(modules["exercises"], errors)
        for source in modules["exercises"].get("importFrom", []):
            if not source.strip() or ":" in source or source == site.get("id") or ":" in site.get("id", ""):
                errors.append("config.json.modules.exercises.importFrom: expected other nonempty site IDs "
                              "without namespace separators")
    validate_overrides(modules.get("comments", {}), "config.json.modules.comments", errors)
    if modules.get("comments", {}).get("transport", "script") not in {"script", "iframe"}:
        errors.append("config.json.modules.comments.transport: expected script or iframe")
    if "chapters" in modules:
        packages = config.get("latex", {}).get("texlive", {}).get("packages", TEXLIVE_PACKAGES)
        validate_books(modules["chapters"], set(packages), errors)
    if "search" in config.get("modules", {}):
        validate_search(config["modules"]["search"], errors)


def validate_search(options, errors):
    location = "config.json.modules.search"
    if "output" in options and not valid_search_output(options["output"]):
        errors.append(f"{location}.output: expected a top-level .json filename other than config.json or listing.json")
    for key in ("label", "chapterMeta"):
        if key in options and not options[key].strip():
            errors.append(f"{location}.{key}: expected a nonempty string")
    for key in ("searchKinds", "backlinkKinds", "backlinkSourceKinds"):
        if any(not kind or any(char.isspace() for char in kind) for kind in options.get(key, [])):
            errors.append(f"{location}.{key}: expected nonempty TeX environment names")


def validate_discussion(options, location, errors):
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", options.get("repo", ""), re.ASCII):
        errors.append(f"{location}.repo: expected owner/repository")
    for key in ("repoId", "category", "categoryId"):
        if not options.get(key, "").strip():
            errors.append(f"{location}.{key}: expected a nonempty string")


def validate_overrides(options, location, errors):
    for i, override in enumerate(options.get("overrides", [])):
        path = f"{location}.overrides[{i}]"
        globs = override.get("documents")
        if not globs or not all(pattern.strip() for pattern in globs):
            errors.append(f"{path}.documents: expected nonempty document globs")
        if any(key in override for key in ("repo", "repoId", "category", "categoryId")):
            validate_discussion(override, path, errors)
        for key in ("termPrefix", "pageTerm"):
            if key in override and not override[key].strip():
                errors.append(f"{path}.{key}: expected a nonempty string")


def validate_exercises(options, errors):
    location = "config.json.modules.exercises"
    if options.get("indexLinks", "all") not in {"all", "chapters"}:
        errors.append(f"{location}.indexLinks: expected all or chapters")
    environments = options.get("environments", ["problem", "exercise"])
    if not environments or any(not kind or any(char.isspace() for char in kind) for kind in environments):
        errors.append(f"{location}.environments: expected nonempty TeX environment names")
    if any(not pattern.strip() for pattern in options.get("reviewLabels", [])):
        errors.append(f"{location}.reviewLabels: expected nonempty label globs")
    if "reviewName" in options and (not isinstance(options["reviewName"], str) or not options["reviewName"].strip()):
        errors.append(f"{location}.reviewName: expected a nonempty string")
    if "shared" in options:
        shared = options["shared"]
        validate_discussion(shared, location + ".shared", errors)
        validate_overrides(shared, location + ".shared", errors)
        if "termPrefix" in shared and not shared["termPrefix"].strip():
            errors.append(f"{location}.shared.termPrefix: expected a nonempty string")
    if "endpoint" in options.get("sync", {}):
        endpoint = options["sync"]["endpoint"]
        try:
            url = urlsplit(endpoint)
            valid = (url.scheme in {"http", "https"} and url.hostname
                     and url.username is None and not any(char in endpoint for char in "?#\\")
                     and not any(char.isspace() for char in endpoint)
                     and (url.port is None or url.port > 0))
        except ValueError:
            valid = False
        if not valid:
            errors.append(f"{location}.sync.endpoint: expected an HTTP(S) URL without credentials, query, or fragment")
    feedback = options.get("feedback", {})
    providers = feedback.get("providers", [])
    if set(providers) - {"anthropic", "openai"} or len(providers) != len(set(providers)):
        errors.append(f"{location}.feedback.providers: expected distinct names from anthropic and openai")
    if any(not model.strip() for model in feedback.get("models", {}).values()):
        errors.append(f"{location}.feedback.models: expected nonempty model names")


def option_schema(options):
    return {key: option_schema(kind) if isinstance(kind, dict) else
            [option_schema(kind[0])] if isinstance(kind, list) else OPTION_TYPES[kind]
            for key, kind in options.items()}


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
    modules = {
        name: {
            **option_schema(manifest.get("options", {})),
            **({"documents": STRINGS} if name != "chapters" else {}),
        }
        for name, manifest in MODULES.items()
    }
    validate(config, {**SCHEMA, "modules": modules}, "config.json", errors)
    if not errors:
        validate_site_settings(config, path.parent, errors)
    if errors:
        raise ConfigError("\n".join(errors))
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
