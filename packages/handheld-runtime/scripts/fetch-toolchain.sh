#!/bin/sh
set -eu

url=https://github.com/shauninman/miyoomini-toolchain-buildroot/releases/download/v0.0.3/miyoomini-toolchain.tar.xz
expected_hash=e158b6ebde0c933ecd57b36760fb8602fad4176a09fb61559dc7bcffe6624f2e
cache_dir="${OGM_TOOLCHAIN_CACHE:-$HOME/.cache/ogm}"
toolchain_dir="${OGM_TOOLCHAIN_DIR:-$HOME/.cache/ogm/miyoomini-toolchain}"

case $toolchain_dir in
    /*) ;;
    *) toolchain_dir="$PWD/$toolchain_dir" ;;
esac
archive="$cache_dir/miyoomini-toolchain-v0.0.3.tar.xz"
sysroot="$toolchain_dir/arm-linux-gnueabihf/sysroot"

installed() {
    compiler="$1/bin/arm-linux-gnueabihf-gcc"
    [ -x "$compiler" ] &&
        [ -d "$1/arm-linux-gnueabihf/sysroot" ] &&
        [ "$("$compiler" -dumpfullversion)" = 8.3.0 ]
}

verify_archive() {
    actual_hash=$(sha256sum < "$1")
    if [ "${actual_hash%% *}" != "$expected_hash" ]; then
        printf 'fetch-toolchain: SHA-256 mismatch for %s\n' "$1" >&2
        exit 1
    fi
}

shell_quote() {
    printf "'"
    printf '%s' "$1" | sed "s/'/'\\\\''/g"
    printf "'"
}

if ! installed "$toolchain_dir"; then
    if [ -e "$toolchain_dir" ] || [ -L "$toolchain_dir" ]; then
        printf 'fetch-toolchain: choose a new OGM_TOOLCHAIN_DIR; GCC 8.3.0 is unavailable in %s\n' "$toolchain_dir" >&2
        exit 1
    fi

    download=
    stage=
    cleanup() {
        if [ -n "$download" ]; then rm -f -- "$download"; fi
        if [ -n "$stage" ]; then rm -rf -- "$stage"; fi
    }
    trap cleanup 0
    trap 'exit 1' HUP INT TERM

    mkdir -p "$cache_dir" "$(dirname -- "$toolchain_dir")"
    if [ ! -f "$archive" ]; then
        download=$(mktemp "$cache_dir/.miyoomini-download.XXXXXX")
        printf 'fetch-toolchain: downloading Miyoo GCC 8.3.0\n' >&2
        curl --fail --location --silent --show-error --retry 2 --output "$download" "$url"
        verify_archive "$download"
        mv -f -- "$download" "$archive"
        download=
    else
        verify_archive "$archive"
    fi

    stage=$(mktemp -d "$(dirname -- "$toolchain_dir")/.miyoomini-install.XXXXXX")
    tar -xf "$archive" -C "$stage"
    if ! installed "$stage/miyoomini-toolchain"; then
        printf 'fetch-toolchain: archive lacks the GCC 8.3.0 compiler or sysroot\n' >&2
        exit 1
    fi
    # -T keeps the rename atomic even if another invocation installed first.
    if ! mv -T -- "$stage/miyoomini-toolchain" "$toolchain_dir"; then
        installed "$toolchain_dir" || exit 1
    fi
fi

printf 'export OGM_TOOLCHAIN_DIR=%s\n' "$(shell_quote "$toolchain_dir")"
printf 'export OGM_MIYOO_SYSROOT=%s\n' "$(shell_quote "$sysroot")"
