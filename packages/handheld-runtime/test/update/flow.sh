#!/bin/sh
set -eu

case $# in
    1|4) ;;
    *)
        printf 'Usage: %s <ogmrt> [<qemu-arm> <sysroot> <armhf curl>]\n' "$0" >&2
        exit 2 ;;
esac

absolute() {
    dir=$(CDPATH= cd -- "$(dirname -- "$1")" && pwd) || return 1
    printf '%s/%s\n' "$dir" "$(basename -- "$1")"
}

OGM_FLOW_BINARY=$(absolute "$1")
export OGM_FLOW_BINARY
if [ "$#" -eq 4 ]; then
    OGM_FLOW_QEMU=$(absolute "$2")
    OGM_FLOW_SYSROOT=$(CDPATH= cd -- "$3" && pwd)
    OGM_FLOW_CURL=$(absolute "$4")
    export OGM_FLOW_QEMU OGM_FLOW_SYSROOT OGM_FLOW_CURL
fi

cd "$(dirname -- "$0")/../.."
pnpm exec vitest run --maxWorkers=2 test/update/flow.test.ts
