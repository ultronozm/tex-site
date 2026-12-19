"""Validate exercise aliases and publish index data and exercise source."""

from dataclasses import dataclass
from fnmatch import fnmatchcase
from html import escape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import quote

from tex_site_collection import read_collection, site_path
from tex_site_config import warn
from tex_site_tags import TAG, sheet_key


ALTERNATE = re.compile(r'<link rel="alternate" type="text/plain"[^>]*>\n')
COMMENTS = re.compile(r"(?m)(?<!\\)((?:\\\\)*)%[^\n]*(?:\n|$)")
DEFINITIONS = re.compile(r"(?m)^\\(?:title\{|(?:re|new|provide)command\b|DeclareMathOperator\b).*$")
PROGRESS_ID = re.compile(r"[^/#\\\x00-\x1f]+\.tex#[^#\s\x00-\x1f]+")
OLD_ID = re.compile(rf"(?:{PROGRESS_ID.pattern}|{TAG})")
ATTRIBUTE = re.compile(r"""([^\s=<>/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?""")


class AliasError(ValueError):
    """The aliases cannot safely be applied to exercise progress."""


def read_aliases(root, name):
    """Read the exact alias input and parse its rows in file order."""
    location = "modules.exercises.aliases"
    try:
        path = site_path(root.resolve(), Path(name))
        if Path(name).suffix != ".tsv" or not (root / path).is_file():
            raise AliasError("expected an existing site-relative .tsv file")
        raw = (root / path).read_bytes()
        lines = raw.decode("utf-8").splitlines()
    except (OSError, RuntimeError, ValueError) as error:
        raise AliasError(f"{location}: {name!r}: {error}") from error
    rows = []
    for number, line in enumerate(lines, 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        ids = line.split("\t")
        if (len(ids) < 2 or not PROGRESS_ID.fullmatch(ids[0])
                or not all(OLD_ID.fullmatch(id) for id in ids[1:])):
            raise AliasError(f"{location}: {name}:{number}: expected NEW-ID<TAB>OLD-ID "
                             "(FILE.tex#label, or a bare stable tag for an OLD-ID)")
        rows.append(ids)
    return raw, rows


def validate_alias_tags(rows, tags):
    if tags is None:
        return
    for id in sorted({id for _, *old in rows for id in old if "#" not in id}):
        if id not in tags.entries or not tags.entries[id].status:
            raise AliasError(f"modules.exercises.aliases: OLD-ID {id!r} must be a retired registry tag")


def registry_progress_id(id, tags, registered_labels):
    if "#" not in id:
        return id in tags.entries
    file, label = id.split("#", 1)
    return (sheet_key(file), label) in registered_labels


def progress_array_ids(arrays):
    if isinstance(arrays, list):
        for ids in arrays:
            if isinstance(ids, list):
                yield from (id for id in ids if isinstance(id, str))


class PublishedProgress(HTMLParser):
    """Collect IDs from previously published exercise and index progress arrays."""

    def __init__(self, html):
        super().__init__()
        self.ids = set()
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if value is not None and name in {
                    "data-progress-ids", "data-sheet-progress", "data-flowchart-progress"}:
                try:
                    arrays = json.loads(value)
                except ValueError:
                    continue
                self.ids.update(progress_array_ids([arrays] if name == "data-progress-ids" else arrays))


def published_progress_ids(page, contents):
    if page != "listing.json":
        return PublishedProgress(contents).ids
    try:
        listing = json.loads(contents)
    except ValueError:
        return set()
    if not isinstance(listing, list):
        return set()
    return {id for entry in listing if isinstance(entry, dict)
            for id in progress_array_ids(entry.get("sheetProgress"))}


def exercise_documents(documents, options):
    return {name for name in documents if name.endswith(".tex")
            and any(fnmatchcase(name, pattern) for pattern in options["documents"])}


def index_chapter_pages(config, documents):
    """Return the chapter pages when the exercise index uses the chapters collection."""
    modules = config.get("modules", {})
    if modules.get("exercises", {}).get("indexLinks") == "chapters" and "chapters" in modules:
        index = Path(modules["chapters"].get("index", "index.org"))
        return [entry.stem + ".html" for entry in read_collection(Path.cwd(), index, documents)]
    return None


def context_options(config, name):
    options = config.get("modules", {}).get("exercises", {})
    if (("tutor" in options or options.get("feedback", {}).get("providers"))
            and any(fnmatchcase(name, pattern) for pattern in options["documents"])):
        return options
    return None


@dataclass
class Problem:
    label: str
    ids: list
    base_count: int


class Sheet(HTMLParser):
    def __init__(self, html, environments):
        super().__init__()
        self.environments = environments
        self.source = None
        self.problems = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "meta" and attributes.get("name") == "tex-site:source":
            self.source = attributes["content"]
        if (tag == "div" and "data-progress-ids" in attributes and attributes.get("id")
                and self.environments.intersection(attributes.get("class", "").split())):
            ids = json.loads(attributes["data-progress-ids"])
            self.problems.append(Problem(attributes["id"], ids,
                                         int(attributes.get("data-progress-base-count", len(ids)))))


def validate_aliases(documents, options, rows, *, tags=None, require_targets=True):
    """Check that every alias belongs to exactly one problem across the site.

    Return the final ID arrays by lookup ID for updating custom flowcharts.
    """
    destinations = {}
    for new_id, *aliases in rows:
        destinations.setdefault(new_id, set()).update(aliases)
    old_ids = set().union(*destinations.values())
    matches = {}
    owners = {}
    flowchart_ids = {}
    environments = set(options.get("environments", ["problem", "exercise"]))
    retired = {(entry.sheet, entry.label) for entry in tags.entries.values() if entry.status} if tags else set()
    for name in sorted(documents):
        page = Path(name).with_suffix(".html")
        try:
            sheet = Sheet(page.read_text(encoding="utf-8"), environments)
        except (TypeError, ValueError) as error:
            raise AliasError(f"modules.exercises.aliases: {page}: invalid progress data: {error}") from error
        if sheet.source != name:
            raise AliasError(f"modules.exercises.aliases: {page}: expected tex-site:source to name {name}")
        for problem in sheet.problems:
            default_id = f"{name}#{problem.label}"
            if (not isinstance(problem.ids, list) or not 1 <= problem.base_count <= len(problem.ids)
                    or not all(isinstance(id, str) and id for id in problem.ids)):
                raise AliasError(f"modules.exercises.aliases: {default_id!r} has an invalid progress ID array")
            keys = {default_id, *problem.ids[:problem.base_count]}
            problem_destinations = keys.intersection(destinations)
            for id in sorted(problem_destinations):
                if id in matches:
                    raise AliasError(f"modules.exercises.aliases: NEW-ID {id!r} matches both "
                                     f"{matches[id]!r} and {default_id!r}")
                matches[id] = default_id
                if id == default_id and (sheet_key(name), problem.label) in retired:
                    warn(f"modules.exercises.aliases: NEW-ID {id!r} matches by filename and label, "
                         "but that location has a retired registry tag")
                absent = destinations[id].difference(problem.ids)
                if absent:
                    raise AliasError(f"modules.exercises.aliases: {default_id!r} is missing OLD-ID(s): "
                                     + ", ".join(repr(old) for old in sorted(absent)))
            for id in sorted(set(problem.ids) & old_ids):
                if id in owners:
                    raise AliasError(f"modules.exercises.aliases: OLD-ID {id!r} is a progress key "
                                     f"for both {owners[id]!r} and {default_id!r}")
                owners[id] = default_id
            if problem_destinations:
                for id in keys | set(problem.ids):
                    flowchart_ids[id] = problem.ids
    unknown = destinations.keys() - matches.keys()
    if require_targets and unknown:
        raise AliasError("modules.exercises.aliases: unknown NEW-ID(s): "
                         + ", ".join(repr(id) for id in sorted(unknown)))
    return flowchart_ids


class Flowcharts(HTMLParser):
    """Find flowchart attributes and replace their values in place."""

    def __init__(self, html, ids, page):
        super().__init__()
        self.ids = ids
        self.page = page
        self.line_offsets = [0, *(match.end() for match in re.finditer("\n", html))]
        self.edits = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        progress = dict(attrs).get("data-flowchart-progress")
        if progress is None:
            return
        arrays = json.loads(progress)
        if not isinstance(arrays, list) or not all(
                isinstance(ids, list) and all(isinstance(id, str) for id in ids) for ids in arrays):
            raise ValueError("expected an array of progress ID arrays")
        updated = []
        for ids in arrays:
            matches = {tuple(self.ids[id]) for id in ids if id in self.ids}
            if len(matches) > 1:
                warn(f"modules.exercises.aliases: {self.page}:{self.getpos()[0]}: "
                     f"ambiguous flowchart progress array {ids!r}; leaving it unchanged")
            updated.append(list(matches.pop()) if len(matches) == 1 else ids)
        if arrays == updated:
            return
        line, column = self.getpos()
        offset = self.line_offsets[line - 1] + column
        opening = self.get_starttag_text()
        attribute_start = re.match(r"<[^\s/>]+", opening).end()
        for attribute in ATTRIBUTE.finditer(opening, attribute_start):
            if attribute[1].lower() == "data-flowchart-progress":
                value = escape(json.dumps(updated, ensure_ascii=False, separators=(",", ":")))
                self.edits.append((offset + attribute.start(), offset + attribute.end(),
                                   f'data-flowchart-progress="{value}"'))
                break


def update_flowcharts(page, ids):
    if not ids or page.is_symlink() or not page.is_file():
        return
    try:
        html = page.read_bytes().decode("utf-8")
        if "data-flowchart-progress" not in html.lower():
            return
        edits = Flowcharts(html, ids, page).edits
    except ValueError as error:
        raise AliasError(f"modules.exercises.aliases: {page}: invalid flowchart progress data: {error}") from error
    if edits:
        pieces = []
        end = 0
        for start, stop, replacement in edits:
            pieces.extend((html[end:start], replacement))
            end = stop
        pieces.append(html[end:])
        page.write_bytes("".join(pieces).encode("utf-8"))


def publish_context(name, options, protected):
    page = Path(name).with_suffix(".html")
    html = page.read_text(encoding="utf-8")
    environments = options.get("environments", ["problem", "exercise"])
    sheet = Sheet(html, set(environments))
    if sheet.source != name:
        raise ValueError(f"{page}: expected tex-site:source to name {name}")
    if not sheet.problems:
        return None
    primary_ids = {problem.label: problem.ids[0] for problem in sheet.problems}

    tex = COMMENTS.sub(r"\1\n", Path(sheet.source).read_text(encoding="utf-8"))
    preamble, body = re.split(r"\\begin\s*\{document\}", tex, maxsplit=1)
    body = re.split(r"\\end\s*\{document\}", body, maxsplit=1)[0]
    body = re.sub(r"\\maketitle|\\refstepcounter\{chap\}\\label\{chap\}", "", body)
    header = DEFINITIONS.findall(preamble)
    seen = set()

    def mark(match):
        statement = match[0]
        label = re.search(r"\\label\s*\{([^}]+)\}", statement)
        if label and label[1] in primary_ids:
            seen.add(label[1])
            newline = "" if match.string.startswith("\n", match.end()) else "\n"
            return f"{statement}\n% End problem: {primary_ids[label[1]]}{newline}"
        return statement

    kinds = "|".join(re.escape(kind) for kind in environments)
    body = re.sub(r"\\begin\s*\{(" + kinds + r")\}.*?\\end\s*\{\1\}", mark, body, flags=re.S)
    if seen != primary_ids.keys():
        raise ValueError(f"{page}: missing source exercises {sorted(primary_ids.keys() - seen)}")

    target = page.with_suffix(".txt")
    if protected(target) or target.is_symlink():
        raise ValueError(f"{target}: exercise context would overwrite a source path")
    target.write_text("\n".join(header) + "\n\n" + body.strip() + "\n", encoding="utf-8")
    alternate = f'<link rel="alternate" type="text/plain" href="{escape(quote(target.name))}">\n'
    page.write_text(ALTERNATE.sub("", html).replace("</head>", alternate + "</head>", 1), encoding="utf-8")
    return target
