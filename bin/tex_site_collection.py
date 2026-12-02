"""Read an ordered collection of TeX notes from an Org index."""

from dataclasses import dataclass
from pathlib import Path
import re


INCLUDE = re.compile(r'^\s*#\+INCLUDE:[ \t]+"([^"]+)"', re.IGNORECASE)
PART = re.compile(r'^\*[ \t]+(.*)')
ITEM = re.compile(r'^\s*(?:[-+]|[0-9]+[.)]) ')
LINK = re.compile(
    r'\[\[((?:[^\[\]\\]|\\.)+)\](?:\[(.*?)\])?\]'
    r'|<[A-Za-z][A-Za-z0-9+.-]*:[^<>]+>'
    r'|\b(?:[A-Za-z][A-Za-z0-9+.-]*://|(?:elisp|file|ftp|help|mailto|news|shell|shortdoc):)\S+'
)
NOTE = re.compile(r'file:([^/]+)\.html')
NAMED = re.compile(r'^([A-Za-z]+[0-9]+)\. ')
NUMBERED = re.compile(r'^[0-9]+\. +')


class CollectionError(ValueError):
    """The index could not be read as a collection."""


@dataclass(frozen=True)
class Entry:
    stem: str
    number: str
    label: str
    title: str
    part: str
    file: Path
    line: int
    part_location: tuple = ()

    def relabel(self, line):
        """Replace the chapter link, preserving the rest of its source line."""
        link = LINK.search(line)
        if link[2] == self.label:
            return line
        return f"{line[:link.start()]}[[{link[1]}][{self.label}]]{line[link.end():]}"


def site_path(root, path):
    """Resolve PATH within ROOT, returning a relative path."""
    relative = (root / path).resolve()
    if path.is_absolute() or not relative.is_relative_to(root) or relative == root:
        raise CollectionError(f"expected a file path within the site: {path}")
    return relative.relative_to(root)


def read_lines(path):
    with path.open(encoding="utf-8", newline="") as source:
        return source.readlines()


def _expanded_lines(root, file, sources, parents=(), location=None):
    if file in parents:
        raise CollectionError(f"{location}: recursive include of {file}")
    if file not in sources:
        try:
            sources[file] = read_lines(root / file)
        except (OSError, UnicodeError) as error:
            message = f"could not read {file}: {error}"
            raise CollectionError(f"{location}: {message}" if location else message) from error
    for number, line in enumerate(sources[file], 1):
        include = INCLUDE.match(line)
        if include:
            location = f"{file}:{number}"
            try:
                target = site_path(root, file.parent / include[1])
            except CollectionError as error:
                raise CollectionError(f"{location}: {error}") from error
            yield from _expanded_lines(root, target, sources, (*parents, file), location)
        else:
            yield file, number, line


def collection_lines(root, index, sources=None):
    """Yield the index lines in reading order, with their file and line number."""
    root = root.resolve()
    return _expanded_lines(root, site_path(root, index), {} if sources is None else sources)


def read_collection(root, index, documents, *, sources=None, front_links=()):
    """Return entries from INDEX for buildable DOCUMENTS relative to ROOT.

    If supplied, SOURCES receives the original lines of each input file.
    FRONT_LINKS names unnumbered navigation links before the first heading.
    """
    entries = []
    seen_stems = set()
    seen_names = set()
    found_front = set()
    part = ""
    part_location = ()
    next_number = 1
    for file, line, text in collection_lines(root, index, sources):
        heading = PART.match(text)
        if heading:
            part = heading[1].strip()
            part_location = (file, line)
        item = ITEM.match(text)
        if item:
            link = LINK.search(text, item.end())
            links = (link,) if link else ()
        elif front_links and not part_location and text.lstrip().startswith("[["):
            links = (link for link in LINK.finditer(text) if link[2] in front_links)
        else:
            continue
        for link in links:
            note = NOTE.fullmatch(link[1]) if link[1] is not None else None
            available = note and f"{note[1]}.tex" in documents
            label = link[2]
            if not item:
                if label in found_front:
                    raise CollectionError(f"{file}:{line}: front link {label!r} is ambiguous")
                if not available:
                    raise CollectionError(f"{file}:{line}: front link {label!r} must target a buildable note")
                found_front.add(label)
            if not available:
                continue
            stem = note[1]
            if stem in seen_stems:
                raise CollectionError(f"{file}:{line}: note {stem!r} is listed twice")
            seen_stems.add(stem)
            named = NAMED.match(label) if item and label else None
            if not item:
                number, title = "", label
            elif named:
                number = named[1]
                if number in seen_names:
                    raise CollectionError(f"{file}:{line}: chapter name {number!r} is used twice")
                seen_names.add(number)
                title = label[named.end():]
            else:
                number = str(next_number)
                next_number += 1
                title = NUMBERED.sub("", label, count=1) if label else stem
                label = f"{number}. {title}"
            entries.append(Entry(stem, number, label, title, part, file, line, part_location))
    missing = [label for label in front_links if label not in found_front]
    if missing:
        raise CollectionError(f"{index}: missing front links before the first Part: {', '.join(missing)}")
    return entries
