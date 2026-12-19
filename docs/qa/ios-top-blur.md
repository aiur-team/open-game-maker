# iOS Safari top bar blur after an app switch

In #2965, a Safari tab on an iPhone showed a blurred band over Back, the title, and Menu after returning to a game's
change chat. The composer stayed sharp and Menu did not respond. The original screenshot is in the private review
library at `assets-local/review/top-blur-stuck/31a3f46b-image.png`.

The screenshot predates the pinned navigation in #2983. That change paints its blur behind the chat title and Back.
On the game editor route, the shell's own scroll-edge decoration is hidden and Menu sits above both layers. The
screenshot is consistent with Safari's native scroll-edge effect. [WebKit documents the effect on iPhone](https://bugs.webkit.org/show_bug.cgi?id=301756#c2).

[#1681](https://github.com/its-everdred/open-game-maker/pull/1681) isolated document scrolling for installed iOS play
and Kevin verified it on his iPhone. [#2838](https://github.com/its-everdred/open-game-maker/pull/2838) extended that
same rule to live review play. Full-screen chat in a Safari tab falls outside both rules. This fix isolates root
scrolling while that chat fills the viewport. The conversation retains its own scroll container.

On 2026-12-18 Kevin saw the same blur over the score HUD and Menu during Blobs play in a Safari tab. The #1681 rule
applied only to Home Screen play (`display-mode: standalone`), so play in a tab still scrolled the root. The rule now
applies to iOS play in both a tab and a Home Screen app.

`apps/web/e2e/app-switch-chat.spec.ts` exercises the 390×844 WebKit layout and sends hide/show and persisted
`pagehide`/`pageshow` events. Native Safari compositing and a true back/forward cache restore require an iPhone.

On the updated private preview, open Goblin Cellar in Safari, enter Edit, and choose Menu → Ask for a change. Switch to
another app and return without reloading. Confirm Back, the title and Menu are sharp and that Menu opens. Close Menu,
scroll a populated conversation, and type an unsent line with the native keyboard. Switch apps again with the composer
focused and check that the draft is visible on return and after dismissing the keyboard. Navigate to another page in the
same tab, use Safari Back, and check the bar and Menu again. Repeat the app switch during Blobs VS Blocks play in a Safari tab: the score HUD
and Menu stay sharp and Menu opens. If the blur returns, capture the full screen, including the
status bar, and record the iOS version and whether scrolling or rotating clears it.
