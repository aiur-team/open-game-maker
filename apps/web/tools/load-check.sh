#!/usr/bin/env bash
# Serve a staged app build and record a throttled phone visit until the castle town on its start page reports ready.
# deploy.sh runs it for Netlify, ops/bin/ogm-app-deploy before the upload to Cloudflare (#3840).
#
# usage: load-check.sh <staged dir>      OGM_DEPLOY_LOAD_SECONDS: how long to wait for the town (240)
# exit 0 the town reported town-ready; 1 it did not, or the visit failed; 64 bad usage. The recording stays in $TMPDIR.
set -uo pipefail

[[ $# == 1 && -f "$1/ogm-build.json" ]] || { printf 'usage: load-check.sh <staged dir>\n' >&2; exit 64; }
site="$(realpath "$1")"
web="$(realpath "$(dirname "${BASH_SOURCE[0]}")/..")"
origin=http://127.0.0.1:43171
record_dir="$(mktemp -d)" || exit 1
preview_log="$record_dir/preview.log"
load_log="$record_dir/loadrec.log"

# The bin shim execs node, so preview_pid is the server itself.
"$web/node_modules/.bin/vite" preview "$web" \
  --host 127.0.0.1 --port 43171 --strictPort --outDir "$site" >"$preview_log" 2>&1 &
preview_pid=$!
trap 'kill "$preview_pid" 2>/dev/null; wait "$preview_pid" 2>/dev/null' EXIT

# Two deploys can run from two checkouts: a server on this port counts only when it serves this build.
serving() { curl --fail --silent --max-time 5 "$origin/ogm-build.json" | cmp --silent - "$site/ogm-build.json"; }
for _attempt in {1..40}; do
  if serving; then break; fi
  sleep 0.25
done
if ! serving; then
  sed -n '1,120p' "$preview_log" >&2
  printf 'load check: %s does not serve this build\n' "$origin" >&2
  exit 1
fi

if ! node "$web/tools/loadrec.mjs" "$record_dir" "$origin/" "${OGM_DEPLOY_LOAD_SECONDS:-240}" >"$load_log"; then
  sed -n '1,160p' "$load_log"
  exit 1
fi
sed -n '1,160p' "$load_log"

video="$(find "$record_dir" -maxdepth 1 -type f -name '*.webm' | head -n 1)"
if [[ -z "$video" ]]; then
  printf '%s\n' 'load recording did not produce a video' >&2
  exit 1
fi
sheet="$record_dir/sheet.png"
ffmpeg -loglevel error -ss 0 -t 3 -i "$video" \
  -vf 'fps=12.5,scale=156:-2,tile=10x4' -frames:v 1 "$sheet" || exit 1

town_ready="$(grep ' msg town-ready$' "$load_log" | tail -n 1)"
printf 'contact sheet: %s\n' "$sheet"
if [[ -z "$town_ready" ]]; then
  printf '%s\n' 'deploy: load check did not report town-ready' >&2
  exit 1
fi
printf 'town-ready: %s\n' "$town_ready"
