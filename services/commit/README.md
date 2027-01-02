# Commit service

The only OGM process that writes to GitHub. The API sends it one operation at a time on
`POST http://127.0.0.1:$OGM_COMMIT_PORT/internal/commit` (loopback only, `Bearer $OGM_COMMIT_SERVICE_TOKEN`), and it
runs that operation as the OGM GitHub App: add a game's folder `games/<slug>/` in the instance repository from its
template, fold a design transaction onto `main`, fork, merge, tag a release, create a branch, restore one game's folder
from an earlier commit, file a bug report, or take a change made outside the studio (`src/ops/registry.ts`). Every operation is appended to
`$OGM_DATA_DIR/commit/audit.jsonl`.

Every game in an instance lives in ONE implementation repository (`OGM_INSTANCE_REPO`), under `games/<slug>/`; components
the instance's games share live under `packages/`. The service creates a repository only for a new game that is to have
[one of its own](#a-repository-for-each-new-game). A change for one game may touch
its own folder and a verified root lockfile update, and `packages/` only through a promotion the executor approved — the
`gameFolderRule` in `src/boundary/rules/game-folder.ts` enforces that boundary. A promotion never arrives as a pull request: the API folds it
onto `main` directly, so the PR check attributes each pull request to the one game whose folder it changes and refuses one
that spans folders or `packages/`.
When a game changes its package manifest, the PR may also update the root `pnpm-lock.yaml`: the check compares it with
the base, verifies that the importer matches the manifest, and rejects unrelated dependency or shared metadata changes.
New integrity values are checked against the public npm registry; if the registry is unavailable or a value cannot be
verified, the boundary refuses the lockfile. Existing games' resolved peer contexts must remain unchanged.

New Game prepares the instance package manifest from `vendor/core.json`, removes core-monorepo TypeScript references,
and commits the new root lockfile importer with the game. When the instance has no matching importer, the service
verifies the vendored archives against their inventory and runs the instance's pinned pnpm in an isolated temporary
workspace with scripts disabled. It adds the core set's version-keyed overrides to `pnpm-workspace.yaml` if needed.
The generated lockfile must preserve every existing game's dependency graph.

A game's folder stays fixed for the life of the game, so renaming a game never moves its history; release tags are
namespaced by the game's slug (`<slug>/v<version>`) so two games can each have v1.0.0. No production instance has per-game
`gm-<gameId>` repositories to migrate: the instance monorepo was the first layout that shipped, so there is nothing to
read read-only and no migration step. A fork still copies a folder from another repository when its source predates the
monorepo.

`set_visibility` no longer patches a repository: the instance repository's visibility belongs to the operator, so the
operation only runs the boundary checks and the API records the game's own setting. It refuses `public` for a game the
host ever [granted private files](../../docs/ops/external-game-release-proof.md#files-that-keep-a-game-private). A game's create opens a pull request as the bot and runs the same boundary rules inline.
A template create that updates the shared lockfile fast-forwards `main` to the gated commit, retrying on a changed base;
this keeps the lockfile and game folder atomic. Other creates use the pull request merge. The create's pull request is
not itself polled for an `ogm/boundary` check, so the operator's ruleset should exempt the App's game-folder writes.

## A repository for each new game

Off by default. With `OGM_NEW_GAME_OWN_REPOSITORY=true` in `api.env`, New Game asks for `create_game` with
`ownRepository`, and the game gets a private repository on the instance repository's account instead of a folder
(`src/ops/create-game-repository.ts`). QA test games stay in the shared repository.

A fork goes where its original can be built, whatever this setting says (`src/ops/fork-game.ts`): a folder of the shared
repository, or, when the original is imported or brings its own core, a private repository of its own made by the same
steps. That one gets the original's history up to the forked release over git (`src/copy-history.ts`), then one commit
with the game's id. Files in Git LFS are not copied. If GitHub Actions is off in the original, it is turned off in the
copy. A game made by someone else is refused unless the API says that its recorded terms allow copies
([`gm games terms`](../../docs/reference/cli.md#record-the-terms-of-a-game-made-by-someone-else)). When the boundary
refuses the fork, its repository is archived.

- The name is the game's slug, else `<slug>-game`, else `<slug>-game-2` and up. The repository's description is
  `Open Game Maker game <game id>`: the service changes no repository without exactly that text.
- Each step is written to `$OGM_DATA_DIR/commit/game-repositories/<game id>.json` and first looks at what GitHub already
  has, so a create that stopped anywhere continues with the same repository. If GitHub calls a name taken but shows no
  repository after an interrupted create, the service does not guess: the create fails until GitHub shows it.
- Deleting a game archives its repository, and relisting reopens it. The service has no operation that deletes one.

Before turning it on:

1. Run `gm games new-game-starter` (`--template game-3d@1` for the 3D template) from a checkout of core main. It pins that
   core commit, records it for the boundary and stores the files every new repository starts with. Run it again to start
   new games from a newer core.
2. Give the App **Administration** and **Workflows** read and write, and install it on **all repositories** of the
   account, so that it reaches a repository made a moment ago.
3. An organization needs nothing else: the App's installation creates the repository. GitHub lets no installation create
   one on a personal account, so there set `OGM_REPOSITORY_CREATE_TOKEN` to a token of that account's owner that may
   create repositories. Only `GET /user`, `POST /user/repos` and, for an import, the agent account's invitation
   `PUT /repos/{owner}/{repo}/collaborators/{username}` use it.
4. Let New Games that stopped halfway finish first. A retry after the switch starts in the other place.

It also runs the `ogm/boundary` check on pull requests in the instance repository (path, size, secret, PII, rights and
blocklist rules in `src/boundary/`), and the same checks gate any change to public visibility
(`src/publish-gate/gate.ts`). The host's
[file grants](../../docs/ops/external-game-release-proof.md#files-that-keep-a-game-private) can let exact files of one
private standalone game past the rights and street-address rules (`src/boundary/file-grants.ts`).

It runs as `ogm-commit.service`, installed by `ops/bin/ogm-host-setup.sh` and started through `ops/bin/ogm-run commit`.
Build it with `pnpm build`; until `services/commit/dist/index.js` exists the unit logs `PLACEHOLDER commit`.

## Source and changes from outside

Whoever may edit a game can open its source and hand in a change, with their own agent too (#4695). They need nothing of
GitHub, and no address or credential of it is in an answer. The API checks the rights and asks this service:

- `GET /internal/games/:gameId/source?originals=free|all` gives the game's files on `main` as a `.tar.gz`: `source.json`
  (the contract's `SourceManifest`), then each content under its git id. With `free`, which agents get, asset files stay
  here unless the game's lock pins them as free to pass on; the manifest marks those `withheld` (`src/source/`).
- `submit_change` builds the change on `main`, runs the check of a pull request on that commit, and only then opens the
  pull request from `change/<gameId>/<key>`, with a ticket. If the game's own files on `main` differ from the commit the
  change was made on, it answers with the new head and those files instead; other games' commits don't matter
  (`src/ops/submit-change.ts`). A change can't touch `.github/` or, in a shared repository, the root lockfile.
- `GET /internal/games/:gameId/changes/:n` gives the state of such a pull request and its checks. This service never
  merges one.

## GitHub App

Create it at `https://github.com/settings/apps/new` (or under the organization that will own the instance
repository), generate a private key, and install the App on the instance repository only — every game in the instance
lives there — plus the owner of `OGM_PLATFORM_ISSUE_REPO` for platform bug reports. Creators never connect GitHub
themselves. Webhook can stay inactive (see Events). For Connect GitHub, set the App's Setup URL to
`<app-origin>/connect/github` with Redirect on update ticked and **Request user authorization (OAuth) during
installation** ticked; GitHub then appends a `code` beside `installation_id` and the API asks
`POST /internal/installations/:id/ownership` which account that code proves the creator controls (`src/auth/installation-routes.ts`).
Put the App's client id and client secret in `ogm-commit.env` as `GITHUB_APP_CLIENT_ID` and
`GITHUB_APP_CLIENT_SECRET`. Without them the ownership route answers 503 and Connect GitHub cannot link an account,
so an installation id learned elsewhere is never enough to claim one. `GET /internal/installations/ownership` tells the
API so, and the app then says that connecting isn't available yet instead of offering it.

Repository permissions, each with the calls that need it:

| Permission | Access | Calls |
| --- | --- | --- |
| Contents | Read and write | git blobs, trees, commits (`src/ops/git-data.ts`); refs `POST /repos/{owner}/{repo}/git/refs` (`src/ops/create-game.ts`, `src/ops/create-branch.ts`, `src/ops/release.ts`, `src/ops/submit-change.ts`); move `main` or a game's branch `PATCH .../git/refs/{ref}` (`src/ops/create-game.ts`, `src/ops/fold-design.ts`, `src/ops/restore-game.ts`); tags `POST .../git/tags` (`src/ops/release.ts`); a retried release reads its existing tag `GET .../git/ref/{ref}`, `GET .../git/tags/{tag_sha}` (`src/ops/release.ts`); reads for the boundary check (`src/boundary/inputs.ts`) and a game's source, with `GET .../tarball/{ref}` for a large one (`src/source/game-source.ts`); push an import's history with git (`src/copy-history.ts`) |
| Pull requests | Read and write | open a game's pull request and merge it `POST .../pulls`, `PUT .../pulls/{pull_number}/merge` (`src/ops/create-game.ts`, `src/ops/merge.ts`); list open pulls, including the head-scoped list a retried create reuses (`src/ops/create-game.ts`, `src/boundary/poller.ts`); one pull (`src/ops/merge.ts`, `src/boundary/inputs.ts`); its files (`src/boundary/inputs.ts`); open, read and update a change from outside (`src/ops/submit-change.ts`) |
| Checks | Read and write | read `ogm/boundary` runs (`src/boundary/check-run.ts:54`); create them (`src/boundary/check-run.ts:91`); every check of a change from outside (`src/source/change-state.ts`) |
| Issues | Read and write | platform bug reports and per-game reports `POST /repos/{owner}/{repo}/issues` (`src/ops/file-issue.ts`); a game's label `POST /repos/{owner}/{repo}/labels` (`src/ops/create-game.ts`); the ticket of a change `GET .../issues/{issue_number}` (`src/ops/submit-change.ts`) |
| Administration | Read and write | only for [a repository for each new game](#a-repository-for-each-new-game) and forks and [imports by name](../../docs/reference/external-game-import.md#import-by-name) that get one: `GET` and `PUT /repos/{owner}/{repo}/actions/permissions`, `POST /orgs/{org}/repos`, `POST /repos/{owner}/{repo}/branches/{branch}/rename` (`src/ops/create-game-repository.ts`), `PUT /repos/{owner}/{repo}/collaborators/{username}` in an organization (`src/ops/import-game-repository.ts`), `PATCH /repos/{owner}/{repo}` (`src/ops/archive-game-repository.ts`) |
| Workflows | Read and write | only for the same repositories: the first commit or the copied history, an import's too, can hold `.github/workflows/` |
| Metadata | Read | mandatory; GitHub requires it for every other permission. Finding public repositories to import, `GET /search/repositories` and `GET /repos/{owner}/{repo}` (`src/public-repositories.ts`), needs no other. |

No other organization or account permissions: the service never changes a repository's visibility, because that of the
instance repository belongs to the operator. `GET /app/installations`,
`GET /app/installations/{installation_id}`, `GET /repos/{owner}/{repo}/installation` and `GET /app` are signed with the App's JWT and need none
(`src/auth/app.ts`). The ownership proof's `POST https://github.com/login/oauth/access_token` and
`GET https://api.github.com/user/installations` need no App permission either: they act as the authorizing user
(`src/auth/app.ts`, `src/auth/installation-user.ts`).

### Events

Optional. With a webhook secret set, `POST /internal/github/webhook` accepts `pull_request` events (`opened`,
`synchronize`, `reopened`) and starts a boundary check (`src/boundary/webhook.ts:77`, `:84`). The service binds to
loopback, so GitHub reaches it only if you route that path to it yourself. Without it, the poller checks open pulls in
active repos every 60 seconds (`src/boundary/poller.ts:87`).

### Installation id

Not configured. For each owner the service lists the App's installations, picks the one whose account login matches
the owner (case-insensitive), and caches it for 10 minutes; installation tokens are cached until 5 minutes before they
expire, or until a repository the token can't reach yet is asked for (`src/auth/app.ts`,
`src/auth/installation-token.ts`). An owner without an installation fails the operation with
`GitHub App is not installed for <owner>`. `GITHUB_APP_INSTALLATION_ID` in `.env.example` is read by nothing.

## Env

`~/.config/ogm/env/ogm-commit.env` (mode 0600). The unit reads that name, not `commit.env`, so copy the example
instead of running `ogm-env-init commit`. `gm publish --check` and `gm games split` read `commit.env` when this file
does not exist:

```sh
install -m 600 services/commit/ops/ogm-commit.env.example ~/.config/ogm/env/ogm-commit.env
```

| Name | Value |
| --- | --- |
| `OGM_COMMIT_PORT` | loopback port, `4301` |
| `OGM_COMMIT_SERVICE_TOKEN` | shared with `api.env`, at least 32 bytes |
| `OGM_INTERNAL_TOKEN` | shared with `api.env` |
| `OGM_DATA_DIR` | absolute path, same as `api.env` |
| `OGM_BLOCKLIST_FILE` | optional, defaults to `$OGM_DATA_DIR/blocklist.txt` |
| `OGM_ASSETS_ROOT` | optional at startup; required for vendored-file and derivative checks against the complete host asset library |
| `OGM_API_INTERNAL_URL` | `http://127.0.0.1:<OGM_API_PORT>` |
| `OGM_PLATFORM_ISSUE_REPO` | `owner/repo` that receives bug reports; the App must be installed on its owner |
| `GITHUB_APP_ID` | the App id |
| `GITHUB_APP_PRIVATE_KEY_PATH` | absolute path to the PEM, mode 0600, outside the repo |
| `GITHUB_APP_CLIENT_ID` | the App's OAuth client id; set with the secret to accept GitHub connections |
| `GITHUB_APP_CLIENT_SECRET` | the App's OAuth client secret; exchanged for the user token that proves ownership |
| `OGM_GITHUB_WEBHOOK_SECRET` | optional, see Events |
| `OGM_BUILDER_BOT_LOGIN` | same as `api.env`; invited to the instance repository with push |
| `OGM_REPOSITORY_CREATE_TOKEN` | optional; a personal account's token that may create repositories, see [above](#a-repository-for-each-new-game) |

Existing installations must add `OGM_ASSETS_ROOT` to `ogm-commit.env` and restart the unit before publishing games
with vendored assets. It must point to the complete host library. A game may commit an `assets.inventory.json` generated
with `gm assets inventory`; one whose packs do not match the library, or that lacks a pack in the lock, is refused, and
the game's own changed files are still compared with the whole library. Without one, a release compares the game's
own files with the library itself, and an editor save that touches no asset file (`src/boundary/asset-free-save.ts`)
checks the rights of what those files were made from against current cards. Any other commit check of a game with
vendored assets is then refused.

### Shared tokens

`OGM_COMMIT_SERVICE_TOKEN` and `OGM_INTERNAL_TOKEN` must be byte-identical in `api.env` and `ogm-commit.env`. The
first authenticates the API to this service and this service's repo lookups back to the API (`src/server.ts:95`,
`src/repo-resolver.ts:21`); the second authenticates boundary reads from the API's `/internal/games/*` routes with
`X-Ogm-Service: commit` (`src/boundary/api-client.ts:38`). `ogm-env-init api` generates both; copy the values into
`ogm-commit.env` without printing them, then restart both units.
