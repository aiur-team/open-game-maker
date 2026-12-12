#!/bin/sh
set -eu

if [ "$#" -ne 3 ]; then
    printf 'Usage: %s <armhf ogmrt> <qemu-arm-static> <armhf curl>\n' "$0" >&2
    exit 2
fi

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
    printf 'update-smoke: skipped (Docker daemon unavailable)\n'
    exit 0
fi

# A static host BusyBox runs the launcher and shell utilities. QEMU runs the
# shipped ARM binaries against the armv7 image without kernel binfmt changes.
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
docker run --rm --platform linux/amd64 busybox:1.36-musl cat /bin/busybox > "$scratch/busybox"
chmod +x "$scratch/busybox"
export OGM_FLOW_BUSYBOX="$scratch/busybox"
sh "$(dirname -- "$0")/flow.sh" "$1" "$2" / "$3"
