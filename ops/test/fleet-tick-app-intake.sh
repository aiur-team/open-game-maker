#!/usr/bin/env bash
set -euo pipefail

# Apply the tracked patch to a representative copy of the host's launch block. Keep the original
# queue writer and the launch gates in the fixture so their interaction with app intake is tested.
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

cat > "$scratch/fleet-tick.py" <<'PY'
import fcntl, json, os, re, shlex, time

def gh_json(args):
    r = sh(["gh"] + args)
    return json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else None


def main():
    lk = open(f"{S}/fleet-tick{'.dry' if DRY else ''}.lock", "w")
    fcntl.flock(lk, fcntl.LOCK_EX)
    units = live_units()
    track = {}
    qlines = [line for line in open(QUEUE).read().splitlines() if line.strip()]
    top, end = [], []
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

PY

patch --batch --silent --fuzz=0 -d "$scratch" -p1 < "$repo/ops/patches/fleet-tick-app-intake.patch"

python3 - "$scratch" <<'PY'
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

root = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("tick", root / "fleet-tick.py")
tick = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tick)

state = root / "state"
state.mkdir()
queue = state / "queue.txt"
tick.S, tick.QUEUE, tick.E = str(state), str(queue), str(state)
tick.NOW, tick.MAX_RUNNING, tick.PC = 0, 8, "fake-pc"
tick.REPO = {"og": "example/games", "core": "example/core"}
tick.skip = {"og31", "44"}
active = {("og", "32"): 1}
tick.live_units = lambda: active.copy()
logs, launches, thresholds = [], [], []
tick.log = logs.append
tick.attention = lambda *args: None
tick.backend_for = lambda *args: "codex"

todo = ["source:app", "agent:todo", "agent:queued"]
labels = {
    "5": todo,
    "8": todo,
    "11": ["source:app", "agent:todo", "agent:parked"],
    "12": ["source:app", "agent:parked"],
    "13": todo + ["hold:review"],
    "14": todo + ["pc:queued"],
    "15": ["agent:todo"],  # source label removed after discovery
    "17": todo,
    "18": todo,
}


def issue_view(args):
    n = args[2]
    return {"state": "OPEN", "labels": [{"name": x} for x in labels.get(n, ["agent:todo"])], "comments": []}


tick.gh_json = issue_view


def result(args, code=0, stdout=""):
    return subprocess.CompletedProcess(args, code, stdout, "")


def sh(args, **kwargs):
    if args[0] == "gm":
        assert args == ["gm", "work", "ingest", "--ready-only", "--json"]
        if discover_exit is None:
            raise FileNotFoundError("gm")
        return result(args, discover_exit, discover_stdout)
    if args[0] == "ssh":
        return result(args)
    if args[0] == "gh":
        n = args[2].split("/")[-3]
        if n == "17":
            return result(args, stdout="777")
        if n == "18":
            return result(args, code=1)
        return result(args)
    if args[0] == "./codex-launch.sh":
        launches.append(args[1:])
        if len(launches) == 1:
            # The live writer preserves work the operator appends while a launch is going on.
            with queue.open("a") as out:
                out.write("core 92\n")
        return result(args, stdout="launched")
    raise AssertionError(args)


tick.sh = sh
# Redirect the remaining absolute host-local bookkeeping file to the scratch fixture.
tick.os.path.expanduser = lambda path: str(state / "claude-next")


def gate(threshold):
    thresholds.append(threshold)
    return memory_ok and load < threshold, f"load={load} gate={threshold} memory={memory_ok}"


tick.gate = gate


def run(lines, candidates, *, dry=False, memory=True, rc=0, load15=80):
    global discover_exit, discover_stdout, memory_ok, load
    queue.write_text("".join(line + "\n" for line in lines))
    discover_stdout = json.dumps({"lines": candidates})
    discover_exit, memory_ok, tick.DRY = rc, memory, dry
    load = load15
    logs.clear()
    launches.clear()
    thresholds.clear()
    tick.main()
    return queue.read_text().splitlines()


# New planner and change work take priority over a blocked regular row. Preserve existing options,
# deduplicate matching rows, skip running/owned and malformed rows, and reject stale/held app tickets.
manual = "og 5 --note 'manual note'"
original = ["core 90", "og 5 --app-intake", manual, manual, "og 5", "og 5 --resume", "og 12 --app-intake", "core 91"]
candidates = ["og 5", "og 8", "og 8", "og 11", "og 13", "og 14", "og 15", "og 17", "og 18",
              "og 31", "og 32", "core 44", "og 0", "og 19 --force", "invalid"]
remaining = run(original, candidates)
assert launches == [["--note", "manual note", "og", "5"], ["og", "8"]], launches
assert thresholds == [85, 85, 75], thresholds
# The resume follow-up remains, alongside app work with open blockers or failed dependency reads.
# The regular gate stops the loop before inspecting the stale line below it.
assert remaining == ["og 5 --resume", "og 17 --app-intake", "og 18 --app-intake", "core 90",
                     "og 12 --app-intake", "core 91", "core 92"], remaining
assert any("app dependency read failed" in msg for msg in logs)
assert any("blocked by 777" in msg for msg in logs)

# With the memory gate closed, discovery still creates durable queue rows. Repeated ticks add no duplicates.
held = run(["core 90"], ["og 8"], memory=False)
assert held == ["og 8 --app-intake", "core 90"]
assert run(held, ["og 8"], memory=False) == held
assert not launches

# Discovery provenance survives a held tick. If an issue loses its source label before the next tick,
# the persisted marker prevents it being launched as ordinary fleet work.
labels["8"] = ["agent:todo"]
assert run(held, [], load15=50) == ["core 92"]
assert launches == [["core", "90"]], launches
labels["8"] = todo

# The dry tick evaluates app work without writing the queue or launching codex.
assert run(["core 90"], ["og 8"], dry=True) == ["core 90"]
assert not launches and any("would launch og-8" in msg for msg in logs)

# A failed or missing scanner leaves queue handling intact. Recheck persisted app intake rows.
for failure in (1, None):
    assert run(["og 12 --app-intake", "core 90"], [], rc=failure) == ["core 90"]
    assert any("APP INTAKE failed" in msg for msg in logs)
    assert any("no longer ready" in msg for msg in logs)

# A plain manual or PR requeue row still launches an app ticket in rework. Only the marked old
# discovery row is stale, and the manual launch carries the original options.
labels["12"] = ["source:app", "agent:rework"]
assert run(["og 12 --app-intake", "og 12"], [], load15=50) == ["core 92"]
assert launches == [["og", "12"]], launches
assert thresholds == [75], thresholds

# A ticket another coordinator claimed never launches here, even when the app filed it and it is ready.
labels["20"], labels["21"] = todo + ["own:pc"], todo + ["own:nuc"]
assert run([], ["og 20", "og 21"]) == ["core 92"]
assert launches == [["og", "21"]], launches
assert any("claimed by own:pc" in msg for msg in logs)

# A New Game stops at its plan. A planner child the app labelled ready is dropped; an operator's row still launches it.
labels["22"] = todo + ["ogm:planner-child"]
assert run([], ["og 22"]) == [] and not launches
assert any("only a manual row launches it" in msg for msg in logs)
assert run(["og 22"], ["og 22"], load15=50) == ["core 92"]
assert launches == [["og", "22"]] and thresholds == [75], (launches, thresholds)

# Freeze still prevents a new creator launch.
(state / "freeze-on").touch()
assert run(["core 90"], ["og 8"]) == ["og 8 --app-intake", "core 90"]
assert not launches and not thresholds
print("ok fleet tick app intake")
PY
