# Skill layers

## Core, instance, game

Skills and preferences load in three layers, in this order: core, then the instance's shared repository, then the game.

| Layer | Skills | Preferences |
|---|---|---|
| Core | `skills/` | `preferences/` |
| Instance | `skills/gm-<name>/` in the shared repository | `preferences/` there |
| Game | `.claude/skills/<name>/` in the game's folder; no `gm-` name, the platform replaces those | `preferences/` in the game's folder |

A later layer adds; it never replaces a skill. One name in two layers is an error that names both; a
skill goes by the name of its folder. Where two skills
disagree, follow the later layer: it is the more specific one. A preference with the same `id` in two layers is an error
too. To answer a topic differently, a later layer records its own `id` with the same `topic`: its entry then takes the
place of the earlier one where its scope covers it. No later layer can speak on the topic of an entry that is `fixed` or
enforced by a check, and nothing said elsewhere weakens such an entry.

`OGM_SHARED_DIR` names the host's checkout of the shared repository's main; keep it out of agents' write access, because
agents follow what it says. `gm skills search`, `show` and `sync`, `gm prefs list` and `check`, `gm check` and the skill
pack of in-app agents read it (the app reads it once; restart it after a change. When an instance skill cannot be loaded, its agents get core's alone
and the log has `instance_skills_left_out`). Without it there is no instance layer, and
`gm skills sync` leaves the instance skills a game already has.

Vendored on-demand sets include AnyMachine (`skills/vendor/anymachine/`), for custom Blender props and rigged machines, and AnyKit (`skills/vendor/anykit/`), for fal Tripo/Meshy prop kits. fal runs only on the NUC host through the `skills/gm-sprite-forge/scripts/fal3d.py` ledger.

## System planning and related work

`gm-new-game` (planning) groups a game's streams under system epics and features, and names the prototype where they converge.
`gm-design-loop` asks workers to inspect in-flight and built work before each round and record whether to build, extend,
or fold into an owner. Aiur's overlap reviewer supplies advisory dispatch and round verdicts and periodic feature
scans. `gm work search <feature>` uses the local aiur feature registry, GitHub, the asset catalog and
local decision inventories to collect context. Its limitations are part of the output: a missing match is not proof
that no related work exists. PR checks with `gm check --body <file>` require a `## Related work` section with
`Reused:`, `Overlap:` and `Verdict:` lines, except for documentation-only changes.
The hourly meta pass can summarize per-feature consolidation proposals and reviewed weekly duplicate metrics with
[`scripts/meta/overlap-report.ts`](../scripts/meta/overlap-report.md); missing reviewer coverage remains unknown.

## Creator review and Commands

`aiur-command` (aiur `.claude/skills/aiur-command`, bundled into every aiur issue worker) is the generic Command
interface: when to ask, blocking vs non-blocking, raising, answering, relaying and delivery. `gm-design-review` (core
`skills/gm-design-review`) is OGM's creator-review contract on top of it: when a round is due, what it shows, `gm review
post`, playable rounds, never blocking and verdicts. `roles.ts` maps it to every `game:<slug>` ticket and every
`phase:*` and `lane:creative` label; `gm-design-loop`, `gm-verify`, `gm-core` and the decision inventory point to it.

## Design skills by role

Each design track has one owning skill, inlined by its `role:*` label from `skills/gm-core/references/roles.md` (the
one table; `gm skills config` derives aiur's `by_label` from it): combat (`gm-combat`, `gm-game-feel`), progression
(`gm-progression`), setting (`gm-level-design`, `gm-map-inspiration`), concept (`gm-design-mock`, `gm-image-mock`),
sprite (`gm-sprite-animation`), ui (`gm-ui-hud`, `gm-input`), vfx (`gm-vfx`, `gm-performance`), 3d (`gm-3d`,
`gm-reference-qa`), audio (`gm-audio`, `gm-voiceover`), qa (`gm-qa`, `gm-playtest`). gm-core's "Load when…" table is
the one index of every skill; `gm-design-loop` and roles.md link to it rather than copying it. A rule lives in its
owner and others link to it (hit feedback: gm-game-feel; damage indicator and low-health screen: gm-ui-hud; sound
recipes: gm-audio; frame budget and pools: gm-performance; generation rights: gm-asset-variants Generation).
`.claude/skills/<gm-*>` entries are symlinks into `skills/`, except the Executor-only skills (`gm-asset-intake`,
`gm-pack-scout`, `gm-pack-watch`) and the `gm-verify` redirect. `gm-pack-watch` is the weekly owned-pack and
owned-artist watch: its run keeps state in `~/.local/state/ogm/pack-watch/` and hands its review cards to a
`build-lane:assets` ticket; `ogm-pack-watch.timer` (ops/systemd, Mondays 15:00Z) runs it through `ops/bin/ogm-pack-watch`
(a fresh headless Codex agent, Claude if Codex fails; no report raises an attention line).

## Mock-to-prototype gates

Kevin, 2026-12-05: "this mock -> prototype should be codified, not just in a skill", scoped the same day to "only
prototypes that have mocks already". Three checks apply only to work that has an approved mock or design source (dispatch
blocks; parity at merge and on the review card advises); every
other ticket dispatches, merges and is carded exactly as before.

1. **Dispatch:** `gm design gate <ticket>` holds a ticket marked `design:approved` (or a UI or design ticket at
   `phase:build`/`phase:polish`) until its `Design:` line and exported source are in the repository. Aiur's
   `design_required` hold does not call it yet (#2071).
2. **Merge (advisory):** og-local-ci runs `ops/patches/og-design-parity.sh` after the build steps
   ([install note](../ops/patches/og-design-parity.md)). For each screen with a `source` that the PR touches
   (`gm design changed`), `gm design parity` runs and its differences are logged; the PR stays green. A PR to a game with no design source runs
   nothing extra.
3. **Round (advisory):** the review card shows the parity sheets and any measured differences (#2059). Only a screen
   with no design source is held back.

Parity advises only (Kevin, 2026-12-08, #2154: "Advise only"); it was blocking before that.

## Core merge batches

The Executor can run [`executor/core-batch.sh`](../executor/core-batch.sh) from a trusted main checkout through
`ogm-ship-on-green.timer`. It selects ready core PRs with a green or pending `required` check, respects `hold-for-look`
and PC ownership, and orders the batch by the core queue. PC-owned PRs need an explicit `--include-pc` run. Declare
prerequisites in the PR's [Host steps checklist](../ops/patches/ship-on-green.md) for either core drain.

The runner merges the selected heads in order into a scratch checkout and validates the union of affected packages. It
bisects failures and reports an isolated failure against the PR head that produced it. The passing set gets one batch
PR on `executor/core-batch/<id>`. After GitHub's `required` check passes, the runner rechecks the member heads and
lands the tested batch head with a GitHub merge commit. The original PR heads are ancestors of that commit. The journal
ends each invocation with `exit=<n> core-batch <id>`.

The [Executor host instructions](../ops/patches/core-batch.md) cover installation, verification and rollback.

## Core updates for games

Core fixes reach open-games only on request: run `executor/core-bump-request.sh <ticket> [core-sha] [--game <slug>]...` on the Executor host; the default target is the stack main commit at the first pass. A skipped or unwanted pending request can be cleared with `executor/core-bump-request.sh --cancel`.

A request moves only the games it names. Write an open-games ticket as `open-games#<n>` and its `game:<slug>` labels name them. A request with no games is for game-agnostic core changes: it moves every game whose core closure changed, except the held games listed in `executor/held-games.txt`.

## App domains

`OGM_PUBLIC_APP_ORIGIN` in `~/.config/ogm/env/web.env` is the one app origin. Any other domain the Netlify site
answers on (an old name) goes in `OGM_APP_ALIAS_ORIGINS` in the same file, and
`apps/web/tools/deploy.sh` writes a `301!` from each alias to the app origin into `_redirects`. A player only ever runs
the app on the origin the services trust, so the games host's frame-ancestors, the API's auth origin and rooms CORS
(`OGM_APP_ORIGIN` in `games.env`, `api.env`, `rooms.env`) name that one origin; the deploy refuses to start when one of
them does not list it. After every upload, and before `ogm-qa-game-play` plays any game, `gm qa frame-check` frames a
game in WebKit on every app domain and fails on a refused frame or an alias that does not redirect (#1297). The bare
`makeopen.games` (and `www`) is the separate marketing site (`apps/site`, Netlify site `makeopen-site`), never an app
alias; the app is `weaver.makeopen.games` (Kevin, 2026-11-25).

Creator preferences are recorded in `preferences/`; use `gm prefs list` for applicable active entries and `gm prefs check` to find conflicts.
