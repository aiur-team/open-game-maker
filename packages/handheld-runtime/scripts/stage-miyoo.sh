#!/bin/sh
set -eu
umask 022
export LC_ALL=C TZ=UTC

usage() {
    printf 'Usage: %s --version <version> --ogmrt <armhf binary> --js <bundle directory> --out <new card directory> [--curl <armhf binary>] [--pak] [--zip]\n' "$0" >&2
    exit 2
}

fail() {
    printf 'stage-miyoo: %s\n' "$1" >&2
    exit 1
}

version='' binary='' curl_binary='' js='' out='' pak=false zip=false
while [ "$#" -gt 0 ]; do
    case $1 in
        --pak) pak=true; shift; continue ;;
        --zip) zip=true; shift; continue ;;
    esac
    [ "$#" -ge 2 ] && [ -n "$2" ] || usage
    case $1 in
        --version) version=$2 ;;
        --ogmrt) binary=$2 ;;
        --curl) curl_binary=$2 ;;
        --js) js=$2 ;;
        --out) out=$2 ;;
        *) usage ;;
    esac
    shift 2
done
[ -n "$version" ] && [ -n "$binary" ] && [ -n "$js" ] && [ -n "$out" ] || usage
case $version in
    *[!0-9.]*) fail "invalid runtime version" ;;
esac
# Match the PlayerVersion contract without requiring the monorepo build.
printf '%s\n' "$version" | grep -Eq '^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,4})$' ||
    fail "invalid runtime version"

packages=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
root="$packages/handheld-runtime"
pkg="$root/pkg/miyoo"
profile="$packages/host/src/profiles/miyoo-mini-flip.json"
curl_binary=${curl_binary:-"$root/out/bin/curl"}
[ -x "$curl_binary" ] || fail "build the bundled curl with scripts/build-curl.sh or supply --curl"
for source in "$pkg/launch.sh" "$pkg/run.sh" "$pkg/update.sh" "$pkg/config.json"; do
    if grep -q "$(printf '\r')" "$source"; then
        fail "$(basename "$source"): CRLF line endings"
    fi
done
[ -s "$js/player.js" ] && [ -s "$js/host.js" ] ||
    fail "$js must contain player.js and host.js"

out_parent=$(dirname -- "$out")
mkdir -p "$out_parent"
out_parent=$(CDPATH='' cd -- "$out_parent" && pwd)
out="$out_parent/$(basename -- "$out")"
archive="ogm-player-miyoo-mini-$version"
pak_path="$out_parent/$archive.ogmpak"
zip_path="$out_parent/$archive.zip"

check_destinations() {
    [ ! -e "$out" ] && [ ! -L "$out" ] || fail "$out already exists"
    if "$pak"; then
        [ "$out" != "$pak_path" ] || fail "card and pak destinations must differ"
        [ ! -e "$pak_path" ] && [ ! -L "$pak_path" ] || fail "$archive.ogmpak already exists"
    fi
    if "$zip"; then
        [ "$out" != "$zip_path" ] || fail "card and ZIP destinations must differ"
        [ ! -e "$zip_path" ] && [ ! -L "$zip_path" ] || fail "$archive.zip already exists"
    fi
}
check_destinations

scratch=$(mktemp -d "$out_parent/.stage-miyoo.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
card="$scratch/card"
app="$card/App/OGM"
runtime="$card/OGM/runtime/$version"
mkdir -p "$app" "$runtime/bin" "$runtime/etc/licenses" "$runtime/js" "$runtime/lib"
install -m 644 "$pkg/config.json" "$pkg/icon.png" "$app/"
install -m 755 "$pkg/launch.sh" "$app/"
install -m 755 "$pkg/run.sh" "$pkg/update.sh" "$runtime/"
install -m 755 -- "$binary" "$runtime/bin/ogmrt"
install -m 755 -- "$curl_binary" "$runtime/bin/curl"
install -m 644 -- "$js/player.js" "$js/host.js" "$runtime/js/"
install -m 644 "$profile" "$runtime/etc/profile.json"
install -m 644 "$pkg/cacert.pem" "$runtime/etc/cacert.pem"
install -m 644 "$root/LICENSES/curl.txt" "$root/LICENSES/mbedtls.txt" "$runtime/etc/licenses/"
install -m 644 "$root/../../apps/web/design-parity/fonts/Fredoka-OFL.txt" "$runtime/etc/licenses/"
printf '%s\n' "$version" > "$card/OGM/runtime/current"
"$root/scripts/check-needed.sh" "$runtime/bin/ogmrt" "$runtime/lib"
"$root/scripts/check-needed.sh" "$runtime/bin/curl" "$runtime/lib"
pack="$root/scripts/pack-runtime.mjs"

if "$pak"; then
    mkdir "$scratch/pak"
    node "$pack" "$runtime" "$version" "$scratch/pak/runtime.json"
    (CDPATH='' cd -- "$card" && find "OGM/runtime/$version" -type f -print | sort) > "$scratch/members"
    tar --format=ustar --blocking-factor=1 --mtime=@0 --owner=0 --group=0 --numeric-owner \
        -cf "$scratch/$archive.ogmpak" -C "$scratch/pak" runtime.json \
        -C "$card" -T "$scratch/members"
else
    node "$pack" "$runtime" "$version"
fi
if "$zip"; then
    # FAT ZIP timestamps start in 1980. Normalize them to make rebuilds reproducible.
    find "$card" -exec touch -t 198001010000 {} +
    (CDPATH='' cd -- "$card" && find App OGM -print | sort | zip -X -q "$scratch/$archive.zip" -@)
fi

# Serialize publication so two stages cannot split the same set of destinations.
exec 9< "$out_parent"
flock 9
check_destinations
mv -nT -- "$card" "$out"
[ ! -d "$card" ] || fail "$out already exists"
if "$pak"; then
    mv -nT -- "$scratch/$archive.ogmpak" "$pak_path"
    [ ! -f "$scratch/$archive.ogmpak" ] || fail "$archive.ogmpak already exists"
fi
if "$zip"; then
    mv -nT -- "$scratch/$archive.zip" "$zip_path"
    [ ! -f "$scratch/$archive.zip" ] || fail "$archive.zip already exists"
fi
printf 'Staged Miyoo Player %s at %s\n' "$version" "$out"
