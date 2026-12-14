#!/usr/bin/env python3
"""Core-bump churn on Open-Games, before/after the shared-core work (core #1873/#1874, OG #1364).

Read-only. The method is the appendix of docs/plans/2026-12-03-simplify-initiative/shared-core.md; the 14-day
baseline there came from this logic (window 2026-11-19 00:00Z -> 2026-12-03 05:00Z). Re-run the same definitions
over any window to compare:

  scripts/meta/core-bump-metrics.py --start 2026-11-19T00:00Z --end 2026-12-03T05:00Z   # baseline
  scripts/meta/core-bump-metrics.py --start 2026-12-03T08:00Z                           # after, to now

Inputs: `gh pr list` (merged open-games PRs, or --prs <file>), git history of both checkouts, and the Executor logs
(auto-update.log, og-merge-<pr>.log, og-merge-batch-*.log, og-publish-*.log). Rates are per day of the window, so a
short "after" window compares with the baseline. Known limits: reruns overwrite a bump's og-merge log (attempts
undercounted); batch logs start 2026-11-23. Lock wait per game PR ([B5]) reads og-ready.log, which host-steps writes
once core #2076 is installed (ops/patches/og-ready-log.md); before that only the [B3] upper bound exists.
"""
import argparse, collections, datetime as dt, glob, json, os, re, statistics as st, subprocess

E = os.environ.get("OGM_EXECUTOR_DIR") or os.path.expanduser("~/.aiur/repo/its-everdred/open-game-maker-2000/executor")
OG = os.path.expanduser("~/games/open-games")
CORE = os.path.expanduser("~/games/open-game-maker-2000")
UTC = dt.timezone.utc


def ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def git(repo, *a):
    return subprocess.run(["git", "-C", repo, *a], capture_output=True, text=True).stdout


def pct(xs, p):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(round(p * (len(xs) - 1))))] if xs else None


def fmt(xs, unit="min"):
    if not xs:
        return "n=0"
    return f"n={len(xs)} median={st.median(xs):.0f} p90={pct(xs, .9):.0f} max={max(xs):.0f} {unit}"


def birth(f):
    return dt.datetime.fromtimestamp(int(subprocess.run(["stat", "-c", "%W", f], capture_output=True, text=True).stdout), UTC)


def mtime(f):
    return dt.datetime.fromtimestamp(os.path.getmtime(f), UTC)


def union_hours(ivs):
    tot, cur = dt.timedelta(), None
    for s, e in sorted(ivs):
        if cur and s <= cur[1]:
            cur = (cur[0], max(cur[1], e))
        else:
            if cur:
                tot += cur[1] - cur[0]
            cur = (s, e)
    if cur:
        tot += cur[1] - cur[0]
    return tot.total_seconds() / 3600


def batch_prs(path):
    head = open(path, errors="replace").readline()
    return {int(x) for x in re.findall(r"\d+", head.split(":", 1)[-1])}


def ready_to_batch(path, w0, w1):
    """og-ready.log -> (minutes from each ready PR head to the first batch start that includes the PR, PRs still waiting).

    A ready head counts when its ready time is in [w0, w1). A newer ready line for the same PR replaces an older head
    that never reached a batch (the head moved, so the new head waits again).
    """
    events = []
    lines = []
    if os.path.exists(path):
        with open(path, errors="replace") as fh:
            lines = fh.readlines()
    for line in lines:
        f = line.split()
        try:
            t = ts(f[0])
        except (ValueError, IndexError):
            continue
        if len(f) == 4 and f[1] == "ready" and f[2].isdigit():
            events.append((t, 0, int(f[2])))
        elif len(f) >= 4 and f[1] == "batch-start":
            events.append((t, 1, {int(x) for x in f[3:] if x.isdigit()}))
    events.sort(key=lambda e: e[0])  # stable: same-second events keep log order
    waiting, waits = {}, []
    for t, kind, v in events:
        if kind == 0:
            waiting[v] = t
            continue
        for pr in v & waiting.keys():
            r = waiting.pop(pr)
            if w0 <= r < w1:
                waits.append((t - r).total_seconds() / 60)
    return waits, sorted(pr for pr, r in waiting.items() if w0 <= r < w1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--start", required=True, help="window start, ISO time (UTC)")
    ap.add_argument("--end", help="window end, ISO time (default: now)")
    ap.add_argument("--prs", help="gh pr list JSON (number,headRefName,createdAt,mergedAt,mergeCommit); default: fetch")
    a = ap.parse_args()
    W0 = ts(a.start)
    W1 = ts(a.end) if a.end else dt.datetime.now(UTC)
    hours = (W1 - W0).total_seconds() / 3600
    days = hours / 24
    in_w = lambda t: W0 <= t < W1

    if a.prs:
        prs = json.load(open(a.prs))
    else:
        prs = json.loads(subprocess.run(
            ["gh", "pr", "list", "-R", "its-everdred/open-games", "--state", "merged", "--search",
             f"merged:>={W0:%Y-%m-%d}", "--limit", "1000", "--json", "number,headRefName,createdAt,mergedAt,mergeCommit"],
            capture_output=True, text=True, check=True).stdout)
    prs = [p for p in prs if in_w(ts(p["mergedAt"]))]
    bumps = sorted([p for p in prs if p["headRefName"] == "executor/core-bump"], key=lambda p: p["mergedAt"])
    bump_nums = {p["number"] for p in bumps}

    print(f"WINDOW {W0:%F %H:%MZ} -> {W1:%F %H:%MZ} ({hours:.0f} h, {days:.2f} d)")
    share = f" ({100 * len(bumps) / len(prs):.0f}%)" if prs else ""
    print(f"[A] merged open-games PRs: {len(prs)}; core-bump PRs: {len(bumps)}{share}; {len(bumps) / days:.1f} bumps/day")
    perday = collections.Counter(ts(p["mergedAt"]).strftime("%m-%d") for p in bumps)
    print("    bumps merged per day:", dict(sorted(perday.items())))
    print("    bump PR open->merge:", fmt([(ts(p["mergedAt"]) - ts(p["createdAt"])).total_seconds() / 60 for p in bumps]))
    ncore = git(CORE, "rev-list", "--count", "--first-parent", "origin/main", f"--since={W0:%FT%TZ}", f"--until={W1:%FT%TZ}").strip()
    print(f"    core main first-parent commits in window: {ncore}")

    # Vendored package dirs, and the subset bundled into a game's runtime.
    name2dir = {}
    for pj in git(CORE, "ls-tree", "-r", "--name-only", "origin/main").split():
        if pj.endswith("/package.json") and pj.count("/") <= 3 and "node_modules" not in pj and "fixtures" not in pj:
            try:
                name2dir[json.loads(git(CORE, "show", f"origin/main:{pj}"))["name"]] = os.path.dirname(pj)
            except Exception:
                pass
    vend = json.loads(git(OG, "show", "origin/main:vendor/core.json"))["core"]["packages"]
    vend_dirs = sorted(name2dir[n] for n in vend if n in name2dir)
    runtime_dirs = [name2dir[n] for n in ("@gm/sdk", "@ogm/contracts", "@ogm/iframe-bridge", "@gm/pack-kaykit",
                                          "@gm/pack-smallscaleint") if n in name2dir]
    pins = []
    for p in bumps:
        oid = (p.get("mergeCommit") or {}).get("oid")
        try:
            pins.append(json.loads(git(OG, "show", f"{oid}:vendor/core.json"))["core"]["sha"])
        except Exception:
            pass
    pairs = list(zip(pins, pins[1:]))
    same_vend = sum(1 for x, y in pairs if not git(CORE, "diff", "--name-only", x, y, "--", *vend_dirs).strip())
    same_rt = sum(1 for x, y in pairs if not git(CORE, "diff", "--name-only", x, y, "--", *runtime_dirs).strip())
    print(f"    consecutive bump pairs: {len(pairs)}; no change in any vendored package: {same_vend}; "
          f"no change in game-runtime packages: {same_rt}")

    # auto-update.log: pushes, og-merge starts, and the request-only patch's decisions (core #1873).
    au = collections.Counter()
    starts = []
    for line in open(f"{E}/auto-update.log", errors="replace"):
        try:
            t = ts(line.split()[0])
        except (ValueError, IndexError):
            continue
        if not in_w(t):
            continue
        for key, pat in (("pushes", "core bump PR updated"), ("reruns", "red bump PR #"),
                         ("skipped-no-vendored-change", "no vendored package changes; bump skipped"),
                         ("request-consumed", "requested core bump merged; request consumed"),
                         ("request-retained", "requested core already pinned; request retained"),
                         ("deferred", "bump to")):
            if pat in line:
                au[key] += 1
        if "og-merge started for bump PR" in line:
            starts.append(t)
    # Bump wait: the first "bump ... deferred" (merge lock held) -> the next og-merge start for a bump.
    waits, first = [], None
    for line in open(f"{E}/auto-update.log", errors="replace"):
        try:
            t = ts(line.split()[0])
        except (ValueError, IndexError):
            continue
        if not in_w(t):
            continue
        if "open-games:" in line and "deferred" in line and first is None:
            first = t
        elif first is not None and ("og-merge started for bump PR" in line or ("red bump PR #" in line and "re-run" in line)):
            waits.append((t - first).total_seconds() / 60)
            first = None
    pend = f"; still waiting since {first:%H:%MZ}" if first else ""
    print(f"[B4] bump wait, first deferral -> og-merge start: {fmt(waits)}{pend}")
    print(f"[A2] auto-update in window: bump pushes {au['pushes']} ({au['pushes'] / days:.1f}/day); og-merge starts "
          f"{len(starts)}; red-bump reruns {au['reruns']}; deferrals {au['deferred']}; skipped (no vendored change) "
          f"{au['skipped-no-vendored-change']}; requests consumed {au['request-consumed']}, retained {au['request-retained']}")

    # Merge-lock holders: bump og-merge runs and og-batch runs (both take .og-merge.lock).
    holds = []
    for n in bump_nums:
        f = f"{E}/og-merge-{n}.log"
        if os.path.exists(f):
            r = re.search(r"^(\S+Z) og-merge \d+: merged; merge lock released", open(f, errors="replace").read(), re.M)
            holds.append((birth(f), ts(r.group(1)) if r else mtime(f), "bump", f))
    for f in glob.glob(f"{E}/og-merge-batch-*.log"):
        s = dt.datetime.strptime(re.search(r"batch-(\d{8}T\d{6}Z)", f).group(1), "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
        if in_w(s):
            holds.append((s, mtime(f), "bump-batch" if batch_prs(f) & bump_nums else "game-batch", f))
    holds = [h for h in holds if in_w(h[0])]
    by = collections.defaultdict(list)
    for s, e, k, _ in holds:
        by[k].append((e - s).total_seconds() / 60)
    for k, v in sorted(by.items()):
        print(f"[B] lock hold {k}: {fmt(v)}; total {sum(v) / 60:.1f} h")

    # Bump run interval: last og-merge start before the merge -> merge (CI) and -> log mtime (with publishes).
    ci, full, iv = [], [], []
    for p in bumps:
        c, z = ts(p["createdAt"]), ts(p["mergedAt"])
        s = [t for t in starts if c - dt.timedelta(minutes=5) <= t <= z]
        if not s:
            continue
        s0 = max(s)
        f = f"{E}/og-merge-{p['number']}.log"
        end = mtime(f) if os.path.exists(f) else z
        ci.append((z - s0).total_seconds() / 60)
        full.append((end - s0).total_seconds() / 60)
        iv.append((s0, end))
    print(f"[B2] bump final run start->merge (lock wait + CI of every game): {fmt(ci)}")
    print(f"[B2] bump final run start->last publish: {fmt(full)}; summed {sum(full) / 60:.0f} h")
    gb = [(s, e) for s, e, k, _ in holds if k == "game-batch"]
    print(f"[B2] wall-clock hours with a bump run in flight: {union_hours(iv):.0f} h of {hours:.0f} h "
          f"({100 * union_hours(iv) / hours:.0f}%); with a game batch in flight: {union_hours(gb):.0f} h")
    game = [p for p in prs if p["number"] not in bump_nums]
    ov = [sum(max(0, (min(ts(p["mergedAt"]), e) - max(ts(p["createdAt"]), s)).total_seconds()) for s, e in iv) / 60 for p in game]
    print(f"[B3] game PR open->merge: {fmt([(ts(p['mergedAt']) - ts(p['createdAt'])).total_seconds() / 60 for p in game])}")
    print(f"[B3] game PRs with a bump run in flight while open (lock-wait upper bound): "
          f"{sum(1 for w in ov if w > 0)}/{len(ov)}; overlap {fmt([w for w in ov if w > 0])}")
    rw, rp = ready_to_batch(f"{E}/og-ready.log", W0, W1)
    print(f"[B5] game PR ready -> batch start: {fmt(rw)}; still waiting {len(rp)}")

    # Publishes: exit lines in bump og-merge logs and batch logs whose mtime is in the window.
    pub = collections.defaultdict(collections.Counter)
    skips = collections.Counter()
    for f in glob.glob(f"{E}/og-merge-*.log"):
        if not in_w(mtime(f)):
            continue
        if "batch" in f:
            src = "bump" if batch_prs(f) & bump_nums else "game"
        else:
            m = re.search(r"og-merge-(\d+)\.log", f)
            if not m or int(m.group(1)) not in bump_nums:
                continue  # game PRs get "publish <g>: rc=" echoes from their batch; count batch logs only
            src = "bump"
        txt = open(f, errors="replace").read()
        for rc, g in re.findall(r"^exit=(\d+) og-publish (\S+)", txt, re.M):
            pub[(src, g)][rc == "0"] += 1
        for g in re.findall(r"publish skipped \(publish-skip.txt\): (\S+)", txt):
            skips[g] += 1
    tot = collections.Counter()
    for (src, g), c in sorted(pub.items()):
        print(f"[D] publish {src:4} {g:14} ok={c[True]} fail={c[False]} ({100 * c[True] / (c[True] + c[False]):.0f}% ok)")
        tot[(src, True)] += c[True]
        tot[(src, False)] += c[False]
    for src in ("bump", "game"):
        o, x = tot[(src, True)], tot[(src, False)]
        if o + x:
            print(f"[D] publish {src} total ok={o} fail={x} ({100 * o / (o + x):.0f}% ok); attempts {(o + x) / days:.1f}/day")
    print("[D] publishes skipped by publish-skip.txt:", dict(skips))

    # Standalone publish time: og-publish-*.log with exactly one exit line, birth -> mtime.
    dur = collections.defaultdict(list)
    for f in glob.glob(f"{E}/og-publish-*.log"):
        ex = re.findall(r"^exit=(\d+) og-publish (\S+)", open(f, errors="replace").read(), re.M)
        if len(ex) == 1 and in_w(birth(f)):
            dur[ex[0][1]].append((mtime(f) - birth(f)).total_seconds() / 60)
    for g, v in sorted(dur.items()):
        print(f"[C] standalone og-publish {g}: {fmt(v)}")
    # Vite build step per game ("built in" after "== <game> build").
    bt = collections.defaultdict(list)
    for f in glob.glob(f"{E}/og-merge-batch-*.log") + [h[3] for h in holds if h[2] == "bump"]:
        if not in_w(mtime(f)):
            continue
        g = None
        for line in open(f, errors="replace"):
            m = re.match(r"\s*== (\S+) build$", line)
            if m:
                g = m.group(1)
                continue
            m = re.search(r"built in (?:(\d+)m )?([\d.]+)s", line)
            if m and g:
                bt[g].append(int(m.group(1) or 0) + float(m.group(2)) / 60)
                g = None
    for g, v in sorted(bt.items()):
        print(f"[C] vite build step {g}: n={len(v)} median={st.median(v):.1f} p90={pct(v, .9):.1f} min")


if __name__ == "__main__":
    main()
