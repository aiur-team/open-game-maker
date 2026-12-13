# Player access

Player accounts can play games in the instance's Player catalogue. A listed game, ownership, a play invitation, or a room link alone does not grant a Player access. Players cannot create or edit games, manage jobs, or open creator tools. Makers and administrators retain their existing access rules.

New accounts choose a display name after signing in and can change it in Settings. A selected game shows its owner's current display name unless the game has its own creator-name override.

An administrator sets the catalogue with `PUT /api/v1/admin/player-catalogue` and JSON `{ "gameIds": ["<game-id>"] }` in an authenticated admin session. `GET /api/v1/admin/player-catalogue` returns the current list and non-delisted games with their stable IDs. The PUT replaces the entire list. An unset or invalid catalogue permits no Player games. The catalogue applies to every Player, including newly invited accounts and users with existing play invitations.

An owner can explicitly hide a catalogue game from a Player using the game's access screen. New Player invitations do not automatically hide games. Audited hide choices remain in force; an owner can change one to Play on the game's access screen. When a Player signs in, unaudited hide rows are removed as generated defaults. Older hide confirmations that were never audited cannot be distinguished from those defaults and may also be removed.

Game grants are required by default in both the API and games host; the games host refuses to start with `OGM_REQUIRE_GAME_GRANTS=false`. Configure `OGM_API_INTERNAL_URL` for the games host and keep grants enabled in the API. This disables public `/g/` build and `/a/` blob URLs; the app uses session-bound `/d/` URLs instead. Deploy the API, web app and games host together and verify both games, their media and creator previews before inviting Players. The existing release gate is separate and is not a substitute for this setting.

With the release gate enabled, Players receive the published build and its saved design snapshot. Until a legacy game has releases enabled, its tested main build and current main-branch overrides remain its live version.

## Import from a handheld

Connect the Miyoo SD card to your computer and open **Settings → Devices → Import from SD card**. Drop or choose the card’s `OGM` folder, or choose a `.ogmsync` file. Review the score, save and player counts, then choose **Import**. Open **Players** to mark your profile as **This is me**. A conflicting save is kept as a copy for you to review in the game’s **Saves**.

If the card is from an unlinked Miyoo, choose **Link to me**. For Wi-Fi sync, download `pair.json` and copy it into the `OGM` folder on the device’s SD card. The browser leaves the device’s private key and credentials on the card.

To download a fresh `pair.json` later, use the download button beside the linked device in **Settings → Devices**.

## Play on a handheld

Select a game in the library and choose **Settings → Download → Miyoo Mini Flip**. OGM checks the game type, asset rights and size. The licence status tells you whether the assets allow publishing or are restricted to personal use. OGM lists the affected packs for the game owner. When personal use is allowed, choose your firmware under **Card system**, download the ZIP with its private pairing file and follow the three steps shown on screen. Steam Deck, Android handhelds and other handhelds are listed as Soon.

In supported Chromium browsers, you can also choose **Write to SD card** after the download. Select the card’s top-level folder. OGM copies changed files and imports new scores and saves from linked devices in the same step. When the update finishes, eject the card before putting it back in the handheld.
