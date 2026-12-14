#!/usr/bin/env bash
# Enter a shared, capped transient scope before acquiring publish locks.
# Keep the caller's output and exit status, including the standard failure marker
# when systemd cannot start the child.
if [[ ${OG_PUBLISH_HEAVY_SCOPE:-} != 1 ]]; then
  scope_log=$(mktemp) || { echo "exit=1 og-publish $S"; exit 1; }
  systemd-run --user --scope --slice=ogm-heavy.slice --quiet -- \
    env OG_PUBLISH_HEAVY_SCOPE=1 "$0" "$@" 2>&1 | tee "$scope_log"
  scope_rc=${PIPESTATUS[0]}
  if ! grep -Fqx "exit=$scope_rc og-publish $S" "$scope_log"; then
    echo "exit=$scope_rc og-publish $S"
    # og#1641: the publish died before its own retry/attention step (OOM kill, SIGTERM): never drop it silently.
    HSA=${HS_ATTENTION:-$(systemctl --user show ogm-host-steps -p Environment --value 2>/dev/null | tr ' ' '\n' | sed -n 's/^HS_ATTENTION=//p')}
    [[ $scope_rc != 0 && -n $HSA ]] && echo "- $(date -u +%H:%MZ) og-publish $S killed before it finished (rc $scope_rc); publish it again" >> "$HSA"
  fi
  rm -f "$scope_log"
  exit "$scope_rc"
fi
