#!/usr/bin/env bats

setup() {
  bats_require_minimum_version 1.5.0
  export HOME="$BATS_TEST_TMPDIR/deck home"
  export XDG_DATA_HOME="$HOME/.local/share"
  export XDG_CURRENT_DESKTOP=KDE
  export PATH="$BATS_TEST_TMPDIR/bin:$PATH"
  unset FLATPAK_USER_DIR
  export STEAM_RUNNING="$BATS_TEST_TMPDIR/steam-running"
  export CHROME_INSTALLED="$BATS_TEST_TMPDIR/chrome-installed"
  export TOOL_CALLS="$BATS_TEST_TMPDIR/tool-calls"
  export OVERRIDE="$XDG_DATA_HOME/flatpak/overrides/com.google.Chrome"
  deck="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)/public/deck"
  state="$XDG_DATA_HOME/ogm/deck"
  config="$HOME/.steam/root/userdata/42/config"
  mkdir -p "$config" "$HOME/.steam/root/config" "$BATS_TEST_TMPDIR/bin"
  set_most_recent_account 42
  # A synthetic shortcuts.vdf containing one shortcut and no OGM entry.
  printf '\0shortcuts\0\x00'"0"'\x00\x01appname\x00Other Game\x00\x01exe\x00/usr/bin/other\x00\x08\x08\x08' > "$config/shortcuts.vdf"
  cp "$config/shortcuts.vdf" "$BATS_TEST_TMPDIR/original.vdf"
  : > "$TOOL_CALLS"
  : > "$STEAM_RUNNING"

  cat > "$BATS_TEST_TMPDIR/bin/steam" <<'EOF'
#!/usr/bin/env bash
printf 'steam %s\n' "$*" >> "$TOOL_CALLS"
case "$1" in
  -shutdown) [[ ${STEAM_SHUTDOWN_FAIL:-0} != 1 ]] && rm -f -- "$STEAM_RUNNING" ;;
  -silent) touch "$STEAM_RUNNING" ;;
  *) exit 1 ;;
esac
EOF
  cat > "$BATS_TEST_TMPDIR/bin/pgrep" <<'EOF'
#!/usr/bin/env bash
[[ -f "$STEAM_RUNNING" ]]
EOF
  cat > "$BATS_TEST_TMPDIR/bin/flatpak" <<'EOF'
#!/usr/bin/env bash
printf 'flatpak %s\n' "$*" >> "$TOOL_CALLS"
case "$*" in
  'info com.google.Chrome') [[ -f "$CHROME_INSTALLED" ]] ;;
  '--user remote-add --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo') ;;
  '--user install --noninteractive -y flathub com.google.Chrome') touch "$CHROME_INSTALLED" ;;
  '--user override --filesystem=/run/udev:ro com.google.Chrome')
    mkdir -p -- "${OVERRIDE%/*}"
    if [[ ! -f "$OVERRIDE" ]]; then
      printf '[Context]\nfilesystems=/run/udev:ro;\n' > "$OVERRIDE"
    else
      sed -i -E '/^filesystems[[:space:]]*=/ { s/^filesystems[[:space:]]*=[[:space:]]*/filesystems=/; s@(!?/run/udev(:[a-z]+)?;)?$@/run/udev:ro;@; }' "$OVERRIDE"
    fi
    ;;
  *) exit 1 ;;
esac
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/steam" "$BATS_TEST_TMPDIR/bin/pgrep" "$BATS_TEST_TMPDIR/bin/flatpak"
}

set_most_recent_account() {
  local account
  {
    printf '"users"\n{\n'
    for account in 42 43; do
      printf '  "%s"\n  {\n    "MostRecent" "%s"\n  }\n' \
        "$((76561197960265728 + account))" "$((account == $1))"
    done
    printf '}\n'
  } > "$HOME/.steam/root/config/loginusers.vdf"
}

wait_for_steam() {
  local _attempt
  for _attempt in {1..20}; do
    if [[ -f "$STEAM_RUNNING" ]]; then
      return 0
    fi
    sleep 0.05
  done
  return 1
}

assert_same_bytes() {
  [ -f "$1" ]
  [ -f "$2" ]
  [ "$(od -An -v -tx1 -- "$1")" = "$(od -An -v -tx1 -- "$2")" ]
}

@test "install twice preserves the VDF backup and kiosk shortcut; uninstall restores it" {
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  grep -aFq -- '--kiosk' "$config/shortcuts.vdf"
  grep -aFq -- 'run com.google.Chrome' "$config/shortcuts.vdf"
  grep -aFq -- 'https://maker.example' "$config/shortcuts.vdf"
  grep -aFq -- 'Other Game' "$config/shortcuts.vdf"
  [ "$(find "$config/grid" -type f | wc -l)" -eq 5 ]
  [ -f "$CHROME_INSTALLED" ]
  grep -Fxq 'filesystems=/run/udev:ro;' "$OVERRIDE"
  cp "$config/shortcuts.vdf" "$BATS_TEST_TMPDIR/installed.vdf"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  assert_same_bytes "$BATS_TEST_TMPDIR/installed.vdf" "$config/shortcuts.vdf"
  [ "$(grep -c 'flatpak .*install --noninteractive' "$TOOL_CALLS")" -eq 1 ]
  [ "$(grep -c 'flatpak .*override' "$TOOL_CALLS")" -eq 1 ]

  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  wait_for_steam
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
  [ "$(find "$config/grid" -type f | wc -l)" -eq 0 ]
  [ ! -e "$OVERRIDE" ]
  [ -f "$CHROME_INSTALLED" ]
  [ "$(grep -c 'steam -shutdown' "$TOOL_CALLS")" -eq 3 ]
  [ "$(grep -c 'steam -silent' "$TOOL_CALLS")" -eq 3 ]
}

@test "uninstall restores /run/udev without overwriting later Flatpak preferences" {
  mkdir -p -- "${OVERRIDE%/*}"
  printf '[Context]\nfilesystems=home;!/run/udev;\n\n[Environment]\nEXISTING=value\n' > "$OVERRIDE"
  : > "$CHROME_INSTALLED"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  grep -Fxq 'filesystems=home;/run/udev:ro;' "$OVERRIDE"
  printf '[Context]\nfilesystems = /run/udev:ro;home;\n\n[Environment]\nEXISTING=value\nLATER=value\n' > "$OVERRIDE"

  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  wait_for_steam
  grep -Fxq 'filesystems = !/run/udev;home;' "$OVERRIDE"
  grep -Fxq 'EXISTING=value' "$OVERRIDE"
  grep -Fxq 'LATER=value' "$OVERRIDE"
  run ! grep -q 'flatpak .*install --noninteractive' "$TOOL_CALLS"
}

@test "a shadowed permission does not suppress the Deck grant" {
  mkdir -p -- "${OVERRIDE%/*}"
  printf '[Context]\nfilesystems=/run/udev:ro;\nfilesystems=home;\n' > "$OVERRIDE"
  cp "$OVERRIDE" "$BATS_TEST_TMPDIR/original.override"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  [ "$(grep -c 'flatpak .*override' "$TOOL_CALLS")" -eq 1 ]

  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.override" "$OVERRIDE"
}

@test "uninstall restores an equivalent prior udev deny alongside later preferences" {
  mkdir -p -- "${OVERRIDE%/*}"
  printf '[Context]\nfilesystems=home;!/run//./udev/;\n' > "$OVERRIDE"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  # Flatpak writes the canonical path. The user then edits another preference.
  printf '[Context]\nfilesystems=home;/run/udev:ro;\n\n[Environment]\nLATER=value\n' > "$OVERRIDE"

  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  grep -Fxq 'filesystems=home;!/run//./udev/;' "$OVERRIDE"
  grep -Fxq 'LATER=value' "$OVERRIDE"
}

@test "uninstall restores a udev permission in a CRLF override and preserves later preferences" {
  mkdir -p -- "${OVERRIDE%/*}"
  printf '[Context]\r\nfilesystems=!/run/udev\r\n' > "$OVERRIDE"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  printf '[Context]\r\nfilesystems=/run/udev:ro\r\n\r\n[Environment]\r\nLATER=value\r\n' > "$OVERRIDE"

  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  printf '[Context]\r\nfilesystems=!/run/udev\r\n\r\n[Environment]\r\nLATER=value\r\n' > "$BATS_TEST_TMPDIR/restored.override"
  assert_same_bytes "$BATS_TEST_TMPDIR/restored.override" "$OVERRIDE"
}

@test "a failed override scan keeps the saved permission and allows an uninstall retry" {
  mkdir -p -- "${OVERRIDE%/*}"
  printf '[Context]\nfilesystems=home;!/run/udev;\n' > "$OVERRIDE"
  cp "$OVERRIDE" "$BATS_TEST_TMPDIR/original.override"
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  cp "$state/flatpak/installed" "$BATS_TEST_TMPDIR/installed.receipt"
  printf '\n[Environment]\nLATER=value\n' >> "$OVERRIDE"
  cp "$OVERRIDE" "$BATS_TEST_TMPDIR/edited.override"

  cat > "$BATS_TEST_TMPDIR/bin/awk" <<'EOF'
#!/usr/bin/env bash
[[ ${!#} != "$OVERRIDE" ]] || exit 1
exec /usr/bin/awk "$@"
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/awk"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.override" "$state/flatpak/original"
  assert_same_bytes "$BATS_TEST_TMPDIR/installed.receipt" "$state/flatpak/installed"

  run bash "$state/uninstall.sh"
  [ "$status" -ne 0 ]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.override" "$state/flatpak/original"
  assert_same_bytes "$BATS_TEST_TMPDIR/installed.receipt" "$state/flatpak/installed"
  assert_same_bytes "$BATS_TEST_TMPDIR/edited.override" "$OVERRIDE"

  rm -- "$BATS_TEST_TMPDIR/bin/awk"
  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  grep -Fxq 'filesystems=home;!/run/udev;' "$OVERRIDE"
  grep -Fxq 'LATER=value' "$OVERRIDE"
  [ ! -e "$state/flatpak" ]
}

@test "rerunning after a Chrome reset repairs the grant and restores the latest user preferences" {
  mkdir -p -- "${OVERRIDE%/*}"
  printf '[Context]\nfilesystems=home;!/run/udev;\n' > "$OVERRIDE"
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam

  rm -- "$OVERRIDE"
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  grep -Fxq 'filesystems=/run/udev:ro;' "$OVERRIDE"

  printf '[Context]\nfilesystems=xdg-download;\n\n[Environment]\nLATER=value\n' > "$OVERRIDE"
  cp "$OVERRIDE" "$BATS_TEST_TMPDIR/later.override"
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  grep -Fxq 'filesystems=xdg-download;/run/udev:ro;' "$OVERRIDE"

  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  assert_same_bytes "$BATS_TEST_TMPDIR/later.override" "$OVERRIDE"
}

@test "Steam refusing to shut down leaves the shortcut file and override alone" {
  export STEAM_SHUTDOWN_FAIL=1

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  [[ "$output" == *'close Steam'* ]]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
  [ ! -e "$OVERRIDE" ]
  [ ! -e "$config/grid" ]
  run ! grep -q 'steam -silent' "$TOOL_CALLS"
}

@test "an unknown active Steam account causes no system changes" {
  rm -f -- "$HOME/.steam/root/config/loginusers.vdf"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  [[ "$output" == *'sign in to Steam'* ]]
  [ ! -s "$TOOL_CALLS" ]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
}

@test "an invalid shortcut file preserves its bytes and rolls back the new override" {
  printf 'invalid VDF' > "$config/shortcuts.vdf"

  run bash "$deck/install.sh" 'https://[::1]:8443'
  [ "$status" -ne 0 ]
  [[ "$output" == *'Invalid shortcuts.vdf header.'* ]]
  wait_for_steam
  [ "$(cat "$config/shortcuts.vdf")" = 'invalid VDF' ]
  [ ! -e "$OVERRIDE" ]
  [ ! -e "$config/grid" ]
}

@test "a failed Flatpak receipt write restores the prior override before exiting" {
  cat > "$BATS_TEST_TMPDIR/bin/mv" <<'EOF'
#!/usr/bin/env bash
case "${!#}" in */flatpak/installed) exit 1 ;; esac
exec /usr/bin/mv "$@"
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/mv"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  wait_for_steam
  [ ! -e "$OVERRIDE" ]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
  [ ! -e "$state/flatpak" ]

  printf '[Context]\nfilesystems = home;!/run/udev;\n\n[Environment]\nEXISTING=value\n' > "$OVERRIDE"
  cp "$OVERRIDE" "$BATS_TEST_TMPDIR/original.override"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  wait_for_steam
  assert_same_bytes "$BATS_TEST_TMPDIR/original.override" "$OVERRIDE"
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
  [ ! -e "$state/flatpak" ]
}

@test "a failed Flatpak fingerprint restores the exact prior file state" {
  printf '#!/usr/bin/env bash\nexit 1\n' > "$BATS_TEST_TMPDIR/bin/sha256sum"
  chmod +x "$BATS_TEST_TMPDIR/bin/sha256sum"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  wait_for_steam
  [ ! -e "$OVERRIDE" ]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
  [ ! -e "$state/flatpak" ]

  printf '[Context]\nfilesystems = home;!/run/udev;\n' > "$OVERRIDE"
  cp "$OVERRIDE" "$BATS_TEST_TMPDIR/original.override"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  wait_for_steam
  assert_same_bytes "$BATS_TEST_TMPDIR/original.override" "$OVERRIDE"
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
  [ ! -e "$state/flatpak" ]
}

@test "a failed reinstall after a reset rolls back the grant without losing the Steam backup" {
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  cp "$config/shortcuts.vdf" "$BATS_TEST_TMPDIR/installed.vdf"
  printf 'invalid VDF' > "$config/shortcuts.vdf"
  mkdir -p -- "${OVERRIDE%/*}"
  printf '[Context]\nfilesystems=xdg-download;\n' > "$OVERRIDE"
  cp "$OVERRIDE" "$BATS_TEST_TMPDIR/later.override"

  run bash "$deck/install.sh" https://maker.example
  [ "$status" -ne 0 ]
  wait_for_steam
  assert_same_bytes "$BATS_TEST_TMPDIR/later.override" "$OVERRIDE"
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$state/steam/42/original/shortcuts.vdf"
  [ "$(grep -c 'flatpak .*override' "$TOOL_CALLS")" -eq 2 ]

  cp "$BATS_TEST_TMPDIR/installed.vdf" "$config/shortcuts.vdf"
  run bash "$state/uninstall.sh"
  [ "$status" -eq 0 ]
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$config/shortcuts.vdf"
  assert_same_bytes "$BATS_TEST_TMPDIR/later.override" "$OVERRIDE"
}

@test "a moved Steam config leaves its backup while uninstall restores other accounts and the Chrome override" {
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam

  set_most_recent_account 43
  second_config="$HOME/.steam/root/userdata/43/config"
  mkdir -p -- "$second_config"
  cp "$BATS_TEST_TMPDIR/original.vdf" "$second_config/shortcuts.vdf"
  run bash "$deck/install.sh" https://maker.example
  [ "$status" -eq 0 ]
  wait_for_steam
  grep -aFq -- '--kiosk' "$second_config/shortcuts.vdf"
  mv -- "$config" "$config.moved"

  run bash "$state/uninstall.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *'Steam config is missing'* ]]
  wait_for_steam
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$state/steam/42/original/shortcuts.vdf"
  assert_same_bytes "$BATS_TEST_TMPDIR/original.vdf" "$second_config/shortcuts.vdf"
  [ ! -e "$state/steam/43/config-path" ]
  [ ! -e "$OVERRIDE" ]
}
