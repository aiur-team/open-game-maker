#!/usr/bin/env bash
# An open-games PR merged into main without a local-CI pass at its merged head (a hand `gh pr merge`, a web-UI merge)
# raises one MERGE-UNTESTED line in the Executor inbox, once per PR; og-batch and og-merge merges never do (#2240).
source "$(dirname "$0")/lib.sh"

root=$(cd "$(dirname "$0")/../.." && pwd)
script="$root/ops/executor/merge-untested.py"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home"
mkdir -p "$HOME" "$tmp/bin"
cp -a "$root/ops/test/fixtures/merge-untested" "$tmp/exec"

# gh stand-in: logs its arguments, answers page 1 with $tmp/prs.json and later pages with [] (or fails on demand).
cat >"$tmp/bin/gh" <<EOF
#!/usr/bin/env bash
echo "\$*" >>"$tmp/gh-calls"
[[ -e "$tmp/gh-fail" ]] && { echo "HTTP 502" >&2; exit 1; }
case "\$*" in *page=1) cat "$tmp/prs.json" ;; *) echo '[]' ;; esac
EOF
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" OGM_EXECUTOR="$tmp/exec" OGM_RECONCILE_INBOX="$tmp/inbox"

A=aaaaaaaaa1111111111111111111111111111111 B=bbbbbbbbb2222222222222222222222222222222
C=ccccccccc3333333333333333333333333333333 D=ddddddddd4444444444444444444444444444444
E=eeeeeeeee5555555555555555555555555555555 F=fffffffff6666666666666666666666666666666
G=9999999990000000000000000000000000000000
ago() { date -u -d "@$(($(date +%s) - $1))" +%FT%TZ; }
pr() { printf '{"number":%s,"merged_at":%s,"updated_at":"%s","head":{"sha":"%s"}}' "$1" "$2" "$(ago 60)" "$3"; }
# 101 og-batch green at its head; 102 og-batch red, then hand-merged; 103 hand-merged, no log; 104 green at an older
# head, new head hand-merged; 105 og-merge.sh green at its head; 106 og-merge.sh green at another head; 107 hand-merged
# 30 h ago (outside the window); 108 closed without merging; 110 og-merge.sh green, then red at the merged head.
printf '[%s,%s,%s,%s,%s,%s,%s,%s,%s]\n' \
  "$(pr 101 "\"$(ago 3600)\"" $A)" "$(pr 102 "\"$(ago 1800)\"" $B)" "$(pr 103 "\"$(ago 600)\"" $C)" \
  "$(pr 104 "\"$(ago 900)\"" $D)" "$(pr 105 "\"$(ago 7200)\"" $E)" "$(pr 106 "\"$(ago 300)\"" $F)" \
  "$(pr 107 "\"$(ago 108000)\"" $A)" "$(pr 108 null $B)" "$(pr 110 "\"$(ago 120)\"" $G)" >"$tmp/prs.json"

out=$(python3 "$script" --dry-run)
expect="MERGE-UNTESTED #102 ${B:0:9}
MERGE-UNTESTED #103 ${C:0:9}
MERGE-UNTESTED #104 ${D:0:9}
MERGE-UNTESTED #106 ${F:0:9}
MERGE-UNTESTED #110 ${G:0:9}"
assert_eq "$expect" "$out" "hand merges are flagged; og-batch and og-merge merges are not"
[[ ! -e "$tmp/inbox" && ! -e "$HOME/.local/state/ogm/merge-untested.json" ]] || fail "dry run writes no inbox or state"
assert_grep "repos/its-everdred/open-games/pulls?state=closed&base=main&sort=updated" "$tmp/gh-calls"

out=$(python3 "$script")
assert_eq "$expect" "$out" "a pass prints every flagged merge"
assert_eq 5 "$(grep -c 'MERGE-UNTESTED' "$tmp/inbox")" "one inbox line per flagged PR"
assert_grep "MERGE-UNTESTED #103 ${C:0:9} (merged" "$tmp/inbox"
assert_not_grep "#101" "$tmp/inbox"
assert_not_grep "#105" "$tmp/inbox"

python3 "$script" >/dev/null
python3 "$script" >/dev/null
assert_eq 5 "$(grep -c 'MERGE-UNTESTED' "$tmp/inbox")" "each PR reaches the inbox once"

# After the timer was down for 3 days, a pass reaches back to its last good listing: 107 (30 h ago) is flagged once.
state="$HOME/.local/state/ogm/merge-untested.json"
python3 -c 'import json,sys,time;p=sys.argv[1];s=json.load(open(p));s["checked"]=time.time()-3*86400;json.dump(s,open(p,"w"))' "$state"
out=$(python3 "$script")
assert_eq "MERGE-UNTESTED #107 ${A:0:9}" "$(grep '#107' <<<"$out")" "a merge during the outage is flagged"
out=$(python3 "$script")
assert_eq "" "$(grep '#107' <<<"$out" || true)" "the next pass is back to the window"
assert_eq 6 "$(grep -c 'MERGE-UNTESTED' "$tmp/inbox")" "the outage merge reaches the inbox once"

# A gh failure is loud and writes nothing.
touch "$tmp/gh-fail"
if out=$(python3 "$script" 2>&1); then fail "a failed listing must exit non-zero"; fi
assert_grep "MERGE-UNTESTED-ERROR" <(echo "$out")
rm "$tmp/gh-fail"

# The deploy reconciler's timer runs the check first on each pass, so a reconcile that cannot fetch main still flags.
out=$(OGM_OPEN_GAMES="$tmp/no-checkout" python3 "$root/ops/executor/reconcile-deploys.py" --dry-run 2>&1) && fail "no checkout must fail"
assert_eq "$expect" "$(grep '^MERGE-UNTESTED ' <<<"$out")" "the reconciler runs the check"
assert_grep "RECONCILE-ERROR" <(echo "$out")
echo "ok merge-untested"
