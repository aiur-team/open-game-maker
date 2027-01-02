# What ogm-railway-deploy and ogm-app-deploy share: reading one value from an env file, and the staging gate.
# Sourced, never run; the caller sets say() and $qa_root.

# shellcheck source=cost-stop.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/cost-stop.sh"

# not_stopped <provider>: refuse while an admin has paused it. `rollback` never asks: it repairs what is live.
not_stopped() {
  cost_stopped "$1" || return 0
  say "paused by an admin (Settings > Budget, $1); nothing was uploaded"
  finish 3
}

# MVP items that no deploy checks by itself (ogm-qa-mvp `unchecked`). Any other unchecked item blocks the deploy.
manual_items=' create-edit-play chat-open-task first-playable '

# MVP items that a person checks when no check can, or when the online match was inconclusive (a slow machine, or no
# room invitation left). Each needs a record of ops/bin/ogm-qa-hand-record for exactly this SHA.
hand_items=' chat-executor voice-executor chat-ticket executor-notify blobs-online '

# hand_checked <sha> <item>: prints who checked it and when, if there is a record for this SHA with its proof unchanged.
hand_checked() {
  local hand=$qa_root/mvp/${1:0:12}/hand by at proof hash
  [[ $hand_items == *" $2 "* && -f $hand/$2.json ]] || return 1
  IFS=$'\t' read -r by at proof hash < <(jq -r --arg sha "$1" --arg item "$2" \
    'select(.sha == $sha and .item == $item) | [.by, .at, .proof, .proofSha256] | @tsv' "$hand/$2.json" 2> /dev/null)
  [[ -n $by && -n $at && $proof == "$2-proof"* && $proof != */* && -s $hand/$proof ]] || return 1
  [[ $(sha256sum "$hand/$proof" | cut -d ' ' -f 1) == "$hash" ]] || return 1
  printf 'by %s at %s' "$by" "$at"
}

# value <file> <name>: one value from a KEY=VALUE file, without sourcing it.
value() {
  [[ -f $1 ]] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

# hand_waived <sha> <item>: prints who let this SHA out without the check by hand, when and why, if somebody did.
hand_waived() {
  [[ $hand_items == *" $2 "* ]] || return 1
  jq -er --arg sha "$1" --arg item "$2" \
    'select(.sha == $sha and .item == $item and ([.by, .at, .waived] | all(. // "" | test("[^ ]")))) |
      "by \(.by) at \(.at): \(.waived)"' "$qa_root/mvp/${1:0:12}/hand/$2.waived.json" 2> /dev/null
}

# staged <sha>: the preview's MVP report for this SHA has no failure and no unchecked item that has a check.
staged() {
  local report=$qa_root/mvp/${1:0:12}/report.md result item who passes=0
  [[ -s $report ]] || { say "no MVP preview report for ${1:0:12} ($report)"; return 1; }
  # ogm-qa-mvp holds this lock while it runs and writes the report; never read a half-written one.
  if [[ -e $qa_root/mvp/.lock ]]; then
    exec 8< "$qa_root/mvp/.lock"
    flock -s -n 8 || { say 'an MVP check is running; retry later'; return 1; }
  fi
  grep -Fq -- "Preview \`$1\`" "$report" || { say "the MVP report at $report is for another SHA"; return 1; }
  while read -r _ result item _; do
    item=${item%:}
    case $result in
      pass) passes=$((passes + 1)) ;;
      unchecked)
        if who=$(hand_checked "$1" "$item"); then
          say "MVP item $item was checked by hand $who"
        elif who=$(hand_waived "$1" "$item"); then
          say "MVP item $item was waived, not checked, $who"
        elif [[ $hand_items == *" $item "* ]]; then
          say "MVP item $item needs a check by hand; record it with ops/bin/ogm-qa-hand-record"
          return 1
        elif [[ $manual_items != *" $item "* ]]; then
          say "MVP item $item is unchecked"
          return 1
        fi
        ;;
      *) say "MVP item $item: $result"; return 1 ;;
    esac
  done < <(grep -E '^- ' "$report")
  ((passes > 0)) || { say 'the MVP report has no passing item'; return 1; }
  say "staging passed for ${1:0:12} ($passes MVP items)"
}
