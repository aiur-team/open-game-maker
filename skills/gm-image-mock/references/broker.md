# The mock broker contract

`scripts/request-mock.py` writes `<workspace>/.gm-mock/requests/<id>.json`; the host's broker
(`services/mock-broker/mock_broker.py`, the `ogm-mock-broker` user unit, outside the sandbox) generates and writes `<out>/<id>.png` plus
`<workspace>/.gm-mock/done/<id>.json`. The script waits (default `--wait 600` s; one Codex image can take minutes),
prints the image path and writes the record `<out>/<id>.json` (prompt, refs, model, cost, seconds). Exit non-zero means
the broker said no or never answered: read the message, it names the fix.

## Kinds

| `--kind` | Needs | Writes |
|---|---|---|
| `image` (default) | `--prompt-file`, `--out`, 2+ pack/set `--ref` or the game logo, `--aspect` | `<out>/<name>.png`, `<out>/<name>.json` |
| `look` | `--prompt-file` (questions), `--ref` the images to judge | `<out>/<name>-<id>.look.md` ending `VERDICT: pass\|fail`, a line in `.gm-mock/looks.jsonl` for `gm look check` |
| `voices` | `--out` | the voice list |
| `voice` | `--voice-id`, `--prompt-file` (one line, under 300 chars), `--voice-model`, `--stability` | one sample |

## Aspect and size

The Codex route renders three sizes. Pass one of these `--aspect` values; the script refuses anything else, because
the broker would silently fall back to portrait:

| `--aspect` | Rendered | Use for |
|---|---|---|
| `9:16` or `2:3` | 1024x1536 | phone portrait (390x844 is 9:19.5: compose taller content in a safe band), tablet portrait |
| `16:9` or `3:2` | 1536x1024 | phone landscape, tablet landscape, desktop |
| `1:1` | 1024x1024 | logo, store icon, a single character or prop card |

Exact viewport ratios come from cropping a larger plate or recomposing layers, never from stretching
(`aspect-sets.md`).

## References

- Paths are workspace-relative and must resolve into the workspace, `assets-local/packs/`, `assets-local/sets/` or
  `assets-local/review/`. Everything else in the library (inspiration maps, raw drops) is refused.
- Images only (`.png`, `.jpg`, `.jpeg`, `.webp`). At most 4 for an image, 6 for a look; the script and the
  broker refuse a request with more.
- **Rights:** a pack ref passes only when the pack's `collection.card.json` `rights.uses` (else `pack.json`
  `usage_rights.uses`) lists `style-reference`. A pack with no recorded rights is refused. Find usable refs up front with
  `gm assets search <words> --use style-reference`; `gm assets info <id>` shows a card's rights.
- **Asset scope:** a request for a game (`--game <slug>`, default the `games/<slug>` folder you run from) may attach
  only packs that game's `docs/<slug>/assets.scope.json` takes in; `gm assets search <words> --game <slug>` lists them.
  Sets, review files and workspace files are not scoped. To leave the scope on purpose, pass `--any-scope "<reason>"`
  (the broker logs it). A game without a scope file, or a scope that matches no catalogued pack, keeps the rules above.
- **Kit rule:** 2+ refs under packs or sets, or a file under `assets-local/review/<slug>/` with `logo` in its name.
- **Logo screens and `gm check`:** `gm check` on a `lane:creative phase:mock` PR accepts a record with 2+ pack/set refs,
  or exactly one ref that is the logo when the prompt names a title, loading, end or thumbnail screen. A logo plus one
  pack ref passes the broker but fails `gm check`: send the logo alone, or the logo plus 2+ pack refs.
- Set showcase renders (`assets-local/sets/<set>/`) are the strongest refs for a whole scene: they already show the
  pack's camera, light and scale together.

## Records `gm check` reads

On a `lane:creative phase:mock` PR, every changed PNG/JPEG/WebP needs a changed `kind: "image"` record whose `out` +
`file` names it, and the PR may not touch game source (`games/<slug>/src`, `src/`). Commit the record the script
wrote; do not hand-write one. Composites you make from broker images (an aspect-set crop, a contact sheet) need their
own record: copy the source image's record, set `file` to the composite and add `derived_from` and the tool you used.

## Provenance receipts (adopting a mock into a game)

The broker's reply carries an `ogm.asset-provenance/1` receipt for every image it wrote, under `receipts[<file>]`, and
the script saves the primary's as `<out>/<id>.receipt.json`. It records the actual tool and model, `ai_generated: true`,
an opaque `mock-report:<id>` prompt reference (never the prompt text), each pack reference as its collection card,
member file and pin, and the output's SHA-256 as a blob identity (never a path). A set render, review file, workspace
file or creator upload has no card, so its receipt says `lineage: unresolved`: the image can be drafted with, never
cleared, until that evidence is added. A `processing: local-only` pack is a reference only on the broker's own Codex
route (the scoped broker-mock exception); the paid comparison skips it.

Unselected images stay in the review path. To put the selected one in a game:

- **Unchanged copy:** `gm assets register <path> --receipt <out>/<id>.receipt.json`; the SHA must still match.
- **Re-encoded, cropped or resized:** the bytes have a new SHA, so write a `kind: "derivative"` receipt for the new file
  with the same `inputs`, `model`, `prompt` and `ai_generated`, `lineage` no better than the original's, and register
  that. Keep the original receipt beside it: its `output.sha256` is the candidate the new file was made from.
- A New Game logo or background is re-encoded by the API, which already does this: the private New Game context's
  `logo.provenance.receipt` names the adopted bytes and `logo.provenance.candidate` is the broker's receipt.

## Limits and failures

- The Executor broker supports the paid Nano Banana 3 comparison for image mocks. `--bakeoff auto` (default) skips
  request IDs or output paths naming a sheet, frame, variant, strip, animation, walk or cycle. Use `--bakeoff off`
  to skip the comparison or `--bakeoff on` to request it for a derivative. Both `auto` and `on` respect the fleet
  and per-ticket caps. The per-ticket default is four comparisons per UTC day. The receipt's `bakeoff.file` names
  a successful comparison and `bakeoff.skipped` gives the reason for a cap or request-based skip. The separate
  repository `ogm-mock-broker` user unit has its own bake-off policy and ignores this flag.
- Daily cap: 400 images across the fleet. A cap refusal is a blocker for the Executor, not a reason to switch tools.
- `no answer from the mock broker` means the broker is down: write `Executor: mock broker not answering` in the workpad
  and continue independent work.
- A Codex failure (`codex image failed`) is retried once; a second failure is reported with the message.
- Paid packs go to image generation only as mock references, and only when their rights allow `style-reference`; no
  other cloud processing of pack files.
