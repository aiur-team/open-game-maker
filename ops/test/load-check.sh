#!/usr/bin/env bash
# apps/web/tools/load-check.sh (#3840): passes only when the start page of the given folder reports town-ready, and never
# judges a server that another deploy left on its port. The server, the browser and ffmpeg are stand-ins.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
web=$scratch/apps/web
export T=$scratch TMPDIR=$scratch/tmp PATH=$scratch/bin:$PATH
mkdir -p "$web/tools" "$web/node_modules/.bin" "$scratch/bin" "$scratch/site" "$TMPDIR"
cp "$root/apps/web/tools/load-check.sh" "$web/tools/"
printf '{"sha":"new"}\n' > "$scratch/site/ogm-build.json"
cat > "$web/node_modules/.bin/vite" << 'FAKE'
#!/usr/bin/env bash
echo "$$" > "$T/server-pid"
printf '%s\n' "$*" > "$T/server-args"
exec tail -f /dev/null
FAKE
cat > "$web/tools/loadrec.mjs" << 'FAKE'
import { readFileSync, writeFileSync } from 'node:fs';
writeFileSync(`${process.argv[2]}/visit.webm`, '');
console.log(readFileSync(`${process.env.T}/visit`, 'utf8'));
FAKE
printf '#!/usr/bin/env bash\ncat "$T/served"\n' > "$scratch/bin/curl"
printf '#!/usr/bin/env bash\nexit 0\n' > "$scratch/bin/ffmpeg"
printf '#!/usr/bin/env bash\nexit 0\n' > "$scratch/bin/sleep"
chmod +x "$scratch/bin/"* "$web/node_modules/.bin/vite" "$web/tools/load-check.sh"

run() {
  set +e
  "$web/tools/load-check.sh" "$@" > "$scratch/out" 2>&1
  code=$?
  set -e
}
stopped() { [[ ! -e /proc/$1 || $(cut -d' ' -f3 "/proc/$1/stat") == Z ]]; }

cp "$scratch/site/ogm-build.json" "$scratch/served"
printf '0.10 committed\n4.20 msg town-ready\n' > "$scratch/visit"
run "$scratch/site"
assert_eq 0 "$code" "a ready start page: $(cat "$scratch/out")"
assert_grep 'town-ready: 4.20 msg town-ready' "$scratch/out"
assert_grep "--outDir $scratch/site" "$scratch/server-args"
stopped "$(cat "$scratch/server-pid")" || fail 'the check left its server running'

printf '0.10 committed\n0.40 http 404 http://127.0.0.1/town/index.html\n' > "$scratch/visit"
run "$scratch/site"
assert_eq 1 "$code" 'a start page that never reports ready'
assert_grep 'did not report town-ready' "$scratch/out"

# Another deploy's server answers on the port, with a healthy page of another build.
printf '4.20 msg town-ready\n' > "$scratch/visit"
printf '{"sha":"other"}\n' > "$scratch/served"
run "$scratch/site"
assert_eq 1 "$code" 'the server of another build'

run
assert_eq 64 "$code" 'no folder'
echo 'load-check: ok'
