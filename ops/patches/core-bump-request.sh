#!/usr/bin/env bash
# Install beside auto-update.sh in the Executor directory.
# A request names the games that need the core; an open-games ticket (open-games#N) names its game:<slug> labels
# when --game is omitted. A request with no games moves every affected game except the held ones.
set -euo pipefail
E=$(cd "$(dirname "$0")" && pwd)
usage() {
  echo "usage: core-bump-request.sh <ticket-number|open-games#number> [40-character-core-sha] [--game <slug>]... | --cancel" >&2
  exit 2
}
if [ "${1:-}" = --cancel ]; then
  [ $# -eq 1 ] || usage
else
  ticket=${1:-}; target=main; games=()
  [ $# -ge 1 ] || usage
  shift
  if [ $# -gt 0 ] && [[ "$1" != --game ]]; then target=$1; shift; fi
  while [ $# -gt 0 ]; do
    [ "$1" = --game ] && [ $# -ge 2 ] && [[ "$2" =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage
    games+=("$2"); shift 2
  done
  [[ "$target" =~ ^(main|[0-9a-fA-F]{40})$ ]] || usage
  if [[ "$ticket" =~ ^open-games#([0-9]+)$ ]]; then
    number=${BASH_REMATCH[1]}
    if [ ${#games[@]} -eq 0 ]; then
      labels=$(gh issue view "$number" -R its-everdred/open-games --json labels -q '.labels[].name') ||
        { echo "cannot read the labels of $ticket; name its games with --game" >&2; exit 1; }
      while read -r label; do [[ "$label" =~ ^game:([a-z0-9][a-z0-9-]*)$ ]] && games+=("${BASH_REMATCH[1]}"); done <<< "$labels"
    fi
  elif [[ "$ticket" =~ ^[0-9]+$ ]]; then
    number=$ticket; ticket="#$ticket"
  else
    usage
  fi
fi
# Serialize with the bump worker so a replacement cannot be consumed by an older pass.
(
  flock 7
  if [ "${1:-}" = --cancel ]; then
    rm -f "$E/.core-bump-request" "$E/.core-bump-active"
    exit 0
  fi
  if [ -e "$E/.core-bump-request" ]; then
    echo "a core bump request is already pending" >&2
    exit 1
  fi
  scope=
  if [ ${#games[@]} -gt 0 ]; then scope="games=$(printf '%s\n' "${games[@]}" | sort -u | paste -sd, -) "; fi
  tmp=$(mktemp "$E/.core-bump-request.XXXXXX")
  trap 'rm -f "$tmp"' EXIT
  printf '%s %s %s\n' "$target" "$number" "${scope}requested by ticket $ticket at $(date -u +%FT%T.%NZ)" > "$tmp"
  mv -f "$tmp" "$E/.core-bump-request"
) 7>"$E/.og-checkout.lock"
