"""fleet-tick (fixture)
Queue line: `<og|core> <ticket> [codex-launch options]`, e.g. `core 2711 --no-prepare --resume --force --note "..."`.
Inbox line: `<UTC> <kind> <ticket/pr> <detail>` in exec-attention.txt. Log: fleet-tick.log.
DRY=1: decide and log `DRY would ...`, change nothing, inbox lines go to exec-attention.dry.txt, state to fleet-tick.dry.json.
"""
import calendar, fcntl, glob, json, os, re, shlex, subprocess, time

S = os.path.expanduser("~/.local/state/ogm/scratch")
E = os.path.expanduser("~/.aiur/repo/its-everdred/open-game-maker-2000/executor")
CD = os.path.expanduser("~/.local/state/ogm/codex-driver")
DRY = os.environ.get("DRY") == "1"
STATE = f"{S}/fleet-tick{'.dry' if DRY else ''}.json"
LOG = f"{S}/fleet-tick.log"
NOW = time.time()


def urgency(kind, n):
    """0 = needed for the MVP, 1 = priority:1, 2 = the rest. 12-20: pausing the newest stopped core 3546, which Kevin had just said not to block."""
    info = gh_json(["issue", "view", n, "-R", REPO[kind], "--json", "labels"])
    labels = {l["name"] for l in (info or {}).get("labels", [])}
    if info is None or any(l.startswith("mvp-") for l in labels):
        return 0
    return 1 if "priority:1" in labels else 2


def gh_json(args):
    r = sh(["gh"] + args)
    return json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else None


def main():
    lk = open(f"{S}/fleet-tick{'.dry' if DRY else ''}.lock", "w")
    fcntl.flock(lk, fcntl.LOCK_EX)
    st = json.load(open(STATE)) if os.path.exists(STATE) else {}
    track = st.setdefault("track", {})  # "kind-n" -> {"pr_head": {pr: sha}, "until": epoch}
    units = live_units()
    l15 = load15()

    qlines = [l for l in (open(QUEUE).read().splitlines() if os.path.exists(QUEUE) else []) if l.strip()]
    queued = {tuple(l.split()[:2]) for l in qlines}
    skip = set()
    for f in ("pc/cloud-owned.txt", "my-cloud-skip.txt", "nuc-skip.txt"):
        if os.path.exists(f"{S}/{f}"):
            skip |= set(open(f"{S}/{f}").read().split())
    rq_seen = st.setdefault("requeue_seen", {})  # "kind#pr" -> "sha reason"
    top, end, cands = [], [], []
    if (top or end) and not DRY:
        six = {" ".join(l.split()[:2]) for l in open(f"{S}/kevin-six.txt") if l.strip()} if os.path.exists(f"{S}/kevin-six.txt") else set()  # 12-21 Kevin's six app priorities stay ahead of every requeue
        cut = max([i + 1 for i, l in enumerate(qlines) if l.split()[:2] and " ".join(l.split()[:2]) in six] or [0])
        open(QUEUE, "w").write("".join(l + "\n" for l in qlines[:cut] + top + qlines[cut:] + end))

    # 4. Launch from the queue while the gate passes.
    lines = [l for l in (open(QUEUE).read().splitlines() if os.path.exists(QUEUE) else []) if l.strip()]
    keep, launched = [], 0
    pc_live = None
    for i, line in enumerate(lines):
        try:
            parts = shlex.split(line)
        except ValueError:  # an unbalanced quote crashed every tick 12-16 22:20Z-12-17 02:00Z and idled the NUC
            parts = []
        if len(parts) < 2 or parts[0] not in REPO or not parts[1].isdigit():
            log(f"QUEUE bad line dropped: {line}")
            continue
        kind, n, opts = parts[0], parts[1], parts[2:]
        if len(live_units()) + (launched if DRY else 0) >= MAX_RUNNING:
            keep += lines[i:]; log(f"FULL {MAX_RUNNING} running; {len(lines) - i} queued"); break
        if (kind, n) in units and "--resume" in opts:  # a follow-up run: new notes are on the ticket, start it when this run ends
            keep.append(line); log(f"QUEUE keep {kind}-{n}: running, its follow-up waits"); continue
        if (kind, n) in units:
            log(f"QUEUE drop {kind}-{n}: already running on the NUC"); continue
        if (f"og{n}" if kind == "og" else n) in skip or f"{kind}{n}" in skip:
            log(f"QUEUE drop {kind}-{n}: cloud-owned or nuc-skip"); continue
        top = {" ".join(l.split()[:2]) for l in open(f"{S}/kevin-six.txt") if l.strip()} if os.path.exists(f"{S}/kevin-six.txt") else set()
        if os.path.exists(f"{S}/pr-brake") and "--resume" not in opts and f"{kind} {n}" not in top:  # 12-21: too many open PRs, finish those first (pr-backlog.py)
            keep.append(line); log(f"QUEUE keep {kind}-{n}: PR brake on, only PR work and Kevin's priorities launch"); continue
        if os.path.exists(f"{S}/freeze-on") and "--resume" not in opts:
            keep.append(line); log(f"QUEUE keep {kind}-{n}: freeze on, only --resume drain lines launch"); continue
        info = gh_json(["issue", "view", n, "-R", REPO[kind], "--json", "state,labels,comments"])
        if info is None:
            keep.append(line); log(f"QUEUE keep {kind}-{n}: issue read failed"); continue
        if info["state"] != "OPEN":
            log(f"QUEUE drop {kind}-{n}: closed"); continue
        own = [l["name"] for l in info["labels"] if l["name"].startswith("own:")]
        if own and "own:nuc" not in own:  # 12-21: one claim label per ticket across the NUC, the PC and both clouds
            log(f"QUEUE drop {kind}-{n}: claimed by {own[0]}"); continue
        if any("worker is on this ticket on the PC" in c["body"] and c.get("createdAt", "") > time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 172800)) for c in info["comments"]):  # 12-21: only a claim from the last 2 days counts; old PC claims held 2882 after the PC stopped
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
        threshold = 78 if kind == "og" and labels & {"priority:1", "priority:2"} else 75  # 12-21: was 56/52; workers are capped at 3 cores each and 8 together
        ok, why = gate(threshold)
        if not ok:
            keep += lines[i:]; log(f"HELD {kind}-{n}: {why}"); break
        cmd = ["./codex-launch.sh"] + opts + [kind, n]
        if DRY:
            log(f"would launch {kind}-{n}: {' '.join(shlex.quote(x) for x in cmd)} ({why})"); launched += 1; continue
        open(os.path.expanduser("~/.local/state/ogm/codex-driver/claude-next"), "w").write("default\n")  # Use the configured session.
        be = backend_for(kind, n, opts)
        r = sh(cmd, cwd=E, timeout=600, env=dict(os.environ, OGM_WORKER_BACKEND=be, CLAUDE_USAGE_MAX=os.environ.get("CLAUDE_USAGE_MAX", "96")))
        open(f"{S}/launch-{kind}-{n}.log", "w").write(r.stdout + r.stderr)
        tail = (r.stdout.strip().splitlines() or ["(no output)"])[-1]
        log(f"LAUNCH {kind}-{n} [{be}] {' '.join(opts)}: {tail}")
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
            first = [l for l in added if cur.index(l) < min([cur.index(k) for k in lines if k in cur] or [len(cur)])]  # put at the top during this tick: stays at the top (12-20: 3546 sank to last)
            f.write("".join(l + "\n" for l in first + keep + [l for l in added if l not in first]))
        os.replace(QUEUE + ".new", QUEUE)

    # 5. Codex usage (aiur usage API when fresh, else the driver's own meter) and open aiur Commands.
    pct, src = None, ""
    seen = st.setdefault("commands_seen", [])
    st["commands_seen"] = seen[-500:]

    st["last_tick"] = NOW
    with open(STATE + ".new", "w") as f:
        json.dump(st, f, indent=1)
    os.replace(STATE + ".new", STATE)
    log(f"tick done: load15={l15} running={len(live_units())} launched={launched} queue={len(keep)}")


if __name__ == "__main__":
    main()
