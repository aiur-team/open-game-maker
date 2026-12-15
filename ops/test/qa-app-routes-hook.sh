#!/usr/bin/env bash
# The deploy hook checks the QA account's Activity, Resources and review screens on every deploy.
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
stack=$scratch/stack
git init -q "$stack"
git -C "$stack" -c user.name=t -c user.email=t@example.test commit --allow-empty -qm base
base=$(git -C "$stack" rev-parse HEAD)
git -C "$stack" -c user.name=t -c user.email=t@example.test commit --allow-empty -qm deploy
head=$(git -C "$stack" rev-parse HEAD)

cat > "$scratch/gm" <<'GM'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$OGM_TEST_CALLS"
[[ $* == 'qa app-routes' ]] || exit 99
rc=${OGM_TEST_APP_ROUTES_RC:-0}
printf 'exit=%s qa-app-routes\n' "$rc"
exit "$rc"
GM
cat > "$scratch/session" <<'SESSION'
#!/usr/bin/env bash
echo session >> "$OGM_TEST_CALLS"
SESSION
printf '#!/usr/bin/env bash\nexit 0\n' > "$scratch/pass"
chmod +x "$scratch/gm" "$scratch/session" "$scratch/pass"
export OGM_QA_ROOT=$scratch/state OGM_TEST_CALLS=$scratch/calls
export OGM_QA_GM=$scratch/gm OGM_QA_SESSION_CMD=$scratch/session
export OGM_QA_GAME_HEALTH=$scratch/pass OGM_QA_PHONE_PERFORMANCE=$scratch/pass OGM_QA_PAID_APIS=$scratch/pass OGM_QA_TEST_GAMES=$scratch/pass
hook=$repo/ops/bin/ogm-qa-review-hook
attention=$scratch/attention

"$hook" "$base" "$head" --repo "$stack" --attention "$attention" > "$scratch/out"
assert_eq $'session\nqa app-routes' "$(cat "$scratch/calls")" 'the route check uses one fresh session on an unrelated deploy'
short=$(git -C "$stack" rev-parse --short=12 "$head")
assert_grep 'exit=0 qa-app-routes' "$OGM_QA_ROOT/app-routes-e2e/$short.log"
[[ ! -e $attention ]] || fail 'passing routes woke the Executor'

set +e
OGM_TEST_APP_ROUTES_RC=1 "$hook" "$base" "$head" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a route failure fails the deploy hook'
assert_grep 'qa-app-routes failed on' "$attention"
assert_grep 'exit=1 qa-app-routes' "$scratch/out"
echo 'qa-app-routes-hook: ok'
