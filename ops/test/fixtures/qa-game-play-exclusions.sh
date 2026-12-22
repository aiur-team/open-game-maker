# The full preview sweep omits games already covered by the MVP matrix, while retaining the global checks.
: > "$scratch/calls"
: > "$scratch/calls.frames"
: > "$scratch/calls.cards"
: > "$scratch/calls.resume"
rc=0
"$check" --db "$db" --repo "$stack" --exclude-game bad --exclude-game fam > "$scratch/out" || rc=$?
assert_eq 0 "$rc" 'the sweep can omit more than one game'
assert_eq "qa play-check g_ok build_new --out $stack/assets-local/review/app/play-check/build_new" "$(cat "$scratch/calls")" \
  'the full sweep plays the remaining published games'
assert_grep 'bad: play check skipped (covered by caller)' "$scratch/out"
assert_grep 'fam: play check skipped (covered by caller)' "$scratch/out"
assert_eq 1 "$(wc -l < "$scratch/calls.frames")" 'the global frame check still runs'
assert_eq 1 "$(wc -l < "$scratch/calls.cards")" 'the global games cards check still runs'
assert_eq 1 "$(wc -l < "$scratch/calls.resume")" 'the global resume check still runs'

# Reject exclusions when the caller requires an exact game or a frame-only check.
for mode in game release frames empty; do
  rc=0
  case $mode in
    game) "$check" --db "$db" --repo "$stack" --exclude-game ok --game ok > /dev/null 2>&1 || rc=$? ;;
    release) "$check" --db "$db" --repo "$stack" --exclude-game ok --game ok --build build_candidate --release-check --release-rev 17 > /dev/null 2>&1 || rc=$? ;;
    frames) "$check" --db "$db" --repo "$stack" --exclude-game ok --frames-only > /dev/null 2>&1 || rc=$? ;;
    empty) "$check" --db "$db" --repo "$stack" --exclude-game '' > /dev/null 2>&1 || rc=$? ;;
  esac
  assert_eq 64 "$rc" "invalid exclusion: $mode"
done
