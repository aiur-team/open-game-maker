---
title: 'refactor: Remove the family concept (player, maker, admin; per-game access)'
type: refactor
status: active
date: 2026-12-09
ticket: core#2270 (follows core#2269)
---

# Remove the family concept

## Overview

OGM groups accounts into families. A family decides which listed games a creator sees, who manages members, how
budgets and analytics are scoped, and which delisted games stay reachable. Kevin removed the concept on 2026-12-09
after Blobs was hidden from his own creator account (core#2269): it sat in a family but was only reachable through
the separate player catalogue.

This plan replaces families with three account types and per-game access, then removes every family table, column,
route, field and string.

---

## Decided model

Kevin, 2026-12-09 19:38Z (review note on core#2269), decided, not proposed:

> remove the concept of family members from OGM, there's just these types of users: 1. player (cannot edit)
> 2. maker (can create + edit), 3. admin (sees everything and can do everything)

| Account type | Source | Can |
|---|---|---|
| player | allow list `player` | See and play every listed game, plus private games the owner opened to them. Never edits or creates. |
| maker | allow list `maker` | Everything a player can, plus create games and edit their own games and games whose owner set them to Edit. |
| admin | allow list `admin` | See, play and edit every game, including private and delisted ones; every admin action. |

The allow list already stores exactly these three roles (`allowed_users.role`); it becomes the only source of an
account's type. `family_members.capability` and `role` go away. `qa` stays as an internal test-harness role (not a
person; read-only, as today), and the `OGM_MAINTAINER_EMAILS` break-glass role is folded into admin (identical
rights once admin does everything).

Game visibility:

| Game | Who sees the tile | Who plays |
|---|---|---|
| listed, released | every signed-in account | every signed-in account |
| private, released | owner, admin, per-game Play/Edit access, accepted play invites | same |
| coming_soon (listed or private) | every signed-in account sees a Coming soon tile (unchanged) | owner, admin, per-game Play/Edit access, accepted play invites |
| delisted | owner and admin only | owner and admin only |
| per-game `hide` | never for that account (unchanged) | never |

---

## Problem Frame

Current rules (from the code on main @ 004bd7c62):

- `listGames` (`services/api/src/games/games.ts`) shows a creator the family's listed games plus grants; a creator in
  another family never sees a listed game. `listPlayerGames` shows players a hand-kept catalogue
  (`app_meta player_catalogue:games`, core#1533) instead of `listed`.
- `@ogm/policy` `authorize` denies `cross_family` for any game outside the actor's family unless a grant applies, and
  makes a player's play depend on the catalogue (`hasGameAccess`).
- `isCurrentGameEditor` and `artifacts/grants.ts` require the owner to still be a creator member of the game's family.
- A maker without a family cannot create a game (`createGameRow` needs a `familyId`).
- Budgets (`family_budget_settings`, `allowances`, `budget_ledger`), jobs, drafts, abuse flags and analytics events are
  keyed by `family_id`; admin Members and member invitations manage the family roster.

Prod data (read-only, 2026-12-09 19:45Z): two families (`Weaver QA` with every real account, `QA`); six games, all in
`Weaver QA`; catalogue = Goblin Cellar, Blobs, RestoreBound, Dusk Helm.

---

## Requirements Trace

- R1. Every signed-in account (player or maker) sees and plays every listed, released game. (Blobs, Goblin Cellar.)
- R2. A maker's own games stay theirs: only the owner, admin and per-game Edit access edit them.
- R3. Private games are visible only to owner, admin and per-game access/invites. Dusk Helm stays private.
- R4. RestoreBound stays not playable by others (coming_soon) and unshared until 2026-12-25.
- R5. No family table, column, route, contract field, UI string or QA role remains.
- R6. Budgets, analytics and saves are keyed by user and game (saves already are).
- R7. Agents never invite or grant; no step adds access rows for anyone.
- R8. Prod DB backed up (timestamped copy + integrity check) before any migration.
- R9. Each child ends with a prod check at phone size as Kevin's kevinweaver2 account and as a plain player.

---

## Inventory

`family` appears in about 340 code files; most hits in `packages/asset-cards`, `apps/web/src/routes/new`, `skills/`
and `scripts/assets` are style or font families and are out of scope. Account-family use:

| Area | Files | Replacement |
|---|---|---|
| DB schema | `packages/db/src/schema/accounts.ts` (`families`, `family_members`, `games.family_id`, `invitations.family_id`), `budget.ts` (`family_budget_settings`, `allowances`, `budget_ledger`), `draft-budget.ts`, `analytics.ts` (`activity_events`), `jobs.ts`, `game-drafts.ts`, `game-abuse-flags.ts` | One migration drops both tables and every `family_id`; `family_budget_settings` becomes a single-row `budget_settings`; `allowances` keyed by `user_id`; member invitations removed (`kind` = play, room). |
| Policy | `packages/policy/src/{authorize,types}.ts` + tests | `Actor` loses `familyId`, `Resource` loses `familyId`/`targetRole`/`inviteKind: member`; no `cross_family`; admin allowed every action. |
| Principal | `services/api/src/auth/principal.ts`, `ws-token.ts`, `auth/routes.ts`, `auth/allow-list.ts`, `packages/contracts` `Principal` | Capability from the allow list only; no membership lookup or recovery; ws token claims drop `familyId`. |
| Games | `games/{games,authorize,access-batch,player-catalogue,routes,register}.ts` | One `listGames(principal)` for every account; catalogue deleted; `findGameForFamily`/`requireGameFamilyVisibility` replaced by owner/admin/access checks. |
| Accounts/admin | `accounts/{families,routes}.ts`, `admin/{family,routes,shapes}.ts`, `users/routes.ts`, `invites/*` | `/families*` routes, admin Members and member invites deleted; admin Users (allow list) is the account screen; `/me` drops `family`. |
| Budget/jobs | `budget/*`, `jobs/{admission,scheduler,spend-cap,controls,routes,repo}.ts`, `energy/source.ts`, `game-drafts/routes.ts`, `new-game/drafts.ts` | Instance-wide platform cap and defaults; per-user allowance and day totals. |
| Analytics | `analytics/*`, `creator-analytics/routes.ts`, `reports/*` | Admin reads instance-wide; owners read their own games (core#2218 scoping becomes game + user). |
| Artifacts | `artifacts/{grants,authorized-grant}.ts` | Editor = owner with maker capability, admin, or Edit access. |
| QA API | `qa/{account,health-account,state,voice,unprovisioned-games}.ts` | QA state keeps `userId` + role; health roles `qa`, `owner`, `player` (the `family` role is deleted). |
| Other API | `voice/*`, `rooms/rooms.ts`, `commands/*`, `build-chat/*`, `executor-thread/routes.ts`, `operator/*`, `commit-boundary/routes.ts`, `blobs/report-access.ts`, `achievements`, `previews`, `forks`, `releases`, `saves`, `scope`, `design`, `credits`, `github`, `internal`, `app/{events,registry}.ts` | Mechanical: drop the `familyId` argument; scope by game or user. |
| Contracts | `packages/contracts/src/{api,budget,jobs,scope,saves,...}.ts`, `schemas/*.json`, fixtures | Drop `familyId` fields; regenerate schemas and fixtures. |
| Web | `apps/web/src/routes/games/types.ts`, `admin/{types,api,Members,Invites}.tsx`, `join/route.tsx`, `game/GameScreen.tsx`, `game-link`, test fixtures, `e2e/*` | Drop `familyId` from types; remove the Members tab and member invites; join handles play and room invites only. No new UI. |
| Ops/QA tooling | `ops/bin/{ogm-qa-game-health.ts,ogm-qa-health-sessions,ogm-qa-game-play}`, `ops/test/{qa-game-health,qa-health-sessions,qa-signin}.sh`, `packages/gm-cli/src/qa-health-check.ts` + tests | Drop the family session and the member-invite sign-in path. |
| Docs | `services/api/README.md`, `apps/site/content/docs`, `packages/contracts/README.md`, `skills/gm-new-game`, `docs/plans/2026-11-30-qa-launch/family-concept.md` (marked superseded) | Rewrite to player/maker/admin. |
| Games host | `services/games-host` | No family coupling (one test fixture string); artifact grants live in the API row above. |

---

## Key Technical Decisions

- **Behaviour first, removal second.** The access change is small and fixes what Kevin sees; the schema/code removal
  touches ~80 API files and ~150 tests. Shipping the behaviour first gets Blobs and Goblin Cellar to every account
  within the hour and keeps the big mechanical PR free of product decisions.
- **`listed` replaces the player catalogue.** One rule for every account. The catalogue held Dusk Helm and RestoreBound,
  which let player accounts without per-game access play them before release; under the new rules they cannot (R3, R4).
  That narrows who can play a private game, so it gets a review card first (below).
- **Coming-soon tiles unchanged.** Every account already sees a Coming soon tile for coming_soon games; keeping it
  avoids a second visibility change. Only play is gated.
- **Admin does everything** (Kevin). Today only the owner edits; its.everdred (admin) owns every game but QA Review,
  so the only new reach is the QA fixture game.
- **No backwards compatibility.** Fields and routes are removed, not deprecated; web and API ship together in the
  removal PR so the app never reads a field the API dropped.
- **No access rows are written.** Existing `game_access` and `game_grants` rows stay as they are; nothing is added.

### Review card (who can play a private game)

Staged in `assets-local/review/pr-looks/core-2270-family/` before the behaviour PR merges. Today the two QA player
test accounts reach Dusk Helm and RestoreBound through the catalogue; after the change only the owner, admin and
accounts Kevin gave per-game access (one family player has it for both) can. Options: A ship it (default, matches
"Dusk Helm private" and "RestoreBound unshared"), B Kevin adds the QA players himself in each game's access screen.
The default ships meanwhile; B needs no code.

---

## Implementation Units (child tickets)

- [ ] U1. **Access by account type and listing** (child: API behaviour)

**Goal:** R1–R4, R7 without schema changes. `family_id` stays in the data but no access decision reads it.

**Files:** `packages/policy/src/authorize.ts`, `packages/policy/test/*`; `services/api/src/games/{games,authorize,access-batch,player-catalogue,routes}.ts`; `services/api/src/auth/principal.ts`; `services/api/src/artifacts/grants.ts`; `services/api/src/releases/routes.ts`; tests `services/api/test/{games,player-owned-game,game-access,principal-session,artifact-access}.test.ts`.

**Approach:** capability from the allow list only (`maker`→creator, `player`→player); delete the catalogue and
`listPlayerGames`; `listGames` = listed released ∪ coming_soon tiles ∪ owned ∪ Play/Edit access ∪ grants/early access
∪ everything for admin, minus `hide` and minus delisted unless owner/admin; policy drops `cross_family` and the
player catalogue grant, admin allowed every action; editor = owner with creator capability, admin, or Edit access.

**Test scenarios:**
- Maker in no family lists and plays a listed released game of another owner (the core#2269 case).
- Player with no access lists and plays a listed released game; cannot edit it (403).
- Player with no access sees the Coming soon tile of a coming_soon game but play is 403 `coming_soon`.
- Private released game: invisible and 404 for a maker or player without access; visible for owner, admin, Play access.
- Admin lists, plays and edits a private game owned by someone else.
- Delisted game: owner and admin only.
- `hide` access still hides a listed game from that account.
- Player catalogue key present in `app_meta` has no effect.

**Verification:** prod `GET /api/v1/games` as kevinweaver2 and as a plain player includes Blobs and Goblin Cellar with
`canPlay`; Dusk Helm/RestoreBound/House of Loki not playable for either; phone-size stills of the games screen.

- [ ] U2. **Drop family tables, columns, routes and fields** (child: DB + API + contracts + web consumers)

**Dependencies:** U1.

**Files:** one new migration in `packages/db/migrations` (+ journal, snapshot via drizzle-kit), schema files above,
`packages/contracts`, every API file in the inventory, `apps/web` consumers, their tests.

**Approach:** migration drops `families`, `family_members`, `invitations` member rows and `family_id` columns; rebuilds
budget tables per user / single settings row (carrying `Weaver QA`'s settings and allowances over); deletes
`/families*`, admin Members and member invites; `/me` drops `family`; `Principal`/`Actor`/ws token drop `familyId`.

**Test scenarios:**
- Migration on a copy of a family-shaped DB keeps every game, grant, access row, allowance and ledger total; foreign
  key check clean; `family` absent from `sqlite_master`.
- Budget admission: per-user allowance and instance platform cap enforce as before for one user and across users.
- Analytics admin read returns instance-wide events; an owner reads only their own game's.
- Web admin renders without the Members tab; join accepts play and room invites; a member-invite link 404s.

**Verification:** prod DB backed up and integrity-checked before deploy; after deploy the same prod checks as U1, plus
admin screen and a budgeted job on a phone-size session.

- [ ] U3. **QA tooling and docs** (child)

**Dependencies:** U2.

**Files:** `ops/bin/*qa*`, `ops/test/qa-*.sh`, `packages/gm-cli/src/qa-health-check.ts` + tests, docs in the inventory.

**Approach:** health sessions `qa`/`owner`/`player` only; qa-signin without member invites; docs rewritten to the
three account types; `docs/plans/2026-11-30-qa-launch/family-concept.md` marked superseded.

**Test scenarios:** `ops/test/qa-health-sessions.sh` provisions owner + player sessions and no family session;
`qa-signin.sh` signs in without an invitation; `git grep -i "family"` on account code returns no hit.

**Verification:** next hourly game-health run passes on Blobs and Goblin Cellar.

---

## Risks

| Risk | Mitigation |
|---|---|
| Removal PR misses a family read and a route 500s | Typecheck catches dropped fields; full API suite on the PC; prod smoke of games, play, admin, a job. |
| Budget rebuild loses a configured allowance or cap | Migration test with prod-shaped data; DB backup restores in one copy. |
| API deploys ahead of web | Web consumers change in the same PR; no field the web needs is removed before its replacement exists. |
| A private game leaks | Tests for every row of the visibility table; review card before the behaviour change; prod check as a plain player. |

## Scope boundaries

- No new UI or copy; screens only lose family surfaces.
- No allow-list changes (who is maker/admin stays Kevin's call; kevinweaver2 stays maker unless he changes it).
- Style and font "families" are unrelated and untouched.
