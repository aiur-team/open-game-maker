---
name: gm-import-game
description: Plan an external game from a GitHub URL, review the pinned source and rights, and hand off the isolated build and private Play check to the Executor.
---

# Import an external game

Use this workflow for a new external game in its own private repository. Use a `gm` version whose `gm help games import` lists `--dry-run`, `--apply` and `--resume`.

## 1. Plan from the source URL

Choose an unused slug for the destination repository and game. Run the dry run using the upstream GitHub HTTPS URL. A `/tree/<full-sha>` URL requests a specific commit. Otherwise the planner pins the advertised default-branch commit.

```sh
gm games import <github-url> --slug <slug> --title "<game title>" --dry-run --json --state-dir <private-state-dir>
gm games import-status --run <run-id> --json --state-dir <private-state-dir>
```

The dry run reads GitHub and saves a local plan. It makes no GitHub or registry writes, runs no upstream code and deploys nothing. Record the `imp_…` ID, source repository and GitHub ID, full source SHA, private destination, tree and plan digests, tracked evidence hashes, candidate recipe, blockers and host steps. Keep the saved run in a private state directory and use that same directory for subsequent commands. The Executor needs the saved run record if continuing from another host. Transfer it through protected storage.

The current URL planner infers a candidate for a single root Vite package with an exact pnpm version, one root pnpm lockfile and a `vite build` script. The source must use the default Vite configuration without prebuild or postbuild hooks. If `candidate` is null, report `recipe_needs_input` with the unresolved `signals`. Resolve ambiguity or an unsupported family with the Executor before making a fresh plan. Treat scripts and configuration as data during review.

### Original CC0 dry-run fixture

The CLI test uses `https://github.com/Example/Fixture.git/` for its original, asset-free CC0-1.0 fixture. The test supplies the source snapshot locally, runs the same dry-run and status commands and prints the full plan when requested. Run it from the core checkout with its locked dependencies installed.

```sh
OGM_PRINT_IMPORT_FIXTURE_PLAN=1 pnpm --filter @ogm/gm-cli test test/external-import/flow-cli.test.ts --disableConsoleIntercept --testTimeout=90000
```

The fixture plans slug `cli-import-fixture`. Expect these fields.

| Field | Expected result |
| --- | --- |
| `id`, `source` | An `imp_…` run ID and `example/fixture`, GitHub ID `48`, full SHA `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` |
| `target` | `its-everdred/cli-import-fixture`, private |
| `candidate` | Vite, `pnpm` version `10.24.0`, `pnpm install --frozen-lockfile`, `pnpm run build`, artifact `dist` |
| `evidence` | SHA-256 of the tracked `LICENSE`, `package.json` and `pnpm-lock.yaml`, alongside the top-level `treeDigest` and `planDigest` |
| `blockers` | `rights_review_required` at `rights`, even with a CC0 fixture |
| `hostSteps` | `provision`, `adapt`, `build`, `conformance`, `register`, `complete`. Apply or resume reports `host_required` at a stage whose prerequisites are missing. |
| Saved status | `planned` at `rights`, with a passing `inspect` receipt tied to the plan digest |

Keep fixture runs out of the curated catalog. For a live dry run, use the approved upstream URL in step 1.

## 2. Review the exact source and prepare the adapter

Apply [imported-game-menus](https://github.com/its-everdred/open-game-maker/blob/main/preferences/imported-game-menus.json): keep generalized controls (sound, controls, etc.) in the OGM top-right menu and preserve the imported game's menus unless an adjustment is necessary for playability.

Review the pinned source SHA and its reachable history from Git objects before checking out upstream files. The destination preserves that history. Review code, art, audio, levels, fonts, bundled data, dependency terms and required attribution separately. Include the exact tracked paths and SHA-256 hashes for the root license and any additional asset or rights evidence. Record an explicit asset-free finding where it applies. A public URL, SPDX hint or source license alone leaves asset rights unresolved. Report missing or contradictory evidence before any write.

After rights approval, prepare the adapter that matches the inferred family on a disposable checkout. For the supported Vite path, follow the [browser adapter guide](../gm-input/references/external-game-adapter.md) and pin the core revision and shim. Hand off the reviewed scaffold inputs listed in the [import reference](https://github.com/its-everdred/open-game-maker/blob/main/docs/reference/external-game-import.md#plan-a-private-import), including the manifest, lockfile and lifecycle bridge. Preserve the upstream notices. Record missing features as unsupported and untested features or devices as unchecked. The generated recipe starts with runtime capability `unknown`. Declare only supported features in the manifest and require pass evidence for those claims.

**Every way of playing.** An imported menu often answers only its own keys. In the adapter, make the game's own start
button answer a tap and a click, map its actions to on-screen controls, and declare `start` (with `hit:<name>` for a
button on a canvas). Then `gm qa inputs <built game dir>` has to pass ([the input check](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/input-check.md)). A test in the game's own
page, with a mouse or with simulated keys, proves none of it: the app's frame and its controls are what players get.

## 3. Apply and resume on the Executor host

Give the Executor the run ID, full source SHA, plan digest, current stage and blocker, and a protected location for the reviewed evidence. Use these workpad handoffs for the stages that need host authority.

- `Executor: import <run-id> rights` Review the source, history, assets, dependencies and attribution. Approve private draft use in the operator-owned `0600` rights file with the exact plan digest and reviewed evidence hashes.
- `Executor: import <run-id> provision/adapt` Prepare the `0600` host descriptor, pinned core and adapter inputs, authorized destination and reserved daemon port. Verify the dedicated private origin, repository ID and import identity before transferring reviewed Git content. Confirm Actions is disabled before the initial push and the candidate commit preserves the pinned source as ancestry. Check the adapter digest and reviewed recipe in the candidate.
- `Executor: import <run-id> build/conformance` Use the verified, clean candidate checkout and the native offline sandbox with pinned toolchains and staged caches. Run conformance in isolated loopback with external network access disabled, including its build subprocesses. Keep the candidate SHA, build receipt's `sha256-tree-v2` artifact digest and conformance report digest together. Verify boot, controls and game-specific lifecycle behavior. Resolve failed checks and any unchecked required capabilities before registration.
- `Executor: import <run-id> register/preview` Stage the real ignored daemon config with the reserved port after build and conformance. Resume to create or reconcile the private root registration. Open private Play as the authorized owner. Verify the registered game ID and GitHub repository ID, exact candidate SHA and build artifact digest against the run. Save passing private Play evidence in the host descriptor, then resume to `complete`.

Follow the host file and receipt procedures in the [import reference](https://github.com/its-everdred/open-game-maker/blob/main/docs/reference/external-game-import.md#plan-a-private-import). Keep credentials, host paths and raw logs in protected storage.

```sh
gm games import --apply <plan-id> --rights <rights.json> --host <host.json> --json --state-dir <private-state-dir>
gm games import-status --run <run-id> --json --state-dir <private-state-dir>
gm games import --resume <run-id> --host <host.json> --json --state-dir <private-state-dir>
```

The plan ID and run ID are the same. On interruption or a blocker, check the stage and receipts, fix the stated prerequisite, and resume that ID. Include `--rights <rights.json>` on resume if approval was missing. Resume revalidates approval and reconciles uncertain writes by checking the saved private repository, candidate or registry identity. Hand an unresolved collision or unknown outcome to the Executor and keep the existing data intact. A change to the approved source pin or plan evidence needs a fresh plan and approval.

## 4. Hand off the private result

Report the private game ID, candidate SHA, artifact digest and the passing conformance and private Play receipts. With separate release authority and distribution rights, the Executor can stage the verified commit with `gm publish <slug> --sha <candidate-sha> --checkout <checkout>` and follow the [external game release workflow](https://github.com/its-everdred/open-game-maker/blob/main/docs/ops/external-game-release-proof.md) for the registered game. For an authorized supported catalog entry, follow the [second-host proof](https://github.com/its-everdred/open-game-maker/blob/main/docs/ops/external-game-second-host-proof.md).

See the [skill index](../gm-core/SKILL.md#load-when) and [tool list](../gm-core/SKILL.md#other-tools).
