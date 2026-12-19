#!/usr/bin/env python3
"""Exercise build planning and snapshot management without TeX."""

import argparse
from contextlib import redirect_stderr, redirect_stdout
from html import unescape
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "bin"))
spec = spec_from_loader("tex_site_cli", SourceFileLoader("tex_site_cli", str(ROOT / "bin/tex-site")))
cli = module_from_spec(spec)
spec.loader.exec_module(cli)

import tex_site_config as config_reader
from tex_site_collection import CollectionError, read_collection
from tex_site_exercises import AliasError, read_aliases, update_flowcharts, validate_alias_tags, validate_aliases
from tex_site_tags import parse_registry


def write(name, contents=""):
    path = Path(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(contents, encoding="utf-8")


class RepositoryTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="tex-site-test-")
        self.addCleanup(directory.cleanup)
        working = cli.in_directory(directory.name)
        working.__enter__()
        self.addCleanup(working.__exit__, None, None, None)
        cli.git("init", "-q", "-b", "main")
        cli.git("config", "user.name", "tex-site tests")
        cli.git("config", "user.email", "test@example.invalid")
        cli.git("config", "commit.gpgsign", "false")

    def commit(self, message):
        cli.git("add", "-A")
        cli.git("commit", "-qm", message)
        return cli.git_commit("HEAD")

    def test_carry_from_git_and_preview_preserves_source_paths(self):
        write("content/fig/f.pdf", "old figure")
        write("content/sub/page.html", "old page")
        self.commit("Old sources")
        cli.git("checkout", "-qb", "deploy")
        write("content/note.pdf", "generated")
        write("content/staged.html", "old staged path")
        write("content/occupied.html/inner.pdf", "old descendant")
        write("content/former.pdf", "old ancestor")
        previous = self.commit("Old snapshot")
        cli.git("checkout", "-q", "main")
        write("content/fig/f.pdf", "new figure")
        write("content/sub/page.html", "new page")
        write("content/occupied.html", "new file")
        write("content/former.pdf/child", "new child")
        self.commit("Update source")
        write("content/staged.html", "staged input")
        cli.git("add", "content/staged.html")
        with cli.in_directory("content"):
            for directory in (None, Path("preview")):
                if directory:
                    for name in ("fig/f.pdf", "sub/page.html", "note.pdf", "staged.html"):
                        write(directory / name, "preview artifact")
                    Path("note.pdf").unlink()
                with self.subTest(previous=directory):
                    cli.carry_forward(previous, directory, cli.source_path_guard())
                    self.assertEqual(Path("fig/f.pdf").read_text(), "new figure")
                    self.assertEqual(Path("sub/page.html").read_text(), "new page")
                    self.assertEqual(Path("staged.html").read_text(), "staged input")
                    self.assertEqual(Path("occupied.html").read_text(), "new file")
                    self.assertEqual(Path("former.pdf/child").read_text(), "new child")
                    self.assertEqual(Path("note.pdf").read_text(),
                                     "preview artifact" if directory else "generated")

    def test_prune_only_orphan_note_artifacts(self):
        write("renamed.tex")
        write("old.html", "tracked replacement")
        self.commit("Current sources")
        deleted = ("old.aux", "old.pdf", "excluded.pdf", "excluded.html", "excluded.aux",
                   "old-name.html")
        kept = ("old.html", "old.log", "old-reader/notes.js", "sub/old.pdf",
                "unknown.pdf", "renamed.pdf", "nested.html")
        for name in deleted + kept:
            if not Path(name).exists():
                write(name)
        (Path("old-name.pdf")).mkdir()
        write("old-name.pdf/file")
        cli.prune_orphans({"documents": ["old.tex", "excluded.tex", "old-name.org",
                                         "renamed.tex", "sub/old.tex", "../nested.tex"]},
                          {"renamed.tex"}, cli.source_path_guard())
        self.assertTrue(all(not Path(name).exists() for name in deleted))
        self.assertTrue(all(Path(name).is_file() for name in kept))
        self.assertTrue(Path("old-name.pdf/file").is_file())
        self.assertEqual(Path("old.html").read_text(), "tracked replacement")

    def test_carry_protects_filesystem_aliases(self):
        write("café.html", "tracked")
        self.commit("Source")
        cli.git("config", "core.ignorecase", "true")
        cli.git("config", "core.precomposeunicode", "true")
        alias = "CAFE\u0301.html"
        write(f"previous/{alias}", "old alias")
        cli.carry_forward(None, Path("previous"), cli.source_path_guard())
        self.assertEqual(Path("café.html").read_text(), "tracked")
        self.assertNotIn(alias, os.listdir())

    def test_fresh_skips_snapshot_and_selects_every_note(self):
        write("note.tex")
        self.commit("Source")
        cli.git("checkout", "-qb", "deploy")
        write("artifact.pdf", "previous snapshot")
        self.commit("Snapshot")
        cli.git("checkout", "-q", "main")
        args = argparse.Namespace(previous="deploy", since="HEAD", all=False,
                                  fresh=True, force=[], strict=False)
        with patch.object(cli, "build_tex") as compile_notes, patch.object(cli, "build_org"), \
                patch.object(cli, "make_index", return_value=True), \
                patch.object(cli, "check_links", return_value=True):
            self.assertEqual(cli.build(args), 0)
        self.assertEqual(compile_notes.call_args.args[0], ["note.tex"])
        self.assertFalse(Path("artifact.pdf").exists())
        self.assertEqual(cli.read_metadata()["documents"], ["note.tex"])

    def test_plan_exact_dependencies_and_ignore(self):
        for name in ("fig/f.pdf", "refs.bib", "README.md", "other.txt"):
            write(name, "old")
        write("illustrated.tex")
        write("citing.tex")
        write("also-citing.tex")
        write("unrecorded.tex")
        base = self.commit("Base")
        documents = {"illustrated.tex", "citing.tex", "also-citing.tex", "unrecorded.tex"}
        identity = {"engineVersion": "1.0.0", "engineSha256": "current"}
        previous = {**identity, "inputs": {
            "illustrated.tex": ["fig/f.pdf"], "citing.tex": ["refs.bib"],
            "also-citing.tex": ["refs.bib"],
        }}
        args = argparse.Namespace(all=False, force=[], since=base)
        for name, expected in (
            ("fig/f.pdf", {"illustrated.tex"}),
            ("refs.bib", {"citing.tex", "also-citing.tex"}),
            ("README.md", set()),
            ("other.txt", {"unrecorded.tex"}),
        ):
            with self.subTest(changed=name):
                cli.git("reset", "--hard", base)
                write(name, "new")
                self.commit(f"Change {name}")
                self.assertEqual(cli.plan(args, {}, identity, previous, documents, [], None), expected)
        config = {"build": {"ignore": ["*.txt"]}}
        self.assertEqual(cli.plan(args, config, identity, previous, documents, [], None), set())
        config["build"]["rebuildAllOn"] = ["other.txt"]
        self.assertEqual(cli.plan(args, config, identity, previous, documents, [], None), documents)
        previous["inputs"]["unrecorded.tex"] = []
        self.assertEqual(cli.plan(args, {}, identity, previous, documents, [], None), set())
        changed_identity = {**identity, "engineSha256": "updated"}
        self.assertEqual(cli.plan(args, {}, changed_identity, previous, documents, [], None), documents)

    def test_plan_stem_fallback_and_xr_with_a_record(self):
        write("fallback.tex", r"\input{other}")
        write("exact.tex", r"\input{other}")
        write("importer.tex", "\\externaldocument[prefix-]{other}\n")
        write("other.tex")
        base = self.commit("Base")
        write("other.tex", "new")
        self.commit("Change other note")
        documents = {"fallback.tex", "exact.tex", "importer.tex", "other.tex"}
        previous = {"inputs": {"exact.tex": [], "importer.tex": []}}
        args = argparse.Namespace(all=False, force=[], since=base)
        # The build follows the importer through the aux file of the other note.
        self.assertEqual(cli.plan(args, {}, {}, previous, documents, [], None),
                         {"fallback.tex", "other.tex"})
        Path("other.tex").unlink()
        self.commit("Remove other note")
        self.assertEqual(cli.plan(args, {}, {}, previous, documents - {"other.tex"}, [], None),
                         {"fallback.tex", "importer.tex"})

    def test_latexmk_input_rows_exclude_generated_and_outside_files(self):
        files = ("note.tex", "fig/a figure.pdf", "refs.bib", "note.out", "note.bbl",
                 "other.tex", "other.aux", "not-read.sty", "generated.sty", "input.tex")
        for name in files:
            write(name)
        write("note.tex", "\\externaldocument{other}\n\\input{input}\n")
        database = [
            "# Fdb version 4",
            '["bibtex note"] 1.0 "note.aux" "note.bbl" "note" 2.0 0',
            '  "./refs.bib" 0.1 22 abc ""',
            '  (generated)',
            '  "note.bbl"',
            '["pdflatex"] 1.0 "note.tex" "note.pdf" "note" 2.0 0',
        ]
        for filename in ("note.tex", "fig/a figure.pdf", "note.out", "note.bbl", "other.tex", "input.tex",
                         "other.aux", "generated.sty", "/texmf/global.sty", "../outside.sty"):
            database.append(f'  "{filename}" 1.0 12 abc ""')
        database.append('  "not-read.sty" 0 -1 0 ""')
        write("note.fdb_latexmk", "\n".join(database))
        self.assertEqual(cli.latexmk_inputs("note.tex", set(files) - {"generated.sty"}),
                         ["fig/a figure.pdf", "input.tex", "note.tex", "refs.bib"])

    def test_final_failure_removes_aux_and_restores_outputs(self):
        write("note.tex")
        write("previous/note.pdf", "old PDF")
        write("previous/note.html", "old HTML")
        write("previous/note.aux", "old aux")
        attempts = []

        def fail(name, _env, *_args, **_options):
            attempts.append(name)
            for suffix in ("pdf", "html", "aux"):
                write(f"note.{suffix}", "failed output")
            return False

        def restore(name):
            cli.restore_previous(name, None, Path("previous"), cli.source_path_guard())

        failures = {}
        with patch.object(cli, "compile_tex", side_effect=fail):
            cli.build_tex(["note.tex"], {}, {}, restore, failures, {}, {"note.tex"})
        self.assertEqual(attempts, ["note.tex", "note.tex"])
        self.assertIn("note.tex", failures)
        self.assertFalse(Path("note.aux").exists())
        self.assertEqual(Path("note.pdf").read_text(), "old PDF")
        self.assertEqual(Path("note.html").read_text(), "old HTML")

    def test_xr_passes_stop_at_convergence_or_the_cap(self):
        documents = [f"{stem}.tex" for stem in "abcde"]
        for name, target in zip(documents, "bcde"):
            write(name, f"\\externaldocument{{{target}}}\n")
        write("e.tex")
        for changing, expected in ((True, "abcdeabcdabcab"), (False, "abcdeabcd")):
            attempts = []

            def compile_note(name, _env, *_args, **_options):
                attempts.append(name[0])
                write(Path(name).with_suffix(".aux"), str(len(attempts)) if changing else "stable")
                return True

            with patch.object(cli, "compile_tex", side_effect=compile_note), \
                    patch.object(cli, "convert_tex", return_value=True), \
                    patch.object(cli, "latexmk_inputs", return_value=[]):
                cli.build_tex(documents, {}, {}, None, {}, {}, set(documents))
            self.assertEqual("".join(attempts), expected)

    def test_parallel_jobs_wait_for_related_notes_and_print_in_order(self):
        import threading
        import time
        from tex_site_jobs import run_ordered
        names = [f"n{index}" for index in range(8)]
        related = {"n1": {"n0"}, "n3": {"n1", "n6"}, "n5": {"n4"}}
        events = []
        lock = threading.Lock()

        def job(name):
            with lock:
                events.append(("start", name))
            time.sleep(0.02 if name in {"n0", "n2"} else 0.005)
            with lock:
                events.append(("end", name))
            return name.upper(), f"log {name}\n".encode()

        logs = {}
        for jobs in (1, 4):
            output = io.StringIO()
            events.clear()
            self.assertEqual(run_ordered(names, related, job, jobs, output=output),
                             [name.upper() for name in names])
            logs[jobs] = output.getvalue()
            for later, earlier in (("n1", "n0"), ("n3", "n1"), ("n6", "n3"), ("n5", "n4")):
                self.assertLess(events.index(("end", earlier)), events.index(("start", later)))
        self.assertEqual(logs[4], logs[1])
        self.assertEqual(logs[1], "".join(f"log {name}\n" for name in names))

    def test_mentioned_notes_match_whole_stems(self):
        from tex_site_jobs import mentioned_notes
        sources = {"a.tex": "\\externaldocument[x-]{b}\n\\includegraphics{c.pdf}",
                   "b.tex": "see bc and a-b", "c.tex": "", "bc.tex": "b"}
        self.assertEqual(mentioned_notes(sources),
                         {"a.tex": {"b.tex", "c.tex"}, "b.tex": {"bc.tex"}, "c.tex": set(),
                          "bc.tex": {"b.tex"}})

    def test_parallel_build_matches_sequential_build(self):
        documents = [f"{stem}.tex" for stem in "abcdef"]
        write("a.tex", "\\externaldocument{c}\n")
        write("b.tex", "\\externaldocument{a}\n")
        write("c.tex", "\\externaldocument{b}\n")
        write("d.tex", "\\externaldocument{f}\n")
        write("e.tex")
        write("f.tex", "\\externaldocument{e}\n")
        results = {}
        for jobs in (1, 3):
            for name in documents:
                Path(name).with_suffix(".aux").unlink(missing_ok=True)
            attempts = []

            def compile_note(name, _env, log=None, reuse=False):
                # Each aux file records the aux files its note read.
                source = Path(name).read_text()
                read = [f"{stem}:{cli.aux_contents(stem + '.tex')!r}"
                        for stem in cli.EXTERNAL_DOCUMENT.findall(source)]
                attempts.append(name)
                write(Path(name).with_suffix(".aux"), f"{name} {len(read)} {read}"[:60])
                log.print(f"compiled {name} after {read}")
                return True

            output = io.BytesIO()
            stdout = io.TextIOWrapper(output, encoding="utf-8")
            with patch.object(cli, "compile_tex", side_effect=compile_note), \
                    patch.object(cli, "convert_tex", return_value=True), \
                    patch.object(cli, "latexmk_inputs", return_value=[]), \
                    patch.object(sys, "stdout", stdout):
                built = cli.build_tex(documents, {}, {}, None, {}, {}, set(documents), jobs=jobs)
            stdout.flush()
            stdout.detach()
            auxes = {name: cli.aux_contents(name) for name in documents}
            results[jobs] = (sorted(attempts), built, auxes, output.getvalue().decode())
        self.assertEqual(results[3], results[1])

    def test_build_follows_changed_aux_files_to_unselected_importers(self):
        write("target.tex")
        write("importer.tex", "\\externaldocument{target}\n")
        write("other.tex", "\\externaldocument{unchanged}\n")
        write("unchanged.tex")
        for name in ("target", "unchanged"):
            write(f"{name}.aux", "old")
        for contents, expected in (("old", ["target.tex"]), ("new", ["target.tex", "importer.tex"])):
            write("target.aux", "old")
            attempts = []

            def compile_note(name, _env, *_args, **_options):
                attempts.append(name)
                write(Path(name).with_suffix(".aux"), contents)
                return True

            with patch.object(cli, "compile_tex", side_effect=compile_note), \
                    patch.object(cli, "convert_tex", return_value=True), \
                    patch.object(cli, "latexmk_inputs", return_value=[]), \
                    redirect_stdout(io.StringIO()):
                built = cli.build_tex(["target.tex"], {}, {}, None, {}, {}, set(),
                                      documents={"target.tex", "importer.tex", "other.tex",
                                                 "unchanged.tex"})
            self.assertEqual(attempts, expected)
            self.assertEqual(built, sorted(expected))

    def test_plan_selects_notes_that_read_changed_chapter_rows(self):
        write("config.json", '{"modules":{"chapters":{}}}')
        write("index.org", "".join(f"- [[file:2026010{n}T000000--n{n}.html]]\n" for n in range(1, 5)))
        notes = {n: f"2026010{n}T000000--n{n}.tex" for n in range(1, 6)}
        write(notes[1], "\\input{chapters}\\chapnumber{\\jobname}\n")
        write(notes[2], f"\\input{{chapters}}\\chapnumber{{20260102T000000}}\n"
              f"\\externaldocument{{{Path(notes[1]).stem}}}\n")
        write(notes[3], "\\input{chapters}\\chapnumber{20260103T000000}\n"
              "\\newcommand{\\pending}{\\chapnumber{20260101T000000}}\n")
        write(notes[4], "\\input{chapters}\\chapnumber{20260104T000000}\n")
        write(notes[5], "\\chapnumber{20260101T000000}\n")
        documents = set(notes.values())
        config, _ = cli.read_config()
        cli.write_changes(Path.cwd(), cli.chapter_changes(Path.cwd(), config["modules"]["chapters"],
                                                          documents))
        base = self.commit("Base")
        inputs = {name: ["chapters.tex", name] for name in documents if name != notes[5]}
        inputs[notes[5]] = [notes[5]]
        previous = {"inputs": inputs}
        args = argparse.Namespace(all=False, force=[], since=base)

        def plan():
            return cli.plan(args, config, {}, previous, documents, [], None,
                            lambda path: cli.previous_source(path, base, None))

        # Swap the first two notes: their own rows change, and so does the
        # row that the third note names.  The second note follows the first
        # through its aux file.  The fifth does not read the table.
        write("index.org", "".join(f"- [[file:2026010{n}T000000--n{n}.html]]\n" for n in (2, 1, 3, 4)))
        cli.write_changes(Path.cwd(), cli.chapter_changes(Path.cwd(), config["modules"]["chapters"],
                                                          documents))
        self.commit("Swap")
        self.assertEqual(plan(), {notes[1], notes[2], notes[3]})
        table = Path("chapters.tex").read_text()
        write("chapters.tex", table.replace("Do not edit.", "Do not edit!"))
        self.commit("Edit the table header")
        self.assertEqual(plan(), {notes[1], notes[2], notes[3], notes[4]})

    def test_preview_publishes_status_one_and_keeps_old_site_on_stop(self):
        write("README.md", "tracked")
        self.commit("Source")
        write("_site/index.html", "old")
        args = argparse.Namespace(all=False, port=None)

        def build_preview(_args, _previous, _changes):
            write("index.html", "completed with failures")
            return 1

        with patch.object(cli, "build", side_effect=build_preview):
            self.assertEqual(cli.preview(args), 1)
        self.assertEqual(Path("_site/index.html").read_text(), "completed with failures")

        def stop_preview(_args, _previous, _changes):
            write("index.html", "stopped")
            return 2

        with patch.object(cli, "build", side_effect=stop_preview):
            self.assertEqual(cli.preview(args), 2)
        self.assertEqual(Path("_site/index.html").read_text(), "completed with failures")

    def test_collection_follows_includes_and_numbers_the_first_links(self):
        write("index.org", "- [[file:first.html][8. First]]\n"
              "* Main\n"
              '#+include: "parts/a.org" :lines "2-4"\n'
              "- [[file:last.html]]\n")
        write("parts/a.org", "  + Prefix [[file:aside.html][A1. An aside]]\n"
              "** Subheading\n"
              "  4) [[file:second.html][Second [draft] note]] [[file:first.html]]\n"
              "  5. [[https://example.invalid][Other]] [[file:ignored.html]]\n"
              "  6. [[file:missing.html]] [[file:ignored.html]]\n"
              "  7. <https://example.invalid> [[file:ignored.html]]\n"
              "  8. https://example.invalid [[file:ignored.html]]\n"
              "     [[file:ignored.html]]\n"
              '#+INCLUDE: "more.org"\n')
        write("parts/more.org", "* Continued\n"
              "  - [[file:third.html][9. Third]]\n")
        documents = {"first.tex", "aside.tex", "second.tex", "third.tex", "last.tex",
                     "ignored.tex", "missing.org"}
        entries = read_collection(Path.cwd(), Path("index.org"), documents)
        self.assertEqual(
            [(e.stem, e.number, e.label, e.title, e.part, str(e.file), e.line) for e in entries],
            [
                ("first", "1", "1. First", "First", "", "index.org", 1),
                ("aside", "A1", "A1. An aside", "An aside", "Main", "parts/a.org", 1),
                ("second", "2", "2. Second [draft] note", "Second [draft] note",
                 "Main", "parts/a.org", 3),
                ("third", "3", "3. Third", "Third", "Continued", "parts/more.org", 2),
                ("last", "4", "4. last", "last", "Continued", "index.org", 4),
            ],
        )

    def test_area_chapters_follow_parts_across_includes_and_keep_named_labels(self):
        prefix = ":PROPERTIES:\n:CUSTOM_ID: part\n:LABEL_PREFIX: TEN\n:END:\n"
        write("index.org", "- [[file:a.html][9. Start]]\n* First\n" + prefix +
              '#+INCLUDE: "more.org"\n* Again\n' + prefix +
              "- [[file:f.html][CMP 12. Moved]]\n* Other\n- [[file:g.html][W1. Warm-up]]\n"
              "- [[file:h.html]]\n")
        write("more.org", "- [[file:b.html][8. Text]]\n** Subheading\n"
              "- [[file:c.html][S1. Side]]\n- [[file:d.html]]\n* Second\n" +
              prefix.replace("TEN", "CMP") + "- [[file:e.html][Text]]\n")
        docs = {f"{stem}.tex" for stem in "abcdefgh"}
        changes = cli.chapter_changes(Path.cwd(), {}, docs)
        table = changes[Path("chapters.tex")]
        self.assertIn(r"\chapters@set{f}{TEN 3}% f", table)
        # Sheets print their own area's numbers without the code.  Pandoc,
        # which reads the table too, skips the argument of \@firstofone.
        self.assertIn("\n\\@firstofone{%\n", table)
        self.assertIn(r"\expandafter\chapters@@parse\chapters@@value\@nil}}", table)
        self.assertNotIn(r"\edef\thechap", table.split(r"\providecommand\chapnumber")[1])
        for path, contents in changes.items():
            write(path, contents)
        self.assertEqual(cli.chapter_changes(Path.cwd(), {}, docs), {})
        entries = read_collection(Path.cwd(), Path("index.org"), docs)
        self.assertEqual([entry.label for entry in entries],
                         ["1. Start", "TEN 1. Text", "TEN S1. Side", "TEN 2. d",
                          "CMP 1. Text", "TEN 3. Moved", "W1. Warm-up", "2. h"])
        write("more.org", "* Bad\n" + prefix.replace("TEN", r"\oops"))
        with self.assertRaisesRegex(CollectionError, "more.org:4: .*LABEL_PREFIX"):
            cli.chapter_changes(Path.cwd(), {}, docs)

    def test_area_numbers_in_aux_files_print_as_in_their_sheet(self):
        from tex_site_chapters import area_number, aux_area
        from tex_site_tags import aux_numbers
        write("note.aux", "\\relax\n\\providecommand\\chapters@@inarea[1]{}\\chapters@@inarea{ERH}\n"
              "\\newlabel{chap}{{\\csname chapters@@number\\endcsname {ERH} {7}}{1}{}{chap.1}{}}\n"
              "\\newlabel{pr}{{\\csname chapters@@number\\endcsname {ERH} {7}.2.1}{1}{}{problem.2.1}{}}\n"
              "\\newlabel{eq}{{(\\chapters@@number {ERH}{S1}.1)}{1}{}{equation.1}{}}\n"
              "\\newlabel{plain}{{3.1}{1}}\n")
        self.assertEqual(aux_numbers(Path("note.aux")),
                         {"chap": "ERH 7", "pr": "7.2.1", "eq": "(S1.1)", "plain": "3.1"})
        self.assertEqual(aux_area(Path("note.aux").read_text()), "ERH")
        self.assertEqual(area_number(r"\csname chapters@@number\endcsname {ERH} {7}.2.1", "TEN"), "ERH 7.2.1")
        self.assertEqual(area_number(r"\protect \csname chapters@@number\endcsname{ERH}{7}", "ERH"), "ERH 7")
        self.assertEqual(area_number(r"\protect\csname chapters@@number\endcsname {ERH} {7}.2", "ERH"), "7.2")
        # tex-site 1.12.0 wrote the marker without \csname, as in the equation above.
        self.assertEqual(area_number(r"\chapters@@number {ERH}{7}.2.1", "TEN"), "ERH 7.2.1")
        self.assertEqual(area_number(r"\chapters@@number{ERH}{7}", "ERH"), "ERH 7")
        self.assertEqual(area_number(r"\chapters@@number {ERH}{7}.2", None), "ERH 7.2")

    def test_collection_reports_duplicate_entries_and_recursive_includes(self):
        write("index.org", '- [[file:a.html][S3. First]]\n#+INCLUDE: "other.org"\n')
        for line, message in (
            ("- [[file:a.html]]", "note 'a' is listed twice"),
            ("- [[file:b.html][S3. Second]]", "chapter name 'S3' is used twice"),
            ('#+INCLUDE: "index.org"', "recursive include of index.org"),
        ):
            with self.subTest(line=line):
                write("other.org", f"\n{line}\n")
                with self.assertRaisesRegex(CollectionError, f"other.org:2: {message}"):
                    read_collection(Path.cwd(), Path("index.org"), {"a.tex", "b.tex"})

    def test_chapters_commands_check_and_update_only_buildable_notes(self):
        stem = "20261125T001000--first__note"
        files = ("a.tex", f"{stem}.tex", "draft.tex", "excluded.tex", "nested/x.tex")
        for name in files:
            write(name)
        write("config.json", json.dumps({
            "exclude": ["draft", "excluded.tex"],
            "modules": {"chapters": {"index": "contents.org", "output": "shared/numbers.tex"}},
        }))
        write("contents.org", f'# A comment\n#+INCLUDE: "guide.org"\n- [[file:{stem}.html]]')
        guide = Path("guide.org")
        guide.write_bytes(b" + Prefix [[file:a.html][18. First]]  End\r\n"
                          b"- [[file:untracked.html]]\r\n- [[file:draft.html]]\r\n"
                          b"- [[file:excluded.html]]\r\n- [[file:nested/x.html]]\r\n")
        before = guide.read_bytes()
        cli.git("add", "--", *files, "config.json", "contents.org", "guide.org")
        write("untracked.tex")

        def chapters(command):
            return cli.run([sys.executable, ROOT / "bin/tex-site", "chapters", command,
                            "--root", Path.cwd()], capture=True)

        result = chapters("check")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stderr, "chapters: out of date: guide.org, contents.org, "
                         "shared/numbers.tex; run tex-site chapters update\n")
        self.assertEqual(guide.read_bytes(), before)
        output = Path("shared/numbers.tex")
        self.assertFalse(output.exists())

        result = chapters("update")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), [
            "chapters: updated guide.org", "chapters: updated contents.org",
            "chapters: updated shared/numbers.tex",
        ])
        self.assertEqual(guide.read_bytes(), before.replace(b"18. First", b"1. First"))
        self.assertTrue(Path("contents.org").read_text().endswith(f"[[file:{stem}.html][2. {stem}]]"))
        table = output.read_text()
        self.assertEqual([line for line in table.splitlines() if line.startswith(r"\chapters@set")], [
            r"\chapters@set{a}{1}% a",
            rf"\chapters@set{{{stem}}}{{2}}% {stem}",
            rf"\chapters@set{{20261125T001000}}{{2}}% {stem}",
        ])
        self.assertIn(r"List it in contents.org\MessageBreak", table)
        self.assertNotIn("chapters@@", table)
        paths = (guide, Path("contents.org"), output)
        times = [file.stat().st_mtime_ns for file in paths]
        for command in ("check", "update"):
            result = chapters(command)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, "")
        self.assertEqual([file.stat().st_mtime_ns for file in paths], times)

        write("config.json", "{}")
        for command in ("check", "update"):
            result = chapters(command)
            self.assertEqual(result.returncode, 2)
            self.assertIn("enable modules.chapters", result.stderr)

    def test_build_warns_about_stale_chapters_without_updating_them(self):
        write("config.json", '{"modules":{"chapters":{}}}')
        index = "- [[file:note.html][7. A note]]\n"
        write("index.org", index)
        write("note.tex")
        write("chapters.tex", "% committed table\n")
        cli.git("add", ".")
        args = argparse.Namespace(previous="", since=None, all=True, fresh=False, force=[], strict=False)
        with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(Path.cwd() / "summary.md")}), \
                patch.object(cli, "build_tex") as compile_notes, patch.object(cli, "build_org"), \
                patch.object(cli, "make_index", return_value=True), \
                patch.object(cli, "check_links", return_value=True):
            self.assertEqual(cli.build(args), 0)
        self.assertEqual(compile_notes.call_args.args[0], ["note.tex"])
        self.assertIn("- Warning: chapters: out of date: index.org, chapters.tex; "
                      "run tex-site chapters update", Path("summary.md").read_text())
        self.assertEqual(Path("index.org").read_text(), index)
        self.assertEqual(Path("chapters.tex").read_text(), "% committed table\n")

    def test_build_passes_chapter_collection_to_exercise_index(self):
        config = {
            "site": {"id": "test"},
            "modules": {
                "chapters": {"index": "contents.org"},
                "exercises": {"documents": ["*"], "indexLinks": "chapters"},
            },
        }
        write("config.json", json.dumps(config))
        write("contents.org", '#+INCLUDE: "part.org"\n- [[file:other.html][1. Other]]\n')
        write("part.org", "- [[file:note.html][1. Note]] [[file:inline.html][Inline]]\n")
        for name in ("note", "inline", "other"):
            write(f"{name}.tex")
        cli.git("add", ".")
        args = argparse.Namespace(previous="", since=None, all=True, fresh=False, force=[], strict=False)
        with patch.object(cli, "build_tex"), patch.object(cli, "build_org"), \
                patch.object(cli, "make_index", return_value=True) as index, \
                patch.object(cli, "check_links", return_value=True):
            self.assertEqual(cli.build(args), 0)
        self.assertEqual(json.loads(index.call_args.args[0]["TEX_SITE_EXERCISE_CHAPTER_PAGES"]),
                         ["note.html", "other.html"])

    def test_preview_updates_chapters_in_the_working_tree_before_copying(self):
        write("config.json", '{"modules":{"chapters":{}}}')
        write("index.org", '#+INCLUDE: "guide.org"\n')
        write("guide.org", "- [[file:note.html][A note]]\n- [[file:new.html]]\n")
        write("note.tex")
        cli.git("add", ".")
        write("new.tex")
        root = Path.cwd()

        def build_preview(_args, _previous, changes):
            self.assertIn("chapters.tex", changes)
            self.assertEqual(Path("chapters.tex").read_bytes(),
                             (root / "chapters.tex").read_bytes())
            self.assertEqual(Path("guide.org").read_bytes(), (root / "guide.org").read_bytes())
            return 0

        with patch.object(cli, "build", side_effect=build_preview), redirect_stdout(io.StringIO()) as log:
            self.assertEqual(cli.preview(argparse.Namespace(all=False, port=None)), 0)
        self.assertIn("Preview: running tex-site chapters update in the working tree.", log.getvalue())
        self.assertEqual(Path("guide.org").read_text(),
                         "- [[file:note.html][1. A note]]\n- [[file:new.html]]\n")
        self.assertIn(r"\chapters@set{note}{1}", Path("chapters.tex").read_text())

    def test_deploy_guard_patterns_and_nojekyll(self):
        write(".gitignore", "*.pdf\n*.txt\n.nojekyll\n")
        write("content/config.json", '{"build":{"deploy":["assets/*.txt"]}}')
        self.commit("Source")
        write("content/note.pdf")
        write("content/assets/generated.txt")
        write("content/unlisted.txt")
        write("content/_site/cached.pdf")
        args = argparse.Namespace(branch="deploy", local=False, push=False)
        with cli.in_directory("content"), patch.dict(os.environ, {"GITHUB_ACTIONS": "false"}):
            with self.assertRaisesRegex(cli.SiteError, "CI-internal"):
                cli.deploy(args)
            self.assertEqual(cli.git("branch", "--show-current").stdout.strip(), "main")
            for invalid in ("../outside", "/absolute", ":(glob)*"):
                with self.assertRaises(cli.SiteError):
                    cli.deploy_patterns({"build": {"deploy": [invalid]}})
            args.local = True
            self.assertEqual(cli.deploy(args), 0)
        self.assertSetEqual(cli.git_paths("ls-tree", "-r", "-z", "--name-only", "HEAD"),
                            {".gitignore", ".nojekyll", "content/config.json",
                             "content/note.pdf", "content/assets/generated.txt"})

    def test_hash_visits_new_module_files_and_skips_editor_backups(self):
        write("engine/core", "core")
        write("modules/demo/module.json", "{}")
        first = cli.engine_sha256(Path.cwd())
        write("engine/core~", "backup")
        self.assertEqual(cli.engine_sha256(Path.cwd()), first)
        write("engine/core", "edit")
        second = cli.engine_sha256(Path.cwd())
        self.assertNotEqual(second, first)
        write("modules/demo/.runtime", "hidden asset")
        self.assertNotEqual(cli.engine_sha256(Path.cwd()), second)

    def test_config_uses_manifests_and_validates_site_assets_and_exercise_id(self):
        write("modules/demo/module.json", '{"requiresDocuments":true,"options":{"mode":"string"}}')
        registry = {**cli.MODULES, **config_reader.module_registry(Path("modules"))}
        config = {"site": {"assets": ["assets/main.js"]},
                  "modules": {"reference-previews": {"documents": ["a.tex"]},
                              "demo": {"documents": ["*"], "mode": "quiet"},
                              "exercises": {"documents": ["*"]}}}
        write("assets/main.js")
        write("config.json", json.dumps(config))
        with patch.object(config_reader, "MODULES", registry):
            with self.assertRaisesRegex(cli.ConfigError, r"site\.id"):
                cli.read_config()
            config["site"]["id"] = "tests"
            write("config.json", json.dumps(config))
            self.assertEqual(cli.read_config()[0], config)
            del config["modules"]["demo"]["documents"]
            config["site"]["assets"] = ["missing.css"]
            write("config.json", json.dumps(config))
            with self.assertRaises(cli.ConfigError) as raised:
                cli.read_config()
            self.assertIn("site.assets", str(raised.exception))
            self.assertIn("modules.demo.documents", str(raised.exception))

    def test_stable_tags_list_modules_require_enabled_browser_modules(self):
        modules = {"stable-tags": {}, "chapters": {}, "reference-previews": {}}
        for value in ("reference-previews", [1], ["missing"], ["comments"], ["chapters"]):
            with self.subTest(value=value):
                modules["stable-tags"]["listModules"] = value
                write("config.json", json.dumps({"modules": modules}))
                with self.assertRaisesRegex(cli.ConfigError, r"modules\.stable-tags\.listModules"):
                    cli.read_config()

    def test_exercises_validates_switches_endpoints_and_providers(self):
        for key, value in (
            ("hints", "true"), ("readingCards", 0), ("indexPanel", None), ("indexLinks", "unknown"),
            ("readingCards", {}), ("readingCards", {"exclude": "*.tex"}),
            ("readingCards", {"exclude": [False]}), ("hints", {"exclude": False}),
            ("environments", []), ("environments", ["two words"]),
            ("reviewLabels", "pr:back-*"), ("reviewLabels", [False]), ("reviewLabels", [""]),
            ("aliases", ["moves.tsv"]),
            ("sync", {"endpoint": "https://user:secret@example.com"}),
            ("sync", {"endpoint": "/relative"}),
            ("feedback", {"providers": ["anthropic", "anthropic"]}),
            ("feedback", {"providers": ["unknown"]}),
            ("feedback", {"models": {"openai": False}}),
            ("tutor", False), ("tutor", None), ("tutor", "true"), ("tutor", {"instruction": False}),
        ):
            with self.subTest(key=key, value=value):
                write("config.json", json.dumps({
                    "site": {"id": "test"},
                    "modules": {"exercises": {"documents": ["*"], key: value}},
                }))
                with self.assertRaisesRegex(cli.ConfigError, rf"modules\.exercises\.{key}"):
                    cli.read_config()

        config = {"site": {"id": "test"}, "modules": {"exercises": {
            "documents": ["*"], "readingCards": {"exclude": ["overview-[12]?.tex"]},
            "hints": {"exclude": []}, "reviewLabels": ["pr:back-*", "recap-[12]?"],
        }}}
        write("config.json", json.dumps(config))
        self.assertEqual(cli.read_config()[0], config)
        config["modules"]["exercises"]["reviewLabels"] = []
        write("config.json", json.dumps(config))
        self.assertEqual(cli.read_config()[0], config)

    def test_tutor_publishes_exercise_context_without_feedback(self):
        config = {"site": {"id": "test"}, "modules": {"exercises": {"documents": ["sheet.tex"]}}}
        exercises = config["modules"]["exercises"]
        write("sheet.tex", "\\begin{document}\n\\begin{problem}\\label{pr:one}\nA problem.\n"
              "\\end{problem}\n\\end{document}\n")
        write("sheet.html", '<head><meta name="tex-site:source" content="sheet.tex"></head>'
              '<div class="problem" id="pr:one" data-progress-ids=\'["sheet.tex#pr:one"]\'></div>')
        self.assertIsNone(cli.context_options(config, "sheet.tex"))
        for tutor in (True, {}, {"instruction": "Help me work through the sheet."}):
            with self.subTest(tutor=tutor):
                exercises["tutor"] = tutor
                write("config.json", json.dumps(config))
                settings = cli.read_config()[0]
                self.assertEqual(settings, config)
                self.assertIsNone(cli.context_options(settings, "other.tex"))
                options = cli.context_options(settings, "sheet.tex")
                self.assertEqual(cli.publish_context("sheet.tex", options, lambda _: False), Path("sheet.txt"))
                self.assertIn("% End problem: sheet.tex#pr:one\n", Path("sheet.txt").read_text())
                self.assertIn('rel="alternate" type="text/plain" href="sheet.txt"', Path("sheet.html").read_text())

    def test_migration_options_validate_namespaces_and_discussion_routes(self):
        settings = {"repo": "owner/site", "repoId": "repo", "category": "General", "categoryId": "id"}
        route = dict(settings, documents=["old*.tex"])
        comments = dict(settings, overrides=[dict(route, pageTerm="old/{stem}")])
        shared = dict(settings, overrides=[dict(route, termPrefix="old")])
        exercises = {"documents": ["*"], "shared": shared, "importFrom": ["old"], "progressPages": ["goal.org"]}
        config = {"site": {"id": "merged"}, "modules": {"exercises": exercises, "comments": comments}}
        write("config.json", json.dumps(config))
        with patch.object(config_reader, "warn") as warning:
            self.assertEqual(config_reader.read_config()[0], config)
            warning.assert_not_called()
        for obj, key, bad in (
                (exercises, "importFrom", [[""], ["merged"], ["other:done"], "old"]),
                (comments, "overrides", [{}, [False], [{}], [dict(route, documents=[])],
                                         [dict(route, pageTerm="")], [dict(route, repo="invalid")]]),
                (shared, "overrides", [[dict(route, termPrefix=" ")], [{"documents": ["*"], "repo": "a/b"}]])):
            original = obj[key]
            for value in bad:
                obj[key] = value
                write("config.json", json.dumps(config))
                with self.subTest(value=value), self.assertRaisesRegex(cli.ConfigError, key):
                    config_reader.read_config()
            obj[key] = original

    def test_shared_solutions_validate_giscus_and_publish_the_frame_without_page_comments(self):
        shared = {"repo": "owner/workbook", "repoId": "repo-id",
                  "category": "Solutions", "categoryId": "category-id"}
        exercises = {"documents": ["*"]}
        config = {"site": {"id": "test"}, "modules": {"exercises": exercises}}
        for value in (None, True, [], {}, {"repo": "owner/workbook"},
                      {**shared, "repo": "bad path/name"}, {**shared, "repo": "workbook"},
                      {**shared, "termPrefix": 1}, {**shared, "termPrefix": "  "},
                      *({**shared, key: " "} for key in shared),
                      *({k: v for k, v in shared.items() if k != key} for key in shared)):
            with self.subTest(value=value):
                exercises["shared"] = value
                write("config.json", json.dumps(config))
                with self.assertRaisesRegex(cli.ConfigError, r"modules\.exercises\.shared"):
                    cli.read_config()
        for value in (shared, {**shared, "termPrefix": "collection"}):
            exercises["shared"] = value
            write("config.json", json.dumps(config))
            self.assertEqual(cli.read_config()[0], config)
        cli.copy_assets(config)
        comments = Path("tex-site/comments")
        self.assertEqual([file.name for file in comments.iterdir()], ["comments.js"])
        del exercises["shared"]
        cli.copy_assets(config)
        self.assertFalse(comments.exists())

    def test_exercise_alias_input_is_validated_and_invalidates_the_build(self):
        relative = "settings/moves.tsv"
        write(relative, " # A comment\n\nnew sheet.tex#ex:α\t2222\told.tex#ex:α\tolder.tex#ex:α\n")
        config = {"modules": {"exercises": {"documents": ["*"], "aliases": relative}}}
        with cli.build_environment(None) as (env, temporary):
            first, rows = cli.prepare_aliases(config, env, temporary)
            self.assertEqual(rows, [["new sheet.tex#ex:α", "2222", "old.tex#ex:α", "older.tex#ex:α"]])
            self.assertEqual(json.loads(Path(env["TEX_SITE_EXERCISE_ALIASES"]).read_bytes()), rows)
            write(relative, "new sheet.tex#ex:α\told.tex#ex:α\n")
            second, _ = cli.prepare_aliases(config, env, temporary)
            self.assertNotEqual(first, second)
            write("new sheet.tex")
            args = argparse.Namespace(force=[], all=False, since=None)
            self.assertEqual(cli.plan(args, config, {"exerciseAliasesSha256": second},
                                      {"exerciseAliasesSha256": first}, {"new sheet.tex"}, [], None),
                             {"new sheet.tex"})

        for path in ("", "missing.tsv", "../not-inside.tsv", str(Path.cwd() / relative)):
            with self.subTest(path=path), self.assertRaisesRegex(AliasError, r"modules\.exercises\.aliases"):
                read_aliases(Path.cwd(), path)
        link = Path("escape.tsv")
        with tempfile.TemporaryDirectory() as external:
            target = Path(external) / "moves.tsv"
            target.write_bytes(Path(relative).read_bytes())
            link.symlink_to(target)
            with self.assertRaisesRegex(AliasError, "within the site"):
                read_aliases(Path.cwd(), str(link))
        for row in ("new.tex#one", "new.tex#one\t", "new.tex#one\told.tex#", "new.tex#one\told#one",
                    "new.tex#one\tsub/old.tex#one", "new.tex#one\told.tex#two words", "2222\told.tex#one"):
            with self.subTest(row=row), self.assertRaisesRegex(AliasError, r"moves\.tsv:2: expected NEW-ID"):
                write(relative, "# Comment\n" + row + "\n")
                read_aliases(Path.cwd(), relative)
        Path(relative).write_bytes(b"\xff")
        with self.assertRaisesRegex(AliasError, "utf-8"):
            read_aliases(Path.cwd(), relative)

    def test_removing_exercise_aliases_invalidates_a_matching_build_identity(self):
        write("note.tex")
        write("config.json", '{"site":{"id":"test"},"modules":{"exercises":{"documents":["*"]}}}')
        self.commit("Site without aliases")
        write("note.pdf")
        identity = cli.build_identity(*cli.read_config())
        args = argparse.Namespace(force=[], all=False, since=None, previous="", fresh=False, strict=False)
        with patch.object(cli, "build_tex") as build_tex, patch.object(cli, "copy_assets", return_value=None), \
                patch.object(cli, "make_index", return_value=True), patch.object(cli, "check_links"):
            for key, expected in (({"exerciseAliasesSha256": "former hash"}, ["note.tex"]), ({}, [])):
                with self.subTest(previous=key):
                    cli.write_metadata({**identity, **key})
                    self.assertEqual(cli.build(args), 0)
                    self.assertEqual(build_tex.call_args.args[0], expected)
                    self.assertIsNone(cli.read_metadata()["exerciseAliasesSha256"])

    def test_exercise_alias_history_checks_only_new_rows(self):
        write("former.tex", "\\label{from-base}\n% \\label{commented-out}\n")
        base = self.commit("Original labels")
        cli.git("checkout", "-qb", "deploy")
        write("former.html", '<div data-progress-ids=\'["former.tex#from-sheet"]\'></div>')
        write("index.html", '<a data-sheet-progress=\'[["former.tex#from-index"]]\'></a>')
        write("listing.json", '[{"sheetProgress":[["former.tex#from-listing"]]}]')
        deploy = self.commit("Old deployment")
        cli.git("checkout", "-q", "main")
        Path("former.tex").unlink()
        write("other.tex", "\\label{commented-out}\n")
        tags = SimpleNamespace(entries=parse_registry("2222\tformer\tfrom-registry\tretired", "tags.tsv"))
        row = ["new.tex#one", "former.tex#from-base", "former.tex#from-sheet", "former.tex#from-index",
               "former.tex#from-listing", "former.tex#from-registry", "2222"]
        cli.check_alias_history([row], {}, deploy, None, base, tags, True)

        row.append("former.tex#commented-out")
        with redirect_stderr(io.StringIO()) as stderr:
            cli.check_alias_history([row], {}, deploy, None, base, tags, False)
        self.assertIn("Warning:", stderr.getvalue())
        self.assertIn("'former.tex#commented-out'", stderr.getvalue())
        with self.assertRaisesRegex(AliasError, "former.tex#commented-out"):
            cli.check_alias_history([row], {}, deploy, None, base, tags, True)
        cli.check_alias_history([row], {"exerciseAliasRows": [row]}, None, None, None, tags, True)
        with self.assertRaisesRegex(AliasError, "former.tex#commented-out"):
            cli.check_alias_history([["later.tex#one", *row[1:]]], {"exerciseAliasRows": [row]},
                                    deploy, None, base, tags, True)

    def test_exercise_aliases_require_retired_old_tags_and_warn_on_reused_destinations(self):
        tags = SimpleNamespace(entries=parse_registry(
            "2222\told\tone\tretired -> 2223\n2223\tnew\tone\n2224\tnew\tone\tretired\n",
            "tags.tsv"))
        for id in ("2223", "2225"):
            with self.subTest(id=id), self.assertRaisesRegex(AliasError, f"{id!r} must be a retired registry tag"):
                validate_alias_tags([["new.tex#one", id]], tags)
        rows = [["new.tex#one", "2222"]]
        validate_alias_tags(rows, tags)
        write("new.html", '<meta name="tex-site:source" content="new.tex">'
              '<div class="problem" id="one" data-progress-base-count="1" '
              'data-progress-ids=\'["2223","2222"]\'></div>')
        with redirect_stderr(io.StringIO()) as stderr:
            validate_aliases({"new.tex"}, {"documents": ["*"]}, rows, tags=tags)
        self.assertIn("NEW-ID 'new.tex#one' matches by filename and label", stderr.getvalue())

    def test_flowcharts_warn_on_ambiguous_arrays_and_update_unambiguous_ones(self):
        page = Path("index.html")
        write(page, """<g data-flowchart-progress='[["old.tex#one","old.tex#two"],["old.tex#one"]]'></g>""")
        with redirect_stderr(io.StringIO()) as stderr:
            update_flowcharts(page, {"old.tex#one": ["new.tex#one", "old.tex#one"],
                                     "old.tex#two": ["new.tex#two", "old.tex#two"]})
        self.assertIn("index.html:1: ambiguous flowchart progress array", stderr.getvalue())
        self.assertIn('[["old.tex#one","old.tex#two"],["new.tex#one","old.tex#one"]]',
                      unescape(page.read_text()))

    def test_exercise_aliases_reject_unmatched_destinations_and_shared_keys(self):
        options = {"documents": ["*"]}
        write("new.html", '<meta name="tex-site:source" content="new.tex">'
              '<div class="problem" id="one" data-progress-base-count="1" '
              'data-progress-ids=\'[&quot;TAG&quot;,&quot;old.tex#one&quot;]\'></div>')
        write("old.html", '<meta name="tex-site:source" content="old.tex">'
              '<div class="problem" id="one" data-progress-ids=\'[&quot;old.tex#one&quot;]\'></div>')
        rows = [["new.tex#one", "old.tex#one"]]
        self.assertEqual(validate_aliases({"new.tex"}, options, rows)["new.tex#one"], ["TAG", "old.tex#one"])
        with self.assertRaisesRegex(AliasError, r"OLD-ID 'old\.tex#one'.*'new\.tex#one'.*'old\.tex#one'"):
            validate_aliases({"new.tex", "old.tex"}, options, rows)
        # An alias appended by one row cannot make another row's target live.
        with self.assertRaisesRegex(AliasError, r"unknown NEW-ID\(s\): 'old\.tex#one'"):
            validate_aliases({"new.tex"}, options, rows + [["old.tex#one", "older.tex#one"]])
        write("other.html", '<meta name="tex-site:source" content="other.tex">'
              '<div class="problem" id="two" data-progress-base-count="1" '
              'data-progress-ids=\'[&quot;other.tex#two&quot;,&quot;old.tex#one&quot;]\'></div>')
        with self.assertRaisesRegex(AliasError, r"OLD-ID 'old\.tex#one'.*'other\.tex#two'"):
            validate_aliases({"new.tex", "other.tex"}, options, rows + [["other.tex#two", "old.tex#one"]])

    def test_comments_transport_accepts_script_and_iframe(self):
        for transport in ("script", "iframe", "unknown"):
            with self.subTest(transport=transport):
                config = {"modules": {"comments": {"transport": transport}}}
                write("config.json", json.dumps(config))
                if transport == "unknown":
                    with self.assertRaisesRegex(cli.ConfigError, r"modules\.comments\.transport"):
                        cli.read_config()
                else:
                    self.assertEqual(cli.read_config()[0], config)

    def test_exercise_context_is_carried_and_published_by_exact_path(self):
        write("previous/note [1].txt", "public feedback context")
        write("previous/unrelated.txt", "arbitrary generated text")
        write("previous/tex-site/build.json", json.dumps({"exerciseContexts": ["note [1].txt"]}))
        cli.carry_forward(None, Path("previous"), cli.source_path_guard())
        self.assertEqual(Path("note [1].txt").read_text(), "public feedback context")
        self.assertFalse(Path("unrelated.txt").exists())
        self.assertIn(":(literal)note [1].txt", cli.deploy_patterns({}))

    def test_check_newer_pandoc_warns_and_passes(self):
        versions = {"pandoc": "pandoc 3.13", "emacs": "GNU Emacs 29.4",
                    "latexmk": "Latexmk, 1 January 2026. Version 4.88"}

        def version(argv, **_kwargs):
            return subprocess.CompletedProcess(argv, 0, stdout=versions[argv[0]])

        with patch.object(cli.shutil, "which", return_value=True), \
                patch.object(cli, "run", side_effect=version), \
                patch.object(cli, "warn") as warning, redirect_stdout(io.StringIO()):
            self.assertEqual(cli.check(None), 0)
        warning.assert_called_once_with("local pandoc 3.13 differs from the CI pin (3.12)")


if __name__ == "__main__":
    unittest.main(verbosity=2)
