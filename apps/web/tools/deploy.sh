#!/usr/bin/env bash
# Build, inspect, and deploy the public app site.
# Host-local inputs (all gitignored) are the origins and OGM_INSTANCE_ALL_ASSETS in web.env, assets-local/,
# scripts/audio/.venv/,
# prototypes/ui-v0/site/assets/, prototypes/studio-v0/{town,demo}/, and
# apps/web/title-town/models/{bake,sprites,variants,candidates,mdungeon}/.
set -euo pipefail

ROOT="$(realpath "$(dirname "${BASH_SOURCE[0]}")/../../..")"
DRY_RUN=false
NIGHTLY_SHA=''
WEB_PREVIOUS_SHA=''
# --stage <dir>: build with the same-origin API and copy the payload to <dir> for the internal preview (#1660,
# ops/bin/ogm-web-preview), and stop: no load check, no upload, no publish record, no Netlify credit.
STAGE_DIR=''
# --worker <dir>: the public build for the Cloudflare Worker (#3644, ops/bin/ogm-app-deploy), staged the same way. It
# reads asset bytes from the public asset origin and carries the Worker's page rules in place of Netlify's.
WORKER=false
case "${1:-}" in
  '') ;;
  --dry-run) DRY_RUN=true ;;
  --stage) STAGE_DIR="${2:?usage: $0 --stage <dir>}" ;;
  --worker) STAGE_DIR="${2:?usage: $0 --worker <dir>}"; WORKER=true ;;
  --nightly) NIGHTLY_SHA="${2:?usage: $0 --nightly <core main SHA>}" ;;
  *) printf 'usage: %s [--dry-run | --stage <dir> | --worker <dir>]\n' "$0" >&2; exit 2 ;;
esac

# shellcheck source=deploy-lib.sh
source "$ROOT/apps/web/tools/deploy-lib.sh"
BUILD_GIT_SHA="$(git -C "$ROOT" rev-parse HEAD)"
if [[ "$DRY_RUN" == false && -z "$STAGE_DIR" ]]; then
  DEPLOY_MODE=manual
  if [[ -n "$NIGHTLY_SHA" ]]; then
    if [[ "$BUILD_GIT_SHA" != "$NIGHTLY_SHA" ]]; then
      printf 'deploy: the main checkout moved before the nightly deploy started\n' >&2
      exit 1
    fi
    DEPLOY_MODE=nightly
  fi
  # shellcheck source=deploy-state.sh
  source "$ROOT/apps/web/tools/deploy-state.sh"
  status=0
  web_deploy_lock "$DEPLOY_MODE" && web_deploy_allowed "$DEPLOY_MODE" "$BUILD_GIT_SHA" || status=$?
  if ((status == 75)); then exit 0; fi
  if ((status != 0)); then exit "$status"; fi
fi

# Staging and publishing share generated directories when they use the same checkout.
# The publisher acquires its separate, host-wide lock above before reaching this point.
checkout_git_dir=$(git -C "$ROOT" rev-parse --absolute-git-dir)
exec {deploy_lock_fd}>>"$checkout_git_dir/ogm-web-deploy.lock"
flock -w 3600 "$deploy_lock_fd"

DEPLOY_STARTED="$(date +%s)"
DEPLOY_DIR="$(mktemp -d)"
PREVIEW_PID=''
PROTO_PID=''
PROTO_LOG=''
CHECKS_FILE="$DEPLOY_DIR.checks.jsonl"
CHECKS_SHA=''
CHECKS_SIZES=''
PUBLISH_RESULT=skipped
RECORD_DEPLOY=false
BUILD_GIT_SHORT="$(git -C "$ROOT" rev-parse --short "$BUILD_GIT_SHA")"
WEB_QA_RESULT=passed
record_check() {
  printf '{"name":"%s","result":"%s"}\n' "$1" "$2" >>"$CHECKS_FILE"
  if [[ "$PUBLISH_RESULT" == published && "$2" == failed ]]; then WEB_QA_RESULT=failed; fi
}
cleanup() {
  local deploy_status=$?
  if [[ "$RECORD_DEPLOY" == true ]]; then
  if ((deploy_status != 0)) && ! grep -q '"result":"failed"' "$CHECKS_FILE" 2>/dev/null; then record_check preparation failed; fi
  if [[ ! -s "$CHECKS_FILE" ]]; then record_check preparation failed; fi
  # This metadata file is outside the staged output and never uploaded.
  CHECKS_SHA="$CHECKS_SHA" CHECKS_SIZES="$CHECKS_SIZES" PUBLISH_RESULT="$PUBLISH_RESULT" DEPLOY_STARTED="$DEPLOY_STARTED" BUILD_GIT_SHA="$BUILD_GIT_SHA" \
    node -e 'const fs=require("node:fs"); const dir=process.argv[1];
      const checks=fs.readFileSync(dir+".checks.jsonl","utf8").trim().split("\n").map(JSON.parse);
      const gitSha=process.env.BUILD_GIT_SHA;
      fs.writeFileSync(dir+".record.json",JSON.stringify({gitSha,surface:"app",attemptedAt:new Date(Number(process.env.DEPLOY_STARTED)*1000).toISOString(),sizes:process.env.CHECKS_SIZES ? [process.env.CHECKS_SIZES] : [],checks,publishResult:process.env.PUBLISH_RESULT,...(process.env.CHECKS_SHA ? {artifactSha256:process.env.CHECKS_SHA} : {})}));' "$DEPLOY_DIR" &&
    node "$ROOT/apps/web/tools/record-publish-checks.mjs" "$DEPLOY_DIR.record.json" ||
    printf '%s\n' 'deploy: could not record app publish checks' >&2
  fi
  rm -f -- "$DEPLOY_DIR.record.json" "$CHECKS_FILE"

  # Let a background prototype build finish so a retry never runs two builds over the same trees.
  if [[ -n "$PROTO_PID" ]]; then
    wait "$PROTO_PID" 2>/dev/null || true
  fi
  if [[ -n "$PROTO_LOG" ]]; then
    rm -f -- "$PROTO_LOG"
  fi
  if [[ -n "$PREVIEW_PID" ]]; then
    kill "$PREVIEW_PID" 2>/dev/null || true
    wait "$PREVIEW_PID" 2>/dev/null || true
  fi
  rm -rf -- "$DEPLOY_DIR"
  return "$deploy_status"
}
trap cleanup EXIT

require_directory() {
  if [[ ! -d "$1" ]]; then
    printf 'deploy: required host-local directory is missing: %s\n' "$1" >&2
    exit 1
  fi
}

# Without it the build falls back to 127.0.0.1, which a phone cannot load; the reader refuses when it is unset.
GAMES_ORIGIN="$(node "$ROOT/apps/web/tools/games-origin.mjs")"
if [[ -z "$GAMES_ORIGIN" ]]; then
  printf '%s\n' 'deploy: the games origin reader printed nothing' >&2
  exit 1
fi
printf 'games origin: %s (OGM_APP_ORIGIN in games.env must list this app for frame-ancestors)\n' "$GAMES_ORIGIN"

INSTANCE_ALL_ASSETS="$(node "$ROOT/apps/web/tools/games-origin.mjs" --instance-all-assets)"
ASSET_FILTER_ARGS=()
if [[ "$INSTANCE_ALL_ASSETS" == 1 ]]; then
  printf '%s\n' 'instance assets: every host-library asset used by the screens is enabled'
else
  printf '%s\n' 'instance assets: public-only mode is enabled'
  ASSET_FILTER_ARGS+=(--public)
fi
INSTANCE_LOGO_URL="$(node "$ROOT/apps/web/tools/instance-branding.mjs")"
SITE_ORIGIN="$(node "$ROOT/apps/web/tools/games-origin.mjs" --site-origin)"

# The public app reaches /api and /auth through its host's same-site proxy and reads asset bytes from the asset origin,
# never through that host (#3305). Preview stages serve everything from the loopback same-origin proxy.
ASSET_ORIGIN=''
REDIRECTS=''
if [[ -z "$STAGE_DIR" || "$WORKER" == true ]]; then
  ASSET_ORIGIN="$(node "$ROOT/apps/web/tools/games-origin.mjs" --asset-origin)"
fi
GAMES_CDN_ORIGIN=''
if [[ "$WORKER" == true ]]; then
  GAMES_CDN_ORIGIN="$(node "$ROOT/apps/web/tools/games-origin.mjs" --games-cdn-origin)"
  printf 'published games: %s\n' "${GAMES_CDN_ORIGIN:-from the games origin above}"
fi
if [[ -z "$STAGE_DIR" ]]; then
  REDIRECTS="$(node "$ROOT/apps/web/tools/redirects.mjs")"
fi
if [[ "$DRY_RUN" == true ]]; then
  printf '%s\n' "$REDIRECTS"
fi

require_directory "$ROOT/assets-local"
require_directory "$ROOT/scripts/audio/.venv"
require_directory "$ROOT/prototypes/ui-v0/site/assets"
require_directory "$ROOT/prototypes/studio-v0/town"
require_directory "$ROOT/prototypes/studio-v0/demo"
require_directory "$ROOT/apps/web/title-town/models/bake"
require_directory "$ROOT/apps/web/title-town/models/sprites"
require_directory "$ROOT/apps/web/title-town/models/variants"
require_directory "$ROOT/apps/web/title-town/models/candidates"
require_directory "$ROOT/apps/web/title-town/models/mdungeon"

[[ -n "$STAGE_DIR" ]] || RECORD_DEPLOY=true
if ! source_unchanged "$ROOT" "$BUILD_GIT_SHA"; then
  record_check 'source integrity' failed
  printf '%s\n' 'deploy: commit or source files changed; commit the changes before deploying' >&2
  exit 1
fi

TC="$ROOT/apps/web/title-town"
PACKS="$ROOT/assets-local/packs"
# Step results keyed by their inputs; delete this directory to force every step.
CACHE="$ROOT/node_modules/.cache/ogm-deploy"
if [[ ! -d "$TC/vendor" ]]; then
  timed title-town-vendor bash "$TC/tools/build.sh"
fi
if [[ ! -d "$TC/models/sounds" ]]; then
  timed title-town-sounds bash "$TC/tools/sounds.sh"
fi

# The archived prototype's generated art/, demo/, and town/ payload is gitignored. Nothing in the web build reads it,
# so it builds alongside the web build.
PROTO_LOG="$(mktemp)"
PROTO_KEY="$(inputs_key "$ROOT/prototypes/studio-v0/tools" "$ROOT/prototypes/ui-v0/site" "$TC" --packs "$PACKS")"
cached "$CACHE" prototype "$PROTO_KEY" \
  "$ROOT/prototypes/studio-v0/art" "$ROOT/prototypes/studio-v0/demo" "$ROOT/prototypes/studio-v0/town" -- \
  bash "$ROOT/prototypes/studio-v0/tools/build.sh" >"$PROTO_LOG" 2>&1 &
PROTO_PID=$!

TOWN_KEY="$(inputs_key "${ASSET_FILTER_ARGS[@]}" "$ROOT/apps/web/tools/town.sh" "$TC" \
  "$ROOT/prototypes/ui-v0/site/assets/img/logo.png" --packs "$PACKS")"
cached "$CACHE" town "$TOWN_KEY" "$ROOT/apps/web/public/town" "$ROOT/apps/web/public/town-bake" "$ROOT/apps/web/public/art" -- \
  bash "$ROOT/apps/web/tools/town.sh" "${ASSET_FILTER_ARGS[@]}"

if timed web-deps pnpm --dir "$ROOT/apps/web" run build:deps; then
  record_check web-deps passed
else
  record_check web-deps failed
  exit 1
fi
if ci_typechecked "$ROOT"; then
  printf '%s\n' 'deploy step: typecheck skipped, CI typechecked this commit'
  record_check 'CI typecheck' passed
else
  mkdir -p "$CACHE"
  if timed typecheck pnpm --dir "$ROOT/apps/web" exec tsc --noEmit --incremental --tsBuildInfoFile "$CACHE/web.tsbuildinfo"; then
    record_check typecheck passed
  else
    record_check typecheck failed
    exit 1
  fi
fi
# The short version tags telemetry; API calls identify the same build with the full marker SHA.
WEB_PREVIEW=0
if [[ -n $STAGE_DIR && $WORKER == false && ${VITE_WEB_PREVIEW:-} == 1 ]]; then
  WEB_PREVIEW=1
fi
# The game chat (#2973) is opted in per host in web.env. The public app and the preview read the same setting: with it
# off, a question in the chat files a work ticket and gets no answer (#3781).
PRIVATE_GAME_CONVERSATION="$(node "$ROOT/apps/web/tools/games-origin.mjs" --private-game-conversation)"
if [[ "$PRIVATE_GAME_CONVERSATION" == 1 ]]; then
  printf '%s\n' 'game chat: answers in the chat'
else
  printf '%s\n' 'game chat: OFF (VITE_PRIVATE_GAME_CONVERSATION in web.env); every message files a work ticket' >&2
  if [[ "$WEB_PREVIEW" == 0 ]]; then
    record_check 'game chat' failed
    printf '%s\n' 'deploy: refusing to build the public app with the game chat off' >&2
    exit 1
  fi
fi
if timed web-build env VITE_GAMES_ORIGIN="$GAMES_ORIGIN" VITE_INSTANCE_LOGO_URL="$INSTANCE_LOGO_URL" \
  VITE_API_ORIGIN='' VITE_ASSET_ORIGIN="$ASSET_ORIGIN" VITE_GAMES_CDN_ORIGIN="$GAMES_CDN_ORIGIN" \
  VITE_APP_VERSION="$BUILD_GIT_SHORT" VITE_WEB_BUILD_SHA="$BUILD_GIT_SHA" VITE_WEB_PREVIEW="$WEB_PREVIEW" \
  VITE_PRIVATE_GAME_CONVERSATION="$PRIVATE_GAME_CONVERSATION" VITE_SITE_ORIGIN="$SITE_ORIGIN" \
  pnpm --dir "$ROOT/apps/web" exec vite build; then
  record_check web-build passed
else
  record_check web-build failed
  exit 1
fi

PROTO_STATUS=0
wait "$PROTO_PID" || PROTO_STATUS=$?
PROTO_PID=''
cat "$PROTO_LOG"
if ((PROTO_STATUS != 0)); then
  record_check prototype-build failed
  exit "$PROTO_STATUS"
fi
record_check prototype-build passed
if ! source_unchanged "$ROOT" "$BUILD_GIT_SHA"; then
  record_check 'source integrity' failed
  printf '%s\n' 'deploy: commit or source files changed during the build' >&2
  exit 1
fi
record_check 'source integrity' passed

STAGE_STARTED="$(date +%s)"
cp -R "$ROOT/apps/web/dist/." "$DEPLOY_DIR/"
# Source maps stay in dist/ for local debugging; the payload never carries them (11.8 MB per deploy, #3003).
find "$DEPLOY_DIR" -type f -name '*.map' -delete
write_build_marker "$DEPLOY_DIR" "$BUILD_GIT_SHA"
node "$ROOT/apps/web/tools/stage-prototype.mjs" \
  "$ROOT/prototypes/studio-v0" "$ROOT/apps/web/public" "$DEPLOY_DIR/proto" "${ASSET_FILTER_ARGS[@]}"
# Keep the checked-in showcase images when the archived prototype build lacks
# its separately captured Goblin Cellar stills.
cp -R "$ROOT/apps/web/public/proto/art/." "$DEPLOY_DIR/proto/art/"
if [[ -n "$REDIRECTS" ]]; then printf '%s\n' "$REDIRECTS" >"$DEPLOY_DIR/_redirects"; fi
if [[ "$WORKER" == true ]]; then
  cp "$ROOT/services/app-worker/_redirects" "$DEPLOY_DIR/_redirects"
  # Netlify adds HSTS by itself, Cloudflare doesn't. It joins the rule for every page here and not in public/_headers,
  # because the preview serves that file too: there it would force https on every port of the preview's host.
  sed -i "/^\/\*\$/r $ROOT/services/app-worker/_headers" "$DEPLOY_DIR/_headers"
  if ! grep -q '^  Strict-Transport-Security: ' "$DEPLOY_DIR/_headers"; then
    printf '%s\n' 'deploy: _headers has no rule for every page (/*) to add HSTS to' >&2
    exit 1
  fi
fi
node "$ROOT/apps/web/tools/webauthn-origins.mjs" "$DEPLOY_DIR"
if [[ "$INSTANCE_ALL_ASSETS" == 0 && -d "$DEPLOY_DIR/art/packs" ]]; then
  find "$DEPLOY_DIR/art/packs" -maxdepth 1 -type f -name 'synty-*' -delete
fi

# Every src, href and srcset URL in the built index pages must be a payload file, not the SPA fallback (#3306).
if node "$ROOT/apps/web/tools/check-index-refs.mjs" "$DEPLOY_DIR"; then
  record_check 'index refs' passed
else
  record_check 'index refs' failed
  exit 1
fi

BUILD_STAMP="$(date +%s)"
for WORKER in "$DEPLOY_DIR/sw.js" "$DEPLOY_DIR/proto/sw.js"; do
  sed -i "s/__BUILD__/$BUILD_STAMP/" "$WORKER"
  if grep -q '__BUILD__' "$WORKER"; then
    printf 'service-worker build stamp was not replaced: %s\n' "$WORKER" >&2
    exit 1
  fi
done

if [[ -n "$STAGE_DIR" ]]; then
  rm -rf -- "$STAGE_DIR"
  mkdir -p "$(dirname "$STAGE_DIR")"
  cp -R "$DEPLOY_DIR" "$STAGE_DIR"
  printf 'staged: %s at %s\n' "$STAGE_DIR" "$BUILD_GIT_SHA"
  exit 0
fi

if [[ "$DRY_RUN" == true ]]; then
  printf '%s\n' 'prototype payload:'
  find "$DEPLOY_DIR/proto" -type f -printf 'proto/%P\n' | LC_ALL=C sort
fi
# Hash the exact staged payload, excluding the private in-progress check log.
CHECKS_SHA="$(tar --sort=name --mtime='UTC 1970-01-01' --owner=0 --group=0 --numeric-owner --exclude='./.publish-checks.jsonl' -cf - -C "$DEPLOY_DIR" . | sha256sum | cut -d ' ' -f 1)"
printf 'deploy step: stage %ds\n' $(($(date +%s) - STAGE_STARTED))

# Serve the staged payload and record a throttled phone visit until the title town reports ready. Runs with errexit
# off (it is called in a condition), so every failure returns explicitly.
load_check() {
  local record_dir preview_log load_log video sheet town_ready
  record_dir="$(mktemp -d)" || return 1
  preview_log="$record_dir/preview.log"
  load_log="$record_dir/loadrec.log"
  # The bin shim execs node, so PREVIEW_PID is the server itself and cleanup stops it.
  "$ROOT/apps/web/node_modules/.bin/vite" preview "$ROOT/apps/web" \
    --host 127.0.0.1 --port 43171 --strictPort --outDir "$DEPLOY_DIR" \
    >"$preview_log" 2>&1 &
  PREVIEW_PID=$!
  for _attempt in {1..40}; do
    if curl --fail --silent --output /dev/null http://127.0.0.1:43171/; then
      break
    fi
    sleep 0.25
  done
  if ! curl --fail --silent --output /dev/null http://127.0.0.1:43171/; then
    sed -n '1,120p' "$preview_log" >&2
    return 1
  fi

  if ! node "$ROOT/apps/web/tools/loadrec.mjs" \
    "$record_dir" http://127.0.0.1:43171/ "${OGM_DEPLOY_LOAD_SECONDS:-240}" >"$load_log"; then
    sed -n '1,160p' "$load_log"
    return 1
  fi
  sed -n '1,160p' "$load_log"

  video="$(find "$record_dir" -maxdepth 1 -type f -name '*.webm' | head -n 1)"
  if [[ -z "$video" ]]; then
    printf '%s\n' 'load recording did not produce a video' >&2
    return 1
  fi
  sheet="$record_dir/sheet.png"
  ffmpeg -loglevel error -ss 0 -t 3 -i "$video" \
    -vf 'fps=12.5,scale=156:-2,tile=10x4' -frames:v 1 "$sheet" || return 1

  town_ready="$(grep ' msg town-ready$' "$load_log" | tail -n 1)"
  printf 'contact sheet: %s\n' "$sheet"
  if [[ -z "$town_ready" ]]; then
    printf '%s\n' 'deploy: load check did not report town-ready' >&2
    return 1
  fi
  printf 'town-ready: %s\n' "$town_ready"
}

total() {
  printf 'deploy step: %s after %ds\n' "$1" $(($(date +%s) - DEPLOY_STARTED))
}

if [[ "$DRY_RUN" == true ]]; then
  if ! timed load-check load_check; then
    record_check load-check failed
    printf '%s\n' 'deploy: load check failed; refusing to deploy' >&2
    exit 1
  fi
  record_check load-check passed
  CHECKS_SIZES=390x844
  total done
  exit 0
fi

# Energy counts production deploys as Netlify credits (#1219). Prepared before deploying, and a failed append after a
# successful deploy only warns, so it never prompts a second (paid) deploy.
DEPLOY_LOG="${OGM_NETLIFY_DEPLOY_LOG:-$HOME/.local/share/ogm/netlify-deploys.log}"
mkdir -p "$(dirname "$DEPLOY_LOG")"

SITE_ID="$(<"$ROOT/apps/web/.netlify-site-id")"
if [[ -z "$SITE_ID" ]] || ! command -v netlify >/dev/null; then
  printf 'deploy: set the app site ID and put the Netlify CLI on PATH\n' >&2
  exit 1
fi
# Confirm Netlify can see the site before reserving the slot. A red load check can restore its published deploy.
PREVIOUS_DEPLOY="$(netlify_published_deploy "$SITE_ID")" || {
  if (($? == 2)); then
    report_attention 'Netlify production publishing is locked; check the app site before retrying'
  else
    report_attention 'could not read the app site from Netlify; check the site ID and host credentials'
  fi
  exit 1
}
if ! source_unchanged "$ROOT" "$BUILD_GIT_SHA"; then
  record_check 'source integrity' failed
  printf 'deploy: commit or source files changed during staging\n' >&2
  exit 1
fi
# Reserve before contacting Netlify so an interrupted upload cannot leave the daily slot open.
web_deploy_record "$BUILD_GIT_SHA" uploading
PUBLISH_RESULT=failed
if timed upload netlify deploy --prod --no-build --filter @ogm/web --dir "$DEPLOY_DIR" \
  --site "$SITE_ID"; then
  PUBLISH_RESULT=published
else
  report_attention 'app upload did not complete cleanly; check Netlify history before the next deploy (see the deploy log)'
  exit 1
fi

UPLOAD_AT=$(date +%s)
date -u +%Y-%m-%dT%H:%M:%SZ >>"$DEPLOY_LOG" ||
  printf 'deploy: succeeded, but could not record it in %s\n' "$DEPLOY_LOG" >&2
web_deploy_record "$BUILD_GIT_SHA" pending "$UPLOAD_AT"
total uploaded
OGM_QA_ATTENTION=$(web_deploy_attention_path)
export OGM_QA_ATTENTION
# Post-deploy QA: the payload is live, so a failed load check wakes the Executor instead of holding the upload back.
if timed load-check load_check; then
  record_check load-check passed
  CHECKS_SIZES=390x844
else
  record_check load-check failed
  # A payload that never reaches town-ready must not stay live: put the previous deploy back (core #1659).
  if [[ -n "$PREVIOUS_DEPLOY" ]] && netlify_restore_deploy "$SITE_ID" "$PREVIOUS_DEPLOY"; then
    record_check web-restore passed
    report_attention "the load check on the uploaded payload failed; restored the previous deploy $PREVIOUS_DEPLOY (see the deploy log)"
  else
    record_check web-restore failed
    report_attention 'the load check on the uploaded payload failed and the previous deploy could not be restored (see the deploy log)'
  fi
fi
# Every app domain must frame a game in WebKit, as on an iPhone (#1297): an alias whose 301 is missing, or a games
# host whose frame-ancestors lacks the app, shows Try again in every game.
# Its own attention line is suppressed: report_attention writes the one line for this deploy.
if timed frame-check env OGM_QA_ATTENTION= "$ROOT/ops/bin/ogm-qa-game-play" --frames-only --repo "$ROOT"; then
  record_check frame-check passed
else
  frame_rc=$?
  if ((frame_rc == 75)); then
    record_check frame-check-host-incomplete failed
    report_attention 'the frame check was inconclusive because of a check/host problem (see the deploy log)'
  else
    record_check frame-check failed
    report_attention 'the frame check on the app domains failed (see the deploy log)'
  fi
fi
# Run the real role/device matrix after the uploaded app is live.
if timed game-health "$ROOT/ops/bin/ogm-qa-game-health" --repo "$ROOT"; then
  record_check game-health passed
else
  health_rc=$?
  # Exit 3 is the runner's reported skip for an uninvited QA account, as in the stack release hook.
  if ((health_rc != 3)); then
    record_check game-health failed
    if ((health_rc == 1)); then
      report_attention 'P0 game health check failed after web deploy (see the deploy log and game-health evidence)'
    else
      report_attention 'Game health check incomplete after web deploy (see the deploy log and game-health evidence)'
    fi
  fi
fi
# Run the same route and phone checks used by the Executor's release hook against the freshly deployed app.
if timed app-review "$ROOT/ops/bin/ogm-qa-review-hook" \
  "${WEB_PREVIOUS_SHA:-$BUILD_GIT_SHA}" "$BUILD_GIT_SHA" --repo "$ROOT" --web; then
  record_check app-review passed
else
  record_check app-review failed
  report_attention 'App review QA failed after web deploy (see the deploy log and review hook evidence)'
fi
web_deploy_record "$BUILD_GIT_SHA" "$WEB_QA_RESULT" "$UPLOAD_AT"
# The API release hook can run before this upload. Queue after the web payload is live so
# the audit observes the deployed build; the worker records its actual web and API identities.
if "$ROOT/ops/bin/ogm-qa-catalogue-queue" --repo "$ROOT" --sha "$BUILD_GIT_SHA" --event web; then
  record_check catalogue-queued passed
else
  record_check catalogue-queued failed
  report_attention 'Catalogue audit could not be queued after web deploy (see the deploy log)'
fi
total done
