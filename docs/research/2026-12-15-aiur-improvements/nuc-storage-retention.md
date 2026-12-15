> Source: login its.everdred · artifact "NUC Storage Retention" · https://claude.ai/artifact/ESLkKA9YiRuD9tDX8rUpcJ · last version 2026-11-30 20:19:01 UTC. Converted from the artifact to Markdown on 2026-12-15 for agents that cannot open claude.ai artifacts.

# These rules free about 1.31 TB on the main disk today

*(Initial heading in the page source: "Policy frees about 1.2 TB today"; the script replaces it with the line above using the default settings.)*

| Figure | Value |
|---|---|
| free after policy (now 293 GB) | **1.60 TB** |
| freed by these rules | **1.31 TB** |
| disk used after | **53%** |

**Disk capacity bar** (main disk 3,376 GB; default settings):

| Segment | Size | Share of bar |
|---|---|---|
| kept | 1,773 GB | 52.5% |
| freed by policy | 1.31 TB (1,310 GB) | 38.8% |
| free | 293 GB | 8.7% |
| new 2 TB SSD (cold storage) | shown only when the SSD toggle is on (2,000 GB) | — |

Legend: kept · freed by policy · free · new 2 TB SSD (cold storage) (hidden unless the SSD toggle is on)

Toggles:
- [x] Remove old `~/code/aiur-workspaces` (166 GB, one-off)
- [ ] New 2 TB SSD installed: move Downloads zips there (323 GB)

## Retention rules

| Rule | After | Window (slider range) | Frees now |
|---|---|---|---|
| **Worker temp files**<br>.aiur-runtime/tmp in every workspace without a live worker (captures, traces) | 1 day | 0–14 days | 401 GB |
| **aiur trash**<br>workspaces aiur already retired (221 GB today) | 1 day | 0–14 days | 189 GB |
| **Closed-ticket workspaces**<br>whole workspace, after archiving workpad, rollouts and logs | 7 days | 1–60 days | 537 GB |
| **Held and paused tickets**<br>drop media and build output, keep code and git | 2 weeks | 3–60 days | 0 GB |
| **Old review stills and clips**<br>assets-local/review for closed tickets; keep each final judged still | 2 weeks | 3–60 days | 9 GB |
| **Package caches**<br>npm cache entries not used since | 1 month | 7–90 days | 8 GB |
| **Compress logs**<br>host-steps, merge, daemon, Codex and Claude session logs (about 8:1) | 1 month | 7–90 days | 0 GB |
| **Compress analytics**<br>aiur events and usage history (about 10:1), never deleted | 2 months | 14–180 days | 0 GB |

Estimates from the 30 Nov scans: 254 agent workspaces with real ages and ticket states, sizes from a 14-workspace sample scaled to the 1,457 GB total. Trash, logs and cache ages are assumed spread evenly over their history (the fleet started 1 Nov), so compression saves little today and grows each week.

## Never purged, whatever the age

- Tickets in human-review, ci-wait, rework or in progress
- Anything on an open review card
- A workspace with a live or paused worker
- Code and git of held tickets (hold:*)
- Pack originals in assets-local/packs and sets
- The last 2 published builds per game
- Anything labelled keep
- Workpads, rollouts and aiur analytics (archived, small)

## How the automation runs

- One nightly job at 03:30 Pacific (systemd timer, idle IO priority, in the heavy slice), plus a disk-pressure trigger below 150 GB free.
- Each run writes a dry-run report first: path, size, rule, why it is not protected. Deletions go to a quarantine folder for 48 h, then are removed; the run log is kept.
- Before a workspace is removed, its workpad, rollouts, logs and evidence index are copied to `~/.local/state/ogm/archive/ws/` (a few MB each), so analytics survive.
- Workspaces and aiur trash belong to aiur (a workspace retention feature for every project); review media and asset caches belong to OGM core.

## One-off cleanup before automation

1. Empty the aiur trash **(221 GB)**
2. Remove the old ~/code/aiur-workspaces folder **(166 GB)**
3. Remove workspaces of closed tickets older than 3 days, after archiving their workpads and logs **(594 GB)**
4. Clear worker temp files in every idle workspace **(401 GB)**
5. Prune the npm cache **(16 GB)**
6. After the SSD install: move Humble and ProFantasy zips to it **(323 GB)**

Each step lists exactly what goes, for your OK, before anything is removed.

## Timeline

| 1 day | 1 day | 7 days | 2 weeks | 2 weeks | 1 month |
|---|---|---|---|---|---|
| Worker temp files | aiur trash | Closed-ticket workspaces | Held and paused tickets | Old review stills and clips | Package caches |
