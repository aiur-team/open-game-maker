# Player access

Player accounts can play games in the instance's Player catalogue. A listed game, ownership, a play invitation, or a room link alone does not grant a Player access. Players cannot create or edit games, manage jobs, or open creator tools. Makers and administrators retain their existing access rules.

In the game menu, **Invite** shows the room's four-digit code and lets the host share its link. Open the link directly or choose **Join room** from a game menu and enter the code. Both open the same room after sign-in and require access to play the game.

New accounts choose a display name after signing in and can change it in Settings. A selected game shows its owner's current display name unless the game has its own creator-name override.

An administrator sets the catalogue with `PUT /api/v1/admin/player-catalogue` and JSON `{ "gameIds": ["<game-id>"] }` in an authenticated admin session. `GET /api/v1/admin/player-catalogue` returns the current list and non-delisted games with their stable IDs. The PUT replaces the entire list. An unset or invalid catalogue permits no Player games. The catalogue applies to every Player, including newly invited accounts and users with existing play invitations.

An owner can explicitly hide a catalogue game from a Player using the game's access screen. New Player invitations do not automatically hide games. Audited hide choices remain in force; an owner can change one to Play on the game's access screen. When a Player signs in, unaudited hide rows are removed as generated defaults. Older hide confirmations that were never audited cannot be distinguished from those defaults and may also be removed.

Game grants are required by default in both the API and games host; the games host refuses to start with `OGM_REQUIRE_GAME_GRANTS=false`. Configure `OGM_API_INTERNAL_URL` for the games host and keep grants enabled in the API. This disables public `/g/` build and `/a/` blob URLs; the app uses session-bound `/d/` URLs instead. Deploy the API, web app and games host together and verify both games, their media and creator previews before inviting Players. The existing release gate is separate and is not a substitute for this setting.

With the release gate enabled, Players receive the published build and its saved design snapshot. Until a legacy game has releases enabled, its tested main build and current main-branch overrides remain its live version.

## Cloud saves

In a game that enables manual save slots, open **Menu → More → Saves** to see Auto save and Slots 1–3. Pick a slot to see its current save and earlier compatible revisions. **Load** restores that revision in the running game. **Save here** keeps the current position in that slot, and routine autosaves go to Auto save.

Saves marked **Updates on load** are upgraded when loaded. The running build cannot load saves marked **Too old** or **Newer version**.
