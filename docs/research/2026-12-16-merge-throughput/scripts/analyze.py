#!/usr/bin/env python3
"""Turn fetch_prs.py / fetch_runs.py output into the CSVs in ../data.

Usage: analyze.py <prs-core.json> <prs-games.json> <runs-core.json> <core.git> <games.git> <outdir> [now ISO]
<core.git>/<games.git>: any clone with main and the PR heads, e.g.
  git clone --bare --filter=tree:0 https://github.com/its-everdred/open-game-maker.git core.git
  git -C core.git fetch --filter=tree:0 origin '+refs/pull/*/head:refs/pull/*/head'
Window: 2026-12-09T00:00Z .. now.
"""
import csv, json, re, subprocess, sys, statistics, collections
from datetime import datetime, timedelta, timezone

PC, PG, RC, GC, GG, OUT = sys.argv[1:7]
NOW = datetime.fromisoformat(sys.argv[7]) if len(sys.argv) > 7 else datetime.now(timezone.utc)
W0 = datetime(2026, 12, 9, tzinfo=timezone.utc)

def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None

def h(a, b):
    return round((b - a).total_seconds() / 3600, 2) if a and b else ""

def pct(xs, p):
    xs = sorted(x for x in xs if x != "" and x is not None)
    if not xs: return ""
    k = (len(xs) - 1) * p; f = int(k); c = min(f + 1, len(xs) - 1)
    return round(xs[f] + (xs[c] - xs[f]) * (k - f), 2)

def git(repo, *a):
    p = subprocess.run(["git", "-C", repo, *a], capture_output=True, text=True)
    return p.stdout.strip() if p.returncode == 0 else None

def wcsv(name, rows, cols):
    with open(f"{OUT}/{name}", "w", newline="") as f:
        w = csv.writer(f); w.writerow(cols)
        for r in rows: w.writerow([r.get(c, "") for c in cols])

SYNC_RE = re.compile(r"^Merge (branch|remote-tracking branch|commit) .*\b(main|origin/main)\b|^Merge .*into .*|sync.*main|rebase", re.I)

def main_chain(repo):
    out = git(repo, "rev-list", "--first-parent", "--format=%ct", "main") or ""
    chain = []; lines = out.splitlines()
    for i in range(0, len(lines) - 1, 2):
        chain.append((lines[i].split()[1], int(lines[i + 1])))
    chain.reverse()  # oldest first
    return chain

def prefix(br):
    if br.startswith("aiur/"): return "aiur/<ticket>" + ("-cloud" if "cloud" in br else "")
    if br == "executor/core-bump": return "executor/core-bump"
    return br.split("/")[0] + "/" if "/" in br else "other"

def per_pr(path, repo, git_repo, conflict_mentions):
    prs = json.load(open(path))
    chain = main_chain(git_repo)
    times = [t for _, t in chain]
    import bisect
    def main_at(dt):
        i = bisect.bisect_right(times, dt.timestamp()) - 1
        return chain[i][0] if i >= 0 else None
    def fp_count(a, b):
        if not a or not b: return ""
        c = git(git_repo, "rev-list", "--count", "--first-parent", f"{a}..{b}")
        return int(c) if c and c.isdigit() else ""
    rows = []
    for p in prs:
        if p["baseRefName"] != "main": continue
        c, m, cl = ts(p["createdAt"]), ts(p["mergedAt"]), ts(p["closedAt"])
        tl = p["timelineItems"]["nodes"]
        ready = [ts(e["createdAt"]) for e in tl if e["__typename"] == "ReadyForReviewEvent"]
        todraft = [ts(e["createdAt"]) for e in tl if e["__typename"] == "ConvertToDraftEvent"]
        fpush = [ts(e["createdAt"]) for e in tl if e["__typename"] == "HeadRefForcePushedEvent"]
        reopen = sum(e["__typename"] == "ReopenedEvent" for e in tl)
        closes = sum(e["__typename"] == "ClosedEvent" for e in tl)
        comments = [e for e in tl if e["__typename"] == "IssueComment"]
        conf_comments = sum(bool(re.search(r"conflict", e.get("body") or "", re.I)) for e in comments)
        pushes = [e["commit"] for e in tl if e["__typename"] == "PullRequestCommit"]
        commits = [n["commit"] for n in (p.get("commits") or {"nodes": []})["nodes"]]
        syncs = [x for x in commits if x["parents"]["totalCount"] > 1 or SYNC_RE.search(x["messageHeadline"] or "")]
        labels = [l["name"] for l in p["labels"]["nodes"]]
        started_draft = bool(ready) and (not todraft or min(ready) < min(todraft)) or (p["isDraft"] and not ready and not todraft)
        ready_t = max(ready) if ready else (None if started_draft else c)
        # staleness: fork point of the oldest PR commit vs main at open; merge base vs main at merge
        behind_open = behind_merge = main_moved = ""
        if commits:
            c0 = commits[0]["oid"]
            fork = git(git_repo, "merge-base", c0, "main")
            behind_open = fp_count(fork, main_at(c)) if fork else ""
        if m and p.get("mergeCommit"):
            par = (git(git_repo, "rev-list", "--parents", "-n", "1", p["mergeCommit"]["oid"]) or "").split()
            if len(par) == 3:
                mb = git(git_repo, "merge-base", par[1], par[2])
                behind_merge = fp_count(mb, par[1])
        main_moved = fp_count(main_at(c), main_at(m or cl or NOW))
        rows.append(dict(
            repo=repo, number=p["number"], branch_kind=prefix(p["headRefName"]), author=p["author"]["login"] if p["author"] else "",
            title=p["title"][:90], state=p["state"], draft_now=p["isDraft"], started_draft=started_draft,
            created=p["createdAt"], ready=ready_t.isoformat() if ready_t else "", merged=p["mergedAt"] or "",
            closed_unmerged=(p["closedAt"] if p["state"] == "CLOSED" else ""),
            open_to_merge_h=h(c, m), ready_to_merge_h=h(ready_t, m) if ready_t and m and m >= ready_t else "",
            additions=p["additions"], deletions=p["deletions"], changed_files=p["changedFiles"],
            commits=(p.get("commits") or {}).get("totalCount", ""), pushes=len(pushes), force_pushes=len(fpush), sync_commits=len(syncs),
            draft_toggles=len(todraft), close_reopen=reopen, closes=closes, comments=len(comments),
            conflict_comments=conf_comments, conflict_events_host=conflict_mentions.get(p["number"], 0),
            behind_main_at_open=behind_open, behind_main_at_merge=behind_merge, main_merges_while_open=main_moved,
            hold_labels=";".join(l for l in labels if l.startswith("hold")),
            files=";".join(n["path"] for n in (p.get("files") or {"nodes": []})["nodes"]),
            files_listed=bool(p.get("files")) and p["files"]["totalCount"] <= 100,
            _c=c, _m=m, _cl=cl, _ready=ready, _todraft=todraft, _started_draft=started_draft))
    return rows

# host conflict evidence by PR number (optional file: "<repo> <pr> <count>" lines from parse_host_logs.py)
conf = {"core": collections.Counter(), "games": collections.Counter()}
try:
    for line in open(f"{OUT}/conflict_events_host.csv"):
        if line.startswith("repo,"): continue
        r, n, k = line.strip().split(",")[:3]; conf[r][int(n)] += int(k)
except FileNotFoundError:
    pass

core = per_pr(PC, "core", GC, conf["core"])
games = per_pr(PG, "games", GG, conf["games"])
cols = ["repo", "number", "branch_kind", "author", "title", "state", "draft_now", "started_draft", "created", "ready", "merged",
        "closed_unmerged", "open_to_merge_h", "ready_to_merge_h", "additions", "deletions", "changed_files", "commits", "pushes",
        "force_pushes", "sync_commits", "draft_toggles", "close_reopen", "closes", "comments", "conflict_comments",
        "conflict_events_host", "behind_main_at_open", "behind_main_at_merge", "main_merges_while_open", "hold_labels", "files_listed", "files"]
inwin = lambda r: (r["_c"] >= W0) or (r["_m"] and r["_m"] >= W0) or (r["_cl"] and r["_cl"] >= W0) or (not r["_cl"])
for name, rows in (("prs_core.csv", core), ("prs_games.csv", games)):
    wcsv(name, [r for r in rows if inwin(r)], cols)

# daily summary
daily = []
for repo, rows in (("core", core), ("games", games)):
    d = W0
    while d < NOW:
        e = d + timedelta(days=1)
        op = [r for r in rows if d <= r["_c"] < e]
        mg = [r for r in rows if r["_m"] and d <= r["_m"] < e]
        cu = [r for r in rows if r["state"] == "CLOSED" and r["_cl"] and d <= r["_cl"] < e]
        lat = [r["open_to_merge_h"] for r in mg]
        rl = [r["ready_to_merge_h"] for r in mg]
        bm = [r["behind_main_at_merge"] for r in mg]
        bo = [r["behind_main_at_open"] for r in op]
        daily.append(dict(repo=repo, day=d.date().isoformat(), opened=len(op), merged=len(mg), closed_unmerged=len(cu),
                          open_at_end=sum(1 for r in rows if r["_c"] < e and not (r["_cl"] and r["_cl"] < e)),
                          open_to_merge_p50_h=pct(lat, .5), open_to_merge_p90_h=pct(lat, .9), open_to_merge_max_h=pct(lat, 1),
                          ready_to_merge_p50_h=pct(rl, .5), ready_to_merge_p90_h=pct(rl, .9),
                          behind_at_merge_p50=pct(bm, .5), behind_at_merge_p90=pct(bm, .9), behind_at_open_p50=pct(bo, .5),
                          behind_at_open_p90=pct(bo, .9),
                          merged_with_sync_commit=sum(1 for r in mg if r["sync_commits"]),
                          merged_with_force_push=sum(1 for r in mg if r["force_pushes"])))
        d = e
wcsv("daily_summary.csv", daily, list(daily[0].keys()))

# hourly open queue
def draft_at(r, t):
    ev = sorted([(x, "ready") for x in r["_ready"] if x] + [(x, "draft") for x in r["_todraft"] if x])
    st = r["_started_draft"]
    for x, k in ev:
        if x > t: break
        st = (k == "draft")
    return st
hourly = []
t = W0
while t < NOW:
    row = {"hour_utc": t.strftime("%Y-%m-%dT%H:00Z")}
    for repo, rows in (("core", core), ("games", games)):
        op = [r for r in rows if r["_c"] <= t and not (r["_cl"] and r["_cl"] <= t)]
        row[f"{repo}_open"] = len(op)
        row[f"{repo}_open_nondraft"] = sum(1 for r in op if not draft_at(r, t))
        row[f"{repo}_opened_in_hour"] = sum(1 for r in rows if t <= r["_c"] < t + timedelta(hours=1))
        row[f"{repo}_merged_in_hour"] = sum(1 for r in rows if r["_m"] and t <= r["_m"] < t + timedelta(hours=1))
    hourly.append(row); t += timedelta(hours=1)
wcsv("open_queue_hourly.csv", hourly, list(hourly[0].keys()))

# hotspots: pairs of PRs open at the same time touching the same file
def hotspots(rows, name):
    byf = collections.defaultdict(list)
    for r in rows:
        end = r["_cl"] or NOW
        if end < W0: continue
        for f in r["files"].split(";"):
            if f: byf[f].append((r["_c"], end, r["number"], bool(r["_m"])))
    out = []
    for f, iv in byf.items():
        pairs = 0
        for i in range(len(iv)):
            for j in range(i + 1, len(iv)):
                if iv[i][0] < iv[j][1] and iv[j][0] < iv[i][1]: pairs += 1
        out.append(dict(file=f, prs=len(iv), merged_prs=sum(x[3] for x in iv), concurrent_pairs=pairs))
    out.sort(key=lambda x: -x["concurrent_pairs"])
    wcsv(name, out[:150], ["file", "prs", "merged_prs", "concurrent_pairs"])
    return out
hs_core = hotspots(core, "hotspots_core.csv")
hs_games = hotspots(games, "hotspots_games.csv")

# CI runs
runs = json.load(open(RC))
ci = [r for r in runs if r["name"] == "ci"]
cid = []
d = W0
while d < NOW:
    e = d + timedelta(days=1)
    for ev in ("pull_request", "push"):
        rs = [r for r in ci if r["event"] == ev and d <= ts(r["created_at"]) < e and (ev != "push" or r["head_branch"] == "main")]
        cc = collections.Counter(r["conclusion"] or r["status"] for r in rs)
        succ = [r for r in rs if r["conclusion"] == "success"]
        dur = [(ts(r["updated_at"]) - ts(r["created_at"])).total_seconds() / 60 for r in succ]
        cid.append(dict(day=d.date().isoformat(), event=ev, runs=len(rs), success=cc["success"], failure=cc["failure"],
                        cancelled=cc["cancelled"], other=len(rs) - cc["success"] - cc["failure"] - cc["cancelled"],
                        reruns=sum(1 for r in rs if (r["run_attempt"] or 1) > 1),
                        success_created_to_done_p50_min=pct(dur, .5), success_created_to_done_p90_min=pct(dur, .9)))
    d = e
wcsv("ci_runs_daily.csv", cid, list(cid[0].keys()))

# main verdict timeline (newest completed push wins; cancelled ignored)
mains = sorted([r for r in ci if r["event"] == "push" and r["head_branch"] == "main" and r["conclusion"] in ("success", "failure")],
               key=lambda r: ts(r["updated_at"]))
state, last_c, since, intervals = None, None, None, []
for r in mains:
    if last_c and ts(r["created_at"]) < last_c: continue
    last_c = ts(r["created_at"])
    if r["conclusion"] != state:
        if state is not None: intervals.append((state, since, ts(r["updated_at"]), first))
        state, since, first = r["conclusion"], ts(r["updated_at"]), r
if state: intervals.append((state, since, NOW, first))
mr = []
for st, a, b, r in intervals:
    if b < W0: continue
    a = max(a, W0)
    jobs = [j for j in r.get("jobs", []) if j["conclusion"] == "failure" and j["name"] != "required"]
    mr.append(dict(state=st, start=a.strftime("%Y-%m-%dT%H:%MZ"), end=b.strftime("%Y-%m-%dT%H:%MZ"), hours=h(a, b),
                   first_run=r["id"], first_sha=r["head_sha"][:9], failed_jobs=";".join(sorted({j["name"] for j in jobs})),
                   failed_steps=";".join(sorted({s for j in jobs for s in j["failed_steps"]}))[:200]))
wcsv("main_verdicts.csv", mr, ["state", "start", "end", "hours", "first_run", "first_sha", "failed_jobs", "failed_steps"])

# failed jobs (all ci runs with jobs), and flaky = failed in an earlier attempt of a run whose last attempt succeeded,
# or a head sha with both a failed and a successful PR run
fj = collections.Counter(); flaky = collections.Counter(); pr_fail = collections.Counter()
sha_ok = {r["head_sha"] for r in ci if r["conclusion"] == "success"}
for r in ci:
    if ts(r["created_at"]) < W0: continue
    for j in r.get("jobs", []):
        if j["conclusion"] != "failure" or j["name"] == "required": continue
        key = (r["event"], j["name"])
        fj[key] += 1
        if r["conclusion"] == "success" or r["head_sha"] in sha_ok: flaky[key] += 1
fjr = [dict(event=k[0], job=k[1], failed=v, failed_then_passed_same_sha=flaky[k]) for k, v in fj.most_common()]
wcsv("failed_jobs.csv", fjr, ["event", "job", "failed", "failed_then_passed_same_sha"])

# required green -> merged, and runs per merged PR
byhead = collections.defaultdict(list)
for r in ci:
    if r["event"] == "pull_request": byhead[r["head_sha"]].append(r)
bybranch = collections.defaultdict(list)
for r in ci:
    if r["event"] == "pull_request": bybranch[r["head_branch"]].append(r)
g2m = []
raw = {p["number"]: p for p in json.load(open(PC))}
for r in core:
    if not r["_m"] or r["_m"] < W0: continue
    p = raw[r["number"]]
    ok = [x for x in byhead.get(p["headRefOid"], []) if x["conclusion"] == "success" and ts(x["updated_at"]) <= r["_m"] + timedelta(minutes=2)]
    allr = [x for x in bybranch.get(p["headRefName"], []) if r["_c"] - timedelta(minutes=5) <= ts(x["created_at"]) <= r["_m"]]
    g2m.append(dict(number=r["number"], merged=p["mergedAt"],
                    green_to_merge_min=round((r["_m"] - max(ts(x["updated_at"]) for x in ok)).total_seconds() / 60, 1) if ok else "",
                    ci_runs=len(allr), ci_failed=sum(x["conclusion"] == "failure" for x in allr),
                    ci_cancelled=sum(x["conclusion"] == "cancelled" for x in allr),
                    ci_reruns=sum((x["run_attempt"] or 1) > 1 for x in allr), merged_on_green_head=bool(ok)))
wcsv("core_merged_ci.csv", g2m, ["number", "merged", "green_to_merge_min", "ci_runs", "ci_failed", "ci_cancelled", "ci_reruns", "merged_on_green_head"])

# summary numbers for the README
def summ(rows, repo):
    mg = [r for r in rows if r["_m"] and r["_m"] >= W0]
    op = [r for r in rows if r["_c"] >= W0]
    s = dict(repo=repo, opened=len(op), merged=len(mg),
             closed_unmerged=sum(1 for r in rows if r["state"] == "CLOSED" and r["_cl"] and r["_cl"] >= W0),
             open_now=sum(1 for r in rows if not r["_cl"]),
             o2m_p50=pct([r["open_to_merge_h"] for r in mg], .5), o2m_p90=pct([r["open_to_merge_h"] for r in mg], .9),
             o2m_max=pct([r["open_to_merge_h"] for r in mg], 1),
             r2m_p50=pct([r["ready_to_merge_h"] for r in mg], .5), r2m_p90=pct([r["ready_to_merge_h"] for r in mg], .9),
             behind_open_p50=pct([r["behind_main_at_open"] for r in op], .5), behind_open_p90=pct([r["behind_main_at_open"] for r in op], .9),
             behind_merge_p50=pct([r["behind_main_at_merge"] for r in mg], .5), behind_merge_p90=pct([r["behind_main_at_merge"] for r in mg], .9),
             behind_merge_max=pct([r["behind_main_at_merge"] for r in mg], 1),
             main_moved_p50=pct([r["main_merges_while_open"] for r in mg], .5), main_moved_p90=pct([r["main_merges_while_open"] for r in mg], .9),
             merged_with_sync=sum(1 for r in mg if r["sync_commits"]), merged_with_force=sum(1 for r in mg if r["force_pushes"]),
             merged_conflict_comment=sum(1 for r in mg if r["conflict_comments"]),
             merged_conflict_host=sum(1 for r in mg if r["conflict_events_host"]),
             started_draft=sum(1 for r in op if r["started_draft"]),
             pushes_p50=pct([r["pushes"] for r in mg], .5), pushes_p90=pct([r["pushes"] for r in mg], .9),
             files_p50=pct([r["changed_files"] for r in mg], .5), files_p90=pct([r["changed_files"] for r in mg], .9),
             lines_p50=pct([r["additions"] + r["deletions"] for r in mg], .5), lines_p90=pct([r["additions"] + r["deletions"] for r in mg], .9))
    kinds = collections.Counter(r["branch_kind"] for r in op)
    s["branch_kinds"] = "; ".join(f"{k} {v}" for k, v in kinds.most_common(8))
    return s
sm = [summ(core, "core"), summ(games, "games")]
wcsv("summary.csv", sm, list(sm[0].keys()))
# correlation: latency vs staleness buckets
buck = []
for repo, rows in (("core", core), ("games", games)):
    mg = [r for r in rows if r["_m"] and r["_m"] >= W0 and r["main_merges_while_open"] != ""]
    for lo, hi in ((0, 5), (5, 20), (20, 50), (50, 100), (100, 10**6)):
        b = [r for r in mg if lo <= r["main_merges_while_open"] < hi]
        if b:
            buck.append(dict(repo=repo, main_merges_while_open=f"{lo}-{hi if hi < 10**6 else 'inf'}", prs=len(b),
                             with_sync_commit=sum(1 for r in b if r["sync_commits"]), with_force_push=sum(1 for r in b if r["force_pushes"]),
                             pushes_p50=pct([r["pushes"] for r in b], .5), open_to_merge_p50_h=pct([r["open_to_merge_h"] for r in b], .5)))
wcsv("staleness_buckets.csv", buck, list(buck[0].keys()))
print(json.dumps(sm, indent=1))
print("main red hours in window:", round(sum(float(x["hours"]) for x in mr if x["state"] == "failure"), 1),
      "green:", round(sum(float(x["hours"]) for x in mr if x["state"] == "success"), 1))
