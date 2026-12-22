#!/usr/bin/env bash
set -euo pipefail

# Apply the tracked patches, in order, to a representative copy of the host's launch block. Keep the original
# queue writer and the launch gates in the fixture so their interaction with app intake is tested.
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

cat > "$scratch/fleet-tick.py" <<'PY'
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
PY

for name in app-intake app-wake; do
  patch --batch --silent --fuzz=0 -d "$scratch" -p1 < "$repo/ops/patches/fleet-tick-$name.patch"
done

python3 - "$scratch" <<'PY'
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

root = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("tick", root / "fleet-tick.py")
tick = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tick)

state = root / "state"
state.mkdir()
queue = state / "queue.txt"
tick.S, tick.QUEUE, tick.E = str(state), str(queue), str(state)
tick.STATE, tick.WAKE, tick.WORK_STATE = str(state / "tick.json"), str(state / "app-wake"), str(state / "work-ingest.json")
tick.NOW, tick.MAX_RUNNING, tick.PC, tick.load15 = 0, 8, "fake-pc", lambda: load
tick.REPO = {"og": "example/games", "core": "example/core"}
(state / "nuc-skip.txt").write_text("og31\n44\n")
active = {("og", "32"): 1}
tick.live_units = lambda: active.copy()
logs, launches, thresholds, discoveries = [], [], [], []
tick.log = logs.append
tick.attention = lambda *args: None
tick.CD = str(state / "driver")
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


closed = set()
blockers = {}  # ticket -> the issues GitHub lists as blocking it, as its API returns them


def issue_view(args):
    n = args[2]
    return {"state": "CLOSED" if n in closed else "OPEN", "labels": [{"name": x} for x in labels.get(n, ["agent:todo"])], "comments": []}


tick.gh_json = issue_view


def result(args, code=0, stdout=""):
    return subprocess.CompletedProcess(args, code, stdout, "")


def sh(args, **kwargs):
    if args[0] == "gm":
        assert args == ["gm", "work", "ingest", "--state", tick.WORK_STATE + ".next", "--json"]
        discoveries.append(1)
        if discover_exit is None:
            raise FileNotFoundError("gm")
        if discover_exit == 0:
            Path(args[4]).write_text(f"read {len(discoveries)}")
        return result(args, discover_exit, discover_stdout)
    if args[0] == "ssh":
        return result(args)
    if args[0] == "gh":
        n = args[2].split("/")[-3]
        if n == "18":
            return result(args, code=1)
        # Run the tick's own filter, so a wrong one fails here.
        return subprocess.run(["jq", "-r", args[4]], input=json.dumps(blockers.get(n, [])), capture_output=True, text=True, check=True)
    if args[0] == "./codex-launch.sh":
        launches.append(args[1:])
        if len(launches) == 1:
            # The live writer preserves work the operator appends while a launch is going on.
            with queue.open("a") as out:
                out.write("core 92\n")
        return result(args, stdout="launched")
    raise AssertionError(args)


def act(desc, cmd, **kwargs):
    logs.append(desc)
    if not tick.DRY:
        assert cmd[:3] == ["systemctl", "--user", "stop"], cmd
        stopped.append(cmd[3])
        active.pop(next(key for key, unit in units_on_disk.items() if unit == cmd[3]))
    return result(cmd)


stopped, units_on_disk = [], {}


def running(kind, n):
    active[(kind, n)] = 1
    units_on_disk[(kind, n)] = f"codex-{kind}-{n}-20261222T000000Z"
    folder = Path(tick.CD) / f"{kind}-{n}"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "unit").write_text(units_on_disk[(kind, n)] + "\n")


tick.act = act
tick.sh = sh
# Redirect the remaining absolute host-local bookkeeping file to the scratch fixture.
tick.os.path.expanduser = lambda path: str(state / "claude-next")


def gate(threshold):
    thresholds.append(threshold)
    return memory_ok and load < threshold, f"load={load} gate={threshold} memory={memory_ok}"


tick.gate = gate


def run(lines, candidates, *, dry=False, memory=True, rc=0, load15=80, start=lambda: tick.main()):
    global discover_exit, discover_stdout, memory_ok, load
    queue.write_text("".join(line + "\n" for line in lines))
    discover_stdout = json.dumps({"lines": candidates})
    discover_exit, memory_ok, tick.DRY = rc, memory, dry
    load = load15
    logs.clear()
    stopped.clear()
    launches.clear()
    thresholds.clear()
    start()
    return queue.read_text().splitlines()


blockers["17"] = [{"number": 777, "state": "open", "labels": []}]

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

# After the plan, a real New Game's children start in the order they were filed. The app links every child to the request
# (`request:new-game`) and removes the link when it gives the child a job slot, so a linked child waits.
request = {"number": 40, "state": "open", "labels": [{"name": "request:new-game"}]}
child = todo + ["ogm:planner-child", "priority:1"]
labels.update({"41": child, "42": child, "43": child, "45": child})
blockers.update({"42": [{"number": 41, "state": "open", "labels": []}], "43": [request]})
children = ["og 41", "og 42", "og 43", "og 45"]
assert run([], children, dry=True) == [] and not launches
assert [msg.split(":")[0] for msg in logs if msg.startswith("would launch")] == ["would launch og-41", "would launch og-45"], logs
waiting = run([], children)
assert launches == [["og", "41"], ["og", "45"]], launches
assert waiting == ["core 92", "og 42 --app-intake", "og 43 --app-intake"], waiting
# The first child is done and the app has released the third: both start, still in order.
blockers["42"][0]["state"], blockers["43"] = "closed", []
run(waiting[1:], ["og 42", "og 43"])
assert launches == [["og", "42"], ["og", "43"]], launches
# A closed request releases nothing: a child still linked to it never got a job slot.
blockers["43"] = [{**request, "state": "closed"}]
assert run([], ["og 43"]) == ["og 43 --app-intake"] and not launches
# The worker limit holds children back like any other work.
tick.MAX_RUNNING = 1
assert run([], ["og 41"]) == ["og 41 --app-intake"] and not launches
tick.MAX_RUNNING = 8

# A test game's children are parked: they never start, even from a stale discovery row.
labels["46"] = ["source:app", "agent:parked", "ogm:planner-child"]
labels["47"] = child + ["agent:parked"]
assert run(["og 46 --app-intake"], ["og 46", "og 47"]) == [] and not launches

# Stop in the app closes and labels the ticket. A worker still running on it is stopped; every other worker keeps going,
# including one whose ticket closed for another reason.
for ticket in ("50", "51", "52", "53"):
    running("og", ticket)
labels.update({"50": ["source:app", "agent:cancelled"], "51": ["source:app", "agent:in-progress"],
               "52": ["source:app", "agent:done"], "53": ["agent:cancelled"]})
closed.update({"50", "52", "53"})
run([], [], dry=True)
assert not stopped and any("cancelled in the app" in msg for msg in logs)
run([], [])
assert stopped == ["codex-og-50-20261222T000000Z"], stopped
# Stop pressed while the launcher was still starting the worker.
labels["54"] = todo
launch = sh


def cancelled_during_launch(args, **kwargs):
    if args[0] == "./codex-launch.sh":
        running(*args[-2:])
        closed.add("54")
        labels["54"] = ["source:app", "agent:cancelled", "agent:in-progress"]
    return launch(args, **kwargs)


tick.sh = cancelled_during_launch
run([], ["og 54"])
assert launches == [["og", "54"]] and stopped == ["codex-og-54-20261222T000000Z"], (launches, stopped)
tick.sh = sh
closed.clear()

# A creator's answer to a review reaches the ticket as an app message, and its worker starts again with it (#3313). It goes
# ahead of new work, up to the creators' load limit. A message is handed on once, so its row stays until a worker starts.
def message(n, key="m1"):
    return f"og {n} --resume --note 'New messages from the app ({key}): read them with gm work messages example/games#{n}'"


def note(n):
    return ["--resume", "--note", f"New messages from the app since your last run: read them with gm work messages example/games#{n}", "og", n]


row = "og 60 --resume --app-message"
labels["60"] = ["source:app", "agent:human-review"]
seen_before = Path(tick.WORK_STATE).read_text()
assert run([row, "core 90"], ["og 8", message("60", "m2")]) == ["core 90", "core 92"]
assert launches == [note("60"), ["og", "8"]], launches
assert thresholds == [85, 85, 75], thresholds
assert Path(tick.WORK_STATE).read_text() != seen_before
assert run([], [message("60")], memory=False) == [row] and not launches
labels["60"].append("hold:after-review")
assert run([row], []) == [row] and not launches
labels["60"].pop()
running("og", "60")
assert run([], [message("60")]) == [row] and not launches
del active[("og", "60")]
# Ready again before the message was handed on: one fresh start reads it, with no second run after that.
labels["60"] = todo
assert run([row], ["og 60"]) == ["core 92"]
assert launches == [["og", "60"]], launches
labels["60"] = ["source:app", "agent:human-review"]


def failing_launch(args, **kwargs):
    return result(args, 7, "failed") if args[0] == "./codex-launch.sh" else launch(args, **kwargs)


tick.sh = failing_launch
assert run([], [message("60"), "og 8"]) == [row]
tick.sh = sh


# A tick that dies before it writes the queue leaves its messages to be found again.
def dying_launch(args, **kwargs):
    if args[0] == "./codex-launch.sh":
        raise KeyboardInterrupt
    return launch(args, **kwargs)


tick.sh, seen_before = dying_launch, Path(tick.WORK_STATE).read_text()
try:
    run([], [message("60")])
except KeyboardInterrupt:
    pass
assert Path(tick.WORK_STATE).read_text() == seen_before
tick.sh = sh
# With no record of what was handed on, old messages are only noted: a worker may have answered them already.
Path(tick.WORK_STATE).unlink()
assert run([], [message("60"), "og 8"]) == ["core 92"]
assert launches == [["og", "8"]] and any("og-60 has older messages" in msg for msg in logs), (launches, logs)

# A wake from the API starts app work at once and leaves everything else to the ten-minute tick, in its place.
slept = []


def sleep(seconds):
    clock[0] += seconds
    slept.append(seconds)
    during_sleep()


clock = [1000.0]
tick.time = SimpleNamespace(time=lambda: clock[0], sleep=sleep, strftime=tick.time.strftime, gmtime=tick.time.gmtime)


def wake(lines, candidates, after_sleep=lambda: None, **kwargs):
    global during_sleep
    during_sleep = after_sleep
    clock[0] = 1000.0
    slept.clear()
    discoveries.clear()
    return run(lines, candidates, start=tick.app_wake, **kwargs)


fleet = ["core 90", "og 12 --app-intake", "not a row", "core 91"]
last_tick = json.loads(Path(tick.STATE).read_text())["last_tick"]
assert wake(fleet, ["og 8", message("60")], load15=10) == fleet + ["core 92"]
assert launches == [note("60"), ["og", "8"]] and not slept, launches
assert json.loads(Path(tick.STATE).read_text())["last_tick"] == last_tick  # the tick still reports every worker exit since its own last run
assert "og-8" in json.loads(Path(tick.STATE).read_text())["track"]

# GitHub's list can lag the write that woke it: look once more, then leave it to the tick.
assert wake(fleet, []) == fleet
assert slept == [15] and len(discoveries) == 2 and not launches

# Every place taken: wait for one without asking GitHub again, then start at once.
tick.MAX_RUNNING = 1
running("og", "70")


def finishes_after_a_minute():
    if len(slept) == 4:
        active.clear()


assert wake(fleet, ["og 8"], finishes_after_a_minute) == fleet + ["core 92"]
assert launches == [["og", "8"]] and len(slept) == 4 and len(discoveries) == 2, (launches, slept, discoveries)
running("og", "70")
assert wake(fleet, ["og 8"]) == ["og 8 --app-intake"] + fleet
assert not launches and sum(slept) == 540 and len(discoveries) == 1
active.clear()
tick.MAX_RUNNING = 8

# The load limit holds a wake too, until the load drops.
def load_drops():
    global load
    if len(slept) == 2:
        load = 80


assert wake(fleet, ["og 8"], load_drops, load15=90) == fleet + ["core 92"]
assert launches == [["og", "8"]] and len(slept) == 2 and set(thresholds) == {85}

# A follow-up waiting for its own ticket's run must not delay another creator: a newer wake ends this one, and the path
# unit starts it again.
running("og", "60")
assert wake(fleet, [message("60")], lambda: Path(tick.WAKE).touch()) == [row] + fleet
assert slept == [15] and len(discoveries) == 1 and not launches
Path(tick.WAKE).unlink()
active.clear()

# The PR brake holds new fleet work while too many PRs are open. An edit a creator asked for still starts.
(state / "pr-brake").touch()
labels["8"] = todo
assert run(["core 90"], ["og 8"], load15=10) == ["core 90", "core 92"]
assert launches == [["og", "8"]], launches
(state / "pr-brake").unlink()

# Freeze still prevents a new creator launch.
(state / "freeze-on").touch()
assert run(["core 90"], ["og 8"]) == ["og 8 --app-intake", "core 90"]
assert not launches and not thresholds
print("ok fleet tick app intake")
PY
