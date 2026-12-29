#!/usr/bin/env bash
# ogm-disk-watch: a low drive, a missing drive and a fast-growing folder are each said once a day; the library may grow.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
source "$here/lib.sh"
tool=$here/../bin/ogm-disk-watch
tmp=$(mktemp -d); trap 'rm -rf -- "$tmp"' EXIT
export HOME=$tmp/home OGM_DISK_STATE=$tmp/state OGM_DISK_SKIP=$tmp/home/library OGM_DISK_FLOOR_GB=0
mkdir -p "$HOME/.cache/lane" "$HOME/library" "$tmp/bin"
printf '#!/usr/bin/env bash\n[ -e "%s/deaf" ] && exit 1\necho "$1" >> "%s/said"\n' "$tmp" "$tmp" > "$tmp/bin/say"; chmod +x "$tmp/bin/say"
export OGM_DISK_SAY=$tmp/bin/say
yesterday() { # keep the newest measurement only, dated a day back
  local newest; newest=$(ls "$OGM_DISK_STATE"/sizes-*.tsv | tail -1); mv "$newest" "$tmp/newest"
  rm -f "$OGM_DISK_STATE"/sizes-*.tsv; mv "$tmp/newest" "$OGM_DISK_STATE/sizes-$(($(date +%s) - 86400)).tsv"
}

"$tool"; [[ ! -e $tmp/said ]] || fail 'spoke with nothing to say'
yesterday
head -c 30000000 /dev/zero > "$HOME/.cache/lane/f"; head -c 90000000 /dev/zero > "$HOME/library/pack"
OGM_DISK_GROWTH_GB=0.05 "$tool"; [[ ! -e $tmp/said ]] || fail 'the library may grow'
yesterday; sed -i "s/^[0-9]*/1/" "$OGM_DISK_STATE"/sizes-*.tsv
touch "$tmp/deaf"; if OGM_DISK_GROWTH_GB=0.02 "$tool" 2>/dev/null; then fail 'an undelivered line must fail'; fi; rm "$tmp/deaf"
yesterday; sed -i "s/^[0-9]*/1/" "$OGM_DISK_STATE"/sizes-*.tsv
OGM_DISK_GROWTH_GB=0.02 "$tool"
assert_grep '~/.cache/lane +' "$tmp/said"
export OGM_DISK_FLOOR_GB=99999999 OGM_DISK_DRIVES=/:$tmp/home
"$tool"; "$tool"
[[ $(grep -c 'free on /,' "$tmp/said") == 1 ]] || fail 'a low drive is said once a day'
assert_grep "$tmp/home is not mounted" "$tmp/said"
echo 'disk-watch: ok'
