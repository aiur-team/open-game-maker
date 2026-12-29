#!/usr/bin/env bash

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

home=$scratch/home
config_home=$scratch/config
fake_bin=$scratch/bin
systemctl_log=$scratch/systemctl.log
mkdir -p "$home" "$config_home" "$fake_bin"

cat > "$fake_bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$OGM_SYSTEMCTL_LOG"
if [[ ${OGM_FAKE_FAIL_DISABLE:-0} == 1 && $* == '--user disable --now '* ]]; then exit 1; fi
if [[ ${OGM_FAKE_FAIL_ENABLE_ONCE:-0} == 1 && $* == '--user enable --now ogm-api.socket '* && ! -e $OGM_SYSTEMCTL_LOG.failed ]]; then
  touch "$OGM_SYSTEMCTL_LOG.failed"
  exit 1
fi
if [[ $* == '--user is-active --quiet ogm-api.service' ]]; then [[ ${OGM_FAKE_API_ACTIVE:-0} == 1 ]]; exit; fi
if [[ $* == '--user show ogm-api.service -p MainPID --value' ]]; then printf '%s\n' "${OGM_FAKE_API_PID:-0}"; exit; fi
if [[ ${OGM_FAKE_ALL_INACTIVE:-0} == 1 && $* == '--user is-active --quiet '* ]]; then exit 1; fi
[[ $* != "--user is-active --quiet ${OGM_FAKE_INACTIVE:-}" ]]
EOF
cat > "$fake_bin/sudo" <<'EOF'
#!/usr/bin/env bash
exit 99
EOF
chmod +x "$fake_bin/systemctl" "$fake_bin/sudo"

run_setup() {
  HOME=$home \
    XDG_CONFIG_HOME=$config_home \
    OGM_QA_ROOT=$scratch/state \
    OGM_SYSTEMCTL=$fake_bin/systemctl \
    OGM_SYSTEMCTL_LOG=$systemctl_log \
    PATH=$fake_bin:$PATH \
    "$repo/ops/bin/ogm-host-setup.sh"
}

run_setup > "$scratch/first.out"
watch_env=$home/.config/ogm/env/asset-watch.env
[[ -s $watch_env ]] || fail 'asset watcher credential should be created'
assert_eq '600' "$(stat -c '%a' "$watch_env")" 'asset watcher credential is private'
watch_hash=$(sha256sum "$watch_env" | cut -d' ' -f1)

unit_dir=$config_home/systemd/user
[[ -x $repo/ops/bin/ogm-run ]] || fail "ogm-run should be executable"
expected_units=$(find "$repo/ops/systemd" -maxdepth 1 -type f ! -name '*.socket' ! -name '.*' -printf '%f\n' | LC_ALL=C sort)
rendered_units=$(find "$unit_dir" -maxdepth 1 -type f -printf '%f\n' | LC_ALL=C sort)
assert_eq "$expected_units" "$rendered_units" "installer should render every nonsocket unit file"

# No API ports in api.env yet: no sockets, and the API keeps binding its ports itself (#2377).
[[ ! -e $unit_dir/ogm-api.socket && ! -e $unit_dir/ogm-api-public.socket ]] || fail 'sockets need the API ports'
assert_grep 'Skipped ogm-api.socket' "$scratch/first.out"

if grep -R -Fq -- '@REPO@' "$unit_dir"; then
  fail "rendered unit files still contain @REPO@"
fi

for spec in \
  'api:api' \
  'rooms:rooms' \
  'games:games' \
  'commit:ogm-commit' \
  'voice-host:voice-host' \
  'intake:intake' \
  'drive-sync:drive-sync'; do
  unit=${spec%%:*}
  env_name=${spec#*:}
  file=$unit_dir/ogm-$unit.service
  assert_grep 'Type=simple' "$file"
  case $unit in
    api | rooms | games | commit | voice-host) assert_grep 'Slice=ogm-prod.slice' "$file" ;;
    *) assert_grep 'Slice=ogm.slice' "$file" ;;
  esac
  assert_grep "Environment=OGM_REPO=$repo" "$file"
  assert_grep "EnvironmentFile=-%h/.config/ogm/env/$env_name.env" "$file"
  assert_grep "ExecStart=$repo/ops/bin/ogm-run $unit" "$file"
  assert_grep 'Restart=on-failure' "$file"
  assert_grep 'RestartSec=5' "$file"
  assert_grep 'UMask=0077' "$file"
  assert_grep 'NoNewPrivileges=yes' "$file"
  assert_grep 'KillMode=mixed' "$file"
  case $unit in
    api) assert_grep 'TimeoutStopSec=210' "$file" ;;
    *) assert_grep 'TimeoutStopSec=30' "$file" ;;
  esac
  assert_grep 'LogRateLimitIntervalSec=30' "$file"
  assert_grep 'LogRateLimitBurst=1000' "$file"
  assert_grep 'WantedBy=default.target' "$file"
done

assert_grep 'ProtectHome=read-only' "$unit_dir/ogm-commit.service"
assert_grep 'ReadWritePaths=-%h/.local/share/ogm' "$unit_dir/ogm-commit.service"

assert_grep 'CPUWeight=200' "$unit_dir/ogm.slice"
assert_grep "ExecStart=$repo/ops/bin/ogm-retention" "$unit_dir/ogm-retention.service"
# Dry run only until the creator allows deletions (quarantine moves included).
for unit in ogm-retention ogm-retention-low-space; do assert_not_grep "--apply" "$unit_dir/$unit.service"; done
assert_grep 'Slice=ogm-heavy.slice' "$unit_dir/ogm-retention-low-space.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-purge run" "$unit_dir/ogm-purge.service"
assert_grep 'Slice=ogm-heavy.slice' "$unit_dir/ogm-purge.service"
# Prod serving must win CPU and IO under fleet load (#1319): inside ogm.slice it outweighs the agents slice and a
# host's game-builder fleet slice (default weight 100).
assert_grep 'CPUWeight=10000' "$unit_dir/ogm-prod.slice"
assert_grep 'IOWeight=1000' "$unit_dir/ogm-prod.slice"
# The staging preview tunnel (#3315) is prod serving, rendered but left for the Executor to enable after Cloudflare setup.
assert_grep 'Slice=ogm-prod.slice' "$unit_dir/ogm-cloudflared.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-tunnel run" "$unit_dir/ogm-cloudflared.service"
assert_grep 'UMask=0077' "$unit_dir/ogm-cloudflared.service"
assert_grep 'IOWeight=10' "$unit_dir/ogm-agents.slice"
assert_grep 'CPUWeight=50' "$unit_dir/ogm-agents.slice"
assert_grep 'MemoryMax=16G' "$unit_dir/ogm-agents.slice"
assert_grep 'TasksMax=4096' "$unit_dir/ogm-agents.slice"
assert_grep 'Slice=ogm-agents.slice' "$unit_dir/ogm-aiur@.service"
assert_grep 'WorkingDirectory=%h/.local/share/ogm/daemons/%i' "$unit_dir/ogm-aiur@.service"
assert_grep 'EnvironmentFile=%h/.config/ogm/env/ogm-aiur@%i.env' "$unit_dir/ogm-aiur@.service"
assert_grep 'ExecStart=%h/github/aiur/scripts/aiurdev run --container' "$unit_dir/ogm-aiur@.service"
assert_grep 'StartLimitBurst=3' "$unit_dir/ogm-aiur@.service"
assert_grep 'Restart=on-failure' "$unit_dir/ogm-aiur@.service"
assert_grep 'RestartSec=10' "$unit_dir/ogm-aiur@.service"
assert_grep 'KillMode=mixed' "$unit_dir/ogm-aiur@.service"
assert_grep 'TimeoutStopSec=65' "$unit_dir/ogm-aiur@.service"
assert_grep 'UMask=0077' "$unit_dir/ogm-aiur@.service"
assert_grep 'NoNewPrivileges=yes' "$unit_dir/ogm-aiur@.service"
assert_not_grep 'ProtectHome' "$unit_dir/ogm-aiur@.service"
assert_grep 'Type=oneshot' "$unit_dir/ogm-backup.service"
assert_grep 'Slice=ogm.slice' "$unit_dir/ogm-backup.service"
assert_grep 'EnvironmentFile=-%h/.config/ogm/env/backup.env' "$unit_dir/ogm-backup.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-run backup" "$unit_dir/ogm-backup.service"
assert_grep 'UMask=0077' "$unit_dir/ogm-backup.service"
assert_grep 'NoNewPrivileges=yes' "$unit_dir/ogm-backup.service"
assert_not_grep 'Restart=' "$unit_dir/ogm-backup.service"
assert_grep 'OnCalendar=*-*-* 03:30:00' "$unit_dir/ogm-backup.timer"
assert_grep 'Persistent=true' "$unit_dir/ogm-backup.timer"
assert_grep 'RandomizedDelaySec=300' "$unit_dir/ogm-backup.timer"
assert_grep 'WantedBy=timers.target' "$unit_dir/ogm-backup.timer"

assert_grep 'Type=oneshot' "$unit_dir/ogm-core-bump.service"
assert_grep 'Slice=ogm.slice' "$unit_dir/ogm-core-bump.service"
assert_grep 'EnvironmentFile=-%h/.config/ogm/env/core-bump.env' "$unit_dir/ogm-core-bump.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-run core-bump" "$unit_dir/ogm-core-bump.service"
assert_grep 'NoNewPrivileges=yes' "$unit_dir/ogm-core-bump.service"
assert_not_grep 'Restart=' "$unit_dir/ogm-core-bump.service"
assert_grep 'OnUnitActiveSec=15min' "$unit_dir/ogm-core-bump.timer"
assert_grep 'WantedBy=timers.target' "$unit_dir/ogm-core-bump.timer"
assert_grep 'OnCalendar=Mon *-*-* 15:00:00 UTC' "$unit_dir/ogm-pack-watch.timer"
assert_grep 'Persistent=true' "$unit_dir/ogm-pack-watch.timer"
assert_grep "ExecStart=$repo/ops/bin/ogm-pack-watch" "$unit_dir/ogm-pack-watch.service"
assert_grep 'OnCalendar=daily' "$unit_dir/ogm-qa-new-game.timer"
assert_grep 'Persistent=true' "$unit_dir/ogm-qa-new-game.timer"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-new-game-daily" "$unit_dir/ogm-qa-new-game.service"
assert_grep 'TimeoutStartSec=infinity' "$unit_dir/ogm-qa-new-game.service"
assert_grep 'OnBootSec=1min' "$unit_dir/ogm-qa-publish-review.timer"
assert_grep 'OnUnitInactiveSec=1min' "$unit_dir/ogm-qa-publish-review.timer"
assert_grep 'AccuracySec=1s' "$unit_dir/ogm-qa-publish-review.timer"
assert_grep 'WantedBy=timers.target' "$unit_dir/ogm-qa-publish-review.timer"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-review-hook --publish-sweep --repo $repo" "$unit_dir/ogm-qa-publish-review.service"
assert_grep 'EnvironmentFile=-%h/.config/ogm/env/qa-hook.env' "$unit_dir/ogm-qa-publish-review.service"
assert_grep 'TimeoutStartSec=5min' "$unit_dir/ogm-qa-publish-review.service"
assert_grep 'OnUnitInactiveSec=1min' "$unit_dir/ogm-qa-held-review.timer"
assert_grep "ExecStart=/usr/bin/env node $repo/ops/bin/ogm-qa-release-check.ts --repo $repo --review-sweep" "$unit_dir/ogm-qa-held-review.service"
assert_grep 'TimeoutStartSec=65min' "$unit_dir/ogm-qa-held-review.service"
assert_grep 'ConditionPathExists=%h/.config/ogm/review-cards.json' "$unit_dir/ogm-review-cards.service"
assert_grep "ExecStart=/usr/bin/env node $repo/tools/review-page/src/ogm-host.ts" "$unit_dir/ogm-review-cards.service"
assert_grep 'TimeoutStartSec=8min' "$unit_dir/ogm-review-cards.service"
assert_grep 'OnUnitInactiveSec=1min' "$unit_dir/ogm-review-cards.timer"
assert_grep "ExecStart=/usr/bin/env node $repo/packages/gm-cli/dist/index.js change build" "$unit_dir/ogm-outside-changes.service"
assert_grep 'OnUnitInactiveSec=1min' "$unit_dir/ogm-outside-changes.timer"
assert_grep 'OnCalendar=hourly' "$unit_dir/ogm-qa-game-health.timer"
assert_grep 'Persistent=true' "$unit_dir/ogm-qa-game-health.timer"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-game-health-drain --repo $repo" "$unit_dir/ogm-qa-game-health.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-catalogue-drain --repo $repo" "$unit_dir/ogm-qa-catalogue.service"
assert_grep 'OnCalendar=Sun *-*-* 11:00:00 UTC' "$unit_dir/ogm-qa-catalogue-full.timer"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-catalogue-full --repo $repo" "$unit_dir/ogm-qa-catalogue-full.service"
assert_grep 'Unit=ogm-qa-game-health-trigger.service' "$unit_dir/ogm-qa-game-health.timer"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-game-health-queue --repo $repo" "$unit_dir/ogm-qa-game-health-trigger.service"
assert_grep 'OnUnitInactiveSec=1min' "$unit_dir/ogm-qa-release-health.timer"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-release-health --repo $repo" "$unit_dir/ogm-qa-release-health.service"
assert_grep 'OnUnitInactiveSec=5min' "$unit_dir/ogm-qa-screenshot-refresh.timer"
assert_grep 'Slice=ogm-heavy.slice' "$unit_dir/ogm-qa-screenshot-refresh.service"
assert_grep 'UMask=0077' "$unit_dir/ogm-qa-screenshot-refresh.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-qa-screenshot-refresh --repo $repo" "$unit_dir/ogm-qa-screenshot-refresh.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-milestone-unblock" "$unit_dir/ogm-milestone-unblock.service"
assert_grep 'OnUnitInactiveSec=1min' "$unit_dir/ogm-milestone-unblock.timer"
# New app work starts at once (#3313). The wake file goes before the pass runs, or a failed pass would start again forever.
assert_grep 'PathExists=%h/.local/state/ogm/codex-driver/app-wake' "$unit_dir/ogm-app-wake.path"
assert_grep 'ExecStartPre=/bin/rm -f %h/.local/state/ogm/codex-driver/app-wake' "$unit_dir/ogm-app-wake.service"
assert_grep '"%h/.local/state/ogm/scratch/fleet-tick.sh" --app' "$unit_dir/ogm-app-wake.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-sync-identities" "$unit_dir/ogm-sync-identities.service"
assert_grep 'EnvironmentFile=%h/.config/ogm/env/api.env' "$unit_dir/ogm-sync-identities.service"
assert_grep 'OnUnitInactiveSec=5min' "$unit_dir/ogm-sync-identities.timer"
assert_grep 'WantedBy=timers.target' "$unit_dir/ogm-sync-identities.timer"
assert_grep 'OnCalendar=*-*-* 05:00:00 America/Los_Angeles' "$unit_dir/ogm-web-deploy-nightly.timer"
assert_grep 'Persistent=false' "$unit_dir/ogm-web-deploy-nightly.timer"
assert_grep 'WantedBy=timers.target' "$unit_dir/ogm-web-deploy-nightly.timer"
assert_grep 'Slice=ogm-heavy.slice' "$unit_dir/ogm-web-deploy-nightly.service"
assert_grep 'EnvironmentFile=%h/.config/ogm/env/web-deploy.env' "$unit_dir/ogm-web-deploy-nightly.service"
assert_grep "ExecStart=$repo/ops/bin/ogm-web-deploy-nightly" "$unit_dir/ogm-web-deploy-nightly.service"
assert_grep 'OnCalendar=hourly' "$unit_dir/ogm-netlify-bandwidth-watch.timer"
assert_grep 'Persistent=true' "$unit_dir/ogm-netlify-bandwidth-watch.timer"
assert_grep 'RandomizedDelaySec=120' "$unit_dir/ogm-netlify-bandwidth-watch.timer"
assert_grep 'FixedRandomDelay=true' "$unit_dir/ogm-netlify-bandwidth-watch.timer"
assert_grep 'AccuracySec=1us' "$unit_dir/ogm-netlify-bandwidth-watch.timer"
assert_grep 'WantedBy=timers.target' "$unit_dir/ogm-netlify-bandwidth-watch.timer"
netlify_service=$unit_dir/ogm-netlify-bandwidth-watch.service
assert_grep 'Type=oneshot' "$netlify_service"
assert_grep 'EnvironmentFile=-%h/.config/ogm/env/api.env' "$netlify_service"
assert_grep 'EnvironmentFile=-%h/.config/ogm/env/qa-hook.env' "$netlify_service"
assert_grep 'EnvironmentFile=%h/.config/ogm/env/netlify-bandwidth-watch.env' "$netlify_service"
assert_grep "ExecStart=$repo/ops/bin/ogm-netlify-bandwidth-watch" "$netlify_service"
assert_grep 'NoNewPrivileges=yes' "$netlify_service"
assert_grep 'UMask=0077' "$netlify_service"
assert_grep 'OnCalendar=hourly' "$unit_dir/ogm-asset-cdn-report.timer"
cdn_service=$unit_dir/ogm-asset-cdn-report.service
assert_grep 'EnvironmentFile=%h/.config/ogm/env/asset-cdn.env' "$cdn_service"
assert_grep "ExecStart=$repo/ops/bin/ogm-asset-cdn report --target-dir \${OGM_ASSET_CDN_DIR}" "$cdn_service"

node_dir=$(dirname -- "$(type -P node)")
for file in "$unit_dir"/*.service; do
  assert_grep "Environment=\"PATH=$node_dir:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\"" "$file"
done

# A host whose PATH has no node (#1778): only the tools the installer needs, never node.
bare_bin=$scratch/bare-bin
mkdir -p "$bare_bin"
for tool in bash git dirname install chmod mktemp sed cmp mv rm; do
  ln -s "$(type -P "$tool")" "$bare_bin/$tool"
done
nvm_bin=$scratch/nvm/bin
mkdir -p "$nvm_bin"
ln -s "$(node -p process.execPath)" "$nvm_bin/node"
bare_setup() {
  OGM_NODE=${1:-} \
    HOME=$scratch/bare-home \
    XDG_CONFIG_HOME=$scratch/bare-config \
    OGM_SYSTEMCTL=$fake_bin/systemctl \
    OGM_SYSTEMCTL_LOG=$scratch/bare-systemctl.log \
    PATH=$fake_bin:$bare_bin \
    "$repo/ops/bin/ogm-host-setup.sh"
}

if bare_setup > "$scratch/bare.out" 2> "$scratch/bare.err"; then
  fail 'setup without node should fail'
fi
assert_grep 'no node found' "$scratch/bare.err"
[[ ! -e $scratch/bare-config/systemd/user ]] || fail 'setup without node should render no units'

bare_setup "$nvm_bin/node" > "$scratch/bare.out"
health=$scratch/bare-config/systemd/user/ogm-qa-game-health.service
assert_grep "Environment=\"PATH=$nvm_bin:" "$health"
rendered_path=$(sed -n 's/^Environment="PATH=\(.*\)"$/\1/p' "$health")
[[ $(env -i PATH="$rendered_path" bash -c 'type -P node') == "$nvm_bin/node" ]] ||
  fail 'the rendered unit PATH should resolve node'

env_mode=$(stat -c '%a' "$home/.config/ogm/env")
assert_eq "700" "$env_mode" "environment directory should be private"

expected_log=$'--user daemon-reload\n--user enable --now ogm-api ogm-review-watchdog ogm-rooms ogm-games ogm-commit ogm-voice-host ogm-intake ogm-drive-sync ogm-mock-broker ogm-backup.timer ogm-asset-watch.timer ogm-pack-watch.timer ogm-core-bump.timer ogm-qa-new-game.timer ogm-qa-publish-review.timer ogm-qa-held-review.timer ogm-review-cards.timer ogm-outside-changes.timer ogm-qa-game-health.timer ogm-qa-game-health-retry.timer ogm-qa-catalogue-retry.timer ogm-qa-catalogue-full.timer ogm-qa-release-health.timer ogm-qa-screenshot-refresh.timer ogm-milestone-unblock.timer ogm-app-wake.path ogm-telemetry-listen\n--user list-units ogm-* --no-pager'
actual_log=$(cat "$systemctl_log")
assert_eq "$expected_log" "$actual_log" "systemctl calls should follow the required order"

find "$unit_dir" -maxdepth 1 -type f -printf '%P %i %s %T@\n' | sort > "$scratch/tree-before"
run_setup > "$scratch/second.out"
assert_eq "$watch_hash" "$(sha256sum "$watch_env" | cut -d' ' -f1)" 'a second setup preserves the watcher credential'
find "$unit_dir" -maxdepth 1 -type f -printf '%P %i %s %T@\n' | sort > "$scratch/tree-after"
diff -u "$scratch/tree-before" "$scratch/tree-after"

expected_twice=$expected_log$'\n'$expected_log
actual_twice=$(cat "$systemctl_log")
assert_eq "$expected_twice" "$actual_twice" "a second run should make the same systemctl calls"

dry_home=$scratch/dry-home
dry_config=$scratch/dry-config
dry_log=$scratch/dry-systemctl.log
mkdir -p "$dry_home" "$dry_config"
HOME=$dry_home \
  XDG_CONFIG_HOME=$dry_config \
  OGM_SYSTEMCTL=$fake_bin/systemctl \
  OGM_SYSTEMCTL_LOG=$dry_log \
  PATH=$fake_bin:$PATH \
  "$repo/ops/bin/ogm-host-setup.sh" --dry-run > "$scratch/dry.out"

[[ ! -e "$dry_config/systemd/user" ]] || fail "dry run should not create the unit directory"
[[ ! -s "$dry_log" ]] || fail "dry run should not call systemctl"
assert_grep 'enable ogm-api ogm-review-watchdog ogm-rooms ogm-games ogm-commit ' "$scratch/dry.out"

stop_log=$scratch/stop-systemctl.log
HOME=$home \
  XDG_CONFIG_HOME=$config_home \
  OGM_SYSTEMCTL=$fake_bin/systemctl \
  OGM_SYSTEMCTL_LOG=$stop_log \
  PATH=$fake_bin:$PATH \
  "$repo/ops/bin/ogm-host-setup.sh" --stop
expected_stop='--user disable --now ogm-api ogm-review-watchdog ogm-rooms ogm-games ogm-commit ogm-voice-host ogm-intake ogm-drive-sync ogm-mock-broker ogm-backup.timer ogm-asset-watch.timer ogm-pack-watch.timer ogm-core-bump.timer ogm-qa-new-game.timer ogm-qa-publish-review.timer ogm-qa-held-review.timer ogm-review-cards.timer ogm-outside-changes.timer ogm-qa-game-health.timer ogm-qa-game-health-retry.timer ogm-qa-catalogue-retry.timer ogm-qa-catalogue-full.timer ogm-qa-release-health.timer ogm-qa-screenshot-refresh.timer ogm-milestone-unblock.timer ogm-app-wake.path ogm-telemetry-listen'
actual_stop=$(cat "$stop_log")
assert_eq "$expected_stop" "$actual_stop" "stop mode should disable every enabled unit"

# Socket activation (#2377): with the API ports in api.env, setup renders both sockets, stops the API once so the
# sockets can take its ports, and enables the sockets ahead of the API.
socket_log=$scratch/socket-systemctl.log
socket_setup() {
  HOME=$home \
    XDG_CONFIG_HOME=$config_home \
    OGM_SYSTEMCTL=$fake_bin/systemctl \
    OGM_SYSTEMCTL_LOG=$socket_log \
    PATH=$fake_bin:$PATH \
    "$repo/ops/bin/ogm-host-setup.sh" "$@"
}
printf 'OGM_API_PORT=8787\nOGM_PUBLIC_API_PORT="8788"\n' > "$home/.config/ogm/env/api.env"
# Ports alone are not enough: an older API must remain able to bind on rollback.
socket_setup > "$scratch/socket-unsafe.out"
[[ ! -e $unit_dir/ogm-api.socket ]] || fail 'sockets must not activate before the updater is guarded'
assert_grep 'Skipped ogm-api.socket: install the API socket rollback guard' "$scratch/socket-unsafe.out"
assert_not_grep '--user stop' "$socket_log"

# A marker alone is not proof that the updater contains the guard in the rollback path.
printf '#!/usr/bin/env bash\n# OGM_API_SOCKET_ROLLBACK_V1\n' > "$scratch/auto-update.sh"
export OGM_AUTO_UPDATE_SCRIPT=$scratch/auto-update.sh
socket_setup > "$scratch/socket-marker-only.out"
[[ ! -e $unit_dir/ogm-api.socket ]] || fail 'a marker without the rollback guard must not activate sockets'
assert_not_grep '--user stop' "$socket_log"

cp "$repo/ops/test/fixtures/api-socket-updater.sh" "$scratch/auto-update.sh"
patch --batch --fuzz=0 "$scratch/auto-update.sh" < "$repo/ops/patches/ogm-auto-update-api-socket-rollback.patch" > /dev/null
: > "$socket_log"
# First installation must not stop a running API whose environment still has different ports.
mkfifo "$scratch/api-ready"
OGM_API_PORT=8791 OGM_PUBLIC_API_PORT=8788 node -e 'console.log("ready"); setInterval(() => {}, 30000)' > "$scratch/api-ready" &
fake_api_pid=$!
trap 'kill "$fake_api_pid" 2>/dev/null || true; rm -rf -- "$scratch"' EXIT
read -r _ < "$scratch/api-ready"
if OGM_FAKE_API_ACTIVE=1 OGM_FAKE_API_PID=$fake_api_pid socket_setup > "$scratch/socket-running-port.out" 2>&1; then
  fail 'setup stopped a running API with different ports'
fi
kill "$fake_api_pid" 2>/dev/null || true
wait "$fake_api_pid" 2>/dev/null || true
trap 'rm -rf -- "$scratch"' EXIT
assert_not_grep '--user stop' "$socket_log"
: > "$socket_log"
OGM_API_PORT=8787 OGM_PUBLIC_API_PORT=8788 node -e 'console.log("ready"); setInterval(() => {}, 30000)' > "$scratch/api-ready" &
fake_api_pid=$!
trap 'kill "$fake_api_pid" 2>/dev/null || true; rm -rf -- "$scratch"' EXIT
read -r _ < "$scratch/api-ready"
OGM_FAKE_API_ACTIVE=1 OGM_FAKE_API_PID=$fake_api_pid socket_setup > "$scratch/socket.out"
kill "$fake_api_pid" 2>/dev/null || true
wait "$fake_api_pid" 2>/dev/null || true
trap 'rm -rf -- "$scratch"' EXIT
assert_grep 'ListenStream=127.0.0.1:8787' "$unit_dir/ogm-api.socket"
assert_grep 'FileDescriptorName=internal' "$unit_dir/ogm-api.socket"
assert_grep 'Service=ogm-api.service' "$unit_dir/ogm-api.socket"
assert_grep 'ListenStream=127.0.0.1:8788' "$unit_dir/ogm-api-public.socket"
assert_grep 'FileDescriptorName=public' "$unit_dir/ogm-api-public.socket"
assert_not_grep 'Environment="PATH=' "$unit_dir/ogm-api.socket"
assert_grep '--user stop ogm-api.service ogm-api.socket ogm-api-public.socket' "$socket_log"
assert_grep '--user enable --now ogm-api.socket ogm-api-public.socket ogm-api ogm-review-watchdog ' "$socket_log"
: > "$socket_log"
socket_setup > "$scratch/socket-again.out"
assert_not_grep '--user stop' "$socket_log"
assert_grep '--user enable --now ogm-api.socket ogm-api-public.socket ogm-api ' "$socket_log"
unset OGM_AUTO_UPDATE_SCRIPT
: > "$socket_log"
socket_setup > "$scratch/socket-saved-updater.out"
assert_not_grep '--user disable --now' "$socket_log"
assert_grep '--user enable --now ogm-api.socket ogm-api-public.socket ogm-api ' "$socket_log"
: > "$socket_log"
# A socket left inactive (an earlier run failed to bind it) stops the API again so the socket can bind.
: > "$socket_log"
OGM_FAKE_INACTIVE=ogm-api.socket socket_setup > "$scratch/socket-inactive.out"
assert_grep '--user stop ogm-api.service ogm-api.socket ogm-api-public.socket' "$socket_log"
: > "$socket_log"
# If socket activation fails after a stop, release partial sockets and restart the API with direct binds.
if OGM_FAKE_INACTIVE=ogm-api.socket OGM_FAKE_FAIL_ENABLE_ONCE=1 socket_setup > "$scratch/socket-enable-failed.out" 2>&1; then
  fail 'setup should report failed socket activation'
fi
assert_grep '--user disable --now ogm-api.socket ogm-api-public.socket' "$socket_log"
assert_grep '--user restart ogm-api.service' "$socket_log"
: > "$socket_log"
# Invalid final values must never stop a healthy API or overwrite its socket units.
cp "$unit_dir/ogm-api.socket" "$scratch/socket-before-invalid"
for invalid in 0 65536 8788 bad '" 8787 "'; do
  printf 'OGM_API_PORT=8787\nOGM_API_PORT=%s\nOGM_PUBLIC_API_PORT=8788\n' "$invalid" > "$home/.config/ogm/env/api.env"
  if socket_setup > "$scratch/socket-invalid.out" 2>&1; then fail "accepted invalid API port: $invalid"; fi
  cmp "$unit_dir/ogm-api.socket" "$scratch/socket-before-invalid"
  assert_not_grep '--user stop' "$socket_log"
  assert_not_grep '--user disable --now' "$socket_log"
done

# A port change while sockets are live must be rejected before touching them.
printf 'OGM_API_PORT=8787\nOGM_API_PORT=8790   \nOGM_PUBLIC_API_PORT="8788"\n' > "$home/.config/ogm/env/api.env"
if socket_setup > "$scratch/socket-live-port.out" 2>&1; then fail 'changed a live socket port'; fi
cmp "$unit_dir/ogm-api.socket" "$scratch/socket-before-invalid"
assert_not_grep '--user stop' "$socket_log"
: > "$socket_log"
# After a controlled stop the last assignment is rendered, including its trailing whitespace.
OGM_FAKE_ALL_INACTIVE=1 socket_setup > "$scratch/socket-port.out"
assert_grep 'ListenStream=127.0.0.1:8790' "$unit_dir/ogm-api.socket"
assert_grep '--user stop ogm-api.service ogm-api.socket ogm-api-public.socket' "$socket_log"
: > "$socket_log"
# Losing proof of a compatible updater must also disable previously installed sockets.
printf '#!/usr/bin/env bash\n# OGM_API_SOCKET_ROLLBACK_V1\n' > "$scratch/auto-update.sh"
if OGM_FAKE_FAIL_DISABLE=1 socket_setup > "$scratch/socket-disable-failed.out"; then
  fail 'setup must fail if it cannot release unsafe sockets'
fi
assert_not_grep '--user enable --now' "$socket_log"
: > "$socket_log"
socket_setup > "$scratch/socket-unguarded.out"
assert_grep '--user disable --now ogm-api.socket ogm-api-public.socket' "$socket_log"
: > "$socket_log"
socket_setup --stop
assert_grep '--user disable --now ogm-api-public.socket ogm-api.socket ogm-api ogm-review-watchdog ' "$socket_log"

printf 'host setup tests passed\n'
