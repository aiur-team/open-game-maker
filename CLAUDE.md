# Open Game Maker

Kevin's voice-first game maker. This repo holds research, the scope, prototypes and the skills Game Maker's agents will
use. Work here the way those agents will work: dogfood the skills.

- **Game-dev direction lives in `skills/`, nowhere else** (2026-12-08): the New Game agent starts from `gm-new-game`,
  the editor agent from `gm-editor`, every build from `gm-core`; each routes to the skill that owns a rule. Standing
  creator preferences are in `preferences/` (`gm prefs list`). Change the owning skill or preference, never only this
  file: in-app agents on Codex and OpenRouter never read it.
- **Scripted edits to JS** (python/sed splices): never put a `//` comment inside a replacement unless the line ends
  there; use `/* */` mid-line. A swallowed tail is still valid syntax, so `node --check` won't catch it (it dropped a
  scene's arguments and an iframe's attributes here); render or run the change before moving on.
- **Sprite Forge skills** (`agent-sprite-forge` plugin, project scope in `.claude/settings.json`: generate2dsprite,
  generate2dmap, video2dsprite, generate2dmedia, codeart2d): run their scripts with
  `gm py --` (provision with `gm py setup` on the host). The generation rules (authorised, no keys, broker only, pack
  references only with `style-reference` rights) are `gm-image-mock`'s "Generation" section.
- **Self-improvement:** lessons persist in skills, scripts and `preferences/`; the hourly `meta-improve` pass stopped on
  2026-12-05.
- **Branch and safety:** commit research to `research` as you go; never commit `assets-local/`, keys, download links or
  serials. Origin is an SSH URL with no key here: push over HTTPS with gh credentials,
  `git -C <repo> -c credential.helper='!gh auth git-credential' push "$(git -C <repo> remote get-url origin | sed 's#git@github.com:#https://github.com/#')" research`
  (one commit at a time if it disconnects). Deploy the web app (`apps/web/tools/deploy.sh`) only when Kevin says so; Netlify credits
  are limited.

Creator preferences are recorded in `preferences/`; use `gm prefs list` for applicable active entries and `gm prefs check` to find conflicts.

When Kevin states a new preference, record his exact words and date in the registry with an automated check or a reason it requires review. Resolve a clear replacement with reciprocal supersession links; raise a creator decision for ambiguous conflicts with both quotes and dates, recommending the newest.
