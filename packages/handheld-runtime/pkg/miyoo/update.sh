#!/bin/sh
# The Player queues requests in tmpfs and polls their results on its normal tick.
set -u
umask 077
export LC_ALL=C

parent=${2-}
[ "${1-}" = daemon ] || exit 2
case $parent in ''|0|*[!0-9]*) exit 2 ;; esac
: "${OGM_ROOT:?}" "${OGM_RUN:?}" "${OGM_RUNTIME:?}"

strip_trailing_slashes() {
    while [ "$1" != / ] && [ "${1%/}" != "$1" ]; do
        set -- "${1%/}"
    done
    printf '%s\n' "$1"
}

# Match the normalized absolute paths written by the Player.
OGM_ROOT=$(strip_trailing_slashes "$OGM_ROOT")
OGM_RUN=$(strip_trailing_slashes "$OGM_RUN")
net="$OGM_RUN/net"
mkdir -p "$net" || exit 1
# BusyBox supports this ownership check on the private tmpfs directory.
# shellcheck disable=SC3067
[ ! -L "$net" ] && [ -O "$net" ] && chmod 700 "$net" || exit 1

answer="$net/.answer.$$"
heartbeat="$net/heartbeat"
active=
worker=
watcher=
cleanup() {
    if [ -n "$worker" ]; then
        kill "$worker" 2>/dev/null || :
        wait "$worker" 2>/dev/null || :
    fi
    if [ -n "$watcher" ]; then
        kill "$watcher" 2>/dev/null || :
        wait "$watcher" 2>/dev/null || :
    fi
    rm -f "$answer" "$heartbeat"
    if [ -n "$active" ]; then rm -f "$active.run" "$active.res.tmp"; fi
}
trap cleanup 0
trap 'exit 0' HUP INT TERM

# run.sh normally stops us. Also stop ongoing transfers if the Player dies on its own.
(
    while kill -0 "$parent" 2>/dev/null && kill -0 "$$" 2>/dev/null; do
        : > "$heartbeat" || break
        sleep 1
    done
    kill -TERM "$$" 2>/dev/null || :
) &
watcher=$!

run_curl() {
    set -f
    # Wrappers are used by the armhf harness. Let signals reach the actual process.
    # shellcheck disable=SC2086
    exec $curl_wrapper "$curl" -q "$@"
}

choose_curl() {
    curl_wrapper=${OGM_CURL_WRAPPER:-}
    bundled_curl="$OGM_RUNTIME/bin/curl"
    for curl in "${OGM_CURL:-}" "$bundled_curl"; do
        # Copying the runtime onto a card can strip the executable bit.
        if [ "$curl" = "$bundled_curl" ] && [ -f "$curl" ] && [ ! -x "$curl" ]; then
            chmod +x "$curl" || continue
        fi
        [ -n "$curl" ] && (run_curl --version) >/dev/null 2>&1 && return 0
    done
    curl_wrapper=
    curl=$(command -v curl) && (run_curl --version) >/dev/null 2>&1
}

run_tool() {
    set -f
    # shellcheck disable=SC2086
    exec ${OGM_EXEC_WRAPPER:-} "$OGM_RUNTIME/bin/ogmrt" --tool "$@"
}

wait_worker() {
    child_rc=0
    wait "$worker" || child_rc=$?
    worker=
}

request_curl() {
    (run_curl "$@") > "$answer" 2>/dev/null &
    worker=$!
    wait_worker
}

origin_of() {
    authority=${1#*://}
    authority=${authority%%[/?#]*}
    case $authority in ''|*@*|*\\*) return 1 ;; esac
    origin="${1%%://*}://$authority"
    case $origin in
        https://*) return 0 ;;
        http://127.0.0.1|http://127.0.0.1:*|'http://[::1]'|'http://[::1]:'*)
            [ "${OGM_ALLOW_HTTP:-}" = 1 ]
            return ;;
    esac
    return 1
}

fix_clock() {
    case $(date +%Y) in 19[0-9][0-9]|20[01][0-9]|202[0-5]) ;; *) return 1 ;; esac
    # This unauthenticated HEAD supplies only a clock hint. The next request verifies TLS.
    request_curl -skI --proto '=https' --noproxy '*' --max-time 10 -- "$origin/healthz"
    [ "$child_rc" -eq 0 ] || return 1
    clock_date=$(awk 'tolower($1) == "date:" {sub(/^[^:]*:[ \t]*/, ""); sub(/\r$/, ""); print; exit}' "$answer")
    [ -n "$clock_date" ] && (run_tool setclock "$clock_date") || return 1
    if command -v hwclock >/dev/null 2>&1; then hwclock -w >/dev/null 2>&1 || :; fi
    printf '%s\n' http-date > "$OGM_RUN/clock-source"
}

# Disable curlrc and URL globbing, and never follow redirects carrying a bearer or POST body.
transfer() {
    set -- --silent --show-error --fail --globoff --noproxy '*' --proto '=https,http' \
        --connect-timeout 15 --speed-limit 1024 --speed-time 30 --max-time "$maxtime" \
        --write-out '%{http_code}' --output "$part" \
        --cacert "${OGM_CA_FILE:-$OGM_RUNTIME/etc/cacert.pem}"
    if [ "$op" = post ]; then
        set -- "$@" --header 'Content-Type: application/json' --data-binary "@$body"
    elif [ "$auth" = 0 ]; then
        set -- "$@" --location --max-redirs 5 --proto-redir '=https'
    fi
    if [ "$auth" = 1 ]; then set -- "$@" --header "@$net/auth.hdr"; fi
    if [ "$resume" = 1 ]; then set -- "$@" --continue-at -; fi
    request_curl "$@" -- "$url"
    curl_rc=$child_rc
    IFS= read -r http < "$answer" || :
    case $http in [0-9][0-9][0-9]) ;; *) http=000 ;; esac
}

# Return the curl or HTTP error before retrying so cancellation leaves resumable bytes.
download() {
    origin_of "$url" || { code=tls; return; }
    url_origin=$origin
    case $auth in
        0) ;;
        1)
            [ -f "$net/auth.hdr" ] && [ -f "$net/auth.origin" ] &&
                [ "$(cat "$net/auth.origin")" = "$url_origin" ] ||
                { code=auth; return; }
            origin_of "$api_base" && [ "$origin" = "$url_origin" ] ||
                { code=auth; return; }
            ;;
        *) return ;;
    esac
    case $maxtime in ''|*[!0-9]*) return ;; esac
    case $resume in 0|1) ;; *) return ;; esac
    if [ "$op" = post ]; then
        within "$body" "$OGM_RUN" && [ -f "$body" ] && [ "$resume" = 0 ] || return
    fi
    choose_curl || { code=offline; return; }
    mkdir -p "${out%/*}" || return
    part="$out.part"
    server_retries=0 network_retries=0 reset=0 clock_tried=0
    if [ "$resume" = 0 ]; then rm -f "$part" || return; fi

    while kill -0 "$parent" 2>/dev/null; do
        transfer
        case $http:$curl_rc in
            200:0|206:0)
                bytes=$(wc -c < "$part") || return
                mv -f "$part" "$out" || return
                status='done'
                code=
                return ;;
            401:*|403:*) code=auth; return ;;
            404:*) code=notfound; return ;;
            409:*|410:*|422:*) code=server; return ;;
            416:*|200:33)
                if [ "$resume" = 1 ] && [ "$reset" = 0 ]; then
                    rm -f "$part" || return
                    reset=1
                    continue
                fi
                return ;;
            5[0-9][0-9]:*)
                code=server
                [ "$op" = get ] || return
                case $server_retries in
                    0) delay=2 ;;
                    1) delay=5 ;;
                    *) return ;;
                esac
                server_retries=$((server_retries + 1)) ;;
            *:35|*:51|*:58|*:59|*:60|*:77)
                code=tls
                if [ "$clock_tried" = 0 ] && { [ "$auth" = 1 ] || [ "$op" = post ]; } && fix_clock; then
                    clock_tried=1
                    continue
                fi
                return ;;
            *:5|*:6|*:7|*:18|*:28|*:52|*:55|*:56)
                code=offline
                if [ "$curl_rc" -eq 28 ]; then code='timeout'; fi
                [ "$network_retries" -lt 4 ] && [ "$op" = get ] || return
                network_retries=$((network_retries + 1))
                delay=3 ;;
            *) code=io; return ;;
        esac
        sleep "$delay" &
        worker=$!
        wait_worker
    done
}

within() {
    case $1 in
        */../*|*/..|*/./*|*/.|*/|*//*|*\\*) return 1 ;;
        "$2/"?*) return 0 ;;
        *) return 1 ;;
    esac
}

unpack() {
    within "$in" "$OGM_ROOT/cache" && [ -f "$in" ] || return
    if ! within "$out" "$OGM_ROOT/cache" && ! within "$out" "$OGM_ROOT/runtime"; then return; fi
    [ ! -e "$out" ] && [ ! -L "$out" ] || return
    mkdir -p "${out%/*}" || return
    rm -rf "$out.tmp" || return
    (run_tool unpak "$in" "$out.tmp") >/dev/null 2>&1 &
    worker=$!
    wait_worker
    case $child_rc in
        0)
            mv "$out.tmp" "$out" || return
            status='done'
            code= ;;
        2|3) code=checksum ;;
        4) code=space ;;
    esac
    if [ "$status" = error ]; then rm -rf "$out.tmp"; fi
}

handle_request() {
    op='' url='' out='' body='' in='' api_base='' auth=0 resume=0 maxtime=0
    status=error http=000 curl_rc=0 code=io bytes=0 part=''
    while IFS='=' read -r key value; do
        case $key in
            op) op=$value ;;
            url) url=$value ;;
            out) out=$value ;;
            in) in=$value ;;
            auth) auth=$value ;;
            apiBase) api_base=$value ;;
            resume) resume=$value ;;
            body) body=$value ;;
            maxtime) maxtime=$value ;;
        esac
    done < "$1"

    case $op in
        get|post)
            if within "$out" "$OGM_ROOT/cache" || within "$out" "$net"; then download; fi
            if [ -n "$part" ] && [ "$resume" = 0 ]; then rm -f "$part"; fi ;;
        unpak) unpack ;;
    esac
    printf 'status=%s\nhttp=%s\ncurl=%s\ncode=%s\nbytes=%s\n' \
        "$status" "$http" "$curl_rc" "$code" "$bytes" > "$active.res.tmp" &&
        mv -f "$active.res.tmp" "$active.res"
}

while kill -0 "$parent" 2>/dev/null; do
    oldest=
    for request in "$net"/*.req; do
        [ -f "$request" ] && [ ! -L "$request" ] || continue
        if [ -z "$oldest" ] || [ "$oldest" -nt "$request" ]; then oldest=$request; fi
    done
    if [ -z "$oldest" ]; then
        if command -v usleep >/dev/null 2>&1; then usleep 500000; else sleep 1; fi
        continue
    fi
    active=${oldest%.req}
    : > "$active.run" || exit 1
    handle_request "$oldest" || exit 1
    rm -f "$oldest" "$active.run"
    active=
done
