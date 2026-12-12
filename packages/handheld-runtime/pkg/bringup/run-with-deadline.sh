#!/bin/sh
# Some firmware images lack a compatible timeout applet.
set -eu

seconds=$1
shift
"$@" &
child=$!
sleep "$seconds" &
timer=$!

stop() {
    kill -KILL "$child" 2>/dev/null || :
    kill "$timer" 2>/dev/null || :
    wait "$child" 2>/dev/null || :
    wait "$timer" 2>/dev/null || :
}
trap 'stop; exit 1' HUP INT TERM

while kill -0 "$child" 2>/dev/null; do
    if ! kill -0 "$timer" 2>/dev/null; then
        stop
        exit 124
    fi
    sleep 1
done

kill "$timer" 2>/dev/null || :
wait "$timer" 2>/dev/null || :
wait "$child"
