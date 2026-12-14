# iOS Safari: blur over the top bar after an app switch

Status on 2026-12-14: **open**. Not reproduced and not fixed (#2965).

## Report

An iPhone, in a Safari tab on the private preview, with the change chat opened from a game. After switching apps and
back, a blur covered Back, the title and Menu, and Menu could not be pressed. The composer below stayed sharp.

## Checked

- WebKit at 390x844: Back, the title and Menu stay topmost after a hide/show and after `pagehide`/`pageshow`, and Menu
  opens. The page restore is simulated with events, not a real back/forward cache restore.
- No top-only blur was found in the app's CSS, the vendored conversation element or the packages.
- The earlier fix (#1667, #1681) applies only to the Home Screen app during play, so it does not reach this screen.

Inference, not proven: iOS Safari draws this blur itself.

`apps/web/e2e/app-switch-chat.spec.ts` guards that the three controls stay tappable. It cannot see a blur that lets
taps through.

## Needed from an iPhone when it next happens

1. A full, uncropped screenshot, including the clock.
2. Whether scrolling or rotating clears it, or only a reload.
3. The iOS version.
