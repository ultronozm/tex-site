#!/usr/bin/env python3
"""Exercise the search parser, index publication, and incremental backlinks."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "bin"))

from tex_site_config import ConfigError, read_config
from tex_site_search import REGIONS, STYLESHEET, publish_search

# Run builds as a local user would: in GitHub Actions the CLI writes its
# summary to the step summary instead of stdout.
for _name in ("GITHUB_ACTIONS", "GITHUB_EVENT_NAME", "GITHUB_STEP_SUMMARY"):
    os.environ.pop(_name, None)



def html(root, name, body, head=""):
    page = root / name
    page.write_text(f"<html><head>{head}</head><body>{body}</body></html>", encoding="utf-8")
    return page


def block(kind, anchor, heading, body):
    return f'<div id="{anchor}" class="box" data-tex-kind="{kind}"><p><strong>{heading}</strong>. {body}</p></div>'


class SearchTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="tex-site-search-test-")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)

    def test_index_and_backlinks_are_independent(self):
        definition = block("definition", "d", "Definition 1", "Roots &amp; powers.")
        lemma = block("lemma", "first α", "Lemma A.1", "With a nested <div>example</div>.")
        target = html(
            self.root, "α notes.html",
            f'<h1 class="title">Algebra <a class="stable-tag" href="#first%20%CE%B1">Tag X</a></h1>'
            f'<h2 id="s">Roots</h2>{definition}{lemma}',
            r'<script>window.MathJax = {tex: {macros: {"RR":"\\mathbb{R}"}}};</script>',
        )
        links = ('<a href="./%CE%B1%20notes.html#first%20%CE%B1">Ref</a> '
                 '<a href="%CE%B1%20notes.html#first%20α">Again</a>')
        proof = block("criterion", "l", "Criterion 2", links)
        html(self.root, "uses.html", proof, "<title>Applications &amp; Uses</title>")
        html(self.root, "excluded.html", links)
        html(self.root, "old.html", links)
        docs = {"α notes.tex", "uses.tex", "excluded.tex", "notes.org"}
        options = {
            "documents": ["α notes.tex", "uses.tex"], "backlinks": True,
            "searchKinds": ["definition"], "backlinkKinds": ["lemma"],
        }
        state = publish_search(self.root, docs, options, lambda _: False, {})
        built = target.read_bytes()
        self.assertIn(STYLESHEET.encode(), built)
        regions = REGIONS.findall(built.decode())
        self.assertEqual(len(regions), 1)
        self.assertIn('Applications &amp; Uses: <a href="uses.html#l">Criterion 2</a>', regions[0])
        self.assertNotIn("excluded.html", regions[0])
        data = json.loads((self.root / "search.json").read_bytes())
        self.assertEqual(data, {"rows": [
            ["Applications & Uses", "uses.html", "Applications & Uses", ""],
            ["Algebra", "%CE%B1%20notes.html", "Algebra", ""],
            ["Algebra", "%CE%B1%20notes.html#s", "Roots", ""],
            ["Algebra", "%CE%B1%20notes.html#d", "Definition 1", "Roots & powers."],
        ], "macros": {"%CE%B1%20notes.html": {"RR": r"\mathbb{R}"}}})
        self.assertEqual(publish_search(self.root, docs, options, lambda _: False, state), state)
        self.assertEqual(target.read_bytes(), built)

        options.update(output="new.json", backlinks=False)
        state = publish_search(self.root, docs, options, lambda _: False, state)
        self.assertFalse((self.root / "search.json").exists())
        self.assertEqual(json.loads((self.root / "new.json").read_bytes()), data)
        self.assertNotIn(b"used-in", target.read_bytes())
        self.assertNotIn(STYLESHEET.encode(), target.read_bytes())
        self.assertEqual(publish_search(self.root, docs, None, lambda _: False, state), {})
        self.assertFalse((self.root / "new.json").exists())

    def test_area_chapters_sort_numerically_and_keep_statement_labels(self):
        labels = ["TEN 10", "TEN 2", "CMP 1", "TEN S1"]
        for i, label in enumerate(labels):
            html(self.root, f"s{i}.html", block("problem", "p", f"Problem {label}.2.1", "Text"),
                 f'<meta name="area" content="{label}">')
        publish_search(self.root, {f"s{i}.tex" for i in range(len(labels))},
                       {"chapterMeta": "area"}, lambda _: False, {})
        rows = json.loads((self.root / "search.json").read_bytes())["rows"]
        self.assertEqual([(chapter, label) for chapter, url, label, _ in rows if "#" in url],
                         [(n, f"Problem {n}.2.1") for n in ("CMP 1", "TEN 2", "TEN 10", "TEN S1")])

    def test_options_and_output_protection(self):
        config = self.root / "config.json"
        for output in ("../escape.json", "sub/file.json", "https://example.net/data.json",
                       "listing.json", "config.json"):
            with self.subTest(output=output):
                config.write_text(json.dumps({"modules": {"search": {"output": output}}}))
                with self.assertRaisesRegex(ConfigError, r"modules.search.output"):
                    read_config(config)
        (self.root / "search.json").write_text("source data")
        with self.assertRaisesRegex(OSError, "would overwrite"):
            publish_search(self.root, [], {}, lambda path: path.name == "search.json", {})
        self.assertEqual((self.root / "search.json").read_text(), "source data")

    def run_command(self, *args):
        result = subprocess.run(args, cwd=self.root, text=True, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, timeout=120)
        self.assertEqual(result.returncode, 0, result.stdout)
        return result.stdout

    def test_full_build_deploy_and_incremental_backlinks(self):
        git = lambda *args: self.run_command("git", *args)
        cli = lambda *args: self.run_command(sys.executable, REPO / "bin/tex-site", *args)
        git("init", "-q", "-b", "main")
        git("config", "user.name", "tex-site tests")
        git("config", "user.email", "test@example.invalid")
        git("config", "commit.gpgsign", "false")

        config = {"modules": {"search": {"output": "notes-search.json", "backlinks": True}}}
        (self.root / "config.json").write_text(json.dumps(config), encoding="utf-8")
        (self.root / "target.tex").write_text(r"""\documentclass{article}
\usepackage{hyperref}
\newtheorem{lemma}{Lemma}
\title{Target Sheet}
\begin{document}
\maketitle
\section{Statements}\label{sec:statements}
\begin{lemma}\label{lem:first} First body. \end{lemma}
\begin{lemma}\label{lem:second} Second body. \end{lemma}
\end{document}
""", encoding="utf-8")
        reader = self.root / "reader.tex"
        original = r"""\documentclass{article}
\usepackage{hyperref}
\usepackage{xr-hyper}
\externaldocument[T-]{target}
\newtheorem{lemma}{Lemma}
\title{Reader Sheet}
\begin{document}
\maketitle
\begin{lemma}\label{lem:reader} See \ref{T-lem:first} and \ref{T-lem:first}. \end{lemma}
\end{document}
"""
        reader.write_text(original, encoding="utf-8")
        git("add", "config.json", "reader.tex", "target.tex")
        git("commit", "-qm", "Initial notes")

        cli("preview")
        preview_index = self.root / "_site" / "notes-search.json"
        preview_data = preview_index.read_bytes()
        self.assertIn("TeX files to build: (none)", cli("preview"))
        self.assertEqual(preview_index.read_bytes(), preview_data)

        cli("build", "--all", "--previous", "", "--strict")
        index = (self.root / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="tex-site/search/search.js" defer', index)
        self.assertIn('href="tex-site/search/search.css"', index)
        target = self.root / "target.html"
        first = target.read_text(encoding="utf-8")
        self.assertNotIn("search.js", first)
        self.assertEqual(len(REGIONS.findall(first)), 1)
        self.assertEqual(first.count('href="reader.html#lem:reader"'), 1)
        self.assertLess(first.index("First body."), first.index("<!-- used-in:start -->"))
        self.assertLess(first.index("<!-- used-in:end -->"), first.index("Second body."))
        cli("deploy", "--local")
        self.assertIn("notes-search.json", git("ls-tree", "--name-only", "deploy").splitlines())
        git("checkout", "-q", "main")

        reader.write_text(original.replace("T-lem:first", "T-lem:second"), encoding="utf-8")
        git("add", "reader.tex")
        git("commit", "-qm", "Cite the second lemma")
        log = cli("build", "--previous", "deploy", "--since", "auto", "--strict")
        self.assertIn("TeX files to build: reader.tex\n", log)
        updated = target.read_text(encoding="utf-8")
        self.assertEqual(len(REGIONS.findall(updated)), 1)
        self.assertLess(updated.index("Second body."), updated.index("<!-- used-in:start -->"))
        self.assertEqual(updated.count('href="reader.html#lem:reader"'), 1)
        data = json.loads((self.root / "notes-search.json").read_bytes())
        self.assertIn(["Target Sheet", "target.html#sec:statements", "§1. Statements", ""], data["rows"])
        self.assertNotIn("Used in", json.dumps(data))
        self.assertIn("TeX files to build: (none)", cli("build", "--previous", "", "--since", "HEAD"))
        self.assertEqual(target.read_text(encoding="utf-8"), updated)

        git("rm", "reader.tex")
        git("commit", "-qm", "Remove the citing note")
        log = cli("build", "--previous", "deploy", "--since", "auto", "--strict")
        self.assertIn("TeX files to build: (none)", log)
        self.assertNotIn("used-in", target.read_text(encoding="utf-8"))
        self.assertFalse((self.root / "reader.html").exists())
        self.assertNotIn("reader.html", (self.root / "notes-search.json").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
