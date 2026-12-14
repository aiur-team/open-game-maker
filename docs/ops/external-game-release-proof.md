# External game release proof

The local integration test uses an original, asset-free fixture in a temporary Git repository. It registers the
repository root, records a source SHA and artifact digest, then sends the archive through the normal operator routes.
The Games catalogue, published-release endpoint, artifact grants, games host and release history use their normal
implementations. GitHub writes and the project-specific rights review use test doubles.

Run the proof in the core checkout with the locked dependencies installed.

```sh
pnpm --filter @gm/sdk build
pnpm --filter @ogm/api exec tsc -b
pnpm --filter @ogm/api exec vitest run test/operator/external-game-release.test.ts
```

The test checks that a mismatched SHA or digest cannot reuse a passing check, two verified builds become playable,
an update with missing credits reports its reason and keeps serving the previous build, and rollback appends a
release that serves the first build's unchanged bytes.

This fixture does not prove catalog reuse on another instance. For that acceptance, use the
[second-host proof](external-game-second-host-proof.md) with a real supported entry.

## Executor host verification

Use a disposable, authorized standalone fork and an isolated instance. Capture the fork URL, full source commits,
shim release, SDK version, recipe and credit or licence evidence for that fixture. Keep both verified artifacts until
the exercise is complete.

1. Register the fork with `gm games register <slug> --repo <owner/repo> --folder . --title <title> --checkout <checkout>`.
   Build the first exact commit with `gm publish <slug> --sha <commit> --checkout <checkout>` and publish it through
   the game's release flow if it stages as a private game. Record its build, release and Git tag. Open it from a
   permitted account's Games tile and run the relevant `gm qa play-check` journey.
2. Repeat for a separate verified source pin. Record which build the Games tile opens. Then try a fixture update
   with a deliberate candidate-gate failure, such as missing credits. Capture the refusal and verify the previous
   release still opens, including after refreshing the Games tile.
3. Preview rollback to the first release and confirm it in the disposable fork. Check that the new release points to
   the first build, the earlier release records and artifacts are still present, and the restored build opens from
   Games. Record the new release, restored source commit and the real-device check results separately.
