#!/usr/bin/env python3
"""Check the built basic fixture, then verify that a second build plans no notes."""

import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import sys


REPO = Path(__file__).resolve().parents[1]
LABELS = {
    "a": ("thm:successors",),
    "b": ("thm:sum", "prob:ordinary"),
    "exercises": ("prob:squares", "ex:sum", "pr:back-parity"),
}


def check_statement_numbers(root):
    for stem, labels in LABELS.items():
        aux = (root / f"{stem}.aux").read_text(encoding="utf-8")
        html = (root / f"{stem}.html").read_text(encoding="utf-8")
        for label in labels:
            aux_label = re.search(r"\\newlabel\{" + re.escape(label) + r"\}\{\{([^{}]+)\}", aux)
            assert aux_label, f"{stem}.aux: no number for {label}"
            heading = re.search(
                r'<div\b[^>]*\bid="' + re.escape(label) + r'"[^>]*>\s*<p>\s*<strong>([^<]+)</strong>',
                html,
            )
            assert heading, f"{stem}.html: no statement heading for {label}"
            assert heading[1].split()[-1].rstrip(".") == aux_label[1], (
                f"{stem}.html: {label} displays {heading[1]!r}, aux has {aux_label[1]!r}"
            )
    print("Statement headings match the aux numbers.")


class ExercisePage(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.progress = {}
        self.item_links = {}
        self.review_labels = []
        self.index_reviews = []
        self.assets = set()
        self.sheet_links = []
        self.alternates = []
        self.feed(path.read_text(encoding="utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if "data-item-links" in attributes:
            self.item_links[attributes["id"]] = json.loads(attributes["data-item-links"])
        if "data-progress-ids" in attributes:
            label = attributes.get("id")
            assert label and label not in self.progress, "expected one progress attribute per label"
            self.progress[label] = json.loads(attributes["data-progress-ids"])
            if "data-progress-review" in attributes:
                self.review_labels.append(label)
        if tag == "meta" and attributes.get("name") == "tex-site:review-problems":
            self.index_reviews = json.loads(attributes["content"])
        if "data-sheet-progress" in attributes:
            self.sheet_links.append((
                attributes["href"],
                json.loads(attributes["data-sheet-progress"]),
                json.loads(attributes["data-sheet-problems"]),
            ))
        if tag == "link" and attributes.get("rel") == "alternate" and attributes.get("type") == "text/plain":
            self.alternates.append(attributes["href"])
        for field in ("href", "src"):
            asset = attributes.get(field) or ""
            if asset.startswith("tex-site/exercises/"):
                self.assets.add(asset)


def check_exercises(root):
    expected = {label: [f"exercises.tex#{label}"] for label in LABELS["exercises"]}
    review = "pr:back-parity"
    problems = [["prob:squares", "Problem 1"], ["ex:sum", "Exercise 2"], [review, "Problem 3"]]
    assets = {"tex-site/exercises/exercises.js", "tex-site/exercises/exercises.css"}
    for path in sorted(root.glob("*.html")):
        page = ExercisePage(path)
        if path.name == "exercises.html":
            assert page.progress == expected, f"{path.name}: unexpected progress IDs {page.progress}"
            assert page.item_links == {"prob:squares": {
                "label": "Source", "links": [{"text": "square_odd", "href": "a.html#thm:successors"}],
            }}
            assert page.review_labels == [review]
            assert page.assets == assets, f"{path.name}: wrong exercise assets"
            assert page.alternates == ["exercises.txt"], f"{path.name}: missing feedback context"
        elif path.name in {"index.html", "notes.html"}:
            assert not page.progress and not page.alternates
            assert page.index_reviews == [[review, expected[review]]]
            assert page.assets == assets
            assert page.sheet_links == [("exercises.html", list(expected.values()), problems)]
            if path.name == "notes.html":
                assert 'data-exercises-continue="links"' in path.read_text(encoding="utf-8")
        else:
            assert not page.progress and not page.assets, f"{path.name}: unexpected exercise controls"
            assert not page.sheet_links and not page.alternates
        if path.name != "exercises.html":
            assert not page.item_links
    module = root / "tex-site/exercises"
    assert {path.relative_to(module).as_posix() for path in module.rglob("*") if path.is_file()} == {
        "exercises.js", "exercises.css", "sync.js", "feedback.js", "tutor.js",
        "worker/wordlist.txt", "worker/wordlist.LICENSE",
    }
    text = (root / "exercises.txt").read_text(encoding="utf-8")
    assert "\\title{Parity exercises}" in text
    assert "% fixture comment" not in text
    assert "% End problem: exercises.tex#prob:squares\n" in text
    assert "% End problem: exercises.tex#ex:sum\n" in text
    assert f"% End problem: exercises.tex#{review}\n" in text
    listing = json.loads((root / "listing.json").read_text(encoding="utf-8"))
    assert [entry["source"] for entry in listing if "sheetProgress" in entry] == ["exercises.tex"]
    sheet = next(entry for entry in listing if entry["source"] == "exercises.tex")
    assert sheet["sheetProgress"] == list(expected.values())
    assert sheet["sheetProblems"] == problems
    print("Exercise controls, review metadata, index links, runtime files, and feedback context match the opted-in sheet.")


def check_incremental_build(root):
    result = subprocess.run(
        [sys.executable, REPO / "bin/tex-site", "build", "--since", "HEAD"],
        cwd=root, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )
    assert result.returncode == 0, result.stdout
    assert "TeX files to build: (none)" in result.stdout, result.stdout
    assert "Org files to build: (none)" in result.stdout, result.stdout
    print("A second build with --since HEAD plans no TeX or Org notes.")


def check_links(root, legacy_engine):
    result = subprocess.run(
        [sys.executable, REPO / "engine/check-site-links.py", root],
        text=True, stdout=subprocess.PIPE,
    )
    print(result.stdout.strip())
    if legacy_engine and result.returncode == 1:
        # Stage A removes the importer's xr prefix from the destination fragment.
        problems = result.stdout.splitlines()[:-1]
        assert sorted(line.split(": ", 1)[1] for line in problems) == [
            "missing anchor: a.html#A-thm:successors",
            "missing anchor: b.html#B-thm:sum",
        ], result.stdout
        print("Only the two known legacy xr fragments failed.")
    else:
        assert result.returncode == 0, "built-site link check failed"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--legacy-engine", action="store_true",
                        help="allow known legacy xr fragments and skip Stage A exercise assertions")
    args = parser.parse_args()
    root = args.root.resolve()

    assert (root / "index.html").is_file(), "missing index.html"
    listing = json.loads((root / "listing.json").read_text(encoding="utf-8"))
    assert {entry["source"] for entry in listing} == {"a.tex", "b.tex", "exercises.tex", "notes.org"}
    metadata = json.loads((root / "tex-site/build.json").read_text(encoding="utf-8"))
    assert metadata["engineVersion"] == (REPO / "VERSION").read_text(encoding="utf-8").strip()
    assert metadata["configSha256"] == sha256((root / "config.json").read_bytes()).hexdigest()
    assert metadata["modules"] == ["exercises"]
    assert not metadata["failedDocuments"]
    if not args.legacy_engine:
        assert re.fullmatch(r"[a-f0-9]{64}", metadata["engineSha256"])
        assert metadata["documents"] == ["a.tex", "b.tex", "exercises.tex", "notes.org"]
        assert {"b.tex", "refs.bib"} <= set(metadata["inputs"]["b.tex"])
        assert all(not path.endswith(".aux") for path in metadata["inputs"]["b.tex"])
        assert metadata["inputs"]["exercises.tex"] == ["exercises.tex"]
        assert metadata["exerciseContexts"] == ["exercises.txt"]
    print("Index, listing and build.json written.")

    check_incremental_build(root)
    check_statement_numbers(root)
    check_links(root, args.legacy_engine)
    if args.legacy_engine:
        print("Stage A exercise assertions skipped.")
    else:
        check_exercises(root)


if __name__ == "__main__":
    main()
