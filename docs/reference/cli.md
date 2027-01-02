# `gm` command reference

`gm` is the offline-safe command line used inside Game Maker repositories. Run `gm help` for the commands a
developer uses, `gm help studio` for the rest, and `gm help <command>` for flags.

## Start a game on your own machine

```text
gm start [<folder>] [--engine 3d|2d|multiplayer]
```

For a developer without a studio. It needs the [released `gm`](../ops/core-packages.md#the-install-file-works-before-npm-does),
which carries the packages a game installs. It makes the game as a repository of its own, or opens the one that is there,
installs the skills and prints the next steps. `gm help` lists what such a developer uses; `gm help studio` lists the rest.

## Sign in to an app

```text
gm login [--app <address>] [--wait] [--for-cloud] [--key]
gm whoami [--json]
gm logout
```

`gm login` prints a link and a code and returns; `gm login --wait` finishes once the person approved. One sign-in serves
every agent of that user on the computer, with exactly the person's rights. The credential is in the system keychain
(`security` on macOS, `secret-tool` on Linux) or, without one, in `~/.config/ogm/agent/credential.json`, which only the user
can read. Each use renews it. `gm login --for-cloud` makes a separate one, shown once and not kept: store it in the cloud
service as the secret `OGM_AGENT_TOKEN`, with the address of the app as `OGM_APP_ORIGIN`. Where these are set, they win over
the computer's own sign-in. `gm login --key` stores an access key that the person made in the app, in Settings > Agents >
Connect an agent, instead of showing a link: it reads the key from standard input, or asks for it without showing it,
and takes none as an argument. It is the same credential, starts with `oga1.`, and also works as `OGM_AGENT_TOKEN`. A sign-in
that works already is kept. The person ends each of these in Settings > Agents. An app allows this once `OGM_AGENT_SIGN_IN` is on.

These commands never use a studio's internal token, and the studio's commands never use this sign-in.

## Tickets, chat and reviews of the app

```text
gm work list [--game <game>]
gm work read <ticket> [--game <game>]
gm work claim <ticket> [--game <game>]
gm work start <ticket> [--game <game>] [--max-bytes <n>]
gm work update <ticket> --percent <n> --reason "<text>" [--game <game>]
gm work finish <ticket> [--game <game>]
gm chat read <game>
gm chat send <game> "<text>" [--ticket <number>]
gm review ask <ticket> --question "<text>" --option "<label>[=<picture>]"... [--recommend <n>] [--many] [--blocking]
gm review answer <ticket> <id> [--game <game>] [--wait <seconds>]
gm inbox [--all] [--read <id>]
```

They need `gm login` and act with the user's rights; `<game>` is the short name that `gm whoami` shows. `--game` is needed
only when two games have a ticket of that number, or the ticket is closed.

- `claim` takes a ticket that waits. The labels `agent:in-progress` and `worker:external` then keep the studio's launcher
  and `gm work ingest` away from it. The claim belongs to the sign-in, so all agents on a computer share it. A ticket that
  somebody has, or that is on hold, is refused. Only its holder may `update` or `finish` it. `finish` closes it as completed
  and publishes nothing. There are no claims while aiur hands out the tickets.
- `start` prints the same text as `gm skills preload`, for the labels the app gives. Pass it on to the subagent that does
  the ticket.
- `review ask` puts a question among the requests of the instance's owner, who answers it as any other. Give every option
  a png, jpg or webp, or none. `review answer` prints the answer; it exits 3 while there is none, and 4 when the owner
  dismissed the question or the ticket was finished.
- `inbox` marks nothing as read by itself: the notifications are the person's.

## Hand in a new game

```text
gm new submit <plan.json> [--choices <choices.json>] [--json]
```

After `gm login`, it hands in the plan that an agent agreed with its owner. The plan is `scope.agreed.v1` and the choices are
`scope.choices.v1`, the same as in New Game ([examples](../../skills/gm-new-game/references/hand-in.md)). The app then makes
the game as it does for any other: it decides the quota, the name, the rights and the repository, and files the request and
one ticket for each ticket of the plan. A plan holds up to 200 of them, and one may also wait for a ticket outside the plan
(`#12`, `owner/name#12`). The command writes the draft's `session_id` into the plan file. To revise the plan,
edit that file, add one to `revision` and run the command again; it needs no choices then. Running it again unchanged goes
on where a lost connection stopped it.

The job has `worker: external` and its tickets carry the label `worker:external`: they never enter the studio's queue, and
they use none of its slots or budget. If the app refuses, the command prints the app's reason and exits with 1.

## Plan more work on a game that exists

```text
gm plan submit <game> <plan.json> [--json]
```

After `gm login`, for the game's owner or an administrator. The steps then stand in the game's Build order.

```json
{
  "title": "The pond",
  "summary": "A pond with a boat.",
  "scope": { "included": ["one pond"], "excluded": ["fishing"] },
  "complexity": 2,
  "tickets": [
    { "key": "light", "issue": 12, "dependsOn": [] },
    {
      "key": "boat",
      "title": "Add a boat",
      "skills": ["gm-core"],
      "dependsOn": ["light"],
      "acceptanceCriteria": ["The player can cross the pond."]
    }
  ]
}
```

- A step with `issue` points at a ticket that the game has already, open or closed. It gives only its key, that number and
  what it waits for. No ticket is filed for it, and its own is not changed.
- Every other step gets a ticket, and the plan gets a parent ticket. All of them carry `worker:external`: handing in a plan
  starts nothing, and nobody can put one of these tickets into the studio's queue.
- A plan never changes. Handing in the same one again changes nothing and lists the number of each step's ticket. A changed
  one is a new plan beside it, so point its steps at the tickets they have by then, or they get second ones.
- The tickets can be read by others: write no names, addresses or private words in the plan.

## Change a game that exists, from outside

```text
gm game open [<game>] [--dir <folder>]
gm change submit --title "<what changed>" [--description "<text>"] [--ticket <number>] [--change <number>]
gm change status [<change>] [--game <game>]
```

After `gm login`, for whoever may edit the game. No git address or credential is part of it: the source comes over the API,
and the app makes a pull request of the change, with the same checks as any other.

- `game open` writes the game into a new folder, as a git repository of its own without a remote. Originals whose licence
  keeps them at the studio are named and missing. A game that shares its repository with others lies in `games/<game>` of
  that folder; around it are the workspace files and the packages this `gm` carries, so that `pnpm install` works there. They
  can be another version than the studio's, and are never handed in.
- `change submit` hands in every file that differs from the opened source, committed or not, except what `.gitignore`
  leaves out and `node_modules`, `dist`, `.gm`, `.env` and the skills `gm` installs. One change has at most 2,000 files and
  about 36 MB. Without `--ticket` it gets a ticket of its own. Run again in the same folder it replaces its change while that
  is open; `--change` names one from another folder. If the app refuses it, the command prints the reasons and exits with 1.
- When main moved, `submit` names the files that changed there and exits with 1. `gm game open` in the folder then commits
  your work there and merges main into it. It exits with 1 where both sides changed a file; put the two versions together,
  `git add` the file and submit.
- For a game that isn't yours and that you have a copy of, the app can ask for the change in that copy instead. `submit`
  then exits with 1 and prints the commands that open the copy in a folder of its own and bring your work there, merged by
  git. Submit it there. Once that change is merged, offer it to the original on the copy's Forks page.
- `change status` exits with 0 when all checks passed or it was merged, 1 when a check failed or main moved, 3 while checks
  run and 4 when it was closed. It is not merged by `gm`.

## Initialize an instance repository

```text
gm instance init <dir>
```

The destination must be empty. The command creates one pnpm workspace with `games/*` and `packages/*`, root scripts,
asset-reference-only ignore rules, and CI that typechecks, tests, and builds the packages changed by a pull request.

## Set up the instance's repository

```text
gm instance setup [--app <address>] [--name <name>] [--org <organization>] [--dir <dir>] [--use-existing]
gm instance connect [--app <address>] [--name <name>] [--org <organization>] [--dir <dir>]
```

`setup` makes the instance's private repository on GitHub from the files `instance init` writes, uploads them to `main`
and writes `OGM_INSTANCE_REPO` to `api.env`. It uses the account signed in to `gh`, or the organization in `--org`. The
name comes from the app's address, `--app` or `OGM_APP_ORIGIN`: `https://play.example.com` gives `play-example-com`, and
a port is part of it. An address of this computer only, such as `localhost`, needs `--name`. When `api.env` names a
repository, that name is kept. The local copy is `~/games/<name>`, or `--dir`.

- A second run changes nothing and says so. After a stop halfway it goes on with the same repository, which it knows by
  the description `Open Game Maker instance <host>` and its local copy. Without that copy it names the repository it
  found and goes on only with `--use-existing`.
- It refuses, with exit 2, when `api.env` names another repository, when something else has the name, and when `gh` may
  not do it: then it names the missing permission and how to get it. `gh` needs the scopes `repo` and `workflow`.
- Without `gh` or without a sign-in it makes the local copy only and exits with 0. After `gh auth login`,
  `gm instance connect` uploads that copy with everything committed there since.
- Restart `ogm-api` after `OGM_INSTANCE_REPO` was written.

## Add a game

```text
gm new <game-2d|game-3d|game-multiplayer> <slug> [--family <id>] [--set <id> [--instance <owner/name>]] [--pov <id>]
```

`gm new --pov` accepts pack camera names (`isometric`, `top-down`, `third-person`, `first-person`) and writes the matching SDK point-of-view ID to the game lock. A generic `3d` tag defaults to `follow`; `undetermined` leaves the point of view unset.

Run the command inside an initialized instance repository. It creates `games/<slug>/`, gives the game a unique
`@game/<slug>` workspace package name, copies the scaffold-only engine template, records the creation choices in
`gm.lock.json` and writes `AGENTS.md` and a `CLAUDE.md` that imports it. Skills are supplied by the platform to workers. It does not install
packages or add game entities. Install afterward from the instance repository with `pnpm install --offline`; that
refreshes the instance `pnpm-lock.yaml`, so commit the result because CI installs with `--frozen-lockfile`.

`--family` must name a family id from `packages/asset-cards/data/style-families.json`, the registry `gm assets search`
reads. A set id (for example `limezu-modern`) is refused with its family named; sets stay nested under their family.
`--set` must name a set in that registry and, when `--family` is present, belong to the chosen family. It records the
set in `gm.lock.json` and pins the exact `@gm/pack-<set>` version.

When the operator names the instance's [shared repository](#shared-packages-of-an-instance), with `--instance` or
`OGM_SHARED_REPO`, `gm new --set` asks it first. An adapter there wins over core's of the same name: the command builds
it from that repository's main, vendors it in the game and records it on this host, as `gm games instance-pin --add`
does. A set that only the instance knows needs no entry in the registry, but needs its skill in the shared repository
(`skills/gm-set-<set>/SKILL.md`). A set the shared repository does not have comes from core. Nothing in the games
repository can choose the shared repository. Without one, nothing changes.

## Import an external game

`gm games import <github-url> --slug <slug> --dry-run --json` inspects the pinned source and saves a local plan. On the
Executor host, `gm games import --apply <plan-id> --rights <file> --host <file>` starts the reviewed private draft.
Use `gm games import --resume <run-id> --host <file>` to continue and `gm games import-status --run <run-id> --json`
to read the progress and receipts. See the [private import and host setup steps](external-game-import.md).

`gm games import --recipe <file> --owner <github-owner> --checkout <new-path>` forks a pinned external repository.
`gm games supported [<game-id>] --catalog <file>` lists or inspects supported releases from an authenticated catalog
export. Add `--catalog <file> --entry <game-id> --release <version>` to `gm games import` to check the selected
release's recipe digest and upstream pin before forking. See [the catalog reference](supported-games.md).
`gm games import-build --checkout <path> --sandbox <native-codex-binary>` runs the reviewed install/build recipe, and `gm games import-status
--checkout <path> --json` reports provenance and status. See [the import recipe reference](external-game-import.md)
for the schema, isolation and rights requirements, and registration steps.

## Prune failed game creates

```text
gm admin games prune-failed [--dry-run | --prune] [--api <url>]
```

Lists games whose latest commit audit records a refused or failed `create_game` before a repository could be resolved,
with no repository metadata or release. The default is a dry run; `--dry-run` makes that explicit. Pass `--prune` to
remove only those audited rows. The command uses the host's `OGM_INTERNAL_TOKEN` and
`OGM_API_PORT` from `api.env`; `--api` can select a loopback API explicitly.

## Live workspace prototype

Run `gm live-build` in the game folder after each change. It builds into a separate workspace generation and switches
the live pointer only after the build succeeds. A folder game that declares a `build:live` script gets that script
instead of `build`, for example to skip the typecheck. Keep every step that writes files the game loads: a clean checkout
doesn't have staged art. Standalone forks always run `build`. A signed-in reviewer can open
`/live/<slug>/<ticket>?scenario=<name>` on the app to play the latest completed generation.

## Preview an unmerged build

```text
gm preview [--ticket <number>] [--branch <id>] [--game <slug>] [--json]
```

From the game folder (or a sparse workspace with one game), build the current workspace and send it to the game's
review queue without changing the live build. Folder-game previews can include uncommitted edits; standalone fork
previews require a clean committed source so their recorded SHA identifies the reviewed work. Use `gm live-build` for
an uncommitted live iteration. The ticket defaults to the current agent ticket
or `aiur/<number>` branch; pass `--ticket` when neither is available. Worker preview uploads use a short-lived, ticket-and-game-scoped credential and the host relay; see the `gm-verify` skill for daemon hook setup. On the daemon host, `OGM_INTERNAL_URL` and
`OGM_HOOK_SECRET_FILE` provide the upload connection. A new upload for the same game and ticket replaces the review
request; the creator's verdict and optional note go back to that ticket. The game branch defaults to `main`; pass
`--branch <id>` for another game branch. For a standalone ticket filed by a game job, the server uses that job's
recorded branch. The conversation review card opens that exact draft; the editor canvas uses a preview when the branch
has no build yet.
For a standalone game, the worker credential supplies the registered slug; without one, pass `--game <slug>`.
If the repository root and a nested folder both appear to be games, the CLI refuses ambiguous folder-scoped commands;
run standalone preview and live-build from the repository root. `gm context` and `gm plan check --game` also refuse an
ambiguous named folder, and `gm work search` refuses when both root and folder decision inventories exist.
Standalone npm build recipes are described in the [operator runbook](../ops/runbook.md#standalone-npm-builds).

## Post a review round

```text
gm review post <submission.json> [--allow-long-clip] [--game <slug>] [--screen <id>]
gm review card-check <card.json> [--games-root <Open-Games checkout>]
```

In a configured worker workspace, the submission uses that ticket's scoped relay credential. For a standalone host
checkout without that credential, pass `--game <slug>` when the registered slug differs from the checkout directory.
For a live gameplay round, commit, run `gm live-build` and `gm preview`, then use a build media item with
`"ref": "live"` and its `"scenario"`. The card plays the preview build of that commit, also after the worker has
ended; without one the post is refused. A game with its OGM files in `ogm/` needs no preview and keeps the live link.

After applying clear notes from an unchecked Re-review verdict, run `gm review changed <ticket> <round-id-or-preview-id> <commit-sha> <pr-number>` from the ticket workspace. Keep the PR limited to those notes, include `Changed per notes: <round-id>` in its body, and reference only that ticket. The PR head must match the commit; the review settles after the PR merges. If the notes are ambiguous or Re-review was checked, post another round instead.

`gm review card-check` checks a staged PR-look card's creator quotes, response coverage and comparison evidence. The
host relay passes a trusted Open-Games checkout to resolve locked screens. `gm review post` checks comparison receipts
against its game inventory and uploads the matching stills first. The Executor confirms the responses answer Kevin's
requests before relaying the card.

Host merge tools use `gm review close-check <game> <ticket> <sha>` to confirm that review phases permit closure. A
ticket marked `Real-path proof required: <flow>` uses `Refs` in its PR. Before closing it, watch the recording from the
signed-in preview or phone and pass `--closing-comment <file>` to `gm review close-check`. The file must include
`Real-path proof: <HTTPS recording link>`. Use that same text in the closing comment.

A review Command can also be tied to the round with `gm decide --key <round-id> --choice-kind verdict` and the explicit
option IDs `approved`, `needs_work`, and `kill`, each carrying the same preview. Only the game owner's answer is applied to the round.

The JSON carries a stable UUID `id` (reuse it when retrying), the `track`, `phase`, `category` (`art`, `gameplay`,
or `sound`), owning `ticket`, commit `sha`, optional `prNumber`, and `media` array. Track definitions live in the
committed game directory at `review/tracks/<track>.json`, with the track `id`, `category`, and an ordered `phases` array.
Each phase has an `id` and literal `template`; the first can specify its existing `ticket`. The API records the owner
of later phases when approval creates their tickets. Gameplay submissions need
a `build` reference from `gm preview` and a `question`. Every `build` item names the `scenario` it reviews, one of
the game's `GameModule.scenarios`; `gm review post` refuses a build item without one, because the review card plays the
build from that moment. Each build item also carries a non-empty `notes` array with concise playtest observations.
Sound submissions after mock need a `clip` reference to a
MP4 containing video and audio, with `hasAudio: true`; sound mocks can also use an audio file. Clip refs must use
`file:` paths inside the workspace so their opening can be checked before upload. Clips are limited to 20 seconds;
use `--allow-long-clip` only when the ticket asks for more. Media entries use `kind` and `ref`.
Clip validation requires `ffmpeg` and `ffprobe` on the worker.
To compare against a concept, include one still with `role: "target"` alongside the submitted work. The review shows
the target and work side by side.

`gm look readability <image>` asks the look broker to score value separation, silhouette clarity, and palette
separation from 0 to 10. It exits successfully only when all three scores are at least 7 and stores local results under
`.gm-mock/readability/`.

## Build a bake-off card

`gm bakeoff table <folder> [--card <card.json>]` reads `<folder>/bakeoff.json` (`title`, `budget_usd`) and every
`<folder>/<arm>/arm.json` ([arm record](../../skills/gm-bake-off/references/arm-record.md)), then prints one metrics row
per arm (model, labelled tools, time, tokens, USD, trade-off) and the total-spend line. It exits 1 when an arm folder
has no record, a record misses a required field, or real spend passed the budget. `--card` writes the review card with
each arm's `card` outputs labelled by its metrics row; `--json` prints the records and the spend.

## Move a game to a repository of its own

```text
gm games split <slug> --repo <owner/name> [--apply] [--skip-build] [--source <checkout>] [--core <checkout>] [--out <dir>]
```

`gm games split` prepares a repository for a game that lives in `games/<slug>/` of a shared repository. It works in a
fresh clone and only reads the checkout. The game's folder becomes the root, `docs/<slug>/` stays, and both keep their
history without `review/` folders and media under `docs/`. It pins the same core commit, adds the standalone files the
game lacks, builds the old and the new layout, and reports the differences together with what needs work before the
move: imports from outside the folder, files the build leaves outside `dist/` and `generated/` (a release from a root
repository refuses them), open pull requests, credentials and library files anywhere in the history, and the release
gate's findings.

A dry run keeps only `<out>/<slug>-report.json`. `--apply` also keeps `<out>/<slug>/repo` and
`<out>/<slug>/repo-moves/<game-id>.json`. Neither pushes, creates a repository or changes the host.
The two builds run the game's own scripts with a release build's variables, but outside its sandbox.

The second file is the release commit map: every old main-line and released commit with its new id, and the commit that
set the repository up. Install it as `~/.config/ogm/repo-moves/<game-id>.json` before the game's registration moves.
`gm publish`, the API and the commit service then recognise the releases made before the move: an editor save can become
a release, and an older release can be restored or copied. Restoring one leaves `docs/`, `.github/`, `.aiur/`, `vendor/`
and the files that the set-up commit added or changed (such as `package.json`) as they are, so source that needs a
dependency removed since then has to be repaired before the next build. Finish open review promotions before the move:
their approved commits are not translated. The map is ignored while the game is registered at its old repository.

### Point the registration at the new repository

```text
gm games rebind <slug> --repo <owner/repo> --folder <games/slug|.> --checkout <path> --json > preview.json
gm games rebind <slug> --apply --plan preview.json [--allow-missing-access]
```

The first command changes nothing: it prints the move and checks what the new repository must give the platform:

1. **Issues for the API's GitHub identity** (`OGM_INTAKE_GITHUB_TOKEN`), or review rounds wait.
2. **Write access for the bot account** (`OGM_BUILDER_BOT_LOGIN`), which pushes branches and opens pull requests. An
   invitation that the account has not accepted does not count.
3. **The platform's GitHub App installed on the repository**, or commits and releases fail.

The preview names each one that is missing, and `--json` carries all three in `access` as `ok`, `missing` or `unknown`
(GitHub or the commit service did not answer). `--apply` checks again and refuses to move the game while any is
`missing`, unless you pass `--allow-missing-access`. An `unknown` one only warns.

## Give a game to another owner

```text
gm games owner <slug> --to <account id> [--api <url>]
```

On the studio host, `gm games owner` changes a game's owner and nothing else, on the studio and on production. It needs
no new version of the game. The new owner must be a maker or admin who has signed up, on both. The change is refused while
an operator publish or its release is open. Links to the game's files that the studio gave out stop working. Players'
access, saves and versions stay, and administrators keep the owner's rights. It uses the studio's `OGM_PROMOTION_TOKEN`.

```text
gm games owner <slug> --add <account id> [--api <url>]
gm games owner <slug> --remove <account id> [--api <url>]
```

`--add` makes an account a further owner: it may do everything the main owner may, except adding or removing owners.
Whoever starts work pays for it. The account must be a maker or admin who has signed up, and loses these rights while it
is not. `--remove` takes them away; the main owner can't be removed, only replaced with `--to`, which also ends the new
owner's entry as a further owner.

With `--to`, the command prints the owner before as the command that goes back, and always where production stands:

- `production has it`.
- `production does not have this game`: no version of it went there yet. Its first one brings the owners along.
- `this studio has no production server`.

Production goes first, because the studio copies owners from there every five minutes. When production says no
(`production_refused`, for example because the account is not a maker there) or does not answer
(`production_unreachable`), the studio is not changed and the command exits with 1. After `production_unreachable`, run
the same command again: production may have taken the change although its answer was lost. A repeated command changes
nothing.

## Record the terms of a game made by someone else

```text
gm games terms <slug> --copies <allowed|forbidden> --reason "<what the author says>" [--api <url>]
```

An imported game can't be forked until its author's terms are recorded. On the studio host, `gm games terms` records them:
`allowed` when the licence of the code and of every asset lets others copy the game, otherwise `forbidden`. Makers read
the reason of a forbidden game where they would fork it, so write it in plain words. Running the command again replaces
the terms. A fork takes the terms of its original. `forbidden` works for every game.

## Shared packages of an instance

An instance can keep what its games share, such as pack adapters, in one private repository of its own: a pnpm workspace
whose packages are named `@gm/<name>`. A game carries an exact copy, so it builds offline and a change in the shared
repository reaches it only through a pull request of that game.

```text
gm games instance-pin --instance <owner/name> --folder <games/slug|.> --add <@gm/name,...> [--at <commit>]
gm games instance-pin --instance <owner/name> --folder <games/slug|.> [--sha <game commit>]
gm games instance-update --instance <owner/name> --games <owner/name,...> [--hold <slug,...>] [--apply]
```

`--checkout <path>` names the checkout (default: the current directory); `.` is a game with its own repository.

- `instance-pin --add` builds the packages from the main of the shared repository in a disposable clone, writes
  `vendor/instance.json` and `vendor/instance/<sha12>/*.tgz` beside the game's `package.json`, and updates
  `package.json` and the lockfile. Name every shared package the game uses: the set replaces the one before. Commit the
  result. A package that core also offers keeps its name, so the game's source does not change.
  The lockfile is resolved in a private copy without the game's settings, hooks and package manager, so a game that
  nobody has checked cannot run code on the host.
- `instance-pin` without `--add` records this host's own build of the commit a game already pins, and exits 1 when the
  committed files differ.
- `instance-update` lists the games whose vendored code differs from the main of the shared repository. With `--apply`
  it opens one pull request for each. A game that already has an open update, closed this one, or is named in
  `--hold` is left alone.

Both write `~/.config/ogm/instance-pins/<sha256-of-vendor/instance.json>.json`. The pull request check,
`gm publish --check` and the release gate accept vendored instance packages only when every path, file mode and byte
equals such a record, and never in a public repository. Record on the host that runs the commit service.

A package holds code only: a build that would pack anything but JavaScript, types, JSON, CSS and Markdown is refused.
Its `dependencies` are exact npm versions; `@gm/sdk` and other shared packages are `peerDependencies`, which the game
must declare itself.

### Try a local change

```text
gm shared link <@gm/name> --from <checkout>
gm shared unlink
```

Run in the game's folder. `link` builds the package in a local checkout of its repository (the instance's or core) and
puts the result where the installed copy is, so the game and every package beside it use one copy with the game's own
engine. Run it again after each change. It writes only to `node_modules`, which git must ignore, and notes the link in
the checkout's git folder, so no commit can hold it.

Until `unlink`, `gm check`, `gm publish` (also `--check`) and `gm export` exit 2 in the whole checkout, for its other
games too, and a worker's workspace uploads no build. A new install does not end that. `unlink` puts the pinned packages
back and removes every game's `dist/`, which may hold the linked code. Previews such as `gm live-build` do show it, also
those made before `unlink`. A change that needs another dependency has to be merged and pinned.

## Publish a game

On the host of a studio. From any other machine see [below](#from-your-own-machine).

```text
gm publish <slug> [--sha <ref>] [--checkout <path>] [--api <url>]
```

`gm publish <slug> --check` checks the committed tree against the CLI source rules and hosted release boundary without
publishing. Findings, including asset-rights findings, fail the check; unavailable host policy causes a retry.
For a standalone game it also confirms every package in `pnpm-lock.yaml` with the npm registry, and accepts a vendored
core only after `gm games core-pin --checkout <path> [--sha <ref>]` has recorded this host's own build of it. See
[the release proof](../ops/external-game-release-proof.md#vendored-core-packages).
`gm games new-game-starter [--template <game-2d@1|game-3d@1>]` prepares and records the files New Game puts in
[a new game's own repository](../../services/commit/README.md#a-repository-for-each-new-game).
The instance's own shared packages in `vendor/instance/` need the same record from `gm games instance-pin`, in every
repository ([below](#shared-packages-of-an-instance)).
Some refusals of a private imported game's own files end with the kind of host grant that is missing. The operator can
[let exact files through](../ops/external-game-release-proof.md#files-that-keep-a-game-private), which keeps the game
private.

The game must provide a `test` script. The publisher runs it against the candidate build in the game's checkout;
a failed check prevents the upload. It records the source commit and check results for the Releases screen. Listed
games are eligible for automatic release, and private games keep their existing access. On a host with the release
gate enabled, the command stages the build and runs the production shell check before it advances the live pointer.
A confirmed game failure returns 1 and keeps the previous release live. An incomplete check returns 75 with the
candidate held for the host's retry timer. A staged candidate has no public Play link until it passes.
For `gm test`, the publisher retains the production artifact while building a separate test-mode smoke build; the test
script must use the default `dist` directory. Release numbers can skip after a failed or interrupted publication so an orphaned
tag cannot block the next release.

After a successful publish, `gm publish` checks merged PRs since the last reviewed build and posts one prototype review
for creator-visible changes. It captures the uploaded production snapshot with `gm qa playtest --all-modes --dist`.
When capture fails, it posts any stills that were produced and marks the clip unchecked. A missing `## Prototype review` section posts the
play link with “Limitations not stated” and reports the merged PRs that need review notes. If every PR says
`Prototype review: none`, no round is posted. The review links to the published build and carries current works,
limitations and eligible decision ids. When the merged PRs' Play links name a `scenario=`, the latest one rides on the
build, and the review card embeds that slice (`/g/<gameId>/play?build=<buildId>&scenario=<name>`) to play in place.

The publish host's `api.env` supplies `OGM_APP_ORIGIN` for the owner link. Set `OGM_PUBLISH_BUILD_TIMEOUT_MS` in that
file to change the production build deadline. It defaults to 1,800,000 milliseconds (30 minutes). A timed-out build
reports its deadline directly.

### From your own machine

```text
gm publish <slug> [--checkout <game folder>] [--dry-run]
gm publish <slug> --build <id> [--dry-run]
gm versions <slug>
gm rollback <slug> <version>
```

Signed in with `gm login`, and without a studio's internal token, `gm publish` builds the game in this folder and uploads
the finished files through the app. The app never installs, builds or tests anything of it, so run `gm test` first.

1. Every file has to be in a commit; the upload names it. The app cannot prove that the files were built from it.
   In a folder of `gm game open` it names the commit on `main` that the source came from, so your change has to be merged
   first, and `gm game open` run again.
2. The app takes at most 256 MB packed (512 MB unpacked), 20 uploads an hour for each person and game, and only the kinds
   of files a web game is made of: no hidden file, no `node_modules`, no program. Megabytes of scripts, pages and styles
   times the number of files may be 20,000 at most (10 MB beside 2,000 files). An upload may take 15 minutes. The address
   of the app can have a lower limit; Cloudflare's is 100 MB. While the app's disk is nearly full it takes no upload.
3. The upload gets a build id and a preview that only the game's editors can open. It is no version yet. An upload that
   broke off can be run again; a new one takes the place of your last one that was not released.
4. The app checks the licences of the listed assets, then plays the files with touch, mouse, keyboard and controller in
   browsers that reach nothing but the game. No result sent by an agent counts.
5. `--build <id>` says where it is. A refusal (exit 1) names the check and saves its picture under `.gm/`. Exit 75 means
   that the app is still at work; run it again later. Once it passed, the same command releases it, for whoever may publish
   the game. Its commit has to be on the game's `main` and hold the commit of the newest build: after a squash merge, build
   `main` and upload that.
6. What nobody releases within 14 days is deleted, and a refused build's files at once.

`gm versions` lists what players got, newest first; `gm rollback` gives them one of those again.

## Promote a game version to prod

```text
gm promote <slug> [--version <v>] [--rollback] [--ticket <n>] [--api <url>]
```

On the studio host, `gm promote` makes prod serve a release. The studio brings its live version there by itself
([runbook](../ops/runbook.md#bring-a-new-version-of-a-game-to-production)); without `--version` or `--rollback` the command
asks it to do that now and exits 1 while prod does not serve it. With `--version` the command itself sends that release. It refuses a release whose
build did not upload and HEAD-verify its objects on the asset CDN. It sends prod's `POST /internal/promotions` all that
a player needs from the API to play that version: the rows of the game, its build and its release, the release's design,
and the CDN manifest. Prod asks the games Worker for the build's file list and a sample of its files, then makes the
version live in one step. If something is missing, prod answers `409` and keeps the previous version live. A game that an
admin delisted on prod stays delisted. The key `<gameId>:<version>:<manifestSha>` makes a retry a no-op. `--rollback`
promotes again the version prod served before the live one, with what prod kept from it. `--ticket <n>` records the
`promoted` stage for `gm qa edit-turnaround`. The command reads `OGM_API_PORT`, `OGM_INTERNAL_TOKEN`, `OGM_PROD_API_URL`
and `OGM_PROMOTION_TOKEN` from `api.env`. Prod needs the same `OGM_PROMOTION_TOKEN`, and the `OGM_PLAY_TOKEN_SECRET` and
`OGM_GAMES_ORIGIN` of the games Worker.

For a review Play link, `gm qa review-play <url> --storage-state <qa-state> --json` observes the exact URL in iPhone-size WebKit for 60 seconds. With `scenario=<name>` it fails when the game frame did not start that scenario, and reports `scenarioUnchecked` for a build that declares no scenarios. With `snapshot=<id>` it fails unless the app restored that named snapshot. It reports crashes, repeated frame navigation, and available heap and DOM image estimates; CSS, canvas and GPU image memory are not measured. A physical iPhone remains a separate check.

On the API host, `ops/bin/ogm-qa-signin --role qa --out <qa-state>` creates the platform QA session for review reads.
Pass `--require-qa` to verify the role and retry once with a fresh QA session on the configured QA origin when the
saved session expires. For an editor-only `/live/` link, pass `--require-session` with the editor's storage state.

For a pinned draft review link, run `gm qa preview-play <pinned-review-url> [--json]` on the API host. The API opens the
specified build and scenario on the tailnet preview as the fixed QA admin and revokes its session after the check.
See [Review Play checks](../ops/review-play-check.md#check-a-pinned-draft-before-sending-it-for-review).

For a review relay, add `--require-session` to verify that the private storage state belongs to a signed-in account that can open the link; the review page uses the fixed QA admin's. `--require-qa` also demands the read-only `qa` platform role, which no account can be given any more. Any supplied storage state is checked for an active session, even without either flag; omit it for an anonymous check. The check fails closed if the required session is missing or expired, and reports access denial, a missing Play button and missing frame evidence separately. It does not grant access or change game visibility.

For a dedicated non-owner QA creator, `gm qa review-e2e --creator-only` checks ticket details, review reads and decoded media,
and `gm qa ticket-chat --creator-only` checks message delivery. Both verify the owner-only Command feed denies that
creator and explicitly report owner verdicts unchecked; omit the flag for the full owner checks.
`gm qa chat-e2e editor|game|new-game|ticket --sha <deployed sha>` checks a real preview reply, reloaded history and zero
new jobs or tickets using the fixed QA maker. `game` opens Ask for a change on a published QA game's Versions page, and
`new-game` opens Talk. For a finished task, use `ticket --terminal-job <job-id|latest>` to check the Activity card and
its own chat history; for one that has not finished, use `ticket --open-job <job-id|latest>` without `--game`. Add `--slow-reply` to `editor` or `game` to cut the send at the public app's 26-second limit.
Add `--voice` to `editor`, `game` or `ticket --terminal-job` to check that private chat's Talk live call, completed speech
of the saved reply and retained conversation after reload.
See the [chat reply runbook](../ops/runbook.md#check-real-chat-replies-on-the-preview) for the required arguments and setup.
`gm qa editor [--game <id, slug or title>]` walks a game's whole editor with the fixed QA maker, at 390×844, 844×390,
1180×820 (iPad) and 1440×900. It reads the categories and chips from the running game's manifest. In each one it changes something, waits for
the save, presses Play, reads the change back from the game's side of the bridge, and puts the old value back with Undo.
It also picks from the catalogue, rates an asset and takes the rating back, writes in the chat, goes Back, and lays each
screen next to its approved board. It exits 1 when a step fails. A step it could not do is listed as not covered with the
reason, never as passed. A card goes on the first spot of the stage that the editor accepts; when it refuses them all, the
step fails. Where a category has map scenes, the card goes on a draft scene of the check's own, which it saves, undoes,
empties with Trash and plays. A new scene gets some floor before Try it. It also drags the placed thing and drags a card in, with a finger on touch
sizes and the mouse on desktop. At the end
it uses a test switch, changes a setting while playing, and pauses, steps and slows the game (`--only Play`). Its write guard stops paid jobs and publishing; only `--send-chat` sends a message.
`--size`, `--only "Sound > Music"` and `--wait <seconds>` narrow a run. `report.md`, `editor.json`, the stills and the
board sheets go to `assets-local/review/app/editor/<run>`. See the [editor runbook](../ops/runbook.md#check-the-whole-editor-on-the-preview).
`gm qa app-routes` opens Activity, Resources and the QA review inbox with the provisioned QA session; it fails when a
required read fails, a screen shows an error, or a screen never finishes loading.

`gm qa edit-turnaround [--since 24h]` times creator edits on the API host from the ask to prod. It prints the p50, p90
and worst ticket of each stage gap (asked, ticketed, dispatched, first_commit, live_ready, card_visible, verdict,
next_live_ready, merged, cdn_verified, promoted). Each stage is timed from the latest earlier stage the ticket reached.
It also checks the budgets: first preview within 5 minutes of the ask, each round within 3 minutes of its verdict and
approval to prod within 8 minutes. Every span over budget prints as `OVER BUDGET`, and every span still open past
its budget prints as `OVERDUE`; a killed round opens no span.
`--ticket owner/repo#n` prints one ticket's stage times. first_commit has no source yet, and merged, cdn_verified and
promoted fill in when the promotion work records them.

`gm qa new-game-e2e --preflight --sha <deployed sha>` checks readiness for the tailnet preview's New Game smoke.
Run it without `--preflight` to create two QA games at phone portrait and landscape sizes, verify their parked plan
tickets without dispatching builds, and clean up only the games recorded by the run. It saves stills, clips and ticket receipts.
See the [New Game QA runbook](../ops/runbook.md#check-new-game-on-the-tailnet-preview).

`gm qa voice-e2e --target build|executor` checks voice on the tailnet preview. The default `build` target exercises New
Game and ticket chat and saves stills and a clip. The optional `--sha` pins the expected web build. The command checks
the deployed SHA before and after the run. The `executor` target exercises text, dictation and live voice in the pinned
chat with an isolated owner session. See [voice QA setup](../ops/runbook.md#check-voice-on-preview) for the session and fixtures.

The post-publish check runs through `ops/bin/ogm-qa-review-hook`; it also plays the published game in the production
shell with `gm qa play-check <game id> <build id> --out <dir>` in iPhone-size WebKit (first frame, first tap path, one input, and a 60-second crash watch; see the ops
runbook), after `gm qa frame-check <frame url> --app <origin>...` frames that build in WebKit on every app domain and
`gm qa cards-check [<cards.json>] --app <origin> --out <dir>` checks every games-list card's thumbnail and logo load
and stay visible for 5 s (`--hold`; `--load` caps the wait for each, 30 s) in WebKit. The play report marks synthetic touch drags and mouse-swipe fallbacks as unchecked. Use
`gm qa resume-check --app <origin> --out <dir>` to measure the selected game after simulated 30-second and five-minute
background periods on phone and tablet WebKit. A blank-page control below 20 fps reports an inconclusive host problem (exit 75). After a failed sample, a slow neutral rendered-page control also reports exit 75 unless a games or deploy request failed during resume (exit 1). The report identifies each control by viewport and background interval. It uses the QA session and real network; physical iOS suspension remains unchecked.
Use `gm qa health-check <game id> <build id> --role <owner|player|maker|admin> --device <iphone|android> --out <dir>` to
exercise the real signed-in tile-to-pause path; canvas tap steps may use normalized `@x,y` coordinates.
The iPhone profile uses an emulated DPR of 1 to avoid software WebKit starvation; the report's
`emulatedDeviceScaleFactor` records the configured value. Verify native-DPR rendering on a physical iPhone separately.
Tap paths in
play-check, health-check and playtest also accept `host:confirm` and `host:cancel` for the shell's confirm and back
controls, and `host:done` to press Done in OGM's text entry. In `gm qa drive`, use the same values as the `text` of a
tap step. Play-check and health-check also accept `type:<text>` and `host:<action>`. `type:` types up to 24 letters,
digits, spaces, hyphens and apostrophes in the game's own text field, or after the offered name in OGM's, which leaves
out digits in a name. `host:<action>` holds the on-screen button of that declared action. For example,
`host:confirm>type:Ada>host:done` opens the entry, types a name and accepts it. A new game must ask for the name, or
the step fails. A game that was handed a save may show Continue instead: its `type:` and `host:done` steps then pass
after 3 s without an entry. Health-check's JSON output and saved report include
`missingQaInvite` when an authenticated session receives an explicit missing-grant denial;
the matrix verifies the session's role before treating that diagnosis as a skip. The saved report records
`observedBuildMatches` when, after a load signal, a visible iframe's URL identifies a build on the configured games host,
even if readiness fails. The report records `observedBuild` only when the last sampled URL matches the supplied build ID;
an unknown or mismatched frame does not establish the actual build. Neither field proves the build rendered.
It also records `frameControl` measurements and, after a load signal, the last `frameReadiness` sample: iframe visibility,
visible canvas count, loading-layer visibility, and luminance spreads for up to eight canvases. A null visibility
value means it could not be checked; a null spread means the canvas measurement was unavailable. `captureErrors`
classifies each attempted screenshot as `timeout`, `other`, or null for success, without storing exception text. A missing sample
means no readiness sample was taken. After the first screenshot timeout, `concurrentFrames` records separate bounded
neutral and game-frame callback counts, actual durations, wall-clock sample intervals and visibility. `captureIntervals`
contains up to 4,096 screenshot attempt intervals, preserving the earliest and latest halves if the limit is reached. Compare counts only when both samples and a relevant
capture attempt share a common time interval and both pages are visible. The game sample also counts rectangle changes
without storing coordinates. A geometry count is null with fewer than two callbacks. A hidden page, unavailable setup,
or a timed-out sample cannot establish a scheduling comparison. A failed blank or rendered control, or one below 20 fps, returns exit 75 for an
inconclusive host check; an independently observed game failure still returns exit 1. Taps wait for animation frames
in the game, so after a tap timeout with healthy controls the check counts the game frame's callbacks over 3 s
(`gameFrames`); fewer than 10 also returns exit 75, and an unavailable sample leaves the failure (`gameFrameSample` records
`timeout` or `other`). A first-frame failure where every canvas screenshot timed out is sampled the same way: a game
drawing 10 or more callbacks reports `inconclusive: host capture starvation` (exit 75), since there is no picture to
call the game blank (#2260). Save writes (anything but `GET`/`HEAD`) are aborted so a check never overwrites a save, so the shell's
"Save failed" toast in `menu.png` is expected. See the ops
runbook for session provisioning and the hourly matrix.
`gm qa catalogue-check [--app <origin>] [--browse-only] [--full]` verifies catalogue thumbnails and the Low poly pack
filter in phone-sized WebKit with the QA owner session. Both modes require decoded images from the generated taxonomy
thumbnail route. The full audit records fallback covers as failures, checks the signed-in listings and samples audio
playback: 3 items per category plus items changed since the last pass, stopping with a "partial" line (not a failure)
after 5 minutes. `--full` plays every audio item with no time limit; `ogm-qa-catalogue-full.timer` runs it weekly. The
post-deploy review hook queues the full audit
after catalogue changes on the configured app origin.
For review reconciliation, use
`gm qa publish-review-check <slug> <build-id>`; `gm qa publish-review-check --all` lists any published builds still
waiting for a round. A prototype-review submission is saved privately before posting; the `--all` sweep retries
unconfirmed submissions with backoff and removes them only after the API confirms a round. The host timer runs every
minute and records a persistent gap once in the configured QA attention file. Keep the publish command and timer on
the same host account so they share `~/.local/state/ogm/prototype-review-posts`.
Retain `~/.config/ogm/env/review-outbox.env` while posts are queued; replacing its signing key makes existing entries
unverifiable. Rotating the API token itself does not invalidate the queue.
For a post originally sent to a different API endpoint, the sweep does not send a newly changed token there
automatically; reconcile that post with the original endpoint's authorized token.

## Export a game for a handheld

```sh
gm export handheld --fw spruce --player ./player --pak ./game.ogmpak --stamp ./game.json --out ./sd --zip ./sd.zip
gm export handheld validate --fw spruce ./sd.zip
```

Choose `spruce`, `onion`, `minui`, or `allium`. Supply either `--out` or `--zip`, or both. The Player directory
and matching game stamp are required for OGM games. Repeat `--pak` for each game and `--stamp` in the same order
for OGM games. A ROM-only export takes the ROM pak and writes the cartridge and SRAM to the firmware's native folders.
Copy the contents of the exported directory or ZIP to the SD-card root. The validator accepts either format.

## Verify a game

Measure the second games-list load in a phone-sized browser with the QA account. The command reports the named game's
logo and thumbnail URLs, HTTP status, transferred bytes, duration, response `Cache-Control`, and the games-list API
duration. A zero transfer size means no network bytes were transferred; Chromium does not identify whether the source
was memory or disk cache. The default game is `blobs`. `--origin` must match the app origin configured for the QA host.
After a no-op `gm publish`, pass its build ID with `--after-publish`; the command loads that build and its predecessor
in one browser context, totals bytes transferred and compares content hashes. It fails if a file other than the build
manifest or `index.html` changes. Restricted artifacts use `no-store`, so repeated transfers are expected. This mode
needs `OGM_GAMES_ORIGIN`, `OGM_API_PORT` and `OGM_INTERNAL_TOKEN` in the QA host's `api.env`.

```text
gm qa games-cache [--origin <app origin>] [--game <id, slug or title>] [--browser webkit] [--after-publish <buildId>] [--json]
```

```text
gm check [--body <file>] [--base <ref>] [--work-bundle <file>] [--pr <number>] [--lane <creative|clone>] [--phase mock|prototype|build|polish] [--json]
gm check static [--json]
gm check hooks [--json]
gm check controls [--explain] [--json]
gm check portable [--profile <profile>] [--json]
gm check port [--json]
gm verify profile <mini|handheld-linux|handheld-android|deck> [--game <slug>] [--dist <dir>] [--out <dir>] [--json]
gm check images [--json]
gm check manifests [--json]
gm check approved-state [--game <slug>] [--base <ref>] [--dist <dir>] [--out <dir>] [--screen <id>]
gm check approved-state --capture-reference <capture.json> --out <dir>
gm check audio --file <audio-file> [--json]
gm images compose
gm images record <composite> --from <image-record.json>
gm check boot [--dist <dir>] [--viewport both|phone|tablet-landscape] [--json]
gm test [--inputs <script.json>] [--ticks <count>] [--deadline <seconds>] [--serve <dir>] [--out <dir>] [--json]
gm run [--verify-source] [--frame host|app|bare] [--viewport touch|all|<one>] [--inputs <script.json>] [--frames <seconds,...>] [--scenario <name>] [--seed <n>] [--probe-trace <seconds>] [--out <dir>]
gm sim <game dir> [--scenario <name>] [--seconds 60] [--seed <n>] [--probe <name,...>] [--inputs <script.json>] [--dist <dir>] [--out <dir>]
gm qa playtest <game dir> [--all-modes | --mode <id> | --scenario <name>] [--probe feel] [--seconds 15] [--seed 1]
gm qa sound-resume <game dir> [--mode <id>] [--out <file>]
gm qa two-devices <game dir> [--mode <id>] [--out <file>]
gm qa inputs <built game dir> [--only <case,…>] [--out <dir>]
gm qa inputs --game <slug> --build <id>
gm qa inputs --exceptions
gm qa reach <built game dir> [--by both|keyboard|touch] [--scenario <name>] [--seconds 60] [--out <dir>]
gm qa drive --journey <file> [--app <play url> [--save-round-trip]] [--url <build>]
gm design app-build
gm design parity --game <slug> --screen <id> [--build <id> | --dist <dir>] [--sizes 390x844,844x390] [--out <dir>]
gm design parity --app --screen <id> [--dist <dir>] [--sizes 390x844,844x390] [--out <dir>]
gm design gate <ticket> [--repo <owner/name>] [--issue <issue.json>]
gm design port <board.dc.html> [--check <file>...]
gm design compare (--sheet <png> | --board <png> --build <png>) --differences <file> --out <dir>
gm design changed <base> [--app]
gm look sheet <screen> --still <png> [--target <png>]
gm look check [--changed [<base>] | --all] [--screen <id> ...] [--phase mock|prototype|build|polish] [--json]
gm look readability <image>
gm look scope add <screen> --still <png> [--still <png> ...] [--base <base>]
gm look evidence --body <file> [--json]
gm prefs list [--scope <scope>] [--json]
gm prefs check
gm prefs sync
gm prefs refresh
gm decisions check [--game <slug>]
gm decisions render
gm decisions next --ticket <n> [--body <file>]
gm decisions raise <id>
gm decisions answer <id> <option label> [--note <text>] [--reuse <path>]... [--generator <path>] [--reuse-note <text>]
gm decisions answer <id> [<option label>] --quote <text> --source <link> [--at <time>]
gm decisions sync
gm work search <topic or feature> [--aiur-root <launch directory>] [--json]
gm work pr-check --body <file> --base <ref> --pr <number> [--json]
gm work ingest (--state <file> | --ready-only) [--repo <kind>=<owner/name>]... [--json]
gm work messages <owner/name>#<issue> [--unread] [--api <url>] [--json]
gm work progress [<owner/name>#<issue>] --turn-end [--agent <name>]
gm executor waiting | answer <number> "<text>" | status "<text>" [--api <url>] [--json]
```

`gm check audio` measures an audio render with ffmpeg's EBU R128 analyzer. It passes integrated loudness from -20 to
-16 LUFS and true peak at or below -1 dBFS. When the game has a built asset manifest, it also reports each packed
audio cue's peak against the -1 dBFS ceiling.

`gm check` runs TypeScript, deterministic simulation-source, test-hook, and registered asset gates. Use `static` or
`hooks` to select only that gate group. Failures name `file:line` where available and exit 1; `--json` emits the L0
gate result. `--phase` supplies the current look rung when evaluating provisional look scopes; it defaults to
`prototype` when no provisional scope is declared. A provisional scope requires the caller to pass the current rung, so
expiry cannot remain green because a command defaulted to an earlier phase.
`gm work search` reads matching aiur features and their members, matching tickets (including tickets not yet assigned
to a feature), associated open and recently updated PRs and files, ticket branches, matching tracked paths in
packages, services and skills, local decisions, matching active creator preferences, and available asset cards. Run
it from the relevant repository; when its aiur daemon is keyed to a separate launch directory, supply `--aiur-root`.
If no feature matches, use the matching ticket and path results; each ticket match includes its GitHub assignee as
`owner`, or `null` when unassigned. An empty feature list does not mean no related work. Read the reported limitations
before concluding that no work overlaps. PR bodies checked with `gm check --body` need `## Related work` with
`Reused:`, `Overlap:`, and `Verdict:` lines; documentation-only diffs are exempt.
Passing `--work-bundle <file>` with `--body` additionally checks the PR's files against open PRs in a JSON bundle
captured with `gm work search --json`; `--pr <number>` excludes the current PR. A shared file requires the related-work
section to name the other PR. This is only as current and complete as the supplied bundle.
`gm work pr-check` obtains feature labels and open PR files directly from GitHub for CI. It checks overlap with open PRs
for tickets in the same feature and, when a linked ticket has no projected feature label, checks open PRs linked to
that ticket and warns that cross-ticket overlap was not checked. It also requires the related-work section to address
the target of the newest trusted Aiur overlap-review note on each linked ticket; comments from untrusted authors do not
count. Core CI runs it in its own `PR body check` job beside the heavy jobs, so a bad body fails in about 2 minutes;
it reads the current body from GitHub, so re-run that job after editing the body. Generated game CI runs it on PR
changes and body edits; existing game repositories need their CI template updated to enable it.
Labels may omit imported or also-affects memberships, and a review note may arrive after CI starts; the check is not
proof that the registry and reviewer found no other overlap.
`gm work ingest` is the fleet tick's intake for app-filed work. It prints one queue line (`<kind> <issue>`) for each
open issue labelled `source:app` and `agent:todo`, allowing `agent:queued` alongside `agent:todo` and excluding any
other `agent:` state, `hold`, `hold:*`, `pc:*` or `worker:external` label. Issues are listed oldest first within each repository. The
`--ready-only` mode lists these issues without reading comments and ignores any `--state` argument. With
`--state <file>` alone, it also prints
`<kind> <issue> --resume --note '<text>'` when a ticket a worker already took, whoever filed it, has
`<!-- ogm-msg:<key> -->` comments it has not delivered: an answer to an in-app review card is one. Only an owner's, member's or collaborator's comment counts. The `--state` file remembers delivered message keys; messages posted before a launch ride with
it. `--repo` defaults to `og=its-everdred/open-games` and `core=its-everdred/open-game-maker`.
The comment and the note carry only the message keys: the creator's words stay in the API. `gm work messages` prints
them for one ticket from the local API with `OGM_INTERNAL_TOKEN` and `OGM_API_PORT` from `api.env`.
With `--unread` it prints only messages no worker has read yet and leaves them unread; the fleet tick uses that to
decide whether a ticket still needs a run.
`gm work progress --turn-end` is an agent's `Stop` hook: it reads the hook's event and, when the agent has not reported
for ten minutes on an open ticket that isn't on hold or waiting for the creator, answers with the question
([when and how](../../skills/gm-core/references/progress.md)). The ticket is the one named, else the number in the
branch. An agent that then ends its turn without a number is listed by `gm work progress --missing`. It never fails or
holds a turn twice.
`gm executor waiting` prints the owner's Executor messages that still need an answer, each with its number.
`gm executor answer <number> "<text>"` puts the answer in the same chat, and `gm executor status "<text>"` replaces the
note on what is being worked on, which the chat answers from. It reads `api.env` like `gm work messages`.
In ticket PR mode, pass `--body <file>` and `--base <ref>` to also reject open creator decisions and
creator-visible changes without a prototype review section (or `Prototype review: none` for code-only changes), and a
Play link that starts no `scenario=`.
Pass `--lane creative` or `--lane clone` when checking a PR for those ticket lanes. A creative mock PR cannot change
game source; changed mock images need their `request-mock.py` image record with two real pack/set references, or the
game logo for title, loading, end, and thumbnail screens. Prototype and build rungs require an approved target in the
checked-in review decisions with an approval `phase` (`mock`, `prototype`, `build`, or `polish`): prototype work accepts
`mock` or later, while build work needs `prototype` or later. Creative prototype PRs also cannot change game source;
engine changes wait for the build rung. Clone lane PRs require a valid `recipe.json`, its generated sprite output, creator approval,
attached originals, numeric scores and passing `gate_results`.
`gm publish` requires a prototype review round for the commit when the game has a decision inventory; games without an
inventory continue with a reported gate line.

`gm check controls` validates the host control sets in `gm.manifest.json` and flags recognizable game-owned controller
markup and lettered prompts. `gm check` runs it for games with a manifest. Source scanning cannot prove that arbitrary
canvas drawing contains no controller; inspect the game as part of visual review.
The sets are read from the source, which is never run. Where `src/manifest.ts` builds `inputs` with a spread, a computed
key or a call, the check reads the built copy, `dist/manifest.json`, and says so; without one, or with one older than the
source, it fails and names the line.
It also warns, without failing, about more than two different layouts, a confirm, back or main action that changes place
between sets, and buttons outside the standard diamond. `--explain` prints each set and what differs from `gameplay`.
It fails when two sets give one place to different actions (a menu's Back where play had Rotate): a player tapping in a
hurry as the set changes would press the other button. A set may leave a place empty.
A repository can name a game whose shared places are known, for example a game on hold, in `gm-check-exceptions.json`
in the game's folder or any folder above it up to the repository root:
`{"exceptions": [{"game": "<folder>", "check": "controls.shared-places", "reason": "<why, with a ticket>"}]}`.
The check still prints each of its shared places, marked `known (<reason>)`, and does not fail on them.
Place names cannot see every overlap, such as an edge row under a diamond, so the app-shell capture behind `gm check`
also shows each declared set on every touch viewport and fails two sets whose drawn buttons for different actions cover
the same spot (`control places:` lines; the same named exception applies).

`gm check portable` statically checks a game's declared portable targets. Use `--profile` to select `web`, `mini`,
`handheld-linux`, `handheld-android`, or `deck`. It checks profile capabilities, input bindings,
source, saves, scores, and any available `gm build assets` budget reports. Errors exit 1. Use `--json` for the
`ok`, `profiles`, and `findings` fields, including diagnostic codes and source locations.

`gm check port` reads an imported game's `port.json` (`skills/gm-import-game/references/port-record.md`) and exits 1 while
the stage it names, or one before it, is not finished. From stage `verticals` on, that includes every vertical that is
neither done with evidence nor skipped with a reason. A pass also prints the verticals still open. `--json` gives `ok`,
`stage`, `problems` and `open`.

`gm verify profile deck --game blobs` runs `qa/journeys/profile-deck.json` from the local game checkout against its built
`dist/`. Author a solo QA journey with gamepad input and assertions about what happens after the input. The profile
sets the viewports, pad mapping, CPU rate, and network state. Deck runs in both Chromium network states, with access
limited to the installed build and its capture shell. Use `--dist <dir>` to verify a profile-specific build and
`--standalone` for a self-contained build. Mini disables WebGL and loads `gm-mini-prelude.js` from the build when
present. Use `--mini-shim <file>` to supply the browser prelude explicitly.

The command writes screenshots and `profile-report.json` under `shots/profile/<profile>/`, or in `--out`. The report
records each step, the smallest observed glyph, the sampled peak working set, and the bundle size. Provisional profile
budgets warn at their nominal limit and fail at 1.25 times that limit. A stricter budget declared by the game is a hard
cap. Use `--json` to return the report on stdout.

`gm check` also rejects game descriptions longer than 30 characters or containing a line break. The CLI and internal
operator registration check the local game manifest when present. Creator registration validates a supplied
description and reports whether it was declared; a remote API without the source reports an unchecked result.
Publishing validates the built manifest. Check the description at the
narrowest phone width as well: character count alone cannot guarantee a two-line fit.

`gm check manifests` parses, offline, every asset manifest `gm publish` stages (`assets.lock.json`,
`loading-assets.json`, `host-media/assets.lock.json`) with the publish schema and fails with the publish error text
(`cannot stage game assets: ...`); `gm check assets`, and so `gm check`, runs the same check.

`gm check assets --export shareable` requires every locked asset to have public audience and `in-build` or `free`
redistribution rights. `--export personal` also allows private assets with recorded permission for personal device
copies. Both modes require rights for in-game use and apply the tighter rights from the lock, licence registry, and
available current asset or source cards. Missing rights, unknown licences, and `redistribution: none` block both modes.
Use `--artifact` in a built release directory with an `assets.lock.json`. A build without assets uses an empty asset
list. A release folder is named after its build, so pass `--game <folder>` to name the game whose rights grants apply;
without it no grant does. The release gate passes the registered game folder. Use `--json` for a structured verdict. A
refused check exits with status 1 and identifies blocked assets and packs.
Both export modes also refuse a private game while the host grants it files or it serves a build that may hold some; see
[files that keep a game private](../ops/external-game-release-proof.md#files-that-keep-a-game-private).

`gm check images` validates creator-visible image slots against `@ogm/contracts`; `gm check` runs the same check for
games with a manifest. It checks required viewport variants, display aspect ratios, layered safe areas, and phone text
size and contrast. `loading.landscape` must be a PNG; `loading.portrait` is optional. A missing or mismatched portrait is contained over a blurred fill. When a portrait is supplied, also declare a complete `images.loading` viewport set. Games without shipped thumbnail, logo,
loading art, or `images` slots pass without image checks.

`gm images compose` renders every layered image slot into its declared viewport variants. It writes 2x PNGs under
`public/media/slots/` by default, or to the paths listed in the slot's `variants` map.
`gm images record <composite> --from <image-record.json>` writes a hash-bound provenance sidecar linking a composite
to its image-generation record and source image (`<composite>.provenance.json`; re-running replaces it). `gm review post`
refuses a still whose sidecar no longer matches its files and carries verified provenance with the still.

`gm prefs list` lists active creator preferences, including all-game rules when a scope is supplied: core's, then those of the instance (`OGM_SHARED_DIR`) and of the game you are in ([order and clashes](../layers.md#core-instance-game)). `gm prefs check` validates the registry, reports unresolved conflicts with their quotes and dates, and detects stale installed preferences. `gm prefs refresh` updates the linked preference reference and supports older inline sections while preserving local context. If installed preferences are missing from a linked reference or differ from the registry, update the CLI and skill pack first. Run `gm prefs sync` after registry edits to regenerate the [gm-core preference reference](../../skills/gm-core/references/creator-preferences.md) and the bundled copies.

`gm decisions check` validates `docs/<slug>/decisions.json` and fails when its grouped `decisions.md` render is stale;
`gm decisions render` refreshes it. `gm decisions next --ticket <n> --body <ticket-body.md>` prints the ticket's open
decisions as JSON, including IDs linked from its `## Creator decisions` section when the inventory has no ticket number.
Raise an entry with `gm decisions raise <id>` after every option has media, then record the creator's answer with
`gm decisions answer <id> <option label> [--note <text>]`. When the answer approves work later tickets should extend,
add `--reuse <path>` (repeatable) with an optional `--generator <script>` and `--reuse-note <text>`; they are stored as
the entry's `reuse` record. An answer the creator gave in a game chat, ticket conversation or voice reply is recorded
with `--quote` (their words, verbatim) and `--source` (a link to the message), optionally `--at` for when it was said;
it may answer an `open` entry and refuses an `answered` one. `gm decisions sync` reads answered review maps from the local
Aiur API and records likes and notes for raised decisions in `decisions.json`.

Use `gm decisions answer <id> --quote <text> --source <link> --approval <record.json>` to record an approved screen
or media asset. `gm check approved-state` reads the trusted base, checks preserved media bytes, and compares approved
screen regions with a new capture from the built game. `--capture-reference` captures a baseline with the same
renderer and writes its hash. See the [decision inventory fields](../../skills/gm-core/references/decision-inventory.md#approved-state-and-media).

`gm check boot` serves the build and checks readiness and visible frames at phone and landscape sizes. Frames with
more than 98% of pixels near one color fail, unless the largest canvas (covering at least a fifth of the viewport)
passes on its own, so a dark title letterboxed on a page of the same color still counts as drawn. Each size waits
20 s for the ready signal, stretched by the host's load per core up to 40 s. It writes
`shots/boot/phone.png` and `shots/boot/tablet-landscape.png`; `--dist` selects a build directory and `--viewport`
selects both sizes (the default) or one size. Published games signal
that their first frame is ready by setting `runtime.hooks.ready = true` after loading assets and rendering. Rebuild older
published builds with the current SDK before using this check; they do not emit the frame-ready signal.

`gm test` first runs the boot check, then serves the built game from `dist/` on `127.0.0.1`, advances 3,600 fixed ticks by default, applies an optional
logical-input script, checks a save-state round trip, writes a HUD still, runs `promises/*.spec.ts`, and writes
`shots/test/report.json`. A failed or unavailable check exits 1. `--serve`, `--ticks`, and `--out` override the defaults;
`--json` emits the L1 gate result and report path. The deadline defaults to 120 seconds plus one second per 30 ticks,
capped at 20 minutes; `--deadline` overrides it in seconds. The command reports progress every 10 seconds and stops after
90 seconds without tick progress. On a stall, inspect `stall.json` and the available frame images in the output directory.
On Linux, `gm test` selects SwiftShader when no GPU render device is available. Set `GM_VERIFY_SOFTWARE_GL=1` to force
SwiftShader or `GM_VERIFY_SOFTWARE_GL=0` to request the GPU. A failed HUD capture reports that it captures the whole page
and writes `hud-dom.html` in the output directory when the page remains responsive.

`gm run` captures deterministic stills, timelines, clips, and browser budgets. It writes `report.json` plus
`state.json` containing the final `renderGameToText()` value when that hook is available; sameness evals use the state
keys without exposing values. Use `gm help run` for viewport, recording, rig, and asset-tier flags. `--record-native`
records the game canvas at its pixel size, scaled up only by a whole-number factor, rendering every frame through the
game's deterministic hook so a clip holds exactly duration x fps frames.
For local captures, `gm run` runs a Vite game build in test mode (including its prebuild asset staging) in a separate
temporary directory. Other builds use `dist`. A capture of an independently served `--url` uses that server as-is.
`--verify-source` also requires committed tracked changes and no untracked build inputs; git-ignored files are excluded.
The download budget measures completed browser response headers and body bytes through the captured frame, using the largest viewport
measurement. The report lists unrequested manifest assets as `lazyBytes` without gating them; it omits this value when
missing tier metadata makes the total ambiguous. Incomplete requests leave
the download budget unknown unless completed responses already exceed the limit, and the run fails either way.

By default `gm run` captures the play screen as a player sees it: the build mounted through `@gm/host` (the app's own
touch overlay, viewport tracking and bridge) with the app's menu and Pause, styled with the app's own
stylesheets, at 390x844, 844x390, 820x1180 and 1180x820 with touch on (`--viewport touch`). `--viewport all` adds the
1440x900 desktop, and one name (`phone`, `phone-landscape`, `tablet`, `tablet-landscape`, `desktop`) captures only it.
`--frame app` captures inside the real signed-in app instead: it opens `/play/<gm.manifest.json id>` on
`OGM_APP_ORIGIN` (or `--app <play url>`) with the QA account's Playwright storage state (`--storage`, `OGM_QA_STORAGE`,
default `~/.config/ogm/qa/storage.json`, minted on the host by `ops/bin/ogm-qa-signin`) and answers the app's requests
for the game build from `./dist`. `--frame bare` captures the game page alone, as before.

`--scenario <name>` starts the game in one of its declared scenarios (`?scenario=`, with `--seed`; host and bare
frames). `--probe-trace 5s` steps the primary viewport one fixed tick at a time for that long, `--inputs` landing on
their tick, and writes the game's `probes()` after every tick to `probe-trace.csv` (columns `tick`, `t`, `gameTick`,
then each probe), named as `probeTrace` in `report.json`: hit-stop, attack-phase, i-frame and token windows are row
counts. A build on an SDK that reports the scenario it started fails the run when that scenario is not declared.

`gm trailer <game> --script scenarios.json --out <directory>` captures gameplay and effects, then mixes a continuous
soundtrack over the cuts. Use `--music-id` to choose a captured track, `--music-start` to set its downbeat in seconds,
and `--bpm` to snap cuts to the soundtrack tempo. `--portrait` writes a phone review cut. Keep the generated music
record beside the MP4. `gm trailer <game> --check --dir <directory>` verifies landscape delivery, gameplay frame
provenance, and soundtrack continuity. See the [trailer workflow](../../skills/gm-trailer/SKILL.md).

`gm sim <game dir>` is the pacing and economy simulator: it boots `<game>/dist` bare at phone size in the scenario and
seed, steps it tick by tick for `--seconds` of game time as fast as the page allows, and writes `sim.csv` (probes per
tick, with `--inputs` replayed on their ticks), `sim.svg` (each numeric probe, or the `--probe` list, over time) and `sim.json` with the pacing summary: deaths
per attempt and seconds between rewards, read from the `deaths`, `attempt` and `rewards` counter probes (missing ones
are listed as unchecked). `gm qa playtest <game> --probe feel` reads the same summary from real-input play, plus
hit-stop windows in ticks and input latency (ms from a press to the first probe change); `--scenario <name>` plays
from a declared scenario instead of a mode's taps. `gm qa drive --app <play url> --save-round-trip` reloads the app
page after a passing journey and fails when the game's serialized state (`renderGameToText().state`) differs, naming
the changed paths.

`gm scene pull <game> <scene> [--pack <adapter>]` copies a scene's latest revision, Kevin's edits included, to
`.gm/scenes/<game>/<scene>.json` (`doc` plus the `baseRev` it came from). The scene lives in the game at
`scenes/<scene>.scene.json` with its revision log `scenes/<scene>.revs.jsonl`; `--pack` names the pack adapter for a
scene that doesn't exist yet. A scene on an older schema version is upgraded on pull and the upgrade recorded as a
`migration` revision. `gm scene push <game> <scene> [--label <what changed>]` saves the edited `doc` as a revision by
`agent:<ticket>`. A push from an older `baseRev` is rebased onto the latest one. If it would change anything Kevin
edited, the whole push is refused with one line per conflict and nothing is saved: pull again and redo the rest.
A saved push also prints the link that opens the scene in the map maker at that revision
(`/<game>/edit?scene=<scene>&rev=<n>`, on `OGM_APP_ORIGIN` when set; the app resolves the game's slug to its editor page) for the agent's update to Kevin. The
scene's chip on the ticket's review card and ticket detail opens the same link.
`--json` prints `{ ok, rev, rebased, saved, link }`, or `{ ok: false, conflicts, hint }` on a refusal (exit 1).
Inside a game daemon (`OGM_INTERNAL_URL` and `OGM_HOOK_SECRET_FILE` set), both go through the API's shared scene
store, where the map maker saves Kevin's edits: pull reads it (starting it from the game folder's copy the first time),
push commits there, and both then rewrite `scenes/<scene>.scene.json` and its log to match, ready to commit.

`gm scene match <mock.png> <brief.json> --pack <id> --facing <direction> --out <new.json>` searches the
specified pack locally using the reviewed regions in the brief. It checks pack rights and source hashes; the
caller must establish that local vision processing of the mock is allowed. The output includes embeddings and
reports whether the search was truncated. `--encoder siglip` selects a cached SigLIP model instead of CLIP;
models must already be available locally.
Use `--python <path>` when the local tagging worker's Python environment is elsewhere.
The brief is JSON: `image` `{width,height}` (must equal the mock's size), `story`, `mood`, `light`, `focalRegion`
(a region id) and `regions` entries with `id`, `label`, `layer` (`ground`, `background`, `landmark`, `prop`,
`character`, `light` or `effect`) and `bounds` `{x,y,width,height}` in mock pixels. The `--out` file feeds
`gm scene identify`.

`gm scene identify <mock.png> <brief.json> <match.json>` ranks up to three sprite candidates per reviewed
brief region from a local scene-matcher result. It checks the mock hash and crop coordinates, and reports the
searched pack, facing and completeness. Candidate selection and kit-gap decisions still require review; the
command does not validate the provenance or usage rights of a supplied match file.

`gm scene compare-ground <reference.png> <render.png> <registration.json>` ranks ground-plane regions by
image mismatch using four supplied corresponding points. The JSON has `anchors` entries with `reference` and
`render` pixel points, and `regions` entries with an `id` and `{x,y,w,h}` bounds in reference pixels. Confirm the
points and regions by eye: a ground-plane warp does not align elevated objects, detect missing assets, verify
camera framing, or explain a mismatch. Regions without complete render coverage are rejected. Output records
the hashes of both images and the registration file.
Add `--out <new-sheet.png>` for reference, warped render and 50% overlay side by side; uncovered pixels are
magenta in the render panel. The command refuses to overwrite an existing file. The sheet is a ground-plane
diagnostic, so elevated objects may not align.

`gm design spec <image> [--out <new-directory>]` measures colour regions, edges and a palette, then asks the local look
broker to name visible screen parts and estimate text styling. It writes `spec.json` and an editable `index.html`
artboard with `data-part` boxes. Illustrated elements include `data-asset-needed` descriptions for finding real pack
assets and a replaceable `stand-ins/<part>.png` cut from the image (scene-sized art only as a coarse colour field), so the
artboard can be compared with the image before those assets are chosen. The result is a starting point: render it, compare
it with the image (`gm look score <render> <image>`) and refine it before it becomes a screen's `source`, after which
`gm design parity` compares it with the live game. The
output directory (default `design-spec`) must not exist.

`gm sprite check <sheet.png> --rows <n> --cols <n> [--palette <file>] [--out <directory>]` runs sheet boundary/spill
checks, pixel-art QA and the SmallScaleInt crispness metric. It writes the sheet-QC report and image, pixel-QA report
and review sheet under the output directory. A failing check returns exit 1; inspect the review sheet before accepting
the animation because the metrics do not assess readability or motion quality. The output directory must not exist.

`gm design port <board>` prints the line ranges of a Claude Design board's CSS and screen markup, the stylesheets it links, the boards it imports and the classes on its screen markup; `--check <file>` (repeatable) returns 1 when a ported file set lacks any of those classes. `gm design compare` checks a board render against a build capture at the same viewport, shell included: every 32 px tile must meet the parity limits below, so a matching background cannot average a differing control away. `--sheet` reads a board | build | diff sheet of three equal panels (`--gutter`, default 20 px). `--differences` is the worker's list of each visible difference, one per line; a missing list fails, and "none" fails unless every tile passes. It writes `compare.json` and `compare-sheet.png` (failing regions outlined) under `--out` and returns 1 on any failure. Rule: `skills/gm-core/references/design-port.md`.

`gm design parity` compares a screen's approved mock, HTML design source, and game at matching WebKit viewport sizes. Record `target`, `source`, and an optional `scenario` under the screen in `review/decisions.json`, mark the design's parts with unique `data-part` names, and expose matching game-frame CSS bounds with `reportParts` from the SDK. The live page runs on a paused clock that the command advances until the game's first frame, then by the screen's optional `settleMs` (whole milliseconds, at most 60000), so a screen designed after a countdown records how long the countdown takes; a slow renderer cannot hold the game's clock back. The design renders on the same paused clock, advanced by the same `settleMs`, and both sides freeze their CSS and Web Animations there (looping ones at `settleMs` of their own time, finite ones at their end), so sprites show the same frame. An artboard drawn at a fixed width names it in its viewport meta (`<meta name="viewport" content="width=390">`), one file per orientation; requested sizes of another width are listed under `notDesigned` in `parity.json`, printed as `skipped, not-designed` and are never captured or failed, and a run where no requested size matches fails. A failed comparison prints each off-design size with its failing parts (`off design: 390x844 next, board-p2`; `frame` is the whole-image score). A source without a fixed width is compared at every size. Design sources must mark their drawing of the OGM host layer (menu button, back button, touch pads) with `data-host` on each element or on a wrapper around them: image scores compare the design with those elements and everything inside them hidden against the live game frame with everything the host draws outside it hidden, `data-part` names inside the host layer are not asked of the game, and the sheets show both whole. Host-owned screens (pause, settings, save, bug report, leave) are never game screens: a `review/decisions.json` that lists one fails here, in the `gm look` commands and in `gm decisions check`. The command writes labelled sheets and `parity.json` under `look/parity/<screen>/`; `--out` also copies them to the requested directory. A part may differ by at most 2 CSS pixels; image scores require SSIM of at least 0.99 and mean per-channel colour difference at most 3. `gm look check` warns, without failing, on a screen with a source that has no passing report for the current clean Git head and unchanged design assets. Artboards can load workspace files and `assets-local`; external requests are blocked. Published capture checks the build's source revision using the configured app origin and signed-in QA storage, through `GET /api/v1/games/<gameId>/builds/<buildId>/provenance`, which answers anyone who can play that build, not only its owner. For a local dist, the command rebuilds from an isolated source archive using offline dependencies and requires matching build bytes; unverifiable evidence fails.

Standalone forks use `--game <registered-slug> --build <id>` from the fork checkout, and `gm look check` matches the report to the scoped game or the checkout's directory name.

`gm design gate <ticket>` is the dispatch half of the mock-to-prototype gates. A ticket labelled `design:approved`, or a `role:ui` ticket at `phase:build` or `phase:polish`, passes only with a `Design:` line and a named exported source (`games/<slug>/design/<screen>/...` or `docs/design/<feature>/...`) that exists, non-empty, in the current repository; otherwise it exits 1 with the reason. Every other ticket exits 0 as not gated. `--issue` reads `{labels, body}` from a file instead of `gh`. `gm design changed <base>` prints `<game> <screen>` for each screen with a `source` in `review/decisions.json` that the change since `<base>` touches: its decisions entry, target or design export directory changed, or a changed game file has the screen's name as a directory or file stem. Open-Games CI runs `gm design parity` for exactly those screens and reports differences without failing.

For app screens, `gm design changed <base> --app` lists `app <screen>` for changed entries in
`apps/web/design-parity/screens.json`; `--json` returns objects with `app: true` and `screen`. Build the app with
`gm design app-build`, then run `gm design parity --app --screen <id>` for each result. The command captures
the registered app route with offline fixtures and Chromium software rendering, compares it with its registered design export,
and writes a sheet and `parity.json` under `apps/web/look/parity/<screen>/` (or `--out`). It returns 1 for differences
or capture errors, so CI must report either result without blocking the PR. A pending approved update to an export is also reported as an error. The inventory, supported viewports, local
fonts, report fields and an advisory caller example are described in [app parity](../../apps/web/design-parity/README.md).

`gm look score <target.png> <candidate.png>` compares images locally and prints JSON. It writes `look-score.png` (or
`--out <path>`) with target, candidate, difference heatmap and 50% overlay, plus a provenance sidecar. The crop applied to both inputs
`--crop x,y,w,h` and repeatable `--region name=x,y,w,h` use pixel coordinates; regions refer to the cropped target. When none are named, a 3-by-3 grid supplies the worst five regions.
Use a settled capture with the same camera. Both images are flattened on black, and the candidate is resized to the target. SSIM, colour histogram distance,
and edge IoU are reported. An optional `--perceptual <executable>` invokes a local LPIPS adapter with two normalized PNG paths; the adapter prints
a numeric distance and must use local model weights without network calls. Without that flag, or if the adapter fails,
the perceptual score is skipped with a note. `gm look judge <sheet.png> --rubric
tiers` sends the sheet and its unchanged sources through the existing look broker, which applies its normal reference
restrictions. Its JSON reports the four tier scores and concrete differences. Later tiers are uncounted until preceding
tiers reach 7, and the verdict passes only when all reach 8.

`gm look profile <reference> <render> --shape circle|capsule --ref-box x,y,w,h --cand-box x,y,w,h` compares
control boxes in pixels. Its JSON contains 24 rim samples, centre row and column luminance, the largest axis gaps,
and mean windowed edge-band SSIM. It exits 1 when the reference has no measurable angular rim variation, rim correlation
is below 0.8, or the modulation gap exceeds 0.25.
Boxes need enough surrounding pixels for the edge samples. The metric supplements visual inspection.

To include control profiles in `gm look check`, add `design/look-profiles.json` as an array of entries, for example:
`[{"screen":"play","reference":"design/target.png","render":"shots/t2.png","shape":"circle","refBox":[20,20,100,100],"candBox":[20,20,100,100]}]`.
Paths are relative to the game folder. The reference must be the screen's approved target and both images must match
the current `gm look sheet` sidecar or verified recorded scope evidence. `--changed` selects profiles for affected
screens and reports other failures as inherited. A missing profile manifest is reported as unchecked.
When changing profiles for a screen with recorded scope, refresh and commit that scope with `gm look scope add` so
clean checkouts can replay the current images.
The screen and reference box identify each control. To retire one, replace its entry for one change with
`{"screen":"play","refBox":[20,20,100,100],"retired":true,"reason":"control removed"}`; the check reports the
reason. Removing a declaration without a retirement entry fails the changed-scope check.

`gm look check --changed` gates the PR on changed stills and targets against `origin/main` (or the supplied base), plus repeatable `--screen` IDs. Other failures are reported as inherited and do not fail the gate. Git-ignored renders cannot be attributed by a diff: the scope selects this ticket's renders, and other renders are reported as inherited. Visual path and game entry-point changes require a current `design/look-scope.json`: after committing visual changes, capturing fresh stills with `gm run --verify-source`, and committing any tracked stills, use `gm look scope add <screen> --still <png>` for each screen and its looked-at stills, then commit the manifest. CI can replay its recorded images, answers and look references. The manifest is reviewable evidence, not a cryptographically authenticated broker signature. `--all` audits everything. `gm look check` gates on the vision look requests (`gm-image-mock`, `request-mock.py --kind look`), which log
each answer or broker error to `.gm-mock/looks.jsonl` with the git blob id of every image they judged. It judges each
`tN.png` still committed at HEAD in the game folder (outside `review/`, which holds PR evidence), or, when none is committed (the instance scaffold ignores
`shots/`), each `tN.png` rendered there. The newest look on exactly those bytes decides: its answer's last line must be
`VERDICT: pass`. A `VERDICT: fail`, an answer that does not end in a verdict, no look on those bytes, or no stills at all
exits 1. A broker error or timeout (for example a 402) is reported as `blocked` and also exits 1; it is never a pass.
For a failed look, the check prints the answer so its reported differences can guide the next fixes. New look requests
ask for those differences worst first.

A game records the render and approval rung the creator approved for each screen in `review/decisions.json`
(`{"screens": {"select": {"target": "review/mock-matrix/select.png", "phase": "mock"}}}`). Creative prototype PRs require a
mock-or-later approval; creative build PRs require a prototype-or-later approval. `gm look sheet <screen> --still <png>` puts the
still beside that target (`--target` overrides it) at one height in `look/<screen>.sheet.png`, and `gm look check`
judges every such sheet like a still: a screen with no sheet, or whose sheet's newest look reads a mismatch, exits 1.
Every PNG in `design/flow/screens/target/` must also be named as a target in that file; unrecorded targets fail the
check and are listed by name.

During prototype work, a screen may mark its look scope provisional with an owner and expiry rung, for example
`{"screens":{"play":{"provisional":{"owner":"Kevin","until":"build"}}}}`.
Before the expiry rung, `gm look check` reports a visible warning and exits successfully for the missing approved target and
sheet. The creative ticket gate still requires a recorded mock approval before prototype work and a prototype approval before build work. At the expiry rung or later, `gm look check` fails until the provisional declaration is replaced by an approved look target.
Pass the active rung with `gm check --phase <rung>`; the phase does not auto-advance from the branch or ticket. While a
provisional scope exists, omitting `--phase` fails closed and asks for the current rung.

`gm look evidence --body <file>` reads a pull request body and exits 1 when it links a sheet, still or clip
(`.png`, `.jpg`, `.gif`, `.webp`, `.mp4`, `.webm`) that is not committed at HEAD, from the repository root or the game
folder, as a regular file (a symlink does not count). A worker's `assets-local/` and `shots/` are deleted after merge, so
evidence goes in `review/<ticket>/` in the game folder. URLs are not checked.

`gm verify scene <game> <scene>` checks that a map is structurally coherent and prints a ranked list to fix from the
top. `<scene>` is a Tiled-style isometric map file or a name under `<game>/maps/`. Pack facts (measured edges and alpha
bounds) come from the adapter the game has installed for its set in `gm.lock.json` (`@gm/pack-<set>`); a derived asset
uses the facts of its `derived_from` source. A set without an installed isometric adapter is refused with exit 2.
A fence or wall piece with no measured edge is reported as `facts/unmeasured-edge` (high): an unchecked run never passes.
Checks, each with a stable id: `connected-runs` (fence and wall runs end at a post, corner, building or tagged gate),
`coherent-buildings` (closed shell, roof over the footprint, a door), `no-overlap` (shared cells, sprites overlapping in
one depth band, characters inside solids), `facing` (shipped facings, edge pieces along their run, doors onto walkable
cells), `traversable` (the spawn reaches every character, door and gate; paths connect two places),
`natural-placement` (density, regular grids unless tagged `formal`, pieces over the void, void inside the frame, a
single-file line of five or more trees unless tagged `formal`, one species for three quarters of the trees),
`landmarks` (a piece tagged `landmark` is inside the camera's frame, at least twice `--character-height`, and with
`--frame` brighter than half the frame), `lighting` (with `--frame`, the brightest tagged `exit` in view outshines three
quarters of the frame) and, with `--mock`, `framing`. `--frame` is a render of the game at the same camera, any pixel
density of the `--view` aspect. Tiles may carry `role`, `tags` (`ruin`, `formal`, `gate`, `exit`, `landmark`) and
`elevation`. A failing
high finding exits 1 unless `--allow` lists its id or check as a known limitation. `--out <base>` writes `<base>.json`
and `<base>.md`; `--overlay` writes a numbered diagnostic map.

```text
gm verify scene <game> <scene> [--under <map.json>@dx,dy] [--view WxH] [--zoom <n>] [--center x,y]
  [--mock <png> [--mock-character <px>]] [--character-height <px>] [--frame <png>] [--min-density <n>] [--allow <id>]
  [--out <base>] [--overlay <png>] [--json]
```

## Refresh the skill pack

```text
gm skills sync [--check] [--force]
gm skills list
gm skills search <words…> [--kind role|skill|concept|mechanic]
gm skills show <name>
gm skills role <role or area>
gm skills config
gm skills route <ask text…>
gm skills label (--ticket <number> [--removed <label>] | --sweep) [--apply]
gm skills preload (--ticket <number> | --labels <a,b>) [--max-bytes <n>]
```

`sync` installs the platform's shared `gm-*` runtime skills, the one `gm-set-<set>` skill recorded in `gm.lock.json`,
and the vendored skills under `.claude/skills/vendor/`, which the gm skills link by path. With no recorded set, it installs no set skill. With
`OGM_SHARED_DIR` it adds the skills of the instance's shared repository, by the same rules; without it, those installed
earlier stay ([order and clashes](../layers.md#core-instance-game)).
Workspace-only package metadata, TypeScript config, and skill tests stay in the platform repository. Relative links
in `.codex/skills/` and `.agents/skills/` make the same skills discoverable to each worker; filesystems without symlink
support receive copies and record `"linkMode": "copy"` in `skills.lock`. Claude Code reads `.claude/skills/` and Codex
`.agents/skills/`; Codex also reads `.codex/skills/` in a project it trusts, and lists each skill once.

The command preserves an installed file whose hash no longer matches the previous lock. Use `--check` to report any
missing, outdated, or locally edited file without writing; it exits 1 when drift exists. `--force` refreshes locally
edited pack files but still preserves files the pack did not install. `list` prints the discovery names currently
recorded in the lock, core's before the instance's, then the game's own.

The pack version in `skills.lock` follows every file of every skill, so a changed, added, renamed or removed skill gives
a new one. A skill that got another name, or became a page of another skill, has a line in
`skills/gm-core/references/aliases.json`: `"<old>": { "skill": "<new>", "page": "references/<page>.md" }`. `show`, the role
table and `config` read it, so the old name keeps working.
Its `labels` do the same for a ticket label that went: `"role:<old>": "role:<new>"`, or an `area:<name>` where the
implementer picks the role.

`search` and `show` are the on-demand catalog: they read the game repo's installed `.claude/skills/` (the platform
pack when there is none), then the instance's skills and the game's own. `search` lists the roles that fit the words
(also the words a creator uses, from `capabilities.json`), the skills whose name or description holds any of them, the
external tools we know (`gm-core/references/resources.json`), the
design concepts with the file and heading that explains each (`concepts.json` beside it), and game mechanics
with what the player does, an example game, their roles and a link (`mechanics.json` beside it). Each line says its kind.
What has fewer of the words than the best match comes after everything that has as many. `--limit` counts roles and skills;
at most three tools, five concepts and five mechanics are added, then `+N more` with the command for the rest. `--kind` lists one kind,
and a label works as a word: `gm skills search --kind mechanic role:combat`. `--engine` and `--style`
keep the tools for one engine or art style, and `--rejected` adds those we turned down, with the reason. It exits 1 when nothing matches. In a checkout of this repository it
reads the checkout's own `skills/`. `show` prints a skill's `SKILL.md`, preceded by the `role:*` labels that make it mandatory.
Discovery never replaces the skills a ticket's labels inline. For a ticket, `gm skills preload` and `gm work start` also
name up to three tools whose words are in its title and that fit its roles and engine.

`role` prints a role's skills, each with the file to read, or for `area:<name>` the area's roles and those that often go
with it. A role ends with the number of mechanics that carry it and the command that lists them. `gm context` adds that same list to `gm-core` for a ticket with an area label.

`config` prints aiur's `agent.skills` block from `skills/gm-core/references/roles.md`: `preload_max_bytes`, then
`by_label` with one `game:<slug>` per `games/<slug>/gm.lock.json` under the current directory (`gm-core` plus
`gm-set-<set>`), then every area label (`gm-core` only) and every role label with its mandatory skills. Run it from the instance root and paste it into the
instance's `.aiur/config`. The builder writes the area and role labels into each game daemon's config itself; it has no record
of a game's set, so the `game:<slug>` label is not in a daemon's config.

`route` reads an ask (a ticket's title and body, a creator request) against the capability table in
`skills/gm-core/references/capabilities.json` and prints the labels to file it with on the first line: the area and
up to three roles. Each kind of work behind them follows, with its labels and the words that matched. A weak match, a
word too broad for a role, gives the area only. It matches whole words only, and exits 1 when no kind matches; then pick
an area from `roles.md` by hand. `--json` prints `{ area, labels, routes }`.

The game builder uses the same table when it files a creator feature. It uses explicitly selected game roles when
supplied and otherwise reads the title and the individual ticket's acceptance text. It includes the plan summary
when the feature has one ticket. The builder applies the roles before dispatch. If the combined skills exceed the
preload limit, it gives UI and approved-source roles priority and leaves out roles whose skills would push it over the
limit.

`label` gives a ticket the area it is missing and the roles its title names, with the same routing as `route`. Only when
the title matches nothing, the body is read; it needs three words of one kind and gives the area alone. A ticket that has
an area keeps its labels; one with only a role gets that role's area. No match gives `area:unsure`; an automatic failure
report gives `area:check role:qa`. `--sweep` goes over the open tickets. Nothing is written without `--apply`. The
workflow `ticket-roles.yml` runs it on every new or edited ticket, here and in a games repository.

`preload` prints what an agent starts with: a first line with each included skill and the digest of its text, `gm-core`,
the skills of the ticket's labels (the ones aiur inlines), the other roles of the area, and how to find more. A skill
that does not fit `--max-bytes` (default: aiur's limit) is named with its file, to read first. An unknown label or a
ticket without an area or role exits 1. In this repository a `UserPromptSubmit` hook (`scripts/roles/preload-hook.mjs`)
gives the same text, at most 10,000 bytes of it, when a session's first prompt names a ticket. Project hooks run in a
cloud session that started with one repository, not in one with several, nor in a cloud thread of a project: put the
output in the first message there.

The optional `GM_SKILLS_DIR` path selects a platform skill-pack root. Normal installed use locates the pack beside
`gm-cli`; tests and source checkouts can use the override without network access.

## Read a mechanic pattern card

```text
gm docs pattern <topic> [--engine phaser|three] [--max 1..3]
gm docs pattern --list [--engine phaser|three]
```

The command reads the installed skills' `references/cards/` directories and prints matching cards verbatim. Topic,
alias, and substring matches are ranked in that order. `--list` shows each topic, engine, aliases, and optional set;
an unknown topic exits 2 with a list hint. Pattern retrieval is offline and never summarizes or rewrites a card.

## Build chat and Commands

```text
gm chat post --job <id> --text "<one line>" [--image <png>]
gm chat post --job <id> --text "<one line>" --clip <mp4> --poster <png>
gm command request [--job <id>] --question "<question>" --option <id>=<label> --option <id>=<label> [--choice-kind media|gameplay|rules|feel|controls|confirmation|verdict] [--play-link <published-build-url>] [--parity <parity.json>] [--media <id>=<chat-message-id> | --audio <id>=<workspace-file> | --preview <id>=<workspace-png>] [--playable <id>=<scenario query>] [--seconds <id>=<n>] [--lead-in <id>=<move>] [--branch <name>] [--game <slug>] [--provenance <id>=<json|@file>] [--recommend <id>] [--key <decision-key>] [--blocking]
gm command wait <command-id|decision-id> [--timeout <seconds>]
```

Gameplay, rules, feel and controls choices require `--play-link` with an HTTPS published-build URL (`/play/<slug>`, `/live/<slug>/<ticket>`, or `/g/<game>?build=<id>`) and gameplay choices also require `--playable` for every option. If no build is playable yet, ship the recommendation before raising the review. A game UI round on a screen with an approved mock or design source passes `--parity` with the `parity.json` from `gm design parity` for the published build; the review page holds the round back without a passing report.

`gm chat post` copies media into `.gm/outbox/media/` and prints the chat message id. `gm command request` requires
an image, audio, or video attachment for each option, then prints
the Command id and the `decision.requested` `emit_event` call the agent must make. `gm command wait` prints
the selected option id (or, when the creator picked none, a sentence saying so with their reasons), then any words of the creator's review, exits 3 on timeout, and exits 4 when the Command becomes moot.
It exits 1 with the app's reason when the app refused the question (for example a gameplay question without a play link), and exits 1 when a question that went through the outbox has no "stored" receipt after 30 seconds (or the timeout, if shorter): then no server reads this workspace's outbox.
`gm command request` raises every creator Command with `blocking: true`. `gm decide` raises picks non-blocking
(gm-design-review); pass `--blocking` only when the ticket cannot proceed without the answer. Boolean flags also
accept `--no-<flag>`.

Without a build job (no `--job`, `GM_JOB` or `.gm/context/job.json`), `gm command request` writes nothing to the outbox
and refuses `--media`; pass `--preview` with a workspace PNG for every `--playable` slice. The printed call carries the slices and previews, so the Command shows as playable cards in the
game's review deck (see `packages/gm-cli/src/commands/command/README.md`). `gm decide` does the same.
Outside a game's own repository the request belongs to no game: `--game <slug>` names the one every slice plays, and is
required with `--playable`.

Media picks require at least eight choices; aim for ten. Use `--choice-kind gameplay` for playable-feel choices or
`--choice-kind confirmation` for two responses to the same preview. `--audio` validates workspace audio before staging it
under the current ticket's review directory; `--preview` stages PNGs there too. Use `--choice-kind verdict` for the
three review actions on the same preview.

`--key <decision-key>` (also on `gm decide`) names the Command for tickets that wait on it (`gm build park --on`), so
a ticket can be parked before the question is asked. Name a key after its game, such as `blobs/diorama`: several games
share one instance repository.

`--provenance <id>=<json|@file>` records what an option was built from — the packs and assets it used, its generator,
when it was built, and its design aspect, kind, and view. The ledger check reads it; a game that carries a ledger
refuses to request a Command with an option the ledger rejects.

## Record a creator rejection

```text
gm options reject --words "<creator words>" --rule "<derived rule>" --scope <characters|look|options> [--must <json>]
                  [--option <id>=<label>] [--provenance <id>=<json|@file>] [--command <id>] [--media <message-id>]
                  [--withdraw <option-id>] [--withdraw-command <command-id>] [--design-version <version>] [--job <id>]
gm options check --option <id>=<label> --option <id>=<label> [--provenance <id>=<json|@file>] [--command <id>]
```

`gm options reject` appends one entry to `design/feedback.json`, the game's creator rejection ledger: the creator's
words verbatim, the rule the agent derived, its scope, the rejected options and the Command and media they were shown
under, and the date and design version. Because the file lives in the game repository and is versioned with it, the
rejection outlives the session, the agent, and the chat it was spoken in. The command also withdraws every open
option whose provenance shares the rejected option's generator and packs, together with its Command, and prints what
it withdrew. `--must` adds the machine-checkable side of the rule as JSON, for example `{"packs":["kaykit"]}`,
`{"views":["player"]}`, or `{"kinds":["render","screenshot","clip"]}`; without it the rule stays words for the agent.

`gm options check` fails an option that breaks a ledger rule, matches a rejected option by id or provenance, or
predates a rule that applies to its scope. It exits 1 and names each violation, or prints `options ok`. Run it on any
option set before the options reach the creator; gm-verify runs it as a gate.

## Sweep ticket premises

```text
gm plan premises --tickets <issues.json> --decisions <decisions.json>
```

`gm plan premises` checks each open ticket in `--tickets` (from
`gh issue list --state open --limit 1000 --json number,title,body,state`) against the premises it names: `Decisions:`
ids, `Spec:` and `Owns:` paths relative to the repository root, and `context-sha:`. `--decisions` is the game's
decision history from `GET /internal/games/<id>/design-decisions`. A ticket is flagged when a cited decision was
revised or superseded by a later one, mooted by a later `gm options reject` that rejected its answer or withdrew its
Command, or is missing from the history, or when a spec or owned file changed between `context-sha` and HEAD. It
prints one JSON report (`flagged` with each ticket's reasons, `clean`, and `unchecked` for tickets that name no
premise) and exits 1 when any ticket is flagged. It needs no model; run it from the game's folder.

## List approved work to build on

```text
gm context [ticket] [--inject <skills dir>] [--json] [--limit <n>]
```

`gm context` runs in an instance repository and lists the earlier work in the ticket's game (`game:<slug>` label) that
the ticket should build on: sibling tickets with a creator approval (the latest review-page verdict or answered
decision on the ticket, from an owner, member or collaborator, likes or approves something), their merged PRs and the files they touched, their review folders under
`games/<slug>/review/` and `assets-local/review/<slug>/` with any generator scripts, answered entries in `docs/<slug>/decisions.json`
with their picked media and `reuse` record, defaulted entries with the recommendation that stands, and approved screens in
`review/decisions.json`. For a `role:ui` ticket, or one with `area:look` and no role, it also prints the game's UI library
(**Game UI library**) from `games/<slug>/design/ui-library.json`: `gallery` (required, the browsable component page),
`sources` (the files that implement the components) and `components` (names), paths relative to the game folder; a
file without a `gallery` is skipped with a warning. It ranks siblings by shared `role:*`, `area:*` and `feature:*` labels, rare words shared in titles and
bodies, and folders touched; tickets with only rejections and no merged work are left out. The ticket defaults to the
workspace's own (`AIUR_HOOK_TICKET_IDENTIFIER` or `.gm/context/ticket`); it reads GitHub through `gh`.
`--inject <dir>` writes the list as a **Build on this approved work** block at the end of `<dir>/gm-core/SKILL.md`,
replacing an earlier block; until the run finishes the block says it did not, so a failed or timed-out refresh never
leaves an old list standing. A sibling whose timeline cannot be read is skipped with a warning. A game daemon's `before_run` hook runs `gm context <ticket> --limit 5 --inject .claude/skills`
(bounded to five minutes), so aiur's skill preload inlines the block in the worker's prompt; a failure never stops the
turn. `--limit` caps the tickets and the decisions listed (default 10).

## Check ticket areas and roles

```text
gm plan check --tickets <issues.json> [--game <slug>] [--first-playable] [--max-tickets <count>]
```

`gm plan check` reads `--tickets` (from `gh issue list --json number,title,labels`) and fails each ticket that lacks
exactly one `game:<slug>` label or an `area:*` or `role:*` label from `skills/gm-core/references/roles.md`, or that
carries an area or role the tables do not list. They come from the platform skill pack (`GM_SKILLS_DIR` overrides it),
the same table the builder uses. The new-game parent (`request:new-game`) is skipped, and with `--game` so is a ticket
carrying exactly one other game's label. It prints one line per failing ticket (or `plan ok`), `--json` prints the
report, and it exits 1 on any failure or when no ticket was left to check.
With `--game`, the check also validates ticket decision references against the game's inventory. Use
`--first-playable` for a bounded starter plan to leave later inventory decisions unassigned.
`--max-tickets` also checks the game child count, excluding its parent and planner; supply all issues, including closed
ones, when using this limit.

## Agree a scope session

```text
gm scope done --file .gm/scope/<session-id>.json
```

The file must match the agreed-scope schema and its name must match the session id. The command queues
`scope.agreed` in `.gm/outbox/scope.jsonl` for the build-chat relay.

## Build the game

```text
gm build [--json]
```

Runs `pnpm build` in the game repository, then checks that `dist/` holds `manifest.json` and `design/design.json` and
that both match the `@ogm/contracts` schemas the publisher and API read. It also requires `index.html` and `credits.json` and rejects origin-root asset paths in `index.html`, as publish does. The templates' Vite config writes both files
(`@gm/sdk/vite`): the manifest from `src/manifest.ts`, and the design folded from every design-doc `design/*.json`
(a key defined in two files fails the build). The creator feedback ledger `design/feedback.json` is skipped, so a game
that carries one still builds. Exits 1 naming each missing or invalid file. Warns, without failing, for each host-drawn
touch button with no icon in the manifest's `inputs.icons` (stderr `warning ...` lines; `warnings` in `--json`).

## Export a browser game

```text
gm export html [--dist <directory>] [--mode personal|shareable] [--out <file>] [--single-file]
```

Packages a built game for offline Chromium play. Use the unpacked build directory with its `assets.lock.json` and
`credits.json`. Build it with an SDK version that supports offline exports. The default input is `dist` and the default
rights mode is `shareable`. Choose `personal` for your devices only when the asset export gate permits it. Missing rights,
missing assets and mismatched asset digests stop the export before a file is created. Reference media through the build's
asset inventory and place CSS resource URLs in the bundled stylesheets, so their inputs can be checked before export.

Extract the ZIP and open `index.html` directly or serve the extracted directory over HTTP. The page includes the game,
browser host controls and approved resources. `--single-file` writes an HTML file with embedded credits up to 24 MiB.
The ZIP includes `credits.json` and `offline-export.json` and prints the output size.

Custom game entrypoints signal the first rendered frame through `runtime.hooks.ready`. The offline host uses that signal
to dismiss loading and show touch controls.

## Pause, resume and inspect build tickets

```text
gm build pause <ticket> | --game <slug>
gm build resume <ticket> | --game <slug>
gm build park <ticket> [--on <decision-id|key> [--when <option>]]
gm build requeue <ticket>
gm build state <ticket> | --game <slug>
gm build hold-pr <ticket>
```

Each action is one aiur call on the instance repository's build tickets: `pause`, `resume` and `park` run
`aiur pause|resume|park <ticket>`, and `requeue` runs `aiur --todo <ticket>`. A ticket needs a `game:<slug>` label;
one without is refused before aiur is called. `--game <slug>` pauses or resumes every open ticket labelled
`game:<slug>` in a single aiur call and never uses `--all`, so other games stay as they are. aiur's refusal is printed
and exits 1.

`gm build park --on <decision-id|key>` parks a ticket until a creator decision is answered: gm labels it
`waits:<key>` and comments the wait. When the decision is answered (in the app, by voice or on the aiur dashboard), the
API's next poll writes the answer into the ticket as a `gm-decision-answer` JSON comment (the pick, its label and any
per-option thumbs and notes), reopens it if closed, resumes it if paused and queues it (`aiur --todo`), then takes the
label off. No Executor step is needed, and tickets without the label never move. Only the answering game's tickets
(`game:<slug>`) are released; a ticket parked on several decisions starts on the last answer. A key names the newest
Command that carries it, and a ticket parked on a decision already answered is released within a minute. A closed ticket, or one aiur has not
queued, is follow-up work the answer starts and is only labelled; `--when <option>` starts it only when the answer picks
that option and closes it as not planned otherwise.

`gm build state` reads the `agent:*` state labels, the open PR and its CI rollup from GitHub, and the ticket's status
and pause reason from `aiur units --json`. When aiur cannot answer, the status shows `-` and the reason goes to stderr.
Owner and injected skills show `-` until aiur serves its dispatch record. `--game` prints one line per open ticket.

`gm build hold-pr` exits 2: aiur has no interface yet to take a ticket out of ci-wait without closing its PR, and gm
never writes aiur lifecycle labels itself.

The repository is `--repo <owner/repo>`, else `OGM_INSTANCE_REPO` from the environment or
`~/.config/ogm/env/api.env`. `--json` prints one object.

## Hold a build back from the players

```text
gm build pending [--json]
gm build hold <build-id>
gm build release <build-id>
gm publish <slug> --hold
```

On the studio's host. `gm build pending` lists every build of every game that waits for its input check or its release.
`gm build hold` keeps one of them from becoming a version: it gets its input check all the same. `gm publish --hold`
holds the new build from the start. Until the release its makers can play it as main's newest build, and players keep the
version they have. `gm build release` makes the version. It is refused while the build has not passed its input check, and
for good when a newer build took its place. Pressing Publish in the app releases a held build too. A build that is
already released can't be held. A private game's players get a build without a version, as soon as it passed; a hold keeps
it from them too, and the release ends that. The studio's log names who held and who released.

## Build game assets

```text
gm build assets [--tier desktop,mobile,low|mini] [--budget <tier>] [--out public/a] [--ktx2] [--no-cache] [--strict]
```

The command validates `assets.lock.json` and writes GLB, WebP, MP3, and font files to
`public/a/<full-sha256>.<ext>`. Manifest URLs use the matching `/a/…` path so identical outputs are shared across
games and versions. It also writes `public/assets/manifest.json`, `public/assets/cache-plan.json`,
`public/assets/budget.json`, and `public/assets/budget-report.json`. The cache plan lists each file's size, kind,
tier coverage, and ready/stream phase.
Models receive tiered geometry and texture limits; small prop collections that share an embedded texture are
combined into a single kit GLB. Sprite and pixel-art images keep their source dimensions and use lossless WebP
encoding.

Run `gm build assets --tier mini` separately for Miyoo Mini assets. This tier writes lossless PNGs at source
dimensions, requires static art and sprite sheets at most 512 px on each side, emits mono 22.05 kHz MP3 at 64 kbps,
and skips models. Build Mini in a fresh copy of the game with the default output paths. Title and loading slots accept
an optional `handheld-4x3` variant with 4:3 artwork.

The profile budget report lists bundle and boot bytes for each built profile and tier. Bundle counts all files
in the tier's cache plan. Boot counts the files declared for boot in the asset lock. The report warns at the
profile limit and fails at 1.25 times the limit for the selected budget tier, with the largest files listed.
`--json` also returns these rows as `profileReports`. The budget tier defaults to mobile when built, or the
first built tier.

Lazy groups in `assets.lock.json` are budgeted independently. Set tracked overrides in `gm.manifest.json` under
`assetBudgets.lazy.<group>` with `mobile` and/or `desktop` byte counts. Stream-only music/voice groups allow up to 32 MiB
on mobile/low and 64 MiB on desktop; groups with preloaded assets allow 1.5 MiB and 4 MiB. `budget.json` reports measured bytes
and the selected build budget fails when a group exceeds its limit.
An audio entry in a `lazy:music` or `lazy:music-<name>` group builds as streamed music whatever its file is named. A
`lazy:<group>-<name>` group with no budget of its own uses `assetBudgets.lazy.<group>`. A music card picked in the editor
is locked into `lazy:music-slots`; the commit records 16 MiB mobile and 32 MiB desktop for that group when the game
tracks neither `music-slots` nor `music`. In that group the limit is for each song, not the total, because the game
downloads a song when it plays: a creator can add whole albums. For the same reason that group may hold more than the 48
files of every other group. The build prints the total and names a song that is too big.

A sprite card that lists several sheets — a SmallScaleInt character's action sheets, for instance — publishes every
sheet its `meta.sprite` names, not only the primary file. Each one appears in the manifest's `files` record and in the
cache plan under the asset's id, and the manifest's `meta.sprite` paths are rewritten from the card's own sheet paths
to those generated file names. A game therefore resolves each sheet beside the asset's `/a/…` URL in a built game
exactly as it does beside the copied files in a dev server; the lock keeps the collection's original paths. Sheets the
card names but the lock does not list keep their own spelling, and a basename two files share is left unresolved
rather than guessed.

Generated work is cached in one directory every checkout on the host shares, so a fresh workspace (og-merge, og-publish,
a worker build) reuses any asset another checkout already built and rebuilds only the ones whose source changed:
`GM_ASSET_CACHE_DIR`, else `$XDG_CACHE_HOME/ogm/assets`, else `~/.cache/ogm/assets`. Entries are keyed by the source
files' hashes, the tiers, the tool versions and the builder's own code. After each build the cache is trimmed, least
recently used first, to `GM_ASSET_CACHE_MAX_MB` (default 8192). When that directory can't be created or written the
build uses the repo's `.gm/cache/assets/` instead. Use `--no-cache` to rebuild without reading or updating the cache,
`--strict` to stop at the first invalid asset, or `--json` for manifest and budget data on stdout. The selected
`--budget` tier determines the exit status when a limit is exceeded. `--ktx2` requires `toktx`; KTX2 encoding is
reserved for a later release, so V1 builds should omit that flag. Audio builds also require `ffmpeg`; a conversion that
fails or writes an empty file is retried once, with its stderr in the build log, and an empty output is never cached.

## Find a map or a tileset

```text
gm maps import <layout.json> [--json]
gm maps index [--json]
gm maps search [<words...>] [--rooms 3-5] [--loops N] [--secret] [--levels N] [--size <class>]
               [--type <map type|set>] [--biome <env>] [--feature <name>] [--scale <class>]
               [--grid <type>] [--flow <flow>] [--tilesets|--maps]
gm maps info <map-card-id> [--json]
```

`gm maps import` adds one reviewed C3 layout graph to the private library. The JSON must identify the source map
card and its content hash. The command verifies the current primary file and the card's effective `derive-layout`
right, computes room areas and graph counts, then writes the graph and links its card. Repeating the same import
is safe. A different graph for an already linked card requires an operator to review the existing link.
Run `gm maps index` after importing to make the graph searchable.

`gm maps index` writes `assets-local/index/maps.index.json`: one row per inspiration map and tileset card an agent may
use, with the layout as columns (biome, features, scale, grid, rooms, loops, secrets, levels, size, flow). A map
needs `vision-input` or `derive-layout` in its resolved rights and a tileset needs `in-game`; anything else is counted in a `hidden` line
and never reaches the file. `gm packs index` refreshes the same index, so one command keeps both current.

`gm maps search` reads the index and prints one line per hit:

```text
t1:<collection>/<map>@<version>  crypt  crypt  battlemap  square@32  4/1/1  small  loop  road,stairs,tomb,water  private/previews/<thumb>  inspiration/<collection>  maps/<file>
```

The columns are the id, the map type (or the tileset set), the biome, the scale, the grid and its cell size, rooms /
loops / secrets, the size class, the flow and the drawn features. A filter never matches a row whose column is unknown,
so `--rooms 3-5` excludes a map with no layout spec rather than assuming it has three rooms. When no indexed row has a
layout graph at all, `--rooms`, `--loops` and `--secret` exit 1 instead of printing no matches. The command prints a facet
line (`2 of 2 (map 1, tileset 1) — biome: crypt 1, dungeon 1`) so a caller narrows instead of paging.

Vision-authorized maps include a thumbnail and source location for local inspection. With `--maps` and text, search
also ranks matching local CLIP embeddings when the map-tagger Python environment and cached model are available; it
warns when falling back to text alone. `gm maps info` returns a validated abstract graph only when `derive-layout` is
authorized and a graph has been extracted. Both index commands report rejected graphs. A graph must be linked from its
card and its source hash must match the card and any declared primary file; verify the source and card, then correct
the card or re-extract the graph before rebuilding. A vision-only result can be inspected but has no graph to derive
from.

## Find packs and scenes

```text
gm packs search [--camera <camera>] [--setting <setting>] [--style <family-or-set>] [--json]
gm packs scenes [--setting <setting>] [--json]
```

Pack search matches all supplied filters against non-quarantined collection cards with effective `in-game` rights. Cameras are `isometric`, `top-down`, `third-person`, `first-person` and `side`; settings use the controlled pack settings in the asset-card schema. A card without pack-level `cameras` or `settings` falls back to its tagged `pov_fit` and settings, the same values the New Game form offers. Scene search lists matching pre-assembled sources and their preview paths; `null` means no scene preview has been made. Unknown metadata does not match a filter. Intake preserves Unity scenes, prefabs and metadata sidecars and proposes settings from their names; these tags should be reviewed against the content. Supply `--style <family>` and `--cameras <comma-separated cameras>` to `gm packs import` when the pack's style or views are known and are not in the registry. Mixed-license imports discard scene and prefab sources until those sources can carry individual rights.

## Rebuild taxonomy thumbnails

```text
gm packs thumbnails [--json]
```

Builds 256 px and 512 px WebP images for catalogue taxonomy nodes and reports scenes, grids, reused output and nodes without usable media. Confirmed pack imports, mirror syncs and licence confirmations also refresh the thumbnails. Use the full backfill after registering a capture or updating existing pack previews. See [the local asset library reference](local-asset-library.md#taxonomy-thumbnails) for capture registration.

## Assemble a Unity building

```text
gm packs assemble <pack-id> <source-relative-path> --id <slug> --title <title> [--object <name> | --pieces <ids>] [--binary2text <path>] [--json]
gm packs assemble <pack-id> <source-relative-path> --list [--binary2text <path>] [--json]
```

The source is a prefab or scene within the pack version's extracted tree. Use `--list --json` to list scoped transform IDs, names and parents without exporting. For a scene, use `--object` to name a unique building object or a listed ID. For a modular building without a common parent, use `--pieces` with comma-separated scoped transform IDs. The command preserves ancestor transforms and includes only the selected objects and their descendants. The command writes a GLB under `extracted/assembled/` and a measured `model/building` card inheriting the collection's rights. It requires a confirmed tier-1 collection with in-game rights and refuses packs with per-asset rights overrides. It never replaces an existing output. Binary Unity sources also require `--binary2text` pointing to the standalone tool bundled with Unity Editor. Unity metadata sidecars for referenced prefabs, FBX models, materials, shader graphs and textures must be present; import an older pack under a new version if those sidecars were discarded. Blender with its FBX and glTF add-ons and NumPy is required; provision the managed Python environment with `gm py setup` and expose its site-packages to Blender via `PYTHONPATH` when Blender lacks NumPy.

The exported model is centered at its base. Materials currently preserve base color only; cards are marked `needs-review` for surface shading. The converter supports transform hierarchies, prefab instances, material slots, standard base-color maps, and shader graphs or nested subgraphs that multiply or blend texture samples and color or scalar properties. Texture channels may also multiply color, including supported scalar interpolation with an unconnected default; blend weights may use fixed values or supported scalar and RGB arithmetic over texture channels. Supported color graphs include nonnegative gain and contrast, nonnegative saturation, and positive scalar powers of blend-free inputs. Unassigned white texture slots may supply constant color-adjustment or multiplication values; null black texture properties may supply RGB mask values, but not alpha. Sampled opacity is preserved for supported blend settings and texture importers. Simple Fresnel opacity is approximated by its front-facing value with a warning. Constant alpha clipping is approximated per baked texel, and additive emission uses alpha blending with clipped brightness; filtered edges, alpha-to-coverage and effects require visual review. Textures can use UV0 through UV7; absent higher UV sets reuse the last available set. It supports affine UV graphs for tiling, offsets and rotation, absolute-world planar projections, and blend weights from world-normal or vertex-color components (missing vertex colors default to white). These projections, normal-based blends, version-zero Simple Noise on an unconnected UV input, or different UV channels or transforms in one material are baked to a new per-mesh UV layer. Mesh baking requires Cycles and a spare UV layer, and rejects division by a variable or zero divisor. It uses the highest-detail LOD. It reports stale overrides targeting missing objects in a non-nested prefab and, when modern FBX metadata has no file-ID name table, reports inferred mesh names and marks the card for review and refuses other missing references, unsupported overrides or shader nodes, unsupported transparent or alpha-clipped materials, ambiguous mesh names, and unsupported texture sampling; a refusal means no card or GLB was published. Inspect assembled models before use.

## Tag local asset packs

```text
gm packs tag --kind <audio|map|model|sprite> [--only <collection-glob>] [--workers <n>] [--limit <n>] [--json]
```

The command runs only local analysis models and validates every reported card before it updates collection counts.
`--workers 0` selects the safe default; larger requests are capped at one third of the machine's logical cores. Model
and sprite passes create deterministic contact sheets before tagging. Audio passes measure tracks, build searchable
cards, and generate clips, a pack sheet, a medley, and compatibility suggestions. Map processing currently supports
the local `profantasy-cc3` collection.

Collections must allow `vision-input`; `processing: local-only` is honored. A run never downloads model weights, and
fails when the required CLIP or CLAP cache is absent. A collection lock prevents simultaneous tag runs and is released automatically when a run exits. `--json` streams one record per changed card followed by a summary. Use `--only` when processing a single private pack, for example:

A pack with `pack.json` but no `collection.card.json` is reported as a failure instead of being silently skipped; the
JSON summary includes it in `failures`, and the command exits non-zero so intake can repair the pack.

```text
gm packs tag --kind audio --only drive-barbarian-chiptune --workers 4 --json
```

## Search the asset library

```text
gm assets search [<words...>] [--family <id>] [--set <id>] [--kind <kind/subkind>] [--pov <id>] [--use <use>]
                 [--pack <id>] [--style <id>] [--license <id>] [--tag <use-tag>] [--rights <category>]
                 [--ai-generated] [--directions <count>] [--exclude-ai-generated] [--allowed]
                 [--game <slug>] [--any-scope --reason <why>] [--limit <n>] [--offset <n>]
```

Catalogue searches accept `--kind sprite`, `sheet`, `model`, `animation`, `map`, `tile`, `effect`, `music`, `sfx`,
`voice`, `ui-kit`, `font`, or `tool`. Searches use the same index and result order as the signed-in catalogue API; inside a game repo the lock's family and
sets filter those results. The default use remains `in-game`. A file-only entry represents an unclaimed pack file without an asset card and exposes its
verified rights and preview in JSON. File-only entries need an asset card before `gm assets info`, `why`, or `use` can resolve
them. Specialist card filters retain their existing restrictions.
Matching collection cards remain searchable; the catalogue API marks them with `cardType: "collection"`.
`--kind sprite` includes sprite, tile, and sheet cards; `tile` and `sheet` select those kinds specifically.
`--use all` includes reference-only material (a game lock still applies); specialist filters keep their usual rights rules.
`--rights` filters effective rights as `cc0`, `credit`, `in-game`, or `no-ai` (neither style-reference nor vision-input use). `--pack`, `--style`, `--license`, and `--ai-generated` filter the shared catalogue index, inside or outside a game repo.
`--tag use:tabletop` keeps assets from packs curation tagged for that use (`packages/asset-cards/data/pack-tags.json`),
across every style; `gm assets facets` counts them under `tag`.
Catalogue-only flags (`--pack`, `--style`, `--license`, `--tag`, `--rights`, `--ai-generated`) cannot be combined
with specialist card filters such as `--kind tool/library`; the command reports an error instead of ignoring them.

To inventory a pack, omit the words, for example `gm assets search --pack <id> --kind model --limit 20`. Follow
the `--offset` shown on stderr when the catalogue has another page. With `--json`, search still emits one JSON object
per result on stdout. Repeat with the next offset until a page has fewer results than the limit. If search warns
that the snapshot is stale, check the installed pack before treating an empty result as a missing piece.

On a machine without a library, `gm assets search`, `sheet`, `info` and `use` ask the app that it is signed in at
([`gm login`](#sign-in-to-an-app)), with the results and rights that user has in the app. The game's family, scope and
allowlist apply as usual. Filters that need the whole card (`--mood`, `--set`, `--pov`, `--rig-id`, `--same-rig-as`,
`--include-draft`, `--generated`, `--tier`, `--directions`, `--collection`) are refused there. `gm assets info` ends each
row with `original` or `stand-in`: what `gm assets use` would get on this machine.

`--set` restricts results to one exact curated compatibility set, such as `smallscaleint`. Inside a game repository,
the lockfile's family and compatible sets still apply unless the existing `--any-family --reason` escape is used.
`--directions <count>` keeps only directional sprites whose card records exactly that many facings, so "orc that can
attack in 8 directions" is `gm assets search orc attack --directions 8`. A sprite card carries the count as the length
of its `sprite.directions` list, in the order its sheet rows or per-direction files are read.
AI-generated assets are included by default. Text results carry an `AI-generated: <tool>` marker; JSON results expose
the typed `generation: { "method": "ai", "tool": "..." }` object.
Measured audio cards are searchable before model tagging and their text rows show `measured [low-confidence]`.
`--exclude-ai-generated` removes every card with that typed marker.

`--allowed` restricts results to the current game's allowlist, before applying the result limit.

Searches can read the saved catalogue in parallel. If a search needs to load or rebuild the full catalogue and
another search is already doing so, retry after it finishes.

## Catalogue a tool

```text
gm tools add <https-url> --capability <a.b> [--capability …] --runtime <runtime> [--style <family>] [--pack <id>]
             [--subkind library|shader|generator|editor|ui-kit|technique] [--title <text>] [--description <text>]
             [--note <text>] [--demo <url>] [--npm <name>] [--call <text>] [--license <spdx>]
             [--confirmed-by <name>] [--preview <image>] [--offline] [--no-index]
```

Writes a `tool` card (code library, shader set, generator, editor or technique) into the `ogm-tools` collection under
`packs/ogm-tools/`, so `gm assets search` returns it beside pack assets: `gm assets search snow` reaches a tool whose
capability is `weather.snow`. Text rows include the tool's URL when recorded and a `preview=` path, when available, relative to the
asset-library root (the sheet if present, otherwise the thumbnail). When pack assets fill the page, a worded
search without `--kind` names up to three matching tools on stderr as `tool: <row>` lines after the results. For a GitHub URL it reads the stars, last push,
SPDX licence and README (the README snapshot is the card's source file); `--offline` skips that. Rights follow the
pack rules: the licence row's ceiling counts only with `--confirmed-by`; an unconfirmed licence keeps the strict
default (found with `--use all`), and no licence quarantines the card. `--preview` copies an image to
`tools/<slug>/` in the library. The command then rebuilds the index like `gm packs index` unless `--no-index`.

## Choose allowed assets

```text
gm assets allow <id...> [--added-by <name>] [--note <text>]
gm assets allow --remove <id...>
gm assets allow --list [--json]
```

Run these from a game workspace. The commands read or update the game's `assets.allow.json`, the same versioned list
used by the app. Additions must exist in the catalogue. The
allowlist records permitted choices; `assets.lock.json` separately records assets actually used by the game.
When the app admits a whole pack, its rules live separately in `assets.pack-rules.json` beside it and `--list` shows
a `pack:` entry. Removing one of its assets records an `excluded:`
exception; adding that asset again clears the exception. `assets search --allowed` respects both.
Because those choices were explicitly approved, `--allowed` searches them even when they sit outside the game's initial
style lock.
If an interrupted update leaves a lock, first confirm no `gm assets allow` is running; remove the reported stale lock
and retry the command to recover the pending update.

```text
gm assets scope [--game <slug>] [--json]
gm assets scope <include|exclude|drop> <artist|style|pack|subpack> <id...> [--game <slug>]
```

A game's asset scope, `assets.scope.json` in its folder (the app's asset scope screen edits the same file), names the
artists, style sets, packs and sub-packs it draws from. A pack is in scope when it is included by id, has an included
sub-pack (then only that sub-pack), or matches every non-empty one of the included artists and styles; with nothing
included every pack is. Excludes always win. A pack's artist, styles and sub-packs come from `catalog.json`
(`artist`, falling back to the vendor; `styles` plus its style-family set; `subpacks` as `<pack>/<folder>`).
`gm assets search` inside a game, or with `--game <slug>` from anywhere in the workspace, returns only in-scope assets;
`--any-scope --reason "<why>"` searches outside it and logs the exception. `--allowed` searches the allowlist instead.
Tool cards can also be discovered when the game selects art packs without selecting the `ogm-tools` collection.
The game's style family and tool exclusions still apply; a selected art-pack set does not exclude tools that work on
that set. Selecting tool sub-packs keeps their usual scope rules, and `--allowed` still requires an allowlisted tool.
Explicit style and family filters match a tool's declared styles and its scalar catalogue family. An unspecified or
`any` style is compatible with every game's family; a multi-style tool whose scalar family is `any` also remains under
`any` for existing filters. Full catalogue API rows expose declared families in `toolStyles` when available.
Readable catalogue snapshots with an older tool projection refresh in the background. Until refreshed, recovered
tool capabilities may be missing and cards with unknown compatibility stay out of game-family matches.
`gm packs index` can rebuild the snapshot immediately.

## Reference and vendor game assets

```text
gm assets use <id...> [--vendor]
gm assets unused [--json]
gm assets used-in [<id>] [--games-dir <dir>] [--write] [--json]
gm assets vendor <id...>
gm assets register <path> --made-by-agent [--from <id>...] --game <id>
gm assets register <path> --receipt <file> [--vendored] [--license <id>] [--dry-run] --game <id>
gm assets promote <t3-id> --cards <dir> --verdict <quote> --ticket <n>
```

`gm assets use` normally records library references in `assets.lock.json` without copying bytes into the game repo.
It reads `license`, `license_source`, explicit `attribution`, and `source` from the pack manifest first, then fills only
absent fields from the asset or collection card. Explicit blank or invalid manifest values still fail, and the manifest
licence must agree with the card. Every accepted entry copies the combined metadata into the lock and regenerates
`CREDITS.md`; incomplete combined metadata is refused. `gm check assets` rejects older or hand-edited entries that omit
it. Each entry also names the curated set its pack belongs to (`set`), when it has one.
Without a library on the machine, the app writes the same lock entry, and `gm assets use` keeps the files outside the
game, in `$XDG_CACHE_HOME/ogm/library` or `~/.cache/ogm/library`. The instance's **original files** setting decides which
files come: with `members` every original, with `licence` only those whose licence lets them be passed on. For the others it
makes a stand-in: the preview, marked in magenta, as a picture of the same size and frames, as a box with the bounds, joint
names and clips of the model, or as a quiet sound of the same length. The places of the joints in the box are a guess, as
the card has only their names. An asset with no measured size and a font have no stand-in, and are refused. Each finished
download is checked against the lock and kept, so the command can be run again after a connection broke off; the game's
lock changes only when everything is there.

`gm build assets` builds with stand-ins, names each one, and marks it with `standIn` in `public/assets/manifest.json`.
`gm check assets --publish` refuses such a game, from its source and as a finished build (`--artifact`), and says what to
choose: another asset, or `members` and then `gm assets use <id>` again. Remove `public/a` before the build that follows,
since a build leaves older files there.

Currently Pixel Art Atlas use automatically materializes the selected 16x16 row and nearest-neighbour 2x and 4x
PNGs into the game, while the other 1.4 million rows remain in the library arrays. This behavior predates the asset
policy: do not use Pixel Art Atlas rows while the command automatically copies library pack bytes into the game.

`assets.lock.json` is the game's asset list: the build ships only what it lists. `gm check assets`, and so
`gm build assets` and `gm publish`, fail on an asset id that the game's `src/` or `index.html` names in a string
literal but the list lacks, naming the id and the file; `gm publish` checks this before it builds. Comments and test
files (`*.test.*`, `*.spec.*`) are not read. `gm assets unused` lists entries whose id or path nothing there names
any more; an id built at runtime in a template literal (`` `t3:${game}/voice/${line}` ``) counts as naming every entry
it can match, but it never fails a build.

An owned asset whose pack forbids redistribution (`redistribution: none`) may be used in a private repository
whose lock has a private or omitted `audience`. `gm assets use`, `gm check assets`, `gm build assets` and the commit
check enforce these restrictions. The asset stays in the library or blob store, and its lock entry carries the
licence and rights for later release and export checks.

For listed games, `gm publish` and the release API use the instance audience configured through
[`OGM_INSTANCE_AUDIENCE`](../ops/runbook.md#env-files-and-rotation). A private instance requires game grants and
applies private delivery rules to builds from any source repository. The game lock and each manifest carrying a
restricted asset must have a private or omitted audience. Each restricted entry must declare private rights. This
applies to game assets, loading art, and host media. The default public audience refuses these assets in listed
releases. Coming-soon card artwork requires sign-in and catalogue access when the selected build's archived
manifests record restricted assets.

`gm assets used-in` reads the same code and prints where each listed asset is used: `<id>  <game>  <file>:<line>`, or
one `{ id, usedIn: [{ game, file, line }] }` object per asset with `--json`. Inside a game it reads that game; in an
Open-Games checkout it reads every game under `games/` (or under `--games-dir`). An entry `gm assets unused` reports
has no places. `--write` saves the scan as the library's used-in index (`index/used-in.json` under the asset library),
replacing the scanned games' entries and keeping the others; the catalogue API serves it as each asset's `usedIn`.
`gm publish` rebuilds that index from the published main's games after every successful publish (not for `--sha`), so
it follows each Open-Games merge.

Host media copied from the blob store during a game build (such as logos, cards, and loading art) belongs in
`host-media/assets.lock.json`, with an `assets` array of normal lock entries. It stays outside the game's texture
budget. For compatibility, `loading-assets.json` remains readable in the same format. Publishing stages both
inventories alongside `assets.lock.json` and applies the same authorization and rights checks; conflicting entries
with the same id are rejected.

Use `gm assets vendor` to materialise an already-locked game-owned asset under `assets/`; the command verifies every pinned hash
and updates the lock source to `vendored`. [The asset policy](game-assets-in-repo.md) keeps library pack assets on the host;
neither `gm assets vendor` nor `gm assets use --vendor` may copy them. Repo files must permit free
redistribution, be at most 25 MiB each and total at most 64 MiB per game. On the host, a game without a snapshot is
checked directly: vendored files against every library file, derivative rights against current cards, and complete
extractions only for the packs the game ships. `gm assets inventory` writes an optional `assets.inventory.json` that
records the files and source rights of the packs the game's assets and their sources come from, with a checksum, so an
offline build or vendor operation can check for copies and derivative rights. It reads no other pack and prints each one
as it starts on it. Once committed, every check with a host library compares those packs with the snapshot and reports a
mismatch, and also compares vendored files with the whole library. Refresh and commit it after one of those packs or its
rights change, and when the game starts using another pack: a snapshot that does not cover a pack in the lock is
refused. Publishing refuses an invalid or mismatched snapshot.

`gm assets register` moves an agent-made file into the instance blob store and records a tier-3 reference. Use
`--from` for every locked source the new file derives from so its effective rights cannot become broader and its
licence sources and attribution remain in the generated credits.

`--receipt` registers an output from its `ogm.asset-provenance/1` receipt (schema in
`packages/contracts/schemas/asset-provenance.receipt.v1.json`): kind, producer, AI status, prompt receipt status and
opaque reference, output path and SHA-256, and each input's role, card or lock id, pin and card member path. The output
path and bytes must match the receipt and every pin must match its card or lock entry; any mismatch fails before
anything is written. Contributing inputs set the licence (`inherited`), rights, `derived_from` and credits. An original
with no inputs declares `MIT` (`default`) unless the receipt or `--license` names a supported licence (`explicit`), and
its rights stay `private` until a trusted verifier grants more. A missing pin, an unknown material input or a receipt
with `lineage: unresolved` registers as `NOASSERTION` with placeholder-only, private rights and `status: unresolved`:
draft play works and publishing refuses it. The lock entry keeps the receipt and its canonical digest under
`provenance`. `--vendored` keeps a freely redistributable file of at most 25 MiB in the repo instead of the blob store,
and `--dry-run` prints the entry without writing. Registering an identical receipt again changes nothing.

`gm assets audio-receipt <path> --origin <origin>` writes that receipt for one audio file from its final bytes.
`generated` names the model (`--provider`, `--model`) and an opaque `--prompt-ref`; `--voice-record` reads them, and the
voice id, from the record `request-mock.py` keeps beside a broker voice line, without copying the line's text.
`synthesis` is a `hand-built` render by a committed `--script` at `--revision`, with no model. `recorded` is a
`hand-built` performance. `imported` (`derivative`) and `assembled` (`composition`) list each library sample with
`--from <id>=<pin>[=<member>]`. A generated or recorded file without `--rights` evidence, or a sample without a pin,
registers as unresolved.

`gm assets promote` catalogues an approved agent-made lock entry for reuse by other games. Run it in the source
game folder. The record must verify for the `catalogue` operation against a grant for that folder, every receipt input
must be a library card, and the effective rights must allow in-game use and some redistribution. The card templates in
`--cards` must name a generated set (`t1:<set>@<version>`, `t1:<set>/<slug>@<version>`) whose licence, rights, credit
and AI flag match the record. It copies the verified bytes, writes the record as `provenance.json` and links a card with
`generated.method: receipt`. `gm assets use` (including `--refresh`), the editor's library lock, `gm check assets`
and `gm publish` in every game that locks the card, and receipts that cite it as an input, re-check that record and
refuse changed library bytes, revoked sources and withdrawn grants. The grant must cover the audience of the recorded
rights.

```text
gm sprite-forge receipt <path> (--recipe <recipe.json> | --master <master.json> | --parent <receipt.json>... | --source <id>[=<member>]...) [--reference <id>...] [--action <name>] [--kind sprite] [--out <file>]
gm sprite-forge handoff <card-id>... --route <local|mock-broker|route>
```

`gm sprite-forge receipt` writes the receipt for a finished file from what made it: a Sprite Forge recipe (its
`derived_from` cards contribute, `reference_card_ids` only guided, each pinned from `source_pins`), a generate2dsprite
`master.json` (references named by the library card with the same digest), earlier receipts, or card and lock files
used as pixels. It hashes the file and appends `--action` tied to each selection it started from, so a crop of a
recolour keeps the source pin and both steps in `actions`; several lineages make a `composition`, and an input used as
pixels anywhere is `contributing`. A missing pin or an unnamed reference leaves the receipt unresolved. A master from
the `mock-broker` route keeps the broker as producer so the gate applies its reference exception. `gm assets variant`
registers through the same receipt and takes `--reference <id>` for a card that only guided the look.
`gm sprite-forge handoff` checks pack cards before a model sees them: each needs `style-reference`, also
`vision-input` on any route but `mock-broker`, and a `local-only` card passes only on `local` or `mock-broker`. It
exits 1 with the reasons, or prints the cards as pinned `reference` inputs for the receipt.

A registered record is still only the game's assertion. `gm check assets`, the commit check, `gm publish` (and
`--check`) and the hosted release gate verify every lock entry with a `provenance` record against the host asset
library. The record digest must match its receipt, and the output SHA-256 and path must match the entry. Each input
must resolve with a current pin: a card through the library, including every ancestor and a Sprite Forge render's
recipe lineage, and a `t3:` input through its own lock record. Contributing inputs must allow derivatives and in-game
use for the audience, and keep their required credit; so must every library ancestor behind them. Reference inputs
need `style-reference`; on a model route other than the `mock-broker` exception they also need `vision-input`, and a
local-only licence passes only when the receipt names the `local` provider. A rights
grant must then name this game folder, the asset id, its output SHA-256, the record digest, the operation (`embed`,
`export` or `catalogue`) and an audience covering the actual one (`public` covers both). An instance rights reviewer
writes it on the host, never in the game, to `<assets-root>/provenance-grants/<game-folder>.json`:

```json
{
  "schema": "ogm.asset-rights-grants/1",
  "grants": [
    {
      "game": "<game-folder>",
      "asset": "t3:<game>/<path>",
      "output_sha256": "<64 hex>",
      "record_digest": "<provenance.digest>",
      "operations": ["embed"],
      "audience": "private",
      "evidence": "rights-review:<id>"
    }
  ]
}
```

An empty input list, a blob SHA or a declared licence never clears a record by itself. A grant from another game,
another record or other bytes fails. So do a changed destination without a grant covering it, unknown, stale or cyclic
lineage, and a lock `derived_from` id the receipt does not record. Without the host library every record fails. Each
failure prints the entry, its path, the reason and the recovery step. For example, a hand-edited digest prints
`t3:<game>/art/token  provenance  provenance record digest <recorded> does not match its receipt (<actual>). Try: ...`.
To recover, re-register a changed file and ask the reviewer for a grant covering the new scope. `gm build assets` skips
this check so a draft still builds, and a draft pull request may carry a placeholder-only record. While Blobs and
RestoreBound migrate, compatibility CI reports these findings against their migration issue; `gm publish` and the
hosted gate still refuse them.

## Export and import asset libraries

```text
gm assets export --used [--game <id>|--all-games] [--games-dir <dir>] [--include-restricted] [--out <zip>]
gm assets export --all [--games-dir <dir>] [--include-restricted] [--out <zip>]
gm assets import <zip>
```

`--used` exports the library and blob-store files pinned by the current game's lock. Use `--game` or `--all-games`
with a directory of game repositories to choose a wider scope; `--all` exports every asset available to the instance.
The deterministic zip includes the relevant locks, credits, and a rights report. Assets whose rights forbid raw-file
redistribution are named but omitted unless `--include-restricted` is explicit.

`assets import` verifies every reported hash and adds files to `OGM_ASSETS_ROOT` and `OGM_BLOB_ROOT`. It never replaces
a different existing file, so the same export can be imported repeatedly.
