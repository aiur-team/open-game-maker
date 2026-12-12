#!/bin/sh
set -eu

binary=$1
shift
expect_unpack() {
    expected=$1 input=$2 output=$3
    shift 3
    status=0
    "$@" "$binary" --tool unpak "$input" "$output" || status=$?
    if [ "$status" -ne "$expected" ]; then
        printf 'Expected exit %s, got %s for %s\n' "$expected" "$status" "$input" >&2
        exit 1
    fi
}

root=$(mktemp -d "${TMPDIR:-/tmp}/ogm-pak-test.XXXXXX")
trap 'rm -rf "$root"' EXIT
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
mkdir -p "$root/game/assets"
printf '/* Tiny test game */\n' > "$root/game/game.js"
printf '\001\002\003' > "$root/game/assets/tone.bin"
node --input-type=module - "$root/game" <<'JS'
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const root = process.argv[2];
const files = Object.fromEntries(['game.js', 'assets/tone.bin'].map((path) => {
  const bytes = readFileSync(`${root}/${path}`);
  return [path, { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }];
}));
const sizeBytes = Object.values(files).reduce((total, file) => total + file.size, 0);
writeFileSync(`${root}/ogmpak.json`, JSON.stringify({ v: 1, files, sizeBytes }));
writeFileSync(`${root}/invalid.json`, JSON.stringify({ v: 1, sizeBytes, files: { './game.js': files['game.js'] } }));
JS
tar --format=ustar --blocking-factor=1 -cf "$root/game.ogmpak" -C "$root/game" ogmpak.json game.js assets/tone.bin
expect_unpack 0 "$root/game.ogmpak" "$root/game-out" "$@"
cmp "$root/game/ogmpak.json" "$root/game-out/ogmpak.json"
cmp "$root/game/game.js" "$root/game-out/game.js"
cmp "$root/game/assets/tone.bin" "$root/game-out/assets/tone.bin"
expect_unpack 1 "$root/game.ogmpak" "$root/game-out" "$@"
cmp "$root/game/game.js" "$root/game-out/game.js"

# Keep the original ledger and change the final asset without changing its size.
printf '\004\002\003' > "$root/game/assets/tone.bin"
tar --format=ustar --blocking-factor=1 -cf "$root/bad-sha.ogmpak" -C "$root/game" ogmpak.json game.js assets/tone.bin
expect_unpack 3 "$root/bad-sha.ogmpak" "$root/bad-out" "$@"
[ ! -e "$root/bad-out" ]

mv "$root/game/invalid.json" "$root/game/ogmpak.json"
tar --format=ustar --blocking-factor=1 -cf "$root/invalid.ogmpak" -C "$root/game" ogmpak.json game.js
expect_unpack 2 "$root/invalid.ogmpak" "$root/invalid-out" "$@"
[ ! -e "$root/invalid-out" ]

layout="$root/card"
version=0.4.0
runtime="$layout/OGM/runtime/$version"
mkdir -p "$runtime/bin"
printf '#!/bin/sh\nexit 0\n' > "$runtime/run.sh"
printf 'fixture executable\n' > "$runtime/bin/ogmrt"
chmod +x "$runtime/run.sh" "$runtime/bin/ogmrt"
node "$here/../../scripts/pack-runtime.mjs" "$runtime" "$version" "$root/runtime.json"
tar --format=ustar --blocking-factor=1 -cf "$root/runtime.ogmpak" -C "$root" runtime.json \
    -C "$layout" "OGM/runtime/$version/bin/ogmrt" "OGM/runtime/$version/run.sh" "OGM/runtime/$version/runtime.json"
expect_unpack 0 "$root/runtime.ogmpak" "$root/runtime-out" "$@"
cmp "$runtime/runtime.json" "$root/runtime-out/runtime.json"
cmp "$runtime/bin/ogmrt" "$root/runtime-out/bin/ogmrt"
[ -x "$root/runtime-out/run.sh" ]
[ -x "$root/runtime-out/bin/ogmrt" ]

status=0
"$@" "$binary" --tool setclock 'Sat, 31 Feb 2026 18:00:00 GMT' || status=$?
[ "$status" -eq 2 ]
printf 'pak tools: passed (clock write requires a device with CAP_SYS_TIME)\n'
