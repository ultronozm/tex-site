#!/usr/bin/env python3
"""Check the chapters book through configuration, build, and snapshot reuse."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "bin/tex-site"
sys.path.insert(0, str(ROOT / "bin"))

from tex_site_collection import CollectionError, read_collection
from tex_site_config import ConfigError, read_config

# Run builds as a local user would: in GitHub Actions the CLI writes its
# summary to the step summary instead of stdout.
for _name in ("GITHUB_ACTIONS", "GITHUB_EVENT_NAME", "GITHUB_STEP_SUMMARY"):
    os.environ.pop(_name, None)



class BookTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory(prefix="tex-site-book-test-")
        self.addCleanup(work.cleanup)
        self.site = Path(work.name)

    def write(self, name, contents):
        file = self.site / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(contents, encoding="utf-8")
        return file

    def configure(self, book, packages=None):
        config = {"site": {"author": "A. Compiler"}, "exclude": ["book-link.org", "reading.org"],
                  "modules": {"chapters": {} if book is None else {"book": book}}}
        if packages is not None:
            config["latex"] = {"texlive": {"packages": packages}}
        return self.write("config.json", json.dumps(config))

    def test_validate_book_options_and_texlive(self):
        for options, key in (
            ({"output": "../book.pdf"}, "output"),
            ({"output": "book.html"}, "output"),
            ({"output": "tex-site/book.pdf"}, "output"),
            ({"frontLinks": ["Overview", "Overview"]}, "frontLinks"),
            ({"frontLinks": [""]}, "frontLinks"),
            ({"linkText": ""}, "linkText"),
            ({"repositoryUrl": "ftp://example.org/book"}, "repositoryUrl"),
        ):
            with self.subTest(options=options), self.assertRaisesRegex(ConfigError, rf"book\.{key}:"):
                read_config(self.configure(options))
        for packages in (None, ["scheme-small"], ["scheme-basic", "pdfpages"],
                         ["latex-bin", "amsfonts", "hyperref", "pdfpages"]):
            with self.subTest(packages=packages):
                read_config(self.configure({}, packages))
        for packages, missing in ((["scheme-basic"], "pdfpages"),
                                  (["latex-bin", "pdfpages"], "amsfonts, hyperref")):
            with self.subTest(packages=packages), self.assertRaisesRegex(ConfigError, missing):
                read_config(self.configure({}, packages))
        read_config(self.configure(None, ["scheme-basic"]))

    def test_front_links_are_exact_unique_and_buildable(self):
        index = self.write("index.org", "[[file:z.html][Front]] · [[file:a.html][Early]]\n"
                                       "* Main\n- [[file:b.html][First]]\n"
                                       "* Side\n- [[file:c.html][S1. Side]]\n")
        documents = {"a.tex", "b.tex", "c.tex", "z.tex"}
        entries = read_collection(self.site, Path(index.name), documents, front_links=["Early", "Front"])
        self.assertEqual([(entry.stem, entry.number, entry.part) for entry in entries],
                         [("z", "", ""), ("a", "", ""), ("b", "1", "Main"), ("c", "S1", "Side")])
        for labels, docs, message in ((["front"], documents, "missing front links"),
                                      (["Front"], documents - {"z.tex"}, "must target a buildable note")):
            with self.assertRaisesRegex(CollectionError, message):
                read_collection(self.site, Path(index.name), docs, front_links=labels)
        index.write_text(index.read_text() + "- [[file:z.html][Duplicate]]\n", encoding="utf-8")
        with self.assertRaisesRegex(CollectionError, "listed twice"):
            read_collection(self.site, Path(index.name), documents, front_links=["Front"])
        index.write_text("[[file:z.html][Front]] [[file:a.html][Front]]\n", encoding="utf-8")
        with self.assertRaisesRegex(CollectionError, "is ambiguous"):
            read_collection(self.site, Path(index.name), documents, front_links=["Front"])

    def command(self, *argv, status=0):
        proc = subprocess.run(argv, cwd=self.site, capture_output=True, text=True)
        self.assertEqual(proc.returncode, status, proc.stdout[-4000:] + proc.stderr[-4000:])
        return proc.stdout

    def test_publish_from_complete_snapshot_and_remove_owned_outputs(self):
        book = {"output": "downloads/collected.pdf", "frontLinks": ["Overview"],
                "linkPrefix": " · ", "linkText": "Read the book"}
        self.configure(book)
        self.write("index.org", '#+INCLUDE: "reading.org"\n')
        self.write("reading.org", "#+TITLE: Indexed collection\n#+OPTIONS: toc:nil num:nil\n\n"
                   "This is the /opening/ with $x^2$.\n\n"
                   '#+INCLUDE: "book-link.org"\n\n'
                   "Last updated {{{updated}}}.\n\n"
                   "[[file:z.html][Overview]]{{{book-link}}}\n\n"
                   "Total: {{{book-pages}}}\n\n"
                   "* Main Part\n\n- [[file:m.html][1. First chapter]]\n\n"
                   "* Side Series\n\n- [[file:a.html][S1. Side chapter]]\n")
        fallback = ("#+MACRO: updated offline date\n"
                    "#+MACRO: book-link offline link\n"
                    "#+MACRO: book-pages offline count\n")
        macros = self.write("book-link.org", fallback)
        for stem, marker in (("z", "Front marker"), ("m", r"First marker\newpage Second marker"),
                             ("a", "Side marker")):
            self.write(f"{stem}.tex", rf"\documentclass{{article}}\begin{{document}}{marker}\end{{document}}" + "\n")
        self.command("git", "init", "-qb", "main")
        self.command("git", "config", "user.name", "tex-site tests")
        self.command("git", "config", "user.email", "test@example.invalid")
        self.command("git", "config", "commit.gpgsign", "false")
        self.command("git", "add", ".")
        self.command(CLI, "chapters", "update")
        table = self.site / "chapters.tex"
        self.assertNotIn(r"\chapters@set{z}", table.read_text())
        self.command("git", "add", "chapters.tex")
        stamp = "2024-06-07T10:00:00+00:00"
        with patch.dict("os.environ", {"GIT_AUTHOR_DATE": stamp, "GIT_COMMITTER_DATE": stamp}):
            self.command("git", "commit", "-qm", "Source fixture")
        self.command(CLI, "build", "--all", "--previous", "", "--strict")

        output = self.site / book["output"]
        info = self.command("pdfinfo", output)
        self.assertRegex(info, r"Pages:\s+6\b")
        self.assertRegex(info, r"Author:\s+A\. Compiler\b")
        pages = self.command("pdftotext", "-layout", output, "-").split("\f")
        for page, marker in zip(pages, ("Indexed collection", "Contents", "Front marker",
                                        "First marker", "Second marker", "Side marker")):
            self.assertIn(marker, page)
        self.assertIn("This is the opening", pages[0])
        for heading in ("Overview", "Main Part", "First chapter", "Side Series", "Side chapter"):
            self.assertIn(heading, pages[1])
        xml = self.command("pdftohtml", "-q", "-xml", "-i", "-stdout", output)
        outline = ElementTree.fromstring(xml).find("outline")
        bookmarks = [(item.text, item.attrib["page"]) for item in outline.iter("item")]
        self.assertEqual(bookmarks, [("Contents", "2"), ("Overview", "3"), ("Main Part", "4"),
                                     ("1. First chapter", "4"), ("Side Series", "6"),
                                     ("S1. Side chapter", "6")])

        html = (self.site / "index.html").read_text()
        self.assertIn('>Overview</a> · <a href="downloads/collected.pdf">Read the book</a> (6 pages)', html)
        self.assertIn("Last updated 7 June 2024.", html)
        self.assertIn("Total: 6", html)
        self.assertEqual(macros.read_text(), fallback)
        self.command(CLI, "deploy", "--local", "--branch", "snapshot")
        self.command("git", "cat-file", "-e", f"snapshot:{book['output']}")
        self.command("git", "checkout", "-q", "main")

        revision = self.command("git", "rev-parse", "HEAD").strip()
        with patch.dict("os.environ", {"GITHUB_SHA": revision}):
            rebuilt = self.command(CLI, "build", "--previous", "snapshot", "--since", "HEAD", "--strict")
        self.assertIn("TeX files to build: (none)", rebuilt)
        self.assertIn("chapters book: 3 sheets, 6 pages", rebuilt)
        cover = self.command("pdftotext", "-f", "1", "-l", "1", output, "-")
        self.assertRegex(cover, rf"commit {revision[:7]}\b")
        (self.site / "z.pdf").unlink()
        failed = self.command(CLI, "build", "--previous", "", "--since", "HEAD", status=1)
        self.assertIn("missing sheet PDF z.pdf", failed)
        self.assertFalse(output.exists())
        self.assertNotIn("downloads/collected.pdf", (self.site / "index.html").read_text())
        self.assertEqual(macros.read_text(), fallback)

        self.configure(None)
        self.command(CLI, "build", "--previous", "snapshot")
        self.assertFalse(output.exists())
        self.assertNotIn("chapterBook", (self.site / "tex-site/build.json").read_text())
        self.configure({**book, "output": "a.pdf"})
        self.command(CLI, "build", "--previous", "", status=2)
        self.assertTrue((self.site / "a.pdf").is_file())


if __name__ == "__main__":
    unittest.main()
