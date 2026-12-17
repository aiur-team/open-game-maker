#!/usr/bin/env bash
# Check committed game trees with the same boundary rules as publish.
set -uo pipefail
if [ "${1:-}" = --selection ]; then
  [ "$#" = 2 ] || exit 2
  selection=$(cat -- "$2") || exit 2
  first=${selection%%$'\n'*}
  case "$first" in 0|1) ;; *) exit 2 ;; esac
  [ "$selection" != "$first" ] || exit 0
  games=${selection#*$'\n'}
  while IFS= read -r game; do
    [[ "$game" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || exit 2
  done <<< "$games"
  printf '%s\n' "$games"
  exit 0
fi
if [ "${1:-}" = --visibility ]; then
  visibility=$(timeout 60 gh api --hostname github.com repos/its-everdred/open-games 2>/dev/null | node -e '
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", part => { text += part; });
    process.stdin.on("end", () => {
      try {
        const repo = JSON.parse(text);
        if (typeof repo.private !== "boolean") throw new Error("invalid visibility");
        console.log(repo.private && (repo.visibility === undefined || repo.visibility === "private" || repo.visibility === "internal") ? "private" : "public");
      } catch { process.exitCode = 1; }
    });') || exit 2
  case "$visibility" in public|private) printf '%s\n' "$visibility" ;; *) exit 2 ;; esac
  exit 0
fi
[ "$#" -ge 3 ] || exit 2
checkout=$1; commit=$2; visibility=$3; shift 3
case "$visibility" in public|private) ;; *) echo 'repository visibility unavailable; retry'; exit 2 ;; esac
release_log=${OG_PUBLISH_CHECK_LOG:-}
if [ -n "$release_log" ] && ! : > "$release_log"; then echo 'release gate log unavailable; retry'; exit 2; fi
for game in "$@"; do
  echo "== $game release gate"
  check_err=$(mktemp "${TMPDIR:-/tmp}/og-release.XXXXXX") || { echo 'release gate log unavailable; retry'; exit 2; }
  output=$(timeout --kill-after=5s "${OG_PUBLISH_CHECK_TIMEOUT:-300s}" node "$HOME/ogm-stack/packages/gm-cli/dist/index.js" publish "$game" --check --checkout "$checkout" --sha "$commit" --repo-visibility "$visibility" --json 2>"$check_err"); check_rc=$?
  legacy_notice="$game: legacy rights allowlist applies to checks only; publishing remains blocked: https://github.com/its-everdred/open-games/issues/1961"
  legacy=0
  case "$game" in
    blobs|restorebound)
      if [ "$check_rc" = 0 ] && grep -Fxq -- "$legacy_notice" "$check_err"; then legacy=1; fi ;;
  esac
  if [ "$check_rc" = 0 ] || [ "$check_rc" = 1 ]; then
    reasons=$(printf '%s' "$output" | node -e '
      let text = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (part) => { text += part; });
      process.stdin.on("end", () => {
        try {
          const v = JSON.parse(text), codes = ["path", "size", "secret", "pii", "rights", "denylist"];
          const valid = Array.isArray(v.reasons) && v.reasons.every((r) => r && codes.includes(r.code) && typeof r.detail === "string" && r.detail && (r.path === undefined || typeof r.path === "string"));
          const legacy = process.argv[2] === "1" && v.allowed === false && v.reasons.length > 0 && v.reasons.every((r) => r.code === "rights");
          if (!valid || (process.argv[1] === "0" ? !(v.allowed === true && v.reasons.length === 0) && !legacy : v.allowed !== false || v.reasons.length === 0)) { process.exitCode = 1; return; }
          const safe = (s) => s.replace(/[\u0000-\u001f\u007f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
          if (!v.allowed) for (const r of v.reasons) console.log(safe(r.path ? r.path + ": " + r.detail : r.detail));
        } catch { process.exitCode = 1; }
      });' "$check_rc" "$legacy") || check_rc=75
  fi
  if [ "$check_rc" != 0 ]; then
    if [ "$check_rc" = 1 ]; then
      while IFS= read -r line; do printf '== %s release FAIL %s\n' "$game" "$line"; done <<< "$reasons"
      if [ -n "$release_log" ] && ! printf '%s\n' "$reasons" >> "$release_log"; then echo 'release gate log unavailable; retry'; check_rc=75; fi
    else
      [ -z "$output" ] || printf '%s\n' "$output"
      cat "$check_err"; echo 'release gate unavailable; retry'
    fi
    rm -f -- "$check_err"
    [ "$check_rc" = 1 ] && exit 1
    exit 2
  fi
  if [ "$legacy" = 1 ] && [ -n "$reasons" ]; then
    while IFS= read -r line; do printf '== %s release WARN %s\n' "$game" "$line"; done <<< "$reasons"
    while IFS= read -r line; do printf '== %s release WARN %s\n' "$game" "$line"; done < "$check_err"
  fi
  rm -f -- "$check_err"
done
