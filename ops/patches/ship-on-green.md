# Required host steps on core PRs

When a core release needs configuration, an install, or a migration on the Executor host, put each prerequisite in the
PR's `## Host steps` section. Use one checkbox per action. For example:

```markdown
## Host steps

- [ ] Provision the same `OGM_ARTIFACT_PROOF_SECRET` in `api.env` and `games.env`.
```

The Executor completes each prerequisite and checks its box. Leave the section out or write `None` when there are no
prerequisites. The drain holds the PR while any step is unchecked or the checklist is malformed. The single-PR drain
reads the current body after the required check passes. The batch runner reads it at selection and rechecks it before
landing. The single-PR drain also checks open PRs whose commits it would carry into the target and leaves synthetic
batch PRs to the batch runner. Keep credentials in the host env files. Record post-release verification under
`## Local tests` as `Post-deploy check:` so it can run after the release.

## Install the tracked single-PR drain

On the Executor host, update the trusted core checkout from `main` and make Node 24 and `gh` available on the existing
service's `PATH`. Create `~/.config/systemd/user/ogm-ship-on-green.service.d/tracked-drain.conf`, replacing
`/path/to/trusted/core` with that checkout.

```ini
[Service]
ExecStart=
ExecStart=/usr/bin/env bash /path/to/trusted/core/executor/ship-on-green.sh
```

Run `systemctl --user daemon-reload`, then `systemctl --user cat ogm-ship-on-green.service` and confirm that the effective
`ExecStart` points to the tracked script. Use only one drain override. Hosts using the
[core batch runner](core-batch.md) keep its existing configuration and update the trusted checkout from `main`.

Watch `journalctl --user -u ogm-ship-on-green.service` on the next timer pass for `exit=0 ship-on-green`. The single-PR
drain records candidates it held in `~/.local/state/ogm/ship-on-green.log` (or `SHIP_LOG` when set). For a ready green PR
with an open checkbox, expect `held #<pr>: pending Host steps`. After the prerequisite is completed and checked off,
the next pass can merge the same checked head.
