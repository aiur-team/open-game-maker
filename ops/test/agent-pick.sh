#!/usr/bin/env bash
set -euo pipefail

# What an admin sets under Settings > Agents decides what the worker launcher starts (#5123).
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export HOME=$work OGM_AGENT_RULES_FILE=$work/rules.json

# The meters read what the test says: one line and an exit code for each login.
cat >"$work/claude-usage.sh" <<'SH'
#!/usr/bin/env bash
file=$HOME/claude; [[ $1 == *-2 ]] && file=$HOME/claude-2
read -r code line <"$file"; echo "$line"; exit "$code"
SH
cat >"$work/codex-usage.sh" <<'SH'
#!/usr/bin/env bash
read -r code line <"$HOME/codex"; echo "$line"; exit "$code"
SH
chmod +x "$work"/*.sh

rules() { # <how> <agents on>
  cat >"$OGM_AGENT_RULES_FILE" <<JSON
{"account_selection":"$1","priority":[$2],"routing":{"1":["claude:haiku:low","codex:terra:low"],"2":["claude:sonnet:medium","codex:terra"],
"3":["claude:opus","codex:sol:high"],"4":["claude:opus:high","codex:sol:high"],"5":["claude:opus:max","codex:sol:max"]}}
JSON
}
meters() { # <default> <second> <codex>
  echo "$1" >"$work/claude"; echo "$2" >"$work/claude-2"; echo "$3" >"$work/codex"
}
check() { # <what> <expected> <arguments...>
  local what=$1 want=$2 got code=0; shift 2
  got=$("$repo/ops/bin/agent-pick.py" "$work" "$@") || code=$?
  [[ "$code $got" == "$want" ]] || { echo "FAIL $what: wanted '$want', got '$code $got'" >&2; exit 1; }
}
low="0 claude five_hour=10 seven_day=60" less="0 claude five_hour=50 seven_day=20" codex="0 codex used=30"
both='"claude","codex"'

meters "$low" "$less" "$codex"
check "no rules: the launcher decides" "0 "
echo '{' >"$OGM_AGENT_RULES_FILE"
check "broken rules: the launcher decides" "0 " 2>/dev/null

rules priority "$both"
check "a middle task without a size" "0 claude - - -"
check "a tiny task gets its own model" "0 claude - haiku low" role:ui complexity:1
check "a huge task" "0 claude - - max" complexity:5
rules priority '"codex","claude"'
check "the order decides" "0 codex - gpt-6.1-terra -" complexity:2
check "a task stays with its agent" "0 claude - sonnet medium" --backend claude complexity:2
rules priority "$both"
meters "1 claude five_hour=97 seven_day=60" "1 claude five_hour=5 seven_day=98" "$codex"
check "the next one when the first is at its limit" "0 codex - gpt-6.2-sol high"
rules priority '"claude"'
check "never one that is off" "3 "

meters "$low" "$less" "$codex"
rules balance "$both"
check "even: the login used least this week" "0 claude second - -"
rules headroom "$both"
check "smart: most left in the tightest window" "0 codex - gpt-6.2-sol high"
meters "$low" "3 claude no reading" "$codex"
check "smart: no reading counts as unused" "0 claude second - -"
echo ok
