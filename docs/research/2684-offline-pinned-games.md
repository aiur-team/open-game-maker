# HX-43 — Offline cache for pinned games

## Outcome

A player can save a standalone web export while connected, then open the saved build in airplane mode. When connected, the launcher can resolve the current release and the worker asks the host for the entry page on each launch. A change of release selects a new build URL with its own pin.

## Design

The launcher sends an explicit pin message from the top-level standalone entry page after the `/g/` service worker controls it. The worker downloads the export inventory into a cache scoped to its game and build, then writes the entry last. That entry marks a complete pin. A failed download leaves the build unpinned. Retrying with the same inventory reuses its successfully downloaded files. Pinning is the only operation that fills the cache.

The entry is network-first and skips the browser HTTP cache. A rejected network request falls back to the exact saved entry. An HTTP error or redirect remains authoritative. Subresources listed in a completed pin are cache-first for the standalone client. Normal launches, release metadata, grant and preview routes, and unlisted requests use the network.

## Prior art

The [Deck research](../plans/2026-12-11-handheld-export/research/steam-deck-shell.md#4-exporting-an-offline-single-game) selects Chromium plus a service worker for standalone exports. The [architecture](../plans/2026-12-11-handheld-export/architecture.md#38-budgets-per-device) sets a 1 GB Deck pin budget, with budget warnings preceding gates.

A worker controls pages under its registration scope. Their subresource requests carry the initiating client ID, so the worker can keep shared assets scoped to the export that downloaded them. Cache Storage allows explicit storage independently of the HTTP cache, so the worker checks eligibility before writing. [Service worker scope](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers), [fetch client ID](https://developer.mozilla.org/en-US/docs/Web/API/FetchEvent/clientId), [Cache Storage](https://developer.mozilla.org/en-US/docs/Web/API/CacheStorage)

## Interfaces

- Serve the canonical entry at `/g/<gameId>/<buildId>/index.html?standalone=1` without redirects. Serve the entry and every listed file anonymously with `Cache-Control: public`. Use a stable build ID and static responses.
- Wait for the page's controller and transfer a `MessagePort` with every command. Send `{ type: 'gm:pin-game', assets: string[] }` to save the current build or `{ type: 'gm:unpin-game' }` to remove its cached files. The worker replies on that port with `{ ok: true }` on completion or `{ ok: false }` on failure. If a long download loses the worker before it replies, retry the same inventory.
- Supply the full offline inventory as URLs relative to the entry or same-origin URLs. The worker accepts files under the same build and content-addressed `/a/` blobs. Give each file a canonical URL without a query string. The entry itself is implicit.
- Resolve the current release through the existing online endpoint, then use its build ID to select the separately hosted standalone export. The release response stays outside the cache. Its normal signed launch URL continues to open the hosted game.

## Implementation units

1. Add the pin message handler and scoped fetch routing in `packages/host/src/sw/game-cache.ts`. Preserve old cache retirement and keep all authenticated artifact routes on the network.
2. Exercise the actual worker with the DOM-only fixture in `packages/host/src/browser/cache.spec.ts` and `packages/host/test/serve.ts`. Use `packages/host/src/sw/game-cache.test.ts` for request and storage regressions.

## Test scenarios

| Scenario               | Input                                                                          | Expected                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Opt-in                 | Open an export without pinning, then disconnect                                | Reload requires the network                                                                         |
| Cold offline launch    | Pin the entry, game script and shared blob, then open a new offline tab        | Script consumes the cached asset and the fixture responds to input                                  |
| Release changes        | Publish a second build in the fixture and reconnect                            | Release lookup reports the second build and the old pinned URL honors the server's denial           |
| Partial download       | Include a private file or temporarily unavailable public file in the inventory | Pin fails and leaves no playable cache. Retrying the same inventory reuses files already downloaded |
| Remove pin             | Send an unpin command with a reply port                                        | The worker acknowledges removal and the entry requires the network again                            |
| Authorization boundary | Send a draft, preview, cross-origin or unrelated URL in the inventory          | Pin rejects the URL before downloading it                                                           |

## Data and assets

The caller supplies the exported file inventory. The [published build cache plan](../../services/api/src/builds/cache-plan.ts) offers an existing file inventory for a future exporter to adapt. Normal hosted builds currently use private assets and signed grants. The [games host](../../services/games-host/src/env.ts) requires these grants in production, and public export serving must retain its own eligibility checks. The test server supplies public, synthetic files for the standalone contract.

## Evidence to produce

Run focused host Vitest and the host cache Playwright spec with Chromium offline mode. Use the existing lightweight fixture to verify both online release selection and cold offline boot.

## Risks

- The first pin needs network access and available storage. A quota error fails the pin. A browser can later evict an entire pin, in which case it must be downloaded again.
- An export with runtime assets missing from its inventory still needs a network. The export inventory must include content used by every advertised offline mode. HTTP range requests and separate frame navigations use the network.
- Chromium can stop a long-running worker event. Retry with the same inventory to reuse completed files. A single large file must still transfer within one event. [Chromium service worker event timeout](https://github.com/chromium/chromium/blob/main/content/browser/service_worker/service_worker_version.h)
- Cache Storage is shared by scripts on the export origin. Use an origin whose scripts share a trust boundary and use the same top-level origin and browser profile for pinning and launching.
- Signed or revocable hosted artifacts stay outside the offline export contract. Files already delivered as a public export remain locally playable offline until the player clears the pin or the browser evicts it.

## Open questions

| Question                                          | Recommended default                                                                  | What changes if answered differently                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Where does the launcher get the export inventory? | Have the standalone export producer pass the exact packaged file list from its build | Another producer can supply the same URL list without changing the worker |
