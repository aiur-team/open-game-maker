#!/bin/sh
set -eu

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
    printf 'Usage: %s <armhf-ogmrt> [runtime-lib-dir]\n' "$0" >&2
    exit 2
fi

reader=${READELF:-readelf}
header=$(LC_ALL=C "$reader" -h -- "$1")
fail() {
    printf 'check-needed: %s: %s\n' "$1" "$2" >&2
    exit 1
}
if ! printf '%s\n' "$header" | grep -Eq 'Class: +ELF32' ||
   ! printf '%s\n' "$header" | grep -Eq 'Data: +.*little endian' ||
   ! printf '%s\n' "$header" | grep -Eq 'Machine: +ARM$' ||
   ! printf '%s\n' "$header" | grep -Eq 'Flags: +.*hard-float ABI'; then
    fail "$1" "expected a little-endian ARM hard-float ELF"
fi

if ! printf '%s\n' "$header" | grep -Eq 'Type: +(EXEC|DYN) ' ||
   printf '%s\n' "$header" | grep -Eq 'Entry point address: +0x0$'; then
    fail "$1" "expected an executable ELF"
fi
program_headers=$(LC_ALL=C "$reader" -lW -- "$1")
file_size=$(wc -c < "$1")
load_error=$(printf '%s\n' "$program_headers" | awk -v file_size="$file_size" '
    function hex(value, number, i) {
        if (value !~ /^0x[0-9a-fA-F]+$/)
            return -1
        value = tolower(substr(value, 3))
        for (i = 1; i <= length(value); i++)
            number = 16 * number + index("0123456789abcdef", substr(value, i, 1)) - 1
        return number
    }
    $1 == "Entry" && $2 == "point" {
        entry = hex($3)
        # The low bit selects ARM Thumb mode, outside the address itself.
        if (entry >= 0)
            entry -= entry % 2
        have_entry = entry >= 0
    }
    $1 == "LOAD" {
        offset = hex($2)
        address = hex($3)
        size = hex($5)
        memory_size = hex($6)
        if (offset < 0 || address < 0 || size < 0 || memory_size < size)
            invalid = 1
        else if (size > 0 && offset + size > file_size)
            truncated = 1
        else if (have_entry && index($(NF - 1), "E") && entry >= address && entry - address < size)
            found = 1
    }
    END {
        if (invalid)
            print "invalid LOAD segment"
        else if (truncated)
            print "LOAD segment extends past end of file"
        else if (!found)
            print "no executable LOAD segment backs the entry point"
    }')
[ -z "$load_error" ] || fail "$1" "$load_error"
interp=$(printf '%s\n' "$program_headers" |
    sed -n 's/.*\[Requesting program interpreter: \([^]]*\)\].*/\1/p')
dynamic=$(LC_ALL=C "$reader" -d -- "$1")
needed=$(printf '%s\n' "$dynamic" | sed -n 's/.*(NEEDED).*\[\([^]]*\)\].*/\1/p')
case $interp in
    /lib/ld-linux-armhf.so.3) ;;
    '')
        [ -z "$needed" ] || fail "$1" "dynamic executable has no ARM loader"
        if printf '%s\n' "$header" | grep -Eq 'Type: +DYN ' &&
           ! printf '%s\n' "$dynamic" | grep -Eq '\(FLAGS_1\).*PIE'; then
            fail "$1" "expected a static executable or static PIE"
        fi ;;
    *) fail "$1" "unsupported ELF interpreter $interp" ;;
esac

versions=$(LC_ALL=C "$reader" -V -- "$1")
# readelf can see DT_VERNEED even when section headers needed by -V were stripped.
if printf '%s\n' "$dynamic" | grep -Fq '(VERNEED)' &&
   ! printf '%s\n' "$versions" | grep -Eq '^Version needs section '; then
    fail "$1" "cannot verify dynamic symbol version requirements"
fi
unsupported=$(printf '%s\n' "$versions" | awk '
    /Name: GLIBC_/ {
        for (i = 1; i < NF; i++)
            if ($i == "Name:" && $(i + 1) ~ /^GLIBC_/) {
                name = $(i + 1)
                version = substr(name, 7)
                split(version, parts, ".")
                if (version !~ /^[0-9]+\.[0-9]+(\.[0-9]+)?$/ || parts[1] > 2 ||
                    (parts[1] == 2 && (parts[2] > 28 || (parts[2] == 28 && parts[3]+0 > 0))))
                    print name
            }
    }')
[ -z "$unsupported" ] || fail "$1" "requires unsupported glibc symbol versions: $unsupported"

[ -n "$needed" ] || exit 0
while IFS= read -r lib; do
    case $lib in
        libc.so.6|libm.so.6|libpthread.so.0|libdl.so.2|librt.so.1|ld-linux-armhf.so.3) ;;
        ''|.*|*[!a-zA-Z0-9._+-]*)
            printf 'check-needed: invalid dependency name %s\n' "$lib" >&2
            exit 1 ;;
        *)
            if [ "$#" -ne 2 ] || [ ! -f "$2/$lib" ]; then
                printf 'check-needed: %s is neither in the firmware base set nor bundled\n' "$lib" >&2
                exit 1
            fi ;;
    esac
    printf 'NEEDED %s\n' "$lib"
done <<EOF
$needed
EOF
