# Helpers for deploy.sh: step timings, an input-hash cache for the slow asset builds, the CI typecheck lookup and
# the post-upload attention line. Sourced, never run.

# Write the public identity used to detect deployments during long QA runs and check app abilities on publish.
write_build_marker() {
  [[ $2 =~ ^[0-9a-f]{40}$ ]] || return 1
  local repo
  repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
  node --no-warnings --input-type=module -e '
    import { writeFileSync } from "node:fs";
    import { pathToFileURL } from "node:url";
    const { APP_ABILITIES } = await import(pathToFileURL(process.argv[1]).href);
    writeFileSync(process.argv[2], `${JSON.stringify({ sha: process.argv[3], abilities: APP_ABILITIES })}\n`);
  ' "$repo/packages/contracts/src/app-abilities-list.ts" "$1/ogm-build.json" "$2"
}

# Run one step and log its wall time: `timed <name> <command...>`.
timed() {
  local name="$1" started status=0
  shift
  started=$(date +%s)
  "$@" || status=$?
  printf 'deploy step: %s %ds\n' "$name" $(($(date +%s) - started))
  return "$status"
}

# Hash a step's inputs: every argument as text, and for each existing path every file's path, size and mtime.
# `--packs <dir>` lists only each pack's <pack>/<version>/extracted folder: the library holds hundreds of thousands
# of pack files (89 s to list at load ~38), other tools keep writing cards and analysis next to them, and intake
# installs or re-extracts a pack as a new extracted folder rather than editing files in place.
inputs_key() {
  local select=()
  while (($#)); do
    if [[ "$1" == --packs ]]; then
      select=(-mindepth 3 -maxdepth 3 -name extracted)
      shift
      continue
    fi
    printf 'arg %s %s\n' "${select[*]}" "$1"
    if [[ -e "$1" ]]; then
      # A dangling link or unreadable entry is skipped rather than stopping the deploy.
      find -L "$1" "${select[@]}" -printf '%P\t%s\t%T@\n' 2>/dev/null | LC_ALL=C sort || true
    fi
    select=()
    shift
  done | sha256sum | cut -d' ' -f1
}

# `cached <cache dir> <name> <key> <output...> -- <command...>`: skip the command when its last successful run had
# the same key and left the outputs exactly as they are now (a manual town.sh run without --public, for one, adds
# licensed music that only a --public run removes). Delete the cache dir to force every step.
cached() {
  local dir="$1" name="$2" key="$3" outputs=()
  shift 3
  while [[ "$1" != -- ]]; do
    outputs+=("$1")
    shift
  done
  shift
  local stamp="$dir/$name.key" output
  for output in "${outputs[@]}"; do
    if [[ ! -e "$output" ]]; then
      rm -f -- "$stamp"
      break
    fi
  done
  if [[ -f "$stamp" && "$(<"$stamp")" == "$key $(inputs_key "${outputs[@]}")" ]]; then
    printf 'deploy step: %s unchanged, skipped\n' "$name"
    return 0
  fi
  rm -f -- "$stamp"
  timed "$name" "$@"
  mkdir -p "$dir"
  printf '%s %s\n' "$key" "$(inputs_key "${outputs[@]}")" >"$stamp"
}

# Succeed when CI's workspace job (which typechecks every package) passed on this exact checkout: no tracked change
# anywhere and no untracked file under apps/web, the tree this typecheck covers.
ci_typechecked() {
  local root="$1" sha passed
  [[ -z "$(git -C "$root" status --porcelain --untracked-files=no)" ]] || return 1
  [[ -z "$(git -C "$root" status --porcelain --untracked-files=all -- apps/web)" ]] || return 1
  sha="$(git -C "$root" rev-parse HEAD)" || return 1
  passed="$(timeout 30 gh api "repos/its-everdred/open-game-maker/commits/$sha/check-runs?check_name=workspace" \
    --jq '[.check_runs[] | select(.conclusion == "success")] | length' 2>/dev/null)" || return 1
  [[ "$passed" =~ ^[1-9][0-9]*$ ]]
}

# The id of the serving deploy for rollback, empty for a new site, or status 2 if publishing is locked.
netlify_published_deploy() {
  local id
  id="$(timeout 60 netlify api getSite --data "{\"site_id\":\"$1\"}" | node -e '
    const site = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const id = site?.published_deploy?.id;
    if (site?.published_deploy?.locked === true) process.exitCode = 2;
    else if (typeof id === "string" && /^[0-9a-f]{24}$/.test(id)) process.stdout.write(id);
    else if (typeof site?.id !== "string" || site.published_deploy != null) process.exitCode = 1;
  ' 2>/dev/null)" || return $?
  printf '%s' "$id"
}

# Publish an earlier deploy again; it is already built and uploaded, so nothing is rebuilt.
netlify_restore_deploy() {
  [[ "$2" =~ ^[0-9a-f]{24}$ ]] || return 1
  timeout 120 netlify api restoreSiteDeploy --data "{\"site_id\":\"$1\",\"deploy_id\":\"$2\"}" >/dev/null
}

web_deploy_attention_path() {
  local attention="${HS_ATTENTION:-${OGM_QA_ATTENTION:-}}" remembered="${OGM_QA_ROOT:-$HOME/.local/state/ogm/qa}/attention-path"
  if [[ -z "$attention" && -n "${OGM_EXECUTOR_DIR:-}" && -f "$OGM_EXECUTOR_DIR/.attention-file" ]]; then
    IFS= read -r attention <"$OGM_EXECUTOR_DIR/.attention-file" || :
  fi
  if [[ -z "$attention" && -f "$remembered" ]]; then
    IFS= read -r attention <"$remembered" || :
  fi
  printf '%s' "$attention"
}

# Append one line to the configured or remembered Executor attention file.
report_attention() {
  local attention
  attention=$(web_deploy_attention_path)
  printf 'deploy: %s\n' "$1" >&2
  if [[ -n "$attention" ]]; then
    printf '%s web deploy: %s\n' "$(date -u +%FT%TZ)" "$1" >>"$attention"
  fi
}

# The commit recorded for a deploy must identify the source actually used for the build.
source_unchanged() {
  local root="$1" sha="$2" current dirty
  current="$(git -C "$root" rev-parse HEAD)" || return 1
  dirty="$(git -C "$root" status --porcelain --untracked-files=all)" || return 1
  [[ "$current" == "$sha" && -z "$dirty" ]]
}
