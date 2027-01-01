#!/usr/bin/env python3
"""agent-pick.py <meters dir> [--backend claude|codex] [label...]: which agent a new task gets (#5123).

Reads the rules an admin set in the app under Settings > Agents (the API writes the file, services/api/src/energy/
agent-rules.ts) and prints `<backend> <login> <model> <effort>` for the worker launcher; `-` leaves that part to the
launcher. Prints nothing when no rules were set, or when they cannot be read: the launcher then works as it always did.
Exit 3 when every agent that is on is at its limit. --backend keeps a task on the agent that already has it.

The size is the task's `complexity:1..5` label, else 3. How to pick:
  priority  the first agent in the order that is under its limit; the launcher takes turns with its logins
  balance   the same, on the login used least this week
  headroom  whatever has most left in its tightest window; one without a reading counts as unused, since a run renews it
The meters are the launcher's own: claude-usage.sh <config dir> and codex-usage.sh, exit 1 at the limit, 3 no reading.
"""
import json
import os
import re
import subprocess
import sys

HOME = os.path.expanduser("~")
RULES = os.environ.get("OGM_AGENT_RULES_FILE") or f"{HOME}/.local/share/ogm/agent-rules.json"
LOGINS = {"default": f"{HOME}/.claude", "second": f"{HOME}/.claude-2"}
# Codex takes no family names. Claude Code does; `opus` stays with the launcher, which names the one in use.
MODELS = {"opus": "-", "sol": "gpt-6.2-sol", "terra": "gpt-6.1-terra"}


def meter(*command):
    """(at its limit, share used this week, share used of the tightest window); None is unknown."""
    done = subprocess.run(command, capture_output=True, text=True)
    used = {k: float(v) for k, v in re.findall(r"\b(five_hour|seven_day|used)=([\d.]+)", done.stdout)}
    week = used.get("seven_day", used.get("used"))
    return done.returncode == 1, week, max(used.values(), default=None)


def logins(meters, backend):
    if backend == "codex":
        return [("-", *meter(f"{meters}/codex-usage.sh"))]
    return [(name, *meter(f"{meters}/claude-usage.sh", folder)) for name, folder in LOGINS.items()]


def pick(rules, meters, size, only=None):
    routes = {route.split(":")[0]: route.split(":") for route in rules["routing"][size]}
    how = rules["account_selection"]
    free = []
    for backend in [only] if only else rules["priority"]:
        usable = [(backend, *login) for login in logins(meters, backend) if not login[1]]
        free += usable
        if usable and how != "headroom":
            break
    if not free:
        return None
    if how == "priority":
        backend, login = free[0][0], "-"
    else:
        reading = 3 if how == "balance" else 4
        backend, login = min(free, key=lambda one: one[reading] or 0)[:2]
    _, model, *effort = routes[backend]
    return backend, login, MODELS.get(model, model), effort[0] if effort else "-"


def main():
    meters, *rest = sys.argv[1:]
    only = None
    if rest[:1] == ["--backend"]:
        only, rest = rest[1], rest[2:]
    try:
        with open(RULES) as file:
            rules = json.load(file)
    except FileNotFoundError:
        return 0
    except (OSError, ValueError) as error:
        print(f"agent rules not read: {error}", file=sys.stderr)
        return 0
    size = next((label[-1] for label in rest if re.fullmatch(r"complexity:[1-5]", label)), "3")
    chosen = pick(rules, meters, size, only)
    if chosen is None:
        return 3
    print(*chosen)
    return 0


if __name__ == "__main__":
    sys.exit(main())
