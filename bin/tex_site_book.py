"""Assemble collection books and supply their Org macros."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import date, datetime, timezone
from hashlib import sha256
from html import escape
import json
import os
from pathlib import Path
import re
from string import Template
import subprocess
import tempfile
from urllib.parse import urlsplit

from tex_site_collection import CollectionError, ITEM, collection_lines, read_collection


TEMPLATE = Path(__file__).resolve().parent.parent / "modules/chapters/book.tex"
TITLE = re.compile(r"^\s*#\+TITLE:[ \t]*(.*)$", re.IGNORECASE)
HEADING = re.compile(r"^\*+[ \t]+")
OUTPUT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_][A-Za-z0-9_.-]*)*\.pdf")
BOOK_SCHEMES = {f"scheme-{name}" for name in ("bookpub", "full", "gust", "medium", "small", "tetex")}
BOOK_COLLECTIONS = {"collection-latexextra", "collection-latexrecommended"}
TEX_SPECIALS = str.maketrans({
    **{char: "\\" + char for char in "&%#_{}$"},
    "\\": r"\textbackslash{}", "^": r"\textasciicircum{}", "~": r"\textasciitilde{}",
})
# pdfTeX writes these uncompressed in the document information and trailer.
PDF_STAMPS = re.compile(rb"/(?:CreationDate|ModDate)\s*\(D:[^)]*\)"
                        rb"|/ID\s*\[\s*<[0-9A-Fa-f]*>\s*<[0-9A-Fa-f]*>\s*\]")
MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December")


class BookError(ValueError):
    """The chapters book could not be generated."""


def book_output(options):
    return Path(options.get("output", "book.pdf"))


def valid_output(name):
    return (isinstance(name, str) and OUTPUT.fullmatch(name) is not None
            and name.split("/", 1)[0].lower() not in {"_site", "tex-site"})


def book_name(options):
    return options.get("name", book_output(options).stem)


def configured_books(chapters):
    """Use the catalogue as the reading list for the original single book."""
    if "book" in chapters:
        return [{**chapters["book"], "index": chapters.get("index", "index.org")}]
    return chapters.get("books", [])


def previous_books(metadata):
    """Only recognize safe generated paths from either snapshot format."""
    books = metadata.get("chapterBooks", {})
    paths = {}
    if isinstance(books, dict):
        paths = {Path(key): value for key, value in books.items()
                 if valid_output(key) and isinstance(value, dict)}
    if valid_output(name := metadata.get("chapterBook")):
        paths[Path(name)] = {}
    return paths


def removable_book(path, protected):
    """Keep generated book operations away from source paths and symlinks."""
    return (not protected(path) and not path.is_dir() and not path.is_symlink()
            and all(not parent.is_symlink() and not parent.is_file() for parent in path.parents))


def validate_book(options, location, errors):
    if not valid_output(options.get("output", "book.pdf")):
        errors.append(f"{location}.output: expected a site-relative .pdf path using letters, digits, '.', '_' or '-'")
    front_links = options.get("frontLinks", [])
    if any(not label.strip() or label != label.strip() or '\n' in label or '\r' in label
           for label in front_links) or len(set(front_links)) != len(front_links):
        errors.append(f"{location}.frontLinks: expected distinct, nonempty single-line link labels")
    for key in ("title", "author", "subtitle", "linkText", "linkPrefix"):
        value = options.get(key, "")
        if "\n" in value or "\r" in value or (key in {"title", "linkText"} and key in options
                and (not value.strip() or (key == "linkText" and "]" in value))):
            errors.append(f"{location}.{key}: expected a single-line value valid for this field")
    for key in ("repositoryUrl", "siteUrl"):
        value = options.get(key, "")
        if not value:
            continue
        try:
            url = urlsplit(value)
            valid = (url.scheme in {"http", "https"} and url.hostname and url.username is None
                     and not any(char.isspace() or char in "{}\\" for char in value))
        except ValueError:
            valid = False
        if not valid:
            errors.append(f"{location}.{key}: expected an HTTP(S) URL without credentials")


def validate_books(chapters, packages, errors):
    location = "config.json.modules.chapters"
    if "books" in chapters:
        if "book" in chapters:
            errors.append(f"{location}: choose either book or books")
        names = set()
        outputs = set()
        for i, options in enumerate(chapters["books"]):
            field = f"{location}.books[{i}]"
            validate_book(options, field, errors)
            index = Path(options.get("index", ""))
            if index.is_absolute() or ".." in index.parts or index.suffix != ".org":
                errors.append(f"{field}.index: expected a site-relative .org path")
            target = book_output(options)
            if "output" not in options or any(target == old or target in old.parents
                                               or old in target.parents for old in outputs):
                errors.append(f"{field}.output: expected a distinct PDF path")
            outputs.add(target)
            name = book_name(options)
            if not re.fullmatch("[a-zA-Z0-9_-]+", name) or name.lower() in names:
                errors.append(f"{field}.name: expected a unique name using letters, digits, '_' or '-'")
            names.add(name.lower())
    elif "book" in chapters:
        validate_book(chapters["book"], location + ".book", errors)
    if not configured_books(chapters):
        return
    if BOOK_SCHEMES & packages or BOOK_COLLECTIONS & packages:
        return
    missing = {"pdfpages"} - packages
    if not {"scheme-basic", "collection-latex"} & packages:
        missing.update({"latex-bin", "amsfonts", "hyperref"} - packages)
    if missing:
        key = "books" if "books" in chapters else "book"
        errors.append(f"config.json.latex.texlive.packages: chapters.{key} requires "
                      + ", ".join(sorted(missing)) + " or a TeX Live scheme or collection providing them")


def read_cover(root, index, sources):
    """Get the first Org title and opening paragraph from the expanded index."""
    title = ""
    opening = []
    before_body = True
    for _, _, text in collection_lines(root, index, sources):
        line = text.strip()
        if not title and (match := TITLE.match(line)):
            title = match[1]
        if not before_body:
            continue
        if (HEADING.match(text) or ITEM.match(text) or line.startswith(("[[", "|"))
                or line.upper().startswith("#+BEGIN_")
                or (opening and (not line or line.startswith("#")))):
            before_body = False
        elif line and not line.startswith("#"):
            opening.append(line)
    return title, "\n".join(opening)


def tex_title(text):
    """Escape ordinary title text and support inline Org emphasis and TeX math."""
    spans = re.split(r"(\$[^$]+\$|\\[&%#_$])", text)
    for index in range(0, len(spans), 2):
        plain = spans[index].translate(TEX_SPECIALS)
        spans[index] = re.sub(r"/([^/\s][^/]*[^/\s]|[^/\s])/", r"\\emph{\1}", plain)
    return "".join(spans)


def display_date(stamp):
    return f"{stamp.day} {MONTHS[stamp.month - 1]} {stamp.year}"


def cover_footer(site, options, built, revision):
    line = f"Built {display_date(built)}"
    if revision:
        line += rf" from commit \texttt{{{revision}}}"
    repository = site.get("githubRepository", "")
    default = (f"https://github.com/{repository}"
               if re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository) else "")
    if url := options.get("repositoryUrl", default):
        line += rf"{' of ' if revision else ' for '}\url{{{url}}}"
    if url := options.get("siteUrl"):
        line += rf".\\" + "\n" + rf"The sheets, one file each, and this file: \url{{{url}}}"
    return line


def book_macros(target, options, suffix, pages):
    link = "@@html:@@"
    if pages is not None:
        prefix = options.get("linkPrefix", "")
        label = options.get("linkText", "the whole collection as one PDF")
        link = f"@@html:{escape(prefix)}@@" if prefix else ""
        link += f"[[file:{target.as_posix()}][{label}]] ({pages} {'page' if pages == 1 else 'pages'})"
    return (f"#+MACRO: book-link{suffix} {link}\n"
            f"#+MACRO: book-pages{suffix} {pages if pages is not None else '@@html:@@'}\n")


def tool(argv, directory, timeout, *, source=None):
    try:
        result = subprocess.run(argv, cwd=directory, input=source,
                                stdin=subprocess.DEVNULL if source is None else None,
                                capture_output=True, encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired as error:
        raise BookError(f"{argv[0]} timed out after {timeout} seconds") from error
    except OSError as error:
        raise BookError(str(error)) from error
    if result.returncode:
        detail = (result.stdout + result.stderr).strip()[-3000:]
        raise BookError(f"{argv[0]} failed\n{detail}")
    return result.stdout.strip()


def sheet_tex(entries):
    sheets = []
    last_part = ()
    for number, entry in enumerate(entries, 1):
        filename = f"sheet{number}.pdf"
        toc = []
        if entry.part and entry.part_location != last_part:
            toc.append(f"1,part,-1,{{{tex_title(entry.part)}}},part{number}")
        last_part = entry.part_location
        title = tex_title(entry.title)
        if entry.number:
            title = rf"\protect\numberline{{{tex_title(entry.number)}}}{title}"
        toc.append(f"1,chapter,0,{{{title}}},sheet{number}")
        sheets.append(rf"\includepdf[pages=-,addtotoc={{{','.join(toc)}}}]{{{filename}}}")
    return "\n".join(sheets) + "\n"


def book_dates(root):
    built = datetime.now(timezone.utc).date()
    result = subprocess.run(["git", "show", "-s", "--no-show-signature", "--format=%cs%n%h%n%H", "HEAD"],
                            cwd=root, capture_output=True, text=True)
    if result.returncode == 0:
        stamp, revision, full_revision = result.stdout.splitlines()
        updated = date.fromisoformat(stamp)
        if os.environ.get("GITHUB_SHA") == full_revision:
            revision = full_revision[:7]
    else:
        updated, revision = built, ""
    return built, updated, revision


def book_signature(pdfs, *settings):
    """Fingerprint the ordered inputs, excluding the build date and revision.

    A sheet PDF counts as unchanged if it differs only in the creation and
    modification dates and file identifier that pdfTeX writes on every run.
    """
    fingerprint = sha256(TEMPLATE.read_bytes())
    fingerprint.update(json.dumps(settings).encode())
    for pdf in pdfs:
        fingerprint.update(sha256(PDF_STAMPS.sub(b"", pdf.read_bytes())).digest())
    return fingerprint.hexdigest()


def build_book(root, site, documents, options, numbers, previous, footer, timeout, report=print):
    """Assemble one PDF atomically, or reuse its recorded page count."""
    index = Path(options["index"])
    target = book_output(options)
    sources = {}
    entries = read_collection(root, index, documents, sources=sources,
                              front_links=options.get("frontLinks", []))
    if not entries:
        raise BookError(f"{index}: the collection has no sheets")
    # A guide can start partway through a numbered sequence.  Front links
    # are always unnumbered, even if the sheet has a catalogue entry.
    entries = [replace(entry, number=numbers[entry.stem])
               if entry.number and entry.stem in numbers else entry for entry in entries]
    title, opening = read_cover(root, index, sources)
    title = options.get("title", title or site.get("title") or "Collection")
    author = options.get("author", site.get("author", ""))
    subtitle = options.get("subtitle", "The whole collection in one file")
    opening = options.get("opening", opening)
    sheets = sheet_tex(entries)
    pdfs = []
    for entry in entries:
        pdf = root / f"{entry.stem}.pdf"
        if not pdf.is_file():
            raise BookError(f"{entry.file}:{entry.line}: missing sheet PDF {pdf.name}")
        pdfs.append(pdf)

    output = root / target
    signature = None
    if previous is not None:
        signature = book_signature(pdfs, sheets, title, author, subtitle, opening,
                                   options.get("repositoryUrl", site.get("githubRepository")),
                                   options.get("siteUrl"))
        pages = previous.get("pages")
        if (previous.get("sha256") == signature and output.is_file()
                and type(pages) is int and pages > 0):
            report(f"chapters book: {len(entries)} sheets, {pages} pages; reused {target}")
            return previous

    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".tex-site-book-", dir=output.parent) as work:
        directory = Path(work)
        # Keep the TeX commands independent of filename characters.
        for number, pdf in enumerate(pdfs, 1):
            (directory / f"sheet{number}.pdf").symlink_to(pdf)
        if opening:
            opening = tool(["pandoc", "-f", "org", "-t", "latex", "--wrap=none"],
                           directory, timeout, source=opening)
            opening = rf"""\vspace{{2em}}
\begin{{minipage}}{{0.86\textwidth}}
\setlength{{\parskip}}{{0.8em}}\small
{opening}

\end{{minipage}}"""
        if subtitle:
            subtitle = "\\vspace{1.5em}\n" + rf"{{\large {tex_title(subtitle)}\par}}"
        tex = Template(TEMPLATE.read_text(encoding="utf-8")).substitute(
            title=tex_title(title), author=tex_title(author), subtitle=subtitle, opening=opening,
            footer=footer, sheets=sheets,
            numberwidth="6em" if any(" " in entry.number for entry in entries) else "2.3em")
        (directory / "book.tex").write_text(tex, encoding="utf-8")
        for _ in range(3):
            tool(["pdflatex", "-interaction=nonstopmode", "-halt-on-error", "-no-shell-escape",
                  "book.tex"], directory, timeout)
        log = (directory / "book.log").read_text(encoding="latin-1")
        match = re.search(r"Output written on book\.pdf \((\d+) pages?", log)
        if not match:
            raise BookError("pdflatex did not report the book's page count")
        pages = int(match[1])
        (directory / "book.pdf").replace(output)
    report(f"chapters book: {len(entries)} sheets, {pages} pages; wrote {target}")
    return {"sha256": signature, "pages": pages}


def publish_books(root, config, documents, previous, macros, timeout, problems, jobs=1):
    """Publish each book independently and supply empty macros for failures.

    Up to JOBS books are assembled at once; their messages keep the
    configured order.
    """
    chapters = config["modules"]["chapters"]
    site = config.get("site", {})
    built, updated, revision = book_dates(root)
    definitions = [f"#+MACRO: updated {display_date(updated)}\n"]
    named = "books" in chapters
    numbers = {}
    if named:
        index = Path(chapters.get("index", "index.org"))
        numbers = {entry.stem: entry.number for entry in read_collection(root, index, documents)}
    books = configured_books(chapters)

    def assemble(options):
        messages = []
        target = book_output(options)
        # The legacy book always prints the current build date and revision.
        cached = previous.get(target, {}) if named else None
        try:
            footer = cover_footer(site, options, built, revision)
            record = build_book(root, site, documents, options, numbers, cached, footer, timeout,
                                report=messages.append)
        except (OSError, UnicodeError, CollectionError, BookError) as error:
            return None, error, messages
        return record, None, messages

    with ThreadPoolExecutor(max_workers=max(1, min(jobs, len(books)))) as executor:
        results = list(executor.map(assemble, books))
    published = {}
    for options, (record, error, messages) in zip(books, results):
        target = book_output(options)
        suffix = "-" + book_name(options) if named else ""
        for message in messages:
            print(message)
        pages = None
        if error is not None:
            problems.append(f"Chapters book failed: {target}: {error}")
            if target in previous:
                (root / target).unlink(missing_ok=True)
        else:
            published[target.as_posix()] = record
            pages = record["pages"]
        definitions.append(book_macros(target, options, suffix, pages))
    macros.write_text("".join(definitions), encoding="utf-8")
    if named:
        return {"chapterBooks": published}
    return {"chapterBook": next(iter(published))} if published else {}
