# Sourced by qa-review-hook.sh. A stale preview prevents paid voice runs until it contains the changed frontend files.
for voice_frontend in apps/web/src/features/build-chat/AiurComposer.tsx packages/voice-client/src/voice.ts; do
  voice_before=$(git -C "$stack" rev-parse HEAD)
  voice_release=$(commit "$voice_frontend")
  : > "$scratch/calls"
  : > "$attention"
  rc=0
  OGM_TEST_RC=0 OGM_TEST_PREVIEW_SHA=$voice_before "$hook" "$voice_before" "$voice_release" --repo "$stack" --attention "$attention" > "$scratch/out" 2> "$scratch/err" || rc=$?
  assert_eq 1 "$rc" 'voice QA is incomplete on a preview with outdated frontend files'
  assert_not_grep 'qa voice-e2e' "$scratch/calls"
  assert_grep 'exit=0 qa-paid-apis' "$scratch/out"
  assert_grep "preview $voice_before matches stack $voice_release on changed voice frontend files" "$attention"

  voice_preview=$(commit README.md)
  : > "$scratch/calls"
  OGM_TEST_RC=0 OGM_TEST_PREVIEW_SHA=$voice_preview "$hook" "$voice_before" "$voice_release" --repo "$stack" > "$scratch/out"
  assert_grep "qa voice-e2e --browser chromium --origin $OGM_QA_APP_ORIGIN --sha $voice_preview" "$scratch/calls"
  assert_grep "qa voice-e2e --browser webkit --origin $OGM_QA_APP_ORIGIN --sha $voice_preview" "$scratch/calls"
done
