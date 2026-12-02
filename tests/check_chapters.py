#!/usr/bin/env python3
"""Verify the chapter numbers in the built fixture's index, notes and PDFs."""

import argparse
import json
from pathlib import Path
import re
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    root = parser.parse_args().root
    expected = {
        "20260101T120000--first__note": ("1", "First"),
        "second": ("2", "Second"),
        "appendix": ("A1", "Appendix"),
    }
    index = (root / "index.html").read_text(encoding="utf-8")
    listing = json.loads((root / "listing.json").read_bytes())
    assert {entry["file"] for entry in listing} == expected.keys(), listing
    for stem, (number, title) in expected.items():
        assert f'href="{stem}.html">{number}. {title} note</a>' in index, stem
        html = (root / f"{stem}.html").read_text(encoding="utf-8")
        heading = re.search(r'<h[1-6]\b[^>]*\bid="sec:start"[^>]*>([^<]+)', html)
        assert heading and heading[1] == f"§{number}.1. {title} heading", stem
        text = subprocess.check_output(["pdftotext", root / f"{stem}.pdf", "-"], text=True)
        assert f"{number}.1 {title} heading" in " ".join(text.split()), (stem, text)
    print("Chapter fixture index, HTML headings, and PDF headings agree on 1, 2, and A1.")


if __name__ == "__main__":
    main()
