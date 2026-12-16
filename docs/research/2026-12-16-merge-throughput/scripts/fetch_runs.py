#!/usr/bin/env python3
"""Fetch every Actions workflow run in a window (split by 6-hour slices to stay
under the 1000-result cap), then the jobs of every failed or re-run `ci` run.

Usage: fetch_runs.py <owner/repo> <since YYYY-MM-DD> <until YYYY-MM-DD> <out.json>
"""
import json, subprocess, sys, datetime, time

REPO, SINCE, UNTIL, OUT = sys.argv[1:5]

def api(path):
    p = subprocess.run(["gh", "api", "-X", "GET", path], capture_output=True, text=True)
    if p.returncode:
        sys.stderr.write(p.stderr[:300]); return None
    return json.loads(p.stdout)

runs = {}
import os
CACHE = OUT + ".list"
if os.path.exists(CACHE):
    runs = {int(k): v for k, v in json.load(open(CACHE)).items()}
t = datetime.datetime.fromisoformat(SINCE + "T00:00:00")
end = datetime.datetime.fromisoformat(UNTIL + "T23:59:59")
step = datetime.timedelta(hours=6)
while t < end and not os.path.exists(CACHE):
    a, b = t.strftime("%Y-%m-%dT%H:%M:%SZ"), (t + step).strftime("%Y-%m-%dT%H:%M:%SZ")
    page = 1
    while True:
        r = api(f"repos/{REPO}/actions/runs?created={a}..{b}&per_page=100&page={page}")
        if not r or not r["workflow_runs"]:
            break
        for w in r["workflow_runs"]:
            runs[w["id"]] = {k: w.get(k) for k in (
                "id", "name", "event", "status", "conclusion", "head_branch", "head_sha",
                "created_at", "run_started_at", "updated_at", "run_attempt", "display_title")}
            runs[w["id"]]["prs"] = [p["number"] for p in w.get("pull_requests") or []]
        if len(r["workflow_runs"]) < 100:
            break
        page += 1; time.sleep(0.5)
    sys.stderr.write(f"{a}: {len(runs)}\n")
    t += step

json.dump(runs, open(CACHE, "w"))
# jobs for every failed `ci` run and every `ci` run with a rerun, 2 requests at a time (the host is shared)
from concurrent.futures import ThreadPoolExecutor
def jobs_of(rid):
    time.sleep(0.5)
    j = api(f"repos/{REPO}/actions/runs/{rid}/jobs?filter=all&per_page=100")
    if j:
        runs[rid]["jobs"] = [{k: x.get(k) for k in ("id", "name", "conclusion", "started_at", "completed_at", "run_attempt")}
                             | {"failed_steps": [s["name"] for s in x.get("steps") or [] if s.get("conclusion") == "failure"]}
                             for x in j["jobs"]]
todo = [rid for rid, w in runs.items() if w["name"] == "ci" and (w["conclusion"] == "failure" or (w["run_attempt"] or 1) > 1)]
sys.stderr.write(f"jobs for {len(todo)} runs\n")
with ThreadPoolExecutor(2) as ex:
    list(ex.map(jobs_of, todo))

json.dump(sorted(runs.values(), key=lambda x: x["created_at"]), open(OUT, "w"))
print(len(runs))
