# Executor mock broker provenance receipts (#3218)

The Executor's own `mock-broker.py` must write the same `ogm.asset-provenance/1` receipts as
`services/mock-broker/mock_broker.py`, so a selected mock can be registered into a game with its generation evidence.
This patch wraps the broker's `handle` once: after each request it calls `attach_done` from the deployed core checkout's
`services/mock-broker/provenance.py`, which adds `receipts` to a successful done reply. Queue, log, limits, bake-off
and the #2475 scope check are unchanged. A receipt failure is logged as `receipt-fail` and leaves the reply without
receipts, so that image cannot be adopted as a cleared asset.

After this PR merges, on the Executor host (`STACK` is the deployed core checkout, `E` the Executor directory):

1. Update the core checkout to the merged revision and keep it available: the staged broker loads `provenance.py` at
   startup and fails to start without it.
2. When no mock generation is in flight, stage without modifying the running file:

   ```sh
   python3 "$STACK/ops/patches/stage-mock-broker-receipts.py" \
     --broker "$E/mock-broker.py" --core "$STACK" --output "$E/.mock-broker.3218.staged" && \
     { diff -u "$E/mock-broker.py" "$E/.mock-broker.3218.staged" || [ "$?" -eq 1 ]; }
   ```

   The stager refuses a broker without one `handle(ws, f)` and `PACKS`/`LOG` globals, a broker that already writes
   receipts, and an existing output file.
3. Back up and install exactly as in [the scope patch](ogm-mock-broker-scope.md) steps 3 and 4, with the backup name
   `mock-broker.py.3218-backup`, then confirm exactly one broker process is running.
4. Run one ordinary image mock with two rights-cleared pack references and check that
   `<workspace>/.gm-mock/done/<id>.json` has `receipts["<id>.png"]` with `output.sha256` equal to the PNG's SHA-256,
   one input per pack reference, and no prompt text or host path.
