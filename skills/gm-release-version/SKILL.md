---
name: gm-release-version
description: Load before merging a game ticket. Classify a player-facing game change and add the release note in the same PR.
---

# Release version and changelog

Before marking a game PR ready, add or update a tracked `release-notes/<ticket-number>.json` file in the same PR
for each game with player-facing changes. Changes confined to the game's `qa/`, `docs/`, `review/` and `tests/`
directories are classified as internal automatically and need no player-facing note.

A ticket that needs more than one note, for example one per pull request in the same release, names the others
`release-notes/<ticket-number>-<n>.json` (`1528-4.json`). The release note check and publishing accept both forms.

Use the ticket and the finished PR to write one short sentence a player can understand. Leave out names, email
addresses, private URLs, commit hashes and implementation details.

```json
{ "impact": "minor", "kind": "add", "text": "Added forest levels" }
```

`text` is at most 240 characters after trimming (`ReleaseNoteFileSchema`). Count it before committing, for
example `node -p "require('./release-notes/<ticket-number>.json').text.trim().length"` (the schema's own count); a
longer note fails every publish.

Choose the strongest impact in the ticket:

- `major`: a new game mode, a new feature area, or a change that breaks an existing save.
- `minor`: a new feature or content that does not meet the major rule.
- `patch`: fixes, tuning, and other changes that do not add a feature or content.

`kind` is `add`, `fix`, `change`, or `remove`. A ticket with multiple player-facing PRs updates its note to reflect
the game's change, or adds a numbered one. The release publisher reads the files changed since the last released build,
combines their impacts, and increments the highest semver component. To classify an older merged PR or direct
commit, add a backfill note with a `covers` array,
for example `"covers": ["pr:123"]` or `"covers": ["commit:<full-sha>"]`; the publisher reports any missing
identifiers. Historical backfill can use old PR titles when no note exists. The first release is `1.0.0`. A failed tag
reservation is skipped on retry.

Before publishing, check that each shipped player-facing ticket has its own note, that the wording is concise,
and that the impact reflects what changed for players. `gm publish` and `og-publish` assign the version from
these notes.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
