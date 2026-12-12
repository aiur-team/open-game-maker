#!/bin/sh
# Install the actual ARM ZIP over a fake SD card and drive the headless app.
set -eu
if [ "$#" -lt 3 ] || [ "$#" -gt 4 ]; then
    printf 'Usage: %s <bring-up zip> <qemu-arm> <Miyoo sysroot> [evidence directory]\n' "$0" >&2
    exit 2
fi
root=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
archive=$1 qemu=$2 runtime_sysroot=$3 evidence=${4:-}
scratch=$(mktemp -d "${TMPDIR:-/tmp}/emulated-bringup.XXXXXX")
card="$scratch/card"
sysroot="$scratch/sysroot"
replays="$scratch/replays"
log="$card/OGM/bringup/launch.log"
launcher=

cleanup() {
    status=$?
    if [ -n "$launcher" ]; then
        kill "$launcher" 2>/dev/null || :
        wait "$launcher" 2>/dev/null || :
    fi
    if [ "$status" -ne 0 ] && [ -f "$log" ]; then
        cat "$log" >&2
    fi
    rm -rf -- "$scratch"
}
trap cleanup 0
trap 'exit 1' HUP INT TERM

mkdir -p "$card/App/OGM" "$card/OGM/runtime" "$card/spruce" "$replays"
printf 'existing App\n' > "$card/App/OGM/config.json"
printf '9.0.0\n' > "$card/OGM/runtime/current"
printf 'emulated-4.7.0\n' > "$card/spruce/spruce"
unzip -Z -l "$archive" > "$scratch/archive-listing.txt"
awk '/[.]sh$/ { count++; if ($1 != "-rwxr-xr-x") exit 1 } END { if (!count) exit 1 }' "$scratch/archive-listing.txt"
unzip -q "$archive" -d "$card"
[ -x "$card/App/OGM-Bringup/read-clock.sh" ]
[ "$(cat "$card/App/OGM/config.json")" = 'existing App' ]
[ "$(cat "$card/OGM/runtime/current")" = '9.0.0' ]
find "$card" -name '*.sh' -exec sh -c '
    for file do
        if grep -q "$(printf "\r")" "$file"; then
            printf "Unexpected CR in %s\n" "$file" >&2
            exit 1
        fi
    done
' sh {} +

hall_dir="$sysroot/sys/devices/soc0/soc/soc:hall-mh248"
cpu_dir="$sysroot/sys/devices/system/cpu/cpu0/cpufreq"
fb_dir="$sysroot/sys/class/graphics/fb0"
mkdir -p "$hall_dir" "$cpu_dir" "$fb_dir" "$sysroot/sys/class/net" \
    "$sysroot/proc/bus/input" "$sysroot/dev"
hall="$hall_dir/hallvalue"
printf '1\n' > "$hall"
printf 'MemTotal: 131072 kB\nMemAvailable: 80000 kB\n' > "$sysroot/proc/meminfo"
printf 'Linux 4.9.84 (emulated fixture)\n' > "$sysroot/proc/version"
printf 'Hardware : Miyoo Mini Flip (emulated)\n' > "$sysroot/proc/cpuinfo"
printf 'N: Name="Miyoo Mini Flip replay"\n' > "$sysroot/proc/bus/input/devices"
printf 'performance\n' > "$cpu_dir/scaling_governor"
printf '1400000\n' > "$cpu_dir/scaling_cur_freq"
printf 'U:752x560p-60\n' > "$fb_dir/mode"
printf '752,1120\n' > "$fb_dir/virtual_size"
printf '3008\n' > "$fb_dir/stride"
printf '32\n' > "$fb_dir/bits_per_pixel"
printf 'U:752x560p-60\n' > "$fb_dir/modes"
printf '0,0\n' > "$fb_dir/pan"

press() {
    printf '%s %s 1\n%s %s 0\n' "$1" "$2" "$(($1 + 1))" "$2"
}
{
    press 12 57
    press 30 104
    press 48 109
    press 66 104
} > "$replays/fbdev.txt"
press 12 104 > "$replays/sdl2.txt"
{
    tick=12
    for code in 105 106 57 29 42 56 18 20 15 14 97 28 1 115 114; do
        press "$tick" "$code"
        tick=$((tick + 8))
    done
    press 360 104
    press 420 104
} > "$replays/controls.txt"
press 15 57 > "$replays/summary.txt"

export OGM_BRINGUP_EMULATED=1 OGM_BRINGUP_REPLAYS="$replays" OGM_SYSROOT="$sysroot"
export OGM_EXEC_WRAPPER="$qemu" QEMU_LD_PREFIX="$runtime_sysroot" QEMU_CPU=cortex-a7
timeout 150 sh "$card/App/OGM-Bringup/launch.sh" &
launcher=$!

run_path_file="$card/OGM/bringup/emulated-run.txt"
attempt=0
while [ "$attempt" -lt 200 ]; do
    if [ -s "$run_path_file" ] && [ -f "$(cat "$run_path_file")/lid-ready" ]; then
        break
    fi
    kill -0 "$launcher" 2>/dev/null
    sleep 0.05
    attempt=$((attempt + 1))
done
[ "$attempt" -lt 200 ]
printf '0\n' > "$hall.next"
mv -f "$hall.next" "$hall"
sleep 0.3
printf '1\n' > "$hall.next"
mv -f "$hall.next" "$hall"
wait "$launcher"
launcher=

[ "$(grep -c '^\[bench\]' "$log")" -eq 8 ]
set -- "$card/OGM/bringup"/report-*.json
[ "$#" -eq 1 ] && [ -s "$1" ]
report=$1
[ -s "${report%.json}.txt" ]
node "$root/js/bringup/report.ts" --check "$report"
node --input-type=module - "$report" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(report.emulated, true);
assert.equal(report.verdict.go, false);
assert.equal(report.firstKey, 57);
assert.equal(report.firmware.name, 'spruce');
assert.equal(report.fb.mode, '752x560');
assert.equal(report.presenters.fbdev.orientationOk, true);
assert.equal(report.presenters.sdl2.orientationOk, true);
assert.equal(report.buttons.length, 17);
assert.deepEqual(report.buttons.find(({ target }) => target === 'up')?.got, [104]);
assert.deepEqual(report.buttons.find(({ target }) => target === 'down')?.got, [109]);
assert.deepEqual(report.buttons.filter(({ match }) => !match).map(({ target }) => target).sort(), ['down', 'up']);
assert.equal(report.lid.sensor, true);
assert.ok(report.lid.closedMs > 0);
assert.equal(report.audio.heard, true);
assert.ok(report.cpu.workUnits > 0);
assert.ok(report.signMs.max > 0);
assert.equal(report.blobs.samples.length, 10);
JS

if [ -n "$evidence" ]; then
    mkdir -p "$evidence"
    cp "$report" "${report%.json}.txt" "$card/OGM/bringup/sys.txt" "$log" \
        "$scratch/archive-listing.txt" "$evidence/"
fi
printf 'Emulated ARM bring-up and ZIP permissions passed\n'
