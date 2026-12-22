# Credits

Each game build generates `CREDITS.md` and publishes `credits.json` from `assets.lock.json` and optional
`code-credits.json`. The latter is an array of objects with `name`, `author`, `url`, `license` and `licenseFile`
(the licence's path in the game). For example:

```json
[{ "name": "Example", "author": "Example author", "url": "https://example.com/project", "license": "MIT", "licenseFile": "src/vendor/LICENSE" }]
```

If `CREDITS.md` differs from the generated result, the build stops without overwriting it. Move any hand-written
credits into `code-credits.json`, remove `CREDITS.md`, and build again to regenerate it. Commit the resulting file.
Each `credits.json` row also lists what the pack gave the game (`contributes`: "3D models", "music", "sound
effects", "voices", "sprites", "art", "effects", "font", "characters", "animations", or "code"), derived from the file
types and paths of the lock entries it covers.

A game's credits are reached from its pause menu: creators open **Settings → Credits**, and players, who have no
Settings there, open the quiet **Credits** circle. Either rolls like a film's credits. The people who made the game come
first: `credits` in `gm.manifest.json` is a list of lines, such as `["Levels by Ada Example"]`, shown as written. Then
comes one entry per pack: what it contributed, the pack linked to its source, its author when attribution is required,
and its licence. A public licence is named in words ("CC BY 4.0", "SIL Open Font License"); a `LicenseRef-` id is ours,
tells a player nothing and is left out (#3833). A pack changed for the game is named after the packs it came from, and
left out when all of them have their own entry with the same author and licence. This is the same host HUD for 2D and 3D
games.
Game Maker itself has no app-level Credits page; credits belong to each game. Raw files and download actions are
never exposed.
