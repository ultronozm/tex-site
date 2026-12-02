#!/usr/bin/env python3
"""Check files and anchors referenced by the HTML pages of a built site."""

import argparse
from html.parser import HTMLParser
import os
from pathlib import Path
from urllib.parse import unquote, urlsplit


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.anchors = set()
        self.links = []
        self.feed(path.read_text(encoding="utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if not value:
                continue
            if key == "id" or (tag == "a" and key == "name"):
                self.anchors.add(value)
            if key in {"href", "src", "xlink:href"}:
                self.links.append((self.getpos()[0], value))


def pages_in(root):
    for directory, dirs, files in os.walk(root):
        dirs[:] = [name for name in dirs
                   if name not in {".git", "_site"} and not name.startswith(".tex-site-preview")]
        for file in files:
            if file.endswith(".html"):
                yield Path(directory) / file


def main(root):
    root = root.resolve()
    pages = {path: Page(path) for path in sorted(pages_in(root))}
    if not pages:
        print(f"check-site-links: no HTML pages in {root}")
        return 1
    errors = 0
    for source, page in pages.items():
        for line, link in page.links:
            try:
                url = urlsplit(link)
            except ValueError:
                print(f"{source.relative_to(root)}:{line}: invalid URL: {link}")
                errors += 1
                continue
            if url.scheme or url.netloc:
                continue
            path = unquote(url.path)
            if path.startswith("/"):
                target = root / path.lstrip("/")
            else:
                target = source.parent / path if path else source
            target = target.resolve()
            if target.is_dir():
                target /= "index.html"
            fragment = unquote(url.fragment)
            if not target.is_relative_to(root) or not target.is_file():
                problem = "missing file"
            elif fragment and target in pages and fragment not in pages[target].anchors:
                problem = "missing anchor"
            else:
                continue
            print(f"{source.relative_to(root)}:{line}: {problem}: {link}")
            errors += 1
    print(f"check-site-links: {len(pages)} pages, {errors} broken links")
    return int(bool(errors))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path("."))
    raise SystemExit(main(parser.parse_args().root))
