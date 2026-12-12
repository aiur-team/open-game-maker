#!/bin/sh
set -eu
# OGM_EXEC_WRAPPER can contain space-separated arguments, with globbing disabled.
set -f
umask 077

OGM_ROOT=${OGM_ROOT:-/mnt/SDCARD/OGM}
OGM_RUNTIME=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
OGM_RUN=${OGM_RUN:-/tmp/ogm-run}
OGM_PRESENTER=${OGM_PRESENTER:-fbdev}
OGM_AUDIO=${OGM_AUDIO:-oss}
export OGM_ROOT OGM_RUNTIME OGM_RUN OGM_PRESENTER OGM_AUDIO

card=$(dirname -- "$OGM_ROOT")
if [ -d "$card/spruce" ]; then
    OGM_FIRMWARE=spruce
elif [ -e "$card/.allium" ]; then
    OGM_FIRMWARE=allium
elif [ -f "$card/.tmp_update/onionVersion" ]; then
    OGM_FIRMWARE=onion
elif [ -d "$card/.system/miyoomini" ]; then
    OGM_FIRMWARE=minui
else
    OGM_FIRMWARE=stock
fi
export OGM_FIRMWARE

mkdir -p "$OGM_RUN"
if [ -L "$OGM_RUN" ] || [ ! -O "$OGM_RUN" ]; then
    printf 'OGM: run directory must belong to the launcher\n' >&2
    exit 1
fi

LD_LIBRARY_PATH="$OGM_RUNTIME/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export LD_LIBRARY_PATH
if [ "$OGM_PRESENTER" = sdl2 ]; then
    export SDL_VIDEODRIVER="${SDL_VIDEODRIVER:-mmiyoo}"
    export SDL_AUDIODRIVER="${SDL_AUDIODRIVER:-mmiyoo}"
    export EGL_VIDEODRIVER="${EGL_VIDEODRIVER:-mmiyoo}"
fi

padsp=
if [ -z "${OGM_EXEC_WRAPPER:-}" ]; then
    if [ "$OGM_FIRMWARE" = stock ] && [ -x /etc/fw_printenv ]; then
        if version=$(/etc/fw_printenv miyoo_version 2>/dev/null); then
            printf '%s\n' "${version#miyoo_version=}" > "$OGM_RUN/fw.txt"
        fi
    fi
    if [ "$OGM_AUDIO" = oss ]; then
        for library in "$card/miyoo/lib/libpadsp.so" /customer/lib/libpadsp.so; do
            if [ -f "$library" ]; then
                padsp=$library
                break
            fi
        done
        if audioserver=$(command -v audioserver) &&
           command -v pidof >/dev/null 2>&1 && ! pidof audioserver >/dev/null; then
            "$audioserver" >/dev/null 2>&1 &
        fi
    fi
fi

set_cpu() {
    [ -z "${OGM_EXEC_WRAPPER:-}" ] || return 0
    governor=/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor
    if [ -w "$governor" ]; then
        (printf '%s\n' "$1" > "$governor") 2>/dev/null || :
    fi
    if clock=$(command -v cpuclock); then
        "$clock" "$2" >/dev/null 2>&1 || :
    elif [ -x "$card/spruce/miyoomini/bin/cpuclock" ]; then
        "$card/spruce/miyoomini/bin/cpuclock" "$2" >/dev/null 2>&1 || :
    fi
}

run_runtime() {
    binary="$OGM_RUNTIME/bin/ogmrt"
    if [ ! -x "$binary" ]; then
        chmod +x "$binary" || return 1
    fi
    set -- "$binary" --real-time --presenter "$OGM_PRESENTER" \
        --pad-id miyoo-mini-flip --input /dev/input/event0 --ticks 0 "$@"
    if [ -n "${OGM_EXEC_WRAPPER:-}" ]; then
        # Intentional splitting of the wrapper, keeping runtime arguments quoted.
        # shellcheck disable=SC2086
        exec $OGM_EXEC_WRAPPER "$@"
    elif [ -n "$padsp" ]; then
        LD_PRELOAD="$padsp${LD_PRELOAD:+:$LD_PRELOAD}" exec "$@"
    else
        exec "$@"
    fi
}

stop_daemon() {
    if [ -n "$daemon" ]; then
        kill "$daemon" 2>/dev/null || :
        wait "$daemon" 2>/dev/null || :
        daemon=
    fi
    rm -rf "$OGM_RUN/net"
}

stop_player() {
    stop_daemon
    kill "$player" 2>/dev/null || :
    wait "$player" 2>/dev/null || :
    exit 1
}

game_build() {
    build=$(head -n 1 "$game/$1" 2>/dev/null) || return 1
    case $build in
        ''|.*|*.|*[!a-zA-Z0-9._+-]*) return 1 ;;
    esac
    [ -z "$requested_build" ] || [ "$build" = "$requested_build" ] || return 1
    [ -f "$game/$build/ogmpak.json" ] && [ -f "$game/$build/game.json" ]
}

while :; do
    set_cpu ondemand "${OGM_UI_MHZ:-1300}"
    rm -f "$OGM_RUN/next-game"
    # Requests belong to a single Player session. Resumable bytes live on SD.
    rm -rf "$OGM_RUN/net"
    mkdir -m 700 "$OGM_RUN/net"
    daemon=
    (run_runtime --player "$OGM_RUNTIME/js/player.js" "$@") &
    player=$!
    trap 'stop_player' HUP INT TERM
    if [ -f "$OGM_RUNTIME/update.sh" ]; then
        sh "$OGM_RUNTIME/update.sh" daemon "$player" &
        daemon=$!
    fi
    status=0
    wait "$player" || status=$?
    stop_daemon
    trap - HUP INT TERM
    [ "$status" -eq 10 ] || exit "$status"

    slug=$(head -n 1 "$OGM_RUN/next-game" 2>/dev/null) || slug=
    case $slug in
        ''|.*|*.|*[!a-zA-Z0-9_-]*) printf 'OGM: invalid game slug\n' >&2; continue ;;
    esac
    game="$OGM_ROOT/games/$slug"
    requested_build=$(sed -n '2p' "$OGM_RUN/next-game" 2>/dev/null) || requested_build=
    if ! game_build current && ! game_build previous; then
        printf 'OGM: invalid game build\n' >&2
        continue
    fi
    set_cpu performance "${OGM_GAME_MHZ:-1400}"
    (
        export OGM_GAME_SESSION=1
        run_runtime --host "$OGM_RUNTIME/js/host.js" --game "$game/$build"
    ) || :
done
