#!/usr/bin/env bash
# codex-usage.sh [CODEX_HOME]: the Codex weekly-window meter, freshest reading across every machine on the account.
# Sources: the NUC rollouts under CODEX_HOME/sessions, plus the PC's ~/.codex/sessions over ssh (same account;
# CODEX_USAGE_PC=<ssh target>, default <pc-ssh-target>, empty to skip; unreachable is noted, not fatal).
# The meter is account-wide, so a host whose workers make no calls never sees the other host's usage (12-12: NUC 12 %
# from 08:10Z while the PC read 20 % at 09:07Z). Within one window the highest used_percent wins.
# Prints `codex used=<pct> window=<min> resets=<ISO> at=<reading time> age=<min>m from=<host> balance=<credits>`.
# Exit 0 under CODEX_USAGE_MAX (default 98), 1 at or over it, or when prepaid credits are being consumed (balance
# below the highest balance seen, kept in ~/.local/state/ogm/codex-driver/credits-high; or rate_limit_reached_type
# set), 3 when no reading is found.
CH=${1:-$HOME/.aiur/accounts/codex/gamebuilder}; MAX=${CODEX_USAGE_MAX:-98}
PC=${CODEX_USAGE_PC-<pc-ssh-target>}
HIGH=$HOME/.local/state/ogm/codex-driver/credits-high
READ='
import json, sys, glob, os
root, n = os.path.expanduser(sys.argv[1]), int(sys.argv[2])
files = sorted(glob.glob(f"{root}/*/*/*/rollout-*.jsonl"), key=os.path.getmtime, reverse=True)[:n]
for f in files:
    with open(f, "rb") as h:
        h.seek(0, 2); h.seek(max(0, h.tell() - 1048576))
        last = None
        for line in h:
            if b"\"rate_limits\"" in line: last = line
    if not last: continue
    try:
        d = json.loads(last); rl = d["payload"]["rate_limits"]
        if rl: print(json.dumps({"ts": d.get("timestamp"), "rl": rl, "src": f}))
    except Exception: pass
'
{
  python3 -c "$READ" "$CH/sessions" 8 | sed 's/^/nuc /'
  if [ -n "$PC" ]; then
    out=$(timeout 25 ssh -o ConnectTimeout=5 -o BatchMode=yes "$PC" python3 - '~/.codex/sessions' 4 <<<"$READ" 2>/dev/null)
    if [ -n "$out" ]; then sed 's/^/pc /' <<<"$out"; else echo "pc-unreachable"; fi
  fi
} | python3 -c '
import json, sys, time, datetime, os
mx, high_f = float(sys.argv[1]), sys.argv[2]
rows, notes = [], []
for line in sys.stdin:
    host, _, rest = line.strip().partition(" ")
    if host == "pc-unreachable": notes.append("pc unreachable, NUC only"); continue
    try: r = json.loads(rest)
    except Exception: continue
    rl = r["rl"]; win = [w for w in (rl.get("primary"), rl.get("secondary")) if w]
    w = next((w for w in win if w.get("window_minutes") == 10080), win[0] if win else None)
    if not w or not r.get("ts"): continue
    ts = datetime.datetime.fromisoformat(r["ts"].replace("Z", "+00:00")).timestamp()
    rows.append(dict(host=host, ts=ts, used=float(w.get("used_percent") or 0), rs=int(w.get("resets_at") or 0),
                     win=w.get("window_minutes"), bal=(rl.get("credits") or {}).get("balance"),
                     reached=rl.get("rate_limit_reached_type"), src=r["src"]))
if not rows:
    print("codex used=? (no rate_limits in the newest rollouts on any host)" + "".join(f" [{n}]" for n in notes)); sys.exit(3)
now = time.time()
fresh = max(rows, key=lambda r: r["ts"])
same = [r for r in rows if r["rs"] == fresh["rs"]]
top = max(same, key=lambda r: (r["used"], r["ts"]))
used, note = top["used"], ""
if fresh["rs"] and fresh["rs"] < now: used, note = 0.0, " (window reset since this reading)"
iso = datetime.datetime.fromtimestamp(fresh["rs"], datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ") if fresh["rs"] else "?"
at = datetime.datetime.fromtimestamp(top["ts"], datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
over = used >= mx
bal = fresh["bal"]
try: bal_f = float(bal)
except (TypeError, ValueError): bal_f = None
spend = ""
if bal_f is not None:
    try: high = float(open(high_f).read().strip())
    except Exception: high = None
    if high is None or bal_f > high:
        os.makedirs(os.path.dirname(high_f), exist_ok=True); open(high_f, "w").write(f"{bal_f}\n")
    elif bal_f < high: spend = f" CREDITS BEING SPENT: balance {bal_f:g} < {high:g} seen before"
if fresh["reached"]: spend += " LIMIT REACHED: " + str(fresh["reached"])
age = int((now - top["ts"]) / 60)
tail = "".join(" [" + n + "]" for n in notes)
print(f"codex used={used:g} window={top["win"]} resets={iso} at={at} age={age}m from={top["host"]} balance={bal}{note}{spend} source={top["src"]}{tail}")
sys.exit(1 if over or spend else 0)
' "$MAX" "$HIGH"
