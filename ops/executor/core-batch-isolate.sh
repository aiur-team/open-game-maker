#!/usr/bin/env bash
# Keep candidate lifecycle scripts away from the Executor account and host services.
set -euo pipefail

defer() {
  printf 'core batch sandbox unavailable: %s\n' "$*" >&2
  exit 2
}

[[ $# == 2 && $2 =~ ^[0-9a-f]{40}$ ]] || defer 'usage: core-batch-isolate.sh <tree> <base-sha>'
tree=$(realpath -e -- "$1") || defer 'could not resolve scratch tree'
runner=$(dirname "$(readlink -f "$0")")/core-batch-ci.sh
command -v bwrap >/dev/null || defer 'bubblewrap is missing'
node=$(readlink -f "$(command -v node)") || defer 'node is missing'
pnpm=$(command -v pnpm) || defer 'pnpm is missing'
node_dir=$(dirname "$(dirname "$node")")
[[ $node_dir != / && -x $node_dir/bin/node ]] || defer 'could not resolve the Node installation'
root=$(dirname "$(dirname "$(dirname "$runner")")")
store=${CORE_BATCH_PNPM_STORE:-$(cd "$root" && "$pnpm" store path)} || defer 'could not resolve the pnpm store'
corepack=${COREPACK_HOME:-$HOME/.cache/node/corepack}
[[ -d $store ]] || defer 'prime the pinned pnpm store before running local CI'
store_version=$(basename "$store")
[[ $store_version =~ ^v[0-9]+$ ]] || defer 'expected the versioned path printed by pnpm store path'

mounts=(--ro-bind /usr /usr --ro-bind-try /etc/passwd /etc/passwd --ro-bind-try /etc/group /etc/group)
for entry in files index; do
  [[ -d $store/$entry ]] || defer 'prime the pinned pnpm store before running local CI'
  mounts+=(--ro-bind "$store/$entry" "/pnpm-store/$store_version/$entry")
done
for dir in /bin /sbin /lib /lib64; do
  if [[ -L $dir ]]; then
    mounts+=(--symlink "$(readlink "$dir")" "$dir")
  elif [[ -d $dir ]]; then
    mounts+=(--ro-bind "$dir" "$dir")
  fi
done
if [[ $node_dir != /usr && $node_dir != /usr/* ]]; then
  mounts+=(--ro-bind "$node_dir" "$node_dir")
fi
# A standalone pnpm on the host need not share Node's installation.
pnpm_file=$(readlink -f "$pnpm")
if [[ ! -x $node_dir/bin/pnpm && $pnpm_file != /usr/* ]]; then
  mounts+=(--ro-bind "$pnpm_file" /usr/local/bin/pnpm)
fi
if [[ -d $corepack ]]; then
  mounts+=(--ro-bind "$corepack" /corepack)
fi

# The Executor's bare object database stays immutable. The PC receiver uses
# its own objects, so it needs no extra mount.
alternates=$tree/.git/objects/info/alternates
if [[ -f $alternates ]]; then
  IFS= read -r objects < "$alternates"
  [[ -d $objects && $objects == /*/objects ]] || defer 'invalid alternate object directory'
  mounts+=(--ro-bind "$objects" "$objects")
fi

code=0
bwrap --unshare-all --unshare-user --disable-userns --cap-drop ALL --die-with-parent --new-session --clearenv \
  --tmpfs /tmp "${mounts[@]}" --proc /proc --dev /dev --dir /tmp/core-batch-home \
  --bind "$tree" /checkout --ro-bind "$runner" /core-batch-ci.sh \
  --chdir /checkout --setenv HOME /tmp/core-batch-home --setenv PATH "$node_dir/bin:/usr/local/bin:/usr/bin:/bin" \
  --setenv COREPACK_HOME /corepack --setenv COREPACK_ENABLE_NETWORK 0 --setenv COREPACK_DEFAULT_TO_LATEST 0 \
  --setenv CORE_BATCH_OFFLINE 1 --setenv CORE_BATCH_PNPM_STORE /pnpm-store \
  -- /bin/bash -c '/bin/bash /core-batch-ci.sh /checkout "$1"; rc=$?; [[ $rc != 1 ]] || exit 41; exit "$rc"' \
  bash "$2" || code=$?

case $code in
  0) exit 0 ;;
  41) exit 1 ;;
  3) exit 3 ;;
  *) defer "CI did not complete (exit $code)" ;;
esac
