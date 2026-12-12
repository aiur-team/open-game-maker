#!/bin/sh
set -eu

pkg=$(CDPATH= cd -- "$(dirname -- "$0")/../../pkg/miyoo" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export OGM_ROOT="$scratch/OGM"
runtime="$OGM_ROOT/runtime"
mkdir -p "$runtime/0.3.0" "$runtime/0.4.0"
cat > "$runtime/0.3.0/run.sh" <<'EOF'
printf 'old\n' >> "$OGM_ROOT/order"
EOF
cat > "$runtime/0.4.0/run.sh" <<'EOF'
printf 'new\n' >> "$OGM_ROOT/order"
exit 1
EOF
printf '0.4.0\n' > "$runtime/current"
printf '0.3.0\n' > "$runtime/previous"
printf '0\n' > "$runtime/pending"
sh "$pkg/launch.sh"
[ "$(cat "$OGM_ROOT/order")" = "$(printf 'new\nnew\nold')" ]
[ "$(cat "$runtime/current")" = 0.3.0 ]
[ "$(cat "$runtime/bad")" = 0.4.0 ]
[ ! -e "$runtime/pending" ]
grep -q 'rolled back 0.4.0 -> 0.3.0$' "$runtime/rollback.log"
printf 'PASS rollback after two failed starts\n'

# Power loss after preparing the trial but before swapping current must not
# spend a boot attempt on the old runtime.
printf '0\n0.4.0\n' > "$runtime/pending"
sh "$pkg/launch.sh"
[ "$(cat "$runtime/pending")" = "$(printf '0\n0.4.0')" ]
[ "$(cat "$OGM_ROOT/order")" = "$(printf 'new\nnew\nold\nold')" ]
printf 'PASS pending trial survives an interrupted pointer swap\n'

mkdir "$runtime/0.4.1"
cp "$runtime/0.4.0/run.sh" "$runtime/0.4.1/run.sh"
printf '0.4.1\n' > "$runtime/current"
printf '0\n0.4.1\n' > "$runtime/pending"
sh "$pkg/launch.sh"
[ "$(cat "$runtime/bad")" = "$(printf '0.4.1\n0.4.0')" ]
[ "$(cat "$runtime/current")" = 0.3.0 ]
printf 'PASS consecutive rollbacks retain earlier failed versions\n'

printf '0.4.1\n' > "$runtime/current"
rm -f "$OGM_ROOT/order"
sh "$pkg/launch.sh"
[ "$(cat "$OGM_ROOT/order")" = old ]
[ "$(cat "$runtime/current")" = 0.3.0 ]
printf 'PASS bad version falls back even if the trial counter was lost\n'
