#!/bin/sh
set -eu

layout_only=false
if [ "${1-}" = --layout ]; then
    layout_only=true
    shift
fi
if { "$layout_only" && [ "$#" -ne 1 ]; } ||
   { ! "$layout_only" && [ "$#" -ne 2 ]; }; then
    printf 'Usage: %s [--layout] <armhf-ogmrt> [sysroot]\n' "$0" >&2
    exit 2
fi

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
binary=$1
version=0.3.0
archive="ogm-player-miyoo-mini-$version"
card="$scratch/SD card"
app="$card/App/OGM"
runtime="$card/OGM/runtime/$version"
mkdir "$scratch/js"
cp "$root/test/fixtures/frame-2x2.js" "$scratch/js/player.js"
printf 'void 0;\n' > "$scratch/js/host.js"

stage() {
    # This layout fixture verifies staging the curl bytes and mode. The update
    # flow exercises the actual cross-built curl.
    "$root/scripts/stage-miyoo.sh" --version "$version" --ogmrt "$binary" \
        --curl "$binary" --js "$scratch/js" --out "$1" --pak --zip
}
stage "$card"
(CDPATH= cd -- "$card" && find App OGM -type f | LC_ALL=C sort)
test "$(cat "$card/OGM/runtime/current")" = "$version"
test -x "$app/launch.sh"
test -x "$runtime/run.sh"
test -x "$runtime/bin/ogmrt"
test -x "$runtime/bin/curl"
test -d "$runtime/lib"
cmp "$runtime/etc/profile.json" "$root/../host/src/profiles/miyoo-mini-flip.json"
cmp "$runtime/etc/cacert.pem" "$root/pkg/miyoo/cacert.pem"

tar -tf "$scratch/$archive.ogmpak" > "$scratch/pak.list"
mkdir "$scratch/pak"
tar -xf "$scratch/$archive.ogmpak" -C "$scratch/pak"

node --input-type=module - "$scratch" "$app" "$runtime" "$version" <<'EOF'
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [scratch, app, runtime, version] = process.argv.slice(2);
const runtimeMembers = [
  'bin/curl', 'bin/ogmrt', 'etc/cacert.pem', 'etc/licenses/Fredoka-OFL.txt', 'etc/licenses/curl.txt', 'etc/licenses/mbedtls.txt',
  'etc/profile.json', 'js/host.js', 'js/player.js', 'run.sh', 'update.sh',
];
const pakMembers = [...runtimeMembers, 'runtime.json']
  .sort()
  .map((name) => `OGM/runtime/${version}/${name}`);

function verifyLedger(root, members) {
  const manifest = JSON.parse(readFileSync(join(root, 'runtime.json')));
  assert.equal(manifest.v, 1);
  assert.equal(manifest.version, version);
  assert.equal(manifest.target, 'miyoo-mini');
  assert.deepEqual(Object.keys(manifest.files).sort(), members);
  for (const [name, metadata] of Object.entries(manifest.files)) {
    const bytes = readFileSync(join(root, name));
    assert.deepEqual(metadata, {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    });
  }
}

verifyLedger(runtime, runtimeMembers);
verifyLedger(join(scratch, 'pak'), pakMembers);
assert.deepEqual(readFileSync(join(scratch, 'pak.list'), 'utf8').trimEnd().split('\n'), [
  'runtime.json', ...pakMembers,
]);

const config = JSON.parse(readFileSync(join(app, 'config.json')));
assert.equal(config.label, 'OGM');
assert.equal(config.launch, 'launch.sh');
const icon = readFileSync(join(app, config.icon));
assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
assert.equal(icon.readUInt32BE(16), 70);
assert.equal(icon.readUInt32BE(20), 70);
for (const script of [join(app, config.launch), join(runtime, 'run.sh'), join(runtime, 'update.sh')]) {
  const source = readFileSync(script, 'utf8');
  assert.ok(source.startsWith('#!/bin/sh\n'));
  assert.ok(!source.includes('\r'));
}
EOF

cmp "$runtime/runtime.json" "$scratch/pak/OGM/runtime/$version/runtime.json"
unzip -q "$scratch/$archive.zip" -d "$scratch/zip"
diff -r "$card" "$scratch/zip"
test -x "$scratch/zip/App/OGM/launch.sh"
test -x "$scratch/zip/OGM/runtime/$version/run.sh"
test -x "$scratch/zip/OGM/runtime/$version/update.sh"
test -x "$scratch/zip/OGM/runtime/$version/bin/curl"
test -x "$scratch/zip/OGM/runtime/$version/bin/ogmrt"
stage "$scratch/repack/SD card"
cmp "$scratch/$archive.ogmpak" "$scratch/repack/$archive.ogmpak"
cmp "$scratch/$archive.zip" "$scratch/repack/$archive.zip"

mkdir -p "$scratch/bin" "$card/spruce" "$card/.allium" "$card/.tmp_update"
touch "$card/.tmp_update/onionVersion"
export OGM_ROOT="$card/OGM" OGM_RUN="$scratch/run" OGM_AUDIO=null
export PATH="$scratch/bin:$PATH"

# This wrapper exercises both launcher scripts without calling firmware tools.
export OGM_EXEC_WRAPPER=ogm-mock
cat > "$scratch/bin/ogm-mock" <<'EOF'
#!/bin/sh
set -eu
test "$OGM_FIRMWARE" = spruce
test "$SDL_VIDEODRIVER" = mmiyoo
test "${LD_LIBRARY_PATH%%:*}" = "$OGM_RUNTIME/lib"
case " $* " in
    *" --game $OGM_ROOT/games/fixture/b_123 "*)
        test "$OGM_GAME_SESSION" = 1
        test ! -e "$OGM_RUN/net"
        echo game >> "$OGM_RUN/order"
        exit 1 ;;
    *" $OGM_RUNTIME/js/player.js "*)
        if [ -f "$OGM_RUN/order" ]; then
            echo library >> "$OGM_RUN/order"
            exit 0
        fi
        echo library >> "$OGM_RUN/order"
        echo fixture > "$OGM_RUN/next-game"
        exit 10 ;;
    *) exit 88 ;;
esac
EOF
chmod +x "$scratch/bin/ogm-mock"
mkdir -p "$OGM_ROOT/games/fixture/b_123"
touch "$OGM_ROOT/games/fixture/b_123/ogmpak.json" "$OGM_ROOT/games/fixture/b_123/game.json"
printf 'incomplete\n' > "$OGM_ROOT/games/fixture/current"
mkdir "$OGM_ROOT/games/fixture/incomplete"
printf 'b_123\n' > "$OGM_ROOT/games/fixture/previous"
OGM_PRESENTER=sdl2 SDL_VIDEODRIVER= sh "$app/launch.sh"
test "$(cat "$OGM_RUN/order")" = "$(printf 'library\ngame\nlibrary')"
printf 'Miyoo tree, archive, launch environment and game return verified\n'
if "$layout_only"; then
    exit 0
fi

qemu=${QEMU_ARM:-}
if [ -z "$qemu" ]; then
    qemu=$(command -v qemu-arm-static || command -v qemu-arm) || {
        printf 'pkg-run: install qemu-arm-static or qemu-arm\n' >&2
        exit 1
    }
fi
export QEMU_ARM="$qemu" QEMU_LD_PREFIX="$2" OGM_EXEC_WRAPPER=ogm-qemu
cat > "$scratch/bin/ogm-qemu" <<'EOF'
#!/bin/sh
exec "$QEMU_ARM" "$@"
EOF
chmod +x "$scratch/bin/ogm-qemu"

export OGM_PRESENTER="${OGM_PRESENTER:-none}" SDL_VIDEODRIVER=dummy
sh "$app/launch.sh" --test-api --logical 2x2 --ticks 1 --dump "0:$scratch/out.png" \
    2>"$scratch/runtime.err" || {
    cat "$scratch/runtime.err" >&2
    exit 1
}
# SDL fallback still dumps a valid frame, so assert the presenter also succeeded.
if [ "$OGM_PRESENTER" = sdl2 ] && grep -q '^present:' "$scratch/runtime.err"; then
    cat "$scratch/runtime.err" >&2
    exit 1
fi
cmp "$scratch/out.png" "$root/test/golden/frame-2x2-0.png"
printf 'Miyoo %s golden ' "$OGM_PRESENTER"
sha256sum < "$scratch/out.png"
