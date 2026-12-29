---
name: gm-build
description: Load when installing dependencies or building a Game Maker repo inside the network-off sandbox.
---

# Build offline

1. From the instance repository root, run `pnpm install --offline`. After `gm new` this refreshes `pnpm-lock.yaml`, so
   commit the change; later installs add `--frozen-lockfile`.
2. Run `gm build`; when asset targets are needed, run `gm build assets --tier mobile,desktop`. `gm build` fails naming
   `dist/manifest.json` or `dist/design/design.json` when either is missing or invalid: fix `src/manifest.ts` or
   `design/*.json` (a key defined in two design files fails the build). It also fails a page the games host's CSP
   would block: move inline `<script>` code and `on*=` handlers into bundled modules, and load fonts, styles and
   images from the game's own files. Captures run under the same CSP and fail on any violation.
3. Read the build output from `dist/` and the resolved asset inventory from `assets/manifest.json`.
   Lazy groups have separate mobile and desktop byte budgets, configurable in `.gm/game.json` under `budgets.lazy`.
   Each per-match bundle is its own lazy group with its own budget; set and report it (up to 1.5 MB compressed on
   mobile per scene). If the boot set exceeds its budget, trim it instead of waiting for the budget to change.
   When the game uses approved saved scenes, make its build copy the committed pool into `dist/` as described in
   `gm-level-design`; a file added only to `dist/` will not survive the fresh publish build.
4. Before merging a game ticket, follow `gm-release-version` to record its classified release note. Run the `gm-core` done gates before handing off.

For Python image work, run `gm py -- <script> [arguments]`. Before starting the offline sandbox, provision the managed
numpy, Pillow, scipy and scikit-image environment on the host with `gm py setup`. Use `--env <directory>` on setup and
the runner if the sandbox needs a different shared path. Pass Python flags after `--`; the runner never installs packages.

The sandbox has no package-registry network. Never run `npm install` or `pnpm add`, and never weaken offline or
lockfile enforcement. If a required dependency is absent, write the package name, exact version, and reason
under `Executor:` in the workpad: the Executor adds it to the seeded store and lockfile. Carry on with what does not
need it; do not substitute an unpinned package.

`ERR_PNPM_NO_OFFLINE_META` or a missing tarball means the seeded store lacks the exact locked package. Report the
package and version from the error the same way, so the Executor reseeds the store. Retrying with network access is not a fix.

## Worker design environment

Set `IMPECCABLE_BIN=$HOME/.impeccable/bin/0.1.25/impeccable` and `DO_NOT_TRACK=1` in the worker environment. The vendored launcher never downloads; if the binary is unavailable, follow its degraded guidance and continue. When the pinned engine version changes, the Executor provisions the matching engine on the host.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm build`, `gm build assets`, `gm new`, `gm py`, `gm py setup`.
