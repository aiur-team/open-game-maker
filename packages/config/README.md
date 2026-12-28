# `@ogm/config`

This package is the only TypeScript code allowed to read `process.env`. Services define an `EnvSpec`, call `loadEnv`, and fail startup if required names are missing or malformed. Logs may contain environment variable names, never their values; use `redact` when reporting presence.

## Environment files

Each systemd user unit reads one private file at `~/.config/ogm/env/<unit>.env`. The directory is private and each file has mode `0600`; OGM-002's unit definitions reference the file with `EnvironmentFile=`.

Build the package, then create a file without overwriting an existing one:

```sh
pnpm --filter @ogm/config build
pnpm --filter @ogm/config exec ogm-env-init api
```

The initializer generates secret values, reuses shared secrets from existing unit files, and leaves non-secret values blank for the operator. It never prints a secret.

The API and games host both require `OGM_ARTIFACT_PROOF_SECRET` at startup. Initializing either env file first creates the key, and the other reuses it. If both files already exist, add the same value to `api.env` and `games.env` before starting the services. The initializer refuses to overwrite files unless `--force` is supplied and refuses to proceed if the two existing values differ.

Set `OGM_ENFORCE_FRAME_ASSET_AUTH=true` in both files after deploying the authenticated web shell. Both services require the proof secret in this mode. The [rollout steps](../../docs/ops/runbook.md) describe when to retire the legacy frame URLs.

The API runs as `OGM_API_ROLE=studio` (the default, on the NUC) or `OGM_API_ROLE=prod` (Railway). Prod mounts only the player routes listed in `services/api/src/app/roles.ts`, starts no background worker, answers byte routes `404 bytes_not_served_here`, and refuses to start while any NUC-only name in `services/api/src/app/role-env.ts` is set.

After the cutover the studio sets `OGM_IDENTITY_SOURCE=prod`, `OGM_PROD_API_URL` and `OGM_PROMOTION_TOKEN` (the same value as prod's). `ops/bin/ogm-sync-identities` (enable `ogm-sync-identities.timer`, every 5 minutes) asks the studio API to pull accounts, the allow list and game grants from prod's `GET /internal/sync/identities`; the studio then refuses its own writes to them (`409 identity_from_prod`). It also fetches the bug reports that players filed on prod.

For a local run, source the same unit file explicitly:

```sh
set -a
. ~/.config/ogm/env/api.env
set +a
node services/api/dist/index.js
```

The intake poller uses its own unit file and the shared asset root:

```sh
pnpm --filter @ogm/config exec ogm-env-init intake
# set OGM_ASSETS_ROOT and OGM_STATE_DIR in ~/.config/ogm/env/intake.env
```

The repair poller uses only existing shared settings:

```sh
pnpm --filter @ogm/config exec ogm-env-init repair
# set OGM_API_INTERNAL_URL and OGM_GAMES_ROOT in ~/.config/ogm/env/repair.env
```

## Adding a name

Append one row to `src/names.ts`, add the matching commented empty line to the root `.env.example`, and run this package's tests. Do not commit real values or another `.env` file.

Non-TypeScript readers, including the voice host and hooks, read the same unit files and use names from this registry.
