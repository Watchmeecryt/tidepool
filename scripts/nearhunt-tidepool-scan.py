#!/usr/bin/env python3
"""Scan every NEAR Hunt submission for Tidepool usage.

Pages the public NEAR Hunt API, searches each project's name and description,
and (when a GitHub repo is listed) blobless-shallow-clones the default branch
and runs rg. Match classes:

  api        usetidepool, tidepool-sandbox, or tp-omft
  word-only  "tidepool" or "tide pool" (case-insensitive) and no API marker

Tidepool's own repos are skipped. Word-only hits still need a manual pass to
drop unrelated uses (tides, sailing, tide pools, and so on).

Usage:
  python3 scripts/nearhunt-tidepool-scan.py
  python3 scripts/nearhunt-tidepool-scan.py --jobs 12 --resume

Writes research/nearhunt-tidepool.csv (and a raw JSONL next to it for resume).
No API key is required.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

HOST = "https://nearhunt.xyz"
API = f"{HOST}/api/projects"
ROOT = Path(__file__).resolve().parent.parent

# Illia's 27 Nov 2026 shortlist thread (20 slides). Hunt submission_ids.
SHORTLIST_IDS = {
    "e7d4c287-3945-4aa6-8b17-f85e0bfe71ce",  # KAVREN
    "688781d6-9fe1-46d7-bba5-c3bb4c629eec",  # Hire Tree
    "484bb484-ee19-43e9-bf0f-8e33484ca49a",  # Arras
    "292edeb0-0e1a-4e89-83b5-5376743226ae",  # pursestrings
    "aa60a3fd-686b-4da8-bb5d-1aaba29a5221",  # Clausehold
    "5e01583d-47ed-4a9a-a7f1-d834964bfdef",  # CompanyOS
    "19021f5f-cfcd-46e9-bad3-76625e82d8bb",  # Assay
    "d17dfc17-73b7-46df-a8fe-d5e2b460e248",  # Gossip Market
    "6930cfcc-eed7-405b-9ec1-3eba610d16b2",  # Veto
    "248d71cc-419b-449c-8582-a333b6870ccb",  # Oathline
    "141642d1-ce6f-4005-a922-bfc5622a9e9d",  # Antibody
    "555bc611-6e87-4740-bebf-6b483eb04b55",  # Policy Vault
    "eedd8b7b-6dd4-4d6d-b07f-3307d89a7496",  # AgentGuard
    "e3abfe5a-e38f-479d-85e9-e68f3caa0221",  # SpactVault
    "5d0ee068-040f-4a9b-b53f-534008ae8aeb",  # PatchBond
    "f63cc81d-53d4-43ab-934b-8d9caa66e690",  # Accord
    "c87aa7e6-2d26-490a-8e5b-29b268d1828b",  # Incorpr
    "08aef1b0-0da9-43bb-bb90-b71b507e3d4b",  # Likeness
    "c6b6afc6-50c7-4f17-b9b3-9435ed964d75",  # Tontine
    "44ef1f47-384f-4473-9820-ad170c7b63c0",  # Keel
    "4ec5ccf4-69a9-4d7d-b292-2119eba4d2c0",  # Lien
    "6536ea69-2b69-4e83-89c0-8811489df585",  # GetLeash
    "c50a67d6-4204-4659-ae2f-5a0acb2a8856",  # Stead
    "cba860a2-9b7c-4a73-ad93-dd5f98a0e945",  # Mosaec
    "b4ba788b-dc9b-4e2f-a55b-2bf784337ed6",  # Quiet Treasury
    "47df5326-040f-4a02-8420-77008a92405c",  # Nomad
    "493021e8-fb56-49ef-8be0-b1a1060d7784",  # Warrant
    "9f8f61fc-4bbb-49e1-a010-5f3ed58c42b2",  # Endline
    "4e327b2d-aed0-46a8-87d5-a6a66806c964",  # Lifeline
    "8cee062c-f267-4762-b588-f132d18c30dc",  # Kite
    "f9cc9a89-f50a-4513-aa2a-da289aedf0e3",  # Laurel
    "3673a1b3-7cda-4de6-8917-cf30929bd2a5",  # Fūin
    "e1943e93-de91-4786-92ee-e27c745a351a",  # adytus
    "fd90a01d-7991-45b4-bae1-287b0f7f678f",  # Arrow
    "f77b7fc2-ffa1-4724-8e0f-c934f3e50134",  # Tender
    "a035056c-d267-49b3-8817-17f09f28bd14",  # Aftercall
    "84bac774-624e-49a2-a092-ab0c015b5e34",  # Blind Teller
    "fef457d1-4bbd-41a7-afe2-5f2591cdcc00",  # 10kobo
    "a3cdab15-72ff-4d23-82b2-138ae8dbfbcb",  # Luckout
    "22c127f5-e7f5-4455-a4ad-f471e32e64ab",  # Solverr
    "dee39744-65ab-4c34-8d66-b9a3a8059a0c",  # ProofStream
    "54f5f088-26d2-4123-b11b-85297ae66e77",  # Hat Tip
    "b53437ab-0092-48e0-9a0a-d1fc2d66f545",  # Lockstep
    "3f679a2f-72b1-4d8a-9bcb-4010748803da",  # Commish
    "84a07b50-9593-4b8c-870d-03700987df23",  # Earmark
    "b73886a6-1f13-4da2-9893-9d12809b310b",  # Pot
    "8e351cfa-3b56-4742-a2fe-0d5613f0f394",  # BERTHRIGHT
    "90897778-a0b3-4f99-bad9-5d8989deea4a",  # TixPact
    "539ade34-5ae0-45f2-88fe-467fc5be5c8a",  # Satchel
    "2fb1c38e-35ed-4c09-b5f3-93c6f5ff2a7e",  # Bearer
    "7162124b-c51c-4507-a477-204f09a2fa02",  # Sats Jar
    "f636a52a-7477-4a58-a49a-e9cc2641514b",  # Bitty Beasts
    "cea90041-ff67-4f09-98cc-3fbb19658b4c",  # Kinlings
    "2b9b8d56-3666-42b7-bd00-edd5a8e014f4",  # Dragon Link
    "ff82502b-0e5a-4e6a-aec5-8668e01354e2",  # Veil
    "408f7170-f143-4638-aa15-6811218a318a",  # MOONPARK
    "adaab461-2220-4afb-b535-a3304b887709",  # Hearthmarket
    "13ed80d7-22e6-43dc-8ae9-7b8a01599348",  # Kibble
    "f1dc5df2-4072-45be-86f2-035410e864ad",  # Last Call
    "d2c7f511-03fd-4ee6-b405-f78f8727e927",  # Contagion
    "bded2b2b-2963-45c4-8440-a3d9d905eb06",  # LIFO
    "1616159b-3bdc-4e98-8a4f-4204db0c672b",  # Code Blue
    "14d26e9c-261f-42a7-b6aa-4f911f250fdd",  # Petri Dish
    "3fb38ee4-a2ac-4723-83cf-40631bad6490",  # Necropolis
    "3575b927-183b-4650-b72c-6b56f95e6f7a",  # CHAIR
    "65c60ef7-df0d-4741-91e5-8038f4c6a2af",  # Three Engines, One Token
    "baf8976c-54dd-4883-819c-f58b4e40f87c",  # Hold NEAR
    "ce58aaad-1c72-4010-ab59-bbe28a0fbca6",  # Near Hub
    "11760573-c980-4dbc-bac0-1e2728262075",  # KEYTELL
    "8e8c4d18-a59a-485c-a4b8-6d29375d34cb",  # Ghostcount
    "3f86c8f9-811e-4de8-a500-ae345b737b2c",  # NEAR Books
    "ee019f61-8e2d-49d3-8c4c-b58ed8383dc5",  # NEAR Breakeven
    "8f428b4f-fa6d-4b1e-a9cd-a909c6c1cf6e",  # Chainmind
    "761553b5-5b75-4e68-a0bc-c2e35b7c111f",  # IPSOMNIA
    "cfc2731b-486b-4b12-8013-4ef58f0853ec",  # KAMERTON
}

OWN_REPOS = {
    "watchmeecryt/tidepool",
    "watchmeecryt/tidepool-examples",
    "watchmeecryt/tidepool-app",
    "zer0plugyut-afk/tidepool",
    "zer0plugyut-afk/tidepool-examples",
}

API_RE = re.compile(r"usetidepool|tidepool-sandbox|tp-omft", re.I)
WORD_RE = re.compile(r"tide\s*pool", re.I)
RG_PATTERN = r"usetidepool|tidepool-sandbox|tp-omft|tide\s*pool"
GITHUB_RE = re.compile(r"github\.com[:/]+([^/]+)/([^/#?\s]+)", re.I)

# Text-ish paths to materialise after a blobless clone (skip bulky binaries).
SPARSE_GLOBS = [
    "**/*.md", "**/*.mdx", "**/*.txt", "**/*.rst",
    "**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "**/*.mjs", "**/*.cjs",
    "**/*.vue", "**/*.svelte",
    "**/*.json", "**/*.jsonc", "**/*.yml", "**/*.yaml", "**/*.toml",
    "**/*.py", "**/*.rs", "**/*.go", "**/*.rb", "**/*.php",
    "**/*.java", "**/*.kt", "**/*.swift", "**/*.cs",
    "**/*.sol", "**/*.move", "**/*.cairo",
    "**/*.sh", "**/*.bash", "**/*.sql", "**/*.graphql", "**/*.proto",
    "**/*.html", "**/*.css", "**/*.env", "**/*.env.example",
    "**/Dockerfile*", "**/Makefile", "**/*.mk", "**/README*",
]

UNREACHABLE_HINTS = (
    "repository not found",
    "not found",
    "could not read username",
    "authentication failed",
    "access denied",
    "403",
    "404",
    "permission denied",
    "remote hung up unexpectedly",
    "is this a git repository",
    "does not appear to be a git",
)


def github_slug(url: str | None) -> str | None:
    if not url:
        return None
    m = GITHUB_RE.search(url)
    if not m:
        return None
    owner, repo = m.group(1), m.group(2)
    repo = repo.removesuffix(".git")
    return f"{owner}/{repo}".lower()


def is_own(url: str | None) -> bool:
    slug = github_slug(url)
    return bool(slug and slug in OWN_REPOS)


def classify_line(text: str) -> str | None:
    if API_RE.search(text):
        return "api"
    if WORD_RE.search(text):
        return "word-only"
    return None


def match_snippet(text: str, limit: int = 240) -> str:
    """Window around the first marker, not the line prefix.

    One-line JSON dumps otherwise hide the match past the first 240 chars.
    """
    text = (text or "").replace("\n", " ").strip()
    m = API_RE.search(text) or WORD_RE.search(text)
    if not m:
        return text[:limit]
    pad = max(0, (limit - (m.end() - m.start())) // 2)
    a = max(0, m.start() - pad)
    b = min(len(text), m.end() + pad)
    return (("…" if a else "") + text[a:b] + ("…" if b < len(text) else ""))


def http_get_json(url: str, timeout: int = 60, retries: int = 5) -> dict:
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "tidepool-nearhunt-scan/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last = exc
            time.sleep(min(2 ** attempt, 20))
    raise RuntimeError(f"failed to fetch {url}: {last}")


def fetch_projects() -> list[dict]:
    items: list[dict] = []
    cursor = ""
    while True:
        params = {"limit": "100", "sort": "name"}
        if cursor:
            params["cursor"] = cursor
        url = API + "?" + urllib.parse.urlencode(params)
        page = http_get_json(url)
        batch = page.get("items") or []
        items.extend(batch)
        cursor = page.get("next_cursor") or ""
        print(f"  fetched {len(items)} / {((page.get('meta') or {}).get('total') or '?')}", flush=True)
        if not cursor or not batch:
            break
    return items


def project_id(p: dict) -> str:
    return p.get("submission_id") or (p.get("source") or {}).get("submission_id") or ""


def hunt_url(p: dict) -> str:
    return p.get("url") or (f"{HOST}/p/{project_id(p)}" if project_id(p) else "")


def tracks_of(p: dict) -> str:
    t = p.get("tracks") or []
    return ",".join(t) if isinstance(t, list) else str(t or "")


def description_hits(p: dict) -> list[dict]:
    hits = []
    for label, text in (("name", p.get("name") or ""), ("description", p.get("description") or "")):
        for i, line in enumerate(text.splitlines() or [text], 1):
            kind = classify_line(line)
            if not kind:
                continue
            hits.append({
                "kind": kind,
                "source": f"hunt-{label}",
                "path": f"NEAR Hunt {label}",
                "line": i,
                "text": match_snippet(line),
                "proof": hunt_url(p),
            })
    return hits


def run(cmd: list[str], cwd: Path | None, timeout: int, env: dict | None = None) -> subprocess.CompletedProcess:
    merged = os.environ.copy()
    merged["GIT_TERMINAL_PROMPT"] = "0"
    merged["GIT_LFS_SKIP_SMUDGE"] = "1"
    if env:
        merged.update(env)
    return subprocess.run(
        cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True,
        timeout=timeout, env=merged,
    )


def clone_error_kind(stderr: str) -> str:
    low = (stderr or "").lower()
    if "429" in low or "rate limit" in low or "too many requests" in low:
        return "rate-limit"
    if any(h in low for h in UNREACHABLE_HINTS):
        return "unreachable"
    return "error"


def scan_repo(url: str, work_root: Path, timeout: int = 90) -> dict:
    """Blobless shallow clone + rg. Always deletes the clone afterwards."""
    slug = github_slug(url)
    result = {"ok": False, "unreachable": False, "error": None, "hits": [], "branch": None, "slug": slug}
    if not url:
        result["unreachable"] = True
        result["error"] = "no repository_url"
        return result
    if is_own(url):
        result["error"] = "own-repo"
        return result

    dest = Path(tempfile.mkdtemp(prefix="nh-", dir=str(work_root)))
    clone_url = url.rstrip("/").removesuffix(".git") + ".git"
    try:
        last_err = ""
        cloned = False
        for attempt in range(4):
            if dest.exists():
                shutil.rmtree(dest, ignore_errors=True)
            dest.mkdir(parents=True, exist_ok=True)
            try:
                proc = run(
                    [
                        "git", "clone", "--depth", "1", "--single-branch", "--no-tags",
                        "--filter=blob:none", "--sparse", clone_url, str(dest),
                    ],
                    cwd=None, timeout=timeout,
                )
            except subprocess.TimeoutExpired:
                last_err = "timeout"
                result["unreachable"] = True
                result["error"] = "timeout"
                return result
            if proc.returncode == 0:
                cloned = True
                break
            last_err = (proc.stderr or proc.stdout or "").strip()
            kind = clone_error_kind(last_err)
            if kind == "rate-limit":
                time.sleep(min(15 * (attempt + 1), 60))
                continue
            if kind == "unreachable":
                result["unreachable"] = True
                result["error"] = last_err.splitlines()[-1][:300] if last_err else "unreachable"
                return result
            time.sleep(2)
        if not cloned:
            result["error"] = (last_err.splitlines()[-1] if last_err else "clone failed")[:300]
            # Treat lingering failures as unreachable so the run can finish.
            result["unreachable"] = True
            return result

        # Materialise source/docs only (still one commit, no history).
        run(["git", "sparse-checkout", "set", "--no-cone", *SPARSE_GLOBS], cwd=dest, timeout=60)
        br = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=dest, timeout=15)
        branch = (br.stdout or "HEAD").strip() or "HEAD"
        result["branch"] = branch

        rg = run(
            [
                "rg", "-i", "-n", "--no-heading", "--hidden",
                "-g", "!.git/**", "-g", "!node_modules/**",
                "-g", "!dist/**", "-g", "!build/**", "-g", "!target/**",
                "-g", "!*.lock", "-g", "!package-lock.json", "-g", "!yarn.lock",
                "-g", "!*.min.js",
                RG_PATTERN, ".",
            ],
            cwd=dest, timeout=60,
        )
        hits = []
        for line in (rg.stdout or "").splitlines():
            # path:line:text  (Windows paths shouldn't appear)
            m = re.match(r"^(.*?):(\d+):(.*)$", line)
            if not m:
                continue
            path, num, text = m.group(1), int(m.group(2)), m.group(3).strip()
            path = path.lstrip("./")
            kind = classify_line(text) or classify_line(path)
            if not kind:
                continue
            proof = ""
            if slug:
                proof = f"https://github.com/{slug}/blob/{branch}/{path}#L{num}"
            hits.append({
                "kind": kind,
                "source": "repo",
                "path": path,
                "line": num,
                "text": match_snippet(text),
                "proof": proof,
            })
        result["hits"] = hits
        result["ok"] = True
        return result
    except Exception as exc:  # noqa: BLE001 — keep the scan going
        result["error"] = str(exc)[:300]
        return result
    finally:
        shutil.rmtree(dest, ignore_errors=True)


def pick_proof(hits: list[dict], fallback: str) -> tuple[str, str]:
    """Return (match_type, proof_url). Prefer an API-marker line."""
    api = [h for h in hits if h["kind"] == "api"]
    chosen = api[0] if api else (hits[0] if hits else None)
    if not chosen:
        return "", fallback
    kind = "api" if api else "word-only"
    return kind, chosen.get("proof") or fallback


def write_csv(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fields = ["name", "Hunt URL", "repo", "tracks", "shortlisted", "match type", "proof link"]
    with path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in fields})


def load_progress(path: Path) -> dict[str, dict]:
    done: dict[str, dict] = {}
    if not path.exists():
        return done
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            key = row.get("repo_key")
            if key:
                done[key] = row
    return done


def append_progress(path: Path, row: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--outdir", type=Path, default=ROOT / "research", help="CSV output directory")
    parser.add_argument("--work-dir", type=Path, default=Path("/tmp/nearhunt-tidepool-scan"), help="scratch + resume files")
    parser.add_argument("--jobs", type=int, default=8, help="parallel repo clones")
    parser.add_argument("--timeout", type=int, default=90, help="seconds per clone")
    parser.add_argument("--resume", action="store_true", help="reuse prior repo-scan progress")
    parser.add_argument("--limit", type=int, default=0, help="scan only the first N unique repos (testing)")
    args = parser.parse_args()

    for tool in ("git", "rg"):
        if shutil.which(tool) is None:
            print(f"missing required tool: {tool}", file=sys.stderr)
            return 1

    work = args.work_dir
    work.mkdir(parents=True, exist_ok=True)
    progress_path = work / "repo-progress.jsonl"

    print("Paging NEAR Hunt API…", flush=True)
    projects = fetch_projects()
    print(f"Loaded {len(projects)} projects", flush=True)

    # Unique GitHub repos (skip own). Same clone is reused for every project that lists it.
    repo_key_to_url: dict[str, str] = {}
    for p in projects:
        url = p.get("repository_url") or ""
        if not url or is_own(url):
            continue
        key = github_slug(url) or url.rstrip("/").lower()
        repo_key_to_url.setdefault(key, url)
    keys = list(repo_key_to_url)
    if args.limit:
        keys = keys[: args.limit]
    print(f"{len(keys)} unique third-party repos to scan", flush=True)

    done = load_progress(progress_path) if args.resume else {}
    if not args.resume and progress_path.exists():
        progress_path.unlink()
    pending = [k for k in keys if k not in done]
    print(f"  already scanned: {len(keys) - len(pending)}; remaining: {len(pending)}", flush=True)

    scanned = 0
    unreachable = 0

    def task(key: str) -> tuple[str, dict]:
        return key, scan_repo(repo_key_to_url[key], work, timeout=args.timeout)

    if pending:
        with ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
            futs = [pool.submit(task, k) for k in pending]
            for i, fut in enumerate(as_completed(futs), 1):
                key, result = fut.result()
                record = {
                    "repo_key": key,
                    "url": repo_key_to_url[key],
                    "ok": result["ok"],
                    "unreachable": result["unreachable"],
                    "error": result["error"],
                    "branch": result["branch"],
                    "hits": result["hits"],
                }
                append_progress(progress_path, record)
                done[key] = record
                if i % 25 == 0 or i == len(pending):
                    u = sum(1 for r in done.values() if r.get("unreachable"))
                    h = sum(1 for r in done.values() if r.get("hits"))
                    print(f"  repos {len(done)}/{len(keys)}  hits={h}  unreachable={u}", flush=True)

    # Recompute from the full progress file (includes resumed rows).
    done = load_progress(progress_path)
    scanned = sum(1 for k in keys if done.get(k, {}).get("ok"))
    unreachable = sum(1 for k in keys if done.get(k, {}).get("unreachable"))

    rows = []
    raw_projects = []
    for p in projects:
        pid = project_id(p)
        url = p.get("repository_url") or ""
        own = is_own(url)
        hits = description_hits(p)
        repo_result = None
        key = github_slug(url) or (url.rstrip("/").lower() if url else "")
        if own:
            status = "own-repo"
        elif not url:
            status = "no-repo"
        elif key not in repo_key_to_url:
            status = "skipped"
        elif key not in done:
            status = "not-scanned"
        else:
            repo_result = done[key]
            hits = hits + list(repo_result.get("hits") or [])
            if repo_result.get("unreachable"):
                status = "unreachable"
            elif repo_result.get("ok"):
                status = "scanned"
            else:
                status = "error"

        has_api = any(h["kind"] == "api" for h in hits)
        has_word = any(h["kind"] == "word-only" for h in hits)
        match_type, proof = pick_proof(hits, hunt_url(p) if hits else "")
        rec = {
            "name": p.get("name") or "",
            "Hunt URL": hunt_url(p),
            "repo": url,
            "tracks": tracks_of(p),
            "shortlisted": "yes" if pid in SHORTLIST_IDS else "no",
            "match type": match_type,
            "proof link": proof,
            "status": status,
            "own": own,
            "has_api": has_api,
            "has_word": has_word,
            "hits": hits,
        }
        raw_projects.append(rec)
        if match_type and not own:
            rows.append(rec)

    rows.sort(key=lambda r: (0 if r["match type"] == "api" else 1, r["name"].lower()))
    csv_path = args.outdir / "nearhunt-tidepool.csv"
    raw_path = args.outdir / "nearhunt-tidepool-raw.jsonl"
    write_csv(csv_path, rows)
    raw_path.parent.mkdir(parents=True, exist_ok=True)
    with raw_path.open("w", encoding="utf-8") as fh:
        for rec in raw_projects:
            slim = {k: rec[k] for k in rec if k != "hits"}
            slim["hit_count"] = len(rec["hits"])
            slim["sample_hits"] = rec["hits"][:8]
            fh.write(json.dumps(slim, ensure_ascii=False) + "\n")

    api_n = sum(1 for r in rows if r["match type"] == "api")
    word_n = sum(1 for r in rows if r["match type"] == "word-only")
    own_n = sum(1 for r in raw_projects if r["own"])
    print()
    print(f"Total submissions:     {len(projects)}")
    print(f"Own repos skipped:     {own_n}")
    print(f"Unique repos targeted: {len(keys)}")
    print(f"Repos scanned ok:      {scanned}")
    print(f"Repos unreachable:     {unreachable}")
    print(f"API-marker projects:   {api_n}")
    print(f"Word-only projects:    {word_n}  (manual review still needed)")
    print(f"Wrote {csv_path}")
    print(f"Wrote {raw_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
