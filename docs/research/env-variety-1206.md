# Environmental variety: graveyard candidates (#1206)

The #1201 inventory identified five gravestone shapes and proposed mossy variants. This change stages five
four-facing **candidates**, reusing its local moss operation, validator, and Dusk Helm field-lineup renderer.
The original fantasy pack and the #1201 pilot are not present in this PC's usual asset locations, so no licensed
pixels, production variants, visual lineups, or catalogue entries were produced here. The candidates are not approved
assets; the recipes still need to be run against the real pack and inspected in-game.

The candidate recipes use `Stone A4`, `A5`, `A13`, `A14`, and `A15`, with `Ground A2` as the moss palette. Outputs
keep their sources, inherited rights, model `null`, zero cost, and `ai_generated: false` in `recipe.json`. The builder
checks that every input facing exists before writing and refuses an existing candidate directory. A revision suffix
gives revised candidates distinct names. The batch validator requires all five candidates, verifies their recipe and
source metadata, and treats a failed scorer as a failure. The generated lineup plan puts each original beside its
variant in all four facings on the Dusk Helm field used by the #1201 pilot, with a camera wide enough to show each
whole 256-pixel sprite. The checked-in `scripts/assets/env-variety/graveyard-plan.json` is the `1206-v1` plan; it
contains placement data only, not pack images.

## Finish on the asset-owning host

1. Locate the installed fantasy pack's `Environment` directory under `packs/<pack-id>` and the #1201 dry-grass facings.
   Before building anything, use `gm assets why <id>` for every grave and the ground donor. The pilot metadata records
   personal use and no redistribution; if the source cards confirm redistribution is prohibited, use the originals
   unchanged and report the block. Do not bypass that restriction. Do not copy pack sources or derivatives into Git.
2. Set `WORKTREE`, `ENV_DIR`, `BATCH_DIR`, `DRY_GRASS_DIR`, and `REVIEW_DIR` to paths on the asset-owning host. Keep
   `BATCH_DIR` under `assets-local/sets/env-variety/` and use that same directory for every revision so existing names
   are detected. Keep the review directory under `assets-local/review/1206/`. Pick a new lowercase `REV` for every
   revised candidate; never reuse a name. The host also needs `gm` on `PATH` and its managed image Python provisioned;
   neither was available on this PC. Run the following from the PC render studio once those prerequisites are met:

   ```sh
   set -eu
   cd "$HOME/ogm-render"
   guarded() {
     flock "$HOME/.aiur/heavy-editor.lock" sh -c '
       test ! -e "$HOME/.local/state/pc-game-guard/paused" || exit 1
       exec "$@"
     ' sh "$@"
   }
   guarded gm py -- "$WORKTREE/scripts/assets/env_variety_production.py" build "$ENV_DIR" "$BATCH_DIR" --revision "$REV"
   guarded gm py -- "$WORKTREE/scripts/assets/env_variety_production.py" validate "$ENV_DIR" "$BATCH_DIR" --revision "$REV"
   mkdir -p "$REVIEW_DIR"
   (set -C; guarded gm py -- "$WORKTREE/scripts/assets/env_variety_production.py" lineup --revision "$REV" > "$REVIEW_DIR/lineup-$REV.json")
   guarded node "$WORKTREE/scripts/assets/env-variety/lineup.mjs" \
     "$REVIEW_DIR/lineup-$REV.json" "$ENV_DIR" "$BATCH_DIR" "$DRY_GRASS_DIR" "$REVIEW_DIR"
   ```

3. Inspect every facing in the generated phone and desktop lineups beside its original. Check perspective, pixel
   density, palette, contact, occlusion, and scale; revise any failed candidate and repeat the checks. The field is a
   comparison setting, not a finished graveyard scene.
4. After visual review, register only accepted variants in the shared set and catalogue with their actual source cards
   and inherited rights. The pilot-style `recipe.json` files are **not** the `ogm.sprite-recipe/1` schema supported by
   `gm sprite-forge promote`; shared-set promotion also needs valid cards, source and output hashes, reviewed rights,
   and the creator's exact approval. Establish a supported promotion route without relabelling these as Blender-rig
   outputs. The PC did not have the source cards or catalogue needed to verify that step.

The other #1206 gaps, including new trees, props, and small fauna, remain open. Paid generation, the route choice,
Kevin's review, any catalogue update, and in-game acceptance are outside the completed work in this draft.
