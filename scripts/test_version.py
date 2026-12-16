"""Tests for scripts/version.py. Run: python3 -m unittest scripts/test_version.py"""
from __future__ import annotations

import importlib.util
import io
import os
import re
import shutil
import sys
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
spec = importlib.util.spec_from_file_location("version", HERE / "version.py")
version = importlib.util.module_from_spec(spec)
sys.modules["version"] = version
spec.loader.exec_module(version)


def sh(cwd: Path, *args: str) -> str:
    return subprocess.run(args, cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class Repo(unittest.TestCase):
    """A throwaway clone of the version fields with a bare origin."""

    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.origin = self.tmp / "origin.git"
        self.work = self.tmp / "work"
        sh(self.tmp, "git", "init", "--quiet", "--bare", "-b", "main", str(self.origin))
        sh(self.tmp, "git", "init", "--quiet", "-b", "main", str(self.work))
        for f in {f.path for f in version.FIELDS}:
            (self.work / f).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(REPO / f, self.work / f)
        doc = self.work / "doc" / "page.md"
        doc.parent.mkdir()
        doc.write_text("helm install x --version <version>\n")
        self.env = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                    "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
        self.old_env = {k: os.environ.get(k) for k in [*self.env, "VERSION_ROOT", "GITHUB_OUTPUT"]}
        os.environ.update(self.env, VERSION_ROOT=str(self.work))
        os.environ.pop("GITHUB_OUTPUT", None)
        self.git("add", "-A")
        self.git("commit", "--quiet", "-m", "start")
        self.git("tag", "-a", f"v{version.current()}", "-m", "t")
        self.git("remote", "add", "origin", str(self.origin))
        self.git("push", "--quiet", "origin", "main", "--tags")

    def tearDown(self) -> None:
        for k, v in self.old_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(self.tmp)

    def git(self, *args: str) -> str:
        return sh(self.work, "git", *args)

    def merge(self, title: str) -> str:
        (self.work / "doc" / "page.md").write_text(f"{title}\n")
        self.git("commit", "--quiet", "-am", title)
        self.git("push", "--quiet", "origin", "main")
        return self.git("rev-parse", "HEAD")

    def run_cli(self, *args: str) -> tuple[int, str]:
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = version.main(list(args))
        return code, out.getvalue() + err.getvalue()


class Levels(unittest.TestCase):
    def test_label_picks_level(self) -> None:
        self.assertEqual(version.level_of(""), "patch")
        self.assertEqual(version.level_of("bug, release:minor"), "minor")
        self.assertEqual(version.level_of("release:patch,release:major"), "major")
        self.assertEqual(version.level_of("Release:Minor"), "minor")

    def test_bump(self) -> None:
        self.assertEqual(version.bump("0.6.0", "patch"), "0.6.1")
        self.assertEqual(version.bump("0.6.3", "minor"), "0.7.0")
        self.assertEqual(version.bump("0.6.3", "major"), "1.0.0")


class Script(Repo):
    def start(self) -> str:
        return version.current()

    def test_dev_version(self) -> None:
        nxt = version.bump(self.start(), "minor")
        self.assertEqual(version.dev("23", "14", "release:minor"), f"{nxt}-dev-23.14")
        self.assertEqual(version.dev(None, "7", ""), f"{version.bump(self.start(), 'patch')}-dev-7")

    def test_base_follows_newest_tag(self) -> None:
        self.git("tag", "-a", "v9.1.0", "-m", "t")
        self.git("tag", "-a", "v9.2.0-rc.1", "-m", "t")
        self.assertEqual(version.base(), "9.1.0")

    def test_set_writes_every_field_and_is_idempotent(self) -> None:
        version.set_version("4.5.6", dry_run=False)
        self.assertEqual(set(version.read_fields().values()), {"4.5.6"})
        self.assertEqual(version.set_version("4.5.6", dry_run=False), [])

    def test_dry_run_writes_nothing(self) -> None:
        code, out = self.run_cli("set", "4.5.6", "--dry-run")
        self.assertEqual(code, 0)
        self.assertIn("+version: 4.5.6", out)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_check_flags_mismatch_and_hardcoded_docs(self) -> None:
        self.assertEqual(self.run_cli("check")[0], 0)
        (self.work / "doc" / "page.md").write_text("helm install x --version 1.2.3\n")
        code, out = self.run_cli("check")
        self.assertEqual(code, 1)
        self.assertIn("doc/page.md:1", out)

    def test_release_commits_tags_pushes_once(self) -> None:
        start = self.start()
        sha = self.merge("feature")
        code, out = self.run_cli("release", "--source", sha, "--labels", "release:minor")
        self.assertEqual(code, 0, out)
        want = version.bump(start, "minor")
        self.assertIn("created=true", out)
        self.assertEqual(version.current(), want)
        remote_tags = sh(self.tmp, "git", "--git-dir", str(self.origin), "tag")
        self.assertIn(f"v{want}", remote_tags.split())
        head = sh(self.tmp, "git", "--git-dir", str(self.origin), "log", "-1", "--format=%B", "main")
        self.assertIn(f"Release-Source: {sha}", head)
        self.assertIn("[skip ci]", head)

        # A re-run of the same pipeline changes nothing.
        code, out = self.run_cli("release", "--source", sha, "--labels", "release:major")
        self.assertEqual(code, 0, out)
        self.assertIn("created=false", out)
        self.assertIn(f"version={want}", out)
        self.assertEqual(sh(self.tmp, "git", "--git-dir", str(self.origin), "tag").split().count(f"v{want}"), 1)
        self.assertEqual(version.current(), want)

    def test_release_skips_a_release_commit(self) -> None:
        sha = self.merge("feature")
        self.run_cli("release", "--source", sha)
        release_commit = self.git("rev-parse", "HEAD")
        code, out = self.run_cli("release", "--source", release_commit)
        self.assertEqual(code, 0)
        self.assertIn("is a release commit itself", out)

    def test_manual_release_from_a_release_commit(self) -> None:
        self.run_cli("release", "--source", self.merge("feature"))
        first = version.current()
        release_commit = self.git("rev-parse", "HEAD")
        code, out = self.run_cli("release", "--source", release_commit, "--manual", "--labels", "release:minor")
        self.assertEqual(code, 0, out)
        self.assertEqual(version.current(), version.bump(first, "minor"))
        # Re-running that manual run changes nothing.
        code, out = self.run_cli("release", "--source", release_commit, "--manual", "--labels", "release:minor")
        self.assertIn("created=false", out)

    def test_release_stamps_the_date_in_the_release_table(self) -> None:
        table = self.work / "doc" / "releases" / "README.md"
        table.parent.mkdir(parents=True)
        nxt = version.bump(self.start(), "minor")
        table.write_text(f"| Version | Date | Notes |\n|---|---|---|\n| {nxt} | Not released yet | n |\n| 0.1.0 | 2020-01-01 | o |\n")
        self.git("add", "-A")
        self.git("commit", "--quiet", "-m", "notes")
        code, out = self.run_cli("release", "--source", self.merge("feature"), "--labels", "release:minor")
        self.assertEqual(code, 0, out)
        text = table.read_text()
        self.assertNotIn("Not released yet", text)
        self.assertRegex(text, rf"\| {re.escape(nxt)} \| \d{{4}}-\d{{2}}-\d{{2}} \| n \|")
        self.assertIn("| 0.1.0 | 2020-01-01 | o |", text)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_plan_accepts_dry_run_and_no_fetch(self) -> None:
        code, out = self.run_cli("plan", "--pr", "42", "--labels", "release:minor", "--dry-run", "--no-fetch")
        self.assertEqual(code, 0, out)
        self.assertIn(f"dev build      {version.bump(self.start(), 'minor')}-dev-42.<build>", out)

    def test_release_dry_run(self) -> None:
        sha = self.merge("feature")
        before = self.git("rev-parse", "HEAD")
        code, out = self.run_cli("release", "--source", sha, "--labels", "release:major", "--dry-run", "--no-fetch")
        self.assertEqual(code, 0, out)
        self.assertIn(f"would release {version.bump(self.start(), 'major')}", out)
        self.assertEqual(self.git("rev-parse", "HEAD"), before)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_release_retries_when_main_moved(self) -> None:
        sha = self.merge("feature")
        # Someone else pushes to main after this run checked out.
        other = self.tmp / "other"
        sh(self.tmp, "git", "clone", "--quiet", str(self.origin), str(other))
        (other / "doc" / "page.md").write_text("other\n")
        sh(other, "git", "commit", "--quiet", "-am", "other")
        sh(other, "git", "push", "--quiet", "origin", "main")
        code, out = self.run_cli("release", "--source", sha)
        self.assertEqual(code, 0, out)
        self.assertIn("created=true", out)
        log = sh(self.tmp, "git", "--git-dir", str(self.origin), "log", "--format=%s", "main").splitlines()
        self.assertTrue(log[0].startswith("release: v"))
        self.assertEqual(log[1], "other")

    def test_explicit_version_must_be_new(self) -> None:
        sha = self.merge("feature")
        code, out = self.run_cli("release", "--source", sha, "--version", self.start())
        self.assertEqual(code, 1)
        self.assertIn("already exists", out)


if __name__ == "__main__":
    unittest.main()
