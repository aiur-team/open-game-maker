#!/usr/bin/env bash
# Install as core-batch-pc-receive on the approved PC runner's SSH PATH.
set -euo pipefail
umask 077

defer() {
  printf 'core batch PC receiver unavailable: %s\n' "$*" >&2
  exit 2
}

[[ $# == 2 && $1 =~ ^[a-f0-9]{40}$ && $2 =~ ^[a-f0-9]{40}$ ]] || defer 'expected full head and base SHAs'
head=$1
base=$2
source=$(readlink -f -- "$0") || defer 'cannot find the receiver source'
checkout=${CORE_BATCH_CHECKOUT:-$(dirname "$(dirname "$source")")}
runner="$checkout/ops/executor/core-batch-isolate.sh"
[[ -x $runner ]] || defer 'trusted checkout is missing the isolated CI runner'

slots=${CORE_BATCH_PC_CI_DIR:-"$HOME/ogm-ci"}
[[ -d $slots ]] || defer 'PC CI slot directory has not been provisioned'
shopt -s nullglob
lock_fds=()
for lock in "$slots"/.batch.lock "$slots"/.batch?*.lock "$slots"/.run.lock; do
  exec {lock_fd}>>"$lock" || defer "cannot open PC CI lock ${lock##*/}"
  lock_fds+=("$lock_fd")
  flock -n "$lock_fd" || defer "PC CI slot ${lock##*/} is busy"
done

scratch=$(mktemp -d "${TMPDIR:-/tmp}/core-batch-pc-receive.XXXXXX") || defer 'cannot create a scratch checkout'
trap 'rm -rf -- "$scratch"' EXIT
tree="$scratch/tree"

objects=$(git -C "$checkout" rev-parse --path-format=absolute --git-common-dir) || defer 'cannot locate trusted Git objects'
git init -q --template= "$tree" || defer 'cannot initialize the scratch checkout'
mkdir -p "$tree/.git/objects/info" || defer 'cannot create the scratch Git object directory'
printf '%s\n' "$objects/objects" > "$tree/.git/objects/info/alternates" || defer 'cannot use the trusted Git objects'

cached_main=$(git -C "$checkout" rev-parse --verify refs/remotes/origin/main 2>/dev/null ||
  git -C "$checkout" rev-parse --verify refs/heads/main 2>/dev/null) || cached_main=
if [[ -z $cached_main ]] || ! git -C "$tree" merge-base --is-ancestor "$base" "$cached_main" 2>/dev/null; then
  origin=$(git -C "$checkout" remote get-url origin) || defer 'trusted checkout has no origin for refreshing main'
  GIT_TERMINAL_PROMPT=0 git -C "$tree" -c credential.helper= fetch -q --no-tags -- "$origin" \
    refs/heads/main:refs/core-batch/main || defer 'cannot refresh main in the scratch checkout'
  git -C "$tree" merge-base --is-ancestor "$base" refs/core-batch/main || defer 'base is not an ancestor of trusted main'
fi

if [[ $head != "$base" ]]; then
  bundle="$scratch/batch.bundle"
  cat > "$bundle" || defer 'cannot receive the batch bundle'
  refs=$(git bundle list-heads "$bundle") || defer 'cannot read the batch bundle'
  [[ $refs == "$head HEAD" ]] || defer 'bundle HEAD does not match the expected commit'
  git -C "$tree" fetch -q --no-tags -- "$bundle" HEAD:refs/core-batch/head || defer 'cannot import the batch bundle'
  git -C "$tree" merge-base --is-ancestor "$base" "$head" || defer 'bundle head is not based on the expected main'
fi
GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -C "$tree" -c core.hooksPath=/dev/null checkout -q --detach "$head" ||
  defer 'cannot check out the exact batch head'

result=0
(
  for lock_fd in "${lock_fds[@]}"; do
    exec {lock_fd}>&-
  done
  exec "$runner" "$tree" "$base"
) || result=$?
case "$result" in
  0|1|3) exit "$result" ;;
  *) defer "isolated CI exited $result" ;;
esac
