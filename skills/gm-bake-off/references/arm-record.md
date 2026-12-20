# Arm record (`arm.json`)

One file per arm at `<bake-off folder>/<arm>/arm.json`; the folder name equals `arm`. `gm bakeoff table` validates
every field below (schema: `packages/gm-cli/src/bakeoff.ts`) and refuses the whole table when one arm is incomplete.
A domain record such as gpu-bakeoff's `recipe.json` is a superset: it carries these fields plus its own.

```json
{
  "arm": "trellis",
  "status": "ok",
  "model": "fal-ai/trellis/multi",
  "tools": [
    {
      "name": "fal TRELLIS",
      "version": "v1 multi",
      "source": "https://fal.ai/models/fal-ai/trellis/multi",
      "labels": {
        "where": "cloud",
        "price": "paid 0.02 USD/call",
        "licence": "MIT",
        "needs_account": "yes: Kevin's fal",
        "needs_key": "yes: FAL_KEY (host)",
        "gpu": "none",
        "ai_generated": true
      }
    }
  ],
  "wall_time_s": 95,
  "active_time_s": 40,
  "tokens": { "input": 12000, "output": 900, "cached": 30000 },
  "cost_usd": { "usd": 0.02, "basis": "api", "source": "fal ledger" },
  "outputs": [
    { "path": "out/boss.png", "format": "png", "access": "editable", "card": true },
    { "path": "out/boss.glb", "format": "glb", "access": "editable" }
  ],
  "tradeoffs": "best silhouette, cloud, $0.02"
}
```

| Field | Rule |
|---|---|
| `status` | `ok`, `failed` (ran, then broke), `skipped` or `needs-kevin` (never ran). Every status but `ok` needs `reason`. |
| `model` | Exact model id and effort (`gpt-6.1-terra medium`, `claude-opus-5-5 high`, `fal-ai/trellis/multi`); `none` for a step with no model. |
| `tools[]` | Every tool the arm used, with `name`, `version` and `source` link. |
| `labels.where` | `local` or `cloud`. |
| `labels.price` | `free` or `paid <unit price>`. |
| `labels.licence` | SPDX id, or `proprietary`. |
| `labels.needs_account`, `labels.needs_key` | `no`, or `yes: <whose / which>`. Never add a new provider key. |
| `labels.gpu` | `none`, `NUC` or `PC 4080`. |
| `labels.ai_generated` | Whether the tool's output is AI-generated. |
| `wall_time_s`, `active_time_s` | Start to final output; the time the worker or host step was actually working. |
| `tokens` | `input`, `output`, `cached` from the worker rollout; `"n/a"` only when `model` is `none`. |
| `cost_usd.basis` | `api` (real billed USD; `source` is the fal ledger or broker record), `subscription` (API-equivalent estimate plus `weekly_window_pct`, preference `image-model-and-bakeoff-cost`), `free`, or `quote` (the exact price a `needs-kevin` arm would cost). |
| `outputs[]` | `path` (relative to the arm folder), `format`, `access`: `editable` (a mesh or code we own and can change), `locked` or `hosted-only`. `card: true` puts a png, jpg, webp, gif, mp4 or webm on the card. |
| `tradeoffs` | One or two lines a reviewer weighs: "fastest, primitives only, no UV texture". Add the domain score here. |

`skipped` and `needs-kevin` arms carry `arm`, `status`, `reason`, `model`, `tools`, `cost_usd` and an optional
`tradeoffs` only, for example `"cost_usd": { "usd": 0.3, "basis": "quote", "source": "fal pricing page" }`. Real spend on the card counts
`api` arms that ran; it must stay within `budget_usd` in `bakeoff.json`.
