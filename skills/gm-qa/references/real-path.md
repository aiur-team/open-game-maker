# The real path

"Working" means it boots on iPhone Safari (WebKit) through the signed-in app, as the owner and as a player
(Kevin, 2026-11-29); Chromium QA alone never counts. Automated checks open the tailnet preview (pre-prod staging,
same API and games host as prod), never the public Netlify app (Kevin 2026-12-14, #2999). After a publish, on the host:

- `gm qa health-check <game id> <build id> --role owner --device iphone --expect-build --out <dir>` opens the game
  from its real signed-in tile in iPhone WebKit with the owner's provisioned session
  (`~/.config/ogm/env/qa-health-owner.env`) and fails on HTTP errors, console errors or no ready frame. A failure
  across an API restart is `inconclusive-host` (exit 75): check again a minute later. Run `--role player` too for a game they can open. A private game needs Play access first.
- `gm qa play-check <game id> <build id> --out <dir>` plays the published build in the preview app's shell at phone
  portrait and landscape. Exit 75: the internal API stayed down through 2 s, 5 s and 15 s retries.
- `gm qa load-bar --game <slug> --role <role> --out <dir>` opens the game in the signed-in app in phone-size WebKit,
  records every loading-bar value and a clip, and fails when the bar stands still for over 2 s and a third of the load.

All three are WebKit or Chromium on the host, not a physical phone, so iPhone Safari and sound stay unchecked
(`gm-verify`).

To play a local `dist` in the real signed-in app shell, run from the game directory:
`gm qa drive --app https://<app>/play/<slug> --journey qa/journeys/<j>.json --viewport phone --out shots/qa`.
The command loads the reusable Playwright state from `~/.config/ogm/qa/storage.json` (or `--storage <path>`),
checks `/api/v1/me`, and substitutes the local build for the game's frame. It records the journey, console errors,
stills and clip as above. Text and selector steps target the game frame; coordinate taps and swipes use the whole phone
viewport, while pixel expectation regions are fractions of the game frame.
Use `--viewport phone-landscape` for landscape, or `tablet` and `tablet-landscape` for tablet sizes.
Review `journey-result.json` and the stills. An absent or expired session is a failure: refresh it
on the host with `ops/bin/ogm-qa-signin` (QA accounts have no other sign-in). The session file is a credential; keep it
private and outside the repository. This run does not test the deployed build or a physical phone.

A milestone gate (`qa/gate`) fails without a `gm look sheet` per approved screen for the build under test; capture
the signed-in app with `gm run --frame app` (storage state from `ops/bin/ogm-qa-signin` on the host).
