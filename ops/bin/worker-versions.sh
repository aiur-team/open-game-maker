# The versions of one Worker on Cloudflare, for ogm-app-deploy and ogm-games-cdn-deploy: upload, switch, go back.
# Sourced after deploy-checks.sh, never run. The caller sets say() and finish(), $env_dir, $token_file, $state (its notes),
# $work (scratch), $name (the Worker's), $worker (the folder of its wrangler.toml), $wrangler, and $sha with $short.
# shellcheck shell=bash
# shellcheck disable=SC2154

token= account=
cloudflare_login() {
  account=$(value "$env_dir/web.env" OGM_CLOUDFLARE_ACCOUNT_ID)
  [[ -r $token_file ]] && token=$(tr -d '[:space:]' < "$token_file")
  [[ -n $token ]] || { say "no Cloudflare token in $token_file"; finish 65; }
  # Whoever reads it can replace the app.
  [[ $(stat -L -c %a "$token_file") == [0-7]00 ]] || { say "others can read the token: chmod 600 $token_file"; finish 65; }
  [[ $account =~ ^[0-9a-f]{32}$ ]] || { say "set OGM_CLOUDFLARE_ACCOUNT_ID in $env_dir/web.env"; finish 65; }
}

# wr <command...>: wrangler for this Worker, without prompts or usage reports. It writes scratch files beside its config,
# and a checkout with new files does not build again, so it gets a copy.
wr() {
  [[ -e $work/wrangler.toml ]] || sed "s#^main = \"#&$worker/#" "$worker/wrangler.toml" > "$work/wrangler.toml"
  CLOUDFLARE_API_TOKEN=$token CLOUDFLARE_ACCOUNT_ID=$account CI=1 FORCE_COLOR=0 \
    WRANGLER_SEND_METRICS=false WRANGLER_SEND_ERROR_REPORTS=false CLOUDFLARE_CF_FETCH_ENABLED=false \
    WRANGLER_HIDE_BANNER=true \
    WRANGLER_OUTPUT_FILE_PATH=$work/wrangler.ndjson \
    "$wrangler" "$@" --config "$work/wrangler.toml" < /dev/null 9>&-
}

# run_local <wrangler arguments...>: the Worker in the local Workers runtime, at $local_origin. The caller stops $dev_pid.
dev_pid= local_origin=
run_local() {
  set -m
  wr dev "$@" --ip 127.0.0.1 --port 0 --inspector-port 0 --local-protocol https --upstream-protocol https \
    --persist-to "$work/runtime" --show-interactive-dev-session=false > "$work/dev.log" 2>&1 &
  dev_pid=$!
  set +m
  for _ in {1..120}; do
    local_origin=$(sed -n 's#.*Ready on \(https://127\.0\.0\.1:[0-9]*\).*#\1#p' "$work/dev.log" | head -n 1)
    [[ -z $local_origin ]] || return 0
    sleep 0.5
  done
  tail -n 20 "$work/dev.log"
  say 'the local Workers runtime did not start'
  finish 1
}

# Read what Cloudflare serves now into live_id and live_sha (the version's tag). Status 1: this Worker does not exist yet.
live_id= live_sha=
read_live() {
  live_id= live_sha=
  if ! wr deployments status --json > "$work/status.json" 2> "$work/status.err"; then
    grep -q 'code: 10007' "$work/status.err" && return 1
    grep -v '^[[:space:]]*$' "$work/status.err" | head -n 4
    say 'Cloudflare did not say what is live; nothing changed'
    return 2
  fi
  live_id=$(jq -r '.versions | if length == 1 then .[0].version_id else empty end' "$work/status.json" 2> /dev/null)
  [[ -n $live_id ]] || { say 'players are split between two versions; finish that in the Cloudflare dashboard first'; return 2; }
  wr versions view "$live_id" --json > "$work/live.json" 2> /dev/null || { say "could not read version $live_id"; return 2; }
  live_sha=$(jq -r '.annotations["workers/tag"] // empty' "$work/live.json" 2> /dev/null)
}

# stop_if_live: nothing to do when this commit is live already. first=1 when the Worker does not exist yet.
first=0
stop_if_live() {
  read_live
  case $? in
    1) first=1 ;;
    2) finish 2 ;;
  esac
  [[ $live_sha != "$short" ]] || { say "$short is already live (version $live_id)"; finish 0; }
  not_stopped cloudflare
}

# upload_version <wrangler arguments...>: a version that no player gets yet, as $new_id with its own address $url.
new_id= url=
upload_version() {
  # Asked again: the build before this took minutes.
  not_stopped cloudflare
  if ((first)); then
    # Cloudflare takes a new version only for a Worker that exists. No domain points at it yet, and it has no tag, so an
    # interrupted first run never counts as deployed.
    wr deploy "$@" --message "create, from $sha" > "$work/create.log" 2>&1 ||
      { tail -n 20 "$work/create.log"; say 'could not create the Worker'; finish 1; }
    say "created the Worker $name"
  fi
  : > "$work/wrangler.ndjson"
  wr versions upload "$@" --tag "$short" --message "main $sha" > "$work/upload.log" 2>&1 ||
    { tail -n 20 "$work/upload.log"; say 'the upload failed; players still have the version before'; finish 1; }
  grep '"type":"version-upload"' "$work/wrangler.ndjson" | tail -n 1 > "$work/upload.json"
  new_id=$(jq -r '.version_id // empty' "$work/upload.json" 2> /dev/null)
  url=$(jq -r '.preview_url // empty' "$work/upload.json" 2> /dev/null)
  [[ -n $new_id && $url == https://* ]] || {
    say 'the new version has no address of its own to check; open Workers & Pages in the dashboard once, so that the'
    say 'account gets a workers.dev name. Players still have the version before'
    finish 1
  }
  say "uploaded $short as version $new_id"
}

# switch_to <version id> <message>: send every player to a version, and confirm it with Cloudflare.
switch_to() {
  wr versions deploy "$1@100%" --message "$2" -y > "$work/switch.log" 2>&1 || tail -n 5 "$work/switch.log"
  read_live && [[ $live_id == "$1" ]]
}

# note <live|back> <new id> <new sha>: one line per switch, written before it, so that a run that stops half way can
# still be undone: `<kind> <old id> <old sha> <new id> <new sha> <time>`.
note() { printf '%s %s %s %s %s %s\n' "$1" "${live_id:--}" "${live_sha:--}" "$2" "$3" "$(date -u +%FT%TZ)" >> "$state/switches"; }

# go_live: send every player to $new_id.
go_live() {
  # Read it again: the build took minutes. The version that only created the Worker is nothing to go back to.
  read_live || finish 2
  [[ -n $live_sha ]] || live_id=
  note live "$new_id" "$short"
  if ! switch_to "$new_id" "main $sha"; then
    say "Cloudflare did not confirm the switch; it reports version ${live_id:-unknown} (${live_sha:-no tag}) as live"
    finish 2
  fi
  say "players now get $short"
}

# go_back: to the version that the live one replaced. After going back once it stays there.
go_back() {
  local kind to to_sha id='' sha=''
  read -r kind _ _ to to_sha _ < <(tail -n 1 "$state/switches" 2> /dev/null)
  if [[ $kind == back && $to == "$live_id" ]]; then
    say "already back on $to_sha (version $to)"
    return 0
  fi
  read -r id sha < <(awk -v live="$live_id" '$1 == "live" && $4 == live { print $2, $3 }' "$state/switches" 2> /dev/null | tail -n 1)
  [[ -n $id && $id != - ]] || { say 'no version before this one is noted here; choose one in the dashboard'; return 1; }
  note back "$id" "$sha"
  if switch_to "$id" "back to $sha"; then
    say "players are back on $sha (version $id)"
    return 0
  fi
  say "FAILED to go back to version $id; choose it in the dashboard: Workers & Pages > $name > Deployments"
  return 1
}
