# Pinned navigation parity — #2974

The paired PNGs use a 390 × 844 Chromium viewport and the same synthetic data on `origin/main` and this branch. Lists and conversations are scrolled into their content; editor and detail views use the available fixture state. The editor uses the local bridge fixture. No production data or downloaded assets were used.

| Pair | Screen |
| --- | --- |
| `games` | Games list |
| `menu`, `releases` | Game menu sheet and releases |
| `versions`, `merge` | Versions and merge |
| `settings` | Settings |
| `activity` | Activity |
| `tasks`, `review` | Tasks and review |
| `catalogue`, `detail` | Catalogue and asset detail |
| `editor` | Game editor |
| `chat`, `ticket-chat`, `build-chat`, `job-chat`, `editor-chat` | Executor, ticket, build, job and editor conversations |

Images in `before/` show the base branch; the same names in `after/` show this change.
