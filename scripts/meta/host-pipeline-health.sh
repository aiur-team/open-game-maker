#!/usr/bin/env bash
# Hourly meta check of the Executor's OWN host pipeline: the steps between a worker's round and Kevin's review page.
# Kevin 2026-11-27: "the whole purpose of /meta-improve is to review the full current state of work and glean
# patterns. you should have caught this issue days ago". A stale preview held the capture port and 25 rounds produced no
# stills over 3 days, while every hourly pass only logged what the Executor had done.
# Prints one line per finding; silent when healthy. Usage: host-pipeline-health.sh [hours=24]
H=${1:-24}; M=$((H*60))
STATE=${HPH_STATE:-$HOME/.local/state/ogm/host-pipeline-health.last}; exec 3>&1; OUT=$(mktemp); exec 1>"$OUT"
trap 'exec 1>&3; key(){ sed -E "s/[0-9]+[mh]\b//g; s/pid [0-9]+//; s/ [0-9]+ //g" | cut -c1-80; }; while read -r ln; do k=$(echo "$ln" | key); if [ -f "$STATE" ] && grep -qxF "$k" "$STATE"; then echo "PERSISTING (seen last pass; P0, fix now and tell Kevin) $ln"; else echo "$ln"; fi; done < "$OUT"; key < "$OUT" > "$STATE.tmp" 2>/dev/null; mv "$STATE.tmp" "$STATE"; rm -f "$OUT"' EXIT
E=/home/orangekid/.aiur/repo/its-everdred/open-game-maker-2000/executor
REV=/home/orangekid/games/open-game-maker-2000/assets-local/review
S=$HOME/.local/state/ogm/scratch   # the Executor scratchpad on disk (12-02: "ls -dt …/*/scratchpad" picked another session's dir and flagged carded questions)

# 1. Capture runs in the window that produced no images (host failure, not a worker's).
n=0; ex=""; for f in $(find "$REV" -name run.log -mmin -$M 2>/dev/null); do
  # A later run of the same game that produced stills means capture recovered (12-01: #1135's failure re-fired for 24 h).
  d=$(dirname "$f"); g="$REV/$(echo "${d#$REV/}" | cut -d/ -f1)"; [ -n "$(find "$g" -name '*.png' -newer "$f" -print -quit)" ] && continue
  [ "$(find "$d" -name '*.png' | wc -l)" -eq 0 ] && { n=$((n+1)); ex="$ex $(echo "$d" | sed "s#$REV/##")"; }; done
[ $n -gt 0 ] && echo "CAPTURE-FAILED $n runs with no images in ${H}h:$(echo $ex | tr ' ' '\n' | head -5 | tr '\n' ' ') cause: $(grep -h -m1 -E 'Error|exit=1' $(find "$REV" -name run.log -mmin -$M) 2>/dev/null | sort | uniq -c | sort -rn | head -1 | cut -c1-140)"

# 2. Repeated host-step failures.
# executor/host-steps.repeat-ack: one fixed string per line (e.g. "host-steps stills 1253") for a repeat already handled (ticket on hold); those lines are skipped.
awk -v c="$(date -u -d '24 hours ago' +%FT%TZ)" '/^20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T/{t=$1} /exit=1/ && t>=c' "$E"/host-steps.log 2>/dev/null | { [ -s "$E/host-steps.repeat-ack" ] && grep -vFf "$E/host-steps.repeat-ack" || cat; } | sed -E 's/[0-9a-f]{7,}//g; s/#[0-9]+//g' | sort | uniq -c | sort -rn | awk '$1>=3' | head -3 | sed 's/^ */HOST-STEP-REPEAT x/'

# 3. Loops whose log went quiet (a dead loop stops everything downstream).
systemctl --user is-active -q ogm-automerge.service || echo "LOOP-DEAD ogm-automerge.service not active (systemctl --user start ogm-automerge)"
# Core main CI red blocks every core PR (12-04: red 18:35Z, found 21:15Z through a STUCK PR).
mr=$(timeout 60 gh run list -R its-everdred/open-game-maker --branch main --workflow ci.yml -L 1 --json conclusion,headSha -q '.[0]|select(.conclusion=="failure")|.headSha[0:9]' 2>/dev/null); [ -n "$mr" ] && echo "MAIN-RED core main CI failed at $mr: find the breaking PR, file or rework its owner, mark blocked PRs natively"
# A built aiur release waits for the Executor to write its sha to executor/.aiur-safe (PC soak). 12-02: f3aa8d58b sat staged 1 h unmarked.
# A sha already asked of PC-Aiur goes in executor/.aiur-safe-awaiting (one per line) so the wait isn't re-flagged P0 each hour (12-04: 7f5c0f95b flagged 4 passes).
st=$(sed -n 's/^source_sha=//p' ~/.aiur/ogm-release-next/AIUR_BUILD_STAMP 2>/dev/null); run=$(sed -n 's/^source_sha=//p' ~/.aiur/ogm-release/AIUR_BUILD_STAMP 2>/dev/null)
[ -n "$st" ] && [ "$st" != "$run" ] && [ "$st" != "$(cat /home/orangekid/.aiur/repo/its-everdred/open-game-maker-2000/executor/.aiur-safe 2>/dev/null)" ] && ! grep -qx "$st" /home/orangekid/.aiur/repo/its-everdred/open-game-maker-2000/executor/.aiur-safe-awaiting 2>/dev/null && [ -n "$(find ~/.aiur/ogm-release-next/AIUR_BUILD_STAMP -mmin +60)" ] && echo "AIUR-SWAP-UNMARKED staged ${st:0:9} (running ${run:0:9}) not in executor/.aiur-safe: if PC-Aiur merged it, write the sha there"
for l in host-steps.log auto-update.log; do  # automerge.log only logs events; check its pid instead
 f="$E/$l"; [ -f "$f" ] && [ $(( ($(date +%s) - $(stat -c %Y "$f")) / 60 )) -gt 45 ] && echo "LOOP-QUIET $l last write $(( ($(date +%s) - $(stat -c %Y "$f")) / 60 )) min ago"; done

# 4. Long-lived preview or dev servers (orphans hold ports).
for p in $(pgrep -f 'vite.*preview|http.server' 2>/dev/null); do t=$(ps -o etimes= -p $p 2>/dev/null); [ "${t:-0}" -gt 7200 ] && echo "ORPHAN-SERVER pid $p up $((t/3600))h: $(tr '\0' ' ' < /proc/$p/cmdline | cut -c1-100)"; done

# 5. Review-page items waiting on media for over an hour, and attention lines nobody acted on.
[ -n "$S" ] && [ -f "$S/waiting-media.txt" ] && w=$(grep -c . "$S/waiting-media.txt") && [ "$w" -gt 0 ] && echo "WAITING-MEDIA $w rounds without media (scratchpad/waiting-media.txt)"
# Count only host-steps lines not yet in hs-handled.txt (as check 9 does): counting the whole history fired PERSISTING every hour.
[ -n "$S" ] && [ -f "$S/aiur-replies.md" ] && a=$(grep -E -- '^- [0-9][0-9]:[0-9][0-9]Z host-steps:' "$S/aiur-replies.md" | { [ -f "$S/hs-handled.txt" ] && grep -vxFf "$S/hs-handled.txt" || cat; } | wc -l) && [ "$a" -gt 0 ] && echo "HS-ATTENTION $a unhandled host-steps attention lines in aiur-replies.md (read them)"

# 6. Tickets that errored repeatedly (same symptom recurring = unfixed root cause). Paused (held) tickets are skipped: their old events stay
#    in the 24 h window and re-flagged held OG #1273 as PERSISTING every pass (2026-12-02).
for r in open-game-maker open-games; do gh issue list -R its-everdred/$r --label agent:error --state open --json number,labels -q '.[]|select([.labels[].name]|index("agent:paused")|not)|.number' 2>/dev/null | while read -r i; do
  c=$(gh issue view $i -R its-everdred/$r --json comments -q "[.comments[]|select(.createdAt >= \"$(date -u -d '-24 hours' +%FT%TZ)\" and (.body|test(\"no-op turn limit|orphaned in-progress claim\")))]|length" 2>/dev/null); [ "${c:-0}" -ge 2 ] && echo "REPEAT-ERROR $r#$i $c no-op/orphan events"; done; done
# 7. Post-deploy checks failing (prod broken). Any failure in the window is P0 (11-28: no game served for 75 min after a gate merged).
[ -n "$S" ] && [ -f "$S/aiur-replies.md" ] && { since=$(date -u -d "-$H hours" +%FT%H:%M); f=$(grep -E 'qa-game-play failed|cards-check|card check' "$S/aiur-replies.md" | awk -v s="$since" '$1>=s' | wc -l); [ "$f" -gt 0 ] && echo "P0-POSTDEPLOY $f post-deploy check failures in ${H}h (aiur-replies.md)"; }
# 8. Choppy review media: GIFs Kevin sees under 20 fps (11-28: PC GIFs were 8 fps after the "30 fps" fix, unseen for a day).
c=0; for g in $(find "$REV/pack-renders" -name '*.gif' -mmin -$M 2>/dev/null | head -20); do r=$(ffprobe -v error -select_streams v:0 -show_entries stream=avg_frame_rate -of csv=p=0 "$g" 2>/dev/null); [ -n "$r" ] && awk -v r="$r" 'BEGIN{split(r,a,"/"); exit !(a[2]>0 && a[1]/a[2]<20)}' && c=$((c+1)); done; [ $c -gt 0 ] && echo "LOW-FPS-MEDIA $c pack-render GIFs under 20 fps (PC source; page rebuilds from MP4)"
# 9. Host-step asks nobody handled for over an hour (11-28: 9 stills asks sat 7 h while every pass printed only a count).
[ -n "$S" ] && [ -f "$S/aiur-replies.md" ] && now=$(date -u +%s) && grep -E -- '^- [0-9][0-9]:[0-9][0-9]Z host-steps:' "$S/aiur-replies.md" | { [ -f "$S/hs-handled.txt" ] && grep -vxFf "$S/hs-handled.txt" || cat; } | while read -r l; do t=$(echo "$l" | grep -oE '[0-9][0-9]:[0-9][0-9]Z' | head -1); ts=$(date -u -d "$(date -u +%F) ${t%Z}" +%s); [ $ts -gt $now ] && ts=$((ts-86400)); age=$(( (now-ts)/60 )); [ $age -ge 60 ] && echo "HS-UNHANDLED ${age}m: $(echo "$l" | cut -c3-160)"; done
# 10. Captures hung for over 30 min (11-28: one Both-mode run hung 5 h and held the lane).
for p in $(pgrep -f '^bash .*shell-local/(run|clip)\.sh' 2>/dev/null); do t=$(ps -o etimes= -p $p 2>/dev/null); [ "${t:-0}" -gt 1800 ] && echo "CAPTURE-HUNG pid $p $((t/60))m: $(tr '\0' ' ' < /proc/$p/cmdline | cut -c1-90)"; done
# 11. The same stuck symptom on 2+ tickets = our host or capture tool, not the PRs.
# Only runs after the capture spec last changed count: a fixed fault kept re-firing for 24 h on pre-fix runs (12-03 loading-layer).
find "$REV" -path '*-auto/*/run.log' -mmin -$M -newer "$E/shell-local/play.spec.ts" 2>/dev/null | xargs -r grep -H '^stuck ' 2>/dev/null | sed -E 's#.*/([^/]+-auto)/.*:stuck [^ ]+ ([^ ]+).*#\1 \2#' | sort -u | awk '{print $2}' | sort | uniq -c | awk '$1>=2{print "HOST-FAULT stuck symptom \""$2"\" on "$1" tickets ("H"h): fix the capture/host, do not rework workers"}' H=$H
# 12. The hourly meta pass stopped (11-28: its listener died at a compaction and no pass ran 06:00-02:00Z, so a day-long review drought went unseen).
ROOT=$(cd "$(dirname "$0")/../.." && pwd); m=$(find "$ROOT/docs/meta" -name '*.md' -newermt '-90 minutes' 2>/dev/null | head -1); [ -z "$m" ] && echo "META-STALE no docs/meta pass in 90 min: restart MI_ALWAYS=1 listen.sh and run the owed pass"
# 13. Nothing new reached Kevin's review page in 4 h (11-28: 0-4 cards from 16:30Z to 23:30Z; nobody noticed until he asked).
d=$(python3 "$ROOT/scripts/meta/review-loop-metric.py" --hours 4 2>/dev/null | grep -oE 'REVIEW_LOOP hours=4 n=[0-9]+' | grep -oE 'n=[0-9]+$'); c=$(grep -oE 'cards=[0-9]+' "$S/build.out" 2>/dev/null | tail -1); [ "$d" = "n=0" ] && [ "${c:-cards=0}" = "cards=0" ] && echo "REVIEW-DROUGHT no Kevin-facing round raised in 4 h: find which lane stopped producing (publishes, daemons, Executor-decided picks without cards)"
# (12-01: drought counts open review cards too; a Needs-you Command already carded on the page is not re-flagged.)
# 12. Worker questions routed to the Executor or Kevin (11-30: #1639 sat 24 h on a Needs-you re-ask) and unanswered 30+ min (11-30: four sat 70 min to 4 days; passes read only "Needs you").
for r in "$HOME/games/open-game-maker-2000" "$HOME/games/open-games"; do (cd "$r" && AIUR_CONTROL_RPC_TIMEOUT_SECONDS=90 aiur-main commands --filter open </dev/null 2>/dev/null | awk -v r="${r##*/}" -v carded="$(grep -oE 'dec_[0-9a-f]{16}' "$S/review-all/index.html" 2>/dev/null | sort -u | tr '\n' ' ')" '/^dec_/ && /With Executor|Needs you/ && !(/Needs you/ && index(carded, $1)) {k=(/Needs you/?"KEVIN-QUESTION":"EXECUTOR-QUESTION"); for(i=1;i<=NF;i++) if($i ~ /^[0-9]+s$/){s=$i+0; if(s>=(k=="KEVIN-QUESTION"?3600:1800)) print k " " r " " $1 " " int(s/60) "m (Executor: answer from his standing words or a card, else pick page; never leave blocking)"; break}}'); done
# 13. Tickets parked in agent:error (12-01: an expired e2e fixture failed every PR's browser tests from 00:00Z; six tickets sat in error for up to 34 h, unseen).
for R in its-everdred/open-game-maker its-everdred/open-games; do n=$(gh issue list -R $R --state open --label agent:error --json number,labels -q '[.[]|select([.labels[].name]|index("agent:paused")|not)]|length' 2>/dev/null); [ "${n:-0}" -ge 3 ] && echo "ERROR-PILE $R $n tickets in agent:error: if they fail the same CI job, main or a shared test broke; fix it, rerun the PRs, swap error->rework and resume"; done
# 15. The core bump into open-games is red (12-01: a RestoreBound manifest broke PR #1258 for 1 h+ and no line said so; every game stopped getting core).
b=$(gh pr list -R its-everdred/open-games --state open --head executor/core-bump --json number -q '.[0].number' 2>/dev/null); [ -n "$b" ] && [ -f "$E/og-merge-$b.log" ] && tail -1 "$E/og-merge-$b.log" | grep -q '^exit=[1-9]' && echo "BUMP-RED core bump PR #$b failed og-merge: $(grep -m1 -E 'build FAILED|test FAILED|typecheck FAILED' "$E/og-merge-$b.log") (fix the game it names, then re-run)"
# 16. Disk use (12-02: NVMe at 79%; cold data moves to the SATA SSD at /mnt/data, ogm-purge.timer prunes daily).
df -P / /mnt/data 2>/dev/null | awk 'NR>1 && $5+0>85 {print "DISK-HIGH "$6" at "$5" (run ~/.local/bin/ogm-purge.sh dry, then move cold data to /mnt/data)"}'
# 12-04: a remounted SSD can list folders from cache while every file read fails (EIO), and a restore owed after
# Kevin's remount went unnoticed for 3 h. Read one small file even when ssd-paused is set; flag an owed restore.
if mountpoint -q /mnt/data; then
  if ! timeout 10 head -c 1 /mnt/data/README.md >/dev/null 2>&1; then echo "SSD-UNREADABLE /mnt/data mounted but file reads fail (EIO): Kevin re-seats cable/port and remounts; then run ~/.local/bin/ogm-ssd-restore.sh"
  elif tail -1 ~/.cache/ogm-ssd-restore.log 2>/dev/null | grep -q 'exit=1 ssd-restore'; then echo "SSD-RESTORE-OWED /mnt/data is readable and the last ogm-ssd-restore.sh failed: run it now (heavy slice; copies to NVMe, deletes nothing)"; fi
fi
mountpoint -q /mnt/data || echo "SSD-UNMOUNTED /mnt/data is not mounted: assets-local/packs and the archive point there"
# Read-only check without writing (12-03: the failing SSD must get no writes); the ssd-paused marker means Kevin knows (drive being returned).
[ -f ~/.local/state/ogm/ssd-paused ] || { mountpoint -q /mnt/data && findmnt -no OPTIONS /mnt/data | grep -qE '(^|,)ro(,|$)' && echo "SSD-READONLY /mnt/data is mounted read-only (disk fault: journalctl -k | grep ata); stop writers, Kevin checks the cable/SMART"; }
[ -f ~/.local/state/ogm/ssd-paused ] || systemctl --user is-active -q ogm-purge.timer || echo "PURGE-TIMER-OFF ogm-purge.timer not active (systemctl --user enable --now ogm-purge.timer)"
# Prod game health checks (hourly + post-deploy) must be installed and running (never installed 11-30 → 12-02; #1764/#1773 slipped by).
systemctl --user is-active -q ogm-qa-game-health.timer || echo "QA-HEALTH-OFF ogm-qa-game-health.timer not active: prod play checks are not running"
n=$(ls ~/.local/state/ogm/qa/game-health-requests/tick.* 2>/dev/null | wc -l); [ "$n" -gt 5 ] && echo "QA-HEALTH-BACKLOG $n game-health requests queued (drain not running?)"
# 13b. Assets sitting unprocessed, plus each game asset scope that matches no pack or has gaps (core #1774, #2382; Kevin 12-02: "always do asset pre processing the moment we download new assets"): one line, gaps older than 24 h, from the deployed audit.
[ -f /home/orangekid/ogm-stack/scripts/assets/audit.py ] && a=$(timeout 300 python3 -I /home/orangekid/ogm-stack/scripts/assets/audit.py --library "$ROOT/assets-local" $(grep -q -- --games /home/orangekid/ogm-stack/scripts/assets/audit.py && echo --games /home/orangekid/games/open-games) --alerts 24 2>&1 | sed 's/^ASSET-GAP //; s/, e\.g\..*//' | paste -sd ";" -) && [ -n "$a" ] && echo "ASSET-GAP over 24 h (scripts/assets/audit.py lists them; intake ticket per drop): $a"
# 17. Live before_run hooks inject the "Build on this approved work" block (core #2224: no live hook ran it for weeks).
bash "$ROOT/scripts/meta/hooks-context-check.sh"
# 18. Running code vs main (core #1591: fixes sat merged while the stack, a game or the core pin ran old code; a person found each). Silent when current.
[ -f /home/orangekid/ogm-stack/ops/executor/meta/sha-drift.sh ] && timeout 120 bash /home/orangekid/ogm-stack/ops/executor/meta/sha-drift.sh 2>/dev/null | grep -v '^STALE-CODE none$'
# 19. Stale work: audit 2026-12-15 (Kevin: "worried we're doing duplicate outdated work"): open tickets naming archived canvas
# boards, PRs whose ticket closed, dead "Blocked by" lines, near-identical open titles. Each line gets a close or rescope.
timeout 300 python3 -u "$ROOT/scripts/meta/stale-work-check.py" 2>/dev/null
# 14. Every open agent ticket is moving (Kevin 2026-12-01: "ensure you dont let any tickets fall through the cracks"). One STUCK line per idle ticket. Last and unbuffered: it can take 10+ min under load and health-to-inbox kills the audit at 600 s.
python3 -u "$ROOT/scripts/meta/ticket-ledger.py" 2>/dev/null
exit 0
