#!/usr/bin/env python3
"""Count failing test locations from check-run annotations of failed `ci` jobs (browser shards and workspace).

Usage: flaky_specs.py <runs-core.json> <owner/repo> <out.csv> [max_jobs]
A failure is "flake-like" when the same head sha also has a successful `ci` run, or the run's last attempt passed.
Annotation paths and lines come from the test reporters (Playwright/Vitest) as GitHub shows them on the job.
"""
import json, subprocess, sys, re, collections, csv, time

RUNS, REPO, OUT = sys.argv[1:4]
MAX = int(sys.argv[4]) if len(sys.argv) > 4 else 600
runs = [r for r in json.load(open(RUNS)) if r["name"] == "ci" and r["created_at"] >= "2026-12-09"]
ok_sha = {r["head_sha"] for r in runs if r["conclusion"] == "success"}
jobs = []
for r in runs:
    for j in r.get("jobs", []):
        if j["conclusion"] == "failure" and (j["name"].startswith("browser") or j["name"] in ("workspace",)):
            jobs.append((r, j))
# flake-like first, newest first
jobs.sort(key=lambda rj: (not (rj[0]["head_sha"] in ok_sha or rj[0]["conclusion"] == "success"), rj[0]["created_at"]), reverse=False)
cnt = collections.Counter(); flk = collections.Counter(); ex = {}; main_cnt = collections.Counter(); seen = 0
for r, j in jobs[:MAX]:
    time.sleep(0.5)
    p = subprocess.run(["gh", "api", f"repos/{REPO}/check-runs/{j['id']}/annotations?per_page=50"], capture_output=True, text=True)
    if p.returncode: continue
    seen += 1
    keys = set()
    for a in json.loads(p.stdout):
        if a.get("annotation_level") != "failure": continue
        path = a.get("path") or ""
        msg = (a.get("message") or "").strip().splitlines()[0][:140] if a.get("message") else ""
        if path in (".github", "") and re.search(r"exit code|Process completed", msg): continue
        k = (j["name"].split(" (")[-1].rstrip(")") if "(" in j["name"] else j["name"], f"{path}:{a.get('start_line')}")
        keys.add(k); ex.setdefault(k, msg)
    for k in keys:
        cnt[k] += 1
        if r["head_sha"] in ok_sha or r["conclusion"] == "success": flk[k] += 1
        if r["event"] == "push": main_cnt[k] += 1
with open(OUT, "w", newline="") as f:
    w = csv.writer(f); w.writerow(["shard", "location", "failed_jobs", "flake_like", "on_main_push", "example_message"])
    for k, v in cnt.most_common(80):
        w.writerow([k[0], k[1], v, flk[k], main_cnt[k], ex[k]])
print(f"{seen} jobs read of {len(jobs)} failed browser/workspace jobs")
