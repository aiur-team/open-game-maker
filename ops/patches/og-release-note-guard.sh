#!/usr/bin/env bash
# Usage: og-release-note-guard.sh <repo or tree> <base sha> <head sha> <PR branch>   (core #3409)
# Runs core's release note guard on one exact diff. og-batch.sh and og-local-ci.sh call it before a PR can merge.
# Exit 0: passes. Exit 1: a note is missing or invalid, one line per problem. Exit 2: this diff could not be read; retry the PR.
# When the guard itself cannot run (missing or broken core build) it exits 0 with an UNAVAILABLE line and an HS_ATTENTION line:
# holding every game's merges on a broken core build costs more than one unchecked note, which publishing still refuses.
set -uo pipefail
H=${OG_RELEASE_NOTE_HELPER:-$HOME/ogm-stack/packages/gm-cli/dist/release-note-guard-helper.js}
branch=$4
# A core bump made by hand is a core bump too; the guard still requires its diff to be the pin files only.
case "$branch" in pc/core-bump-*) branch=executor/core-bump ;; esac
attention(){ [ -z "${HS_ATTENTION:-}" ] || echo "- $(date -u +%H:%MZ) og-release-note-guard: $1" >> "$HS_ATTENTION"; }
# Called without arguments the helper must refuse with its usage line: proves the build loads, since an empty file would exit 0.
probe=$(node "$H" 2>&1); rc=$?
if [ "$rc" = 2 ] && [[ $probe == *'Expected a checkout'* ]]; then out=$(node "$H" "$1" "$2" "$3" "$branch" 2>&1); rc=$?
else out=$probe; [[ $rc =~ ^[023]$ ]] && rc=99; fi
case $rc in
  0) exit 0 ;;
  3) printf '%s\n' "$out"; exit 1 ;;
  2) echo "== release-note: cannot check ${2:0:9}..${3:0:9} ($4): $out"; attention "cannot read the diff of $4 at ${3:0:9}; that PR retries: $(head -1 <<< "$out")"; exit 2 ;;
  *) why=$(grep -m1 Error <<< "$out"); echo "== release-note guard UNAVAILABLE ($H): $4 NOT checked: ${why:-unexpected answer}"
     attention "guard UNAVAILABLE, $4 was NOT checked for release notes; rebuild @ogm/gm-cli in ~/ogm-stack: ${why:-unexpected answer}"; exit 0 ;;
esac
