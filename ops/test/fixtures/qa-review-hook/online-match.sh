# shellcheck shell=bash
# Sourced by qa-review-hook.sh: the fake rooms check and online match, and the cases it runs after its room deploys:
# when the online Blobs match plays, and what it reports.
printf '#!/usr/bin/env bash\necho rooms >> "$OGM_TEST_CALLS"\nexit "${OGM_TEST_RC_ROOMS:-0}"\n' > "$scratch/rooms"
chmod +x "$scratch/rooms"
export OGM_QA_ROOMS=$scratch/rooms
printf '#!/usr/bin/env bash\necho "online $*" >> "$OGM_TEST_ONLINE"\nexit "${OGM_TEST_RC_ONLINE:-0}"\n' > "$scratch/online"
chmod +x "$scratch/online"
export OGM_QA_BLOBS_ONLINE=$scratch/online OGM_TEST_ONLINE=$scratch/online-calls

online_match_cases() {
  local case run
  # A rooms deploy, every app upload and a Blobs publish play the online match; nothing else does, and never --public.
  assert_eq 'online ' "$(sort -u "$OGM_TEST_ONLINE")" 'the rooms deploys above played the online match'
  : > "$OGM_TEST_ONLINE"
  OGM_TEST_RC=0 "$hook" "$base" "$other" --repo "$stack" > /dev/null
  OGM_TEST_RC=0 "$hook" --game-publish castle build_2 --repo "$stack" > /dev/null
  [[ ! -s $OGM_TEST_ONLINE ]] || fail 'an unrelated deploy or publish played the online match'
  OGM_TEST_RC=0 "$hook" "$base" "$other" --web --repo "$stack" > "$scratch/out"
  assert_grep 'exit=0 qa-blobs-online' "$scratch/out"
  OGM_TEST_RC=0 "$hook" --game-publish blobs build_1 --repo "$stack" > "$scratch/out"
  assert_grep 'exit=0 qa-blobs-online' "$scratch/out"
  assert_eq 2 "$(grep -cx 'online ' "$OGM_TEST_ONLINE")" 'one match per app upload and per Blobs publish'
  # A failure and a run that was inconclusive twice both wake the Executor, in different words, and neither passes.
  for case in '1 failed' '75 inconclusive, so not a pass,'; do
    for run in "--game-publish blobs build_1" "$base $other --web"; do
      # shellcheck disable=SC2086
      if OGM_TEST_RC=0 OGM_TEST_RC_ONLINE=${case%% *} OGM_QA_HOST_RETRY_SEC=0 "$hook" $run --repo "$stack" --attention "$attention" > "$scratch/out"; then
        fail 'an online match that did not pass passed the hook'
      fi
      assert_grep "qa-blobs-online ${case#* }" "$attention"
      assert_eq 1 "$(wc -l < "$attention")" 'one line per run'
      rm -f "$attention"
    done
  done
  assert_eq 8 "$(grep -cx 'online ' "$OGM_TEST_ONLINE")" 'only an inconclusive match is played again'
}
