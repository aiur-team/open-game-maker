#!/bin/sh
# Each runtime leg has a deliberate, independent environment.
# shellcheck disable=SC2030,SC2031
set -eu
set -f
umask 077
export LC_ALL=C TZ=UTC

OGM_APP=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
card=$(CDPATH='' cd -- "$OGM_APP/../.." && pwd -P)
OGM_ROOT="$card/OGM"
OGM_RUNTIME="$OGM_ROOT/runtime/0.1.0-bringup"
OGM_BRINGUP="$OGM_ROOT/bringup"
export OGM_APP OGM_ROOT OGM_RUNTIME OGM_BRINGUP
mkdir -p "$OGM_BRINGUP"
exec > "$OGM_BRINGUP/launch.log" 2>&1
printf 'OGM Bring-up started at %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

OGM_RUN=$(mktemp -d "${TMPDIR:-/tmp}/ogm-bringup.XXXXXX")
export OGM_RUN
emulated=${OGM_BRINGUP_EMULATED:-0}
binary="$OGM_RUNTIME/bin/ogmrt"
bundle="$OGM_BRINGUP/bringup.js"
governor=/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor
clock_reader="$OGM_APP/read-clock.sh"
original_clock=
original_governor=
clock_touched=0
unset OGM_BRINGUP_CLOCK_READER OGM_BRINGUP_CLOCK_TOOL

cleanup() {
    if [ "$clock_touched" = 1 ]; then
        "$OGM_BRINGUP_CLOCK_TOOL" "$original_clock" >/dev/null 2>&1 ||
            printf 'Could not restore the original CPU clock (%s MHz)\n' "$original_clock"
        (printf '%s\n' "$original_governor" > "$governor") 2>/dev/null ||
            printf 'Could not restore the original CPU governor (%s)\n' "$original_governor"
    fi
    rm -rf -- "$OGM_RUN"
}
trap cleanup 0
trap 'exit 1' HUP INT TERM

if [ "$emulated" = 1 ]; then
    [ -d "${OGM_BRINGUP_REPLAYS:?replay directory required}" ]
    printf '%s\n' "$OGM_RUN" > "$OGM_BRINGUP/emulated-run.txt"
    binary=${OGM_BRINGUP_RUNTIME:-$binary}
fi

if [ -d "$card/spruce" ]; then
    OGM_FIRMWARE=spruce
elif [ -f "$card/.tmp_update/onionVersion" ]; then
    OGM_FIRMWARE=onion
elif [ -e "$card/.allium" ]; then
    OGM_FIRMWARE=allium
elif [ -d "$card/.system/miyoomini" ]; then
    OGM_FIRMWARE=minui
else
    OGM_FIRMWARE=stock
fi

OGM_AUDIO=oss
OGM_BRINGUP_PADSP=
if [ "$emulated" = 1 ]; then
    OGM_AUDIO=null
else
    if [ "$OGM_FIRMWARE" = stock ] && [ -x /etc/fw_printenv ]; then
        if version=$(/etc/fw_printenv miyoo_version 2>/dev/null); then
            printf '%s\n' "${version#miyoo_version=}" > "$OGM_RUN/fw.txt"
        fi
    fi
    for library in "$card/miyoo/lib/libpadsp.so" /customer/lib/libpadsp.so; do
        if [ -f "$library" ]; then
            OGM_BRINGUP_PADSP=$library
            break
        fi
    done
    if audioserver=$(command -v audioserver) &&
       command -v pidof >/dev/null 2>&1 && ! pidof audioserver >/dev/null; then
        "$audioserver" >/dev/null 2>&1 &
    fi

    OGM_BRINGUP_CLOCK_TOOL=$(command -v cpuclock) || OGM_BRINGUP_CLOCK_TOOL=
    if [ -z "$OGM_BRINGUP_CLOCK_TOOL" ] && [ -x "$card/spruce/miyoomini/bin/cpuclock" ]; then
        OGM_BRINGUP_CLOCK_TOOL="$card/spruce/miyoomini/bin/cpuclock"
    fi
    export OGM_BRINGUP_CLOCK_TOOL
fi
export OGM_FIRMWARE OGM_AUDIO OGM_BRINGUP_PADSP
export LD_LIBRARY_PATH="$OGM_RUNTIME/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
unset OGM_GAME_SESSION

sh "$OGM_APP/probe.sh"
if [ ! -x "$binary" ]; then
    chmod +x "$binary"
fi

set_clock() {
    if [ -z "$original_clock" ] || [ -z "$original_governor" ]; then
        printf 'cpuclock or a restorable clock setting unavailable\n'
        return
    fi
    clock_touched=1
    (printf 'performance\n' > "$governor") 2>/dev/null || :
    if "$OGM_BRINGUP_CLOCK_TOOL" "$1"; then
        current=$("$clock_reader") || current=unavailable
        printf 'cpuclock requested %s MHz; read-back in kHz: %s\n' "$1" "$current"
    else
        printf 'cpuclock %s failed\n' "$1"
    fi
}

run_binary() {
    if [ "$emulated" = 1 ] && [ -n "${OGM_EXEC_WRAPPER:-}" ]; then
        # Wrapper arguments are separated by spaces as in the Player launcher.
        # shellcheck disable=SC2086
        exec $OGM_EXEC_WRAPPER "$@"
    elif [ -n "$OGM_BRINGUP_PADSP" ] && [ "$OGM_AUDIO" = oss ]; then
        LD_PRELOAD="$OGM_BRINGUP_PADSP${LD_PRELOAD:+:$LD_PRELOAD}" exec "$@"
    else
        exec "$@"
    fi
}

run_leg() (
    step=$1
    requested=$2
    clock=$3
    mode=$4
    ticks=$5
    shift 5
    export OGM_BRINGUP_STEP="$step" OGM_BRINGUP_PRESENTER="$requested"
    export OGM_BRINGUP_CLOCK="$clock" OGM_BRINGUP_MODE="$mode"
    if [ "$step" = bench ] && [ -n "${OGM_BRINGUP_CLOCK_TOOL:-}" ]; then
        export OGM_BRINGUP_CLOCK_READER="$clock_reader"
    fi
    presenter=$requested
    if [ "$emulated" = 1 ]; then
        presenter=none
    fi
    if [ "$presenter" = sdl2 ]; then
        export SDL_VIDEODRIVER="${SDL_VIDEODRIVER:-mmiyoo}"
        export SDL_AUDIODRIVER="${SDL_AUDIODRIVER:-mmiyoo}"
        export EGL_VIDEODRIVER="${EGL_VIDEODRIVER:-mmiyoo}"
    fi
    logical=320x240
    if [ "$mode" = 752x560 ]; then
        logical=$mode
    fi
    printf '\n[%s] presenter=%s clock=%s mode=%s\n' "$step" "$requested" "$clock" "$mode"
    set -- "$binary" "$bundle" --real-time --presenter "$presenter" --pad-id miyoo-mini-flip \
        --ticks "$ticks" --logical "$logical" --quiet "$@"
    if [ "$emulated" = 1 ]; then
        set -- "$@" --test-api
        replay="$OGM_BRINGUP_REPLAYS/$step.txt"
        if [ -f "$replay" ]; then
            set -- "$@" --input-replay "$replay"
        fi
    else
        set -- "$@" --input /dev/input/event0
    fi
    if [ "$step" != controls ]; then
        OGM_AUDIO=null
    fi
    run_binary "$@"
)

probe_presenter() {
    status=0
    run_leg probe "$1" ui 640x480 2 || status=$?
    case $status in
        0) printf '1\n' > "$OGM_RUN/$1.available" ;;
        22) printf 'Presenter %s unavailable\n' "$1" ;;
        *) exit "$status" ;;
    esac
}

probe_presenter fbdev
probe_presenter sdl2
if [ ! -f "$OGM_RUN/fbdev.available" ] && [ ! -f "$OGM_RUN/sdl2.available" ]; then
    printf 'No supported presenter opened\n'
    exit 1
fi

ui=
for presenter in fbdev sdl2; do
    if [ -f "$OGM_RUN/$presenter.available" ]; then
        run_leg "$presenter" "$presenter" ui 640x480 0
        ui=${ui:-$presenter}
    fi
done
if [ -s "$OGM_RUN/preferred-presenter" ]; then
    preferred=$(cat "$OGM_RUN/preferred-presenter")
    case $preferred in
        fbdev|sdl2)
            if [ -f "$OGM_RUN/$preferred.available" ]; then ui=$preferred; fi
            ;;
    esac
fi
run_leg controls "$ui" ui 640x480 0

# The CPU PLL can differ from sysfs's policy caps. Capture the physical clock
# immediately before benchmarking and only change it when we can restore it.
if [ "$emulated" != 1 ] && [ -w "$governor" ] && original_khz=$("$clock_reader"); then
    original_clock=$(((original_khz + 500) / 1000))
    original_governor=$(cat "$governor" 2>/dev/null) || original_governor=
fi

for clock in game ui; do
    case $clock in
        game) set_clock 1400 ;;
        ui) set_clock 1300 ;;
    esac
    for presenter in fbdev sdl2; do
        if [ -f "$OGM_RUN/$presenter.available" ]; then
            for mode in 640x480 752x560; do
                run_leg bench "$presenter" "$clock" "$mode" 600 --uncapped
            done
        fi
    done
done

run_spike() (
    export OGM_BRINGUP_STEP=blobs OGM_AUDIO=null
    printf '\n[blobs]\n'
    set -- "$binary" "$OGM_BRINGUP/blobs-spike.js" --real-time --uncapped \
        --presenter none --logical 320x240 --ticks 600 --quiet
    if [ "$emulated" != 1 ]; then
        if [ -n "${OGM_BRINGUP_CLOCK_TOOL:-}" ]; then
            export OGM_BRINGUP_CLOCK_READER="$clock_reader"
        fi
        if command -v taskset >/dev/null 2>&1 && taskset 2 sh -c : >/dev/null 2>&1; then
            export OGM_BRINGUP_BLOBS_CPU=1
            set -- taskset 2 "$@"
        fi
        if timeout 1 sh -c : >/dev/null 2>&1; then
            set -- timeout 150 "$@"
        elif timeout -t 1 sh -c : >/dev/null 2>&1; then
            set -- timeout -t 150 "$@"
        else
            set -- sh "$OGM_APP/run-with-deadline.sh" 150 "$@"
        fi
    fi
    run_binary "$@"
)
if [ -s "$OGM_BRINGUP/blobs-spike.js" ]; then
    set_clock 1400
    run_spike || printf 'Blobs spike failed; see the runtime output above\n'
    set_clock 1300
fi

run_startup() (
    step=$1
    shift
    export OGM_BRINGUP_STEP="$step"
    export OGM_AUDIO=null
    if [ "$ui" = sdl2 ]; then
        export SDL_VIDEODRIVER="${SDL_VIDEODRIVER:-mmiyoo}"
        export SDL_AUDIODRIVER="${SDL_AUDIODRIVER:-mmiyoo}"
        export EGL_VIDEODRIVER="${EGL_VIDEODRIVER:-mmiyoo}"
    fi
    export OGM_ROOT="$OGM_RUN/startup/OGM" OGM_APP="$OGM_RUN/startup/App/OGM"
    export OGM_RUNTIME="$OGM_RUN/startup/OGM/runtime/0.1.0"
    run_binary "$binary" --real-time --presenter "$ui" --ticks 3 --quiet "$@"
)

startup_value() {
    awk -v key="$2" '
        $1 == "bringup" && $2 == "startup" {
            for (i = 3; i <= NF; i++) {
                split($i, part, "=")
                if (part[1] == key && part[2] ~ /^[0-9]+([.][0-9]+)?$/ && part[2] + 0 > 0) {
                    print part[2]
                    found = 1
                    exit
                }
            }
        }
        END { if (!found) print "null" }
    ' "$1"
}

if [ "$emulated" != 1 ] && [ -s "$OGM_RUNTIME/js/player.js" ] &&
   [ -s "$OGM_RUNTIME/js/host.js" ]; then
    startup="$OGM_RUN/startup"
    mkdir -p "$startup/OGM/runtime/0.1.0" "$startup/App/OGM" "$startup/game"
    cp -R "$OGM_RUNTIME/etc" "$OGM_RUNTIME/js" "$startup/OGM/runtime/0.1.0/"
    printf '0.1.0\n' > "$startup/OGM/runtime/current"
    printf '{"entry":"game.js","logical":{"w":320,"h":240}}\n' > "$startup/game/portable.json"
    printf 'void 0;\n' > "$startup/game/game.js"
    host=null player=null first_frame=null
    if run_startup host --host "$startup/OGM/runtime/0.1.0/js/host.js" --game "$startup/game" > "$startup/host.log" 2>&1; then
        host=$(startup_value "$startup/host.log" eval_ms)
    fi
    if run_startup player "$startup/OGM/runtime/0.1.0/js/player.js" > "$startup/player.log" 2>&1; then
        player=$(startup_value "$startup/player.log" eval_ms)
        first_frame=$(startup_value "$startup/player.log" first_frame_ms)
    fi
    cat "$startup/host.log" "$startup/player.log"
    printf '{"host":%s,"player":%s,"playerFirstFrameMs":%s}\n' "$host" "$player" "$first_frame" > "$OGM_RUN/startup.json"
else
    printf 'Real Player and Host startup probe skipped\n'
fi

run_leg summary "$ui" ui 640x480 0
