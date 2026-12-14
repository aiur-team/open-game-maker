# Game export: draft build order (#1482)

**Draft. Nothing here is filed or dispatched until Kevin approves** (see the decisions in
[report.md §4](report.md#4-decisions-for-kevin)). Christmas milestone; it starts after the launch follow-ups.

```
E1 offline host ─┐
E2 rights gate ──┼─> E4 gm export html ─> E5 Download in game menu
E3 local saves ──┘                     └─> E6 export verification
E7 retro cart spike (independent)          E8 itch.io upload (after E4, needs Kevin)
```

Wave 1: E1, E2, E3, E7 in parallel. Wave 2: E4. Wave 3: E5, E6, E8. Critical path: E1 → E4 → E6.

## E1 Offline host page

- Build a minimal page from `@gm/host` (frame, controls overlay, gamepad and keyboard mapping, settings) that boots
  a game dist with no account, API, chat or editor.
- Give the bridge an explicit export mode that accepts the `null` origin for a same-document frame only.
- **Done:** Blobs boots from the page over HTTP and from `file://` in Chromium. A test fails if the export mode
  accepts a foreign origin.

## E2 Export rights gate

- Add `exportBlockers(lock)` next to `restrictedReason` in `packages/gm-cli/src/assets-export/plan.ts`. Ship an
  asset only when `audience: public` and `redistribution` is `in-build` or `free`. Block on anything else, on missing
  rights or on `NOASSERTION`, and name the asset, pack and reason.
- Include `credits.json` in every export.
- **Depends on:** D1 and D2 (the licence rows); the gate itself can land first and fail closed.
- **Done:** tests for each licence row; a fixture game with a private pack is refused, and the refusal names it.

## E3 Local-only saves

- Add a local mode to `SaveClient` (`packages/sdk/src/saves/client.ts`): IndexedDB slots keyed by game id and build,
  with no network and no outbox. The offline host selects it.
- **Done:** saves survive a reload from `file://`, and two exported games don't share slots.

## E4 `gm export html`

- Build the game with classic script output, bundle assets behind a blob-URL `fetch` shim, add the E1 host, run the
  E2 gate and write `<game>-<build>.zip` (`index.html` at the root). Add `--single-file` below a size cap.
- **Done:** Blobs exports, unzips and plays offline from `file://` and over HTTP, and the CLI prints the size.

## E5 Download in the game menu

- An icon-only Download item in the existing menu ring (`aria-label="Download"`). It runs E4 on the host and streams
  the zip. When the export is blocked, it shows the gate's reason. The look goes to Kevin first (D3).
- **Done:** a phone and desktop clip of the download, and a blocked-game clip.

## E6 Export verification

- Add an export lane to `gm look` / `gm qa`: open the exported `index.html` from `file://` and play the QA scenario
  at 640×480, 750×560 and the existing phone and desktop sizes.
- Post-deploy check: open an export in Chrome on an Android handheld and play it with the built-in buttons
  (operator: Kevin's handheld).

## E7 Spike: retro cart for the Miyoo Mini Flip

- One small 2D template constrained to TIC-80 (240×136, 16 colours, JavaScript on quickjs-ng). Compile one game to a
  `.tic` cart and play it in Onion on Kevin's Flip.
- **Done:** a written go/no-go (frame rate, what fits, what had to be cut) and a phone video of the cart running on
  the device. There is no production code until D4 is decided.

## E8 itch.io upload (later)

- Upload the E4 zip with `butler`. This needs Kevin's itch account and an API key, and it publishes publicly, so it
  waits for his explicit go. Allowed only for games that pass the E2 public gate (never D1 personal copies).
