# API socket activation on the host

The API uses two systemd user sockets to hold its loopback ports while the service restarts. The first installation
stops the API briefly while the sockets take the ports. Requests arriving during later restarts can wait in the socket
backlog; the proxy's timeout and the backlog size still bound that wait.

The Executor's `auto-update.sh` is outside this repository. Before enabling sockets, update its existing stack-rollback
path with `ogm-auto-update-api-socket-rollback.patch`. If rollback selects a release without
`ops/api-socket-activation-v1`, the patched updater disables both sockets before restarting that older API. If it cannot
release a socket, it reports a P0 and does not start the older API. Compatible releases keep their sockets.

On the host, set `E` to the Executor directory and `STACK` to the deployed repository checkout. Stage the updater patch,
and install it only if it applies with no fuzz and passes its syntax and reverse-patch checks:

```bash
cp -p "$E/auto-update.sh" "$E/auto-update.sh.pre-api-sockets" &&
cp -p "$E/auto-update.sh" "$E/auto-update.sh.socket-staged" &&
patch --batch --fuzz=0 "$E/auto-update.sh.socket-staged" < "$STACK/ops/patches/ogm-auto-update-api-socket-rollback.patch" &&
bash -n "$E/auto-update.sh.socket-staged" &&
patch --batch --fuzz=0 --forward --reverse --dry-run "$E/auto-update.sh.socket-staged" < "$STACK/ops/patches/ogm-auto-update-api-socket-rollback.patch" &&
mv -f "$E/auto-update.sh.socket-staged" "$E/auto-update.sh"
```

Ensure any already-running updater process has exited and its scheduler starts the installed script before enabling
the sockets. Do not rely on replacing the file to change a process that is already running. Then run:

```bash
OGM_AUTO_UPDATE_SCRIPT="$E/auto-update.sh" "$STACK/ops/bin/ogm-host-setup.sh"
```

Setup requires both ports in `api.env` and verifies the patch in the installed updater before enabling the sockets.
It saves the updater's absolute path in the private OGM configuration directory and rechecks the file on later setup
runs. If the guard is absent, changed, or cannot be checked, setup disables installed sockets and leaves the API to
bind its own ports on its next restart. If socket disabling fails, setup fails. Re-run setup after changing either
port or after a rollback has disabled the sockets. Pass `OGM_AUTO_UPDATE_SCRIPT` again if the updater moved. If socket
activation fails after stopping the API, setup disables the partial sockets and attempts to restart the API with direct
binds, then exits with an error.

Setup refuses to change ports while the API or an old socket is active. A deliberate port migration needs a controlled
outage: update `api.env`, stop `ogm-api.service`, `ogm-api.socket`, and `ogm-api-public.socket`, run setup again, and
then update ingress for the new public port. If the API finds an inherited socket on a different port from its
configuration, it logs `socket_port_mismatch` and exits rather than risk exposing the internal listener through ingress.

After setup, check that both API listening log lines report `socket: systemd`. During a controlled API restart, probe
`/healthz` through the normal ingress and confirm requests succeed within the proxy timeout. Also run the game-health
check during a restart and confirm a restart-related failure is `inconclusive-host`, with no P0.
