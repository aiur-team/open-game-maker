#!/usr/bin/env python3
"""Summarise the games host's merge logs into path-free CSVs (runs on the games host only; the CSVs it wrote are in ../data).

Usage: parse_host_logs.py <executor dir> <publishes.ndjson> <drain events.log> <outdir>
Reads og-merge-batch-<id>.log (og-batch.sh runs), auto-update.log (core bump lines), publishes.ndjson (og-publish.sh results)
and the second machine's core drain event log (times only, no dates).
"""
import csv, glob, json, os, re, sys, collections, statistics
from datetime import datetime, timezone

E, PUB, DRAIN, OUT = sys.argv[1:5]
W0 = "20261209"

def wcsv(name, rows, cols):
    with open(os.path.join(OUT, name), "w", newline="") as f:
        w = csv.writer(f); w.writerow(cols)
        for r in rows: w.writerow([r.get(c, "") for c in cols])

def t(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))

# og-batch runs
batches = []; conflicts = collections.Counter()
for f in sorted(glob.glob(os.path.join(E, "og-merge-batch-*.log"))):
    bid = re.search(r"og-merge-batch-(\d{8}T\d{6}Z)", f)
    if not bid or bid.group(1)[:8] < W0: continue
    bid = bid.group(1); txt = open(f, errors="replace").read()
    start = datetime.strptime(bid, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    m = re.search(r"og-batch \S+: \[([0-9 ]*)\]", txt)
    prs = m.group(1).split() if m else []
    sets = re.findall(r"CI set (\d+) \[([0-9 ]*)\] \(parallel (\d), load ([\d.]+)\)", txt)
    setres = re.findall(r"^set (\d+) \[[0-9 ]*\]: exit (\d+)", txt, re.M)
    done = re.search(r"^(\S+) og-batch \S+: merges done", txt, re.M)
    ex = collections.Counter(re.findall(r"^#\d+: exit=(\d+)", txt, re.M))
    for p in re.findall(r"^#(\d+): conflicts with main", txt, re.M): conflicts[("games", p)] += 1
    pub_ok = len(re.findall(r"^exit=0 og-publish", txt, re.M)); pub_fail = len(re.findall(r"^exit=[1-9]\d* og-publish", txt, re.M))
    end = datetime.fromtimestamp(os.path.getmtime(f), timezone.utc)
    batches.append(dict(batch=bid, start=start.strftime("%Y-%m-%dT%H:%MZ"), prs=len(prs), ci_sets=len(sets),
                        red_sets=sum(1 for _, rc in setres if rc != "0"), bisected="yes" if "bisecting" in txt else "",
                        max_load=max([float(s[3]) for s in sets] or [0]),
                        lock_held_min=round((t(done.group(1)) - start).total_seconds() / 60, 1) if done else "",
                        merged=int(ex["0"]), red_own=int(ex["1"]), retry_next=int(ex["2"]), conflict_main=int(ex["4"]), head_moved=int(ex["5"]),
                        publish_ok=pub_ok, publish_fail=pub_fail, log_end=end.strftime("%Y-%m-%dT%H:%MZ"),
                        total_min=round((end - start).total_seconds() / 60, 1)))
wcsv("og_batches.csv", batches, list(batches[0].keys()))

# second machine's core drain (times only; ~12-12 23:54Z .. 12-15): event kinds and send-back reasons per PR
ev = collections.Counter(); reasons = collections.Counter(); per_pr = collections.defaultdict(collections.Counter)
for line in open(DRAIN, errors="replace"):
    parts = line.split()
    if len(parts) < 2: continue
    ev[parts[1]] += 1
    m = re.search(r"SENDBACK #(\d+) .*?: (It [^(.]*)", line)
    if m:
        r = m.group(2).strip()
        r = ("conflicts with main or batch" if "conflicts" in r else
             "passed batch, GitHub refused merge after main moved" if "refused" in r else
             "red on its own in batch" if "red on its own" in r else r[:60])
        reasons[r] += 1; per_pr[m.group(1)][r] += 1
        if r.startswith("conflicts") or r.startswith("passed batch"): conflicts[("core", m.group(1))] += 1
wcsv("drain_events.csv", [dict(kind=k, count=v) for k, v in ev.most_common()], ["kind", "count"])
wcsv("drain_sendback_reasons.csv", [dict(reason=k, count=v, distinct_prs=sum(1 for p in per_pr.values() if p[k])) for k, v in reasons.most_common()],
     ["reason", "count", "distinct_prs"])
wcsv("conflict_events_host.csv", [dict(repo=k[0], pr=k[1], count=v) for k, v in sorted(conflicts.items())], ["repo", "pr", "count"])

# core bump lines from auto-update.log
bump = collections.defaultdict(collections.Counter)
pat = [("bump started", r"open-games: bump to "), ("og-merge started", r"og-merge started for bump"),
       ("bump merged", r"requested core bump merged"), ("red bump", r"red bump"), ("deferred: og-merge in flight", r"og-merge of bump PR #\d+ in flight"),
       ("no vendored change, skipped", r"no vendored package changes"), ("bump script failed", r"bump script failed"),
       ("core-bump-auto failed", r"core-bump-auto failed")]
for line in open(os.path.join(E, "auto-update.log"), errors="replace"):
    d = line[:10]
    if not re.match(r"2026-12-(09|1\d)", d): continue
    for k, p in pat:
        if re.search(p, line): bump[d][k] += 1
wcsv("core_bump_daily.csv", [dict(day=d, **{k: bump[d][k] for k, _ in pat}) for d in sorted(bump)], ["day"] + [k for k, _ in pat])

# publishes
pub = collections.defaultdict(lambda: collections.Counter()); mins = collections.defaultdict(float)
for line in open(PUB):
    try: d = json.loads(line)
    except ValueError: continue
    day = datetime.fromtimestamp(d["started"], timezone.utc).strftime("%Y-%m-%d")
    if day < "2026-12-09": continue
    k = (day, d["slug"]); pub[k]["ok" if d["exit"] == 0 else "fail"] += 1; mins[k] += (d["ended"] - d["started"]) / 60
wcsv("publishes_daily.csv", [dict(day=k[0], game=k[1], ok=v["ok"], fail=v["fail"], minutes=round(mins[k])) for k, v in sorted(pub.items())],
     ["day", "game", "ok", "fail", "minutes"])

# publish failure reasons (first failure line of each og-publish log in the window, shas and paths masked)
rs = collections.Counter()
for f in glob.glob(os.path.join(E, "og-publish-*-2026121*.log")) + glob.glob(os.path.join(E, "og-publish-*-20261209*.log")):
    m = re.search(r"og-publish-(.+)-(\d{8})T", os.path.basename(f))
    for line in open(f, errors="replace"):
        if "og-publish: failed" in line:
            r = re.sub(r"[0-9a-f]{9,}", "<sha>", line.split("failed (exit 1):", 1)[-1])
            r = re.sub(r"read executor/.*", "", r); r = re.sub(r"pr:\d+", "pr:N", r); r = re.sub(r"(, pr:N)+", "", r)
            r = re.sub(r"line \d+", "line N", r).strip()[:110]
            rs[(m.group(1), r)] += 1; break
wcsv("publish_fail_reasons.csv", [dict(game=k[0], reason=k[1], count=v) for k, v in rs.most_common()], ["game", "reason", "count"])
print(len(batches), "batches;", sum(b["merged"] for b in batches), "merged")
