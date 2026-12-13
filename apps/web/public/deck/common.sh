#!/usr/bin/env bash

deck_data=${XDG_DATA_HOME:-"$HOME/.local/share"}
deck_state=$deck_data/ogm/deck
chrome_app=com.google.Chrome
chrome_override=${FLATPAK_USER_DIR:-"$deck_data/flatpak"}/overrides/$chrome_app
override_backup=$deck_state/flatpak
restart_steam=0
chrome_udev_granted=0

die() {
  printf 'Open Game Maker: %s\n' "$*" >&2
  exit 1
}

require_desktop() {
  if (( EUID == 0 )); then
    die 'Open this file from your regular Steam Deck Desktop Mode account.'
  fi
  case "${XDG_CURRENT_DESKTOP:-}:${XDG_SESSION_DESKTOP:-}" in
    *gamescope*|*Gamescope*) die 'Switch to Desktop Mode and run this file again.' ;;
  esac
  local tool
  for tool in steam flatpak pgrep flock; do
    command -v "$tool" > /dev/null || die "Steam Deck Desktop Mode needs $tool to run this installer."
  done
}

lock_state() {
  umask 077
  mkdir -p -- "$deck_state"
  chmod 700 -- "$deck_state"
  exec 9> "$deck_state/lock"
  flock -n 9 || die 'An Open Game Maker install or uninstall is already running.'
}

find_steam_account() {
  local root=${HOME}/.steam/root steam_id
  [[ -d $root ]] || root=$deck_data/Steam
  steam_id=$(awk -F '"' '
    $2 ~ /^[0-9]+$/ && length($2) == 17 && $3 ~ /^[[:space:]]*$/ { account = $2 }
    $2 == "MostRecent" && $4 == "1" && account != "" { selected = account; count++ }
    END { if (count == 1) print selected; else exit 1 }
  ' "$root/config/loginusers.vdf" 2>/dev/null) || die 'Open and sign in to Steam in Desktop Mode, then try again.'
  steam_account=$((10#$steam_id - 76561197960265728))
  if (( steam_account < 1 || steam_account > 4294967295 )); then
    die 'Open and sign in to Steam in Desktop Mode, then try again.'
  fi
  steam_config=$(realpath -e -- "$root/userdata/$steam_account/config") && [[ -d $steam_config ]] \
    || die 'Your Steam account configuration is missing. Open Steam in Desktop Mode and try again.'
}

steam_running() {
  pgrep -u "$UID" -x steam > /dev/null
}

stop_steam() {
  steam_running || return 0
  if ! timeout 15 steam -shutdown && steam_running; then
    die 'Could not close Steam. Close it from the Steam menu and try again.'
  fi
  local _attempt
  for _attempt in {1..60}; do
    if ! steam_running; then
      restart_steam=1
      return 0
    fi
    sleep 0.25
  done
  die 'Could not close Steam. Close it from the Steam menu and try again.'
}

restart_on_exit() {
  if (( restart_steam )) && ! steam_running; then
    nohup steam -silent < /dev/null > /dev/null 2>&1 9>&- &
  fi
}

atomic_copy() {
  local source=$1 dest=$2 temp
  temp=$(mktemp -- "${dest%/*}/.ogm.XXXXXXXX")
  if ! cat -- "$source" > "$temp" || ! mv -fT -- "$temp" "$dest"; then
    rm -f -- "$temp"
    return 1
  fi
}

# GLib ignores leading value whitespace and uses the last assignment to a key.
# Preserve shadowed entries and only change the directory OGM granted.
udev_override() {
  local mode=$1 source=$2 prior=${3:-}
  awk -v mode="$mode" -v prior="$prior" '
    function normalize_token(path, negated, suffix) {
      if (sub(/^!/, "", path)) negated = "!"
      if (match(path, /:(ro|rw|create)$/)) {
        suffix = substr(path, RSTART)
        path = substr(path, 1, RSTART - 1)
      }
      # Flatpak collapses repeated slashes and dot components.
      gsub(/\/+/, "/", path)
      while (gsub(/\/\.\//, "/", path)) {}
      while (sub(/\/(\.)?$/, "", path)) {}
      return negated path suffix
    }
    mode == "restore" { lines[NR] = $0 }
    /^[[:space:]]*\[/ { in_context = ($0 ~ /^[[:space:]]*\[Context\][[:space:]]*$/) }
    in_context && /^[[:space:]]*filesystems[[:space:]]*=/ {
      shadowed = entry_line != 0
      entry_line = NR
      entry = $0
    }
    END {
      if (entry_line) {
        # AWK splits at LF, so remove and remember the CR in a CRLF line.
        cr = sub(/\r$/, "", entry) ? "\r" : ""
        separator = index(entry, "=")
        entries = substr(entry, separator + 1)
        match(entries, /^[[:space:]]*/)
        prefix = substr(entry, 1, separator + RLENGTH)
        entries = substr(entries, RLENGTH + 1)
      }
      token = result = ""
      for (i = 1; i <= length(entries) + 1; i++) {
        ch = substr(entries, i, 1)
        if (ch == "\\" && i < length(entries)) {
          token = token ch substr(entries, ++i, 1)
        } else if (ch == ";" || ch == "") {
          canonical = normalize_token(token)
          if (canonical ~ /^!?\/run\/udev(:(ro|rw|create))?$/) {
            saved = token
            granted = canonical == "/run/udev:ro"
          }
          if (mode == "restore" && canonical == "/run/udev:ro") token = prior
          if (token != "") result = result token ch
          token = ""
        } else {
          token = token ch
        }
      }
      if (mode == "read") {
        if (saved != "") print saved
      } else if (mode == "granted") {
        if (granted) print "yes"
      } else {
        if (result != "" || shadowed) lines[entry_line] = prefix result cr
        else delete lines[entry_line]
        for (i = 1; i <= NR; i++) if (i in lines) print lines[i]
      }
    }
  ' "$source"
}

grant_chrome_udev() {
  local snapshot=$override_backup fingerprint granted
  [[ ! -L $chrome_override && ( ! -e $chrome_override || -f $chrome_override ) ]] \
    || die 'The Chrome Flatpak override is not a regular file.'
  if [[ -f $override_backup/path ]]; then
    [[ $(< "$override_backup/path") == "$chrome_override" ]] \
      || die 'The Flatpak user directory changed. Uninstall Open Game Maker and try again.'
  fi
  if [[ -f $chrome_override ]]; then
    granted=$(udev_override granted "$chrome_override") || die 'Could not read the Chrome Flatpak override.'
    [[ $granted != yes ]] || return 0
  fi
  if [[ ! -f $override_backup/path ]]; then
    snapshot=$(mktemp -d -- "$deck_state/.flatpak.XXXXXXXX")
  fi
  # An explicit repeat install can repair a grant the user reset. Save the
  # current preferences as the baseline for rolling back this new grant.
  if [[ -f $chrome_override ]]; then
    atomic_copy "$chrome_override" "$snapshot/original"
  else
    rm -f -- "$snapshot/original"
  fi
  rm -f -- "$snapshot/installed"
  if [[ $snapshot != "$override_backup" ]]; then
    printf '%s\n' "$chrome_override" > "$snapshot/path"
    mv -T -- "$snapshot" "$override_backup"
  fi

  flatpak --user override --filesystem=/run/udev:ro "$chrome_app"
  chrome_udev_granted=1
  if ! fingerprint=$(sha256sum < "$chrome_override"); then
    rollback_chrome_udev --snapshot
    die 'Could not fingerprint the Chrome Flatpak override. The prior permission was restored.'
  fi
  if ! printf '%s\n' "$fingerprint" | atomic_copy /dev/stdin "$override_backup/installed"; then
    rollback_chrome_udev "$fingerprint"
    die 'Could not record the Chrome Flatpak override. The prior permission was restored.'
  fi
}

restore_chrome_udev() {
  [[ -f $override_backup/path ]] || return 0
  local target fingerprint='' expected=${1:-} prior='' temp granted
  target=$(< "$override_backup/path")
  [[ ! -L $target && ( ! -e $target || -f $target ) ]] \
    || die 'The Chrome Flatpak override changed. The Open Game Maker backup has been kept.'
  if [[ -f $target ]]; then
    if [[ ! $expected && -f $override_backup/installed ]]; then
      expected=$(< "$override_backup/installed")
    fi
    if [[ $expected && $expected != --snapshot ]]; then
      fingerprint=$(sha256sum < "$target")
    fi
    if [[ $expected == --snapshot || ( $fingerprint && $fingerprint == "$expected" ) ]]; then
      if [[ -f $override_backup/original ]]; then
        atomic_copy "$override_backup/original" "$target"
      else
        rm -- "$target"
      fi
    else
      granted=$(udev_override granted "$target") \
        || die 'Could not read the Chrome Flatpak override. The Open Game Maker backup has been kept.'
      if [[ $granted == yes ]]; then
        if [[ -f $override_backup/original ]]; then
          prior=$(udev_override read "$override_backup/original")
        fi
        temp=$(mktemp -- "${target%/*}/.ogm.XXXXXXXX")
        if ! udev_override restore "$target" "$prior" > "$temp" || ! mv -fT -- "$temp" "$target"; then
          rm -f -- "$temp"
          return 1
        fi
      fi
    fi
  fi
  rm -f -- "$override_backup/installed" "$override_backup/original" "$override_backup/path"
  rmdir -- "$override_backup"
}

rollback_chrome_udev() {
  if (( chrome_udev_granted )); then
    restore_chrome_udev "$@"
  fi
}
