"""Registry and build tests in an independent Git site."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from check_site import ExercisePage

# Run builds as a local user would: in GitHub Actions the CLI writes its
# summary to the step summary instead of stdout.
for _name in ("GITHUB_ACTIONS", "GITHUB_EVENT_NAME", "GITHUB_STEP_SUMMARY"):
    os.environ.pop(_name, None)



ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "bin/tex-site"
FIRST = "20261001T120000--one.tex"
KEY = "20261001T120000"


class StableTags(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "content"
        self.root.mkdir()
        self.call("git", "init", "-q", "..")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "commit.gpgsign", "false")
        self.registry = self.root / "registry.tsv"
        self.config = {"site": {"id": "test"},
                       "modules": {"stable-tags": {"registry": "registry.tsv", "assignParts": ["Part I"]},
                                   "exercises": {"documents": ["*.tex"]}}}
        self.write("config.json", json.dumps(self.config))
        for name in (FIRST, "other.tex"):
            shutil.copyfile(ROOT / "tests/fixtures/basic/exercises.tex", self.root / name)
        self.write("index.org", f"* Part I\n- [[file:{Path(FIRST).stem}.html][One]]\n"
                                "* Part II\n- [[file:other.html][Two]]\n")
        self.registry.write_bytes(b"# Original header\r\n" + f"2222\t{KEY}".encode())
        self.commit("First chapter tag")

    def call(self, *args, status=0):
        proc = subprocess.run(args, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(proc.returncode, status, proc.stdout + proc.stderr)
        return proc.stdout + proc.stderr

    def git(self, *args):
        return self.call("git", *args).strip()

    def commit(self, msg):
        self.git("add", "-u")
        self.git("add", "--", "*.tex", "*.org", "config.json", "registry.tsv")
        self.git("commit", "-qm", msg)
        return self.git("rev-parse", "HEAD")

    def write(self, name, text):
        (self.root / name).write_text(text, encoding="utf-8")

    def test_assignment_and_scope(self):
        before = self.registry.read_bytes()
        self.call(CLI, "tags", "check", "--strict", status=1)
        self.assertEqual(self.registry.read_bytes(), before)
        with (self.root / FIRST).open("a") as source:
            source.write(r"\begin{problem}\label{after-end}")
        file = self.root / FIRST
        file.write_text(file.read_text().replace(r"\begin{document}", r"""
\begin{document}
% \begin{problem}\label{commented}
\begin{verbatim}
\begin{problem}\label{example}
\end{verbatim}
\verb|\section{example}\label{example-two}|
"""))
        self.call(CLI, "tags", "assign")
        expected = before + f"\n2223\t{KEY}\tprob:squares\n2224\t{KEY}\tex:sum\n".encode()
        self.assertEqual(self.registry.read_bytes(), expected)
        self.call(CLI, "tags", "assign")
        self.assertEqual(self.registry.read_bytes(), expected)
        self.call(CLI, "tags", "check", "--strict")

    def test_history_and_source_violations(self):
        self.call(CLI, "tags", "assign")
        self.commit("Allocate two statement tags")
        original = self.registry.read_text()
        variants = [
            (original.split("2224")[0], "deleted"),
            (original.replace("2222\t" + KEY, "2222\tother"), "reassigned"),
            (original.replace("2223", "2224"), "duplicate"),
            (original + f"2225\t{KEY}\tprob:squares\n", "both"),
            (original.replace("prob:squares", "gone"), "missing"),
            (original.replace("prob:squares", "prob:squares\twithdrawn"), "malformed retirement"),
            (original.replace("prob:squares", "prob:squares\tretired -> AAAA"), "unknown replacement"),
            (original.replace("prob:squares", "prob:squares\tretired -> 2223"), "cyclic"),
            (f"2225\tother\n" + original, "reordered or inserted"),
            (original.replace("2224", "0000"), "malformed tag"),
            (original.replace("ex:sum", "ex:sum "), "was edited"),
        ]
        for data, reason in variants:
            with self.subTest(reason=reason):
                self.registry.write_text(data)
                self.assertIn(reason, self.call(CLI, "tags", "check", "--since", "HEAD", status=2))
                self.call(CLI, "tags", "assign", status=2)
                self.assertEqual(self.registry.read_text(), data)
        self.registry.write_text(original.replace("ex:sum", "ex:sum\tretired -> 2223; merged"))
        retired = self.commit("Retire old problem")
        self.call(CLI, "tags", "check", "--since", "HEAD~2")
        self.registry.write_text(original)
        self.assertIn("already retired", self.call(CLI, "build", "--since", retired, status=2))
        self.call(CLI, "tags", "check", "--since", "missing-revision", status=2)

    def test_audited_restoration_is_limited_to_its_commit(self):
        self.call(CLI, "tags", "assign")
        live = self.registry.read_text()
        retired = live.replace("ex:sum", "ex:sum\tretired")
        self.registry.write_text(retired)
        withdrawn = self.commit("Accidentally withdraw the exercise")
        self.registry.write_text(live)
        correction = self.commit("Restore the same exercise")
        self.call(CLI, "tags", "check", "--since", withdrawn, status=2)
        self.config["modules"]["stable-tags"]["restorationCommits"] = [correction]
        self.write("config.json", json.dumps(self.config))
        self.call(CLI, "tags", "check", "--since", withdrawn)
        self.registry.write_text(retired)
        self.commit("Retire the exercise again")
        self.registry.write_text(live)
        self.assertIn("already retired", self.call(CLI, "tags", "check", "--since", withdrawn, status=2))

        self.commit("Accidentally restore the same tag a second time")
        self.assertIn("already retired", self.call(CLI, "tags", "check", "--since", withdrawn, status=2))

    def test_incremental_publication(self):
        self.call(CLI, "tags", "assign")
        original = self.registry.read_text()
        # A registered item outside the allocation scope must still render.
        self.registry.write_text(original + "2225\tother\tprob:squares\n")
        previous = self.commit("Allocate permanent citations")
        self.call(CLI, "build", "--all", "--strict", "--previous", "")
        self.assertEqual(ExercisePage(self.root / "other.html").progress["prob:squares"],
                         ["2225", "other.tex#prob:squares"])
        self.assertIn("tag/2225.html", (self.root / "tags.html").read_text())
        other = (self.root / "other.html").read_bytes()
        self.registry.write_text(self.registry.read_text().replace(
            "ex:sum\n", "ex:sum\tretired -> 2226; replaced & corrected\n")
            + f"2226\t{KEY}\tex:sum\n")
        self.commit("Retire and replace the item at the same label")
        log = self.call(CLI, "build", "--strict", "--since", "auto", "--previous", "")
        self.assertIn(f"TeX files to build: {FIRST}\n", log)
        self.assertEqual(other, (self.root / "other.html").read_bytes())
        page = ExercisePage(self.root / Path(FIRST).with_suffix(".html"))
        self.assertEqual(page.progress, {"prob:squares": ["2223", FIRST + "#prob:squares"],
                                         "ex:sum": ["2226"]})
        self.assertIn('href="2226.html"', (self.root / "tag/2224.html").read_text())
        self.assertIn("replaced &amp; corrected", (self.root / "tag/2224.html").read_text())
        self.assertIn(f'url=../{Path(FIRST).stem}.html#ex:sum', (self.root / "tag/2226.html").read_text())
        self.assertIn("TeX files to build: (none)", self.call(CLI, "build", "--since", "auto"))
        # A fresh build must also check the source recorded on the deploy branch.
        source_branch = self.git("branch", "--show-current")
        self.git("switch", "-qc", "snapshot")
        self.git("add", "-f", "tex-site/build.json")
        self.git("commit", "-qm", "Previous deploy metadata")
        self.git("switch", "-q", source_branch)
        # Restore the in-place build metadata to check this path as well.
        self.write("tex-site/build.json", self.git("show", "snapshot:content/tex-site/build.json"))
        # History from the last built source still applies when HEAD itself passes.
        self.registry.write_text(self.registry.read_text().replace("2225\tother\tprob:squares\n", ""))
        self.commit("Accidentally delete a tag")
        self.assertIn("was deleted", self.call(CLI, "build", "--since", "HEAD", status=2))
        self.assertIn("was deleted", self.call(CLI, "tags", "check", "--since", previous, status=2))
        (self.root / "tex-site/build.json").unlink()
        self.assertIn("was deleted", self.call(CLI, "build", "--fresh", "--previous", "snapshot", status=2))

    def test_preview_undoes_uncommitted_allocation(self):
        self.call(CLI, "tags", "assign")
        self.commit("First published tags")
        self.call(CLI, "preview")
        self.assertFalse((self.root / "_site/tag/2225.html").exists())
        published = self.registry.read_bytes()
        with self.registry.open("ab") as registry:
            registry.write(b"2225\tother\tprob:squares\n")
        self.assertIn("TeX files to build: other.tex\n", self.call(CLI, "preview"))
        self.assertTrue((self.root / "_site/tag/2225.html").is_file())
        self.registry.write_bytes(published)
        self.assertIn("TeX files to build: other.tex\n", self.call(CLI, "preview"))
        self.assertFalse((self.root / "_site/tag/2225.html").exists())
        self.assertEqual(ExercisePage(self.root / "_site/other.html").progress["prob:squares"],
                         ["other.tex#prob:squares"])

    def test_render_protects_sources(self):
        self.write("tags.html", "original")
        self.git("add", "tags.html")
        self.assertIn("cannot overwrite", self.call(CLI, "tags", "render", status=2))
        self.assertEqual((self.root / "tags.html").read_text(), "original")


if __name__ == "__main__":
    unittest.main()
