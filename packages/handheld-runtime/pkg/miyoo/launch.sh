#!/bin/sh
# The trampoline lives outside the versioned runtime it starts.
umask 077
APP_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
OGM_ROOT=${OGM_ROOT:-/mnt/SDCARD/OGM}
export OGM_ROOT OGM_APP="$APP_DIR"
runtime="$OGM_ROOT/runtime"

read_pointer() {
    value=$(head -n 1 "$1" 2>/dev/null) || return 1
    case $value in
        ''|.*|*.|*[!a-zA-Z0-9._+-]*) return 1 ;;
    esac
    printf '%s\n' "$value"
}

write_pointer() {
    printf '%s\n' "$2" > "$runtime/$1.tmp" &&
        mv -f "$runtime/$1.tmp" "$runtime/$1"
}

record_bad() {
    {
        printf '%s\n' "$1"
        if [ -f "$runtime/bad" ]; then
            awk -v failed="$1" 'NF && $0 != failed' "$runtime/bad"
        fi
    } > "$runtime/bad.tmp" && mv -f "$runtime/bad.tmp" "$runtime/bad"
}

pending_for() {
    [ -n "$1" ] && [ -f "$runtime/pending" ] || return 1
    pending_version=$(sed -n '2p' "$runtime/pending")
    # A one-line counter can survive a rollback that restored current but
    # was interrupted before removing pending.
    if [ -z "$pending_version" ]; then
        [ "$1" != "$previous" ]
    else
        [ "$pending_version" = "$1" ]
    fi
}

rollback() {
    [ -n "$previous" ] && [ "$previous" != "$current" ] &&
        [ -f "$runtime/$previous/run.sh" ] || return 1
    # Start the installed fallback even when the card cannot record the rollback.
    version=$previous
    skipped=$current
    if record_bad "$current" && write_pointer current "$previous" && sync; then
        # Keep the rollback pointer durable before clearing the trial marker.
        rm -f "$runtime/pending" || :
        printf '%s rolled back %s -> %s\n' "$(date +%s)" "$current" "$previous" >> "$runtime/rollback.log" || :
    fi
}

select_runtime() {
    current=$(read_pointer "$runtime/current") || current=
    previous=$(read_pointer "$runtime/previous") || previous=
    version=$current
    skipped=
    if [ -n "$current" ] && grep -Fxq -e "$current" "$runtime/bad" 2>/dev/null; then
        rollback || return 1
    elif pending_for "$current"; then
        attempts=$(head -n 1 "$runtime/pending")
        case $attempts in
            2)
                rollback || return 1
                ;;
            *)
                next=1
                [ "$attempts" != 1 ] || next=2
                # A crash or power loss in the trial must still spend this attempt.
                if write_pointer pending "$(printf '%s\n%s' "$next" "$current")" && sync; then
                    # A missing run.sh is also a failed start.
                    return 0
                fi
                version=$previous
                skipped=$current
                ;;
        esac
    fi
    if [ -z "$version" ] || [ ! -f "$runtime/$version/run.sh" ]; then
        [ -n "$previous" ] && [ -f "$runtime/$previous/run.sh" ] || return 1
        version=$previous
        # A future download can recreate the missing runtime before its trial is armed.
        write_pointer current "$previous" && sync || skipped=$current
    fi
    [ -n "$version" ] && [ -f "$runtime/$version/run.sh" ]
}

while :; do
    select_runtime || {
        printf 'OGM: no installed runtime selected\n' >&2
        exit 1
    }
    status=0
    if [ -n "$skipped" ]; then
        OGM_SKIPPED_RUNTIME="$skipped" sh "$runtime/$version/run.sh" "$@" || status=$?
    else
        sh "$runtime/$version/run.sh" "$@" || status=$?
    fi
    if [ "$status" -eq 75 ] ||
        { [ "$status" -ne 0 ] && [ "$version" = "$current" ] && pending_for "$version"; }; then
        continue
    fi
    exit "$status"
done
