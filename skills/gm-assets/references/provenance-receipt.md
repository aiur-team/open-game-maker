# Provenance receipts

Write one receipt per adopted output, from the final bytes (`sha256sum <file>`), then run
`gm assets register <path> --receipt <receipt.json> --dry-run` and register without `--dry-run`. Schema:
`packages/contracts/schemas/asset-provenance.receipt.v1.json`.

An original made by a model (no inputs, MIT by default):

```json
{
  "schema": "ogm.asset-provenance/1",
  "kind": "generated",
  "producer": { "type": "skill", "name": "gm-image-mock", "version": "2026-12-16" },
  "ai_generated": true,
  "model": { "provider": "<provider>", "name": "<model>" },
  "prompt": { "status": "recorded", "ref": "mock-receipt:<request-id>" },
  "output": { "kind": "ui", "path": "art/ui/token.png", "sha256": "<64 hex>" },
  "inputs": [],
  "lineage": "complete"
}
```

A recolour of one file inside a pack card, with a style reference:

```json
{
  "schema": "ogm.asset-provenance/1",
  "kind": "derivative",
  "producer": { "type": "skill", "name": "gm-asset-variants" },
  "ai_generated": false,
  "prompt": { "status": "not-applicable" },
  "output": { "kind": "texture", "path": "assets/texture/wall-red.png", "sha256": "<64 hex>" },
  "inputs": [
    { "role": "contributing", "id": "t1:<pack>/<asset>@<version>", "pin": "<card file sha256>", "member": "<path in card>" },
    { "role": "reference", "id": "t1:<pack>/<other>@<version>", "pin": "<card file sha256>" }
  ],
  "lineage": "complete"
}
```

- `kind`: `generated`, `derivative`, `composition` or `hand-built`. `producer.type`: `tool` or `skill`.
- `prompt.status`: `recorded` (with an opaque `<scheme>:<id>` ref, never the text or a path), `unavailable` or
  `not-applicable`.
- Inputs: `contributing` when bytes or expressive material went in, `reference` when it only guided. `id` is the card id
  or this game's `t3:` lock id; `pin` is the card file's or lock entry's sha256; `member` names a non-primary card file.
- Optional `actions` lists each step oldest first, `{ "action": "recolour", "from": "<sha256 it started from>" }`, so
  a crop of a recolour stays tied to the selection before it. `gm sprite-forge receipt` writes them for Sprite Forge,
  generate2dsprite and variant outputs.
- Set `"lineage": "unresolved"` when a material input is unknown; optional `rights_evidence` is an opaque ref, and
  `license` declares a supported licence for an original.
- Hand-built media, audio (`gm assets audio-receipt`) and runtime-only generators: [hand-built-receipt.md](hand-built-receipt.md).
