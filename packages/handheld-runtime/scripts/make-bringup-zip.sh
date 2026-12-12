#!/bin/sh
# Generate the diagnostic card overlay from the same binaries as the Player.
set -eu
umask 022
export LC_ALL=C TZ=UTC

usage() {
    printf 'Usage: OGM_BLOBS_SOURCE=<Blobs checkout> %s --ogmrt <ARM runtime> --out <zip> [--curl <ARM curl>] [--js <Player JS directory>] [--api <HTTPS origin>]\n' "$0" >&2
    exit 2
}

fail() {
    printf 'make-bringup-zip: %s\n' "$1" >&2
    exit 1
}

binary='' curl='' js='' out='' api=''
while [ "$#" -gt 0 ]; do
    if [ "$#" -lt 2 ] || [ -z "$2" ]; then usage; fi
    case $1 in
        --ogmrt) binary=$2 ;;
        --curl) curl=$2 ;;
        --js) js=$2 ;;
        --out) out=$2 ;;
        --api) api=$2 ;;
        *) usage ;;
    esac
    shift 2
done
if [ -z "$binary" ] || [ -z "$out" ]; then usage; fi
if [ -z "${OGM_BLOBS_SOURCE:-}" ]; then fail 'OGM_BLOBS_SOURCE is required for the Blobs spike'; fi
case $api in
    *[!a-zA-Z0-9.:/-]*) fail 'invalid HTTPS origin characters' ;;
esac
if [ -n "$api" ] && ! printf '%s\n' "$api" | grep -Eq '^https://[[:alnum:].-]+(:[0-9]+)?$'; then
    fail 'expected an HTTPS origin without path, query or credentials'
fi

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
out_parent=$(dirname -- "$out")
mkdir -p "$out_parent"
out_parent=$(CDPATH='' cd -- "$out_parent" && pwd)
out="$out_parent/$(basename -- "$out")"
if [ -e "$out" ] || [ -L "$out" ]; then fail "$out already exists"; fi
scratch=$(mktemp -d "$out_parent/.stage-bringup.XXXXXX")
trap 'rm -rf -- "$scratch"' 0
trap 'exit 1' HUP INT TERM

pkg="$root/pkg/bringup"
for source in "$pkg/launch.sh" "$pkg/probe.sh" "$pkg/read-clock.sh" "$pkg/run-with-deadline.sh"; do
    if grep -q "$(printf '\r')" "$source"; then
        fail "$(basename "$source"): CRLF line endings"
    fi
done

card="$scratch/card"
app="$card/App/OGM-Bringup"
bringup="$card/OGM/bringup"
rt_version=0.1.0
staged_runtime="$card/OGM/runtime/$rt_version"
runtime="$staged_runtime-bringup"

# The common stager requires both Player bundles. The diagnostic runs without
# them when they are unavailable, so drop the staging placeholders below.
if [ -z "$js" ]; then
    mkdir "$scratch/js"
    printf 'void 0;\n' > "$scratch/js/host.js"
    cp "$scratch/js/host.js" "$scratch/js/player.js"
fi
set -- --version "$rt_version" --ogmrt "$binary" --js "${js:-$scratch/js}" --out "$card"
if [ -n "$curl" ]; then
    set -- "$@" --curl "$curl"
fi
"$root/scripts/stage-miyoo.sh" "$@"

# Keep the diagnostic overlay separate from an existing Player install.
rm -r -- "$card/App/OGM"
rm -- "$card/OGM/runtime/current" "$staged_runtime/runtime.json"
mv -- "$staged_runtime" "$runtime"
if [ -z "$js" ]; then
    rm -- "$runtime/js/host.js" "$runtime/js/player.js"
fi
node "$root/scripts/pack-runtime.mjs" "$runtime" "$rt_version-bringup"

mkdir -p "$app" "$bringup/bench"
install -m 644 "$pkg/config.json" "$root/pkg/miyoo/icon.png" "$app/"
install -m 755 "$pkg/launch.sh" "$pkg/probe.sh" "$pkg/read-clock.sh" "$pkg/run-with-deadline.sh" "$app/"
install -m 644 "$root/js/bringup/bench/sprite.png" "$bringup/bench/"
if [ -n "$api" ]; then
    printf 'api=%s\n' "$api" > "$bringup/config.txt"
fi
(
    cd "$root"
    pnpm exec esbuild js/bringup/main.ts --bundle --platform=neutral --format=iife \
        --target=es2020 --define:import.meta.main=false --external:node:* --outfile="$bringup/bringup.js"
)
node "$root/js/bringup/bench/build-blobs.mjs" "$bringup/blobs-spike.js"

# Match the common stager's normalized FAT ZIP timestamps.
find "$card" -exec touch -t 198001010000 {} +
(CDPATH='' cd -- "$card" && find App OGM -print | sort | zip -X -q "$scratch/bringup.zip" -@)
chmod 600 "$scratch/bringup.zip"
mv -nT -- "$scratch/bringup.zip" "$out"
[ ! -f "$scratch/bringup.zip" ] || fail "$out already exists"
printf 'Staged OGM Bring-up at %s\n' "$out"
