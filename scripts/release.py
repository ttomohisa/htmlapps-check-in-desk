"""Publish verified Check-in Desk build artifacts on a version-changing main push."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

DOCS = ("APP_SPEC.md", "CHANGELOG.md", "LICENSE", "README-FIRST.txt", "README.ja.md",
        "README.md", "THIRD_PARTY_NOTICES.md", "app.config.json", "dependencies.json",
        "VERIFY_OFFLINE.md", "CONTRIBUTING.md", "assets/screenshot.png",
        "assets/screenshot-en.png", "assets/screenshot-mobile.png",
        "assets/data-management-ja.png", "assets/data-management-en.png",
        "assets/check-in-desk-ja.mp4", "assets/check-in-desk-en.mp4")
DIST = ("dependency-manifest.json", "index.html", "index.self-extract.html", "self-extract-manifest.json")
REPO = "repos/{owner}/{repo}"


def git(root, *args):
    return subprocess.check_output(["git", *args], cwd=root, text=True, encoding="utf-8-sig").strip()


def plan(root, event, ref, before, sha):
    if (event, ref) != ("push", "refs/heads/main"):
        return None
    if not all(re.fullmatch(r"[0-9a-f]{40}", x) and x != "0"*40 for x in (before, sha)):
        raise ValueError("Missing/invalid push boundary; refusing to publish")
    if git(root, "rev-parse", "HEAD") != sha:
        raise ValueError("Checkout does not match push SHA")
    version = json.loads((root / "app.config.json").read_text(encoding="utf-8-sig"))["version"]
    if not re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", version):
        raise ValueError("Expected a stable X.Y.Z version")
    # Refuse a force-push outside the previous main history.
    git(root, "merge-base", "--is-ancestor", before, sha)
    old = json.loads(git(root, "show", before + ":app.config.json"))["version"]
    if old == version:
        return None
    if tuple(map(int, version.split("."))) <= tuple(map(int, old.split("."))):
        raise ValueError("Refusing a version decrease")
    return "v" + version


def names(tag):
    stem = "htmlapps-check-in-desk-" + tag
    return (stem + ".html", stem + ".self-extract.html", stem + ".zip", "SHA256SUMS.txt")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def package(root, dist, out, tag):
    app = json.loads((dist / DIST[0]).read_text(encoding="utf-8-sig"))["app"]
    if app["slug"] != "check-in-desk" or "v" + app["version"] != tag:
        raise ValueError("Build artifact has a different app/version")
    manifest = json.loads((dist / DIST[-1]).read_text(encoding="utf-8-sig"))
    for role,name in (("source", DIST[1]), ("output", DIST[2])):
        file = dist / name
        if file.stat().st_size == 0 or file.stat().st_size != manifest[role]["bytes"] or digest(file) != manifest[role]["sha256"]:
            raise ValueError("Build artifact mismatch: " + name)
    out.mkdir(parents=True, exist_ok=True)
    readable, wrapper, archive, sums = files = [out / n for n in names(tag)]
    shutil.copyfile(dist / DIST[1], readable)
    shutil.copyfile(dist / DIST[2], wrapper)
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as z:
        # ZIP entries use fixed metadata: checking out the same docs on another
        # runner must not change the archive on a release-job retry.
        for name, path in [(n, root / n) for n in DOCS] + [("dist/" + n, dist / n) for n in DIST]:
            entry = zipfile.ZipInfo(name)
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            z.writestr(entry, path.read_bytes())
    sums.write_text("".join(f"{digest(f)}  {f.name}\n" for f in files[:3]), encoding="ascii")
    return files


def api(endpoint):
    # A transient/network/permission error must never be treated as a missing tag.
    r = subprocess.run(["gh","api",f"{REPO}/{endpoint}"], capture_output=True, text=True)
    if r.returncode and "(HTTP 404)" in r.stderr:
        return None
    if r.returncode:
        raise RuntimeError(f"GitHub lookup failed: {r.stderr.strip()}")
    return json.loads(r.stdout)


def draft_exists(tag):
    # GitHub's by-tag endpoint can omit drafts. Do not publish over a hand-made
    # or partially uploaded draft. This uses only release metadata.
    data = subprocess.check_output(["gh", "api", "--paginate", REPO + "/releases",
                                    "--jq", ".[] | select(.draft == true) | .tag_name"], text=True)
    return tag in data.splitlines()


def gh(*args):
    subprocess.run(["gh", *args], check=True)


def publish(root, dist, out, tag, sha):
    ref = api("git/ref/tags/" + tag)
    if ref is not None:
        target = ref["object"]
        # A remote ref may be a lightweight or annotated tag.
        for _ in range(10):
            if target["type"] != "tag":
                break
            target = api("git/tags/" + target["sha"])["object"]
        if target["type"] != "commit" or target["sha"] != sha:
            raise ValueError(f"{tag} points elsewhere; tag not changed")
    release = api("releases/tags/" + tag)
    if release is not None:
        files = package(root, dist, out, tag)
        expected = {f.name: ("sha256:" + digest(f), f.stat().st_size) for f in files}
        complete = (ref is not None and release["tag_name"] == tag and not release["draft"]
                    and not release.get("prerelease", False)
                    and sorted(a["name"] for a in release["assets"]) == sorted(names(tag))
                    and all(a["state"] == "uploaded" and (a.get("digest"), a["size"]) == expected[a["name"]]
                            for a in release["assets"]))
        if not complete:
            raise ValueError(f"{tag} already has an incomplete or conflicting release; left untouched")
        print("Release already published at this commit; nothing changed.")
        return
    if draft_exists(tag):
        raise ValueError(f"{tag} has an existing draft; left untouched")
    files = package(root, dist, out, tag)
    if ref is None:
        # Create, never update/move an existing ref. If another job wins the
        # race, fail safely; a retry will recheck the exact remote commit.
        gh("api", "-X", "POST", REPO + "/git/refs", "-f", "ref=refs/tags/" + tag, "-f", "sha=" + sha)
    gh("release","create",tag,"--verify-tag","--title",f"Check-in Desk {tag}","--generate-notes",*map(str,files))


if __name__ == "__main__":
    root = Path.cwd()
    tag = plan(root, os.environ["GITHUB_EVENT_NAME"], os.environ["GITHUB_REF"],
               os.environ["BEFORE_SHA"], os.environ["GITHUB_SHA"])
    if sys.argv[1:] == ["plan"]:
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            print("tag=" + (tag or ""), file=f)
    elif sys.argv[1:] == ["publish"] and tag:
        publish(root, root/"release-build/dist", root/"release-assets", tag, os.environ["GITHUB_SHA"])
    else:
        sys.exit("Publication not authorized for this event/version")
