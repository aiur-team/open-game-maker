#!/usr/bin/env bash
# Source in the merge scripts. The caller defines og_publish_one and its reporting.
# Wait for all children before continuing to review hooks or recording completion.
og_publish_parallel() {
  local game pid finished status
  local -a running=() remaining=()
  for game in "$@"; do
    og_publish_one "$game" &
    running+=("$!")
    if ((${#running[@]} == 2)); then
      finished='' status=0
      wait -n -p finished "${running[@]}" || status=$?
      if [[ -n ${finished:-} && $status != 0 ]]; then
        echo "og-publish: worker failed for pid $finished (exit $status)" >&2
      fi
      if [[ -z ${finished:-} ]]; then
        # Bash may have already reaped all children; collect every known status.
        for pid in "${running[@]}"; do
          wait "$pid" || { status=$?; echo "og-publish: worker failed for pid $pid (exit $status)" >&2; }
        done
        running=()
      else
        remaining=()
        for pid in "${running[@]}"; do [[ $pid == "$finished" ]] || remaining+=("$pid"); done
        running=("${remaining[@]}")
      fi
    fi
  done
  for pid in "${running[@]}"; do wait "$pid" || echo "og-publish: worker failed for pid $pid" >&2; done
}
