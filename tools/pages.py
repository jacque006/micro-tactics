#!/usr/bin/env python3
"""Assembles the GitHub Pages site: the released game, a preview of every open PR, and their
screenshots. Run by .github/workflows/pages.yml in three steps with different permissions:

    python3 tools/pages.py fetch   --repo OWNER/NAME --work work      # read-only token
    python3 tools/pages.py build   --work work --site site --manifest manifest.json   # HTML only
    python3 tools/pages.py capture --work work --site site --media media   # browser, own job
    python3 tools/pages.py publish --site site --media media --manifest-in manifest.json \\
                                   --manifest manifest-final.json   # checks media, no browser
    python3 tools/pages.py comment --repo OWNER/NAME                  # can comment on PRs

The browser runs PR code, so capture runs in a job of its own with no access to the site that
gets deployed. publish treats its output as untrusted: only real PNG and GIF files with expected
names and sizes are copied in.

Trust model: this file, the shell and the build tool always come from main. From a PR we take
only two files, as data: game.html and tests/game/capture.json. So a PR cannot change how its
own preview is built, sandboxed or captured. Only PRs whose branch lives in this repository get
previews; anyone who can push a branch here is already trusted to that degree.

Site layout:
    index.html                    the released game (main), media/ its screenshots
    pr/<n>/index.html             PR preview, with its own save namespace and a download link
    pr/<n>/media/                 the PR's screenshots and GIF
Standard library only, plus the gh CLI for fetch and comment.
"""

import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import build as builder  # noqa: E402  (tools/build.py)

SHA_RE = re.compile(r"^[0-9a-f]{40}$")
SHOT_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
MAX_PREVIEWS = 20
MARKER = "<!-- micro-tactics-preview -->"


def gh(*args, stdin=None):
    result = subprocess.run(["gh", *args], input=stdin, capture_output=True)
    return result.returncode, result.stdout, result.stderr.decode("utf-8", "replace")


def clip(text, limit=1500):
    text = text.replace("```", "'''").replace("<!--", "<!-")
    return text if len(text) <= limit else text[:limit] + "\n[...]"


# ---------- fetch ----------
def fetch(repo, work):
    work = pathlib.Path(work)
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    code, out, err = gh("api", f"repos/{repo}/pulls?state=open&sort=updated&direction=desc&per_page=100")
    if code != 0:
        sys.exit(f"listing pull requests failed: {err}")
    prs = []
    for pr in json.loads(out):
        head = pr.get("head") or {}
        number, sha = pr.get("number"), head.get("sha", "")
        same_repo = (head.get("repo") or {}).get("full_name") == repo
        if not isinstance(number, int) or not SHA_RE.match(sha) or not same_repo:
            continue
        if len(prs) == MAX_PREVIEWS:
            break
        target = work / f"pr-{number}"
        target.mkdir()
        files = {}
        for path in ("game.html", "tests/game/capture.json"):
            code, body, _ = gh("api", "-H", "Accept: application/vnd.github.raw", f"repos/{repo}/contents/{path}?ref={sha}")
            if code == 0 and len(body) < builder.MAX_BYTES:
                (target / pathlib.Path(path).name).write_bytes(body)
                files[path] = True
        prs.append({"number": number, "sha": sha, "has_game": "game.html" in files})
    (work / "prs.json").write_text(json.dumps(prs))
    print(f"fetched {len(prs)} pull request(s)")


# ---------- build (no browser) ----------
def build_site(work, site, manifest_path):
    """Builds every page's HTML and records what to capture. Runs no PR code."""
    work, site = pathlib.Path(work), pathlib.Path(site)
    shutil.rmtree(site, ignore_errors=True)
    site.mkdir(parents=True)

    # The released game. If main does not build, fail and deploy nothing.
    (site / "index.html").write_text(builder.build(ROOT / "game.html"), encoding="utf-8")
    (site / "robots.txt").write_text("User-agent: *\nDisallow: /pr/\n")
    targets = [{"key": "main", "page": "index.html", "scenario": None}]

    entries = []
    for pr in json.loads((work / "prs.json").read_text()):
        number, sha = int(pr["number"]), pr["sha"]
        if not SHA_RE.match(sha):
            continue
        short = sha[:7]
        entry = {"number": number, "sha": sha, "status": "built", "shots": [], "gif": False}
        source = work / f"pr-{number}"
        try:
            if not pr.get("has_game"):
                raise builder.BuildError("this PR has no game.html")
            page = builder.build(
                source / "game.html",
                namespace=f"pr-{number}",
                banner=f"Preview of PR #{number} at {short}. Not the released game; saves are kept separately.",
                download_name=f"micro-tactics-pr-{number}-{short}.html",
            )
        except builder.BuildError as e:
            entry.update(status="failed", error=clip(str(e)))
            entries.append(entry)
            continue
        out = site / "pr" / str(number)
        out.mkdir(parents=True)
        (out / "index.html").write_text(page, encoding="utf-8")
        scenario = source / "capture.json"
        targets.append({"key": f"pr-{number}", "page": f"pr/{number}/index.html",
                        "scenario": f"pr-{number}/capture.json" if scenario.exists() else None})
        entries.append(entry)
        print(f"PR #{number}: built")

    (work / "targets.json").write_text(json.dumps(targets))
    pathlib.Path(manifest_path).write_text(json.dumps({"prs": entries}, separators=(",", ":")))


# ---------- capture (browser; its output is untrusted) ----------
def capture_all(site, work, media):
    """Captures every built page into media/<key>/. Runs PR code inside a sandboxed browser, so
    this step has no access to anything that gets deployed; publish checks what it wrote."""
    # Absolute paths: capture.js runs from the repo root, wherever this was called from.
    site, work, media = (pathlib.Path(x).resolve() for x in (site, work, media))
    shutil.rmtree(media, ignore_errors=True)
    media.mkdir(parents=True)
    default_scenario = ROOT / "tests" / "game" / "capture.json"
    for t in json.loads((work / "targets.json").read_text()):
        out = media / t["key"]
        scenario = work / t["scenario"] if t["scenario"] else default_scenario
        result = subprocess.run(
            ["node", str(ROOT / "tools" / "capture.js"), "--page", str(site / t["page"]),
             "--scenario", str(scenario), "--out", str(out)],
            capture_output=True, text=True, timeout=240, cwd=ROOT,
        )
        out.mkdir(parents=True, exist_ok=True)
        if result.returncode != 0:
            (out / "error.txt").write_text((result.stderr or result.stdout).strip()[-4000:])
            print(f"{t['key']}: capture failed")
        elif result.stderr.strip():
            # Warnings from a capture that still succeeded: keep them in the log for triage.
            print(f"capture warnings for {t['key']}:\n{result.stderr.strip()}")


# ---------- publish (no browser; checks the capture output) ----------
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
MAX_SIDE = 4096
MAX_PNG_BYTES = 4 * 1024 * 1024
MAX_GIF_BYTES = 16 * 1024 * 1024


def valid_image(path, kind):
    """True only for a real PNG or GIF of sane size; anything else is dropped."""
    try:
        data = path.read_bytes()
    except OSError:
        return False
    if kind == "png":
        if len(data) > MAX_PNG_BYTES or not data.startswith(PNG_MAGIC) or data[12:16] != b"IHDR":
            return False
        width, height = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    else:
        if len(data) > MAX_GIF_BYTES or data[:6] not in (b"GIF87a", b"GIF89a"):
            return False
        width, height = int.from_bytes(data[6:8], "little"), int.from_bytes(data[8:10], "little")
    return 0 < width <= MAX_SIDE and 0 < height <= MAX_SIDE


def publish(site, media, manifest_in, manifest_out):
    site, media = pathlib.Path(site), pathlib.Path(media)
    entries = json.loads(pathlib.Path(manifest_in).read_text())["prs"]
    targets = [("main", site / "media", None)]
    targets += [(f"pr-{e['number']}", site / "pr" / str(e["number"]) / "media", e)
                for e in entries if e["status"] == "built"]
    for key, dest, entry in targets:
        src = media / key
        shots, gif, error = [], False, None
        if (src / "error.txt").is_file():
            error = clip((src / "error.txt").read_text(errors="replace")[-1500:])
        try:
            listed = json.loads((src / "manifest.json").read_text()) if (src / "manifest.json").stat().st_size < 10000 else {}
        except (OSError, ValueError) as e:
            listed = {}
            error = error or f"capture wrote no readable manifest: {e}"
        names = [n for n in listed.get("shots", []) if isinstance(n, str) and SHOT_RE.match(n)][:3]
        for name in names:
            if valid_image(src / f"{name}.png", "png"):
                dest.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src / f"{name}.png", dest / f"{name}.png")
                shots.append(name)
            else:
                print(f"{key}: dropped {name}.png (not a valid PNG of sane size)")
        if listed.get("gif") is True:
            if valid_image(src / "capture.gif", "gif"):
                dest.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src / "capture.gif", dest / "capture.gif")
                gif = True
            else:
                print(f"{key}: dropped capture.gif (not a valid GIF of sane size)")
        if entry is None:
            if error:
                print(f"warning: capturing main failed:\n{error}")
            continue
        entry.update(shots=shots, gif=gif)
        if error:
            entry["capture_error"] = error
    pathlib.Path(manifest_out).write_text(json.dumps({"prs": entries}, separators=(",", ":")))


# ---------- comment ----------
def render(entry, page_url, repo):
    number, sha = entry["number"], entry["sha"]
    short = sha[:7]
    commit = f"[`{short}`](https://github.com/{repo}/commit/{sha})"
    lines = [MARKER, f"<!-- sha: {sha} status: {entry['status']} -->", f"### Preview of {commit}", ""]
    if entry["status"] != "built":
        lines += ["**The preview did not build**, so there is nothing to play for this commit:", "",
                  "```text", entry.get("error", ""), "```"]
        return "\n".join(lines)
    url = f"{page_url}pr/{number}/"
    lines += [f"**[Play the preview]({url})**. The bar at the top of the preview has a download link for this exact file.", "",
              "<sub>Built from this PR's <code>game.html</code> and <code>tests/game/capture.json</code> with "
              "<code>main</code>'s shell and tools, so a PR can't change how its own preview is built. "
              "Preview saves are kept apart from the released game's.</sub>", ""]
    images = [f'<img src="{url}media/{s}.png?v={short}" width="256" alt="{s}">' for s in entry["shots"]]
    if entry["gif"]:
        images.append(f'<img src="{url}media/capture.gif?v={short}" width="256" alt="capture">')
    if images:
        lines += [" ".join(images), ""]
    if entry.get("capture_error"):
        lines += ["Screenshots failed for this commit:", "", "```text", entry["capture_error"], "```"]
    return "\n".join(lines)


def comment(repo, manifest_json, page_url):
    if not page_url.startswith("https://"):
        sys.exit(f"unexpected page URL: {page_url!r}")
    if not page_url.endswith("/"):
        page_url += "/"
    for entry in json.loads(manifest_json)["prs"]:
        number, sha = int(entry["number"]), entry["sha"]
        if not SHA_RE.match(sha):
            continue
        body = render(entry, page_url, repo)
        code, out, err = gh("api", "--paginate", f"repos/{repo}/issues/{number}/comments",
                            "--jq", '.[] | {id, body, user: .user.login}')
        if code != 0:
            print(f"PR #{number}: listing comments failed: {err}")
            continue
        existing = None
        for line in out.decode("utf-8").splitlines():
            c = json.loads(line)
            if c["user"] == "github-actions[bot]" and c["body"].startswith(MARKER):
                existing = c
                break
        if existing and existing["body"] == body:
            continue
        payload = json.dumps({"body": body}).encode("utf-8")
        if existing:
            code, _, err = gh("api", "-X", "PATCH", f"repos/{repo}/issues/comments/{existing['id']}", "--input", "-", stdin=payload)
        else:
            code, _, err = gh("api", "-X", "POST", f"repos/{repo}/issues/{number}/comments", "--input", "-", stdin=payload)
        print(f"PR #{number}: {'updated' if existing else 'posted'} preview comment" if code == 0 else f"PR #{number}: {err}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--repo", required=True)
    f.add_argument("--work", default="work")
    b = sub.add_parser("build")
    b.add_argument("--work", default="work")
    b.add_argument("--site", default="site")
    b.add_argument("--manifest", default="manifest.json")
    cp = sub.add_parser("capture")
    cp.add_argument("--work", default="work")
    cp.add_argument("--site", default="site")
    cp.add_argument("--media", default="media")
    pb = sub.add_parser("publish")
    pb.add_argument("--site", default="site")
    pb.add_argument("--media", default="media")
    pb.add_argument("--manifest-in", default="manifest.json")
    pb.add_argument("--manifest", default="manifest-final.json")
    c = sub.add_parser("comment")
    c.add_argument("--repo", required=True)
    args = ap.parse_args()
    if getattr(args, "repo", None) and not REPO_RE.match(args.repo):
        sys.exit(f"bad repository name: {args.repo!r}")
    if args.cmd == "fetch":
        fetch(args.repo, args.work)
    elif args.cmd == "build":
        build_site(args.work, args.site, args.manifest)
    elif args.cmd == "capture":
        capture_all(args.site, args.work, args.media)
    elif args.cmd == "publish":
        publish(args.site, args.media, args.manifest_in, args.manifest)
    else:
        comment(args.repo, os.environ["MANIFEST"], os.environ["PAGE_URL"])


if __name__ == "__main__":
    main()
