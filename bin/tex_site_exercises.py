"""Supply exercise index data and publish the TeX context for feedback."""

from fnmatch import fnmatchcase
from html import escape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import quote

from tex_site_collection import read_collection


ALTERNATE = re.compile(r'<link rel="alternate" type="text/plain"[^>]*>\n')
COMMENTS = re.compile(r"(?m)(?<!\\)((?:\\\\)*)%[^\n]*(?:\n|$)")
DEFINITIONS = re.compile(r"(?m)^\\(?:title\{|(?:re|new|provide)command\b|DeclareMathOperator\b).*$")


def index_chapter_pages(config, documents):
    """Return the chapter pages when the exercise index uses the chapters collection."""
    modules = config.get("modules", {})
    if modules.get("exercises", {}).get("indexLinks") == "chapters" and "chapters" in modules:
        index = Path(modules["chapters"].get("index", "index.org"))
        return [entry.stem + ".html" for entry in read_collection(Path.cwd(), index, documents)]
    return None


def feedback_options(config, name):
    options = config.get("modules", {}).get("exercises", {})
    if (options.get("feedback", {}).get("providers")
            and any(fnmatchcase(name, pattern) for pattern in options["documents"])):
        return options
    return None


class Sheet(HTMLParser):
    def __init__(self, html, environments):
        super().__init__()
        self.environments = environments
        self.source = None
        self.problems = {}
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "meta" and attributes.get("name") == "tex-site:source":
            self.source = attributes["content"]
        if (tag == "div" and "data-progress-ids" in attributes and attributes.get("id")
                and self.environments.intersection(attributes.get("class", "").split())):
            self.problems[attributes["id"]] = json.loads(attributes["data-progress-ids"])[0]


def publish_context(name, options, protected):
    page = Path(name).with_suffix(".html")
    html = page.read_text(encoding="utf-8")
    environments = options.get("environments", ["problem", "exercise"])
    sheet = Sheet(html, set(environments))
    if sheet.source != name:
        raise ValueError(f"{page}: expected tex-site:source to name {name}")
    if not sheet.problems:
        return None

    tex = COMMENTS.sub(r"\1\n", Path(sheet.source).read_text(encoding="utf-8"))
    preamble, body = re.split(r"\\begin\s*\{document\}", tex, maxsplit=1)
    body = re.split(r"\\end\s*\{document\}", body, maxsplit=1)[0]
    body = re.sub(r"\\maketitle|\\refstepcounter\{chap\}\\label\{chap\}", "", body)
    header = DEFINITIONS.findall(preamble)
    seen = set()

    def mark(match):
        statement = match[0]
        label = re.search(r"\\label\s*\{([^}]+)\}", statement)
        if label and label[1] in sheet.problems:
            seen.add(label[1])
            newline = "" if match.string.startswith("\n", match.end()) else "\n"
            return f"{statement}\n% End problem: {sheet.problems[label[1]]}{newline}"
        return statement

    kinds = "|".join(re.escape(kind) for kind in environments)
    body = re.sub(r"\\begin\s*\{(" + kinds + r")\}.*?\\end\s*\{\1\}", mark, body, flags=re.S)
    if seen != sheet.problems.keys():
        raise ValueError(f"{page}: missing source exercises {sorted(sheet.problems.keys() - seen)}")

    target = page.with_suffix(".txt")
    if protected(target) or target.is_symlink():
        raise ValueError(f"{target}: feedback context would overwrite a source path")
    target.write_text("\n".join(header) + "\n\n" + body.strip() + "\n", encoding="utf-8")
    alternate = f'<link rel="alternate" type="text/plain" href="{escape(quote(target.name))}">\n'
    page.write_text(ALTERNATE.sub("", html).replace("</head>", alternate + "</head>", 1), encoding="utf-8")
    return target
