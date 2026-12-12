#!/bin/sh
set -eu

case $#:${1-} in
    1:--install-deps)
        if [ "$(id -u)" -eq 0 ]; then
            set --
        elif command -v sudo >/dev/null 2>&1; then
            set -- sudo
        else
            printf 'test-arm: --install-deps needs root or sudo\n' >&2
            exit 1
        fi
        "$@" apt-get update
        "$@" env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
            cmake make gcc g++ libc6-dev qemu-user-static ca-certificates curl xz-utils
        ;;
    0:) ;;
    *)
        printf 'Usage: %s [--install-deps]\n' "$0" >&2
        exit 2
        ;;
esac

if ! qemu=$(command -v qemu-arm-static); then
    printf 'test-arm: qemu-arm-static not found (apt-get install qemu-user-static)\n' >&2
    exit 1
fi
case "$qemu" in
    /*) ;;
    *) qemu="$PWD/$qemu" ;;
esac
qemu_version=$("$qemu" --version)
printf '%s\n' "$qemu_version" | sed -n '1p'

CDPATH= cd -- "$(dirname -- "$0")/.."
toolchain_env=$(scripts/fetch-toolchain.sh)
eval "$toolchain_env"

cmake --preset armhf-miyoo -DBUILD_TESTING=ON \
    -DCMAKE_CROSSCOMPILING_EMULATOR:STRING="$qemu;-L;$OGM_MIYOO_SYSROOT"
cmake --build --preset armhf-miyoo --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-$(nproc)}"
ctest --preset armhf-miyoo --output-on-failure --no-tests=error

runtime=build/arm/ogmrt
status=0
oom=$(OGM_MEM_KB=65536 "$qemu" -L "$OGM_MIYOO_SYSROOT" "$runtime" \
    test/fixtures/leak.js --ticks 600 --quiet 2>&1 >/dev/null) || status=$?
printf '%s\n' "$oom" >&2
if [ "$status" -ne 3 ] || ! printf '%s\n' "$oom" | grep -q 'out of memory: JS heap limit 65536 KB reached at tick'; then
    printf 'test-arm: expected a 65536 KB JS heap OOM with exit 3, got exit %s\n' "$status" >&2
    exit 1
fi

# Check the ELF magic, 32-bit little-endian identity, and e_machine at offset 18.
ident=$(od -An -tx1 -N6 "$runtime" | tr -d '[:space:]')
machine=$(od -An -tx1 -j18 -N2 "$runtime" | tr -d '[:space:]')
if [ "$ident" != 7f454c460101 ] || [ "$machine" != 2800 ]; then
    printf 'test-arm: %s is not a 32-bit ARM ELF\n' "$runtime" >&2
    exit 1
fi

printf 'test-arm: ARM CTest passed against shared x86 expectations; leak OOM ok; elf armhf ok\n'
