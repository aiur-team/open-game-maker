#!/usr/bin/env bash
# file-ticket.sh [--pc|--hold] <repo-dir> <title> <body-file> [label ...]
# --pc: a core ticket for the PC Executor (Kevin 2026-11-20: PC owns non-game tickets): labels pc:queued + pc:todo, no NUC --todo.
# Creates an issue with agent:queued plus the labels, then runs `--todo` until the issue carries agent:todo
# (a --todo right after create sometimes answers "queued 0": 476/478/480, 2026-11-15). Prints the URL; ends `exit=<n> file-ticket`.
set -u
here=$(cd "$(dirname "$0")" && pwd)
pc=0; [ "${1:-}" = --pc ] && { pc=1; shift; }
hold=0; [ "${1:-}" = --hold ] && { hold=1; shift; }   # --hold: file without --todo (awaits Kevin's approval; #1282 had to bypass this script, 2026-11-23)
dir=$1 title=$2 body=$3; shift 3
body=$(realpath -e -- "$body") || exit 2   # resolve before the cd below: a relative body path filed #1884 with an empty body (2026-12-03)
# core #1627: skills load from role labels, so route the ask when the caller named no role:* label (OG #1182 shipped plain UI
# unlabelled). `gm skills route` reads the capability table (skills/gm-core/references/capabilities.json); title only, since
# long bodies over-match. Unknown labels are dropped below; a route failure or no match files the ticket as given.
if ! printf '%s\n' "$@" | grep -q '^role:'; then
  routed=$(cd /tmp && timeout 60 gm skills route "$title" 2>/dev/null | head -1)
  [ -n "$routed" ] && { echo "note: routed labels $routed (gm skills route)"; set -- "$@" $routed; }
fi
# A phase:* label routes gm-prototype (core #830); a mapped skill that is missing blocks dispatch, so drop it until the skill is on core main.
ladder=0; [ -f /home/orangekid/ogm-stack/skills/gm-prototype/SKILL.md ] && ladder=1   # workspaces copy skills from the stack checkout (materialize-workspace.sh), which auto-update moves after core main
args=(--label agent:queued); for l in "$@"; do case "$l" in phase:*) [ $ladder = 1 ] || { echo "note: $l dropped (gm-prototype not on core main yet)"; continue; };; esac; args+=(--label "$l"); done
cd "$dir" || exit 2
# An unknown label fails `gh issue create` outright (role:audio, game:core on 2026-12-02): drop it with a note instead.
known=$(gh label list --limit 1000 --json name --jq '.[].name' 2>/dev/null)
if [ -n "$known" ]; then a2=(); for x in "${args[@]}"; do [ "$x" = --label ] && continue; grep -qxF -- "$x" <<<"$known" && a2+=(--label "$x") || echo "note: label $x does not exist here, dropped"; done; args=("${a2[@]}"); fi
# aiur's DesignGate (#8325/#8331, live since 50766c8d4) holds every role:ui/area:ui todo ticket without a `Design:` body line and
# design:approved; Kevin's four UI asks sat 6 h on it unseen (2026-12-01). Link the approved design (core) or the ticket's own mock round (games).
# 12-08: a ticket waiting on an Executor design pass (hold:executor-design) is never auto-approved: Kevin approves it
# after his look (core #2155/#2156/#2157 dispatched before any design existed).
if printf '%s\n' "$@" | grep -qxF 'hold:executor-design'; then :
elif printf '%s\n' "$@" | grep -qxE 'role:ui|area:ui' && ! grep -qE '^Design:[[:space:]]*[^[:space:]]' "$body"; then
  b2=$(mktemp); cp "$body" "$b2"
  # Games (Kevin 2026-12-05: the mock gates apply "only [to] prototypes that have mocks already"): a UI ticket with no
  # approved mock dispatches at once. A ticket that has one is filed with its own `Design: <mock or artboard>` line plus
  # role:design + design:approved, and only those meet the parity card gate (review-all-build.py parity_gate).
  case "$dir" in *open-games*) printf '\nDesign: none (no approved mock for this screen; build from the game'"'"'s current UI; the parity gate does not apply)\n' >> "$b2"; args+=(--label design:approved);;
    *) printf '\nDesign: https://claude.ai/artifact/M2cJ3xA4665QVqc26Tgsgz (consolidated canvas "OGM app: full UX", the target since Kevin 2026-12-14; name the artboards, never one on its Archive page, see docs/design/ux-canvas/prototype-map.md). The glass design (https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM) stays the style reference for tokens and components.\n' >> "$b2"; args+=(--label design:approved);; esac
  body=$b2
elif printf '%s\n' "$@" | grep -qxE 'role:ui|area:ui'; then
  args+=(--label design:approved)  # 12-06: a body with its own Design: line still needs the label (core#2110 sat at the gate)
fi
# Stale-work audit 2026-12-15 (Kevin: "worried we're doing duplicate outdated work"; docs/research/2026-12-15-stale-work-audit.md):
# search open and closed tickets for the same subject before filing. An OPEN ticket with a near-identical title refuses
# the filing (extend that one; FILE_TICKET_ALLOW_DUP=1 overrides); closed matches are appended to the body as
# "Prior work (searched at filing)" so the worker's Step 0 relevance check starts from them.
prior=$(TITLE="$title" python3 - <<'PY' 2>/dev/null
import difflib, json, os, re, subprocess
t = os.environ['TITLE']; norm = lambda x: re.sub(r'[^a-z0-9 ]', '', x.lower())
stop = {'the', 'and', 'for', 'with', 'from', 'into', 'game', 'games', 'one', 'all', 'new', 'make', 'add', 'its', 'not'}
words = [w for w in norm(t).split() if len(w) > 3 and w not in stop][:5]
seen = {}
for q in ([' '.join(words)] if words else []) + ([' '.join(words[:2])] if len(words) > 2 else []):
    p = subprocess.run(['gh', 'issue', 'list', '--state', 'all', '--limit', '8', '--search', q + ' in:title', '--json', 'number,title,state'],
                       capture_output=True, text=True, timeout=60)
    for i in json.loads(p.stdout or '[]'):
        seen[i['number']] = i
for i in sorted(seen.values(), key=lambda i: -difflib.SequenceMatcher(None, norm(t), norm(i['title'])).ratio())[:6]:
    r = difflib.SequenceMatcher(None, norm(t), norm(i['title'])).ratio()
    print(f"{'DUP' if i['state'] == 'OPEN' and r >= 0.85 else 'SEE'} #{i['number']} {i['state'].lower()} {i['title']}")
PY
)
if [ -n "$prior" ]; then
  if grep -q '^DUP ' <<<"$prior" && [ "${FILE_TICKET_ALLOW_DUP:-0}" != 1 ]; then
    echo "refused: an open ticket already has this subject; extend it instead (FILE_TICKET_ALLOW_DUP=1 to file anyway):"; grep '^DUP ' <<<"$prior"
    echo "exit=4 file-ticket"; exit 4
  fi
  b3=$(mktemp); cp "$body" "$b3"
  { printf '\n## Prior work (searched at filing)\nCheck these first: already done, decided against, or the same change?\n'; sed 's/^DUP /- /; s/^SEE /- /' <<<"$prior"; } >> "$b3"
  body=$b3; echo "note: prior work listed in the body:"; echo "$prior"
fi
url=$(gh issue create --title "$title" --body-file "$body" "${args[@]}") || { echo "exit=1 file-ticket"; exit 1; }
n=${url##*/}; echo "$url"
[ $hold = 1 ] && { echo "exit=0 file-ticket (held)"; exit 0; }
[ $pc = 1 ] && { gh issue edit "$n" --remove-label agent:queued --add-label pc:queued --add-label pc:todo >/dev/null && echo "exit=0 file-ticket (pc)"; exit 0; }
# 2026-12-09: aiur daemons paused (executor/.aiur-paused): agent:todo by gh is the queue; the Codex driver picks it up.
if [ -e "$here/.aiur-paused" ]; then
  gh issue edit "$n" --add-label agent:todo >/dev/null && { echo "exit=0 file-ticket (aiur paused: agent:todo by gh)"; exit 0; }
  echo "exit=3 file-ticket (aiur paused; adding agent:todo to #$n failed)"; exit 3
fi
for i in 1 2 3 4 5; do
  timeout 100 "$here/retry.sh" --todo "$n" >/dev/null 2>&1
  gh issue view "$n" --json labels --jq '.labels[].name' 2>/dev/null | grep -qx agent:todo && { echo "exit=0 file-ticket"; exit 0; }
  sleep 5
done
echo "exit=3 file-ticket (no agent:todo on #$n)"; exit 3
