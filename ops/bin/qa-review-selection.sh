# Shared deploy-hook selection and result names. Sourced by ogm-qa-review-hook.
# Preview runs report every check that a mode or changed-path filter leaves out.
check_name() {
  case $1 in
    review) echo qa-review-creator-e2e ;;
    ticket-chat) echo qa-ticket-chat-creator ;;
    new-game) echo qa-new-game-preflight ;;
    games-cache | game-boot | game-play | paid-apis | executor-notify | phone-performance | app-routes | test-games | catalogue-check | blobs-online)
      echo "qa-$1" ;;
    *) echo "qa-$1-e2e" ;;
  esac
}

skip_check() { printf 'skip %s: %s\n' "$(check_name "$1")" "$2"; }

skip_supplemental_checks() {
  local kind name
  for kind in phone-performance paid-apis app-routes test-games review ticket-chat rooms games-cache game-boot \
    executor-notify catalogue-check game-play; do
    name=$(check_name "$kind")
    if [[ -n ${2:-} ]] && grep -qE "^(exit=[0-9]+ $name\$|(skip|unchecked) $name:)" "$2"; then continue; fi
    skip_check "$kind" "$1"
  done
}

select_changed() {
  local pattern=$1 kind
  shift
  if grep -qE "$pattern" <<< "$changed"; then
    runs+=("$@")
  elif ((preview)); then
    for kind in "$@"; do skip_check "$kind" 'no matching changed path'; done
  fi
}
