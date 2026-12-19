#!/usr/bin/env python3
"""Verify area numbers in the built area fixture's HTML and PDFs.

Within a sheet and in references to a sheet of the same area, numbers
omit the area code.  Chapters and numbers from other areas keep it, also
in a note that does not load the chapter table.
"""

import argparse
from pathlib import Path
import re
import shutil
import subprocess


EXPECTED = {
    "erh-first": {
        "title": "ERH 1. First",
        "html": ["§1.1. First heading", "<strong>Problem 1.1.1</strong>", r"\tag{1.1.1}",
                 'data-reference="sec:start">1.1</a>', 'data-reference="pr:start">1.1.1</a>',
                 'data-reference="eq:start">(1.1.1)</a>', 'data-reference="chap">ERH 1</a>'],
        "pdf": ["1.1 First heading", "Problem 1.1.1.",
                "Section 1.1.", "Problem 1.1.1.", "Equation (1.1.1).", "Chapter ERH 1."],
    },
    "erh-second": {
        "title": "ERH 2. Second",
        "html": ["§2.1. Second heading", "<strong>Problem 2.1.1</strong>",
                 'data-reference="e1-pr:start">1.1.1</a>', 'data-reference="e1-chap">ERH 1</a>',
                 'data-reference="t1-pr:start">TEN 1.1.1</a>', 'data-reference="t1-sec:start">TEN 1.1</a>',
                 'data-reference="t1-eq:start">(TEN 1.1.1)</a>', 'data-reference="t1-chap">TEN 1</a>',
                 'data-reference="w1-pr:start">W1.1.1</a>', 'data-reference="w1-chap">W1</a>'],
        "pdf": ["2.1 Second heading", "Problem 2.1.1.",
                "Same area: Problem 1.1.1 and Chapter ERH 1.",
                "Other area: Problem TEN 1.1.1.",
                "Other area: Section TEN 1.1 and equation (TEN 1.1.1).",
                "Other area: Chapter TEN 1.",
                "Named: Problem W1.1.1 and Chapter W1."],
    },
    "ten-first": {
        "title": "TEN 1. Tensor",
        "html": ["§1.1. Tensor heading", "<strong>Problem 1.1.1</strong>",
                 'data-reference="e2-pr:start">ERH 2.1.1</a>', 'data-reference="e2-chap">ERH 2</a>'],
        "pdf": ["1.1 Tensor heading", "Back: Problem ERH 2.1.1 and Chapter ERH 2."],
    },
    "overview": {
        "title": "Overview",
        "html": ["§1. Overview heading",
                 'data-reference="e1-pr:start">ERH 1.1.1</a>', 'data-reference="t1-sec:start">TEN 1.1</a>',
                 'data-reference="t1-eq:start">(TEN 1.1.1)</a>', 'data-reference="e1-chap">ERH 1</a>'],
        "pdf": ["1 Overview heading",
                "Without a chapter table: Problem ERH 1.1.1, Section TEN 1.1, "
                "equation (TEN 1.1.1) and Chapter ERH 1."],
    },
    "warm-up": {
        "title": "Warm-up",
        "html": ["§W1.1. Warm-up heading", "<strong>Problem W1.1.1</strong>"],
        "pdf": ["W1.1 Warm-up heading", "Problem W1.1.1."],
    },
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    root = parser.parse_args().root
    pdftotext = shutil.which("pdftotext")
    for stem, expected in EXPECTED.items():
        html = (root / f"{stem}.html").read_text(encoding="utf-8")
        assert f"<title>{expected['title']}</title>" in html, stem
        assert html.count(f'<h1 class="title">{expected["title"]}</h1>') == 1, stem
        heading = expected["html"][0]
        assert f'id="toc-sec:start">{heading}</a>' in html, stem
        for text in expected["html"]:
            assert text in html, (stem, text)
        assert "chapters@@" not in html, stem
        aux = (root / f"{stem}.aux").read_text(encoding="utf-8")
        area = re.match(r"([A-Z]+) ", expected["title"])
        recorded = re.findall(r"\\chapters@@inarea\{([A-Z]+)\}", aux)
        assert recorded == ([area[1]] if area else []), (stem, recorded)
        if pdftotext:
            text = " ".join(subprocess.check_output([pdftotext, root / f"{stem}.pdf", "-"],
                                                    text=True).split())
            for line in expected["pdf"]:
                assert line in text, (stem, line, text)
    print("Area fixture: sheets omit their own area code; chapters and other areas keep theirs"
          + ("." if pdftotext else " (PDF text skipped: pdftotext not found)."))


if __name__ == "__main__":
    main()
