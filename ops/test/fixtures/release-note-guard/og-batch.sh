#!/usr/bin/env bash
# Minimal host loop around the release-note patch. The fixture stops before CI and GitHub's merge call.
set -u
W0=$1 BASE=$2
shift 2
OG=$W0 D=$OG_RELEASE_TEST_HOME R=example/games
declare -A SHA BR
inb=() order=()
for sha in "$@"; do
  P=$((${#order[@]} + 1))
  order+=("$P")
  SHA[$P]=$sha
  BR[$P]="feature/$P"
done
plog() { printf '#%s %s\n' "$1" "$2"; }
fin() { printf '%s: exit=%s\n' "$1" "$2"; }
ticket() { :; }
for P in "${order[@]}"; do
  merge_base=$(git -C "$OG" merge-base "$BASE" "${SHA[$P]}")
  if false; then
    if [ -n "$(ticket "$P")" ]; then
      exit 99
    fi
    fin "$P" 1; continue; fi
  if git -C "$W0" -c user.name=ci -c user.email=ci@local merge -q --no-ff --no-edit "${SHA[$P]}" >/dev/null 2>&1; then inb+=("$P"); continue; fi
  git -C "$W0" merge --abort 2>/dev/null
  if git -C "$OG" merge-tree --write-tree "$BASE" "${SHA[$P]}" >/dev/null 2>&1; then plog "$P" "conflicts with an earlier PR of this batch; next batch"; fin "$P" 2; continue; fi
  exit 99
done
echo "batch candidates: ${inb[*]}"
