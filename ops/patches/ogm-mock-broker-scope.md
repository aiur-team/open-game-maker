# Executor mock broker asset scope (#2475)

The Executor currently starts its own `mock-broker.py` from `auto-update.sh`. It must use the same game asset scope
check as `services/mock-broker/mock_broker.py`. Until that host migrates to the `ogm-mock-broker` user unit, keep the
Executor broker as the only active instance. This patch imports the core scope function while leaving its existing
workspace globs, log, daily limits, bake-off and restart command in place. Its scope behavior is the same as core #2470:
missing, unreadable or empty scopes retain the existing fallback, and a reasoned `any_scope` request is allowed.

After this PR merges, on the Executor host:

1. Update the deployed core checkout to the merged revision. Set `STACK` to that checkout and `E` to the Executor
   directory. Confirm the checkout contains `services/mock-broker/mock_broker.py` and `scripts/assets/audit.py`.
   The staged broker loads both files at startup and keeps the resolver in memory; keep that checkout available for
   future restarts.
2. When no mock generation is in flight, stage the change without modifying the running file:

   ```sh
   python3 "$STACK/ops/patches/stage-mock-broker-scope.py" \
     --broker "$E/mock-broker.py" --core "$STACK" --output "$E/.mock-broker.2475.staged" && \
     { diff -u "$E/mock-broker.py" "$E/.mock-broker.2475.staged" || [ "$?" -eq 1 ]; }
   ```

   The stager refuses an unrecognized request flow, a missing core scope implementation, and an existing output file.
   Continue only if the whole command succeeds. If staging fails, leave the live file unchanged; inspect any existing
   staging file and the Executor broker before starting again. A broker whose core import is unavailable fails at
   startup instead of starting without this check.
3. If `ogm-mock-broker.service` is installed and active or enabled, stop and disable it with
   `systemctl --user disable --now ogm-mock-broker.service`. Save the old Executor broker, then install the staged file
   only if the backup succeeds. Do not overwrite an existing backup:

   ```sh
   test ! -e "$E/mock-broker.py.2475-backup" && \
     cp -p "$E/mock-broker.py" "$E/mock-broker.py.2475-backup" && \
     mv "$E/.mock-broker.2475.staged" "$E/mock-broker.py"
   ```

4. Identify the old Executor broker PID from `ps -eo pid,args` (match the Python process whose script is
   `$E/mock-broker.py`) and send that PID `TERM`. Confirm it exits, the Executor's existing auto-update restarts it,
   and exactly one broker process is running. Do not change the auto-update command. If the replacement fails to
   start, inspect its log and repair the core checkout; do not resume the old unscoped broker.
5. Prove the live queue refuses an out-of-scope pack. Set `WORKSPACE` to a workspace scanned by that process with
   `games/goblin-cellar/assets.scope.json`, and `LIBRARY` to the asset library used by its `PACKS` setting. Set
   `IN_SCOPE_REF` to an image in a rights-cleared pack within that scope and `OUTSIDE_REF` to an image in a
   rights-cleared pack outside it (for example, Kenney Mini Dungeon and SmallScaleInt HD, if their current rights and
   catalog entries allow the test). Then run:

   ```sh
   python3 "$STACK/ops/patches/probe-mock-broker-scope.py" \
     --workspace "$WORKSPACE" --library "$LIBRARY" --game goblin-cellar \
     --ref "$IN_SCOPE_REF" --ref "$OUTSIDE_REF"
   ```

   Expect `PASS: live broker refused the out-of-scope pack before generation.` The probe first validates the actual
   scope, catalog, rights and refs; it never supplies an image prompt, selects an invalid output path, and sets a flag
   that makes the staged broker stop before generation even if the scope changes during the probe. A timeout, another
   error, or an unreadable/empty scope is a failed check, not a pass. The probe leaves the broker's response in the
   workspace's `.gm-mock/done/` for inspection.

For rollback, stop the broker and restore the saved file only as part of a replacement that enforces scope; the backup
alone is the unscoped implementation. Re-run the refusal probe after any replacement or migration to the user unit.
