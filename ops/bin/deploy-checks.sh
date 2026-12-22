# What ogm-railway-deploy and ogm-app-deploy share: reading one value from an env file, and the staging gate.
# Sourced, never run; the caller sets say() and $qa_root.

# MVP items that have no automated check yet (ogm-qa-mvp `unchecked`); any other unchecked item blocks the deploy.
manual_items=' create-edit-play chat-delayed-reply blobs-online first-playable '

# value <file> <name>: one value from a KEY=VALUE file, without sourcing it.
value() {
  [[ -f $1 ]] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

# staged <sha>: the preview's MVP report for this SHA has no failure and no unchecked item that has a check.
staged() {
  local report=$qa_root/mvp/${1:0:12}/report.md result item passes=0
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
      unchecked) [[ $manual_items == *" $item "* ]] || { say "MVP item $item is unchecked"; return 1; } ;;
      *) say "MVP item $item: $result"; return 1 ;;
    esac
  done < <(grep -E '^- ' "$report")
  ((passes > 0)) || { say 'the MVP report has no passing item'; return 1; }
  say "staging passed for ${1:0:12} ($passes MVP items)"
}
