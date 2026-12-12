#!/usr/bin/env bash
# The caller holds the installer lock and has shut Steam down.
set -euo pipefail
export LC_ALL=C
umask 077

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

to_hex() {
  od -An -v -tx1 | tr -d '[:space:]'
}

write_uint32() {
  local value=$1 bytes
  printf -v bytes '\\x%02x\\x%02x\\x%02x\\x%02x' \
    "$((value & 255))" "$((value >> 8 & 255))" "$((value >> 16 & 255))" "$((value >> 24 & 255))"
  printf '%b' "$bytes"
}

steam_app_id() {
  # Steam shortcut ID: IEEE CRC32 of the stored executable and name, with the high bit set.
  local text=$1 crc=0xffffffff offset bit byte
  for ((offset = 0; offset < ${#text}; offset++)); do
    printf -v byte '%d' "'${text:offset:1}"
    crc=$((crc ^ byte))
    for ((bit = 0; bit < 8; bit++)); do
      crc=$(((crc >> 1) ^ (0xedb88320 & -(crc & 1))))
    done
  done
  printf '%u' "$(((crc ^ 0xffffffff) | 0x80000000))"
}

read_string() {
  local width=$1 bytes
  value=''
  while ((cursor + width <= length)); do
    bytes=${data[cursor]}
    if ((width == 2)); then
      bytes+=${data[cursor+1]}
    fi
    cursor=$((cursor + width))
    [[ $bytes != "$2" ]] || return 0
    value+=$bytes
  done
  fail 'Unterminated string in shortcuts.vdf.'
}

check_record() {
  [[ $record_id == "$id_hex" ]] || return 0
  # Steam can retain the AppID when it rewrites the name or target quoting.
  [[ ( $record_exe == "$exe_hex" || $record_exe == "$unquoted_exe_hex" ) && $managed_start == -1 && -d $original ]] ||
    fail 'Steam already uses the Open Game Maker shortcut ID.'
  managed_start=$record_start
  managed_end=$cursor
  launch_start=$record_launch_start
  launch_end=$record_launch_end
  launch_hex=$record_launch
}

read_vdf() {
  # Bash variables cannot contain NUL, so index the hex byte tokens.
  # These offsets let the writer copy unmodified records directly from the file.
  local header='00 73 68 6f 72 74 63 75 74 73 00'
  local raw="$header 08 08" IFS=' '
  local -a data
  if [[ -f $file ]]; then
    raw=$(od -An -v -tx1 <"$file")
  fi
  read -r -a data <<<"${raw//$'\n'/ }"
  [[ ${data[*]:0:11} == "$header" ]] || fail 'Invalid shortcuts.vdf header.'

  local length=${#data[@]} cursor=11 depth=1 type key value field_start
  local record_start=0 record_id='' record_exe='' record_launch=''
  local record_launch_start=-1 record_launch_end=-1
  while ((cursor < length)); do
    field_start=$cursor
    type=${data[cursor]}
    cursor=$((cursor + 1))
    if [[ $type == 08 ]]; then
      if ((depth == 1)); then
        ((cursor + 1 == length)) && [[ ${data[cursor]} == 08 ]] || fail 'Invalid shortcuts.vdf footer.'
        insert_at=$field_start
        return
      fi
      if ((depth == 2)); then
        if [[ $record_launch_start == -1 ]]; then
          record_launch_start=$field_start
          record_launch_end=$field_start
        fi
        check_record
      fi
      depth=$((depth - 1))
      continue
    fi

    read_string 1 00
    key=$value
    if ((depth == 1)); then
      [[ $type == 00 && $key =~ ^(3[0-9])+$ && ! ${slots[$key]+used} ]] ||
        fail 'Invalid shortcut index in shortcuts.vdf.'
      slots[$key]=1
      record_start=$field_start record_id='' record_exe='' record_launch=''
      record_launch_start=-1 record_launch_end=-1
      shortcut_count=$((shortcut_count + 1))
    fi

    case $type in
      00) depth=$((depth + 1)) ;;
      01) read_string 1 00 ;;
      02)
        ((cursor + 4 <= length)) || fail 'Truncated shortcuts.vdf integer.'
        value=${data[cursor]}${data[cursor+1]}${data[cursor+2]}${data[cursor+3]}
        cursor=$((cursor + 4))
        ;;
      03|04|06) cursor=$((cursor + 4)) ;;
      05) read_string 2 0000 ;;
      07|0a) cursor=$((cursor + 8)) ;;
      *) fail 'Unsupported field in shortcuts.vdf.' ;;
    esac
    if ((depth == 2)); then
      # Steam has used both uppercase and lowercase names for these fields.
      case "$type:$key" in
        02:6170706964|02:4170704944|02:4170706964) record_id=$value ;;
        01:657865|01:457865) record_exe=$value ;;
        01:4c61756e63684f7074696f6e73|01:6c61756e63686f7074696f6e73)
          record_launch=$value
          record_launch_start=$field_start
          record_launch_end=$cursor
          ;;
      esac
    fi
  done
  fail 'Truncated shortcuts.vdf.'
}

write_string_field() {
  printf '\001%s\000%s\000' "$1" "$2"
}

write_int_field() {
  printf '\002%s\000' "$1"
  write_uint32 "$2"
}

write_record() {
  local slot=0 slot_hex
  slot_hex=$(printf '%s' "$slot" | to_hex)
  while [[ ${slots[$slot_hex]+used} ]]; do
    slot=$((slot + 1))
    slot_hex=$(printf '%s' "$slot" | to_hex)
  done
  printf '\000%s\000' "$slot"
  write_int_field appid "$id"
  write_string_field appname "$name"
  write_string_field exe "$exe"
  write_string_field StartDir '"/usr/bin"'
  write_string_field icon "$grid/$id-icon.png"
  write_string_field ShortcutPath ''
  write_string_field LaunchOptions "$launch"
  write_int_field IsHidden 0
  write_int_field AllowDesktopConfig 1
  write_int_field AllowOverlay 1
  write_int_field OpenVR 0
  write_int_field Devkit 0
  write_string_field DevkitGameID ''
  write_int_field LastPlayTime 0
  printf '\000tags\000\010\010'
}

save_original() {
  local index filename
  mkdir -p -- "$backup"
  pending_backup=$(mktemp -d "$backup/.original.XXXXXX")
  if [[ -f $file ]]; then
    cp -- "$file" "$pending_backup/shortcuts.vdf"
  fi
  for index in "${!art_sources[@]}"; do
    filename=${art_files[index]}
    if [[ -f $grid/$filename ]]; then
      cp -- "$grid/$filename" "$pending_backup/$filename"
    fi
    sha256sum < "$art/${art_sources[index]}" > "$pending_backup/$filename.sha256"
  done
  mv -T -- "$pending_backup" "$original"
  pending_backup=''
}

stage_file() {
  local source=$1 destination=$2 source_hash destination_hash
  if [[ -f $destination ]]; then
    source_hash=$(sha256sum <"$source") || return
    destination_hash=$(sha256sum <"$destination") || return
    [[ $source_hash != "$destination_hash" ]] || return 0
  fi
  pending_file=$(mktemp "${destination%/*}/.ogm.XXXXXX") || return
  cp -- "$source" "$pending_file"
}

matches_installed_art() {
  local path=$1 fingerprint=$original/$2.sha256 checksum expected
  [[ -f $path && -f $fingerprint ]] || return 1
  if ! checksum=$(sha256sum < "$path") || ! expected=$(< "$fingerprint"); then
    fail "Could not verify Steam artwork at $path. The backup is at $original."
  fi
  [[ $checksum == "$expected" ]]
}

matches_original_art() {
  local filename=$1
  if [[ -f $original/$filename ]]; then
    cmp -s -- "$original/$filename" "$grid/$filename"
  else
    [[ ! -e $grid/$filename ]]
  fi
}

restore_art() {
  local filename=$1
  if [[ ! -f $original/$filename ]]; then
    rm -f -- "$grid/$filename"
    return
  fi
  if ! stage_file "$original/$filename" "$grid/$filename" ||
    ! { [[ ! $pending_file ]] || mv -T -- "$pending_file" "$grid/$filename"; }; then
    if [[ $pending_file ]]; then rm -f -- "$pending_file"; fi
    pending_file=''
    return 1
  fi
  pending_file=''
}

stage_vdf() {
  local start=$1 stop=$2
  local writer=${3:-}
  pending_vdf=$(mktemp "$config/.ogm-shortcuts.XXXXXX")
  {
    if [[ -f $file ]]; then
      dd if="$file" iflag=count_bytes count="$start" status=none
    else
      printf '\000shortcuts\000'
    fi
    if [[ $writer ]]; then
      "$writer"
    fi
    if [[ -f $file ]]; then
      dd if="$file" iflag=skip_bytes skip="$stop" status=none
    else
      printf '\010\010'
    fi
  } >"$pending_vdf"
}

publish_vdf() {
  mv -T -- "$pending_vdf" "$file"
  pending_vdf=''
}

install_shortcut() {
  local expected_launch source index filename
  expected_launch=$(printf '%s' "$launch" | to_hex)
  if ((managed_start == -1)); then
    # Add the artwork with the shortcut. A retry may finish an earlier install,
    # provided the bundle and the live slot still match the saved snapshots.
    mkdir -p -- "$grid"
    for index in "${!art_sources[@]}"; do
      source=$art/${art_sources[index]}
      filename=${art_files[index]}
      [[ -s $source && -f $source ]] || fail "Missing Deck artwork: ${art_sources[index]}."
      if [[ -d $original ]] && { ! matches_installed_art "$source" "$filename" || ! matches_original_art "$filename"; }; then
        continue
      fi
      stage_file "$source" "$grid/$filename"
      if [[ $pending_file ]]; then
        pending_art[$filename]=$pending_file
        pending_file=''
      fi
    done
    stage_vdf "$insert_at" "$insert_at" write_record
  elif [[ $launch_hex != "$expected_launch" ]]; then
    stage_vdf "$launch_start" "$launch_end" write_launch
  fi
  if [[ ! -d $original ]]; then
    save_original
  fi
  for filename in "${!pending_art[@]}"; do
    mv -T -- "${pending_art[$filename]}" "$grid/$filename"
    published_art+=("$filename")
  done
  pending_art=()
  if [[ $pending_vdf ]]; then
    publish_vdf
  fi
  published_art=()
}

write_launch() {
  write_string_field LaunchOptions "$launch"
}

uninstall_shortcut() {
  local filename keep_backup=0
  if ((managed_start != -1)); then
    if [[ ! -f $original/shortcuts.vdf && $shortcut_count == 1 ]]; then
      rm -- "$file"
    else
      stage_vdf "$managed_start" "$managed_end"
      publish_vdf
    fi
  fi
  for filename in "${art_files[@]}"; do
    if matches_installed_art "$grid/$filename" "$filename"; then
      restore_art "$filename"
    elif [[ ! -f $original/$filename.sha256 && -f $original/$filename ]] && ! matches_original_art "$filename"; then
      keep_backup=1
    fi
  done
  if ((keep_backup)); then
    fail "Could not identify artwork from an older installer. To restore the saved artwork manually, see $original."
  fi
  rm -r -- "$original"
}

check_regular() {
  [[ ! -L $1 && ( ! -e $1 || -f $1 ) ]] || fail "Expected a regular file: $1."
}

operation=${1:-}
case $operation in
  install)
    [[ $# == 5 ]] || fail 'Usage: shortcuts.sh install CONFIG HTTPS_ORIGIN ART BACKUP'
    config=$2 origin=$3 art=$4 backup=$5
    origin_pattern='^https://([a-zA-Z0-9.-]+|\[[0-9a-fA-F:.]+\])(:[0-9]+)?/?$'
    [[ $origin =~ $origin_pattern ]] || fail 'Expected an HTTPS origin for the Deck shortcut.'
    launch="run com.google.Chrome --kiosk --start-fullscreen --no-first-run ${origin%/}"
    ;;
  uninstall)
    [[ $# == 3 ]] || fail 'Usage: shortcuts.sh uninstall CONFIG BACKUP'
    config=$2 backup=$3
    ;;
  *) fail 'Expected install or uninstall.' ;;
esac

file=$config/shortcuts.vdf
grid=$config/grid
original=$backup/original
[[ ! -L $backup && ! -L $original ]] || fail 'Expected a regular backup directory.'
if [[ $operation == uninstall && ! -d $original ]]; then
  exit 0
fi
if [[ ! -e $file && -f $original/shortcuts.vdf ]]; then
  fail "Steam's shortcuts.vdf is missing. The original backup is at $original/shortcuts.vdf."
fi
check_regular "$file"
[[ ! -L $grid && ( ! -e $grid || -d $grid ) ]] || fail 'Expected a regular Steam artwork directory.'

name='Open Game Maker'
exe_path=/usr/bin/flatpak
exe="\"$exe_path\""
id=$(steam_app_id "$exe$name")
id_hex=$(write_uint32 "$id" | to_hex)
exe_hex=$(printf '%s' "$exe" | to_hex)
unquoted_exe_hex=$(printf '%s' "$exe_path" | to_hex)
art_sources=(portrait.png wide.png hero.png logo.png icon.png)
art_files=("${id}p.png" "$id.png" "${id}_hero.png" "${id}_logo.png" "$id-icon.png")
for filename in "${art_files[@]}"; do
  check_regular "$grid/$filename"
done
declare -A slots=()
shortcut_count=0 managed_start=-1 managed_end=-1 launch_start=-1 launch_end=-1 launch_hex='' insert_at=-1
read_vdf

pending_file='' pending_vdf='' pending_backup=''
declare -A pending_art=()
published_art=()
cleanup() {
  local path filename
  # Continue to restore live artwork if removing a staged file fails.
  if [[ $pending_file ]]; then rm -f -- "$pending_file" || :; fi
  pending_file=''
  if [[ $pending_vdf ]]; then rm -f -- "$pending_vdf" || :; fi
  if [[ $pending_backup ]]; then rm -rf -- "$pending_backup" || :; fi
  for path in "${pending_art[@]}"; do rm -f -- "$path" || :; done
  for filename in "${published_art[@]}"; do
    restore_art "$filename" || printf 'Could not restore %s. The backup is at %s.\n' "$grid/$filename" "$original" >&2
  done
}
trap cleanup EXIT
case $operation in
  install) install_shortcut ;;
  uninstall) uninstall_shortcut ;;
esac
