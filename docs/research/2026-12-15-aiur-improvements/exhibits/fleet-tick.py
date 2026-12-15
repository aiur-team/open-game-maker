#!/usr/bin/env python3
"""fleet-tick: the NUC tick lane's fixed rules, run every 10 min by ogm-fleet-tick.timer (Kevin 2026-12-13: Claude wakes
only for judgment). One pass:
  1. load gate + pause rule: 15-min load > 95 stops the newest NUC Codex worker (agent:rework, requeued at the front);
  2. worker exits: logged; exit with no push, or two failed runs in a row -> inbox; a rollout idle 30 min -> inbox;
  3. ci-wait flip: an agent:in-progress ticket's PR got a new head that GitHub reports MERGEABLE and not draft -> agent:ci-wait;
  4. launches from nuc-launch-queue.txt through executor/codex-launch.sh while the gate passes (max 8 running);
  5. inbox lines for load > 95 for 20 min, Codex usage >= 90 %, open aiur Commands.
Queue line: `<og|core> <ticket> [codex-launch options]`, e.g. `core 2711 --no-prepare --resume --force --note "..."`.
Inbox line: `<UTC> <kind> <ticket/pr> <detail>` in exec-attention.txt. Log: fleet-tick.log.
DRY=1: decide and log `DRY would ...`, change nothing, inbox lines go to exec-attention.dry.txt, state to fleet-tick.dry.json.
"""
import calendar, fcntl, glob, json, os, re, shlex, subprocess, time

S = os.path.expanduser("~/.local/state/ogm/scratch")
E = os.path.expanduser("~/.aiur/repo/its-everdred/open-game-maker-2000/executor")
CD = os.path.expanduser("~/.local/state/ogm/codex-driver")
PC = "<pc-ssh-target>"
REPO = {"core": "its-everdred/open-game-maker", "og": "its-everdred/open-games"}
WROOT = {"core": "~/.aiur/w/its-everdred/open-game-maker", "og": "~/.aiur/w/its-everdred/open-games"}
CMD_DIRS = ["~/games/open-game-maker-2000", "~/games/open-games"]
MAX_RUNNING = 3
DRY = os.environ.get("DRY") == "1"
QUEUE = os.environ.get("FLEET_QUEUE", f"{S}/nuc-launch-queue.txt")
INBOX = f"{S}/exec-attention{'.dry' if DRY else ''}.txt"
STATE = f"{S}/fleet-tick{'.dry' if DRY else ''}.json"
LOG = f"{S}/fleet-tick.log"
NOW = time.time()


def utc(t=None):
    return time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime(t or time.time()))


def log(msg):
    with open(LOG, "a") as f:
        f.write(f"{utc()} {'DRY ' if DRY else ''}{msg}\n")


def attention(kind, ref, detail):
    with open(INBOX, "a") as f:
        f.write(f"{utc()} {kind} {ref} {' '.join(detail.split())}\n")
    log(f"ATTENTION {kind} {ref} {detail}")


def sh(cmd, timeout=120, cwd=None):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=cwd, stdin=subprocess.DEVNULL,
                              shell=isinstance(cmd, str))
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(cmd, 124, "", "timeout")


def act(desc, cmd, **kw):
    """Run a mutating command, or only log it under DRY=1."""
    if DRY:
        log(f"would {desc}")
        return subprocess.CompletedProcess(cmd, 0, "", "")
    r = sh(cmd, **kw)
    log(f"{desc}: rc={r.returncode}{' ' + (r.stderr or r.stdout).strip().splitlines()[-1][:160] if r.returncode and (r.stderr or r.stdout).strip() else ''}")
    return r


def load15():
    return float(open("/proc/loadavg").read().split()[2])


def gate(threshold):
    """gate.sh's checks with the load threshold as a parameter. Returns (ok, reason)."""
    c = "/sys/fs/cgroup/user.slice/user-<uid>.slice/user@<uid>.service/ogm.slice/ogm-games.slice"
    anon = int(re.search(r"^anon (\d+)", open(f"{c}/memory.stat").read(), re.M).group(1)) // 1048576
    full = float(re.search(r"full avg10=([\d.]+)", open(f"{c}/memory.pressure").read()).group(1))
    avail = int(re.search(r"MemAvailable:\s+(\d+)", open("/proc/meminfo").read()).group(1)) // 1024
    l15 = load15()
    z = sh(["systemctl", "is-active", "game-server"]).stdout.strip()
    why = f"anon={anon}M full={full} avail={avail}M load15={l15} gate={threshold} game_server={z}"
    return (anon < 9216 and full < 2 and avail >= 8192 and l15 < threshold and z == "active"), why


def live_units():
    """{(kind, n): started_at epoch} for active codex-<kind>-<n>-<rid> units."""
    out = sh(["systemctl", "--user", "list-units", "codex-*", "--no-legend", "--state=active", "--plain"]).stdout
    res = {}
    for line in out.splitlines():
        m = re.match(r"\s*codex-(og|core)-(\d+)-(\d{8}T\d{6}Z)\.service", line)
        if m:
            res[(m.group(1), m.group(2))] = calendar.timegm(time.strptime(m.group(3), "%Y%m%dT%H%M%SZ"))
    return res


def ws(kind, n):
    return os.path.expanduser(f"{WROOT[kind]}/{n}")


def pushed_since(kind, n, started):
    """(pushed?, detail). Pushed = the branch on origin has a commit dated at or after the run's start."""
    w = ws(kind, n)
    br = sh(["git", "-C", w, "rev-parse", "--abbrev-ref", "HEAD"]).stdout.strip()
    if not br or br == "HEAD":
        return False, "no branch in workspace"
    sh(["git", "-C", w, "fetch", "-q", "origin", f"+refs/heads/{br}:refs/remotes/origin/{br}"], timeout=90)
    ct = sh(["git", "-C", w, "log", "-1", "--format=%ct", f"origin/{br}"]).stdout.strip()
    ahead = sh(["git", "-C", w, "rev-list", "--count", f"origin/{br}..HEAD"]).stdout.strip() if ct else "?"
    dirty = len(sh(["git", "-C", w, "status", "--porcelain"]).stdout.splitlines())
    detail = f"branch {br}, {ahead or 0} unpushed commits, {dirty} uncommitted files"
    return bool(ct) and int(ct) >= started - 60, detail


def runs(kind, n):
    """runs.tsv rows: rid, mode, started, ended, rc, thread."""
    try:
        return [l.rstrip("\n").split("\t") for l in open(f"{CD}/{kind}-{n}/runs.tsv") if l.strip()]
    except FileNotFoundError:
        return []


def epoch(iso):
    return calendar.timegm(time.strptime(iso, "%Y-%m-%dT%H:%M:%SZ"))


def gh_json(args):
    r = sh(["gh"] + args)
    return json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else None


def main():
    lk = open(f"{S}/fleet-tick{'.dry' if DRY else ''}.lock", "w")
    fcntl.flock(lk, fcntl.LOCK_EX)
    st = json.load(open(STATE)) if os.path.exists(STATE) else {}
    last = st.get("last_tick", NOW - 600)
    track = st.setdefault("track", {})  # "kind-n" -> {"pr_head": {pr: sha}, "until": epoch}
    units = live_units()
    l15 = load15()

    # 1. Pause rule: newest worker goes when the 15-min load is over 95 (one per tick).
    if l15 > 95 and units:
        (kind, n), _ = max(units.items(), key=lambda kv: kv[1])
        unit = open(f"{CD}/{kind}-{n}/unit").read().strip()
        act(f"stop newest worker {kind}-{n} ({unit}), load15 {l15} > 95", ["systemctl", "--user", "stop", unit])
        act(f"label {kind}-{n} agent:rework", ["gh", "issue", "edit", n, "-R", REPO[kind], "--remove-label", "agent:in-progress", "--add-label", "agent:rework"])
        th = f"{CD}/{kind}-{n}/thread"
        opts = "--no-prepare --resume --force" if os.path.exists(th) and os.path.getsize(th) else "--no-prepare --force"
        st.setdefault("paused", {})[f"{kind}-{n}"] = NOW
        if not DRY:
            q = open(QUEUE).read() if os.path.exists(QUEUE) else ""
            open(QUEUE, "w").write(f"{kind} {n} {opts}\n" + q)
            open(f"{S}/paused-load.txt", "a").write(f"{utc()} {kind} {n}\n")
        log(f"PAUSED {kind}-{n}: requeued at front ({opts})")
        units.pop((kind, n))
    if l15 > 95:
        st.setdefault("load95_since", NOW)
        if NOW - st["load95_since"] >= 1200 and not st.get("load95_reported"):
            st["load95_reported"] = True
            attention("load-high", "-", f"15-min load over 95 since {utc(st['load95_since'])} (now {l15}); newest workers are being stopped one per tick")
    else:
        st.pop("load95_since", None); st.pop("load95_reported", None)

    # 2. Worker exits since the last tick.
    for sd in glob.glob(f"{CD}/*-*/runs.tsv"):
        m = re.search(r"/(og|core)-(\d+)/runs.tsv$", sd)
        if not m:
            continue
        kind, n = m.groups()
        rs = runs(kind, n)
        if not rs or len(rs[-1]) < 5:
            continue
        rid, mode, started, ended, rc = rs[-1][:5]
        if epoch(ended) <= last or st.get("seen_run", {}).get(f"{kind}-{n}") == rid:
            continue
        st.setdefault("seen_run", {})[f"{kind}-{n}"] = rid
        dur = int(epoch(ended) - epoch(started))
        pushed, detail = pushed_since(kind, n, epoch(started))
        log(f"EXIT {kind}-{n} run {rid} mode={mode} rc={rc} dur={dur}s pushed={'yes' if pushed else 'no'} ({detail})")
        track.setdefault(f"{kind}-{n}", {})["until"] = NOW + 86400
        if abs(epoch(ended) - st.get("paused", {}).get(f"{kind}-{n}", 0)) < 300:
            continue  # stopped by the pause rule, not a worker failure
        if len(rs) >= 2 and rc != "0" and rs[-2][4] != "0":
            attention("worker-failed-twice", f"{kind}#{n}", f"runs {rs[-2][0]} rc={rs[-2][4]} and {rid} rc={rc} ({dur}s); {detail}")
        elif not pushed:
            attention("worker-no-push", f"{kind}#{n}", f"run {rid} ({mode}) ended rc={rc} after {dur}s without pushing; {detail}; last message: {open(f'{CD}/{kind}-{n}/last-message.md').read()[:200] if os.path.exists(f'{CD}/{kind}-{n}/last-message.md') else '-'}")

    # A unit that vanished without a runs.tsv row was stopped from outside (systemctl stop); log it.
    for key, rid in st.get("units", {}).items():
        kind, n = key.split("-")
        if (kind, n) not in units and not any(r[0] == rid for r in runs(kind, n)):
            log(f"STOPPED {key} run {rid}: unit gone without an exit record ({'pause rule' if key in st.get('paused', {}) else 'stopped from outside'})")
    st["units"] = {f"{k}-{n}": open(f"{CD}/{k}-{n}/unit").read().strip().rsplit("-", 1)[-1].replace(".service", "") for k, n in units}

    # 2b. A live worker whose rollout log hasn't grown for 30 min (0-byte jsonl, capacity reconnect loop) -> inbox once per run.
    for (kind, n), started in units.items():
        lg = f"{CD}/{kind}-{n}/log"
        if os.path.exists(lg) and NOW - os.path.getmtime(lg) > 1800 and st.setdefault("stalled", {}).get(f"{kind}-{n}") != os.path.realpath(lg):
            st["stalled"][f"{kind}-{n}"] = os.path.realpath(lg)
            attention("worker-stalled", f"{kind}#{n}", f"rollout {os.path.basename(os.path.realpath(lg))} ({os.path.getsize(lg)} B) unchanged for {int((NOW - os.path.getmtime(lg)) / 60)} min")

    # 3. ci-wait flip for tracked tickets (live workers + exits in the last 24 h).
    for kind, n in units:
        track.setdefault(f"{kind}-{n}", {})["until"] = NOW + 86400
    for key in [k for k, v in track.items() if v.get("until", 0) < NOW]:
        track.pop(key)
    prs = {}
    for kind in ("core", "og"):
        if any(k.startswith(kind + "-") for k in track):
            prs[kind] = gh_json(["pr", "list", "-R", REPO[kind], "--state", "open", "--limit", "300", "--json", "number,headRefName,headRefOid,mergeable,isDraft"]) or []
    for key, tv in track.items():
        kind, n = key.split("-")
        br = sh(["git", "-C", ws(kind, n), "rev-parse", "--abbrev-ref", "HEAD"]).stdout.strip()
        heads = tv.setdefault("pr_head", {})
        for p in prs.get(kind, []):
            if p["headRefName"] != br and not re.match(rf"aiur/{n}(-|$)", p["headRefName"]):
                continue
            num = str(p["number"])
            if num not in heads:
                # baseline: the head when tracking started, unless the current run already pushed it
                rs = runs(kind, n)
                started = units.get((kind, n)) or (epoch(rs[-1][2]) if rs else NOW)
                heads[num] = "" if pushed_since(kind, n, started)[0] else p["headRefOid"]
            if p["headRefOid"] != heads[num] and p["mergeable"] == "MERGEABLE" and not p["isDraft"]:
                info = gh_json(["issue", "view", n, "-R", REPO[kind], "--json", "labels,state"]) or {}
                labels = [l["name"] for l in info.get("labels", [])]
                if info.get("state") == "OPEN" and "agent:in-progress" in labels:  # never override human-review, ci-wait or done
                    act(f"label {kind}-{n} agent:ci-wait (PR #{num} new head {p['headRefOid'][:9]}, MERGEABLE)",
                        ["gh", "issue", "edit", n, "-R", REPO[kind], "--remove-label", "agent:in-progress", "--add-label", "agent:ci-wait"])
                else:
                    log(f"PR #{num} ({kind}-{n}) new head {p['headRefOid'][:9]}; ticket not in-progress ({info.get('state')} {','.join(l for l in labels if l.startswith('agent:'))}), left alone")
                heads[num] = p["headRefOid"]

    # 4. Launch from the queue while the gate passes.
    lines = [l for l in (open(QUEUE).read().splitlines() if os.path.exists(QUEUE) else []) if l.strip()]
    keep, launched = [], 0
    skip = set()
    for f in ("pc/cloud-owned.txt", "my-cloud-skip.txt", "nuc-skip.txt"):
        if os.path.exists(f"{S}/{f}"):
            skip |= set(open(f"{S}/{f}").read().split())
    pc_live = None
    for i, line in enumerate(lines):
        parts = shlex.split(line)
        if len(parts) < 2 or parts[0] not in REPO or not parts[1].isdigit():
            log(f"QUEUE bad line dropped: {line}")
            continue
        kind, n, opts = parts[0], parts[1], parts[2:]
        if len(live_units()) + (launched if DRY else 0) >= MAX_RUNNING:
            keep += lines[i:]; log(f"FULL {MAX_RUNNING} running; {len(lines) - i} queued"); break
        if (kind, n) in units:
            log(f"QUEUE drop {kind}-{n}: already running on the NUC"); continue
        if (f"og{n}" if kind == "og" else n) in skip or f"{kind}{n}" in skip:
            log(f"QUEUE drop {kind}-{n}: cloud-owned or nuc-skip"); continue
        info = gh_json(["issue", "view", n, "-R", REPO[kind], "--json", "state,labels,comments"])
        if info is None:
            keep.append(line); log(f"QUEUE keep {kind}-{n}: issue read failed"); continue
        if info["state"] != "OPEN":
            log(f"QUEUE drop {kind}-{n}: closed"); continue
        if any("worker is on this ticket on the PC" in c["body"] for c in info["comments"]):
            log(f"QUEUE drop {kind}-{n}: PC-owned (Executor comment)"); continue
        if pc_live is None:
            r = sh(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", PC,
                    'for d in ~/ogm-codex/state/*/; do p=$(cat $d/pid 2>/dev/null); [ -n "$p" ] && [ ! -f $d/exit ] && kill -0 $p 2>/dev/null && basename $d; done'], timeout=40)
            pc_live = set(r.stdout.split())
        if kind == "core" and n in pc_live:
            keep.append(line); log(f"QUEUE keep {kind}-{n}: live on the PC"); continue
        b = sh(["gh", "api", f"repos/{REPO[kind]}/issues/{n}/dependencies/blocked_by", "-q", '[.[]|select(.state=="open")|.number]|join(" ")'])
        if b.stdout.strip():
            keep.append(line); log(f"QUEUE keep {kind}-{n}: blocked by {b.stdout.strip()}"); continue
        labels = {l["name"] for l in info["labels"]}
        threshold = 85 if kind == "og" and labels & {"priority:1", "priority:2"} else 80
        ok, why = gate(threshold)
        if not ok:
            keep += lines[i:]; log(f"HELD {kind}-{n}: {why}"); break
        cmd = ["./codex-launch.sh"] + opts + [kind, n]
        if DRY:
            log(f"would launch {kind}-{n}: {' '.join(shlex.quote(x) for x in cmd)} ({why})"); launched += 1; continue
        r = sh(cmd, cwd=E, timeout=600)
        open(f"{S}/launch-{kind}-{n}.log", "w").write(r.stdout + r.stderr)
        tail = (r.stdout.strip().splitlines() or ["(no output)"])[-1]
        log(f"LAUNCH {kind}-{n} {' '.join(opts)}: {tail}")
        if r.returncode == 0:
            launched += 1
            track[f"{kind}-{n}"] = {"until": NOW + 86400}
        elif r.returncode == 3 and "usage" in tail:
            keep += lines[i:]; break
        else:
            attention("launch-failed", f"{kind}#{n}", f"codex-launch {' '.join(opts)} -> {tail}")
    if not DRY:
        cur = open(QUEUE).read().splitlines() if os.path.exists(QUEUE) else []
        added = [l for l in cur if l not in lines]  # lines main appended during this tick
        with open(QUEUE + ".new", "w") as f:
            f.write("".join(l + "\n" for l in keep + added))
        os.replace(QUEUE + ".new", QUEUE)

    # 5. Codex usage (aiur usage API when fresh, else the driver's own meter) and open aiur Commands.
    pct, src = None, ""
    try:
        pid = sh(["systemctl", "--user", "show", "ogm-api", "-p", "MainPID", "--value"]).stdout.strip()
        env = dict(x.split("=", 1) for x in open(f"/proc/{pid}/environ").read().split("\0") if "=" in x)
        r = sh(["curl", "-s", "-m", "15", "-H", f"Authorization: Bearer {env['AIUR_API_TOKEN']}", env["AIUR_API_URL"] + "/api/v1/usage"])
        cx = json.loads(r.stdout)["providers"]["codex"]
        if cx.get("freshness") == "fresh":
            pct, src = cx["fields"]["windows"]["codex:primary"]["used_percent"], "aiur usage API"
    except Exception:
        pass
    if pct is None:
        m = re.search(r"used=(\d+)", sh([f"{E}/codex-driver/codex-usage.sh"]).stdout)
        if m:
            pct, src = int(m.group(1)), "codex-usage.sh (aiur codex meter stale)"
    if pct is not None:
        if pct >= 90 and not st.get("usage90"):
            st["usage90"] = True
            attention("codex-usage", "-", f"Codex weekly window at {pct}% ({src}); codex-launch refuses at 98%")
        elif pct < 90:
            st.pop("usage90", None)
    seen = st.setdefault("commands_seen", [])
    for d in CMD_DIRS:
        out = sh(["aiur-main", "commands", "--filter", "open"], cwd=os.path.expanduser(d), timeout=90).stdout
        for line in out.splitlines():
            m = re.match(r"(dec_[0-9a-f]+)\s+(.*)", line)
            if m and m.group(1) not in seen:
                seen.append(m.group(1))
                attention("aiur-command", m.group(1), f"{os.path.basename(os.path.expanduser(d))}: {m.group(2)[:300]}")
    st["commands_seen"] = seen[-500:]

    st["last_tick"] = NOW
    with open(STATE + ".new", "w") as f:
        json.dump(st, f, indent=1)
    os.replace(STATE + ".new", STATE)
    log(f"tick done: load15={l15} running={len(live_units())} launched={launched} queue={len(keep)}")


if __name__ == "__main__":
    main()
