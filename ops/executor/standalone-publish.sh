#!/usr/bin/env bash
set -euo pipefail
[[ $# == 6 ]] || { echo 'expected executor directory, slug, checkout, merge SHA, publisher and binding' >&2; exit 2; }
D=$1 S=$2
patches=$(dirname -- "$(dirname -- "$(realpath -- "$0")")")/patches
set +e
source "$patches/og-publish-scope.sh"
set -e
source "$patches/og-publish-slots.sh"
source "$patches/og-publish-sha.sh"
OG_PUBLISH_REMOTE=$(git -C "$3" remote get-url origin)
OG_PUBLISH_SHA=$4 OG_PUBLISH_SHA_WAIT=0 og_publish_fetch_main "$3"
receipt=$(mktemp "${TMPDIR:-/tmp}/ogm-standalone-publish.XXXXXX")
trap 'rm -f -- "$receipt"' EXIT
set +e
"$5" "$S" --sha "$4" --checkout "$3" --expected-binding "$6" --json > "$receipt"
result=$?
set -e
printf '\nOGM_STANDALONE_RECEIPT_BEGIN\n'
cat "$receipt"
printf '\nOGM_STANDALONE_RECEIPT_END\n'
exit "$result"
