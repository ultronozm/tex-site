"""Allocate, validate and publish permanent citations from a site's TSV registry."""

from collections import Counter
from dataclasses import dataclass
from fnmatch import fnmatchcase
from html.parser import HTMLParser
import html
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unicodedata
from urllib.parse import quote

from tex_site_chapters import DENOTE_ID, area_number, aux_area
from tex_site_collection import read_collection, site_path
from tex_site_config import MODULES


class TagError(ValueError):
    """Publication would break the permanent tag registry."""


ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
TAG = rf"[{ALPHABET}]{{4}}"
STATUS = re.compile(rf"retired(?:\s*->\s*({TAG}))?(?:\s*;\s*(.*))?")
DEFAULT_ENVS = ["problem", "exercise", "theorem", "proposition", "lemma", "definition"]


@dataclass(frozen=True)
class Entry:
    tag: str
    sheet: str
    label: str
    status: str
    raw: str

    @property
    def replacement(self):
        return STATUS.fullmatch(self.status)[1] if self.status else None

    @property
    def note(self):
        return (STATUS.fullmatch(self.status)[2] or "") if self.status else ""


def decode(raw, path):
    try:
        return raw.decode("utf-8")
    except UnicodeError as error:
        raise TagError(f"{path}: invalid UTF-8: {error}") from error


def read_text(path):
    return decode(path.read_bytes(), path)


def parse_registry(contents, path):
    entries = {}
    live = {}
    for number, line in enumerate(contents.splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        cols = line.split("\t")
        where = f"{path}:{number}"
        if not 2 <= len(cols) <= 4:
            raise TagError(f"{where}: expected 2 to 4 tab-separated fields")
        fields = [field.strip() for field in cols + [""] * (4 - len(cols))]
        row = Entry(*fields, raw=line)
        if not re.fullmatch(TAG, row.tag) or row.tag in entries:
            raise TagError(f"{where}: duplicate or malformed tag {row.tag!r}")
        if not row.sheet or "/" in row.sheet:
            raise TagError(f"{where}: invalid sheet or label in {row.tag}")
        if row.status and not STATUS.fullmatch(row.status):
            raise TagError(f"{where}: malformed retirement of {row.tag}")
        key = (row.sheet, row.label)
        if not row.status:
            if key in live:
                raise TagError(f"{where}: both {live[key]} and {row.tag} tag {key}")
            live[key] = row.tag
        entries[row.tag] = row
    for row in entries.values():
        seen = set()
        while row.replacement:
            if row.tag in seen or row.replacement not in entries:
                raise TagError(f"{path}: cyclic or unknown replacement for {row.tag}")
            seen.add(row.tag)
            row = entries[row.replacement]
    return entries


def check_history(entries, old, revision, restorations=()):
    for tag, before in old.items():
        after = entries.get(tag)
        if after is None:
            raise TagError(f"tag {tag} from {revision} was deleted; retire it instead")
        if (after.sheet, after.label) != (before.sheet, before.label):
            raise TagError(f"tag {tag} was reassigned since {revision}")
        if after == before or (before, after) in restorations:
            continue
        if before.status:
            raise TagError(f"tag {tag} was already retired at {revision}")
        if not after.status or not after.raw.startswith(before.raw):
            raise TagError(f"registry row for {tag} at {revision} was edited; append its retirement")
    if list(entries)[:len(old)] != list(old):
        raise TagError(f"registry rows were reordered or inserted since {revision}; append new tags")


def git_text(*args):
    return decode(subprocess.check_output(["git", *args]), "git " + args[0])


def historical_file(commit, path):
    if git_text("--literal-pathspecs", "ls-tree", "-z", commit, "--", str(path)):
        return git_text("show", f"{commit}:./{path}")
    return None


def historical_path(commit, path):
    try:
        config = json.loads(historical_file(commit, "config.json") or "{}")
    except ValueError as error:
        raise TagError(f"{commit}: invalid historical config.json: {error}") from error
    options = config.get("modules", {}).get("stable-tags")
    # Before module adoption the site's existing registry is authoritative.
    return options.get("registry", "tags.tsv") if options is not None else path


def historical_rows(commit, path):
    old_path = historical_path(commit, path)
    contents = historical_file(commit, old_path)
    return parse_registry(contents or "", f"{commit}:{old_path}")


def last_row_edits(path):
    """Attribute each committed row so an old correction cannot authorize a later one."""
    blame = git_text("blame", "--line-porcelain", "HEAD", "--", str(historical_path("HEAD", path)))
    edits = {}
    for line in blame.splitlines():
        if line.startswith("\t"):
            tag = line[1:].partition("\t")[0]
            edits[tag] = commit
        elif re.fullmatch(r"[a-f0-9]+ [0-9]+ [0-9]+(?: [0-9]+)?", line):
            commit = line.split()[0]
    return edits


def is_ancestor(before, after):
    result = subprocess.run(["git", "merge-base", "--is-ancestor", before, after])
    if result.returncode != 1:
        result.check_returncode()
    return result.returncode == 0


def check_revisions(registry, revisions):
    for revision in dict.fromkeys(filter(None, revisions)):
        commit = git_text("rev-parse", "--verify", "--end-of-options", revision + "^{commit}").strip()
        old = historical_rows(commit, registry.path)
        restorations = set()
        if any(row.status and tag in registry.entries and not registry.entries[tag].status
               for tag, row in old.items()):
            for fix in registry.options.get("restorationCommits", []):
                # Authorize only the retired/live row pairs in this exact historical diff.
                if is_ancestor(commit, fix + "^") and is_ancestor(fix, "HEAD"):
                    before = historical_rows(fix + "^", registry.path)
                    after = historical_rows(fix, registry.path)
                    edits = last_row_edits(registry.path)
                    restorations.update((row, after[tag]) for tag, row in before.items()
                                        if row.status and tag in after and not after[tag].status
                                        and edits.get(tag) == fix)
        check_history(registry.entries, old, revision, restorations)


def tag_index(tag):
    index = 0
    for char in tag:
        index = index * len(ALPHABET) + ALPHABET.index(char)
    return index


def next_tag(index):
    chars = []
    for _ in range(4):
        index, digit = divmod(index, len(ALPHABET))
        chars.append(ALPHABET[digit])
    if index:
        raise TagError("all four-character tags have been allocated")
    return "".join(reversed(chars))


def matches(value, patterns):
    return any(fnmatchcase(value, pattern) for pattern in patterns)


def strip_comments(tex):
    return re.sub(r"(?m)(?<!\\)((?:\\\\)*)%[^\n]*", r"\1", tex)


# Match escaped percent signs before comments, and skip literal examples as a unit.
LITERAL = re.compile(
    r"\\(?P<escaped>[%\\])|%[^\n]*"
    r"|\\begin\{(?P<env>verbatim\*?|Verbatim|lstlisting|minted|comment)\}.*?\\end\{(?P=env)\}"
    r"|\\verb(?![a-zA-Z])\*?(?P<delimiter>[^\s]).*?(?P=delimiter)"
    r"|\\end\{document\}.*", re.S)


def structural_source(tex):
    return LITERAL.sub(lambda m: m[0] if m["escaped"] == "%" else " ", tex)


def sheet_key(name):
    stem = Path(name).stem
    denote = DENOTE_ID.match(stem)
    return denote[1] if denote else stem


def balanced(s, i, open_="{", close="}"):
    """If s[i] is OPEN_, return the index after its matching CLOSE."""
    if i >= len(s) or s[i] != open_:
        return None
    depth, j = 0, i
    while j < len(s):
        c = s[j]
        if c == "\\":
            j += 2
            continue
        if c == open_:
            depth += 1
        elif c == close:
            depth -= 1
            if depth == 0:
                return j + 1
        j += 1
    return None


def skip_ws(s, i):
    while i < len(s) and s[i] in " \t\n":
        i += 1
    return i


LABEL_AT = re.compile(r"\\label\s*\{([^}]+)\}")


def items(tex, environments):
    """Return the taggable items of TEX in order as (label, kind, title):
    labeled \\section's (kind "section") and labeled environments in
    environments (kind the environment).  The label must follow the
    command, or the environment's optional argument, directly."""
    out = []
    pat = re.compile(r"\\section(?![a-zA-Z*])|\\begin\{(" +
                     "|".join(re.escape(env) for env in environments) + r")\}")
    for m in pat.finditer(tex):
        i = m.end()
        title = ""
        if m.group(1):
            kind = m.group(1)
            j = skip_ws(tex, i)
            if j < len(tex) and tex[j] == "[":
                k = balanced(tex, j, "[", "]")
                if k:
                    title, i = tex[j + 1:k - 1], k
        else:
            kind = "section"
            j = skip_ws(tex, i)
            if j < len(tex) and tex[j] == "[":
                j = skip_ws(tex, balanced(tex, j, "[", "]") or j + 1)
            k = balanced(tex, j)
            if not k:
                continue
            title, i = tex[j + 1:k - 1], k
        lm = LABEL_AT.match(tex, skip_ws(tex, i))
        if lm:
            out.append((lm.group(1), kind, title.strip()))
    return out


def aux_numbers(path):
    """Read the first field of each balanced \\newlabel record.
    Area numbers read as they print in the note itself."""
    out = {}
    text = read_text(path)
    area = aux_area(text)
    for line in text.splitlines():
        if line.startswith(r"\newlabel{"):
            end = balanced(line, len(r"\newlabel"))
            if end and line.startswith("{{", end):
                number_end = balanced(line, end + 1)
                if number_end:
                    out[line[len(r"\newlabel{"):end - 1]] = area_number(line[end + 2:number_end - 1], area)
    return out


def sheet_title(tex):
    m = re.search(r"\\title(?:\[[^\]]*\])?\{", tex)
    if not m:
        return ""
    k = balanced(tex, m.end() - 1)
    return tex[m.end():k - 1] if k else ""


def macros(tex):
    """The argument-free \\newcommand's and \\DeclareMathOperator's of TEX,
    as a map from name to replacement."""
    out = {}
    tex = strip_comments(tex)
    for m in re.finditer(r"\\(?:re)?newcommand\*?\{?\\([a-zA-Z]+)\}?(?=\{)", tex):
        k = balanced(tex, m.end())
        if k:
            out[m.group(1)] = tex[m.end() + 1:k - 1]
    for m in re.finditer(r"\\DeclareMathOperator(\*?)\{\\([a-zA-Z]+)\}(?=\{)", tex):
        k = balanced(tex, m.end())
        if k:
            op = "operatorname" + m.group(1)
            out[m.group(2)] = f"\\{op}{{{tex[m.end() + 1:k - 1]}}}"
    return out


def expand(s, defs):
    """Expand the macros DEFS in S (a few rounds, for nested ones)."""
    for _ in range(4):
        t = re.sub(r"\\([a-zA-Z]+)(?![a-zA-Z])",
                   lambda m: defs.get(m.group(1), m.group(0)), s)
        if t == s:
            break
        s = t
    return s


def detex(s, defs=None):
    """Text for HTML, leaving math to MathJax."""
    s = s.strip()
    if s.startswith("{") and balanced(s, 0) == len(s):
        s = s[1:-1]
    s = re.sub(r"\\cite\[([^\]]*)\]\{([^}]*)\}", r"[\2, \1]", s)
    s = re.sub(r"\\cite\{([^}]*)\}", r"[\1]", s)
    if defs:
        s = expand(s, defs)
    while True:
        m = re.search(r"\\texorpdfstring(?=\{)", s)
        j = m and balanced(s, m.end())
        k = j and balanced(s, j)
        if not k:
            break
        s = s[:m.start()] + s[m.end() + 1:j - 1] + s[k:]
    s = re.sub(r"\\(?:emph|textit|textbf|textrm|mbox|text)\{([^{}]*)\}", r"\1", s)
    accents = {'"': "\u0308", "'": "\u0301", "`": "\u0300", "^": "\u0302",
               "~": "\u0303", "c": "\u0327", "v": "\u030c", "u": "\u0306",
               "=": "\u0304", "H": "\u030b"}
    s = re.sub(r"\\([\"'`^~=]|[cvuH](?![a-zA-Z]))\s*\{?([a-zA-Z])\}?",
               lambda m: m.group(2) + accents[m.group(1)], s)
    for a, b in [("---", "\u2014"), ("--", "\u2013"), ("``", "\u201c"),
                 ("''", "\u201d"), ("~", " "), ("\\&", "&"), ("\\,", " "),
                 ("\\S", "\u00a7"), ("\\ ", " ")]:
        parts = re.split(r"(\$[^$]*\$)", s)
        s = "".join(p if p.startswith("$") else p.replace(a, b) for p in parts)
    return html.escape(unicodedata.normalize("NFC", s.strip()), quote=False)


class Registry:
    """The source registry and the buildable TeX sheets it identifies."""

    def __init__(self, config, documents, *, create=False):
        self.config = config
        self.options = config["modules"]["stable-tags"]
        self.path = site_path(Path.cwd(), Path(self.options.get("registry", "tags.tsv")))
        if self.path.suffix != ".tsv":
            raise TagError("stable-tags.registry must be a site-relative .tsv file")
        self.raw = self.path.read_bytes() if self.path.exists() or not create else b""
        self.entries = parse_registry(decode(self.raw, self.path), self.path)
        self.files = {}
        self.sources = {}
        self.items = {}
        self.labels = {}
        self.front = self.options.get("frontMatter", [])
        environments = self.options.get("environments", DEFAULT_ENVS)
        for name in sorted(documents):
            path = Path(name)
            if path.suffix != ".tex":
                continue
            sheet = sheet_key(path)
            if sheet in self.files:
                raise TagError(f"ambiguous sheet ID {sheet}: {path} and {self.files[sheet]}")
            self.files[sheet] = path
            tex = read_text(path)
            self.sources[sheet] = tex
            structural = structural_source(tex)
            self.items[sheet] = items(structural, environments)
            self.labels[sheet] = Counter(LABEL_AT.findall(structural))
        for row in self.entries.values():
            if row.status:
                continue
            if row.sheet not in self.labels or (row.label and self.labels[row.sheet][row.label] != 1):
                raise TagError(f"{self.path}: {row.tag}: missing sheet or missing/ambiguous label "
                               f"{row.sheet} {row.label}; restore it or retire the tag")

        index = Path(config["modules"].get("chapters", {}).get("index", "index.org"))
        collection = (read_collection(Path.cwd(), index, documents) if index.exists()
                      or "assignParts" in self.options or "assignChapters" in self.options else [])
        self.collection = {entry.stem: entry for entry in collection}

    def missing(self):
        options = self.options
        scoped = "assignParts" in options or "assignChapters" in options
        patterns = options.get("assignDocuments", [] if scoped else ["*"])
        parts = options.get("assignParts", [])
        numbers = options.get("assignChapters", [])
        tagged = {(row.sheet, row.label) for row in self.entries.values() if not row.status}
        order = {stem: i for i, stem in enumerate(self.collection)}

        def position(sheet):
            path = self.files[sheet]
            return (not matches(path.name, self.front), order.get(path.stem, len(order)), path.name)

        for sheet in sorted(self.files, key=position):
            path = self.files[sheet]
            entry = self.collection.get(path.stem)
            selected_entry = entry and (matches(entry.part, parts) or entry.number in numbers)
            if matches(path.name, patterns) or selected_entry:
                candidates = ["", *(label for label, _, _ in self.items[sheet])]
                for label in candidates:
                    if (sheet, label) not in tagged:
                        if label and self.labels[sheet][label] != 1:
                            raise TagError(f"{path}: ambiguous label {label}")
                        yield sheet, label

    def assign(self):
        index = 0
        first = self.options.get("firstTag")
        if first is not None:
            if not re.fullmatch(TAG, first):
                raise TagError(f"stable-tags.firstTag must be four characters from {ALPHABET}")
            index = tag_index(first)
        if self.entries:
            index = max(index, tag_index(max(self.entries)) + 1)
        additions = [f"{next_tag(index + i)}\t{sheet}\t{label}\n"
                     for i, (sheet, label) in enumerate(self.missing())]
        if not additions and self.path.exists():
            return 0
        prefix = self.raw or b"# TAG\tSHEET\tLABEL\tSTATUS (optional)\n"
        if not prefix.endswith(b"\n"):
            prefix += b"\n"
        contents = prefix + "".join(additions).encode("utf-8")
        parse_registry(contents.decode("utf-8"), self.path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as out:
            temporary = Path(out.name)
            try:
                out.write(contents)
                out.close()
                if self.path.exists():
                    shutil.copymode(self.path, temporary)
                temporary.replace(self.path)
            finally:
                temporary.unlink(missing_ok=True)
        return len(additions)

    def annotations(self):
        """Record the inputs to sheet badges and progress aliases, including retired labels."""
        return {row.tag: [row.sheet, row.label, bool(row.status)] for row in self.entries.values()}

    def changed_sheets(self, previous, current):
        changed = set()
        for tag in previous.keys() | current.keys():
            if previous.get(tag) != current.get(tag):
                for rows in (previous, current):
                    if tag in rows and rows[tag][0] in self.files:
                        changed.add(self.files[rows[tag][0]].name)
        return changed

    def publish_build(self, previous, failures, protected):
        current = self.annotations()
        tagged = {self.files[row.sheet].name for row in self.entries.values() if not row.status}
        if failures.keys() & (tagged | self.changed_sheets(previous, current)):
            raise TagError("stable-tags: cannot publish tags after a tagged sheet failed to build")
        render(self)
        # A local, uncommitted allocation can be undone between previews.
        for tag in previous.keys() - current.keys():
            path = Path("tag", tag + ".html")
            if re.fullmatch(TAG, tag) and not protected(path) and not path.parent.is_symlink():
                path.unlink(missing_ok=True)
        return current

    def check_outputs(self, protected, documents):
        paths = [Path("tags.html"), *(Path("tag", tag + ".html") for tag in self.entries)]
        if any(Path(name).with_suffix(".html") == paths[0] for name in documents):
            raise TagError("tags.html is also the output of a site note")
        for path in paths:
            if protected(path) or path.is_symlink() or path.parent.is_symlink() or path.is_dir():
                raise TagError(f"stable-tags: cannot overwrite {path}")


def page_url(path, label):
    return quote(path.with_suffix(".html").name) + ("#" + quote(label, safe=":") if label else "")


def asset_link(name, prefix=""):
    path = Path(name)
    if path.is_absolute() or ".." in path.parts or path.suffix not in (".css", ".js"):
        raise TagError(f"expected a site-relative CSS or JavaScript asset: {name}")
    url = prefix + quote(name)
    if path.suffix == ".css":
        return f'<link rel="stylesheet" href="{url}">\n'
    return f'<script src="{url}" defer></script>\n'


def list_module_assets(config, names):
    """Render the configuration and asset links for the selected list modules."""
    if not names:
        return ""
    # Match tex2html--site-id and tex2html--inject-module-assets.
    settings = config.get("site", {})
    repo = settings.get("githubRepository", "").rstrip("/").rsplit("/", 1)[-1]
    # Emacs lowercases U+0130 to i without a combining dot.
    title = settings.get("title", "").replace("İ", "i").lower()
    site_id = settings.get("id") or repo or re.sub(r"[^a-z0-9]+", "-", title).strip("-") or "tex-site"
    site = {"id": site_id}
    if "title" in settings:
        site["title"] = settings["title"]
    modules = {name: config["modules"][name] for name in names}
    payload = json.dumps({"site": site, "modules": modules}).replace("<", r"\u003c")
    return (f'<script type="application/json" id="tex-site-config">{payload}</script>\n'
            + "".join(asset_link(f"tex-site/{name}/{asset}")
                      for name in modules for asset in MODULES[name]["assets"]))


class Destinations(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.anchors = Counter()
        self.badges = Counter()
        self.feed(read_text(path))
        self.close()

    def handle_starttag(self, name, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.anchors[attrs["id"]] += 1
        if name == "a" and "stable-tag" in attrs.get("class", "").split():
            self.badges[attrs.get("href")] += 1


def render(registry):
    """Write all permanent pages from validated rows and compiled aux numbers."""
    options = registry.options
    entries = registry.entries
    aux = {}
    kinds = {}
    defs = {}
    chapters = {}
    destinations = {}
    for sheet in {row.sheet for row in entries.values() if not row.status}:
        path = registry.files[sheet]
        destinations[sheet] = Destinations(path.with_suffix(".html"))
        aux[sheet] = aux_numbers(path.with_suffix(".aux"))
        kinds[sheet] = {label: (kind, title) for label, kind, title in registry.items[sheet]}
        defs[sheet] = macros(registry.sources[sheet])
        entry = registry.collection.get(path.stem)
        chapters[sheet] = aux[sheet].get("chap", entry.number if entry else path.stem)

    def info(row):
        chap = html.escape(chapters[row.sheet])
        if not row.label:
            return chap, "Chapter", chap, detex(sheet_title(registry.sources[row.sheet]))
        kind, title = kinds[row.sheet].get(row.label, ("item", ""))
        if row.label not in aux[row.sheet]:
            raise TagError(f"{row.tag}: no aux number for {row.label}; recompile {registry.files[row.sheet]}")
        number = html.escape(aux[row.sheet][row.label])
        display_number = "§" + number if kind == "section" else number
        return chap, kind.capitalize(), display_number, detex(title, defs[row.sheet])

    def front(row):
        return matches(registry.files[row.sheet].name, registry.front)

    def describe(row):
        if row.status:
            return "a retired tag"
        chap, kind, number, title = info(row)
        if front(row):
            return f"the {chap}" if kind == "Chapter" else f"{kind} {number} of the {chap}"
        what = f"Chapter {chap}" if kind == "Chapter" else f"{kind} {number} of Chapter {chap}"
        return what + (f", <em>{title}</em>" if title else "")

    head = ('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<meta name="color-scheme" content="light dark">\n'
            '<title>{title}</title>\n{extra}'
            '<link rel="stylesheet" href="{css}">\n'
            '<script>window.MathJax = {{tex: {{inlineMath: [["$","$"],["\\\\(","\\\\)"]]}}}};</script>\n'
            '<script {loading} src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-chtml-full.js"></script>\n'
            '{assets}'
            '{theme}'
            '</head>\n<body>\n')

    def page_head(title, nested, extra="", assets=""):
        prefix = "../" if nested else ""
        theme = options.get("stylesheet")
        return head.format(title=title, extra=extra, css=prefix + "tex.css",
                           loading="async" if nested else "defer",
                           assets=assets,
                           theme=asset_link(theme, prefix) if theme else "")

    pages = {}
    rows, retired = [], []
    for row in entries.values():
        tag = row.tag
        extra = ""
        if row.status:
            retired.append(row)
            body = f"<p>Tag {tag} has been retired.</p>\n"
            if row.note:
                body += f"<p>{html.escape(row.note)}</p>\n"
            if row.replacement:
                by = row.replacement
                body += (f'<p>It is replaced by <a href="{by}.html">Tag '
                         f'{by}</a>: {describe(entries[by])}.</p>\n')
        else:
            dest = destinations[row.sheet]
            if ((row.label and dest.anchors[row.label] != 1)
                    or dest.badges[f"tag/{tag}.html"] != 1):
                raise TagError(f"{tag}: missing or ambiguous destination or badge; rebuild {registry.files[row.sheet]}")
            rows.append(row)
            url = "../" + page_url(registry.files[row.sheet], row.label)
            extra = (f'<meta http-equiv="refresh" content="0; url={url}">\n'
                     f'<link rel="canonical" href="{url}">\n'
                     f'<script>location.replace({json.dumps(url)});</script>\n')
            body = f'<p>Tag {tag} is {describe(row)}: <a href="{url}">go there</a>.</p>\n'
        pages[Path("tag", tag + ".html")] = (
            page_head(f"Tag {tag}", True, extra) + body + '<p><a href="../tags.html">All tags</a></p>\n'
            "</body>\n</html>\n")

    order = {stem: i for i, stem in enumerate(registry.collection)}
    areas = any(" " in entry.number for entry in registry.collection.values())

    def position(row):
        if areas:
            stem = registry.files[row.sheet].stem
            return (not front(row), order.get(stem, len(order)), stem, bool(row.label))
        number = chapters[row.sheet]
        return (not front(row), not number.isdigit(), int(number) if number.isdigit() else number,
                bool(row.label))

    introduction = "<p>Cite an item by its four-character tag.  Its link stays the same when notes are renumbered.</p>"
    if "introductionFile" in options:
        path = site_path(Path.cwd(), Path(options["introductionFile"]))
        introduction = read_text(path).rstrip("\r\n")
    assets = list_module_assets(registry.config, options.get("listModules", []))
    assets += "".join(asset_link(asset) for asset in options.get("listAssets", []))
    out = [page_head("Tags", False, assets=assets),
           '<div class="my-links-container"><a href="." class="my-link">home</a></div>\n'
           '<h1 class="title">Tags</h1>\n', introduction + "\n",
           '<table class="tags">\n<thead><tr><th>Tag</th><th>Chapter</th>'
           "<th>Item</th><th>Title</th></tr></thead>\n<tbody>\n"]
    for row in sorted(rows, key=position):
        chap, kind, number, title = info(row)
        url = page_url(registry.files[row.sheet], row.label)
        item = f"{kind} {number}" if row.label else chap if front(row) else f"Chapter {chap}"
        cls = "" if row.label else ' class="chapter"'
        out.append(f'<tr id="{row.tag}"{cls}><td><a href="tag/{row.tag}.html">{row.tag}</a></td>'
                   f'<td>{chap}</td><td><a href="{url}">{item}</a></td><td>{title}</td></tr>\n')
    out.append("</tbody>\n</table>\n")
    if retired:
        out.append("<h2>Retired tags</h2>\n<ul>\n")
        for row in retired:
            by = row.replacement
            replacement = f' Replaced by <a href="tag/{by}.html">{by}</a>.' if by else ""
            note = f" {html.escape(row.note)}" if row.note else ""
            out.append(f'<li id="{row.tag}"><a href="tag/{row.tag}.html">{row.tag}</a>.'
                       f"{note}{replacement}</li>\n")
        out.append("</ul>\n")
    out.append("</body>\n</html>\n")
    pages[Path("tags.html")] = "".join(out)
    if registry.path.read_bytes() != registry.raw:
        raise TagError(f"{registry.path} changed during the build; rerun it")
    Path("tag").mkdir(exist_ok=True)
    for path, contents in pages.items():
        path.write_text(contents, encoding="utf-8")
    print(f"stable-tags: published {len(rows)} live and {len(retired)} retired tags")
