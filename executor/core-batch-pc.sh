#!/usr/bin/env bash
# Forward an exact core batch snapshot to the optional PC runner.
set -euo pipefail
umask 077

defer() {
  printf 'core batch PC unavailable: %s\n' "$*" >&2
  exit 2
}

[[ $# == 2 && $2 =~ ^[a-f0-9]{40}$ ]] || defer 'usage: core-batch-pc.sh <tree> <base-sha>'
host=${CORE_BATCH_PC_HOST:-}
[[ $host =~ ^([[:alnum:]_][[:alnum:]_.-]*@)?[[:alnum:]][[:alnum:]_.-]*$ ]] || defer 'set CORE_BATCH_PC_HOST to a known SSH alias'
base=$2
head=$(git -C "$1" rev-parse --verify HEAD) || defer 'cannot resolve scratch HEAD'
[[ $head =~ ^[a-f0-9]{40}$ ]] || defer 'expected a full SHA-1 scratch HEAD'
git -C "$1" merge-base --is-ancestor "$base" "$head" || defer 'base is not an ancestor of the batch'

bundle=/dev/null
if [[ $head != "$base" ]]; then
  scratch=$(mktemp -d "${TMPDIR:-/tmp}/core-batch-pc-send.XXXXXX") || defer 'cannot create transport scratch'
  trap 'rm -rf -- "$scratch"' EXIT
  bundle="$scratch/batch.bundle"
  git -C "$1" bundle create "$bundle" HEAD "^$base" || defer 'cannot bundle the scratch head'
fi

result=0
ssh_options=(
  -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=5
  -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ClearAllForwardings=yes -o ForwardAgent=no
)
ssh "${ssh_options[@]}" -- "$host" core-batch-pc-receive "$head" "$base" < "$bundle" || result=$?
case "$result" in
  0|1|3) exit "$result" ;;
  *) defer "remote receiver exited $result" ;;
esac
