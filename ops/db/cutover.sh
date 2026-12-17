# The NUC -> Railway volume cutover, sourced by ops/bin/ogm-db (#3319).
# --dry-run prints every step and changes nothing. Without a flag it turns maintenance on and takes the snapshot, then
# prints the upload and verify commands. --upload also runs them through the Railway CLI.

cutover_usage() {
  printf 'usage: ogm-db cutover --volume <volume> [--out <dir>] [--dry-run | --upload]\n' >&2
  exit 64
}

cutover_rollback() {
  cat << ROLLBACK
Rollback:
  1. ogm-db maintenance off        (the NUC file was never changed; the NUC API takes writes again)
  2. point the app-shell proxy back at the NUC API
  3. leave the Railway service stopped; delete its volume copy with:
     railway volume files delete --volume $volume /ogm.sqlite3 --yes
ROLLBACK
}

# step <n> <text>: one numbered line per step, marked when nothing is run.
step() {
  local mark=
  [[ $mode == dry-run ]] && mark='[dry-run] '
  printf '%sstep %s: %s\n' "$mark" "$1" "$2"
}

cutover() {
  local volume= out= mode=snapshot dir stamp snap upload_cmd download_cmd expected actual
  while [[ $# -gt 0 ]]; do
    case $1 in
      --volume) [[ $# -ge 2 ]] || cutover_usage; volume=$2; shift 2 ;;
      --out) [[ $# -ge 2 ]] || cutover_usage; out=$2; shift 2 ;;
      --dry-run) [[ $mode == snapshot ]] || cutover_usage; mode=dry-run; shift ;;
      --upload) [[ $mode == snapshot ]] || cutover_usage; mode=upload; shift ;;
      *) cutover_usage ;;
    esac
  done
  [[ -n $volume ]] || cutover_usage
  dir=$(data_dir)
  [[ -f $dir/ogm.sqlite3 ]] || die "no database at $dir/ogm.sqlite3"
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  snap=${out:-$(dirname -- "$dir")/cutover}/ogm-$stamp.sqlite3
  printf -v upload_cmd 'railway volume files upload --volume %q --overwrite %q /ogm.sqlite3' "$volume" "$snap"
  printf -v download_cmd 'railway volume files download --volume %q /ogm.sqlite3 <tmp file>' "$volume"

  step 1 "maintenance on: touch $dir/maintenance (API writes answer 503, reads still served)"
  [[ $mode == dry-run ]] || maintenance on
  step 2 "snapshot: ogm-db snapshot --out $snap (online backup, integrity_check, foreign_key_check, sha256 manifest)"
  if [[ $mode != dry-run ]]; then
    install -d -m 0700 "$(dirname -- "$snap")"
    snapshot "$snap"
  fi
  step 3 "upload (Railway service stopped, no ogm.sqlite3-wal or -shm left on the volume): $upload_cmd"
  step 4 "verify: $download_cmd, then compare its sha256 with $snap.manifest.json"
  if [[ $mode != upload ]]; then
    [[ $mode == dry-run ]] && printf 'dry run: nothing was changed.\n'
    [[ $mode == snapshot ]] && printf 'Steps 3 and 4 were not run; run them, or re-run with --upload.\n'
    cutover_rollback
    return 0
  fi

  expected=$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).sha256)' \
    "$snap.manifest.json")
  local check
  check=$(mktemp)
  # shellcheck disable=SC2064
  trap "rm -f -- '$check'" EXIT
  railway volume files upload --volume "$volume" --overwrite "$snap" /ogm.sqlite3
  railway volume files download --volume "$volume" /ogm.sqlite3 "$check"
  actual=$(sha256sum -- "$check" | cut -d' ' -f1)
  if [[ -z $expected || $actual != "$expected" ]]; then
    printf 'ogm-db: remote sha256 %s does not match the snapshot %s\n' "$actual" "$expected" >&2
    cutover_rollback >&2
    return 1
  fi
  printf 'verified: the volume holds %s (sha256 %s)\n' "$(basename -- "$snap")" "$actual"
  printf 'Next: boot the Railway service (migrations run at boot), point the proxy at it, smoke-test.\n'
  cutover_rollback
}
