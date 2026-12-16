---
name: gm-release-version
description: Classify a shipped game change and write the concise release note consumed by gm publish.
---

# Release version and changelog

Before a game ticket is merged, classify its player-facing change and add one tracked file at
`release-notes/<ticket-number>.json` in that game's root. Use the ticket and the finished PR to write one short,
plain-language sentence a player can understand. Do not include names, email addresses, private URLs, commit hashes,
or internal implementation details. An example:

```json
{ "impact": "minor", "kind": "add", "text": "Added forest levels" }
```

Choose the strongest impact in the ticket:

- `major`: a new game mode, a new feature area, or a change that breaks an existing save.
- `minor`: a new feature or content that does not meet the major rule.
- `patch`: fixes, tuning, and other changes that do not add a feature or content.

`kind` is `add`, `fix`, `change`, or `remove`. A ticket with multiple PRs keeps one note file; update its sentence if the
final change differs. Do not change a previous ticket's note. The release publisher reads the files changed since the
last released build, combines their impacts, and increments the highest semver component. Publishing refuses changes
without a classification. To classify an older merged PR or direct commit, add a note with an optional `covers` array,
for example `"covers": ["pr:123"]` or `"covers": ["commit:<full-sha>"]`; the publisher reports any missing
identifiers. Historical backfill can use old PR titles when no note exists. The first release is `1.0.0`. A failed tag
reservation is skipped on retry.

Before publishing, check that each shipped ticket has its own note, that the wording is concise, and that the chosen
impact reflects the final change rather than the size of the code diff. `gm publish` and `og-publish` use these notes;
they do not ask a person to pick a number or run a separate publishing step.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
