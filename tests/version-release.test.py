"""Offline tests for Check-in Desk's versioned release. Never contact GitHub."""
import hashlib
import importlib.util
import json
import re
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("checkin_release", Path(__file__).resolve().parents[1] / "scripts/release.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
SHA = "a" * 40
OTHER = "d" * 40
TAG = "v1.1.0"


class Release(unittest.TestCase):
    def setUp(self):
        guard = patch.object(mod, "draft_exists", return_value=False)
        self.draft = guard.start()
        self.addCleanup(guard.stop)
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.root = Path(td.name)
        self.dist = self.root / "artifact/dist"
        self.dist.mkdir(parents=True)
        for name in mod.DOCS:
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            (self.root / name).write_text(name)
        (self.root / "app.config.json").write_text(json.dumps({"version": "1.1.0"}))
        (self.dist / "dependency-manifest.json").write_text(json.dumps({"app":{"slug":"check-in-desk","version":"1.1.0"}}))
        index = b"normal HTML"; packed = b"wrapper HTML"
        (self.dist / "index.html").write_bytes(index)
        (self.dist / "index.self-extract.html").write_bytes(packed)
        (self.dist / "self-extract-manifest.json").write_text(json.dumps({
            key: {"bytes":len(data), "sha256":hashlib.sha256(data).hexdigest()}
            for key,data in (("source",index),("output",packed))}))

    def package(self):
        return mod.package(self.root, self.dist, self.root / "out", TAG)

    def test_version_gate(self):
        for event, ref in [("pull_request", "refs/heads/main"),("workflow_dispatch","refs/heads/main"),("push","refs/tags/v1.1.0"),("push","refs/heads/topic")]:
            self.assertFalse(mod.plan(self.root, event, ref, OTHER, SHA))
        with patch.object(mod, "git", side_effect=[SHA, "",'{"version":"1.1.0"}']):
            self.assertFalse(mod.plan(self.root,"push","refs/heads/main", OTHER,SHA))
        with patch.object(mod, "git", side_effect=[SHA, "",'{"version":"1.0.3"}']):
            self.assertEqual(mod.plan(self.root,"push","refs/heads/main", OTHER,SHA), TAG)
        with patch.object(mod, "git", return_value=OTHER), self.assertRaises(ValueError):
            mod.plan(self.root,"push","refs/heads/main", OTHER,SHA)

    def test_invalid_version_and_downgrade_are_rejected(self):
        with patch.object(mod, "git", side_effect=[SHA, "",'{"version":"1.1.1"}']), self.assertRaises(ValueError):
            mod.plan(self.root,"push","refs/heads/main",OTHER,SHA)
        (self.root / "app.config.json").write_text('{"version":"wrong"}')
        with patch.object(mod, "git", return_value=SHA), self.assertRaises(ValueError):
            mod.plan(self.root,"push","refs/heads/main",OTHER,SHA)

    def test_existing_unpublished_draft_is_not_overwritten(self):
        self.draft.return_value = True
        with patch.object(mod, "api", side_effect=[None,None]), patch.object(mod,"gh") as gh, self.assertRaises(ValueError):
            mod.publish(self.root,self.dist,self.root/"out",TAG,SHA)
        gh.assert_not_called()

    def test_archive_and_checksums(self):
        files = self.package()
        self.assertEqual([f.name for f in files], list(mod.names(TAG)))
        lines = files[-1].read_text().splitlines()
        self.assertEqual(lines, [hashlib.sha256(f.read_bytes()).hexdigest() + "  " + f.name for f in files[:3]])
        with zipfile.ZipFile(files[2]) as z:
            self.assertEqual(set(z.namelist()), set(mod.DOCS) | {"dist/" + n for n in mod.DIST})
            self.assertEqual(z.read("dist/index.self-extract.html"), files[1].read_bytes())

    def test_archive_resolves_bilingual_readme_links_offline(self):
        repo = Path(__file__).resolve().parents[1]
        for name in ("README.md", "README.ja.md"):
            (self.root / name).write_bytes((repo / name).read_bytes())
        with zipfile.ZipFile(self.package()[2]) as archive:
            members = set(archive.namelist())
            for name in ("README.md", "README.ja.md"):
                text = archive.read(name).decode("utf-8")
                # Inline Markdown links, including nested image links.
                targets = re.findall(r"\]\(([^\s)]+)\)", text)
                for target in targets:
                    if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", target) or target.startswith("#"):
                        continue
                    with self.subTest(readme=name, target=target):
                        self.assertIn(target.split("#", 1)[0].removeprefix("./"), members)
            for required in ("VERIFY_OFFLINE.md", "CONTRIBUTING.md", "assets/screenshot.png",
                             "assets/screenshot-en.png", "assets/screenshot-mobile.png",
                             "assets/check-in-desk-ja.mp4", "assets/check-in-desk-en.mp4", "README-FIRST.txt"):
                with self.subTest(required=required):
                    self.assertIn(required, members)
                    self.assertEqual(archive.read(required), (self.root / required).read_bytes())

    def test_deterministic_archive(self):
        first = [mod.digest(f) for f in self.package()]
        import os
        for file in [self.root / n for n in mod.DOCS] + [self.dist / n for n in mod.DIST]:
            os.utime(file, (1234567890, 1234567890))
        self.assertEqual(first,[mod.digest(f) for f in self.package()])

    def test_inconsistent_build_rejected(self):
        (self.dist / "index.html").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            self.package()

    def test_wrong_tag_and_partial_release_fail_closed(self):
        ref = lambda sha: {"object":{"type":"commit","sha":sha}}
        entries = [{"name":n, "size":100, "state":"uploaded"} for n in mod.names(TAG)]
        release = {"tag_name":TAG, "draft":False, "assets":entries}
        for ref_obj, rel in [(ref(OTHER),None),(None,release),(ref(SHA),{**release,"draft":True}),(ref(SHA),{**release,"assets":entries[:2]})]:
            with self.subTest(ref=ref_obj,rel=rel), patch.object(mod,"api",side_effect=[ref_obj,rel] if ref_obj is None or ref_obj['object']['sha'] == SHA else [ref_obj]) as api, patch.object(mod,"gh") as gh, self.assertRaises(ValueError):
                mod.publish(self.root,self.dist,self.root/"out",TAG,SHA)
            gh.assert_not_called()

    def test_create_tag_then_versioned_release_for_exact_commit(self):
        with patch.object(mod, "api", side_effect=[None,None]), patch.object(mod,"gh") as gh:
            mod.publish(self.root,self.dist,self.root/"out",TAG,SHA)
            calls = [c.args for c in gh.call_args_list]
            self.assertEqual(len(calls),2)
            self.assertIn("sha=" + SHA, calls[0])
            self.assertIn("ref=refs/tags/" + TAG,calls[0])
            self.assertIn("--verify-tag",calls[1])
            self.assertIn(TAG,calls[1])
            self.assertEqual([Path(f).name for f in calls[1][-4:]], list(mod.names(TAG)))

    def test_same_tag_reuses_or_skips_published_release(self):
        ref = {"object":{"type":"commit","sha":SHA}}
        published = {"tag_name":TAG,"draft":False,"assets":[{"name":f.name,"state":"uploaded",
                    "size":f.stat().st_size,"digest":"sha256:"+mod.digest(f)} for f in self.package()]}
        with patch.object(mod, "api", side_effect=[ref,published]), patch.object(mod,"gh") as gh:
            mod.publish(self.root,self.dist,self.root/"out",TAG,SHA)
            gh.assert_not_called()
        published["assets"][0]["digest"] = "sha256:" + "0"*64
        with patch.object(mod, "api", side_effect=[ref,published]), patch.object(mod,"gh") as gh, self.assertRaises(ValueError):
            mod.publish(self.root,self.dist,self.root/"out",TAG,SHA)
            gh.assert_not_called()
        with patch.object(mod, "api", side_effect=[{"object":{"type":"tag","sha":OTHER}},ref,None]), patch.object(mod,"gh") as gh:
            mod.publish(self.root,self.dist,self.root/"out",TAG,SHA)
            self.assertEqual(gh.call_count,1)

if __name__ == "__main__":
    unittest.main()
