# Review Play checks

A review card shows its Play button only after the API has run the link for 60 seconds in iPhone-size WebKit
(`services/api/src/review-rounds/play-gate.ts`).

- The check is automation, so it never uses the viewer's session (#3000). It signs in as `qa-health-admin@<app host>`
  with a session minted for that check and deleted after it, and opens the link on the first origin of `OGM_PREVIEW_ORIGINS`, not on the public
  app. Without a preview origin nothing is checked and cards read "Not checked on iPhone".
- The `ogm-web-preview` service must be running current code. Restart it if `/games` on the preview returns 503.
- A QA account's requests read earlier verdicts and never start a check.
