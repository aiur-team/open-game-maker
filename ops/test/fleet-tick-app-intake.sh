#!/usr/bin/env bash
set -euo pipefail

# Apply the tracked patches, in order, to a representative copy of the host's launch block. Keep the original
# queue writer and the launch gates in the fixture so their interaction with app intake is tested.
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

cp "$repo/ops/test/fixtures/fleet-tick.py" "$scratch/"

for name in app-intake app-wake cost-stop; do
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
tick.COST_STOPS = str(state / "cost-stops.json")
tick.NOW, tick.MAX_RUNNING, tick.PC, tick.load15 = 0, 8, "fake-pc", lambda: load
tick.REPO = {"og": "example/games", "core": "example/core"}
(state / "nuc-skip.txt").write_text("og31\n44\n")
active = {("og", "32"): 1}
tick.live_units = lambda: active.copy()
logs, launches, thresholds, discoveries = [], [], [], []
tick.log = logs.append
tick.attention = lambda *args: attentions.append(args)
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
read_by_worker = set()  # tickets whose worker has read every app message
messages_exit = 0
attentions = []
blockers = {}  # ticket -> the issues GitHub lists as blocking it, as its API returns them


def issue_view(args):
    n = args[2]
    return {"state": "CLOSED" if n in closed else "OPEN", "labels": [{"name": x} for x in labels.get(n, ["agent:todo"])], "comments": []}


tick.gh_json = issue_view


def result(args, code=0, stdout=""):
    return subprocess.CompletedProcess(args, code, stdout, "")


def sh(args, **kwargs):
    global discover_stdout
    if args[:3] == ["gm", "work", "messages"]:
        assert args[4:] == ["--unread", "--json"] and args[3].startswith("example/games#")
        if messages_exit is None:
            raise FileNotFoundError("gm")
        n = args[3].split("#")[1]
        return result(args, stdout=json.dumps({"messages": [] if n in read_by_worker else [{"key": "m1"}]}), code=messages_exit)
    if args[0] == "gm":
        assert args == ["gm", "work", "ingest", "--state", tick.WORK_STATE + ".next", "--json"]
        discoveries.append(1)
        if discover_exit is None:
            raise FileNotFoundError("gm")
        Path(args[4]).write_text(f"read {len(discoveries)} {discover_stdout}")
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
        # A started ticket is labelled in progress and its message is handed on: gm doesn't list it again.
        if discover_stdout.startswith("{"):
            left = [line for line in json.loads(discover_stdout)["lines"] if line.split()[:2] != args[-2:]]
            discover_stdout = json.dumps({"lines": left})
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


def run(lines, candidates, *, dry=False, memory=True, rc=0, load15=80, raw=None, start=lambda: tick.main()):
    global discover_exit, discover_stdout, memory_ok, load
    queue.write_text("".join(line + "\n" for line in lines))
    discover_stdout = raw or json.dumps({"lines": candidates})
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
assert thresholds == [200, 200, 75], thresholds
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
# App work may use two places over the worker limit (#3756), and no more. One worker runs already.
tick.MAX_RUNNING = 0
assert run([], ["og 41"]) == ["core 92"] and launches == [["og", "41"]], launches
tick.MAX_RUNNING = -1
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
# The same while a worker starts again for a creator's answer.
closed.discard("54")
labels["54"] = ["source:app", "agent:human-review"]
run(["og 54 --resume --app-message"], [])
assert len(launches) == 1 and stopped == ["codex-og-54-20261222T000000Z"], (launches, stopped)
tick.sh = sh
closed.clear()

# A creator's answer to a review reaches the ticket as an app message, and its worker starts again with it (#3313). It goes
# ahead of new work, under the same limits. A message is handed on once, so its row stays until a worker starts.
def message(n, key="m1"):
    return f"og {n} --resume --note 'New messages from the app ({key}): read them with gm work messages example/games#{n}'"


def note(n):
    return ["--resume", "--note", f"New messages from the app since your last run: read them with gm work messages example/games#{n}", "og", n]


row = "og 60 --resume --app-message"
labels["60"] = ["source:app", "agent:human-review"]
seen_before = Path(tick.WORK_STATE).read_text()
assert run([row, "core 90"], ["og 8", message("60", "m2")]) == ["core 90", "core 92"]
assert launches == [note("60"), ["og", "8"]], launches
assert thresholds == [200, 200, 75], thresholds
assert Path(tick.WORK_STATE).read_text() != seen_before
assert run([], [message("60")], memory=False) == [row] and not launches
for hold in ("hold", "hold:after-review", "pc:queued", "agent:paused", "agent:parked", "agent:cancelled"):
    labels["60"].append(hold)
    assert run([row], []) == [row] and not launches, hold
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


# A failed launch tries again twice, then asks the Executor instead of holding first place forever.
tick.sh = failing_launch
attentions.clear()
assert run([], [message("60"), "og 8"]) == [row]
assert run([row], []) == [row]
assert run([row], []) == []
assert [a for a in attentions if a[0] == "app-message"][0][1] == "og#60", attentions
tick.sh = sh

# A message can land while a run is starting, and that run reads it. Its row must not start a second run (#3313).
read_by_worker.add("60")
assert run([row, "og 60 --resume"], [], load15=10) == ["core 92"]
assert launches == [["--resume", "og", "60"]], launches
read_by_worker.clear()
for messages_exit in (1, None):  # the API is down or gm is missing: ask again next time
    assert run([row], []) == [row] and not launches
messages_exit = 0
# The run a message starts also reads the Executor's comments, so it does a PR requeue's work. A note is kept.
requeue = "og 60 --no-prepare --resume --force"
noted = "og 60 --resume --note 'Kevin asked for this'"
assert run([requeue, noted], [message("60")]) == [noted, "core 92"]
assert launches == [note("60")], launches

# Another coordinator's ticket never starts here. The Executor hears about the message, because it is not found again.
for owned in (["own:pc"], []):
    labels["60"] += owned
    (state / "my-cloud-skip.txt").write_text("" if owned else "og60")
    attentions.clear()
    assert run([], [message("60")]) == [] and not launches
    assert [a[:2] for a in attentions] == [("app-message", "og#60")], attentions
    assert attentions[0][2].endswith("example/games#60 --unread")  # looking must not mark them read
    labels["60"] = ["source:app", "agent:human-review"]
(state / "my-cloud-skip.txt").unlink()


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
# So does a failed or garbled read of GitHub.
for broken in ({"rc": 1}, {"raw": "not json"}):
    assert run(["core 90"], [], memory=False, **broken) == ["core 90"]
    assert Path(tick.WORK_STATE).read_text() == seen_before, broken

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
assert launches == [note("60"), ["og", "8"]], launches
assert json.loads(Path(tick.STATE).read_text())["last_tick"] == last_tick  # the tick still reports every worker exit since its own last run
assert "og-8" in json.loads(Path(tick.STATE).read_text())["track"]

# GitHub's list can lag the write that woke it: look once more, then leave it to the tick. Another creator's ticket that
# starts or waits on the first look doesn't replace the second.
assert wake(fleet, []) == fleet
assert slept == [15] and len(discoveries) == 2 and not launches


def og_9_appears():
    global discover_stdout
    if len(slept) == 1:
        discover_stdout = json.dumps({"lines": ["og 9"]})


labels["9"] = todo
assert wake(fleet, ["og 8"], og_9_appears) == fleet + ["core 92"]
assert launches == [["og", "8"], ["og", "9"]], launches

# Every place taken, the two extra ones too: wait for one without asking GitHub again, then start at once. A manual row for
# the ticket counts as app work here as well, or the wait would end in a pass that can't start it, over and over.
tick.MAX_RUNNING = -1
running("og", "70")


def finishes_after_a_minute():
    if len(slept) == 4:
        active.clear()


assert wake(fleet, ["og 8"], finishes_after_a_minute) == fleet + ["core 92"]
assert launches == [["og", "8"]] and len(slept) == 4 and len(discoveries) == 3, (launches, slept, discoveries)
tick.MAX_RUNNING = 0
running("og", "70")
assert wake(["og 8 --note 'manual note'"], ["og 8"]) == ["core 92"]
assert launches == [["--note", "manual note", "og", "8"]], launches
tick.MAX_RUNNING = -1
assert wake(fleet, ["og 8"]) == ["og 8 --app-intake"] + fleet
assert not launches and sum(slept) == 540 and len(discoveries) == 2
active.clear()
tick.MAX_RUNNING = 8


# Low memory holds a wake too, until there is enough. High load doesn't (#3756).
def memory_frees():
    global memory_ok
    memory_ok = len(slept) == 2


assert wake(fleet, ["og 8"], memory_frees, memory=False, load15=120) == fleet + ["core 92"]
assert launches == [["og", "8"]] and len(slept) == 2 and set(thresholds) == {200}, (launches, slept)

# A follow-up waiting for its own ticket's run must not delay another creator: a newer wake ends this one, and the path
# unit starts it again.
running("og", "60")
assert wake(fleet, [message("60")], lambda: Path(tick.WAKE).touch()) == [row] + fleet
assert slept == [15] and len(discoveries) == 2 and not launches
Path(tick.WAKE).unlink()
active.clear()

# The PR brake and the freeze hold back our own new work. A request a creator made in the app still starts (#3756).
labels["8"] = todo
for hold in ("pr-brake", "freeze-on"):
    (state / hold).touch()
    assert run(["core 90"], ["og 8"], load15=10) == ["core 90", "core 92"], hold
    assert launches == [["og", "8"]], launches
    (state / hold).unlink()

# While an admin has stopped the agents, no row starts and every row stays; they start once the agents are back (#3721).
stops = Path(tick.COST_STOPS)
for written in ('{"stopped":["agents"]}', "half a fi"):
    stops.write_text(written)
    assert run(["core 90"], ["og 8"], load15=10) == ["og 8 --app-intake", "core 90"], written
    assert not launches and any("STOPPED by an admin" in msg for msg in logs), (launches, logs)
    assert wake(fleet, ["og 8"], load15=10) == ["og 8 --app-intake"] + fleet and not launches
stops.write_text('{"stopped":["netlify"]}')
assert run(["og 8 --app-intake", "core 90"], [], load15=10) == ["core 92"]
assert launches == [["og", "8"], ["core", "90"]], launches

# The path unit, the API and the tick must name one file, and the service's flag must reach the app-only pass.
source = (root / "fleet-tick.py").read_text()
assert 'WAKE = f"{CD}/app-wake"' in source and 'CD = os.path.expanduser("~/.local/state/ogm/codex-driver")' in source
entry = source[source.index('if __name__ == "__main__":'):]
for argv, expected in ((["tick", "--app"], ["app"]), (["tick"], ["main"])):
    ran = []
    exec(entry, {"__name__": "__main__", "sys": SimpleNamespace(argv=argv), "app_wake": lambda: ran.append("app"), "main": lambda: ran.append("main")})
    assert ran == expected, ran
print("ok fleet tick app intake")
PY
