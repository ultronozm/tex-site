"""Build the browser search index and optional backlinks from converted TeX notes."""

from collections import defaultdict
from dataclasses import dataclass, field
from fnmatch import fnmatchcase
from functools import cached_property
from html import escape
from html.parser import HTMLParser
import json
from pathlib import Path
import posixpath
import re
import shutil
import tempfile
from typing import Optional
from urllib.parse import quote, unquote, urlsplit


DEFAULT_KINDS = ("definition", "theorem", "proposition", "lemma", "corollary", "exercise", "problem")
OUTPUT = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\.json")
HEADINGS = {f"h{level}" for level in range(1, 7)}
VOID = set("area base br col embed hr img input link meta param source track wbr".split())
REGIONS = re.compile(r"<!-- used-in:start -->.*?<!-- used-in:end -->\r?\n?", re.S)
STYLESHEET = '<link rel="stylesheet" href="tex-site/search/backlinks.css" data-tex-site-backlinks>\n'
MACROS = re.compile(r"window\.MathJax = \{tex: \{macros: (\{.*\})\}\};", re.S)
CHAPTER_NUMBER = re.compile(r"([A-Z]+ [A-Za-z]*|[A-Za-z]?)([0-9]+)")
STATEMENT_NUMBER = r"\s+(?:[A-Z]+ [A-Za-z]*|[A-Za-z]?)\d+(?:\.\d+)*\b"


def valid_search_output(name):
    return OUTPUT.fullmatch(name) is not None and name.lower() not in {"config.json", "listing.json"}


def search_artifact(metadata):
    name = metadata.get("searchOutput")
    if isinstance(name, str) and valid_search_output(name):
        return Path(name)
    return None


def clean_html(html):
    return REGIONS.sub("", html).replace(STYLESHEET, "")


@dataclass
class Element:
    tag: str
    ident: str = ""
    role: str = ""
    kind: str = ""
    text: list = field(default_factory=list)
    heading: Optional["Element"] = None
    end: int = 0

    @cached_property
    def plain(self):
        return " ".join("".join(self.text).split())

    @cached_property
    def label(self):
        match = re.match(re.escape(self.kind) + STATEMENT_NUMBER, self.plain, re.I)
        if match:
            return match[0]
        if self.heading:
            heading = self.heading.plain
            if heading and self.plain.startswith(heading):
                return heading.rstrip(".")
        return ""


class Sheet(HTMLParser):
    def __init__(self, path, search_kinds, backlink_kinds, source_kinds, chapter_meta):
        super().__init__()
        self.name = path.name
        self.original = path.read_bytes().decode("utf-8")
        self.html = clean_html(self.original)
        self.lines = [0, *(match.end() for match in re.finditer("\n", self.html))]
        self.chapter_meta = chapter_meta
        self.collect_links = bool(backlink_kinds)
        self.source_kinds = source_kinds
        self.kinds = search_kinds | backlink_kinds
        if self.collect_links:
            self.kinds.update(DEFAULT_KINDS if source_kinds is None else source_kinds)
        self.chapter = ""
        self.head_title = ""
        self.head_end = None
        self.macros = None
        self.stack = []
        self.blocks = {}
        self.headings = []
        self.links = []
        self.feed(self.html)
        self.close()

    @cached_property
    def title(self):
        return next((element.plain for element in self.headings
                     if element.role == "title" and element.plain),
                    self.head_title or Path(self.name).stem)

    @property
    def chapter_label(self):
        return f"Chapter {self.chapter}" if self.chapter_meta else self.title

    def html_offset(self):
        line, column = self.getpos()
        return self.lines[line - 1] + column

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        ident = attrs.get("id") or ""
        classes = (attrs.get("class") or "").split()
        if tag == "meta" and self.chapter_meta and attrs.get("name") == self.chapter_meta:
            self.chapter = attrs.get("content") or ""
        if tag in {"p", "li", "br"}:
            self.handle_data(" ")
        if tag in VOID:
            return
        if tag in {"script", "style"} or "stable-tag" in classes:
            self.stack.append(Element(tag, role="skip"))
            return
        if any(element.role == "skip" for element in self.stack):
            self.stack.append(Element(tag))
            return

        element = Element(tag, ident)
        if tag == "div" and ident:
            kind = attrs.get("data-tex-kind")
            element.kind = kind or next((name for name in classes if name in self.kinds), "")
            if element.kind in self.kinds or (element.kind and self.collect_links
                                              and self.source_kinds is None):
                element.role = "statement"
        elif tag == "h1" and "title" in classes:
            element.role = "title"
        elif tag in HEADINGS and ident:
            element.role = "section"
        elif tag == "title" and self.stack and self.stack[-1].tag == "head":
            element.role = "head-title"
        elif tag == "a" and attrs.get("href") and self.collect_links:
            source = next((block for block in reversed(self.stack)
                           if block.role == "statement" and (self.source_kinds is None
                                                             or block.kind in self.source_kinds)), None)
            self.links.append((source, attrs["href"]))
        elif tag == "strong":
            block = next((item for item in reversed(self.stack) if item.role == "statement"), None)
            if block is not None and block.heading is None and not any(text.strip() for text in block.text):
                block.heading = element
                element.role = "statement-heading"
        self.stack.append(element)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            element = self.stack[index]
            if element.tag == tag:
                del self.stack[index:]
                if element.role in {"title", "section"}:
                    self.headings.append(element)
                elif element.role == "statement":
                    element.end = self.html_offset()
                    self.blocks[element.ident] = element
                elif element.role == "head-title":
                    self.head_title = element.plain
                elif tag == "head":
                    self.head_end = self.html_offset()
                break
        if tag in {"p", "li"}:
            self.handle_data(" ")

    def handle_data(self, data):
        if self.stack and self.stack[-1].tag == "script":
            match = MACROS.fullmatch(data.strip())
            if match:
                try:
                    self.macros = json.loads(match[1])
                except json.JSONDecodeError:
                    pass  # A site hook can provide JavaScript in place of JSON.
        if any(element.role == "skip" for element in self.stack):
            return
        for element in self.stack:
            if element.role:
                element.text.append(data)


def chapter_order(sheet):
    match = CHAPTER_NUMBER.fullmatch(sheet.chapter)
    return (not match or bool(match[1]), match[1] if match and " " in match[1] else "",
            int(match[2]) if match else 0)


def relative_target(name, href):
    try:
        url = urlsplit(href)
    except ValueError:
        return None
    if url.scheme or url.netloc or "?" in href.split("#", 1)[0] or not url.fragment:
        return None
    path = unquote(url.path)
    if path.startswith("/") or "\\" in path:
        return None
    return posixpath.normpath(path) if path else name, unquote(url.fragment)


def fragment(ident):
    return "#" + quote(ident, safe=":")


def incoming_references(sheets, kinds):
    incoming = defaultdict(dict)
    for name, sheet in sheets.items():
        for source, href in sheet.links:
            target = relative_target(name, href)
            if target is None or target[0] not in sheets:
                continue
            block = sheets[target[0]].blocks.get(target[1])
            if block is None or block.kind not in kinds:
                continue
            local = name == target[0]
            if source:
                if local and target[1] == source.ident:
                    continue
                link = ("" if local else quote(name)) + fragment(source.ident)
                label = source.label or source.kind.capitalize()
            elif not local:
                link, label = quote(name), sheet.chapter_label
            else:
                continue
            incoming[target][link] = (name, label)
    return incoming


def backlink_html(uses, current, sheets):
    def anchor(url, label):
        return f'<a href="{escape(url)}">{escape(label)}</a>'

    def links(items):
        groups = defaultdict(list)
        for url, (name, label) in items:
            groups[name].append((url, label))

        rendered = []
        for name, group in groups.items():
            blocks = ", ".join(anchor(url, label) for url, label in group if "#" in url)
            if name == current:
                rendered.append(blocks)
                continue
            page = next((anchor(url, label) for url, label in group if "#" not in url), None)
            page = page or escape(sheets[name].chapter_label)
            rendered.append(f"{page}: {blocks}" if blocks else page)
        return "; ".join(rendered)

    visible = links(uses[:6])
    if len(uses) > 6:
        visible += (f' <details><summary>and {len(uses) - 6} more</summary>'
                    f'<div>{links(uses[6:])}</div></details>')
    return f'<!-- used-in:start --><div class="used-in">Used in: {visible}</div><!-- used-in:end -->\n'


def with_backlinks(sheet, incoming, sheets):
    insertions = []
    for ident, block in sheet.blocks.items():
        uses = incoming.get((sheet.name, ident))
        if uses:
            items = sorted(uses.items(), key=lambda item: (
                item[1][0] != sheet.name, chapter_order(sheets[item[1][0]])))
            insertions.append((block.end, backlink_html(items, sheet.name, sheets)))
    if not insertions:
        return sheet.html
    if sheet.head_end is not None:
        insertions.append((sheet.head_end, STYLESHEET))
    pieces = []
    start = 0
    for end, text in sorted(insertions):
        pieces.extend((sheet.html[start:end], text))
        start = end
    return "".join(pieces) + sheet.html[start:]


def search_index(sheets, search_kinds):
    rows = []
    macros = {}
    for name, sheet in sheets.items():
        if isinstance(sheet.macros, dict):
            macros[quote(name)] = sheet.macros
        chapter = sheet.chapter if sheet.chapter_meta else sheet.title
        headings = sheet.headings
        if not any(element.role == "title" and element.plain for element in headings):
            headings = [Element("title", text=[sheet.title]), *headings]
        for element in [*headings, *sheet.blocks.values()]:
            if element.role == "statement" and element.kind not in search_kinds:
                continue
            plain = element.plain
            if not plain:
                continue
            url = quote(name) + (fragment(element.ident) if element.ident else "")
            label = element.label if element.role == "statement" else plain
            if label:
                body = plain[len(label):].lstrip(". ")
            else:
                label, body = element.kind.capitalize(), plain
            rows.append([chapter, url, label, body])
    return json.dumps({"rows": rows, "macros": macros}, ensure_ascii=False, separators=(",", ":")) + "\n"


def previous_backlinks(metadata):
    names = metadata.get("searchBacklinks")
    if not isinstance(names, list):
        return set()
    return {Path(name) for name in names if isinstance(name, str)
            and Path(name).parent == Path(".") and Path(name).suffix == ".html"}


def replace_file(path, contents):
    """Replace a generated file without leaving a partial HTML page or index."""
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(contents)
            stream.close()
            if path.exists():
                shutil.copymode(path, temporary)
            else:
                temporary.chmod(0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def publish_search(root, documents, options, protected, previous):
    """Recompute the aggregate using the current snapshot and return owned paths."""
    old_output = search_artifact(previous)
    old_backlinks = previous_backlinks(previous)
    paths = set()
    edits = {}
    result = {}
    output = None
    if options is not None:
        output = Path(options.get("output", "search.json"))
        target = root / output
        if protected(output) or target.is_symlink() or (target.exists() and not target.is_file()):
            raise OSError(f"{output}: search index would overwrite a source or non-file path")
        search_kinds = set(options.get("searchKinds", DEFAULT_KINDS))
        backlink_kinds = set(options.get("backlinkKinds", DEFAULT_KINDS)) if options.get("backlinks") else set()
        source_kinds = set(options["backlinkSourceKinds"]) if "backlinkSourceKinds" in options else None
        patterns = options.get("documents", ["*"])
        chapter_meta = options.get("chapterMeta")
        paths = {Path(name).with_suffix(".html") for name in documents
                 if name.endswith(".tex") and any(fnmatchcase(name, pattern) for pattern in patterns)}
        pages = [Sheet(root / path, search_kinds, backlink_kinds, source_kinds, chapter_meta)
                 for path in paths if (root / path).is_file() and not (root / path).is_symlink()]
        sheets = {sheet.name: sheet for sheet in sorted(pages, key=lambda s: (chapter_order(s), s.name))
                  if not chapter_meta or sheet.chapter}
        incoming = incoming_references(sheets, backlink_kinds)
        backlinks = []
        for sheet in pages:
            html = with_backlinks(sheet, incoming, sheets)
            if html != sheet.html:
                backlinks.append(sheet.name)
            if html != sheet.original:
                edits[Path(sheet.name)] = html.encode("utf-8")
        edits[output] = search_index(sheets, search_kinds).encode("utf-8")
        result["searchOutput"] = output.as_posix()
        if backlinks:
            result["searchBacklinks"] = sorted(backlinks)

    for path in old_backlinks - paths:
        page = root / path
        if page.is_file() and not page.is_symlink() and not protected(path):
            original = page.read_bytes().decode("utf-8")
            html = clean_html(original)
            if html != original:
                edits[path] = html.encode("utf-8")
    for path in edits:
        if protected(path):
            raise OSError(f"{path}: search would overwrite a source path")
    for path, contents in edits.items():
        target = root / path
        if path != output or not target.is_file() or target.read_bytes() != contents:
            replace_file(target, contents)
    if old_output is not None and old_output != output and not protected(old_output):
        old_target = root / old_output
        if old_target.is_file() and not old_target.is_symlink():
            if output is not None and old_target.samefile(root / output):
                # Update the spelling on a case-insensitive filesystem.
                old_target.rename(root / output)
            else:
                old_target.unlink()
    return result
