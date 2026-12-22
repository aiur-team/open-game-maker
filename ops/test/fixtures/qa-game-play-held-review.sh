# A held-review retry only needs the exact game's phone play. Repeating the global checks wastes capture slots
# and concurrent retries write the same global cards-check directory.
: > "$scratch/calls"
: > "$scratch/calls.frames"
: > "$scratch/calls.cards"
OGM_TEST_FRAME_FAIL=1 OGM_TEST_CARDS_FAIL=1 "$check" --db "$db" --repo "$stack" --held-review --game ok --build build_old > "$scratch/out"
assert_eq "qa play-check g_ok build_old --out $stack/assets-local/review/app/play-check/build_old" "$(cat "$scratch/calls")" 'held reviews play their exact build'
[[ ! -s $scratch/calls.frames && ! -s $scratch/calls.cards ]] || fail 'held review repeats the global frame or card checks'
rc=0
"$check" --db "$db" --repo "$stack" --held-review --game ok > "$scratch/out" 2>&1 || rc=$?
assert_eq 64 "$rc" 'held-review retries require an exact build'
