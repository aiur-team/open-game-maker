# Creator preferences

Each JSON file records an attributable preference. `quote` is the creator's exact wording, `date` is its date, and `source` links to its record. `owner_ticket` identifies the implementing ticket. `scope` is `all`, `game:<slug>`, `role:<role>`, `area:<area>`, or `lane:<lane>`. A `review-only` check states why automation cannot verify the rule.

Use the same `topic` for mutually exclusive answers to one decision and a normalized `value` for each answer. For overlapping parent and child topics, classify the relationship by listing the other preference ID in `conflicts_with` or `compatible_with`. Unclassified overlaps fail the check; ask the creator when the relationship is unclear. Contradictory preferences whose scopes can apply together require an explicit resolution. A newer entry that clearly replaces an older one lists its ID in `supersedes`; the older entry must have `status: "superseded"` and point back with `superseded_by`. Otherwise report both quotes and dates for a creator decision; do not silently choose a winner.

An instance's shared repository and a game can hold a `preferences/` folder of the same form, loaded after this one ([order and clashes](../docs/layers.md#core-instance-game)). An entry there cannot use an `id` from here. It answers a topic differently by naming the same `topic`; `supersedes` stays within one folder. `fixed: true` marks an entry whose topic no instance or game can speak on.

After editing entries, run `gm prefs sync` from the core checkout. It updates the [gm-core preference reference](../skills/gm-core/references/creator-preferences.md) and the CLI's packaged snapshot. `gm prefs check` and `gm check` reject stale copies.
