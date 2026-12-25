# Player access

Player accounts can play games in the instance's Player catalogue. A listed game, ownership, a play invitation, or a room link alone does not grant a Player access. Players cannot create or edit games, manage jobs, or open creator tools. Makers and administrators retain their existing access rules.

In the game menu, **Invite** shows the room's six-character code and lets the host share its link, `/<game>/join/<code>`. A code may be typed in any case, with or without spaces and dashes. Open the link directly or choose **Join room** from a game menu and enter the code. Both open the same room after sign-in and require access to play the game.

New accounts choose a display name after signing in and can change it in Settings. A selected game shows its owner's current display name unless the game has its own creator-name override.

An administrator sets the catalogue with `PUT /api/v1/admin/player-catalogue` and JSON `{ "gameIds": ["<game-id>"] }` in an authenticated admin session. `GET /api/v1/admin/player-catalogue` returns the current list and non-delisted games with their stable IDs. The PUT replaces the entire list. An unset or invalid catalogue permits no Player games. The catalogue applies to every Player, including newly invited accounts and users with existing play invitations.

An owner can explicitly hide a catalogue game from a Player using the game's access screen. New Player invitations do not automatically hide games. Audited hide choices remain in force; an owner can change one to Play on the game's access screen. When a Player signs in, unaudited hide rows are removed as generated defaults. Older hide confirmations that were never audited cannot be distinguished from those defaults and may also be removed.

The app requests each game or pack asset using the signed-in player's session. The API checks access and reads the bytes from games-host, then the app passes them to the opaque game frame. The frame receives no session cookie or reusable asset URL. Signing out or revoking access stops subsequent requests.

The games host refuses to start with `OGM_REQUIRE_GAME_GRANTS=false` and denies public `/g/` and `/a/` requests. After deploying the authenticated web shell, enable `OGM_ENFORCE_FRAME_ASSET_AUTH` in the API and games host to deny the legacy `/d/`, `/p/` and `/l/` routes. Follow the rollout and verification steps in the [operations runbook](ops/runbook.md). The release gate still controls which build Players can access.

Players of a public game receive its live release: the published build and its saved design snapshot. A newer build whose release was refused, and design changes saved since, reach only people who can edit the game. With the release gate off, a private game, and a public game without a playable release, play their tested main build with its current main-branch design; with the gate on, every game needs a release.

## Cloud saves

In a game that enables manual save slots, open **Menu → More → Saves** to see Auto save and Slots 1–3. Pick a slot to see its current save and earlier compatible revisions. **Load** restores that revision in the running game. **Save here** keeps the current position in that slot, and routine autosaves go to Auto save.

Saves marked **Updates on load** are upgraded when loaded. The running build cannot load saves marked **Too old** or **Newer version**.
