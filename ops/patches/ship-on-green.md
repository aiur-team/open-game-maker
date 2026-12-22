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

## Closure with a recording

For a ticket whose acceptance is seeing the real flow work, put `Real-path proof required: <flow to record>` in the
issue and the PR's `## Local tests`. Use `Refs #<ticket>` and merge normally. After deployment, run the specified flow
on the tailnet preview or required phone, watch the recording, and verify that Kevin can open its link.

Put a line such as `Real-path proof: https://<approved-media-host>/preview-phone.mp4` in the closing comment with the
covered steps and build or commit. Read the merge SHA for a game ticket and use the same comment for the check and
the close.

```sh
gm review close-check "$game_slug" "$ticket" "$merge_sha" --closing-comment "$comment_file" &&
  gh issue close "$ticket" -R "$repo" --comment "$(cat -- "$comment_file")"
```

The check reads the ticket's current requirement and accepts direct HTTPS video URLs, OGM blob URLs, and GitHub
attachment URLs. The Executor verifies what the recording shows and its access. For a core ticket, use the same
closing comment after verifying the recording. Manual closes in GitHub require the Executor to apply this rule.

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
