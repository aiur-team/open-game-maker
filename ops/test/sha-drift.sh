#!/usr/bin/env bash
# sha-drift.sh (core #1591): running code that lags main must print a STALE-CODE line, and code that is current must
# print only "STALE-CODE none", so the hourly audit names stale copies instead of a person finding them days later.
source "$(dirname "$0")/lib.sh"

script="$(cd "$(dirname "$0")/../executor/meta" && pwd)/sha-drift.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
g() { git -c user.name=t -c user.email=t@example.invalid "$@"; }
at() { GIT_COMMITTER_DATE="@$(($(date +%s) - $1)) +0000" GIT_AUTHOR_DATE="@$(($(date +%s) - $1)) +0000" "${@:2}"; }
export SHA_DRIFT_STACK="$tmp/stack" SHA_DRIFT_OG="$tmp/og" SHA_DRIFT_LIVE="$tmp/live" SHA_DRIFT_PORTS="" SHA_DRIFT_FRESHNESS=""
mkdir -p "$tmp/live"

g init -q -b main "$tmp/core"
at 86400 g -C "$tmp/core" commit -q --allow-empty -m old
g clone -q "$tmp/core" "$tmp/stack"
c0=$(g -C "$tmp/core" rev-parse HEAD)

# A commit merged 2 h ago that the running checkout never pulled.
at 7200 g -C "$tmp/core" commit -q --allow-empty -m two-hours
at 600 g -C "$tmp/core" commit -q --allow-empty -m ten-minutes
c2=$(g -C "$tmp/core" rev-parse HEAD)
out=$(bash "$script")
[[ "$out" =~ ^STALE-CODE\ stack\ behind=(11[89]|12[0-2])m\ running=${c0:0:9}\ main=${c2:0:9}$ ]] ||
  fail "a 2-hour-old unpulled commit must print STALE-CODE stack behind=120m: $out"

# Pulled: nothing is behind.
g -C "$tmp/stack" pull -q --ff-only
assert_eq "STALE-CODE none" "$(bash "$script")" "a pulled stack must print none"

# Behind by less than an hour is a deploy in progress, not drift.
at 3000 g -C "$tmp/core" commit -q --allow-empty -m fifty-minutes
assert_eq "STALE-CODE none" "$(bash "$script")" "under 60 min must not alert"
g -C "$tmp/stack" pull -q --ff-only

# A core bump requested 4 h ago whose open-games pin is still the old core.
g init -q -b main "$tmp/og-origin"
printf '{"v":1,"core":{"sha":"%s","ref":"main"}}\n' "$c0" >"$tmp/og-origin/core.json"
mkdir -p "$tmp/og-origin/vendor" && mv "$tmp/og-origin/core.json" "$tmp/og-origin/vendor/"
g -C "$tmp/og-origin" add -A && g -C "$tmp/og-origin" commit -qm pin
g clone -q "$tmp/og-origin" "$tmp/og"
echo "main 1873 games=blobs requested by ticket #1873" >"$tmp/live/.core-bump-request"
touch -d '-4 hours' "$tmp/live/.core-bump-request"
out=$(bash "$script")
[[ "$out" == "STALE-CODE open-games-core-pin behind="*"m running=${c0:0:9} main="*": main 1873 games=blobs requested by ticket #1873" ]] ||
  fail "an unmerged bump request older than 180 min must print a pin line: $out"
# A fresh request is the bump at work.
touch "$tmp/live/.core-bump-request"
assert_eq "STALE-CODE none" "$(bash "$script")" "a request under 180 min must not alert"
touch -d '-4 hours' "$tmp/live/.core-bump-request"

# While the bump runs (a process holds .core-bump.lock), the pin check is skipped.
assert_eq "STALE-CODE none" "$(flock "$tmp/live/.core-bump.lock" bash "$script")" "a bump in flight must skip the pin check"
rm "$tmp/live/.core-bump-request"

# Games: prod-freshness.py's P0 lines come through as STALE-CODE game:<slug>; its ok lines do not.
cat >"$tmp/freshness.py" <<'EOF'
print("ok a: main 01-01 00:00Z, last good publish 01-01 01:00Z, failed since 0")
print("P0 b: main 01-02 00:00Z, last good publish never, failed since 2")
EOF
assert_eq "STALE-CODE game:b main 01-02 00:00Z, last good publish never, failed since 2" \
  "$(SHA_DRIFT_FRESHNESS="$tmp/freshness.py" bash "$script")" "stale games must be reprinted"

# A failed fetch must say so, not print none.
g -C "$tmp/stack" remote set-url origin "$tmp/missing"
out=$(bash "$script")
[[ "$out" == "STALE-CODE stack unknown: fetch of core main"* ]] || fail "fetch failure must be reported: $out"
echo "ok sha-drift"
